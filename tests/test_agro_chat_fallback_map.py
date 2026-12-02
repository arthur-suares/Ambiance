"""Mapa garantido quando a IA esquece de chamar set_map_view (sem LLM, sem custo)."""
from src.agro_chat import _fallback_map_spec


def test_pergunta_do_para_com_carne_e_rotas_gera_mapa():
    q = ("Mostre no mapa os 10 municípios do Pará com maior exposição ao desmatamento ligada à carne bovina "
         "em 2022 e as rotas de exportação dessa carne.")
    spec = _fallback_map_spec(q, ["1507300", "1500602"])
    assert spec["uf"] == "PA" and spec["metric"] == "trase_bovinos_exposicao_5a_ha" and spec["year"] == 2022
    assert spec["show_flows"] and spec["flow_product"] == "bovinos"
    assert spec["highlight_codes"] == ["1507300", "1500602"]


def test_mato_grosso_do_sul_nao_vira_mato_grosso_e_para_nao_e_parana():
    assert _fallback_map_spec("mapa da soja em Mato Grosso do Sul", [])["uf"] == "MS"
    assert _fallback_map_spec("mapa da produção de soja no Paraná", [])["uf"] == "PR"


def test_sem_pedido_de_mapa_e_sem_municipios_nao_inventa_mapa():
    assert _fallback_map_spec("O que diz a Lei da Mata Atlântica?", []) is None


def test_municipios_descobertos_bastam_para_o_mapa():
    spec = _fallback_map_spec("Quais municípios de Goiás mais desmataram em 2022?", ["5214606"])
    assert spec["uf"] == "GO" and spec["metric"] == "mapbiomas_desmatamento_ha" and spec["highlight_codes"]


def test_preposicao_para_nao_vira_estado_do_para():
    spec = _fallback_map_spec("Mostre no mapa a soja de Mato Grosso exportada para a China em 2022", [])
    assert spec["uf"] == "MT"
    assert _fallback_map_spec("mapa das exportações para a China", []) is None  # sem estado, indicador nem municípios
