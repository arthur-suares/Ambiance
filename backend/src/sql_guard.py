"""Checagem do SQL gerado pelo LLM antes de ir ao PostgreSQL.

Segunda camada de defesa. A primeira é o próprio banco: a conexão é aberta pelo usuário sem
privilégios do LLM (src/pg_readonly.py), em transação READ ONLY e com statement_timeout. Esta
checagem cobre o caso de esse usuário não estar configurado (a conexão cai no administrador, e
um `set_config('role', ...)` dentro do SELECT devolveria os poderes de superusuário) e dá ao
LLM uma mensagem de erro clara. Recusa:

- uma única consulta, começando por SELECT ou WITH (o executor ainda usa o protocolo estendido,
  que recusa mais de um comando, e embrulha a consulta numa subconsulta);
- sem funções que trocam de papel ou configuração (set_config), executam SQL guardado em texto
  (query_to_xml e afins), acessam arquivos ou objetos grandes, ou mexem em outros processos;
- sem identificadores com escape Unicode (U&"..."), que permitiriam escrever esses nomes sem
  as letras aparecerem no texto.

A busca é feita no texto inteiro, inclusive dentro de strings e comentários: um falso positivo
só faz a consulta ser recusada com uma mensagem clara.
"""

from __future__ import annotations

import re

FORBIDDEN_FUNCTIONS = re.compile(
    r"\b("
    r"set_config|"
    r"query_to_xml\w*|cursor_to_xml\w*|table_to_xml\w*|schema_to_xml\w*|database_to_xml\w*|"
    r"pg_read_\w+|pg_ls_\w+|pg_stat_file|pg_file_\w+|lo_\w+|"
    r"dblink\w*|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|"
    r"pg_sleep\w*|pg_advisory\w*|pg_notify|pg_logical_\w+|pg_replication_\w+|"
    r"nextval|setval"
    r")\b",
    re.IGNORECASE,
)
UNICODE_ESCAPE = re.compile(r"\bU&['\"]", re.IGNORECASE)
LEADING_NOISE = re.compile(r"^(?:\s+|--[^\n]*\n?|/\*.*?\*/|\()+", re.DOTALL)


class UnsafeSqlError(ValueError):
    """SQL recusado antes da execução."""


def clean_select(sql: str) -> str:
    """Devolve o SQL sem espaços e ';' finais, ou levanta UnsafeSqlError explicando o motivo."""
    query = re.sub(r"[\s;]+$", "", (sql or "").strip())
    if not query:
        raise UnsafeSqlError("Consulta vazia.")
    head = LEADING_NOISE.sub("", query)
    if not re.match(r"(?:select|with)\b", head, re.IGNORECASE):
        raise UnsafeSqlError("Só consultas SELECT (ou WITH ... SELECT) são permitidas.")
    match = FORBIDDEN_FUNCTIONS.search(query)
    if match:
        raise UnsafeSqlError(f"Função não permitida em consultas somente leitura: {match.group(1)}.")
    if UNICODE_ESCAPE.search(query):
        raise UnsafeSqlError("Identificadores ou textos com escape Unicode (U&) não são permitidos.")
    return query
