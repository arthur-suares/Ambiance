"""Chamadas de ferramenta "escritas" como texto (DSML do DeepSeek) nunca viram a resposta. Sem rede, sem custo."""
from types import SimpleNamespace

import src.agro_chat as agro_chat
import src.rag as rag
from src.agro_chat import _strip_leaked_tool_calls

VAZADO = """Agora vou detalhar a série dos 10 municípios e os países de destino.
<｜DSML｜ calls>
<｜DSML｜ invoke name="query_agro_sql">
<｜DSML｜ parameter name="sql" string="true">SELECT ano FROM gold.mv_territorio_municipal_ano</｜DSML｜ parameter>
</｜DSML｜ invoke>
</｜DSML｜ calls>"""


def test_so_intencao_mais_chamada_vazada_vira_vazio():
    assert _strip_leaked_tool_calls(VAZADO) == ""


def test_texto_bom_antes_da_chamada_vazada_e_mantido():
    bom = "## Resposta\n\nEm 2022, Feliz Natal liderou a exposição com 11,4 mil ha [D1]. " * 4
    out = _strip_leaked_tool_calls(bom + "\n<｜DSML｜ calls>\n<｜DSML｜ invoke name=\"x\">")
    assert out == bom.strip() and "DSML" not in out


def test_variante_com_barra_comum_tambem_e_removida():
    assert _strip_leaked_tool_calls("Vou consultar.\n<|DSML| calls><|DSML| invoke name=\"q\">") == ""


def test_texto_normal_nao_muda():
    txt = "Vou explicar: a Reserva Legal na Amazônia Legal é de 80% em área de floresta [L1]."
    assert _strip_leaked_tool_calls(txt) == txt


class FakeClient:
    def __init__(self, texts):
        self.texts = list(texts)
        self.messages = SimpleNamespace(create=self._create)

    def with_options(self, **_kw):
        return self

    def _create(self, **kw):
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=self.texts.pop(0))],
                               usage=SimpleNamespace(input_tokens=1, output_tokens=1,
                                                     cache_read_input_tokens=0, cache_creation_input_tokens=0),
                               stop_reason="end_turn")


def test_resposta_do_chat_nunca_mostra_o_codigo_vazado(monkeypatch):
    monkeypatch.setattr(rag, "get_client", lambda: FakeClient([VAZADO, VAZADO]))
    res = agro_chat.ask_agro("Como evoluiu a exposição ao desmatamento da soja em MT?")
    assert "DSML" not in res["answer"] and "query_agro_sql" not in res["answer"]
    assert res["answer"].strip()
