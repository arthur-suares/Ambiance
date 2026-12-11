"""Roteamento da pergunta feita na landing, ANTES de decidir se a tela mergulha no mapa.

Três destinos:
- "laws":   pergunta sobre legislação (normas, artigos, multas, obrigações) -> painel da landing, modo laws.
- "answer": pergunta conceitual/geral que não precisa consultar dados (ex.: "o que é a Amazônia Legal?")
            -> painel da landing, modo agro (resposta em texto, sem transição).
- "map":    pergunta que pede dados da base (números, rankings, séries, territórios) ou pede
            explicitamente mapa/gráfico/dashboard -> transição para o globo.

Pedido explícito de visual é resolvido por regra (sem custo). O resto vai para 1 chamada curta ao LLM.
Se o LLM falhar, cai na regra antiga por palavras-chave (a mesma do front).
"""

from __future__ import annotations

import logging
import re
import unicodedata
from functools import lru_cache

logger = logging.getLogger(__name__)

ROUTES = ("laws", "answer", "map")

_VISUAL_RE = re.compile(
    r"\b(mapa|mapas|grafico|graficos|dashboard|painel|visualiz\w*|plot\w*|heatmap|mostr\w* no mapa)\b"
)

# Mesma regra de front-v2/public/js/landing-ask.js e front-v2/src/api/ambianceClient.ts (fallback).
_LAW_TERMS = re.compile(
    r"\b(lei|leis|artigo|artigos|codigo florestal|app|reserva legal|car|embargo|ibama|icmbio|multa|"
    r"infracao|crime ambiental|decreto|resolucao|conama|constituicao|legislacao|prodes|juridic\w*|norma)\b"
)
_DATA_TERMS = re.compile(
    r"\b(soja|bovino|bovinos|rebanho|gado|abate|desmatamento|deter|emissoes|seeg|exporta\w*|trase|comex|"
    r"hectare|ha|tonelada|municipio|ranking|serie|producao|sorriso|mato grosso|para|mapbiomas|foco|focos|queimada)\b"
)

ROUTER_PROMPT = """Você roteia perguntas de uma plataforma sobre agropecuária, território e meio ambiente no Brasil.
A plataforma tem: (1) uma base de leis ambientais federais; (2) uma base de dados (desmatamento, emissões,
rebanho, soja, abate, exportações/fluxos Trase, focos de queimada) por município/UF/ano, exibida em mapa e gráficos.

Escolha UM destino:
- "laws": a pergunta é sobre o que a legislação diz: normas, artigos, obrigações, proibições, multas,
  sanções, licenças, reserva legal, APP, CAR, embargos. Mesmo que cite desmatamento ou um estado, se o que
  se quer saber é a regra jurídica, é "laws".
- "map": a resposta exige CONSULTAR DADOS: quantidades, valores, rankings, comparações entre lugares,
  evolução no tempo, "quais municípios...", "quanto...", ou pede mapa/gráfico/dashboard.
- "answer": pergunta conceitual ou geral que se responde em texto sem consultar dados nem citar artigos de
  lei: definições ("o que é a Amazônia Legal?", "o que é o PRODES?"), explicações de conceito, saudações,
  perguntas sobre a plataforma.

Na dúvida entre "answer" e "map", escolha "map" só se houver números/territórios/período a consultar.
Se vier a pergunta anterior da conversa, use-a só para entender continuações curtas ("e em 2022?", "e no Cerrado?")."""

ROUTER_SCHEMA = {
    "type": "object",
    "properties": {
        "route": {"type": "string", "enum": list(ROUTES)},
        "reason": {"type": "string", "description": "Justificativa curta (até 15 palavras)."},
    },
    "required": ["route"],
}


def _normalize(text: str) -> str:
    text = unicodedata.normalize("NFKD", text.lower())
    return "".join(ch for ch in text if not unicodedata.combining(ch))


def legacy_route(question: str) -> str:
    """Regra antiga por palavras-chave: só 'laws' ou 'map'."""
    norm = _normalize(question)
    return "laws" if _LAW_TERMS.search(norm) and not _DATA_TERMS.search(norm) else "map"


def _route_llm(question: str, previous: str = "") -> tuple[str, str]:
    from src.dashboard._llm import call_structured_llm

    content = f"Pergunta: {question}"
    if previous:
        content = f"Pergunta anterior: {previous}\n{content}"
    payload, _, _ = call_structured_llm(
        system=ROUTER_PROMPT,
        user_content=content,
        tool_name="emit_route",
        tool_description="Define para onde a pergunta vai: laws, answer ou map.",
        input_schema=ROUTER_SCHEMA,
        max_tokens=256,
    )
    route = str(payload.get("route") or "").strip().lower()
    if route not in ROUTES:
        raise ValueError(f"rota inválida do LLM: {route!r}")
    return route, str(payload.get("reason") or "").strip()


@lru_cache(maxsize=512)
def _route_llm_cached(question: str, previous: str) -> tuple[str, str]:
    # lru_cache não guarda exceções: se o LLM falhar, a próxima chamada tenta de novo.
    return _route_llm(question, previous)


def route_question(question: str, previous: str | None = None) -> dict:
    question = " ".join((question or "").split())
    previous = " ".join((previous or "").split())[:600]
    if _VISUAL_RE.search(_normalize(question)):
        return {"route": "map", "decided_by": "rules", "reason": "pedido explícito de mapa/gráfico"}
    try:
        route, reason = _route_llm_cached(question, previous)
        return {"route": route, "decided_by": "llm", "reason": reason}
    except Exception as exc:  # sem LLM, a landing continua funcionando com a regra antiga
        logger.warning("Roteador da pergunta caiu na regra por palavras-chave: %s", exc)
        return {"route": legacy_route(question), "decided_by": "fallback", "reason": ""}
