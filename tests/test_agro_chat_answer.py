from types import SimpleNamespace

import pytest

from src import agro_chat


@pytest.mark.parametrize("empty_end_turn", [False, True])
@pytest.mark.parametrize("provider_available", [False, True])
def test_tool_results_always_produce_a_written_answer(monkeypatch, empty_end_turn, provider_available):
    usage = SimpleNamespace(input_tokens=10, output_tokens=5)
    query = SimpleNamespace(type="tool_use", name="query_agro_sql", id="sql_1", input={
        "sql": "SELECT 38277198 AS volume_t", "purpose": "Exportações de soja de Mato Grosso",
    })
    calls = []

    def create(**kwargs):
        calls.append(kwargs)
        if len(calls) == 1:
            return SimpleNamespace(content=[query], usage=usage, stop_reason="tool_use")
        if empty_end_turn and len(calls) == 2:
            return SimpleNamespace(content=[], usage=usage, stop_reason="end_turn")
        if not provider_available:
            raise RuntimeError("modelo indisponível")
        return SimpleNamespace(content=[SimpleNamespace(type="text", text="Mato Grosso exportou 38.277.198 t [D1].")],
                               usage=usage, stop_reason="end_turn")

    client = SimpleNamespace(messages=SimpleNamespace(create=create))
    client.with_options = lambda **_kwargs: client
    monkeypatch.setattr("src.rag.get_client", lambda: client)
    monkeypatch.setattr(agro_chat, "MAX_TURNS", 2 if empty_end_turn else 1)
    monkeypatch.setattr(agro_chat, "run_readonly_sql", lambda *_args, **_kwargs: (["volume_t"], [{"volume_t": 38277198}]))
    monkeypatch.setattr("src.dashboard.studio.build_studio_dashboard", lambda *_args: None)

    result = agro_chat.ask_agro("Quanto Mato Grosso exportou?")
    assert len(calls) == (3 if empty_end_turn else 2)
    assert "tools" not in calls[-1]
    # A síntese final recebe pergunta + resultados em texto, sem histórico de ferramentas.
    assert len(calls[-1]["messages"]) == 1
    assert "38277198" in calls[-1]["messages"][0]["content"]
    assert "[D1]" in result["answer"]
    assert "38.277.198" in result["answer"]
    assert result["tables"][0]["rows"] == [{"volume_t": 38277198}]


def test_fallback_summarizes_tables_instead_of_dumping_rows():
    ranking = {"label": "D2", "purpose": "Países de destino da soja em 2022",
               "columns": ["pais_destino", "municipios_origem", "volume_soja_t"],
               "rows": [{"pais_destino": "CHINA", "municipios_origem": 10, "volume_soja_t": 2574663.4},
                        {"pais_destino": "THAILAND", "municipios_origem": 9, "volume_soja_t": 526852.0},
                        {"pais_destino": "SPAIN", "municipios_origem": 10, "volume_soja_t": 283040.0},
                        {"pais_destino": "PERU", "municipios_origem": 1, "volume_soja_t": 10.0}]}
    series = {"label": "D1", "purpose": "Série por município",
              "columns": ["ano", "codigo_municipio_ibge", "municipio", "volume_soja_t"],
              "rows": [{"ano": 2015, "codigo_municipio_ibge": "5100201", "municipio": "Água Boa", "volume_soja_t": 1.0},
                       {"ano": 2016, "codigo_municipio_ibge": "5100201", "municipio": "Água Boa", "volume_soja_t": 2.0}]}
    text = agro_chat._answer_from_evidence(None, [series, ranking], [], [], False, [])
    assert "China (2.574.663 t)" in text and "Thailand (526.852 t)" in text
    assert "Peru" not in text and "codigo" not in text and "ano:" not in text
    assert "tabela de dados" in text


def test_synthesis_prompt_has_no_tool_history():
    messages = [
        {"role": "user", "content": "Pergunta"},
        {"role": "assistant", "content": [SimpleNamespace(type="tool_use")]},
        {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "x", "content": '{"label": "D1"}'},
                                     {"type": "tool_result", "tool_use_id": "y", "content": "MapSpec atualizado no Canvas."}]},
    ]
    prompt = agro_chat._synthesis_prompt("Para onde vai a soja?", messages)
    assert "Para onde vai a soja?" in prompt and '{"label": "D1"}' in prompt
    assert "MapSpec" not in prompt
