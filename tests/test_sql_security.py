"""Segurança do SQL gerado pelo LLM: checagem do texto e usuário sem privilégios no banco."""
from __future__ import annotations

import psycopg
import pytest

from src.pg_readonly import _write_env, readonly_login_configured
from src.sql_guard import UnsafeSqlError, clean_select


@pytest.mark.parametrize("sql", [
    "SELECT set_config('role', 'rag', true)",
    "select SET_CONFIG ('session_authorization','rag',true)",
    "SELECT query_to_xml('select 1', true, false, '')",
    "SELECT pg_read_file('postgresql.conf')",
    "SELECT * FROM pg_ls_dir('.')",
    'SELECT U&"\\0073et_config"(\'role\', \'rag\', true)',
    "DELETE FROM supply_chain",
    "/* SELECT */ UPDATE supply_chain SET year = 1",
])
def test_guard_recusa_sql_perigoso(sql):
    with pytest.raises(UnsafeSqlError):
        clean_select(sql)


def test_guard_aceita_select_e_with():
    assert clean_select("  SELECT 1;  ") == "SELECT 1"
    assert clean_select("WITH a AS (SELECT 1) SELECT * FROM a").startswith("WITH")


def test_write_env_substitui_e_acrescenta(tmp_path):
    env = tmp_path / ".env"
    env.write_text("PG_USER=rag\nPG_READONLY_PASSWORD=velha\n# comentario\n", encoding="utf-8")
    _write_env(env, {"PG_READONLY_PASSWORD": "nova", "PG_READONLY_USER": "agro_reader"})
    assert env.read_text(encoding="utf-8").splitlines() == [
        "PG_USER=rag", "PG_READONLY_PASSWORD=nova", "# comentario", "PG_READONLY_USER=agro_reader"]


@pytest.fixture
def llm_cursor():
    if not readonly_login_configured():
        pytest.skip("usuário do LLM não criado (python -m src.cli create-readonly-user)")
    from src.database import readonly_connection
    try:
        with readonly_connection(timeout=5) as con, con.cursor() as cur:
            yield cur
    except psycopg.OperationalError as exc:
        pytest.skip(f"PostgreSQL indisponível: {exc}")


def test_conexao_do_llm_nao_e_superusuario(llm_cursor):
    llm_cursor.execute("SELECT session_user, (SELECT rolsuper FROM pg_roles WHERE rolname = session_user)")
    user, is_super = llm_cursor.fetchone()
    assert user != "rag" and is_super is False


@pytest.mark.parametrize("sql", [
    "SELECT set_config('role', 'rag', true)",
    "SELECT set_config('session_authorization', 'rag', true)",
    "SELECT pg_read_file('postgresql.conf', 0, 10)",
    "SELECT count(*) FROM public.app_chat_turns",
])
def test_banco_recusa_escalada_mesmo_sem_o_guard(llm_cursor, sql):
    # Executa direto no cursor, sem clean_select: a proteção tem de vir do próprio banco.
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        llm_cursor.execute(sql)
