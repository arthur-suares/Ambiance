"""Compara classificadores para o roteador da pergunta (precisa de lei? precisa de dados?).

Uso (a partir de backend/):
    python -m eval.router_compare
    python -m eval.router_compare --systems jev,luna --repeat 2

Lê eval/perguntas_roteador.jsonl (rótulos needs_law/needs_data) e testa:
- palavras_atual:     palavras-chave de antes de 12/12/2026, sem LLM (referência);
- palavras_corrigida: a reserva atual do roteador (src/ask_router._keyword_flags);
- llm_<modelo>:       LLM via OpenRouter (API Anthropic), com o prompt real do roteador (ROUTER_PROMPT);
- jev / luna:         modelos de decisão do OpenRouter (Decisions API), com as mesmas duas perguntas.

Grava o detalhe por pergunta e o resumo em eval/resultados/roteador/.
"""

from __future__ import annotations

import argparse
import json
import re
import statistics
import time
from pathlib import Path

import anthropic
import httpx

from src.ask_router import ROUTER_PROMPT, _keyword_flags, _normalize
from src.config import LLM_BASE_URL, LLM_MAX_TOKENS, LLM_MODEL, OPENROUTER_API_KEY

ROOT = Path(__file__).resolve().parent
DATASET = ROOT / "perguntas_roteador.jsonl"
OUT_DIR = ROOT / "resultados" / "roteador"
DECISIONS_URL = "https://openrouter.ai/api/alpha/decisions"
MODELS_URL = "https://openrouter.ai/api/v1/models"

LAW_DEF = (
    "A resposta depende do que a legislação ambiental brasileira diz: normas, artigos, obrigações, "
    "proibições, multas, penas, licenças, reserva legal, APP, CAR, embargos. Perguntar o que é um "
    "instrumento legal (ex.: o que é o CAR) também conta."
)
DATA_DEF = (
    "A resposta depende de consultar uma base de dados: quantidades, valores, rankings, comparações entre "
    "lugares, evolução no tempo ou mapa/gráfico (desmatamento, alertas, emissões, rebanho, soja, pastagem, "
    "exportações, focos de queimada) por município, estado, bioma ou ano."
)
CONTEXT_NOTE = (
    "Se houver pergunta anterior, use-a só para entender continuações curtas (ex.: 'e em 2022?' repete o "
    "pedido anterior para outro ano; 'e a multa?' passa a perguntar sobre a lei)."
)

# O LLM usa o prompt real do roteador, para o teste conferir o que vai para produção.
LLM_PROMPT = ROUTER_PROMPT

LLM_SCHEMA = {
    "type": "object",
    "properties": {
        "needs_law": {"type": "boolean"},
        "needs_data": {"type": "boolean"},
    },
    "required": ["needs_law", "needs_data"],
}

DECISION_QUESTIONS = {
    "needs_law": {
        "type": "noul",
        "instructions": f"A pergunta do usuário precisa da legislação para ser respondida? {LAW_DEF} {CONTEXT_NOTE}",
        "criteria": {
            "true": "Sim: pede o que a lei diz, uma regra, obrigação, multa, pena ou o que é um instrumento legal.",
            "false": "Não: pede só dados, uma definição geral, uma saudação ou algo sobre a plataforma.",
        },
    },
    "needs_data": {
        "type": "noul",
        "instructions": f"A pergunta do usuário precisa de consulta a dados para ser respondida? {DATA_DEF} {CONTEXT_NOTE}",
        "criteria": {
            "true": "Sim: pede números, rankings, lugares, períodos, evolução, mapa ou gráfico.",
            "false": "Não: pede só a regra da lei, uma definição geral, uma saudação ou algo sobre a plataforma.",
        },
    },
}

DECISION_MODELS = {"jev": "typesafe/jev-1.14", "luna": "openai/gpt-6-luna-decisions"}
LLM_MODELS = {"llm_atual": LLM_MODEL, "llm_haiku": "anthropic/claude-haiku-5.5"}

# Palavras-chave de antes da mudança de 12/12/2026, guardadas só como referência de comparação.
_LAW_OLD = re.compile(
    r"\b(lei|leis|artigo|artigos|codigo florestal|app|reserva legal|car|embargo|ibama|icmbio|multa|"
    r"infracao|crime ambiental|decreto|resolucao|conama|constituicao|legislacao|prodes|juridic\w*|norma)\b"
)
_DATA_OLD = re.compile(
    r"\b(soja|bovino|bovinos|rebanho|gado|abate|desmatamento|deter|emissoes|seeg|exporta\w*|trase|comex|"
    r"hectare|ha|tonelada|municipio|ranking|serie|producao|sorriso|mato grosso|para|mapbiomas|foco|focos|queimada)\b"
)


def _keywords_current(question: str, previous: str) -> dict:
    norm = _normalize(question)
    return {"needs_law": bool(_LAW_OLD.search(norm)), "needs_data": bool(_DATA_OLD.search(norm))}


def _keywords_fixed(question: str, previous: str) -> dict:
    law, data = _keyword_flags(question)
    return {"needs_law": law, "needs_data": data}


def _state(question: str, previous: str) -> str:
    return f"Pergunta anterior: {previous}\nPergunta: {question}" if previous else f"Pergunta: {question}"


def _call_llm(client: anthropic.Anthropic, model: str, question: str, previous: str) -> tuple[dict, dict]:
    budget = max(256, LLM_MAX_TOKENS)
    resp = client.messages.create(
        model=model,
        max_tokens=budget,
        system=LLM_PROMPT,
        tools=[{"name": "emit_route", "description": "Diz se a pergunta precisa de lei e de dados.",
                "input_schema": LLM_SCHEMA}],
        tool_choice={"type": "tool", "name": "emit_route"},
        messages=[{"role": "user", "content": _state(question, previous)}],
    )
    usage = {"input_tokens": resp.usage.input_tokens or 0, "output_tokens": resp.usage.output_tokens or 0}
    for block in resp.content:
        if getattr(block, "type", None) == "tool_use":
            data = dict(block.input or {})
            return {"needs_law": bool(data.get("needs_law")), "needs_data": bool(data.get("needs_data"))}, usage
    raise ValueError(f"sem saída estruturada (stop_reason={resp.stop_reason})")


def _call_decision(http: httpx.Client, model: str, question: str, previous: str) -> tuple[dict, dict]:
    r = http.post(DECISIONS_URL, json={"model": model, "state": _state(question, previous),
                                       "questions": DECISION_QUESTIONS})
    r.raise_for_status()
    body = r.json()
    ans = body["answers"]
    probs = {k: float(ans[k]["noul"]) for k in ("needs_law", "needs_data")}
    pred = {k: v >= 0.5 for k, v in probs.items()}
    pred["probs"] = probs
    usage = body.get("usage", {})
    return pred, {"input_tokens": usage.get("input_tokens", 0), "output_tokens": usage.get("output_tokens", 0),
                  "cost": usage.get("cost")}


def _prices(http: httpx.Client) -> dict[str, tuple[float, float]]:
    try:
        data = http.get(MODELS_URL).json()["data"]
    except Exception:
        return {}
    return {m["id"]: (float(m["pricing"].get("prompt") or 0), float(m["pricing"].get("completion") or 0))
            for m in data if m.get("pricing")}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--systems", default="palavras_atual,palavras_corrigida,llm_atual,llm_haiku,jev,luna")
    ap.add_argument("--repeat", type=int, default=1, help="repetições por pergunta (estabilidade)")
    args = ap.parse_args()
    systems = [s.strip() for s in args.systems.split(",") if s.strip()]

    rows = [json.loads(l) for l in DATASET.read_text(encoding="utf-8").splitlines() if l.strip()]
    client = anthropic.Anthropic(base_url=LLM_BASE_URL, auth_token=OPENROUTER_API_KEY, api_key=None)
    http = httpx.Client(headers={"Authorization": f"Bearer {OPENROUTER_API_KEY}"}, timeout=90)
    prices = _prices(http)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    details, summary = [], {}
    for system in systems:
        hits = {"needs_law": 0, "needs_data": 0, "both": 0}
        latencies, costs, errors, n, unstable = [], [], 0, 0, 0
        for row in rows:
            preds = []
            for rep in range(args.repeat):
                t0 = time.perf_counter()
                usage: dict = {}
                try:
                    if system == "palavras_atual":
                        pred = _keywords_current(row["pergunta"], row["anterior"])
                    elif system == "palavras_corrigida":
                        pred = _keywords_fixed(row["pergunta"], row["anterior"])
                    elif system in LLM_MODELS:
                        pred, usage = _call_llm(client, LLM_MODELS[system], row["pergunta"], row["anterior"])
                        pin, pout = prices.get(LLM_MODELS[system], (0.0, 0.0))
                        usage["cost"] = usage["input_tokens"] * pin + usage["output_tokens"] * pout
                    else:
                        pred, usage = _call_decision(http, DECISION_MODELS[system], row["pergunta"], row["anterior"])
                except Exception as exc:  # erro conta como errado nas duas perguntas
                    errors += 1
                    pred = {"needs_law": None, "needs_data": None, "error": str(exc)[:200]}
                dt = time.perf_counter() - t0
                if system.startswith(("llm", "jev", "luna")) and "error" not in pred:
                    latencies.append(dt)
                    if usage.get("cost") is not None:
                        costs.append(float(usage["cost"]))
                preds.append(pred)
                n += 1
                ok_law = pred["needs_law"] == row["needs_law"]
                ok_data = pred["needs_data"] == row["needs_data"]
                hits["needs_law"] += ok_law
                hits["needs_data"] += ok_data
                hits["both"] += ok_law and ok_data
                details.append({"system": system, "rep": rep, "id": row["id"], "grupo": row["grupo"],
                                "pergunta": row["pergunta"], "anterior": row["anterior"],
                                "esperado": {"needs_law": row["needs_law"], "needs_data": row["needs_data"]},
                                "previsto": pred, "acertou": ok_law and ok_data, "segundos": round(dt, 3)})
            if args.repeat > 1 and len({(p["needs_law"], p["needs_data"]) for p in preds}) > 1:
                unstable += 1
        summary[system] = {
            "acerto_ambas": round(hits["both"] / n, 3),
            "acerto_lei": round(hits["needs_law"] / n, 3),
            "acerto_dados": round(hits["needs_data"] / n, 3),
            "erros_api": errors,
            "instaveis": unstable if args.repeat > 1 else None,
            "latencia_mediana_s": round(statistics.median(latencies), 2) if latencies else None,
            "latencia_p90_s": round(sorted(latencies)[int(0.9 * (len(latencies) - 1))], 2) if latencies else None,
            "custo_por_1000_usd": round(1000 * sum(costs) / len(costs), 4) if costs else None,
        }
        print(system, summary[system], flush=True)

    stamp = time.strftime("%Y%m%d-%H%M%S")
    (OUT_DIR / f"detalhes_{stamp}.jsonl").write_text(
        "\n".join(json.dumps(d, ensure_ascii=False) for d in details) + "\n", encoding="utf-8")
    (OUT_DIR / f"resumo_{stamp}.json").write_text(
        json.dumps({"perguntas": len(rows), "repeat": args.repeat, "sistemas": summary}, ensure_ascii=False, indent=2),
        encoding="utf-8")
    print("gravado em", OUT_DIR)


if __name__ == "__main__":
    main()
