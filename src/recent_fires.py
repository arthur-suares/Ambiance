"""Recent active-fire detections from the public INPE feeds."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import datetime, timedelta, timezone
from functools import lru_cache
import io
import json
import re
from threading import Lock
from time import monotonic
from urllib.request import urlopen

from src.config import PROJECT_ROOT
from src.satellite import HTTPS_CONTEXT

INPE = "https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv"
NEAR_REALTIME = f"{INPE}/10min/"
DAILY = f"{INPE}/diario/Brasil/"
FILE_NAME = re.compile(r'href="(focos_10min_(\d{8}_\d{4})\.csv)"')
WINDOWS = (1, 6, 24)
MAX_POINTS = 15000
_CACHE_TTL = 120
_STALE_TTL = 1800
_lock = Lock()
_snapshot = None
_checked_at = float("-inf")


def _download(url: str, limit: int = 10_000_000) -> str:
    with urlopen(url, timeout=7, context=HTTPS_CONTEXT) as response:
        raw = response.read(limit + 1)
    if len(raw) > limit:
        raise OSError("Arquivo do INPE excedeu o limite de tamanho.")
    return raw.decode("utf-8-sig", errors="replace")


@lru_cache(maxsize=1)
def _state_prefixes() -> dict[str, str]:
    shapes = json.loads((PROJECT_ROOT / "web" / "data" / "ufs.geojson").read_bytes())
    return {str(item["properties"]["codarea"]): item["properties"]["sigla"]
            for item in shapes["features"]}


@lru_cache(maxsize=1)
def _municipal_polygons():
    path = PROJECT_ROOT / "data" / "raw" / "onda2" / "ibge_malha_municipios_br.geojson"
    features = json.loads(path.read_bytes())["features"]
    result = []
    for feature in features:
        code = str(feature["properties"]["codarea"])
        geometry = feature["geometry"]
        polygons = [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"]
        for rings in polygons:
            xs, ys = zip(*rings[0])
            result.append((min(xs), min(ys), max(xs), max(ys), code, rings))
    return result


def _inside_ring(lon, lat, ring):
    inside = False
    left_x, left_y = ring[-1]
    for right_x, right_y in ring:
        if (left_y > lat) != (right_y > lat):
            cross = (right_x - left_x) * (lat - left_y) / (right_y - left_y) + left_x
            if lon < cross:
                inside = not inside
        left_x, left_y = right_x, right_y
    return inside


@lru_cache(maxsize=4096)
def _municipality_at(lon: float, lat: float) -> str | None:
    for west, south, east, north, code, rings in _municipal_polygons():
        if west <= lon <= east and south <= lat <= north and _inside_ring(lon, lat, rings[0]):
            if not any(_inside_ring(lon, lat, hole) for hole in rings[1:]):
                return code
    return None


def _observations(text: str, *, daily: bool) -> list[dict]:
    reader = csv.DictReader(io.StringIO(text))
    date_field = "data_hora_gmt" if daily else "data"
    required = {"lat", "lon", "satelite", date_field}
    if daily:
        required |= {"pais_id", "estado_id", "municipio_id", "municipio"}
    if not required.issubset(reader.fieldnames or ()):
        raise OSError("Cabeçalho do arquivo do INPE inesperado.")
    points = []
    for row in reader:
        if daily and row["pais_id"] != "33":
            continue
        try:
            detected_at = datetime.strptime(row[date_field].strip(), "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
            lon, lat = float(row["lon"]), float(row["lat"])
            satellite = row["satelite"].strip()
        except (AttributeError, TypeError, ValueError):
            continue
        if not (-74 <= lon <= -28 and -34 <= lat <= 6 and satellite):
            continue
        code = (row["municipio_id"] or "").strip() if daily else ""
        state = (row["estado_id"] or "").strip() if daily else ""
        points.append({
            "lon": lon, "lat": lat, "detected_at": detected_at, "satellite": satellite,
            "code": code if re.fullmatch(r"\d{7}", code) else None,
            "uf": _state_prefixes().get(state),
            "municipality": (row["municipio"] or "").strip() or None if daily else None,
        })
    return points


@lru_cache(maxsize=32)
def _live_file(name: str):
    return _observations(_download(NEAR_REALTIME + name), daily=False)


def _point_key(point):
    return point["detected_at"], point["satellite"], round(point["lon"], 4), round(point["lat"], 4)


def _source_points(name: str, daily: bool):
    try:
        if daily:
            return _observations(_download(DAILY + name), daily=True)
        return _live_file(name)
    except (OSError, ValueError):
        return None


def _collect(now: datetime) -> dict:
    today = now.date()
    daily_names = [f"focos_diario_br_{day:%Y%m%d}.csv" for day in (today, today - timedelta(days=1))]
    partial = False
    publication = None
    live_names = []
    try:
        catalog = _download(NEAR_REALTIME, limit=1_000_000)
        available = {
            name: datetime.strptime(stamp, "%Y%m%d_%H%M").replace(tzinfo=timezone.utc)
            for name, stamp in FILE_NAME.findall(catalog)
        }
        available = {name: stamp for name, stamp in available.items() if stamp <= now}
        publication = max(available.values(), default=None)
        live_names = sorted(name for name, stamp in available.items() if stamp > now - timedelta(hours=2))
        partial = not live_names
    except (OSError, ValueError):
        partial = True

    files = [(name, True) for name in daily_names] + [(name, False) for name in live_names]
    with ThreadPoolExecutor(max_workers=5) as pool:
        batches = list(pool.map(lambda source: _source_points(*source), files))
    if all(batch is None for batch in batches):
        raise OSError("O INPE não respondeu com arquivos de focos.")

    partial = partial or any(batch is None for batch in batches)
    first = now - timedelta(hours=24)
    points = {}
    for (_, daily), batch in zip(files, batches, strict=True):
        for point in batch or ():
            if not first <= point["detected_at"] <= now:
                continue
            key = _point_key(point)
            if key in points:
                continue
            if not daily:
                try:
                    code = _municipality_at(point["lon"], point["lat"])
                except OSError:
                    partial = True
                    continue
                if code is None:
                    continue
                point = {**point, "code": code, "uf": _state_prefixes().get(code[:2])}
            points[key] = point
    return {"points": sorted(points.values(), key=lambda item: item["detected_at"], reverse=True),
            "published_at": publication, "fetched_at": now, "partial": partial, "fallback": False}


def get_recent_fires(hours: int = 6, uf: str = "", code: str = "") -> dict:
    if hours not in WINDOWS:
        raise ValueError("Use uma janela de 1, 6 ou 24 horas.")
    if uf and uf not in _state_prefixes().values():
        raise ValueError("UF inválida.")
    if code and (not re.fullmatch(r"\d{7}", code) or code[:2] not in _state_prefixes()):
        raise ValueError("Código IBGE de município inválido.")

    global _snapshot, _checked_at
    now = datetime.now(timezone.utc)
    with _lock:
        if monotonic() - _checked_at >= _CACHE_TTL:
            _checked_at = monotonic()
            try:
                _snapshot = _collect(now)
            except OSError:
                if _snapshot is None:
                    raise
                _snapshot = {**_snapshot, "fallback": True}
        snapshot = _snapshot
    if snapshot is None or (now - snapshot["fetched_at"]).total_seconds() > _STALE_TTL:
        raise OSError("Não há dados recentes do INPE disponíveis.")

    cutoff = now - timedelta(hours=hours)
    selected = [point for point in snapshot["points"] if cutoff <= point["detected_at"] <= now
                and (not uf or point["uf"] == uf) and (not code or point["code"] == code)]
    publication = snapshot["published_at"]
    return {
        "hours": hours, "uf": uf or None, "code": code or None,
        "window_start": cutoff.isoformat(), "window_end": now.isoformat(),
        "published_at": publication.isoformat() if publication else None,
        "fetched_at": snapshot["fetched_at"].isoformat(),
        "latest_detection_at": selected[0]["detected_at"].isoformat() if selected else None,
        "partial": snapshot["partial"],
        "stale": snapshot["fallback"] or publication is None or now - publication > timedelta(minutes=30),
        "total": len(selected),
        "points": [{**point, "detected_at": point["detected_at"].isoformat()}
                   for point in selected[:MAX_POINTS]],
    }
