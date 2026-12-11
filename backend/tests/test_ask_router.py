"""Roteamento da pergunta da landing antes da transição para o mapa (src/ask_router.py)."""

from __future__ import annotations

import pytest

import src.ask_router as router


@pytest.fixture(autouse=True)
def _clear_cache():
    router._route_llm_cached.cache_clear()
    yield
    router._route_llm_cached.cache_clear()


def test_pedido_explicito_de_mapa_nao_chama_llm(monkeypatch):
    def boom(_q, _p=""):
        raise AssertionError("não deveria chamar o LLM")

    monkeypatch.setattr(router, "_route_llm", boom)
    out = router.route_question("Mostre no mapa o desmatamento no Pará")
    assert out == {"route": "map", "decided_by": "rules", "reason": "pedido explícito de mapa/gráfico"}
    assert router.route_question("Faça um gráfico do rebanho bovino")["route"] == "map"


@pytest.mark.parametrize("route", ["laws", "answer", "map"])
def test_usa_a_rota_do_llm(monkeypatch, route):
    monkeypatch.setattr(router, "_route_llm", lambda _q, _p="": (route, "motivo"))
    out = router.route_question("O que seria a Amazônia Legal?")
    assert out == {"route": route, "decided_by": "llm", "reason": "motivo"}


def test_llm_fora_do_ar_cai_na_regra_antiga(monkeypatch):
    def fail(_q, _p=""):
        raise RuntimeError("sem rede")

    monkeypatch.setattr(router, "_route_llm", fail)
    assert router.route_question("Qual artigo do Código Florestal fala da reserva legal?") == {
        "route": "laws",
        "decided_by": "fallback",
        "reason": "",
    }
    assert router.route_question("Quais municípios mais desmataram em 2023?")["route"] == "map"


def test_falha_do_llm_nao_fica_em_cache(monkeypatch):
    calls = {"n": 0}

    def flaky(_q, _p=""):
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("timeout")
        return "answer", ""

    monkeypatch.setattr(router, "_route_llm", flaky)
    assert router.route_question("O que é o PRODES?")["decided_by"] == "fallback"
    assert router.route_question("O que é o PRODES?")["route"] == "answer"
    assert router.route_question("O que é o PRODES?")["route"] == "answer"
    assert calls["n"] == 2  # o acerto foi guardado em cache


def test_rota_invalida_do_llm_vira_fallback(monkeypatch):
    monkeypatch.setattr(
        "src.dashboard._llm.call_structured_llm", lambda **_kw: ({"route": "dashboard"}, 0, 0)
    )
    assert router.route_question("Qual a multa por desmatar APP?")["decided_by"] == "fallback"


def test_endpoint(monkeypatch):
    from fastapi.testclient import TestClient

    import src.web as web_mod

    monkeypatch.setattr(router, "_route_llm", lambda _q, _p="": ("answer", "conceito"))
    client = TestClient(web_mod.app)
    res = client.post("/api/ask/route", json={"question": "O que é a Amazônia Legal?"})
    assert res.status_code == 200
    assert res.json()["route"] == "answer"
    assert client.post("/api/ask/route", json={"question": "  "}).status_code == 400


def test_pergunta_anterior_vai_para_o_llm(monkeypatch):
    seen = {}

    def fake(**kw):
        seen["content"] = kw["user_content"]
        return {"route": "map"}, 0, 0

    monkeypatch.setattr("src.dashboard._llm.call_structured_llm", fake)
    out = router.route_question("e em 2022?", previous="Quais municípios mais desmataram em 2023?")
    assert out["route"] == "map"
    assert seen["content"].startswith("Pergunta anterior: Quais municípios")


def test_leis_usam_a_conversa_anterior(monkeypatch):
    """Continuação curta no modo laws: a busca leva a pergunta anterior e o prompt leva a conversa."""
    import src.rag as rag

    seen = {}

    def fake_retrieve(query, k, doc_type=None):
        seen["query"] = query
        return []

    monkeypatch.setattr(rag, "retrieve", fake_retrieve)
    history = [
        {"question": "q antiga", "answer": "a antiga"},
        {"question": "O que é reserva legal?", "answer": "É a área com vegetação nativa..."},
    ]
    rag.answer("e no Cerrado?", history=history)
    assert seen["query"] == "O que é reserva legal? e no Cerrado?"

    rag.answer("O que é APP?")
    assert seen["query"] == "O que é APP?"

    block = rag._conversation_block(rag._recent_turns(history + [{"question": ""}, "lixo"]))
    assert "Usuário: q antiga" in block and "Usuário: O que é reserva legal?" in block
