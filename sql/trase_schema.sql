-- =============================================================================
-- Schema trase: camada analítica do Trase usada pelo agente, pelos dashboards e pela CLI
-- =============================================================================
-- Substitui os antigos bancos DuckDB (trase.duckdb e soy.duckdb). Decisão registrada em
-- docs/adr/0001-consolidar-dados-no-postgres.md.
--
-- - Fluxos da cadeia: VIEWS sobre agro.fato_trase_fluxos (fonte única). Os nomes das colunas
--   seguem os arquivos do Trase, que são os que o dicionário de dados ensina ao LLM.
-- - Indicadores territoriais, instalações e índice de nomes: TABELAS carregadas pelos CSVs do
--   Trase (src/trase_load.py, python -m src.cli build-db), porque não existem no schema agro.
--
-- Idempotente. Requer o schema agro (sql/agro_schema.sql) e a role agro_ro.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE SCHEMA IF NOT EXISTS trase;

-- Normalização de nomes (equivalente ao strip_accents do DuckDB). IMMUTABLE para poder ser usada
-- em colunas calculadas; o dicionário vai qualificado para não depender do search_path.
CREATE OR REPLACE FUNCTION trase.strip_accents(text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
    AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;

-- -----------------------------------------------------------------------------
-- 1. Fluxos da cadeia (views sobre agro.fato_trase_fluxos)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE VIEW trase.supply_chain AS
SELECT ano::integer                          AS year,
       bioma                                 AS biome,
       estado_producao                       AS state_of_production,
       left(municipio_producao_trase_id, 5)  AS state_of_production_trase_id,
       municipio_producao                    AS municipality_of_production,
       municipio_producao_trase_id           AS municipality_of_production_trase_id,
       hub_logistico                         AS logistics_hub,
       tipo_produto                          AS product_type,
       porto_exportacao                      AS port_of_export,
       exportador                            AS exporter,
       grupo_exportador                      AS exporter_group,
       importador                            AS importer,
       grupo_importador                      AS importer_group,
       pais_destino                          AS country_of_destination,
       pais_destino_trase_id                 AS country_of_destination_trase_id,
       bloco_economico                       AS economic_bloc,
       compromisso_desmatamento_zero         AS zero_deforestation_brazil_beef,
       COALESCE(forest_500_score::integer::text, 'NOT ASSESSED') AS forest_500_beef,
       volume_comercializado_t               AS volume,
       valor_comercializado_usd              AS fob,
       area_uso_ha                           AS land_use,
       desmatamento_exposicao_5_anos_ha      AS cattle_deforestation_5_year_total_exposure,
       emissoes_liquidas_5_anos_tco2e        AS co2_net_emissions_cattle_deforestation_5_year_total_exposure,
       emissoes_brutas_5_anos_tco2e          AS co2_gross_emissions_cattle_deforestation_5_year_total_exposure
FROM agro.fato_trase_fluxos
WHERE produto = 'bovinos';

CREATE OR REPLACE VIEW trase.soy_supply_chain AS
SELECT ano::integer                          AS year,
       bioma                                 AS biome,
       'BRAZIL'::text                        AS country_of_production,
       COALESCE(forest_500_score::integer::text, 'NOT ASSESSED') AS forest_500_soy,
       compromisso_desmatamento_zero         AS zero_deforestation_brazil_soy,
       estado_producao                       AS state,
       municipio_producao                    AS municipality_of_production,
       hub_logistico                         AS logistics_hub,
       porto_exportacao                      AS port_of_export,
       exportador                            AS exporter,
       grupo_exportador                      AS exporter_group,
       importador                            AS importer,
       grupo_importador                      AS importer_group,
       pais_destino                          AS country_of_first_import,
       bloco_economico                       AS economic_bloc,
       left(municipio_producao_trase_id, 5)  AS state_trase_id,
       municipio_producao_trase_id           AS municipality_of_production_trase_id,
       'BR'::text                            AS country_of_production_trase_id,
       pais_destino_trase_id                 AS country_of_first_import_trase_id,
       desmatamento_exposicao_5_anos_ha      AS soy_deforestation_5_year_total_exposure,
       emissoes_liquidas_5_anos_tco2e        AS co2_net_emissions_soy_deforestation_5_year_total_exposure,
       emissoes_brutas_5_anos_tco2e          AS co2_gross_emissions_soy_deforestation_5_year_total_exposure,
       volume_comercializado_t               AS volume,
       valor_comercializado_usd              AS fob,
       area_uso_ha                           AS land_use
FROM agro.fato_trase_fluxos
WHERE produto = 'soja';

CREATE OR REPLACE VIEW trase.flows_by_municipality AS
SELECT year, biome, state_of_production, municipality_of_production,
       municipality_of_production_trase_id AS municipality_trase_id,
       SUM(volume) AS volume_t,
       SUM(volume) FILTER (WHERE exporter <> 'DOMESTIC PROCESSING AND CONSUMPTION') AS volume_exported_t,
       SUM(fob) AS fob_usd,
       SUM(cattle_deforestation_5_year_total_exposure) AS deforestation_exposure_ha,
       SUM(co2_net_emissions_cattle_deforestation_5_year_total_exposure) AS co2_net_tco2e,
       SUM(co2_gross_emissions_cattle_deforestation_5_year_total_exposure) AS co2_gross_tco2e,
       SUM(land_use) AS land_use_ha
FROM trase.supply_chain
WHERE municipality_of_production IS NOT NULL
GROUP BY year, biome, state_of_production, municipality_of_production, municipality_of_production_trase_id;

CREATE OR REPLACE VIEW trase.flows_by_exporter AS
SELECT year, exporter_group, exporter, zero_deforestation_brazil_beef,
       SUM(volume) AS volume_t, SUM(fob) AS fob_usd,
       SUM(cattle_deforestation_5_year_total_exposure) AS deforestation_exposure_ha,
       SUM(co2_net_emissions_cattle_deforestation_5_year_total_exposure) AS co2_net_tco2e,
       COUNT(DISTINCT municipality_of_production) AS source_municipalities,
       COUNT(DISTINCT country_of_destination) AS destination_countries
FROM trase.supply_chain
WHERE exporter IS NOT NULL
GROUP BY year, exporter_group, exporter, zero_deforestation_brazil_beef;

CREATE OR REPLACE VIEW trase.flows_by_destination AS
SELECT year, country_of_destination, economic_bloc,
       SUM(volume) AS volume_t, SUM(fob) AS fob_usd,
       SUM(cattle_deforestation_5_year_total_exposure) AS deforestation_exposure_ha,
       SUM(co2_net_emissions_cattle_deforestation_5_year_total_exposure) AS co2_net_tco2e
FROM trase.supply_chain
WHERE country_of_destination IS NOT NULL
GROUP BY year, country_of_destination, economic_bloc;

-- -----------------------------------------------------------------------------
-- 2. Tabelas carregadas dos CSVs do Trase (src/trase_load.py)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS trase.spatial_metrics (
    metric                 text NOT NULL,
    level                  text NOT NULL,
    year                   integer,
    region                 text,
    region_trase_id        text,
    parent_region          text,
    parent_region_trase_id text,
    value                  double precision,
    unit                   text
);
CREATE INDEX IF NOT EXISTS idx_spatial_metrics_metric ON trase.spatial_metrics (metric, level, year);

CREATE TABLE IF NOT EXISTS trase.metric_catalog (
    metric      text PRIMARY KEY,
    unit        text,
    description text,
    additive    boolean,
    source_slug text
);

CREATE TABLE IF NOT EXISTS trase.facilities (
    unique_id                 text,
    facility_id               text,
    company                   text,
    cnpj                      text,
    commodity                 text,
    type                      text,
    type_detailed             text,
    type_pt                   text,
    type_detailed_pt          text,
    inspection_level          text,
    inspection_num            bigint,
    status                    text,
    state                     text,
    municipality              text,
    state_norm                text,
    municipality_norm         text,
    lat                       double precision,
    long                      double precision,
    capacity_value            double precision,
    capacity_unit             text,
    approved_export_countries text,
    source                    text
);

CREATE TABLE IF NOT EXISTS trase.soy_spatial_metrics (LIKE trase.spatial_metrics INCLUDING ALL);

CREATE TABLE IF NOT EXISTS trase.soy_metric_catalog (LIKE trase.metric_catalog INCLUDING ALL);

CREATE TABLE IF NOT EXISTS trase.soy_facilities (
    facility_id               text,
    trase_id                  text,
    cnpj                      text,
    company_name              text,
    company                   text,
    category                  text,
    facility_type             text,
    cnae                      text,
    cnae_name                 text,
    start_activity_date       date,
    state                     text,
    municipality              text,
    municipality_ibge_code    bigint,
    latitude                  double precision,
    longitude                 double precision,
    storage_capacity_t        double precision,
    processing_capacity_t_day double precision,
    full_address              text,
    source                    text
);

-- Nomes distintos (municípios, empresas, países...) para resolver grafias (find_entity).
CREATE TABLE IF NOT EXISTS trase.entity_index (
    kind    text NOT NULL,
    value   text NOT NULL,
    context text,
    norm    text NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_entity_index_kind ON trase.entity_index (kind);

-- -----------------------------------------------------------------------------
-- 3. Acesso somente leitura do SQL gerado pelo LLM (mesma role do schema agro)
-- -----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA trase TO agro_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA trase TO agro_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA trase GRANT SELECT ON TABLES TO agro_ro;
GRANT EXECUTE ON FUNCTION trase.strip_accents(text) TO agro_ro;
