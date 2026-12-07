import { useEffect, useRef, useState, type FormEvent } from "react";
import { BarChart3, Layers, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { fetchTemporal, searchMunicipalitiesApi } from "../../api/ambianceClient";
import { useWorkspace } from "../../state/useWorkspaceStore";
import type { EvolutionConfig, MunicipalitySearchHit, TemporalResponse, WorkspaceWindow } from "../../types";

const DEFAULT_METRIC = "mapbiomas_desmatamento_ha";
const EXTRA_METRICS = [
  ["deter_count", "Quantidade de alertas por satélite (INPE)"],
  ["flows_soja", "Rotas de exportação de soja (Trase)"],
  ["flows_bovinos", "Rotas de exportação de carne bovina (Trase)"],
  ["land_cover", "Uso e cobertura da terra (MapBiomas)"],
] as const;
const LAND_CLASSES = [[3, "Floresta"], [15, "Pastagem"], [39, "Soja"], [24, "Área urbana"], [33, "Água"]] as const;
const SPEEDS = [
  { label: "0.5x", ms: 1600 },
  { label: "1x", ms: 900 },
  { label: "2x", ms: 450 },
] as const;
const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });

export function formatEvolutionPeriod(period: string) {
  return period.length === 7 ? `${period.slice(5)}/${period.slice(0, 4)}` : period;
}

function formatValue(value: number | null, unit: string) {
  return value === null ? "Sem dados" : `${number.format(value)} ${unit}`.trim();
}

function EvolutionChart({
  temporal,
  index,
  onSelectFrame,
}: {
  temporal: TemporalResponse;
  index: number;
  onSelectFrame: (idx: number) => void;
}) {
  const observed = temporal.frames.filter((frame) => frame.value !== null);
  if (!observed.length) return <p className="panel-hint">Não há valores no período para gerar o painel.</p>;
  const max = Math.max(0, ...observed.map((frame) => frame.value ?? 0));
  const min = Math.min(0, ...observed.map((frame) => frame.value ?? 0));
  const x = (i: number) => 8 + (i / Math.max(1, temporal.frames.length - 1)) * 304;
  const y = (value: number) => 108 - ((value - min) / (max - min || 1)) * 100;
  const path = temporal.frames.map((frame, i) => {
    if (frame.value === null) return "";
    const command = i > 0 && temporal.frames[i - 1].value !== null ? "L" : "M";
    return `${command} ${x(i)} ${y(frame.value)}`;
  }).join(" ");
  const hitWidth = Math.max(10, 304 / Math.max(1, temporal.frames.length));

  return (
    <div className="evolution-chart">
      <p className="panel-hint">{observed.length} de {temporal.frames.length} períodos com dados · {temporal.unit} · clique para navegar</p>
      <svg viewBox="0 0 320 116" role="img" aria-label={`Evolução de ${temporal.label} em ${temporal.scope}`}>
        <line x1="8" x2="312" y1={y(0)} y2={y(0)} className="evolution-chart-baseline" />
        <line x1={x(index)} x2={x(index)} y1="8" y2="108" className="evolution-chart-cursor" />
        <path d={path} className="evolution-chart-line" />
        {temporal.frames.map((frame, i) => (
          <g key={frame.period} onClick={() => onSelectFrame(i)}>
            <rect
              x={x(i) - hitWidth / 2}
              y={4}
              width={hitWidth}
              height={108}
              className="evolution-chart-hit"
            >
              <title>{`${formatEvolutionPeriod(frame.period)}: ${formatValue(frame.value, temporal.unit)}`}</title>
            </rect>
            {frame.value !== null && (
              <circle
                cx={x(i)}
                cy={y(frame.value)}
                r={i === index ? 4.5 : 2.3}
                className={i === index ? "is-active" : undefined}
              />
            )}
          </g>
        ))}
      </svg>
      <div className="evolution-chart-axis">
        <span>{formatEvolutionPeriod(temporal.frames[0].period)}</span>
        <span>{formatEvolutionPeriod(temporal.frames.at(-1)!.period)}</span>
      </div>
    </div>
  );
}

export function EvolutionModule({ win }: { win: WorkspaceWindow }) {
  const {
    agroMeta,
    pipelineHealth,
    territorySelection,
    layers,
    setMapbiomasConfig,
    evolution,
    applyEvolution,
    setEvolutionFrame,
    setEvolutionVisible,
    syncEvolutionToDashboard,
  } = useWorkspace();
  const availableYears = agroMeta?.metric_years?.[DEFAULT_METRIC];
  const endYear = availableYears?.length ? Math.max(...availableYears) : 2025;
  const [draft, setDraft] = useState<EvolutionConfig>(() => win.evolutionConfig ?? {
    metric: DEFAULT_METRIC,
    start_year: endYear - 4,
    end_year: endYear,
    frequency: "annual",
    start_month: 1,
    end_month: 12,
    uf: territorySelection?.uf || undefined,
    code: territorySelection && /^\d{7}$/.test(territorySelection.code) ? territorySelection.code : undefined,
    territoryName: territorySelection?.name,
    include_dashboard: false,
    showTable: false,
  });
  const [cityQuery, setCityQuery] = useState(draft.code ? draft.territoryName || draft.code : "");
  const [cityResults, setCityResults] = useState<MunicipalitySearchHit[]>([]);
  const [cityError, setCityError] = useState("");
  const [editing, setEditing] = useState(evolution?.windowId !== win.id);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState<number>(900);
  const requestRef = useRef<AbortController | null>(null);
  const result = evolution?.windowId === win.id ? evolution : null;
  const frame = result?.temporal.frames[result.index];
  const lastIndex = (result?.temporal.frames.length ?? 1) - 1;
  const isPlaying = playing && Boolean(result?.visible);
  const canUseMonths = draft.metric.startsWith("deter_") || draft.metric === "inpe_deter_area_km2";
  const monthly = draft.frequency === "monthly" && canUseMonths;
  const config = win.evolutionConfig;

  useEffect(() => {
    if (!config) return;
    setDraft(config);
    setCityQuery(config.code ? config.territoryName || config.code : "");
    if (result) setEditing(false);
  }, [config, result]);

  useEffect(() => () => requestRef.current?.abort(), []);

  useEffect(() => {
    if (!isPlaying || !result) return;
    const timer = window.setTimeout(() => {
      const next = result.index + 1;
      if (next <= lastIndex) setEvolutionFrame(next);
      if (next >= lastIndex) setPlaying(false);
    }, speedMs);
    return () => window.clearTimeout(timer);
  }, [isPlaying, lastIndex, result, setEvolutionFrame, speedMs]);

  useEffect(() => {
    setCityResults([]);
    setCityError("");
    const query = cityQuery.trim();
    if (draft.code || query.length < 2 || !pipelineHealth.agroPostgres) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      searchMunicipalitiesApi(query, controller.signal, draft.uf)
        .then((results) => {
          if (controller.signal.aborted) return;
          setCityResults(results.slice(0, 6));
          if (!results.length) setCityError("Nenhum município encontrado neste recorte.");
        })
        .catch(() => {
          if (!controller.signal.aborted) setCityError("Busca indisponível. Você pode informar o código IBGE.");
        });
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [cityQuery, draft.code, draft.uf, pipelineHealth.agroPostgres]);

  function changeMetric(metric: string) {
    const years = metric === "deter_count" ? agroMeta?.alert_years : agroMeta?.metric_years?.[metric];
    const last = years?.length ? Math.max(...years) : metric.startsWith("flows_") ? 2022 : endYear;
    const first = years?.length ? Math.max(Math.min(...years), last - 4) : last - 4;
    setDraft((previous) => ({
      ...previous,
      metric,
      start_year: first,
      end_year: last,
      frequency: "annual",
      classes: [],
    }));
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const city = cityQuery.trim();
    const code = draft.code || (/^\d{7}$/.test(city) ? city : undefined);
    if (city && !code) {
      setError("Selecione um município da lista ou informe o código IBGE de sete dígitos.");
      return;
    }
    const periodCount = monthly
      ? (draft.end_year - draft.start_year) * 12 + (draft.end_month ?? 12) - (draft.start_month ?? 1) + 1
      : draft.end_year - draft.start_year + 1;
    const maxPeriods = monthly ? 36 : 41;
    if (periodCount < 1 || periodCount > maxPeriods) {
      setError(`Escolha um intervalo de 1 a ${maxPeriods} ${monthly ? "meses" : "anos"}.`);
      return;
    }

    const nextConfig: EvolutionConfig = { ...draft, code, frequency: monthly ? "monthly" : "annual" };
    const { territoryName: _territoryName, showTable: _showTable, ...query } = nextConfig;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setPlaying(false);
    setError("");
    try {
      const response = await fetchTemporal(query, controller.signal);
      if (controller.signal.aborted) return;
      applyEvolution(win.id, nextConfig, response.temporal, response.dashboard ?? null);
      setDraft(nextConfig);
      setEditing(false);
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : "Não foi possível carregar o recorte temporal.");
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function updateDate(field: "start" | "end", value: string) {
    const [year, month] = value.split("-").map(Number);
    setDraft((previous) => ({
      ...previous,
      [`${field}_year`]: year || 0,
      ...(month ? { [`${field}_month`]: month } : {}),
    }));
  }

  function moveTo(index: number) {
    setPlaying(false);
    setEvolutionFrame(index);
  }

  return (
    <div className="evolution-module">
      {editing ? (
        <form className="evolution-form" onSubmit={(event) => void generate(event)}>
          <label>
            Indicador
            <select value={draft.metric} onChange={(event) => changeMetric(event.target.value)}>
              {!agroMeta?.metrics[DEFAULT_METRIC] && <option value={DEFAULT_METRIC}>Desmatamento anual (MapBiomas)</option>}
              {Object.entries(agroMeta?.metrics ?? {}).map(([key, metric]) => <option key={key} value={key}>{metric.label}</option>)}
              {EXTRA_METRICS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <div className="evolution-field-pair">
            <label>
              Estado
              <select value={draft.uf ?? ""} onChange={(event) => {
                setDraft((previous) => ({ ...previous, uf: event.target.value || undefined, code: undefined, territoryName: undefined }));
                setCityQuery("");
              }}>
                <option value="">Todo o Brasil</option>
                {agroMeta?.ufs.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
              </select>
            </label>
            <label>
              Bioma
              <select value={draft.bioma ?? ""} onChange={(event) => setDraft((previous) => ({ ...previous, bioma: event.target.value || undefined }))}>
                <option value="">Todos os biomas</option>
                {agroMeta?.biomes.map((biome) => <option key={biome} value={biome}>{biome}</option>)}
              </select>
            </label>
          </div>
          <label>
            Município (opcional)
            <input type="search" value={cityQuery} placeholder="Nome ou código IBGE" onChange={(event) => {
              setCityQuery(event.target.value);
              setDraft((previous) => ({ ...previous, code: undefined, territoryName: undefined }));
            }} />
          </label>
          {cityError && <p role="status" className="panel-hint">{cityError}</p>}
          {cityResults.length > 0 && (
            <ul className="evolution-city-results" aria-label="Municípios encontrados">
              {cityResults.map((city) => (
                <li key={city.code}>
                  <button type="button" onClick={() => {
                    setDraft((previous) => ({ ...previous, code: city.code, uf: city.uf, territoryName: city.municipio }));
                    setCityQuery(`${city.municipio}, ${city.uf}`);
                  }}>{city.municipio} · {city.uf}</button>
                </li>
              ))}
            </ul>
          )}
          {draft.metric === "land_cover" && (
            <label>
              Classe de uso do solo
              <select value={draft.classes?.[0] ?? ""} onChange={(event) => setDraft((previous) => ({
                ...previous, classes: event.target.value === "" ? [] : [Number(event.target.value)],
              }))}>
                <option value="">Todas as classes</option>
                {LAND_CLASSES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
          )}
          {canUseMonths && (
            <label>
              Frequência
              <select value={draft.frequency} onChange={(event) => setDraft((previous) => ({
                ...previous, frequency: event.target.value === "monthly" ? "monthly" : "annual",
              }))}>
                <option value="annual">Anual</option>
                <option value="monthly">Mensal</option>
              </select>
            </label>
          )}
          <div className="evolution-field-pair">
            {(["start", "end"] as const).map((field) => {
              const year = draft[`${field}_year`];
              const month = draft[`${field}_month`] ?? (field === "start" ? 1 : 12);
              return (
                <label key={field}>
                  {field === "start" ? "Início" : "Fim"}
                  <input
                    required
                    type={monthly ? "month" : "number"}
                    min={monthly ? "1985-01" : 1985}
                    max={monthly ? "2100-12" : 2100}
                    value={year ? monthly ? `${year}-${String(month).padStart(2, "0")}` : year : ""}
                    onChange={(event) => updateDate(field, event.target.value)}
                  />
                </label>
              );
            })}
          </div>
          <fieldset className="evolution-outputs">
            <legend>Junto com o mapa</legend>
            <label><input type="checkbox" checked={Boolean(draft.include_dashboard)} onChange={(event) => setDraft((previous) => ({ ...previous, include_dashboard: event.target.checked }))} /> Gerar dashboard</label>
            <label><input type="checkbox" checked={draft.showTable} onChange={(event) => setDraft((previous) => ({ ...previous, showTable: event.target.checked }))} /> Mostrar tabela por período</label>
          </fieldset>
          {error && <p className="panel-status--warn" role="alert">{error}</p>}
          {!pipelineHealth.agroPostgres && <p className="panel-hint">A consulta precisa da conexão com a base do Ambiance.</p>}
          <div className="evolution-actions">
            <button type="submit" className="btn-primary" disabled={loading || !pipelineHealth.agroPostgres}>
              {loading ? "Carregando períodos…" : "Carregar evolução"}
            </button>
            {result && <button type="button" className="btn-ghost" disabled={loading} onClick={() => {
              if (config) {
                setDraft(config);
                setCityQuery(config.code ? config.territoryName || config.code : "");
              }
              setEditing(false);
            }}>Cancelar</button>}
          </div>
        </form>
      ) : result && frame ? (
        <div className="evolution-results">
          <div className="evolution-result-heading">
            <strong>{result.temporal.label}</strong>
            <button type="button" className="btn-ghost btn-sm" onClick={() => { setPlaying(false); setEditing(true); }}>
              Editar recorte
            </button>
          </div>
          <p className="panel-hint">{result.temporal.scope} · {result.temporal.source}</p>
          <div className="evolution-current">
            <span>{formatEvolutionPeriod(frame.period)}</span>
            <strong>{formatValue(frame.value, result.temporal.unit)}</strong>
          </div>
          {frame.coverage_through && <p className="panel-hint">Dados até {frame.coverage_through.split("-").reverse().join("/")}.</p>}
          <div className="evolution-player" role="group" aria-label="Player da evolução">
            <button type="button" className="btn-secondary" aria-label="Período anterior" disabled={result.index === 0} onClick={() => moveTo(result.index - 1)}><SkipBack size={17} aria-hidden="true" /></button>
            <button type="button" className="btn-primary" aria-label={isPlaying ? "Pausar evolução" : "Reproduzir evolução"} disabled={lastIndex === 0} onClick={() => {
              if (isPlaying) setPlaying(false);
              else {
                setEvolutionFrame(result.index === lastIndex ? 0 : result.index);
                setPlaying(true);
              }
            }}>{isPlaying ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}</button>
            <button type="button" className="btn-secondary" aria-label="Próximo período" disabled={result.index === lastIndex} onClick={() => moveTo(result.index + 1)}><SkipForward size={17} aria-hidden="true" /></button>
            <input type="range" min={0} max={lastIndex} value={result.index} disabled={lastIndex === 0} aria-label="Período da evolução" aria-valuetext={formatEvolutionPeriod(frame.period)} onChange={(event) => moveTo(Number(event.target.value))} />
          </div>
          <div className="evolution-player-meta">
            <span>Quadro {result.index + 1} de {result.temporal.frames.length}</span>
            <div className="evolution-speed-group" role="group" aria-label="Velocidade da reprodução">
              {SPEEDS.map((spd) => (
                <button
                  key={spd.label}
                  type="button"
                  className={`evolution-speed-btn ${speedMs === spd.ms ? "is-active" : ""}`}
                  onClick={() => setSpeedMs(spd.ms)}
                  aria-pressed={speedMs === spd.ms}
                >
                  {spd.label}
                </button>
              ))}
            </div>
          </div>
          <div className="evolution-actions">
            <button type="button" className="btn-ghost btn-sm" onClick={() => {
              setPlaying(false);
              setEvolutionVisible(!result.visible);
            }}>{result.visible ? "Ocultar evolução no mapa" : "Mostrar evolução no mapa"}</button>
            {result.temporal.metric === "land_cover" && (
              <button
                type="button"
                className={`btn-ghost btn-sm ${layers.mapbiomasRaster ? "is-toggled" : ""}`}
                onClick={() =>
                  setMapbiomasConfig({
                    enabled: !layers.mapbiomasRaster,
                    year: Number(frame.period) || 2025,
                    mode: "all",
                    classes: result.temporal.classes ?? [],
                  })
                }
              >
                <Layers size={13} aria-hidden="true" />
                <span>{layers.mapbiomasRaster ? "Ocultar uso da terra 30 m" : "Mostrar uso da terra 30 m (MapBiomas)"}</span>
              </button>
            )}
          </div>
          {config?.include_dashboard && (
            <section aria-label="Dashboard da evolução" className="evolution-output">
              <div className="evolution-output-head">
                <h4>Dashboard</h4>
                <button type="button" className="btn-secondary btn-sm" onClick={syncEvolutionToDashboard}>
                  <BarChart3 size={13} aria-hidden="true" />
                  <span>Abrir no Dashboard</span>
                </button>
              </div>
              {result.temporal.facts.length > 0 && (
                <div className="evolution-kpis">
                  {result.temporal.facts.slice(0, 4).map((fact) => (
                    <div key={fact.id} className="evolution-kpi-card">
                      <span>{fact.title} ({formatEvolutionPeriod(fact.period)})</span>
                      <strong>
                        {fact.change_pct !== undefined
                          ? `${fact.change_pct > 0 ? "+" : ""}${number.format(fact.change_pct)}%`
                          : formatValue(fact.value, result.temporal.unit)}
                      </strong>
                    </div>
                  ))}
                </div>
              )}
              {result.dashboard ? (
                <EvolutionChart temporal={result.temporal} index={result.index} onSelectFrame={moveTo} />
              ) : (
                <p className="panel-hint">Não há valores no período para gerar o painel.</p>
              )}
              {(() => {
                const rankingTable = result.dashboard?.tables?.[1];
                if (!rankingTable?.rows?.length) return null;
                const rows = rankingTable.rows.slice(0, 6);
                const maxVal = Math.max(1, ...rows.map((r) => Number(r.valor ?? 0)));
                return (
                  <div className="evolution-ranking-list" aria-label={rankingTable.purpose || "Ranking territorial"}>
                    <p className="panel-hint">{rankingTable.purpose || "Maiores valores territoriais"}</p>
                    {rows.map((row, idx) => {
                      const val = Number(row.valor ?? 0);
                      const pct = Math.max(4, Math.min(100, (val / maxVal) * 100));
                      return (
                        <div key={idx} className="evolution-ranking-row">
                          <div className="evolution-ranking-label">
                            <span>{String(row.territorio ?? "—")}</span>
                            <strong>{formatValue(val, result.temporal.unit)}</strong>
                          </div>
                          <div className="evolution-ranking-bar-track">
                            <div className="evolution-ranking-bar" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </section>
          )}
          {config?.showTable && (
            <section aria-label="Tabela da evolução" className="evolution-output">
              <h4>Tabela por período</h4>
              <div className="dash-table-wrap">
                <table className="dash-table">
                  <thead><tr><th scope="col">Período</th><th scope="col">Valor</th></tr></thead>
                  <tbody>{result.temporal.frames.map((row, index) => (
                    <tr key={row.period} className={index === result.index ? "is-selected" : ""}>
                      <th scope="row"><button type="button" onClick={() => moveTo(index)} aria-current={index === result.index ? "true" : undefined}>{formatEvolutionPeriod(row.period)}</button></th>
                      <td>{formatValue(row.value, result.temporal.unit)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      ) : null}
    </div>
  );
}
