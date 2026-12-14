"""Saúde do sistema para o admin: alertas de uso e drift de qualidade.

Só lê o que já está salvo (traces de uso e relatórios de avaliação). Não chama o LLM.
"""

from __future__ import annotations

from datetime import datetime, timedelta
import json
from pathlib import Path
import re
from typing import Any

from src import admin_stats
from src.config import BACKEND_ROOT

EVAL_DIR = BACKEND_ROOT / "eval" / "resultados"

# Limites dos alertas (janela dos últimos 7 dias, salvo o custo, que é do dia).
WINDOW_DAYS = 7
MIN_QUESTIONS = 5  # abaixo disso, porcentagens e médias enganam
MAX_ERROR_PCT = 10.0
MAX_AVG_SECONDS = 20.0
MAX_COST_TODAY_USD = 1.0
MIN_BALANCE_USD = 1.0

# Queda (em pontos de 0 a 1) que conta como drift de qualidade.
MAX_QUALITY_DROP = 0.05
QUALITY_METRICS = {
    "hit5": ("Artigo certo no top 5", "Hit@5"),
    "faithfulness": ("Fidelidade às fontes", "Faithfulness"),
    "values": ("Números corretos", "Acerto de valores"),
}


def _alert(key: str, label: str, status: str, value: str, limit: str) -> dict[str, str]:
    return {"key": key, "label": label, "status": status, "value": value, "limit": limit}


def _br(number: float, digits: int = 1) -> str:
    return f"{number:.{digits}f}".replace(".", ",")


def usage_alerts(
    records: list[dict[str, Any]],
    *,
    now: datetime,
    balance_usd: float | None = None,
) -> list[dict[str, str]]:
    """Alertas a partir dos registros de perguntas. status: ok, alert ou no_data."""
    start = now.date() - timedelta(days=WINDOW_DAYS - 1)
    dated = [r for r in records if r.get("dt") is not None]
    recent = [r for r in dated if r["dt"].date() >= start]
    # Cache e respostas gravadas não passam pela IA: ficam fora de erro e tempo.
    with_ai = [r for r in recent if not r.get("no_ai")]
    enough = len(with_ai) >= MIN_QUESTIONS
    too_few = f"dados insuficientes ({len(with_ai)} de {MIN_QUESTIONS} perguntas)"

    alerts = []

    limit = f"até {_br(MAX_ERROR_PCT, 0)}% em {WINDOW_DAYS} dias"
    if enough:
        pct = 100.0 * sum(r.get("quality") == "error" for r in with_ai) / len(with_ai)
        status = "alert" if pct > MAX_ERROR_PCT else "ok"
        alerts.append(_alert("errors", "Respostas com erro", status, f"{_br(pct)}%", limit))
    else:
        alerts.append(_alert("errors", "Respostas com erro", "no_data", too_few, limit))

    limit = f"até {_br(MAX_AVG_SECONDS, 0)} s em média"
    if enough:
        avg = sum(float(r.get("seconds") or 0.0) for r in with_ai) / len(with_ai)
        status = "alert" if avg > MAX_AVG_SECONDS else "ok"
        alerts.append(_alert("latency", "Tempo de resposta", status, f"{_br(avg)} s", limit))
    else:
        alerts.append(_alert("latency", "Tempo de resposta", "no_data", too_few, limit))

    cost = sum(float(r.get("cost_usd") or 0.0) for r in dated if r["dt"].date() == now.date())
    alerts.append(_alert(
        "cost", "Custo de hoje", "alert" if cost > MAX_COST_TODAY_USD else "ok",
        f"US$ {_br(cost, 3)}", f"até US$ {_br(MAX_COST_TODAY_USD, 2)} por dia",
    ))

    limit = f"pelo menos US$ {_br(MIN_BALANCE_USD, 2)}"
    if balance_usd is None:
        alerts.append(_alert("balance", "Saldo na OpenRouter", "no_data", "não consultado", limit))
    else:
        status = "alert" if balance_usd < MIN_BALANCE_USD else "ok"
        alerts.append(_alert("balance", "Saldo na OpenRouter", status, f"US$ {_br(balance_usd, 2)}", limit))

    return alerts


def _read_run(folder: Path) -> dict[str, Any] | None:
    try:
        report = (folder / "relatorio.md").read_text(encoding="utf-8")
        config = json.loads((folder / "config.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None

    metrics: dict[str, float] = {}
    for key, (_, name) in QUALITY_METRICS.items():
        # A primeira linha com o nome da métrica é a do painel geral.
        found = re.search(rf"^\| {re.escape(name)} \| (\d+(?:,\d+)?) \|", report, re.MULTILINE)
        if found:
            metrics[key] = float(found.group(1).replace(",", "."))
    if len(metrics) != len(QUALITY_METRICS):
        return None

    agent = re.search(r"agente: `([^`]+)`", report)
    judge = re.search(r"juiz: `([^`]+)`", report)
    return {
        "name": folder.name,
        "date": str(config.get("data") or ""),
        "agent": agent.group(1) if agent else "",
        "judge": judge.group(1) if judge else "",
        "metrics": metrics,
    }


def quality_drift(eval_dir: Path | None = None) -> dict[str, Any]:
    """Compara a rodada mais recente com a anterior feita com o mesmo agente e juiz."""
    base = eval_dir or EVAL_DIR
    runs = [run for folder in base.glob("rodada_20_perguntas*") if (run := _read_run(folder))]
    runs.sort(key=lambda r: (r["date"], r["name"]))

    result: dict[str, Any] = {"status": "no_data", "latest": None, "previous": None, "metrics": [], "runs": runs}
    if not runs:
        return result
    latest = runs[-1]
    result["latest"] = latest
    previous = next(
        (r for r in reversed(runs[:-1]) if (r["agent"], r["judge"]) == (latest["agent"], latest["judge"])),
        None,
    )
    if previous is None:
        return result

    result["previous"] = previous
    for key, (label, _) in QUALITY_METRICS.items():
        now_value, before = latest["metrics"][key], previous["metrics"][key]
        dropped = before - now_value > MAX_QUALITY_DROP + 1e-9
        result["metrics"].append({
            "key": key, "label": label, "latest": now_value, "previous": before, "dropped": dropped,
        })
    result["status"] = "alert" if any(m["dropped"] for m in result["metrics"]) else "ok"
    return result


# Quadro "Avaliação": todas as métricas do relatório, da primeira à última rodada.
# (chave, nome no relatorio.md, o que mede, se maior é melhor)
SUMMARY_METRICS = [
    ("hit5", "Hit@5", "O artigo de lei certo veio entre os 5 primeiros da busca", True),
    ("mrr", "MRR", "Posição do artigo certo: 1 = em 1º lugar, 0,5 = em 2º", True),
    ("recall5", "Recall@5", "Quantos dos artigos necessários vieram nos 5 primeiros", True),
    ("context_recall", "Context Recall", "O que foi buscado continha os fatos da resposta certa (juiz)", True),
    ("context_precision", "Context Precision", "O que foi buscado era útil e veio primeiro (juiz)", True),
    ("faithfulness", "Faithfulness", "Afirmações da resposta com base nos dados buscados: mede invenção (juiz)", True),
    ("values", "Acerto de valores", "O número do gabarito está na resposta, com a unidade", True),
    ("rouge", "ROUGE-L F1 (ref. longa)", "Palavras em comum, na mesma ordem, com a resposta modelo", True),
    ("latency", "Latência média (s)", "Segundos da pergunta até a resposta", False),
    ("tokens", "Tokens médios por pergunta", "Texto lido e escrito pela IA (é o que se paga)", False),
]


def _number(raw: str) -> float:
    # O relatório usa o formato brasileiro: "5.668" (milhar) e "0,62" (decimal).
    return float(raw.replace(".", "").replace(",", "."))


def _summary_values(folder: Path) -> dict[str, float]:
    try:
        report = (folder / "relatorio.md").read_text(encoding="utf-8")
    except OSError:
        return {}
    values: dict[str, float] = {}
    for key, name, _, _ in SUMMARY_METRICS:
        found = re.search(rf"^\| {re.escape(name)} \| ([\d.,]+) \|", report, re.MULTILINE)
        if found:
            values[key] = _number(found.group(1))
    return values


def evaluation_summary(eval_dir: Path | None = None) -> dict[str, Any]:
    """Primeira × última rodada de avaliação, com todas as métricas do painel."""
    base = eval_dir or EVAL_DIR
    runs = [run for folder in base.glob("rodada_20_perguntas*") if (run := _read_run(folder))]
    runs.sort(key=lambda r: (r["date"], r["name"]))
    if len(runs) < 2:
        return {"status": "no_data", "rounds": len(runs), "metrics": []}
    first, last = runs[0], runs[-1]
    v_first, v_last = _summary_values(base / first["name"]), _summary_values(base / last["name"])
    metrics = [
        {"key": key, "name": name, "what": what, "higher_is_better": better,
         "first": v_first.get(key), "last": v_last.get(key)}
        for key, name, what, better in SUMMARY_METRICS
    ]
    return {
        "status": "ok", "rounds": len(runs), "metrics": metrics,
        "first": {k: first[k] for k in ("name", "date", "agent", "judge")},
        "last": {k: last[k] for k in ("name", "date", "agent", "judge")},
    }


def load_health(*, now: datetime | None = None) -> dict[str, Any]:
    now_dt = now or datetime.now().astimezone()
    events, traces = admin_stats.load_events_and_traces()
    records = admin_stats._build_question_records(events, traces, now_dt.tzinfo)
    # Custo 0 só serve para a estimativa de dias restantes, que não é usada aqui.
    credits = admin_stats.get_openrouter_credits(cost_7d_usd=0.0, now=now_dt)
    return {
        "alerts": usage_alerts(records, now=now_dt, balance_usd=credits.get("balance_usd")),
        "quality": quality_drift(),
        "evaluation": evaluation_summary(),
    }
