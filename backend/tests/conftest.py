"""Configuração comum dos testes."""
from __future__ import annotations

import pytest

import src.dashboard.chart_intent as chart_intent_mod


@pytest.fixture(autouse=True)
def _sem_llm_na_classificacao_de_grafico(monkeypatch):
    """A classificação do tipo de gráfico pode chamar o LLM quando o dicionário não resolve.
    Nos testes, essa chamada nunca vai à rede: falha e o fluxo segue sem tipo pedido.
    Testes que precisam simular o LLM trocam `chart_intent_mod.call_structured_llm` de novo."""
    def _bloqueado(**_kwargs):
        raise RuntimeError("LLM desativado nos testes")

    monkeypatch.setattr(chart_intent_mod, "call_structured_llm", _bloqueado)


@pytest.fixture(autouse=True)
def _sem_llm_no_roteador(monkeypatch):
    """O /api/ask no modo agro pergunta ao roteador se precisa de lei (src/ask_router.classify_needs).
    Nos testes, essa chamada nunca vai à rede: falha, e o agro segue sem lei buscada antes.
    tests/test_ask_router.py devolve a função original para testá-la."""
    import src.ask_router as router_mod

    def _bloqueado(_question, _previous=""):
        raise RuntimeError("LLM desativado nos testes")

    router_mod._classify_llm_cached.cache_clear()
    monkeypatch.setattr(router_mod, "_classify_llm", _bloqueado)
    yield
    router_mod._classify_llm_cached.cache_clear()


@pytest.fixture
def pg_schema(monkeypatch):
    """Schema temporário no PostgreSQL no lugar do schema trase.

    Devolve `run(sql, params=None)`, que executa como administrador (para criar tabelas e
    inserir linhas). As consultas do código em teste usam `readonly_connection`, que aponta o
    search_path para esse schema e troca para o papel agro_ro. O schema é apagado no fim.
    Pula o teste se o PostgreSQL não estiver acessível.
    """
    import uuid

    import psycopg

    import src.config as config_mod
    from src.database import READONLY_ROLE, connect_admin

    try:
        con = connect_admin(autocommit=True)
    except psycopg.Error as exc:
        pytest.skip(f"PostgreSQL indisponível: {exc}")
    schema = f"test_{uuid.uuid4().hex[:12]}"
    con.execute(f"CREATE SCHEMA {schema}")
    con.execute(f"""CREATE FUNCTION {schema}.strip_accents(text) RETURNS text
        LANGUAGE sql IMMUTABLE STRICT
        AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$""")
    con.execute(f"GRANT USAGE ON SCHEMA {schema} TO {READONLY_ROLE}")
    con.execute(f"ALTER DEFAULT PRIVILEGES IN SCHEMA {schema} GRANT SELECT ON TABLES TO {READONLY_ROLE}")
    monkeypatch.setattr(config_mod, "TRASE_SCHEMA", schema)

    def run(sql, params=None):
        with con.cursor() as cur:
            cur.execute(f"SET search_path TO {schema}, public")
            if params and isinstance(params, list) and params and isinstance(params[0], (list, tuple)):
                cur.executemany(sql, params)
            else:
                cur.execute(sql, params)

    run.schema = schema
    try:
        yield run
    finally:
        con.execute(f"DROP SCHEMA {schema} CASCADE")
        con.close()
