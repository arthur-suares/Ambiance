"""Autenticação, sessão HMAC e limite de tentativas para a área administrativa (/admin)."""

from __future__ import annotations

import base64
import hashlib
import hmac
from http.cookies import SimpleCookie
import json
import logging
import math
import os
import secrets
import threading
import time
from typing import Any

import bcrypt

import src.config  # noqa: F401  # garante carregamento do .env via config

logger = logging.getLogger("ambiance.admin")

ADMIN_COOKIE_NAME = "ambiance_admin"
ADMIN_SESSION_TTL_SECONDS = 8 * 3600  # 8 horas
MAX_FAILED_ATTEMPTS = 5
LOCKOUT_SECONDS = 15 * 60  # 15 minutos

# Senha padrão usada quando a máquina não configurou ADMIN_PASSWORD_HASH no .env,
# para o /admin funcionar em qualquer computador da equipe. Troque em produção.
DEFAULT_ADMIN_PASSWORD = "admin123"
_DEFAULT_HASH: str | None = None
_PROCESS_SECRET = secrets.token_hex(32)  # sem ADMIN_SECRET: sessões valem até reiniciar o servidor
_WARNED_DEFAULTS = False


def _warn_defaults_once() -> None:
    global _WARNED_DEFAULTS
    if not _WARNED_DEFAULTS:
        _WARNED_DEFAULTS = True
        logger.warning(
            "Admin sem ADMIN_PASSWORD_HASH/ADMIN_SECRET no .env: usando a senha padrão. "
            "Configure-os antes de publicar o site."
        )


def get_admin_password_hash() -> str:
    """Hash bcrypt do .env; sem ele, o da senha padrão."""
    global _DEFAULT_HASH
    configured = os.environ.get("ADMIN_PASSWORD_HASH", "").strip()
    if configured:
        return configured
    _warn_defaults_once()
    if _DEFAULT_HASH is None:
        _DEFAULT_HASH = bcrypt.hashpw(DEFAULT_ADMIN_PASSWORD.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
    return _DEFAULT_HASH


def get_admin_secret() -> str:
    """Segredo HMAC do .env; sem ele, um segredo aleatório deste processo."""
    return os.environ.get("ADMIN_SECRET", "").strip() or _PROCESS_SECRET


def is_admin_enabled() -> bool:
    """Admin ligado por padrão; ADMIN_DISABLED=1 no .env fecha tudo (404)."""
    return os.environ.get("ADMIN_DISABLED", "").strip().lower() not in ("1", "true", "yes", "sim")


def verify_password(password: str) -> bool:
    """Verifica a senha contra o hash bcrypt configurado usando comparação segura."""
    stored_hash = get_admin_password_hash()
    if not password or not isinstance(password, str) or not stored_hash:
        return False
    try:
        return bool(bcrypt.checkpw(password.encode("utf-8"), stored_hash.encode("utf-8")))
    except (ValueError, TypeError):
        return False


def create_session_token(*, now: float | None = None) -> str:
    """Cria um token de sessão assinado com HMAC-SHA256 válido por 8 horas."""
    secret = get_admin_secret()
    if not secret:
        raise RuntimeError("ADMIN_SECRET não configurado.")
    ts = int(time.time() if now is None else now)
    payload = {
        "sub": "admin",
        "iat": ts,
        "exp": ts + ADMIN_SESSION_TTL_SECONDS,
        "jti": secrets.token_hex(8),
    }
    payload_bytes = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    payload_b64 = base64.urlsafe_b64encode(payload_bytes).decode("ascii").rstrip("=")
    sig = hmac.new(secret.encode("utf-8"), payload_b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{payload_b64}.{sig}"


def verify_session_token(token: str | None, *, now: float | None = None) -> bool:
    """Valida a assinatura HMAC e a expiração de um token de sessão admin."""
    if not token or not isinstance(token, str) or "." not in token:
        return False
    secret = get_admin_secret()
    if not secret:
        return False
    parts = token.split(".")
    if len(parts) != 2:
        return False
    payload_b64, sig = parts
    if not payload_b64 or not sig:
        return False

    expected = hmac.new(
        secret.encode("utf-8"),
        payload_b64.encode("ascii"),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(expected, sig):
        return False

    try:
        padded = payload_b64 + "=" * (-len(payload_b64) % 4)
        raw = base64.urlsafe_b64decode(padded.encode("ascii"))
        data = json.loads(raw.decode("utf-8"))
    except Exception:
        return False

    if not isinstance(data, dict) or data.get("sub") != "admin":
        return False

    exp = data.get("exp")
    iat = data.get("iat")
    if (
        not isinstance(exp, (int, float))
        or isinstance(exp, bool)
        or not isinstance(iat, (int, float))
        or isinstance(iat, bool)
    ):
        return False

    ts = time.time() if now is None else now
    if ts >= exp:
        return False
    if iat > ts + 60:
        return False
    if (exp - iat) > ADMIN_SESSION_TTL_SECONDS + 60:
        return False
    return True


def extract_admin_cookie(headers: Any) -> str | None:
    """Extrai o valor do cookie `ambiance_admin` dos cabeçalhos HTTP."""
    raw_cookie = headers.get("Cookie") if headers is not None else None
    if not raw_cookie or not isinstance(raw_cookie, str):
        return None
    jar = SimpleCookie()
    try:
        jar.load(raw_cookie)
        morsel = jar.get(ADMIN_COOKIE_NAME)
        if morsel is not None:
            value = (morsel.value or "").strip()
            return value or None
    except Exception:
        pass

    prefix = f"{ADMIN_COOKIE_NAME}="
    for part in raw_cookie.split(";"):
        item = part.strip()
        if item.startswith(prefix):
            val = item[len(prefix):].strip()
            return val or None
    return None


def is_authenticated(headers: Any, *, now: float | None = None) -> bool:
    """Retorna True se o admin está habilitado e o cookie da requisição é válido."""
    if not is_admin_enabled():
        return False
    token = extract_admin_cookie(headers)
    return verify_session_token(token, now=now)


def build_admin_set_cookie(token: str, *, secure: bool = False) -> str:
    """Monta header `Set-Cookie` da sessão administrativa (8h, HttpOnly, SameSite=Strict)."""
    parts = [
        f"{ADMIN_COOKIE_NAME}={token}",
        "Path=/",
        f"Max-Age={ADMIN_SESSION_TTL_SECONDS}",
        "HttpOnly",
        "SameSite=Strict",
    ]
    if secure:
        parts.append("Secure")
    return "; ".join(parts)


def build_admin_clear_cookie(*, secure: bool = False) -> str:
    """Monta header `Set-Cookie` que apaga imediatamente o cookie administrativo."""
    parts = [
        f"{ADMIN_COOKIE_NAME}=",
        "Path=/",
        "Max-Age=0",
        "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
        "HttpOnly",
        "SameSite=Strict",
    ]
    if secure:
        parts.append("Secure")
    return "; ".join(parts)


class LoginRateLimiter:
    """Bloqueio por IP após 5 tentativas falhas consecutivas (janela de 15 minutos)."""

    def __init__(
        self,
        *,
        max_attempts: int = MAX_FAILED_ATTEMPTS,
        lockout_seconds: int = LOCKOUT_SECONDS,
    ) -> None:
        self._max_attempts = max(1, int(max_attempts))
        self._lockout_seconds = max(1, int(lockout_seconds))
        self._entries: dict[str, dict[str, float | int]] = {}
        self._lock = threading.Lock()

    @staticmethod
    def _norm_ip(ip: str | None) -> str:
        return (ip or "").strip() or "unknown"

    def _prune_locked(self, ts: float) -> None:
        if len(self._entries) <= 1000:
            return
        stale = [
            key
            for key, entry in self._entries.items()
            if (entry.get("locked_until", 0.0) <= ts)
            and (ts - float(entry.get("last_failure", 0.0)) > self._lockout_seconds)
        ]
        for key in stale:
            self._entries.pop(key, None)

    def check_locked(self, ip: str | None, *, now: float | None = None) -> tuple[bool, int]:
        """Retorna `(bloqueado, segundos_restantes)` limpando bloqueios expirados."""
        key = self._norm_ip(ip)
        ts = time.time() if now is None else now
        with self._lock:
            entry = self._entries.get(key)
            if not entry:
                return False, 0
            locked_until = float(entry.get("locked_until", 0.0))
            if locked_until > 0.0:
                if ts < locked_until:
                    return True, max(1, int(math.ceil(locked_until - ts)))
                self._entries.pop(key, None)
                return False, 0
            return False, 0

    def record_failure(self, ip: str | None, *, now: float | None = None) -> tuple[bool, int, int]:
        """Registra uma falha de senha e retorna `(bloqueado, tentativas, retry_after)`."""
        key = self._norm_ip(ip)
        ts = time.time() if now is None else now
        with self._lock:
            self._prune_locked(ts)
            entry = self._entries.get(key)
            if entry is not None:
                locked_until = float(entry.get("locked_until", 0.0))
                if locked_until > 0.0:
                    if ts < locked_until:
                        return True, self._max_attempts, max(1, int(math.ceil(locked_until - ts)))
                    entry = None

            if entry is None:
                entry = {"failures": 0, "locked_until": 0.0, "last_failure": ts}
                self._entries[key] = entry

            failures = int(entry.get("failures", 0)) + 1
            entry["failures"] = failures
            entry["last_failure"] = ts

            if failures >= self._max_attempts:
                entry["locked_until"] = ts + self._lockout_seconds
                return True, failures, self._lockout_seconds
            return False, failures, 0

    def record_success(self, ip: str | None) -> None:
        key = self._norm_ip(ip)
        with self._lock:
            self._entries.pop(key, None)

    def reset(self) -> None:
        with self._lock:
            self._entries.clear()


LOGIN_LIMITER = LoginRateLimiter()


def reset_rate_limiter() -> None:
    """Limpa o estado do limitador de tentativas (uso em testes)."""
    LOGIN_LIMITER.reset()


def log_login_success(ip: str) -> None:
    logger.info("Admin login bem-sucedido (ip=%s)", ip)


def log_login_failure(ip: str, attempts: int, locked: bool) -> None:
    logger.warning(
        "Admin login falhou (ip=%s, tentativas=%d/%d%s)",
        ip,
        attempts,
        MAX_FAILED_ATTEMPTS,
        ", bloqueado 15 min" if locked else "",
    )


def log_login_blocked(ip: str, retry_after: int) -> None:
    logger.warning(
        "Admin login bloqueado por excesso de tentativas (ip=%s, restante=%ds)",
        ip,
        retry_after,
    )


def log_logout(ip: str) -> None:
    logger.info("Admin logout (ip=%s)", ip)
