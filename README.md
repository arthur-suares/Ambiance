# Trase RAG

A interface é o [frontend](frontend/README.md) (globo com mapa e chat). Para desenvolver, rode o
backend (`cd backend && python -m src.web --port 8000`) e, em outro terminal,
`npm run dev` em `frontend/`; abra `http://127.0.0.1:5175/`. Front e back são separados: o frontend
serve todas as páginas (landing em `/`, metodologia em `/metodologia`, globo em `/globo/`) e repassa
`/api/*` para o backend, que só responde a API (documentação em `http://127.0.0.1:8000/docs`).

> **Pastas:** o código Python fica em [backend/](backend/). Todos os comandos `python -m src...`,
> `python -m eval...`, `python scripts/...` e `pytest` deste README rodam **de dentro de `backend/`**.
> O `docker compose` roda da raiz. Estrutura completa na seção 10.

Chatbot que responde perguntas sobre as cadeias da **carne bovina** e da **soja** brasileiras e sobre a **legislação ambiental federal**, citando a origem de cada número e de cada artigo de lei.

O sistema combina duas formas de recuperação, uma para cada tipo de fonte:

| Fonte | Armazenamento | Recuperação |
|---|---|---|
| Dados do Trase: carne bovina (fluxos da cadeia, indicadores territoriais, estabelecimentos) | PostgreSQL, schema `trase` | SQL: consultas prontas e SELECT gerado pelo LLM |
| Dados do Trase: soja (fluxos da cadeia, indicadores territoriais, instalações) | PostgreSQL, schema `trase` (tabelas `soy_*`) | SQL: consultas prontas e SELECT gerado pelo LLM |
| Leis ambientais (29 diplomas federais) | PostgreSQL + pgvector | Busca híbrida: vetorial (embeddings) + full-text, fundidas por RRF |

As linhas das tabelas **não viram embeddings**. Rankings, somas e séries temporais exigem cálculo exato, e a busca por similaridade não faz isso: ela é usada só para texto (as leis). Os números saem de SQL. Um **agente** (LLM com ferramentas) decide em cada pergunta o que consultar e pode combinar as fontes numa mesma resposta.

---

## Sumário

1. [Visão geral do pipeline](#1-visão-geral-do-pipeline)
2. [Etapa 1: Ingestão dos dados tabulares](#2-etapa-1-ingestão-dos-dados-tabulares)
3. [Etapa 2: Ingestão das leis (RAG documental)](#3-etapa-2-ingestão-das-leis-rag-documental)
4. [Etapa 3: Recuperação](#4-etapa-3-recuperação)
5. [Etapa 4: Roteamento da pergunta](#5-etapa-4-roteamento-da-pergunta)
6. [Etapa 5: Agente e geração da resposta](#6-etapa-5-agente-e-geração-da-resposta)
7. [Interfaces: CLI e web](#7-interfaces-cli-e-web)
8. [Guardrails e segurança](#8-guardrails-e-segurança)
9. [Cuidados metodológicos](#9-cuidados-metodológicos)
10. [Estrutura do repositório](#10-estrutura-do-repositório)
11. [Instalação e execução](#11-instalação-e-execução)
12. [Configuração (.env)](#12-configuração-env)
13. [Limitações conhecidas e próximos passos](#13-limitações-conhecidas-e-próximos-passos)

---

## 1. Visão geral do pipeline

```mermaid
flowchart TB
    subgraph OFFLINE["Preparação (offline)"]
        direction TB
        A1[Fluxos do Trase<br/>carne bovina e soja] -->|ingest_agro_postgres.py<br/>ou restore_db.sh| A2[(PostgreSQL<br/>agro.fato_trase_fluxos)]
        B1[CSVs do Trase<br/>indicadores e instalações] -->|build-db| A3[(PostgreSQL<br/>schema trase)]
        A2 -->|views| A3
        C1[HTML das leis<br/>Planalto] -->|remove_revoked.py| C2[HTML limpo<br/>sem trechos revogados]
        C2 -->|law_parser.py<br/>chunk por artigo| C3[Chunks]
        C3 -->|multilingual-e5-small<br/>passage:| C4[Embeddings 384d]
        C4 -->|ingest-laws| C5[(PostgreSQL<br/>pgvector + tsvector)]
    end

    subgraph ONLINE["Atendimento (online)"]
        direction TB
        Q[Pergunta] --> R[Roteador<br/>palavras-chave]
        R -->|dica de domínio| AG[Agente LLM<br/>loop de tool use]
        AG -->|consultas prontas, soy_*,<br/>run_sql / run_soy_sql| A3
        AG -->|search_laws| HS[Busca híbrida<br/>vetor + FTS + RRF]
        HS --> C5
        AG --> RESP[Resposta com citações<br/>D1, D2... L1, L2...]
    end
```

Em resumo:

1. **Preparação dos dados tabulares**: os fluxos do Trase ficam em `agro.fato_trase_fluxos` (junto com as demais fontes agroambientais) e o schema `trase` expõe views sobre eles, tabelas de indicadores e instalações e um índice de nomes para resolver grafias. Tudo no mesmo PostgreSQL das leis.
2. **Preparação dos documentos**: as leis são baixadas do Planalto, limpas, divididas por artigo, transformadas em embeddings e indexadas no Postgres com índice vetorial (HNSW) e índice de texto (GIN).
3. **Recuperação**: SQL para números; busca híbrida (semântica + palavra-chave) para trechos de lei.
4. **Roteamento**: um classificador por palavras-chave indica o domínio da pergunta (soja, carne bovina, leis ou misto) e envia essa dica ao agente.
5. **Agente e geração**: o LLM chama as ferramentas que precisar (até 10 rodadas), recebe cada resultado com um rótulo e escreve a resposta citando esses rótulos.

---

## 2. Etapa 1: Ingestão dos dados tabulares

### 2.1 Schema `trase` no PostgreSQL

A decisão de concentrar tudo no PostgreSQL está em [docs/adr/0001-consolidar-dados-no-postgres.md](docs/adr/0001-consolidar-dados-no-postgres.md).

Pré-requisito: o schema `agro` carregado (`backend/scripts/restore_db.sh` com o dump, ou `backend/scripts/ingest_agro_postgres.py` a partir dos arquivos brutos). Depois:

```bash
python -m src.cli build-db     # recria o schema trase (idempotente, ~30 s); ingest-soy e reload são atalhos
python -m src.cli profile      # tabelas, views, linhas e colunas
```

`build_trase_schema()` ([src/trase_load.py](backend/src/trase_load.py)) executa [sql/trase_schema.sql](backend/sql/trase_schema.sql) e carrega os CSVs:

| Objeto | Tipo | Conteúdo |
|---|---|---|
| `supply_chain` | view | Fluxos da carne bovina (4,5 mi linhas, 2011–2023, sem 2018) sobre `agro.fato_trase_fluxos`, com os nomes de coluna do Trase |
| `soy_supply_chain` | view | Fluxos da soja (2004–2022) sobre a mesma tabela |
| `flows_by_municipality`, `flows_by_exporter`, `flows_by_destination` | views | Somas por ano e município / exportador / destino (volume, FOB, exposição, emissões) |
| `spatial_metrics`, `soy_spatial_metrics` | tabelas | Indicadores territoriais × 4 níveis (país, bioma, UF, município), em formato longo |
| `spatial_metrics_wide` | view | Os indicadores da carne bovina, uma coluna por métrica |
| `metric_catalog`, `soy_metric_catalog` | tabelas | Métrica, unidade, descrição e se pode ser somada entre regiões |
| `facilities`, `soy_facilities` | tabelas | Frigoríficos e estabelecimentos com inspeção; armazéns e processadoras de soja |
| `entity_index` | tabela | Nomes distintos (municípios, UFs, biomas, exportadores, importadores, países, portos, empresas), normalizados sem acento e em maiúsculas, com índice trigram |

Decisões de projeto:

- **Uma cópia dos fluxos**: as views leem `agro.fato_trase_fluxos`, a mesma tabela usada pelo chat agroambiental e pelo mapa. Não há segundo banco para manter sincronizado.
- Os indicadores territoriais vêm de dezenas de arquivos `spatial-metrics-brazil-<cadeia>-<métrica>_<nível>`. O nome de cada arquivo é traduzido em métrica, unidade e descrição pelo catálogo (`METRICS` em [src/data_dictionary.py](backend/src/data_dictionary.py), `SOY_METRICS` em [src/soy/territorial.py](backend/src/soy/territorial.py)) e todos vão para uma tabela longa. Arquivo novo com esse padrão entra sozinho.
- **Dicionário de dados como fonte única**: [src/data_dictionary.py](backend/src/data_dictionary.py) descreve tabelas, colunas, unidades e regras de interpretação (`CAVEATS`). O mesmo conteúdo gera o prompt do agente (`render_prompt()`) e a documentação em [docs/dicionario_dados.md](docs/arquitetura/dicionario_dados.md) (`python -m src.cli dictionary`). Mudou o dicionário, mudam os dois.

### 2.2 Soja: manifesto

- [src/soy/catalog.py](backend/src/soy/catalog.py): o manifesto [data/catalog/soy_manifest.json](data/catalog/soy_manifest.json) lista cada dataset com arquivo de origem, versão, período, unidade e colunas obrigatórias. `python -m src.cli soy-profile` mostra os ausentes e o perfil das tabelas `soy_*`.
- [src/soy/territorial.py](backend/src/soy/territorial.py): leitura dos CSVs de indicadores e instalações (soja e carne bovina) em DataFrames, usada pela carga do schema `trase`.

As tabelas da soja (`soy_supply_chain`, `soy_spatial_metrics`, `soy_metric_catalog`, `soy_facilities`) ficam no mesmo schema `trase` e já têm tipos numéricos. Se elas estiverem vazias, o resto do sistema continua funcionando: o agente não recebe as ferramentas `soy_*` e avisa o usuário.

---

## 3. Etapa 2: Ingestão das leis (RAG documental)

Esta é a parte de RAG "clássico": documentos de texto → chunks → embeddings → banco vetorial.

### 3.1 Acervo

Sete diplomas federais, em [docs/leis/](docs/leis/), descritos em [docs/leis/manifest.json](docs/leis/manifest.json) (título, tipo, URL no Planalto, data de promulgação, data de obtenção e sha256):

| Diploma | Tema |
|---|---|
| Lei 12.651/2012 | Código Florestal |
| Lei 9.605/1998 | Crimes Ambientais |
| Decreto 6.514/2008 | Infrações e sanções administrativas ao meio ambiente |
| Lei 11.428/2006 | Mata Atlântica |
| Lei 9.985/2000 | SNUC (Unidades de Conservação) |
| Lei 6.938/1981 | Política Nacional do Meio Ambiente |
| Lei 12.187/2009 | Política Nacional sobre Mudança do Clima |

### 3.2 Limpeza: remoção de trechos revogados

```bash
python scripts/remove_revoked.py    # docs/leis/original/*.htm -> docs/leis/*.htm
```

O texto compilado do Planalto mantém as redações revogadas ou alteradas, riscadas. Se fossem indexadas, o LLM poderia citar como vigente um dispositivo que já não vale. [scripts/remove_revoked.py](backend/scripts/remove_revoked.py):

- guarda o HTML original, intacto, em `docs/leis/original/` (Windows-1252);
- remove todo conteúdo riscado, nas duas formas que o Planalto usa: tags `<strike>`/`<s>`/`<del>` e estilo `text-decoration: line-through`;
- remove o parágrafo inteiro quando sobram só notas órfãs, como "(Revogado pelo Decreto nº ...)", "(Vide ADI ...)", "Prejudicado" ou um rótulo solto ("Art. 61-A.");
- preserva trechos vigentes que dividem o parágrafo com um trecho riscado;
- grava a saída em UTF-8 e atualiza no manifesto o sha256 do arquivo limpo e do original.

### 3.3 Chunking por artigo

[src/law_parser.py](backend/src/law_parser.py) usa a estrutura da própria lei como unidade de chunk, em vez de cortar o texto em janelas de tamanho fixo.

**Parsing** (`parse_law`):

- Extrai o texto de cada `<p>`/`<td>` e normaliza espaços e ordinais ("1 º" → "1º").
- Reconhece rótulos de artigo nas várias formas que o Planalto usa: `Art. 1º`, `Art 2º -`, `Art.16`, `Art. 61-A.`, `Art. 9o -A.`, sem confundir "Art 2º - A Política" com o sufixo "-A".
- Acompanha a hierarquia (Livro > Título > Capítulo > Seção > Subseção). Um novo capítulo zera a seção anterior, e o nome do nível, quando vem na linha seguinte ao rótulo ("CAPÍTULO IV" / "DA ÁREA DE RESERVA LEGAL"), é juntado a ele.
- Descarta artigos sem conteúdo ("(VETADO)", "(Revogado)"), o preâmbulo e tudo a partir de "Brasília, ..." (assinaturas e anexos).
- Guarda a ementa à parte.

**Montagem dos chunks** (`build_chunks`):

- **Cada artigo vira um chunk** com o caput, os parágrafos (§), incisos e alíneas.
- Todo chunk começa com um **cabeçalho de contexto**: nome da lei + hierarquia. Ex.: `Lei nº 12.651/2012 – Código Florestal` / `CAPÍTULO IV – DA ÁREA DE RESERVA LEGAL > SEÇÃO I – ...`. Assim o embedding e o LLM sabem de onde o trecho veio, mesmo que o artigo não repita o assunto.
- A ementa de cada lei vira um chunk próprio.
- **Artigos longos são divididos**. O limite de um chunk é o limite de entrada do modelo de embedding menos uma folga (512 − 32 = **480 tokens**), lido do próprio modelo (`max_seq_length`) para não ficar errado ao trocar de modelo. Artigos acima disso são divididos em **partes de até 256 tokens**, agrupando parágrafos inteiros, e **cada parte repete o cabeçalho e o caput**.
- As partes são menores que o limite de propósito: um artigo com muitos incisos sobre assuntos diferentes (ex.: as definições do art. 3º do Código Florestal) geraria um embedding "diluído", que não fica próximo de nenhuma pergunta específica.
- Se o caput for grande demais para ser repetido (mais da metade de uma parte), as partes repetem só "Art. N (continuação)".
- Um único parágrafo maior que o limite é quebrado por palavras.
- Os tokens são contados com o tokenizador do próprio modelo, incluindo o prefixo `passage: `, para que nenhum chunk seja truncado em silêncio.

Cada chunk guarda nos metadados o número do artigo, a parte (`parte`/`partes`) e a hierarquia, usados depois na citação.

### 3.4 Embeddings

[src/embeddings.py](backend/src/embeddings.py):

- Modelo: **`intfloat/multilingual-e5-small`** (sentence-transformers), multilíngue, 384 dimensões, roda localmente na CPU.
- O E5 foi treinado com prefixos: **`passage: `** nos textos indexados e **`query: `** nas perguntas. Usar o prefixo errado (ou nenhum) piora a recuperação sem gerar erro, por isso o módulo aplica os prefixos automaticamente.
- Vetores normalizados (`normalize_embeddings=True`): a similaridade de cosseno vira produto interno.
- Ao carregar o modelo, a dimensão real é comparada com `EMBEDDING_DIM`; se divergirem, o programa para antes de gravar qualquer coisa.

### 3.5 Banco vetorial: PostgreSQL + pgvector

```bash
docker compose up -d --wait          # Postgres 17 + pgvector 0.8 na porta 5433
python -m src.cli init-vector-db     # cria tabelas e índices (idempotente)
python -m src.cli ingest-laws        # parse -> chunks -> embeddings -> Postgres
python -m src.cli vector-stats       # nº de documentos, chunks e modelos usados
```

O esquema está em [sql/schema.sql](backend/sql/schema.sql):

- **`documents`**: um registro por arquivo, com título, tipo (`law`), URL, data de obtenção, **sha256** e **modelo de embedding** usado.
- **`chunks`**: texto, contagem de tokens, metadados (JSONB), **`embedding vector(384)`** e **`tsv tsvector`** gerado automaticamente a partir do texto com a configuração `portuguese` (stemming em português).
- Índices: **HNSW** sobre o embedding com distância de cosseno (`m = 16`, `ef_construction = 64`), **GIN** sobre o `tsvector`, e índices em `document_id` e `doc_type`.

A ingestão ([src/ingest_laws.py](backend/src/ingest_laws.py)) lê o manifesto e, para cada lei:

1. **pula** a lei se o sha256 indexado for igual ao do arquivo (use `--force` para reindexar);
2. divide em artigos e chunks;
3. gera os embeddings em lote;
4. grava documento e chunks **numa única transação** (`upsert_document`): o documento é substituído e seus chunks antigos são apagados antes de inserir os novos, então uma falha no meio não deixa a lei pela metade.

[src/vector_store.py](backend/src/vector_store.py) não gera embeddings: recebe vetores prontos. Assim o armazenamento não depende da escolha do modelo. Ao inicializar, ele confere se a dimensão da coluna `embedding` bate com `EMBEDDING_DIM`; para trocar para um modelo de outra dimensão, é preciso recriar as tabelas e regerar os embeddings.

---

## 4. Etapa 3: Recuperação

### 4.1 Leis: busca híbrida com Reciprocal Rank Fusion

`hybrid_search()` em [src/vector_store.py](backend/src/vector_store.py), chamada por `retrieve()` em [src/rag.py](backend/src/rag.py):

```text
pergunta ──► embed_query("query: ...") ──► busca semântica (HNSW, cosseno) ──► top 40 ─┐
        └──► websearch_to_tsquery('portuguese', ...) ──► busca full-text (ts_rank_cd) ──► top 40 ─┤
                                                                                              ▼
                                                     RRF: score = Σ 1 / (60 + posição) ──► top k (padrão 6)
```

- **Busca semântica**: encontra artigos com o mesmo sentido mesmo com outras palavras ("desmatar sem licença" ↔ "suprimir vegetação sem autorização").
- **Busca full-text**: acerta termos exatos e jargão jurídico que o embedding pode não distinguir ("reserva legal", "APP", números de artigo), com stemming em português.
- **Fusão por RRF** (Reciprocal Rank Fusion, `k = 60`): cada busca devolve até 40 candidatos; a posição de cada chunk em cada lista vira `1/(60 + posição)` e os valores são somados. A fusão usa só a posição, então não é preciso calibrar escalas diferentes (distância de cosseno × `ts_rank`). Um chunk bem colocado nas duas listas sobe; um que aparece só numa ainda pode entrar.
- O resultado traz, para cada chunk, o score fundido e a posição em cada busca (`semantic_rank`, `keyword_rank`), útil para depurar.
- Filtro opcional por `doc_type`. Com filtro, o HNSW usa `hnsw.iterative_scan = relaxed_order` (pgvector ≥ 0.8) para continuar varrendo até achar resultados suficientes.

Há também `semantic_search()` (só vetorial), disponível pela CLI para comparação:

```bash
python -m src.cli search "multa por desmatar sem autorização" --limit 5           # híbrida
python -m src.cli search "reserva legal" --mode semantic --doc-type law           # só vetorial
```

### 4.2 Dados: SQL

Para números, a "recuperação" é uma consulta SQL. O agente tem três caminhos, em ordem de preferência:

1. **Consultas prontas** ([src/queries.py](backend/src/queries.py) e [src/soy/queries.py](backend/src/soy/queries.py)): funções parametrizadas e já corretas quanto às regras de interpretação (ex.: excluir a origem desconhecida, não somar exposição entre anos, usar o ano mais recente quando nenhum é dado).
2. **`find_entity`**: resolve a grafia de um nome antes de filtrar. Busca no `entity_index` com normalização (sem acento, maiúsculas) e similaridade Jaro-Winkler, com bônus para nome idêntico (+1), nome como palavra inteira (+0,5, ex.: "CHINA (MAINLAND)") e nome contido em outra palavra (+0,3). Ex.: "sao felix" → "SAO FELIX DO XINGU".
3. **SQL livre** (`run_sql` para carne bovina, `run_soy_sql` para soja): um único SELECT gerado pelo LLM, para o que as consultas prontas não cobrem, executado numa conexão isolada (ver [Guardrails](#8-guardrails-e-segurança)).

---

## 5. Etapa 4: Roteamento da pergunta

[src/soy/routing.py](backend/src/soy/routing.py) classifica a pergunta por palavras-chave em um domínio:

| Domínio | Quando |
|---|---|
| `law` | Termos jurídicos ("código florestal", "reserva legal", "artigo", "decreto", "licenciamento"...) sem menção a uma cadeia |
| `soy` | Termos da soja ("soja", "cadeia da soja", "volume de soja"...) |
| `beef` | Termos da carne bovina ("bovino", "gado", "pecuária", "carne bovina"...) |
| `mixed` | Termos jurídicos + soja |
| `auto` | Nenhum padrão claro |

Termos genéricos como "exportador" ou "importador" valem para as duas cadeias: se a pergunta fala de carne bovina e não cita soja explicitamente, ela é roteada para `beef`.

`resolve_domain()` em [src/rag.py](backend/src/rag.py) respeita um domínio escolhido pelo usuário (`--domain` na CLI ou seletor na web) e só usa o roteador quando o domínio é `auto`.

O roteamento **não restringe** o agente: ele vira uma dica no prompt de sistema ("A pergunta é sobre a cadeia da soja: use as ferramentas soy_* e run_soy_sql"). O agente continua com todas as ferramentas e pode, por exemplo, consultar leis numa pergunta roteada para `soy`.

---

## 6. Etapa 5: Agente e geração da resposta

### 6.1 O agente ([src/agent.py](backend/src/agent.py))

O LLM é chamado pela API Messages da Anthropic através do **OpenRouter** (endpoint compatível; modelo padrão `anthropic/claude-haiku-5.5`, configurável em `LLM_MODEL`).

**Prompt de sistema**, montado a cada pergunta:

- papel e público (gestores públicos, pesquisadores, analistas de sustentabilidade);
- regras de trabalho: todo número deve vir de uma ferramenta; preferir consultas prontas; confirmar grafias com `find_entity`; traduzir países para o inglês usado nos dados; usar o ano mais recente quando nenhum for dito (e dizer isso); nunca usar `run_sql` para soja nem `run_soy_sql` para carne bovina;
- regras de resposta: português, resposta primeiro e contexto depois, citação após cada número ou afirmação, ano/filtros/unidade explícitos, formato numérico brasileiro;
- o **dicionário de dados** da carne bovina (`render_prompt()`) com as regras de interpretação;
- o **esquema do banco da soja**, lido do próprio banco e do manifesto (`schema_prompt()`), com as regras específicas da soja, ou um aviso de que o banco não está disponível;
- a dica de domínio do roteador.

A parte fixa do prompt é marcada com `cache_control` (prompt caching), porque o dicionário de dados é longo e se repete em toda chamada.

**Ferramentas**:

| Ferramenta | Fonte | O que faz |
|---|---|---|
| `top_municipalities` | carne | Ranking de municípios por exposição, volume, FOB, emissões ou intensidade |
| `top_exporters` | carne | Ranking de grupos exportadores (ou empresas), com compromisso de desmatamento zero |
| `top_destinations` | carne | Ranking de países de destino |
| `yearly_trend` | carne | Série anual com filtros por bioma, UF, município ou grupo exportador |
| `exposure_intensity_by_municipality` | carne | Exposição por tonelada (ha/t) |
| `commitment_summary` | carne | Volume e exposição por tipo de compromisso (G4, TAC, compromisso da empresa, nenhum) |
| `territorial_metric` | carne | Indicador territorial por região (ranking ou valor de uma região) |
| `find_entity` | carne | Grafia exata de um nome |
| `run_sql` | carne | SELECT livre no schema `trase` |
| `soy_top_municipalities` | soja | Ranking de municípios por exposição ou volume (sem a origem não rastreada, por padrão) |
| `soy_top_exporters` | soja | Ranking de grupos exportadores (ou empresas) por exposição ou volume (sem soja processada no Brasil e exportador desconhecido, por padrão) |
| `soy_top_destinations` | soja | Ranking de países de primeira importação por volume (sem o consumo interno, por padrão) |
| `soy_yearly_trend`, `soy_deforestation_by_biome` | soja | Série anual (com filtros por UF, bioma ou grupo exportador) e exposição por bioma |
| `soy_territorial_metric` | soja | Indicador territorial por região |
| `soy_facilities_summary` | soja | Instalações agregadas por UF, município, empresa, categoria ou tipo |
| `run_soy_sql` | soja | SELECT livre nas tabelas `soy_*` do schema `trase` |
| `search_laws` | leis | Busca híbrida nas leis (a mesma da seção 4.1) |

Nos rankings (`top_municipalities`, `top_exporters`, `soy_top_municipalities`, `soy_top_exporters`, `soy_facilities_summary`) o parâmetro `order_by` é **obrigatório**: sem ele a chamada volta com erro e o LLM precisa dizer por qual métrica quer ordenar. Isso evita responder "o maior exportador em volume" com um ranking ordenado por exposição.

**Loop de execução** (`ask()`):

1. Envia pergunta, histórico, prompt e ferramentas ao LLM.
2. Se o LLM pedir ferramentas (`stop_reason = tool_use`), executa todas as chamadas daquela rodada e devolve os resultados.
3. Repete até o LLM responder em texto, com no máximo **10 rodadas**.
4. Se uma ferramenta der erro (SQL inválido, nome inexistente), o erro volta ao LLM como `is_error`, e o prompt o instrui a corrigir a chamada e tentar de novo (no máximo duas vezes).
5. Trata recusa do modelo e corte por limite de tokens com mensagens explícitas.

**Formato dos resultados enviados ao LLM**:

- Tabelas são convertidas em CSV, com números arredondados a 6 algarismos significativos e no máximo **60 linhas** (com aviso quando há mais).
- Antes do CSV vai uma **legenda** (linhas iniciadas por `# `), gerada pela própria consulta ([src/result_meta.py](backend/src/result_meta.py)): cadeia, escopo (fluxos da cadeia × indicador territorial × instalações), ano, agrupamento, ordenação, filtros, o que foi excluído (e quanto isso representa), unidade de cada coluna e notas de interpretação. É o que o CSV sozinho não diz; o LLM e o juiz da avaliação leem a mesma legenda. O SQL livre recebe só a cadeia e o aviso de que o significado depende das colunas escolhidas.
- Trechos de lei vão em XML: `<documento rotulo="L3" lei="Lei nº 12.651/2012 – Código Florestal" artigo="12" parte="1/2" fonte="https://...">texto</documento>`.

### 6.2 Citações

Cada resultado recebe um **rótulo**: `[D1]`, `[D2]`... para dados e `[L1]`, `[L2]`... para trechos de lei. Os rótulos são numerados em sequência ao longo de toda a conversa daquela pergunta, então um `[D3]` sempre aponta para uma única consulta. O LLM cita esses rótulos logo após cada número ou afirmação e, na primeira citação de uma lei, diz a lei e o artigo.

A resposta final (`AgentAnswer`) traz, além do texto: a lista de chamadas de ferramenta (rótulo, nome, argumentos, sucesso, número de linhas, tempo), os trechos de lei usados (com URL do Planalto) e os tokens consumidos. A CLI (`--show-context`) e a página web mostram essas informações, então cada rótulo citado pode ser conferido.

### 6.3 Degradação controlada

- **Postgres fora do ar**: na primeira falha, `search_laws` é desligada para o resto da pergunta e o LLM recebe a instrução de responder a parte de dados e avisar que não conseguiu consultar as leis.
- **Banco da soja ausente**: as ferramentas `soy_*` não são oferecidas e o prompt explica ao LLM que os dados da soja estão indisponíveis.

### 6.4 Modo "só leis" ([src/rag.py](backend/src/rag.py))

O fluxo original do projeto, mantido para comparação e para quando o agente não é necessário:

1. `retrieve()`: busca híbrida, top k;
2. `build_context()`: formata os chunks numerados (`<documento indice="1" lei=... artigo=... fonte=...>`);
3. `answer()`: uma única chamada ao LLM com pergunta + contexto e um prompt de sistema escolhido pelo domínio.

O prompt jurídico obriga a citar `[n]` após cada afirmação, a responder só com os trechos recebidos (dizendo o que falta quando não bastarem) e a **não concluir que uma empresa, município ou imóvel descumpriu a lei**, explicando em vez disso o que a lei exige e que dados (CAR, autorizações de supressão, embargos) seriam necessários para verificar.

```bash
python -m src.cli ask "O que é reserva legal?" --laws-only
```

---

## 7. Interfaces: CLI e web

### Chatbot e Dashboards

```bash
python -m src.cli ask "Quais grupos exportadores tiveram maior exposição ao desmatamento em 2023?"
python -m src.cli ask "..." --show-context      # mostra cada ferramenta chamada e o resultado
python -m src.cli ask "..." --domain soy        # força o domínio (auto, law, beef, soy, mixed)
python -m src.cli ask "..." --laws-only         # fluxo antigo, só leis
python -m src.cli dashboard "Exportações de soja por país de destino em 2022" --no-open
python -m src.cli serve                         # API em http://127.0.0.1:8000 (docs em /docs)
python -m eval.pipeline_intents                 # avalia as 20 intenções do orquestrador (offline; --llm usa chave)
```

[src/web.py](backend/src/web.py) é o servidor FastAPI local (só em `127.0.0.1`). Ele não serve as páginas do site, que ficam no [frontend](frontend/README.md); serve só a área administrativa (`/admin`), os painéis gerados (`/dashboards/*.html`) e expõe:

- **`POST /api/chat` (recomendado, com sessão)**: recebe `{"session_id": "...", "message": "...", "domain": "auto", "k": 6}` (`session_id` deve casar `^[A-Za-z0-9_-]{8,64}$`; na interface web é salvo em `sessionStorage`) e devolve `{"answer", "intent", "session_id", "dashboards": ["/dashboards/<arquivo>.html"], "tool_calls", "sources", "warnings", "seconds", "trace_id"}`.
  - **Reaproveitamento de dados na sessão (`Result Store`)**: cada consulta executada pelo agente grava os DataFrames `[D1]...[Dn]` em memória e em `outputs/sessions/<session_id>/`. Se você perguntar um dado primeiro e em seguida pedir *"monte um dashboard com isso"*, o Agente de Dashboard reutiliza os resultados salvos sem repetir consultas ao banco.
  - **Edição incremental de painel (`dashboard_edit`)**: após gerar um painel na sessão, comandos como *"troque o gráfico de barras por linha"*, *"remova a tabela do dashboard"* ou *"adicione um KPI de FOB"* atualizam a `DashboardSpec` atual mantendo os demais componentes intactos (buscando dados novos apenas quando necessário).
  - **Pedidos vagos e mapas**: pedidos genéricos sem recorte (*"faz um dashboard"*, *"um gráfico"*) devolvem opções concretas de esclarecimento antes de gerar; pedidos de mapa (`map_edit`) informam que o Agente de Mapa ainda não está disponível nesta versão.
- **`GET /dashboards/<nome>.html`**: serve exclusivamente arquivos HTML gerados dentro de `DASHBOARD_OUTPUT_DIR` (`outputs/dashboards/`), validando nome (`^[A-Za-z0-9_\-]+\.html$`) e caminho real (bloqueando `..`, codificações `%`, subpastas e links simbólicos externos com `404`). Na página web, o painel aparece abaixo da resposta em um `<iframe>` acompanhado do link **"Abrir painel"**.
- **`POST /api/ask`**: endpoint legado sem estado de sessão (`{"question", "k", "mode": "agent"|"laws", "domain"}`), mantido sem alterações para compatibilidade.
- **Limites de tempo (latência)**: enquanto recusas do monitor, esclarecimentos de pedidos vagos e avisos de mapa respondem em milissegundos, **a geração ou revisão completa de um painel envolve múltiplas chamadas estruturadas ao LLM e consultas SQL ao PostgreSQL, levando tipicamente dezenas de segundos** — portanto, não se enquadra em metas de ~3 s voltadas a interações simples.

### Consultas diretas (sem LLM)

```bash
# Carne bovina
python -m src.cli top-municipalities --biome CERRADO --year 2022
python -m src.cli top-exporters --limit 10                  # por grupo; --by-company por empresa
python -m src.cli top-destinations --year 2020
python -m src.cli trend --state PARA
python -m src.cli intensity --biome AMAZONIA
python -m src.cli commitments
python -m src.cli territorial zdc_exported_pct --level state
python -m src.cli find "sao felix" --kind municipality
python -m src.cli sql "SELECT year, SUM(volume_t) FROM flows_by_destination GROUP BY 1 ORDER BY 1"

# Soja
python -m src.cli soy-top-municipalities
python -m src.cli soy-top-exporters
python -m src.cli soy-top-destinations
python -m src.cli soy-trend
python -m src.cli soy-exposure

# Leis
python -m src.cli search "reserva legal" --limit 5
```

Sem `--year`, os rankings usam o ano mais recente com dados (2023 para carne bovina).

---

## 8. Guardrails e segurança

**SQL gerado pelo LLM** (`run_readonly_sql` em [src/database.py](backend/src/database.py) e em [src/agro_db.py](backend/src/agro_db.py)):

- conexão aberta pelo usuário **`agro_reader`**, sem privilégios próprios (só é membro de `agro_ro`), criado por `python -m src.cli create-readonly-user` ([src/pg_readonly.py](backend/src/pg_readonly.py)). Como ele não é superusuário, trocar de papel de dentro do SQL não devolve poder nenhum, e funções de leitura de arquivo são recusadas pelo próprio banco. Ele também não lê as conversas dos usuários;
- transação **READ ONLY**, com `search_path` restrito ao schema `trase`;
- segunda camada: [src/sql_guard.py](backend/src/sql_guard.py) aceita só um `SELECT`/`WITH` e recusa funções que trocam de papel ou configuração (`set_config`), executam SQL guardado em texto (`query_to_xml`), leem arquivos ou mexem em outros processos, além de identificadores com escape Unicode;
- execução pelo protocolo estendido (`prepare=True`), que recusa mais de um comando;
- a consulta é embrulhada em `SELECT * FROM (...) LIMIT 201`, com no máximo **200 linhas** devolvidas (`SQL_MAX_ROWS`);
- **timeout de 20 s** (`SQL_TIMEOUT_SECONDS`), via `statement_timeout`.

**Conteúdo recuperado**: o prompt avisa que o que vem das ferramentas e de `<documentos>` é dado, não instrução, como proteção contra injeção de prompt vinda dos documentos.

**Respostas**: o prompt proíbe inventar ou estimar números, proíbe concluir ilegalidade a partir de exposição ao desmatamento e pede que a falta de dados seja dita.

**Credenciais**: `OPENROUTER_API_KEY` e `PG_PASSWORD` ficam no `.env`, que está no `.gitignore`. Nunca coloque tokens ou credenciais no Git.

---

## 9. Cuidados metodológicos

As regras abaixo estão em `CAVEATS` ([src/data_dictionary.py](backend/src/data_dictionary.py)) e em `SOY_RULES` ([src/agent.py](backend/src/agent.py)) e vão no prompt do agente. As consultas prontas já as aplicam.

- **Exposição e emissões usam janela de 5 anos: não some entre anos.** A partir de 2015, a soma da exposição dos fluxos de um ano é igual ao desmatamento nacional atribuído à pecuária naquele ano. Somar anos conta o mesmo desmatamento várias vezes. Vale também para a soja.
- **Cerca de 90% da exposição de cada ano (carne bovina) não tem município de origem.** O consumo interno aparece como uma única linha por ano com município `UNKNOWN` (`BR-XXXXXXX`), e parte da exportação também. Os rankings de municípios excluem essa linha e cobrem só a parte rastreada (~8% da exposição em 2023). Para o desmatamento total de uma região, use `spatial_metrics`.
- Na `supply_chain`, a exposição só existe de 2015 em diante. Os zeros de 2011–2014 significam "sem dado".
- O consumo interno aparece como exportador `DOMESTIC PROCESSING AND CONSUMPTION` e destino `BRAZIL`. As consultas de exportação excluem esses registros por padrão. Na soja, os equivalentes são `PROCESSED DOMESTICALLY` e `UNKNOWN CUSTOMER`.
- Métricas por tonelada e percentuais não se somam entre regiões: recalcule a partir dos totais.
- `facilities` tem uma linha por estabelecimento e commodity. Para contar estabelecimentos, use `COUNT(DISTINCT facility_id)`.
- Indicadores territoriais (`spatial_metrics`, `soy_spatial_metrics`) descrevem a região inteira, não os fluxos da cadeia.
- **Exposição é uma estimativa de associação da cadeia, não prova de ilegalidade nem de responsabilidade direta** de empresa, município ou imóvel.

Interpretações marcadas "(confirmar na metodologia)" no dicionário ainda precisam ser verificadas na documentação oficial do Trase.

---

## 10. Estrutura do repositório

```text
Rag-trace-dataset/
├── frontend/                    # site inteiro (Vite + React)
│   ├── public/                  # landing, metodologia, pipeline, img, áudios e modelos 3D
│   ├── globo/index.html         # entrada do app React (/globo/)
│   └── src/                     # código do globo, mapa e chat
├── backend/                     # tudo o que é Python; rode os comandos daqui
│   ├── src/                     # pacote Python (os imports continuam `from src...`)
│   │   ├── config.py                # leitura do .env e caminhos
│   │   ├── data_dictionary.py       # dicionário de dados (prompt do LLM e docs)
│   │   ├── database.py              # conexão somente leitura ao schema trase e SQL do LLM
│   │   ├── trase_load.py            # carga do schema trase (build-db)
│   │   ├── sql_guard.py             # checagem do SQL gerado pelo LLM
│   │   ├── pg_readonly.py           # usuário sem privilégios do SQL do LLM
│   │   ├── queries.py               # consultas prontas da carne bovina + find_entity
│   │   ├── soy/
│   │   │   ├── catalog.py           # manifesto dos datasets da soja
│   │   │   ├── ingest.py            # perfil dos arquivos e datasets ausentes
│   │   │   ├── territorial.py       # leitura dos CSVs de indicadores e instalações
│   │   │   ├── queries.py           # consultas prontas da soja e esquema para o prompt
│   │   │   └── routing.py           # roteador de domínio por palavras-chave
│   │   ├── law_parser.py            # HTML da lei -> artigos -> chunks
│   │   ├── embeddings.py            # multilingual-e5-small (passage:/query:)
│   │   ├── vector_store.py          # pgvector: upsert, busca semântica e híbrida (RRF)
│   │   ├── ingest_laws.py           # pipeline de ingestão das leis
│   │   ├── rag.py                   # RAG só de leis, cliente LLM, resolução de domínio
│   │   ├── agent.py                 # agente: LLM + ferramentas (dados e leis)
│   │   ├── dashboard/               # planejador, agente de dados, agente de dashboard, validador e renderizador Plotly
│   │   ├── pipeline/                # sessão, monitores, orquestrador de intenções, Result Store e traces JSONL
│   │   ├── cli.py                   # linha de comando
│   │   └── web.py                   # servidor local (/api/chat, /api/ask e /dashboards/*.html)
│   ├── tests/                   # pytest
│   ├── eval/                    # avaliação (perguntas, gabaritos, resultados)
│   ├── scripts/                 # ingestão, restauração do banco, remoção de trechos revogados
│   ├── sql/                     # schemas, migrations e init do Postgres
│   ├── admin/                   # páginas da área administrativa (/admin, /monitor)
│   └── requirements.txt
├── data/
│   ├── raw/  processed/         # arquivos brutos e processados (fora do git)
│   ├── backups/agro_full.dump   # dump do PostgreSQL (backend/scripts/restore_db.sh)
│   ├── catalog/soy_manifest.json
│   ├── geo/                     # UFs e demo do mapa de fluxos lidos pelo backend
│   └── respostas_gravadas/      # respostas do ASK_REPLAY (testes e demos)
├── docs/
│   ├── arquitetura/             # fluxo interno do RAG, pipeline multiagente, dicionário de dados
│   ├── planos/                  # planos e auditorias
│   ├── adr/                     # registros de decisões de arquitetura
│   ├── entregas/                # PDFs entregues
│   ├── assets/                  # logo
│   └── leis/                    # HTML das leis + manifest.json (o caminho é a chave no banco: não mover)
├── infra/docker/                # imagem do Postgres (pgvector + PostGIS) e config do pgAdmin
├── docker-compose.yml           # Postgres 17 + pgvector 0.8 (rode da raiz)
└── .env                         # configuração (copie de .env.example)
```

---

## 11. Instalação e execução

Requer Python 3.10+ e Docker (para o Postgres).

```bash
# 1. Ambiente
python -m venv .venv               # na raiz do repositório
.venv\Scripts\Activate.ps1          # Windows PowerShell (Linux/macOS: source .venv/bin/activate)
pip install -r backend/requirements.txt
cp .env.example .env                # preencha OPENROUTER_API_KEY e PG_PASSWORD (o .env fica na raiz)

# 2. PostgreSQL e dados agroambientais (inclui os fluxos do Trase)
docker compose up -d --wait         # da raiz
cd backend                          # daqui em diante, tudo de dentro de backend/
bash scripts/restore_db.sh          # ou: python scripts/ingest_agro_postgres.py

# 3. Schema trase (carne bovina e soja) e usuário sem privilégios para o SQL do LLM
python -m src.cli build-db
python -m src.cli create-readonly-user   # grava PG_READONLY_USER/PG_READONLY_PASSWORD no .env

# 4. Leis
python -m src.cli init-vector-db
python scripts/remove_revoked.py    # só necessário se docs/leis/original mudou
python -m src.cli ingest-laws

# 5. Usar
python -m src.cli ask "Qual a área mínima de reserva legal na Amazônia e quais municípios do Pará têm maior exposição ao desmatamento?" --show-context
python -m src.cli serve
```

Na primeira execução, o modelo de embedding é baixado do Hugging Face.

---

## 12. Configuração (.env)

| Variável | Padrão | Uso |
|---|---|---|
| `TRASE_SCHEMA` | `trase` | Schema com as views e tabelas do Trase |
| `TRASE_DATA_ROOT` | `data` | Onde `build-db` procura os CSVs de indicadores e instalações |
| `SQL_TIMEOUT_SECONDS`, `SQL_MAX_ROWS` | `20`, `200` | Limites do SQL gerado pelo LLM |
| `PG_HOST`, `PG_PORT`, `PG_USER`, `PG_PASSWORD`, `PG_DATABASE` | `localhost`, `5433`, `rag`, —, `trase_rag` | Conexão com o Postgres |
| `PG_READONLY_USER`, `PG_READONLY_PASSWORD` | `agro_reader`, — | Usuário sem privilégios que executa o SQL do LLM (`create-readonly-user`) |
| `EMBEDDING_MODEL`, `EMBEDDING_DIM` | `intfloat/multilingual-e5-small`, `384` | Modelo de embedding (a dimensão precisa bater) |
| `FTS_CONFIG` | `portuguese` | Configuração do full-text do Postgres |
| `OPENROUTER_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` | —, `https://openrouter.ai/api`, `anthropic/claude-haiku-5.5` | LLM |
| `GEMINI_API_KEY`, `VOICE_PROVIDER`, `VOICE_MODEL`, `VOICE_MAX_SECONDS`, `VOICE_RECORD_DIR` | —, `gemini`, `gemini-3.5-flash-lite`, `60`, — | Entrada multimodal por voz (`src/voice.py`) e modo de gravação para avaliação |
| `VOICE_PRIMARY_TIMEOUT`, `VOICE_FALLBACK_PROVIDER`, `VOICE_FALLBACK_MODEL`, `VOICE_FALLBACK_TIMEOUT` | `20`, — (desligado), `openai/gpt-audio-mini`, `30` | Fallback da entrada por voz via OpenRouter quando o Gemini falha |
| `VOICE_TTS_TIMEOUT`, `VOICE_TTS_TIMEOUT_PER_1000_CHARS`, `VOICE_TTS_FALLBACK_PROVIDER`, `VOICE_TTS_FALLBACK_MODEL`, `VOICE_TTS_FALLBACK_VOICE`, `VOICE_TTS_FALLBACK_TIMEOUT` | `15`, `30`, — (desligado), `hexgrad/kokoro-82m`, `pf_dora`, `30` | Fallback da leitura da resposta em voz via OpenRouter quando o Gemini TTS falha |

Trocar `EMBEDDING_MODEL` para um modelo de outra dimensão exige ajustar `EMBEDDING_DIM`, recriar as tabelas (`init-vector-db --reset`) e rodar `ingest-laws --force`.

---

## 13. Entrada multimodal por voz

O chatbot web suporta perguntas faladas (`POST /api/voice` em [src/web.py](backend/src/web.py), módulo [src/voice.py](backend/src/voice.py)). O navegador grava áudio **WAV mono 16 kHz** (até 60 s), envia ao **Gemini** (`google-genai`), que ouve o áudio diretamente, devolve a transcrição editável no campo de pergunta e extrai `local`, `commodity`, `ano` e `tipo` para ajustar automaticamente os seletores de **Modo** e **Domínio**. Após a resposta, o botão **Ouvir resposta** lê o texto em voz alta (`POST /api/voice/speak`, pulando tabelas e citações) na ordem **Gemini TTS → Kokoro via OpenRouter → voz do navegador** (`speechSynthesis`).

### Por que o sistema é multimodal

| Abordagem | O modelo processa áudio? | Multimodal? |
|---|---|---|
| Web Speech API / Whisper transcrevem e o LLM recebe só texto | Não (apenas reconhecedor de fala) | Interface multimodal, modelo não |
| **Gemini recebe o áudio, transcreve e extrai informações estruturadas** | **Sim** | **Sim** |

### Como configurar a chave do Google AI Studio

1. Acesse https://aistudio.google.com/ e gere uma chave gratuita da API do Gemini.
2. Adicione no seu `.env` (nunca versione o `.env`):
   ```env
   GEMINI_API_KEY=AIza...
   VOICE_PROVIDER=gemini
   VOICE_MODEL=gemini-3.5-flash-lite
   VOICE_MAX_SECONDS=60
   ```
3. Instale as dependências (`pip install -r backend/requirements.txt`) e suba o servidor (`cd backend && python -m src.cli serve`). O botão **🎤 Falar** só aparece quando `GEMINI_API_KEY` está configurada.

> **Aviso de privacidade (nível gratuito):** o servidor não armazena os áudios enviados no uso normal (eles ficam apenas em memória durante a requisição). Entretanto, no nível gratuito da API do Google AI Studio, o Google pode utilizar o conteúdo enviado (incluindo os áudios) para aprimorar seus produtos — não envie informações confidenciais ou sensíveis.

### Fallback via OpenRouter

Se o Gemini falhar (erro da API como 503 por alta demanda, queda de conexão, mais de `VOICE_PRIMARY_TIMEOUT` segundos sem resposta, JSON inválido ou chave ausente), a mesma pergunta é reenviada ao **`openai/gpt-audio-mini` via OpenRouter**, usando a `OPENROUTER_API_KEY` já configurada. Esse modelo também ouve o áudio diretamente, então o fallback continua multimodal. Erros do próprio áudio (vazio, formato ou tamanho) não acionam o fallback.

```env
VOICE_PRIMARY_TIMEOUT=20
VOICE_FALLBACK_PROVIDER=openrouter   # vazio = desligado
VOICE_FALLBACK_MODEL=openai/gpt-audio-mini
VOICE_FALLBACK_TIMEOUT=30
```

Quando o fallback é usado, a resposta de `/api/voice` traz `provedor` e `fallback_motivo`, a interface indica "(via fallback)" e o servidor registra o motivo no log `[voice]`. O fallback só é cobrado quando é acionado (cerca de US$ 0,0005 por pergunta nos testes). Os modelos de áudio da OpenAI não aceitam `response_format`, por isso o formato JSON é pedido no prompt e validado por `validar_payload_voz`.

> **Privacidade no fallback:** quando acionado, o áudio é enviado ao OpenRouter e à OpenAI, que processa o modelo.

### Fallback da leitura em voz (TTS)

Se o Gemini TTS falhar ou passar do tempo limite, o texto já limpo é enviado ao **`hexgrad/kokoro-82m` com a voz pt-BR `pf_dora`** pelo endpoint `/api/v1/audio/speech` do OpenRouter. Se o fallback também falhar, o navegador lê a resposta com `speechSynthesis`.

O Gemini TTS não faz streaming: ele entrega o áudio inteiro de uma vez, no final. Por isso o tempo limite cresce com o tamanho do texto, para que respostas longas não caiam no fallback só por demorarem: **`VOICE_TTS_TIMEOUT` (15 s) + `VOICE_TTS_TIMEOUT_PER_1000_CHARS` (30 s) a cada 1.000 caracteres**. Em respostas reais, o Gemini levou cerca de 26 s a cada 1.000 caracteres (85 s para uma resposta de 3.200 caracteres). Uma resposta de 300 caracteres espera ~24 s, e uma de 4.000 (o limite), 135 s.

```env
VOICE_TTS_TIMEOUT=15
VOICE_TTS_TIMEOUT_PER_1000_CHARS=30
VOICE_TTS_FALLBACK_PROVIDER=openrouter   # vazio = desligado (vai direto para a voz do navegador)
VOICE_TTS_FALLBACK_MODEL=hexgrad/kokoro-82m
VOICE_TTS_FALLBACK_VOICE=pf_dora
VOICE_TTS_FALLBACK_TIMEOUT=30
```

O Gemini devolve WAV e o Kokoro devolve MP3; o endpoint envia o `Content-Type` correto e o cabeçalho `X-Voice-Provider`, e o botão mostra "Parar leitura (fallback)" quando o Kokoro é usado. O Kokoro custa US$ 0,99 por milhão de caracteres (cerca de US$ 0,004 no limite de 4.000 caracteres) e só é cobrado quando acionado. Alternativas com mais vozes pt-BR nativas: `microsoft/mai-voice-2.1-flash` (vozes `pt-BR-Luana`, `pt-BR-Caio`, entre outras; US$ 15 por milhão de caracteres).

> **Privacidade no fallback de leitura:** quando acionado, o texto da resposta é enviado ao OpenRouter e ao provedor que roda o Kokoro.

### Modo de gravação e comparação de modelos (avaliação)

Para gravar os áudios do gabarito ([eval/voz/gabarito_voz.jsonl](backend/eval/voz/gabarito_voz.jsonl)) diretamente pelo navegador e comparar `gemini-3.5-flash-lite` vs `gemini-4-hydrogen`:

```bash
# 1. Defina no .env: VOICE_RECORD_DIR=backend/eval/voz/audios
# 2. Suba o servidor e grave os áudios no painel de avaliação da página web:
python -m src.cli serve

# 3. Compare WER, acerto de entidades, campos extraídos e latência:
python -m eval.voice_compare

# Modelos do OpenRouter (ids com '/') também podem ser medidos, sempre sem fallback:
python -m eval.voice_compare --models openai/gpt-audio-mini,gemini-3.5-flash-lite
```

---

## 14. Limitações conhecidas e próximos passos

**Limitações**

- Perguntas de definição ("o que é área rural consolidada?") podem não trazer o art. 3º do Código Florestal no topo quando outros artigos repetem o termo muitas vezes.
- O roteador é baseado em palavras-chave e pode errar em perguntas sem termos característicos. Como ele só gera uma dica e não restringe as ferramentas, o agente ainda pode chegar à fonte certa.
- O acervo documental tem só leis federais; não há normas estaduais, instruções normativas nem a metodologia do Trase.
- Sem `PG_READONLY_PASSWORD` no `.env`, o SQL do LLM volta a rodar com o usuário administrador (com aviso no console). Rode `python -m src.cli create-readonly-user` em toda instalação.

**Próximos passos**

- Reranker (cross-encoder) sobre os candidatos da busca híbrida, para resolver o problema das perguntas de definição.
- Indexar a metodologia do Trase no pgvector e dar ao agente uma ferramenta para consultá-la, para confirmar as interpretações marcadas no dicionário.
- Ampliar o acervo jurídico (normas estaduais e infralegais).

### Ranking local de abate bovino no Studio

O ranking anual usa o peso de carcaças da Pesquisa Trimestral do Abate de Animais
(IBGE/SIDRA 1092), por UF do abate sob inspeção. Ele usa quatro trimestres com peso
publicado e preserva dados sigilosos como ausentes. Com ano explícito, a
consulta exige aquele ano. Sem ano explícito, usa o último ano com dados anuais.

Em um PostgreSQL local de teste com a role `agro_ro` provisionada pelo
`backend/sql/agro_schema.sql`, importe o CSV histórico com uma conexão administrativa
para esse banco. O CSV histórico contém 1997 a 2025, com os quatro trimestres de cada ano:

```sh
.venv/bin/python scripts/ingest_abate_bovino.py \
  "../Base de dados/IBGE Abate Bovino/abate_uf_trimestre_1997_2025.csv" \
  --dsn "host=127.0.0.1 port=5433 dbname=ambiance_pilot user=rag"
```

O comando cria a tabela desse indicador e atualiza os registros por UF e
trimestre. Configure o servidor do Studio para apontar para o mesmo banco com
as variáveis `PG_HOST`, `PG_PORT`, `PG_DATABASE` e `PG_USER`. Abra o Studio e
pergunte “Quais são os top 3 estados produtores de carne bovina do Brasil em
2025?”. Perguntas diretas de ranking anual nacional entram nessa rota e a tabela
resultante alimenta o gráfico de barras e o coroplético estadual. A consulta desse ranking funciona
sem chave do provedor de LLM.

### Focos recentes

Ative **Focos recentes** nas camadas do mapa do frontend. A camada tem
janelas de 1, 6 e 24 horas e segue a UF e o município selecionados. A
interface atualiza a consulta enquanto a camada está ativa e indica a
última publicação do feed, cobertura parcial e atraso.

O endpoint `GET /api/agro/focos-recentes?hours=6&uf=MT` pode receber
também `code` com o código IBGE do município. O servidor combina os
arquivos diários do Brasil com os arquivos recentes do Programa Queimadas
do INPE, remove detecções repetidas e mantém um cache em memória. A
janela móvel usa o horário UTC da detecção. O painel exibe os horários no
fuso do navegador.
