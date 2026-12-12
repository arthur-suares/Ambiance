"""Rotas do painel administrativo (/admin) no servidor FastAPI.

Tudo aqui é protegido pela sessão de admin (src/admin_auth.py):
- sem ADMIN_PASSWORD_HASH/ADMIN_SECRET configurados, todo o admin responde 404;
- sem sessão válida, páginas vão para /admin/login e APIs respondem 404 (não revelam que existem).
Isso inclui /api/llm/tracker e /api/llm/trace, que mostram perguntas e custos.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl

from fastapi import APIRouter, Request, Response

from src import admin_auth
from src.admin_health import load_health
from src.admin_stats import get_openrouter_credits, load_admin_stats
from src.config import BACKEND_ROOT
from src.session_store import is_https_request, verify_same_origin

WEB_ROOT = BACKEND_ROOT / "admin"
router = APIRouter(include_in_schema=False)

_SEC_HEADERS = {
    "Cache-Control": "no-store, private",
    "Pragma": "no-cache",
    "X-Frame-Options": "DENY",
}


def _headers(extra: dict[str, str] | None = None) -> dict[str, str]:
    out = dict(_SEC_HEADERS)
    if extra:
        out.update(extra)
    return out


def _json(status: int, data: Any, extra: dict[str, str] | None = None) -> Response:
    return Response(
        content=json.dumps(data, ensure_ascii=False).encode("utf-8"),
        status_code=status,
        media_type="application/json; charset=utf-8",
        headers=_headers(extra),
    )


def _file(path: Path, media_type: str) -> Response:
    return Response(content=path.read_bytes(), media_type=media_type, headers=_headers())


def _not_found(api: bool = False) -> Response:
    if api:
        return _json(404, {"error": "not found"})
    return Response(content=b"not found", status_code=404, media_type="text/plain; charset=utf-8", headers=_headers())


def _redirect(location: str, extra: dict[str, str] | None = None) -> Response:
    return Response(status_code=302, headers=_headers({"Location": location, **(extra or {})}))


def _client_ip(request: Request) -> str:
    # IP real da conexão (não um cabeçalho que o cliente possa falsificar).
    return (request.client.host if request.client else "") or "127.0.0.1"


def _authed(request: Request) -> bool:
    return admin_auth.is_authenticated(request.headers)


# ---------------------------------------------------------------- páginas


@router.get("/admin/login")
@router.get("/admin/login/")
def admin_login_page(request: Request) -> Response:
    if not admin_auth.is_admin_enabled():
        return _not_found()
    if _authed(request):
        return _redirect("/admin")
    return _file(WEB_ROOT / "admin_login.html", "text/html; charset=utf-8")


@router.get("/admin")
@router.get("/admin/")
def admin_page(request: Request) -> Response:
    if not admin_auth.is_admin_enabled():
        return _not_found()
    if not _authed(request):
        return _redirect("/admin/login")
    return _file(WEB_ROOT / "monitor.html", "text/html; charset=utf-8")


@router.get("/monitor")
@router.get("/monitor/")
def monitor_page(request: Request) -> Response:
    if not admin_auth.is_admin_enabled() or not _authed(request):
        return _not_found()
    return _file(WEB_ROOT / "monitor.html", "text/html; charset=utf-8")


@router.get("/monitor.js")
def monitor_js(request: Request) -> Response:
    if not admin_auth.is_admin_enabled() or not _authed(request):
        return _not_found()
    return _file(WEB_ROOT / "monitor.js", "text/javascript; charset=utf-8")


@router.get("/health.js")
def health_js(request: Request) -> Response:
    if not admin_auth.is_admin_enabled() or not _authed(request):
        return _not_found()
    return _file(WEB_ROOT / "health.js", "text/javascript; charset=utf-8")


# Estilos do admin e da tela de login (sem dados; a tela de login precisa deles antes de entrar).
@router.get("/admin-base.css")
def admin_base_css() -> Response:
    if not admin_auth.is_admin_enabled():
        return _not_found()
    return _file(WEB_ROOT / "admin-base.css", "text/css; charset=utf-8")


@router.get("/product.css")
def product_css() -> Response:
    if not admin_auth.is_admin_enabled():
        return _not_found()
    return _file(WEB_ROOT / "product.css", "text/css; charset=utf-8")


# Atalho de teclado (Shift + A) carregado pela landing e pelo globo.
@router.get("/atalho-admin.js")
def admin_shortcut_js() -> Response:
    if not admin_auth.is_admin_enabled():
        return Response(content=b"", media_type="text/javascript; charset=utf-8", headers=_headers())
    return _file(WEB_ROOT / "atalho-admin.js", "text/javascript; charset=utf-8")


# ---------------------------------------------------------------- APIs protegidas


@router.get("/api/admin/stats")
def api_admin_stats(request: Request) -> Response:
    if not admin_auth.is_admin_enabled() or not _authed(request):
        return _not_found(api=True)
    return _json(200, load_admin_stats())


@router.get("/api/admin/health")
def api_admin_health(request: Request) -> Response:
    if not admin_auth.is_admin_enabled() or not _authed(request):
        return _not_found(api=True)
    return _json(200, load_health())


@router.get("/api/admin/credits")
def api_admin_credits(request: Request) -> Response:
    if not admin_auth.is_admin_enabled() or not _authed(request):
        return _not_found(api=True)
    return _json(200, get_openrouter_credits())


@router.get("/api/llm/tracker")
def api_llm_tracker(request: Request, trace_id: str = "", stage: str = "", limit: str = "200") -> Response:
    if not admin_auth.is_admin_enabled() or not _authed(request):
        return _not_found(api=True)
    from src.llm_tracker import get_events, summarize_events

    try:
        raw_limit = int(limit or "200")
    except ValueError:
        raw_limit = 200
    events = get_events(
        trace_id=trace_id.strip() or None,
        limit=max(1, min(500, raw_limit)),
        stage=stage.strip() or None,
    )
    return _json(200, {"events": events, "summary": summarize_events(events)})


@router.get("/api/llm/trace")
def api_llm_trace(request: Request, id: str = "", trace_id: str = "") -> Response:
    if not admin_auth.is_admin_enabled() or not _authed(request):
        return _not_found(api=True)
    from src.llm_tracker import get_trace_detail

    tid = (id or trace_id).strip()
    if not tid:
        return _json(400, {"error": "Parâmetro 'id' é obrigatório."})
    detail = get_trace_detail(tid)
    if detail is None:
        return _json(404, {"error": "Pergunta não encontrada."})
    return _json(200, detail)


# ---------------------------------------------------------------- login / logout


async def _read_password(request: Request) -> str:
    raw = (await request.body())[:4096]
    ctype = (request.headers.get("content-type") or "").lower()
    try:
        if "application/x-www-form-urlencoded" in ctype:
            form = dict(parse_qsl(raw.decode("utf-8", errors="ignore"), keep_blank_values=True))
            value = form.get("password")
        else:
            data = json.loads(raw or b"{}")
            value = data.get("password") if isinstance(data, dict) else None
    except Exception:
        value = None
    return value if isinstance(value, str) else ""


def _wants_json(request: Request) -> bool:
    ctype = (request.headers.get("content-type") or "").lower()
    accept = (request.headers.get("accept") or "").lower()
    return "application/json" in ctype or "application/json" in accept or request.url.path.startswith("/api/")


def _csrf_block(request: Request) -> Response | None:
    ok, msg = verify_same_origin(request.headers)
    return None if ok else _json(403, {"error": msg})


@router.post("/admin/logout")
@router.post("/admin/logout/")
@router.post("/api/admin/logout")
def admin_logout(request: Request) -> Response:
    if not admin_auth.is_admin_enabled():
        return _not_found(api=True)
    blocked = _csrf_block(request)
    if blocked is not None:
        return blocked
    cookie = admin_auth.build_admin_clear_cookie(secure=is_https_request(request.headers))
    admin_auth.log_logout(_client_ip(request))
    if _wants_json(request):
        return _json(200, {"ok": True, "redirect": "/admin/login"}, {"Set-Cookie": cookie})
    return _redirect("/admin/login", {"Set-Cookie": cookie})


@router.post("/admin/login")
@router.post("/admin/login/")
@router.post("/api/admin/login")
async def admin_login(request: Request) -> Response:
    if not admin_auth.is_admin_enabled():
        return _not_found(api=True)
    blocked = _csrf_block(request)
    if blocked is not None:
        return blocked

    wants_json = _wants_json(request)
    ip = _client_ip(request)
    password = await _read_password(request)

    def _text(status: int, msg: str, extra: dict[str, str] | None = None) -> Response:
        return Response(content=msg.encode("utf-8"), status_code=status,
                        media_type="text/plain; charset=utf-8", headers=_headers(extra))

    locked, retry_after = admin_auth.LOGIN_LIMITER.check_locked(ip)
    if locked:
        admin_auth.log_login_blocked(ip, retry_after)
        mins = max(1, (retry_after + 59) // 60)
        msg = f"Muitas tentativas incorretas. Tente novamente em {mins} minuto(s)."
        extra = {"Retry-After": str(retry_after)}
        return _json(429, {"error": msg, "retry_after": retry_after}, extra) if wants_json else _text(429, msg, extra)

    if not admin_auth.get_admin_password_hash():
        msg = "Admin sem senha definida. No servidor, rode: python scripts/definir_senha_admin.py"
        return _json(503, {"error": msg}) if wants_json else _text(503, msg)

    if not admin_auth.verify_password(password):
        locked_now, attempts, retry_after = admin_auth.LOGIN_LIMITER.record_failure(ip)
        admin_auth.log_login_failure(ip, attempts, locked_now)
        if locked_now:
            msg = "Muitas tentativas incorretas. Acesso bloqueado por 15 minutos."
            extra = {"Retry-After": str(retry_after)}
            return _json(429, {"error": msg, "retry_after": retry_after}, extra) if wants_json else _text(429, msg, extra)
        remaining = max(0, admin_auth.MAX_FAILED_ATTEMPTS - attempts)
        msg = "Senha incorreta."
        return _json(401, {"error": msg, "attempts_remaining": remaining}) if wants_json else _text(401, msg)

    admin_auth.LOGIN_LIMITER.record_success(ip)
    admin_auth.log_login_success(ip)
    cookie = admin_auth.build_admin_set_cookie(
        admin_auth.create_session_token(), secure=is_https_request(request.headers)
    )
    if wants_json:
        return _json(200, {"ok": True, "redirect": "/admin"}, {"Set-Cookie": cookie})
    return _redirect("/admin", {"Set-Cookie": cookie})
