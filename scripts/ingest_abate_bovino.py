"""Importa um extrato da tabela SIDRA 1092 em um PostgreSQL local explícito."""
from __future__ import annotations

import argparse
import csv
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict

ROOT = Path(__file__).resolve().parents[1]
UF_SIGLAS = dict(zip(
    "11 12 13 14 15 16 17 21 22 23 24 25 26 27 28 29 31 32 33 35 41 42 43 50 51 52 53".split(),
    "RO AC AM RR PA AP TO MA PI CE RN PB PE AL SE BA MG ES RJ SP PR SC RS MS MT GO DF".split(),
    strict=True,
))


def read_rows(path):
    rows = []
    keys = set()
    with path.open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source):
            code = row["uf_ibge"]
            period = row["trimestre_sidra"]
            if code not in UF_SIGLAS or len(period) != 6 or not period.isascii() or not period.isdigit():
                raise ValueError("Código de UF ou trimestre SIDRA inválido.")
            year, quarter = int(period[:4]), int(period[4:])
            key = code, year, quarter
            if quarter not in (1, 2, 3, 4) or key in keys:
                raise ValueError(f"Trimestre inválido ou duplicado para UF {code}: {period}")
            keys.add(key)
            values = [row[column].strip() for column in ("carcacas_kg", "animais_abatidos")]
            if any(value not in ("", "X") and not value.isdecimal() for value in values):
                raise ValueError(f"Valor de abate inválido para UF {code}: {period}")
            rows.append((code, UF_SIGLAS[code], row["uf_nome"].strip(), year, quarter,
                         *(int(value) if value.isdecimal() else None for value in values)))
    if not rows:
        raise ValueError("O CSV não contém registros.")
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("--dsn", required=True, help="Conexão explícita com o PostgreSQL local de teste.")
    args = parser.parse_args()
    params = conninfo_to_dict(args.dsn)
    host = params.get("host", "")
    if (not params.get("dbname") or not (host in {"localhost", "127.0.0.1", "::1"} or host.startswith("/"))
            or params.get("hostaddr") or params.get("service")):
        parser.error("Informe host local (loopback ou socket) e dbname explicitamente no DSN.")
    rows = read_rows(args.csv)
    migration = (ROOT / "sql" / "migrations" / "001_abate_bovino.sql").read_text()
    with psycopg.connect(**params, hostaddr="") as conn, conn.cursor() as cur:
        cur.execute(migration)
        cur.executemany("""
            INSERT INTO agro.fato_ibge_abate_bovino_uf_trimestre
                (uf_ibge, uf, uf_nome, ano, trimestre, carcacas_kg, animais_abatidos)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (uf_ibge, ano, trimestre) DO UPDATE SET
                uf = EXCLUDED.uf, uf_nome = EXCLUDED.uf_nome,
                carcacas_kg = EXCLUDED.carcacas_kg, animais_abatidos = EXCLUDED.animais_abatidos
        """, rows)
    print(f"{len(rows)} registros de abate importados.")


if __name__ == "__main__":
    main()
