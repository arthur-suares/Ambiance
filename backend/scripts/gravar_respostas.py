"""Grava as respostas das perguntas do roteiro de testes (frontend/public/js/landing-tests.js).

Uso (com o servidor rodando com ASK_REPLAY=1, ex.: `ASK_REPLAY=1 python -m src.web`):

    python scripts/gravar_respostas.py                 # grava só o que ainda não tem gravação
    python scripts/gravar_respostas.py --refazer       # regrava tudo (gasta tokens de novo)
    python scripts/gravar_respostas.py --url http://127.0.0.1:8000

Cada pergunta sem gravação custa uma chamada ao LLM; as já gravadas são puladas sem custo.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
REPO = ROOT.parent  # raiz do repositório (data/, outputs/)

from src import ask_replay  # noqa: E402

TESTS_JS = REPO / "frontend" / "public" / "js" / "landing-tests.js"
ASK_JS = REPO / "frontend" / "public" / "js" / "landing-ask.js"


def load_questions() -> list[str]:
    return re.findall(r'\bq: "([^"]+)"', TESTS_JS.read_text(encoding="utf-8"))


def _js_regex(name: str) -> re.Pattern[str]:
    source = ASK_JS.read_text(encoding="utf-8")
    match = re.search(rf"const {name} = /(.+)/i;", source)
    if not match:
        raise SystemExit(f"Regex {name} não encontrada em {ASK_JS}")
    return re.compile(match.group(1), re.IGNORECASE)


def detect_mode(question: str, law_terms: re.Pattern[str], data_terms: re.Pattern[str]) -> str:
    """Mesma regra da landing e do globo (detectAskMode)."""
    return "laws" if law_terms.search(question) and not data_terms.search(question) else "agro"


def ask(url: str, question: str, mode: str) -> dict:
    body = json.dumps({"question": question, "mode": mode, "k": 6, "history": []}).encode("utf-8")
    request = urllib.request.Request(
        f"{url.rstrip('/')}/api/ask",
        data=body,
        headers={"Content-Type": "application/json", "X-No-Cache": "1"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=300) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        return json.loads(error.read().decode("utf-8") or "{}") | {"error": f"HTTP {error.code}"}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default="http://127.0.0.1:8000")
    parser.add_argument("--refazer", action="store_true", help="apaga e regrava as gravações existentes")
    args = parser.parse_args()

    law_terms, data_terms = _js_regex("LAW_TERMS"), _js_regex("DATA_TERMS")
    questions = load_questions()
    print(f"{len(questions)} perguntas em {TESTS_JS.relative_to(REPO)}")
    failures = 0
    for index, question in enumerate(questions, 1):
        mode = detect_mode(question, law_terms, data_terms)
        path = ask_replay.recording_path(mode, question, [])
        if path.is_file() and not args.refazer:
            print(f"[{index:2}] já gravada   {mode:5} {question}")
            continue
        if args.refazer:
            path.unlink(missing_ok=True)
        start = time.perf_counter()
        result = ask(args.url, question, mode)
        took = time.perf_counter() - start
        if result.get("error"):
            failures += 1
            print(f"[{index:2}] ERRO         {mode:5} {question}\n      {result['error']}")
        elif not path.is_file():
            failures += 1
            print(f"[{index:2}] NÃO GRAVOU   {mode:5} {question}\n      O servidor está rodando com ASK_REPLAY=1?")
        else:
            views = ", ".join(v.get("key", "?") for v in result.get("available_views") or []) or "sem visualizações"
            print(f"[{index:2}] gravada {took:5.1f}s {mode:5} {question}\n      → {views}")
    print("Pronto." if not failures else f"{failures} pergunta(s) com problema.")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
