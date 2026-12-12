"""Testes offline de HTTP em src/web.py e segurança de /dashboards/<nome>.html (R7, R8)."""

from __future__ import annotations

import io
import json
from types import SimpleNamespace

import pytest

from src.agent import AgentAnswer
import src.config as config_mod
import src.pipeline.chat as chat_mod
from src.pipeline.result_store import ResultStore
from src.pipeline.session import SessionManager
import src.web as web_mod


@pytest.fixture(autouse=True)
def _isolate_traces(tmp_path, monkeypatch):
    monkeypatch.setattr("src.pipeline.traces.TRACES_DIR", tmp_path / "traces")


class _FakeSocket:
    def __init__(self, raw_request: bytes):
        self._rfile = io.BytesIO(raw_request)
        self._wfile = io.BytesIO()

    def makefile(self, mode: str, *args, **kwargs):
        return self._rfile if "r" in mode else self._wfile

    def sendall(self, data: bytes):
        self._wfile.write(data)


def _http_call(method: str, path: str, body: dict | bytes | None = None) -> tuple[int, dict[str, str], bytes]:
    from fastapi.testclient import TestClient

    headers: dict[str, str] = {"Host": "127.0.0.1"}
    if isinstance(body, dict):
        payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"
    elif isinstance(body, bytes):
        payload = body
    else:
        payload = b""

    client = TestClient(web_mod.app, raise_server_exceptions=False)
    resp = client.request(method, path, content=payload, headers=headers)
    return resp.status_code, {k.lower(): v for k, v in resp.headers.items()}, resp.content


@pytest.mark.parametrize(
    "malicious_path",
    [
        "/dashboards/../.env",
        "/dashboards/..%2F.env",
        "/dashboards/%2e%2e/.env",
        "/dashboards/%2e%2e%2f.env",
        "/dashboards/a/b.html",
        "/dashboards/nao_existe.html",
        "/dashboards/dados.parquet",
        "/dashboards/script.js",
        "/dashboards/.html",
    ],
)
def test_r8_dashboard_route_blocks_traversal_wrong_ext_and_missing(monkeypatch, tmp_path, malicious_path):
    dash_dir = tmp_path / "dashboards"
    dash_dir.mkdir()
    (tmp_path / ".env").write_text("SEGREDO_NAO_SERVIR=1", encoding="utf-8")
    (dash_dir / "dados.parquet").write_bytes(b"PAR1")

    monkeypatch.setattr(config_mod, "DASHBOARD_OUTPUT_DIR", dash_dir)

    status, _, body = _http_call("GET", malicious_path)
    assert status == 404
    assert b"SEGREDO" not in body


def test_r8_dashboard_route_blocks_symlink_outside_dir_and_serves_valid_html(monkeypatch, tmp_path):
    dash_dir = tmp_path / "dashboards"
    dash_dir.mkdir()
    outside_file = tmp_path / "fora.html"
    outside_file.write_text("<html>fora</html>", encoding="utf-8")

    # Link simbólico dentro de DASHBOARD_OUTPUT_DIR apontando para fora -> 404
    symlink_path = dash_dir / "link_externo.html"
    try:
        symlink_path.symlink_to(outside_file)
    except OSError as exc:  # Windows sem modo de desenvolvedor não deixa criar links simbólicos
        pytest.skip(f"Sistema não permite criar link simbólico: {exc}")

    valid_html = dash_dir / "20261118_soja_destinos.html"
    valid_html.write_text("<!doctype html><html><body>Painel OK</body></html>", encoding="utf-8")

    monkeypatch.setattr(config_mod, "DASHBOARD_OUTPUT_DIR", dash_dir)

    st_sym, _, body_sym = _http_call("GET", "/dashboards/link_externo.html")
    assert st_sym == 404
    assert b"fora" not in body_sym

    st_ok, headers_ok, body_ok = _http_call("GET", "/dashboards/20261118_soja_destinos.html")
    assert st_ok == 200
    assert "text/html" in headers_ok.get("content-type", "")
    assert "Painel OK" in body_ok.decode("utf-8")


def test_r7_api_chat_validates_session_id_and_preserves_legacy_api_ask(monkeypatch, tmp_path):
    mgr = SessionManager(result_store=ResultStore(base_dir=tmp_path / "sessions"))
    monkeypatch.setattr(web_mod, "SESSION_MANAGER", mgr)

    monkeypatch.setattr(
        chat_mod,
        "agent_ask",
        lambda q, **kw: AgentAnswer(question=q, text="Resposta simulada [D1]."),
    )
    # /api/ask importa o agente na hora do uso (para o servidor subir sem DuckDB): troca-se no módulo de origem.
    monkeypatch.setattr(
        "src.agent.ask",
        lambda q, **kw: AgentAnswer(question=q, text="Resposta legada /api/ask."),
    )

    # session_id inválido -> 400
    for bad_sid in ("curto", "../invalido", "", "a" * 70):
        st, _, _ = _http_call("POST", "/api/chat", {"session_id": bad_sid, "message": "oi"})
        assert st == 400

    # /api/chat válido -> 200 com todos os campos exigidos em R7
    st_chat, _, raw_chat = _http_call(
        "POST",
        "/api/chat",
        {"session_id": "sessao_web_12345", "message": "qual o maior município produtor de soja em 2022?"},
    )
    assert st_chat == 200
    data = json.loads(raw_chat.decode("utf-8"))
    for required_key in (
        "answer", "intent", "session_id", "dashboards",
        "tool_calls", "sources", "warnings", "seconds", "trace_id",
    ):
        assert required_key in data
    assert data["session_id"] == "sessao_web_12345"
    assert data["intent"] == "question"
    assert "Resposta simulada" in data["answer"]

    # POST /api/ask continua funcionando exatamente como antes
    # O agente é simulado; a checagem de "há PostgreSQL carregado?" também precisa ser.
    monkeypatch.setattr(web_mod, "_analytics_available", lambda: True)
    st_ask, _, raw_ask = _http_call(
        "POST",
        "/api/ask",
        {"question": "qual o maior município produtor de soja em 2022?", "mode": "agent"},
    )
    assert st_ask == 200
    ask_data = json.loads(raw_ask.decode("utf-8"))
    assert ask_data["answer"] == "Resposta legada /api/ask."


def test_backend_serves_only_api_not_site_pages():
    # O site (landing, metodologia, globo) é servido pelo frontend; o backend só responde a API.
    for path in ("/chat", "/studio", "/explorar", "/metodologia", "/mapa", "/globo/", "/css/landing.css", "/js/globe.js"):
        st, _headers, _body = _http_call("GET", path)
        assert st == 404, path
    st, headers, body = _http_call("GET", "/")
    assert st == 200
    assert "application/json" in headers.get("content-type", "")
    assert json.loads(body)["docs"] == "/docs"


def test_ask_serves_slaughter_ranking_without_provider_key(monkeypatch):
    monkeypatch.setattr(web_mod, "OPENROUTER_API_KEY", "")
    monkeypatch.setattr("src.slaughter_ranking._read_ranking", lambda year, limit: [
        {"ano": year, "uf": "GO", "estado": "Goiás", "carcacas_kg": 43000, "ufs_com_dados": 1},
    ])
    status, _, body = _http_call("POST", "/api/ask", {
        "mode": "agro", "question": "Ranking de abate bovino em 2025",
    })
    payload = json.loads(body)
    assert status == 200
    assert payload["map_spec"]["state_ranking"]["evidence_label"] == "D1"
    assert payload["tables"][0]["rows"][0]["carcacas_t"] == 43
    assert "43 t" in payload["answer"]
    assert payload["llm_calls"] == 0


def test_recent_fires_api_validates_scope_and_serves_live_data(monkeypatch):
    calls = []
    from src import recent_fires
    read = recent_fires.get_recent_fires

    def get_fires(hours, uf, code):
        if hours not in recent_fires.WINDOWS:
            return read(hours, uf, code)
        calls.append((hours, uf, code))
        return {"hours": hours, "uf": uf, "code": code, "points": []}

    monkeypatch.setattr(recent_fires, "get_recent_fires", get_fires)
    status, _, body = _http_call("GET", "/api/agro/focos-recentes?hours=1&uf=mt&code=5103403")
    assert status == 200
    assert json.loads(body)["points"] == []
    assert calls == [(1, "MT", "5103403")]
    status, _, _ = _http_call("GET", "/api/agro/focos-recentes?hours=25")
    assert status == 400


def test_resolve_dashboard_path_respects_ambiance_output_dir(monkeypatch, tmp_path):
    iso_dir = (tmp_path / "iso_out").resolve()
    dash_dir = iso_dir / "dashboards"
    dash_dir.mkdir(parents=True)
    html_file = dash_dir / "20261209_teste.html"
    html_file.write_text("<html><body>OK</body></html>", encoding="utf-8")

    monkeypatch.setenv("AMBIANCE_OUTPUT_DIR", str(iso_dir))
    resolved = web_mod.resolve_dashboard_path("/dashboards/20261209_teste.html")
    assert resolved == html_file


def test_ask_replay_enriches_recorded_ranking_with_dashboard_chart(monkeypatch):
    monkeypatch.setenv("ASK_REPLAY", "only")
    monkeypatch.setattr(web_mod, "OPENROUTER_API_KEY", "")
    status, _, body = _http_call(
        "POST",
        "/api/ask",
        {"question": "Quais os 10 municípios com maior rebanho bovino em 2023?", "mode": "agro"},
    )
    assert status == 200
    payload = json.loads(body)
    assert len(payload["tables"]) >= 1
    assert len(payload["tables"][0]["rows"]) == 10
    widgets = (payload.get("dashboard") or {}).get("widgets") or []
    assert any(w.get("kind") == "bar" and w.get("x") == "municipio" for w in widgets)


def test_ask_agro_extracts_markdown_table_when_tables_empty(monkeypatch):
    from src import agro_chat

    usage = SimpleNamespace(input_tokens=10, output_tokens=5)
    resp = SimpleNamespace(
        content=[SimpleNamespace(
            type="text",
            text=(
                "Resumo:\n\n"
                "| Município | UF | Area (ha) |\n"
                "|---|---|---|\n"
                "| Sorriso | MT | 553.000 |\n"
                "| Sapezal | MT | 380.000 |\n"
            ),
        )],
        usage=usage,
        stop_reason="end_turn",
    )
    client = SimpleNamespace(messages=SimpleNamespace(create=lambda **kw: resp))
    client.with_options = lambda **_kw: client
    monkeypatch.setattr("src.rag.get_client", lambda: client)

    result = agro_chat.ask_agro("Compare Sorriso e Sapezal")
    assert len(result["tables"]) == 1
    assert result["tables"][0]["rows"][0]["Area (ha)"] == 553000
    assert any(w["kind"] == "bar" for w in result["dashboard"]["widgets"])
