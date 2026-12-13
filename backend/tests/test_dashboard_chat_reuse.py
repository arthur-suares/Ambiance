"""Painel completo reaproveitando as tabelas que o chat já consultou (sem planejar nem consultar de novo)."""
from src.dashboard.chat_context import chat_tables_as_datasets
from src.dashboard.orchestrator import _reusable_chat_datasets


def _tabela(label, columns, rows, **extra):
    return {"label": label, "purpose": f"Tabela {label}", "columns": columns, "rows": rows, **extra}


def test_so_tabelas_de_consulta_com_numeros_viram_dataset():
    ctx = {"tables": [
        _tabela("D1", ["municipio", "volume"], [{"municipio": "A", "volume": 10.0}, {"municipio": "B", "volume": 5.0}]),
        _tabela("T1", ["periodo", "valor"], [{"periodo": "2020", "valor": 1.5}], source="MapBiomas"),
        _tabela("M1", ["item", "valor"], [{"item": "x", "valor": 1}]),          # escrita pelo LLM
        _tabela("D2", ["municipio"], [{"municipio": "A"}]),                      # sem número
        _tabela("D3", ["municipio", "volume"], []),                              # sem linhas
        _tabela("D1", ["municipio", "volume"], [{"municipio": "C", "volume": 1.0}]),  # rótulo repetido
    ]}
    datasets = chat_tables_as_datasets(ctx)
    assert [d.dataset_id for d in datasets] == ["D1", "T1"]
    assert list(datasets[0].df["volume"]) == [10.0, 5.0]
    assert datasets[1].source_label == "MapBiomas"
    assert datasets[0].tool_name == "chat_context_table"


def test_contexto_sem_tabelas_nao_reaproveita():
    assert chat_tables_as_datasets(None) == []
    assert chat_tables_as_datasets({"selected_territories": [{"code": "1500107"}]}) == []
    assert _reusable_chat_datasets("Maiores municípios do Pará", None) == []


def test_dimensao_pedida_ausente_consulta_de_novo():
    ctx = {"tables": [_tabela("D1", ["exporter_group", "volume"], [{"exporter_group": "JBS", "volume": 10.0}])]}
    # Pediu por município, o chat só trouxe por empresa: os dados não servem.
    assert _reusable_chat_datasets("Maiores municípios do Pará", ctx) == []
    # Pediu por empresa: servem.
    assert [d.dataset_id for d in _reusable_chat_datasets("Maiores empresas do Pará", ctx)] == ["D1"]


def test_fonte_da_tabela_do_chat_vem_do_sql_e_nao_e_sempre_trase():
    from src.agro_chat import sql_source_label
    assert sql_source_label("SELECT bioma, count(*) FROM agro.fato_inpe_deter WHERE ano = 2025 GROUP BY 1") \
        == "INPE TerraBrasilis DETER"
    assert sql_source_label("SELECT municipio, mapbiomas_desmatamento_ha, trase_soja_volume_t "
                            "FROM gold.mv_territorio_municipal_ano") == "MapBiomas Coleção 11 · Trase"
    assert sql_source_label("SELECT municipio FROM agro.dim_municipios") == ""
    sem_fonte = chat_tables_as_datasets({"tables": [_tabela("D1", ["bioma", "alertas"], [{"bioma": "A", "alertas": 3}])]})
    assert "Trase" not in sem_fonte[0].source_label


def test_cabecalho_do_painel_mostra_as_fontes_dos_dados():
    from src.dashboard.renderer import _header_source
    ds = chat_tables_as_datasets({"tables": [
        _tabela("D1", ["bioma", "alertas"], [{"bioma": "A", "alertas": 3}], source="INPE TerraBrasilis DETER"),
        _tabela("D2", ["uf", "volume"], [{"uf": "MT", "volume": 1.0}], source="Trase — Cadeia da soja (PostgreSQL)"),
    ]})
    assert _header_source(ds) == "INPE TerraBrasilis DETER · Trase"
    assert _header_source([]) == "Trase"