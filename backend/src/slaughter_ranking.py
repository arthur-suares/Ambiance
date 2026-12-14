"""Ranking anual de peso de carcaças por UF de abate, a partir do SIDRA 1092."""
from __future__ import annotations

from decimal import Decimal
import re
import unicodedata

from psycopg.errors import UndefinedTable

from src.agro_db import readonly_conn

SOURCE = "IBGE · Pesquisa Trimestral do Abate de Animais (SIDRA 1092)"
SOURCE_URL = "https://sidra.ibge.gov.br/tabela/1092"
CAVEAT = "Peso de carcaças de bovinos abatidos sob inspeção, atribuído à UF do abate. UFs com trimestre ausente ou sigiloso ficam fora do ranking."

_MEASURE = r"(?:abate (?:de bovinos|bovino)|peso (?:das|de) carcacas(?: bovinas)?|producao de carne bovina)"
_PLACE = r"(?: do brasil| no brasil| por (?:uf|estado))?"
_PERIOD = r"(?: (?:em|de|no ano de) (?P<year>(?:19|20)\d{2}))?"
_PREFIX = r"(?:(?:quero saber|mostre(?: me)?(?: no (?:mapa|grafico))?|mostre o (?:mapa|grafico) de|me mostra|qual e|qual|quais sao) )*"
_INTENTS = (
    re.compile(_PREFIX + r"(?:o )?(?:ranking|grafico|top(?: (?P<limit>[1-9]\d?))?) (?:dos? estados )?(?:do |de |por |em )?"
               + _MEASURE + _PLACE + _PERIOD),
    re.compile(_PREFIX + r"(?:os )?(?:(?:top )?(?P<limit>[1-9]\d?) )?(?:maiores )?estados (?:produtores de carne bovina|que mais produziram carne bovina|em producao de carne bovina)"
               + _PLACE + _PERIOD),
)


def parse_slaughter_ranking(question: str) -> tuple[int | None, int] | None:
    folded = unicodedata.normalize("NFKD", question.lower()).encode("ascii", "ignore").decode()
    folded = " ".join(re.sub(r"[^a-z0-9]+", " ", folded).split())
    for pattern in _INTENTS:
        match = pattern.fullmatch(folded)
        if match:
            year, limit = match.group("year", "limit")
            # "Ranking ... por UF/estado" sem número pede a lista de estados (botão da página inicial).
            default = 10 if re.search(r" por (?:uf|estado)\b", folded) else 3
            return int(year) if year else None, min(int(limit), 27) if limit else default
    return None


def _read_ranking(year: int | None, limit: int):
    with readonly_conn() as conn, conn.cursor() as cur:
        cur.execute("""
            WITH annual AS (
                SELECT ano, uf, min(uf_nome) AS estado, sum(carcacas_kg)::bigint AS carcacas_kg
                FROM agro.fato_ibge_abate_bovino_uf_trimestre
                GROUP BY ano, uf
                HAVING count(DISTINCT trimestre) FILTER (WHERE carcacas_kg IS NOT NULL) = 4
            )
            SELECT ano, uf, estado, carcacas_kg, count(*) OVER () AS ufs_com_dados
            FROM annual
            WHERE ano = COALESCE(%s, (SELECT max(ano) FROM annual))
            ORDER BY carcacas_kg DESC, uf
            LIMIT %s
        """, (year, limit))
        return cur.fetchall()


def _format_tonnes(kg: int) -> str:
    return f"{Decimal(kg) / 1000:,.3f}".rstrip("0").rstrip(".").translate(str.maketrans(",.", ".,"))


def answer_slaughter_ranking(year: int | None, limit: int) -> dict:
    result = {"domain": "agro", "stop_reason": "end_turn", "llm_calls": 0, "total_tokens": 0,
              "sources": [], "tool_calls": [], "tables": [], "charts": [], "map_spec": None,
              "available_views": []}
    try:
        ranking = _read_ranking(year, limit)
    except UndefinedTable:
        ranking = []
    if not ranking:
        period = f" para {year}" if year is not None else ""
        result["answer"] = f"A base de peso de carcaças bovinas ainda não tem quatro trimestres publicados por UF{period}."
        return result

    from src.dashboard.studio import build_studio_dashboard

    effective_year = ranking[0]["ano"]
    rows = [
        {"posicao": position, "uf": row["uf"], "estado": row["estado"], "ano": effective_year,
         "carcacas_t": float(Decimal(row["carcacas_kg"]) / 1000)}
        for position, row in enumerate(ranking, 1)
    ]
    title = f"Peso de carcaças bovinas por UF de abate · {effective_year}"
    lines = [f"{row['posicao']}. **{row['estado']} ({row['uf']})** · {_format_tonnes(raw['carcacas_kg'])} t"
             for row, raw in zip(rows, ranking, strict=True)]
    coverage = ranking[0]["ufs_com_dados"]
    tables = [{"label": "D1", "purpose": title, "columns": list(rows[0]), "rows": rows,
               "source": SOURCE, "method_url": SOURCE_URL}]
    dashboard = build_studio_dashboard(title, tables, None)
    result.update({
        "answer": f"Em {effective_year}, o ranking por peso de carcaças bovinas foi:\n\n"
                  + "\n".join(lines) + f"\n\n{CAVEAT} O ranking considera {coverage} UFs com dados completos. "
                  + f"Fonte: {SOURCE} [D1].",
        "tables": tables,
        "dashboard": dashboard,
        "charts": [{
            "title": title, "subtitle": SOURCE, "chart_type": "horizontal_bar",
            "unit": "t", "x_label": "Toneladas", "precision": 3,
            "labels": [f"{row['estado']} ({row['uf']})" for row in rows],
            "series": [{"name": "Peso de carcaças", "values": [row["carcacas_t"] for row in rows]}],
        }],
        "map_spec": {"title": title, "year": effective_year, "state_ranking": {
            "evidence_label": "D1", "unit": "t", "label": "Peso de carcaças bovinas",
            "source": SOURCE, "method_url": SOURCE_URL, "caveat": CAVEAT, "ufs_com_dados": coverage,
        }},
        "available_views": [
            {"key": "charts", "label": "Ver gráfico do ranking", "summary": title},
            {"key": "map", "label": "Ver ranking no mapa", "summary": title},
            {"key": "data", "label": "Conferir dados", "summary": title},
        ],
    })
    return result
