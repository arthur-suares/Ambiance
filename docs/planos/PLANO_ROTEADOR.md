# Plano do roteador de perguntas: dois agentes e lei buscada antes

> **Status: concluído em 12/12/2026.** Combinado em 12/12/2026. Fora do escopo: remover os agentes
> antigos (`agent.py`, `map_chat.py`, `/api/chat`) e mudar o agente de leis, o gerador de painéis ou a voz.

## 1. Objetivo

Hoje o roteador ([ask_router.py](../../backend/src/ask_router.py)) escolhe entre três rotas (`laws`,
`answer`, `map`), mas só existem dois agentes que respondem ao usuário: o **agente de leis**
([rag.py](../../backend/src/rag.py)) e o **agente agro** ([agro_chat.py](../../backend/src/agro_chat.py)).
O agro consulta lei só quando o modelo decide, e com uma busca mais simples que a do agente de leis.

Depois desta mudança:

1. O roteador responde **duas perguntas de sim ou não**: precisa de lei? Precisa de dados?
2. Existem **dois destinos**: `laws` (só lei) e `agro` (dados, mistas e conceitos).
3. Quando a pergunta precisa de lei e vai para o agro, o backend **busca os trechos de lei antes** e
   entrega ao agro já prontos. O agro continua podendo chamar `search_laws` para buscas extras.
4. Toda busca de lei usa a **mesma busca do agente de leis** (`rag.retrieve`).
5. **O backend decide e o front obedece.** As cópias das palavras-chave no front saem.

## 2. Regra de decisão

O LLM devolve `needs_law` e `needs_data`. O código deriva o resto:

| needs_law | needs_data | `agent` | `visual` (globo) | Exemplo |
|:-:|:-:|---|:-:|---|
| sim | não | `laws` | não | "O que é reserva legal?" |
| não | sim | `agro` | sim | "Desmatamento no Acre em 2023" |
| sim | sim | `agro` + lei buscada antes | sim | "Quanto desmatou no Pará e qual a multa?" |
| não | não | `agro` | não | "O que é a Amazônia Legal?" |

- **Pedido explícito de mapa ou gráfico** (regex `_VISUAL_RE`, sem LLM): `agent = "agro"`, `visual = true`,
  `needs_data = true` e `needs_law = null` (ainda não decidido). A landing mergulha no globo na hora, e o
  `/api/ask` pergunta ao LLM só o `needs_law` (seção 4, passo 3).
- **LLM fora do ar:** as palavras-chave (corrigidas, ver seção 4) servem só para uma separação simples,
  porque erram uma em cada cinco perguntas (ver seção 7):
  - palavra de lei e nenhuma de dados → `agent = "laws"`;
  - qualquer outro caso, inclusive nenhuma palavra → `agent = "agro"` com globo e `needs_law = false`.
    O agro ainda pode buscar lei com a ferramenta `search_laws`.

  Errar para o agro custa pouco, porque ele responde dados e leis. Errar para o agente de leis custa
  caro, porque ele não consulta dados.
- **A API do roteador falha no front:** a pergunta vai para o `agro` com globo, sem `needs_law`, e o
  backend decide.

## 3. Formato da resposta de `/api/ask/route`

```json
{
  "agent": "agro",
  "needs_law": true,
  "needs_data": true,
  "visual": true,
  "route": "map",
  "decided_by": "llm",
  "reason": "pede área desmatada e a multa prevista"
}
```

`route` continua por compatibilidade, derivado dos campos novos: `laws` se `agent == "laws"`; `map` se
`visual`; senão `answer`. Ele fica marcado como obsoleto no código e no README.

## 4. Passos

Cada passo vira um commit próprio. Os testes do backend (`pytest` em `backend/`) rodam ao fim de cada
passo; o build do front (`npm run build` em `frontend/`) roda depois do passo 4.

### Passo 1. Roteador ([backend/src/ask_router.py](../../backend/src/ask_router.py))

- [x] Trocar `ROUTER_SCHEMA` para `needs_law` (boolean), `needs_data` (boolean) e `reason`.
- [x] Reescrever `ROUTER_PROMPT` para as duas perguntas usando o prompt já testado em
      [eval/router_compare.py](../../backend/eval/router_compare.py) (`LLM_PROMPT`), que acertou as 63
      perguntas do teste da seção 7.
- [x] Criar uma função pura `_decide(needs_law, needs_data)` que devolve `agent`, `visual` e `route`
      conforme a tabela da seção 2.
- [x] Expor `classify_needs(question, previous)`, que chama o LLM (com cache) e devolve `needs_law` e
      `needs_data`. O `/api/ask` usa essa função quando precisa só do `needs_law`.
- [x] `route_question()` passa a devolver o formato da seção 3. Manter o `lru_cache` e o comportamento de
      não guardar em cache as falhas do LLM.
- [x] Corrigir as palavras-chave da reserva (`_LAW_TERMS` e `_DATA_TERMS`):
  - [x] **Pará:** remover `para` solto. Reconhecer `pará` com acento, procurado no texto antes de tirar os
        acentos, ou `para` sem acento só depois de `no`, `do`, `ao`, `em` ou `estado do`.
  - [x] **Hectare:** remover `ha` solto. Reconhecer `ha` só depois de um número (`500 ha`, `1.200 ha`).
  - [x] **PRODES:** mover de `_LAW_TERMS` para `_DATA_TERMS`, porque é um levantamento do INPE.
- [x] Substituir `legacy_route()` pela reserva da seção 2: só lei → `laws`; o resto → `agro` com globo
      e `needs_law = false`.
- [x] Atualizar a docstring do módulo.

### Passo 2. Testes do roteador ([backend/tests/test_ask_router.py](../../backend/tests/test_ask_router.py))

- [x] Adaptar os 8 testes atuais ao formato novo.
- [x] Um teste por linha da tabela da seção 2, com o LLM simulado.
- [x] Teste da regra visual: pedido de mapa não chama o LLM e liga `visual`.
- [x] Testes das palavras-chave da reserva (LLM simulado como fora do ar):

| Pergunta | Lei? | Dados? | Destino |
|---|:-:|:-:|---|
| "desmatamento no Pará" | não | sim | agro |
| "desmatamento no para" | não | sim | agro |
| "o que a lei diz para APP?" | sim | não | laws |
| "Há multa por desmatar?" | sim | não | laws |
| "área de 500 ha de soja" | não | sim | agro |
| "dados do PRODES no Acre" | não | sim | agro |
| "Olá" | não | não | agro |

- [x] Na reserva, o agro sempre recebe `needs_law = false`.
- [x] Teste de compatibilidade: `route` derivado corretamente nos quatro casos.
- [x] Teste do endpoint `/api/ask/route` com os campos novos.

### Passo 3. Agente agro com lei buscada antes ([backend/src/agro_chat.py](../../backend/src/agro_chat.py) e [backend/src/web.py](../../backend/src/web.py))

- [x] `ask_agro()` ganha o parâmetro `needs_law: bool = False`.
- [x] Quando `needs_law` for verdadeiro, antes do primeiro turno do modelo:
  - [x] Buscar com `rag.retrieve(consulta, k=k_laws)`. A consulta leva a pergunta anterior junto quando
        houver histórico, como já faz `rag.answer` ([rag.py:436-437](../../backend/src/rag.py#L436-L437)).
  - [x] Colocar os trechos no contexto do agro, numerados `[L1]`, `[L2]`… no formato que os resultados
        de `search_laws` já usam, com a instrução de citar essas fontes.
  - [x] Registrar os trechos nas fontes da resposta (o mesmo caminho do painel "Ler trechos da lei",
        [agro_chat.py:786](../../backend/src/agro_chat.py#L786)) e marcar que já houve busca de lei.
  - [x] Registrar a busca no trace com `llm_span("retrieve-documents", ...)`, como a ferramenta já faz.
  - [x] Se a busca falhar (base fora do ar), seguir sem os trechos e registrar o aviso. A resposta de
        dados não pode quebrar por causa da lei.
- [x] `_run_law_search()` ([agro_chat.py:238](../../backend/src/agro_chat.py#L238)) passa a usar
      `rag.retrieve` no lugar de `hybrid_search`. Ajustar o formato do retorno se for preciso.
- [x] Caminho de série temporal ([agro_chat.py:1259-1267](../../backend/src/agro_chat.py#L1259-L1267)):
      com a lei já buscada, não oferecer `search_laws`. Remover `_LAW_HINT_RE`, que deixa de ser usado.
- [x] Em `/api/ask`, modo `agro` ([web.py:1067](../../backend/src/web.py#L1067)):
  - [x] Aceitar `needs_law` opcional no corpo.
  - [x] Quando ele não vier, o backend decide sozinho chamando `classify_needs(question, pergunta_anterior)`.
        A chamada sai do cache quando o front já consultou o roteador antes. Se o LLM falhar, usa
        `needs_law = false`.
  - [x] Repassar o valor para `ask_agro()`.
- [x] Conferir que as respostas gravadas (`ask_replay`) e o pré-carregamento da landing continuam
      funcionando: a chave delas é modo + pergunta, e isso não muda.

Testes deste passo (arquivo novo `backend/tests/test_agro_needs_law.py`, com LLM e busca simulados):

- [x] Com `needs_law = true`, os trechos chegam na primeira mensagem ao modelo e aparecem nas fontes.
- [x] Com `needs_law = false`, nenhuma busca de lei é feita antes.
- [x] Busca de lei com erro: a resposta sai mesmo assim, com aviso.
- [x] Com histórico, a consulta de lei inclui a pergunta anterior.
- [x] `/api/ask` sem `needs_law` chama o roteador; com `needs_law`, não chama.
- [x] `search_laws` chamado pelo modelo usa `rag.retrieve`.

### Passo 4. Front

[frontend/src/api/ambianceClient.ts](../../frontend/src/api/ambianceClient.ts):

- [x] Remover `LAW_TERMS`, `DATA_TERMS` e `detectAskMode`.
- [x] `resolveAskMode()` passa a devolver `{ mode, needsLaw }` a partir de `agent` e `needs_law`. Se a API
      falhar, devolve `{ mode: "agro" }` sem `needsLaw`, e o backend decide.
- [x] `askPipeline()` envia `needs_law` quando souber. Quando o modo vier explícito por plugin
      ([useWorkspaceStore.tsx:2565](../../frontend/src/state/useWorkspaceStore.tsx#L2565)), não envia,
      e o backend decide.

[frontend/public/js/landing-ask.js](../../frontend/public/js/landing-ask.js):

- [x] Remover `LAW_TERMS`, `DATA_TERMS` e `detectAskMode`, e atualizar o comentário do topo.
- [x] `routeQuestion()` passa a devolver `{ agent, visual, needsLaw }`.
- [x] `visual` decide o mergulho no globo. Senão, abre a conversa no modo `agent`.
- [x] `askInChat()` envia `needs_law` quando o modo for `agro`.
- [x] Se a API falhar, ir para o globo, como já acontece hoje na maior parte dos casos.

- [x] `npm run build` e `npm run lint:security` sem erros.

### Passo 5. Documentação

- [x] [README.md](../../README.md): a [linha 71](../../README.md#L71) (roteamento), a seção 5 (roteamento
      da pergunta), a descrição de `POST /api/ask/route` ([linha 410](../../README.md#L410)) e o campo
      `needs_law` de `POST /api/ask`.
- [x] [docs/arquitetura/FLUXO_INTERNO_RAG.md](../arquitetura/FLUXO_INTERNO_RAG.md): onde descreve o
      roteamento e a busca de lei do agro.
- [x] [frontend/public/pipeline.html](../../frontend/public/pipeline.html): conferir o passo do roteador
      ([linha 771](../../frontend/public/pipeline.html#L771)).
- [x] Marcar este plano como concluído, com a data.

## 5. Verificação final

- [x] `pytest` completo em `backend/`: 855 passaram, 3 pulados, 1 falhou. A falha é
      `tests/rag_juridico/test_legal_eval.py::test_all_gold_evidence_exists_in_actual_parser_output`, que confere
      o hash dos arquivos das leis e não passa pelo código do roteador nem do agro (não foi conferido se ela
      já falhava antes).
- [x] Teste com o LLM de verdade, pelo `/api/ask/route` e pelo `/api/ask` (sem a interface; gravação de
      respostas desligada):
  - [x] "O que é reserva legal?" → `laws`, resposta com artigos do Código Florestal.
  - [x] "Desmatamento no Acre em 2023" → agro com globo, sem trechos de lei.
  - [x] "Quanto desmatou no Pará em 2023 e qual a multa por desmatar sem autorização?" → agro com globo,
        trechos de lei buscados antes (R$ 1.000 por hectare, Decreto 6.514/2008, art. 52 [L1]) e dados [D1].
  - [x] "O que é a Amazônia Legal?" → agro em texto, sem globo e sem ferramentas.
  - [x] "Quais municípios do Pará desmataram mais do que a reserva legal permite?" → agro com os artigos 12
        do Código Florestal já buscados. O agente explicou que a base não tem os limites de reserva legal por
        imóvel e não apontou municípios como irregulares, como manda a regra de não inferir ilegalidade.
  - [x] Pedido de mapa resolvido por regra ("Mostre no mapa o desmatamento no Pará em 2023 e qual a
        multa…"): o `/api/ask` decidiu sozinho que precisava de lei e buscou os trechos antes.
- [x] Reserva com o LLM desligado (simulado): as 7 perguntas da tabela do passo 2 foram para o destino certo.
- [x] `python -m eval.router_compare --systems llm_atual --repeat 2`: 63 de 63 nas duas rodadas, mediana de
      1,0 s por pergunta.
- [ ] Teste pela interface (landing e globo, no navegador): não feito.

## 6. Riscos e cuidados

- **Custo e tempo da pergunta mista:** a busca de lei antes adiciona uma busca no banco e alguns trechos
  no contexto, mas economiza a rodada do modelo que hoje seria gasta pedindo a busca.
- **O roteador marcar `needs_law` demais:** cada pergunta de dados marcada à toa traz trechos de lei
  desnecessários. Os exemplos do prompt devem incluir perguntas de dados que citam termos legais sem
  pedir a regra (por exemplo, "área de reserva legal em Sorriso em hectares").
- **Respostas gravadas antigas:** continuam valendo, porque a chave não muda. Perguntas mistas gravadas
  antes desta mudança podem vir sem a parte jurídica até serem gravadas de novo.
- **Compatibilidade:** o campo `route` continua até tudo usar os campos novos. Removê-lo fica para depois.

## 7. Por que um LLM e não um classificador

Em 12/12/2026 comparamos, nas 63 perguntas rotuladas de
[perguntas_roteador.jsonl](../../backend/eval/perguntas_roteador.jsonl) e com o script
[eval/router_compare.py](../../backend/eval/router_compare.py), o LLM atual (DeepSeek v4.1 Flash), o
Claude Haiku 5.5, dois classificadores do OpenRouter (Jev 1.14 e GPT-6 Luna Decisions) e as
palavras-chave. Os classificadores eram duas a três vezes mais rápidos, mas erraram justamente as
perguntas mistas: o Luna ignorou a parte de lei nas perguntas longas, e o Jev errou "quais municípios
desmataram mais do que a reserva legal permite?". O DeepSeek acertou todas. As palavras-chave, mesmo
corrigidas e com mais termos (pena, preservação permanente, pastagem, exportou…), erraram uma em cada
cinco (79% de acerto, contra 60% antes), por isso ficaram só como reserva simples.
