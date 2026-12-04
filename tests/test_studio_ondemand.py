"""Nosso painel (agente de dashboard) na aba Dashboard do studio.js, sob demanda (sem rede, sem LLM): análise estática + simulação em JavaScriptCore."""
from __future__ import annotations

from pathlib import Path
import re
import shutil
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]
STUDIO_JS = (ROOT / "web" / "studio.js").read_text(encoding="utf-8")
JSC = shutil.which("jsc") or (
    "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"
    if Path("/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc").exists() else None
)
needs_jsc = pytest.mark.skipif(JSC is None, reason="jsc (JavaScriptCore) não disponível")


def _function_source(name: str, *, is_async: bool = False) -> str:
    """Extrai o código de `function name(...) { ... }` por balanceamento de chaves."""
    prefix = "async function " if is_async else "function "
    start = STUDIO_JS.index(f"{prefix}{name}(")
    brace = STUDIO_JS.index("{", STUDIO_JS.index(")", start))
    depth, i = 0, brace
    while i < len(STUDIO_JS):
        ch = STUDIO_JS[i]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return STUDIO_JS[start:i + 1]
        i += 1
    raise AssertionError(f"função {name} sem fechamento")


def _run_jsc(script: str, tmp_path: Path) -> str:
    path = tmp_path / "case.js"
    path.write_text(script, encoding="utf-8")
    out = subprocess.run([JSC, str(path)], capture_output=True, text=True, timeout=30)
    assert out.returncode == 0, out.stderr + out.stdout
    return out.stdout.strip()


@needs_jsc
def test_studio_js_tem_sintaxe_valida(tmp_path):
    (tmp_path / "studio_src.js").write_text(STUDIO_JS, encoding="utf-8")
    script = f'new Function(readFile("{tmp_path / "studio_src.js"}")); print("OK");'
    assert _run_jsc(script, tmp_path) == "OK"


@needs_jsc
def test_request_dashboard_nao_duplica_e_tenta_de_novo_apos_erro(tmp_path):
    request_src = _function_source("requestDashboard")
    script = f"""
var calls = 0, log = [];
var behavior = "ok";
function fetchDashboard(turn) {{
  calls += 1;
  if (behavior === "erro") return Promise.reject(new Error("falhou"));
  return Promise.resolve("/dashboards/x.html").then(function (u) {{ turn.dashUrl = u; return u; }});
}}
{request_src}
var turn = {{id: 1}};
// duas chamadas simultâneas -> 1 requisição
var p1 = requestDashboard(turn), p2 = requestDashboard(turn);
log.push("mesma promessa: " + (p1 === p2));
p1.then(function () {{
  log.push("calls apos 1a rodada: " + calls);
  // com dashUrl pronto, nenhuma nova requisição
  return requestDashboard(turn);
}}).then(function (u) {{
  log.push("url pronta: " + u + " calls=" + calls);
  // erro limpa a promessa e permite nova tentativa
  var t2 = {{id: 2}};
  behavior = "erro";
  return requestDashboard(t2).catch(function () {{
    log.push("erro tratado, dashPromise=" + t2.dashPromise);
    behavior = "ok";
    return requestDashboard(t2);
  }}).then(function (u2) {{
    log.push("retry ok: " + u2 + " calls=" + calls);
  }});
}}).then(function () {{
  return requestDashboard(null).catch(function (e) {{ log.push("null: " + e.message); }});
}}).then(function () {{
  print(log.join("\\n"));
}});
drainMicrotasks();
"""
    out = _run_jsc(script, tmp_path).splitlines()
    assert out[0] == "mesma promessa: true"
    assert out[1] == "calls apos 1a rodada: 1"
    assert out[2] == "url pronta: /dashboards/x.html calls=1"
    assert out[3] == "erro tratado, dashPromise=null"
    assert out[4] == "retry ok: /dashboards/x.html calls=3"
    assert out[5] == "null: Turno inválido."


def test_resposta_nao_gera_o_painel_sozinho():
    append = _function_source("appendMessageTurn")
    assert "requestDashboard" not in append and "loadDashboard" not in append


def test_aba_dashboard_carrega_o_nosso_painel_e_esconde_o_anterior():
    switch = _function_source("switchCanvasTab")
    assert 'if (tabName === "charts") loadDashboard(activeTurnObj);' in switch
    html = (ROOT / "web" / "studio.html").read_text(encoding="utf-8")
    assert '<iframe id="dash-frame"' in html and 'id="legacy-dash" hidden' in html
    load = _function_source("loadDashboard", is_async=True)
    assert 'activeTab === "charts"' in load


@needs_jsc
def test_mapa_de_abate_usa_os_valores_da_tabela_e_busca_apenas_a_malha(tmp_path):
    import json

    geojson = json.dumps(str(ROOT / "web" / "data" / "ufs.geojson"))
    script = """
var requests = [];
var elements = {};
function $(id) { return elements[id] ||= {classList: {toggle() {}}}; }
function ensureDeck() {}
function updateLegendAndScope() {}
function drawMapLayers() {}
function setView() {}
function stopMbPlay() {}
function fetch(url) {
  requests.push(url);
  return Promise.resolve({ok: true, json: () => JSON.parse(readFile(GEOMETRY_PATH))});
}
var mbRequest, mbRasterRequest, mbTiles, activeSpec, states, choroData;
var selectedCode, selectedMun, flowsData, deterData, facilitiesData, lastBbox;
var currentBasemap = "light", BRAZIL_3D = {};
var spec = {year: 2025, state_ranking: {evidence_label: "D1"}};
var tables = [{label: "D1", rows: [
  {uf: "MT", estado: "Mato Grosso", ano: 2025, carcacas_t: 2006212.882},
  {uf: "SP", estado: "São Paulo", ano: 2025, carcacas_t: 1313284.714},
  {uf: "GO", estado: "Goiás", ano: 2025, carcacas_t: 1128978.265}
]}];
renderMapSpec(spec, tables).then(() => {
  print(JSON.stringify({requests, values: choroData.values, year: choroData.year, grain: choroData.grain}));
}).catch(error => print(error.message));
drainMicrotasks();
"""
    functions = "\n".join(_function_source(name, is_async=True) for name in ("renderStateRanking", "renderMapSpec"))
    output = json.loads(_run_jsc(f"const GEOMETRY_PATH = {geojson};\n{functions}\n{script}", tmp_path))
    assert output == {
        "requests": ["/explorar/ufs.geojson"],
        "values": {"MT": 2006212.882, "SP": 1313284.714, "GO": 1128978.265},
        "year": 2025,
        "grain": "state",
    }


@needs_jsc
def test_grafico_do_ranking_abre_sem_chamar_o_agente_de_dashboard(tmp_path):
    source = _function_source("loadDashboard", is_async=True)
    script = """
var elements = {"agent-dash": {}, "legacy-dash": {}, "dash-frame": {}, "dash-loading": {}};
function $(id) { return elements[id]; }
var requests = 0;
function requestDashboard() { requests++; return Promise.resolve("/painel.html"); }
var activeTab = "charts";
var activeTurnObj, activeSpec, mbData;
function showDashFrame() {}
(async () => {
  await loadDashboard({question: "ranking", data: {
    map_spec: {state_ranking: {}}, charts: [{}]
  }});
  print([elements["agent-dash"].hidden, elements["legacy-dash"].hidden, requests].join(","));
  activeSpec = {mapbiomas_mode: true};
  mbData = {series: [{}]};
  await loadDashboard(null);
  print([elements["agent-dash"].hidden, elements["legacy-dash"].hidden, requests].join(","));
  activeSpec = null;
  elements["dash-loading-txt"] = {};
  await loadDashboard({question: "painel convencional", data: {}});
  print([elements["agent-dash"].hidden, elements["legacy-dash"].hidden, requests].join(","));
})();
drainMicrotasks();
"""
    assert _run_jsc(f"{source}\n{script}", tmp_path).splitlines() == ["true,false,0", "true,false,0", "false,true,1"]


@needs_jsc
def test_uso_da_terra_publica_grafico_e_tabela_do_mesmo_recorte(tmp_path):
    import json

    functions = "\n".join(_function_source(name, is_async=name == "loadMapbiomas")
                          for name in ("mapbiomasSummary", "buildMapbiomasChart", "loadMapbiomas"))
    script = """
const elements = {};
function $(id) { return elements[id] ||= {}; }
function renderMapbiomasLegend() {}
function loadMapbiomasRaster() {}
function renderCharts(charts) { chart = charts[0]; }
function renderDataTab(tables) { table = tables[0]; }
function n(value) { return String(value); }
class AbortController { signal = {aborted: false}; abort() { this.signal.aborted = true; } }
class URLSearchParams {
  constructor(params) { this.params = params; }
  set(key, value) { this.params[key] = value; }
  toString() { return JSON.stringify(this.params); }
}
let chart, table, params;
let mbRequest, mbData, activeTurnObj, selectedCode;
let activeSpec = {mapbiomas_mode: true};
let mbState = {year: 2025, mode: "share", uf: "MT", bioma: "", classIds: [15]};
async function fetch(url) {
  params = JSON.parse(url.split("?")[1]);
  return {ok: true, json: async () => ({
    year: 2025, count: 140, uf: "MT", bioma: null, class_ids: [15],
    classes_meta: {15: {label: "Pastagem"}},
    series: [{ano: 2024, area_selecionada_ha: 90}, {ano: 2025, area_selecionada_ha: 100}],
    summary: [{classe_id: 15, label: "Pastagem", area_ha: 100, pct: 8}]
  })};
}
loadMapbiomas().then(() => {
  print(JSON.stringify({params, chart, table}));
}).catch(err => print(err.message));
drainMicrotasks();
"""
    output = json.loads(_run_jsc(f"{functions}\n{script}", tmp_path))
    assert output["params"] == {
        "year": "2025", "mode": "share", "include_series": "1", "classes": "15", "uf": "MT",
    }
    assert output["chart"]["labels"] == ["2024", "2025"]
    assert output["chart"]["series"][0]["values"] == [90, 100]
    assert output["table"]["rows"] == [{
        "Ano": 2025, "Território": "MT", "Código da classe": 15, "Classe": "Pastagem",
        "Área (ha)": 100, "% da área mapeada": 8,
    }]
