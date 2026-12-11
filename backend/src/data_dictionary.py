"""Dicionário de dados do schema trase no PostgreSQL (cadeia da carne bovina).

Fonte única para três coisas:
- o prompt do agente (render_prompt), que ensina o LLM a consultar as tabelas;
- a documentação em docs/arquitetura/dicionario_dados.md (render_markdown);
- o catálogo de métricas espaciais usado na carga (METRICS), que traduz o nome
  dos arquivos do Trase em métrica, unidade e descrição.

Pontos marcados "(confirmar na metodologia)" são interpretações ainda não
verificadas na documentação oficial do Trase.
"""

# --- Métricas espaciais -------------------------------------------------------
# Chave: trecho do nome do arquivo entre "spatial-metrics-brazil-beef-" e "_<nível>".
# Valor: (nome da métrica na tabela, unidade, descrição, pode_somar_entre_regiões)
METRICS: dict[str, tuple[str, str, str, bool]] = {
    "cattle_deforestation_5_year_total": (
        "cattle_deforestation_ha", "ha",
        "Desmatamento atribuído à pecuária na região, janela de 5 anos até o ano.", True),
    "cattle_deforestation_per_tn_5_year_total": (
        "cattle_deforestation_ha_per_t", "ha/t",
        "Desmatamento atribuído à pecuária por tonelada produzida (janela de 5 anos).", False),
    "cattle_tn": (
        "cattle_production_t", "t",
        "Produção bovina da região no ano.", True),
    "co2_gross_emissions_cattle_deforestation_5_year_total_exposure": (
        "co2_gross_cattle_deforestation_tco2e", "tCO2e",
        "Emissões brutas do desmatamento atribuído à pecuária (janela de 5 anos).", True),
    "co2_gross_emissions_cattle_deforestation_per_tn_5_year_total": (
        "co2_gross_cattle_deforestation_tco2e_per_t", "tCO2e/t",
        "Emissões brutas do desmatamento atribuído à pecuária por tonelada.", False),
    "co2_gross_emissions_pasture_deforestation_5_year_total": (
        "co2_gross_pasture_deforestation_tco2e", "tCO2e",
        "Emissões brutas do desmatamento para pastagem (janela de 5 anos).", True),
    "co2_net_emissions_cattle_deforestation_5_year_total_exposure": (
        "co2_net_cattle_deforestation_tco2e", "tCO2e",
        "Emissões líquidas do desmatamento atribuído à pecuária (janela de 5 anos).", True),
    "co2_net_emissions_cattle_deforestation_per_tn_5_year_total": (
        "co2_net_cattle_deforestation_tco2e_per_t", "tCO2e/t",
        "Emissões líquidas do desmatamento atribuído à pecuária por tonelada.", False),
    "co2_net_emissions_pasture_deforestation_5_year_total": (
        "co2_net_pasture_deforestation_tco2e", "tCO2e",
        "Emissões líquidas do desmatamento para pastagem (janela de 5 anos).", True),
    "pasture_deforestation_5_year_total": (
        "pasture_deforestation_ha", "ha",
        "Desmatamento para pastagem na região (janela de 5 anos).", True),
    "pasture_ha": (
        "pasture_area_ha", "ha",
        "Área de pastagem da região no ano.", True),
    "zdc_exported_brazil_beef_perc": (
        "zdc_exported_pct", "% (0-100)",
        "Percentual da carne exportada da região por empresas com compromisso de desmatamento zero (ZDC).", False),
    "zdc_traded_brazil_beef_perc": (
        "zdc_produced_pct", "% (0-100)",
        "Percentual da carne produzida na região comercializada sob compromisso de desmatamento zero (ZDC).", False),
}

LEVELS = ("country", "biome", "state", "municipality")

# Sigla -> nome da UF como aparece nos dados (maiúsculas, sem acento).
UF_BY_ABBREV = {
    "AC": "ACRE", "AL": "ALAGOAS", "AP": "AMAPA", "AM": "AMAZONAS", "BA": "BAHIA", "CE": "CEARA",
    "DF": "DISTRITO FEDERAL", "ES": "ESPIRITO SANTO", "GO": "GOIAS", "MA": "MARANHAO",
    "MT": "MATO GROSSO", "MS": "MATO GROSSO DO SUL", "MG": "MINAS GERAIS", "PA": "PARA",
    "PB": "PARAIBA", "PR": "PARANA", "PE": "PERNAMBUCO", "PI": "PIAUI", "RJ": "RIO DE JANEIRO",
    "RN": "RIO GRANDE DO NORTE", "RS": "RIO GRANDE DO SUL", "RO": "RONDONIA", "RR": "RORAIMA",
    "SC": "SANTA CATARINA", "SP": "SAO PAULO", "SE": "SERGIPE", "TO": "TOCANTINS",
}

DOMESTIC_EXPORTER = "DOMESTIC PROCESSING AND CONSUMPTION"
DOMESTIC_DESTINATION = "BRAZIL"
UNKNOWN_MUNICIPALITY = "UNKNOWN"  # trase_id BR-XXXXXXX, UF 'UNKNOWN STATE', bioma 'UNKNOWN'

# --- Tabelas e views ------------------------------------------------------------
# (nome, tipo, descrição, [(coluna, descrição)])
TABLES: list[tuple[str, str, str, list[tuple[str, str]]]] = [
    ("supply_chain", "tabela",
     "Fluxos da cadeia da carne bovina do Trase (v2.2.2): um registro por combinação de ano, "
     "município de produção, exportador, importador, destino e produto. 4,5 milhões de linhas, 2011-2023 (sem 2018). "
     "Volume, FOB e indicadores estão alocados por fluxo: somar fluxos dentro de um ano é válido.",
     [
         ("year", "INTEGER. Ano do fluxo."),
         ("biome", "Bioma do município de produção: AMAZONIA, CERRADO, MATA ATLANTICA, PAMPA, PANTANAL, CAATINGA, UNKNOWN."),
         ("state_of_production", "UF de produção, nome por extenso em maiúsculas sem acento (ex.: PARA, MATO GROSSO)."),
         ("municipality_of_production", "Município de produção, maiúsculas sem acento (ex.: SAO FELIX DO XINGU). "
                                        "'UNKNOWN' (trase_id BR-XXXXXXX, UF 'UNKNOWN STATE', bioma 'UNKNOWN') = origem não rastreada."),
         ("municipality_of_production_trase_id", "Código do município (ex.: BR-1507300 = prefixo BR- + código IBGE). Use para juntar com spatial_metrics.region_trase_id."),
         ("state_of_production_trase_id", "Código da UF (ex.: BR-15)."),
         ("logistics_hub", "Município do frigorífico/centro logístico por onde o gado passou."),
         ("product_type", "BEEF BONELESS, BEEF OFFALS, MEAT PREPARATIONS, CATTLE (gado vivo), BEEF, BEEF DRIED SALTED SMOKED."),
         ("port_of_export", "Porto de exportação."),
         ("exporter", "Empresa exportadora. 'DOMESTIC PROCESSING AND CONSUMPTION' = consumo interno; 'UNKNOWN' = não identificado."),
         ("exporter_group", "Grupo econômico do exportador (ex.: JBS, MARFRIG, MINERVA). Prefira este para ranking de empresas."),
         ("importer", "Empresa importadora."),
         ("importer_group", "Grupo econômico do importador."),
         ("country_of_destination", "País de destino. 'BRAZIL' = consumo interno; 'UNKNOWN COUNTRY' = não identificado."),
         ("economic_bloc", "Bloco econômico do destino (ex.: EUROPEAN UNION, CHINA (MAINLAND))."),
         ("zero_deforestation_brazil_beef", "Compromisso de desmatamento zero do exportador: NO COMMITMENT, COMPANY COMMITMENT (compromisso próprio), "
                                            "G4 (Compromisso Público da Pecuária com o Greenpeace, 2009), TAC (Termo de Ajustamento de Conduta com o MPF) e combinações."),
         ("forest_500_beef", "Nota Forest 500 (Global Canopy) do exportador, texto: '0'..'6' ou 'NOT ASSESSED'."),
         ("volume", "DOUBLE, toneladas de carne (equivalente-carcaça; confirmar na metodologia)."),
         ("fob", "DOUBLE, valor FOB em US$."),
         ("land_use", "DOUBLE, hectares de pastagem associados ao fluxo (confirmar na metodologia). NULL em ~247 mil linhas."),
         ("cattle_deforestation_5_year_total_exposure", "DOUBLE, hectares. Exposição ao desmatamento: desmatamento atribuído à pecuária "
                                                        "nos 5 anos até o ano, alocado ao fluxo. Só existe a partir de 2015 (2011-2014 = 0/NULL = sem dado)."),
         ("co2_net_emissions_cattle_deforestation_5_year_total_exposure", "DOUBLE, tCO2e. Emissões líquidas da exposição. Mesmas regras da exposição."),
         ("co2_gross_emissions_cattle_deforestation_5_year_total_exposure", "DOUBLE, tCO2e. Emissões brutas da exposição. Mesmas regras da exposição."),
     ]),
    ("flows_by_municipality", "view",
     "supply_chain agregada por ano e município de produção (inclui consumo interno). Somas já prontas.",
     [
         ("year, biome, state_of_production, municipality_of_production, municipality_trase_id", "Chaves."),
         ("volume_t", "Volume total (t), interno + exportado."),
         ("volume_exported_t", "Volume exportado (t), sem consumo interno."),
         ("fob_usd", "Valor FOB (US$)."),
         ("deforestation_exposure_ha", "Exposição ao desmatamento (ha)."),
         ("co2_net_tco2e, co2_gross_tco2e", "Emissões líquidas e brutas da exposição (tCO2e)."),
         ("land_use_ha", "Área de pastagem associada (ha)."),
     ]),
    ("flows_by_exporter", "view",
     "supply_chain agregada por ano, grupo exportador e exportador (inclui a linha de consumo interno; filtre se quiser só exportação).",
     [
         ("year, exporter_group, exporter, zero_deforestation_brazil_beef", "Chaves."),
         ("volume_t, fob_usd, deforestation_exposure_ha, co2_net_tco2e", "Somas."),
         ("source_municipalities, destination_countries", "Número de municípios de origem e países de destino distintos."),
     ]),
    ("flows_by_destination", "view",
     "supply_chain agregada por ano e país de destino (inclui BRAZIL = consumo interno).",
     [
         ("year, country_of_destination, economic_bloc", "Chaves."),
         ("volume_t, fob_usd, deforestation_exposure_ha, co2_net_tco2e", "Somas."),
     ]),
    ("spatial_metrics", "tabela",
     "Indicadores territoriais do Trase por região (formato longo: uma linha por métrica, nível, ano e região). "
     "Descrevem a região inteira, não fluxos. 2010-2023. No nível municipal, 2010-2011 só têm "
     "cattle_production_t, pasture_area_ha, pasture_deforestation_ha, co2_net_pasture_deforestation_tco2e, "
     "zdc_exported_pct e zdc_produced_pct; as demais métricas municipais começam em 2012.",
     [
         ("metric", "Nome da métrica (ver catálogo abaixo)."),
         ("level", "'country' (Brasil), 'biome', 'state' ou 'municipality'."),
         ("year", "INTEGER."),
         ("region", "Nome da região em maiúsculas sem acento (BRAZIL, AMAZONIA, PARA, ALTAMIRA...)."),
         ("region_trase_id", "Código da região (BR-1500602 para município, BR-15 para UF, BR-BIO-1 para bioma)."),
         ("parent_region", "Região-mãe: UF para município, macrorregião (NORTE, CENTRO-OESTE...) para UF, BRAZIL para bioma."),
         ("parent_region_trase_id", "Código da região-mãe."),
         ("value", "DOUBLE, valor na unidade da métrica."),
         ("unit", "Unidade da métrica."),
     ]),
    ("spatial_metrics_wide", "view",
     "spatial_metrics em formato largo: uma linha por nível, ano e região, uma coluna por métrica (nomes do catálogo).",
     [("level, year, region, region_trase_id, parent_region, parent_region_trase_id, <métricas>", "")]),
    ("metric_catalog", "tabela",
     "Catálogo das métricas de spatial_metrics: metric, unit, description, additive (pode somar entre regiões).",
     []),
    ("facilities", "tabela",
     "Mapa logístico do Trase (2026-05-07, v6): estabelecimentos com inspeção sanitária (frigoríficos, laticínios etc.). "
     "Inclui várias commodities, não só carne bovina. 18 mil linhas. ATENÇÃO: uma linha por estabelecimento E commodity; "
     "o mesmo abatedouro aparece em várias linhas (Beef, Pork, Chicken...). Para contar estabelecimentos use "
     "COUNT(DISTINCT facility_id) ou filtre commodity = 'Beef'. É um retrato atual (2026), não histórico.",
     [
         ("unique_id", "Identificador da linha (facility_id + commodity)."),
         ("facility_id", "Identificador do estabelecimento."),
         ("company, cnpj", "Empresa e CNPJ."),
         ("commodity", "Beef, Meat, Dairy, Chicken, Fish, Egg..."),
         ("type, type_detailed", "Tipo do estabelecimento em inglês (Slaughterhouse, Meat processing unit...) e detalhe."),
         ("type_pt, type_detailed_pt", "Os mesmos em português."),
         ("inspection_level", "SIF (federal, pode exportar), SIE (estadual), SIM (municipal), CONSORCIO (consórcio/SISBI)."),
         ("inspection_num", "Número de registro no serviço de inspeção."),
         ("status", "Active, Inactive, Cancelado, Suspenso, Reserva ou NULL."),
         ("state, municipality", "UF e município como na fonte (maiúsculas/minúsculas e acentos)."),
         ("state_norm, municipality_norm", "UF e município em MAIÚSCULAS SEM ACENTO, para juntar com as outras tabelas."),
         ("lat, long", "Coordenadas."),
         ("capacity_value, capacity_unit", "Capacidade numérica e unidade (Kg/day, Liter/day, Animal, Animal/hour...)."),
         ("approved_export_countries", "Países para os quais está habilitado a exportar ('Can not export' = não exporta)."),
         ("source", "SISBI, SIE database ou SIF database."),
     ]),
    ("entity_index", "tabela",
     "Valores distintos de nomes (municípios, exportadores, países...) para resolver grafias. Use a ferramenta find_entity.",
     [("kind, value, context, norm", "")]),
]

CAVEATS = [
    "Exposição e emissões com janela de 5 anos: NÃO some entre anos (as janelas se sobrepõem e contam o mesmo desmatamento várias vezes). "
    "Responda por ano; para períodos, mostre a série ou a média anual e diga isso.",
    "Na supply_chain, exposição e emissões só existem de 2015 em diante; 2011-2014 aparecem como 0/NULL e significam 'sem dado', não 'zero desmatamento'. "
    "O ano de 2018 não existe na supply_chain (existe em spatial_metrics).",
    "A partir de 2015, a soma da exposição de todos os fluxos de um ano é igual ao desmatamento atribuído à pecuária no Brasil naquele ano "
    "(spatial_metrics, metric='cattle_deforestation_ha', level='country').",
    "Consumo interno: exporter = 'DOMESTIC PROCESSING AND CONSUMPTION' e country_of_destination = 'BRAZIL'. "
    "Para falar de exportação, exclua esses registros; para a cadeia inteira, mantenha.",
    "Origem desconhecida: o consumo interno não é rastreado até o município e aparece como UMA linha por ano com "
    "municipality_of_production = 'UNKNOWN' (UF 'UNKNOWN STATE', bioma 'UNKNOWN'); parte da exportação também (em 2023, 26% do volume exportado). "
    "Essa origem concentra a maior parte da exposição de cada ano; para citar quanto, consulte os dados (a linha UNKNOWN "
    "aparece em deforestation_by_region), não estime. "
    "Em rankings de municípios a partir da supply_chain, exclua 'UNKNOWN' (top_municipalities já exclui) e avise que o ranking "
    "cobre apenas a parte rastreada. deforestation_by_region (bioma/UF) mostra a linha UNKNOWN sem posição no ranking: ela não "
    "é uma região. Para o desmatamento total de uma região, use spatial_metrics.",
    "Métricas por tonelada e percentuais não podem ser somados nem tirada média simples entre regiões: recalcule a partir dos totais "
    "(ex.: SUM(exposição)/SUM(volume)) ou use o valor da região agregada.",
    "Percentuais de spatial_metrics estão na escala 0-100.",
    "Nomes em supply_chain e spatial_metrics estão em MAIÚSCULAS SEM ACENTO. Em facilities use state_norm/municipality_norm. "
    "Antes de filtrar por um nome dito pelo usuário, confirme a grafia com find_entity.",
    "Exposição ao desmatamento é uma estimativa de associação da cadeia, não prova de ilegalidade nem de responsabilidade direta de uma empresa.",
    "Valores 'UNKNOWN' / 'UNKNOWN COUNTRY' são fluxos não identificados; mencione quando forem relevantes no ranking.",
    "facilities tem uma linha por estabelecimento e commodity: conte estabelecimentos com COUNT(DISTINCT facility_id).",
]


SQL_DIALECT_NOTE = (
    "SQL em dialeto PostgreSQL: liste as colunas no GROUP BY (não existe GROUP BY ALL), sem TRY_CAST "
    "(as colunas já são tipadas), ILIKE para comparar sem caixa e strip_accents(texto) para ignorar acentos."
)


def render_prompt() -> str:
    """Versão compacta para o prompt do agente."""
    out = ["# Banco da carne bovina (PostgreSQL, schema trase, somente leitura)\n", SQL_DIALECT_NOTE, ""]
    for name, kind, desc, cols in TABLES:
        out.append(f"## {name} ({kind})\n{desc}")
        for col, cdesc in cols:
            out.append(f"- {col}: {cdesc}" if cdesc else f"- {col}")
        out.append("")
    out.append("## Catálogo de métricas (spatial_metrics.metric)")
    for metric, unit, desc, additive in METRICS.values():
        out.append(f"- {metric} [{unit}]{'' if additive else ' (não somar entre regiões)'}: {desc}")
    out.append("\n## Regras de interpretação")
    out.extend(f"- {c}" for c in CAVEATS)
    return "\n".join(out)


def render_markdown() -> str:
    """Versão para docs/arquitetura/dicionario_dados.md."""
    out = [
        "# Dicionário de dados — schema trase (PostgreSQL)",
        "",
        "Gerado por `python -m src.cli dictionary` a partir de `src/data_dictionary.py`. "
        "Edite o arquivo Python, não este.",
        "",
    ]
    for name, kind, desc, cols in TABLES:
        out += [f"## `{name}` ({kind})", "", desc, ""]
        if cols:
            out += ["| Coluna | Descrição |", "|---|---|"]
            out += [f"| `{c}` | {d.replace('|', '/')} |" for c, d in cols]
            out.append("")
    out += ["## Catálogo de métricas espaciais", "",
            "| Arquivo Trase | Métrica | Unidade | Soma entre regiões | Descrição |", "|---|---|---|---|---|"]
    for slug, (metric, unit, desc, additive) in METRICS.items():
        out.append(f"| `{slug}` | `{metric}` | {unit} | {'sim' if additive else 'não'} | {desc} |")
    out += ["", "## Regras de interpretação", ""]
    out += [f"- {c}" for c in CAVEATS]
    return "\n".join(out) + "\n"
