"""Servidor web FastAPI/Uvicorn do Ambiance / Trase RAG.

Uso:
    python -m src.cli serve --port 8000
    python -m src.web --port 8000
    uvicorn src.web:app --host 127.0.0.1 --port 8000

Principais grupos de rotas:
- GET  /                        -> JSON com links (o site fica no frontend, porta 5175)
- GET  /dashboards/<nome>.html  -> HTML estático validado em DASHBOARD_OUTPUT_DIR
- GET  /docs                    -> documentação interativa OpenAPI (Swagger UI)
- POST /api/ask                 -> {"question": "...", "k": 6, "mode": "agro"|"agent"|"laws"|"map", ...}
- POST /api/chat                -> pipeline com sessão ({"session_id", "message", "domain", "k"})
- POST /api/dashboard           -> geração sob demanda de painel Plotly multiagente
                                   ({"async": true} responde na hora com job_id)
- GET  /api/dashboard/status/<id> -> etapa atual do painel pedido com async
- GET  /api/agro/*              -> camadas agroambientais, DETER, MapBiomas, Sentinel-2, fluxos
- POST /api/voice*              -> entrada/saída multimodal por voz (STT/TTS) e modo de avaliação
- GET/POST /api/session/*       -> histórico persistente via cookie HttpOnly + proteção CSRF

Nota sobre concorrência: todas as rotas que acessam o PostgreSQL síncrono (psycopg),
embeddings BGE-M3 ou SDKs síncronos de LLM/voz são declaradas com `def` (não `async def`),
para que o FastAPI as execute no threadpool de workers sem bloquear o event loop ASGI.
"""

from __future__ import annotations

import argparse
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
import contextlib
import contextvars
import json
import logging
import os
from pathlib import Path
import re
import threading
import time
from typing import Any
from urllib.parse import parse_qs

from fastapi import Depends, FastAPI, Request, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
import uvicorn

import src.config as config_mod
from src import ask_replay
from src.config import BACKEND_ROOT, OPENROUTER_API_KEY, PROJECT_ROOT
from src.dashboard.cache import dashboard_cache_key, get_cached_dashboard, save_cached_dashboard
# O agente e o pipeline de chat carregam o schema trase: são importados só quando usados (ver /api/chat),
# para o servidor subir também no modo jurídico, sem a base analítica.
from src.pipeline.session import (
    InvalidSessionIdError,
    SessionManager,
    generate_session_id,
    validate_session_id,
)
from src.session_store import (
    ALLOWED_CHANNELS,
    SESSION_STORE,
    build_set_cookie_header,
    extract_session_cookie,
    generate_cookie_token,
    hash_cookie_token,
    is_https_request,
    public_session_id_from_hash,
    verify_same_origin,
)
from src.voice import (
    ALLOWED_WAV_MIMES,
    VoiceError,
    max_audio_bytes,
    ouvir_pergunta,
    sintetizar_fala,
    tts_available,
    voice_available,
)

QUESTIONS_JSONL = BACKEND_ROOT / "eval" / "perguntas.jsonl"
DASHBOARD_FILENAME_RE = re.compile(r"^[A-Za-z0-9_\-]+\.html$")
QUESTION_ID_RE = re.compile(r"^[A-Za-z0-9_\-]+$")

logger = logging.getLogger(__name__)

SESSION_MANAGER = SessionManager()

# Painéis do agente de dashboard, só sob demanda (clique, abrir o canvas ou hover no cartão). Um trabalho por
# (pergunta normalizada, contexto): chamadas repetidas esperam o mesmo trabalho. Além da memória, painéis prontos
# ficam em outputs/dashboards/cache.json (src/dashboard/cache.py) e sobrevivem a reinícios do servidor.
_DASH_POOL = ThreadPoolExecutor(max_workers=2, thread_name_prefix="dashboard")
_DASH_JOBS: dict = {}
_DASH_PROGRESS: dict = {}  # chave do trabalho -> {stage, step, total, text} da etapa atual
_DASH_LOCK = threading.Lock()
_DASH_MAX_CACHED = 40
DASH_JOB_ID_RE = re.compile(r"^[0-9a-f]{64}$")


def _result_is_cacheable(result) -> bool:
    """Painel com arquivo existente e pelo menos um componente (falha ou painel vazio não vale como pronto)."""
    path = getattr(result, "output_path", None)
    spec = getattr(result, "spec", None)
    return bool(path and Path(path).is_file() and getattr(spec, "widgets", None))


def _run_and_cache_dashboard(question: str, chat_context: dict | None, key: str | None = None):
    """Roda o painel no seu próprio trace (mesmo id do pedido que o criou).

    O trace do pedido HTTP fecha quando a resposta sai; no modo assíncrono isso acontece antes
    de o painel terminar. Abrindo um trace aqui, as chamadas ao LLM do painel continuam juntas
    num registro só no Monitor IA, com o tempo real da geração.
    """
    from src.dashboard.orchestrator import generate_dashboard
    from src.llm_tracker import SESSION_ID, TRACE_ID, TRACE_ROUTE, llm_trace, set_trace_io

    def on_progress(info: dict) -> None:
        if key is not None:
            with _DASH_LOCK:
                _DASH_PROGRESS[key] = dict(info)

    with llm_trace(
        trace_id=TRACE_ID.get() or None,
        route=TRACE_ROUTE.get() or "POST /api/dashboard",
        session_id=SESSION_ID.get() or "",
        name="painel-dashboard",
    ):
        set_trace_io(input_data={"question": question})
        result = generate_dashboard(question, chat_context=chat_context, progress=on_progress)
        spec = getattr(result, "spec", None)
        set_trace_io(output_data={
            "title": getattr(spec, "title", "") or "",
            "domain": getattr(result, "domain", ""),
            "revisions": getattr(result, "revisions_used", 0),
        })
    if _result_is_cacheable(result):
        title = getattr(result.spec, "title", "") or getattr(getattr(result, "plan", None), "dashboard_goal", "")
        save_cached_dashboard(
            question,
            chat_context,
            output_path=result.output_path,
            title=title,
            domain=getattr(result, "domain", "auto"),
        )
    else:
        logger.warning("painel sem arquivo ou sem componentes: não entra no cache persistente")
    return result


def _dashboard_job(question: str, chat_context: dict | None):
    key = dashboard_cache_key(question, chat_context)
    with _DASH_LOCK:
        fut = _DASH_JOBS.get(key)
        if fut is not None and fut.done():
            # falhou, ficou vazio ou o arquivo foi apagado: tenta de novo em vez de devolver algo inútil
            if fut.exception() is not None or not _result_is_cacheable(fut.result()):
                fut = None
        if fut is None:
            # copy_context: o rastreador de uso (llm_tracker) guarda trace/rota em ContextVars, que não
            # passam sozinhas para a thread da fila; sem isso cada painel virava "sem trace" e todos se
            # somavam numa barra só no Monitor IA.
            fut = _DASH_POOL.submit(
                contextvars.copy_context().run, _run_and_cache_dashboard, question, chat_context, key)
            _DASH_JOBS[key] = fut
            _DASH_PROGRESS.pop(key, None)
            # Descarta os trabalhos terminados mais antigos; um em andamento nunca sai (alguém o acompanha).
            for old_key in [k for k, f in _DASH_JOBS.items() if f.done()]:
                if len(_DASH_JOBS) <= _DASH_MAX_CACHED:
                    break
                _DASH_JOBS.pop(old_key, None)
                _DASH_PROGRESS.pop(old_key, None)
    return fut


def _dashboard_status_payload(key: str, fut) -> tuple[int, dict]:
    """Estado de um trabalho de painel para o frontend: em andamento (com a etapa), pronto ou com erro."""
    if not fut.done():
        with _DASH_LOCK:
            progress = dict(_DASH_PROGRESS.get(key) or {})
        return 202, {"status": "running", "job_id": key, **progress}
    exc = fut.exception()
    if exc is not None:
        return 200, {"status": "error", "job_id": key, "error": f"{type(exc).__name__}: {exc}"}
    result = fut.result()
    if not getattr(result, "output_path", None):
        return 200, {"status": "error", "job_id": key, "error": "O agente não gerou o arquivo do painel."}
    title = result.spec.title if getattr(result.spec, "title", None) else result.plan.dashboard_goal
    return 200, {
        "status": "done",
        "job_id": key,
        "url": f"/dashboards/{Path(result.output_path).name}",
        "title": title,
        "domain": result.domain,
        "seconds": round(result.seconds, 1),
        "revisions": result.revisions_used,
        "cached": False,
    }


def load_eval_questions(path: Path | None = None) -> list[dict]:
    """Carrega perguntas de `eval/perguntas.jsonl` para o modo de gravação de avaliação."""
    src_path = path if path is not None else QUESTIONS_JSONL
    if not src_path.is_file():
        return []
    out: list[dict] = []
    for line in src_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        item = json.loads(line)
        qid = str(item.get("id") or "").strip()
        if qid and QUESTION_ID_RE.fullmatch(qid):
            out.append({
                "id": qid,
                "tipo": item.get("tipo", ""),
                "pergunta": item.get("pergunta", ""),
                "no_teste": bool(item.get("no_teste", False)),
            })
    return out


def _valid_question_ids(path: Path | None = None) -> set[str]:
    return {q["id"] for q in load_eval_questions(path)}


def resolve_dashboard_path(raw_request_path: str, base_dir: Path | None = None) -> Path | None:
    """Resolve com segurança `/dashboards/<nome>.html` estritamente dentro de `DASHBOARD_OUTPUT_DIR`."""
    if not raw_request_path:
        return None
    clean_path, _, _ = raw_request_path.partition("?")
    # Recusa qualquer codificação percentual (%2e, %2f etc.) ou barras extras
    if "%" in clean_path or "\\" in clean_path or not clean_path.startswith("/dashboards/"):
        return None
    filename = clean_path[len("/dashboards/"):]
    if "/" in filename or ".." in filename or not DASHBOARD_FILENAME_RE.fullmatch(filename):
        return None

    root_raw = base_dir if base_dir is not None else config_mod.get_dashboard_output_dir()
    try:
        root = Path(root_raw).resolve()
        candidate = (root / filename).resolve(strict=True)
        candidate.relative_to(root)
    except (OSError, RuntimeError, ValueError):
        return None

    if candidate.parent != root or not candidate.is_file():
        return None
    return candidate


_ASK_CACHE_LOCK = threading.Lock()
_ASK_CACHE: OrderedDict[str, tuple[float, dict]] = OrderedDict()
# Respostas iguais (mesma pergunta, modo, histórico e estado do mapa) saem da memória, sem IA.
# 6 h por padrão: quem apresenta ensaia as perguntas antes e, na hora, elas aparecem na hora.
# Os dados do banco não mudam entre deploys; reiniciar o site limpa o cache.
_ASK_CACHE_TTL_SECONDS = float(os.getenv("ASK_CACHE_TTL_SECONDS", "21600"))
_ASK_CACHE_MAX_ITEMS = int(os.getenv("ASK_CACHE_MAX_ITEMS", "200"))


def _ask_cache_get(key: str) -> dict | None:
    now = time.monotonic()
    with _ASK_CACHE_LOCK:
        entry = _ASK_CACHE.get(key)
        if not entry:
            return None
        ts, payload = entry
        if now - ts > _ASK_CACHE_TTL_SECONDS:
            _ASK_CACHE.pop(key, None)
            return None
        _ASK_CACHE.move_to_end(key)
        return dict(payload)


def _ask_cache_set(key: str, payload: dict) -> None:
    with _ASK_CACHE_LOCK:
        _ASK_CACHE[key] = (time.monotonic(), dict(payload))
        _ASK_CACHE.move_to_end(key)
        while len(_ASK_CACHE) > _ASK_CACHE_MAX_ITEMS:
            _ASK_CACHE.popitem(last=False)


def _analytics_available() -> bool:
    from src.database import is_available

    return is_available()


def _map_chat_available() -> bool:
    from src.map_network import source_path

    return bool(OPENROUTER_API_KEY) and source_path().is_file()


def _law_source(source, label: str | None = None):
    metadata = source["metadata"]
    out = {
        "title": source["title"],
        "artigo": metadata.get("artigo"),
        "parte": metadata.get("parte"),
        "partes": metadata.get("partes"),
        "excerpt": (source.get("content") or "")[:600],
        "url": source["url"],
        "score": float(source["score"]),
        "semantic_rank": source.get("semantic_rank"),
        "keyword_rank": source.get("keyword_rank"),
    }
    if label:
        out["label"] = label
    return out


# ---------------------------------------------------------------------------
# Helpers HTTP / Sessão / Segurança
# ---------------------------------------------------------------------------


def _json_response(status: int, data: Any, extra_headers: dict[str, str] | None = None) -> Response:
    payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
    return Response(
        content=payload,
        status_code=status,
        media_type="application/json; charset=utf-8",
        headers=extra_headers,
    )


async def _read_raw_body(request: Request) -> bytes:
    """Dependência assíncrona que lê o corpo bruto antes de despachar a rota síncrona no threadpool."""
    return await request.body()


def _parse_json_object(raw_bytes: bytes) -> dict[str, Any] | None:
    try:
        parsed = json.loads(raw_bytes or b"{}")
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


def _resolve_session_cookie(
    request: Request, *, create_if_missing: bool = True
) -> tuple[str | None, str | None, dict[str, str]]:
    raw = extract_session_cookie(request.headers)
    if raw:
        return raw, hash_cookie_token(raw), {}
    if not create_if_missing:
        return None, None, {}
    new_token = generate_cookie_token()
    cookie_hdr = build_set_cookie_header(new_token, secure=is_https_request(request.headers))
    return new_token, hash_cookie_token(new_token), {"Set-Cookie": cookie_hdr}


def _csrf_error_response(request: Request) -> Response | None:
    ok, msg = verify_same_origin(request.headers)
    if not ok:
        return _json_response(403, {"error": msg}, extra_headers={"Cache-Control": "no-store, private"})
    return None


def _persist_turn(token_hash: str | None, channel: str, question: str, payload: dict) -> None:
    if not token_hash:
        return
    try:
        SESSION_STORE.append_turn(token_hash, channel, question, payload)
    except Exception as exc:
        logger.warning("Falha ao persistir histórico da sessão (%s): %s", channel, exc)


def _validate_wav_body(request: Request, raw_body: bytes) -> tuple[bytes | None, str, Response | None]:
    """Valida Content-Type e tamanho antes de processar o corpo WAV."""
    raw_ct = (request.headers.get("content-type") or "").split(";", 1)[0].strip().lower()
    if raw_ct not in ALLOWED_WAV_MIMES:
        return None, raw_ct, _json_response(
            415, {"error": "Formato não suportado. Envie áudio WAV (Content-Type: audio/wav)."}
        )

    raw_len = request.headers.get("content-length")
    if raw_len is not None:
        try:
            content_length = int(raw_len)
        except (TypeError, ValueError):
            return None, raw_ct, _json_response(400, {"error": "Content-Length inválido."})
    else:
        content_length = len(raw_body)

    if content_length <= 0:
        return None, raw_ct, _json_response(400, {"error": "Corpo de áudio vazio."})

    limit = max_audio_bytes()
    if content_length > limit or len(raw_body) > limit:
        effective_len = max(content_length, len(raw_body))
        return None, raw_ct, _json_response(
            413,
            {"error": f"Áudio acima do limite de {config_mod.VOICE_MAX_SECONDS}s ({effective_len} > {limit} bytes)."},
        )

    if not raw_body:
        return None, raw_ct, _json_response(400, {"error": "Corpo de áudio vazio."})
    return raw_body, raw_ct, None


# ---------------------------------------------------------------------------
# Middleware ASGI puro (preserva ContextVars para llm_tracker + headers seguros)
# ---------------------------------------------------------------------------


class _SecurityAndTraceMiddleware:
    """Middleware ASGI puro: injeta headers de segurança/cache e abre llm_trace em POSTs."""

    def __init__(self, asgi_app):
        self.app = asgi_app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                raw_headers = list(message.get("headers") or [])
                lower_keys = {k.lower() for k, _ in raw_headers}
                if b"x-content-type-options" not in lower_keys:
                    raw_headers.append((b"x-content-type-options", b"nosniff"))
                ctype = ""
                for k, v in raw_headers:
                    if k.lower() == b"content-type":
                        ctype = v.decode("latin-1").lower()
                        break
                if ctype.startswith(("text/html", "text/css", "text/javascript")) and b"cache-control" not in lower_keys:
                    raw_headers.append((b"cache-control", b"no-store"))
                message = {**message, "headers": raw_headers}
            await send(message)

        if scope.get("method") == "POST":
            from src.llm_tracker import llm_trace

            hdr_map = {k.lower(): v.decode("latin-1") for k, v in (scope.get("headers") or [])}
            raw_path = scope.get("path", "")
            qs = scope.get("query_string", b"").decode("latin-1")
            full_path = f"{raw_path}?{qs}" if qs else raw_path
            with llm_trace(
                trace_id=hdr_map.get(b"x-trace-id") or None,
                route=f"POST {full_path}",
                session_id=hdr_map.get(b"x-session-id") or "",
            ):
                return await self.app(scope, receive, send_with_headers)

        return await self.app(scope, receive, send_with_headers)


# ---------------------------------------------------------------------------
# Aplicação FastAPI
# ---------------------------------------------------------------------------

def _preload_embedding_model() -> None:
    """Carrega o bge-m3 na memória para a primeira busca de lei não esperar o carregamento."""
    try:
        from src.embeddings import get_model

        get_model()
        logger.info("Modelo de embeddings carregado na inicialização.")
        # Uma busca de teste aquece o PyTorch e traz as leis do banco para a memória: sem isso a
        # primeira pergunta de lei depois de um reinício levava ~40 s (as seguintes, ~6 s).
        from src.rag import retrieve

        retrieve("percentual de reserva legal na Amazônia", k=3, decompose=False)
        logger.info("Busca de leis aquecida na inicialização.")
    except Exception as exc:  # noqa: BLE001 - sem o modelo, ele é carregado na primeira busca
        logger.warning("Não foi possível carregar o modelo de embeddings na inicialização: %s", exc)


@contextlib.asynccontextmanager
async def _lifespan(_app: FastAPI):
    # Em segundo plano, para o servidor já atender enquanto o modelo carrega. EMBEDDING_PRELOAD=0 desliga.
    if os.getenv("EMBEDDING_PRELOAD", "1").strip().lower() not in {"0", "false", "off", "no"}:
        threading.Thread(target=_preload_embedding_model, name="embedding-preload", daemon=True).start()
    yield


app = FastAPI(
    title="Ambiance / Trase RAG API",
    description="Plataforma analítica, geoespacial, jurídica e multimodal para cadeias agroambientais.",
    version="2.0.0",
    lifespan=_lifespan,
)

app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(_SecurityAndTraceMiddleware)

# Painel administrativo (/admin, login e estatísticas de uso da IA), todo protegido por sessão.
from src.admin_routes import router as admin_router  # noqa: E402

app.include_router(admin_router)


# ---------------------------------------------------------------------------
# Rotas Frontend & Arquivos Estáticos
# ---------------------------------------------------------------------------


@app.get("/", tags=["Frontend"], include_in_schema=False)
def serve_root() -> Response:
    # O site (landing, metodologia e o globo) é servido pelo frontend; este servidor só responde a API.
    return _json_response(200, {
        "service": "Ambiance API",
        "docs": "/docs",
        "frontend": "Rode `npm run dev` em frontend/ e abra http://127.0.0.1:5175/",
    })


@app.get("/dashboards/{filename:path}", tags=["Dashboards"])
def serve_dashboard_file(filename: str, request: Request) -> Response:
    # Usa raw_path ASGI original para bloquear qualquer %2e/%2f antes da decodificação do roteador
    raw_path_bytes = request.scope.get("raw_path")
    raw_path = raw_path_bytes.decode("latin-1") if isinstance(raw_path_bytes, (bytes, bytearray)) else request.url.path
    dash_file = resolve_dashboard_path(raw_path)
    if dash_file is None:
        return Response(content=b"not found", status_code=404, media_type="text/plain")
    return Response(content=dash_file.read_bytes(), media_type="text/html; charset=utf-8")


# ---------------------------------------------------------------------------
# Saúde & Observabilidade
# ---------------------------------------------------------------------------


# Cada checagem de banco abre uma conexão nova. Com muitas visitas juntas (QR code numa sala),
# o /api/health sozinho passaria do limite de conexões do Postgres; 30 s de cache resolvem.
_HEALTH_DB_TTL_S = 30.0
_HEALTH_DB_LOCK = threading.Lock()
_HEALTH_DB_CACHE: tuple[float, bool, bool] | None = None


def _health_db_flags() -> tuple[bool, bool]:
    global _HEALTH_DB_CACHE
    from src.agro_db import agro_available

    with _HEALTH_DB_LOCK:
        cached = _HEALTH_DB_CACHE
        if cached is not None and time.monotonic() - cached[0] < _HEALTH_DB_TTL_S:
            return cached[1], cached[2]
        flags = (_analytics_available(), agro_available())
        _HEALTH_DB_CACHE = (time.monotonic(), *flags)
        return flags


@app.get("/api/health", tags=["Saúde & Observabilidade"])
def api_health() -> Response:
    analytics_ok, agro_ok = _health_db_flags()
    return _json_response(200, {
        "ok": True,
        "analytics_available": analytics_ok,
        "map_chat_available": _map_chat_available(),
        "agro_postgres_available": agro_ok,
        "voice_available": voice_available(),
        "tts_available": tts_available(),
        "voice_max_seconds": config_mod.VOICE_MAX_SECONDS,
        "voice_record_mode": config_mod.VOICE_RECORD_DIR is not None,
    })


# /api/llm/tracker e /api/llm/trace (perguntas e custos) ficam só no admin, protegidos por login:
# ver src/admin_routes.py.


# ---------------------------------------------------------------------------
# Sessão & Histórico (Cookie HttpOnly + CSRF)
# ---------------------------------------------------------------------------


@app.get("/api/session/history", tags=["Sessão"])
def api_session_history(request: Request, channel: str = "studio") -> Response:
    clean_channel = (channel or "studio").strip().lower()
    if clean_channel not in ALLOWED_CHANNELS:
        return _json_response(
            400,
            {"error": "Canal inválido. Use 'studio' ou 'chat'."},
            extra_headers={"Cache-Control": "no-store, private"},
        )
    existing_raw = extract_session_cookie(request.headers)
    if existing_raw:
        token_hash = hash_cookie_token(existing_raw)
        try:
            turns = SESSION_STORE.get_turns(token_hash, clean_channel)
            SESSION_STORE.touch_session(token_hash)
        except Exception as exc:
            logger.warning("Erro ao ler histórico de sessão: %s", exc)
            turns = []
        extra = {"Cache-Control": "no-store, private", "Pragma": "no-cache"}
    else:
        new_token = generate_cookie_token()
        token_hash = hash_cookie_token(new_token)
        try:
            SESSION_STORE.touch_session(token_hash)
        except Exception as exc:
            logger.warning("Erro ao criar sessão inicial: %s", exc)
        turns = []
        extra = {
            "Set-Cookie": build_set_cookie_header(new_token, secure=is_https_request(request.headers)),
            "Cache-Control": "no-store, private",
            "Pragma": "no-cache",
        }
    return _json_response(200, {"turns": turns, "channel": clean_channel, "has_session": True}, extra_headers=extra)


@app.post("/api/session/reset", tags=["Sessão"])
def api_session_reset(request: Request, raw_body: bytes = Depends(_read_raw_body)) -> Response:
    csrf_err = _csrf_error_response(request)
    if csrf_err is not None:
        return csrf_err

    channel = None
    if raw_body:
        body = _parse_json_object(raw_body[:4096])
        if body and body.get("channel") in ALLOWED_CHANNELS:
            channel = body["channel"]

    existing_raw = extract_session_cookie(request.headers)
    if existing_raw:
        try:
            SESSION_STORE.clear_session(hash_cookie_token(existing_raw), channel=channel)
        except Exception as exc:
            logger.warning("Erro ao limpar sessão anterior: %s", exc)

    extra = {"Cache-Control": "no-store, private", "Pragma": "no-cache"}
    rotated = False
    if channel is None or not existing_raw:
        new_token = generate_cookie_token()
        try:
            SESSION_STORE.touch_session(hash_cookie_token(new_token))
        except Exception as exc:
            logger.warning("Erro ao criar nova sessão rotacionada: %s", exc)
        extra["Set-Cookie"] = build_set_cookie_header(new_token, secure=is_https_request(request.headers))
        rotated = True
    return _json_response(200, {"ok": True, "rotated": rotated}, extra_headers=extra)


# ---------------------------------------------------------------------------
# Agro & Geoespacial (/api/agro/*)
# ---------------------------------------------------------------------------


@app.get("/api/agro/{endpoint:path}", tags=["Agro & Geoespacial"])
def api_agro_get(endpoint: str, request: Request) -> Response:
    from src import agro_db

    p = f"/api/agro/{endpoint}"
    qs = parse_qs(request.url.query)
    g = lambda k, d="": (qs.get(k, [d])[0] or "").strip()

    try:
        if p == "/api/agro/geojson":
            payload = agro_db.GEOJSON_PATH.read_bytes()
            return Response(
                content=payload,
                status_code=200,
                media_type="application/geo+json; charset=utf-8",
                headers={"Cache-Control": "public, max-age=86400"},
            )
        if p == "/api/agro/meta":
            return _json_response(200, agro_db.get_meta())
        if p == "/api/agro/territory-names":
            return _json_response(
                200,
                agro_db.get_territory_names(),
                extra_headers={"Cache-Control": "public, max-age=3600"},
            )
        if p == "/api/agro/methodology":
            from src.methodology import get_methodology

            return _json_response(200, get_methodology())
        if p == "/api/agro/deter-grid":
            from src.temporal import get_temporal

            year = int(g("year", "2026"))
            metric = "deter_area" if g("weight") == "area" else "deter_count"
            return _json_response(200, get_temporal({
                "metric": metric,
                "start_year": year,
                "end_year": year,
                "uf": g("uf"),
                "bioma": g("bioma"),
                "code": g("code"),
            }))
        if p == "/api/agro/states":
            return _json_response(200, agro_db.get_states_geojson())
        if p == "/api/agro/mapbiomas-tiles":
            from src.satellite import mapbiomas_tiles

            ids = [int(value) for value in g("classes").split(",") if value.isdecimal()]
            return _json_response(200, mapbiomas_tiles(int(g("year", "2025")), ids))
        if p in ("/api/agro/satellite", "/api/agro/satellite-image"):
            from src.satellite import comparison_image, get_comparison

            location = (float(g("lon")), float(g("lat")), g("date"))
            if p.endswith("-image"):
                return Response(
                    content=comparison_image(*location, g("side"), g("scene")),
                    status_code=200,
                    media_type="image/png",
                )
            return _json_response(200, get_comparison(*location))
        if p == "/api/agro/choropleth":
            codes_raw = g("codes")
            codes = [c.strip() for c in codes_raw.split(",") if c.strip()] if codes_raw else None
            return _json_response(200, agro_db.get_choropleth(
                metric=g("metric", "trase_bovinos_exposicao_5a_ha"),
                year=int(g("year", "2022")),
                uf=g("uf") or None,
                bioma=g("bioma") or None,
                codes=codes,
                grain=g("grain", "municipality"),
                strict_year=g("strict_year") == "1",
            ))
        if p == "/api/agro/flows":
            return _json_response(200, agro_db.get_flows(
                product=g("product", "bovinos"),
                year=int(g("year", "2022")),
                uf=g("uf") or None,
                origin=g("origin") or None,
                country=g("country") or None,
                limit=min(500, int(g("limit", "180"))),
                grain=g("grain", "municipality"),
                bioma=g("bioma") or None,
                strict_year=g("strict_year") == "1",
            ))
        if p == "/api/agro/focos-recentes":
            from src.recent_fires import get_recent_fires

            return _json_response(200, get_recent_fires(int(g("hours", "6")), g("uf").upper(), g("code")))
        if p == "/api/agro/deter":
            return _json_response(200, agro_db.get_deter_alerts(
                year=int(g("year", "2026")),
                bioma=g("bioma") or None,
                uf=g("uf") or None,
                code=g("code") or None,
                limit=min(15000, int(g("limit", "10000"))),
                strict_year=g("strict_year") == "1",
            ))
        if p == "/api/agro/facilities":
            return _json_response(200, agro_db.get_facilities(
                chain=g("chain", "bovinos"),
                uf=g("uf") or None,
                limit=min(15000, int(g("limit", "10000"))),
                grain=g("grain", "municipality"),
                bioma=g("bioma") or None,
                code=g("code") or None,
            ))
        if p == "/api/agro/mapbiomas":
            cls_raw = g("classes")
            cls_ids = [int(c.strip()) for c in cls_raw.split(",") if c.strip().isdigit()] if cls_raw else None
            return _json_response(200, agro_db.get_mapbiomas_coverage(
                year=int(g("year", "2025")),
                class_ids=cls_ids,
                uf=g("uf") or None,
                bioma=g("bioma") or None,
                mode=g("mode", "dominant"),
                include_series=g("include_series", "1") != "0",
            ))
        if p == "/api/agro/search":
            return _json_response(200, {
                "results": agro_db.search_municipalities(
                    g("q"),
                    uf=g("uf") or None,
                    bioma=g("bioma") or None,
                )
            })
        if p == "/api/agro/municipality":
            return _json_response(200, agro_db.get_municipality_profile(
                code=g("code"),
                year=None if g("profile") == "territory" else int(g("year", "2022")),
                strict_year=g("strict_year") == "1",
            ))
        return _json_response(404, {"error": "Endpoint /api/agro não encontrado."})
    except KeyError as exc:
        return _json_response(404, {"error": str(exc.args[0])})
    except ValueError as exc:
        return _json_response(400, {"error": str(exc)})
    except OSError as exc:
        return _json_response(503, {"error": str(exc)})
    except Exception as exc:
        return _json_response(500, {"error": f"{type(exc).__name__}: {exc}"})


@app.post("/api/agro/temporal", tags=["Agro & Geoespacial"])
def api_agro_temporal(raw_body: bytes = Depends(_read_raw_body)) -> Response:
    from src.temporal import get_temporal
    from src.dashboard.studio import build_studio_dashboard

    try:
        body = _parse_json_object(raw_body)
        if body is None:
            raise ValueError("O recorte deve ser um objeto.")
        result = get_temporal(body)
        dashboard = (
            build_studio_dashboard(result["label"], [], result, plan_with_llm=False)
            if body.get("include_dashboard", True)
            else None
        )
        return _json_response(200, {"temporal": result, "dashboard": dashboard})
    except (ValueError, TypeError) as exc:
        return _json_response(400, {"error": str(exc)})
    except Exception as exc:
        return _json_response(500, {"error": f"{type(exc).__name__}: {exc}"})


@app.post("/api/agro/territory-summary", tags=["Agro & Geoespacial"])
def api_agro_territory_summary(raw_body: bytes = Depends(_read_raw_body)) -> Response:
    from src import agro_db

    try:
        body = _parse_json_object(raw_body)
        if body is None:
            raise ValueError("O corpo da requisição deve ser um objeto JSON.")
        codes = body.get("codes")
        ufs = body.get("ufs")
        if codes is not None and not isinstance(codes, list):
            raise ValueError("O campo 'codes' deve ser uma lista.")
        if ufs is not None and not isinstance(ufs, list):
            raise ValueError("O campo 'ufs' deve ser uma lista.")
        start_year = int(body.get("start_year") or 2015)
        end_year = int(body.get("end_year") or 2025)
        result = agro_db.get_territories_summary(
            codes=codes,
            ufs=ufs,
            start_year=start_year,
            end_year=end_year,
        )
        return _json_response(200, result)
    except (ValueError, TypeError) as exc:
        return _json_response(400, {"error": str(exc)})
    except Exception as exc:
        return _json_response(500, {"error": f"{type(exc).__name__}: {exc}"})


# ---------------------------------------------------------------------------
# Mapa Trase / Rede Logística (/api/map/*)
# ---------------------------------------------------------------------------


@app.get("/api/map/{endpoint}", tags=["Mapa Trase"])
def api_map_get(endpoint: str, request: Request) -> Response:
    from src.map_demo import _network_response, load_dataset, route_for_flow

    path = f"/api/map/{endpoint}"
    network_endpoints = ("/api/map/network", "/api/map/edge")
    if path not in ("/api/map/flows", "/api/map/route", *network_endpoints):
        return Response(content=b"not found", status_code=404, media_type="text/plain")

    qs = parse_qs(request.url.query)
    try:
        if path in network_endpoints:
            status, data = _network_response(path, qs)
            return _json_response(status, data)
        if path == "/api/map/flows":
            data = load_dataset()
            return _json_response(200, {k: v for k, v in data.items() if k != "routes"})
        flow_id = qs.get("id", [""])[0]
        return _json_response(200, route_for_flow(flow_id))
    except KeyError as exc:
        return _json_response(404, {"error": exc.args[0]})
    except FileNotFoundError:
        message = (
            "CSV da Trase indisponível. Confira a configuração TRASE_SOY_MAP_SOURCE."
            if path in network_endpoints
            else "Amostra indisponível. Execute scripts/prepare_map_demo.py."
        )
        return _json_response(503, {"error": message})
    except (OSError, ValueError, TypeError) as exc:
        logger.warning("Falha no mapa: %s", exc)
        message = (
            "Não foi possível carregar a rede da Trase."
            if path in network_endpoints and "road" not in qs
            else "Não foi possível obter o trajeto. Tente novamente ou veja a ligação entre municípios."
        )
        return _json_response(503, {"error": message})


# ---------------------------------------------------------------------------
# Chat, Perguntas & Dashboards
# ---------------------------------------------------------------------------


def _ensure_response_tables_and_dashboard(
    question: str,
    payload: dict[str, Any],
    *,
    allow_extract: bool = True,
) -> dict[str, Any]:
    """Garante `tables` e `dashboard` determinísticos quando a resposta traz tabela ou série."""
    if not isinstance(payload, dict):
        return payload
    out = dict(payload)
    if allow_extract and not out.get("tables") and out.get("answer"):
        from src.agro_chat import extract_markdown_tables

        extracted = extract_markdown_tables(str(out["answer"]))
        if extracted:
            out["tables"] = extracted

    tables = out.get("tables") or []
    temporal = out.get("temporal")
    if tables or temporal:
        cur_dash = out.get("dashboard")
        cur_widgets = (cur_dash.get("widgets") or []) if isinstance(cur_dash, dict) else []
        if not isinstance(cur_dash, dict) or not cur_widgets:
            from src.dashboard.studio import build_studio_dashboard

            built = build_studio_dashboard(question, tables, temporal, plan_with_llm=False)
            if built and (not isinstance(cur_dash, dict) or built.get("widgets")):
                out["dashboard"] = built
    return out


def _run_agent_response(
    question: str,
    k: int,
    start: float,
    domain: str,
    *,
    token_hash: str | None = None,
    extra_headers: dict[str, str] | None = None,
) -> Response:
    from src.agent import ask as agent_ask, tool_call_summary

    result = agent_ask(question, k_laws=k, domain=domain)
    payload = {
        "answer": result.text,
        "domain": domain,
        "stop_reason": result.stop_reason,
        "input_tokens": result.input_tokens,
        "output_tokens": result.output_tokens,
        "seconds": round(time.perf_counter() - start, 1),
        "tool_calls": [
            {
                "label": c.label,
                "name": c.name,
                "summary": tool_call_summary(c),
                "ok": c.ok,
                "rows": c.rows,
                "seconds": c.seconds,
                "output": c.output,
            }
            for c in result.tool_calls
        ],
        "sources": [
            {"label": f"L{i}", **_law_source(source)}
            for i, source in enumerate(result.law_sources, 1)
        ],
    }
    _persist_turn(token_hash, "studio", question, payload)
    return _json_response(200, payload, extra_headers=extra_headers)


def _resolve_needs_law(body: dict, question: str) -> bool:
    """`needs_law` do corpo, se o front mandou; senão o backend pergunta ao roteador (com cache).
    Se o LLM falhar, segue sem lei buscada antes: o agro ainda pode chamar `search_laws`."""
    given = body.get("needs_law")
    if isinstance(given, bool):
        return given
    from src.ask_router import classify_needs
    from src.rag import _recent_turns

    history = body.get("history") if isinstance(body.get("history"), list) else None
    turns = _recent_turns(history, limit=1)
    needs = classify_needs(question, turns[-1][0] if turns else None)
    return bool(needs and needs["needs_law"])


@app.post("/api/ask/route", tags=["Chat & Dashboards"])
def api_ask_route(request: Request, raw_body: bytes = Depends(_read_raw_body)) -> Response:
    """Decide o agente (leis ou agro), se a pergunta precisa de lei e se a tela mergulha no globo."""
    csrf_err = _csrf_error_response(request)
    if csrf_err is not None:
        return csrf_err
    try:
        body = json.loads(raw_body or b"{}")
    except (ValueError, TypeError):
        return _json_response(400, {"error": "JSON inválido."})
    question = str(body.get("question") or "").strip() if isinstance(body, dict) else ""
    if not question:
        return _json_response(400, {"error": "Pergunta vazia."})
    from src.ask_router import route_question

    previous = body.get("previous_question")
    return _json_response(
        200, route_question(question[:600], previous if isinstance(previous, str) else None)
    )


@app.post("/api/ask", tags=["Chat & Dashboards"])
def api_ask(request: Request, raw_body: bytes = Depends(_read_raw_body)) -> Response:
    csrf_err = _csrf_error_response(request)
    if csrf_err is not None:
        return csrf_err

    from src.llm_tracker import llm_event, set_trace_io

    _, token_hash, cookie_headers = _resolve_session_cookie(request, create_if_missing=True)

    try:
        body = json.loads(raw_body or b"{}")
        question = (body.get("question") or "").strip()
        if not question:
            return _json_response(400, {"error": "Pergunta vazia."}, extra_headers=cookie_headers)
        k = max(1, min(int(body.get("k") or 6), 20))

        start = time.perf_counter()
        mode = body.get("mode", "agent")
        session_id = (
            public_session_id_from_hash(token_hash)
            if token_hash
            else (body.get("session_id") or request.headers.get("x-session-id") or "").strip()
        )
        trace_name = (
            "pergunta-legislacao"
            if mode == "laws"
            else ("mapa-soja" if mode == "map" else "chatbot-request")
        )
        set_trace_io(
            name=trace_name,
            session_id=session_id or None,
            input_data={
                "question": question,
                "mode": mode,
                "domain": (body.get("domain") or "auto").strip().lower(),
                "k": k,
                "history_turns": len(body.get("history") or []),
            },
        )
        slaughter_ranking = False
        if mode == "agro":
            from src.slaughter_ranking import parse_slaughter_ranking

            slaughter_ranking = parse_slaughter_ranking(question) is not None

        replay = ask_replay.replay_mode()
        replay_on = replay != "off" and mode in ask_replay.REPLAY_MODES and not slaughter_ranking
        if replay_on:
            loaded_replay = ask_replay.load_with_meta(mode, question, body.get("history"))
            if loaded_replay is not None:
                recorded, replay_meta = loaded_replay
                if mode != "laws":
                    recorded = _ensure_response_tables_and_dashboard(question, recorded)
                delay = ask_replay.replay_delay_seconds()
                if delay:
                    time.sleep(delay)
                answer_preview = (recorded.get("answer") or "").strip()
                event_out: dict[str, Any] = {
                    "origem": "Resposta gravada (sem IA)",
                    "resposta": answer_preview[:2000],
                }
                if replay_meta.get("original_cost_usd") is not None:
                    event_out["custo_original_usd"] = replay_meta["original_cost_usd"]
                if replay_meta.get("original_seconds") is not None:
                    event_out["tempo_original_s"] = replay_meta["original_seconds"]
                if replay_meta.get("original_calls") is not None:
                    event_out["etapas_originais"] = replay_meta["original_calls"]
                llm_event(
                    "ask_replay_hit",
                    input_data={"pergunta": question, "modo": mode},
                    output_data=event_out,
                )
                set_trace_io(
                    output_data={
                        "answer": answer_preview[:4000],
                        "replay": True,
                        "replayed": True,
                        "used_fallback_answer": bool(recorded.get("used_fallback_answer", False)),
                        "has_map_spec": bool(recorded.get("map_spec")),
                        **replay_meta,
                    }
                )
                _persist_turn(token_hash, "studio", question, recorded)
                return _json_response(200, recorded, extra_headers=cookie_headers)
            if replay == "only":
                return _json_response(
                    404,
                    {
                        "error": "O site está em modo de demonstração e esta pergunta ainda não tem resposta salva. "
                                 "Tente uma das perguntas sugeridas."
                    },
                    extra_headers=cookie_headers,
                )
        elif replay == "only" and not slaughter_ranking:
            return _json_response(
                404,
                {
                    "error": "O site está em modo de demonstração e esta pergunta ainda não tem resposta salva. "
                             "Tente uma das perguntas sugeridas."
                },
                extra_headers=cookie_headers,
            )

        thinking = bool(body.get("thinking", False))
        no_cache = (request.headers.get("x-no-cache") or "").strip() == "1"
        cache_key = None
        if mode in ("agro", "laws", "map") and not slaughter_ranking:
            cache_key = json.dumps({
                "mode": mode,
                "domain": (body.get("domain") or "auto").strip().lower(),
                "k": k,
                "thinking": thinking,
                "question": " ".join(question.lower().split()),
                "view_context": body.get("view_context"),
                "history": body.get("history"),
            }, sort_keys=True, ensure_ascii=False)
            if not no_cache:
                cached = _ask_cache_get(cache_key)
                if cached is not None:
                    cached["seconds"] = 0.0
                    cached["cached_response"] = True
                    cached_answer = (cached.get("answer") or "").strip()
                    llm_event(
                        "ask_cache_hit",
                        input_data={"pergunta": question, "modo": mode},
                        output_data={
                            "origem": "Resposta do cache (sem IA)",
                            "resposta": cached_answer[:2000],
                        },
                    )
                    set_trace_io(
                        output_data={
                            "answer": cached_answer[:4000],
                            "cached_response": True,
                            "used_fallback_answer": bool(cached.get("used_fallback_answer", False)),
                            "has_map_spec": bool(cached.get("map_spec")),
                        }
                    )
                    _persist_turn(token_hash, "studio", question, cached)
                    return _json_response(200, cached, extra_headers=cookie_headers)

        if mode == "agro":
            from src.agro_chat import ask_agro, direct_map_answer

            result = None if (slaughter_ranking or thinking) else direct_map_answer(question, body.get("view_context"))
            if result is None:
                if not OPENROUTER_API_KEY and not slaughter_ranking:
                    return _json_response(
                        503,
                        {"error": "Configure OPENROUTER_API_KEY no .env para usar o assistente IA."},
                        extra_headers=cookie_headers,
                    )
                result = ask_agro(
                    question,
                    k_laws=k,
                    view_context=body.get("view_context"),
                    history=body.get("history"),
                    thinking=thinking,
                    needs_law=_resolve_needs_law(body, question),
                )
            result["seconds"] = round(time.perf_counter() - start, 1)
            set_trace_io(
                output_data={
                    "answer": (result.get("answer") or "")[:2000],
                    "domain": result.get("domain"),
                    "views": [v.get("key") for v in (result.get("available_views") or [])],
                    "sources_count": len(result.get("sources") or []),
                    "llm_calls": result.get("llm_calls"),
                    "total_tokens": result.get("total_tokens"),
                    "used_fallback_answer": bool(result.get("used_fallback_answer", False)),
                    "has_map_spec": bool(result.get("map_spec")),
                }
            )
            if cache_key and not result.get("error") and not result.get("used_fallback_answer"):
                _ask_cache_set(cache_key, result)
            if replay_on:
                ask_replay.save(mode, question, body.get("history"), result)
            if not result.get("error"):
                _persist_turn(token_hash, "studio", question, result)
            return _json_response(200, result, extra_headers=cookie_headers)

        if mode == "map":
            if not _map_chat_available():
                return _json_response(
                    503,
                    {"error": "A consulta ao mapa requer a base da soja e o provedor de IA configurado."},
                    extra_headers=cookie_headers,
                )
            from src.map_chat import ask_map

            result = ask_map(question, k)
            result["sources"] = [_law_source(source) for source in result["sources"]]
            result["seconds"] = round(time.perf_counter() - start, 1)
            result = _ensure_response_tables_and_dashboard(question, result)
            set_trace_io(
                output_data={
                    "answer": (result.get("answer") or "")[:2000],
                    "sources_count": len(result.get("sources") or []),
                    "used_fallback_answer": False,
                    "has_map_spec": bool(result.get("map_spec")),
                }
            )
            if cache_key:
                _ask_cache_set(cache_key, result)
            if replay_on:
                ask_replay.save(mode, question, body.get("history"), result)
            _persist_turn(token_hash, "studio", question, result)
            return _json_response(200, result, extra_headers=cookie_headers)

        from src.rag import AGENT_DOMAINS, answer, build_context, resolve_domain

        domain = resolve_domain(question, (body.get("domain") or "auto").strip().lower())
        if mode == "agent" and domain in AGENT_DOMAINS:
            if not _analytics_available():
                return _json_response(
                    400,
                    {
                        "error": "O modo 'Dados + leis' requer o PostgreSQL com o schema trase carregado (python -m src.cli build-db). Selecione o modo 'Só leis' para consultar as 29 leis ambientais."
                    },
                    extra_headers=cookie_headers,
                )
            return _run_agent_response(question, k, start, domain, token_hash=token_hash, extra_headers=cookie_headers)

        law_domain = domain if domain in ("law", "beef", "soy", "mixed") else "law"
        result = answer(
            question,
            k=k,
            domain=law_domain,
            thinking=thinking,
            history=body.get("history") if isinstance(body.get("history"), list) else None,
        )
        elapsed = time.perf_counter() - start

        formatted_sources = [_law_source(source, label=f"L{i}") for i, source in enumerate(result.sources, 1)]
        law_names = ", ".join(dict.fromkeys(s.get("title", "") for s in formatted_sources[:3] if s.get("title")))
        available_views = [{
            "key": "laws",
            "label": f"Trechos da Lei ({len(formatted_sources)})",
            "summary": law_names or "Artigos das leis ambientais brasileiras",
            "what_you_see": f"{len(formatted_sources)} trecho(s) da legislação ambiental federal citados na resposta ({law_names}).",
            "what_you_receive": "Texto original dos artigos consultados e link direto para o documento oficial.",
        }] if formatted_sources else []

        payload = {
            "answer": result.text,
            "thinking": thinking,
            "thinking_steps": getattr(result, "thinking_steps", None) or [],
            "stop_reason": result.stop_reason,
            "input_tokens": result.input_tokens,
            "output_tokens": result.output_tokens,
            "seconds": round(elapsed, 1),
            "domain": result.domain,
            "context": build_context(result.sources) if result.sources else "",
            "available_views": available_views,
            "sources": formatted_sources,
        }
        set_trace_io(
            output_data={
                "answer": (result.text or "")[:2000],
                "domain": result.domain,
                "views": [v.get("key") for v in available_views],
                "sources_count": len(formatted_sources),
            }
        )
        if cache_key:
            _ask_cache_set(cache_key, payload)
        if replay_on:
            ask_replay.save(mode, question, body.get("history"), payload)
        _persist_turn(token_hash, "studio", question, payload)
        return _json_response(200, payload, extra_headers=cookie_headers)
    except Exception as exc:
        set_trace_io(ok=False, error=f"{type(exc).__name__}: {exc}")
        return _json_response(500, {"error": f"{type(exc).__name__}: {exc}"})


@app.post("/api/chat", tags=["Chat & Dashboards"])
def api_chat(request: Request, raw_body: bytes = Depends(_read_raw_body)) -> Response:
    csrf_err = _csrf_error_response(request)
    if csrf_err is not None:
        return csrf_err

    _, token_hash, cookie_headers = _resolve_session_cookie(request, create_if_missing=True)
    body = _parse_json_object(raw_body)
    if body is None:
        return _json_response(400, {"error": "Corpo JSON inválido."}, extra_headers=cookie_headers)

    if "session_id" in body and body["session_id"] is not None:
        try:
            sid = validate_session_id(body["session_id"])
        except InvalidSessionIdError as exc:
            return _json_response(400, {"error": str(exc)}, extra_headers=cookie_headers)
    elif token_hash:
        sid = public_session_id_from_hash(token_hash)
    else:
        sid = generate_session_id()

    raw_msg = body.get("message")
    if raw_msg is None:
        raw_msg = body.get("question")
    message = raw_msg if isinstance(raw_msg, str) else ""

    try:
        k = max(1, min(int(body.get("k") or 6), 20))
    except (TypeError, ValueError):
        k = 6
    domain = str(body.get("domain") or "auto").strip().lower() or "auto"
    mode = str(body.get("mode") or "agent").strip().lower() or "agent"

    try:
        from src.pipeline.chat import handle_message

        session = SESSION_MANAGER.get_or_create(sid)
        payload = handle_message(
            session,
            message,
            domain=domain,
            k=k,
            mode=mode,
        )
        if message.strip():
            _persist_turn(token_hash, "chat", message, payload)
        return _json_response(200, payload, extra_headers=cookie_headers)
    except Exception:
        return _json_response(200, {
            "answer": "Não consegui concluir o atendimento desta mensagem devido a um erro interno.",
            "intent": "question",
            "session_id": sid,
            "dashboards": [],
            "tool_calls": [],
            "sources": [],
            "warnings": ["Erro interno ao processar a mensagem."],
            "seconds": 0.0,
            "trace_id": "",
        }, extra_headers=cookie_headers)


@app.post("/api/dashboard", tags=["Chat & Dashboards"])
def api_dashboard(raw_body: bytes = Depends(_read_raw_body)) -> Response:
    """Gera um painel completo com o agente de dashboard (Orquestrador → Dados → Dashboard → Revisor)."""
    from src.llm_tracker import llm_event, set_trace_io

    try:
        body = _parse_json_object(raw_body) or {}
        question = (body.get("question") or "").strip()
        if not question:
            return _json_response(400, {"error": "Pergunta vazia."})
        if not _analytics_available():
            return _json_response(503, {"error": "O painel completo precisa do schema trase no PostgreSQL (rode python -m src.cli build-db)."})
        set_trace_io(name="painel-dashboard", input_data={"question": question})
        chat_context = body.get("context") if isinstance(body.get("context"), dict) else None
        cached = get_cached_dashboard(question, chat_context)
        if cached is not None:
            cached_title = cached["title"] or question
            cached_url = f"/dashboards/{cached['filename']}"
            llm_event(
                "dashboard_cache_hit",
                input_data={"pergunta": question},
                output_data={
                    "origem": "Painel do cache (sem IA)",
                    "titulo": cached_title,
                    "url": cached_url,
                },
            )
            set_trace_io(
                output_data={
                    "title": cached_title,
                    "answer": f"Painel reaproveitado do cache: {cached_title}",
                    "url": cached_url,
                    "cached_response": True,
                }
            )
            return _json_response(200, {
                "status": "done",
                "url": cached_url,
                "title": cached_title,
                "domain": cached["domain"],
                "seconds": 0.0,
                "revisions": 0,
                "cached": True,
            })
        if ask_replay.replay_mode() == "only":
            # Modo só respostas gravadas (testes/demonstração): nunca gerar painel novo, que chama a IA.
            return _json_response(404, {"error": "O site está em modo de demonstração e este painel ainda não foi gerado."})
        if body.get("async") is True:
            # Responde na hora; o frontend acompanha as etapas em GET /api/dashboard/status/<job_id>.
            key = dashboard_cache_key(question, chat_context)
            status, payload = _dashboard_status_payload(key, _dashboard_job(question, chat_context))
            return _json_response(status, payload)
        result = _dashboard_job(question, chat_context).result(timeout=600)
        if not result.output_path:
            return _json_response(500, {"error": "O agente não gerou o arquivo do painel."})
        title = result.spec.title if getattr(result.spec, "title", None) else result.plan.dashboard_goal
        set_trace_io(output_data={"title": title, "domain": result.domain, "revisions": result.revisions_used})
        return _json_response(200, {
            "url": f"/dashboards/{Path(result.output_path).name}",
            "title": title,
            "domain": result.domain,
            "seconds": round(result.seconds, 1),
            "revisions": result.revisions_used,
            "cached": False,
        })
    except Exception as exc:
        logger.exception("Erro em POST /api/dashboard")
        set_trace_io(ok=False, error=f"{type(exc).__name__}: {exc}")
        return _json_response(500, {"error": f"{type(exc).__name__}: {exc}"})


@app.get("/api/dashboard/status/{job_id}", tags=["Chat & Dashboards"])
def api_dashboard_status(job_id: str) -> Response:
    """Etapa atual de um painel pedido com `async: true` (202 em andamento, 200 pronto ou com erro)."""
    if not DASH_JOB_ID_RE.fullmatch(job_id or ""):
        return _json_response(400, {"error": "Identificador de painel inválido."})
    with _DASH_LOCK:
        fut = _DASH_JOBS.get(job_id)
    if fut is None:
        return _json_response(404, {"error": "Painel não encontrado. Peça a geração de novo."})
    status, payload = _dashboard_status_payload(job_id, fut)
    return _json_response(status, payload)


# ---------------------------------------------------------------------------
# Voz Multimodal (STT, TTS e Gravação para Avaliação)
# ---------------------------------------------------------------------------


@app.post("/api/voice", tags=["Voz Multimodal"])
def api_voice(request: Request, raw_body: bytes = Depends(_read_raw_body)) -> Response:
    audio, content_type, err_resp = _validate_wav_body(request, raw_body)
    if err_resp is not None or audio is None:
        return err_resp or _json_response(400, {"error": "Corpo de áudio vazio."})
    if not voice_available():
        return _json_response(
            503,
            {"error": "Entrada por voz indisponível (configure GEMINI_API_KEY ou o fallback do OpenRouter)."},
        )
    try:
        result = ouvir_pergunta(audio, content_type)
        via = f"{result.provedor}/{result.modelo}" if result.provedor else result.modelo
        if result.fallback_motivo:
            print(f"[voice] fallback acionado ({result.fallback_motivo})")
        print(f"[voice] {result.segundos:.2f}s | {via} | {result.transcricao}")
        return _json_response(200, result.to_dict())
    except VoiceError as exc:
        return _json_response(exc.http_status, {"error": str(exc)})
    except Exception as exc:
        return _json_response(502, {"error": f"Falha ao processar áudio: {type(exc).__name__}: {exc}"})


@app.post("/api/voice/speak", tags=["Voz Multimodal"])
def api_voice_speak(raw_body: bytes = Depends(_read_raw_body)) -> Response:
    if not tts_available():
        return _json_response(
            503,
            {"error": "Leitura em voz indisponível (configure GEMINI_API_KEY ou o fallback do OpenRouter)."},
        )
    body = _parse_json_object(raw_body)
    if body is None:
        return _json_response(400, {"error": "Corpo JSON inválido."})

    text = body.get("text")
    if not isinstance(text, str) or not text.strip():
        return _json_response(400, {"error": "Texto vazio para leitura."})

    start = time.perf_counter()
    try:
        fala = sintetizar_fala(text)
        elapsed = round(time.perf_counter() - start, 2)
        if fala.fallback_motivo:
            print(f"[voice-tts] fallback acionado ({fala.fallback_motivo})")
        print(f"[voice-tts] {elapsed:.2f}s | {fala.provedor}/{fala.modelo} | {len(fala.audio)} bytes")
        return Response(
            content=fala.audio,
            status_code=200,
            media_type=fala.mime,
            headers={"X-Voice-Provider": fala.provedor},
        )
    except VoiceError as exc:
        return _json_response(exc.http_status, {"error": str(exc)})
    except Exception as exc:
        return _json_response(502, {"error": f"Falha ao gerar áudio: {type(exc).__name__}: {exc}"})


@app.get("/api/voice/record/questions", tags=["Voz Multimodal"])
def api_voice_record_questions() -> Response:
    rec_dir = config_mod.VOICE_RECORD_DIR
    if rec_dir is None:
        return _json_response(404, {"error": "Modo de gravação para avaliação está desligado."})
    questions = load_eval_questions()
    for q in questions:
        q["recorded"] = (Path(rec_dir) / f"{q['id']}.wav").is_file()
    return _json_response(200, {"record_dir": str(rec_dir), "questions": questions})


def _save_voice_recording(request: Request, qid: str, raw_body: bytes) -> Response:
    rec_dir = config_mod.VOICE_RECORD_DIR
    if rec_dir is None:
        return _json_response(403, {"error": "Modo de gravação para avaliação está desligado (defina VOICE_RECORD_DIR)."})

    clean_qid = (qid or "").strip()
    if not clean_qid or not QUESTION_ID_RE.fullmatch(clean_qid) or clean_qid not in _valid_question_ids():
        return _json_response(400, {"error": "ID de pergunta inválido ou inexistente no arquivo de avaliação."})

    audio, _, err_resp = _validate_wav_body(request, raw_body)
    if err_resp is not None or audio is None:
        return err_resp or _json_response(400, {"error": "Corpo de áudio vazio."})

    root = Path(rec_dir).resolve()
    root.mkdir(parents=True, exist_ok=True)
    target = (root / f"{clean_qid}.wav").resolve()
    try:
        target.relative_to(root)
    except ValueError:
        return _json_response(400, {"error": "Caminho de gravação inválido."})

    target.write_bytes(audio)
    print(f"[voice-record] salvo {target.name} ({len(audio)} bytes)")
    return _json_response(200, {"saved": True, "id": clean_qid, "bytes": len(audio)})


@app.post("/api/voice/record", tags=["Voz Multimodal"])
def api_voice_record_query(request: Request, id: str = "", raw_body: bytes = Depends(_read_raw_body)) -> Response:
    return _save_voice_recording(request, id, raw_body)


@app.post("/api/voice/record/{qid:path}", tags=["Voz Multimodal"])
def api_voice_record_path(request: Request, qid: str, raw_body: bytes = Depends(_read_raw_body)) -> Response:
    return _save_voice_recording(request, qid, raw_body)


# ---------------------------------------------------------------------------
# Entrypoint Uvicorn
# ---------------------------------------------------------------------------


def serve(port: int = 8000, *, preload: bool = True, host: str = "127.0.0.1") -> None:
    if preload:
        from src.embeddings import get_model

        print("Carregando modelo de embeddings...")
        get_model()
    print(f"Abra http://{host}:{port}  (documentação API: http://{host}:{port}/docs | Ctrl+C para parar)")
    try:
        uvicorn.run(app, host=host, port=port, log_level="info")
    except KeyboardInterrupt:
        print("\nServidor parado.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Servidor FastAPI/Uvicorn do chatbot e mapa.")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()
    serve(args.port, preload=False, host=args.host)
