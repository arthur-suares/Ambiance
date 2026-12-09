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
    digest = hashlib.sha1(key.encode("utf-8")).hexdigest()[:10]
    slug = re.sub(r"[^a-z0-9]+", "-", normalize_question(question))[:60].strip("-") or "pergunta"
    return REPLAY_DIR / mode / f"{slug}-{digest}.json"


def load(mode: str, question: str, history: Any = None) -> dict | None:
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
    payload = dict(payload)
    payload["seconds"] = 0.0
    payload["replayed"] = True
    return payload


def save(mode: str, question: str, history: Any, payload: dict) -> Path | None:
    if payload.get("error"):
        return None
    path = recording_path(mode, question, history)
    path.parent.mkdir(parents=True, exist_ok=True)
    response = {k: v for k, v in payload.items() if k not in ("replayed", "cached_response")}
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
