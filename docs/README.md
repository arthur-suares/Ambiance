Documentos textuais da camada RAG: leis ambientais (`leis/`), metodologia do Trase, relatórios e artigos. Registre fonte, URL, data de obtenção e versão.

Pastas: `arquitetura/` (fluxo interno do RAG, pipeline multiagente, dicionário de dados), `planos/` (planos e auditorias), `adr/`, `entregas/` (PDFs), `assets/` (logo) e `leis/`.

`arquitetura/dicionario_dados.md` é gerado por `python -m src.cli dictionary` (rodado de `backend/`) a partir de `backend/src/data_dictionary.py`. Os dados tabulares ficam no PostgreSQL (schemas `agro` e `trase`) e são consultados por SQL. Decisões de arquitetura ficam em `adr/`.
