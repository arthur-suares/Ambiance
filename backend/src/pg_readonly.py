"""Usuário de login sem privilégios para o SQL gerado pelo LLM.

O SQL do LLM rodava numa conexão aberta pelo administrador (PG_USER, superusuário) e
rebaixada com `SET LOCAL ROLE agro_ro`. Esse rebaixamento pode ser desfeito de dentro de
um SELECT (`set_config('role', ...)`), devolvendo os poderes de superusuário. Aqui a
conexão é aberta direto por um usuário que só é membro de agro_ro: trocar de papel leva,
no máximo, de volta a ele mesmo.

- connect_llm(): conexão para o SQL do LLM (src/database.py e src/agro_db.py);
- create_readonly_login(): cria ou atualiza o usuário e grava a senha no .env
  (python -m src.cli create-readonly-user).

Se o usuário ainda não foi criado (PG_READONLY_PASSWORD vazio), connect_llm() usa o
administrador com um aviso, para a instalação continuar funcionando até rodar o comando.
"""

from __future__ import annotations

import os
import re
import secrets
import sys
from pathlib import Path

import psycopg
from psycopg import sql as pgsql

from src import config as config_mod

READONLY_ROLE = "agro_ro"
CHAT_TABLES = ("public.app_chat_sessions", "public.app_chat_turns")
_warned = False


def _readonly_credentials() -> tuple[str, str]:
    user = os.getenv("PG_READONLY_USER") or config_mod.PG_READONLY_USER
    password = os.getenv("PG_READONLY_PASSWORD") or config_mod.PG_READONLY_PASSWORD
    return user, password


def readonly_login_configured() -> bool:
    return bool(_readonly_credentials()[1])


def connect_llm(**kwargs) -> psycopg.Connection:
    """Conexão para executar SQL do LLM: usuário sem privilégios, se configurado."""
    global _warned
    user, password = _readonly_credentials()
    if not password:
        if not _warned:
            print("Aviso: PG_READONLY_PASSWORD vazio; o SQL do LLM usa o usuário administrador. "
                  "Rode: python -m src.cli create-readonly-user", file=sys.stderr)
            _warned = True
        user, password = config_mod.PG_USER, config_mod.PG_PASSWORD
    return psycopg.connect(host=config_mod.PG_HOST, port=config_mod.PG_PORT, user=user, password=password,
                           dbname=config_mod.PG_DATABASE, connect_timeout=config_mod.PG_CONNECT_TIMEOUT, **kwargs)


def _write_env(path: Path, values: dict[str, str]) -> None:
    lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    pending = dict(values)
    for i, line in enumerate(lines):
        m = re.match(r"\s*([A-Z_][A-Z0-9_]*)\s*=", line)
        if m and m.group(1) in pending:
            lines[i] = f"{m.group(1)}={pending.pop(m.group(1))}"
    lines += [f"{k}={v}" for k, v in pending.items()]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def create_readonly_login(user: str | None = None, env_path: Path | None = None) -> str:
    """Cria (ou atualiza) o usuário de login do LLM com senha nova e grava no .env. Devolve o nome."""
    user = user or config_mod.PG_READONLY_USER
    if not re.fullmatch(r"[a-z_][a-z0-9_]*", user):
        raise ValueError(f"Nome de usuário inválido: {user!r}")
    if user in (config_mod.PG_USER, READONLY_ROLE):
        raise ValueError(f"O usuário do LLM precisa ser diferente de {config_mod.PG_USER} e de {READONLY_ROLE}.")
    password = secrets.token_urlsafe(32)
    ident = pgsql.Identifier(user)
    attrs = pgsql.SQL("LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT "
                      "CONNECTION LIMIT 20 PASSWORD {}").format(pgsql.Literal(password))
    with psycopg.connect(host=config_mod.PG_HOST, port=config_mod.PG_PORT, user=config_mod.PG_USER,
                         password=config_mod.PG_PASSWORD, dbname=config_mod.PG_DATABASE,
                         connect_timeout=config_mod.PG_CONNECT_TIMEOUT, autocommit=True) as con:
        exists = con.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (user,)).fetchone()
        verb = "ALTER" if exists else "CREATE"
        con.execute(pgsql.SQL(verb + " ROLE {} WITH ").format(ident) + attrs)
        con.execute(pgsql.SQL("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = {r}) THEN "
                              "CREATE ROLE {i} NOLOGIN; END IF; END $$").format(
            r=pgsql.Literal(READONLY_ROLE), i=pgsql.Identifier(READONLY_ROLE)))
        con.execute(pgsql.SQL("GRANT {} TO {}").format(pgsql.Identifier(READONLY_ROLE), ident))
        con.execute(pgsql.SQL("GRANT CONNECT ON DATABASE {} TO {}").format(
            pgsql.Identifier(config_mod.PG_DATABASE), ident))
        # Defaults da sessão: mesmo sem o BEGIN READ ONLY do código, nada é gravado.
        con.execute(pgsql.SQL("ALTER ROLE {} SET default_transaction_read_only = on").format(ident))
        con.execute(pgsql.SQL("ALTER ROLE {} SET statement_timeout = '60s'").format(ident))
        # Conversas dos usuários não são dados de consulta (restore_db.sh concede SELECT em todo o public).
        for table in CHAT_TABLES:
            if con.execute("SELECT to_regclass(%s)", (table,)).fetchone()[0] is not None:
                con.execute(pgsql.SQL("REVOKE ALL ON {} FROM {}, {}").format(
                    pgsql.Identifier(*table.split(".")), pgsql.Identifier(READONLY_ROLE), ident))
    _write_env(env_path or config_mod.PROJECT_ROOT / ".env",
               {"PG_READONLY_USER": user, "PG_READONLY_PASSWORD": password})
    os.environ["PG_READONLY_USER"], os.environ["PG_READONLY_PASSWORD"] = user, password
    return user
