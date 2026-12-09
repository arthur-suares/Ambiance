"""Testes de contexto de seleção multi-territorial e agregação de resumo."""
from contextlib import contextmanager
from types import SimpleNamespace
import pytest

from src import agro_chat, agro_db
from src.agro_chat import _format_view_context, direct_map_answer
from src.report_builder import build_markdown_report


def test_format_view_context_includes_selected_territories():
    ctx = {
        "selected_territories": [
            {"kind": "municipality", "code": "5107925", "name": "Sorriso", "uf": "MT"},
            {"kind": "municipality", "code": "1500602", "name": "Altamira", "uf": "PA"},
            {"kind": "state", "code": "GO", "name": "Goiás", "uf": "GO"},
        ]
    }
    text = _format_view_context(ctx)
    assert "Sorriso/MT (IBGE 5107925)" in text
    assert "Altamira/PA (IBGE 1500602)" in text
    assert "Estado Goiás (UF GO)" in text
    assert "territórios_selecionados" in text


def test_direct_map_answer_reuses_single_selected_state_and_municipality():
    state_res = direct_map_answer(
        "Mostre o desmatamento em 2024",
        {"selected_territories": [{"kind": "state", "code": "MT", "name": "Mato Grosso", "uf": "MT"}]},
    )
    assert state_res is not None
    assert state_res["map_spec"]["uf"] == "MT"
    assert state_res["map_spec"]["year"] == 2024

    mun_res = direct_map_answer(
        "Mostre os focos de fogo nas últimas 24 horas",
        {"selected_territories": [{"kind": "municipality", "code": "5107925", "name": "Sorriso", "uf": "MT"}]},
    )
    assert mun_res is not None
    assert mun_res["map_spec"]["municipality_code"] == "5107925"
    assert mun_res["map_spec"]["uf"] == "MT"
    assert mun_res["map_spec"]["fire_hours"] == 24


def test_get_territories_summary_validation():
    with pytest.raises(ValueError, match="ao menos um"):
        agro_db.get_territories_summary()
    with pytest.raises(ValueError, match="Código IBGE inválido"):
        agro_db.get_territories_summary(codes=["123"])
    with pytest.raises(ValueError, match="Sigla de estado inválida"):
        agro_db.get_territories_summary(ufs=["MATO"])
    with pytest.raises(ValueError, match="intervalo de anos"):
        agro_db.get_territories_summary(ufs=["MT"], start_year=2025, end_year=2020)


def test_get_territories_summary_aggregates_mocked_db(monkeypatch):
    class FakeCursor:
        def __init__(self):
            self.step = 0

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def execute(self, sql, params=None):
            self.step += 1
            self.last_sql = sql

        def fetchall(self):
            if "FROM agro.dim_municipios" in self.last_sql and "GROUP BY uf" not in self.last_sql:
                return [{
                    "code": "5107925", "name": "Sorriso", "uf": "MT",
                    "uf_nome": "Mato Grosso", "regiao": "Centro-Oeste",
                    "bioma": "Cerrado", "area_km2": 9345.0,
                }]
            if "ORDER BY codigo_municipio_ibge, ano DESC" in self.last_sql:
                return [
                    {
                        "code": "5107925",
                        "ano": 2025,
                        "mapbiomas_desmatamento_ha": 410.5,
                        "mapbiomas_floresta_ha": 125000.0,
                        "mapbiomas_pastagem_ha": 84000.0,
                        "ibge_soja_producao_t": None,
                    },
                    {
                        "code": "5107925",
                        "ano": 2024,
                        "mapbiomas_desmatamento_ha": 390.0,
                        "mapbiomas_floresta_ha": 125400.0,
                        "mapbiomas_pastagem_ha": 83500.0,
                        "ibge_soja_producao_t": 2100000.0,
                    },
                ]
            if "GROUP BY uf" in self.last_sql and "dim_municipios" in self.last_sql:
                return [{
                    "uf": "PA", "uf_nome": "Pará", "regiao": "Norte",
                    "municipality_count": 144, "area_km2": 1245870.0, "bioma": "Amazônia",
                }]
            if "ORDER BY uf, ano DESC" in self.last_sql:
                return [
                    {"uf": "PA", "ano": 2025, "mapbiomas_desmatamento_ha": 185000.0},
                ]
            if "GROUP BY ano" in self.last_sql and "mv_territorio_municipal_ano" in self.last_sql:
                return [
                    {"ano": 2024, "mapbiomas_desmatamento_ha": 150000.0, "ibge_soja_producao_t": 2100000.0},
                    {"ano": 2025, "mapbiomas_desmatamento_ha": 185410.5, "ibge_soja_producao_t": None},
                ]
            if "fato_inpe_deter" in self.last_sql:
                return [{"ano": 2025, "alertas": 42, "area_km2": 12.34}]
            return []

    class FakeConn:
        def cursor(self):
            return FakeCursor()

    @contextmanager
    def fake_conn():
        yield FakeConn()

    monkeypatch.setattr(agro_db, "readonly_conn", fake_conn)
    res = agro_db.get_territories_summary(codes=["5107925"], ufs=["PA"], start_year=2020, end_year=2025)
    assert len(res["items"]) == 2
    sorriso = res["items"][0]
    assert sorriso["kind"] == "municipality"
    assert sorriso["metrics"]["mapbiomas_desmatamento_ha"] == 410.5
    assert sorriso["metrics"]["mapbiomas_floresta_ha"] == 125000.0
    assert sorriso["metrics"]["mapbiomas_pastagem_ha"] == 84000.0
    assert sorriso["metric_years"]["mapbiomas_desmatamento_ha"] == 2025
    assert sorriso["metrics"]["ibge_soja_producao_t"] == 2100000.0
    assert sorriso["metric_years"]["ibge_soja_producao_t"] == 2024
    para = res["items"][1]
    assert para["kind"] == "state"
    assert para["municipality_count"] == 144
    assert len(res["series"]) == 2
    assert res["deter_recent"][0]["alertas"] == 42


def test_direct_map_answer_supports_uso_da_terra_and_mapbiomas():
    res = direct_map_answer("Mostre o uso da terra no Pará em 2024")
    assert res is not None
    assert res["llm_calls"] == 0
    assert res["map_spec"]["mapbiomas_mode"] is True
    assert res["map_spec"]["uf"] == "PA"
    assert res["map_spec"]["mapbiomas_year"] == 2024

    res_mb = direct_map_answer("Quero ver o MapBiomas em MT em 2023")
    assert res_mb is not None
    assert res_mb["map_spec"]["mapbiomas_mode"] is True
    assert res_mb["map_spec"]["uf"] == "MT"
    assert res_mb["map_spec"]["mapbiomas_year"] == 2023


def test_build_markdown_report_contains_tables_and_charts():
    summary = {
        "scope_label": "Sorriso/MT e Altamira/PA",
        "start_year": 2022,
        "end_year": 2024,
        "items": [
            {
                "kind": "municipality",
                "code": "5107925",
                "name": "Sorriso",
                "uf": "MT",
                "bioma": "Cerrado",
                "metrics": {"mapbiomas_desmatamento_ha": 1200.5, "ibge_soja_producao_t": 2100000},
                "metric_years": {"mapbiomas_desmatamento_ha": 2024},
            },
            {
                "kind": "municipality",
                "code": "1500602",
                "name": "Altamira",
                "uf": "PA",
                "bioma": "Amazônia",
                "metrics": {"mapbiomas_desmatamento_ha": 48500.0, "ibge_soja_producao_t": 15000},
                "metric_years": {"mapbiomas_desmatamento_ha": 2024},
            },
        ],
        "series": [
            {"ano": 2022, "mapbiomas_desmatamento_ha": 52000.0, "ibge_soja_producao_t": 2000000},
            {"ano": 2023, "mapbiomas_desmatamento_ha": 50100.0, "ibge_soja_producao_t": 2050000},
            {"ano": 2024, "mapbiomas_desmatamento_ha": 49700.5, "ibge_soja_producao_t": 2115000},
        ],
        "deter_recent": [{"ano": 2024, "alertas": 312, "area_km2": 145.2}],
    }
    md = build_markdown_report(
        summary,
        focus_metric="mapbiomas_desmatamento_ha",
        title="Relatório Comparativo Test",
        executive_notes="Nota de teste.",
    )
    assert "# Relatório Comparativo Test" in md
    assert "## Comparativo por Território" in md
    assert "## Série Histórica Anual" in md
    assert "| Sorriso (MT) | Município |" in md
    assert "| Altamira (PA) | Município |" in md
    assert md.count("```chart") == 2
    assert "Nota de teste." in md


def test_ask_agro_generate_report_tool(monkeypatch):
    import src.rag as rag_mod

    fake_summary = {
        "scope_label": "Altamira/PA",
        "start_year": 2020,
        "end_year": 2025,
        "items": [
            {
                "kind": "municipality",
                "code": "1500602",
                "name": "Altamira",
                "uf": "PA",
                "bioma": "Amazônia",
                "metrics": {"mapbiomas_desmatamento_ha": 32100.0},
                "metric_years": {"mapbiomas_desmatamento_ha": 2025},
            }
        ],
        "series": [
            {"ano": 2024, "mapbiomas_desmatamento_ha": 35000.0},
            {"ano": 2025, "mapbiomas_desmatamento_ha": 32100.0},
        ],
        "deter_recent": [],
    }
    monkeypatch.setattr(agro_chat, "get_territories_summary", lambda **kwargs: fake_summary)

    calls = {"n": 0}

    class _FakeMessages:
        def create(self, **kwargs):
            calls["n"] += 1
            usage = SimpleNamespace(
                input_tokens=10,
                output_tokens=5,
                cache_read_input_tokens=0,
                cache_creation_input_tokens=0,
            )
            if calls["n"] == 1:
                return SimpleNamespace(
                    content=[
                        SimpleNamespace(
                            type="tool_use",
                            name="generate_report",
                            id="rep-1",
                            input={
                                "codes": ["1500602"],
                                "focus_metric": "mapbiomas_desmatamento_ha",
                                "title": "Relatório Altamira 2020-2025",
                            },
                        )
                    ],
                    usage=usage,
                    stop_reason="tool_use",
                )
            return SimpleNamespace(
                content=[SimpleNamespace(type="text", text="Relatório gerado com sucesso [R1].")],
                usage=usage,
                stop_reason="end_turn",
            )

    monkeypatch.setattr(rag_mod, "get_client", lambda: SimpleNamespace(messages=_FakeMessages()))

    res = agro_chat.ask_agro("Gere um relatório de desmatamento de Altamira de 2020 a 2025")
    assert res["report"] is not None
    assert res["report"]["title"] == "Relatório Altamira 2020-2025"
    assert "# Relatório Altamira 2020-2025" in res["report"]["markdown"]
    assert "```chart" in res["report"]["markdown"]
    assert any(tc["name"] == "generate_report" for tc in res["tool_calls"])
    assert any(v["key"] == "report" for v in res["available_views"])


def test_requested_plugins_context_and_direct_map_bypass():
    ctx_text = _format_view_context({"requested_plugins": ["relatorio", "leis"]})
    assert "generate_report" in ctx_text
    assert "search_laws" in ctx_text
    assert "ferramentas_solicitadas_pelo_usuario" in ctx_text

    bypass = direct_map_answer(
        "Mostre o desmatamento no Pará em 2024",
        {"requested_plugins": ["relatorio"]},
    )
    assert bypass is None

    allow_map = direct_map_answer(
        "Mostre o desmatamento no Pará em 2024",
        {"requested_plugins": ["mapa"]},
    )
    assert allow_map is not None
    assert allow_map["map_spec"]["uf"] == "PA"


def test_ask_agro_thinking_toggle(monkeypatch):
    import src.rag as rag_mod

    recorded_kwargs: list[dict] = []
    calls = {"n": 0}

    monkeypatch.setattr(
        agro_chat,
        "run_readonly_sql",
        lambda sql, max_rows=100: (["municipio", "soja_t"], [{"municipio": "Sorriso", "soja_t": 2100000}]),
    )

    class _FakeMessages:
        def create(self, **kwargs):
            recorded_kwargs.append(kwargs)
            calls["n"] += 1
            usage = SimpleNamespace(
                input_tokens=10,
                output_tokens=5,
                cache_read_input_tokens=0,
                cache_creation_input_tokens=0,
            )
            if kwargs.get("thinking", {}).get("type") == "disabled":
                return SimpleNamespace(
                    content=[SimpleNamespace(type="text", text="Resposta rápida sobre Sorriso.")],
                    usage=usage,
                    stop_reason="end_turn",
                )
            if calls["n"] == 2:
                return SimpleNamespace(
                    content=[
                        SimpleNamespace(
                            type="thinking",
                            thinking="Verificando a série de produção de soja em Sorriso/MT.",
                        ),
                        SimpleNamespace(
                            type="tool_use",
                            name="query_agro_sql",
                            id="sql-1",
                            input={
                                "purpose": "Produção de soja em Sorriso",
                                "sql": "SELECT municipio, soja_t FROM agro WHERE code = '5107925'",
                            },
                        ),
                    ],
                    usage=usage,
                    stop_reason="tool_use",
                )
            return SimpleNamespace(
                content=[SimpleNamespace(type="text", text="Análise aprofundada sobre Sorriso [D1].")],
                usage=usage,
                stop_reason="end_turn",
            )

    monkeypatch.setattr(rag_mod, "get_client", lambda: SimpleNamespace(messages=_FakeMessages()))

    off_res = agro_chat.ask_agro("Qual a soja em Sorriso?", thinking=False)
    assert off_res["thinking"] is False
    assert off_res["thinking_steps"] == []
    assert recorded_kwargs[0]["thinking"] == {"type": "disabled"}
    assert recorded_kwargs[0]["max_tokens"] <= 1024

    on_res = agro_chat.ask_agro("Qual a soja em Sorriso?", thinking=True)
    assert on_res["thinking"] is True
    assert len(on_res["thinking_steps"]) >= 3
    assert "thinking" not in recorded_kwargs[1]
    assert recorded_kwargs[1]["max_tokens"] >= 2048
    sql_steps = [s for s in on_res["thinking_steps"] if s["icon"] == "database"]
    assert len(sql_steps) == 1
    assert "SELECT municipio" in sql_steps[0]["items"][0]["code"]
    reasoning_steps = [s for s in on_res["thinking_steps"] if s["icon"] == "lightbulb"]
    assert any("Sorriso/MT" in it["text"] for it in reasoning_steps[0]["items"])
