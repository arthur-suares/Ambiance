"""Roteamento da pergunta: agente (leis ou agro), lei buscada antes e globo (src/ask_router.py)."""

from __future__ import annotations

import pytest

import src.ask_router as router

_CLASSIFY_LLM = router._classify_llm  # guardada antes do bloqueio do conftest


@pytest.fixture(autouse=True)
def _clear_cache(monkeypatch):
    monkeypatch.setattr(router, "_classify_llm", _CLASSIFY_LLM)
    router._classify_llm_cached.cache_clear()
    yield
    router._classify_llm_cached.cache_clear()


def _llm_says(monkeypatch, needs_law, needs_data, reason="motivo"):
    monkeypatch.setattr(router, "_classify_llm", lambda _q, _p="": (needs_law, needs_data, reason))


def _llm_down(monkeypatch):
    def fail(_q, _p=""):
        raise RuntimeError("sem rede")

    monkeypatch.setattr(router, "_classify_llm", fail)


@pytest.mark.parametrize(
    "needs_law, needs_data, agent, visual, route",
    [
        (True, False, "laws", False, "laws"),   # "O que é reserva legal?"
        (False, True, "agro", True, "map"),     # "Desmatamento no Acre em 2023"
        (True, True, "agro", True, "map"),      # "Quanto desmatou no Pará e qual a multa?"
        (False, False, "agro", False, "answer"),  # "O que é a Amazônia Legal?"
    ],
)
def test_tabela_de_decisao(monkeypatch, needs_law, needs_data, agent, visual, route):
    _llm_says(monkeypatch, needs_law, needs_data)
    out = router.route_question("uma pergunta qualquer")
    assert out == {
        "agent": agent,
        "needs_law": needs_law,
        "needs_data": needs_data,
        "visual": visual,
        "route": route,
        "decided_by": "llm",
        "reason": "motivo",
    }


def test_pedido_explicito_de_mapa_nao_chama_llm(monkeypatch):
    def boom(_q, _p=""):
        raise AssertionError("não deveria chamar o LLM")

    monkeypatch.setattr(router, "_classify_llm", boom)
    out = router.route_question("Mostre no mapa o desmatamento no Pará")
    assert out["agent"] == "agro" and out["visual"] is True and out["route"] == "map"
    assert out["needs_law"] is None  # o /api/ask decide depois, com classify_needs
    assert out["decided_by"] == "rules"
    assert router.route_question("Faça um gráfico do rebanho bovino")["visual"] is True


@pytest.mark.parametrize(
    "question, law, data, agent",
    [
        ("desmatamento no Pará", False, True, "agro"),
        ("desmatamento no para", False, True, "agro"),
        ("o que a lei diz para APP?", True, False, "laws"),
        ("Há multa por desmatar?", True, False, "laws"),
        ("área de 500 ha de soja", False, True, "agro"),
        ("dados do PRODES no Acre", False, True, "agro"),
        ("O que diz o parágrafo único do artigo 12?", True, False, "laws"),
        ("Olá", False, False, "agro"),
    ],
)
def test_reserva_por_palavras_chave(monkeypatch, question, law, data, agent):
    assert router._keyword_flags(question) == (law, data)
    _llm_down(monkeypatch)
    out = router.route_question(question)
    assert out["decided_by"] == "fallback"
    assert out["agent"] == agent
    if agent == "agro":
        # na reserva o agro vai para o globo e não recebe lei buscada antes
        assert out["needs_law"] is False and out["visual"] is True
    else:
        assert out["visual"] is False


def test_falha_do_llm_nao_fica_em_cache(monkeypatch):
    calls = {"n": 0}

    def flaky(_q, _p=""):
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("timeout")
        return False, False, ""

    monkeypatch.setattr(router, "_classify_llm", flaky)
    assert router.route_question("O que é o PRODES?")["decided_by"] == "fallback"
    assert router.route_question("O que é o PRODES?")["route"] == "answer"
    assert router.route_question("O que é o PRODES?")["route"] == "answer"
    assert calls["n"] == 2  # o acerto foi guardado em cache


@pytest.mark.parametrize("payload", [{"route": "laws"}, {"needs_law": "talvez", "needs_data": True}])
def test_resposta_invalida_do_llm_vira_reserva(monkeypatch, payload):
    monkeypatch.setattr("src.dashboard._llm.call_structured_llm", lambda **_kw: (payload, 0, 0))
    assert router.route_question("Qual a multa por desmatar APP?")["decided_by"] == "fallback"


def test_aceita_booleanos_em_texto(monkeypatch):
    monkeypatch.setattr(
        "src.dashboard._llm.call_structured_llm",
        lambda **_kw: ({"needs_law": "true", "needs_data": "false", "reason": "regra"}, 0, 0),
    )
    out = router.route_question("Qual a multa por desmatar APP?")
    assert out["agent"] == "laws" and out["decided_by"] == "llm" and out["reason"] == "regra"


def test_classify_needs(monkeypatch):
    _llm_says(monkeypatch, True, True, "dados e multa")
    assert router.classify_needs("Mostre no mapa o desmatamento e a multa") == {
        "needs_law": True,
        "needs_data": True,
        "reason": "dados e multa",
    }
    router._classify_llm_cached.cache_clear()
    _llm_down(monkeypatch)
    assert router.classify_needs("qualquer") is None


def test_endpoint(monkeypatch):
    from fastapi.testclient import TestClient

    import src.web as web_mod

    _llm_says(monkeypatch, False, False, "conceito")
    client = TestClient(web_mod.app)
    res = client.post("/api/ask/route", json={"question": "O que é a Amazônia Legal?"})
    assert res.status_code == 200
    body = res.json()
    assert body["agent"] == "agro" and body["visual"] is False and body["needs_law"] is False
    assert body["route"] == "answer"
    assert client.post("/api/ask/route", json={"question": "  "}).status_code == 400


def test_pergunta_anterior_vai_para_o_llm(monkeypatch):
    seen = {}

    def fake(**kw):
        seen["content"] = kw["user_content"]
        return {"needs_law": False, "needs_data": True}, 0, 0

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
