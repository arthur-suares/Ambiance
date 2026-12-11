"""Banco analítico do Trase no PostgreSQL (schema `trase`).

- readonly_connection(): conexão em transação READ ONLY, com a role agro_ro, statement_timeout
  e search_path no schema trase. Usada pelas consultas prontas (src/queries.py,
  src/soy/queries.py) e pelo SQL gerado pelo LLM.
- query_df(): executa uma consulta parametrizada (placeholders %s) e devolve um DataFrame.
- run_readonly_sql(): executa SQL arbitrário (do LLM), checado por src/sql_guard.py, com limite
  de linhas e de tempo.
- is_available() / soy_available(): o schema trase existe e tem os fluxos de cada cadeia.
- build_database(): (re)cria o schema trase (ver src/trase_load.py).

Os fluxos da cadeia são views sobre agro.fato_trase_fluxos; o resto do schema é carregado dos
CSVs do Trase. Decisão registrada em docs/adr/0001-consolidar-dados-no-postgres.md.
"""

from __future__ import annotations

from contextlib import contextmanager
from decimal import Decimal

import pandas as pd
import psycopg
from psycopg import sql as pgsql

import src.config as config_mod
from src.config import PG_CONNECT_TIMEOUT, PG_DATABASE, PG_HOST, PG_PASSWORD, PG_PORT, PG_USER, SQL_MAX_ROWS, SQL_TIMEOUT_SECONDS
from src.sql_guard import UnsafeSqlError, clean_select
from src.pg_readonly import connect_llm

READONLY_ROLE = "agro_ro"

# Identificadores gravados em DatasetResult.database (painel e result_store).
BEEF_DATABASE = "trase.beef"
SOY_DATABASE = "trase.soy"
LEGACY_SOY_DATABASE = "soy.duckdb"  # valor de resultados salvos antes da migração


class SqlError(Exception):
    pass


def _schema() -> str:
    # Lido a cada conexão (e não no import) para os testes poderem apontar para um schema temporário.
    return config_mod.TRASE_SCHEMA


def connect_admin(**kwargs) -> psycopg.Connection:
    """Conexão com o usuário do .env, para a carga do schema (não use para SQL do LLM)."""
    return psycopg.connect(host=PG_HOST, port=PG_PORT, user=PG_USER, password=PG_PASSWORD, dbname=PG_DATABASE,
                           connect_timeout=PG_CONNECT_TIMEOUT, **kwargs)


@contextmanager
def readonly_connection(timeout: float = SQL_TIMEOUT_SECONDS, schema: str | None = None):
    """Transação somente leitura, role agro_ro, statement_timeout e search_path = schema trase, public.

    A conexão é aberta pelo usuário sem privilégios do LLM (src/pg_readonly.py), não pelo administrador.
    """
    con = connect_llm()
    try:
        con.read_only = True
        with con.cursor() as cur:
            cur.execute(pgsql.SQL("SET LOCAL ROLE {}").format(pgsql.Identifier(READONLY_ROLE)))
            cur.execute(pgsql.SQL("SET LOCAL statement_timeout = {}").format(pgsql.Literal(int(timeout * 1000))))
            cur.execute(pgsql.SQL("SET LOCAL search_path TO {}, public").format(pgsql.Identifier(schema or _schema())))
        yield con
    finally:
        try:
            con.rollback()
        finally:
            con.close()


def _to_float(value):
    return float(value) if isinstance(value, Decimal) else value


# OIDs dos tipos numéricos do Postgres (int2, int4, int8, oid, float4, float8, numeric).
NUMERIC_OIDS = {20, 21, 23, 26, 700, 701, 1700}


def _frame(cur) -> pd.DataFrame:
    description = cur.description or []
    df = pd.DataFrame(cur.fetchall(), columns=[d.name for d in description])
    # Por posição: o SQL do LLM pode repetir nomes de coluna (ex.: dois count).
    for i, d in enumerate(description):
        col = df.iloc[:, i]
        # numeric vira Decimal e coluna numérica só com NULL vira None: converte para float (NaN), como o
        # resto do pipeline espera.
        if d.type_code in NUMERIC_OIDS and col.dtype == object:
            df.isetitem(i, pd.to_numeric(col.map(_to_float), errors="coerce"))
    return df


def query_df(query: str, params: list | tuple | None = None, *, con=None) -> pd.DataFrame:
    """Executa uma consulta parametrizada (%s) e devolve um DataFrame."""
    if con is not None:
        with con.cursor() as cur:
            cur.execute(query, params)
            return _frame(cur)
    with readonly_connection() as own:
        return query_df(query, params, con=own)


def query_one(query: str, params: list | tuple | None = None, *, con=None):
    """Primeira linha (tupla) de uma consulta parametrizada, ou None."""
    if con is not None:
        with con.cursor() as cur:
            cur.execute(query, params)
            return cur.fetchone()
    with readonly_connection() as own:
        return query_one(query, params, con=own)


def run_readonly_sql(query: str, max_rows: int = SQL_MAX_ROWS,
                     timeout: float = SQL_TIMEOUT_SECONDS) -> tuple[pd.DataFrame, bool]:
    """Executa uma única consulta SELECT do LLM. Devolve (resultado, truncado?)."""
    try:
        cleaned = clean_select(query)
    except UnsafeSqlError as e:
        raise SqlError(str(e)) from e
    # Quebras de linha: um comentário "--" no fim da consulta não engole o ")" e o LIMIT.
    wrapped = f"SELECT * FROM (\n{cleaned}\n) AS _q LIMIT {int(max_rows) + 1}"
    try:
        with readonly_connection(timeout) as con, con.cursor() as cur:
            # prepare=True força o protocolo estendido, que recusa mais de um comando por chamada.
            cur.execute(wrapped, prepare=True)
            df = _frame(cur)
    except psycopg.errors.QueryCanceled as e:
        raise SqlError(f"Consulta passou de {timeout:.0f}s e foi interrompida.") from e
    except psycopg.OperationalError as e:
        raise SqlError(f"Banco indisponível: {e}") from e
    except psycopg.Error as e:
        raise SqlError(f"{type(e).__name__}: {str(e).strip()}") from e
    truncated = len(df) > max_rows
    return df.head(max_rows), truncated


def _has_rows(relation: str) -> bool:
    try:
        with readonly_connection(timeout=5) as con, con.cursor() as cur:
            cur.execute(pgsql.SQL("SELECT 1 FROM {} LIMIT 1").format(pgsql.Identifier(relation)))
            return cur.fetchone() is not None
    except psycopg.Error:
        return False


def is_available() -> bool:
    """True se o schema trase tem os fluxos da carne bovina (build-db já rodou e o agro está carregado)."""
    return _has_rows("supply_chain")


def soy_available() -> bool:
    """True se o schema trase tem os fluxos da soja."""
    return _has_rows("soy_supply_chain")


# --- Construção e perfil -------------------------------------------------------------

def build_database(verbose: bool = True, data_root=None) -> dict:
    """(Re)cria o schema trase: views dos fluxos e tabelas carregadas dos CSVs do Trase."""
    from src.trase_load import build_trase_schema
    return build_trase_schema(data_root=data_root, verbose=verbose)


def get_profile(prefix: str = "") -> dict:
    """Tabelas e views do schema trase (opcionalmente só as que começam com `prefix`), com linhas e colunas."""
    with readonly_connection(timeout=120) as con:
        objects = query_df(
            """SELECT table_name AS name, CASE table_type WHEN 'VIEW' THEN 'view' ELSE 'tabela' END AS kind
               FROM information_schema.tables WHERE table_schema = current_schema() AND table_name LIKE %s
               ORDER BY 1""", [prefix + "%"], con=con)
        info = []
        for name, kind in objects.itertuples(index=False):
            rows = query_one(pgsql.SQL("SELECT COUNT(*) FROM {}").format(pgsql.Identifier(name)), con=con)[0]
            cols = query_df("""SELECT column_name, data_type FROM information_schema.columns
                               WHERE table_schema = current_schema() AND table_name = %s ORDER BY ordinal_position""",
                            [name], con=con)
            info.append({"name": name, "kind": kind, "rows": int(rows), "columns": list(cols.itertuples(index=False, name=None))})
        years = query_one("SELECT MIN(year), MAX(year) FROM supply_chain", con=con)
        return {"objects": info, "supply_chain_years": years}
