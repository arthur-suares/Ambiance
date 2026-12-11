# Ambiance — front v2

Protótipo navegável de alta fidelidade da interface geoespacial **Ambiance — front v2** (português do Brasil), isolado integralmente nesta pasta (`frontend/`). Caso queira removê-lo sem afetar o restante do repositório, basta apagar esta pasta.

## Como abrir

### 1. Conectado ao pipeline completo do Ambiance (recomendado)

Em um terminal, inicie o backend do Ambiance (porta `8000`):

```bash
cd backend
python -m src.web --port 8000
```

Em outro terminal, inicie o `front v2` (porta `5175`, com proxy automático para `/api/*`, `/dashboards` e o admin):

```bash
cd frontend
npm install
npm run dev
```

Depois, abra **http://127.0.0.1:5175/** para a landing ou vá direto ao globo em **http://127.0.0.1:5175/globo/**. O backend não serve nenhuma página do site: tudo vem deste projeto. No globo, o rodapé exibirá `● Pipeline ao vivo`, habilitando:
- Busca nos **5.570 municípios do IBGE** (`/api/agro/search` + `/api/agro/geojson`)
- Chat IA com **SQL territorial + RAG em 29 leis ambientais + ranking de abate bovino** (`/api/ask`), sessões persistentes por cookie da `main` e botão **Gerar painel completo** (`/api/dashboard`)
- **Camadas do pipeline** no painel *Mapa*: coroplético para 12 indicadores (`/api/agro/choropleth`), rotas de exportação Trase (`/api/agro/flows`), alertas INPE DETER com comparação Sentinel-2 antes/depois (`/api/agro/deter` + `/api/agro/satellite`), focos recentes de queimadas INPE (`/api/agro/focos-recentes`), instalações agroindustriais (`/api/agro/facilities`), séries temporais PostgreSQL (`/api/agro/temporal`) e **Monitor IA & Metodologia** (`/api/llm/tracker` + `/api/agro/methodology`).

### 2. Modo autônomo (sem backend / sem credenciais)

Se o servidor da porta `8000` não estiver rodando, basta rodar `npm run dev` em `frontend/`: a interface funciona em modo demonstração local (`○ Demonstração`) com os snapshots reais de MapBiomas Coleção 11 e IBGE.

> Para gerar novamente os recortes locais a partir dos dados do projeto: `python scripts/build-data.py` (de dentro de `frontend/`).

## Páginas e build

| Rota | Arquivo | Como é servido |
|---|---|---|
| `/` | `public/index.html` (landing) | copiado como está (HTML/JS puros, `three` e `gsap` por importmap) |
| `/metodologia` | `public/methodology.html` | copiado como está |
| `/globo/` | `globo/index.html` + `src/` (app React) | empacotado pelo Vite |
| `/pipeline` | `public/pipeline.html` (demonstração guiada pelo Bob) | copiado como está |
| `/api/*`, `/dashboards/*`, `/admin`, `/monitor` | backend Python (porta 8000) | proxy do Vite |

- `public/js/cloud-burst.js` e `public/js/bob-engine.js` são gerados a partir de `src/` com
  `npm run sync:landing-clouds` e `npm run sync:landing-bob`; não edite esses dois à mão.
- `npm run build` gera `dist/` (não versionado). `npm run preview` serve o `dist/` na porta 5175 com as
  mesmas regras e o mesmo proxy do `npm run dev`.
- Num servidor estático (nginx etc.), reproduza: `/metodologia` → `/methodology.html`, `/pipeline` → `/pipeline.html`, `/globo` →
  redireciona para `/globo/`, e os caminhos do backend da tabela acima repassados para a porta 8000.

## Arquitetura e isolamento

- **Stack**: Vite + React 19 + TypeScript, MapLibre GL JS v5 (projeção `globe` nativa + céu atmosférico) e `@deck.gl/mapbox` v9 (`MapboxOverlay`).
- **Camada raster contextual**: middleware local `/api/mapbiomas-tiles` em `vite.config.ts`, consultado apenas quando o usuário ativa o uso da terra (MapBiomas 30 m) dentro de uma investigação.
- **Persistência local**: chave `ambiance_front_v2_state_v1` no `localStorage` do navegador (investigações salvas, câmera, recorte territorial, camadas ativas, conversas, rascunhos, notas e disposição Livre/Grade).

## O que são dados reais vs. Dados de demonstração

- **Dados reais (snapshot local)**:
  - Séries anuais de área de soja (`classe_id = 39`, em hectares, 2000–2025) e composição de uso da terra de 2025 extraídas de `../dados_processados/mapbiomas_cobertura_municipios.csv.gz` (pasta irmã do repositório) (MapBiomas Coleção 11) para 12 municípios brasileiros, incluindo **Sorriso (MT)** (`373.879,8 ha` em 2000 → `552.634,5 ha` em 2025; `+178.754,7 ha` / `+47,8%`).
  - Limites municipais reais extraídos do recorte IBGE (`data/raw/onda2/ibge_malha_municipios_br.geojson`, na raiz do repositório) e limites estaduais (`src/data/ufs.json`).
  - Imagens de satélite base: **Esri World Imagery (`Esri, Maxar, Earthstar Geographics`)** com atribuição visível no mapa.
- **Dados de demonstração** (identificados na interface pelo selo `"Dados de demonstração"`):
  - As sínteses textuais do chat analítico (geradas localmente a partir da mesma série numérica do gráfico e da tabela, sem chamada a LLM externo).
  - A série demonstrativa com lacunas propositais em **Altamira (PA)** (anos 2000–2002 e 2012–2013 sem observação), incluída para validar a exibição de lacunas no texto, no gráfico e na tabela.
  - As duas investigações iniciais pré-carregadas no gerenciador (*“Avanço da soja em Sorriso desde 2000”* e *“Expansão com lacuna em Altamira (2000–2025)”*).

## Interações validadas (Desktop `1440×900` e Celular `390×844`)

Executado com `node scripts/validate-e2e.mjs` (Edge/Chromium headless via `playwright-core`; navegador em `BROWSER_PATH` e endereço em `APP_URL`, ver `scripts/browser-config.mjs`) com zero erros de console ou página:

1. Abertura no globo terrestre com a América do Sul visível, painéis recolhidos, atribuição visível, zoom/pan e recolhimento do painel lateral preservando o enquadramento.
2. Busca com separação entre lugar (`Sorriso, MT` → seleção territorial) e pergunta analítica (*“Quanto a soja avançou em Sorriso desde 2000?”* → chat + voo até Sorriso + simbologia de medição e legenda).
3. Abertura do Dashboard via *“Ver evolução”*, seleção do ano `2015` (`538.535,7 ha`) no gráfico e conferência de sincronização exata na legenda do mapa e na linha destacada da tabela; verificação da série com lacuna em Altamira.
4. Criação de nota pelo botão `+` (`Adicionar ferramenta`), registro de achado com ano/valor/fonte, fixação do cartão (bloqueando arraste) e edição de texto mantendo o cartão fixado.
5. Abertura de segundo chat com rascunho preservado durante a alternância `Livre → Grade → Livre` (incluindo ampliação do dashboard no modo Grade e restauração de posições no modo Livre).
6. Salvamento local, recarregamento da página e reabertura da investigação pelo painel **Investigações**, restaurando conversas, nota, dashboard, ano selecionado e recorte geográfico.
7. Responsividade móvel (`390×844`): barra inferior, painel lateral em folha inferior, seletor entre módulos abertos e `Mapa`, alvos de toque `≥ 44 px` e ausência de overflow horizontal.
