"""Rotas (Trase) pedidas num ano que a base ainda não cobre: o mapa usa o último ano e avisa."""

import pytest

from src import agro_chat


@pytest.fixture(autouse=True)
def trase_until_2022(monkeypatch):
    monkeypatch.setattr(agro_chat, "latest_flow_year", lambda product: 2022)


def test_year_after_trase_uses_latest_and_warns():
    spec = {"year": 2025, "uf": "SC", "metric": "comex_soja_t", "show_flows": True, "flow_product": "soja"}
    note = agro_chat._adapt_flow_year(spec)
    assert spec["flow_year"] == 2022
    assert spec["year"] == 2025  # os municípios continuam no ano pedido
    assert note and "2022" in note and "2025" in note and "soja" in note


def test_year_covered_by_trase_changes_nothing():
    spec = {"year": 2021, "show_flows": True, "flow_product": "bovinos"}
    assert agro_chat._adapt_flow_year(spec) is None
    assert "flow_year" not in spec


def test_stale_flow_year_is_removed_when_year_is_covered():
    spec = {"year": 2020, "show_flows": True, "flow_year": 2022}
    assert agro_chat._adapt_flow_year(spec) is None
    assert "flow_year" not in spec


@pytest.mark.parametrize("spec", [None, {}, {"year": 2025}, {"show_flows": True}, {"show_flows": False, "year": 2025}])
def test_without_flows_or_year_nothing_to_adapt(spec):
    assert agro_chat._adapt_flow_year(spec) is None


def test_unknown_latest_year_keeps_spec(monkeypatch):
    monkeypatch.setattr(agro_chat, "latest_flow_year", lambda product: None)
    spec = {"year": 2025, "show_flows": True}
    assert agro_chat._adapt_flow_year(spec) is None
    assert "flow_year" not in spec


def test_follow_up_asking_for_arcs_turns_flows_on():
    spec = agro_chat._ensure_requested_flows(
        "agora me mostre isso com os arcos", {"year": 2025, "uf": "SC"},
        {"metric": "comex_soja_t", "year": 2025, "uf": "SC", "show_flows": True, "flow_product": "soja"},
    )
    # Os municípios continuam coloridos pelo indicador que estava na tela.
    assert spec == {"year": 2025, "uf": "SC", "metric": "comex_soja_t", "show_flows": True, "flow_product": "soja"}


def test_arcs_without_map_start_from_screen():
    spec = agro_chat._ensure_requested_flows(
        "mostre o fluxo", {}, {"metric": "ibge_bovinos_rebanho_cab", "year": 2023, "uf": "MT"},
    )
    assert spec == {"metric": "ibge_bovinos_rebanho_cab", "year": 2023, "uf": "MT",
                    "show_flows": True, "flow_product": "bovinos"}


def test_product_in_question_wins_over_screen():
    spec = agro_chat._ensure_requested_flows("rotas da carne", {}, {"flow_product": "soja"})
    assert spec["flow_product"] == "bovinos"


def test_question_without_flow_words_keeps_spec():
    spec = {"year": 2025, "uf": "SC"}
    assert agro_chat._ensure_requested_flows("e em 2024?", dict(spec), {"show_flows": True}) == spec
    assert agro_chat._ensure_requested_flows("rotacao de culturas", dict(spec), None) == spec
