# ADR 0001: Consolidar os dados do Trase no PostgreSQL

- Status: aceita
- Data: 2026-12-11
- Substitui: bancos DuckDB `data/processed/trase.duckdb` e `data/processed/soy/soy.duckdb`

## Contexto

O projeto começou com uma única fonte tabular (fluxos do Trase da carne bovina), servida por um DuckDB gerado a partir de Parquet. A soja ganhou um segundo DuckDB. Depois vieram as leis (pgvector) e o ecossistema agroambiental no PostgreSQL (schema `agro`: MapBiomas, DETER, SEEG, IBGE, Comex, frigoríficos e os próprios fluxos do Trase em `agro.fato_trase_fluxos`), usado pelo chat principal e pelo mapa.

Resultado: os mesmos 4,97 milhões de fluxos existiam em dois lugares, com nomes de coluna diferentes; indicadores territoriais e instalações só existiam no DuckDB; o painel completo e o agente legado dependiam de arquivos locais que não fazem parte do backup do banco.

## Critérios

1. Uma única cópia de cada dado e um único backup.
2. Segurança do SQL gerado pelo LLM.
3. Latência aceitável para o usuário final.
4. Menos componentes para instalar, documentar e explicar.

## Opções

1. Manter os dois motores (DuckDB para o Trase, PostgreSQL para o resto).
2. Levar tudo para DuckDB.
3. Levar tudo para PostgreSQL.

A opção 2 foi descartada: pgvector, PostGIS, sessões de chat e acesso concorrente pelo servidor web não têm equivalente adequado no DuckDB.

## Decisão

Opção 3. O schema `trase` no PostgreSQL substitui os dois DuckDB:

- `supply_chain` e `soy_supply_chain` são views sobre `agro.fato_trase_fluxos`, com os nomes de coluna antigos, para não mudar consultas, prompts e avaliações;
- indicadores territoriais, catálogos de métricas, instalações e o índice de nomes são tabelas carregadas por `python -m src.cli build-db` (`backend/src/trase_load.py`, `backend/sql/trase_schema.sql`);
- o SQL do LLM roda com o usuário `agro_reader`, sem privilégios próprios (só é membro de `agro_ro`), em transação somente leitura, com `statement_timeout`, protocolo estendido e a checagem de `src/sql_guard.py`.

## Evidências

- Latência: uma agregação típica leva 0,03 a 0,06 s no DuckDB e 0,45 a 0,69 s no PostgreSQL. Uma resposta do agente leva de 5 a 30 s, dominados pelo LLM; a diferença não é perceptível.
- Paridade das tabelas: contagens, somas por ano e frequência de todos os valores de texto idênticas entre DuckDB e PostgreSQL para fluxos, indicadores, catálogos e instalações das duas cadeias.
- Paridade das consultas: 51 chamadas das consultas prontas comparadas com o resultado do DuckDB. As diferenças restantes são só desempates (linhas com o mesmo valor que mudam de posição ou ficam de fora no `LIMIT`).
- Gabarito da avaliação (`eval/build_gold.py`) recalculado no PostgreSQL: mesmos valores em todas as 36 perguntas (uma soma difere em 0,0001 t por arredondamento).
- Testes: 812 passando, o mesmo resultado de antes da migração.

## Consequências

Positivas:

- Um banco, um backup, uma forma de conexão. O painel completo funciona em qualquer máquina que restaure o dump.
- Indicadores territoriais e instalações passam a poder ser cruzados com as demais fontes do schema `agro`.
- Corrigido um defeito herdado: 1.083 indicadores da carne bovina eram `NaN` no DuckDB, que ordena `NaN` como o maior valor e podia colocá-los no topo dos rankings. No PostgreSQL são `NULL`, como já acontecia na soja.
- As colunas da soja agora são tipadas; o LLM não precisa mais de `TRY_CAST`.
- Desempates determinísticos (por nome) nas consultas prontas.
- Removidas a dependência `duckdb` e as etapas CSV para Parquet.

Negativas e pontos de atenção:

- Consultas analíticas ficam cerca de 10 vezes mais lentas em tempo absoluto.
- O sistema não funciona sem o servidor PostgreSQL (antes, o DuckDB era um arquivo local).
- `find_entity` pré-seleciona 500 candidatos por similaridade trigram (`pg_trgm`) e só então aplica Jaro-Winkler em Python. Um nome muito distante da grafia procurada pode ficar fora desses candidatos.
- Quatro nomes de empresa tinham espaço duplo no CSV original e aparecem normalizados (a ingestão do `agro` já fazia isso). A lista de compromissos em `zdc_commitment` agora sai em ordem alfabética.
- Segurança: na análise da migração apareceu uma falha anterior a ela. A conexão do SQL do LLM (aqui e em `src/agro_db.py`) era aberta pelo administrador e rebaixada com `SET LOCAL ROLE agro_ro`, e dentro de um `SELECT` `set_config('role', ...)` desfazia o rebaixamento, devolvendo os poderes de superusuário. Correção: a conexão passou a ser aberta pelo usuário `agro_reader` (`python -m src.cli create-readonly-user`, `src/pg_readonly.py`), que não tem o que recuperar; o banco recusa a troca de papel e a leitura de arquivos mesmo sem a checagem léxica, que fica como segunda camada. O `agro_ro` também perdeu o acesso às conversas dos usuários (`app_chat_sessions`, `app_chat_turns`). Sem `PG_READONLY_PASSWORD` no `.env`, o sistema volta a usar o administrador e avisa no console.
- O dump `data/backups/agro_full.dump` não contém o schema `trase` nem usuários. Depois de `backend/scripts/restore_db.sh`, rode `python -m src.cli build-db` e, numa instalação nova, `python -m src.cli create-readonly-user`.

## Reversão

Se a latência do SQL virar gargalo, um DuckDB pode voltar como cache somente leitura, alimentado pelo próprio PostgreSQL (extensão `postgres_scanner`), sem voltar a ser a fonte dos dados.
