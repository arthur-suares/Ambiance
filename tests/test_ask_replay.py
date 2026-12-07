from src import ask_replay


def test_replay_mode_parsing(monkeypatch):
    monkeypatch.delenv("ASK_REPLAY", raising=False)
    assert ask_replay.replay_mode() == "off"
    monkeypatch.setenv("ASK_REPLAY", "1")
    assert ask_replay.replay_mode() == "record"
    monkeypatch.setenv("ASK_REPLAY", "ONLY")
    assert ask_replay.replay_mode() == "only"
    monkeypatch.setenv("ASK_REPLAY", "0")
    assert ask_replay.replay_mode() == "off"


def test_same_question_with_different_spelling_hits_same_recording():
    a = ask_replay.recording_path("agro", "Quanto a soja avançou em Sorriso desde 2000?")
    b = ask_replay.recording_path("agro", "  quanto a SOJA avancou em sorriso   desde 2000 ")
    assert a == b
    assert a.parent.name == "agro"


def test_mode_and_history_change_the_key():
    base = ask_replay.recording_path("agro", "mostre os frigoríficos")
    assert ask_replay.recording_path("laws", "mostre os frigoríficos") != base
    follow_up = ask_replay.recording_path("agro", "mostre os frigoríficos", [{"question": "Desmatamento no Pará", "answer": "x"}])
    assert follow_up != base


def test_save_then_load_round_trip(tmp_path, monkeypatch):
    monkeypatch.setattr(ask_replay, "REPLAY_DIR", tmp_path)
    assert ask_replay.load("agro", "pergunta nova") is None
    path = ask_replay.save("agro", "Pergunta nova?", [], {"answer": "resposta", "seconds": 12.3, "cached_response": True})
    assert path is not None and path.is_file()
    loaded = ask_replay.load("agro", "pergunta nova")
    assert loaded["answer"] == "resposta"
    assert loaded["seconds"] == 0.0
    assert loaded["replayed"] is True
    assert "cached_response" not in loaded


def test_error_responses_are_not_recorded(tmp_path, monkeypatch):
    monkeypatch.setattr(ask_replay, "REPLAY_DIR", tmp_path)
    assert ask_replay.save("agro", "falhou", [], {"error": "timeout"}) is None
    assert ask_replay.load("agro", "falhou") is None


def test_follow_up_with_history_falls_back_to_standalone_recording(tmp_path, monkeypatch):
    monkeypatch.setattr(ask_replay, "REPLAY_DIR", tmp_path)
    ask_replay.save("agro", "Para onde vai a soja?", [], {"answer": "standalone"})

    # Pergunta em sequência envia histórico: encontra a gravação avulsa via fallback.
    history = [{"question": "Quanto a soja avançou em Sorriso?", "answer": "552 mil ha"}]
    loaded = ask_replay.load("agro", "Para onde vai a soja?", history)
    assert loaded is not None
    assert loaded["answer"] == "standalone"
    assert loaded["replayed"] is True

    # Quando existir gravação específica com histórico, ela tem prioridade.
    ask_replay.save("agro", "Para onde vai a soja?", history, {"answer": "contextual"})
    loaded_ctx = ask_replay.load("agro", "Para onde vai a soja?", history)
    assert loaded_ctx is not None
    assert loaded_ctx["answer"] == "contextual"


def test_dashboard_endpoint_blocks_llm_on_cache_miss_in_replay_only(monkeypatch):
    import io
    import json
    from src import web

    monkeypatch.setenv("ASK_REPLAY", "only")
    monkeypatch.setattr(web, "_analytics_available", lambda: True)
    monkeypatch.setattr(web, "get_cached_dashboard", lambda question, ctx: None)

    def fail_if_called(*args, **kwargs):
        raise AssertionError("_dashboard_job não deve rodar quando ASK_REPLAY=only")

    monkeypatch.setattr(web, "_dashboard_job", fail_if_called)

    payload = json.dumps({"question": "Pergunta sem painel em cache"}).encode("utf-8")
    handler = object.__new__(web.Handler)
    handler.command = "POST"
    handler.path = "/api/dashboard"
    handler.headers = {"Host": "127.0.0.1:8000", "Content-Type": "application/json", "Content-Length": str(len(payload))}
    handler.client_address = ("127.0.0.1", 55555)
    handler.rfile = io.BytesIO(payload)
    handler.wfile = io.BytesIO()

    captured = {}
    handler.send_response = lambda code, message=None: captured.__setitem__("status", code)
    handler.send_header = lambda k, v: None
    handler.end_headers = lambda: None
    handler._send = lambda status, ctype, data, extra_headers=None: captured.update(
        {"status": status, "body": json.loads(data.decode("utf-8"))}
    )

    handler._handle_dashboard()
    assert captured["status"] == 404
    assert "ASK_REPLAY=only" in captured["body"]["error"]
