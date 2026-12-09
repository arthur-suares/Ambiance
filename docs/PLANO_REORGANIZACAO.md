# Plano de reorganização do repositório

> **Status: proposto, ainda não iniciado.** Nada aqui foi implementado. A reorganização espera o fim
> das frentes de trabalho em andamento, para não gerar conflitos com as branches dos colegas.

O projeto cresceu por camadas: chat de leis, depois dados de carne e soja, depois dashboards, mapa,
voz e o front-v2. Cada fase deixou rastros. Este plano propõe uma estrutura única e uma ordem de
migração em fases pequenas. Os testes (`pytest`, ~750 casos) servem de rede de segurança em cada passo.

## 1. Problemas atuais

1. **Backend feito à mão sobre `http.server`.** `src/web.py` tem ~1.100 linhas, com rotas em
   `if path == ...`, validação manual e cache de painéis no mesmo arquivo. Cada rota nova faz ele crescer.
2. **`src/` plano, com ~29 módulos soltos e responsabilidades repetidas:**
   - **Dois orquestradores:** `src/pipeline/orchestrator.py` e `src/dashboard/orchestrator.py`.
   - **Três caminhos de chat:** `src/agent.py`, `src/agro_chat.py` e `src/pipeline/chat.py`.
   - **Ingestão espalhada:** `src/ingest_laws.py`, `src/ingestion/`, `src/soy/ingest.py` e `scripts/ingest_*.py`.
   - **Restos de experimentos e nomes antigos:** `map_demo.py`, `map_network.py` e `map_chat.py` vêm do
     experimento do mapa de fluxos, cujas páginas já foram removidas. `src/dashboard/studio.py` ainda tem
     o nome do Studio antigo.
3. **Arquivos gerados dentro do git:**
   - **`web/globo/`:** é o build do front-v2. Se ninguém roda `npm run build:site`, a porta 8000 mostra
     código velho.
   - **`eval/resultados/`:** ~400 arquivos de rodadas de avaliação.
   - **`docs/leis.zip`.**
4. **Raiz poluída:** PDFs de entrega, `markdowncontexto.txt`, `Agro.code-workspace` e dois arquivos
   `docker-compose`.
5. **Dependências misturadas:** o `requirements.txt` junta o que roda em produção com o que é de teste e
   avaliação (`pytest`, `sacrebleu`) e com o que é opcional e pesado (`rasterio`, `sentence-transformers`,
   `google-genai`).
6. **Front com um "store" de ~2.300 linhas:** `front-v2/src/state/useWorkspaceStore.tsx` concentra estado,
   chamadas à API e regras de negócio. Os tipos da API são escritos à mão em `front-v2/src/types.ts` e
   podem divergir do backend sem ninguém perceber.
7. **Três bancos:** DuckDB (análise), PostgreSQL com pgvector (leis e sessões) e SQLite (reserva das sessões).

## 2. Estrutura de pastas proposta

```
ambiance/
├── backend/
│   ├── pyproject.toml            # dependências em grupos: core, dev, eval, voice, geo
│   ├── app/
│   │   ├── main.py               # app FastAPI
│   │   ├── api/                  # uma rota por arquivo: ask, chat, agro, dashboard, voice, session
│   │   ├── core/                 # config, logging, llm_tracker, ask_replay
│   │   ├── domains/
│   │   │   ├── laws/             # law_parser, rag, fts_query, vector_store, embeddings
│   │   │   ├── beef/             # agro_db, queries, slaughter_ranking
│   │   │   ├── soy/              # (hoje src/soy)
│   │   │   └── geo/              # satellite, recent_fires, temporal, methodology
│   │   ├── agents/               # um único orquestrador + agentes (dados, leis, dashboard, revisor)
│   │   ├── dashboard/            # renderer, validator, schemas, embed_theme
│   │   └── storage/              # database, session_store, result_store
│   ├── jobs/                     # toda a ingestão: leis, soja, abate, parquet, onda2
│   ├── cli.py
│   ├── tests/
│   └── eval/                     # código e perguntas; resultados fora do git
├── frontend/                     # o front-v2, com a landing como página do próprio Vite
├── infra/
│   ├── docker-compose.yml        # postgres, langfuse (profile), backend, frontend
│   ├── docker/
│   └── sql/
├── docs/
│   ├── arquitetura/              # PIPELINE_MULTIAGENTE, dicionario_dados, ...
│   ├── historico/                # auditorias e planos antigos
│   └── entregas/                 # PDFs de entrega
├── data/                         # ignorado pelo git
├── Makefile                      # make dev | make build | make test | make ingest
└── README.md
```

Princípios: **backend organizado por domínio** (leis, carne, soja, geo), **um único projeto de front** e
**nada gerado dentro do git**.

## 3. Tecnologias

| Área | Proposta | Motivo |
|---|---|---|
| Servidor HTTP | Trocar `http.server` por **FastAPI** | Rotas declarativas, validação com Pydantic e documentação OpenAPI automática. O `web.py` vira vários arquivos pequenos. A migração pode ser feita uma rota por vez. |
| Tipos front ↔ back | **Gerar os tipos TS a partir do OpenAPI** (ex.: `openapi-typescript`) | Acaba com o `types.ts` escrito à mão, que pode divergir do backend. |
| Estado do front | **Zustand** (estado em fatias) + **TanStack Query** (chamadas à API) | Quebra o store de ~2.300 linhas e dá cache, loading e retry prontos. |
| Landing | Levar `web/landing.html` para dentro do Vite (multi-página) | Um projeto de front e um build só. |
| Build do front | Parar de versionar `web/globo` | O build passa a ser gerado no `make build` ou no Docker, evitando servir código velho. |
| Python | **`pyproject.toml` + `uv`** | Instalação rápida e dependências em grupos. Quem não usa voz não precisa instalar `google-genai`. |
| Qualidade | **ruff + pre-commit** no backend; **eslint** no front | Mesmo estilo para todo o time e menos discussão em PR. |
| Bancos | Manter DuckDB (análise) + PostgreSQL (vetores e sessões); avaliar tirar a reserva em SQLite | Os dois primeiros têm papéis claros. O SQLite é mais um caminho para testar e manter. |
| Mantidos | MapLibre + deck.gl, Vite + React, pgvector, Plotly, Langfuse | Estão bem escolhidos. O problema é a organização, não essas peças. |

## 4. Migração por fases

Cada fase entra num PR próprio, com todos os testes passando. Nada de reescrita de uma vez só.

| Fase | O que entra | Risco |
|---|---|---|
| **1. Higiene** | Mover PDFs para `docs/entregas/` e docs antigos para `docs/historico/`; tirar `web/globo/`, `eval/resultados/` e `docs/leis.zip` do git; completar o `.gitignore` (inclusive `.DS_Store`); criar o `Makefile` | Muito baixo: não mexe em código |
| **2. Ferramentas** | `pyproject.toml` + `uv` com grupos de dependências; ruff e pre-commit; eslint no front | Baixo |
| **3. Pastas** | Criar `backend/`, `frontend/` e `infra/` com `git mv`; separar `app/` por domínio; ajustar imports; unificar orquestradores e caminhos de chat; renomear `dashboard/studio.py`; decidir o destino de `map_demo`, `map_network` e `map_chat` | Médio: rodar os testes a cada movimento |
| **4. FastAPI** | Migrar uma rota por vez, começando pelas de leitura (`/api/agro/*`) e terminando em `/api/ask` e `/api/chat` | Médio |
| **5. Front** | Dividir o store em fatias; TanStack Query nas chamadas; gerar os tipos a partir do OpenAPI; levar a landing para o Vite | Médio |

## 5. Antes de começar

- **Branches abertas:** combinar com o time um momento sem branches longas abertas, principalmente antes
  da fase 3, que move quase todos os arquivos e gera conflitos em qualquer branch paralela.
- **Caminhos citados por outros arquivos:** conferir README, docs, scripts e o `vite.config.ts` (proxy
  para `/api/*`), que apontam para caminhos atuais.
- **Referência de partida:** registrar o resultado dos testes antes de começar (`ASK_REPLAY=` vazio no
  ambiente, porque com `ASK_REPLAY=only` um teste de `/api/ask` falha por falta de resposta gravada).
