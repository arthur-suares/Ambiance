"""Consultas prontas da soja no schema trase do PostgreSQL.

soy_supply_chain é uma view sobre agro.fato_trase_fluxos (colunas já tipadas); soy_spatial_metrics,
soy_metric_catalog e soy_facilities são tabelas carregadas dos CSVs do Trase (src/trase_load.py).
"""

from __future__ import annotations

import pandas as pd

from src import result_meta as rm
from src.database import query_df, query_one, readonly_connection, soy_available


def _attach_metadata(df: pd.DataFrame, *, source: str, unit: str, period: str, filters: dict | None = None) -> pd.DataFrame:
    df.attrs["source"] = source
    df.attrs["unit"] = unit
    df.attrs["period"] = period
    df.attrs["filters"] = filters or {}
    return df


def is_available() -> bool:
    """True se o schema trase tem os fluxos da soja."""
    return soy_available()


def latest_year() -> int | None:
    """Ano mais recente da cadeia da soja com exposição ao desmatamento."""
    row = query_one(f"SELECT MAX(year) FROM {SUPPLY} WHERE {EXPOSURE_COL} > 0")
    return int(row[0]) if row and row[0] is not None else None


PG_TYPES = {"integer": "INTEGER", "bigint": "BIGINT", "double precision": "DOUBLE", "text": "VARCHAR",
            "boolean": "BOOLEAN", "date": "DATE"}


def schema_prompt() -> str:
    """Descrição das tabelas da soja para o prompt do agente (lida do próprio banco)."""
    from src.soy.catalog import load_manifest

    descriptions = {d.get("table_name"): d for d in load_manifest()}
    descriptions.update({
        "soy_spatial_metrics": {"description": "Indicadores territoriais da soja em formato longo: uma linha por "
                                "(metric, level, year, region). level = country, biome, state ou municipality; "
                                "para municípios, parent_region é a UF. Descreve a região inteira, não fluxos da cadeia."},
        "soy_metric_catalog": {"description": "Unidade e descrição de cada métrica de soy_spatial_metrics."},
        "soy_facilities": {"description": "Instalações de soja (armazéns e processadoras). category = STORAGE ou "
                           "PROCESSING; facility_type = LOCAL_SILO, AGGREGATOR ou HUB. Capacidades em t "
                           "(armazenagem) e t/dia (processamento). Nomes de algumas empresas são ocultados na fonte "
                           "(FACILITY NAME WITHHELD)."},
    })
    with readonly_connection() as con:
        columns = query_df(
            r"""SELECT table_name, column_name, data_type FROM information_schema.columns
                WHERE table_schema = current_schema() AND table_name LIKE 'soy\_%%'
                ORDER BY table_name, ordinal_position""", con=con)
        catalog = query_df("""
            SELECT c.metric, c.unit, c.description, c.additive,
                   string_agg(DISTINCT m.level, ', ' ORDER BY m.level) AS levels, MIN(m.year) AS y0, MAX(m.year) AS y1
            FROM soy_metric_catalog c JOIN soy_spatial_metrics m USING (metric)
            GROUP BY c.metric, c.unit, c.description, c.additive ORDER BY 1
        """, con=con)
    out = ["# Tabelas da soja no PostgreSQL (somente leitura; consulte com run_soy_sql)\n"]
    for table, cols in columns.groupby("table_name", sort=True):
        info = descriptions.get(table, {})
        period = info.get("period") or {}
        head = f"## {table}"
        if info.get("description"):
            head += f"\n{info['description']}"
        if period:
            head += f" Período: {period.get('start')}-{period.get('end')}."
        if info.get("unit"):
            head += f" Unidade: {info['unit']}."
        if info.get("granularity"):
            head += f" Granularidade: {info['granularity']}."
        out.append(head)
        out.extend(f"- {name}: {PG_TYPES.get(dtype, dtype.upper())}" for name, dtype in
                   cols[["column_name", "data_type"]].itertuples(index=False))
        out.append("")
    if not catalog.empty:
        out.append("## Catálogo de métricas da soja (soy_spatial_metrics.metric)")
        for metric, unit, desc, additive, levels, y0, y1 in catalog.itertuples(index=False):
            extra = "" if additive else " (não somar entre regiões)"
            out.append(f"- {metric} [{unit}], {y0}-{y1}, níveis: {levels}{extra}: {desc}")
        out.append("")
    return "\n".join(out)


SOY = "soja"
PERIOD = "2004-2022"
SUPPLY = "soy_supply_chain"
EXPOSURE_COL = "soy_deforestation_5_year_total_exposure"
GROSS_COL = "co2_gross_emissions_soy_deforestation_5_year_total_exposure"
VOLUME = "SUM(volume)"
EXPOSURE = f"SUM({EXPOSURE_COL})"

# Linhas que não são um exportador identificado: soja processada no Brasil e fluxos sem exportador conhecido.
NOT_AN_EXPORTER = ("PROCESSED DOMESTICALLY", "UNKNOWN", "UNKNOWN CUSTOMER")
UNKNOWN_ORIGIN = "UNKNOWN"
DOMESTIC_DESTINATION = "BRAZIL"
RANKING_ORDER = ("exposure_ha", "volume_tonnes")
UNITS = {
    "volume_tonnes": "t",
    "exposure_ha": "ha (exposição ao desmatamento, janela de 5 anos)",
    "gross_emissions_tco2e": "tCO2e (emissões brutas, janela de 5 anos)",
}


def _check_order(order_by: str) -> None:
    if order_by not in RANKING_ORDER:
        raise ValueError(f"order_by deve ser um de: {', '.join(RANKING_ORDER)}")


def _text_filters(pairs) -> tuple[list[str], list]:
    """Filtros de texto sem diferenciar acento nem caixa: [(coluna, valor)] -> (condições, parâmetros)."""
    where, params = [], []
    for col, val in pairs:
        if val:
            where.append(f"upper(strip_accents({col})) = upper(strip_accents(%s))")
            params.append(val)
    return where, params


def _share_note(con, where: list[str], params: list, excluded_sql: str, label: str) -> str:
    """Quanto as linhas excluídas representam do total (para o ranking declarar a sua cobertura)."""
    row = query_one(f"""
        SELECT {VOLUME} FILTER (WHERE {excluded_sql}), {VOLUME},
               {EXPOSURE} FILTER (WHERE {excluded_sql}), {EXPOSURE}
        FROM {SUPPLY} WHERE {' AND '.join(where)}
    """, params, con=con)
    ev, tv, ee, te = (float(x or 0) for x in row)
    if not ev and not ee:
        return f"{label}: nenhuma neste recorte"
    share = lambda part, total: f"{part / total:.0%}" if total else "n/d"
    num = lambda x: f"{x:,.0f}".replace(",", ".")
    return (f"{label} somam {num(ev)} t ({share(ev, tv)} do volume) e {num(ee)} ha ({share(ee, te)} da exposição) "
            "neste recorte: o resultado cobre só a parte identificada")


def top_municipalities(limit: int = 10, year: int | None = None, state: str | None = None, biome: str | None = None,
                       order_by: str = "exposure_ha", include_unknown: bool = False) -> pd.DataFrame:
    """Soja: municípios de produção ordenados por exposição ou volume em um ano (padrão: o mais recente).

    Por padrão exclui a origem não rastreada (UNKNOWN), que não é um município.
    """
    _check_order(order_by)
    year = year or latest_year()
    extra, params = _text_filters((("state", state), ("biome", biome)))
    base = ["year = %s", "municipality_of_production IS NOT NULL"] + extra
    params = [year] + params
    unknown = f"municipality_of_production = '{UNKNOWN_ORIGIN}'"
    where = base + ([] if include_unknown else [f"NOT ({unknown})"])
    with readonly_connection() as con:
        df = query_df(f"""
            SELECT year, municipality_of_production AS municipality,
                   COALESCE(state, '') AS state, COALESCE(biome, '') AS biome,
                   {VOLUME} AS volume_tonnes, {EXPOSURE} AS exposure_ha
            FROM {SUPPLY}
            WHERE {' AND '.join(where)}
            GROUP BY year, municipality_of_production, COALESCE(state, ''), COALESCE(biome, '')
            ORDER BY {order_by} DESC NULLS LAST
            LIMIT %s
        """, params + [int(limit)], con=con)
        notes = [rm.RANKING_NOTE, rm.WINDOW_5Y]
        if not include_unknown:
            notes.insert(1, _share_note(con, base, params, unknown, "linhas de origem não rastreada (UNKNOWN)"))
    filters = {"year": year, "state": state, "biome": biome}
    _attach_metadata(df, source=SUPPLY, unit="tonnes / hectares", period=PERIOD, filters=filters)
    return rm.attach(
        df, cadeia=SOY, escopo=rm.FLOWS, ano=year, agrupado_por="município de produção",
        ordenado_por=f"{order_by} (maior primeiro), {limit} primeiras linhas",
        filtros={"state": state, "biome": biome},
        excluidos=[] if include_unknown else ["município de origem não rastreado (UNKNOWN)"],
        unidades={k: UNITS[k] for k in ("volume_tonnes", "exposure_ha")}, notas=notes)


def top_exporters(limit: int = 10, year: int | None = None, by_group: bool = True, order_by: str = "exposure_ha",
                  include_unidentified: bool = False) -> pd.DataFrame:
    """Soja: grupos exportadores (ou empresas) ordenados por exposição ou volume em um ano (padrão: o mais recente).

    Por padrão exclui o que não é um exportador identificado: soja processada no Brasil
    (PROCESSED DOMESTICALLY) e fluxos sem exportador conhecido (UNKNOWN / UNKNOWN CUSTOMER).
    """
    _check_order(order_by)
    year = year or latest_year()
    key = "exporter_group" if by_group else "exporter"
    base, params = ["year = %s", f"{key} IS NOT NULL"], [year]
    names = ", ".join(f"'{n}'" for n in NOT_AN_EXPORTER)
    unidentified = f"{key} IN ({names})"
    where = base + ([] if include_unidentified else [f"NOT ({unidentified})"])
    with readonly_connection() as con:
        df = query_df(f"""
            SELECT year, {key}, {VOLUME} AS volume_tonnes, {EXPOSURE} AS exposure_ha
            FROM {SUPPLY}
            WHERE {' AND '.join(where)}
            GROUP BY year, {key}
            ORDER BY {order_by} DESC NULLS LAST
            LIMIT %s
        """, params + [int(limit)], con=con)
        notes = [rm.RANKING_NOTE, rm.WINDOW_5Y]
        if not include_unidentified:
            notes.insert(1, _share_note(con, base, params, unidentified,
                                        "soja processada no Brasil e fluxos sem exportador identificado"))
    _attach_metadata(df, source=SUPPLY, unit="tonnes / hectares", period=PERIOD, filters={"year": year})
    return rm.attach(
        df, cadeia=SOY, escopo=rm.FLOWS, ano=year,
        agrupado_por="grupo econômico exportador (exporter_group)" if by_group
        else "empresa exportadora (exporter; uma empresa pode pertencer a um grupo maior)",
        ordenado_por=f"{order_by} (maior primeiro), {limit} primeiras linhas",
        excluidos=[] if include_unidentified else [
            "PROCESSED DOMESTICALLY (soja processada no Brasil, não é exportador)",
            "UNKNOWN / UNKNOWN CUSTOMER (exportador não identificado)"],
        unidades={k: UNITS[k] for k in ("volume_tonnes", "exposure_ha")}, notas=notes)


def top_destinations(limit: int = 10, year: int | None = None, state: str | None = None,
                     include_domestic: bool = False) -> pd.DataFrame:
    """Soja: países de primeira importação por volume em um ano (padrão: o mais recente), sem o consumo interno."""
    year = year or latest_year()
    extra, params = _text_filters((("state", state),))
    where = ["year = %s", "country_of_first_import IS NOT NULL"] + extra
    if not include_domestic:
        where.append(f"country_of_first_import <> '{DOMESTIC_DESTINATION}'")
    df = query_df(f"""
        SELECT year, country_of_first_import AS destination,
               {VOLUME} AS volume_tonnes, {EXPOSURE} AS exposure_ha
        FROM {SUPPLY}
        WHERE {' AND '.join(where)}
        GROUP BY year, country_of_first_import
        ORDER BY volume_tonnes DESC NULLS LAST
        LIMIT %s
    """, [year] + params + [int(limit)])
    _attach_metadata(df, source=SUPPLY, unit="tonnes", period=PERIOD, filters={"year": year, "state": state})
    return rm.attach(
        df, cadeia=SOY, escopo=rm.FLOWS, ano=year, agrupado_por="país de primeira importação",
        ordenado_por=f"volume_tonnes (maior primeiro), {limit} primeiras linhas", filtros={"state": state},
        excluidos=[] if include_domestic else [f"consumo interno (destino {DOMESTIC_DESTINATION})"],
        unidades={k: UNITS[k] for k in ("volume_tonnes", "exposure_ha")}, notas=[rm.RANKING_NOTE, rm.WINDOW_5Y])


def yearly_trend(state: str | None = None, biome: str | None = None, exporter_group: str | None = None) -> pd.DataFrame:
    """Soja: série anual de volume, exposição e emissões brutas da cadeia, com filtros opcionais."""
    extra, params = _text_filters((("state", state), ("biome", biome), ("exporter_group", exporter_group)))
    df = query_df(f"""
        SELECT year, {VOLUME} AS volume_tonnes, {EXPOSURE} AS exposure_ha,
               SUM({GROSS_COL}) AS gross_emissions_tco2e
        FROM {SUPPLY}
        WHERE {' AND '.join(['year IS NOT NULL'] + extra)}
        GROUP BY year
        ORDER BY year
    """, params)
    _attach_metadata(df, source=SUPPLY, unit="tonnes / hectares / tCO2e", period=PERIOD, filters={})
    return rm.attach(
        df, cadeia=SOY, escopo=rm.FLOWS, agrupado_por="ano (uma linha por ano)", ordenado_por="ano",
        filtros={"state": state, "biome": biome, "exporter_group": exporter_group}, unidades=UNITS,
        notas=["inclui a origem não rastreada (UNKNOWN) e a soja processada no Brasil, salvo filtro", rm.WINDOW_5Y])


def exposure_by_municipality(limit: int = 10, year: int | None = None) -> pd.DataFrame:
    return top_municipalities(limit=limit, year=year)


def deforestation_by_biome(year: int | None = None) -> pd.DataFrame:
    """Soja: exposição ao desmatamento e volume por bioma em um ano (padrão: o mais recente)."""
    year = year or latest_year()
    df = query_df(f"""
        SELECT year, biome, {EXPOSURE} AS exposure_ha, {VOLUME} AS volume_tonnes
        FROM {SUPPLY}
        WHERE year = %s AND biome IS NOT NULL
        GROUP BY year, biome
        ORDER BY exposure_ha DESC NULLS LAST, volume_tonnes DESC NULLS LAST, biome
    """, [year])
    rm.add_position(df, "biome", "exposure_ha")
    _attach_metadata(df, source=SUPPLY, unit="hectares", period=PERIOD, filters={"year": year})
    return rm.attach(
        df, cadeia=SOY, escopo=rm.FLOWS, ano=year, agrupado_por="bioma de produção",
        ordenado_por="exposure_ha (maior primeiro), todos os biomas",
        unidades={k: UNITS[k] for k in ("exposure_ha", "volume_tonnes")},
        notas=["a linha UNKNOWN é a origem não rastreada: não é um bioma e não pode ser atribuída a nenhum deles",
               rm.POSITION_NOTE.format(col="exposure_ha"), rm.WINDOW_5Y])


# --- Métricas territoriais e instalações (tabelas carregadas por src/trase_load.py) ---

SPATIAL_LEVELS = ("country", "biome", "state", "municipality")
FACILITY_GROUPS = {"state": "state", "municipality": "municipality, state", "company": "company",
                   "category": "category", "facility_type": "facility_type"}
FACILITY_ORDER = ("facilities", "storage_capacity_t", "processing_capacity_t_day")


def spatial_metric_names() -> list[str]:
    from src.soy.territorial import SOY_METRICS
    return sorted(m for m, *_ in SOY_METRICS.values())


def territorial_metric(metric: str, level: str = "state", year: int | None = None,
                       region: str | None = None, parent_region: str | None = None,
                       limit: int = 10, ascending: bool = False) -> pd.DataFrame:
    """Indicador territorial da soja (soy_spatial_metrics): ranking de regiões ou valor de uma região."""
    if metric not in spatial_metric_names():
        raise ValueError(f"metric deve ser um de: {', '.join(spatial_metric_names())}")
    if level not in SPATIAL_LEVELS:
        raise ValueError(f"level deve ser um de: {', '.join(SPATIAL_LEVELS)}")
    where, params = ["metric = %s", "level = %s"], [metric, level]
    if year:
        where.append("year = %s")
        params.append(year)
    else:
        where.append("year = (SELECT MAX(year) FROM soy_spatial_metrics WHERE metric = %s AND level = %s "
                     "AND value IS NOT NULL)")
        params += [metric, level]
    if region:
        where.append("upper(strip_accents(region)) = upper(strip_accents(%s))")
        params.append(region)
    if parent_region:
        where.append("upper(strip_accents(parent_region)) = upper(strip_accents(%s))")
        params.append(parent_region)
    with readonly_connection() as con:
        df = query_df(f"""
            SELECT year, level, region, parent_region, metric, value, unit
            FROM soy_spatial_metrics
            WHERE {' AND '.join(where)}
            ORDER BY value {'ASC' if ascending else 'DESC'} NULLS LAST, region
            LIMIT %s
        """, params + [int(limit)], con=con)
        info = query_one("SELECT unit, description, additive FROM soy_metric_catalog WHERE metric = %s",
                         [metric], con=con) or ("", "", True)
    return rm.attach(
        df, cadeia=SOY, escopo=rm.TERRITORIAL, ano=int(df["year"].iloc[0]) if len(df) else year,
        agrupado_por=f"região (nível {level})",
        ordenado_por=f"value ({'menor' if ascending else 'maior'} primeiro), {limit} primeiras linhas",
        filtros={"metric": metric, "region": region, "parent_region": parent_region},
        unidades={"value": f"{info[0]} ({info[1]})"},
        notas=[] if info[2] else ["esta métrica não pode ser somada nem ter média simples entre regiões"])


def facilities_summary(group_by: str = "state", state: str | None = None, municipality: str | None = None,
                       category: str | None = None, company: str | None = None,
                       limit: int = 10, order_by: str = "storage_capacity_t") -> pd.DataFrame:
    """Instalações de soja (armazéns/processadoras) agregadas, com capacidade de armazenagem e processamento."""
    if group_by not in FACILITY_GROUPS:
        raise ValueError(f"group_by deve ser um de: {', '.join(FACILITY_GROUPS)}")
    if order_by not in FACILITY_ORDER:
        raise ValueError(f"order_by deve ser um de: {', '.join(FACILITY_ORDER)}")
    where, params = _text_filters((("state", state), ("municipality", municipality), ("category", category)))
    where = ["TRUE"] + where
    if company:
        where.append("company ILIKE %s")
        params.append(f"%{company}%")
    cols = FACILITY_GROUPS[group_by]
    df = query_df(f"""
        SELECT {cols},
               COUNT(*) AS facilities,
               COUNT(*) FILTER (WHERE category = 'PROCESSING') AS processing_facilities,
               COUNT(*) FILTER (WHERE processing_capacity_t_day > 0) AS facilities_with_processing_capacity,
               SUM(storage_capacity_t) AS storage_capacity_t,
               SUM(processing_capacity_t_day) AS processing_capacity_t_day
        FROM soy_facilities
        WHERE {' AND '.join(where)}
        GROUP BY {cols}
        ORDER BY {order_by} DESC NULLS LAST, {cols}
        LIMIT %s
    """, params + [int(limit)])
    return rm.attach(
        df, cadeia=SOY, escopo=rm.FACILITIES, agrupado_por=group_by,
        ordenado_por=f"{order_by} (maior primeiro), {limit} primeiras linhas",
        filtros={"state": state, "municipality": municipality, "category": category, "company": company},
        unidades={
            "facilities": "nº de instalações cadastradas (armazéns + processadoras)",
            "processing_facilities": "nº de instalações da categoria PROCESSING",
            "facilities_with_processing_capacity": "nº de instalações com capacidade de processamento informada (> 0)",
            "storage_capacity_t": "t (capacidade de armazenagem)",
            "processing_capacity_t_day": "t/dia (capacidade de processamento)"},
        notas=[rm.RANKING_NOTE,
               "as duas contagens de processamento podem diferir: há instalação PROCESSING sem capacidade informada",
               "cadastro sem ano de referência"])
