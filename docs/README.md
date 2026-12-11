Documentos textuais da camada RAG: leis ambientais (`leis/`), metodologia do Trase, relatórios e artigos. Registre fonte, URL, data de obtenção e versão.

`dicionario_dados.md` é gerado por `python -m src.cli dictionary` a partir de `src/data_dictionary.py`. Os dados tabulares ficam no PostgreSQL (schemas `agro` e `trase`) e são consultados por SQL. Decisões de arquitetura ficam em `adr/`.
