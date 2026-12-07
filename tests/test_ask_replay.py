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
