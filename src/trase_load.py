"""Carga do schema trase no PostgreSQL (python -m src.cli build-db).

1. Aplica sql/trase_schema.sql: views dos fluxos sobre agro.fato_trase_fluxos e as tabelas vazias.
2. Carrega dos CSVs do Trase o que não existe no schema agro: indicadores territoriais (carne e soja),
   catálogos de métricas e mapas de instalações.
3. Recria a view larga spatial_metrics_wide e o índice de nomes (entity_index).

Tudo numa transação: se algo falhar, o schema anterior continua valendo.
"""

from __future__ import annotations

import time

import pandas as pd
from psycopg import sql as pgsql

from src.config import PROJECT_ROOT, TRASE_DATA_ROOT
from src.data_dictionary import METRICS
from src.database import connect_admin
from src.soy import territorial as t

SCHEMA_SQL = PROJECT_ROOT / "sql" / "trase_schema.sql"
BEEF_SPATIAL_PREFIX = "spatial-metrics-brazil-beef-"
SCHEMA = "trase"

# (tipo, coluna do valor, coluna de contexto, origem) -> entity_index
ENTITY_SOURCES = [
    ("municipality", "municipality_of_production", "state_of_production", "supply_chain"),
    ("municipality", "region", "parent_region", "spatial_metrics WHERE level = 'municipality'"),
    ("state", "state_of_production", "NULL", "supply_chain"),
    ("biome", "biome", "NULL", "supply_chain"),
    ("exporter", "exporter", "exporter_group", "supply_chain"),
    ("exporter_group", "exporter_group", "NULL", "supply_chain"),
    ("importer", "importer", "importer_group", "supply_chain"),
    ("importer_group", "importer_group", "NULL", "supply_chain"),
    ("country_of_destination", "country_of_destination", "economic_bloc", "supply_chain"),
    ("economic_bloc", "economic_bloc", "NULL", "supply_chain"),
    ("port_of_export", "port_of_export", "NULL", "supply_chain"),
    ("logistics_hub", "logistics_hub", "state_of_production", "supply_chain"),
    ("company", "company", "state", "facilities"),
]


def _copy(cur, table: str, df: pd.DataFrame) -> int:
    """Substitui o conteúdo de trase.<table> pelas linhas do DataFrame (COPY)."""
    cur.execute(pgsql.SQL("TRUNCATE {}.{}").format(pgsql.Identifier(SCHEMA), pgsql.Identifier(table)))
    if df is None or df.empty:
        return 0
    rows = df.astype(object).where(df.notna(), None)
    stmt = pgsql.SQL("COPY {}.{} ({}) FROM STDIN").format(
        pgsql.Identifier(SCHEMA), pgsql.Identifier(table), pgsql.SQL(", ").join(map(pgsql.Identifier, df.columns)))
    with cur.copy(stmt) as copy:
        for row in rows.itertuples(index=False, name=None):
            copy.write_row(row)
    return len(df)


def _spatial_wide_view(cur) -> None:
    cur.execute("SELECT DISTINCT metric FROM trase.spatial_metrics ORDER BY 1")
    metrics = [r[0] for r in cur.fetchall()]
    keys = "level, year, region, region_trase_id, parent_region, parent_region_trase_id"
    pivots = [pgsql.SQL("MAX(value) FILTER (WHERE metric = {}) AS {}").format(pgsql.Literal(m), pgsql.Identifier(m))
              for m in metrics]
    cur.execute("DROP VIEW IF EXISTS trase.spatial_metrics_wide")
    cur.execute(pgsql.SQL("CREATE VIEW trase.spatial_metrics_wide AS SELECT {keys}{sep}{pivots} "
                          "FROM trase.spatial_metrics GROUP BY {keys}").format(
        keys=pgsql.SQL(keys), sep=pgsql.SQL(", " if pivots else ""), pivots=pgsql.SQL(", ").join(pivots)))


def _entity_index(cur) -> int:
    parts = [f"SELECT DISTINCT '{kind}' AS kind, {col} AS value, CAST({ctx} AS text) AS context FROM trase.{src}"
             for kind, col, ctx, src in ENTITY_SOURCES]
    cur.execute("TRUNCATE trase.entity_index")
    cur.execute(f"""
        INSERT INTO trase.entity_index (kind, value, context, norm)
        SELECT DISTINCT kind, value, context, upper(trase.strip_accents(trim(value)))
        FROM ({' UNION ALL '.join(parts)}) s
        WHERE value IS NOT NULL
    """)
    return cur.rowcount


def build_trase_schema(data_root=None, verbose: bool = True) -> dict:
    root = data_root or TRASE_DATA_ROOT
    started = time.perf_counter()
    warnings: list[str] = []

    beef_spatial, beef_files, w = t.read_spatial_metrics(root, BEEF_SPATIAL_PREFIX, METRICS)
    warnings += w
    soy_spatial, soy_files, w = t.read_spatial_metrics(root, t.SPATIAL_PREFIX, t.SOY_METRICS)
    warnings += w
    beef_fac, beef_fac_file = t.read_beef_facilities(root)
    soy_fac, soy_fac_file = t.read_soy_facilities(root)
    for label, files in (("indicadores territoriais da carne bovina", beef_files),
                         ("indicadores territoriais da soja", soy_files),
                         ("mapa de instalações da carne bovina", beef_fac_file),
                         ("mapa de instalações da soja", soy_fac_file)):
        if not files:
            warnings.append(f"Nenhum arquivo de {label} em {root}.")

    with connect_admin() as con, con.cursor() as cur:
        cur.execute(SCHEMA_SQL.read_text(encoding="utf-8"))
        cur.execute("SELECT COUNT(*) FILTER (WHERE produto = 'bovinos'), COUNT(*) FILTER (WHERE produto = 'soja') "
                    "FROM agro.fato_trase_fluxos")
        beef_flows, soy_flows = cur.fetchone()
        if not beef_flows or not soy_flows:
            warnings.append("agro.fato_trase_fluxos sem fluxos de uma das cadeias: restaure o banco "
                            "(scripts/restore_db.sh) ou rode scripts/ingest_agro_postgres.py.")

        counts = {
            "spatial_metrics": _copy(cur, "spatial_metrics", beef_spatial),
            "metric_catalog": _copy(cur, "metric_catalog", t.metric_catalog_rows(METRICS)),
            "soy_spatial_metrics": _copy(cur, "soy_spatial_metrics", soy_spatial),
            "soy_metric_catalog": _copy(cur, "soy_metric_catalog", t.metric_catalog_rows(t.SOY_METRICS)),
            "soy_facilities": _copy(cur, "soy_facilities", soy_fac),
            "facilities": _copy(cur, "facilities", beef_fac),
        }
        if counts["facilities"]:
            cur.execute("UPDATE trase.facilities SET state_norm = upper(trase.strip_accents(trim(state))), "
                        "municipality_norm = upper(trase.strip_accents(trim(municipality)))")
        _spatial_wide_view(cur)
        counts["entity_index"] = _entity_index(cur)
        cur.execute("GRANT SELECT ON ALL TABLES IN SCHEMA trase TO agro_ro")
        counts["supply_chain (view)"] = beef_flows
        counts["soy_supply_chain (view)"] = soy_flows
    # ANALYZE fora da transação da carga, para o planejador conhecer as tabelas novas.
    with connect_admin(autocommit=True) as con:
        for table in ("spatial_metrics", "soy_spatial_metrics", "facilities", "soy_facilities", "entity_index"):
            con.execute(pgsql.SQL("ANALYZE {}.{}").format(pgsql.Identifier(SCHEMA), pgsql.Identifier(table)))

    summary = {"schema": SCHEMA, "rows": counts, "warnings": warnings,
               "files": {"beef_spatial": len(beef_files), "soy_spatial": len(soy_files),
                         "beef_facilities": beef_fac_file, "soy_facilities": soy_fac_file},
               "seconds": round(time.perf_counter() - started, 1)}
    if verbose:
        print(f"Schema {SCHEMA} atualizado em {summary['seconds']}s")
        for name, n in counts.items():
            print(f"  {name}: {n:,} linhas")
        for w in warnings:
            print(f"  aviso: {w}")
    return summary
