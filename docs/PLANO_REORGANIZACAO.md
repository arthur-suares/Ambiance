# Plano de reorganização do repositório

> **Status: proposto, ainda não iniciado.** Nada aqui foi implementado. A reorganização espera o fim
> das frentes de trabalho em andamento, para não gerar conflitos com as branches dos colegas.
>
> **Revisão de 11/12/2026:** o plano foi conferido contra o código. Correções principais: o backend
> **já usa FastAPI**, os módulos `map_*` **ainda estão em uso**, `data/` **não está todo fora do git**
> e o store do front tem quase o dobro do tamanho estimado antes. A fase de pastas foi reduzida.

O projeto cresceu por camadas: chat de leis, depois dados de carne e soja, depois dashboards, mapa,
voz e o front-v2. Cada fase deixou rastros. Este plano propõe uma organização mais clara e uma ordem de
migração em fases pequenas. Os testes (`pytest`, 57 arquivos, ~750 casos) servem de rede de segurança
em cada passo.

## 1. Problemas atuais

1. **`src/web.py` grande demais.** O servidor já é FastAPI (`@app.get`/`@app.post`, uvicorn, e o admin
   já está separado em `APIRouter` em `src/admin_routes.py`). Mas o `web.py` tem **~1.480 linhas**: todas
   as outras rotas, o serviço dos arquivos do front, a validação manual dos corpos e o cache ficam no mesmo
   arquivo. **Não há nenhum modelo Pydantic** (`BaseModel`). Por isso a documentação OpenAPI não descreve
   as requisições nem as respostas.
2. **`src/` plano, com ~35 módulos soltos e responsabilidades repetidas:**
   - **Dois orquestradores:** `src/pipeline/orchestrator.py` e `src/dashboard/orchestrator.py`.
   - **Três caminhos de chat:** `src/agent.py`, `src/agro_chat.py` e `src/pipeline/chat.py`.
   - **Ingestão espalhada:** `src/ingest_laws.py`, `src/ingestion/`, `src/soy/ingest.py` e `scripts/ingest_*.py`.
   - **Restos do experimento do mapa de fluxos:** as páginas foram removidas e o front-v2 não chama
     `/api/map/*`. Mas o backend **ainda usa** `map_demo.py`, `map_network.py` e `map_chat.py`: nas rotas
     `/api/map/*`, no `/api/ask` (via `ask_map`) e no `/api/health` (`map_chat_available`). Também existem
     `tests/test_map_demo.py` e `scripts/prepare_map_demo.py`.
   - **Nome antigo:** `src/dashboard/studio.py` ainda tem o nome do Studio antigo.
3. **Arquivos gerados ou pesados dentro do git:**
   - **`web/globo/`:** é o build do front-v2 (`npm run build:site`). Cada build troca os nomes dos assets
     com hash (`index-XXXX.js`), o que gera conflito em todo merge. Se ninguém roda o build, a porta 8000
     mostra código velho.
   - **`eval/resultados/`:** ~420 arquivos (~27 MB) de rodadas de avaliação.
   - **`data/raw.zip`** (~59 MB) e **`data/backups/pre_postgis.dump`** (~10 MB).
   - **`docs/leis.zip`.**
   - **Exceção:** `data/respostas_gravadas/` são as respostas usadas pelo `ASK_REPLAY` nos testes e demos.
     Elas **devem continuar no git**.
4. **Raiz poluída:** PDFs de entrega, `markdowncontexto.txt`, `Agro.code-workspace`, imagens soltas
   (`nuvem*.webp/jpg/png`, `logo_ambiance.png`), `FLUXO_INTERNO_RAG.md` e dois arquivos `docker-compose`.
5. **Dependências misturadas:** o `requirements.txt` junta o que roda em produção com o que é de teste e
   avaliação (`pytest`, `sacrebleu`) e com o que é opcional e pesado (`rasterio`, `sentence-transformers`,
   `google-genai`).
6. **Front com um store de ~4.400 linhas:** `front-v2/src/state/useWorkspaceStore.tsx` concentra estado,
   chamadas à API e regras de negócio. Os tipos da API são escritos à mão em `front-v2/src/types.ts`
   (~760 linhas) e podem divergir do backend sem ninguém perceber.
7. **Três bancos:** DuckDB (análise), PostgreSQL com pgvector (leis e sessões) e SQLite. O SQLite é usado
   em **dois lugares**: como reserva do `session_store.py` e no `llm_tracker.py`.
8. **Não há build automático do front nem container da aplicação.** O `docker-compose.yml` sobe só o
   PostgreSQL e o pgAdmin. Por isso o build do front acabou sendo versionado em `web/globo/`.

## 2. Estrutura proposta

A proposta anterior (`backend/app/`, `frontend/`, `infra/`) trocava o pacote `src` por `app`. Isso mexe em
todos os imports, em todos os testes, no `python -m src.cli` e na documentação. Com muitas branches
abertas, o custo é alto para um ganho que é quase só estético. A nova proposta **mantém o pacote `src`** e
agrupa por domínio **dentro dele**:

```
Rag-trace-dataset/
├── src/
│   ├── web.py                    # só cria o app, inclui os routers e serve o front
│   ├── api/                      # um router por arquivo: ask, chat, agro, dashboard, voice, session, admin
│   │   └── models.py             # modelos Pydantic de requisição e resposta
│   ├── core/                     # config, llm_tracker, ask_replay, result_meta
│   ├── laws/                     # law_parser, rag, fts_query, vector_store, embeddings, ingest_laws
│   ├── beef/                     # agro_db, queries, slaughter_ranking, data_dictionary
│   ├── soy/                      # (como hoje)
│   ├── geo/                      # satellite, recent_fires, temporal, methodology
│   ├── pipeline/                 # (como hoje)
│   ├── dashboard/                # (como hoje; studio.py renomeado)
│   ├── storage/                  # database, session_store
│   └── cli.py
├── scripts/                      # ingestão e utilitários (como hoje)
├── tests/
├── eval/                         # código e perguntas; resultados pesados fora do git
├── front-v2/                     # (como hoje)
├── web/                          # landing e assets estáticos; web/globo deixa de ser versionado
├── docker/  sql/
├── docs/
│   ├── arquitetura/              # PIPELINE_MULTIAGENTE, dicionario_dados, FLUXO_INTERNO_RAG, ...
│   ├── historico/                # auditorias e planos antigos
│   └── entregas/                 # PDFs de entrega
├── data/                         # ignorado pelo git, exceto data/respostas_gravadas/
├── Makefile                      # make dev | make build | make test | make ingest
└── README.md
```

Princípios: **backend agrupado por domínio** (leis, carne, soja, geo), **mover arquivos separado de mudar
comportamento** e **nada gerado dentro do git**.

A estrutura com `backend/`, `frontend/` e `infra/` pode voltar a ser discutida se o projeto continuar
bem depois da residência. Antes disso, não compensa.

## 3. Tecnologias

| Área | Proposta | Motivo |
|---|---|---|
| Servidor HTTP | **Manter FastAPI**; dividir o `web.py` em `APIRouter`s e criar modelos Pydantic | O framework já é o certo. Falta organizar as rotas e tipar requisições e respostas (`response_model`). |
| Tipos front ↔ back | **Gerar os tipos TS a partir do OpenAPI** (ex.: `openapi-typescript`) | Acaba com o `types.ts` escrito à mão. **Depende dos modelos Pydantic**: sem `response_model`, o OpenAPI não descreve as respostas e os tipos gerados saem vazios. |
| Estado do front | **Primeiro dividir o store em hooks/módulos por assunto** (mapa, chat, dashboard, sessão, voz). Avaliar **Zustand** + **TanStack Query** só depois | Trocar a biblioteca e dividir o arquivo ao mesmo tempo é quase reescrever o front. |
| Landing | Levar `web/landing.html` para dentro do Vite (multi-página) | Um projeto de front e um build só. Opcional, baixa prioridade. |
| Build do front | Parar de versionar `web/globo` **depois** que existir build automático | Antes disso, quem não tem Node fica sem front. |
| Python | **`pyproject.toml` + `uv`** | Instalação rápida e dependências em grupos (`core`, `dev`, `eval`, `voice`, `geo`). Quem não usa voz não precisa instalar `google-genai`. |
| Qualidade | **ruff + pre-commit** no backend; **eslint** no front | Mesmo estilo para todo o time. O primeiro `ruff format` no repositório inteiro gera um diff enorme: rodar junto com a fase 3. |
| Bancos | Manter DuckDB (análise) + PostgreSQL (vetores e sessões). Avaliar tirar o SQLite **só depois** de decidir para onde vai o `llm_tracker` | O SQLite não é só a reserva das sessões. |
| Mantidos | MapLibre + deck.gl, Vite + React, pgvector, Plotly, Langfuse | Estão bem escolhidos. O problema é a organização, não essas peças. |

## 4. Migração por fases

Cada fase entra num PR próprio, com todos os testes passando. Nada de reescrita de uma vez só.
**Mover arquivos e mudar comportamento nunca vão no mesmo PR.**

| Fase | O que entra | Risco | Recomendação |
|---|---|---|---|
| **1. Higiene** | Mover PDFs para `docs/entregas/`, docs antigos para `docs/historico/` e imagens soltas da raiz para `docs/` ou `web/img/`; tirar `eval/resultados/`, `docs/leis.zip`, `data/raw.zip` e `data/backups/*.dump` do git (com lugar combinado para guardar); ajustar o `.gitignore` para ignorar `data/` **menos** `data/respostas_gravadas/`; criar o `Makefile` | Muito baixo: não mexe em código | Fazer |
| **2. Ferramentas** | `pyproject.toml` + `uv` com grupos de dependências; configurar ruff, pre-commit e eslint **sem** formatar o repositório inteiro ainda; `make build` gera o `web/globo` | Baixo | Fazer |
| **3. Pastas (reduzida)** | Agrupar módulos dentro de `src/` (`api/`, `core/`, `laws/`, `beef/`, `geo/`, `storage/`) com `git mv` e ajuste de imports; renomear `dashboard/studio.py`; rodar o primeiro `ruff format`; tirar `web/globo/` do git (o build já é automático desde a fase 2) | Médio: conflita com qualquer branch aberta | Fazer só num momento combinado, sem branches longas abertas |
| **4. API** | Dividir o `web.py` em routers (um por arquivo em `src/api/`), uma rota por PR, começando pelas de leitura (`/api/agro/*`) e terminando em `/api/ask` e `/api/chat`; criar os modelos Pydantic de cada rota | Médio | Fazer |
| **5. Front** | Dividir o store em hooks/módulos; gerar os tipos a partir do OpenAPI (só depois da fase 4); avaliar Zustand/TanStack Query; levar a landing para o Vite | Médio | Fazer a divisão do store e a geração de tipos; o resto é opcional |
| **6. Lógica** (separada) | Unificar os orquestradores e os três caminhos de chat; decidir o destino de `map_demo`, `map_network` e `map_chat` (se forem removidos, sai tudo junto: rotas `/api/map/*`, o ramo `ask_map` do `/api/ask`, o campo no `/api/health`, o teste e o script) | Médio a alto: muda comportamento | Cada item num PR próprio, com testes do comportamento antes |

## 5. Antes de começar

- **Prazo do projeto:** definir quanto tempo falta. Se for pouco, fazer só as fases 1, 2 e 4, que são
  baratas e já resolvem boa parte dos problemas. A fase 3 custa mais do que devolve num projeto curto.
- **Branches abertas:** combinar com o time um momento sem branches longas abertas, principalmente antes
  da fase 3, que move quase todos os arquivos e gera conflitos em qualquer branch paralela.
- **Caminhos citados por outros arquivos:** conferir README, docs, scripts, o `front-v2/package.json`
  (`build:site` aponta para `../web/globo`) e o `vite.config.ts` (proxy para `/api/*`). O README ainda
  descreve o `web.py` como "biblioteca padrão" e precisa ser corrigido.
- **Arquivos grandes:** antes de tirar `data/raw.zip`, o `.dump` e `eval/resultados/` do git, combinar
  onde eles ficam (Drive, release, etc.) e documentar no README. Tirar do git não apaga o histórico; se o
  tamanho do `.git` incomodar, isso é outra decisão.
- **Referência de partida:** registrar o resultado dos testes antes de começar (`ASK_REPLAY=` vazio no
  ambiente, porque com `ASK_REPLAY=only` um teste de `/api/ask` falha por falta de resposta gravada).
