"""O agro precisa receber a conversa anterior no formato que o front manda ({question, answer})."""
from __future__ import annotations

from types import SimpleNamespace

from src import agro_chat


def test_historico_do_front_vira_mensagens():
    history = [
        {"question": "Quanto desmatou no MT em 2025?", "answer": "Foram 1.200 km²."},
        {"question": "E no Pará?", "answer": "Foram 3.000 km²."},
    ]
    assert agro_chat._sanitize_history(history) == [
        {"role": "user", "content": "Quanto desmatou no MT em 2025?"},
        {"role": "assistant", "content": "Foram 1.200 km²."},
        {"role": "user", "content": "E no Pará?"},
        {"role": "assistant", "content": "Foram 3.000 km²."},
    ]


def test_formato_role_content_continua_aceito():
    history = [{"role": "user", "content": "Oi"}, {"role": "assistant", "content": "Olá"}]
    assert agro_chat._sanitize_history(history) == history


def test_troca_sem_resposta_e_descartada():
    history = [
        {"question": "Quanto desmatou no MT?", "answer": "Foram 1.200 km²."},
        {"question": "Pergunta que falhou", "answer": ""},
    ]
    assert agro_chat._sanitize_history(history) == [
        {"role": "user", "content": "Quanto desmatou no MT?"},
        {"role": "assistant", "content": "Foram 1.200 km²."},
    ]


def test_limite_das_ultimas_trocas():
    history = [{"question": f"P{i}", "answer": f"R{i}"} for i in range(10)]
    msgs = agro_chat._sanitize_history(history)
    assert len(msgs) == 6
    assert msgs[0] == {"role": "user", "content": "P7"}


def test_ask_agro_envia_a_conversa_ao_modelo(monkeypatch):
    calls = []

    def fake_create(**kwargs):
        calls.append([dict(m) for m in kwargs["messages"]])
        return SimpleNamespace(
            content=[SimpleNamespace(type="text", text="A conclusão foi: 1.200 km² no MT.")],
            stop_reason="end_turn",
            usage=None,
        )

    client = SimpleNamespace(messages=SimpleNamespace(create=fake_create))
    monkeypatch.setattr(agro_chat, "get_client", lambda: client, raising=False)
    import src.rag as rag

    monkeypatch.setattr(rag, "get_client", lambda: client)
    agro_chat.ask_agro(
        "Consegue repetir a conclusão?",
        history=[{"question": "Quanto desmatou no MT em 2025?", "answer": "Conclusão: 1.200 km²."}],
    )
    first = calls[0]
    assert first[0] == {"role": "user", "content": "Quanto desmatou no MT em 2025?"}
    assert first[1] == {"role": "assistant", "content": "Conclusão: 1.200 km²."}
