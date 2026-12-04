"""Persistência segura de sessões de chat via cookie HttpOnly + PostgreSQL (com fallback SQLite).

Controles de segurança aplicados:
- Token gerado exclusivamente no servidor com `secrets.token_urlsafe(32)` (256 bits).
- Apenas o hash SHA-256 do token é persistido no banco/disco (nunca o cookie bruto).
- Cookie `HttpOnly; SameSite=Lax; Path=/` (+ `Secure` sob HTTPS ou `SESSION_COOKIE_SECURE=true`).
- Validação de mesma origem (`Origin` / `Sec-Fetch-Site`) contra CSRF em rotas mutáveis.
- Limites de turnos por sessão, tamanho máximo de payload e expiração automática (TTL).
- Rotação de token ao resetar a conversa (mitigação de *session fixation*).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
from http.cookies import SimpleCookie
import json
import logging
import os
from pathlib import Path
import re
import secrets
import sqlite3
import threading
from typing import Any
from urllib.parse import urlparse

from src.config import (
    PG_CONNECT_TIMEOUT,
    PG_DATABASE,
    PG_HOST,
    PG_PASSWORD,
    PG_PORT,
    PG_USER,
    PROJECT_ROOT,
)

logger = logging.getLogger(__name__)

SESSION_COOKIE_NAME = os.getenv("SESSION_COOKIE_NAME", "ambiance_sid").strip() or "ambiance_sid"
SESSION_COOKIE_DAYS = max(1, int(os.getenv("SESSION_COOKIE_DAYS", "7")))
SESSION_COOKIE_SECURE = os.getenv("SESSION_COOKIE_SECURE", "").strip().lower() in ("1", "true", "yes")
SESSION_STORE_BACKEND = os.getenv("SESSION_STORE_BACKEND", "auto").strip().lower() or "auto"
SESSION_SQLITE_PATH = Path(
    os.getenv("SESSION_SQLITE_PATH", str(PROJECT_ROOT / "outputs" / "chat_sessions.sqlite3"))
)

TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{32,128}$")
ALLOWED_CHANNELS = frozenset({"studio", "chat"})
MAX_TURNS_PER_CHANNEL = 50
MAX_TURN_PAYLOAD_BYTES = 512_000  # 500 KB por turno
MAX_QUESTION_CHARS = 8_000


def generate_cookie_token() -> str:
    """Gera token criptográfico de 256 bits para o cookie de sessão."""
    return secrets.token_urlsafe(32)


def is_valid_cookie_token(token: object) -> bool:
    return isinstance(token, str) and bool(TOKEN_RE.fullmatch(token))


def hash_cookie_token(token: str) -> str:
    """Retorna SHA-256 hex do token bruto; nunca persiste o token em texto claro."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def public_session_id_from_hash(token_hash: str) -> str:
    """Deriva um identificador opaco seguro para logs/traces (sem expor o cookie)."""
    return f"cs_{token_hash[:24]}"


def extract_session_cookie(headers: Any) -> str | None:
    """Extrai e valida o token do header `Cookie` da requisição HTTP."""
    raw_cookie = headers.get("Cookie") if headers is not None else None
    if not raw_cookie or not isinstance(raw_cookie, str):
        return None
    jar = SimpleCookie()
    try:
        jar.load(raw_cookie)
    except Exception:
        return None
    morsel = jar.get(SESSION_COOKIE_NAME)
    if morsel is None:
        return None
    value = (morsel.value or "").strip()
    return value if is_valid_cookie_token(value) else None


def is_https_request(headers: Any) -> bool:
    """Detecta se a requisição chegou via HTTPS (ex.: atrás de proxy reverso)."""
    if SESSION_COOKIE_SECURE:
        return True
    if headers is None:
        return False
    proto = (headers.get("X-Forwarded-Proto") or "").split(",", 1)[0].strip().lower()
    if proto == "https":
        return True
    forwarded = (headers.get("Forwarded") or "").lower()
    return "proto=https" in forwarded


def build_set_cookie_header(token: str, *, secure: bool = False, max_age_seconds: int | None = None) -> str:
    """Monta header `Set-Cookie` endurecido (`HttpOnly; SameSite=Lax; Path=/`)."""
    max_age = SESSION_COOKIE_DAYS * 86400 if max_age_seconds is None else max(0, int(max_age_seconds))
    parts = [
        f"{SESSION_COOKIE_NAME}={token}",
        "Path=/",
        f"Max-Age={max_age}",
        "HttpOnly",
        "SameSite=Lax",
    ]
    if secure:
        parts.append("Secure")
    return "; ".join(parts)


def verify_same_origin(headers: Any) -> tuple[bool, str]:
    """Proteção contra CSRF para requisições mutáveis (`POST`/`DELETE`) autenticadas por cookie.

    Rejeita requisições com `Sec-Fetch-Site: cross-site` ou header `Origin` cujo host
    não corresponda ao header `Host` da requisição. Clientes não-browser (ex.: curl/testes)
    que não enviam `Origin` nem `Sec-Fetch-Site` são permitidos.
    """
    if headers is None:
        return True, ""

    sec_fetch_site = (headers.get("Sec-Fetch-Site") or "").strip().lower()
    if sec_fetch_site == "cross-site":
        return False, "Requisição cross-site bloqueada (proteção CSRF)."

    origin = (headers.get("Origin") or "").strip()
    if origin:
        if origin.lower() == "null":
            return False, "Origem nula não permitida (proteção CSRF)."
        host = (headers.get("Host") or "").strip().lower()
        parsed = urlparse(origin)
        origin_host = (parsed.netloc or "").strip().lower()
        if not host or not origin_host or origin_host != host:
            return False, "Origem da requisição não corresponde ao host (proteção CSRF)."

    return True, ""


def _sanitize_turn_data(data: dict[str, Any]) -> dict[str, Any]:
    """Garante JSON serializável e dentro do limite de tamanho por turno."""
    if not isinstance(data, dict):
        return {}
    try:
        encoded = json.dumps(data, ensure_ascii=False, default=str).encode("utf-8")
    except Exception:
        return {"answer": str(data.get("answer") or "")}

    if len(encoded) <= MAX_TURN_PAYLOAD_BYTES:
        return json.loads(encoded.decode("utf-8"))

    # Reduz campos pesados não essenciais mantendo a conversa utilizável
    trimmed = dict(data)
    for heavy_key in ("context", "raw_rows", "geojson", "features"):
        trimmed.pop(heavy_key, None)
    encoded = json.dumps(trimmed, ensure_ascii=False, default=str).encode("utf-8")
    if len(encoded) <= MAX_TURN_PAYLOAD_BYTES:
        return json.loads(encoded.decode("utf-8"))

    # Último recurso: preserva apenas resposta textual e metadados compactos
    minimal = {
        "answer": str(data.get("answer") or "")[:32_000],
        "domain": data.get("domain"),
        "seconds": data.get("seconds"),
        "dashboards": data.get("dashboards") if isinstance(data.get("dashboards"), list) else [],
        "truncated_for_storage": True,
    }
    return minimal


class ChatSessionStore:
    """Repositório thread-safe de histórico de chat por cookie hash.

    Tenta PostgreSQL por padrão (quando `PG_PASSWORD` está configurado e o servidor responde);
    caso indisponível, usa SQLite local com permissão restrita (`0600`) de forma transparente.
    """

    def __init__(
        self,
        *,
        backend: str | None = None,
        sqlite_path: Path | None = None,
        ttl_days: int | None = None,
    ) -> None:
        self._preferred_backend = (backend or SESSION_STORE_BACKEND).lower()
        self._sqlite_path = Path(sqlite_path or SESSION_SQLITE_PATH)
        self._ttl_days = max(1, int(ttl_days if ttl_days is not None else SESSION_COOKIE_DAYS))
        self._lock = threading.Lock()
        self._pg_ready: bool | None = None
        self._sqlite_ready = False
        self._ops_since_purge = 0

    def _expires_at(self) -> datetime:
        return datetime.now(timezone.utc) + timedelta(days=self._ttl_days)

    def _use_postgres(self) -> bool:
        if self._preferred_backend == "sqlite":
            return False
        if not PG_PASSWORD:
            return False
        if self._pg_ready is not None:
            return self._pg_ready
        with self._lock:
            if self._pg_ready is not None:
                return self._pg_ready
            try:
                self._init_postgres()
                self._pg_ready = True
            except Exception as exc:
                logger.info("ChatSessionStore usando fallback SQLite (PostgreSQL indisponível: %s)", exc)
                self._pg_ready = False
            return self._pg_ready

    def _pg_connect(self):
        import psycopg

        return psycopg.connect(
            host=PG_HOST,
            port=PG_PORT,
            user=PG_USER,
            password=PG_PASSWORD,
            dbname=PG_DATABASE,
            connect_timeout=min(PG_CONNECT_TIMEOUT, 3),
        )

    def _init_postgres(self) -> None:
        with self._pg_connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS app_chat_sessions (
                        token_hash TEXT PRIMARY KEY,
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        expires_at TIMESTAMPTZ NOT NULL
                    )
                    """
                )
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS app_chat_turns (
                        id BIGSERIAL PRIMARY KEY,
                        token_hash TEXT NOT NULL REFERENCES app_chat_sessions(token_hash) ON DELETE CASCADE,
                        channel TEXT NOT NULL,
                        question TEXT NOT NULL,
                        payload_json JSONB NOT NULL,
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    )
                    """
                )
                cur.execute(
                    """
                    CREATE INDEX IF NOT EXISTS idx_app_chat_turns_session_channel
                    ON app_chat_turns (token_hash, channel, id)
                    """
                )
                cur.execute(
                    """
                    CREATE INDEX IF NOT EXISTS idx_app_chat_sessions_expires
                    ON app_chat_sessions (expires_at)
                    """
                )
            conn.commit()

    def _sqlite_connect(self) -> sqlite3.Connection:
        self._sqlite_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self._sqlite_path), timeout=5.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        if not self._sqlite_ready:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS app_chat_sessions (
                    token_hash TEXT PRIMARY KEY,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS app_chat_turns (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    token_hash TEXT NOT NULL REFERENCES app_chat_sessions(token_hash) ON DELETE CASCADE,
                    channel TEXT NOT NULL,
                    question TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_app_chat_turns_session_channel
                ON app_chat_turns (token_hash, channel, id);
                CREATE INDEX IF NOT EXISTS idx_app_chat_sessions_expires
                ON app_chat_sessions (expires_at);
                """
            )
            conn.commit()
            try:
                os.chmod(self._sqlite_path, 0o600)
            except OSError:
                pass
            self._sqlite_ready = True
        return conn

    def _maybe_purge(self) -> None:
        self._ops_since_purge += 1
        if self._ops_since_purge >= 25:
            self._ops_since_purge = 0
            try:
                self.purge_expired()
            except Exception:
                pass

    def touch_session(self, token_hash: str) -> None:
        """Cria ou renova a validade da sessão identificada por `token_hash`."""
        now = datetime.now(timezone.utc)
        expires = self._expires_at()
        if self._use_postgres():
            try:
                with self._pg_connect() as conn:
                    with conn.cursor() as cur:
                        cur.execute(
                            """
                            INSERT INTO app_chat_sessions (token_hash, created_at, updated_at, expires_at)
                            VALUES (%s, %s, %s, %s)
                            ON CONFLICT (token_hash)
                            DO UPDATE SET updated_at = EXCLUDED.updated_at, expires_at = EXCLUDED.expires_at
                            """,
                            (token_hash, now, now, expires),
                        )
                    conn.commit()
                self._maybe_purge()
                return
            except Exception as exc:
                logger.warning("Falha ao gravar sessão no PostgreSQL, usando fallback SQLite: %s", exc)
                self._pg_ready = False

        with self._lock:
            with self._sqlite_connect() as conn:
                conn.execute(
                    """
                    INSERT INTO app_chat_sessions (token_hash, created_at, updated_at, expires_at)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(token_hash)
                    DO UPDATE SET updated_at = excluded.updated_at, expires_at = excluded.expires_at
                    """,
                    (token_hash, now.isoformat(), now.isoformat(), expires.isoformat()),
                )
                conn.commit()
        self._maybe_purge()

    def append_turn(
        self,
        token_hash: str,
        channel: str,
        question: str,
        data: dict[str, Any],
    ) -> None:
        """Persiste um turno (pergunta + resposta) e aplica limite máximo de turnos."""
        if channel not in ALLOWED_CHANNELS:
            raise ValueError(f"Canal inválido: {channel!r}")
        clean_q = (question or "").strip()[:MAX_QUESTION_CHARS]
        if not clean_q:
            return
        safe_data = _sanitize_turn_data(data)
        payload_str = json.dumps(safe_data, ensure_ascii=False)
        now = datetime.now(timezone.utc)
        expires = self._expires_at()

        if self._use_postgres():
            try:
                with self._pg_connect() as conn:
                    with conn.cursor() as cur:
                        cur.execute(
                            """
                            INSERT INTO app_chat_sessions (token_hash, created_at, updated_at, expires_at)
                            VALUES (%s, %s, %s, %s)
                            ON CONFLICT (token_hash)
                            DO UPDATE SET updated_at = EXCLUDED.updated_at, expires_at = EXCLUDED.expires_at
                            """,
                            (token_hash, now, now, expires),
                        )
                        cur.execute(
                            """
                            INSERT INTO app_chat_turns (token_hash, channel, question, payload_json, created_at)
                            VALUES (%s, %s, %s, %s::jsonb, %s)
                            """,
                            (token_hash, channel, clean_q, payload_str, now),
                        )
                        cur.execute(
                            """
                            DELETE FROM app_chat_turns
                            WHERE token_hash = %s AND channel = %s
                              AND id NOT IN (
                                  SELECT id FROM app_chat_turns
                                  WHERE token_hash = %s AND channel = %s
                                  ORDER BY id DESC
                                  LIMIT %s
                              )
                            """,
                            (token_hash, channel, token_hash, channel, MAX_TURNS_PER_CHANNEL),
                        )
                    conn.commit()
                self._maybe_purge()
                return
            except Exception as exc:
                logger.warning("Falha ao persistir turno no PostgreSQL, usando fallback SQLite: %s", exc)
                self._pg_ready = False

        with self._lock:
            with self._sqlite_connect() as conn:
                conn.execute(
                    """
                    INSERT INTO app_chat_sessions (token_hash, created_at, updated_at, expires_at)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(token_hash)
                    DO UPDATE SET updated_at = excluded.updated_at, expires_at = excluded.expires_at
                    """,
                    (token_hash, now.isoformat(), now.isoformat(), expires.isoformat()),
                )
                conn.execute(
                    """
                    INSERT INTO app_chat_turns (token_hash, channel, question, payload_json, created_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (token_hash, channel, clean_q, payload_str, now.isoformat()),
                )
                conn.execute(
                    """
                    DELETE FROM app_chat_turns
                    WHERE token_hash = ? AND channel = ?
                      AND id NOT IN (
                          SELECT id FROM app_chat_turns
                          WHERE token_hash = ? AND channel = ?
                          ORDER BY id DESC
                          LIMIT ?
                      )
                    """,
                    (token_hash, channel, token_hash, channel, MAX_TURNS_PER_CHANNEL),
                )
                conn.commit()
        self._maybe_purge()

    def get_turns(self, token_hash: str, channel: str) -> list[dict[str, Any]]:
        """Retorna os turnos em ordem cronológica para uma sessão não expirada."""
        if channel not in ALLOWED_CHANNELS:
            raise ValueError(f"Canal inválido: {channel!r}")
        now = datetime.now(timezone.utc)

        if self._use_postgres():
            try:
                with self._pg_connect() as conn:
                    with conn.cursor() as cur:
                        cur.execute(
                            """
                            SELECT t.id, t.question, t.payload_json, t.created_at
                            FROM app_chat_turns t
                            JOIN app_chat_sessions s ON s.token_hash = t.token_hash
                            WHERE t.token_hash = %s
                              AND t.channel = %s
                              AND s.expires_at > %s
                            ORDER BY t.id ASC
                            LIMIT %s
                            """,
                            (token_hash, channel, now, MAX_TURNS_PER_CHANNEL),
                        )
                        rows = cur.fetchall()
                return [
                    {
                        "id": idx,
                        "question": row[1],
                        "data": row[2] if isinstance(row[2], dict) else json.loads(row[2]),
                        "created_at": row[3].isoformat() if hasattr(row[3], "isoformat") else str(row[3]),
                    }
                    for idx, row in enumerate(rows, 1)
                ]
            except Exception as exc:
                logger.warning("Falha ao ler turnos no PostgreSQL, usando fallback SQLite: %s", exc)
                self._pg_ready = False

        with self._lock:
            with self._sqlite_connect() as conn:
                rows = conn.execute(
                    """
                    SELECT t.id, t.question, t.payload_json, t.created_at
                    FROM app_chat_turns t
                    JOIN app_chat_sessions s ON s.token_hash = t.token_hash
                    WHERE t.token_hash = ?
                      AND t.channel = ?
                      AND s.expires_at > ?
                    ORDER BY t.id ASC
                    LIMIT ?
                    """,
                    (token_hash, channel, now.isoformat(), MAX_TURNS_PER_CHANNEL),
                ).fetchall()
        return [
            {
                "id": idx,
                "question": row["question"],
                "data": json.loads(row["payload_json"]),
                "created_at": row["created_at"],
            }
            for idx, row in enumerate(rows, 1)
        ]

    def clear_session(self, token_hash: str, channel: str | None = None) -> None:
        """Apaga o histórico de um canal ou toda a sessão (ao clicar em 'Nova conversa')."""
        if channel is not None and channel not in ALLOWED_CHANNELS:
            raise ValueError(f"Canal inválido: {channel!r}")

        if self._use_postgres():
            try:
                with self._pg_connect() as conn:
                    with conn.cursor() as cur:
                        if channel is None:
                            cur.execute("DELETE FROM app_chat_sessions WHERE token_hash = %s", (token_hash,))
                        else:
                            cur.execute(
                                "DELETE FROM app_chat_turns WHERE token_hash = %s AND channel = %s",
                                (token_hash, channel),
                            )
                    conn.commit()
                return
            except Exception as exc:
                logger.warning("Falha ao limpar sessão no PostgreSQL, usando fallback SQLite: %s", exc)
                self._pg_ready = False

        with self._lock:
            with self._sqlite_connect() as conn:
                if channel is None:
                    conn.execute("DELETE FROM app_chat_sessions WHERE token_hash = ?", (token_hash,))
                else:
                    conn.execute(
                        "DELETE FROM app_chat_turns WHERE token_hash = ? AND channel = ?",
                        (token_hash, channel),
                    )
                conn.commit()

    def purge_expired(self) -> int:
        """Remove sessões expiradas (e respectivos turnos por ON DELETE CASCADE)."""
        now = datetime.now(timezone.utc)
        if self._use_postgres():
            try:
                with self._pg_connect() as conn:
                    with conn.cursor() as cur:
                        cur.execute("DELETE FROM app_chat_sessions WHERE expires_at <= %s", (now,))
                        deleted = cur.rowcount or 0
                    conn.commit()
                return deleted
            except Exception:
                self._pg_ready = False

        with self._lock:
            with self._sqlite_connect() as conn:
                cur = conn.execute(
                    "DELETE FROM app_chat_sessions WHERE expires_at <= ?",
                    (now.isoformat(),),
                )
                deleted = cur.rowcount or 0
                conn.commit()
        return deleted


SESSION_STORE = ChatSessionStore()
