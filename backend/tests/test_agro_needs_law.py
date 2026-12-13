"""Agente agro com a lei buscada antes (needs_law) e o /api/ask decidindo o needs_law.
Cliente e busca simulados: sem rede, sem banco."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

import src.agro_chat as agro_chat
import src.rag as rag


def _hit(title="Lei 12.651/2012", artigo="12", content="Reserva legal de 80% na Amazônia Legal."):
    return {"title": title, "content": content, "metadata": {"artigo": artigo}, "url": "https://lei",
            "score": 0.9}


def _text(content) -> str:
    """Texto da mensagem, seja string ou lista de blocos (o agro marca o cache em blocos)."""
    if isinstance(content, str):
        return content
    return "".join(b.get("text", "") for b in content if isinstance(b, dict))


def _user_text(call) -> str:
    """Texto da primeira mensagem do usuário enviada ao modelo (a lista é a mesma que o agro vai
    completando depois, então não dá para pegar a última)."""
    return _text(next(m for m in call["messages"] if m["role"] == "user")["content"])


class FakeClient:
    def __init__(self):
        self.calls = []
        self.messages = SimpleNamespace(create=self._create)

    def with_options(self, **_kw):
        return self

    def _create(self, **kw):
        self.calls.append(kw)
        return SimpleNamespace(content=[SimpleNamespace(type="text", text="Resposta [L1].")],
                               usage=SimpleNamespace(input_tokens=10, output_tokens=5,
                                                     cache_read_input_tokens=0, cache_creation_input_tokens=0),
                               stop_reason="end_turn")


@pytest.fixture
def client(monkeypatch):
    c = FakeClient()
    monkeypatch.setattr(rag, "get_client", lambda: c)
    return c


@pytest.fixture
def searches(monkeypatch):
    seen: list[tuple[str, int]] = []

    def fake_retrieve(query, k=6, **_kw):
        seen.append((query, k))
        return [_hit()]

    monkeypatch.setattr(rag, "retrieve", fake_retrieve)
    return seen


def test_com_needs_law_os_trechos_chegam_antes_e_viram_fontes(client, searches):
    res = agro_chat.ask_agro("Quais municípios do Pará desmataram mais do que a reserva legal permite?",
                             needs_law=True)
    assert searches == [("Quais municípios do Pará desmataram mais do que a reserva legal permite?", 6)]
    first_user = _user_text(client.calls[0])
    assert first_user.startswith("[Trechos de lei já buscados")
    assert "[L1] Lei 12.651/2012 (art. 12)" in first_user
    assert first_user.rstrip().endswith("Quais municípios do Pará desmataram mais do que a reserva legal permite?")
    assert [s["label"] for s in res["sources"]] == ["L1"]
    assert res["sources"][0]["title"] == "Lei 12.651/2012"


def test_sem_needs_law_nao_busca_antes(client, searches):
    agro_chat.ask_agro("Quais municípios do Pará têm mais desmatamento?")
    assert searches == []
    first_user = _user_text(client.calls[0])
    assert first_user and "Trechos de lei" not in first_user


def test_busca_de_lei_com_erro_nao_quebra_a_resposta(client, monkeypatch):
    def broken(*_a, **_kw):
        raise RuntimeError("banco fora do ar")

    monkeypatch.setattr(rag, "retrieve", broken)
    res = agro_chat.ask_agro("Quanto desmatou no Pará e qual a multa?", needs_law=True)
    assert res["answer"]
    assert res["sources"] == []
    failed = [c for c in res["tool_calls"] if c["name"] == "search_laws"]
    assert failed and failed[0]["ok"] is False and "banco fora do ar" in failed[0]["output"]


def test_continuacao_leva_a_pergunta_anterior_na_busca(client, searches):
    history = [{"question": "Quanto desmatou no Pará em 2023?", "answer": "Foram 3.000 km²."}]
    agro_chat.ask_agro("E qual a multa para isso?", history=history, needs_law=True)
    assert searches[0][0] == "Quanto desmatou no Pará em 2023? E qual a multa para isso?"


def test_search_laws_chamado_pelo_modelo_usa_rag_retrieve(monkeypatch, searches):
    usage = SimpleNamespace(input_tokens=10, output_tokens=5)
    calls = []

    def create(**kw):
        calls.append(kw)
        if len(calls) == 1:
            tool = SimpleNamespace(type="tool_use", name="search_laws", id="l1", input={"query": "multa APP"})
            return SimpleNamespace(content=[tool], usage=usage, stop_reason="tool_use")
        return SimpleNamespace(content=[SimpleNamespace(type="text", text="A multa é... [L1]")],
                               usage=usage, stop_reason="end_turn")

    c = SimpleNamespace(messages=SimpleNamespace(create=create))
    c.with_options = lambda **_kw: c
    monkeypatch.setattr(rag, "get_client", lambda: c)
    res = agro_chat.ask_agro("Qual a multa por desmatar APP?")
    assert searches == [("multa APP", 6)]
    assert [s["label"] for s in res["sources"]] == ["L1"]


# --- /api/ask decide o needs_law ------------------------------------------------------------------

def _post_agro(monkeypatch, body):
    from fastapi.testclient import TestClient

    import src.web as web

    seen = {}

    def fake_ask_agro(question, **kw):
        seen.update(kw)
        return {"answer": "ok", "sources": []}

    monkeypatch.setattr(agro_chat, "ask_agro", fake_ask_agro)
    monkeypatch.setattr(agro_chat, "direct_map_answer", lambda *_a, **_kw: None)
    monkeypatch.setattr(web, "OPENROUTER_API_KEY", "teste")
    monkeypatch.setenv("ASK_REPLAY", "off")  # não ler nem gravar em data/respostas_gravadas
    client = TestClient(web.app, base_url="http://127.0.0.1:8000")
    res = client.post("/api/ask", json={"mode": "agro", **body})
    assert res.status_code == 200, res.text
    return seen


def test_api_ask_repassa_needs_law_do_front_sem_chamar_o_roteador(monkeypatch):
    import src.ask_router as router

    def boom(*_a, **_kw):
        raise AssertionError("não deveria chamar o roteador")

    monkeypatch.setattr(router, "classify_needs", boom)
    seen = _post_agro(monkeypatch, {"question": "Pergunta única A sobre multa", "needs_law": True})
    assert seen["needs_law"] is True


def test_api_ask_sem_needs_law_pergunta_ao_roteador(monkeypatch):
    import src.ask_router as router

    asked = {}

    def fake_classify(question, previous=None):
        asked["args"] = (question, previous)
        return {"needs_law": True, "needs_data": True, "reason": ""}

    monkeypatch.setattr(router, "classify_needs", fake_classify)
    seen = _post_agro(monkeypatch, {
        "question": "E qual a multa? (pergunta única B)",
        "history": [{"question": "Quanto desmatou no Pará?", "answer": "3.000 km²"}],
    })
    assert asked["args"] == ("E qual a multa? (pergunta única B)", "Quanto desmatou no Pará?")
    assert seen["needs_law"] is True


def test_api_ask_com_roteador_fora_do_ar_segue_sem_lei(monkeypatch):
    # o conftest bloqueia o LLM do roteador: classify_needs devolve None
    seen = _post_agro(monkeypatch, {"question": "Pergunta única C sobre desmatamento"})
    assert seen["needs_law"] is False
