"""Servidor local mínimo para testar o chatbot e os dashboards pelo navegador.

Uso: python -m src.cli serve   (abre em http://127.0.0.1:8000)

- GET  /                        -> página web/agro_map.html (chat + mapa + gráficos)
- GET  /chat                    -> página web/index.html (chat do pipeline de dashboards)
- GET  /dashboards/<nome>.html  -> serve HTML estático apenas de DASHBOARD_OUTPUT_DIR
- POST /api/ask   -> {"question": "...", "k": 6, "mode": "agro"|"agent"|"laws"|"map", ...}
- POST /api/chat  -> pipeline com sessão ({"session_id", "message", "domain", "k"})
- POST /api/dashboard -> {"question": "..."} gera um painel com o agente de dashboard
Só escuta em 127.0.0.1 (acessível apenas nesta máquina).
"""

import argparse
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
import contextvars
import importlib.util
import threading
import json
import logging
from pathlib import Path
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, parse_qsl, urlparse, urlsplit

import src.config as config_mod
from src import admin_auth, ask_replay
from src.admin_stats import get_openrouter_credits, load_admin_stats
from src.config import DUCKDB_PATH, OPENROUTER_API_KEY, PROJECT_ROOT
from src.dashboard.cache import dashboard_cache_key, get_cached_dashboard, save_cached_dashboard
# O agente e o pipeline de chat carregam o DuckDB: são importados só quando usados (ver /api/chat),
# para o servidor subir também no modo jurídico, sem a base analítica.
from src.pipeline.session import (
    InvalidSessionIdError,
    SessionManager,
    generate_session_id,
    validate_session_id,
)
from src.rag import AGENT_DOMAINS, answer, build_context, resolve_domain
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

INDEX_HTML = PROJECT_ROOT / "web" / "index.html"
WEB_ROOT = PROJECT_ROOT / "web"
GLOBE_ROOT = WEB_ROOT / "globo"
LANDING_HTML = WEB_ROOT / "landing.html"
QUESTIONS_JSONL = PROJECT_ROOT / "eval" / "perguntas.jsonl"
DASHBOARD_FILENAME_RE = re.compile(r"^[A-Za-z0-9_\-]+\.html$")
QUESTION_ID_RE = re.compile(r"^[A-Za-z0-9_\-]+$")

logger = logging.getLogger(__name__)

SESSION_MANAGER = SessionManager()

# Painéis do agente de dashboard, só sob demanda (clique, abrir o canvas ou hover no cartão). Um trabalho por
# (pergunta normalizada, contexto): chamadas repetidas esperam o mesmo trabalho. Além da memória, painéis prontos
# ficam em outputs/dashboards/cache.json (src/dashboard/cache.py) e sobrevivem a reinícios do servidor.
_DASH_POOL = ThreadPoolExecutor(max_workers=2, thread_name_prefix="dashboard")
_DASH_JOBS: dict = {}
_DASH_LOCK = threading.Lock()
_DASH_MAX_CACHED = 40


def _result_is_cacheable(result) -> bool:
    """Painel com arquivo existente e pelo menos um componente (falha ou painel vazio não vale como pronto)."""
    path = getattr(result, "output_path", None)
    spec = getattr(result, "spec", None)
    return bool(path and Path(path).is_file() and getattr(spec, "widgets", None))


def _run_and_cache_dashboard(question: str, chat_context: dict | None):
    from src.dashboard.orchestrator import generate_dashboard

    result = generate_dashboard(question, chat_context=chat_context)
    if _result_is_cacheable(result):
        title = getattr(result.spec, "title", "") or getattr(getattr(result, "plan", None), "dashboard_goal", "")
        save_cached_dashboard(question, chat_context, output_path=result.output_path, title=title,
                              domain=getattr(result, "domain", "auto"))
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
            fut = _DASH_POOL.submit(contextvars.copy_context().run, _run_and_cache_dashboard, question, chat_context)
            _DASH_JOBS[key] = fut
            while len(_DASH_JOBS) > _DASH_MAX_CACHED:
                _DASH_JOBS.pop(next(iter(_DASH_JOBS)))
    return fut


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
_ASK_CACHE_TTL_SECONDS = 900.0
_ASK_CACHE_MAX_ITEMS = 32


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
    return importlib.util.find_spec("duckdb") is not None and DUCKDB_PATH.is_file()


def _map_chat_available() -> bool:
    from src.map_network import source_path

    return bool(OPENROUTER_API_KEY) and source_path().is_file()


def _law_source(source, label: str | None = None):
    metadata = source["metadata"]
    out = {
        "title": source["title"], "artigo": metadata.get("artigo"),
        "parte": metadata.get("parte"), "partes": metadata.get("partes"),
        "excerpt": (source.get("content") or "")[:600],
        "url": source["url"], "score": float(source["score"]),
        "semantic_rank": source.get("semantic_rank"), "keyword_rank": source.get("keyword_rank"),
    }
    if label:
        out["label"] = label
    return out


class Handler(BaseHTTPRequestHandler):
    def _handle_agro_get(self) -> bool:
        parsed = urlsplit(self.path)
        p = parsed.path
        if p in ("/mapa", "/mapa/"):
            self.send_response(302)
            self.send_header("Location", "/explorar")
            self.end_headers()
            return True
        # Página principal = landing (web/landing.html). Perguntas com mapa/gráfico seguem para o
        # globo (front-v2, já compilado em web/globo), servido em /globo/. O Studio fica em /studio;
        # endereços antigos "/?view=..." continuam abrindo o Studio.
        query = parse_qs(parsed.query)
        legacy_studio = bool({"view", "metric"} & set(query))
        if p in ("/", "/index.html") and not legacy_studio and LANDING_HTML.is_file():
            self._send(200, "text/html; charset=utf-8", LANDING_HTML.read_bytes())
            return True
        if p in ("/globo", "/globo/", "/globo/index.html") and (GLOBE_ROOT / "index.html").is_file():
            self._send(200, "text/html; charset=utf-8", (GLOBE_ROOT / "index.html").read_bytes())
            return True
        landing_asset = re.fullmatch(r"/(css|js)/([A-Za-z0-9_-]+\.(?:css|js))", p)
        if landing_asset:
            folder, name = landing_asset.groups()
            target = WEB_ROOT / folder / name
            ctype = "text/css; charset=utf-8" if name.endswith(".css") else "text/javascript; charset=utf-8"
            if not target.is_file():
                self._send(404, "text/plain; charset=utf-8", b"not found")
                return True
            self._send(200, ctype, target.read_bytes())
            return True
        landing_image = re.fullmatch(r"/img/([A-Za-z0-9_-]+\.(?:jpg|png|webp))", p)
        if landing_image:
            name = landing_image.group(1)
            target = WEB_ROOT / "img" / name
            if not target.is_file():
                self._send(404, "text/plain; charset=utf-8", b"not found")
                return True
            ctype = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}[name.rsplit(".", 1)[1]]
            self._send(200, ctype, target.read_bytes(), extra_headers={"Cache-Control": "public, max-age=604800"})
            return True
        if p.startswith("/globo/assets/"):
            name = p[len("/globo/assets/"):]
            target = (GLOBE_ROOT / "assets" / name).resolve()
            ctype = {".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
                     ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json"}.get(target.suffix)
            if "/" in name or ".." in name or not ctype or not target.is_file() \
                    or GLOBE_ROOT.resolve() not in target.parents:
                self._send(404, "text/plain; charset=utf-8", b"not found")
                return True
            self._send(200, ctype, target.read_bytes())
            return True
        assets = {
            "/": ("studio.html", "text/html; charset=utf-8"),
            "/index.html": ("studio.html", "text/html; charset=utf-8"),
            "/studio": ("studio.html", "text/html; charset=utf-8"),
            "/studio/": ("studio.html", "text/html; charset=utf-8"),
            "/studio.css": ("studio.css", "text/css; charset=utf-8"),
            "/studio.js": ("studio.js", "text/javascript; charset=utf-8"),
            "/product.css": ("product.css", "text/css; charset=utf-8"),
            "/product.js": ("product.js", "text/javascript; charset=utf-8"),
            "/timeline.js": ("timeline.js", "text/javascript; charset=utf-8"),
            "/methodology.js": ("methodology.js", "text/javascript; charset=utf-8"),
            "/map_layers.js": ("map_layers.js", "text/javascript; charset=utf-8"),
            "/map_layers.css": ("map_layers.css", "text/css; charset=utf-8"),
            "/metodologia": ("methodology.html", "text/html; charset=utf-8"),
            "/metodologia/": ("methodology.html", "text/html; charset=utf-8"),
            "/explorar": ("agro_map.html", "text/html; charset=utf-8"),
            "/explorar/": ("agro_map.html", "text/html; charset=utf-8"),
            "/explorar/agro_map.css": ("agro_map.css", "text/css; charset=utf-8"),
            "/explorar/agro_map.js": ("agro_map.js", "text/javascript; charset=utf-8"),
            "/explorar/ufs.geojson": ("data/ufs.geojson", "application/geo+json; charset=utf-8"),
            "/favicon.svg": ("favicon.svg", "image/svg+xml"),
            "/favicon.ico": ("favicon.svg", "image/svg+xml"),
        }
        if p in assets:
            name, ctype = assets[p]
            self._send(200, ctype, (WEB_ROOT / name).read_bytes())
            return True
        if not p.startswith("/api/agro/"):
            return False
        from src import agro_db
        qs = parse_qs(parsed.query)
        g = lambda k, d="": (qs.get(k, [d])[0] or "").strip()
        try:
            if p == "/api/agro/geojson":
                payload = agro_db.GEOJSON_PATH.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "application/geo+json; charset=utf-8")
                self.send_header("Content-Length", str(len(payload)))
                self.send_header("Cache-Control", "public, max-age=86400")
                self.end_headers()
                self.wfile.write(payload)
                return True
            if p == "/api/agro/meta":
                self._json(200, agro_db.get_meta())
                return True
            if p == "/api/agro/methodology":
                from src.methodology import get_methodology

                self._json(200, get_methodology())
                return True
            if p == "/api/agro/deter-grid":
                from src.temporal import get_temporal

                year = int(g("year", "2026"))
                metric = "deter_area" if g("weight") == "area" else "deter_count"
                self._json(200, get_temporal({"metric": metric, "start_year": year, "end_year": year,
                                             "uf": g("uf"), "bioma": g("bioma"), "code": g("code")}))
                return True
            if p == "/api/agro/states":
                self._json(200, agro_db.get_states_geojson())
                return True
            if p == "/api/agro/mapbiomas-tiles":
                from src.satellite import mapbiomas_tiles

                ids = [int(value) for value in g("classes").split(",") if value.isdecimal()]
                self._json(200, mapbiomas_tiles(int(g("year", "2025")), ids))
                return True
            if p in ("/api/agro/satellite", "/api/agro/satellite-image"):
                from src.satellite import comparison_image, get_comparison

                location = (float(g("lon")), float(g("lat")), g("date"))
                if p.endswith("-image"):
                    self._send(200, "image/png", comparison_image(*location, g("side"), g("scene")))
                else:
                    self._json(200, get_comparison(*location))
                return True
            if p == "/api/agro/choropleth":
                codes_raw = g("codes")
                codes = [c.strip() for c in codes_raw.split(",") if c.strip()] if codes_raw else None
                self._json(200, agro_db.get_choropleth(
                    metric=g("metric", "trase_bovinos_exposicao_5a_ha"),
                    year=int(g("year", "2022")),
                    uf=g("uf") or None,
                    bioma=g("bioma") or None,
                    codes=codes,
                    grain=g("grain", "municipality"),
                    strict_year=g("strict_year") == "1",
                ))
                return True
            if p == "/api/agro/flows":
                self._json(200, agro_db.get_flows(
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
                return True
            if p == "/api/agro/focos-recentes":
                from src.recent_fires import get_recent_fires

                self._json(200, get_recent_fires(int(g("hours", "6")), g("uf").upper(), g("code")))
                return True
            if p == "/api/agro/deter":
                self._json(200, agro_db.get_deter_alerts(
                    year=int(g("year", "2026")),
                    bioma=g("bioma") or None,
                    uf=g("uf") or None,
                    code=g("code") or None,
                    limit=min(15000, int(g("limit", "10000"))),
                    strict_year=g("strict_year") == "1",
                ))
                return True
            if p == "/api/agro/facilities":
                self._json(200, agro_db.get_facilities(
                    chain=g("chain", "bovinos"),
                    uf=g("uf") or None,
                    limit=min(15000, int(g("limit", "10000"))),
                    grain=g("grain", "municipality"),
                    bioma=g("bioma") or None,
                ))
                return True
            if p == "/api/agro/mapbiomas":
                cls_raw = g("classes")
                cls_ids = [int(c.strip()) for c in cls_raw.split(",") if c.strip().isdigit()] if cls_raw else None
                self._json(200, agro_db.get_mapbiomas_coverage(
                    year=int(g("year", "2025")),
                    class_ids=cls_ids,
                    uf=g("uf") or None,
                    bioma=g("bioma") or None,
                    mode=g("mode", "dominant"),
                    include_series=g("include_series", "1") != "0",
                ))
                return True
            if p == "/api/agro/search":
                self._json(200, {"results": agro_db.search_municipalities(
                    g("q"),
                    uf=g("uf") or None,
                    bioma=g("bioma") or None,
                )})
                return True
            if p == "/api/agro/municipality":
                self._json(200, agro_db.get_municipality_profile(
                    code=g("code"),
                    year=None if g("profile") == "territory" else int(g("year", "2022")),
                    strict_year=g("strict_year") == "1",
                ))
                return True
            self._json(404, {"error": "Endpoint /api/agro não encontrado."})
            return True
        except KeyError as exc:
            self._json(404, {"error": str(exc.args[0])})
            return True
        except ValueError as exc:
            self._json(400, {"error": str(exc)})
            return True
        except (BrokenPipeError, ConnectionResetError):
            return True
        except OSError as exc:
            self._json(503, {"error": str(exc)})
            return True
        except Exception as exc:
            self._json(500, {"error": f"{type(exc).__name__}: {exc}"})
            return True

    def _client_ip(self) -> str:
        addr = getattr(self, "client_address", None)
        if isinstance(addr, (tuple, list)) and addr:
            return str(addr[0] or "").strip() or "127.0.0.1"
        return "127.0.0.1"

    def _admin_security_headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        headers = {
            "Cache-Control": "no-store, private",
            "Pragma": "no-cache",
            "X-Frame-Options": "DENY",
        }
        if extra:
            headers.update(extra)
        return headers

    def _redirect(self, location: str, extra_headers: dict[str, str] | None = None) -> None:
        self.send_response(302)
        self.send_header("Location", location)
        self.send_header("Content-Length", "0")
        self.send_header("X-Content-Type-Options", "nosniff")
        for key, value in self._admin_security_headers(extra_headers).items():
            self.send_header(key, value)
        self.end_headers()

    def _handle_admin_get(self, parsed) -> bool:
        p = parsed.path
        admin_page_routes = ("/admin", "/admin/")
        monitor_page_routes = ("/monitor", "/monitor/")
        page_routes = admin_page_routes + monitor_page_routes
        login_routes = ("/admin/login", "/admin/login/")
        api_routes = ("/api/llm/tracker", "/api/llm/trace", "/api/admin/stats", "/api/admin/credits")
        if p not in page_routes and p not in login_routes and p != "/monitor.js" and p not in api_routes:
            return False

        sec_headers = self._admin_security_headers()
        if not admin_auth.is_admin_enabled():
            if p in api_routes:
                self._json(404, {"error": "not found"}, extra_headers=sec_headers)
            else:
                self._send(404, "text/plain; charset=utf-8", b"not found", extra_headers=sec_headers)
            return True

        authed = admin_auth.is_authenticated(self.headers)
        if p in login_routes:
            if authed:
                self._redirect("/admin")
            else:
                self._send(
                    200,
                    "text/html; charset=utf-8",
                    (WEB_ROOT / "admin_login.html").read_bytes(),
                    extra_headers=sec_headers,
                )
            return True

        if p in page_routes:
            if not authed:
                if p in monitor_page_routes:
                    self._send(404, "text/plain; charset=utf-8", b"not found", extra_headers=sec_headers)
                else:
                    self._redirect("/admin/login")
            else:
                self._send(
                    200,
                    "text/html; charset=utf-8",
                    (WEB_ROOT / "monitor.html").read_bytes(),
                    extra_headers=sec_headers,
                )
            return True

        if p == "/monitor.js":
            if not authed:
                self._send(404, "text/plain; charset=utf-8", b"not found", extra_headers=sec_headers)
            else:
                self._send(
                    200,
                    "text/javascript; charset=utf-8",
                    (WEB_ROOT / "monitor.js").read_bytes(),
                    extra_headers=sec_headers,
                )
            return True

        if not authed:
            self._json(404, {"error": "not found"}, extra_headers=sec_headers)
            return True

        if p == "/api/admin/stats":
            self._json(200, load_admin_stats(), extra_headers=sec_headers)
            return True

        if p == "/api/admin/credits":
            self._json(200, get_openrouter_credits(), extra_headers=sec_headers)
            return True

        if p == "/api/llm/tracker":
            from src.llm_tracker import get_events, summarize_events

            qs = parse_qs(parsed.query)
            trace_id = (qs.get("trace_id", [""])[0] or "").strip() or None
            stage = (qs.get("stage", [""])[0] or "").strip() or None
            try:
                raw_limit = int((qs.get("limit", ["200"])[0] or "200"))
            except ValueError:
                raw_limit = 200
            limit = max(1, min(500, raw_limit))
            events = get_events(trace_id=trace_id, limit=limit, stage=stage)
            self._json(200, {"events": events, "summary": summarize_events(events)}, extra_headers=sec_headers)
            return True

        if p == "/api/llm/trace":
            from src.llm_tracker import get_trace_detail

            qs = parse_qs(parsed.query)
            trace_id = (qs.get("id", [""])[0] or qs.get("trace_id", [""])[0] or "").strip()
            if not trace_id:
                self._json(400, {"error": "Parâmetro 'id' é obrigatório."}, extra_headers=sec_headers)
                return True
            detail = get_trace_detail(trace_id)
            if detail is None:
                self._json(404, {"error": "Pergunta não encontrada."}, extra_headers=sec_headers)
                return True
            self._json(200, detail, extra_headers=sec_headers)
            return True

        return False

    def _handle_admin_post(self, clean_path: str) -> bool:
        login_paths = ("/admin/login", "/admin/login/", "/api/admin/login")
        logout_paths = ("/admin/logout", "/admin/logout/", "/api/admin/logout")
        if clean_path not in login_paths and clean_path not in logout_paths:
            return False

        sec_headers = self._admin_security_headers()
        if not admin_auth.is_admin_enabled():
            self._json(404, {"error": "not found"}, extra_headers=sec_headers)
            return True

        if not self._check_csrf():
            return True

        ct = (self.headers.get("Content-Type") or "").lower()
        accept = (self.headers.get("Accept") or "").lower()
        wants_json = "application/json" in ct or "application/json" in accept or clean_path.startswith("/api/")
        secure = is_https_request(self.headers)
        ip = self._client_ip()

        if clean_path in logout_paths:
            cookie = admin_auth.build_admin_clear_cookie(secure=secure)
            admin_auth.log_logout(ip)
            if wants_json:
                self._json(
                    200,
                    {"ok": True, "redirect": "/admin/login"},
                    extra_headers=self._admin_security_headers({"Set-Cookie": cookie}),
                )
            else:
                self._redirect("/admin/login", extra_headers={"Set-Cookie": cookie})
            return True

        try:
            raw_len = int(self.headers.get("Content-Length", 0) or 0)
        except (TypeError, ValueError):
            raw_len = 0
        raw_bytes = self.rfile.read(min(max(raw_len, 0), 4096)) if raw_len > 0 else b""
        password = ""
        if "application/x-www-form-urlencoded" in ct:
            try:
                form = dict(parse_qsl(raw_bytes.decode("utf-8", errors="ignore"), keep_blank_values=True))
                if isinstance(form.get("password"), str):
                    password = form["password"]
            except Exception:
                password = ""
        else:
            try:
                data = json.loads(raw_bytes or b"{}")
                if isinstance(data, dict) and isinstance(data.get("password"), str):
                    password = data["password"]
            except Exception:
                password = ""

        locked, retry_after = admin_auth.LOGIN_LIMITER.check_locked(ip)
        if locked:
            admin_auth.log_login_blocked(ip, retry_after)
            mins = max(1, (retry_after + 59) // 60)
            msg = f"Muitas tentativas incorretas. Tente novamente em {mins} minuto(s)."
            extra = self._admin_security_headers({"Retry-After": str(retry_after)})
            if wants_json:
                self._json(429, {"error": msg, "retry_after": retry_after}, extra_headers=extra)
            else:
                self._send(429, "text/plain; charset=utf-8", msg.encode("utf-8"), extra_headers=extra)
            return True

        if not admin_auth.verify_password(password):
            locked_now, attempts, retry_after = admin_auth.LOGIN_LIMITER.record_failure(ip)
            admin_auth.log_login_failure(ip, attempts, locked_now)
            if locked_now:
                msg = "Muitas tentativas incorretas. Acesso bloqueado por 15 minutos."
                extra = self._admin_security_headers({"Retry-After": str(retry_after)})
                if wants_json:
                    self._json(429, {"error": msg, "retry_after": retry_after}, extra_headers=extra)
                else:
                    self._send(429, "text/plain; charset=utf-8", msg.encode("utf-8"), extra_headers=extra)
            else:
                remaining = max(0, admin_auth.MAX_FAILED_ATTEMPTS - attempts)
                msg = "Senha incorreta."
                if wants_json:
                    self._json(401, {"error": msg, "attempts_remaining": remaining}, extra_headers=sec_headers)
                else:
                    self._send(401, "text/plain; charset=utf-8", msg.encode("utf-8"), extra_headers=sec_headers)
            return True

        admin_auth.LOGIN_LIMITER.record_success(ip)
        admin_auth.log_login_success(ip)
        token = admin_auth.create_session_token()
        cookie = admin_auth.build_admin_set_cookie(token, secure=secure)
        if wants_json:
            self._json(
                200,
                {"ok": True, "redirect": "/admin"},
                extra_headers=self._admin_security_headers({"Set-Cookie": cookie}),
            )
        else:
            self._redirect("/admin", extra_headers={"Set-Cookie": cookie})
        return True

    def do_GET(self):
        parsed = urlsplit(self.path)
        if self._handle_admin_get(parsed):
            return
        clean_path = parsed.path
        if self._handle_agro_get():
            return
        from src.map_demo import handle_map_get
        if handle_map_get(self):
            return
        if clean_path == "/api/health":
            from src.agro_db import agro_available
            return self._json(200, {
                "ok": True,
                "analytics_available": _analytics_available(),
                "map_chat_available": _map_chat_available(),
                "agro_postgres_available": agro_available(),
                "voice_available": voice_available(),
                "tts_available": tts_available(),
                "voice_max_seconds": config_mod.VOICE_MAX_SECONDS,
                "voice_record_mode": config_mod.VOICE_RECORD_DIR is not None,
            })
        if clean_path == "/api/voice/record/questions":
            return self._handle_voice_record_questions()
        if clean_path == "/api/session/history":
            return self._handle_session_history()
        if clean_path in ("/chat", "/chat/"):
            return self._send(200, "text/html; charset=utf-8", INDEX_HTML.read_bytes())
        if clean_path.startswith("/dashboards/"):
            dash_file = resolve_dashboard_path(self.path)
            if dash_file is None:
                return self._send(404, "text/plain", b"not found")
            return self._send(200, "text/html; charset=utf-8", dash_file.read_bytes())
        return self._send(404, "text/plain", b"not found")

    def do_POST(self):
        clean_path, _, _ = self.path.partition("?")
        if self._handle_admin_post(clean_path):
            return
        from src.llm_tracker import llm_trace

        with llm_trace(
            trace_id=self.headers.get("X-Trace-Id") or None,
            route=f"POST {self.path}",
            session_id=self.headers.get("X-Session-Id") or "",
        ):
            self._handle_post()

    def _handle_post(self):
        clean_path, _, _ = self.path.partition("?")
        if self._handle_admin_post(clean_path):
            return
        if clean_path == "/api/voice":
            return self._handle_voice()
        if clean_path == "/api/voice/speak":
            return self._handle_voice_speak()
        if clean_path == "/api/voice/record" or clean_path.startswith("/api/voice/record/"):
            return self._handle_voice_record()
        if clean_path == "/api/session/reset":
            return self._handle_session_reset()
        if clean_path == "/api/chat":
            return self._handle_chat()
        if clean_path == "/api/dashboard":
            return self._handle_dashboard()
        if clean_path == "/api/agro/temporal":
            return self._temporal()
        if clean_path != "/api/ask":
            return self._send(404, "text/plain", b"not found")
        if not self._check_csrf():
            return
        from src.llm_tracker import llm_event, set_trace_io

        _, token_hash, cookie_headers = self._resolve_session_cookie(create_if_missing=True)

        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            question = (body.get("question") or "").strip()
            if not question:
                return self._json(400, {"error": "Pergunta vazia."}, extra_headers=cookie_headers)
            k = max(1, min(int(body.get("k") or 6), 20))

            start = time.perf_counter()
            mode = body.get("mode", "agent")
            session_id = (
                public_session_id_from_hash(token_hash)
                if token_hash
                else (body.get("session_id") or self.headers.get("X-Session-Id") or "").strip()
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
            # Respostas gravadas (ASK_REPLAY): testes da interface sem gastar tokens.
            replay = ask_replay.replay_mode()
            replay_on = replay != "off" and mode in ask_replay.REPLAY_MODES and not slaughter_ranking
            if replay_on:
                recorded = ask_replay.load(mode, question, body.get("history"))
                if recorded is not None:
                    llm_event("ask_replay_hit", input_data={"question": question}, output_data={"replayed": True})
                    set_trace_io(
                        output_data={
                            "answer": (recorded.get("answer") or "")[:1200],
                            "replayed": True,
                            "used_fallback_answer": bool(recorded.get("used_fallback_answer", False)),
                            "has_map_spec": bool(recorded.get("map_spec")),
                        }
                    )
                    self._persist_turn(token_hash, "studio", question, recorded)
                    return self._json(200, recorded, extra_headers=cookie_headers)
                if replay == "only":
                    return self._json(404, {
                        "error": "Sem resposta gravada para esta pergunta (ASK_REPLAY=only). "
                                 "Rode com ASK_REPLAY=1 para gravar."
                    }, extra_headers=cookie_headers)
            no_cache = (self.headers.get("X-No-Cache") or "").strip() == "1"
            cache_key = None
            if mode in ("agro", "laws", "map") and not slaughter_ranking:
                cache_key = json.dumps({
                    "mode": mode,
                    "domain": (body.get("domain") or "auto").strip().lower(),
                    "k": k,
                    "question": " ".join(question.lower().split()),
                    "view_context": body.get("view_context"),
                    "history": body.get("history"),
                }, sort_keys=True, ensure_ascii=False)
                if not no_cache:
                    cached = _ask_cache_get(cache_key)
                    if cached is not None:
                        cached["seconds"] = 0.0
                        cached["cached_response"] = True
                        llm_event(
                            "ask_cache_hit",
                            input_data={"question": question},
                            output_data={"cached_response": True},
                        )
                        set_trace_io(
                            output_data={
                                "answer": (cached.get("answer") or "")[:1200],
                                "cached_response": True,
                                "used_fallback_answer": bool(cached.get("used_fallback_answer", False)),
                                "has_map_spec": bool(cached.get("map_spec")),
                            }
                        )
                        self._persist_turn(token_hash, "studio", question, cached)
                        return self._json(200, cached, extra_headers=cookie_headers)

            if mode == "agro":
                if not OPENROUTER_API_KEY and not slaughter_ranking:
                    return self._json(503, {"error": "Configure OPENROUTER_API_KEY no .env para usar o assistente IA."}, extra_headers=cookie_headers)
                from src.agro_chat import ask_agro
                result = ask_agro(
                    question,
                    k_laws=k,
                    view_context=body.get("view_context"),
                    history=body.get("history"),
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
                if cache_key and not result.get("error"):
                    _ask_cache_set(cache_key, result)
                if replay_on:
                    ask_replay.save(mode, question, body.get("history"), result)
                if not result.get("error"):
                    self._persist_turn(token_hash, "studio", question, result)
                return self._json(200, result, extra_headers=cookie_headers)
            if mode == "map":
                if not _map_chat_available():
                    return self._json(503, {"error": "A consulta ao mapa requer a base da soja e o provedor de IA configurado."}, extra_headers=cookie_headers)
                from src.map_chat import ask_map
                result = ask_map(question, k)
                result["sources"] = [_law_source(source) for source in result["sources"]]
                result["seconds"] = round(time.perf_counter() - start, 1)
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
                self._persist_turn(token_hash, "studio", question, result)
                return self._json(200, result, extra_headers=cookie_headers)

            from src.rag import AGENT_DOMAINS, answer, build_context, resolve_domain
            domain = resolve_domain(question, (body.get("domain") or "auto").strip().lower())
            if mode == "agent" and domain in AGENT_DOMAINS:
                if not _analytics_available():
                    return self._json(400, {
                        "error": "O modo 'Dados + leis' requer o DuckDB e os dados em data/raw/. Selecione o modo 'Só leis' para consultar as 29 leis ambientais."
                    }, extra_headers=cookie_headers)
                return self._agent(question, k, start, domain, token_hash=token_hash, extra_headers=cookie_headers)
            # No modo só-leis, consultas sobre a cadeia sem DuckDB usam o prompt jurídico quando o roteador retornar "auto" ou dados puros.
            law_domain = domain if domain in ("law", "beef", "soy", "mixed") else "law"
            result = answer(question, k=k, domain=law_domain)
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
            self._persist_turn(token_hash, "studio", question, payload)
            self._json(200, payload, extra_headers=cookie_headers)
        except Exception as e:  # mostra o erro na página em vez de derrubar o servidor
            set_trace_io(ok=False, error=f"{type(e).__name__}: {e}")
            self._json(500, {"error": f"{type(e).__name__}: {e}"})

    def _read_wav_body(self) -> tuple[bytes | None, str]:
        """Valida Content-Type e Content-Length antes de ler o corpo WAV."""
        raw_ct = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
        if raw_ct not in ALLOWED_WAV_MIMES:
            self._json(415, {"error": "Formato não suportado. Envie áudio WAV (Content-Type: audio/wav)."})
            return None, raw_ct

        raw_len = self.headers.get("Content-Length")
        try:
            content_length = int(raw_len) if raw_len is not None else 0
        except (TypeError, ValueError):
            self._json(400, {"error": "Content-Length inválido."})
            return None, raw_ct

        if content_length <= 0:
            self._json(400, {"error": "Corpo de áudio vazio."})
            return None, raw_ct

        limit = max_audio_bytes()
        if content_length > limit:
            self._json(413, {
                "error": f"Áudio acima do limite de {config_mod.VOICE_MAX_SECONDS}s ({content_length} > {limit} bytes)."
            })
            return None, raw_ct

        audio = self.rfile.read(content_length)
        if not audio:
            self._json(400, {"error": "Corpo de áudio vazio."})
            return None, raw_ct
        return audio, raw_ct

    def _handle_voice(self):
        audio, content_type = self._read_wav_body()
        if audio is None:
            return
        if not voice_available():
            return self._json(503, {"error": "Entrada por voz indisponível (configure GEMINI_API_KEY ou o fallback do OpenRouter)."})
        try:
            result = ouvir_pergunta(audio, content_type)
            via = f"{result.provedor}/{result.modelo}" if result.provedor else result.modelo
            if result.fallback_motivo:
                print(f"[voice] fallback acionado ({result.fallback_motivo})")
            print(f"[voice] {result.segundos:.2f}s | {via} | {result.transcricao}")
            return self._json(200, result.to_dict())
        except VoiceError as exc:
            return self._json(exc.http_status, {"error": str(exc)})
        except Exception as exc:
            return self._json(502, {"error": f"Falha ao processar áudio: {type(exc).__name__}: {exc}"})

    def _handle_voice_speak(self):
        if not tts_available():
            return self._json(503, {"error": "Leitura em voz indisponível (configure GEMINI_API_KEY ou o fallback do OpenRouter)."})
        try:
            raw_len = int(self.headers.get("Content-Length", 0) or 0)
            body = json.loads(self.rfile.read(raw_len) or b"{}") if raw_len > 0 else {}
            if not isinstance(body, dict):
                return self._json(400, {"error": "Corpo JSON inválido."})
        except Exception:
            return self._json(400, {"error": "Corpo JSON inválido."})

        text = body.get("text")
        if not isinstance(text, str) or not text.strip():
            return self._json(400, {"error": "Texto vazio para leitura."})

        start = time.perf_counter()
        try:
            fala = sintetizar_fala(text)
            elapsed = round(time.perf_counter() - start, 2)
            if fala.fallback_motivo:
                print(f"[voice-tts] fallback acionado ({fala.fallback_motivo})")
            print(f"[voice-tts] {elapsed:.2f}s | {fala.provedor}/{fala.modelo} | {len(fala.audio)} bytes")
            return self._send(200, fala.mime, fala.audio, extra_headers={"X-Voice-Provider": fala.provedor})
        except VoiceError as exc:
            return self._json(exc.http_status, {"error": str(exc)})
        except Exception as exc:
            return self._json(502, {"error": f"Falha ao gerar áudio: {type(exc).__name__}: {exc}"})

    def _handle_voice_record_questions(self):
        rec_dir = config_mod.VOICE_RECORD_DIR
        if rec_dir is None:
            return self._json(404, {"error": "Modo de gravação para avaliação está desligado."})
        questions = load_eval_questions()
        for q in questions:
            q["recorded"] = (Path(rec_dir) / f"{q['id']}.wav").is_file()
        return self._json(200, {
            "record_dir": str(rec_dir),
            "questions": questions,
        })

    def _handle_voice_record(self):
        rec_dir = config_mod.VOICE_RECORD_DIR
        if rec_dir is None:
            return self._json(403, {"error": "Modo de gravação para avaliação está desligado (defina VOICE_RECORD_DIR)."})

        parsed = urlparse(self.path)
        qid = ""
        if parsed.path.startswith("/api/voice/record/"):
            qid = parsed.path[len("/api/voice/record/"):].strip()
        else:
            qs = parse_qs(parsed.query)
            qid = (qs.get("id") or [""])[0].strip()

        if not qid or not QUESTION_ID_RE.fullmatch(qid) or qid not in _valid_question_ids():
            return self._json(400, {"error": "ID de pergunta inválido ou inexistente no arquivo de avaliação."})

        audio, _ = self._read_wav_body()
        if audio is None:
            return

        root = Path(rec_dir).resolve()
        root.mkdir(parents=True, exist_ok=True)
        target = (root / f"{qid}.wav").resolve()
        try:
            target.relative_to(root)
        except ValueError:
            return self._json(400, {"error": "Caminho de gravação inválido."})

        target.write_bytes(audio)
        print(f"[voice-record] salvo {target.name} ({len(audio)} bytes)")
        return self._json(200, {"saved": True, "id": qid, "bytes": len(audio)})

    def _resolve_session_cookie(self, *, create_if_missing: bool = True) -> tuple[str | None, str | None, dict[str, str]]:
        raw = extract_session_cookie(self.headers)
        if raw:
            return raw, hash_cookie_token(raw), {}
        if not create_if_missing:
            return None, None, {}
        new_token = generate_cookie_token()
        cookie_hdr = build_set_cookie_header(new_token, secure=is_https_request(self.headers))
        return new_token, hash_cookie_token(new_token), {"Set-Cookie": cookie_hdr}

    def _check_csrf(self) -> bool:
        ok, msg = verify_same_origin(self.headers)
        if not ok:
            self._json(403, {"error": msg}, extra_headers={"Cache-Control": "no-store, private"})
            return False
        return True

    def _persist_turn(self, token_hash: str | None, channel: str, question: str, payload: dict) -> None:
        if not token_hash:
            return
        try:
            SESSION_STORE.append_turn(token_hash, channel, question, payload)
        except Exception as exc:
            logger.warning("Falha ao persistir histórico da sessão (%s): %s", channel, exc)

    def _handle_session_history(self):
        parsed = urlsplit(self.path)
        qs = parse_qs(parsed.query)
        channel = (qs.get("channel", ["studio"])[0] or "studio").strip().lower()
        if channel not in ALLOWED_CHANNELS:
            return self._json(
                400,
                {"error": "Canal inválido. Use 'studio' ou 'chat'."},
                extra_headers={"Cache-Control": "no-store, private"},
            )
        existing_raw = extract_session_cookie(self.headers)
        if existing_raw:
            token_hash = hash_cookie_token(existing_raw)
            try:
                turns = SESSION_STORE.get_turns(token_hash, channel)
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
                "Set-Cookie": build_set_cookie_header(new_token, secure=is_https_request(self.headers)),
                "Cache-Control": "no-store, private",
                "Pragma": "no-cache",
            }
        return self._json(200, {"turns": turns, "channel": channel, "has_session": True}, extra_headers=extra)

    def _handle_session_reset(self):
        if not self._check_csrf():
            return
        channel = None
        try:
            length = int(self.headers.get("Content-Length", 0) or 0)
            if length > 0:
                body = json.loads(self.rfile.read(min(length, 4096)) or b"{}")
                if isinstance(body, dict) and body.get("channel") in ALLOWED_CHANNELS:
                    channel = body["channel"]
        except Exception:
            channel = None

        existing_raw = extract_session_cookie(self.headers)
        if existing_raw:
            try:
                # Limpa o canal específico ou toda a sessão anterior
                SESSION_STORE.clear_session(hash_cookie_token(existing_raw), channel=channel)
            except Exception as exc:
                logger.warning("Erro ao limpar sessão anterior: %s", exc)

        # Rotaciona o cookie ao resetar conversa (mitigação de session fixation) quando limpa tudo
        # ou quando não havia cookie válido.
        extra = {"Cache-Control": "no-store, private", "Pragma": "no-cache"}
        rotated = False
        if channel is None or not existing_raw:
            new_token = generate_cookie_token()
            try:
                SESSION_STORE.touch_session(hash_cookie_token(new_token))
            except Exception as exc:
                logger.warning("Erro ao criar nova sessão rotacionada: %s", exc)
            extra["Set-Cookie"] = build_set_cookie_header(new_token, secure=is_https_request(self.headers))
            rotated = True
        return self._json(200, {"ok": True, "rotated": rotated}, extra_headers=extra)

    def _handle_chat(self):
        if not self._check_csrf():
            return
        _, token_hash, cookie_headers = self._resolve_session_cookie(create_if_missing=True)
        try:
            raw_bytes = self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}"
            body = json.loads(raw_bytes)
            if not isinstance(body, dict):
                return self._json(400, {"error": "Corpo JSON inválido."}, extra_headers=cookie_headers)
        except Exception:
            return self._json(400, {"error": "Corpo JSON inválido."}, extra_headers=cookie_headers)

        if "session_id" in body and body["session_id"] is not None:
            try:
                sid = validate_session_id(body["session_id"])
            except InvalidSessionIdError as exc:
                return self._json(400, {"error": str(exc)}, extra_headers=cookie_headers)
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
                self._persist_turn(token_hash, "chat", message, payload)
            return self._json(200, payload, extra_headers=cookie_headers)
        except Exception:
            return self._json(200, {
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

    def _handle_dashboard(self):
        """Gera um painel completo com o agente de dashboard (Orquestrador → Dados → Dashboard → Revisor)."""
        from src.llm_tracker import llm_event, set_trace_io

        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            question = (body.get("question") or "").strip() if isinstance(body, dict) else ""
            if not question:
                return self._json(400, {"error": "Pergunta vazia."})
            if not _analytics_available():
                return self._json(503, {"error": "O painel completo precisa da base DuckDB (Trase) em data/processed/."})
            set_trace_io(name="painel-dashboard", input_data={"question": question})
            chat_context = body.get("context") if isinstance(body.get("context"), dict) else None
            cached = get_cached_dashboard(question, chat_context)
            if cached is not None:  # painel já gerado antes (inclusive antes de reiniciar o servidor): sem LLM
                llm_event("dashboard_cache_hit", input_data={"question": question}, output_data={"cached_response": True})
                set_trace_io(output_data={"title": cached["title"] or question, "cached_response": True})
                return self._json(200, {
                    "url": f"/dashboards/{cached['filename']}",
                    "title": cached["title"] or question,
                    "domain": cached["domain"],
                    "seconds": 0.0,
                    "revisions": 0,
                    "cached": True,
                })
            if ask_replay.replay_mode() == "only":
                return self._json(
                    404,
                    {"error": "Sem painel em cache para esta pergunta (ASK_REPLAY=only)."},
                )
            result = _dashboard_job(question, chat_context).result(timeout=600)
            if not result.output_path:
                return self._json(500, {"error": "O agente não gerou o arquivo do painel."})
            title = result.spec.title if getattr(result.spec, "title", None) else result.plan.dashboard_goal
            set_trace_io(output_data={"title": title, "domain": result.domain, "revisions": result.revisions_used})
            return self._json(200, {
                "url": f"/dashboards/{Path(result.output_path).name}",
                "title": title,
                "domain": result.domain,
                "seconds": round(result.seconds, 1),
                "revisions": result.revisions_used,
                "cached": False,
            })
        except Exception as exc:
            logger.exception("Erro em POST /api/dashboard")
            return self._json(500, {"error": f"{type(exc).__name__}: {exc}"})

    def _temporal(self):
        from src.temporal import get_temporal
        from src.dashboard.studio import build_studio_dashboard

        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            if not isinstance(body, dict):
                raise ValueError("O recorte deve ser um objeto.")
            result = get_temporal(body)
            dashboard = build_studio_dashboard(result["label"], [], result, plan_with_llm=False)
            return self._json(200, {"temporal": result, "dashboard": dashboard})
        except (ValueError, TypeError) as exc:
            return self._json(400, {"error": str(exc)})
        except Exception as exc:
            return self._json(500, {"error": f"{type(exc).__name__}: {exc}"})

    def _agent(self, question, k, start, domain, *, token_hash: str | None = None, extra_headers: dict[str, str] | None = None):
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
                {"label": c.label, "name": c.name, "summary": tool_call_summary(c),
                 "ok": c.ok, "rows": c.rows, "seconds": c.seconds, "output": c.output}
                for c in result.tool_calls
            ],
            "sources": [
                {"label": f"L{i}", **_law_source(source)}
                for i, source in enumerate(result.law_sources, 1)
            ],
        }
        self._persist_turn(token_hash, "studio", question, payload)
        self._json(200, payload, extra_headers=extra_headers)

    def _json(self, status, data, extra_headers: dict[str, str] | None = None):
        self._send(
            status,
            "application/json; charset=utf-8",
            json.dumps(data, ensure_ascii=False).encode("utf-8"),
            extra_headers=extra_headers,
        )

    def _send(self, status, content_type, payload: bytes, extra_headers: dict[str, str] | None = None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("X-Content-Type-Options", "nosniff")
        extra = extra_headers or {}
        if content_type.startswith(("text/html", "text/css", "text/javascript")) and not any(
            k.lower() == "cache-control" for k in extra
        ):
            self.send_header("Cache-Control", "no-store")
        for key, value in extra.items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, fmt, *args):
        print(f"[web] {self.command} {self.path} -> {args[1] if len(args) > 1 else ''}")


def serve(port: int = 8000, *, preload: bool = True) -> None:
    if preload:
        from src.embeddings import get_model
        if importlib.util.find_spec("duckdb") is not None:
            from src.database import ensure_database
            ensure_database()
        print("Carregando modelo de embeddings...")
        get_model()
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"Abra http://127.0.0.1:{port}  (Ctrl+C para parar)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor parado.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Servidor local do chatbot e mapa.")
    parser.add_argument("--port", type=int, default=8000)
    serve(parser.parse_args().port, preload=False)
