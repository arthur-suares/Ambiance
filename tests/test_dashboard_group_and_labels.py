"""Gráficos de um mesmo "group": só os que têm o tempo no eixo x dividem a faixa de anos."""
from __future__ import annotations

import pandas as pd

from src.dashboard.renderer import _build_line_figure, _plan_groups
from src.dashboard.schemas import DatasetResult, WidgetSpec


def _ds(df, did):
    return DatasetResult(did, "soy.duckdb", "Trase — Soja", "run_soy_sql", "SELECT 1", df)


def test_ranking_by_municipality_does_not_get_the_year_range():
    ranking = WidgetSpec(id="b", kind="bar", title="Ranking", dataset_id="D1", unit="ha",
                         source="Trase [D1]", x="municipio", y=["exposicao_ha"], group="g1")
    serie = WidgetSpec(id="l", kind="line", title="Série", dataset_id="D2", unit="t",
                       source="Trase [D2]", x="ano", y=["volume_t"], group="g1")
    by_id = {
        "D1": _ds(pd.DataFrame({"municipio": ["Feliz Natal", "Nobres"], "exposicao_ha": [11399.0, 1583.0]}), "D1"),
        "D2": _ds(pd.DataFrame({"ano": [2015, 2022], "volume_t": [4.07e6, 6.46e6]}), "D2"),
    }
    _ordered, ranges, _sections = _plan_groups([ranking, serie], by_id)
    assert ranges == {}  # um único gráfico com tempo no x não forma par


def test_single_short_series_writes_each_value_once():
    w = WidgetSpec(id="l", kind="line", title="Volume", dataset_id="D1", unit="t",
                   source="Trase [D1]", x="ano", y=["volume_t"])
    df = pd.DataFrame({"ano": [2020, 2021, 2022], "volume_t": [5.33e6, 5.18e6, 6.46e6]})
    fig = _build_line_figure(w, df)
    point_texts = [t for t in fig.data[0].text if t]
    end_labels = [a.text for a in fig.layout.annotations if a.text in point_texts]
    assert len(point_texts) == 3 and end_labels == []
