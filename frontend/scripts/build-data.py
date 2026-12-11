#!/usr/bin/env python3
"""Build bundled municipal geospatial + MapBiomas Col. 11 snapshot data for Ambiance front v2."""

from __future__ import annotations

import csv
import gzip
import json
import shutil
from collections import defaultdict
from pathlib import Path

# Caminhos relativos ao repositório (frontend/scripts -> raiz).
REPO = Path(__file__).resolve().parents[2]
# Mesma pasta irmã do repositório usada pelos scripts do backend (backend/scripts/ingest_agro_postgres.py).
CSV_PATH = REPO.parent / "dados_processados" / "mapbiomas_cobertura_municipios.csv.gz"
GEO_PATH = REPO / "data" / "raw" / "onda2" / "ibge_malha_municipios_br.geojson"
UFS_PATH = REPO / "data" / "geo" / "ufs.geojson"
OUT_DIR = Path(__file__).resolve().parent.parent / "src" / "data"

TARGET_CODES = [
    "5107925",  # Sorriso (MT)
    "5105259",  # Lucas do Rio Verde (MT)
    "5106224",  # Nova Mutum (MT)
    "5107875",  # Sapezal (MT)
    "5107909",  # Sinop (MT)
    "5107065",  # Querência (MT)
    "2919553",  # Luís Eduardo Magalhães (BA)
    "2928901",  # São Desidério (BA)
    "5218805",  # Rio Verde (GO)
    "2101400",  # Balsas (MA)
    "1507300",  # São Félix do Xingu (PA)
    "1500602",  # Altamira (PA)
]

UF_MAP = {
    "Mato Grosso": "MT",
    "Bahia": "BA",
    "Goiás": "GO",
    "Maranhão": "MA",
    "Pará": "PA",
}

CLASS_LABELS_PT = {
    "39": ("Soja", "#d97706"),
    "3": ("Formação Florestal", "#166534"),
    "6": ("Floresta Alagável", "#0d9488"),
    "4": ("Formação Savânica", "#65a30d"),
    "15": ("Pastagem", "#eab308"),
    "21": ("Mosaico de Usos", "#f59e0b"),
    "41": ("Outras Lavouras Temporárias", "#ea580c"),
    "33": ("Rio, Lago e Oceano", "#0284c7"),
    "11": ("Campo Alagado e Área Pantanosa", "#0f766e"),
    "24": ("Área Urbanizada", "#dc2626"),
    "12": ("Formação Campestre", "#84cc16"),
    "9": ("Silvicultura", "#4d7c0f"),
    "25": ("Outras Áreas não Vegetadas", "#9ca3af"),
    "30": ("Mineração", "#6b7280"),
    "20": ("Cana-de-açúcar", "#ca8a04"),
    "46": ("Café", "#78350f"),
    "62": ("Algodão", "#fef08a"),
    "40": ("Arroz", "#fde047"),
}


def round_coords(coords):
    if isinstance(coords[0], (int, float)):
        return [round(coords[0], 4), round(coords[1], 4)]
    return [round_coords(c) for c in coords]


def iter_points(coords):
    if isinstance(coords[0], (int, float)):
        yield coords
    else:
        for item in coords:
            yield from iter_points(item)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    target_set = set(TARGET_CODES)

    # 1. Load IBGE municipal polygons
    with GEO_PATH.open("r", encoding="utf-8") as f:
        ibge_raw = json.load(f)

    geom_by_code = {}
    for feat in ibge_raw["features"]:
        code = str(feat.get("properties", {}).get("codarea") or "")
        if code in target_set:
            geom = dict(feat["geometry"])
            geom["coordinates"] = round_coords(geom["coordinates"])
            pts = list(iter_points(geom["coordinates"]))
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            bbox = [min(xs), min(ys), max(xs), max(ys)]
            centroid = [round((bbox[0] + bbox[2]) / 2, 4), round((bbox[1] + bbox[3]) / 2, 4)]
            geom_by_code[code] = {
                "geometry": geom,
                "bbox": bbox,
                "centroid": centroid,
            }

    # 2. Aggregate MapBiomas Col. 11 snapshot
    meta: dict[str, dict] = {}
    biomes_by_code: dict[str, set[str]] = defaultdict(set)
    soy_by_year: dict[str, dict[int, float]] = defaultdict(lambda: defaultdict(float))
    soy_by_biome: dict[str, dict[int, dict[str, float]]] = defaultdict(lambda: defaultdict(lambda: defaultdict(float)))
    landuse_2025: dict[str, dict[str, dict]] = defaultdict(dict)

    with gzip.open(CSV_PATH, "rt", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            code = row["codigo_municipio_ibge"]
            if code not in target_set:
                continue
            yr = int(row["ano"])
            area = float(row["area_ha"])
            biome = row["bioma"]
            biomes_by_code[code].add(biome)
            if code not in meta:
                uf_name = row["estado"]
                meta[code] = {
                    "code": code,
                    "name": row["municipio"],
                    "ufName": uf_name,
                    "uf": UF_MAP.get(uf_name, uf_name[:2].upper()),
                }

            cid = row["classe_id"]
            if cid == "39" and 2000 <= yr <= 2025:
                soy_by_year[code][yr] += area
                soy_by_biome[code][yr][biome] += area

            if yr == 2025:
                label_pt, color = CLASS_LABELS_PT.get(
                    cid,
                    (row["classe_nivel_4"] or row["classe_nivel_3"] or row["classe_nivel_2"] or f"Classe {cid}", "#64748b"),
                )
                entry = landuse_2025[code].setdefault(
                    cid,
                    {"classId": cid, "label": label_pt, "color": color, "areaHa": 0.0},
                )
                entry["areaHa"] += area

    territories = []
    for code in TARGET_CODES:
        if code not in geom_by_code or code not in meta:
            raise RuntimeError(f"Missing geometry or data for {code}")
        series = []
        for yr in range(2000, 2026):
            val = soy_by_year[code].get(yr)
            by_b = {k: round(v, 1) for k, v in sorted(soy_by_biome[code][yr].items())} if yr in soy_by_biome[code] else None
            series.append({
                "year": yr,
                "value": round(val, 1) if val is not None else None,
                "byBiome": by_b,
            })

        lu_items = sorted(landuse_2025[code].values(), key=lambda x: -x["areaHa"])[:8]
        for item in lu_items:
            item["areaHa"] = round(item["areaHa"], 1)

        territories.append({
            "code": code,
            "name": meta[code]["name"],
            "uf": meta[code]["uf"],
            "ufName": meta[code]["ufName"],
            "biomes": sorted(biomes_by_code[code]),
            "centroid": geom_by_code[code]["centroid"],
            "bbox": geom_by_code[code]["bbox"],
            "geometry": geom_by_code[code]["geometry"],
            "soySeries": series,
            "landUseLatest": lu_items,
            "source": "MapBiomas Coleção 11 (snapshot local)",
            "isDemo": False,
        })

    out_territories = OUT_DIR / "territories.json"
    with out_territories.open("w", encoding="utf-8") as f:
        json.dump(territories, f, ensure_ascii=False, separators=(",", ":"))

    shutil.copyfile(UFS_PATH, OUT_DIR / "ufs.json")
    print(f"Wrote {len(territories)} territories to {out_territories} ({out_territories.stat().st_size / 1024:.1f} KB)")
    sorriso = next(t for t in territories if t["code"] == "5107925")
    print("Sorriso 2000:", sorriso["soySeries"][0], "2025:", sorriso["soySeries"][-1])


if __name__ == "__main__":
    main()
