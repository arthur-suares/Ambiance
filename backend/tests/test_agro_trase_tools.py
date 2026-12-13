"""Agente agro com as consultas prontas do Trase (as mesmas do agente de dados do painel).
Cliente LLM e consultas simulados: sem rede, sem banco."""

from __future__ import annotations

from types import SimpleNamespace

import pandas as pd
import pytest

import src.agent as agent
import src.agro_chat as agro_chat
import src.rag as rag


def _usage():
    return SimpleNamespace(input_tokens=10, output_tokens=5, cache_read_input_tokens=0, cache_creation_input_tokens=0)


def _tool_use(name, inp, uid="tu1"):
    return SimpleNamespace(type="tool_use", name=name, input=inp, id=uid)


class ScriptedClient:
    """Devolve, em ordem, as respostas roteirizadas (listas de blocos)."""

    def __init__(self, turns):
        self.turns = list(turns)
        self.calls = []
        self.messages = SimpleNamespace(create=self._create)

    def with_options(self, **_kw):
        return self

    def _create(self, **kw):
        self.calls.append(kw)
        blocks = self.turns.pop(0)
        stop = "tool_use" if any(b.type == "tool_use" for b in blocks) else "end_turn"
        return SimpleNamespace(content=blocks, usage=_usage(), stop_reason=stop)


def _ranking(**_kw):
    df = pd.DataFrame({"year": [2023, 2023], "municipality": ["SAO FELIX DO XINGU", "ALTAMIRA"],
                       "deforestation_exposure_ha": [36052.2, float("nan")]})
    df.attrs["meta"] = {"cadeia": "carne bovina", "escopo": "fluxos da cadeia", "ano": 2023}
    return df


@pytest.fixture(autouse=True)
def no_db(monkeypatch):
    monkeypatch.setattr(agro_chat, "_soy_available", lambda: True)
    monkeypatch.setitem(agent.QUERY_FUNCS, "top_municipalities", _ranking)
    monkeypatch.setitem(agent.QUERY_FUNCS, "find_entity",
                        lambda **_kw: pd.DataFrame({"kind": ["municipality"], "value": ["ALTAMIRA"]}))


def _tool_results(client) -> list[str]:
    """Conteúdo dos tool_result, na ordem (a lista de mensagens é a mesma que o agro vai completando)."""
    msgs = client.calls[-1]["messages"]
    return [b["content"] for m in msgs if m["role"] == "user" and isinstance(m["content"], list)
            for b in m["content"] if isinstance(b, dict) and b.get("type") == "tool_result"]


def _run(monkeypatch, turns, question="Qual município teve a maior exposição ao desmatamento da carne em 2023?"):
    client = ScriptedClient(turns)
    monkeypatch.setattr(rag, "get_client", lambda: client)
    return client, agro_chat.ask_agro(question)


def test_agro_oferece_as_consultas_prontas_da_carne_e_da_soja(monkeypatch):
    client, _ = _run(monkeypatch, [[SimpleNamespace(type="text", text="ok")]])
    names = {t["name"] for t in client.calls[0]["tools"]}
    assert {"query_agro_sql", "search_laws", "set_map_view"} <= names
    assert {"top_municipalities", "top_exporters", "find_entity", "soy_top_exporters", "soy_territorial_metric"} <= names
    # o SQL livre e a busca de leis do agente antigo não entram: o agro já tem os seus
    assert not names & {"run_sql", "run_soy_sql"}
    assert sum(t["name"] == "search_laws" for t in client.calls[0]["tools"]) == 1
    assert "Consultas prontas do Trase" in client.calls[0]["system"][0]["text"]


def test_sem_banco_da_soja_as_ferramentas_soy_ficam_de_fora(monkeypatch):
    monkeypatch.setattr(agro_chat, "_soy_available", lambda: False)
    client, _ = _run(monkeypatch, [[SimpleNamespace(type="text", text="ok")]])
    names = {t["name"] for t in client.calls[0]["tools"]}
    assert "top_exporters" in names
    assert not any(n.startswith("soy_") for n in names)


def test_consulta_pronta_vira_tabela_rotulada_e_vai_com_legenda_ao_modelo(monkeypatch):
    turns = [
        [_tool_use("top_municipalities", {"order_by": "deforestation_exposure_ha", "year": 2023, "limit": 2})],
        [SimpleNamespace(type="text", text="São Félix do Xingu lidera [D1].")],
    ]
    client, res = _run(monkeypatch, turns)
    assert res["answer"] == "São Félix do Xingu lidera [D1]."
    table = res["tables"][0]
    assert table["label"] == "D1"
    assert table["source"] == "Trase (carne bovina)"
    assert table["columns"] == ["year", "municipality", "deforestation_exposure_ha"]
    assert table["rows"][1]["deforestation_exposure_ha"] is None  # NaN vira null no JSON
    assert isinstance(table["rows"][0]["year"], int)
    sent = _tool_results(client)[0]
    assert sent.startswith("Resultado [D1]\n# cadeia: carne bovina")
    assert "SAO FELIX DO XINGU" in sent
    call = res["tool_calls"][0]
    assert call["name"] == "top_municipalities" and call["ok"] and call["rows"] == 2
    assert call["input"]["order_by"] == "deforestation_exposure_ha"


def test_find_entity_nao_consome_rotulo_de_dados(monkeypatch):
    turns = [
        [_tool_use("find_entity", {"text": "altamira"}, "a")],
        [_tool_use("top_municipalities", {"order_by": "volume_t"}, "b")],
        [SimpleNamespace(type="text", text="ok")],
    ]
    _, res = _run(monkeypatch, turns)
    assert [t["label"] for t in res["tables"]] == ["D1"]
    assert [c["label"] for c in res["tool_calls"]] == ["", "D1"]


def test_parametro_obrigatorio_ausente_volta_como_erro_para_o_modelo(monkeypatch):
    turns = [
        [_tool_use("top_municipalities", {"year": 2023})],
        [SimpleNamespace(type="text", text="ok")],
    ]
    client, res = _run(monkeypatch, turns)
    sent = _tool_results(client)[0]
    assert sent.startswith("Erro em top_municipalities:") and "order_by" in sent
    assert res["tool_calls"][0]["ok"] is False
    assert res["tables"] == []


def test_rotulo_da_segunda_busca_de_lei_continua_a_numeracao(monkeypatch):
    monkeypatch.setattr(rag, "retrieve", lambda q, k=6, **_kw: [
        {"title": "Lei", "content": q, "metadata": {"artigo": "1"}, "url": "u", "score": 1.0}])
    turns = [
        [_tool_use("search_laws", {"query": "reserva legal"}, "a")],
        [_tool_use("search_laws", {"query": "multa"}, "b")],
        [SimpleNamespace(type="text", text="ok")],
    ]
    _, res = _run(monkeypatch, turns, question="O que a lei diz sobre reserva legal e multa?")
    assert [c["label"] for c in res["tool_calls"]] == ["L1..L1", "L2..L2"]
