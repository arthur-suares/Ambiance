"""Roda a avaliação do RAG nas 20 perguntas marcadas com no_teste (eval/PLANO_AVALIACAO.md).

Uso:
    python -m eval.run_eval                     # as 20 perguntas
    python -m eval.run_eval --ids L01,M01       # só algumas
    python -m eval.run_eval --limit 2           # as 2 primeiras
    python -m eval.run_eval --sem-juiz          # pula o LLM-as-a-judge (mais rápido/barato)
    python -m eval.run_eval --refazer-checagem eval/resultados/<rodada> --saida <pasta>
                                                # refaz só a checagem dos valores de uma rodada pronta

Cada pergunta passa por: (1) busca direta nas leis -> Hit/Recall/MRR; (2) agente completo ->
resposta + contexto; (3) checagem dos valores; (4) juiz -> Faithfulness, Context Precision,
Context Recall; (5) ROUGE-L e BLEU contra as duas referências. Tudo é gravado em
eval/resultados/<data-hora>/ (config.json, detalhes.jsonl, perguntas/<ID>.md, relatorio.md).
"""

from __future__ import annotations

import argparse
import json
import platform
import re
import time
from datetime import datetime
from importlib import metadata
from pathlib import Path
from types import SimpleNamespace

from eval import judge
from eval.metrics import (KS, chunk_key, find_in_table, find_value, find_value_with_unit, first_positions, gold_sets,
                          mean, ranking_scores)
from eval.report import write_question_trail, write_report
from eval.text_metrics import SIMILARITY_MODEL, SIMILARITY_PREFIX, SIMILARITY_REVISION, bleu_sentence, clean_text, cosine, normalize, rouge_l
from src.config import EMBEDDING_MODEL, JUDGE_MODEL, JUDGE_THINKING, LLM_MAX_TOKENS, LLM_MODEL, LLM_THINKING, BACKEND_ROOT
from src.result_meta import strip_meta

EVAL_DIR = BACKEND_ROOT / "eval"
RETRIEVAL_K = 10   # top-10 da busca direta (Hit/Recall@1,3,5,10 e MRR)
K_LAWS = 6         # trechos de lei por busca do agente (mesmo padrão do chat)


def load_tests(ids: list[str] | None = None, limit: int | None = None) -> list[dict]:
    items = [json.loads(line) for line in open(EVAL_DIR / "perguntas.jsonl", encoding="utf-8")]
    items = [i for i in items if i.get("no_teste")]
    if ids:
        wanted = {x.strip().upper() for x in ids}
        items = [i for i in items if i["id"] in wanted]
    return items[:limit] if limit else items


def relevance(key, essenciais: set, todos: set) -> str:
    return "essencial" if key in essenciais else "complementar" if key in todos else "não"


def chunk_row(pos: int, c: dict, essenciais: set, todos: set) -> dict:
    m = c.get("metadata") or {}
    return {
        "posicao": pos, "lei": c["title"], "artigo": m.get("artigo"), "parte": m.get("parte"),
        "partes": m.get("partes"), "score_rrf": float(c["score"]) if c.get("score") is not None else None,
        "rank_semantico": c.get("semantic_rank"), "rank_palavras_chave": c.get("keyword_rank"),
        "relevancia": relevance(chunk_key(c), essenciais, todos), "url": c.get("url"), "texto": c["content"],
    }


# ----------------------------------------------------------------------------- etapa 1

def retrieval_metrics(item: dict) -> dict | None:
    """Busca híbrida com decomposição/fusão RRF nas leis (só perguntas com artigo no gabarito)."""
    if not item["artigos"]:
        return None
    from src.fts_query import extract_legal_subqueries
    from src.rag import retrieve
    essenciais, todos = gold_sets(item)
    start = time.perf_counter()
    subqueries = extract_legal_subqueries(item["pergunta"])
    chunks = retrieve(item["pergunta"], k=RETRIEVAL_K)
    rows = [chunk_row(i, c, essenciais, todos) for i, c in enumerate(chunks, start=1)]
    pos = first_positions(chunks)
    scores = ranking_scores(pos, essenciais, todos)
    found = {f"{lei}, art. {art}": pos.get((lei, art)) for lei, art in sorted(todos)}
    return {
        "segundos": round(time.perf_counter() - start, 2),
        "subconsultas_juridicas": subqueries,
        "chunks": rows,
        "metricas": scores,
        "posicao_dos_artigos_do_gabarito": found,
    }


# ----------------------------------------------------------------------------- etapa 2

_LAW_RANGE = re.compile(r"L(\d+)(?:-|\.\.)L(\d+)")


def _chain_of(name: str, call_input: dict) -> str:
    """Cadeia de um resultado de dados. No SQL livre do agro (`query_agro_sql`), pela consulta: soja se ela
    menciona soja, senão carne bovina (as perguntas da avaliação são só dessas duas cadeias)."""
    if name.startswith("soy_") or name == "run_soy_sql":
        return "soja"
    if name == "query_agro_sql" and "soja" in str(call_input.get("sql", "")).lower():
        return "soja"
    return "carne bovina"


def _table_csv(table: dict) -> str:
    """Tabela do agro (colunas + linhas) no formato CSV das saídas de ferramenta, para a checagem de valores."""
    import csv
    import io
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(table["columns"])
    for row in table["rows"]:
        writer.writerow(["" if row.get(c) is None else row.get(c) for c in table["columns"]])
    return f"{buf.getvalue().strip()}\n({len(table['rows'])} linhas)"


def agro_answer(res: dict, law_hits: list[dict] | None = None) -> SimpleNamespace:
    """Resposta do agente agro no formato que a avaliação já lia do agente antigo (tool_calls com rótulo, nome,
    argumentos e saída; law_sources; tokens). A saída do SQL livre é a tabela inteira em CSV, para a checagem de
    valores achar o número na linha e na coluna certas. `law_hits` são os trechos inteiros, na ordem [L1], [L2]...
    (o agro só devolve um resumo de cada um)."""
    from src.agent import ToolCall
    sql_tables = {t["label"]: t for t in res.get("tables") or []}
    calls = []
    for c in res.get("tool_calls") or []:
        output = c.get("result") or c.get("output") or ""
        if c["name"] == "query_agro_sql" and c.get("ok") and c.get("label") in sql_tables:
            output = _table_csv(sql_tables[c["label"]])
        calls.append(ToolCall(label=(c.get("label") or "").replace("..", "-"), name=c["name"],
                              input=c.get("input") or {}, ok=bool(c.get("ok")), output=output,
                              rows=c.get("rows"), seconds=c.get("seconds") or 0.0))
    sources = res.get("sources") or []
    if law_hits is not None and len(law_hits) == len(sources):
        law_sources = list(law_hits)
    else:
        law_sources = [{"title": s["title"], "content": s.get("excerpt") or "",
                        "metadata": {"artigo": s.get("artigo"), "parte": s.get("parte"), "partes": s.get("partes")},
                        "url": s.get("url"), "score": s.get("score"), "semantic_rank": s.get("semantic_rank"),
                        "keyword_rank": s.get("keyword_rank")} for s in sources]
    cached = int(res.get("cache_read_tokens") or 0)
    return SimpleNamespace(
        text=res.get("answer") or "", tool_calls=calls, law_sources=law_sources, stop_reason=res.get("stop_reason"),
        input_tokens=int(res.get("input_tokens") or 0) + cached + int(res.get("cache_creation_tokens") or 0),
        output_tokens=int(res.get("output_tokens") or 0), cached_input_tokens=cached,
        question_type=res.get("domain"), subqueries=None)


def context_items(answer, essenciais: set, todos: set) -> list[dict]:
    """Contexto que o agente recebeu, na ordem: cada trecho de lei [Ln] e cada resultado de dados [Dn]."""
    from src.agent import tool_call_summary
    items, used = [], set()
    for call in answer.tool_calls:
        m = _LAW_RANGE.fullmatch(call.label or "")
        if call.name == "search_laws" and call.ok and m:
            for n in range(int(m.group(1)), int(m.group(2)) + 1):
                c = answer.law_sources[n - 1]
                meta = c.get("metadata") or {}
                parte = f" (parte {meta['parte']}/{meta['partes']})" if (meta.get("partes") or 1) > 1 else ""
                items.append({"id": f"L{n}", "tipo": "lei", "descricao": f"{c['title']}, art. {meta.get('artigo')}{parte}",
                              "texto": c["content"], "chamada": tool_call_summary(call),
                              "relevancia": relevance(chunk_key(c), essenciais, todos),
                              "score_rrf": float(c["score"]) if c.get("score") is not None else None})
                used.add(f"L{n}")
            continue
        cid = call.label if call.label and call.label not in used else call.name
        k = 2
        while cid in used:
            cid, k = f"{call.label or call.name}#{k}", k + 1
        used.add(cid)
        # o juiz precisa saber de qual cadeia é cada resultado (o SQL sozinho não diz isso a ele)
        cadeia = _chain_of(call.name, call.input)
        items.append({"id": cid, "tipo": "dados" if call.label.startswith("D") else "outro",
                      "descricao": f"dados da cadeia da {cadeia} – {call.name}: {tool_call_summary(call)}"[:400],
                      "texto": call.output, "chamada": tool_call_summary(call), "ok": call.ok,
                      "ferramenta": call.name, "cadeia": "soja" if cadeia == "soja" else "carne"})
    return items


def laws_answer(res) -> SimpleNamespace:
    """Resposta do caminho só de leis (src/rag.answer) no mesmo formato: uma busca, trechos [L1]..[Ln]."""
    from src.agent import ToolCall
    n = len(res.sources)
    calls = [ToolCall(label=f"L1-L{n}" if n else "search_laws", name="search_laws", input={"query": res.question},
                      ok=bool(n), output=res.question, rows=n)]
    return SimpleNamespace(text=res.text, tool_calls=calls, law_sources=list(res.sources), stop_reason=res.stop_reason,
                           input_tokens=res.input_tokens, output_tokens=res.output_tokens, cached_input_tokens=0,
                           question_type=res.domain, subqueries=None)


def run_agent(item: dict) -> tuple[dict, list[dict]]:
    """Roda o caminho que o site usaria para a pergunta: o roteador (src/ask_router.route_question) manda o que é
    só lei para o RAG de leis (src/rag.answer) e o resto para o agente agro, com `needs_law` dele."""
    from src import agro_chat
    from src.ask_router import route_question
    from src.rag import answer as rag_answer
    from src.rag import resolve_domain
    route = route_question(item["pergunta"])
    start = time.perf_counter()
    if route["agent"] == "laws":
        domain = resolve_domain(item["pergunta"], "auto")
        domain = domain if domain in ("law", "beef", "soy", "mixed") else "law"
        answer = laws_answer(rag_answer(item["pergunta"], k=K_LAWS, domain=domain))
        domain = f"leis ({domain})"
    else:
        # o agro devolve só um resumo de cada trecho de lei; a avaliação precisa do texto inteiro
        full_hits: list[dict] = []
        search = agro_chat._run_law_search

        def keep_hits(query: str, k: int) -> list[dict]:
            hits = search(query, k)
            full_hits.extend(hits)
            return hits

        agro_chat._run_law_search = keep_hits
        try:
            res = agro_chat.ask_agro(item["pergunta"], k_laws=K_LAWS, needs_law=bool(route.get("needs_law")))
        finally:
            agro_chat._run_law_search = search
        answer = agro_answer(res, full_hits)
        domain = f"agro (needs_law={bool(route.get('needs_law'))})"
    seconds = round(time.perf_counter() - start, 2)
    essenciais, todos = gold_sets(item) if item["artigos"] else (set(), set())
    calls = [{"rotulo": c.label, "ferramenta": c.name, "argumentos": c.input, "ok": c.ok, "linhas": c.rows,
              "segundos": c.seconds, "saida": c.output,
              "subconsultas_fundidas": c.subqueries_fused or None} for c in answer.tool_calls]
    agent = {"dominio": domain, "resposta": answer.text, "stop_reason": answer.stop_reason,
             "tokens_entrada": answer.input_tokens, "tokens_saida": answer.output_tokens,
             "tokens_entrada_cache": answer.cached_input_tokens,
             "segundos": seconds, "chamadas": calls,
             "tipo_pergunta": answer.question_type,
             "subconsultas": answer.subqueries}
    return agent, context_items(answer, essenciais, todos)


# ----------------------------------------------------------------------------- etapa 3

def check_values(item: dict, resposta: str, itens: list[dict]) -> dict:
    """Confere cada número do gabarito no contexto e na resposta, por dois critérios.

    Estruturado (o que vale): no contexto, o número tem de estar no lugar certo. Valor de dados: resultado da mesma
    cadeia e escopo, coluna da métrica, linha/filtro da entidade e ano (find_in_table). Valor de lei: trecho de
    lei, com a unidade ao lado. Na resposta, o número tem de vir com a unidade.
    Solto (critério das rodadas antigas, mantido para comparação): número próximo em qualquer lugar do texto.
    """
    rows = []
    for v in item["valores"]:
        valor, tol = v["valor"], v["tolerancia_rel"]
        loose_ctx = [it["id"] for it in itens if find_value(valor, tol, strip_meta(it["texto"]), csv=True)]
        loose_answer = find_value(valor, tol, resposta)
        where, rejected = [], []
        if v.get("cadeia") == "lei":
            where = [it["id"] for it in itens if it.get("tipo") == "lei"
                     and find_value_with_unit(valor, tol, it["texto"], v["unidade"])]
        elif v.get("cadeia"):
            for it in itens:
                found, why = find_in_table(v, it)
                where += [it["id"]] if found else []
                rejected += why
        else:  # gabarito sem a anotação de lugar: só há o critério solto
            where = loose_ctx
        in_answer = find_value_with_unit(valor, tol, resposta, v["unidade"], loose=True)
        rows.append({**v, "no_contexto": where, "na_resposta": in_answer, "rejeitados_no_contexto": rejected,
                     "no_contexto_solto": loose_ctx, "na_resposta_solto": loose_answer})
    n = len(rows)
    share = lambda key: sum(bool(r[key]) for r in rows) / n if n else None
    return {
        "valores": rows,
        "valor_recuperado": share("no_contexto"), "acerto_valores": share("na_resposta"),
        "valor_recuperado_solto": share("no_contexto_solto"), "acerto_valores_solto": share("na_resposta_solto"),
    }


# ----------------------------------------------------------------------------- etapa 5

def text_scores(item: dict, resposta: str) -> dict:
    hyp = normalize(resposta)
    out = {"resposta_normalizada": " ".join(hyp), "resposta_limpa": clean_text(resposta)}
    for name, field in (("curta", "resposta_esperada"), ("longa", "resposta_referencia")):
        text = item.get(field) or ""
        ref = normalize(text)
        out[name] = {"referencia_normalizada": " ".join(ref), "referencia_limpa": clean_text(text),
                     "rouge_l": rouge_l(hyp, ref), "bleu": bleu_sentence(hyp, ref), "cosseno": cosine(resposta, text)}
    return out


# ----------------------------------------------------------------------------- orquestração

def flat_metrics(rec: dict) -> dict:
    m = {}
    if rec["retrieval"]:
        m.update(rec["retrieval"]["metricas"])
    for key in ("faithfulness", "context_precision", "context_recall"):
        m[key] = (rec["juiz"] or {}).get(key, {}).get("score")
    for key in ("valor_recuperado", "acerto_valores", "valor_recuperado_solto", "acerto_valores_solto"):
        m[key] = (rec["checagem"] or {}).get(key)
    if rec["texto"]:
        for ref in ("curta", "longa"):
            r = rec["texto"][ref]
            m[f"rouge_l_p_{ref}"] = r["rouge_l"]["precisao"]
            m[f"rouge_l_r_{ref}"] = r["rouge_l"]["recall"]
            m[f"rouge_l_f1_{ref}"] = r["rouge_l"]["f1"]
            m[f"bleu_{ref}"] = r["bleu"]["bleu"]
            m[f"cosseno_{ref}"] = r["cosseno"]["cosseno"]
    if rec["agente"]:
        m["segundos"] = rec["agente"]["segundos"]
        m["tokens_entrada"] = rec["agente"]["tokens_entrada"]
        m["tokens_saida"] = rec["agente"]["tokens_saida"]
        m["tokens"] = m["tokens_entrada"] + m["tokens_saida"]
        m["tokens_entrada_cache"] = rec["agente"].get("tokens_entrada_cache")  # ausente em rodadas antigas
    return m


def evaluate(item: dict, use_judge: bool = True) -> dict:
    rec = {"id": item["id"], "tipo": item["tipo"], "pergunta": item["pergunta"], "gabarito": {
        k: item.get(k) for k in ("resposta_esperada", "resposta_referencia", "valores", "entidades", "artigos",
                                 "ferramentas", "sql_gabarito")},
        "retrieval": None, "agente": None, "contexto": [], "checagem": None, "juiz": None, "texto": None, "erros": []}
    try:
        rec["retrieval"] = retrieval_metrics(item)
    except Exception as e:
        rec["erros"].append(f"busca direta: {type(e).__name__}: {e}")
    try:
        rec["agente"], rec["contexto"] = run_agent(item)
    except Exception as e:
        rec["erros"].append(f"agente: {type(e).__name__}: {e}")
    if rec["agente"]:
        resposta = rec["agente"]["resposta"]
        rec["checagem"] = check_values(item, resposta, rec["contexto"])
        if use_judge:
            rec["juiz"] = judge.judge_all(item["pergunta"], resposta, item["resposta_esperada"], rec["contexto"])
            for key, res in rec["juiz"].items():
                if res.get("erro"):
                    rec["erros"].append(f"juiz ({key}): {res['erro']}")
        rec["texto"] = text_scores(item, resposta)
    rec["metricas"] = flat_metrics(rec)
    return rec


def _version(pkg: str) -> str | None:
    try:
        return metadata.version(pkg)
    except metadata.PackageNotFoundError:
        return None


def run_config(items: list[dict], use_judge: bool) -> dict:
    from src.agro_chat import MAX_TURNS
    from src.vector_store import RRF_K
    return {
        "data": datetime.now().isoformat(timespec="seconds"),
        "perguntas": [i["id"] for i in items],
        "agente": "o caminho do site: roteador (src/ask_router.route_question) -> só lei vai para src/rag.answer; "
                  "o resto, para o agente agro (src/agro_chat.ask_agro) com o needs_law do roteador",
        "modelo_agente": LLM_MODEL,
        "modelo_juiz": JUDGE_MODEL if use_judge else None,
        "temperatura": "padrão da API (o código não envia temperatura)",
        "thinking": LLM_THINKING or "padrão do modelo",
        "max_tokens_agente": LLM_MAX_TOKENS,
        "thinking_juiz": (JUDGE_THINKING or "padrão do modelo") if use_judge else None,
        "modelo_embeddings": EMBEDDING_MODEL,
        "checagem_valores": {
            "estruturada": "valor_recuperado / acerto_valores: no contexto, o número precisa estar na cadeia, no escopo, "
                           "na coluna da métrica, na linha/filtro da entidade e no ano do gabarito (lei: em trecho de "
                           "lei, com a unidade); na resposta, precisa vir com a unidade",
            "solta": "valor_recuperado_solto / acerto_valores_solto: número próximo em qualquer lugar do texto (é o "
                     "critério das rodadas anteriores, em que aparecia como valor_recuperado / acerto_valores)"},
        "busca": {"tipo": "híbrida (pgvector + full-text) com RRF", "rrf_k": RRF_K, "k_busca_direta": RETRIEVAL_K,
                  "ks_avaliados": list(KS), "k_leis_agente": K_LAWS, "max_turnos_agente": MAX_TURNS},
        "juiz": {"max_caracteres_por_item": judge.MAX_ITEM_CHARS, "prompts": judge.PROMPTS} if use_judge else None,
        "bleu": {"n": 4, "pesos": "iguais (1/4)", "por_pergunta": "sacrebleu, smooth_method=exp",
                 "corpus": "sacrebleu, sem suavização", "tokenizacao": "normalização própria (eval/text_metrics.py)"},
        "cosseno": {"modelo": SIMILARITY_MODEL, "revisao": SIMILARITY_REVISION,
                    "prefixo": SIMILARITY_PREFIX, "texto": "limpo (sem tabelas, rótulos e markdown)",
                    "limite_tokens": "8192 (o que passar é cortado; cada pergunta registra se houve corte)"},
        "referencias": {"curta": "resposta_esperada (fatos-chave; usada no Context Recall)",
                        "longa": "resposta_referencia (estrutura do prompt do agente; ROUGE-L, BLEU e cosseno)"},
        "versoes": {"python": platform.python_version(), **{p: _version(p) for p in
                    ("anthropic", "sacrebleu", "psycopg", "sentence-transformers", "pgvector")}},
    }


def rescore(old_dir: Path, out: Path, text: bool = False, values: bool = False) -> None:
    """Refaz métricas sem LLM de uma rodada já feita, com o gabarito atual: as de texto (ROUGE-L, BLEU, cosseno)
    e/ou a checagem dos valores.

    Reaproveita as respostas do agente, o contexto, a busca direta e as notas do juiz da rodada antiga: não chama
    o agente, o juiz nem o Postgres. As notas do juiz valem enquanto a `resposta_esperada` (usada no Context
    Recall) não mudar.
    """
    done = [name for name, on in (("ROUGE-L, BLEU e cosseno, com as referências atuais do gabarito", text),
                                  ("checagem dos valores, com o critério estruturado e o gabarito atuais", values)) if on]
    items = {i["id"]: i for i in load_tests()}
    old = [json.loads(line) for line in open(old_dir / "detalhes.jsonl", encoding="utf-8")]
    config = json.loads((old_dir / "config.json").read_text(encoding="utf-8"))
    new_cfg = run_config([items[r["id"]] for r in old], use_judge=bool(config.get("modelo_juiz")))
    for key in ("data", "modelo_agente", "modelo_juiz", "thinking", "thinking_juiz", "juiz"):  # o que veio da rodada antiga
        new_cfg[key] = config.get(key)
    previous = config.get("reaproveitado_de")  # a rodada antiga pode já ser um reaproveitamento
    same_dir = old_dir.resolve() == out.resolve()
    new_cfg["reaproveitado_de"] = {
        "pasta": "(a própria pasta, sobrescrita)" if same_dir else old_dir.name,
        "data_original": config["data"],
        "data_refeito": datetime.now().isoformat(timespec="seconds"),
        "o_que_foi_refeito": "; ".join(done),
        **({"anterior": previous} if previous else {}),
    }
    (out / "perguntas").mkdir(parents=True, exist_ok=True)
    (out / "config.json").write_text(json.dumps(new_cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    records = []
    with open(out / "detalhes.jsonl", "w", encoding="utf-8") as f:
        for rec in old:
            item = items[rec["id"]]
            if text:
                rec["gabarito"].update({k: item.get(k) for k in ("resposta_esperada", "resposta_referencia")})
            if values:
                rec["gabarito"]["valores"] = item["valores"]
            if rec["agente"] and text:
                rec["texto"] = text_scores(item, rec["agente"]["resposta"])
            if rec["agente"] and values:
                rec["checagem"] = check_values(item, rec["agente"]["resposta"], rec["contexto"])
            rec["metricas"] = flat_metrics(rec)
            records.append(rec)
            f.write(json.dumps(rec, ensure_ascii=False, default=str) + "\n")
            write_question_trail(rec, out / "perguntas" / f"{rec['id']}.md")
    write_report(records, new_cfg, out / "relatorio.md")
    print(f"Pronto: {out / 'relatorio.md'}")


def main() -> None:
    ap = argparse.ArgumentParser(description="Avaliação do RAG (20 perguntas do teste).")
    ap.add_argument("--ids", help="IDs separados por vírgula (ex.: L01,M01)")
    ap.add_argument("--limit", type=int, help="roda só as N primeiras perguntas")
    ap.add_argument("--sem-juiz", action="store_true", help="não chama o LLM-as-a-judge")
    ap.add_argument("--saida", help="pasta de saída (padrão: eval/resultados/<data-hora>)")
    ap.add_argument("--refazer-texto", metavar="PASTA",
                    help="reaproveita uma rodada pronta e refaz só ROUGE-L, BLEU e cosseno (não chama agente, juiz nem banco)")
    ap.add_argument("--refazer-checagem", metavar="PASTA",
                    help="reaproveita uma rodada pronta e refaz só a checagem dos valores, com o critério atual")
    args = ap.parse_args()

    if args.refazer_texto or args.refazer_checagem:
        out = Path(args.saida) if args.saida else EVAL_DIR / "resultados" / datetime.now().strftime("%Y-%m-%d_%H%M")
        rescore(Path(args.refazer_texto or args.refazer_checagem), out,
                text=bool(args.refazer_texto), values=bool(args.refazer_checagem))
        return

    from src.database import is_available
    if not is_available():
        raise SystemExit("Schema trase indisponível no Postgres: suba o banco e rode `python -m src.cli build-db`.")

    items = load_tests(args.ids.split(",") if args.ids else None, args.limit)
    if not items:
        raise SystemExit("Nenhuma pergunta selecionada.")
    out = Path(args.saida) if args.saida else EVAL_DIR / "resultados" / datetime.now().strftime("%Y-%m-%d_%H%M")
    (out / "perguntas").mkdir(parents=True, exist_ok=True)
    use_judge = not args.sem_juiz
    config = run_config(items, use_judge)
    (out / "config.json").write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8")

    records = []
    with open(out / "detalhes.jsonl", "w", encoding="utf-8") as f:
        for n, item in enumerate(items, start=1):
            print(f"[{n}/{len(items)}] {item['id']} ...", flush=True)
            rec = evaluate(item, use_judge)
            records.append(rec)
            f.write(json.dumps(rec, ensure_ascii=False, default=str) + "\n")
            f.flush()
            write_question_trail(rec, out / "perguntas" / f"{rec['id']}.md")
            m = rec["metricas"]
            print(f"    mrr={m.get('mrr')} faith={m.get('faithfulness')} cr={m.get('context_recall')} "
                  f"valores={m.get('acerto_valores')} rougeL={m.get('rouge_l_f1_longa')} "
                  f"{'ERROS: ' + '; '.join(rec['erros']) if rec['erros'] else ''}", flush=True)

    write_report(records, config, out / "relatorio.md")
    print(f"\nPronto: {out / 'relatorio.md'}")
    faith = mean(r["metricas"].get("faithfulness") for r in records)
    print(f"Faithfulness média: {faith:.2f}" if faith is not None else "")


if __name__ == "__main__":
    main()
