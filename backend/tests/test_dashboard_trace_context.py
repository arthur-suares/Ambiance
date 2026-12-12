"""Painel gerado na fila do servidor herda o trace do pedido (Monitor IA mostra cada painel separado)."""
import src.web as web
from src.llm_tracker import TRACE_ID


def test_job_do_painel_herda_o_trace_do_pedido(monkeypatch):
    seen = {}

    def fake_generate(question, chat_context=None, **kw):
        seen["trace"] = TRACE_ID.get()
        class R: output_path = None
        return R()

    monkeypatch.setattr("src.dashboard.orchestrator.generate_dashboard", fake_generate)
    web._DASH_JOBS.clear()
    token = TRACE_ID.set("trace-de-teste")
    try:
        web._dashboard_job("pergunta x", None).result(timeout=10)
    finally:
        TRACE_ID.reset(token)
    assert seen["trace"] == "trace-de-teste"
