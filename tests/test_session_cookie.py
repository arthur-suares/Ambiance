"""Testes de funcionalidade e segurança para cookies de sessão + persistência de chat."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
import io
import json
import sqlite3
import pytest

from src import web
from src.session_store import (
    ChatSessionStore,
    MAX_TURN_PAYLOAD_BYTES,
    SESSION_COOKIE_NAME,
    build_set_cookie_header,
    extract_session_cookie,
    generate_cookie_token,
    hash_cookie_token,
    verify_same_origin,
)


def _call_handler(
    method: str,
    path: str,
    *,
    body: dict | None = None,
    headers: dict[str, str] | None = None,
):
    raw_body = json.dumps(body).encode("utf-8") if body is not None else b""
    req_headers = {"Host": "127.0.0.1:8000"}
    if body is not None:
        req_headers["Content-Type"] = "application/json"
        req_headers["Content-Length"] = str(len(raw_body))
    if headers:
        req_headers.update(headers)

    handler = object.__new__(web.Handler)
    handler.command = method
    handler.path = path
    handler.headers = req_headers
    handler.rfile = io.BytesIO(raw_body)
    handler.wfile = io.BytesIO()

    captured: dict = {"status": None, "headers": {}, "body": b""}

    def fake_send_response(code, message=None):
        captured["status"] = code

    def fake_send_header(key, value):
        captured["headers"][key.lower()] = value

    def fake_end_headers():
        pass

    handler.send_response = fake_send_response
    handler.send_header = fake_send_header
    handler.end_headers = fake_end_headers

    if method == "GET":
        handler.do_GET()
    elif method == "POST":
        handler._handle_post()
    else:
        raise ValueError(method)

    captured["body"] = handler.wfile.getvalue()
    try:
        captured["json"] = json.loads(captured["body"].decode("utf-8"))
    except Exception:
        captured["json"] = None
    return captured


def _cookie_value_from_set_cookie(set_cookie_header: str) -> str:
    jar = SimpleCookie()
    jar.load(set_cookie_header)
    return jar[SESSION_COOKIE_NAME].value


def test_cookie_attributes_and_secure_flag():
    token = generate_cookie_token()
    assert len(token) >= 32

    local_hdr = build_set_cookie_header(token, secure=False)
    assert f"{SESSION_COOKIE_NAME}={token}" in local_hdr
    assert "HttpOnly" in local_hdr
    assert "SameSite=Lax" in local_hdr
    assert "Path=/" in local_hdr
    assert "Secure" not in local_hdr

    https_hdr = build_set_cookie_header(token, secure=True)
    assert "Secure" in https_hdr
    assert "HttpOnly" in https_hdr


def test_raw_token_never_stored_in_database_and_malformed_cookie_rejected(tmp_path):
    db_path = tmp_path / "sessions.sqlite3"
    store = ChatSessionStore(backend="sqlite", sqlite_path=db_path)

    raw_token = generate_cookie_token()
    token_hash = hash_cookie_token(raw_token)
    store.append_turn(token_hash, "studio", "Qual o desmatamento em 2023?", {"answer": "100 ha"})

    # Verifica diretamente no SQLite que o token bruto não aparece em nenhum registro
    conn = sqlite3.connect(str(db_path))
    rows = conn.execute("SELECT token_hash FROM app_chat_sessions").fetchall()
    conn.close()
    assert rows == [(token_hash,)]
    assert raw_token not in str(rows)

    # Cookie curto / forjado deve ser rejeitado
    assert extract_session_cookie({"Cookie": f"{SESSION_COOKIE_NAME}=curto"}) is None
    assert extract_session_cookie({"Cookie": f"{SESSION_COOKIE_NAME}=../../etc/passwd"}) is None
    assert extract_session_cookie({"Cookie": f"{SESSION_COOKIE_NAME}={raw_token}"}) == raw_token


def test_csrf_verify_same_origin_blocks_cross_site_and_allows_same_origin():
    # Cross-site via Sec-Fetch-Site
    ok, _ = verify_same_origin({"Host": "127.0.0.1:8000", "Sec-Fetch-Site": "cross-site"})
    assert not ok

    # Cross-site via Origin diferente
    ok, _ = verify_same_origin({"Host": "127.0.0.1:8000", "Origin": "https://evil.example"})
    assert not ok

    # Origin null (ex.: iframe sandboxed)
    ok, _ = verify_same_origin({"Host": "127.0.0.1:8000", "Origin": "null"})
    assert not ok

    # Mesma origem permitida
    ok, _ = verify_same_origin({
        "Host": "127.0.0.1:8000",
        "Origin": "http://127.0.0.1:8000",
        "Sec-Fetch-Site": "same-origin",
    })
    assert ok

    # Cliente não-browser sem Origin/Sec-Fetch-Site permitido
    ok, _ = verify_same_origin({"Host": "127.0.0.1:8000"})
    assert ok


def test_session_history_persists_isolates_users_and_rotates_on_reset(tmp_path, monkeypatch):
    store = ChatSessionStore(backend="sqlite", sqlite_path=tmp_path / "web_sessions.sqlite3")
    monkeypatch.setattr(web, "SESSION_STORE", store)

    # Mock do pipeline de chat para não chamar LLM
    def fake_handle_message(session, message, **kwargs):
        return {"answer": f"Eco: {message}", "intent": "question", "session_id": session.session_id}

    monkeypatch.setattr("src.pipeline.chat.handle_message", fake_handle_message)

    # 1. Primeira requisição GET /api/session/history emite cookie HttpOnly e retorna lista vazia
    r1 = _call_handler("GET", "/api/session/history?channel=chat", headers={"X-Forwarded-Proto": "https"})
    assert r1["status"] == 200
    assert r1["json"]["turns"] == []
    assert r1["headers"]["cache-control"] == "no-store, private"
    assert r1["headers"]["x-content-type-options"] == "nosniff"
    set_cookie = r1["headers"]["set-cookie"]
    assert "HttpOnly" in set_cookie and "SameSite=Lax" in set_cookie and "Secure" in set_cookie
    cookie_user_a = _cookie_value_from_set_cookie(set_cookie)

    # 2. Usuário A envia pergunta no /api/chat usando seu cookie
    r2 = _call_handler(
        "POST",
        "/api/chat",
        body={"message": "Exportações de soja em 2022"},
        headers={
            "Cookie": f"{SESSION_COOKIE_NAME}={cookie_user_a}",
            "Origin": "http://127.0.0.1:8000",
        },
    )
    assert r2["status"] == 200
    assert r2["json"]["answer"] == "Eco: Exportações de soja em 2022"

    # 3. Após F5 (novo GET /api/session/history com mesmo cookie), conversa é restaurada
    r3 = _call_handler(
        "GET",
        "/api/session/history?channel=chat",
        headers={"Cookie": f"{SESSION_COOKIE_NAME}={cookie_user_a}"},
    )
    assert r3["status"] == 200
    assert len(r3["json"]["turns"]) == 1
    assert r3["json"]["turns"][0]["question"] == "Exportações de soja em 2022"
    assert r3["json"]["turns"][0]["data"]["answer"] == "Eco: Exportações de soja em 2022"

    # 4. Anti-IDOR: Usuário B (outro cookie ou tentando passar session_id na URL) não vê nada do Usuário A
    r_other = _call_handler(
        "GET",
        f"/api/session/history?channel=chat&session_id={cookie_user_a}",
    )
    assert r_other["status"] == 200
    assert r_other["json"]["turns"] == []

    # 5. CSRF bloqueado em /api/session/reset e /api/chat
    r_csrf = _call_handler(
        "POST",
        "/api/session/reset",
        body={"channel": "chat"},
        headers={
            "Cookie": f"{SESSION_COOKIE_NAME}={cookie_user_a}",
            "Origin": "https://attacker.evil",
        },
    )
    assert r_csrf["status"] == 403

    # 6. Reset legítimo limpa o histórico; reset global rotaciona o cookie
    r_reset = _call_handler(
        "POST",
        "/api/session/reset",
        body={},
        headers={
            "Cookie": f"{SESSION_COOKIE_NAME}={cookie_user_a}",
            "Origin": "http://127.0.0.1:8000",
        },
    )
    assert r_reset["status"] == 200
    assert r_reset["json"]["rotated"] is True
    cookie_rotated = _cookie_value_from_set_cookie(r_reset["headers"]["set-cookie"])
    assert cookie_rotated != cookie_user_a

    # Histórico antigo foi apagado
    r_after = _call_handler(
        "GET",
        "/api/session/history?channel=chat",
        headers={"Cookie": f"{SESSION_COOKIE_NAME}={cookie_user_a}"},
    )
    assert r_after["json"]["turns"] == []


def test_oversized_payload_trimmed_and_expired_sessions_purged(tmp_path):
    db_path = tmp_path / "limits.sqlite3"
    store = ChatSessionStore(backend="sqlite", sqlite_path=db_path, ttl_days=7)

    token_hash = hash_cookie_token(generate_cookie_token())
    huge_context = "X" * (MAX_TURN_PAYLOAD_BYTES + 100_000)
    store.append_turn(token_hash, "studio", "Pergunta grande", {"answer": "ok", "context": huge_context})

    turns = store.get_turns(token_hash, "studio")
    assert len(turns) == 1
    assert turns[0]["data"]["answer"] == "ok"
    assert "context" not in turns[0]["data"]

    # Força expiração da sessão no banco e confirma que não é retornada e é limpa pelo purge
    past = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    conn = sqlite3.connect(str(db_path))
    conn.execute("UPDATE app_chat_sessions SET expires_at = ? WHERE token_hash = ?", (past, token_hash))
    conn.commit()
    conn.close()

    assert store.get_turns(token_hash, "studio") == []
    assert store.purge_expired() == 1
