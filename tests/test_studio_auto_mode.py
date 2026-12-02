"""Modo da pergunta escolhido automaticamente (sem rede, sem LLM): roda o código real do studio.js no JavaScriptCore."""
from pathlib import Path
import shutil
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]
JSC = shutil.which("jsc") or (
    "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"
    if Path("/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc").exists() else None
)

CASES = [
    ("O que o Código Florestal exige de Reserva Legal na Amazônia Legal?", "laws"),
    ("Quais as penas da Lei de Crimes Ambientais para queimadas?", "laws"),
    ("O que a Lei da Mata Atlântica proíbe sobre vegetação primária?", "laws"),
    ("Mostre no mapa para onde vai a soja de Mato Grosso em 2022", "agro"),
    ("Quais municípios do Pará mais desmataram e o que diz o Código Florestal?", "agro"),
    ("Como evoluíram as emissões do Pará?", "agro"),
    ("Qual o rebanho bovino de Goiás em 2022?", "agro"),
]


@pytest.mark.skipif(JSC is None, reason="jsc (JavaScriptCore) não disponível")
def test_modo_automatico_escolhe_lei_ou_analise_completa(tmp_path):
    src = (ROOT / "web" / "studio.js").read_text(encoding="utf-8")
    code = src[src.index("  const LAW_TERMS"):src.index("  async function sendQuestion")]
    lines = [f'print(autoAskMode({q!r}) + "|" + {q!r});' for q, _ in CASES]
    path = tmp_path / "mode.js"
    path.write_text(code + "\n" + "\n".join(lines), encoding="utf-8")
    out = subprocess.run([JSC, str(path)], capture_output=True, text=True, timeout=30)
    assert out.returncode == 0, out.stderr
    got = [line.split("|", 1)[0] for line in out.stdout.strip().splitlines()]
    assert got == [m for _, m in CASES]


def test_seletor_de_modo_fica_escondido():
    html = (ROOT / "web" / "studio.html").read_text(encoding="utf-8")
    assert '<select id="ask-mode" aria-label="Tipo de pesquisa" hidden>' in html
