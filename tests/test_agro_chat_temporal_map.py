from types import SimpleNamespace

import pytest

from src import agro_chat


def _run(monkeypatch, question):
    usage = SimpleNamespace(input_tokens=10, output_tokens=5)
    temporal_call = SimpleNamespace(type="tool_use", name="set_temporal_view", id="t1", input={
        "metric": "trase_soja_exposicao_5a_ha", "uf": "MT", "start_year": 2015, "end_year": 2022})
    calls = []

    def create(**kwargs):
        calls.append(kwargs)
        if len(calls) == 1:
            return SimpleNamespace(content=[temporal_call], usage=usage, stop_reason="tool_use")
        return SimpleNamespace(content=[SimpleNamespace(type="text", text="Resposta [T1].")],
                               usage=usage, stop_reason="end_turn")

    client = SimpleNamespace(messages=SimpleNamespace(create=create))
    client.with_options = lambda **_kwargs: client
    temporal = {"source": "Trase", "scope": "Mato Grosso", "unit": "ha", "label": "Exposição", "metric": "x",
                "frames": [{"period": 2015, "value": 1.0}, {"period": 2022, "value": 2.0}], "facts": []}
    monkeypatch.setattr("src.rag.get_client", lambda: client)
    monkeypatch.setattr(agro_chat, "get_temporal", lambda _inp: dict(temporal))
    monkeypatch.setattr("src.dashboard.studio.build_studio_dashboard",
                        lambda *_args: {"title": "Painel", "tables": [], "widgets": []})
    return agro_chat.ask_agro(question)


def test_export_destinations_keep_the_routes_map_next_to_the_timeline(monkeypatch):
    result = _run(monkeypatch, "Como evoluiu a exposição da soja em Mato Grosso de 2015 a 2022 e mostre no mapa para quais países foi exportada?")
    keys = [v["key"] for v in result["available_views"]]
    assert result["map_spec"] and result["map_spec"]["show_flows"]
    assert keys[0] == "timeline" and "map" in keys


def test_plain_evolution_question_keeps_only_the_timeline(monkeypatch):
    result = _run(monkeypatch, "Como evoluiu a exposição ao desmatamento da soja em Mato Grosso de 2015 a 2022?")
    keys = [v["key"] for v in result["available_views"]]
    assert result["map_spec"] is None
    assert "map" not in keys and keys[0] == "timeline"
