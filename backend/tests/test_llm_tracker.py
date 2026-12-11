"""Unit tests for LLM call tracking, traces, sessions, observations, and prompt audit."""

from __future__ import annotations

import json
from types import SimpleNamespace

from src import llm_tracker


def test_summarize_events_enriches_traces_and_langfuse_links(monkeypatch):
    monkeypatch.setenv("LLM_TRACKER_LOG", "")
    monkeypatch.setenv("LANGFUSE_ENABLED", "1")
    monkeypatch.setenv("LANGFUSE_HOST", "http://127.0.0.1:3000/")
    monkeypatch.setenv("LANGFUSE_PUBLIC_KEY", "pk-test")
    monkeypatch.setenv("LANGFUSE_SECRET_KEY", "sk-test")
    monkeypatch.setenv("LANGFUSE_INIT_PROJECT_ID", "ambiance-agro")

    events = [
        {
            "start_timestamp": "2026-11-25T18:00:00+00:00",
            "timestamp": "2026-11-25T18:00:02+00:00",
            "trace_id": "trace-1",
            "session_id": "sess-abc",
            "route": "POST /api/ask",
            "stage": "agro_chat.loop.turn_1",
            "model": "deepseek/deepseek-v4.1-flash",
            "ok": True,
            "seconds": 2.0,
            "input_tokens": 100,
            "output_tokens": 50,
            "cache_read_tokens": 400,
            "cache_creation_tokens": 0,
            "total_tokens": 550,
        },
        {
            "start_timestamp": "2026-11-25T18:00:02+00:00",
            "timestamp": "2026-11-25T18:00:05+00:00",
            "trace_id": "trace-1",
            "session_id": "sess-abc",
            "route": "POST /api/ask",
            "stage": "agro_chat.loop.turn_2",
            "model": "deepseek/deepseek-v4.1-flash",
            "ok": False,
            "seconds": 3.0,
            "input_tokens": 80,
            "output_tokens": 0,
            "cache_read_tokens": 0,
            "cache_creation_tokens": 0,
            "total_tokens": 80,
        },
    ]

    summary = llm_tracker.summarize_events(events)
    assert summary["langfuse_configured"] is True
    assert summary["langfuse_url"] == "http://127.0.0.1:3000"
    assert summary["langfuse_project_id"] == "ambiance-agro"
    assert summary["totals"]["calls"] == 2
    assert summary["totals"]["error_calls"] == 1
    assert summary["totals"]["cache_read_tokens"] == 400
    assert summary["totals"]["estimated_cost_usd"] > 0

    trace = summary["by_trace"]["trace-1"]
    assert trace["ok"] is False
    assert trace["error_calls"] == 1
    assert trace["session_id"] == "sess-abc"
    assert trace["first_timestamp"] == "2026-11-25T18:00:00+00:00"
    assert trace["last_timestamp"] == "2026-11-25T18:00:05+00:00"
    assert trace["models"] == ["deepseek/deepseek-v4.1-flash"]
    assert trace["stages"] == ["agro_chat.loop.turn_1", "agro_chat.loop.turn_2"]

    assert "sess-abc" in summary["by_session"]
    sess = summary["by_session"]["sess-abc"]
    assert sess["trace_count"] == 1
    assert sess["calls"] == 2
    assert sess["trace_ids"] == ["trace-1"]


def test_disk_hydration_and_stage_filtering(tmp_path, monkeypatch):
    log_file = tmp_path / "tracker.jsonl"
    records = [
        {
            "timestamp": "2026-11-25T18:10:00+00:00",
            "trace_id": "t-a",
            "route": "POST /api/ask",
            "stage": "rag.answer",
            "model": "m1",
            "ok": True,
            "seconds": 1.1,
            "input_tokens": 10,
            "output_tokens": 20,
            "cache_read_tokens": 0,
            "cache_creation_tokens": 0,
            "total_tokens": 30,
        },
        {
            "timestamp": "2026-11-25T18:10:05+00:00",
            "trace_id": "t-b",
            "route": "POST /api/ask",
            "stage": "agro_chat.loop.turn_1",
            "model": "m2",
            "ok": True,
            "seconds": 2.2,
            "input_tokens": 25,
            "output_tokens": 35,
            "cache_read_tokens": 100,
            "cache_creation_tokens": 0,
            "total_tokens": 160,
        },
    ]
    log_file.write_text(
        "\n".join([json.dumps(records[0]), "not-json", json.dumps(records[1])]) + "\n",
        encoding="utf-8",
    )

    llm_tracker.reset_tracker_state()
    try:
        monkeypatch.setenv("LLM_TRACKER_LOG", str(log_file))
        all_events = llm_tracker.get_events()
        assert len(all_events) == 2

        only_rag = llm_tracker.get_events(stage="rag.answer")
        assert [ev["trace_id"] for ev in only_rag] == ["t-a"]

        only_tb = llm_tracker.get_events(trace_id="t-b")
        assert [ev["stage"] for ev in only_tb] == ["agro_chat.loop.turn_1"]

        # Legacy trace fallback synthesizes detail from _EVENTS
        legacy = llm_tracker.get_trace_detail("t-b")
        assert legacy is not None
        assert legacy["trace_id"] == "t-b"
        assert len(legacy["observations"]) == 1
        assert legacy["observations"][0]["type"] == "generation"

        llm_tracker.reset_tracker_state()
        monkeypatch.setenv("LLM_TRACKER_LOG", "off")
        assert llm_tracker.get_events() == []
    finally:
        llm_tracker.reset_tracker_state()


def test_trace_spans_events_prompt_audit_and_disk_reload(tmp_path, monkeypatch):
    log_file = tmp_path / "tracker.jsonl"
    monkeypatch.setenv("LLM_TRACKER_LOG", str(log_file))
    monkeypatch.setenv("LANGFUSE_ENABLED", "0")
    llm_tracker.reset_tracker_state()

    fake_resp = SimpleNamespace(
        usage=SimpleNamespace(
            input_tokens=500,
            output_tokens=120,
            cache_read_input_tokens=1500,
            cache_creation_input_tokens=0,
        ),
        stop_reason="end_turn",
        content=[
            SimpleNamespace(type="text", text="Resposta jurídica consolidada [L1]."),
        ],
    )
    fake_raw_client = SimpleNamespace(
        messages=SimpleNamespace(create=lambda **kwargs: fake_resp),
    )
    client = llm_tracker.TrackedClient(fake_raw_client)

    try:
        with llm_tracker.llm_trace(trace_id="trace-rich-1", route="POST /api/ask", session_id="sess-99") as tid:
            assert tid == "trace-rich-1"
            llm_tracker.set_trace_io(
                name="chatbot-request",
                input_data={"question": "O que diz o Código Florestal?", "mode": "agro"},
            )
            with llm_tracker.llm_span("retrieve-documents", input_data={"query": "Código Florestal"}) as sp:
                llm_tracker.llm_event("cache_lookup", output_data={"hit": False})
                sp.set_output({"chunks": 3})

            with llm_tracker.llm_stage("agro_chat.loop.turn_1"):
                client.messages.create(
                    model="deepseek/deepseek-v4.1-flash",
                    max_tokens=1024,
                    system=[{"type": "text", "text": "Você é um assistente jurídico.", "cache_control": {"type": "ephemeral"}}],
                    messages=[
                        {"role": "user", "content": "Pergunta inicial"},
                        {
                            "role": "assistant",
                            "content": [
                                SimpleNamespace(type="text", text="Vou buscar na base."),
                                SimpleNamespace(type="tool_use", id="tu_1", name="search_laws", input={"query": "APP"}),
                            ],
                        },
                        {
                            "role": "user",
                            "content": [
                                {"type": "tool_result", "tool_use_id": "tu_1", "content": "Art. 4º APP..."},
                            ],
                        },
                    ],
                    tools=[{"name": "search_laws", "description": "Busca leis"}],
                )
            llm_tracker.set_trace_io(output_data={"answer": "Resposta jurídica consolidada [L1]."})

        # Clear memory and reload strictly from persisted JSON on disk
        llm_tracker.reset_tracker_state()
        detail = llm_tracker.get_trace_detail("trace-rich-1")
        assert detail is not None
        assert detail["session_id"] == "sess-99"
        assert detail["name"] == "chatbot-request"
        assert detail["input"]["question"] == "O que diz o Código Florestal?"
        assert detail["output"]["answer"] == "Resposta jurídica consolidada [L1]."
        assert detail["totals"]["spans"] == 1
        assert detail["totals"]["events"] == 1
        assert detail["totals"]["generations"] == 1
        assert detail["totals"]["estimated_cost_usd"] > 0

        obs_by_type = {o["type"]: o for o in detail["observations"]}
        assert obs_by_type["event"]["parent_observation_id"] == obs_by_type["span"]["id"]

        gen = obs_by_type["generation"]
        roles = [m["role"] for m in gen["prompt_messages"]]
        assert roles == ["system", "user", "assistant", "tool"]
        assert gen["prompt_messages"][0]["cached_hint"] is True
        assert gen["prompt_messages"][2]["tool_calls"][0]["name"] == "search_laws"
        assert round(sum(v["pct"] for v in gen["role_breakdown"].values()), 1) == 100.0
        assert gen["completion_blocks"][0]["text"] == "Resposta jurídica consolidada [L1]."
        assert gen["tools_names"] == ["search_laws"]
    finally:
        llm_tracker.reset_tracker_state()


def _fake_tracked_client(answer_text: str = "Resposta teste.") -> llm_tracker.TrackedClient:
    fake_resp = SimpleNamespace(
        usage=SimpleNamespace(
            input_tokens=120,
            output_tokens=40,
            cache_read_input_tokens=0,
            cache_creation_input_tokens=0,
        ),
        stop_reason="end_turn",
        content=[SimpleNamespace(type="text", text=answer_text)],
    )
    fake_raw_client = SimpleNamespace(messages=SimpleNamespace(create=lambda **kwargs: fake_resp))
    return llm_tracker.TrackedClient(fake_raw_client)


def test_zero_ai_requests_do_not_create_trace_files_or_evict_real_traces(tmp_path, monkeypatch):
    monkeypatch.delenv("LLM_TRACKER_LOG", raising=False)
    monkeypatch.setenv("AMBIANCE_OUTPUT_DIR", str(tmp_path / "out"))
    monkeypatch.setenv("LANGFUSE_ENABLED", "0")
    monkeypatch.setattr(llm_tracker, "_TRACE_FILES_MAX", 3)
    llm_tracker.reset_tracker_state()
    client = _fake_tracked_client()

    try:
        real_ids = ["real-1", "real-2", "real-3"]
        for idx, tid in enumerate(real_ids, 1):
            with llm_tracker.llm_trace(trace_id=tid, route="POST /api/ask", session_id="s-real"):
                llm_tracker.set_trace_io(
                    name="chatbot-request",
                    input_data={"question": f"Pergunta real {idx}", "mode": "agro"},
                )
                with llm_tracker.llm_stage("agro_chat.loop.turn_1"):
                    client.messages.create(
                        model="deepseek/deepseek-v4.1-flash",
                        max_tokens=256,
                        messages=[{"role": "user", "content": f"Pergunta real {idx}"}],
                    )

        # Requisições sem IA: replay hit, cache hit de ask, cache hit de painel e 404 bloqueado sem evento
        for i in range(4):
            with llm_tracker.llm_trace(trace_id=f"replay-{i}", route="POST /api/ask"):
                llm_tracker.set_trace_io(
                    name="chatbot-request",
                    input_data={"question": f"Pergunta replay {i}", "mode": "agro"},
                )
                llm_tracker.llm_event("ask_replay_hit", input_data={"question": f"Pergunta replay {i}"})
                llm_tracker.set_trace_io(
                    output_data={"answer": "ok", "replayed": True, "used_fallback_answer": False, "has_map_spec": True}
                )
        for i in range(3):
            with llm_tracker.llm_trace(trace_id=f"cache-dash-{i}", route="POST /api/dashboard"):
                llm_tracker.set_trace_io(name="painel-dashboard", input_data={"question": f"Painel cache {i}"})
                llm_tracker.llm_event("dashboard_cache_hit", input_data={"question": f"Painel cache {i}"})
                llm_tracker.set_trace_io(output_data={"title": "Painel", "cached_response": True})
        for i in range(3):
            with llm_tracker.llm_trace(trace_id=f"blocked-404-{i}", route="POST /api/dashboard"):
                llm_tracker.set_trace_io(name="painel-dashboard", input_data={"question": f"Bloqueada {i}"})

        tdir = tmp_path / "out" / "llm_traces"
        files = sorted(p.stem for p in tdir.glob("*.json"))
        assert files == sorted(real_ids)

        log_lines = [
            json.loads(line)
            for line in (tmp_path / "out" / "llm_tracker.jsonl").read_text(encoding="utf-8").splitlines()
            if line.strip()
        ]
        tids_in_log = {ev["trace_id"] for ev in log_lines}
        assert "blocked-404-0" not in tids_in_log
        assert "replay-0" in tids_in_log
        assert "cache-dash-0" in tids_in_log

        replay_ev = next(ev for ev in log_lines if ev["trace_id"] == "replay-0")
        assert replay_ev["type"] == "event"
        assert replay_ev["question"] == "Pergunta replay 0"
        assert replay_ev["replayed"] is True
        assert replay_ev["estimated_cost_usd"] == 0.0

        summary = llm_tracker.summarize_events(log_lines)
        assert summary["totals"]["calls"] == 3
        assert summary["by_trace"]["replay-0"]["question"] == "Pergunta replay 0"
        assert summary["by_trace"]["cache-dash-0"]["question"] == "Painel cache 0"
    finally:
        llm_tracker.reset_tracker_state()


def test_trace_retention_by_age_and_max_files(tmp_path, monkeypatch):
    import os
    import time

    monkeypatch.delenv("LLM_TRACKER_LOG", raising=False)
    monkeypatch.setenv("AMBIANCE_OUTPUT_DIR", str(tmp_path / "out"))
    monkeypatch.setattr(llm_tracker, "_TRACE_FILES_MAX", 3)
    monkeypatch.setattr(llm_tracker, "_TRACE_FILES_MAX_AGE_DAYS", 90)
    llm_tracker.reset_tracker_state()

    try:
        tdir = tmp_path / "out" / "llm_traces"
        tdir.mkdir(parents=True, exist_ok=True)
        now_s = time.time()
        old_95d = tdir / "ancient-95d.json"
        old_95d.write_text('{"trace_id": "ancient-95d"}', encoding="utf-8")
        os.utime(old_95d, (now_s - 95 * 86400, now_s - 95 * 86400))

        for i in range(4):
            p = tdir / f"recent-{i}.json"
            p.write_text(json.dumps({"trace_id": f"recent-{i}"}), encoding="utf-8")
            os.utime(p, (now_s - (50 - i * 10), now_s - (50 - i * 10)))

        removed = llm_tracker._prune_trace_files_locked(tdir, now_ts=now_s)
        assert removed == 2
        assert not old_95d.exists()
        assert not (tdir / "recent-0.json").exists()
        remaining = sorted(p.name for p in tdir.glob("*.json"))
        assert remaining == ["recent-1.json", "recent-2.json", "recent-3.json"]
    finally:
        llm_tracker.reset_tracker_state()


def test_question_saved_in_jsonl_and_summary_without_trace_files(tmp_path, monkeypatch):
    import shutil

    monkeypatch.delenv("LLM_TRACKER_LOG", raising=False)
    monkeypatch.setenv("AMBIANCE_OUTPUT_DIR", str(tmp_path / "out"))
    monkeypatch.setenv("LANGFUSE_ENABLED", "0")
    llm_tracker.reset_tracker_state()
    client = _fake_tracked_client()

    try:
        q_text = "Qual a área de soja em Sorriso?"
        with llm_tracker.llm_trace(trace_id="trace-q-persist", route="POST /api/ask", session_id="s-q"):
            llm_tracker.set_trace_io(name="chatbot-request", input_data={"question": q_text, "mode": "agro"})
            with llm_tracker.llm_stage("agro_chat.loop.turn_1"):
                client.messages.create(
                    model="deepseek/deepseek-v4.1-flash",
                    max_tokens=256,
                    messages=[{"role": "user", "content": q_text}],
                )

        log_path = tmp_path / "out" / "llm_tracker.jsonl"
        rows = [json.loads(line) for line in log_path.read_text(encoding="utf-8").splitlines() if line.strip()]
        assert len(rows) == 1
        assert rows[0]["question"] == q_text

        # Apaga todos os arquivos detalhados e limpa cache em memória
        shutil.rmtree(tmp_path / "out" / "llm_traces")
        llm_tracker.reset_tracker_state()

        summary = llm_tracker.summarize_events(llm_tracker.get_events())
        assert summary["by_trace"]["trace-q-persist"]["question"] == q_text

        detail = llm_tracker.get_trace_detail("trace-q-persist")
        assert detail is not None
        assert detail["input"] == {"question": q_text}
    finally:
        llm_tracker.reset_tracker_state()


def test_ambiance_output_dir_isolates_tracker_and_dashboard_cache(tmp_path, monkeypatch):
    from src import config as config_mod
    from src.dashboard.cache import get_cached_dashboard, save_cached_dashboard

    iso_dir = (tmp_path / "isolated_out").resolve()
    monkeypatch.delenv("LLM_TRACKER_LOG", raising=False)
    monkeypatch.delenv("DASHBOARD_OUTPUT_DIR", raising=False)
    monkeypatch.setenv("AMBIANCE_OUTPUT_DIR", str(iso_dir))
    llm_tracker.reset_tracker_state()

    try:
        assert config_mod.get_output_dir() == iso_dir
        assert config_mod.get_dashboard_output_dir() == iso_dir / "dashboards"
        assert llm_tracker._log_path() == iso_dir / "llm_tracker.jsonl"
        assert llm_tracker._traces_dir() == iso_dir / "llm_traces"

        html_path = iso_dir / "dashboards" / "20261207_teste.html"
        html_path.parent.mkdir(parents=True, exist_ok=True)
        html_path.write_text("<html><body>Painel Teste</body></html>", encoding="utf-8")

        assert save_cached_dashboard("Quanto produziu Sorriso?", None, output_path=html_path, title="Sorriso", domain="soy") is True
        assert (iso_dir / "dashboards" / "cache.json").is_file()
        hit = get_cached_dashboard("Quanto produziu Sorriso?", None)
        assert hit is not None
        assert hit["filename"] == "20261207_teste.html"
    finally:
        llm_tracker.reset_tracker_state()


def test_recover_questions_and_clean_empty_traces(tmp_path):
    import sqlite3

    log_path = tmp_path / "llm_tracker.jsonl"
    log_path.write_text(
        "\n".join([
            json.dumps({
                "obs_id": "o-pg",
                "trace_id": "tid-pg",
                "route": "POST /api/ask",
                "stage": "agro_chat.loop.turn_1",
                "timestamp": "2026-12-07T10:00:00+00:00",
            }),
            json.dumps({
                "obs_id": "o-sql",
                "trace_id": "tid-sql",
                "route": "POST /api/ask",
                "stage": "agro_chat.loop.turn_1",
                "timestamp": "2026-12-07T10:05:00+00:00",
            }),
            json.dumps({
                "obs_id": "o-dash",
                "trace_id": "tid-dash",
                "route": "POST /api/dashboard",
                "stage": "dashboard.data_agent.turn_1",
                "timestamp": "2026-12-07T12:00:00+00:00",
            }),
            json.dumps({
                "obs_id": "o-unlinked",
                "trace_id": "",
                "route": "",
                "stage": "dashboard.data_agent.turn_1",
                "timestamp": "2026-12-07T11:59:30+00:00",
            }),
            json.dumps({
                "obs_id": "o-lost",
                "trace_id": "tid-lost",
                "route": "POST /api/ask",
                "stage": "agro_chat.loop.turn_1",
                "timestamp": "2026-12-02T11:00:00+00:00",
            }),
        ]) + "\n",
        encoding="utf-8",
    )

    cache_path = tmp_path / "cache.json"
    from datetime import datetime, timezone
    dash_ts = datetime(2026, 12, 7, 12, 0, 1, tzinfo=timezone.utc).timestamp()
    cache_path.write_text(
        json.dumps({"k1": {"question": "painel da soja no para?", "created_at": dash_ts}}),
        encoding="utf-8",
    )

    sqlite_path = tmp_path / "chat_sessions.sqlite3"
    with sqlite3.connect(sqlite_path) as conn:
        conn.execute("CREATE TABLE app_chat_turns (question TEXT, payload_json TEXT)")
        conn.execute(
            "INSERT INTO app_chat_turns VALUES (?, ?)",
            ("Pergunta recuperada do SQLite", json.dumps({"llm_trace_id": "tid-sql"})),
        )

    res = llm_tracker.recover_questions_in_jsonl(
        log_path=log_path,
        dashboard_cache_path=cache_path,
        sqlite_path=sqlite_path,
        pg_trace_questions={"tid-pg": "Pergunta recuperada do Postgres"},
    )
    assert res["lines_updated"] == 4
    assert res["traces_recovered"] == 3

    updated = {
        ev["obs_id"]: ev
        for ev in (json.loads(l) for l in log_path.read_text(encoding="utf-8").splitlines() if l.strip())
    }
    assert updated["o-pg"]["question"] == "Pergunta recuperada do Postgres"
    assert updated["o-sql"]["question"] == "Pergunta recuperada do SQLite"
    assert updated["o-dash"]["question"] == "painel da soja no para?"
    assert updated["o-unlinked"]["question"] == "painel da soja no para?"
    assert "question" not in updated["o-lost"]

    tdir = tmp_path / "llm_traces"
    tdir.mkdir()
    (tdir / "empty-1.json").write_text(json.dumps({"trace_id": "e1", "totals": {"calls": 0, "generations": 0}, "observations": []}), encoding="utf-8")
    (tdir / "real-1.json").write_text(json.dumps({"trace_id": "r1", "totals": {"calls": 1, "generations": 1}, "observations": [{"type": "generation"}]}), encoding="utf-8")

    clean_res = llm_tracker.clean_empty_trace_files(tdir)
    assert clean_res == {"checked": 2, "deleted": 1, "kept": 1}
    assert not (tdir / "empty-1.json").exists()
    assert (tdir / "real-1.json").exists()


def test_replay_and_dashboard_cache_hits_save_answer_and_observation_io(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from src import ask_replay, web
    from src.dashboard.cache import save_cached_dashboard

    monkeypatch.delenv("LLM_TRACKER_LOG", raising=False)
    monkeypatch.delenv("DASHBOARD_OUTPUT_DIR", raising=False)
    monkeypatch.setenv("AMBIANCE_OUTPUT_DIR", str(tmp_path / "out"))
    monkeypatch.setenv("LANGFUSE_ENABLED", "0")
    monkeypatch.setenv("ASK_REPLAY", "only")
    monkeypatch.setattr(ask_replay, "REPLAY_DIR", tmp_path / "replay")
    monkeypatch.setattr(web, "_analytics_available", lambda: True)
    llm_tracker.reset_tracker_state()

    ask_replay.save(
        "agro",
        "Quais os 10 municípios com maior rebanho bovino em 2023?",
        [],
        {
            "answer": "São Félix do Xingu lidera em 2023.",
            "seconds": 5.3,
            "llm_calls": 2,
            "estimated_cost_usd": 0.0042,
        },
    )

    dash_html = tmp_path / "out" / "dashboards" / "20261209_exposicao.html"
    dash_html.parent.mkdir(parents=True, exist_ok=True)
    dash_html.write_text("<html><body>Painel</body></html>", encoding="utf-8")
    assert save_cached_dashboard(
        "Quais os 10 municípios com maior exposição?",
        None,
        output_path=dash_html,
        title="Exposição ao desmatamento",
        domain="soy",
    )

    try:
        client = TestClient(web.app, base_url="http://127.0.0.1:8000")
        r_ask = client.post(
            "/api/ask",
            json={"question": "Quais os 10 municípios com maior rebanho bovino em 2023?", "mode": "agro"},
        )
        assert r_ask.status_code == 200
        assert r_ask.json()["replayed"] is True

        r_dash = client.post(
            "/api/dashboard",
            json={"question": "Quais os 10 municípios com maior exposição?"},
        )
        assert r_dash.status_code == 200
        assert r_dash.json()["cached"] is True

        # Não cria arquivo em llm_traces/ para replay nem para cache de painel.
        tdir = tmp_path / "out" / "llm_traces"
        assert not tdir.exists() or list(tdir.glob("*.json")) == []

        events = llm_tracker.get_events()
        replay_ev = next(e for e in events if e["stage"] == "ask_replay_hit")
        replay_tid = replay_ev["trace_id"]
        assert replay_ev["replay"] is True
        assert replay_ev["replayed"] is True
        assert replay_ev["answer"] == "São Félix do Xingu lidera em 2023."
        assert replay_ev["original_seconds"] == 5.3
        assert replay_ev["original_calls"] == 2
        assert replay_ev["original_cost_usd"] == 0.0042
        assert replay_ev["estimated_cost_usd"] == 0.0

        summary = llm_tracker.summarize_events(events)
        replay_bucket = summary["by_trace"][replay_tid]
        assert replay_bucket["replay"] is True
        assert replay_bucket["replayed"] is True
        assert replay_bucket["no_ai"] is True
        assert replay_bucket["original_cost_usd"] == 0.0042

        dash_ev = next(e for e in events if e["stage"] == "dashboard_cache_hit")
        dash_tid = dash_ev["trace_id"]
        assert summary["by_trace"][dash_tid]["cached_response"] is True
        assert summary["by_trace"][dash_tid]["no_ai"] is True

        detail = llm_tracker.get_trace_detail(replay_tid)
        assert detail is not None
        assert detail["no_ai"] is True
        assert detail["replay"] is True
        assert detail["output"]["answer"] == "São Félix do Xingu lidera em 2023."
        assert detail["output"]["original_cost_usd"] == 0.0042
        assert detail["observations"][0]["input"]["pergunta"] == "Quais os 10 municípios com maior rebanho bovino em 2023?"
        assert detail["observations"][0]["output"]["resposta"] == "São Félix do Xingu lidera em 2023."
        assert detail["observations"][0]["output"]["custo_original_usd"] == 0.0042

        dash_detail = llm_tracker.get_trace_detail(dash_tid)
        assert dash_detail is not None
        assert dash_detail["cached_response"] is True
        assert "Exposição ao desmatamento" in dash_detail["output"]["answer"]
        assert dash_detail["observations"][0]["input"]["pergunta"] == "Quais os 10 municípios com maior exposição?"
        assert dash_detail["observations"][0]["output"]["titulo"] == "Exposição ao desmatamento"

        # Registro antigo de replay sem `answer` salvo recupera o texto da gravação em disco.
        log_path = tmp_path / "out" / "llm_tracker.jsonl"
        old_line = json.dumps({
            "obs_id": "old-obs",
            "type": "event",
            "start_timestamp": "2026-12-09T09:18:00+00:00",
            "timestamp": "2026-12-09T09:18:00.011000+00:00",
            "trace_id": "old-replay-tid",
            "route": "POST /api/ask",
            "name": "chatbot-request",
            "stage": "ask_replay_hit",
            "question": "Quais os 10 municípios com maior rebanho bovino em 2023?",
            "ok": True,
            "seconds": 0.011,
            "ms": 11,
            "cached_response": False,
            "replayed": True,
            "estimated_cost_usd": 0.0,
        }, ensure_ascii=False)
        with log_path.open("a", encoding="utf-8") as fh:
            fh.write(old_line + "\n")
        llm_tracker.reset_tracker_state()
        old_detail = llm_tracker.get_trace_detail("old-replay-tid")
        assert old_detail is not None
        assert old_detail["output"]["answer"] == "São Félix do Xingu lidera em 2023."
        assert old_detail["observations"][0]["output"]["resposta"] == "São Félix do Xingu lidera em 2023."
    finally:
        llm_tracker.reset_tracker_state()
