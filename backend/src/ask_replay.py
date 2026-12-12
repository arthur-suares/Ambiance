"""Respostas gravadas do /api/ask, para testar a interface sem gastar tokens do LLM.

Controlado pela variável de ambiente ASK_REPLAY:

- vazia / 0 / off: desligado (comportamento normal, sempre chama o LLM).
- 1 / on / record: serve a gravação se existir; se não existir, chama o LLM e grava a resposta.
- only: só serve gravações; pergunta sem gravação devolve erro e o LLM nunca é chamado.

A chave é o modo + a pergunta normalizada (minúsculas, sem acento, sem pontuação final) + as
perguntas anteriores da conversa. O estado do mapa (view_context) fica de fora de propósito:
assim a mesma pergunta acerta a gravação qualquer que seja a posição da câmera.

Gravações em data/respostas_gravadas/<modo>/<slug>-<hash>.json (versionadas no git).
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import unicodedata
from pathlib import Path
from typing import Any

from src.config import PROJECT_ROOT

REPLAY_DIR = PROJECT_ROOT / "data" / "respostas_gravadas"
REPLAY_MODES = ("agro", "laws", "map")


def replay_mode() -> str:
    """'off', 'record' ou 'only'."""
    raw = (os.getenv("ASK_REPLAY") or "").strip().lower()
    if raw in ("only", "somente", "so"):
        return "only"
    if raw in ("1", "on", "true", "record", "gravar"):
        return "record"
    return "off"


def replay_delay_seconds() -> float:
    """Espera (s) antes de servir uma gravação (ASK_REPLAY_DELAY), para ver o carregamento da
    interface como seria com o LLM de verdade. Vazio ou inválido = 0; no máximo 60."""
    try:
        value = float((os.getenv("ASK_REPLAY_DELAY") or "0").strip().replace(",", "."))
    except ValueError:
        return 0.0
    return min(max(value, 0.0), 60.0)


def normalize_question(text: str) -> str:
    folded = unicodedata.normalize("NFKD", text or "")
    folded = "".join(ch for ch in folded if not unicodedata.combining(ch)).lower()
    folded = re.sub(r"\s+", " ", folded).strip()
    return folded.rstrip(" ?!.;:")


def _history_questions(history: Any) -> list[str]:
    if not isinstance(history, list):
        return []
    out = []
    for turn in history:
        if isinstance(turn, dict) and turn.get("question"):
            out.append(normalize_question(str(turn["question"])))
    return out


def recording_path(mode: str, question: str, history: Any = None) -> Path:
    key = json.dumps(
        {"mode": mode, "question": normalize_question(question), "history": _history_questions(history)},
        ensure_ascii=False,
        sort_keys=True,
    )
    digest = hashlib.sha1(key.encode("utf-8"), usedforsecurity=False).hexdigest()[:10]
    slug = re.sub(r"[^a-z0-9]+", "-", normalize_question(question))[:60].strip("-") or "pergunta"
    return REPLAY_DIR / mode / f"{slug}-{digest}.json"


def _positive_float(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if num > 0 else None


def _positive_int(value: Any) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        num = int(value)
    except (TypeError, ValueError):
        return None
    return num if num > 0 else None


def extract_original_meta(response: dict[str, Any] | None) -> dict[str, Any]:
    """Extrai custo, tempo e quantidade de etapas da resposta original gravada."""
    if not isinstance(response, dict):
        return {}
    meta: dict[str, Any] = {}

    orig_seconds = _positive_float(response.get("original_seconds"))
    if orig_seconds is None:
        orig_seconds = _positive_float(response.get("seconds"))
    if orig_seconds is not None:
        meta["original_seconds"] = round(orig_seconds, 3)

    orig_calls = _positive_int(response.get("original_calls"))
    if orig_calls is None:
        orig_calls = _positive_int(response.get("llm_calls"))
    if orig_calls is not None:
        meta["original_calls"] = orig_calls

    orig_cost = _positive_float(response.get("original_cost_usd"))
    if orig_cost is None:
        orig_cost = _positive_float(response.get("estimated_cost_usd"))

    if orig_cost is None:
        model = str(response.get("model") or "").strip()
        in_tok = int(response.get("input_tokens") or 0)
        out_tok = int(response.get("output_tokens") or 0)
        cr_tok = int(response.get("cache_read_tokens") or 0)
        cw_tok = int(response.get("cache_creation_tokens") or 0)
        if model and (in_tok or out_tok or cr_tok or cw_tok):
            from src import llm_tracker

            computed = llm_tracker.estimate_cost_usd(model, in_tok, out_tok, cr_tok, cw_tok)
            if computed > 0:
                orig_cost = computed

    if orig_cost is None:
        tid = str(response.get("llm_trace_id") or "").strip()
        if tid:
            from src import llm_tracker

            detail = llm_tracker._peek_trace_detail(tid)
            if isinstance(detail, dict):
                totals = detail.get("totals") or {}
                trace_cost = _positive_float(totals.get("estimated_cost_usd"))
                if trace_cost is not None:
                    orig_cost = trace_cost
                if "original_seconds" not in meta:
                    trace_sec = _positive_float(detail.get("seconds") or totals.get("seconds"))
                    if trace_sec is not None:
                        meta["original_seconds"] = round(trace_sec, 3)
                if "original_calls" not in meta:
                    trace_calls = _positive_int(totals.get("generations") or totals.get("calls"))
                    if trace_calls is not None:
                        meta["original_calls"] = trace_calls

    if orig_cost is not None:
        meta["original_cost_usd"] = round(orig_cost, 6)
    return meta


def load_with_meta(mode: str, question: str, history: Any = None) -> tuple[dict, dict[str, Any]] | None:
    path = recording_path(mode, question, history)
    # Perguntas em sequência no mesmo chat enviam `history`; se não houver gravação
    # específica para esse contexto, reaproveita a gravação da pergunta avulsa.
    if not path.is_file() and _history_questions(history):
        path = recording_path(mode, question, None)
    if not path.is_file():
        return None
    try:
        record = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    payload = record.get("response") if isinstance(record, dict) else None
    if not isinstance(payload, dict):
        return None
    meta = extract_original_meta(payload)
    payload = dict(payload)
    payload["seconds"] = 0.0
    payload["replayed"] = True
    return payload, meta


def load(mode: str, question: str, history: Any = None) -> dict | None:
    loaded = load_with_meta(mode, question, history)
    return loaded[0] if loaded is not None else None


def find_recorded_answer_and_meta(question: str, mode: str = "") -> tuple[str, dict[str, Any]] | None:
    """Recupera (resposta, metadados originais) de gravação existente (somente leitura)."""
    if not (question or "").strip():
        return None
    modes = [mode] if mode in REPLAY_MODES else list(REPLAY_MODES)
    for m in modes:
        loaded = load_with_meta(m, question, None)
        if loaded is None:
            continue
        payload, meta = loaded
        ans = str(payload.get("answer") or "").strip()
        if ans or meta:
            return ans, meta
    return None


# Falhas de infraestrutura (banco ou serviço fora do ar) numa ferramenta: a resposta só diz que
# não conseguiu, e gravá-la faria o replay repetir a falha mesmo depois de o serviço voltar.
# Erros do próprio agente (SQL errado que ele corrige em seguida) não entram aqui.
_INFRA_FAILURE_RE = re.compile(
    r"connection (?:refused|failed|reset|timed out)|could not connect|could not receive data from server"
    r"|server closed the connection|connection to server at|operationalerror|name or service not known"
    r"|temporary failure in name resolution",
    re.IGNORECASE,
)


def _has_infra_failure(payload: dict) -> bool:
    for call in payload.get("tool_calls") or []:
        if isinstance(call, dict) and call.get("ok") is False:
            if _INFRA_FAILURE_RE.search(str(call.get("output") or "")):
                return True
    return False


def save(mode: str, question: str, history: Any, payload: dict) -> Path | None:
    if payload.get("error") or _has_infra_failure(payload):
        return None
    path = recording_path(mode, question, history)
    path.parent.mkdir(parents=True, exist_ok=True)
    response = {k: v for k, v in payload.items() if k not in ("replayed", "cached_response")}
    if response.get("estimated_cost_usd") is None:
        from src import llm_tracker

        active = llm_tracker._CURRENT_TRACE.get()
        if isinstance(active, dict):
            gen_cost = round(
                sum(
                    float(obs.get("estimated_cost_usd") or 0.0)
                    for obs in (active.get("observations") or [])
                    if isinstance(obs, dict) and obs.get("type") == "generation"
                ),
                6,
            )
            if gen_cost > 0:
                response["estimated_cost_usd"] = gen_cost
    record = {
        "mode": mode,
        "question": question,
        "history": _history_questions(history),
        "response": response,
    }
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(record, ensure_ascii=False, indent=1, default=str), encoding="utf-8")
    tmp.replace(path)
    return path
