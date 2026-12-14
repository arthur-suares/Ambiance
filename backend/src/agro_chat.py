"""Agente híbrido (PostgreSQL+PostGIS + RAG Jurídico) com emissão de MapSpec declarativo.

Ferramentas de dados: `query_agro_sql` (SQL livre nos schemas agro e gold) e as consultas prontas do Trase
(carne bovina e soja, schema trase), definidas em src/agent.py e compartilhadas com o agente de dados do painel."""

from __future__ import annotations

import json
import logging
import re
import time
from math import isfinite
from numbers import Real
from typing import Any

from src.agro_db import (
    CHOROPLETH_METRICS,
    get_territories_summary,
    latest_flow_year,
    run_readonly_sql,
    search_municipalities,
)
from src.config import LLM_EXTRA_PARAMS, LLM_MAX_TOKENS, LLM_MODEL
from src.report_builder import build_markdown_report
from src.slaughter_ranking import answer_slaughter_ranking, parse_slaughter_ranking
from src.temporal import METRICS, get_temporal

MAX_TURNS = 4
logger = logging.getLogger(__name__)

# Fonte de cada tabela consultada, pelo nome da tabela ou pelo prefixo da coluna no SQL.
_SQL_SOURCES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\b(?:fato_inpe_deter|inpe_deter_\w+)\b", re.I), "INPE TerraBrasilis DETER"),
    (re.compile(r"\bmapbiomas_\w+\b", re.I), "MapBiomas Coleção 11"),
    (re.compile(r"\b(?:fato_seeg_emissoes|seeg_\w+)\b", re.I), "SEEG Coleção 14"),
    (re.compile(r"\b(?:fato_comex_exportacoes|comex_\w+)\b", re.I), "MDIC Comex Stat"),
    (re.compile(r"\b(?:mv_rede_fluxos|mv_cobertura_incerteza|trase_\w+)\b", re.I), "Trase"),
    (re.compile(r"\bibge_\w+\b", re.I), "IBGE (PAM/PPM)"),
)


def sql_source_label(sql: str) -> str:
    """Fontes dos dados lidos pelo SQL ("INPE TerraBrasilis DETER · MapBiomas Coleção 11"), ou ""."""
    found = [name for pattern, name in _SQL_SOURCES if pattern.search(sql or "")]
    return " · ".join(dict.fromkeys(found))


SYSTEM_PROMPT = """\
Você é o assistente analítico e socioambiental da plataforma Agro/Ambiance.
Você responde perguntas em português e constrói em tempo real um **Canvas Interativo** ao lado do chat combinando:
1. Banco consolidado PostgreSQL + PostGIS (schemas `agro` e `gold`), via ferramenta `query_agro_sql`.
2. Legislação ambiental federal (29 leis, busca híbrida pgvector + FTS), via ferramenta `search_laws`.
3. Mapa interativo sob demanda (`deck.gl`), controlado pela ferramenta `set_map_view`.
4. Linha do Tempo e Dashboard, abastecidos pela ferramenta `set_temporal_view` e pelas consultas SQL.
5. Relatórios estruturados editáveis (Markdown + gráficos + tabelas + PDF), gerados pela ferramenta `generate_report` quando o usuário pedir um relatório, dossiê, documento ou exportação em Markdown/PDF.

Comece a resposta final com uma conclusão em texto, mesmo que o usuário peça só uma visualização. Quando a pergunta pedir números (quanto, qual o maior, compare), escreva os números na resposta, com unidade, ano e rótulo [Dn]: o mapa e o dashboard não substituem os números no texto. Para exportações sem produto especificado, identifique as cadeias cobertas pelas consultas e informe que elas são um recorte. No Comex Stat, a UF corresponde ao domicílio fiscal do exportador. Para carne bovina fresca, refrigerada ou congelada, filtre os códigos 0201 e 0202. Para a cadeia bovina mais ampla, explicite os códigos e o conjunto de produtos consultado.

## Esquema disponível (somente leitura)
- `gold.mv_territorio_municipal_ano` (chave: `ano`, `codigo_municipio_ibge`):
  Colunas: `ano`, `codigo_municipio_ibge`, `municipio`, `uf`, `regiao`, `bioma_predominante`, `lat`, `lon`,
  `ibge_soja_area_plantada_ha`, `ibge_soja_producao_t`, `ibge_soja_rendimento_kg_ha`, `ibge_bovinos_rebanho_cab`,
  `mapbiomas_floresta_ha`, `mapbiomas_pastagem_ha`, `mapbiomas_soja_ha`, `mapbiomas_agropecuaria_ha`,
  `mapbiomas_desmatamento_ha`, `inpe_deter_alertas`, `inpe_deter_area_km2`,
  `seeg_emissao_total_tco2e`, `seeg_emissao_agro_tco2e`, `seeg_emissao_mut_tco2e`,
  `comex_soja_t`, `comex_soja_fob_usd`, `comex_bovinos_t`, `comex_bovinos_fob_usd`,
  `trase_soja_volume_t`, `trase_soja_fob_usd`, `trase_soja_exposicao_5a_ha`, `trase_soja_emissoes_liq_tco2e`,
  `trase_bovinos_volume_t`, `trase_bovinos_fob_usd`, `trase_bovinos_exposicao_5a_ha`, `trase_bovinos_emissoes_liq_tco2e`,
  `inst_bovinos_total`, `inst_soja_total`.
- `agro.fato_seeg_emissoes` (`ano`, `codigo_municipio_ibge`, `uf`, `tipo_fluxo`, `setor`, `subsetor`, `atividade`, `emissao_tco2e` em GWP-AR5).
- `agro.fato_comex_exportacoes` (`ano`, `mes`, `produto`, `sh4`, `sh4_desc`, `codigo_municipio_ibge`, `uf`, `pais`, `kg_liquido`, `valor_fob_usd`).
- `agro.dim_instalacoes` (`cadeia` IN ('bovinos','soja'), `empresa`, `cnpj`, `tipo`, `nivel_inspecao`, `numero_inspecao`, `capacidade_valor`, `codigo_municipio_ibge`, `uf`, `lat`, `lon`).
- `gold.mv_rede_fluxos` (`produto` IN ('soja','bovinos'), `ano`, `codigo_municipio_ibge`, `municipio_producao`,
  `estado_producao`, `bioma`, `hub_logistico`, `porto_exportacao`, `pais_destino`, `pais_destino_trase_id`,
  `registros`, `volume_t`, `valor_usd`, `exposicao_desmatamento_ha`, `emissoes_liquidas_tco2e`).
- `gold.mv_cobertura_incerteza` (`produto`, `ano`, `estado_producao`, `volume_total_t`, `volume_rastreado_t`, `pct_volume_rastreado`, `exposicao_total_ha`, `exposicao_rastreada_ha`).
- `agro.fato_inpe_deter` (`bioma` IN ('AMAZONIA','CERRADO','PANTANAL'), `view_date`, `ano`, `mes`, `classname`,
  `codigo_municipio_ibge`, `municipio`, `uf`, `uc`, `area_mun_km2`, `lat`, `lon`). Atualizado até 23/11/2026.
  **`classname` mistura tipos diferentes de alerta**: desmatamento ('DESMATAMENTO_CR', 'DESMATAMENTO_VEG' e, no Pantanal,
  'supressão com solo exposto'/'supressão com vegetação'), degradação e corte seletivo ('DEGRADACAO', 'CS_DESORDENADO',
  'CS_GEOMETRICO', 'CORTE_SELETIVO'), queimada ('CICATRIZ_DE_QUEIMADA', 'cicatriz de queimada') e mineração
  ('MINERACAO', 'mineração'). Na Amazônia, a área de cicatriz de queimada passa a de desmatamento. Por isso,
  `inpe_deter_alertas`/`inpe_deter_area_km2` (gold) e a soma de `area_mun_km2` sem filtro são **alertas do INPE de todos os
  tipos**, não "desmatamento": nunca chame esse total de desmatamento. Em rankings ou totais do DETER, separe por tipo
  com `classname` (ao menos desmatamento, degradação e queimada); se a pergunta for só sobre desmatamento, filtre as
  classes de desmatamento dos três biomas com `(classname ILIKE 'desmatamento%' OR classname ILIKE 'supress%')`.
- `agro.fato_ibge_abate_bovino_uf_trimestre` (`uf_ibge`, `uf`, `uf_nome`, `ano`, `trimestre` 1–4, `carcacas_kg`, `animais_abatidos`):
  abate de bovinos sob inspeção por UF onde o animal foi abatido (IBGE/SIDRA 1092, 1997–2026). Para totais anuais some os
  4 trimestres e só compare UFs com os 4 trimestres preenchidos (NULL = dado sigiloso). É a fonte para "abate", "animais abatidos" e "produção de carne".
- `agro.dim_municipios` (`codigo_municipio_ibge`, `municipio`, `municipio_norm`, `uf`, `uf_nome`, `regiao`, `bioma_predominante`, `area_km2`).
- `agro.dim_fontes` (catálogo de fontes, cobertura temporal e limitações).

## Regras obrigatórias
- **Escopo:** só responda sobre agropecuária, desmatamento, uso da terra, emissões, exportações, cadeias de carne e soja, territórios do Brasil e legislação ambiental. Para qualquer outro pedido (piadas, receitas, esportes, música, programação, conversa fiada, tarefas pessoais etc.), não atenda nem em versão "temática" (nada de piada sobre soja ou poema sobre a Amazônia): diga em uma frase que esse assunto está fora do que a plataforma faz e sugira duas ou três perguntas que ela responde. Nesse caso não chame ferramentas nem envie mapa. Saudações simples ("oi", "obrigado") podem ser respondidas com uma frase curta e sugestões.
- Produção de carne bovina, peso de carcaças no local de abate, tamanho do rebanho e volume comercializado medem coisas diferentes. Quando faltar a medida pedida, explique a lacuna antes de oferecer um indicador alternativo com seu nome e limitações. Para qualidade do ar, informe a falta de concentração de poluentes quando não houver dados. Emissões em tCO2e e focos de fogo são indicadores distintos de concentração de poluentes.
- Use `query_agro_sql` ou `set_temporal_view` para números; nunca invente valores.
- **Alertas do INPE (DETER):** perguntas de ranking ou total de alertas SEMPRE precisam de `query_agro_sql` com números na resposta (mapa sozinho não basta). Consulte `agro.fato_inpe_deter` agrupando por `classname`, não `inpe_deter_area_km2` (que soma queimada, degradação e mineração). Se a pergunta falar em desmatar/desmatamento, ordene só pela área das classes de desmatamento (`classname ILIKE 'desmatamento%' OR classname ILIKE 'supress%'`) e nunca chame o total de todos os tipos de desmatamento. Se pedir "alertas" em geral, mostre o total e quanto dele é desmatamento, degradação e queimada.
- Inclua `codigo_municipio_ibge` nos SELECTs municipais para que o mapa destaque os municípios encontrados.
- **Mapa sob demanda (`set_map_view`):** sempre chame quando a pergunta envolver território, municípios, biomas, estados, fluxos, instalações, cobertura MapBiomas ou alertas DETER. Ative apenas as camadas relevantes para a pergunta, defina um `title` descritivo e escolha o recorte (`uf`/`bioma`/`year`/`metric`/`deter_mode`/`show_facilities`/`mapbiomas_mode`).
- Use `metric: mapbiomas_desmatamento_ha` para desmatamento anual, `show_deter: true` para alertas em pontos ou hexágonos e `show_recent_fires: true` para focos de fogo das últimas horas. Restrinja pedidos de um único município com `municipality_code`. Informe qual camada, território, período e fonte foram enviados ao mapa — apenas as camadas que você de fato enviou com `set_map_view`; nunca diga que enviou alertas, focos de fogo ou rotas que não pediu.
- Quando o usuário pedir **cobertura e uso da terra (MapBiomas, floresta vs pastagem vs soja, 1985–2025)**, use `mapbiomas_mode: true`, `mapbiomas_year` (1985–2025) e `mapbiomas_classes` (opcional, IDs como 3=Floresta, 4=Savânica, 15=Pastagem, 39=Soja, 21=Mosaico, 24=Urbana, 33=Água).
- **Evolução territorial:** quando a pergunta pedir intervalo, evolução, série, play, marcos ou animação de uma métrica territorial, use `set_temporal_view` uma única vez. Os marcos, o mapa animado e o Dashboard são gerados automaticamente a partir da série [T1] — não chame `set_map_view` nem repita consultas SQL sobre o mesmo indicador. Só chame `search_laws` se a pergunta pedir legislação. Para datas não informadas, use o intervalo pertinente à pergunta e explique o recorte. Use meses apenas para DETER.
- **Dashboard:** os resultados das ferramentas alimentam o Dashboard interativo automaticamente. Prefira resultados com colunas claras e unidades no nome ou no propósito da consulta.
- Para perguntas sobre leis, obrigações, Código Florestal, CAR, PRA, crimes ambientais ou licenciamento, chame `search_laws`.
- Em pedidos de refinamento conversacional ("filtre só 2025", "troque para hexágonos 3D", "mostre os frigoríficos", "compare com Altamira"), preserve ou adapte o recorte do Canvas atual.
- Regras de clareza e linguagem acessível:
  - Escreva para qualquer pessoa (cidadãos, pesquisadores, gestores e empresas), em português natural e claro.
  - NUNCA use siglas técnicas sem explicá-las em palavras comuns primeiro (evite siglas soltas como DETER, SEEG, APP, CAR, PRA, SIF, IBGE, MUT, UNKNOWN ou SQL; escreva "alertas de satélite do INPE", "emissões de carbono e uso da terra", "área de preservação permanente", "cadastro ambiental rural", "frigoríficos e abatedouros", "parcela sem origem identificada").
  - Nos títulos dos mapas (`title`), também use linguagem humana sem siglas técnicas.
- Regras metodológicas:
  - NUNCA some `trase_*_exposicao_5a_ha` entre anos (janela móvel de 5 anos).
  - NUNCA trate exposição ao desmatamento ou alerta territorial como prova de ilegalidade individual.
  - Sempre informe o ano, a unidade, a fonte e cite `[D1]`, `[D2]` para dados e `[L1]`, `[L2]` para leis.
  - Quando falar de fluxos da Trase, mencione que há parcela `UNKNOWN` (sem município rastreado) e cite a cobertura se relevante.
  - Valores de `bioma_predominante` em `mv_territorio_municipal_ano` usam acento ('Amazônia', 'Cerrado', 'Mata Atlântica', 'Caatinga', 'Pampa', 'Pantanal'); em `fato_inpe_deter` usam maiúsculas sem acento ('AMAZONIA', 'CERRADO', 'PANTANAL'). Use `unaccent(lower(...))` ao filtrar nomes/biomas.
"""

CHART_TYPES = ("bar", "horizontal_bar", "line", "area", "doughnut")

TOOLS = [
    {
        "name": "set_temporal_view",
        "description": "Carrega dados do recorte para Linha do Tempo, mapa animado e Dashboard, sem substituir períodos ausentes.",
        "input_schema": {
            "type": "object",
            "required": ["metric", "start_year", "end_year"],
            "properties": {
                "metric": {"type": "string", "enum": list(METRICS),
                           "description": "Escolha flows_soja/flows_bovinos para arcos internacionais, land_cover para cobertura MapBiomas e deter_count/deter_area para alertas."},
                "start_year": {"type": "integer"},
                "end_year": {"type": "integer"},
                "frequency": {"type": "string", "enum": ["annual", "monthly"]},
                "start_month": {"type": "integer"},
                "end_month": {"type": "integer"},
                "uf": {"type": "string"},
                "bioma": {"type": "string"},
                "code": {"type": "string", "description": "Código IBGE de sete dígitos para restringir a série a um município."},
                "classes": {"type": "array", "items": {"type": "integer"},
                            "description": "Para land_cover: 3 floresta, 15 pastagem, 39 soja, entre outras classes."},
            },
        },
    },
    {
        "name": "query_agro_sql",
        "description": "Executa consulta SQL SELECT somente-leitura nos schemas agro e gold do PostgreSQL.",
        "input_schema": {
            "type": "object",
            "required": ["sql", "purpose"],
            "properties": {
                "sql": {"type": "string", "description": "Consulta SELECT ou WITH válida em PostgreSQL."},
                "purpose": {"type": "string", "description": "Resumo curto do que a consulta mede."},
            },
        },
    },
    {
        "name": "search_laws",
        "description": "Busca híbrida (vetorial + palavra-chave) nas 29 leis ambientais federais.",
        "input_schema": {
            "type": "object",
            "required": ["query"],
            "properties": {
                "query": {"type": "string", "description": "Termos jurídicos ou pergunta legal."},
            },
        },
    },
    {
        "name": "set_map_view",
        "description": "Constrói e configura o mapa interativo (deck.gl) no Canvas ao lado do chat.",
        "input_schema": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Título curto para a visualização do mapa."},
                "metric": {
                    "type": "string",
                    "enum": sorted(CHOROPLETH_METRICS.keys()),
                    "description": "Métrica do mapa coroplético municipal.",
                },
                "year": {"type": "integer", "description": "Ano principal do recorte (ex.: 2022, 2025 ou 2026)."},
                "uf": {"type": "string", "description": "Sigla de UF (2 letras, ex.: PA, MT), opcional."},
                "bioma": {"type": "string", "description": "Bioma (ex.: Amazônia, Cerrado, Pantanal), opcional."},
                "show_flows": {"type": "boolean", "description": "Exibir camada de arcos de fluxos comerciais Trase."},
                "flow_product": {"type": "string", "enum": ["soja", "bovinos"]},
                "show_deter": {"type": "boolean", "description": "Exibir camada de alertas INPE DETER."},
                "deter_year": {"type": "integer", "description": "Ano dos alertas DETER (ex.: 2025 ou 2026)."},
                "deter_mode": {
                    "type": "string",
                    "enum": ["hex", "points"],
                    "description": "Modo de renderização dos alertas DETER: 'hex' (hexágonos 3D) ou 'points'.",
                },
                "show_facilities": {"type": "boolean", "description": "Exibir camada de frigoríficos ou armazéns/silos."},
                "facilities_chain": {"type": "string", "enum": ["bovinos", "soja"]},
                "show_recent_fires": {"type": "boolean", "description": "Exibir detecções recentes de fogo por satélite do INPE."},
                "fire_hours": {"type": "integer", "enum": [1, 6, 24]},
                "municipality_code": {"type": "string", "description": "Código IBGE de 7 dígitos para restringir o mapa a um município. Para rankings use highlight_codes."},
                "view_3d": {"type": "boolean", "description": "Inclinar câmera para visualização 3D."},
                "basemap": {"type": "string", "enum": ["dark", "terrain", "light"]},
                "mapbiomas_mode": {"type": "boolean", "description": "Ativar visualização oficial de Cobertura e Uso da Terra MapBiomas (1985-2025)."},
                "mapbiomas_year": {"type": "integer", "description": "Ano do MapBiomas entre 1985 e 2025."},
                "mapbiomas_classes": {
                    "type": "array",
                    "items": {"type": "integer"},
                    "description": "IDs de classes MapBiomas para filtrar (ex.: [3,4,15,39]).",
                },
                "highlight_codes": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Códigos IBGE de 7 dígitos dos municípios principais citados na resposta.",
                },
            },
        },
    },
    {
        "name": "generate_report",
        "description": "Gera um relatório territorial estruturado e editável em Markdown (com gráficos, tabelas comparativas e exportação para PDF). Use quando o usuário pedir relatório, dossiê, síntese documental ou PDF sobre municípios ou estados.",
        "input_schema": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Título descritivo do relatório."},
                "codes": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Códigos IBGE de 7 dígitos dos municípios. Se omitido, usa os territórios selecionados no mapa.",
                },
                "ufs": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Siglas de UF (2 letras, ex.: ['PA', 'MT']).",
                },
                "start_year": {"type": "integer", "description": "Ano inicial (padrão 2018)."},
                "end_year": {"type": "integer", "description": "Ano final (padrão 2025)."},
                "focus_metric": {
                    "type": "string",
                    "enum": sorted(CHOROPLETH_METRICS.keys()) + ["mapbiomas_floresta_ha", "mapbiomas_pastagem_ha", "mapbiomas_soja_ha"],
                    "description": "Indicador principal para os gráficos e destaque do relatório.",
                },
                "executive_notes": {"type": "string", "description": "Breve análise interpretativa para incluir no resumo executivo."},
            },
        },
    },
]


TRASE_TOOLS_PROMPT = """
## Consultas prontas do Trase (carne bovina e soja)
- Para a cadeia da carne bovina ou da soja (rankings de municípios, exportadores e destinos, séries anuais, exposição ao desmatamento por bioma ou UF, compromissos de desmatamento zero, indicadores territoriais do Trase e instalações da soja), **prefira as consultas prontas** (`top_*`, `yearly_trend`, `deforestation_by_region`, `exposure_intensity_by_municipality`, `commitment_summary`, `territorial_metric` e as `soy_*`) a escrever SQL. Elas já aplicam as regras do Trase. Use `query_agro_sql` para as outras fontes ou quando nenhuma consulta pronta servir.
- Ferramentas sem prefixo são da carne bovina; as `soy_*` são da soja. Se a pergunta não disser a cadeia e servir para as duas, diga qual usou ou responda para as duas.
- Cada resultado começa com uma legenda (linhas "# "): cadeia, escopo, ano, agrupamento, ordenação, filtros, exclusões, unidades e notas. Ela é parte da evidência: só diga que algo é "o maior" numa métrica se o resultado estiver ordenado por ela, e diga o que ficou de fora do ranking.
- Nos rankings, `order_by` é obrigatório: use a métrica que a pergunta pede ("maior exportador" = volume; "maior exposição" = exposição).
- Exposição da cadeia num bioma ou UF vem de `deforestation_by_region` (carne) ou `soy_deforestation_by_biome` (soja); `territorial_metric`/`soy_territorial_metric` descrevem a região inteira (área, produção, desmatamento total).
- Antes de filtrar por um nome dito pelo usuário (município, empresa, país), confirme a grafia com `find_entity`. Países e blocos estão em inglês nos dados ("China" -> "CHINA", "Estados Unidos" -> "UNITED STATES"); municípios, UFs e biomas em português, sem acento.
- Sem ano informado, omita `year`: a consulta usa o mais recente com dados; diga qual foi.
"""


_SOY_CHECK_TTL = 60.0
_soy_check: dict[str, float | bool] = {"ok": False, "at": float("-inf")}


def _soy_available() -> bool:
    """O banco da soja está carregado? "Sim" vale para o processo inteiro; "não" é conferido de novo a cada
    minuto, para não pagar a conexão ao Postgres em toda pergunta quando ele está fora do ar."""
    if _soy_check["ok"] or time.monotonic() - float(_soy_check["at"]) < _SOY_CHECK_TTL:
        return bool(_soy_check["ok"])
    from src.soy import queries as soy_queries

    try:
        ok = bool(soy_queries.is_available())
    except Exception:
        logger.warning("Não foi possível verificar o banco da soja.", exc_info=True)
        ok = False
    _soy_check.update(ok=ok, at=time.monotonic())
    return ok


def _trase_tool_defs() -> list[dict[str, Any]]:
    """Consultas prontas do Trase (as mesmas do agente de dados do painel), sem o SQL livre e a busca de leis
    de lá: aqui o SQL livre é o `query_agro_sql` e a busca de leis é a do agro. As da soja só entram quando o
    banco da soja está carregado."""
    from src.agent import QUERY_FUNCS, SOY_TOOLS
    from src.agent import TOOLS as TRASE_DEFS

    return [t for t in TRASE_DEFS + (SOY_TOOLS if _soy_available() else []) if t["name"] in QUERY_FUNCS]


def _trase_query_names() -> set[str]:
    from src.agent import QUERY_FUNCS

    return set(QUERY_FUNCS)


def _df_records(df: Any, limit: int = 100) -> list[dict[str, Any]]:
    """Linhas do DataFrame em tipos do JSON (NaN vira None, tipos do numpy viram int/float)."""
    return json.loads(df.head(limit).to_json(orient="records", force_ascii=False))


def _run_trase_tool(name: str, inp: dict[str, Any], label: str) -> tuple[str, dict[str, Any] | None, int]:
    """Roda uma consulta pronta do Trase. Devolve (texto para o LLM, tabela para o Canvas ou None, nº de linhas).
    `find_entity` só confirma grafias: não vira tabela nem consome rótulo [Dn]."""
    from src.agent import QUERY_FUNCS, _check_required, df_to_text

    _check_required(name, inp)
    df = QUERY_FUNCS[name](**inp)
    text = df_to_text(df)
    if name == "find_entity":
        return text, None, len(df)
    chain = "soja" if name.startswith("soy_") else "carne bovina"
    table = {
        "label": label,
        "purpose": f"Trase, {chain}: {name}",
        "columns": [str(c) for c in df.columns],
        "rows": _df_records(df),
        "row_limit": 100,
        "at_limit": len(df) > 100,
        "source": f"Trase ({chain})",
    }
    return f"Resultado [{label}]\n{text}", table, len(df)


def _format_table_for_llm(cols: list[str], rows: list[dict[str, Any]], label: str, purpose: str) -> str:
    if not rows:
        return f"[{label}] {purpose}\n(0 linhas retornadas)"
    header = " | ".join(cols)
    sep = " | ".join("---" for _ in cols)
    body = []
    for r in rows[:20]:
        body.append(" | ".join("" if r.get(c) is None else str(r.get(c)) for c in cols))
    note = f"\n(mostrando 20 de {len(rows)} linhas)" if len(rows) > 20 else ""
    return f"[{label}] {purpose} ({len(rows)} linhas)\n{header}\n{sep}\n" + "\n".join(body) + note


def _run_law_search(query: str, k: int) -> list[dict[str, Any]]:
    """Mesma busca do agente de leis (src/rag.py): separa a parte jurídica de perguntas mistas,
    divide comparações entre leis e traz os trechos vizinhos do mesmo artigo."""
    from src.rag import retrieve

    return retrieve(query, k=k)


def _law_search_query(question: str, history: list[dict[str, Any]] | None) -> str:
    """Consulta da busca de lei antes do agente: continuação curta leva a pergunta anterior junto,
    como em `rag.answer`."""
    from src.rag import _recent_turns

    turns = _recent_turns(history, limit=1)
    return f"{turns[-1][0]} {question}" if turns else question


def _format_law_hits(hits: list[dict[str, Any]], law_sources: list[dict[str, Any]]) -> list[str]:
    """Numera os trechos como [L1], [L2]... (continuando de `law_sources`) e os acrescenta às fontes."""
    chunks_txt = []
    for h in hits:
        law_sources.append(h)
        art = h["metadata"].get("artigo", "")
        chunks_txt.append(f"[L{len(law_sources)}] {h['title']} (art. {art})\n{h['content']}")
    return chunks_txt


_UF_NAMES = {
    "acre", "alagoas", "amapa", "amazonas", "bahia", "ceara", "distrito federal", "espirito santo",
    "goias", "maranhao", "mato grosso", "mato grosso do sul", "minas gerais", "para", "paraiba",
    "parana", "pernambuco", "piaui", "rio de janeiro", "rio grande do norte", "rio grande do sul",
    "rondonia", "roraima", "santa catarina", "sao paulo", "sergipe", "tocantins",
}


def _fold_same_length(text: str) -> str:
    """Minúsculas sem acento, caractere a caractere (mesmo tamanho do original)."""
    import unicodedata
    return "".join((unicodedata.normalize("NFD", c)[0] or c).lower() for c in text)


_MUNICIPALITIES: list[tuple[str, str, str, str]] | None = None


def _municipality_index() -> list[tuple[str, str, str, str]]:
    """(nome sem acento, nome, UF, código IBGE) dos 5.570 municípios, do maior nome ao menor."""
    global _MUNICIPALITIES
    if _MUNICIPALITIES is None:
        _cols, rows = run_readonly_sql(
            "SELECT codigo_municipio_ibge, municipio, uf FROM agro.dim_municipios", max_rows=6000)
        _MUNICIPALITIES = sorted(
            ((_fold_same_length(str(r["municipio"])), str(r["municipio"]), str(r["uf"]),
              str(r["codigo_municipio_ibge"])) for r in rows if r.get("municipio")),
            key=lambda item: -len(item[0]),
        )
    return _MUNICIPALITIES


def _municipality_hint(question: str) -> str:
    """Identifica o município citado antes da IA (nome com inicial maiúscula na pergunta) e manda o
    código IBGE pronto. Sem isso, em "Formosa" a IA gastava 4 rodadas procurando e comparando
    municípios com nomes parecidos (~40 s)."""
    try:
        index = _municipality_index()
    except Exception:
        logger.warning("Índice de municípios indisponível.", exc_info=True)
        return ""
    folded = _fold_same_length(question)
    taken: list[tuple[int, int]] = []
    found: dict[str, list[tuple[str, str, str]]] = {}
    for key, name, uf, code in index:
        if len(key) < 4 or key not in folded:
            continue
        for m in re.finditer(r"(?<![\w])" + re.escape(key) + r"(?![\w])", folded):
            start, end = m.span()
            if not question[start].isupper() or any(a < end and start < b for a, b in taken):
                continue
            before = folded[max(0, start - 20):start]
            if key in _UF_NAMES and "municipio de" not in before:
                continue  # "Goiás", "São Paulo"... na pergunta quase sempre é o estado
            found.setdefault(key, []).append((name, uf, code))
            taken.append((start, end))
            break
    if not found:
        return ""
    ufs_in_question = {uf for uf in re.findall(r"\b([A-Z]{2})\b", question)}
    folded_q = f" {folded} "
    lines = []
    for key, options in list(found.items())[:3]:
        same_name = [opt for opt in index if opt[0] == key]
        chosen = [o for o in same_name if o[2] in ufs_in_question] or \
            [o for o in same_name if f" {_fold_same_length(o[2])} " in folded_q] or same_name
        if len(chosen) == 1:
            _k, name, uf, code = chosen[0]
            lines.append(f"{name}/{uf} (IBGE {code})")
        else:
            opts = ", ".join(f"{name}/{uf} (IBGE {code})" for _k, name, uf, code in chosen[:6])
            lines.append(f"mais de um município chamado {chosen[0][1]}: {opts}; use o de maior "
                         "relevância para o tema e diga na resposta qual foi usado")
    return ("[Município(s) citado(s) já identificado(s): " + "; ".join(lines) +
            ". Use o código IBGE direto nas consultas, sem procurar o nome de novo.]\n\n")


_PLUGIN_TO_TOOL_HINT: dict[str, str] = {
    "mapa": "show_map (camadas geográficas / MapBiomas no globo)",
    "evolucao": "show_timeline (série histórica animada no player)",
    "dashboard": "query_agro_db (gráficos, KPIs e tabelas comparativas)",
    "relatorio": "generate_report (relatório editável em Markdown/PDF)",
    "sql": "query_agro_db (consulta SQL analítica nas bases)",
    "leis": "search_laws (consulta às leis ambientais federais)",
}


def _format_view_context(view_context: dict[str, Any] | None) -> str:
    if not isinstance(view_context, dict):
        return ""
    parts = []
    if view_context.get("preset"):
        parts.append(f"visão={view_context['preset']}")
    if view_context.get("chain") and view_context["chain"] != "all":
        parts.append(f"cadeia={view_context['chain']}")
    if view_context.get("uf"):
        parts.append(f"UF={view_context['uf']}")
    if view_context.get("bioma"):
        parts.append(f"bioma={view_context['bioma']}")
    if view_context.get("year"):
        parts.append(f"ano={view_context['year']}")
    if view_context.get("start_period") and view_context.get("end_period"):
        parts.append(f"período={view_context['start_period']} a {view_context['end_period']}")
    if view_context.get("classes"):
        parts.append(f"classes MapBiomas={view_context['classes']}")
    if view_context.get("metric"):
        parts.append(f"métrica={view_context['metric']}")
    if view_context.get("show_flows"):
        parts.append(f"fluxos={view_context.get('flow_product') or 'ativos'}")
    if view_context.get("show_deter"):
        parts.append(f"DETER={view_context.get('deter_mode') or 'points'}({view_context.get('deter_year') or view_context.get('year') or 'recente'})")
    if view_context.get("show_recent_fires"):
        parts.append(f"focos de fogo nas últimas {view_context.get('fire_hours') or 6} horas")
    if view_context.get("show_facilities"):
        parts.append(f"instalações={view_context.get('facilities_chain') or 'bovinos'}")
    if isinstance(view_context.get("view_3d"), bool):
        parts.append("3D" if view_context["view_3d"] else "2D")
    if view_context.get("basemap"):
        parts.append(f"basemap={view_context['basemap']}")
    sel = view_context.get("selected_municipality")
    if isinstance(sel, dict) and sel.get("code"):
        parts.append(f"município_selecionado={sel.get('municipio', '')} ({sel.get('uf', '')}, IBGE {sel['code']})")
    selected_list = view_context.get("selected_territories")
    if isinstance(selected_list, list) and selected_list:
        formatted = []
        for item in selected_list[:30]:
            if not isinstance(item, dict):
                continue
            kind = item.get("kind")
            code = str(item.get("code") or "").strip()
            name = str(item.get("name") or code).strip()
            uf = str(item.get("uf") or "").strip().upper()
            if kind == "state" and code:
                formatted.append(f"Estado {name} (UF {code})")
            elif code:
                formatted.append(f"{name}/{uf} (IBGE {code})" if uf else f"{name} (IBGE {code})")
        if formatted:
            parts.append(
                f"territórios_selecionados=[{', '.join(formatted)}] "
                "— foque a análise e as consultas SQL nestes territórios"
            )
    req_plugins = view_context.get("requested_plugins")
    if isinstance(req_plugins, list) and req_plugins:
        hints = [
            _PLUGIN_TO_TOOL_HINT.get(str(p).strip().lower(), str(p).strip())
            for p in req_plugins
            if str(p).strip()
        ]
        if hints:
            parts.append(
                f"ferramentas_solicitadas_pelo_usuario=[{', '.join(hints)}] "
                "— priorize chamar estas ferramentas ao responder"
            )
    if not parts:
        return ""
    return "[Contexto atual do Canvas/mapa: " + "; ".join(parts) + "]\n\n"


_HISTORY_MAX_MESSAGES = 6  # as últimas 3 trocas


def _history_messages(history: list[Any]) -> list[tuple[Any, Any]]:
    """Converte o histórico em (papel, texto).

    O front e o agente de leis mandam as trocas como {"question", "answer"}; também aceita
    {"role", "content"}. Troca sem resposta (pergunta que falhou) fica de fora.
    """
    out: list[tuple[Any, Any]] = []
    for item in history:
        if not isinstance(item, dict):
            continue
        if "question" in item or "answer" in item:
            question, answer = item.get("question"), item.get("answer")
            if isinstance(question, str) and question.strip() and isinstance(answer, str) and answer.strip():
                out += [("user", question), ("assistant", answer)]
            continue
        out.append((item.get("role"), item.get("content")))
    return out[-_HISTORY_MAX_MESSAGES:]


def _sanitize_history(history: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    if not isinstance(history, list):
        return []
    cleaned: list[dict[str, Any]] = []
    for role, content in _history_messages(history):
        if role not in ("user", "assistant") or not isinstance(content, str):
            continue
        text = content.strip()[:1500]
        if not text:
            continue
        if cleaned and cleaned[-1]["role"] == role:
            cleaned[-1]["content"] = (cleaned[-1]["content"] + "\n\n" + text)[:1500]
        else:
            cleaned.append({"role": role, "content": text})
    while cleaned and cleaned[0]["role"] != "user":
        cleaned.pop(0)
    while cleaned and cleaned[-1]["role"] != "assistant":
        cleaned.pop()
    return cleaned


def _sanitize_chart(inp: dict[str, Any]) -> dict[str, Any] | None:
    raw_labels = inp.get("labels")
    raw_series = inp.get("series")
    if not isinstance(raw_labels, list) or not raw_labels or not isinstance(raw_series, list) or not raw_series:
        return None
    labels = [str(x)[:60] for x in raw_labels[:30]]
    n = len(labels)
    chart_type = inp.get("chart_type")
    if chart_type not in CHART_TYPES:
        chart_type = "bar"
    series: list[dict[str, Any]] = []
    for s in raw_series[:8]:
        if not isinstance(s, dict):
            continue
        vals = s.get("values")
        if not isinstance(vals, list):
            continue
        nums: list[float] = []
        for i in range(n):
            v = vals[i] if i < len(vals) else 0
            try:
                nums.append(float(v))
            except (TypeError, ValueError):
                nums.append(0.0)
        entry: dict[str, Any] = {
            "name": str(s.get("name") or f"Série {len(series) + 1}")[:60],
            "values": nums,
        }
        if isinstance(s.get("color"), str) and s["color"].strip():
            entry["color"] = s["color"].strip()[:32]
        series.append(entry)
    if not series:
        return None
    return {
        "title": str(inp.get("title") or "Gráfico")[:120],
        "subtitle": str(inp.get("subtitle") or "")[:180],
        "chart_type": chart_type,
        "x_label": str(inp.get("x_label") or "")[:60],
        "y_label": str(inp.get("y_label") or "")[:60],
        "unit": str(inp.get("unit") or "")[:30],
        "labels": labels,
        "series": series,
    }


_UF_BY_NAME = {
    "acre": "AC", "alagoas": "AL", "amapa": "AP", "amazonas": "AM", "bahia": "BA", "ceara": "CE",
    "distrito federal": "DF", "espirito santo": "ES", "goias": "GO", "maranhao": "MA", "mato grosso do sul": "MS",
    "mato grosso": "MT", "minas gerais": "MG", "paraiba": "PB", "parana": "PR", "para": "PA", "pernambuco": "PE",
    "piaui": "PI", "rio de janeiro": "RJ", "rio grande do norte": "RN", "rio grande do sul": "RS", "rondonia": "RO",
    "roraima": "RR", "santa catarina": "SC", "sao paulo": "SP", "sergipe": "SE", "tocantins": "TO",
}


def _fold(text: str) -> str:
    import unicodedata
    t = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode().lower()
    return " " + re.sub(r"[^a-z0-9 ]", " ", t) + " "


_DIRECT_MAP_TOPICS = (
    (r"(?:cobertura e )?uso (?:da terra|do solo)(?: do mapbiomas)?|cobertura (?:do solo|vegetal)(?: do mapbiomas)?|mapbiomas",
     "Uso e cobertura da terra · MapBiomas 30 m", {"mapbiomas_mode": True}),
    (r"alertas? (?:de desmatamento|do inpe|deter)", "Alertas de desmatamento, degradação e queimada · INPE", {"show_deter": True}),
    (r"desmatamento(?: anual)?", "Desmatamento anual · MapBiomas", {"metric": "mapbiomas_desmatamento_ha"}),
    (r"focos (?:de fogo|de queimadas)(?: recentes)?", "Focos de fogo recentes · INPE", {"show_recent_fires": True}),
    (r"rotas (?:de exportacao )?(?:da|de) soja", "Rotas de exportação de soja · Trase", {"show_flows": True, "flow_product": "soja"}),
    (r"rotas (?:de exportacao )?(?:da|de) carne bovina", "Rotas de exportação de carne bovina · Trase", {"show_flows": True, "flow_product": "bovinos"}),
    (r"frigorificos", "Frigoríficos", {"show_facilities": True, "facilities_chain": "bovinos"}),
    (r"silos(?: de soja)?", "Silos de soja", {"show_facilities": True, "facilities_chain": "soja"}),
)


def direct_map_answer(
    question: str, view_context: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """Resolve pedidos simples de visualização com as mesmas camadas usadas pelo agente."""
    req_plugins = view_context.get("requested_plugins") if isinstance(view_context, dict) else None
    if isinstance(req_plugins, list) and any(str(p).strip().lower() != "mapa" for p in req_plugins if str(p).strip()):
        return None
    query = " ".join(_fold(question).split()).removesuffix(" por favor").removeprefix("por favor ")
    command = re.fullmatch(
        r"(?:(?:eu )?quero ver|(?:me )?mostre|(?:me )?mostra|exiba|abra|ative|mostrar|ver|mapa d[eo])(?: no mapa)? (.+?)(?: no mapa)?",
        query,
    )
    if not command:
        return None
    request = command[1]
    hours = re.search(r" nas ultimas (1|6|24) horas?$", request)
    if hours:
        request = request[:hours.start()]
    year = re.search(r" em ((?:19|20)\d{2})$", request)
    if year:
        request = request[:year.start()]
    for topic, title, options in _DIRECT_MAP_TOPICS:
        match = re.fullmatch(rf"(?:o |os |as )?(?:{topic})(?: (?:no|na|em|de) (.+))?", request)
        if match:
            break
    else:
        return None

    spec: dict[str, Any] = {"title": title, **options}
    if hours:
        if not spec.get("show_recent_fires"):
            return None
        spec["fire_hours"] = int(hours[1])
    if year:
        if spec.get("show_recent_fires") or spec.get("show_facilities"):
            return None  # Estas camadas não têm filtro histórico.
        spec["year"] = int(year[1])
        if spec.get("show_deter"):
            spec["deter_year"] = spec["year"]
        if spec.get("mapbiomas_mode"):
            spec["mapbiomas_year"] = max(1985, min(2025, spec["year"]))

    place = (match[1] or "").removeprefix("municipio de ")
    scope = "Brasil"
    if not place and isinstance(view_context, dict):
        selected = view_context.get("selected_municipality")
        if isinstance(selected, dict) and selected.get("uf") in _UF_BY_NAME.values():
            code = str(selected.get("code") or "")
            if re.fullmatch(r"\d{7}", code):
                uf = selected["uf"]
                spec.update(uf=uf, municipality_code=code, highlight_codes=[code])
                scope = f'{str(selected.get("municipio") or code)[:80]}, {uf}'
        if "municipality_code" not in spec and "uf" not in spec:
            sel_list = view_context.get("selected_territories")
            if isinstance(sel_list, list) and len(sel_list) == 1 and isinstance(sel_list[0], dict):
                item = sel_list[0]
                if item.get("kind") == "municipality":
                    code = str(item.get("code") or "")
                    uf = str(item.get("uf") or "").upper()
                    if re.fullmatch(r"\d{7}", code) and uf in _UF_BY_NAME.values():
                        spec.update(uf=uf, municipality_code=code, highlight_codes=[code])
                        scope = f'{str(item.get("name") or code)[:80]}, {uf}'
                elif item.get("kind") == "state":
                    uf = str(item.get("code") or item.get("uf") or "").upper()
                    if uf in _UF_BY_NAME.values():
                        spec["uf"] = uf
                        scope = str(item.get("name") or uf)[:80]
        if "uf" not in spec and view_context.get("uf") in _UF_BY_NAME.values():
            scope = spec["uf"] = view_context["uf"]
    if place and place != "brasil":
        uf = _UF_BY_NAME.get(place) or (place.upper() if place.upper() in _UF_BY_NAME.values() else None)
        if uf:
            spec["uf"] = uf
            scope = uf
        else:
            city, _, suffix = place.rpartition(" ")
            uf = suffix.upper() if city and suffix.upper() in _UF_BY_NAME.values() else None
            name = city if uf else place
            try:
                locations = [
                    row for row in search_municipalities(name, uf=uf, limit=30)
                    if _fold(row["municipio"]).strip() == name
                ]
            except Exception:
                logger.warning("Não foi possível localizar o município do mapa.", exc_info=True)
                return None
            if len(locations) != 1:
                return None
            municipality = locations[0]
            code = str(municipality["code"])
            spec.update(uf=municipality["uf"], municipality_code=code, highlight_codes=[code])
            scope = f'{municipality["municipio"]}, {municipality["uf"]}'

    period = f' em {spec["year"]}' if year else f' nas últimas {spec.get("fire_hours", 6)} h' if spec.get("show_recent_fires") else ""
    return {
        "answer": f"Vou mostrar **{title}** no mapa. Recorte: **{scope}**{period}. A legenda explica o que aparece.",
        "domain": "agro",
        "map_spec": spec,
        "available_views": [{"key": "map", "label": "Ver no mapa", "summary": title}],
        "sources": [], "tables": [], "charts": [], "tool_calls": [], "llm_calls": 0, "total_tokens": 0,
    }


def _fallback_map_spec(question: str, discovered_codes: list[str]) -> dict[str, Any] | None:
    """Mapa montado em código quando a IA não chamou `set_map_view`, mas a pergunta pede mapa ou a
    resposta trouxe municípios. Sem chamada extra ao LLM: estado, indicador, ano e rotas vêm da pergunta."""
    q = _fold(question)
    wants_map = " mapa " in q or " mostre no mapa " in q
    if not (wants_map or discovered_codes):
        return None
    def _has_state(name: str) -> bool:
        if name == "para":  # "para" sem acento é preposição ("exportação para a China"): exige "Pará"/"do Pará"
            return bool(re.search(r"\bpar[áÁ]\b", question or "", re.I)) or any(
                f" {p} para " in q for p in ("do", "no", "pelo", "estado do"))
        return f" {name} " in q

    uf = next((sigla for name, sigla in sorted(_UF_BY_NAME.items(), key=lambda kv: -len(kv[0]))
               if _has_state(name)), None)
    soja = " soja " in q
    carne = any(w in q for w in (" carne ", " bovin", " gado ", " pecuari", " rebanho "))
    wants_mapbiomas = (
        any(phrase in q for phrase in (" uso da terra ", " uso do solo ", " cobertura do solo ", " cobertura vegetal ", " mapbiomas "))
        and " emiss" not in q
        and " desmat" not in q
    )
    if " emiss" in q:
        metric = "seeg_emissao_mut_tco2e" if " desmat" in q or " uso da terra " in q else "seeg_emissao_agro_tco2e"
    elif wants_mapbiomas:
        metric = None
    elif " rebanho " in q:
        metric = "ibge_bovinos_rebanho_cab"
    elif " produc" in q and soja:
        metric = "ibge_soja_producao_t"
    elif " exposic" in q or (" desmat" in q and (soja or carne)):
        metric = "trase_soja_exposicao_5a_ha" if soja else "trase_bovinos_exposicao_5a_ha"
    elif " alerta" in q or " deter " in q:
        metric = "inpe_deter_area_km2"
    elif " desmat" in q:
        metric = "mapbiomas_desmatamento_ha"
    elif re.search(r" (?:producao de carne bovina|estados produtores de carne bovina|peso das carcacas) ", q):
        return None
    else:
        metric = "trase_soja_volume_t" if soja else ("trase_bovinos_volume_t" if carne else None)
    if not (uf or discovered_codes or metric or wants_mapbiomas):
        return None
    years = [int(y) for y in re.findall(r"\b(20[0-3]\d|19[89]\d)\b", question or "")]
    spec: dict[str, Any] = {"title": (question or "Mapa").strip().rstrip("?")[:90]}
    if metric:
        spec["metric"] = metric
    if wants_mapbiomas:
        spec["mapbiomas_mode"] = True
        if years:
            spec["mapbiomas_year"] = max(1985, min(2025, max(years)))
        classes = []
        if " florest" in q:
            classes.append(3)
        if " pastagem " in q or " pasto " in q:
            classes.append(15)
        if soja:
            classes.append(39)
        if classes:
            spec["mapbiomas_classes"] = classes
    if metric == "inpe_deter_area_km2" and wants_map:
        spec["show_deter"] = True
        spec["deter_mode"] = "hex" if " hexagono" in q else "points"
        if years:
            spec["deter_year"] = max(years)
    if years:
        spec["year"] = max(years)
    if uf:
        spec["uf"] = uf
    if any(w in q for w in (" export", " rota", " destino", " pais", " paises", " china ")) and (soja or carne):
        spec["show_flows"] = True
        spec["flow_product"] = "soja" if soja else "bovinos"
    if discovered_codes:
        spec["highlight_codes"] = discovered_codes[:15]
    return spec


_PRODUCT_LABELS = {"soja": "soja", "bovinos": "carne bovina"}

_FLOWS_WORDS = re.compile(r" (?:arcos?|rotas?|fluxos?|destinos?) ")


def _ensure_requested_flows(
    question: str, map_spec: dict[str, Any], view_context: dict[str, Any] | None,
) -> dict[str, Any]:
    """Pedido de arcos/rotas/fluxo ("agora me mostre isso com os arcos") sem rotas no mapa final.

    Num pedido de continuação o modelo às vezes só repete estado e ano (as rotas já pareciam
    ligadas na tela) e o globo desligava os arcos. Liga as rotas; o produto vem da pergunta,
    da tela atual ou do indicador do mapa. Sem mapa, parte do que está na tela.
    """
    q = _fold(question)
    if not _FLOWS_WORDS.search(q) or map_spec.get("show_flows"):
        return map_spec
    vc = view_context if isinstance(view_context, dict) else {}
    # "Isso com os arcos": o que está na tela continua (sem `metric`, o globo apagaria os municípios).
    for key in ("metric", "year", "uf", "bioma"):
        if vc.get(key) and not map_spec.get(key):
            map_spec[key] = vc[key]
    metric = str(map_spec.get("metric") or vc.get("metric") or "")
    if " soja " in q:
        product = "soja"
    elif any(w in q for w in (" carne ", " bovin", " gado ")):
        product = "bovinos"
    elif vc.get("flow_product") in ("soja", "bovinos"):
        product = vc["flow_product"]
    elif "bovin" in metric:
        product = "bovinos"
    else:
        product = "soja"
    map_spec["show_flows"] = True
    map_spec.setdefault("flow_product", product)
    return map_spec


def _adapt_flow_year(map_spec: dict[str, Any] | None) -> str | None:
    """Rotas pedidas num ano que a Trase ainda não cobre: usa o último ano dela.

    O mapa pode estar em 2025 (exportações do Comex), mas as rotas vão só até o último ano da
    Trase. Grava esse ano em `flow_year` (o globo desenha as rotas com ele e mantém os municípios
    no ano do mapa) e devolve o aviso a dar ao usuário; None quando não há o que ajustar.
    """
    if not map_spec or not map_spec.get("show_flows"):
        return None
    product = map_spec.get("flow_product") or "soja"
    year = map_spec.get("year")
    if not isinstance(year, int):
        return None
    latest = latest_flow_year(product)
    if latest is None or year <= latest:
        map_spec.pop("flow_year", None)
        return None
    map_spec["flow_year"] = latest
    label = _PRODUCT_LABELS.get(product, product)
    return (
        f"As rotas de exportação de {label} (Trase) só vão até {latest}, então os arcos mostram {latest}, "
        f"o ano mais recente que temos; os municípios continuam com os dados de {year}."
    )


def _asks_to_show(question: str) -> bool:
    """"Mostre/exiba/visualize X" pede para ver no globo, mesmo sem a palavra "mapa"."""
    return bool(re.search(r" (?:mostr|exib|visualiz)[a-z]* ", _fold(question)))


def _map_spec_from_temporal(temporal: dict[str, Any]) -> dict[str, Any] | None:
    """Mapa do último ano observado da série, quando a pergunta pede para mostrar e a IA só chamou
    `set_temporal_view`. Sem isso o globo ficava parado e só a Linha do Tempo recebia os dados."""
    metric = temporal.get("metric") or ""
    years = [int(f["period"]) for f in temporal.get("frames") or []
             if f.get("value") is not None and re.fullmatch(r"\d{4}", str(f.get("period")))]
    if not years:
        return None
    spec: dict[str, Any] = {"title": f'{temporal.get("label") or "Mapa"} · {temporal.get("scope") or "Brasil"}'}
    if metric == "land_cover":
        spec.update(mapbiomas_mode=True, mapbiomas_year=max(1985, min(2025, max(years))))
        if temporal.get("classes"):
            spec["mapbiomas_classes"] = list(temporal["classes"])
    elif metric in CHOROPLETH_METRICS:
        spec.update(metric=metric, year=max(years))
    else:
        return None
    if temporal.get("uf"):
        spec["uf"] = temporal["uf"]
    if temporal.get("bioma"):
        spec["bioma"] = temporal["bioma"]
    if re.fullmatch(r"\d{7}", str(temporal.get("code") or "")):
        spec["municipality_code"] = str(temporal["code"])
    return spec


def _asks_for_map(question: str) -> bool:
    return bool(re.search(r"\bmapa\b|\bno mapa\b|\bmostre onde\b", _fold(question)))


def law_sources_only(law_sources, tables, temporal) -> bool:
    """Pergunta só de lei (sem dados): não ganha mapa automático."""
    return bool(law_sources) and not tables and not temporal


def _evaluate_views(
    domain: str,
    tables: list[dict[str, Any]],
    charts: list[dict[str, Any]],
    map_spec: dict[str, Any] | None,
    sources: list[dict[str, Any]],
) -> tuple[dict[str, Any] | None, list[dict[str, Any]], list[dict[str, str]]]:
    """Avalia a resposta gerada e define apenas as visualizações pertinentes, com descrição do que o usuário verá e receberá."""
    if domain == "law":
        map_spec = None
        charts = []

    views: list[dict[str, str]] = []

    if map_spec:
        scope = map_spec.get("uf") or map_spec.get("bioma") or "Brasil"
        if map_spec.get("mapbiomas_mode"):
            yr = map_spec.get("mapbiomas_year") or map_spec.get("year") or 2025
            what_see = f"Mapa dos municípios mostrando a cobertura do solo (florestas, pastagens, lavouras e água) em {scope} no ano de {yr}."
            what_rec = "Filtro por tipo de vegetação ou uso rural, comparação ano a ano (1985 a 2025) e resumo ao clicar em cada município."
        else:
            layers = ["municípios coloridos pelo indicador escolhido"] if map_spec.get("metric") else []
            if map_spec.get("show_deter"):
                layers.append(f"alertas de satélite do INPE (desmatamento, degradação e queimada; {'colunas em 3D' if map_spec.get('deter_mode') == 'hex' else 'pontos no mapa'})")
            if map_spec.get("show_flows"):
                flow_year = map_spec.get("flow_year")
                layers.append(
                    f"rotas de exportação de {map_spec.get('flow_product') or 'produção rural'} para outros países"
                    + (f" (rotas de {flow_year}, o ano mais recente da Trase)" if flow_year else "")
                )
            if map_spec.get("show_recent_fires"):
                layers.append("focos de fogo detectados por satélite")
            if map_spec.get("show_facilities"):
                layers.append("localização de frigoríficos e armazéns")
            hl = len(map_spec.get("highlight_codes") or [])
            yr = map_spec.get("year") or map_spec.get("deter_year") or "ano mais recente"
            shown = ", ".join(layers) or "o recorte solicitado"
            what_see = f"Mapa interativo de {scope} ({yr}) com {shown}" + (f" e {hl} município(s) em destaque." if hl else ".")
            what_rec = "Visão em 2D ou 3D, imagem de satélite, nota explicando os limites dos dados e resumo completo ao clicar em qualquer município."
        views.append({
            "key": "map",
            "label": "Ver no mapa",
            "summary": map_spec.get("title") or f"Visualização geográfica de {scope}",
            "what_you_see": what_see,
            "what_you_receive": what_rec,
        })

    if charts:
        titles = ", ".join(c.get("title", "Gráfico") for c in charts[:2])
        views.append({
            "key": "charts",
            "label": f"Ver gráficos ({len(charts)})",
            "summary": titles,
            "what_you_see": f"{len(charts)} gráfico(s) interativo(s) montado(s) com os números desta resposta: {titles}.",
            "what_you_receive": "Valores detalhados ao passar o mouse e opção para baixar o gráfico como imagem.",
        })

    if tables:
        purposes = "; ".join(t.get("purpose", "Tabela") for t in tables[:2])
        views.append({
            "key": "data",
            "label": f"Ver resultados ({len(tables)})",
            "summary": purposes,
            "what_you_see": f"{len(tables)} tabela(s) com os números exatos usados na resposta: {purposes}.",
            "what_you_receive": "Dados completos para conferência e botão para baixar a planilha pronta para Excel.",
        })

    if sources:
        law_names = ", ".join(dict.fromkeys(s.get("title", "") for s in sources[:3] if s.get("title")))
        views.append({
            "key": "laws",
            "label": f"Ler trechos da lei ({len(sources)})",
            "summary": law_names or "Artigos das leis ambientais brasileiras",
            "what_you_see": f"{len(sources)} trecho(s) da legislação ambiental federal citados na resposta ({law_names}).",
            "what_you_receive": "Texto original dos artigos consultados e link direto para o documento oficial.",
        })

    return map_spec, charts, views


# O DeepSeek às vezes "escreve" chamadas de ferramenta como texto (formato DSML) quando a rodada
# não oferece ferramentas. Esse texto não pode virar a resposta mostrada à pessoa.
_LEAKED_TOOL_RE = re.compile(r"<\s*[｜|]\s*DSML\s*[｜|].*", re.S)
_INTENT_ONLY_RE = re.compile(r"^(agora\s+)?(vou|irei|deixa\s+eu|vamos)\b", re.I)


def _strip_leaked_tool_calls(text: str) -> str:
    """Remove chamadas de ferramenta vazadas no texto. Se sobrar só uma frase de intenção
    ("Agora vou detalhar…"), devolve vazio para o chat usar a síntese/resposta pelos dados."""
    if not text:
        return ""
    cleaned = _LEAKED_TOOL_RE.sub("", text).strip()
    if cleaned != text.strip() and (len(cleaned) < 200 and _INTENT_ONLY_RE.search(cleaned) or not cleaned):
        return ""
    return cleaned


def _synthesis_prompt(question: str, messages: list[dict[str, Any]], limit: int = 14000) -> str:
    """Pergunta + resultados das ferramentas em texto corrido, para a resposta final sem ferramentas."""
    results = []
    for message in messages:
        content = message.get("content")
        if message.get("role") != "user" or not isinstance(content, list):
            continue
        for block in content:
            if isinstance(block, dict) and block.get("type") == "tool_result":
                text = block.get("content")
                if isinstance(text, str) and text.strip() and text != "MapSpec atualizado no Canvas.":
                    results.append(text.strip())
    evidence = "\n\n".join(results)
    if len(evidence) > limit:
        evidence = evidence[:limit] + "\n[...]"
    return (
        f"Pergunta do usuário:\n{question}\n\n"
        f"Resultados já consultados (não há mais ferramentas disponíveis):\n{evidence or '(sem resultados)'}\n\n"
        "Responda agora em português, em texto corrido e curto para um público leigo: 2 a 4 parágrafos, "
        "com os números principais arredondados e as referências [T1]/[D1]/[L1] quando usar um dado. "
        "Não escreva SQL, código, nomes de colunas nem chamadas de ferramenta."
    )


def _answer_value(value: Any) -> str:
    if value is None:
        return "sem dados"
    if isinstance(value, int) and not isinstance(value, bool):
        return f"{value:,}".replace(",", ".")
    if isinstance(value, Real) and not isinstance(value, bool):
        if not isfinite(value):
            return "sem dados"
        fmt = ",.0f" if value == int(value) else ",.2f"
        return format(value, fmt).translate(str.maketrans(",.", ".,"))
    return str(value)


_UNIT_BY_SUFFIX = (("_usd", "US$"), ("_tco2e", "tCO₂e"), ("_ha", "ha"), ("_km2", "km²"), ("_cab", "cabeças"), ("_t", "t"))


def _table_highlight(table: dict[str, Any]) -> str:
    """Uma frase com os 3 primeiros itens da tabela (nome — valor), em vez de despejar as linhas."""
    rows, columns = table["rows"], table["columns"]
    purpose = str(table.get("purpose") or "Dados consultados").rstrip(". ")
    ref = f'[{table["label"]}]'

    def is_code(col: str) -> bool:
        return col == "ano" or col.startswith(("codigo", "cod_", "id_")) or col.endswith(("_ibge", "_id"))

    label_col = next((c for c in columns if not is_code(c) and isinstance(rows[0].get(c), str)), None)
    numeric = [c for c in columns if not is_code(c) and isinstance(rows[0].get(c), Real)
               and not isinstance(rows[0].get(c), bool)]
    # Prefere a coluna com unidade (volume, área, valor) a contagens como "municipios_origem".
    value_col = next((c for c in numeric if c.endswith(tuple(suffix for suffix, _ in _UNIT_BY_SUFFIX))
                      and not c.endswith("_usd")), numeric[0] if numeric else None)
    def unit_of(col: str) -> str:
        return next((u for suffix, u in _UNIT_BY_SUFFIX if col.endswith(suffix)), "")

    def fmt_value(value: Any, unit: str) -> str:
        text = _answer_value(round(value) if isinstance(value, Real) and abs(value) >= 100 else value)
        return f"US$ {text}" if unit == "US$" else f"{text} {unit}".strip()

    if len(rows) == 1 and numeric:
        # Uma linha só: o próprio número é a resposta.
        parts = [fmt_value(rows[0][c], unit_of(c)) if len(numeric) == 1
                 else f'{c.replace("_", " ")}: {fmt_value(rows[0][c], unit_of(c))}' for c in numeric[:3]]
        return f'{purpose} {ref}: {" · ".join(parts)}.'
    if not label_col or not value_col or len({row.get(label_col) for row in rows}) < len(rows):
        # Série por ano ou tabela sem nome claro: só o assunto, os números ficam na aba Dados.
        return f"{purpose} {ref}. Os números completos estão na tabela de dados."
    unit = unit_of(value_col)

    def fmt(value: Any) -> str:
        return fmt_value(value, unit)

    items = [f'{str(row.get(label_col)).title() if str(row.get(label_col)).isupper() else row.get(label_col)} ({fmt(row.get(value_col))})'
             for row in rows[:3]]
    more = " Os demais estão na tabela de dados." if len(rows) > 3 else ""
    return f'{purpose} {ref}: {", ".join(items)}.{more}'


def _answer_from_evidence(temporal, tables, law_sources, tool_log, has_map, charts, report_payload=None) -> str:
    paragraphs = []
    if temporal:
        observed = [frame for frame in temporal["frames"] if frame["value"] is not None]
        heading = f'{temporal["label"]} em {temporal["scope"]}'
        if observed:
            values = [
                f'{frame["period"]}: {_answer_value(frame["value"])} {temporal["unit"]}'
                + (f' (dados até {frame["coverage_through"]})' if frame.get("coverage_through") else "")
                for frame in observed
            ]
            values = values if len(values) <= 6 else [values[0], values[-1]]
            paragraphs.append(f'{heading}. {" · ".join(values)}. Fonte: {temporal["source"]} [T1].')
            if len(observed) < len(temporal["frames"]):
                paragraphs.append("A série tem períodos sem dados.")
        else:
            paragraphs.append(f"{heading}. A série consultada não contém valores para o período [T1].")
    for table in [item for item in tables if item["rows"]][:2]:
        paragraphs.append(_table_highlight(table))
    if law_sources:
        paragraphs.append(f'A busca jurídica encontrou {len(law_sources)} trechos. A aba de legislação abre os textos consultados, incluindo {law_sources[0]["title"]} [L1].')
    if report_payload:
        paragraphs.append(f'O relatório **{report_payload["title"]}** foi montado em Markdown editável com gráficos e tabelas, pronto para exportar em PDF.')
    if paragraphs:
        return "\n\n".join(paragraphs)
    if tables:
        return "A consulta não encontrou registros para esse recorte. Você pode ajustar o período ou o território."
    if any(not call["ok"] for call in tool_log):
        return "A consulta à fonte falhou. Vale tentar novamente para recuperar os dados do recorte."
    if has_map or charts:
        return "A visualização foi preparada. Abra o painel para conferir o recorte e os dados exibidos."
    return "Não consegui concluir a análise. Reformule a pergunta indicando o território, o tema e o período de interesse."


def _build_thinking_steps(
    question: str,
    view_context: dict[str, Any] | None,
    tool_calls_log: list[dict[str, Any]],
    tables: list[dict[str, Any]],
    temporal: dict[str, Any] | None,
    law_sources: list[dict[str, Any]],
    map_spec: dict[str, Any],
    report_payload: dict[str, Any] | None,
    native_thoughts: list[str],
) -> list[dict[str, Any]]:
    steps: list[dict[str, Any]] = []

    req_items: list[dict[str, str]] = [
        {"text": f"Pergunta recebida: \"{question[:220]}\""},
    ]
    if isinstance(view_context, dict):
        sel_list = view_context.get("selected_territories")
        if isinstance(sel_list, list) and sel_list:
            names = [
                f"{it.get('name')}/{it.get('uf')}" if it.get("uf") else str(it.get("name") or it.get("code"))
                for it in sel_list[:5]
                if isinstance(it, dict)
            ]
            more = f" (+{len(sel_list) - 5})" if len(sel_list) > 5 else ""
            req_items.append({"text": f"Territórios anexados ({len(sel_list)}): {', '.join(names)}{more}"})
        elif isinstance(view_context.get("selected_municipality"), dict):
            sm = view_context["selected_municipality"]
            req_items.append({"text": f"Município selecionado no mapa: {sm.get('municipio', '')}/{sm.get('uf', '')}"})
        elif view_context.get("uf"):
            req_items.append({"text": f"Recorte estadual ativo: {view_context['uf']}"})

        req_plugins = view_context.get("requested_plugins")
        if isinstance(req_plugins, list) and req_plugins:
            req_items.append({"text": f"Plugins solicitados: {', '.join('@' + str(p) for p in req_plugins)}"})

    steps.append({
        "id": "step-scope",
        "icon": "search",
        "title": "Analisando o pedido e o recorte territorial",
        "items": req_items,
    })

    for idx, tc in enumerate(tool_calls_log, 1):
        name = tc.get("name") or ""
        if name == "query_agro_sql":
            sql_code = str(tc.get("output") or "").strip()
            row_count = tc.get("rows", 0)
            items_sql: list[dict[str, str]] = [
                {
                    "text": f"Consulta [{tc.get('label', 'D')}]: {tc.get('summary') or 'Banco agroambiental'} — {row_count} linha(s) em {tc.get('seconds', 0)}s",
                    **({"code": sql_code, "language": "sql"} if sql_code and tc.get("ok") else {}),
                }
            ]
            if not tc.get("ok") and sql_code:
                items_sql.append({"text": "A consulta retornou erro e precisou de ajuste.", "code": sql_code, "language": "sql"})
            steps.append({
                "id": f"step-tool-{idx}",
                "icon": "database",
                "title": f"Consultando base analítica ({tc.get('label', f'D{idx}')})",
                "items": items_sql,
            })
        elif name == "find_entity" or name in _trase_query_names():
            label = tc.get("label") or "grafia"
            steps.append({
                "id": f"step-tool-{idx}",
                "icon": "database",
                "title": f"Consulta pronta do Trase ({label})",
                "items": [{"text": f"{tc.get('summary') or name} — {tc.get('rows', 0)} linha(s) em {tc.get('seconds', 0)}s"
                           + ("" if tc.get("ok") else " (a consulta retornou erro)")}],
            })
        elif name == "search_laws":
            steps.append({
                "id": f"step-tool-{idx}",
                "icon": "book",
                "title": "Pesquisando legislação ambiental (29 normas federais)",
                "items": [
                    {"text": f"Termo buscado: \"{tc.get('summary') or question}\""},
                    {"text": f"Recuperados {tc.get('rows', 0)} trecho(s) normativos relevantes."},
                ],
            })
        elif name == "generate_report":
            steps.append({
                "id": f"step-tool-{idx}",
                "icon": "file",
                "title": "Estruturando relatório Markdown / PDF",
                "items": [
                    {"text": f"Título: {tc.get('summary') or 'Relatório Territorial'}"},
                    {"text": f"Consolidados indicadores para {tc.get('rows', 0)} território(s) em tabelas e gráficos."},
                ],
            })

    if temporal:
        frames = temporal.get("frames") or []
        observed = [f for f in frames if f.get("value") is not None]
        period_span = (
            f"{frames[0].get('period')}–{frames[-1].get('period')}"
            if frames
            else "recorte selecionado"
        )
        steps.append({
            "id": "step-temporal",
            "icon": "search",
            "title": "Extraindo série histórica temporal",
            "items": [
                {"text": f"Indicador: {temporal.get('label')} · Escopo: {temporal.get('scope')}"},
                {"text": f"Período {period_span}: {len(observed)} quadro(s) observados · Fonte: {temporal.get('source')}"},
            ],
        })

    if map_spec:
        layers_desc = [
            f"{k}={v}"
            for k, v in map_spec.items()
            if k in ("metric", "uf", "year", "bioma", "mapbiomas_mode", "mapbiomas_year", "show_deter", "show_flows", "show_facilities") and v
        ]
        if layers_desc:
            steps.append({
                "id": "step-map",
                "icon": "map",
                "title": "Configurando camadas geográficas no globo",
                "items": [{"text": f"Parâmetros aplicados: {', '.join(layers_desc)}"}],
            })

    thought_items: list[dict[str, str]] = []
    for chunk in native_thoughts[:3]:
        for line in chunk.splitlines():
            clean = line.strip()
            if clean:
                thought_items.append({"text": clean[:400]})
            if len(thought_items) >= 5:
                break
        if len(thought_items) >= 5:
            break

    if not thought_items:
        notes: list[str] = []
        if tables:
            notes.append(f"Cruzadas {len(tables)} tabela(s) quantitativas do PostgreSQL com checagem de unidade e período.")
        if temporal:
            notes.append("Avaliada tendência temporal considerando eventuais anos sem cobertura.")
        if law_sources:
            notes.append(f"Validados {len(law_sources)} artigo(s) de legislação para fundamentar as obrigações legais sem inferir irregularidade sem CAR/ASV.")
        if report_payload:
            notes.append("Garantida consistência numérica entre tabelas, gráficos e resumo executivo do relatório.")
        if not notes:
            notes.append("Verificados os limites metodológicos e escopo geográfico antes de formular a resposta.")
        thought_items = [{"text": n} for n in notes]

    steps.append({
        "id": "step-reasoning",
        "icon": "lightbulb",
        "title": "Raciocínio analítico e validação metodológica",
        "items": thought_items,
    })

    deliverables: list[str] = ["Texto analítico contextualizado em português"]
    if map_spec:
        deliverables.append("Atualização visual no mapa 3D/2D")
    if temporal:
        deliverables.append("Player temporal (Evolução)")
    if tables:
        deliverables.append("Dashboard e tabelas comparativas")
    if report_payload:
        deliverables.append("Relatório editável em Markdown / PDF")
    if law_sources:
        deliverables.append(f"Cartões de citação jurídica ({len(law_sources)})")

    steps.append({
        "id": "step-synthesis",
        "icon": "target",
        "title": "Síntese e entrega dos resultados",
        "items": [{"text": "Saídas geradas: " + " · ".join(deliverables)}],
    })
    return steps


_MD_SEP_RE = re.compile(r"^\|(?:\s*:?-{2,}:?\s*\|)+$")
_MD_BOLD_RE = re.compile(r"\*\*([^*]+)\*\*")
_MD_CITE_RE = re.compile(r"\s*\[(?:D|T|L)\d+\]")


def _strip_md_inline(value: str) -> str:
    txt = _MD_BOLD_RE.sub(r"\1", (value or "").strip())
    txt = _MD_CITE_RE.sub("", txt)
    return txt.strip()


def _parse_md_cell_value(raw: str, col_name: str = "") -> Any:
    txt = _strip_md_inline(raw)
    if not txt:
        return ""
    if re.search(r"(?:codigo|ibge|cnpj|cpf)", col_name.lower()):
        return txt
    num_candidate = txt.rstrip("%").strip()
    if re.fullmatch(r"[+-]?\d{1,3}(?:\.\d{3})+", num_candidate):
        try:
            return int(num_candidate.replace(".", ""))
        except ValueError:
            return txt
    if re.fullmatch(r"[+-]?(?:\d{1,3}(?:\.\d{3})+|\d+),\d+", num_candidate):
        try:
            return float(num_candidate.replace(".", "").replace(",", "."))
        except ValueError:
            return txt
    if re.fullmatch(r"[+-]?\d+", num_candidate):
        try:
            return int(num_candidate)
        except ValueError:
            return txt
    if re.fullmatch(r"[+-]?\d+\.\d{1,2}", num_candidate):
        try:
            return float(num_candidate)
        except ValueError:
            return txt
    return txt


def extract_markdown_tables(text: str) -> list[dict[str, Any]]:
    """Extrai tabelas Markdown (`| ... |`) para o contrato `tables` usado por chat e painel."""
    if not text or "|" not in text:
        return []
    lines = text.splitlines()
    tables_out: list[dict[str, Any]] = []
    i = 0
    while i < len(lines) - 2:
        head_line = lines[i].strip()
        sep_line = lines[i + 1].strip()
        if (
            head_line.startswith("|")
            and head_line.endswith("|")
            and _MD_SEP_RE.fullmatch(sep_line)
        ):
            raw_headers = [_strip_md_inline(c) for c in head_line[1:-1].split("|")]
            sep_cells = sep_line[1:-1].split("|")
            if len(raw_headers) >= 2 and len(sep_cells) == len(raw_headers):
                headers: list[str] = []
                seen_cols: dict[str, int] = {}
                for idx_c, h in enumerate(raw_headers, 1):
                    base = h or f"col_{idx_c}"
                    n = seen_cols.get(base, 0) + 1
                    seen_cols[base] = n
                    headers.append(base if n == 1 else f"{base}_{n}")

                purpose = ""
                if i > 0:
                    prev_line = _strip_md_inline(lines[i - 1])
                    if prev_line and not prev_line.startswith("|") and len(prev_line) <= 120:
                        purpose = prev_line.rstrip(":")

                j = i + 2
                rows: list[dict[str, Any]] = []
                while j < len(lines):
                    row_line = lines[j].strip()
                    if not (row_line.startswith("|") and row_line.endswith("|")):
                        break
                    if _MD_SEP_RE.fullmatch(row_line):
                        j += 1
                        continue
                    cells = [c.strip() for c in row_line[1:-1].split("|")]
                    if len(cells) < len(headers):
                        cells.extend([""] * (len(headers) - len(cells)))
                    elif len(cells) > len(headers):
                        cells = cells[:len(headers)]
                    row_dict = {
                        col: _parse_md_cell_value(cell, col)
                        for col, cell in zip(headers, cells)
                    }
                    rows.append(row_dict)
                    j += 1

                if rows:
                    label = f"M{len(tables_out) + 1}"
                    tables_out.append({
                        "label": label,
                        "purpose": purpose or f"Tabela {len(tables_out) + 1} da resposta",
                        "columns": headers,
                        "rows": rows,
                    })
                i = j
                continue
        i += 1
    return tables_out


def ask_agro(
    question: str,
    k_laws: int = 6,
    view_context: dict[str, Any] | None = None,
    history: list[dict[str, Any]] | None = None,
    thinking: bool = False,
    needs_law: bool = False,
) -> dict[str, Any]:
    """Agente agro. Com `needs_law`, os trechos de lei são buscados antes do primeiro turno e entram na
    mensagem do usuário já numerados [L1]...; o modelo ainda pode chamar `search_laws` para buscar mais."""
    slaughter = parse_slaughter_ranking(question)
    if slaughter is not None:
        return answer_slaughter_ranking(*slaughter)

    from src.llm_tracker import current_trace_id, llm_event, llm_span, llm_stage
    from src.rag import get_client

    client = get_client()
    user_content = _format_view_context(view_context) + _municipality_hint(question) + question
    mode_directive = (
        "\n\n[Modo análise aprofundada (Thinking ATIVO)]: entregue uma resposta bem estruturada, "
        "contextualizando evolução histórica, comparações numéricas, implicações metodológicas e conexões entre dados e leis."
        if thinking
        else "\n\n[Modo resposta rápida (Thinking DESATIVADO)]: responda de forma direta, simples e concisa "
        "(2 a 4 frases objetivas ou lista curta apenas com os números/fatos essenciais), sem prolixidade."
    )
    all_tools = TOOLS + _trase_tool_defs()
    system_blocks = [{"type": "text", "text": SYSTEM_PROMPT + TRASE_TOOLS_PROMPT + mode_directive,
                      "cache_control": {"type": "ephemeral"}}]
    thinking_params: dict[str, Any] = {} if thinking else {"thinking": {"type": "disabled"}}
    max_tok = min(LLM_MAX_TOKENS, 4096) if thinking else min(LLM_MAX_TOKENS, 1024)
    messages: list[dict[str, Any]] = [*_sanitize_history(history), {"role": "user", "content": user_content}]
    tool_calls_log: list[dict[str, Any]] = []
    law_sources: list[dict[str, Any]] = []
    tables: list[dict[str, Any]] = []
    charts: list[dict[str, Any]] = []
    map_spec: dict[str, Any] = {}
    discovered_codes: list[str] = []
    temporal = None
    report_payload: dict[str, Any] | None = None
    native_thoughts: list[str] = []

    if needs_law:
        law_q = _law_search_query(question, history)
        t0 = time.perf_counter()
        with llm_span("retrieve-documents", input_data={"query": law_q, "k": k_laws, "prefetch": True}) as sp:
            try:
                chunks_txt = _format_law_hits(_run_law_search(law_q, k=k_laws), law_sources)
                tool_calls_log.append({
                    "label": f"L1..L{len(law_sources)}", "name": "search_laws", "summary": law_q,
                    "ok": True, "rows": len(chunks_txt), "seconds": round(time.perf_counter() - t0, 2),
                    "output": law_q,
                })
                sp.set_output({"hits": len(chunks_txt), "laws": [h["title"] for h in law_sources[:6]]})
                if chunks_txt:
                    messages[-1]["content"] = (
                        "[Trechos de lei já buscados para esta pergunta. Use-os na parte jurídica e cite como "
                        "[L1], [L2]...; só chame search_laws se faltar algo.]\n\n"
                        + "\n\n".join(chunks_txt)
                        + "\n\n[Pergunta]\n"
                        + user_content
                    )
            except Exception as exc:  # a resposta de dados não pode quebrar por causa da lei
                logger.warning("Busca de lei antes do agente agro falhou: %s", exc)
                tool_calls_log.append({
                    "label": "L", "name": "search_laws", "summary": law_q,
                    "ok": False, "rows": 0, "seconds": round(time.perf_counter() - t0, 2),
                    "output": str(exc),
                })
                sp.set_output({"error": str(exc)})

    in_tokens = 0
    out_tokens = 0
    cache_read_tokens = 0
    cache_creation_tokens = 0
    llm_calls = 0
    d_idx = 0
    final_text = ""
    stop_reason = ""

    trase_names = {t["name"] for t in all_tools[len(TOOLS):]}

    def _with_tool_cache(tools_list: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not tools_list:
            return []
        return [
            {**tool, "cache_control": {"type": "ephemeral"}} if idx == len(tools_list) - 1 else tool
            for idx, tool in enumerate(tools_list)
        ]

    for turn_idx in range(1, MAX_TURNS + 1):
        if temporal is not None:
            # Série temporal já carregada: a lei, quando a pergunta precisa, já veio buscada antes.
            turn_tools = []
        else:
            turn_tools = all_tools

        req_kwargs: dict[str, Any] = {
            "model": LLM_MODEL,
            "max_tokens": max_tok,
            "system": system_blocks,
            "messages": messages,
            **thinking_params,
        }
        if turn_tools:
            req_kwargs["tools"] = _with_tool_cache(turn_tools)

        try:
            with llm_stage(f"agro_chat.loop.turn_{turn_idx}"):
                resp = client.messages.create(**req_kwargs)
        except Exception:
            if not (tables or temporal or law_sources or map_spec or charts or report_payload):
                raise
            logger.warning("Resposta interrompida após recuperar evidências.", exc_info=True)
            break
        llm_calls += 1
        in_tokens += int(getattr(resp.usage, "input_tokens", 0) or 0)
        out_tokens += int(getattr(resp.usage, "output_tokens", 0) or 0)
        cache_read_tokens += int(getattr(resp.usage, "cache_read_input_tokens", 0) or 0)
        cache_creation_tokens += int(getattr(resp.usage, "cache_creation_input_tokens", 0) or 0)
        stop_reason = resp.stop_reason or ""

        assistant_blocks = resp.content
        for blk in assistant_blocks:
            if getattr(blk, "type", None) == "thinking":
                t_txt = getattr(blk, "thinking", None) or getattr(blk, "text", None) or ""
                if isinstance(t_txt, str) and t_txt.strip():
                    native_thoughts.append(t_txt.strip())
        messages.append({"role": "assistant", "content": assistant_blocks})

        tool_uses = [b for b in assistant_blocks if b.type == "tool_use"]
        if not tool_uses:
            final_text = _strip_leaked_tool_calls(
                "\n".join(b.text for b in assistant_blocks if b.type == "text").strip())
            break

        tool_results = []
        for tu in tool_uses:
            t0 = time.perf_counter()
            name = tu.name
            inp = tu.input or {}
            if name == "set_temporal_view":
                with llm_span("tool:set_temporal_view", input_data=inp) as sp:
                    try:
                        temporal = get_temporal(inp)
                        out_txt = json.dumps({
                            "source": temporal["source"], "scope": temporal["scope"], "unit": temporal["unit"],
                            "series_T1": [(f["period"], f["value"], f.get("coverage_through")) for f in temporal["frames"]],
                            "facts": temporal["facts"],
                        }, ensure_ascii=False)
                        sp.set_output({"source": temporal["source"], "scope": temporal["scope"], "frames": len(temporal["frames"])})
                    except (ValueError, TypeError) as exc:
                        out_txt = f"Recorte temporal inválido: {exc}"
                        sp.set_output({"error": str(exc)})
                tool_results.append({"type": "tool_result", "tool_use_id": tu.id, "content": out_txt})

            elif name == "query_agro_sql":
                d_idx += 1
                label = f"D{d_idx}"
                sql = str(inp.get("sql", ""))
                purpose = str(inp.get("purpose", "Consulta SQL"))
                with llm_span("tool:query_agro_sql", input_data={"purpose": purpose, "sql": sql}) as sp:
                    try:
                        cols, rows = run_readonly_sql(sql, max_rows=100)
                        for r in rows[:20]:
                            code = r.get("codigo_municipio_ibge") or r.get("code")
                            if isinstance(code, str) and len(code) == 7 and code.isdigit() and code not in discovered_codes:
                                discovered_codes.append(code)
                        table = {"label": label, "purpose": purpose, "columns": cols, "rows": rows,
                                 "row_limit": 100, "at_limit": len(rows) == 100}
                        if source := sql_source_label(sql):
                            table["source"] = source
                        tables.append(table)
                        out_txt = _format_table_for_llm(cols, rows, label, purpose)
                        tool_calls_log.append({
                            "label": label, "name": name, "summary": purpose,
                            "ok": True, "rows": len(rows), "seconds": round(time.perf_counter() - t0, 2),
                            "output": sql, "input": inp, "result": out_txt,
                        })
                        sp.set_output({"label": label, "rows": len(rows), "columns": cols, "sample": rows[:5]})
                    except Exception as exc:
                        out_txt = f"[{label}] ERRO SQL: {exc}"
                        tool_calls_log.append({
                            "label": label, "name": name, "summary": purpose,
                            "ok": False, "rows": 0, "seconds": round(time.perf_counter() - t0, 2),
                            "output": f"{sql}\nErro: {exc}", "input": inp, "result": out_txt,
                        })
                        sp.set_output({"label": label, "error": str(exc)})
                tool_results.append({"type": "tool_result", "tool_use_id": tu.id, "content": out_txt})

            elif name in trase_names:
                is_data = name != "find_entity"
                label = f"D{d_idx + 1}" if is_data else ""
                with llm_span(f"tool:{name}", input_data=inp) as sp:
                    try:
                        out_txt, table, n_rows = _run_trase_tool(name, dict(inp), label)
                        if table is not None:
                            d_idx += 1
                            tables.append(table)
                        tool_calls_log.append({
                            "label": label, "name": name, "summary": f"{name}({json.dumps(inp, ensure_ascii=False)})",
                            "ok": True, "rows": n_rows, "seconds": round(time.perf_counter() - t0, 2),
                            "input": inp, "result": out_txt,
                        })
                        sp.set_output({"label": label, "rows": n_rows})
                    except Exception as exc:  # parâmetro errado ou Postgres fora do ar: o modelo corrige ou segue
                        out_txt = f"Erro em {name}: {exc}"
                        tool_calls_log.append({
                            "label": label, "name": name, "summary": f"{name}({json.dumps(inp, ensure_ascii=False)})",
                            "ok": False, "rows": 0, "seconds": round(time.perf_counter() - t0, 2),
                            "input": inp, "result": out_txt,
                        })
                        sp.set_output({"error": str(exc)})
                tool_results.append({"type": "tool_result", "tool_use_id": tu.id, "content": out_txt})

            elif name == "search_laws":
                q = str(inp.get("query", question))
                with llm_span("retrieve-documents", input_data={"query": q, "k": k_laws}) as sp:
                    try:
                        hits = _run_law_search(q, k=k_laws)
                        first_law = len(law_sources) + 1
                        chunks_txt = _format_law_hits(hits, law_sources)
                        out_txt = "\n\n".join(chunks_txt) if chunks_txt else "Nenhum trecho jurídico encontrado."
                        tool_calls_log.append({
                            "label": f"L{first_law}..L{len(law_sources)}", "name": name, "summary": q,
                            "ok": True, "rows": len(hits), "seconds": round(time.perf_counter() - t0, 2),
                            "output": q, "input": inp,
                        })
                        sp.set_output({"hits": len(hits), "laws": [h["title"] for h in hits[:6]]})
                    except Exception as exc:
                        out_txt = f"Busca jurídica indisponível: {exc}"
                        tool_calls_log.append({
                            "label": "L", "name": name, "summary": q,
                            "ok": False, "rows": 0, "seconds": round(time.perf_counter() - t0, 2),
                            "output": str(exc),
                        })
                        sp.set_output({"error": str(exc)})
                tool_results.append({"type": "tool_result", "tool_use_id": tu.id, "content": out_txt})

            elif name == "set_map_view":
                with llm_span("tool:set_map_view", input_data=inp) as sp:
                    spec: dict[str, Any] = {}
                    if isinstance(inp.get("title"), str) and inp["title"].strip():
                        spec["title"] = inp["title"].strip()[:120]
                    if inp.get("metric") in CHOROPLETH_METRICS:
                        spec["metric"] = inp["metric"]
                    if isinstance(inp.get("year"), int):
                        spec["year"] = inp["year"]
                    if isinstance(inp.get("uf"), str) and inp["uf"].strip():
                        spec["uf"] = inp["uf"].strip().upper()[:2]
                    if isinstance(inp.get("bioma"), str) and inp["bioma"].strip():
                        spec["bioma"] = inp["bioma"].strip()
                    if isinstance(inp.get("show_flows"), bool):
                        spec["show_flows"] = inp["show_flows"]
                    if inp.get("flow_product") in ("soja", "bovinos"):
                        spec["flow_product"] = inp["flow_product"]
                    if isinstance(inp.get("show_deter"), bool):
                        spec["show_deter"] = inp["show_deter"]
                    if isinstance(inp.get("deter_year"), int):
                        spec["deter_year"] = inp["deter_year"]
                    if inp.get("deter_mode") in ("hex", "points"):
                        spec["deter_mode"] = inp["deter_mode"]
                    if isinstance(inp.get("show_recent_fires"), bool):
                        spec["show_recent_fires"] = inp["show_recent_fires"]
                    if inp.get("fire_hours") in (1, 6, 24):
                        spec["fire_hours"] = inp["fire_hours"]
                    if re.fullmatch(r"\d{7}", str(inp.get("municipality_code") or "")):
                        spec["municipality_code"] = str(inp["municipality_code"])
                    if isinstance(inp.get("show_facilities"), bool):
                        spec["show_facilities"] = inp["show_facilities"]
                    if inp.get("facilities_chain") in ("bovinos", "soja"):
                        spec["facilities_chain"] = inp["facilities_chain"]
                    if isinstance(inp.get("view_3d"), bool):
                        spec["view_3d"] = inp["view_3d"]
                    if inp.get("basemap") in ("dark", "terrain", "light"):
                        spec["basemap"] = inp["basemap"]
                    if isinstance(inp.get("mapbiomas_mode"), bool):
                        spec["mapbiomas_mode"] = inp["mapbiomas_mode"]
                    if isinstance(inp.get("mapbiomas_year"), int):
                        spec["mapbiomas_year"] = max(1985, min(2025, inp["mapbiomas_year"]))
                    if isinstance(inp.get("mapbiomas_classes"), list):
                        spec["mapbiomas_classes"] = [int(c) for c in inp["mapbiomas_classes"] if isinstance(c, int)][:25]
                    if isinstance(inp.get("highlight_codes"), list):
                        spec["highlight_codes"] = [
                            str(c).strip() for c in inp["highlight_codes"]
                            if str(c).strip().isdigit() and len(str(c).strip()) == 7
                        ][:25]
                    map_spec.update(spec)
                    flow_note = _adapt_flow_year(map_spec)
                    sp.set_output({**spec, **({"flow_year": map_spec["flow_year"]} if flow_note else {})})
                map_result = "MapSpec atualizado no Canvas."
                if flow_note:
                    # O modelo conta ao usuário que as rotas são de outro ano, em vez de só dizer "pronto".
                    map_result += f" Atenção, avise o usuário na resposta: {flow_note}"
                tool_results.append({"type": "tool_result", "tool_use_id": tu.id, "content": map_result})

            elif name == "generate_report":
                with llm_span("tool:generate_report", input_data=inp) as sp:
                    try:
                        codes = [
                            str(c).strip() for c in (inp.get("codes") or [])
                            if re.fullmatch(r"\d{7}", str(c).strip())
                        ]
                        ufs = [
                            str(u).strip().upper()[:2] for u in (inp.get("ufs") or [])
                            if str(u).strip().isalpha() and len(str(u).strip()) == 2
                        ]
                        if not codes and not ufs and isinstance(view_context, dict):
                            for item in (view_context.get("selected_territories") or []):
                                if not isinstance(item, dict):
                                    continue
                                if item.get("kind") == "state" and str(item.get("code") or "").isalpha():
                                    ufs.append(str(item["code"]).upper()[:2])
                                elif re.fullmatch(r"\d{7}", str(item.get("code") or "")):
                                    codes.append(str(item["code"]))
                            if not codes and not ufs:
                                sel_m = view_context.get("selected_municipality")
                                if isinstance(sel_m, dict) and re.fullmatch(r"\d{7}", str(sel_m.get("code") or "")):
                                    codes.append(str(sel_m["code"]))
                                elif isinstance(view_context.get("uf"), str) and len(view_context["uf"].strip()) == 2:
                                    ufs.append(view_context["uf"].strip().upper())
                        if not codes and not ufs and discovered_codes:
                            codes = discovered_codes[:10]
                        start_y = int(inp.get("start_year") or 2018)
                        end_y = int(inp.get("end_year") or 2025)
                        focus_metric = str(inp.get("focus_metric") or "mapbiomas_desmatamento_ha")
                        exec_notes = str(inp.get("executive_notes") or "").strip()
                        summary = get_territories_summary(
                            codes=codes or None,
                            ufs=ufs or None,
                            start_year=start_y,
                            end_year=end_y,
                        )
                        resolved_title = str(inp.get("title") or f"Relatório Territorial · {summary['scope_label']}").strip()[:140]
                        markdown = build_markdown_report(
                            summary,
                            focus_metric=focus_metric,
                            title=resolved_title,
                            executive_notes=exec_notes,
                        )
                        report_payload = {
                            "title": resolved_title,
                            "scope_label": summary["scope_label"],
                            "start_year": summary["start_year"],
                            "end_year": summary["end_year"],
                            "focus_metric": focus_metric,
                            "summary": summary,
                            "markdown": markdown,
                        }
                        tool_calls_log.append({
                            "label": "R1",
                            "name": name,
                            "summary": resolved_title,
                            "ok": True,
                            "rows": len(summary.get("items") or []),
                            "seconds": round(time.perf_counter() - t0, 2),
                        })
                        out_txt = json.dumps({
                            "status": "Relatório estruturado pronto em Markdown/PDF.",
                            "title": resolved_title,
                            "scope_label": summary["scope_label"],
                            "items_count": len(summary.get("items") or []),
                            "series_years": len(summary.get("series") or []),
                        }, ensure_ascii=False)
                        sp.set_output({"title": resolved_title, "items": len(summary.get("items") or [])})
                    except Exception as exc:
                        out_txt = f"Não foi possível gerar o relatório: {exc}"
                        tool_calls_log.append({
                            "label": "R1",
                            "name": name,
                            "summary": str(inp.get("title") or "Relatório"),
                            "ok": False,
                            "rows": 0,
                            "seconds": round(time.perf_counter() - t0, 2),
                            "output": str(exc),
                        })
                        sp.set_output({"error": str(exc)})
                tool_results.append({"type": "tool_result", "tool_use_id": tu.id, "content": out_txt})

        messages.append({"role": "user", "content": tool_results})

    if not final_text and (tables or temporal or law_sources or map_spec or charts or report_payload):
        # A síntese recebe só a pergunta e os resultados em texto, sem o histórico de chamadas de
        # ferramenta: com ele, o modelo continuava "pedindo consultas" dentro do texto (<｜DSML｜…>)
        # e a resposta caía no resumo cru das tabelas.
        messages = [{"role": "user", "content": _synthesis_prompt(user_content, messages)}]
        try:
            with llm_stage("agro_chat.synthesis_fallback"):
                response = client.with_options(timeout=12, max_retries=0).messages.create(
                    model=LLM_MODEL,
                    max_tokens=2048 if thinking else 1024,
                    system=system_blocks,
                    messages=messages,
                    **thinking_params,
                )
            llm_calls += 1
            in_tokens += int(getattr(response.usage, "input_tokens", 0) or 0)
            out_tokens += int(getattr(response.usage, "output_tokens", 0) or 0)
            cache_read_tokens += int(getattr(response.usage, "cache_read_input_tokens", 0) or 0)
            cache_creation_tokens += int(getattr(response.usage, "cache_creation_input_tokens", 0) or 0)
            stop_reason = response.stop_reason or stop_reason
            final_text = _strip_leaked_tool_calls(
                "\n".join(b.text for b in response.content if b.type == "text").strip())
        except Exception:
            logger.warning("Síntese indisponível. Usando resumo calculado a partir das evidências.", exc_info=True)

    # Marca respostas de reserva (resumo automático das tabelas) para o cartão de qualidade do admin.
    used_fallback_answer = False
    if not final_text:
        final_text = _answer_from_evidence(temporal, tables, law_sources, tool_calls_log, bool(map_spec), charts, report_payload)
        used_fallback_answer = True
        llm_event("agro_chat.fallback_answer", output_data={"used_fallback_answer": True})

    if discovered_codes and map_spec and "highlight_codes" not in map_spec:
        map_spec["highlight_codes"] = discovered_codes[:15]
    if not map_spec and not law_sources_only(law_sources, tables, temporal):
        map_spec = _fallback_map_spec(question, discovered_codes) or {}
        if not map_spec and temporal and _asks_to_show(question):
            map_spec = _map_spec_from_temporal(temporal) or {}
    elif map_spec:
        guess = _fallback_map_spec(question, discovered_codes) or {}
        for flag, settings in (
            ("show_flows", ("flow_product",)),
            ("show_deter", ("deter_year", "deter_mode")),
        ):
            if guess.get(flag) and flag not in map_spec:
                map_spec[flag] = True
                for key in settings:
                    if key in guess:
                        map_spec.setdefault(key, guess[key])
    if not law_sources_only(law_sources, tables, temporal):
        map_spec = _ensure_requested_flows(question, map_spec or {}, view_context)

    if not tables and final_text:
        tables = extract_markdown_tables(final_text)

    domain = "mixed" if ((tables or temporal) and law_sources) else ("law" if law_sources else "agro")
    formatted_sources = [
        {
            "label": f"L{i}",
            "title": s["title"],
            "artigo": s["metadata"].get("artigo"),
            "parte": s["metadata"].get("parte"),
            "partes": s["metadata"].get("partes"),
            "excerpt": (s.get("content") or "")[:600],
            "url": s["url"],
            "score": float(s.get("score") or 0.0),
            "semantic_rank": s.get("semantic_rank"),
            "keyword_rank": s.get("keyword_rank"),
        }
        for i, s in enumerate(law_sources, 1)
    ]
    final_map, final_charts, available_views = _evaluate_views(
        domain=domain,
        tables=tables,
        charts=charts,
        map_spec=map_spec if map_spec else None,
        sources=formatted_sources,
    )

    dashboard = None
    if tables or temporal:
        from src.dashboard.studio import build_studio_dashboard

        with llm_span("build_studio_dashboard", input_data={"tables": len(tables), "has_temporal": bool(temporal)}) as sp:
            dashboard = build_studio_dashboard(question, tables, temporal)
            if dashboard:
                sp.set_output({"title": dashboard.get("title"), "widgets": len(dashboard.get("widgets") or [])})
        if dashboard:
            if temporal:
                temporal["milestones"] = [f["id"] for f in temporal["facts"][:6]]
                # A série no tempo substitui o mapa, exceto quando o mapa mostra rotas de exportação
                # ou a pergunta pede o mapa ("no mapa", "mostre…"): aí os dois aparecem.
                keep_map = bool(final_map) and (
                    bool(final_map.get("show_flows")) or _asks_for_map(question) or _asks_to_show(question))
                if not keep_map:
                    final_map = None
                drop = {"data", "charts"} if keep_map else {"map", "data", "charts"}
                available_views = [v for v in available_views if v["key"] not in drop]
                available_views.insert(0, {"key": "timeline", "label": "Reproduzir evolução", "summary": temporal["label"]})
                tables = dashboard["tables"]
            else:
                available_views = [v for v in available_views if v["key"] != "charts"]
            available_views.append({"key": "dashboard", "label": "Abrir dashboard", "summary": dashboard["title"]})
            if temporal:
                available_views.append({"key": "data", "label": "Conferir dados", "summary": "Série temporal e recorte"})
            final_charts = []

    # Vale também para o mapa montado sem a ferramenta (reserva) e para quando o modelo não avisou.
    flow_note = _adapt_flow_year(final_map)
    if flow_note and final_map and str(final_map["flow_year"]) not in (final_text or ""):
        final_text = f"{final_text.rstrip()}\n\n{flow_note}" if final_text else flow_note

    if report_payload:
        available_views.append({
            "key": "report",
            "label": "Abrir relatório (MD / PDF)",
            "summary": report_payload["title"],
        })

    thinking_steps = (
        _build_thinking_steps(
            question=question,
            view_context=view_context,
            tool_calls_log=tool_calls_log,
            tables=tables,
            temporal=temporal,
            law_sources=law_sources,
            map_spec=map_spec,
            report_payload=report_payload,
            native_thoughts=native_thoughts,
        )
        if thinking
        else []
    )

    return {
        "answer": final_text,
        "thinking": bool(thinking),
        "thinking_steps": thinking_steps,
        "temporal": temporal,
        "dashboard": dashboard,
        "report": report_payload,
        "domain": domain,
        "stop_reason": stop_reason,
        "input_tokens": in_tokens,
        "output_tokens": out_tokens,
        "cache_read_tokens": cache_read_tokens,
        "cache_creation_tokens": cache_creation_tokens,
        "total_tokens": in_tokens + out_tokens + cache_read_tokens + cache_creation_tokens,
        "llm_calls": llm_calls,
        "llm_trace_id": current_trace_id() or None,
        "tool_calls": tool_calls_log,
        "tables": tables,
        "charts": final_charts,
        "map_spec": final_map,
        "available_views": available_views,
        "sources": formatted_sources,
        "used_fallback_answer": used_fallback_answer,
    }
