from datetime import datetime, timedelta, timezone

import pytest

from src import recent_fires as fires


DAILY = "lat,lon,satelite,data_hora_gmt,pais_id,estado_id,municipio_id,municipio\n"
LIVE = "lat,lon,satelite,data\n"


def test_collect_combines_utc_days_and_deduplicates_recent_detections(monkeypatch):
    now = datetime(2025, 4, 5, 0, 15, tzinfo=timezone.utc)
    catalog = '<a href="focos_10min_20250405_0010.csv">arquivo</a>'
    daily_today = DAILY + "-15.5000,-56.1000,GOES-19,2025-04-05 00:02:00,33,51,5103403,Cuiabá\n"
    daily_previous = DAILY + "-15.4000,-56.0000,GOES-19,2025-04-04 23:50:00,33,51,5103403,Cuiabá\n"
    live = LIVE + (
        "-15.500000,-56.100000,GOES-19,2025-04-05 00:02:00\n"
        "-15.7000,-56.1000,NOAA-21,2025-04-05 00:08:00\n"
        "1.0000,-68.0000,GOES-19,2025-04-05 00:08:00\n"
    )
    files = {
        fires.NEAR_REALTIME: catalog,
        fires.DAILY + "focos_diario_br_20250405.csv": daily_today,
        fires.DAILY + "focos_diario_br_20250404.csv": daily_previous,
        fires.NEAR_REALTIME + "focos_10min_20250405_0010.csv": live,
    }
    monkeypatch.setattr(fires, "_download", lambda url, **_kw: files[url])
    monkeypatch.setattr(fires, "_live_file", lambda name: fires._observations(files[fires.NEAR_REALTIME + name], daily=False))
    monkeypatch.setattr(fires, "_municipality_at", lambda lon, lat: "5103403" if lat < 0 else None)
    result = fires._collect(now)
    assert result["published_at"] == now - timedelta(minutes=5)
    assert result["partial"] is False
    assert [r["satellite"] for r in result["points"]] == ["NOAA-21", "GOES-19", "GOES-19"]
    assert result["points"][1]["municipality"] == "Cuiabá"
    assert {r["code"] for r in result["points"]} == {"5103403"}
    assert {r["uf"] for r in result["points"]} == {"MT"}


def test_geographic_and_time_filters_are_applied_to_the_same_cached_snapshot(monkeypatch):
    monkeypatch.setattr(fires, "_snapshot", None)
    monkeypatch.setattr(fires, "_checked_at", float("-inf"))
    calls = []

    def collect(now):
        calls.append(now)
        points = [
            {"detected_at": now - timedelta(minutes=15), "uf": "SP", "code": "3550308"},
            {"detected_at": now - timedelta(minutes=30), "uf": "MT", "code": "5103403"},
            {"detected_at": now - timedelta(hours=2), "uf": "MT", "code": "5103403"},
        ]
        return {"points": points, "published_at": now, "fetched_at": now, "partial": False, "fallback": False}

    monkeypatch.setattr(fires, "_collect", collect)
    assert fires.get_recent_fires(1, "MT", "5103403")["total"] == 1
    assert fires.get_recent_fires(6, "MT", "5103403")["total"] == 2
    assert fires.get_recent_fires(24)["total"] == 3
    assert len(calls) == 1
    with pytest.raises(ValueError, match="janela"):
        fires.get_recent_fires(4)


def test_source_outage_preserves_cached_points_with_visible_stale_status(monkeypatch):
    now = datetime.now(timezone.utc)
    monkeypatch.setattr(fires, "_checked_at", float("-inf"))
    monkeypatch.setattr(fires, "_snapshot", {
        "points": [{"detected_at": now, "uf": "MT", "code": "5103403"}],
        "published_at": now, "fetched_at": now, "partial": False, "fallback": False,
    })

    def fail(_now):
        raise OSError("INPE indisponível")

    monkeypatch.setattr(fires, "_collect", fail)
    result = fires.get_recent_fires()
    assert result["total"] == 1
    assert result["stale"] is True
