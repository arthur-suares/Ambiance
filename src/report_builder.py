"""Construtor determinístico de relatórios Markdown com tabelas e gráficos embutidos."""

from __future__ import annotations

from datetime import date
import json
from typing import Any

_METRIC_META: dict[str, tuple[str, str, str]] = {
    "mapbiomas_desmatamento_ha": ("Desmatamento anual (MapBiomas)", "Desmatamento", "ha"),
    "mapbiomas_floresta_ha": ("Floresta (MapBiomas)", "Floresta", "ha"),
    "mapbiomas_pastagem_ha": ("Pastagem (MapBiomas)", "Pastagem", "ha"),
    "mapbiomas_soja_ha": ("Área de soja (MapBiomas)", "Soja (ha)", "ha"),
    "mapbiomas_agropecuaria_ha": ("Agropecuária (MapBiomas)", "Agropecuária", "ha"),
    "ibge_soja_producao_t": ("Produção de soja (IBGE PAM)", "Soja (t)", "t"),
    "ibge_bovinos_rebanho_cab": ("Rebanho bovino (IBGE PPM)", "Rebanho", "cabeças"),
    "seeg_emissao_mut_tco2e": ("Emissões Mudança de Uso da Terra (SEEG)", "Emissões MUT", "tCO2e"),
    "seeg_emissao_agro_tco2e": ("Emissões Agropecuária (SEEG)", "Emissões Agro", "tCO2e"),
    "inpe_deter_area_km2": ("Alertas por satélite (INPE DETER)", "Alertas INPE", "km²"),
    "trase_soja_volume_t": ("Soja rastreada (Trase)", "Trase Soja", "t"),
    "trase_bovinos_volume_t": ("Bovinos rastreados (Trase)", "Trase Bovinos", "t"),
}


def _fmt_pt(value: Any, unit: str = "") -> str:
    if value is None:
        return "—"
    try:
        num = float(value)
    except (TypeError, ValueError):
        return str(value)
    if abs(num) >= 100:
        formatted = f"{round(num):,}".replace(",", ".")
    else:
        formatted = f"{num:,.2f}".rstrip("0").rstrip(".").translate(str.maketrans(",.", ".,"))
    return f"{formatted} {unit}".strip() if unit else formatted


def build_markdown_report(
    summary: dict[str, Any],
    focus_metric: str = "mapbiomas_desmatamento_ha",
    title: str | None = None,
    executive_notes: str = "",
) -> str:
    """Gera um relatório Markdown editável (tabelas GFM + gráficos ```chart) a partir de get_territories_summary."""
    metric = focus_metric if focus_metric in _METRIC_META else "mapbiomas_desmatamento_ha"
    label, short_label, unit = _METRIC_META[metric]
    scope = summary.get("scope_label") or "Territórios selecionados"
    start_year = summary.get("start_year", 2015)
    end_year = summary.get("end_year", 2025)
    items: list[dict[str, Any]] = summary.get("items") or []
    series: list[dict[str, Any]] = summary.get("series") or []
    deter_recent: list[dict[str, Any]] = summary.get("deter_recent") or []
    today = date.today().strftime("%d/%m/%Y")

    heading = (title or f"Relatório Territorial · {scope}").strip()
    lines: list[str] = [
        f"# {heading}",
        "",
        f"> Gerado em {today} · Recorte temporal: **{start_year}–{end_year}** · Indicador em foco: **{label}**",
        "",
    ]

    observed = [
        it for it in items
        if (it.get("metrics") or {}).get(metric) is not None
    ]
    total_val = sum(float(it["metrics"][metric]) for it in observed)
    top_item = max(observed, key=lambda it: float(it["metrics"][metric]), default=None)

    lines.extend(["## Resumo Executivo", ""])
    lines.append(f"- **Territórios analisados ({len(items)}):** {scope}")
    lines.append(
        f"- **Total acumulado ({short_label}):** "
        + (_fmt_pt(total_val, unit) if observed else "Sem observações no recorte")
    )
    if top_item:
        yr = (top_item.get("metric_years") or {}).get(metric)
        lines.append(
            f"- **Maior destaque:** {top_item['name']} ({top_item['uf']}) com "
            f"{_fmt_pt(top_item['metrics'][metric], unit)}" + (f" em {yr}" if yr else "")
        )
    if deter_recent:
        latest = deter_recent[0]
        lines.append(
            f"- **Alertas por satélite mais recentes ({latest['ano']}):** "
            f"{_fmt_pt(latest['alertas'])} registros ({_fmt_pt(latest['area_km2'], 'km²')})"
        )
    if executive_notes and executive_notes.strip():
        lines.extend(["", executive_notes.strip()])
    lines.append("")

    if items:
        lines.extend([
            "## Comparativo por Território",
            "",
            "| Território | Tipo | Bioma | Desmatamento (ha) | Floresta (ha) | Soja IBGE (t) | Rebanho (cab.) | Emissões MUT (tCO2e) |",
            "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |",
        ])
        for it in items:
            m = it.get("metrics") or {}
            kind_lbl = "Estado" if it.get("kind") == "state" else "Município"
            lines.append(
                f"| {it['name']} ({it['uf']}) | {kind_lbl} | {it.get('bioma') or '—'} | "
                f"{_fmt_pt(m.get('mapbiomas_desmatamento_ha'))} | "
                f"{_fmt_pt(m.get('mapbiomas_floresta_ha'))} | "
                f"{_fmt_pt(m.get('ibge_soja_producao_t'))} | "
                f"{_fmt_pt(m.get('ibge_bovinos_rebanho_cab'))} | "
                f"{_fmt_pt(m.get('seeg_emissao_mut_tco2e'))} |"
            )
        lines.append("")

    series_pts = [pt for pt in series if pt.get(metric) is not None]
    if len(observed) >= 2 or len(series_pts) >= 2:
        lines.extend(["## Gráficos do Recorte", ""])

    if len(observed) >= 2:
        ranked = sorted(observed, key=lambda it: float(it["metrics"][metric]), reverse=True)[:12]
        bar_spec = {
            "title": f"{short_label} por território (observação mais recente)",
            "chart_type": "bar",
            "unit": unit,
            "labels": [f"{it['name']} ({it['uf']})" for it in ranked],
            "values": [float(it["metrics"][metric]) for it in ranked],
        }
        lines.extend(["```chart", json.dumps(bar_spec, ensure_ascii=False, indent=2), "```", ""])

    if len(series_pts) >= 2:
        line_spec = {
            "title": f"Evolução anual · {short_label} ({series_pts[0]['ano']}–{series_pts[-1]['ano']})",
            "chart_type": "line",
            "unit": unit,
            "labels": [str(pt["ano"]) for pt in series_pts],
            "values": [float(pt[metric]) for pt in series_pts],
        }
        lines.extend(["```chart", json.dumps(line_spec, ensure_ascii=False, indent=2), "```", ""])

    if series:
        lines.extend([
            "## Série Histórica Anual (Consolidado do Recorte)",
            "",
            "| Ano | Desmatamento (ha) | Floresta (ha) | Soja (t) | Rebanho (cab.) | Alertas INPE (km²) | Emissões MUT (tCO2e) |",
            "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
        ])
        for pt in series:
            lines.append(
                f"| {pt['ano']} | {_fmt_pt(pt.get('mapbiomas_desmatamento_ha'))} | "
                f"{_fmt_pt(pt.get('mapbiomas_floresta_ha'))} | "
                f"{_fmt_pt(pt.get('ibge_soja_producao_t'))} | "
                f"{_fmt_pt(pt.get('ibge_bovinos_rebanho_cab'))} | "
                f"{_fmt_pt(pt.get('inpe_deter_area_km2'))} | "
                f"{_fmt_pt(pt.get('seeg_emissao_mut_tco2e'))} |"
            )
        lines.append("")

    lines.extend([
        "## Notas Metodológicas e Fontes",
        "",
        "- **MapBiomas Coleção 11:** supressão anual de vegetação nativa e cobertura do solo (não distingue legalidade sem cruzar CAR/ASV).",
        "- **IBGE PAM / PPM:** estatísticas municipais anuais de produção de soja e efetivo do rebanho bovino.",
        "- **INPE TerraBrasilis DETER:** alertas de desmatamento por satélite (monitoramento rápido; taxa oficial anual vem do PRODES).",
        "- **SEEG Coleção 14:** estimativas de emissões de gases de efeito estufa em tCO2e (GWP-AR5).",
        "- **Trase:** volumes rastreados e exposição ao desmatamento em janela móvel de 5 anos (não somar exposição entre anos).",
        "",
    ])
    return "\n".join(lines)
