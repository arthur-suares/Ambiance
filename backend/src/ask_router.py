"""Roteamento da pergunta antes de escolher o agente e de decidir se a tela mergulha no globo.

O LLM responde duas perguntas de sim ou não, e o código deriva o resto (`_decide`):

| needs_law | needs_data | agent | visual |
|-----------|------------|-------|--------|
| sim       | não        | laws  | não    |  -> agente de leis (src/rag.py)
| não       | sim        | agro  | sim    |  -> agente agro (src/agro_chat.py) e globo
| sim       | sim        | agro  | sim    |  -> agro, com os trechos de lei buscados antes
| não       | não        | agro  | não    |  -> agro, resposta em texto (conceito, saudação)

- Pedido explícito de mapa/gráfico é resolvido por regra, sem LLM: vai para o agro com globo e
  `needs_law = None` (o /api/ask pergunta depois só isso, com `classify_needs`).
- Se o LLM falhar, as palavras-chave fazem só uma separação simples (erram uma em cada cinco perguntas,
  ver docs/planos/PLANO_ROTEADOR.md): palavra de lei sem palavra de dados vai para `laws`; o resto vai
  para o agro com globo e `needs_law = False` (o agro ainda pode buscar lei com `search_laws`).

O campo `route` ("laws", "answer" ou "map") é obsoleto: continua só por compatibilidade.
"""

from __future__ import annotations

import logging
import re
import unicodedata
from functools import lru_cache

logger = logging.getLogger(__name__)

AGENTS = ("laws", "agro")

_VISUAL_RE = re.compile(
    r"\b(mapa|mapas|grafico|graficos|dashboard|painel|visualiz\w*|plot\w*|heatmap|mostr\w* no mapa)\b"
)

# Reserva para quando o LLM falha. Procuradas no texto sem acentos (ver _normalize).
_LAW_TERMS = re.compile(
    r"\b(lei|leis|artigo|artigos|codigo florestal|app|reserva legal|preservacao permanente|car|embargo\w*|"
    r"ibama|icmbio|multa|multas|pena|penas|infracao|infracoes|crime ambiental|decreto|resolucao|conama|"
    r"constituicao|legislacao|licenciamento|obrigac\w*|juridic\w*|norma|normas)\b"
)
# "ha" e "para" não entram soltos: viram "há" e a preposição "para" depois de tirar os acentos.
_DATA_TERMS = re.compile(
    r"\b(soja|bovino|bovinos|rebanho|gado|abate|desmatamento|deter|prodes|alertas?|emissoes|seeg|export\w*|"
    r"trase|comex|hectare|hectares|tonelada|toneladas|municipio|municipios|ranking|serie|producao|pastagem|"
    r"sorriso|mato grosso|mapbiomas|foco|focos|queimada|queimadas)\b"
)
_PARA_ACCENT = re.compile(r"\bpará\b")  # procurado antes de tirar os acentos ("parágrafo" não conta)
_PARA_STATE = re.compile(r"\b(?:no|do|ao|em|estado do)\s+para\b")  # "no para" sem acento = Pará
_HA_UNIT = re.compile(r"\d\s*ha\b")  # "500 ha" = hectares

ROUTER_PROMPT = """Você classifica perguntas de uma plataforma sobre agropecuária, território e meio ambiente no Brasil.
A plataforma tem uma base de leis ambientais federais e uma base de dados (desmatamento, alertas, emissões,
rebanho, soja, pastagem, exportações, focos de queimada) por município, estado, bioma e ano.

Responda duas perguntas independentes, cada uma com verdadeiro ou falso:
- needs_law: A resposta depende do que a legislação ambiental brasileira diz: normas, artigos, obrigações, \
proibições, multas, penas, licenças, reserva legal, APP, CAR, embargos. Perguntar o que é um instrumento legal \
(ex.: o que é o CAR) também conta.
- needs_data: A resposta depende de consultar uma base de dados: quantidades, valores, rankings, comparações \
entre lugares, evolução no tempo ou mapa/gráfico (desmatamento, alertas, emissões, rebanho, soja, pastagem, \
exportações, focos de queimada) por município, estado, bioma ou ano.

Uma pergunta pode precisar das duas coisas, de uma só ou de nenhuma. Definições gerais ("o que é a
Amazônia Legal?", "o que é o PRODES?"), saudações e perguntas sobre a plataforma não precisam de nenhuma.
Se houver pergunta anterior, use-a só para entender continuações curtas (ex.: 'e em 2022?' repete o pedido \
anterior para outro ano; 'e a multa?' passa a perguntar sobre a lei)."""

ROUTER_SCHEMA = {
    "type": "object",
    "properties": {
        "needs_law": {"type": "boolean"},
        "needs_data": {"type": "boolean"},
        "reason": {"type": "string", "description": "Justificativa curta (até 15 palavras)."},
    },
    "required": ["needs_law", "needs_data"],
}


def _normalize(text: str) -> str:
    text = unicodedata.normalize("NFKD", text.lower())
    return "".join(ch for ch in text if not unicodedata.combining(ch))


def _keyword_flags(question: str) -> tuple[bool, bool]:
    """(tem palavra de lei, tem palavra de dados), sem LLM."""
    norm = _normalize(question)
    law = bool(_LAW_TERMS.search(norm))
    data = bool(
        _DATA_TERMS.search(norm)
        or _PARA_ACCENT.search(question.lower())
        or _PARA_STATE.search(norm)
        or _HA_UNIT.search(norm)
    )
    return law, data


def _decide(needs_law: bool, needs_data: bool) -> dict:
    """Agente, globo e rota antiga a partir das duas respostas (tabela da docstring)."""
    agent = "laws" if needs_law and not needs_data else "agro"
    visual = needs_data
    route = "laws" if agent == "laws" else ("map" if visual else "answer")
    return {"agent": agent, "visual": visual, "route": route}


def fallback_route(question: str) -> dict:
    """Reserva sem LLM: só lei vai para `laws`; o resto vai para o agro com globo e sem lei buscada antes."""
    law, data = _keyword_flags(question)
    if law and not data:
        return {"agent": "laws", "needs_law": True, "needs_data": False, "visual": False, "route": "laws",
                "decided_by": "fallback", "reason": ""}
    return {"agent": "agro", "needs_law": False, "needs_data": data, "visual": True, "route": "map",
            "decided_by": "fallback", "reason": ""}


def _as_bool(value: object) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str) and value.strip().lower() in ("true", "false", "sim", "nao", "não"):
        return value.strip().lower() in ("true", "sim")
    raise ValueError(f"valor booleano inválido do LLM: {value!r}")


def _classify_llm(question: str, previous: str = "") -> tuple[bool, bool, str]:
    from src.dashboard._llm import call_structured_llm

    content = f"Pergunta: {question}"
    if previous:
        content = f"Pergunta anterior: {previous}\n{content}"
    payload, _, _ = call_structured_llm(
        system=ROUTER_PROMPT,
        user_content=content,
        tool_name="emit_route",
        tool_description="Diz se a pergunta precisa de lei e se precisa de dados.",
        input_schema=ROUTER_SCHEMA,
        max_tokens=256,
    )
    if "needs_law" not in payload or "needs_data" not in payload:
        raise ValueError(f"resposta incompleta do LLM: {payload!r}")
    return _as_bool(payload["needs_law"]), _as_bool(payload["needs_data"]), str(payload.get("reason") or "").strip()


@lru_cache(maxsize=512)
def _classify_llm_cached(question: str, previous: str) -> tuple[bool, bool, str]:
    # lru_cache não guarda exceções: se o LLM falhar, a próxima chamada tenta de novo.
    return _classify_llm(question, previous)


def _clean(question: str | None, previous: str | None) -> tuple[str, str]:
    return " ".join((question or "").split()), " ".join((previous or "").split())[:600]


def classify_needs(question: str, previous: str | None = None) -> dict | None:
    """Só as duas respostas do LLM (`needs_law`, `needs_data`, `reason`), ou None se o LLM falhar."""
    question, previous = _clean(question, previous)
    try:
        needs_law, needs_data, reason = _classify_llm_cached(question, previous)
    except Exception as exc:
        logger.warning("Classificação da pergunta pelo LLM falhou: %s", exc)
        return None
    return {"needs_law": needs_law, "needs_data": needs_data, "reason": reason}


def route_question(question: str, previous: str | None = None) -> dict:
    question, previous = _clean(question, previous)
    if _VISUAL_RE.search(_normalize(question)):
        return {"agent": "agro", "needs_law": None, "needs_data": True, "visual": True, "route": "map",
                "decided_by": "rules", "reason": "pedido explícito de mapa/gráfico"}
    needs = classify_needs(question, previous)
    if needs is None:  # sem LLM, a landing continua funcionando com a reserva por palavras-chave
        return fallback_route(question)
    return {**_decide(needs["needs_law"], needs["needs_data"]), "needs_law": needs["needs_law"],
            "needs_data": needs["needs_data"], "decided_by": "llm", "reason": needs["reason"]}
