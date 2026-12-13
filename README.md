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
2. [Preparação 1: dados tabulares](#2-preparação-1-dados-tabulares) (antes dela, a [visão geral da preparação](#preparação-dos-dados-offline))
3. [Preparação 2: leis (RAG documental)](#3-preparação-2-leis-rag-documental)
4. [Atendimento 1: recuperação](#4-atendimento-1-recuperação)
5. [Atendimento 2: roteamento da pergunta](#5-atendimento-2-roteamento-da-pergunta)
6. [Atendimento 3: agente e geração da resposta](#6-atendimento-3-agente-e-geração-da-resposta)
7. [Interfaces: CLI e web](#7-interfaces-cli-e-web)
8. [Guardrails e segurança](#8-guardrails-e-segurança)
9. [Cuidados metodológicos](#9-cuidados-metodológicos)
10. [Estrutura do repositório](#10-estrutura-do-repositório)
11. [Instalação e execução](#11-instalação-e-execução)
12. [Configuração (.env)](#12-configuração-env)
13. [Entrada multimodal por voz](#13-entrada-multimodal-por-voz)
14. [Limitações conhecidas e próximos passos](#14-limitações-conhecidas-e-próximos-passos)

---

## 1. Visão geral do pipeline

O caminho de uma pergunta, da tela até a resposta. Os bancos consultados aqui já foram carregados antes; essa preparação está nas [seções 2 e 3](#2-preparação-1-dados-tabulares).

```mermaid
flowchart TB
    Q["Pergunta<br/>(texto ou voz)"] --> RT{"Roteador<br/>precisa de lei?<br/>precisa de dados?"}
    RT -->|precisa de lei| LH["Busca híbrida<br/>nas leis"]
    LH -->|só lei| LG["LLM responde<br/>citando os artigos"]
    LH -->|"lei e dados:<br/>trechos [L1], [L2]..."| AG
    RT -->|"só dados ou conceito"| AG["Agente agro<br/>SQL + leis + mapa"]
    LG --> OL["Resposta citando<br/>os artigos"]
    AG --> OUT["Resposta com citações<br/>+ mapa e painel rápido"]
    OUT -.->|"opcional: botão Painel completo (IA)"| D1

    subgraph AD["Agente de Dashboard"]
        direction LR
        D1["Planeja"] --> D2["Busca dados<br/>e leis"] --> D3["Monta o<br/>visual"] --> D4{"Revisa"}
        D4 -->|"reprovado<br/>(até 2x)"| D3
    end
    D4 -->|aprovado| P["Painel completo"]
```

Em resumo:

1. **Entrada**: o usuário pergunta por texto ou por voz. A voz é transcrita (Gemini, com fallback via OpenRouter) e segue como texto ([seção 13](#13-entrada-multimodal-por-voz)).
2. **Roteamento**: o roteador ([src/ask_router.py](backend/src/ask_router.py)) pergunta ao LLM se a pergunta precisa de lei e se precisa de dados. Só lei vai para o agente de leis; o resto vai para o agente agro, que recebe os trechos de lei já buscados (pela mesma busca do caminho de leis, sem a resposta escrita por ele) quando a pergunta também precisa de lei. Pedido explícito de mapa ou gráfico é resolvido por regra, e, se o LLM falhar, palavras-chave fazem uma separação simples. Um segundo classificador, só por palavras-chave, marca o assunto (soja, carne bovina, leis ou misto) e vira uma dica para o agente ([seção 5](#5-atendimento-2-roteamento-da-pergunta)).
3. **Atalhos**: se a mesma pergunta já foi respondida (cache ou respostas gravadas) ou é um pedido simples de mapa, a resposta sai sem chamar o LLM.
4. **Busca**: trechos de lei vêm da **busca híbrida**, que junta a busca por significado (embeddings) e a busca por palavras (full-text) e funde as duas listas por RRF. Números vêm de **SQL**: consultas prontas ou um SELECT gerado pelo LLM, executado só para leitura ([seção 4](#4-atendimento-1-recuperação)).
5. **Agentes**:
   - no caminho **leis**, não há agente: o código busca uma vez e o LLM só escreve;
   - no caminho **dados**, um agente (LLM com ferramentas) decide em cada rodada o que consultar (SQL, leis, mapa) até ter o suficiente;
   - no **painel completo**, trabalha o **Agente de Dashboard** (passo 7).
6. **Resposta**: o texto cita cada número (`[D1]`, `[D2]`...) e cada trecho de lei (`[L1]`, `[L2]`...). O caminho só lei termina aí: devolve o texto e os trechos citados, sem mapa nem painel. No caminho do agente agro, junto podem vir mapa, linha do tempo e painel rápido, e só dele sai o botão **Painel completo (IA)**. Nos dois caminhos a resposta pode ser lida em voz. O fluxo interno detalhado está em [docs/arquitetura/FLUXO_INTERNO_RAG.md](docs/arquitetura/FLUXO_INTERNO_RAG.md).
7. **Painel completo (opcional)**: depois de uma resposta com dados, o usuário pode pedir um painel mais elaborado. Ele usa o botão **"Painel completo (IA)"**, que aparece abaixo da resposta no chat, ou o botão de mesmo nome no Studio da seleção, aberto pelo botão "Dashboard" da barra de seleção do mapa. Quem atende é o **Agente de Dashboard** ([src/dashboard/](backend/src/dashboard/)), que usa os mesmos bancos do fluxo normal:
   - reaproveita as tabelas que o chat já consultou (as de SQL e da série temporal), sem planejar nem consultar de novo. Só quando elas não existem, ou não têm a dimensão pedida (ex.: pediu por município e o chat trouxe por empresa), planeja os recortes e busca os dados por SQL em várias rodadas;
   - monta os gráficos como uma descrição em JSON, que o código desenha com Plotly;
   - revisa números e metodologia. Se reprovar, os problemas voltam ao LLM, que refaz o painel e o submete a nova revisão, até 2 vezes;
   - quando o pedido envolve legislação, busca nas leis, e os trechos entram como uma seção "Base legal". O código confere se cada multa ou prazo está mesmo no texto da lei.

   O painel é um pedido à parte, e não parte de toda resposta, porque faz várias chamadas ao LLM e leva dezenas de segundos ([seção 6](#6-atendimento-3-agente-e-geração-da-resposta)). Enquanto ele é gerado, uma barra abaixo do botão mostra a etapa atual ("3 de 5 · Montando o visual").

---

## Preparação dos dados (offline)

Antes de a aplicação responder qualquer pergunta, as duas fontes precisam estar no PostgreSQL. Isso roda na instalação, ou quando um dado ou uma lei muda, pela CLI ([src/cli.py](backend/src/cli.py)) e pelos scripts de `backend/scripts/`:

```mermaid
flowchart TB
    subgraph TAB["Dados tabulares (seção 2)"]
        direction TB
        A1[Fluxos do Trase<br/>carne bovina e soja] -->|ingest_agro_postgres.py<br/>ou restore_db.sh| A2[(PostgreSQL<br/>agro.fato_trase_fluxos)]
        B1[CSVs do Trase<br/>indicadores e instalações] -->|build-db| A3[(PostgreSQL<br/>schema trase)]
        A2 -->|views| A3
    end

    subgraph LEIS["Leis (seção 3)"]
        direction TB
        C1[HTML das leis<br/>Planalto] -->|remove_revoked.py| C2[HTML limpo<br/>sem trechos revogados]
        C2 -->|law_parser.py<br/>chunk por artigo| C3[Chunks]
        C3 -->|BAAI/bge-m3| C4[Embeddings 1024d]
        C4 -->|ingest-laws| C5[(PostgreSQL<br/>pgvector + tsvector)]
    end
```

1. **Dados tabulares**: os fluxos do Trase ficam em `agro.fato_trase_fluxos` (junto com as demais fontes agroambientais) e o schema `trase` expõe views sobre eles, tabelas de indicadores e instalações e um índice de nomes para resolver grafias.
2. **Leis**: são baixadas do Planalto, limpas, divididas por artigo, transformadas em embeddings e indexadas no Postgres com índice vetorial (HNSW) e índice de texto (GIN).

---

## 2. Preparação 1: dados tabulares

As fontes tabulares ficam no schema `agro` ([sql/agro_schema.sql](backend/sql/agro_schema.sql)), uma tabela por fonte: IBGE PAM, PPM e abate (`fato_ibge_*`), MapBiomas (`fato_mapbiomas_cobertura`, `fato_mapbiomas_desmatamento`), INPE DETER (`fato_inpe_deter`), Trase (`fato_trase_fluxos`), SEEG (`fato_seeg_emissoes`), Comex Stat (`fato_comex_exportacoes`) e as instalações com inspeção SIF (`dim_instalacoes_sif`, `dim_instalacoes`). Todas usam a mesma chave, código IBGE do município + ano, ligada a `dim_municipios` (nome, UF, bioma e geometria); é ela que permite cruzar fontes no mesmo município. `dim_fontes` cataloga cada fonte com órgão, URL, versão, período, grão e limitações. Sobre o `agro` há dois schemas derivados: `gold`, com views materializadas que juntam as fontes para o mapa e o agente agro ([sql/gold_views.sql](backend/sql/gold_views.sql)), e `trase`, descrito a seguir, usado pelas ferramentas do agente da Trase.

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
- **Dicionário de dados como fonte única**: [src/data_dictionary.py](backend/src/data_dictionary.py) descreve tabelas, colunas, unidades e regras de interpretação (`CAVEATS`). O mesmo conteúdo gera o prompt do agente (`render_prompt()`) e a documentação em [docs/arquitetura/dicionario_dados.md](docs/arquitetura/dicionario_dados.md) (`python -m src.cli dictionary`). Mudou o dicionário, mudam os dois.

### 2.2 Soja: manifesto

- [src/soy/catalog.py](backend/src/soy/catalog.py): o manifesto [data/catalog/soy_manifest.json](data/catalog/soy_manifest.json) lista cada dataset com arquivo de origem, versão, período, unidade e colunas obrigatórias. `python -m src.cli soy-profile` mostra os ausentes e o perfil das tabelas `soy_*`.
- [src/soy/territorial.py](backend/src/soy/territorial.py): leitura dos CSVs de indicadores e instalações (soja e carne bovina) em DataFrames, usada pela carga do schema `trase`.

As tabelas da soja (`soy_supply_chain`, `soy_spatial_metrics`, `soy_metric_catalog`, `soy_facilities`) ficam no mesmo schema `trase` e já têm tipos numéricos. Se elas estiverem vazias, o resto do sistema continua funcionando: o agente não recebe as ferramentas `soy_*` e avisa o usuário.

---

## 3. Preparação 2: leis (RAG documental)

Esta é a parte de RAG "clássico": documentos de texto → chunks → embeddings → banco vetorial.

### 3.1 Acervo

29 diplomas federais, em [docs/leis/](docs/leis/), descritos em [docs/leis/manifest.json](docs/leis/manifest.json) (título, tipo, URL no Planalto, data de promulgação, data de obtenção e sha256):

| Tema | Diplomas |
|---|---|
| Código Florestal, CAR e PRA | Lei 12.651/2012 (Código Florestal), Decreto 7.830/2012 (SICAR e CAR), Decreto 8.235/2014 (PRA), Lei 14.595/2023 (prazos do CAR e do PRA) |
| Infrações e crimes ambientais | Lei 9.605/1998 (Crimes Ambientais), Decreto 6.514/2008 (infrações e sanções administrativas) |
| Política e gestão ambiental | Lei 6.938/1981 (PNMA), LC 140/2011 (competências ambientais), Lei 15.190/2025 (Licenciamento Ambiental), Lei 9.433/1997 (Recursos Hídricos) |
| Biomas, florestas e conservação | Lei 11.428/2006 (Mata Atlântica), Lei 9.985/2000 (SNUC), Lei 11.284/2006 (Florestas Públicas), Decreto 11.687/2023 (desmatamento na Amazônia), Lei 14.944/2024 (Manejo Integrado do Fogo) |
| Clima e serviços ambientais | Lei 12.187/2009 (PNMC), Lei 15.042/2024 (SBCE, mercado de carbono), Lei 14.119/2021 (PSA), Lei 12.512/2011 (Bolsa Verde) |
| Cadeia da carne e agropecuária | Lei 12.097/2009 e Decreto 7.623/2011 (rastreabilidade bovina), Lei 4.829/1965 (Crédito Rural), Lei 8.171/1991 (Política Agrícola), Lei 14.785/2023 (Agrotóxicos) |
| Terra e povos tradicionais | Lei 11.952/2009 (regularização fundiária), Lei 8.629/1993 (Reforma Agrária), Lei 6.001/1973 (Estatuto do Índio), Decreto 1.775/1996 (terras indígenas), Decreto 4.887/2003 (terras quilombolas) |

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
- **Artigos longos são divididos**. O limite de um chunk é fixo em **480 tokens** (`DEFAULT_CHUNK_MAX_TOKENS` em [src/ingest_laws.py](backend/src/ingest_laws.py)), para que trocar de modelo de embedding não mude o chunking. Se o modelo aceitar menos que isso, vale o limite dele (`max_seq_length`) menos uma folga de 32 tokens. Artigos acima disso são divididos em **partes de até 256 tokens**, agrupando parágrafos inteiros, e **cada parte repete o cabeçalho e o caput**.
- As partes são menores que o limite de propósito: um artigo com muitos incisos sobre assuntos diferentes (ex.: as definições do art. 3º do Código Florestal) geraria um embedding "diluído", que não fica próximo de nenhuma pergunta específica.
- Se o caput for grande demais para ser repetido (mais da metade de uma parte), as partes repetem só "Art. N (continuação)".
- Um único parágrafo maior que o limite é quebrado por palavras.
- Os tokens são contados com o tokenizador do próprio modelo, para que nenhum chunk seja truncado em silêncio. A contagem sempre inclui a folga do prefixo `passage: `, para dar o mesmo chunking em todos os modelos XLM-RoBERTa (e5-small, e5-large e bge-m3).

Cada chunk guarda nos metadados o número do artigo, a parte (`parte`/`partes`) e a hierarquia, usados depois na citação.

### 3.4 Embeddings

[src/embeddings.py](backend/src/embeddings.py):

- Modelo padrão: **`BAAI/bge-m3`** (sentence-transformers), multilíngue, 1024 dimensões, roda localmente. Ele não usa prefixos.
- Modelos da família E5 (com "e5" no nome, como `intfloat/multilingual-e5-small` e `-large`) continuam suportados. Eles foram treinados com prefixos: **`passage: `** nos textos indexados e **`query: `** nas perguntas. Usar o prefixo errado (ou nenhum) piora a recuperação sem gerar erro, por isso o módulo detecta o modelo e aplica os prefixos automaticamente.
- As rodadas de avaliação jurídica em [eval/resultados/rag_juridico/](backend/eval/resultados/rag_juridico/) comparam e5-small, e5-large e bge-m3.
- Vetores normalizados (`normalize_embeddings=True`): a similaridade de cosseno vira produto interno.
- Ao carregar o modelo, a dimensão real é comparada com `EMBEDDING_DIM`; se divergirem, o programa para antes de gravar qualquer coisa.
- O modelo é lido da cópia já baixada no cache do Hugging Face, sem consultar o site; só é baixado se ainda não houver cópia. O servidor web o carrega ao ligar, em segundo plano (`EMBEDDING_PRELOAD`, [seção 12](#12-configuração-env)), e ele fica na memória enquanto o servidor estiver ligado.

### 3.5 Banco vetorial: PostgreSQL + pgvector

```bash
docker compose up -d --wait          # Postgres 17 + pgvector 0.8 na porta 5433
python -m src.cli init-vector-db     # cria tabelas e índices (idempotente)
python -m src.cli ingest-laws        # parse -> chunks -> embeddings -> Postgres
python -m src.cli vector-stats       # nº de documentos, chunks e modelos usados
```

O esquema está em [sql/schema.sql](backend/sql/schema.sql):

- **`documents`**: um registro por arquivo, com título, tipo (`law`), URL, data de obtenção, **sha256** e **modelo de embedding** usado.
- **`chunks`**: texto, contagem de tokens, metadados (JSONB), **`embedding vector(EMBEDDING_DIM)`** (1024 com o bge-m3) e **`tsv tsvector`** gerado automaticamente a partir do texto com a configuração `portuguese` (stemming em português).
- Índices: **HNSW** sobre o embedding com distância de cosseno (`m = 16`, `ef_construction = 64`), **GIN** sobre o `tsvector`, e índices em `document_id` e `doc_type`.

A ingestão ([src/ingest_laws.py](backend/src/ingest_laws.py)) lê o manifesto e, para cada lei:

1. **pula** a lei se o sha256 indexado for igual ao do arquivo (use `--force` para reindexar);
2. divide em artigos e chunks;
3. gera os embeddings em lote;
4. grava documento e chunks **numa única transação** (`upsert_document`): o documento é substituído e seus chunks antigos são apagados antes de inserir os novos, então uma falha no meio não deixa a lei pela metade.

[src/vector_store.py](backend/src/vector_store.py) não gera embeddings: recebe vetores prontos. Assim o armazenamento não depende da escolha do modelo. Ao inicializar, ele confere se a dimensão da coluna `embedding` bate com `EMBEDDING_DIM`; para trocar para um modelo de outra dimensão, é preciso recriar as tabelas e regerar os embeddings.

---

## 4. Atendimento 1: recuperação

### 4.1 Leis: busca híbrida com Reciprocal Rank Fusion

`hybrid_search()` em [src/vector_store.py](backend/src/vector_store.py), chamada por `retrieve()` em [src/rag.py](backend/src/rag.py):

```text
pergunta ──► embed_query(...) ─────────────► busca semântica (HNSW, cosseno) ──► top 40 ─┐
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

## 5. Atendimento 2: roteamento da pergunta

### 5.1 Qual agente responde ([src/ask_router.py](backend/src/ask_router.py))

O roteador faz ao LLM duas perguntas de sim ou não, `needs_law` (a resposta depende do que a lei diz?) e `needs_data` (depende de consultar dados?), e deriva o resto:

| needs_law | needs_data | Agente | Globo | Exemplo |
|:-:|:-:|---|:-:|---|
| sim | não | leis ([src/rag.py](backend/src/rag.py)) | não | "O que é reserva legal?" |
| não | sim | agro ([src/agro_chat.py](backend/src/agro_chat.py)) | sim | "Desmatamento no Acre em 2023" |
| sim | sim | agro, com os trechos de lei buscados antes | sim | "Quanto desmatou no Pará e qual a multa?" |
| não | não | agro, resposta em texto | não | "O que é a Amazônia Legal?" |

- **Lei buscada antes:** com `needs_law`, o agro recebe os trechos já numerados `[L1]`, `[L2]`… antes do primeiro turno, com a mesma busca do agente de leis (`rag.retrieve`). Ele ainda pode chamar `search_laws` para buscar mais. Se a busca falhar, a resposta de dados sai sem os trechos.
- **Pedido explícito de mapa ou gráfico:** resolvido por regra, sem LLM. Vai para o agro com globo, e o `/api/ask` pergunta ao LLM só o `needs_law`.
- **LLM fora do ar:** palavras-chave fazem uma separação simples. Palavra de lei sem palavra de dados vai para o agente de leis; o resto vai para o agro, que responde dados e leis.
- **O front não classifica a pergunta**: a landing e o globo seguem a resposta de `POST /api/ask/route`.

A escolha de um LLM no lugar de um classificador, e a comparação feita, estão em [docs/planos/PLANO_ROTEADOR.md](docs/planos/PLANO_ROTEADOR.md). Para conferir o roteador depois de mudar o prompt ou o modelo: `python -m eval.router_compare --systems llm_atual` em `backend/`, com as perguntas rotuladas de [eval/perguntas_roteador.jsonl](backend/eval/perguntas_roteador.jsonl).

### 5.2 Dica de domínio para o agente da Trase ([src/soy/routing.py](backend/src/soy/routing.py))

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

## 6. Atendimento 3: agente e geração da resposta

### 6.1 O agente ([src/agent.py](backend/src/agent.py))

As consultas prontas descritas aqui (carne bovina, soja e `find_entity`) são compartilhadas: o **agente agro** do site ([src/agro_chat.py](backend/src/agro_chat.py)) as recebe ao lado do `query_agro_sql`, com uma seção do prompt que manda preferi-las para as cadeias do Trase, e o agente de dados do painel completo também as usa. O loop de `agent.ask` descrito nesta seção continua servindo a CLI (`python -m src.cli ask`) e o `/api/chat`; a avaliação (`eval/run_eval.py`) roda o caminho do site (roteador → leis ou agro).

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

[src/web.py](backend/src/web.py) é o servidor FastAPI local (por padrão em `127.0.0.1:8000`; `python -m src.web --port 8000 --host ...` ou `python -m src.cli serve`). Ele não serve as páginas do site, que ficam no [frontend](frontend/README.md): `GET /` só devolve um JSON apontando para `/docs` e para o frontend. Serve a área administrativa (`/admin`, `/monitor`), os painéis gerados (`/dashboards/*.html`) e a API. A lista completa, com esquemas, fica em `http://127.0.0.1:8000/docs`. Os principais endpoints:

- **`POST /api/chat` (com sessão; o frontend atual não usa)**: recebe `{"session_id": "...", "message": "...", "domain": "auto", "k": 6}` (`session_id` deve casar `^[A-Za-z0-9_-]{8,64}$`; na interface web é salvo em `sessionStorage`) e devolve `{"answer", "intent", "session_id", "dashboards": ["/dashboards/<arquivo>.html"], "tool_calls", "sources", "warnings", "seconds", "trace_id"}`.
  - **Reaproveitamento de dados na sessão (`Result Store`)**: cada consulta executada pelo agente grava os DataFrames `[D1]...[Dn]` em memória e em `outputs/sessions/<session_id>/`. Se você perguntar um dado primeiro e em seguida pedir *"monte um dashboard com isso"*, o Agente de Dashboard reutiliza os resultados salvos sem repetir consultas ao banco.
  - **Edição incremental de painel (`dashboard_edit`)**: após gerar um painel na sessão, comandos como *"troque o gráfico de barras por linha"*, *"remova a tabela do dashboard"* ou *"adicione um KPI de FOB"* atualizam a `DashboardSpec` atual mantendo os demais componentes intactos (buscando dados novos apenas quando necessário).
  - **Pedidos vagos e mapas**: pedidos genéricos sem recorte (*"faz um dashboard"*, *"um gráfico"*) devolvem opções concretas de esclarecimento antes de gerar; pedidos de mapa (`map_edit`) informam que o Agente de Mapa ainda não está disponível nesta versão.
- **`GET /dashboards/<nome>.html`**: serve exclusivamente arquivos HTML gerados dentro de `DASHBOARD_OUTPUT_DIR` (`outputs/dashboards/`), validando nome (`^[A-Za-z0-9_\-]+\.html$`) e caminho real (bloqueando `..`, codificações `%`, subpastas e links simbólicos externos com `404`). Na página web, o painel aparece abaixo da resposta em um `<iframe>` acompanhado do link **"Abrir painel"**.
- **`POST /api/ask`**: endpoint sem estado de sessão (`{"question", "k", "mode": "agro"|"laws"|"agent"|"map", "domain", "history", "needs_law"}`). O front usa `agro` e `laws`. No modo `agro`, `needs_law` (opcional) faz o agente receber os trechos de lei buscados antes; quando ele não vem, o backend pergunta ao roteador.
- **`POST /api/ask/route`**: recebe `{"question", "previous_question"}` e devolve `{"agent": "laws"|"agro", "needs_law", "needs_data", "visual", "decided_by", "reason", "route"}` ([src/ask_router.py](backend/src/ask_router.py)). `needs_law` vem `null` quando o pedido explícito de mapa foi resolvido por regra. `route` (`laws`, `answer` ou `map`) é obsoleto e continua só por compatibilidade.
- **`POST /api/dashboard`**: gera um painel completo com o Agente de Dashboard (planejamento → dados e leis → montagem do visual ⇄ revisão, com até 2 correções). É o que chama o botão "Painel completo (IA)", tanto no chat quanto no Studio da seleção. O chat manda junto as tabelas da resposta em `context.tables`, para o painel reaproveitá-las. Com `"async": true`, responde na hora com um `job_id`.
- **`GET /api/dashboard/status/<job_id>`**: etapa atual de um painel pedido com `async` (`202` em andamento, com `step`, `total` e `text`; `200` pronto, com `url`, ou com erro).
- **`GET /api/session/history`, `POST /api/session/reset`**: histórico e reinício da sessão de chat.
- **`GET /api/agro/*`, `POST /api/agro/temporal`, `POST /api/agro/territory-summary`**: dados agroambientais e geoespaciais do mapa (camadas, séries temporais, resumo de territórios, focos recentes).
- **`GET /api/map/*`**: dados do mapa de fluxos do Trase ([src/map_network.py](backend/src/map_network.py), [src/map_demo.py](backend/src/map_demo.py)).
- **`POST /api/voice`, `POST /api/voice/speak`, `/api/voice/record/*`**: entrada por voz, leitura da resposta e gravação para avaliação (ver [seção 13](#13-entrada-multimodal-por-voz)).
- **`GET /api/health`**: estado do servidor e das dependências. As rotas `/api/admin/*` e `/api/llm/*` (estatísticas, créditos e rastreio das chamadas ao LLM) exigem login de administrador ([src/admin_routes.py](backend/src/admin_routes.py)).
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

### Ranking de abate bovino por UF no Studio

O ranking anual ([src/slaughter_ranking.py](backend/src/slaughter_ranking.py)) usa o peso de carcaças da Pesquisa Trimestral do Abate de Animais
(IBGE/SIDRA 1092), por UF do abate sob inspeção. Ele usa quatro trimestres com peso
publicado e preserva dados sigilosos como ausentes. Com ano explícito, a
consulta exige aquele ano. Sem ano explícito, usa o último ano com dados anuais.

Com a role `agro_ro` já criada (`backend/sql/agro_schema.sql`), importe o CSV histórico
(1997 a 2025, quatro trimestres por ano) com uma conexão administrativa. O script exige
host local e `dbname` explícitos no DSN:

```bash
python scripts/ingest_abate_bovino.py <caminho>/abate_uf_trimestre_1997_2025.csv \
  --dsn "host=127.0.0.1 port=5433 dbname=trase_rag user=rag"
```

O comando cria a tabela do indicador ([sql/migrations/001_abate_bovino.sql](backend/sql/migrations/001_abate_bovino.sql))
e atualiza os registros por UF e trimestre. Depois, pergunte no Studio “Quais são os top 3 estados
produtores de carne bovina do Brasil em 2025?”. Perguntas diretas de ranking anual nacional entram
nessa rota, e a tabela resultante alimenta o gráfico de barras e o coroplético estadual. Essa consulta
funciona sem chave do provedor de LLM.

### Focos recentes no mapa

Ative **Focos recentes** nas camadas do mapa do frontend. A camada tem
janelas de 1, 6 e 24 horas e segue a UF e o município selecionados. Enquanto a camada
está ativa, a interface atualiza a consulta e mostra a hora da última publicação do feed,
se a cobertura está parcial e o atraso.

O endpoint `GET /api/agro/focos-recentes?hours=6&uf=MT` também aceita `code`, com o
código IBGE do município. O servidor ([src/recent_fires.py](backend/src/recent_fires.py)) combina os
arquivos diários do Brasil com os arquivos recentes do Programa Queimadas
do INPE, remove detecções repetidas e mantém um cache em memória. A
janela móvel usa o horário UTC da detecção, e o painel mostra os horários no
fuso do navegador.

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
│   │   ├── embeddings.py            # bge-m3 por padrão (prefixos passage:/query: só nos modelos E5)
│   │   ├── vector_store.py          # pgvector: upsert, busca semântica e híbrida (RRF)
│   │   ├── ingest_laws.py           # pipeline de ingestão das leis
│   │   ├── rag.py                   # RAG só de leis, cliente LLM, resolução de domínio
│   │   ├── fts_query.py             # montagem da consulta full-text das leis
│   │   ├── agent.py                 # agente: LLM + ferramentas (dados e leis)
│   │   ├── result_meta.py           # legenda dos resultados enviados ao LLM
│   │   ├── agro_db.py, agro_chat.py # banco agroambiental (schema agro) e chat do mapa
│   │   ├── map_chat.py, map_network.py, map_demo.py   # mapa de fluxos do Trase
│   │   ├── recent_fires.py          # focos de queimada recentes (INPE)
│   │   ├── slaughter_ranking.py     # ranking de abate bovino por UF (IBGE)
│   │   ├── satellite.py, temporal.py, methodology.py  # camadas de satélite, séries temporais, metodologia
│   │   ├── ask_router.py            # roteador: agente (leis ou agro), lei buscada antes e globo
│   │   ├── ask_replay.py            # respostas gravadas (ASK_REPLAY) para testes e demos
│   │   ├── voice.py                 # entrada por voz e leitura da resposta (seção 13)
│   │   ├── session_store.py         # sessões de chat
│   │   ├── report_builder.py        # relatórios
│   │   ├── llm_tracker.py           # uso e custo das chamadas ao LLM
│   │   ├── admin_*.py               # login, rotas, saúde e estatísticas da área administrativa
│   │   ├── dashboard/               # orquestrador, agentes de dados/dashboard/leis, revisor, validador, Studio e renderizador Plotly
│   │   ├── pipeline/                # sessão, monitores, orquestrador de intenções, Result Store e traces JSONL
│   │   ├── cli.py                   # linha de comando
│   │   └── web.py                   # servidor FastAPI (API, /dashboards/*.html, /admin)
│   ├── tests/                   # pytest
│   ├── eval/                    # avaliação (perguntas, gabaritos, resultados, voz)
│   ├── scripts/                 # ingestão, restauração do banco, remoção de trechos revogados, abate bovino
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
│   ├── README.md                # o que vai em docs/
│   ├── SETUP_WINDOWS_DASHBOARD_MAP.md   # setup do dashboard e do mapa no Windows
│   ├── arquitetura/             # fluxo interno do RAG, pipeline multiagente, dicionário de dados, dashboard, mapa
│   ├── planos/                  # planos e auditorias
│   ├── adr/                     # registros de decisões de arquitetura
│   ├── entregas/                # PDFs entregues
│   ├── assets/                  # logo
│   └── leis/                    # HTML das leis + manifest.json (o caminho é a chave no banco: não mover)
├── infra/docker/                # imagem do Postgres (pgvector + PostGIS) e config do pgAdmin
├── docker-compose.yml           # Postgres 17 + pgvector 0.8 + PostGIS e pgAdmin (rode da raiz)
├── docker-compose.langfuse.yml  # Langfuse opcional (observabilidade do LLM)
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
| `EMBEDDING_MODEL`, `EMBEDDING_DIM` | `BAAI/bge-m3`, `1024` | Modelo de embedding (a dimensão precisa bater) |
| `EMBEDDING_PRELOAD` | `1` | O servidor web carrega o modelo de embedding ao ligar, em segundo plano, para a primeira busca de lei não esperar. `0` deixa o carregamento para a primeira busca |
| `FTS_CONFIG` | `portuguese` | Configuração do full-text do Postgres |
| `OPENROUTER_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` | —, `https://openrouter.ai/api`, `anthropic/claude-haiku-5.5` | LLM |
| `GEMINI_API_KEY`, `VOICE_PROVIDER`, `VOICE_MODEL`, `VOICE_MAX_SECONDS`, `VOICE_RECORD_DIR` | —, `gemini`, `gemini-3.5-flash-lite`, `60`, — | Entrada multimodal por voz (`src/voice.py`) e modo de gravação para avaliação |
| `VOICE_PRIMARY_TIMEOUT`, `VOICE_FALLBACK_PROVIDER`, `VOICE_FALLBACK_MODEL`, `VOICE_FALLBACK_TIMEOUT` | `20`, — (desligado), `openai/gpt-audio-mini`, `30` | Fallback da entrada por voz via OpenRouter quando o Gemini falha |
| `VOICE_TTS_MODEL`, `VOICE_TTS_VOICE`, `VOICE_TTS_TIMEOUT`, `VOICE_TTS_TIMEOUT_PER_1000_CHARS` | `gemini-2.5-flash-preview-tts`, `Kore`, `15`, `30` | Leitura da resposta em voz pelo Gemini TTS |
| `VOICE_TTS_FALLBACK_PROVIDER`, `VOICE_TTS_EDGE_VOICE`, `VOICE_TTS_EDGE_RATE` | `edge`, `pt-BR-AntonioNeural`, `+4%` | Fallback da leitura quando o Gemini TTS falha (`edge`, `openrouter` ou vazio para desligar) |
| `VOICE_TTS_FALLBACK_MODEL`, `VOICE_TTS_FALLBACK_VOICE`, `VOICE_TTS_FALLBACK_TIMEOUT` | `hexgrad/kokoro-82m`, `pf_dora`, `30` | Fallback alternativo via OpenRouter (só com `VOICE_TTS_FALLBACK_PROVIDER=openrouter`) |

Trocar `EMBEDDING_MODEL` para um modelo de outra dimensão exige ajustar `EMBEDDING_DIM`, recriar as tabelas (`init-vector-db --reset`) e rodar `ingest-laws --force`.

---

## 13. Entrada multimodal por voz

O chatbot web suporta perguntas faladas (`POST /api/voice` em [src/web.py](backend/src/web.py), módulo [src/voice.py](backend/src/voice.py)). O navegador grava áudio **WAV mono 16 kHz** (até 60 s), envia ao **Gemini** (`google-genai`), que ouve o áudio diretamente, devolve a transcrição editável no campo de pergunta e extrai `local`, `commodity`, `ano` e `tipo` para ajustar automaticamente os seletores de **Modo** e **Domínio**. Após a resposta, o botão **Ouvir resposta** lê o texto em voz alta (`POST /api/voice/speak`, pulando tabelas e citações) na ordem **Gemini TTS → Edge TTS (`edge-tts`) → voz do navegador** (`speechSynthesis`).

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
3. Instale as dependências (`pip install -r backend/requirements.txt`) e suba o servidor (`cd backend && python -m src.cli serve`). O botão **🎤 Falar** aparece quando há pelo menos um provedor de entrada por voz com credencial: `GEMINI_API_KEY` ou o fallback do OpenRouter (`VOICE_FALLBACK_PROVIDER=openrouter` com `OPENROUTER_API_KEY`).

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

Se o Gemini TTS falhar, passar do tempo limite ou não houver `GEMINI_API_KEY`, o texto já limpo vai para o provedor definido em `VOICE_TTS_FALLBACK_PROVIDER`. Se o fallback também falhar, o navegador lê a resposta com `speechSynthesis`.

| `VOICE_TTS_FALLBACK_PROVIDER` | Provedor | Custo | Requisito |
|---|---|---|---|
| `edge` (**padrão**) | `edge-tts`, voz neural pt-BR `pt-BR-AntonioNeural` (masculina), velocidade `+4%`, MP3 | Grátis | Biblioteca `edge-tts` (já no `requirements.txt`); não precisa de chave |
| `openrouter` | `hexgrad/kokoro-82m`, voz pt-BR `pf_dora` (feminina), MP3, pelo endpoint `/api/v1/audio/speech` do OpenRouter | US$ 0,99 por milhão de caracteres (~US$ 0,004 no limite de 4.000) | `OPENROUTER_API_KEY` |
| vazio | Sem fallback no servidor: vai direto para a voz do navegador | — | — |

O Edge TTS divide o texto em pedaços de até ~420 caracteres e junta os áudios no final. Ele usa o serviço de voz do navegador Microsoft Edge, que não é uma API oficial, e pode ficar indisponível ou mudar sem aviso. Nesse caso a leitura cai para a voz do navegador. Como não precisa de chave, a leitura em voz funciona mesmo sem `GEMINI_API_KEY`.

O Gemini TTS não faz streaming: ele entrega o áudio inteiro de uma vez, no final. Por isso o tempo limite cresce com o tamanho do texto, para que respostas longas não caiam no fallback só por demorarem: **`VOICE_TTS_TIMEOUT` (15 s) + `VOICE_TTS_TIMEOUT_PER_1000_CHARS` (30 s) a cada 1.000 caracteres**. Em respostas reais, o Gemini levou cerca de 26 s a cada 1.000 caracteres (85 s para uma resposta de 3.200 caracteres). Uma resposta de 300 caracteres espera ~24 s, e uma de 4.000 (o limite), 135 s.

```env
VOICE_TTS_TIMEOUT=15
VOICE_TTS_TIMEOUT_PER_1000_CHARS=30
VOICE_TTS_FALLBACK_PROVIDER=edge         # edge | openrouter | vazio (desligado)
VOICE_TTS_EDGE_VOICE=pt-BR-AntonioNeural
VOICE_TTS_EDGE_RATE=+4%
# Só com VOICE_TTS_FALLBACK_PROVIDER=openrouter:
VOICE_TTS_FALLBACK_MODEL=hexgrad/kokoro-82m
VOICE_TTS_FALLBACK_VOICE=pf_dora
VOICE_TTS_FALLBACK_TIMEOUT=30
```

O Gemini devolve WAV, e o Edge e o Kokoro devolvem MP3. O endpoint envia o `Content-Type` correto e o cabeçalho `X-Voice-Provider` (`gemini`, `edge` ou `openrouter`), que o frontend usa para saber quem gerou o áudio.

> **Privacidade no fallback de leitura:** quando acionado, o texto da resposta é enviado à Microsoft (Edge) ou ao OpenRouter e ao provedor que roda o Kokoro.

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
