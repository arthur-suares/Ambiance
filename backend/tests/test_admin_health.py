"""Alertas e drift de qualidade da área administrativa."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json

from src.admin_health import quality_drift, usage_alerts

NOW = datetime(2026, 12, 11, 12, 0, tzinfo=timezone.utc)


def _record(**extra):
    return {"dt": NOW, "seconds": 5.0, "cost_usd": 0.01, "quality": "normal", "no_ai": False, **extra}


def _status(alerts):
    return {a["key"]: a["status"] for a in alerts}


def test_tudo_normal():
    alerts = usage_alerts([_record() for _ in range(10)], now=NOW, balance_usd=5.0)
    assert set(_status(alerts).values()) == {"ok"}


def test_erro_lentidao_custo_e_saldo_disparam():
    records = [_record(quality="error", seconds=60.0, cost_usd=0.5) for _ in range(5)]
    assert set(_status(usage_alerts(records, now=NOW, balance_usd=0.2)).values()) == {"alert"}


def test_poucas_perguntas_nao_geram_porcentagem():
    status = _status(usage_alerts([_record(quality="error")], now=NOW))
    assert status["errors"] == status["latency"] == status["balance"] == "no_data"


def test_registros_antigos_e_cache_ficam_de_fora():
    old = [_record(dt=NOW - timedelta(days=30), quality="error") for _ in range(10)]
    cached = [_record(no_ai=True, quality="error") for _ in range(10)]
    assert _status(usage_alerts(old + cached, now=NOW))["errors"] == "no_data"


def _run(base, name, date, hit, agent="a"):
    folder = base / f"rodada_20_perguntas_{name}"
    folder.mkdir()
    (folder / "config.json").write_text(json.dumps({"data": date}), encoding="utf-8")
    (folder / "relatorio.md").write_text(
        f"agente: `{agent}` · juiz: `j`\n"
        f"| Hit@5 | {hit} | 16 |\n| Faithfulness | 0,89 | 20 |\n| Acerto de valores | 1,00 | 18 |\n",
        encoding="utf-8",
    )


def test_queda_de_nota_gera_alerta_comparando_o_mesmo_modelo(tmp_path):
    _run(tmp_path, "v1", "2026-11-01", "1,00")
    _run(tmp_path, "outro", "2026-11-02", "0,10", agent="b")
    _run(tmp_path, "v2", "2026-11-03", "0,80")
    result = quality_drift(tmp_path)
    assert result["status"] == "alert"
    assert result["previous"]["name"].endswith("v1")
    assert [m["key"] for m in result["metrics"] if m["dropped"]] == ["hit5"]


def test_queda_pequena_nao_alerta(tmp_path):
    _run(tmp_path, "v1", "2026-11-01", "1,00")
    _run(tmp_path, "v2", "2026-11-03", "0,95")
    assert quality_drift(tmp_path)["status"] == "ok"


def test_sem_avaliacao_anterior(tmp_path):
    _run(tmp_path, "v1", "2026-11-01", "1,00")
    assert quality_drift(tmp_path)["status"] == "no_data"
