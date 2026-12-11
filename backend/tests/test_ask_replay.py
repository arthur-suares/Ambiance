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


def test_answers_with_database_outage_are_not_recorded(tmp_path, monkeypatch):
    monkeypatch.setattr(ask_replay, "REPLAY_DIR", tmp_path)
    payload = {
        "answer": "Não consegui concluir o ranking: o banco está indisponível.",
        "tool_calls": [
            {
                "name": "query_agro_sql",
                "ok": False,
                "output": 'SELECT 1; | Erro: connection failed: connection to server at "127.0.0.1", port 5433 failed: '
                "could not receive data from server: Connection refused",
            }
        ],
    }
    assert ask_replay.save("agro", "ranking do Pará", [], payload) is None
    assert ask_replay.load("agro", "ranking do Pará") is None


def test_answers_where_agent_fixed_its_own_sql_are_recorded(tmp_path, monkeypatch):
    monkeypatch.setattr(ask_replay, "REPLAY_DIR", tmp_path)
    payload = {
        "answer": "Altamira lidera o ranking.",
        "tool_calls": [
            {"name": "query_agro_sql", "ok": False, "output": 'Erro: column "anoo" does not exist'},
            {"name": "query_agro_sql", "ok": True, "output": "15 linhas"},
        ],
    }
    assert ask_replay.save("agro", "ranking do Pará", [], payload) is not None
    assert ask_replay.load("agro", "ranking do Pará")["answer"] == "Altamira lidera o ranking."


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


def test_load_with_meta_preserves_original_metrics_and_estimates_cost(tmp_path, monkeypatch):
    monkeypatch.setattr(ask_replay, "REPLAY_DIR", tmp_path)
    ask_replay.save(
        "agro",
        "Ranking de bovinos",
        [],
        {
            "answer": "Top 10 municípios",
            "seconds": 12.4,
            "llm_calls": 3,
            "estimated_cost_usd": 0.0123,
        },
    )
    loaded = ask_replay.load_with_meta("agro", "Ranking de bovinos")
    assert loaded is not None
    payload, meta = loaded
    assert payload["seconds"] == 0.0
    assert payload["replayed"] is True
    assert meta == {
        "original_seconds": 12.4,
        "original_calls": 3,
        "original_cost_usd": 0.0123,
    }

    # Estima custo a partir do modelo + tokens quando estimated_cost_usd não foi salvo na gravação.
    ask_replay.save(
        "agro",
        "Soja sem custo salvo",
        [],
        {
            "answer": "Tabela de soja",
            "seconds": 4.2,
            "llm_calls": 2,
            "model": "deepseek/deepseek-v4.1-flash",
            "input_tokens": 1000,
            "output_tokens": 500,
            "cache_read_tokens": 2000,
        },
    )
    loaded_est = ask_replay.find_recorded_answer_and_meta("Soja sem custo salvo", "agro")
    assert loaded_est is not None
    ans, est_meta = loaded_est
    assert ans == "Tabela de soja"
    assert est_meta["original_seconds"] == 4.2
    assert est_meta["original_calls"] == 2
    assert est_meta["original_cost_usd"] > 0


def test_dashboard_endpoint_blocks_llm_on_cache_miss_in_replay_only(monkeypatch):
    from src import web

    monkeypatch.setenv("ASK_REPLAY", "only")
    monkeypatch.setattr(web, "_analytics_available", lambda: True)
    monkeypatch.setattr(web, "get_cached_dashboard", lambda question, ctx: None)

    def fail_if_called(*args, **kwargs):
        raise AssertionError("_dashboard_job não deve rodar quando ASK_REPLAY=only")

    monkeypatch.setattr(web, "_dashboard_job", fail_if_called)

    from fastapi.testclient import TestClient

    client = TestClient(web.app, base_url="http://127.0.0.1:8000")
    resp = client.post("/api/dashboard", json={"question": "Pergunta sem painel em cache"})
    captured = {"status": resp.status_code, "body": resp.json()}
    assert captured["status"] == 404
    assert "modo de demonstração" in captured["body"]["error"]
