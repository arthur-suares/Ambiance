"""Memória do prompt do chat (cache_control) — cliente simulado: sem rede, sem custo."""
from types import SimpleNamespace

import src.agro_chat as agro_chat
import src.rag as rag


class FakeClient:
    def __init__(self, text="Resposta final."):
        self.calls = []
        self.messages = SimpleNamespace(create=self._create)
        self.text = text

    def with_options(self, **_kw):
        return self

    def _create(self, **kw):
        self.calls.append(kw)
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=self.text)],
                               usage=SimpleNamespace(input_tokens=10, output_tokens=5,
                                                     cache_read_input_tokens=0, cache_creation_input_tokens=0),
                               stop_reason="end_turn")


def test_system_prompt_vai_com_cache_control_efemero(monkeypatch):
    client = FakeClient()
    monkeypatch.setattr(rag, "get_client", lambda: client)
    agro_chat.ask_agro("Quais municípios do Pará têm mais desmatamento?")
    system = client.calls[0]["system"]
    assert system[0]["cache_control"] == {"type": "ephemeral"}
    # O prompt fixo vem primeiro; depois vem a instrução do modo (rápido/aprofundado), que também é fixa
    # por modo, então o cache continua valendo.
    assert system[0]["text"].startswith(agro_chat.SYSTEM_PROMPT)
