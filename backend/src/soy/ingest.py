"""Arquivos da soja: inspeção dos CSVs e carga no schema trase do PostgreSQL.

Os fluxos da cadeia da soja já estão em agro.fato_trase_fluxos (view trase.soy_supply_chain);
indicadores territoriais e instalações são carregados por src/trase_load.py, junto com os da
carne bovina. `ingest_soy_datasets` fica como atalho para essa carga (python -m src.cli ingest-soy).
"""

from __future__ import annotations

import hashlib
from pathlib import Path

from src.config import PROJECT_ROOT
from src.soy.catalog import load_manifest
from src.soy.territorial import read_text_table


def _resolve_file_path(source_file: str, data_root: Path | str | None = None) -> Path | None:
    root = Path(data_root) if data_root is not None else PROJECT_ROOT / "data"
    candidates = [
        root / source_file,
        root / "raw" / source_file,
        root / "processed" / source_file,
        root / "processed" / "soy" / source_file,
        PROJECT_ROOT / source_file,
    ]
    for candidate in candidates:
        if candidate.exists():
            return candidate
    return None


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def profile_file(path: Path | str) -> dict:
    """Linhas, colunas e amostra de um CSV/Parquet (tudo lido como texto)."""
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"Arquivo não encontrado: {p}")
    df = read_text_table(p)
    return {
        "path": str(p),
        "row_count": int(len(df)),
        "columns": list(df.columns),
        "dtypes": {c: "VARCHAR" for c in df.columns},
        "sample": df.head(5),
        "sha256": sha256_file(p),
    }


def detect_missing_datasets(manifest: list[dict] | None = None, data_root: Path | str | None = None) -> list[str]:
    records = manifest or load_manifest()
    missing = []
    for dataset in records:
        source = dataset.get("source_file")
        if source and _resolve_file_path(source, data_root) is None:
            missing.append(dataset.get("dataset_name") or source)
    return missing


def ingest_soy_datasets(data_root: Path | str | None = None, verbose: bool = True) -> dict:
    """Recarrega o schema trase (indicadores e instalações da soja e da carne bovina)."""
    from src.database import build_database
    return build_database(verbose=verbose, data_root=data_root)


def get_soy_profile() -> dict:
    """Tabelas e views da soja no schema trase, com linhas e colunas."""
    from src.database import get_profile
    return get_profile("soy_")
