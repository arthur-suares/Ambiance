import pytest

from src import agro_chat, slaughter_ranking


@pytest.mark.parametrize(("question", "expected"), [
    ("Ranking do abate bovino em 2025", (2025, 3)),
    ("Qual o ranking de abate bovino por UF?", (None, 10)),
    ("Me mostra o ranking de abate bovino por estado em 2024", (2024, 10)),
    ("Mostre o gráfico do abate bovino em 2010", (2010, 3)),
    ("Mostre no mapa o top 5 de produção de carne bovina no Brasil em 2025", (2025, 5)),
    ("Quais são os top 3 estados produtores de carne bovina do Brasil?", (None, 3)),
    ("Quais são os 3 estados que mais produziram carne bovina em 2025?", (2025, 3)),
    ("Quais são os maiores estados criadores de gado?", None),
    ("Ranking de abate bovino de 2024 a 2025", None),
    ("Ranking de abate bovino no Cerrado", None),
    ("Ranking de abate bovino e qualidade do ar em 2025", None),
])
def test_parse_ranking_preserves_scope(question, expected):
    assert slaughter_ranking.parse_slaughter_ranking(question) == expected


def test_ranking_reads_once_and_links_map_to_table(monkeypatch):
    calls = []

    def read_ranking(year, limit):
        calls.append((year, limit))
        return [{"ano": year, "uf": "MT", "estado": "Mato Grosso",
                 "carcacas_kg": 2006212882, "ufs_com_dados": 23}]

    monkeypatch.setattr(slaughter_ranking, "_read_ranking", read_ranking)
    monkeypatch.setattr("src.rag.get_client", lambda: pytest.fail("Ranking should use PostgreSQL"))
    result = agro_chat.ask_agro("Ranking de produção de carne bovina em 2025")
    assert calls == [(2025, 3)]
    assert result["llm_calls"] == 0
    assert "2.006.212,882 t" in result["answer"]
    table, = result["tables"]
    assert table["rows"] == [dict(posicao=1, uf="MT", estado="Mato Grosso", ano=2025, carcacas_t=2006212.882)]
    assert result["map_spec"]["year"] == table["rows"][0]["ano"]
    assert result["map_spec"]["state_ranking"]["evidence_label"] == table["label"]
    chart, = result["charts"]
    assert chart["chart_type"] == "horizontal_bar"
    assert chart["labels"] == ["Mato Grosso (MT)"]
    assert chart["series"][0]["values"] == [row["carcacas_t"] for row in table["rows"]]
    assert chart["unit"] == "t"
    assert [view["key"] for view in result["available_views"]] == ["charts", "map", "data"]


def test_missing_requested_year_does_not_fall_back_to_a_proxy(monkeypatch):
    monkeypatch.setattr(slaughter_ranking, "_read_ranking", lambda *_: [])
    result = agro_chat.ask_agro("Top 3 estados produtores de carne bovina em 2024")
    assert "2024" in result["answer"]
    assert result["map_spec"] is None
    assert result["tables"] == []
    assert result["charts"] == []
    assert agro_chat._fallback_map_spec("Mostre no mapa a produção de carne bovina", []) is None
