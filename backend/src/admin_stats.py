"""Agregação de estatísticas de uso da IA para o painel administrativo (/admin)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import logging
from pathlib import Path
import re
import threading
import time
from typing import Any
from urllib import error as urllib_error
from urllib import request as urllib_request

from src import ask_replay, config, llm_tracker

logger = logging.getLogger("ambiance.admin")

OPENROUTER_CREDITS_URL = "https://openrouter.ai/api/v1/credits"
CREDITS_CACHE_TTL_SECONDS = 300.0

_CREDITS_LOCK = threading.Lock()
_CREDITS_CACHE: dict[str, Any] | None = None
_CREDITS_CACHE_AT: float = 0.0
_CREDITS_CACHE_KEY: str = ""

PART_LABELS = {
    "chat": "Chat",
    "dashboard": "Painel (Dashboard)",
    "laws": "Leis",
}
MISSING_QUESTION_LABEL = "Pergunta sem texto (registro antigo)"

QUALITY_CATEGORIES = (
    ("normal", "Respondida normalmente"),
    ("extra_step", "Precisou de um passo extra"),
    ("fallback_answer", "Resposta de reserva"),
    ("missing_map", "Sem mapa quando pedia"),
    ("error", "Com erro"),
    ("unknown", "Sem informação"),
)
QUALITY_LABELS = dict(QUALITY_CATEGORIES)
_PROBLEMATIC_QUALITIES = frozenset({"error", "fallback_answer", "missing_map", "extra_step"})
_MAP_REQUEST_RE = re.compile(r"\b(mapa|mapas|rota|rotas|onde)\b")

_PROMPT_PREFIX_RE = re.compile(r"^(?:Pergunta do usuário|Pedido)\s*:\s*", re.IGNORECASE)


def _ensure_aware(dt: datetime, fallback_tz: Any) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc).astimezone(fallback_tz)
    return dt.astimezone(fallback_tz)


def _parse_dt(iso: str | None, tz: Any) -> datetime | None:
    if not iso or not isinstance(iso, str):
        return None
    raw = iso.strip()
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return None
    return _ensure_aware(dt, tz)


def _classify_part(
    stage: str = "",
    route: str = "",
    trace_name: str = "",
    mode: str = "",
) -> str:
    st = (stage or "").strip().lower()
    rt = (route or "").strip().lower()
    tn = (trace_name or "").strip().lower()
    md = (mode or "").strip().lower()

    if st.startswith("dashboard.") or "/api/dashboard" in rt or tn == "painel-dashboard":
        return "dashboard"
    if (
        st.startswith("rag.")
        or tn == "pergunta-legislacao"
        or md == "laws"
        or "law" in st
        or "lei" in st
    ):
        return "laws"
    return "chat"


def _event_cost_usd(ev: dict[str, Any]) -> float:
    if ev.get("estimated_cost_usd") is not None:
        return float(ev.get("estimated_cost_usd") or 0.0)
    return llm_tracker.estimate_cost_usd(
        str(ev.get("model") or ""),
        int(ev.get("input_tokens", 0) or 0),
        int(ev.get("output_tokens", 0) or 0),
        int(ev.get("cache_read_tokens", 0) or 0),
        int(ev.get("cache_creation_tokens", 0) or 0),
    )


def _extract_question_from_trace(
    trace_doc: dict[str, Any] | None,
    q_events: list[dict[str, Any]],
) -> str:
    if trace_doc:
        inp = trace_doc.get("input")
        if isinstance(inp, dict) and inp.get("question"):
            return str(inp["question"]).strip()
        if isinstance(inp, str) and inp.strip():
            return inp.strip()

        for obs in trace_doc.get("observations") or []:
            if obs.get("type") != "generation":
                continue
            for msg in obs.get("prompt_messages") or []:
                if msg.get("role") != "user":
                    continue
                candidate = str(msg.get("content") or msg.get("preview") or "").strip()
                if not candidate:
                    continue
                candidate = _PROMPT_PREFIX_RE.sub("", candidate).strip()
                candidate = candidate.split("<documento", 1)[0].split("\n", 1)[0].strip()
                if candidate:
                    return candidate[:240]

    for ev in q_events:
        if ev.get("question"):
            return str(ev["question"]).strip()
    return ""


def _is_question_recorded(normalized_question: str, replay_dir: Path | None = None) -> bool:
    """Verifica se existe resposta gravada em disco para a pergunta normalizada (somente leitura)."""
    if not normalized_question:
        return False
    base_dir = replay_dir if replay_dir is not None else ask_replay.REPLAY_DIR
    for mode in ask_replay.REPLAY_MODES:
        filename = ask_replay.recording_path(mode, normalized_question).name
        if (base_dir / mode / filename).is_file():
            return True
    return False


def _question_asks_for_map(question: str) -> bool:
    norm = ask_replay.normalize_question(question or "")
    return bool(norm and _MAP_REQUEST_RE.search(norm))


def _classify_question_quality(
    *,
    q_part: str,
    no_ai: bool,
    trace_doc: dict[str, Any] | None,
    has_output: bool,
    has_error: bool,
    had_synthesis_fallback: bool,
    used_fallback_answer: bool | None,
    asks_map: bool,
    has_map_spec: bool | None,
) -> str:
    if has_error:
        return "error"
    if used_fallback_answer is True:
        return "fallback_answer"
    if asks_map and has_map_spec is False:
        return "missing_map"
    if had_synthesis_fallback:
        return "extra_step"

    if q_part == "chat":
        if no_ai:
            if asks_map and has_map_spec is not True:
                return "unknown"
            return "normal"
        if used_fallback_answer is False and (not asks_map or has_map_spec is True):
            return "normal"
        return "unknown"

    if q_part in ("dashboard", "laws"):
        if trace_doc is not None and has_output:
            return "normal"
        return "unknown"

    return "unknown"


def _pos_float(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if num > 0 else None


def _pos_int(value: Any) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        num = int(value)
    except (TypeError, ValueError):
        return None
    return num if num > 0 else None


def _build_question_records(
    events: list[dict[str, Any]],
    traces: list[dict[str, Any]] | None,
    tz: Any,
    *,
    replay_dir: Path | None = None,
) -> list[dict[str, Any]]:
    trace_map: dict[str, dict[str, Any]] = {}
    for tr in traces or []:
        if not isinstance(tr, dict):
            continue
        tid = str(tr.get("trace_id") or "").strip()
        if tid:
            trace_map[tid] = tr

    events_by_trace: dict[str, list[dict[str, Any]]] = {}
    unlinked_idx = 0
    for ev in events or []:
        if not isinstance(ev, dict):
            continue
        raw_tid = str(ev.get("trace_id") or "").strip()
        if not raw_tid or raw_tid == "(sem-trace)":
            unlinked_idx += 1
            key = f"__unlinked_{unlinked_idx}"
        else:
            key = raw_tid
        events_by_trace.setdefault(key, []).append(ev)

    all_keys = list(dict.fromkeys([*trace_map.keys(), *events_by_trace.keys()]))
    records: list[dict[str, Any]] = []
    replay_meta_cache: dict[tuple[str, str], dict[str, Any]] = {}

    for key in all_keys:
        trace_doc = trace_map.get(key)
        raw_events = events_by_trace.get(key, [])
        is_unlinked = key.startswith("__unlinked_")
        trace_id = "" if is_unlinked else key

        trace_obs = list((trace_doc or {}).get("observations") or [])
        seen_obs_ids = {
            str(ev.get("obs_id"))
            for ev in raw_events
            if ev.get("obs_id")
        }

        gen_events: list[dict[str, Any]] = []
        cached = False
        replayed = False
        orig_cost: float | None = None
        orig_seconds: float | None = None
        orig_calls: int | None = None
        had_synthesis_fallback = False
        used_fallback_answer: bool | None = None
        has_map_spec: bool | None = None
        has_error = bool(trace_doc and trace_doc.get("ok") is False)

        for ev in raw_events:
            if ev.get("ok") is False:
                has_error = True
            st = str(ev.get("stage") or "").strip()
            if st == "agro_chat.synthesis_fallback":
                had_synthesis_fallback = True
            if st == "agro_chat.fallback_answer" or ev.get("used_fallback_answer") is True:
                used_fallback_answer = True
            elif ev.get("used_fallback_answer") is False and used_fallback_answer is None:
                used_fallback_answer = False
            if "has_map_spec" in ev:
                has_map_spec = bool(ev.get("has_map_spec"))
            if orig_cost is None:
                c = _pos_float(ev.get("original_cost_usd"))
                if c is not None:
                    orig_cost = round(c, 6)
            if orig_seconds is None:
                s = _pos_float(ev.get("original_seconds"))
                if s is not None:
                    orig_seconds = round(s, 3)
            if orig_calls is None:
                n = _pos_int(ev.get("original_calls"))
                if n is not None:
                    orig_calls = n
            if ev.get("cached_response") or ev.get("cached") or st in ("ask_cache_hit", "dashboard_cache_hit"):
                cached = True
                continue
            if ev.get("replayed") or ev.get("replay") or st == "ask_replay_hit":
                replayed = True
                continue
            gen_events.append(ev)

        for obs in trace_obs:
            if obs.get("ok") is False:
                has_error = True
            otype = obs.get("type")
            oname = str(obs.get("stage") or obs.get("name") or "").strip()
            if oname == "agro_chat.synthesis_fallback":
                had_synthesis_fallback = True
            if oname == "agro_chat.fallback_answer":
                used_fallback_answer = True
            if otype == "event":
                if oname in ("ask_cache_hit", "dashboard_cache_hit"):
                    cached = True
                elif oname == "ask_replay_hit":
                    replayed = True
            elif otype == "generation":
                oid = str(obs.get("id") or "")
                if oid and oid in seen_obs_ids:
                    continue
                if not raw_events:
                    gen_events.append(obs)

        if trace_doc:
            out = trace_doc.get("output")
            if isinstance(out, dict):
                if out.get("cached_response"):
                    cached = True
                if out.get("replayed") or out.get("replay"):
                    replayed = True
                if orig_cost is None:
                    c = _pos_float(out.get("original_cost_usd"))
                    if c is not None:
                        orig_cost = round(c, 6)
                if orig_seconds is None:
                    s = _pos_float(out.get("original_seconds"))
                    if s is not None:
                        orig_seconds = round(s, 3)
                if orig_calls is None:
                    n = _pos_int(out.get("original_calls"))
                    if n is not None:
                        orig_calls = n
                if "used_fallback_answer" in out:
                    if out.get("used_fallback_answer") is True:
                        used_fallback_answer = True
                    elif used_fallback_answer is None:
                        used_fallback_answer = False
                if "has_map_spec" in out:
                    has_map_spec = bool(out.get("has_map_spec"))
                elif "map_spec" in out:
                    has_map_spec = bool(out.get("map_spec"))
                elif isinstance(out.get("views"), list):
                    has_map_spec = "map" in out.get("views")

        has_output = bool(trace_doc and trace_doc.get("output") is not None)
        if not gen_events and not cached and not replayed and not has_output:
            continue

        first_ev_name = str(raw_events[0].get("name") or "") if raw_events else ""
        first_ev_route = str(raw_events[0].get("route") or "") if raw_events else ""
        trace_name = str((trace_doc or {}).get("name") or first_ev_name)
        trace_route = str((trace_doc or {}).get("route") or first_ev_route)
        inp = (trace_doc or {}).get("input")
        trace_mode = str(inp.get("mode") or "") if isinstance(inp, dict) else ""

        ts_candidates: list[str] = []
        if trace_doc:
            for k in ("end_timestamp", "start_timestamp"):
                val = str(trace_doc.get(k) or "").strip()
                if val:
                    ts_candidates.append(val)
        for ev in raw_events:
            val = str(ev.get("timestamp") or ev.get("start_timestamp") or "").strip()
            if val:
                ts_candidates.append(val)

        dt_best: datetime | None = None
        ts_best = ""
        for cand in ts_candidates:
            parsed = _parse_dt(cand, tz)
            if parsed is not None:
                dt_best = parsed
                ts_best = cand
                break
        if dt_best is None and ts_candidates:
            ts_best = ts_candidates[0]

        event_parts: list[dict[str, Any]] = []
        total_cost = 0.0
        sum_ev_seconds = 0.0
        for ev in gen_events:
            cost = _event_cost_usd(ev)
            secs = max(0.0, float(ev.get("seconds", 0.0) or 0.0))
            ev_part = _classify_part(
                str(ev.get("stage") or ""),
                str(ev.get("route") or trace_route),
                trace_name,
                trace_mode,
            )
            total_cost += cost
            sum_ev_seconds += secs
            event_parts.append({"part": ev_part, "cost_usd": cost, "seconds": secs})

        if not gen_events and trace_doc:
            total_cost = float((trace_doc.get("totals") or {}).get("estimated_cost_usd") or 0.0)

        trace_secs = float((trace_doc or {}).get("seconds") or 0.0)
        if trace_doc and (trace_secs > 0.0 or not gen_events):
            q_seconds = max(0.0, trace_secs)
        elif gen_events:
            q_seconds = sum_ev_seconds
        else:
            q_seconds = sum(max(0.0, float(ev.get("seconds", 0.0) or 0.0)) for ev in raw_events)

        if event_parts:
            part_counts = {"dashboard": 0, "laws": 0, "chat": 0}
            for ep in event_parts:
                part_counts[ep["part"]] += 1
            if part_counts["dashboard"] > 0 and trace_route == "/api/dashboard":
                q_part = "dashboard"
            elif part_counts["dashboard"] > 0 and part_counts["chat"] == 0:
                q_part = "dashboard"
            elif part_counts["laws"] > 0 and part_counts["chat"] == 0 and part_counts["dashboard"] == 0:
                q_part = "laws"
            else:
                q_part = _classify_part(
                    str(gen_events[0].get("stage") or ""),
                    trace_route or str(gen_events[0].get("route") or ""),
                    trace_name,
                    trace_mode,
                )
        else:
            q_part = _classify_part("", trace_route, trace_name, trace_mode)

        question_text = _extract_question_from_trace(trace_doc, raw_events)
        no_ai = bool((cached or replayed) and not gen_events)
        if replayed and not cached and replay_dir is None and question_text and (
            orig_cost is None or orig_seconds is None or orig_calls is None
        ):
            cache_k = (trace_mode or q_part, ask_replay.normalize_question(question_text))
            if cache_k not in replay_meta_cache:
                found = ask_replay.find_recorded_answer_and_meta(question_text, trace_mode)
                replay_meta_cache[cache_k] = found[1] if found else {}
            rm = replay_meta_cache[cache_k]
            if orig_cost is None and rm.get("original_cost_usd") is not None:
                orig_cost = rm["original_cost_usd"]
            if orig_seconds is None and rm.get("original_seconds") is not None:
                orig_seconds = rm["original_seconds"]
            if orig_calls is None and rm.get("original_calls") is not None:
                orig_calls = rm["original_calls"]
        asks_map = _question_asks_for_map(question_text)
        quality = _classify_question_quality(
            q_part=q_part,
            no_ai=no_ai,
            trace_doc=trace_doc,
            has_output=has_output,
            has_error=has_error,
            had_synthesis_fallback=had_synthesis_fallback,
            used_fallback_answer=used_fallback_answer,
            asks_map=asks_map,
            has_map_spec=has_map_spec,
        )

        records.append({
            "trace_id": trace_id,
            "question": question_text,
            "timestamp": ts_best,
            "dt": dt_best,
            "seconds": round(q_seconds, 3),
            "cost_usd": round(total_cost, 6),
            "calls": len(gen_events),
            "cached": cached,
            "replayed": replayed,
            "replay": replayed,
            "no_ai": no_ai,
            "original_cost_usd": orig_cost,
            "original_seconds": orig_seconds,
            "original_calls": orig_calls,
            "part": q_part,
            "part_label": PART_LABELS[q_part],
            "event_parts": event_parts,
            "quality": quality,
            "quality_label": QUALITY_LABELS[quality],
        })

    return records


def compute_admin_stats(
    events: list[dict[str, Any]],
    traces: list[dict[str, Any]] | None = None,
    *,
    now: datetime | None = None,
    replay_dir: Path | None = None,
) -> dict[str, Any]:
    """Calcula métricas resumidas para o painel administrativo a partir de eventos e traces."""
    now_dt = now if now is not None else datetime.now().astimezone()
    if now_dt.tzinfo is None:
        now_dt = now_dt.replace(tzinfo=timezone.utc)
    tz = now_dt.tzinfo

    today_date = now_dt.date()
    cutoff_7d = today_date - timedelta(days=6)
    cutoff_30d = today_date - timedelta(days=29)

    records = _build_question_records(events, traces, tz, replay_dir=replay_dir)

    q_today = 0
    q_7d = 0
    q_30d = 0
    q_total = len(records)
    ai_30d = 0

    cost_today = 0.0
    cost_7d = 0.0
    cost_30d = 0.0
    cost_total = 0.0

    cached_count = 0
    replayed_count = 0
    saved_count = 0

    daily_map: dict[str, dict[str, Any]] = {}
    for offset in range(29, -1, -1):
        d = today_date - timedelta(days=offset)
        key = d.isoformat()
        daily_map[key] = {
            "date": key,
            "label": d.strftime("%d/%m"),
            "questions": 0,
            "cost_usd": 0.0,
            "saved_count": 0,
            "calls": 0,
        }

    by_part: dict[str, dict[str, Any]] = {
        key: {
            "key": key,
            "label": label,
            "cost_usd": 0.0,
            "pct": 0.0,
            "calls": 0,
            "questions": 0,
            "seconds": 0.0,
        }
        for key, label in PART_LABELS.items()
    }

    for rec in records:
        cost = float(rec["cost_usd"])
        cost_total += cost
        if rec["cached"]:
            cached_count += 1
        if rec["replayed"]:
            replayed_count += 1
        if rec["no_ai"]:
            saved_count += 1

        q_part = rec["part"]
        by_part[q_part]["questions"] += 1
        if rec["event_parts"]:
            for ep in rec["event_parts"]:
                pb = by_part[ep["part"]]
                pb["cost_usd"] += float(ep["cost_usd"])
                pb["calls"] += 1
                pb["seconds"] += float(ep["seconds"])
        else:
            pb = by_part[q_part]
            pb["cost_usd"] += cost
            pb["seconds"] += float(rec["seconds"])

        dt = rec["dt"]
        if dt is not None:
            d = dt.date()
            if d == today_date:
                q_today += 1
                cost_today += cost
            if cutoff_7d <= d <= today_date:
                q_7d += 1
                cost_7d += cost
            if cutoff_30d <= d <= today_date:
                q_30d += 1
                cost_30d += cost
                if not rec["no_ai"]:
                    ai_30d += 1
            d_key = d.isoformat()
            if d_key in daily_map:
                bucket = daily_map[d_key]
                bucket["questions"] += 1
                bucket["cost_usd"] += cost
                bucket["calls"] += int(rec["calls"])
                if rec["no_ai"]:
                    bucket["saved_count"] += 1

    for bucket in daily_map.values():
        bucket["cost_usd"] = round(bucket["cost_usd"], 6)

    total_part_cost = sum(b["cost_usd"] for b in by_part.values())
    for bucket in by_part.values():
        bucket["cost_usd"] = round(bucket["cost_usd"], 6)
        bucket["seconds"] = round(bucket["seconds"], 2)
        bucket["pct"] = (
            round((bucket["cost_usd"] / total_part_cost) * 100.0, 1)
            if total_part_cost > 0
            else 0.0
        )

    ai_records = [r for r in records if not r["no_ai"]]
    ai_count = len(ai_records)
    total_seconds = sum(float(r["seconds"]) for r in ai_records)
    avg_seconds = round(total_seconds / ai_count, 2) if ai_count > 0 else 0.0
    slowest_rec = max(ai_records or records, key=lambda r: (r["seconds"], r["cost_usd"]), default=None)
    max_seconds = round(float(slowest_rec["seconds"]), 2) if slowest_rec else 0.0

    def _public_row(r: dict[str, Any]) -> dict[str, Any]:
        raw_q = str(r.get("question") or "").strip()
        return {
            "trace_id": r["trace_id"],
            "question": raw_q or MISSING_QUESTION_LABEL,
            "has_question": bool(raw_q),
            "timestamp": r["timestamp"],
            "seconds": round(float(r["seconds"]), 2),
            "cost_usd": round(float(r["cost_usd"]), 6),
            "part": r["part"],
            "part_label": r["part_label"],
            "no_ai": r["no_ai"],
            "cached": bool(r.get("cached")),
            "replayed": bool(r.get("replayed")),
            "replay": bool(r.get("replayed")),
            "original_cost_usd": r.get("original_cost_usd"),
            "original_seconds": r.get("original_seconds"),
            "original_calls": r.get("original_calls"),
        }

    top_expensive = [
        _public_row(r)
        for r in sorted(
            records,
            key=lambda r: (r["cost_usd"], r["seconds"], r["timestamp"]),
            reverse=True,
        )[:10]
    ]
    top_slowest = [
        _public_row(r)
        for r in sorted(
            records,
            key=lambda r: (r["seconds"], r["cost_usd"], r["timestamp"]),
            reverse=True,
        )[:10]
    ]

    quality_counts: dict[str, int] = {key: 0 for key, _ in QUALITY_CATEGORIES}
    for rec in records:
        qkey = rec.get("quality") or "unknown"
        if qkey not in quality_counts:
            qkey = "unknown"
        quality_counts[qkey] += 1

    quality_categories = [
        {
            "key": key,
            "label": label,
            "count": quality_counts[key],
            "pct": round((quality_counts[key] / q_total) * 100.0, 1) if q_total > 0 else 0.0,
        }
        for key, label in QUALITY_CATEGORIES
    ]
    problematic_rows = [
        {
            **_public_row(r),
            "quality": r["quality"],
            "quality_label": r["quality_label"],
        }
        for r in sorted(
            (rec for rec in records if rec.get("quality") in _PROBLEMATIC_QUALITIES),
            key=lambda rec: (rec["timestamp"], rec["seconds"]),
            reverse=True,
        )[:15]
    ]

    freq_groups: dict[str, dict[str, Any]] = {}
    for rec in records:
        q_raw = str(rec.get("question") or "").strip()
        if not q_raw or q_raw == MISSING_QUESTION_LABEL:
            continue
        norm = ask_replay.normalize_question(q_raw)
        if not norm:
            continue
        ts = str(rec.get("timestamp") or "")
        grp = freq_groups.get(norm)
        if grp is None:
            freq_groups[norm] = {
                "normalized": norm,
                "question": q_raw,
                "count": 1,
                "total_cost_usd": float(rec.get("cost_usd") or 0.0),
                "total_seconds": float(rec.get("seconds") or 0.0),
                "latest_timestamp": ts,
                "latest_trace_id": rec.get("trace_id") or "",
                "part": rec.get("part") or "chat",
                "part_label": rec.get("part_label") or PART_LABELS["chat"],
            }
        else:
            grp["count"] += 1
            grp["total_cost_usd"] += float(rec.get("cost_usd") or 0.0)
            grp["total_seconds"] += float(rec.get("seconds") or 0.0)
            if ts >= grp["latest_timestamp"]:
                grp["latest_timestamp"] = ts
                grp["question"] = q_raw
                if rec.get("trace_id"):
                    grp["latest_trace_id"] = rec["trace_id"]
                grp["part"] = rec.get("part") or grp["part"]
                grp["part_label"] = rec.get("part_label") or grp["part_label"]

    frequent_questions = [
        {
            "question": g["question"],
            "normalized": g["normalized"],
            "count": g["count"],
            "total_cost_usd": round(g["total_cost_usd"], 6),
            "total_seconds": round(g["total_seconds"], 2),
            "latest_timestamp": g["latest_timestamp"],
            "latest_trace_id": g["latest_trace_id"],
            "part": g["part"],
            "part_label": g["part_label"],
            "recorded": _is_question_recorded(g["normalized"], replay_dir=replay_dir),
        }
        for g in sorted(
            freq_groups.values(),
            key=lambda g: (round(g["total_cost_usd"], 6), g["count"], g["latest_timestamp"]),
            reverse=True,
        )[:15]
    ]

    return {
        "questions": {
            "today": q_today,
            "last_7d": q_7d,
            "last_30d": q_30d,
            "total": q_total,
        },
        "cost": {
            "today_usd": round(cost_today, 6),
            "last_7d_usd": round(cost_7d, 6),
            "last_30d_usd": round(cost_30d, 6),
            "total_usd": round(cost_total, 6),
            "avg_per_question_usd": round(cost_total / ai_count, 6) if ai_count > 0 else 0.0,
            "avg_per_question_30d_usd": round(cost_30d / ai_30d, 6) if ai_30d > 0 else 0.0,
        },
        "latency": {
            "avg_seconds": avg_seconds,
            "max_seconds": max_seconds,
            "slowest_trace_id": slowest_rec["trace_id"] if slowest_rec else "",
            "slowest_question": (
                (str(slowest_rec["question"] or "").strip() or MISSING_QUESTION_LABEL)
                if slowest_rec
                else ""
            ),
        },
        "cache_replay": {
            "cached_count": cached_count,
            "replayed_count": replayed_count,
            "saved_count": saved_count,
            "total_questions": q_total,
            "pct": round((saved_count / q_total) * 100.0, 1) if q_total > 0 else 0.0,
        },
        "daily": list(daily_map.values()),
        "top_expensive": top_expensive,
        "top_slowest": top_slowest,
        "by_part": by_part,
        "quality": {
            "total": q_total,
            "categories": quality_categories,
            "problematic": problematic_rows,
        },
        "frequent_questions": frequent_questions,
    }


def _event_dedup_key(ev: dict[str, Any]) -> Any:
    obs_id = ev.get("obs_id")
    if obs_id:
        return ("obs", str(obs_id))
    return (
        "ev",
        str(ev.get("trace_id") or ""),
        str(ev.get("timestamp") or ""),
        str(ev.get("stage") or ""),
        float(ev.get("seconds", 0.0) or 0.0),
    )


def _read_all_disk_events(log_path: Path | None) -> list[dict[str, Any]]:
    if log_path is None or not log_path.is_file():
        return []
    out: list[dict[str, Any]] = []
    try:
        with log_path.open("r", encoding="utf-8") as handle:
            for raw in handle:
                line = raw.strip()
                if not line:
                    continue
                try:
                    item = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if isinstance(item, dict):
                    out.append(item)
    except OSError:
        return []
    return out


def _read_all_disk_traces(traces_dir: Path | None) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    if traces_dir is None or not traces_dir.is_dir():
        return out
    try:
        paths = sorted(traces_dir.glob("*.json"))
    except OSError:
        return out
    for target in paths:
        try:
            doc = json.loads(target.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(doc, dict):
            tid = str(doc.get("trace_id") or "").strip()
            if tid:
                out[tid] = doc
    return out


def load_events_and_traces() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Carrega todos os eventos e traces salvos (disco + memória)."""
    log_path = llm_tracker._log_path()
    traces_dir = llm_tracker._traces_dir()

    disk_events = _read_all_disk_events(log_path)
    mem_events = llm_tracker.get_events(limit=0)

    seen: set[Any] = set()
    all_events: list[dict[str, Any]] = []
    for ev in (*disk_events, *mem_events):
        if not isinstance(ev, dict):
            continue
        key = _event_dedup_key(ev)
        if key in seen:
            continue
        seen.add(key)
        all_events.append(ev)

    trace_by_id = _read_all_disk_traces(traces_dir)
    with llm_tracker._LOCK:
        for tid, doc in llm_tracker._TRACE_DETAILS.items():
            if tid and isinstance(doc, dict):
                trace_by_id[tid] = doc

    return all_events, list(trace_by_id.values())


def load_admin_stats(*, now: datetime | None = None) -> dict[str, Any]:
    """Gera as estatísticas do admin a partir de tudo que está salvo."""
    events, traces = load_events_and_traces()
    return compute_admin_stats(events, traces, now=now)


def reset_credits_cache() -> None:
    """Limpa o cache em memória do saldo da OpenRouter (uso em testes)."""
    global _CREDITS_CACHE, _CREDITS_CACHE_AT, _CREDITS_CACHE_KEY
    with _CREDITS_LOCK:
        _CREDITS_CACHE = None
        _CREDITS_CACHE_AT = 0.0
        _CREDITS_CACHE_KEY = ""


def _fetch_openrouter_credits_raw(api_key: str, *, timeout: float = 5.0) -> tuple[float, float]:
    req = urllib_request.Request(
        OPENROUTER_CREDITS_URL,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Accept": "application/json",
            "User-Agent": "Ambiance-Admin/1.0",
        },
        method="GET",
    )
    with urllib_request.urlopen(req, timeout=timeout) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    data = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(data, dict) or "total_credits" not in data or "total_usage" not in data:
        raise ValueError("Resposta inválida da OpenRouter")
    total_credits = float(data.get("total_credits") or 0.0)
    total_usage = float(data.get("total_usage") or 0.0)
    return total_credits, total_usage


def get_openrouter_credits(
    *,
    cost_7d_usd: float | None = None,
    now: datetime | None = None,
    force: bool = False,
) -> dict[str, Any]:
    """Consulta o saldo na OpenRouter com cache de 5 min e estima duração em dias."""
    global _CREDITS_CACHE, _CREDITS_CACHE_AT, _CREDITS_CACHE_KEY

    now_dt = now if now is not None else datetime.now().astimezone()
    if now_dt.tzinfo is None:
        now_dt = now_dt.replace(tzinfo=timezone.utc)
    now_iso = now_dt.isoformat()

    if cost_7d_usd is None:
        stats = load_admin_stats(now=now_dt)
        cost_7d = float((stats.get("cost") or {}).get("last_7d_usd") or 0.0)
    else:
        cost_7d = max(0.0, float(cost_7d_usd))
    avg_daily_7d = cost_7d / 7.0

    api_key = str(getattr(config, "OPENROUTER_API_KEY", "") or "").strip()
    if not api_key:
        return {
            "available": False,
            "reason": "missing_key",
            "total_credits_usd": None,
            "total_usage_usd": None,
            "balance_usd": None,
            "used_pct": 0.0,
            "cost_7d_usd": round(cost_7d, 6),
            "avg_daily_7d_usd": round(avg_daily_7d, 6),
            "days_remaining": None,
            "low_balance": False,
            "cached": False,
            "checked_at": now_iso,
        }

    with _CREDITS_LOCK:
        cache_hit = (
            not force
            and _CREDITS_CACHE is not None
            and _CREDITS_CACHE_KEY == api_key
            and (time.monotonic() - _CREDITS_CACHE_AT) < CREDITS_CACHE_TTL_SECONDS
        )
        if cache_hit:
            base = dict(_CREDITS_CACHE)
        else:
            try:
                total_credits, total_usage = _fetch_openrouter_credits_raw(api_key)
                balance = max(0.0, total_credits - total_usage)
                used_pct = (
                    min(100.0, max(0.0, (total_usage / total_credits) * 100.0))
                    if total_credits > 0
                    else 0.0
                )
                base = {
                    "available": True,
                    "reason": None,
                    "total_credits_usd": round(total_credits, 6),
                    "total_usage_usd": round(total_usage, 6),
                    "balance_usd": round(balance, 6),
                    "used_pct": round(used_pct, 1),
                    "checked_at": now_iso,
                }
            except (urllib_error.URLError, OSError, TimeoutError, ValueError, KeyError, TypeError) as exc:
                logger.warning("Falha ao consultar saldo OpenRouter: %s", type(exc).__name__)
                base = {
                    "available": False,
                    "reason": "fetch_failed",
                    "total_credits_usd": None,
                    "total_usage_usd": None,
                    "balance_usd": None,
                    "used_pct": 0.0,
                    "checked_at": now_iso,
                }
            _CREDITS_CACHE = dict(base)
            _CREDITS_CACHE_AT = time.monotonic()
            _CREDITS_CACHE_KEY = api_key

    days_remaining: float | None = None
    low_balance = False
    if base.get("available"):
        bal = float(base.get("balance_usd") or 0.0)
        tot = float(base.get("total_credits_usd") or 0.0)
        if avg_daily_7d > 0.0:
            days_remaining = round(bal / avg_daily_7d, 1)
            low_balance = days_remaining < 7.0
        else:
            low_balance = bal <= 0.0 and tot > 0.0

    return {
        **base,
        "cost_7d_usd": round(cost_7d, 6),
        "avg_daily_7d_usd": round(avg_daily_7d, 6),
        "days_remaining": days_remaining,
        "low_balance": low_balance,
        "cached": cache_hit,
    }
