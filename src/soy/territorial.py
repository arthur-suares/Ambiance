"""Leitura dos CSVs do Trase que viram tabelas no schema trase (indicadores territoriais e instalações).

Funções puras (arquivo -> DataFrame), sem banco: src/trase_load.py grava o resultado no PostgreSQL.

- read_spatial_metrics: todos os arquivos spatial-metrics-brazil-<cadeia>-<métrica>_<nível>.csv numa
  tabela longa (metric, level, year, region, parent_region, value, unit). Arquivo novo com esse
  padrão entra sozinho; "NaN" e vazio viram nulo.
- read_soy_facilities: armazéns e processadoras de soja (Brazil_soy_facilities_map_*).
- read_beef_facilities: mapa logístico da carne bovina (*br_beef_logistics_map*).
"""

from __future__ import annotations

import re
from pathlib import Path

import pandas as pd

from src.config import TRASE_DATA_ROOT

SPATIAL_PREFIX = "spatial-metrics-brazil-soy-"
LEVELS = ("country", "biome", "state", "municipality")
SPATIAL_BASE_COLUMNS = {
    "year", "country", "country_iso2", "region", "region_trase_id",
    "parent_region", "parent_region_trase_id",
}
SPATIAL_COLUMNS = ["metric", "level", "year", "region", "region_trase_id", "parent_region",
                   "parent_region_trase_id", "value", "unit"]
FACILITIES_PATTERN = "*soy_facilities_map*"
BEEF_FACILITIES_PATTERN = "*br_beef_logistics_map*"

# slug do arquivo -> (nome da métrica, unidade, descrição, somável entre regiões?)
SOY_METRICS = {
    "soy_area": ("soy_area_ha", "ha", "Área plantada de soja.", True),
    "soy_tn": ("soy_production_t", "t", "Produção de soja.", True),
    "soy_yield": ("soy_yield_t_per_ha", "t/ha", "Produtividade da soja.", False),
    "soy_deforestation_5_year_total": (
        "soy_deforestation_5y_ha", "ha",
        "Desmatamento associado à soja na janela de 5 anos (não somar entre anos).", True),
    "co2_gross_emissions_soy_deforestation_5_year_total": (
        "soy_deforestation_gross_emissions_5y_tco2e", "tCO2e",
        "Emissões brutas do desmatamento associado à soja, janela de 5 anos (não somar entre anos).", True),
    "rtrs_tn": ("rtrs_certified_t", "t", "Soja certificada pela Round Table on Responsible Soy (RTRS).", True),
    "zdc_traded_brazil_soy_perc": (
        "zdc_exported_pct", "%",
        "Percentual da soja exportada por empresas com compromisso de desmatamento zero (ZDC).", False),
}


def _search_dirs(data_root: Path | str | None) -> list[Path]:
    root = Path(data_root) if data_root is not None else TRASE_DATA_ROOT
    return [d for d in (root, root / "raw", root / "processed", root / "processed" / "soy") if d.is_dir()]


def find_files(data_root, pattern: str) -> list[Path]:
    """Arquivos .csv/.parquet que casam com o padrão, sem cópias "arquivo (1).csv"."""
    found: dict[str, Path] = {}
    for d in _search_dirs(data_root):
        for f in sorted(d.glob(pattern)):
            if f.suffix.lower() not in {".csv", ".parquet", ".pq"}:
                continue
            key = re.sub(r" \(\d+\)$", "", f.stem)
            # prefere o arquivo sem "(1)" e o Parquet ao CSV
            if key not in found or " (" in found[key].stem or f.suffix.lower() != ".csv":
                found[key] = f
    return sorted(found.values())


def read_text_table(path: Path) -> pd.DataFrame:
    """Lê CSV ou Parquet com todas as colunas como texto; vazio vira None (como o leitor de CSV do DuckDB)."""
    if path.suffix.lower() in {".parquet", ".pq"}:
        df = pd.read_parquet(path)
        return df.astype(object).where(df.notna(), None).map(lambda v: v if v is None else str(v))
    df = pd.read_csv(path, dtype=str, keep_default_na=False)
    return df.where(df != "", None)


def _number(series: pd.Series) -> pd.Series:
    """Texto -> float; "NaN", vazio ou texto inválido viram nulo."""
    return pd.to_numeric(series, errors="coerce").astype("float64")


def _integer(series: pd.Series) -> pd.Series:
    return pd.to_numeric(series, errors="coerce").astype("Int64")


def read_spatial_metrics(data_root=None, prefix: str = SPATIAL_PREFIX,
                         catalog: dict | None = None) -> tuple[pd.DataFrame, list[str], list[str]]:
    """Junta os arquivos de indicadores territoriais. Devolve (tabela longa, arquivos usados, avisos)."""
    catalog = SOY_METRICS if catalog is None else catalog
    warnings, parts, used = [], [], []
    for f in find_files(data_root, f"{prefix}*"):
        stem = re.sub(r" \(\d+\)$", "", f.stem).removeprefix(prefix)
        slug, _, level = stem.rpartition("_")
        if level not in LEVELS:
            warnings.append(f"{f.name}: nível '{level}' desconhecido, ignorado.")
            continue
        if slug not in catalog:
            warnings.append(f"{f.name}: métrica '{slug}' fora do catálogo (unidade desconhecida).")
        metric, unit = catalog.get(slug, (slug, "?", "", False))[:2]
        raw = read_text_table(f)
        value_cols = [c for c in raw.columns if c not in SPATIAL_BASE_COLUMNS]
        if len(value_cols) != 1 or not SPATIAL_BASE_COLUMNS - {"country_iso2"} <= set(raw.columns):
            warnings.append(f"{f.name}: formato inesperado ({list(raw.columns)}); ignorado.")
            continue
        parts.append(pd.DataFrame({
            "metric": metric, "level": level, "year": _integer(raw["year"]),
            "region": raw["region"], "region_trase_id": raw["region_trase_id"],
            "parent_region": raw["parent_region"], "parent_region_trase_id": raw["parent_region_trase_id"],
            "value": _number(raw[value_cols[0]]), "unit": unit,
        }))
        used.append(f.name)
    table = pd.concat(parts, ignore_index=True) if parts else pd.DataFrame(columns=SPATIAL_COLUMNS)
    return table[SPATIAL_COLUMNS], used, warnings


def metric_catalog_rows(catalog: dict) -> pd.DataFrame:
    return pd.DataFrame([(m, u, d, a, slug) for slug, (m, u, d, a) in catalog.items()],
                        columns=["metric", "unit", "description", "additive", "source_slug"])


def read_soy_facilities(data_root=None) -> tuple[pd.DataFrame | None, str | None]:
    """Instalações de soja. Devolve (tabela, nome do arquivo) ou (None, None) se não houver arquivo."""
    files = find_files(data_root, FACILITIES_PATTERN)
    if not files:
        return None, None
    path = files[-1]  # o mais recente em ordem alfabética, se houver mais de uma versão
    raw = read_text_table(path)
    out = pd.DataFrame({
        "facility_id": raw["facility_id"], "trase_id": raw["trase_id"], "cnpj": raw["cnpj"],
        "company_name": raw["company_name"],
        # a fonte numera cada instalação no nome ("BUNGE ALIMENTOS S/A (78)"); company tira o número
        "company": raw["company_name"].str.replace(r"\s*\(\d+\)\s*$", "", regex=True).str.strip(),
        "category": raw["category"],                 # STORAGE / PROCESSING
        "facility_type": raw["facility_type"],       # LOCAL_SILO / AGGREGATOR / HUB
        "cnae": raw["cnae"], "cnae_name": raw["cnae_name"],
        "start_activity_date": pd.to_datetime(raw["start_activity_date"], errors="coerce", format="%Y-%m-%d").dt.date,
        "state": raw["state_name"], "municipality": raw["municipality"],
        "municipality_ibge_code": _integer(raw["municipality_ibge_code"]),
        "latitude": _number(raw["latitude"]), "longitude": _number(raw["longitude"]),
        "storage_capacity_t": _number(raw["storage_capacity_tn"]),
        "processing_capacity_t_day": _number(raw["processing_capacity_tonnes_day"]),
        "full_address": raw["full_address"], "source": raw["source"],
    })
    out["start_activity_date"] = out["start_activity_date"].astype(object).where(out["start_activity_date"].notna(), None)
    return out, path.name


def read_beef_facilities(data_root=None) -> tuple[pd.DataFrame | None, str | None]:
    """Mapa logístico da carne bovina (frigoríficos e outros estabelecimentos com inspeção)."""
    files = find_files(data_root, BEEF_FACILITIES_PATTERN)
    if not files:
        return None, None
    path = files[-1]
    raw = read_text_table(path)
    out = pd.DataFrame({
        "unique_id": raw["unique_id"], "facility_id": raw["facility_id"], "company": raw["company"],
        "cnpj": raw["cnpj"], "commodity": raw["commodity"],
        "type": raw["type_english"], "type_detailed": raw["type_detailed_english"],
        "type_pt": raw["type_portuguese"], "type_detailed_pt": raw["type_detailed_portuguese"],
        "inspection_level": raw["inspection_level"], "inspection_num": _integer(raw["inspection_num"]),
        "status": raw["status"], "state": raw["state"], "municipality": raw["municipality"],
        "lat": _number(raw["lat"]), "long": _number(raw["long"]),
        "capacity_value": _number(raw["capacity_value_num"]), "capacity_unit": raw["capacity_units_english"],
        "approved_export_countries": raw["approved_export_countries"], "source": raw["source"],
    })
    return out, path.name
