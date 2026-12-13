"""Testes de autenticação, segurança e estatísticas da área administrativa (/admin)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
import json
from pathlib import Path
import re

import bcrypt
import pytest

from urllib import error as urllib_error

from src import admin_auth, admin_routes, admin_stats, config, web
from src.admin_stats import compute_admin_stats

PROJECT_ROOT = Path(__file__).resolve().parents[2]


def _call_handler(
    method: str,
    path: str,
    *,
    body: dict | None = None,
    raw_body: bytes | None = None,
    headers: dict[str, str] | None = None,
    client_ip: str = "127.0.0.1",
):
    """Chama o servidor FastAPI (web.app) e devolve status, cabeçalhos, cookies, corpo e JSON."""
    from fastapi.testclient import TestClient

    if raw_body is not None:
        payload_bytes = raw_body
    elif body is not None:
        payload_bytes = json.dumps(body).encode("utf-8")
    else:
        payload_bytes = b""

    req_headers = {"Host": "127.0.0.1:8000"}
    if body is not None and raw_body is None:
        req_headers["Content-Type"] = "application/json"
    if headers:
        req_headers.update(headers)

    # Cliente novo por chamada: os cookies só vão quando o teste manda (como antes).
    client = TestClient(web.app, base_url="http://127.0.0.1:8000", client=(client_ip, 54321),
                        follow_redirects=False)
    resp = client.request(method, path, content=payload_bytes or None, headers=req_headers)

    captured: dict = {
        "status": resp.status_code,
        "headers": {k.lower(): v for k, v in resp.headers.items()},
        "set_cookies": resp.headers.get_list("set-cookie"),
        "body": resp.content,
    }
    try:
        captured["json"] = json.loads(captured["body"].decode("utf-8"))
    except Exception:
        captured["json"] = None
    return captured


def _extract_cookie_value(set_cookie_header: str, name: str = admin_auth.ADMIN_COOKIE_NAME) -> str:
    jar = SimpleCookie()
    jar.load(set_cookie_header)
    return jar[name].value


@pytest.fixture
def admin_env(monkeypatch):
    password = "SenhaSuperSegura!2026"
    pw_hash = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=4)).decode("utf-8")
    secret = "a" * 64
    monkeypatch.setenv("ADMIN_PASSWORD_HASH", pw_hash)
    monkeypatch.setenv("ADMIN_SECRET", secret)
    admin_auth.reset_rate_limiter()
    yield {"password": password, "hash": pw_hash, "secret": secret}
    admin_auth.reset_rate_limiter()


def test_admin_closed_when_disabled(monkeypatch):
    monkeypatch.setenv("ADMIN_DISABLED", "1")
    for path in (
        "/admin",
        "/admin/",
        "/admin/login",
        "/monitor",
        "/monitor/",
        "/monitor.js",
        "/api/llm/tracker",
        "/api/llm/trace?id=abc",
        "/api/admin/stats",
        "/api/admin/credits",
    ):
        res = _call_handler("GET", path)
        assert res["status"] == 404, f"esperava 404 em GET {path}, veio {res['status']}"
    assert _call_handler("POST", "/admin/login", body={"password": "qualquer"})["status"] == 404


def test_admin_without_password_hash_refuses_every_login(monkeypatch):
    monkeypatch.delenv("ADMIN_PASSWORD_HASH", raising=False)
    monkeypatch.delenv("ADMIN_SECRET", raising=False)
    monkeypatch.delenv("ADMIN_DISABLED", raising=False)
    admin_auth.reset_rate_limiter()
    assert _call_handler("GET", "/admin")["status"] == 302
    assert _call_handler("GET", "/api/admin/stats")["status"] == 404
    res = _call_handler("POST", "/api/admin/login", body={"password": "qualquer"})
    assert res["status"] == 503
    assert "set-cookie" not in res["headers"]
    admin_auth.reset_rate_limiter()


def test_definir_senha_admin_grava_hash_sem_apagar_o_env(tmp_path):
    from scripts.definir_senha_admin import gravar

    env = tmp_path / ".env"
    env.write_text("OUTRA=1\nADMIN_PASSWORD_HASH='antigo'\n", encoding="utf-8")
    gravar(env, "senha-de-teste-123")
    linhas = dict(l.split("=", 1) for l in env.read_text(encoding="utf-8").splitlines())
    assert linhas["OUTRA"] == "1"
    assert bcrypt.checkpw(b"senha-de-teste-123", linhas["ADMIN_PASSWORD_HASH"].strip("'").encode())
    segredo = linhas["ADMIN_SECRET"]
    assert len(segredo) >= 64
    gravar(env, "outra-senha-456")  # trocar a senha mantém o segredo
    assert f"ADMIN_SECRET={segredo}" in env.read_text(encoding="utf-8")


def test_unauthenticated_redirects_pages_and_returns_404_on_apis(admin_env):
    for page in ("/admin", "/admin/"):
        res = _call_handler("GET", page)
        assert res["status"] == 302
        assert res["headers"]["location"] == "/admin/login"

    login_res = _call_handler("GET", "/admin/login")
    assert login_res["status"] == 200
    assert "Entrar" in login_res["body"].decode("utf-8")

    for hidden_path in (
        "/monitor",
        "/monitor/",
        "/monitor.js",
        "/api/llm/tracker",
        "/api/llm/trace?id=trace-1",
        "/api/admin/stats",
        "/api/admin/credits",
    ):
        res = _call_handler("GET", hidden_path)
        assert res["status"] == 404, f"esperava 404 em {hidden_path}"


def test_rate_limiting_after_five_failures_and_audit_log_no_password(admin_env, caplog, monkeypatch):
    fake_now = [1_700_000_000.0]
    monkeypatch.setattr(admin_auth.time, "time", lambda: fake_now[0])

    wrong_pw = "senha-errada-super-secreta"
    ip_blocked = "10.0.0.1"

    with caplog.at_level("INFO", logger="ambiance.admin"):
        for attempt in range(1, 5):
            r = _call_handler(
                "POST",
                "/admin/login",
                body={"password": wrong_pw},
                client_ip=ip_blocked,
                headers={"Origin": "http://127.0.0.1:8000"},
            )
            assert r["status"] == 401
            assert r["json"]["attempts_remaining"] == 5 - attempt

        # 5ª senha errada aciona o bloqueio de 15 min
        r5 = _call_handler(
            "POST",
            "/admin/login",
            body={"password": wrong_pw},
            client_ip=ip_blocked,
            headers={"Origin": "http://127.0.0.1:8000"},
        )
        assert r5["status"] == 429
        assert int(r5["headers"]["retry-after"]) == admin_auth.LOCKOUT_SECONDS

        # Mesmo com a senha CORRETA, o IP bloqueado segue recusado
        r_correct_while_locked = _call_handler(
            "POST",
            "/admin/login",
            body={"password": admin_env["password"]},
            client_ip=ip_blocked,
            headers={"Origin": "http://127.0.0.1:8000"},
        )
        assert r_correct_while_locked["status"] == 429

        # Outro IP não é afetado
        r_other_ip = _call_handler(
            "POST",
            "/admin/login",
            body={"password": admin_env["password"]},
            client_ip="10.0.0.2",
            headers={"Origin": "http://127.0.0.1:8000"},
        )
        assert r_other_ip["status"] == 200

        # Após 15 minutos + 1 segundo, o IP volta a conseguir entrar
        fake_now[0] += admin_auth.LOCKOUT_SECONDS + 1
        r_unblocked = _call_handler(
            "POST",
            "/admin/login",
            body={"password": admin_env["password"]},
            client_ip=ip_blocked,
            headers={"Origin": "http://127.0.0.1:8000"},
        )
        assert r_unblocked["status"] == 200

    joined_logs = "\n".join(rec.getMessage() for rec in caplog.records)
    assert "falhou" in joined_logs
    assert "bem-sucedido" in joined_logs
    assert wrong_pw not in joined_logs
    assert admin_env["password"] not in joined_logs


def test_login_cookie_attributes_tamper_expiration_and_logout(admin_env, monkeypatch):
    fake_now = [1_700_000_000.0]
    monkeypatch.setattr(admin_auth.time, "time", lambda: fake_now[0])

    # Cross-origin CSRF em POST /admin/login bloqueado
    csrf_res = _call_handler(
        "POST",
        "/admin/login",
        body={"password": admin_env["password"]},
        headers={"Origin": "https://atacante.example"},
    )
    assert csrf_res["status"] == 403

    # Login válido atrás de HTTPS marca Secure + HttpOnly + SameSite=Strict + Max-Age=28800
    login_res = _call_handler(
        "POST",
        "/admin/login",
        body={"password": admin_env["password"]},
        headers={
            "Origin": "http://127.0.0.1:8000",
            "X-Forwarded-Proto": "https",
        },
    )
    assert login_res["status"] == 200
    assert login_res["json"]["ok"] is True
    set_cookie = login_res["headers"]["set-cookie"]
    assert f"{admin_auth.ADMIN_COOKIE_NAME}=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "SameSite=Strict" in set_cookie
    assert "Secure" in set_cookie
    assert f"Max-Age={8 * 3600}" in set_cookie

    token = _extract_cookie_value(set_cookie)
    cookie_hdr = {"Cookie": f"{admin_auth.ADMIN_COOKIE_NAME}={token}"}

    # Acesso liberado em páginas e APIs com cookie válido
    assert _call_handler("GET", "/admin", headers=cookie_hdr)["status"] == 200
    assert _call_handler("GET", "/monitor", headers=cookie_hdr)["status"] == 200
    assert _call_handler("GET", "/monitor.js", headers=cookie_hdr)["status"] == 200
    assert _call_handler("GET", "/api/llm/tracker", headers=cookie_hdr)["status"] == 200
    stats_res = _call_handler("GET", "/api/admin/stats", headers=cookie_hdr)
    assert stats_res["status"] == 200
    assert "questions" in stats_res["json"]

    # /admin/login autenticado redireciona para /admin
    login_when_authed = _call_handler("GET", "/admin/login", headers=cookie_hdr)
    assert login_when_authed["status"] == 302
    assert login_when_authed["headers"]["location"] == "/admin"

    # Cookie adulterado é recusado
    payload_b64, sig = token.split(".", 1)
    flipped_sig = ("0" if sig[0] != "0" else "1") + sig[1:]
    tampered_hdr = {"Cookie": f"{admin_auth.ADMIN_COOKIE_NAME}={payload_b64}.{flipped_sig}"}
    assert _call_handler("GET", "/admin", headers=tampered_hdr)["status"] == 302
    assert _call_handler("GET", "/api/llm/tracker", headers=tampered_hdr)["status"] == 404

    # Cookie expirado após 8h é recusado
    fake_now[0] += (8 * 3600) + 5
    assert _call_handler("GET", "/admin", headers=cookie_hdr)["status"] == 302
    assert _call_handler("GET", "/api/admin/stats", headers=cookie_hdr)["status"] == 404

    # Volta o relógio e testa logout
    fake_now[0] -= (8 * 3600) + 5
    logout_res = _call_handler(
        "POST",
        "/admin/logout",
        body={},
        headers={**cookie_hdr, "Origin": "http://127.0.0.1:8000"},
    )
    assert logout_res["status"] == 200
    clear_hdr = logout_res["headers"]["set-cookie"]
    assert f"{admin_auth.ADMIN_COOKIE_NAME}=" in clear_hdr
    assert "Max-Age=0" in clear_hdr


def test_compute_admin_stats_matches_sample_events_and_traces():
    tz = timezone(timedelta(hours=-3))
    now = datetime(2026, 12, 7, 15, 0, tzinfo=tz)

    events = [
        # Hoje (2026-12-07) - Chat (2 etapas)
        {
            "obs_id": "o1",
            "trace_id": "t-today-chat",
            "route": "POST /api/ask",
            "stage": "agro_chat.loop.turn_1",
            "timestamp": "2026-12-07T11:00:00-03:00",
            "estimated_cost_usd": 0.001,
            "seconds": 1.5,
            "ok": True,
        },
        {
            "obs_id": "o2",
            "trace_id": "t-today-chat",
            "route": "POST /api/ask",
            "stage": "agro_chat.synthesis_fallback",
            "timestamp": "2026-12-07T11:00:04-03:00",
            "estimated_cost_usd": 0.002,
            "seconds": 2.0,
            "ok": True,
        },
        # 3 dias atrás (2026-12-04) - Dashboard (2 etapas)
        {
            "obs_id": "o3",
            "trace_id": "t-3d-dash",
            "route": "POST /api/dashboard",
            "stage": "dashboard.orchestrator.plan",
            "timestamp": "2026-12-04T10:00:00-03:00",
            "estimated_cost_usd": 0.005,
            "seconds": 5.0,
            "ok": True,
        },
        {
            "obs_id": "o4",
            "trace_id": "t-3d-dash",
            "route": "POST /api/dashboard",
            "stage": "dashboard.data_agent.turn_1",
            "timestamp": "2026-12-04T10:00:15-03:00",
            "estimated_cost_usd": 0.007,
            "seconds": 10.0,
            "ok": True,
        },
        # 12 dias atrás (2026-11-25) - Leis
        {
            "obs_id": "o5",
            "trace_id": "t-12d-laws",
            "route": "POST /api/ask",
            "stage": "rag.answer",
            "timestamp": "2026-11-25T14:00:00-03:00",
            "estimated_cost_usd": 0.004,
            "seconds": 2.5,
            "ok": True,
        },
        # 45 dias atrás (2026-10-23, fora da janela de 30 dias) - Chat
        {
            "obs_id": "o6",
            "trace_id": "t-45d-old",
            "route": "POST /api/ask",
            "stage": "agro_chat.loop.turn_1",
            "timestamp": "2026-10-23T09:00:00-03:00",
            "estimated_cost_usd": 0.020,
            "seconds": 10.0,
            "ok": True,
        },
    ]

    traces = [
        {
            "trace_id": "t-today-chat",
            "name": "chatbot-request",
            "route": "POST /api/ask",
            "start_timestamp": "2026-12-07T11:00:00-03:00",
            "end_timestamp": "2026-12-07T11:00:04.500-03:00",
            "seconds": 4.5,
            "input": {"question": "Soja em Sorriso", "mode": "agro"},
            "output": {"answer": "Dados de Sorriso"},
            "observations": [],
        },
        {
            "trace_id": "t-today-cache",
            "name": "chatbot-request",
            "route": "POST /api/ask",
            "start_timestamp": "2026-12-07T12:00:00-03:00",
            "end_timestamp": "2026-12-07T12:00:00.010-03:00",
            "seconds": 0.01,
            "input": {"question": "Soja em Sorriso", "mode": "agro"},
            "output": {"answer": "Dados de Sorriso", "cached_response": True},
            "observations": [{"type": "event", "name": "ask_cache_hit"}],
        },
        {
            "trace_id": "t-3d-dash",
            "name": "painel-dashboard",
            "route": "POST /api/dashboard",
            "start_timestamp": "2026-12-04T10:00:00-03:00",
            "end_timestamp": "2026-12-04T10:00:18-03:00",
            "seconds": 18.0,
            "input": {"question": "Painel do Pará"},
            "output": {"title": "Pará"},
            "observations": [],
        },
        {
            "trace_id": "t-3d-replay",
            "name": "chatbot-request",
            "route": "POST /api/ask",
            "start_timestamp": "2026-12-04T16:00:00-03:00",
            "end_timestamp": "2026-12-04T16:00:00.020-03:00",
            "seconds": 0.02,
            "input": {"question": "Pergunta gravada", "mode": "agro"},
            "output": {"answer": "Gravada", "replayed": True},
            "observations": [{"type": "event", "name": "ask_replay_hit"}],
        },
        {
            "trace_id": "t-12d-laws",
            "name": "pergunta-legislacao",
            "route": "POST /api/ask",
            "start_timestamp": "2026-11-25T14:00:00-03:00",
            "end_timestamp": "2026-11-25T14:00:02.500-03:00",
            "seconds": 2.5,
            "input": {"question": "Reserva Legal na Amazônia", "mode": "laws"},
            "output": {"answer": "Art. 12 [L1]"},
            "observations": [],
        },
        {
            "trace_id": "t-45d-old",
            "name": "chatbot-request",
            "route": "POST /api/ask",
            "start_timestamp": "2026-10-23T09:00:00-03:00",
            "end_timestamp": "2026-10-23T09:00:10-03:00",
            "seconds": 10.0,
            "input": {"question": "Pergunta antiga", "mode": "agro"},
            "output": {"answer": "Antiga"},
            "observations": [],
        },
    ]

    stats = compute_admin_stats(events, traces, now=now)

    assert stats["questions"] == {"today": 2, "last_7d": 4, "last_30d": 5, "total": 6}
    assert stats["cost"]["today_usd"] == pytest.approx(0.003)
    assert stats["cost"]["last_7d_usd"] == pytest.approx(0.015)
    assert stats["cost"]["last_30d_usd"] == pytest.approx(0.019)
    assert stats["cost"]["total_usd"] == pytest.approx(0.039)
    assert stats["cost"]["avg_per_question_usd"] == pytest.approx(0.00975)
    assert stats["cost"]["avg_per_question_30d_usd"] == pytest.approx(0.019 / 3, abs=1e-6)

    assert stats["latency"]["avg_seconds"] == pytest.approx(8.75)
    assert stats["latency"]["max_seconds"] == pytest.approx(18.0)
    assert stats["latency"]["slowest_trace_id"] == "t-3d-dash"

    assert stats["cache_replay"] == {
        "cached_count": 1,
        "replayed_count": 1,
        "saved_count": 2,
        "total_questions": 6,
        "pct": 33.3,
    }

    daily_by_date = {d["date"]: d for d in stats["daily"]}
    assert len(stats["daily"]) == 30
    assert daily_by_date["2026-12-07"]["questions"] == 2
    assert daily_by_date["2026-12-07"]["cost_usd"] == pytest.approx(0.003)
    assert daily_by_date["2026-12-07"]["saved_count"] == 1
    assert daily_by_date["2026-12-04"]["questions"] == 2
    assert daily_by_date["2026-12-04"]["cost_usd"] == pytest.approx(0.012)
    assert daily_by_date["2026-11-25"]["questions"] == 1
    assert daily_by_date["2026-11-25"]["cost_usd"] == pytest.approx(0.004)

    assert [r["trace_id"] for r in stats["top_expensive"][:2]] == ["t-45d-old", "t-3d-dash"]
    assert [r["trace_id"] for r in stats["top_slowest"][:2]] == ["t-3d-dash", "t-45d-old"]

    assert stats["by_part"]["chat"]["cost_usd"] == pytest.approx(0.023)
    assert stats["by_part"]["dashboard"]["cost_usd"] == pytest.approx(0.012)
    assert stats["by_part"]["laws"]["cost_usd"] == pytest.approx(0.004)


def test_public_ui_has_no_monitor_links_and_admin_ui_has_no_jargon():
    # O globo e os scripts públicos não apontam para o admin nem para o monitor.
    public_root = PROJECT_ROOT / "frontend" / "public"
    public_files = [*sorted((public_root / "js").glob("*.js"))]
    public_files += sorted((PROJECT_ROOT / "frontend" / "src").rglob("*.tsx"))
    for path in public_files:
        text = path.read_text(encoding="utf-8")
        assert "Monitor IA" not in text, path
        assert "/monitor" not in text, path
        assert "/admin" not in text, path

    # A landing tem um único acesso ao admin: o ícone ao lado de "Explorar a plataforma"
    # (que pede login). Nada de link direto para o monitor.
    landing = (public_root / "index.html").read_text(encoding="utf-8")
    assert "Monitor IA" not in landing
    assert "/monitor" not in landing
    assert landing.count('href="/admin"') == 1
    assert re.search(r'<a class="header-admin" href="/admin"[^>]*aria-label="[^"]+"', landing)

    map_panel = (PROJECT_ROOT / "frontend" / "src" / "components" / "panels" / "MapPanel.tsx").read_text(encoding="utf-8")
    assert "Monitor IA" not in map_panel
    assert "fetchLlmTracker" not in map_panel

    monitor_html = (PROJECT_ROOT / "backend" / "admin" / "monitor.html").read_text(encoding="utf-8")
    visible_text = re.sub(r"<[^>]+>", " ", monitor_html)
    for forbidden in ("trace", "span", "pipeline", "llm", "waterfall"):
        assert not re.search(rf"\b{forbidden}\b", visible_text, re.IGNORECASE), (
            f"Jargão proibido encontrado no HTML do admin: {forbidden}"
        )


def test_openrouter_credits_cache_alert_zero_spend_and_errors(admin_env, monkeypatch, caplog):
    admin_stats.reset_credits_cache()
    secret_key = "sk-or-test-super-secret-value-999"
    monkeypatch.setattr(config, "OPENROUTER_API_KEY", secret_key)

    calls = []

    class _FakeResp:
        def __init__(self, body: dict):
            self._raw = json.dumps(body).encode("utf-8")

        def read(self):
            return self._raw

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def fake_urlopen(req, timeout=5.0):
        calls.append((req.full_url, req.get_header("Authorization")))
        return _FakeResp({"data": {"total_credits": 10.0, "total_usage": 5.5}})

    monkeypatch.setattr(admin_stats.urllib_request, "urlopen", fake_urlopen)

    # Saldo >= 7 dias de duração e cache de 5 minutos
    res1 = admin_stats.get_openrouter_credits(cost_7d_usd=0.7)  # 0.1/dia -> ~45 dias
    assert res1["available"] is True
    assert res1["balance_usd"] == pytest.approx(4.5)
    assert res1["used_pct"] == pytest.approx(55.0)
    assert res1["days_remaining"] == pytest.approx(45.0)
    assert res1["low_balance"] is False
    assert res1["cached"] is False
    assert len(calls) == 1
    assert calls[0] == ("https://openrouter.ai/api/v1/credits", f"Bearer {secret_key}")

    # Segunda chamada dentro de 5 min reutiliza cache e recalcula ritmo (< 7 dias -> alerta)
    res2 = admin_stats.get_openrouter_credits(cost_7d_usd=7.0)  # 1.0/dia -> 4.5 dias
    assert res2["cached"] is True
    assert res2["days_remaining"] == pytest.approx(4.5)
    assert res2["low_balance"] is True
    assert len(calls) == 1

    # Ritmo zero -> days_remaining None
    res3 = admin_stats.get_openrouter_credits(cost_7d_usd=0.0)
    assert res3["days_remaining"] is None
    assert res3["low_balance"] is False

    # Falha na consulta não vaza chave no retorno nem nos logs
    admin_stats.reset_credits_cache()
    monkeypatch.setattr(
        admin_stats.urllib_request,
        "urlopen",
        lambda *a, **kw: (_ for _ in ()).throw(urllib_error.URLError(f"boom {secret_key}")),
    )
    with caplog.at_level("WARNING", logger="ambiance.admin"):
        err_res = admin_stats.get_openrouter_credits(cost_7d_usd=0.7)
    assert err_res["available"] is False
    assert err_res["reason"] == "fetch_failed"
    assert secret_key not in json.dumps(err_res)
    assert secret_key not in "\n".join(r.getMessage() for r in caplog.records)

    # Sem chave -> sem erro e sem chamar rede
    admin_stats.reset_credits_cache()
    monkeypatch.setattr(config, "OPENROUTER_API_KEY", "")
    missing = admin_stats.get_openrouter_credits(cost_7d_usd=0.0)
    assert missing["available"] is False
    assert missing["reason"] == "missing_key"

    # Rota HTTP protegida /api/admin/credits
    admin_stats.reset_credits_cache()
    monkeypatch.setattr(config, "OPENROUTER_API_KEY", secret_key)
    monkeypatch.setattr(admin_stats, "_fetch_openrouter_credits_raw", lambda k, timeout=5.0: (10.0, 2.0))
    monkeypatch.setattr(admin_routes, "get_openrouter_credits", lambda: admin_stats.get_openrouter_credits(cost_7d_usd=0.7))

    assert _call_handler("GET", "/api/admin/credits")["status"] == 404
    login_res = _call_handler(
        "POST",
        "/admin/login",
        body={"password": admin_env["password"]},
        headers={"Origin": "http://127.0.0.1:8000"},
    )
    cookie_hdr = {"Cookie": f"{admin_auth.ADMIN_COOKIE_NAME}={_extract_cookie_value(login_res['headers']['set-cookie'])}"}
    authed = _call_handler("GET", "/api/admin/credits", headers=cookie_hdr)
    assert authed["status"] == 200
    assert authed["json"]["balance_usd"] == pytest.approx(8.0)
    assert secret_key not in authed["body"].decode("utf-8")
    admin_stats.reset_credits_cache()


def test_quality_classification_covers_all_cases():
    tz = timezone(timedelta(hours=-3))
    now = datetime(2026, 12, 7, 15, 0, tzinfo=tz)

    events = [
        {
            "obs_id": "e-ok",
            "trace_id": "t-ok",
            "route": "POST /api/ask",
            "stage": "agro_chat.loop.turn_1",
            "timestamp": "2026-12-07T10:00:00-03:00",
            "estimated_cost_usd": 0.001,
            "seconds": 2.0,
            "ok": True,
        },
        {
            "obs_id": "e-extra",
            "trace_id": "t-extra",
            "route": "POST /api/ask",
            "stage": "agro_chat.synthesis_fallback",
            "timestamp": "2026-12-07T11:00:00-03:00",
            "estimated_cost_usd": 0.002,
            "seconds": 6.0,
            "ok": True,
        },
        {
            "obs_id": "e-fb",
            "trace_id": "t-fb",
            "route": "POST /api/ask",
            "stage": "agro_chat.loop.turn_1",
            "timestamp": "2026-12-07T12:00:00-03:00",
            "estimated_cost_usd": 0.001,
            "seconds": 4.0,
            "ok": True,
        },
        {
            "obs_id": "e-nomap",
            "trace_id": "t-nomap",
            "route": "POST /api/ask",
            "stage": "agro_chat.loop.turn_1",
            "timestamp": "2026-12-07T13:00:00-03:00",
            "estimated_cost_usd": 0.001,
            "seconds": 3.0,
            "ok": True,
        },
        {
            "obs_id": "e-err",
            "trace_id": "t-err",
            "route": "POST /api/ask",
            "stage": "agro_chat.loop.turn_1",
            "timestamp": "2026-12-07T14:00:00-03:00",
            "estimated_cost_usd": 0.001,
            "seconds": 1.0,
            "ok": False,
        },
        {
            "obs_id": "e-old",
            "trace_id": "t-old",
            "route": "POST /api/ask",
            "stage": "agro_chat.loop.turn_1",
            "timestamp": "2026-12-06T09:00:00-03:00",
            "estimated_cost_usd": 0.001,
            "seconds": 2.5,
            "ok": True,
        },
    ]

    traces = [
        {
            "trace_id": "t-ok",
            "name": "chatbot-request",
            "start_timestamp": "2026-12-07T10:00:00-03:00",
            "seconds": 2.0,
            "input": {"question": "Qual a produção de soja em Sorriso?"},
            "output": {"answer": "ok", "used_fallback_answer": False, "has_map_spec": False},
            "ok": True,
        },
        {
            "trace_id": "t-extra",
            "name": "chatbot-request",
            "start_timestamp": "2026-12-07T11:00:00-03:00",
            "seconds": 6.0,
            "input": {"question": "Resumo das emissões em MT"},
            "output": {"answer": "ok", "used_fallback_answer": False, "has_map_spec": True},
            "ok": True,
        },
        {
            "trace_id": "t-fb",
            "name": "chatbot-request",
            "start_timestamp": "2026-12-07T12:00:00-03:00",
            "seconds": 4.0,
            "input": {"question": "Exportação de carne no Pará"},
            "output": {"answer": "resumo", "used_fallback_answer": True, "has_map_spec": True},
            "ok": True,
        },
        {
            "trace_id": "t-nomap",
            "name": "chatbot-request",
            "start_timestamp": "2026-12-07T13:00:00-03:00",
            "seconds": 3.0,
            "input": {"question": "Mostre as rotas de soja no mapa em MT"},
            "output": {"answer": "texto", "used_fallback_answer": False, "has_map_spec": False},
            "ok": True,
        },
        {
            "trace_id": "t-err",
            "name": "chatbot-request",
            "start_timestamp": "2026-12-07T14:00:00-03:00",
            "seconds": 1.0,
            "input": {"question": "Onde fica o frigorífico?"},
            "output": {"answer": "", "used_fallback_answer": False, "has_map_spec": False},
            "ok": False,
        },
        {
            "trace_id": "t-old",
            "name": "chatbot-request",
            "start_timestamp": "2026-12-06T09:00:00-03:00",
            "seconds": 2.5,
            "input": {"question": "Registro antigo sem campos novos"},
            "output": {"answer": "antiga"},
            "ok": True,
        },
    ]

    stats = compute_admin_stats(events, traces, now=now)
    cats = {c["key"]: c for c in stats["quality"]["categories"]}
    assert stats["quality"]["total"] == 6
    assert cats["normal"]["count"] == 1
    assert cats["extra_step"]["count"] == 1
    assert cats["fallback_answer"]["count"] == 1
    assert cats["missing_map"]["count"] == 1
    assert cats["error"]["count"] == 1
    assert cats["unknown"]["count"] == 1

    # Lista problemática ordenada dos mais recentes para os mais antigos
    assert [p["trace_id"] for p in stats["quality"]["problematic"]] == [
        "t-err",
        "t-nomap",
        "t-fb",
        "t-extra",
    ]
    assert stats["quality"]["problematic"][0]["quality_label"] == "Com erro"
    assert stats["quality"]["problematic"][1]["quality_label"] == "Sem mapa quando pedia"


def test_ask_agro_marks_used_fallback_answer(monkeypatch):
    from types import SimpleNamespace
    from src import agro_chat

    usage = SimpleNamespace(input_tokens=5, output_tokens=5)
    query = SimpleNamespace(type="tool_use", name="query_agro_sql", id="sql_1", input={
        "sql": "SELECT 123 AS total", "purpose": "Teste reserva",
    })
    calls = []

    def create_empty_synthesis(**kwargs):
        calls.append(kwargs)
        if len(calls) == 1:
            return SimpleNamespace(content=[query], usage=usage, stop_reason="tool_use")
        return SimpleNamespace(content=[], usage=usage, stop_reason="end_turn")

    client = SimpleNamespace(messages=SimpleNamespace(create=create_empty_synthesis))
    client.with_options = lambda **_kwargs: client
    monkeypatch.setattr("src.rag.get_client", lambda: client)
    monkeypatch.setattr(agro_chat, "MAX_TURNS", 1)
    monkeypatch.setattr(agro_chat, "run_readonly_sql", lambda *_a, **_kw: (["total"], [{"total": 123}]))
    monkeypatch.setattr("src.dashboard.studio.build_studio_dashboard", lambda *_a: None)

    res = agro_chat.ask_agro("Quanto exportou?")
    assert res["used_fallback_answer"] is True


def test_frequent_questions_grouping_and_recorded_detection(tmp_path):
    from src import ask_replay

    tz = timezone(timedelta(hours=-3))
    now = datetime(2026, 12, 7, 15, 0, tzinfo=tz)

    # Salva apenas uma gravação no diretório temporário usando o padrão do ask_replay
    rec_path = ask_replay.recording_path("agro", "Quanto a soja avançou em Sorriso?")
    target = tmp_path / "agro" / rec_path.name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text('{"question": "Quanto a soja avançou em Sorriso?", "response": {"answer": "ok"}}', encoding="utf-8")

    # Variações com/sem acento, pontuação e caixa devem cair no mesmo grupo
    events = [
        {
            "obs_id": "f1",
            "trace_id": "tf1",
            "route": "POST /api/ask",
            "stage": "agro_chat.loop.turn_1",
            "timestamp": "2026-12-07T10:00:00-03:00",
            "estimated_cost_usd": 0.004,
            "seconds": 3.0,
            "ok": True,
        },
        {
            "obs_id": "f2",
            "trace_id": "tf2",
            "route": "POST /api/ask",
            "stage": "agro_chat.loop.turn_1",
            "timestamp": "2026-12-07T11:00:00-03:00",
            "estimated_cost_usd": 0.006,
            "seconds": 4.0,
            "ok": True,
        },
        {
            "obs_id": "f3",
            "trace_id": "tf3",
            "route": "POST /api/ask",
            "stage": "agro_chat.loop.turn_1",
            "timestamp": "2026-12-07T12:00:00-03:00",
            "estimated_cost_usd": 0.025,
            "seconds": 8.0,
            "ok": True,
        },
    ]
    traces = [
        {"trace_id": "tf1", "name": "chatbot-request", "input": {"question": "Quanto a soja avançou em Sorriso?"}, "output": {"answer": "a"}, "ok": True},
        {"trace_id": "tf2", "name": "chatbot-request", "input": {"question": "  quanto a soja avancou em sorriso  ! "}, "output": {"answer": "b"}, "ok": True},
        {"trace_id": "tf3", "name": "chatbot-request", "input": {"question": "Pergunta cara sem gravação"}, "output": {"answer": "c"}, "ok": True},
    ]

    # Mais 16 perguntas baratas para conferir o corte em Top 15
    for i in range(16):
        tid = f"t-extra-{i}"
        events.append({
            "obs_id": f"fx-{i}",
            "trace_id": tid,
            "route": "POST /api/ask",
            "stage": "agro_chat.loop.turn_1",
            "timestamp": f"2026-12-06T10:{i:02d}:00-03:00",
            "estimated_cost_usd": 0.0001 * (i + 1),
            "seconds": 1.0,
            "ok": True,
        })
        traces.append({"trace_id": tid, "name": "chatbot-request", "input": {"question": f"Pergunta extra {i}"}, "output": {"answer": "ok"}, "ok": True})

    files_before = sorted(p.name for p in tmp_path.rglob("*"))
    stats = compute_admin_stats(events, traces, now=now, replay_dir=tmp_path)
    files_after = sorted(p.name for p in tmp_path.rglob("*"))
    assert files_before == files_after  # Não grava nada novo

    freq = stats["frequent_questions"]
    assert len(freq) == 15
    # 1ª deve ser a pergunta cara sem gravação (0.025)
    assert freq[0]["question"] == "Pergunta cara sem gravação"
    assert freq[0]["count"] == 1
    assert freq[0]["total_cost_usd"] == pytest.approx(0.025)
    assert freq[0]["recorded"] is False

    # 2ª deve agrupar os 2 pedidos da pergunta sobre Sorriso (0.004 + 0.006 = 0.010), gravada
    assert freq[1]["normalized"] == "quanto a soja avancou em sorriso"
    assert freq[1]["count"] == 2
    assert freq[1]["total_cost_usd"] == pytest.approx(0.01)
    assert freq[1]["recorded"] is True


def test_missing_question_label_never_shows_area_name():
    from src.admin_stats import MISSING_QUESTION_LABEL

    tz = timezone(timedelta(hours=-3))
    now = datetime(2026, 12, 7, 15, 0, tzinfo=tz)
    events = [
        {
            "obs_id": "m-chat",
            "trace_id": "t-m-chat",
            "route": "POST /api/ask",
            "stage": "agro_chat.synthesis_fallback",
            "timestamp": "2026-12-02T11:00:00-03:00",
            "estimated_cost_usd": 0.015,
            "seconds": 9.0,
            "ok": True,
        },
        {
            "obs_id": "m-dash",
            "trace_id": "t-m-dash",
            "route": "POST /api/dashboard",
            "stage": "dashboard.data_agent.turn_1",
            "timestamp": "2026-12-02T11:10:00-03:00",
            "estimated_cost_usd": 0.010,
            "seconds": 6.0,
            "ok": True,
        },
        {
            "obs_id": "m-laws",
            "trace_id": "t-m-laws",
            "route": "POST /api/ask",
            "stage": "rag.answer",
            "timestamp": "2026-12-02T11:20:00-03:00",
            "estimated_cost_usd": 0.005,
            "seconds": 3.0,
            "ok": True,
        },
    ]

    stats = compute_admin_stats(events, traces=[], now=now)
    forbidden = {"Chat", "Painel", "Painel (Dashboard)", "Leis", ""}

    for row in stats["top_expensive"]:
        assert row["question"] == MISSING_QUESTION_LABEL
        assert row["question"] not in forbidden
    for row in stats["top_slowest"]:
        assert row["question"] == MISSING_QUESTION_LABEL
        assert row["question"] not in forbidden
    for row in stats["quality"]["problematic"]:
        assert row["question"] == MISSING_QUESTION_LABEL
        assert row["question"] not in forbidden
    assert stats["latency"]["slowest_question"] == MISSING_QUESTION_LABEL
    assert stats["frequent_questions"] == []


def test_replay_and_dashboard_cache_excluded_from_averages_and_keep_original_meta():
    tz = timezone(timedelta(hours=-3))
    now = datetime(2026, 12, 9, 10, 0, tzinfo=tz)
    events = [
        {
            "obs_id": "ai-1",
            "trace_id": "t-ai-real",
            "route": "POST /api/ask",
            "name": "chatbot-request",
            "stage": "agro_chat.loop.turn_1",
            "question": "Pergunta com IA",
            "timestamp": "2026-12-09T09:00:00-03:00",
            "estimated_cost_usd": 0.01,
            "seconds": 10.0,
            "ok": True,
        },
        {
            "obs_id": "rep-1",
            "type": "event",
            "trace_id": "t-replay-1",
            "route": "POST /api/ask",
            "name": "chatbot-request",
            "stage": "ask_replay_hit",
            "question": "Pergunta gravada",
            "answer": "Resposta da pergunta gravada",
            "replay": True,
            "replayed": True,
            "cached_response": False,
            "original_cost_usd": 0.05,
            "original_seconds": 12.0,
            "original_calls": 4,
            "timestamp": "2026-12-09T09:10:00-03:00",
            "estimated_cost_usd": 0.0,
            "seconds": 0.01,
            "ok": True,
        },
        {
            "obs_id": "cache-dash-1",
            "type": "event",
            "trace_id": "t-dash-cache",
            "route": "POST /api/dashboard",
            "name": "painel-dashboard",
            "stage": "dashboard_cache_hit",
            "question": "Painel do cache",
            "cached_response": True,
            "replayed": False,
            "timestamp": "2026-12-09T09:15:00-03:00",
            "estimated_cost_usd": 0.0,
            "seconds": 0.01,
            "ok": True,
        },
    ]

    stats = compute_admin_stats(events, traces=[], now=now)
    assert stats["questions"] == {"today": 3, "last_7d": 3, "last_30d": 3, "total": 3}
    assert stats["cache_replay"] == {
        "cached_count": 1,
        "replayed_count": 1,
        "saved_count": 2,
        "total_questions": 3,
        "pct": 66.7,
    }
    # Custo real e médias NÃO somam `original_cost_usd` nem dividem por respostas sem IA.
    assert stats["cost"]["today_usd"] == pytest.approx(0.01)
    assert stats["cost"]["total_usd"] == pytest.approx(0.01)
    assert stats["cost"]["avg_per_question_usd"] == pytest.approx(0.01)
    assert stats["cost"]["avg_per_question_30d_usd"] == pytest.approx(0.01)
    assert stats["latency"]["avg_seconds"] == pytest.approx(10.0)

    by_id = {r["trace_id"]: r for r in stats["top_expensive"]}
    assert by_id["t-replay-1"]["no_ai"] is True
    assert by_id["t-replay-1"]["replayed"] is True
    assert by_id["t-replay-1"]["replay"] is True
    assert by_id["t-replay-1"]["original_cost_usd"] == pytest.approx(0.05)
    assert by_id["t-replay-1"]["original_seconds"] == pytest.approx(12.0)
    assert by_id["t-replay-1"]["original_calls"] == 4
    assert by_id["t-dash-cache"]["no_ai"] is True
    assert by_id["t-dash-cache"]["cached"] is True
