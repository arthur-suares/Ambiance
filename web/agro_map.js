"use strict";

(() => {
  const $ = id => document.getElementById(id);
  const fmt = new Intl.NumberFormat("pt-BR", {maximumFractionDigits: 1});
  const fmtInt = new Intl.NumberFormat("pt-BR", {maximumFractionDigits: 0});
  const n = (v, dec = 1) => v == null ? "—" : (dec === 0 ? fmtInt.format(v) : fmt.format(v));

  const BRAZIL_3D = {longitude: -53.2, latitude: -14.2, zoom: 3.9, pitch: 48, bearing: -12};
  const BRAZIL_2D = {longitude: -53.2, latitude: -14.2, zoom: 3.7, pitch: 0, bearing: 0};
  const BRAZIL_BOUNDS = [-74, -34, -34, 6];

  const DETER_VIEW_HELP = {
    hex: "Cada hexágono agrupa alertas próximos. Em 3D, a altura indica a quantidade de alertas.",
    points: "Cada ponto é um alerta. Toque ou clique para comparar imagens de antes e depois.",
    "heat-count": "As cores mostram onde há maior concentração de alertas.",
    "heat-area": "As cores mostram onde a soma da área dos alertas é maior.",
  };

  const BASEMAPS = {
    dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
    light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
    terrain: "https://basemaps.cartocdn.com/gl/dark-matter-nolabels-gl-style/style.json",
  };

  const TERRARIUM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
  const SATELLITE_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
  const ELEVATION_DECODER = {rScaler: 256, gScaler: 1, bScaler: 1 / 256, offset: -32768};

  // Curva de Bézier entre origem e destino, sempre dentro do mundo principal (-180..180) e longe
  // dos polos, para a rota não sumir na borda nem aparecer cortada em outro "mundo" repetido.
  const curveCache = new WeakMap();
  function flowCurve(flow) {
    if (curveCache.has(flow)) return curveCache.get(flow);
    const [x0, y0] = flow.source;
    const [x1, y1] = flow.target;
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    const bend = Math.min(0.25 * len, 25);
    // Dobra sempre para o "lado de cima" da rota, para as curvas de um mesmo estado não se cruzarem.
    let nx = -dy / len, ny = dx / len;
    if (ny < 0) { nx = -nx; ny = -ny; }
    const cx = (x0 + x1) / 2 + nx * bend;
    const cy = Math.max(-72, Math.min(72, (y0 + y1) / 2 + ny * bend));
    const path = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40, u = 1 - t;
      path.push([u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1]);
    }
    curveCache.set(flow, path);
    return path;
  }

  // O mundo nunca fica menor que o mapa (sem cópias lado a lado) e o centro não sai do planeta.
  function clampView(viewState, width, height) {
    const minZoom = Math.log2(Math.max(width, 1) / 512);
    const zoom = Math.max(viewState.zoom, minZoom);
    const worldPx = 512 * 2 ** zoom;
    const halfLon = (width / 2) / worldPx * 360;
    const longitude = Math.max(-180 + halfLon, Math.min(180 - halfLon, viewState.longitude));
    let latitude = viewState.latitude;
    if (!viewState.pitch) {
      const toY = lat => worldPx * (0.5 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / (2 * Math.PI));
      const toLat = y => (360 / Math.PI) * Math.atan(Math.exp((0.5 - y / worldPx) * 2 * Math.PI)) - 90;
      const y = worldPx <= height ? worldPx / 2
        : Math.max(height / 2, Math.min(worldPx - height / 2, toY(Math.max(-85, Math.min(85, latitude)))));
      latitude = toLat(y);
    }
    // Sem correção, devolve a mesma visão: retornar um objeto novo interrompia as animações de voo
    // (o enquadramento das rotas parava no primeiro quadro).
    if (zoom === viewState.zoom && Math.abs(longitude - viewState.longitude) < 1e-9
      && Math.abs(latitude - viewState.latitude) < 1e-9) return viewState;
    return {...viewState, zoom, longitude, latitude};
  }

  const PALETTES = {
    reds: [[254, 229, 217], [252, 174, 145], [251, 106, 74], [222, 45, 38], [165, 15, 21]],
    oranges: [[254, 237, 222], [253, 190, 133], [253, 141, 60], [230, 85, 13], [166, 54, 3]],
    greens: [[237, 248, 233], [186, 228, 179], [116, 196, 118], [49, 163, 84], [0, 109, 44]],
    blues: [[239, 243, 255], [189, 215, 231], [107, 174, 214], [49, 130, 189], [8, 81, 156]],
    purples: [[242, 240, 247], [203, 201, 226], [158, 154, 200], [117, 107, 177], [84, 39, 143]],
  };

  // Um tom só, do amarelo-claro ao vermelho-escuro (mais área desmatada = mais escuro); o anterior
  // começava em azul e se perdia no mapa branco.
  const HEX_DETER_RANGE = [
    [253, 219, 160], [253, 187, 132], [252, 141, 89],
    [239, 101, 72], [215, 48, 31], [153, 0, 0],
  ];

  const MATERIAL_3D = {ambient: 0.55, diffuse: 0.65, shininess: 36, specularColor: [60, 64, 70]};

  const THEMES = {
    producao: ["ibge_soja_producao_t", "ibge_bovinos_rebanho_cab"],
    cadeias: ["comex_soja_t", "comex_bovinos_t", "trase_soja_volume_t", "trase_bovinos_volume_t"],
    risco: ["mapbiomas_desmatamento_ha", "inpe_deter_area_km2", "trase_soja_exposicao_5a_ha", "trase_bovinos_exposicao_5a_ha"],
    emissoes: ["seeg_emissao_agro_tco2e", "seeg_emissao_mut_tco2e"],
  };
  const METRIC_CHAIN = {
    ibge_soja_producao_t: "soja",
    trase_soja_volume_t: "soja",
    trase_soja_exposicao_5a_ha: "soja",
    comex_soja_t: "soja",
    ibge_bovinos_rebanho_cab: "bovinos",
    trase_bovinos_volume_t: "bovinos",
    trase_bovinos_exposicao_5a_ha: "bovinos",
    comex_bovinos_t: "bovinos",
  };
  const fireDateFormat = new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZoneName: "short",
  });
  const fireDate = value => value ? fireDateFormat.format(new Date(value)) : "indisponível";
  const biomeKey = value => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

  // Estado único centralizado (fonte única da verdade)
  const AppState = {
    preset: "",
    chain: "soja",
    uf: "",
    bioma: "",
    year: null,
    yearPinned: false,
    facilityChain: "all",
    metric: "",
    basemap: "light",
    extrudeMun: false,
    hexMode: true,
    deterHeat: "",
    // Controles do card de alertas: tipos visíveis, tamanho dos pontos e altura das colunas no 3D.
    deterClasses: {desmat: true, queimada: true, outros: true},
    deterSize: 1,
    deterHeight: 1,
    // Quando a pessoa escolhe "Exibir como", trocar de estado não volta mais para hexágonos sozinho.
    deterViewPinned: false,
    hexRadiusKm: 18,
    hexElevation: 120,
    layers: {choro: false, deter: false, flows: false, facilities: false, fires: false},
    flowCountry: "",
    fireHours: 6,
    selectedCode: null,
    aiMunicipalityCode: "",
    highlightCodes: [],
    undoSnapshot: null,
    activeTab: "ranking",
  };

  let deckgl = null;
  let geojson = null;
  let states = null;
  let layersRequest = null;
  let meta = null;
  let choroData = null;
  let flowsData = null;
  let deterData = null;
  let deterHeatData = null;
  // Transição 2D <-> 3D: os blocos sobem/descem animando getElevation. Na volta, a camada
  // precisa continuar "extruded" até a altura chegar a zero; leaving3d segura isso.
  const EXTRUDE_MS = 700;
  const EXTRUDE_TRANSITION = {getElevation: {duration: EXTRUDE_MS, easing: t => 1 - Math.pow(1 - t, 3)}};
  let leaving3d = false;
  let leaving3dTimer = null;
  // Enquanto os blocos sobem, o contorno do selecionado espera (senão aparece flutuando no topo).
  let rising3d = false;
  let rising3dTimer = null;
  // Alertas DETER em 3D: com a câmera inclinada, cada ponto vira uma coluna (altura ~ área).
  // deterRise vai de 0 a 1 animado; em 0 volta a ser o ponto plano do 2D.
  let deter3d = false;
  let deterRise = 0;
  let deterRiseFrame = null;
  let deterZoomKey = null;
  let facilitiesData = null;
  let recentFires = null;
  let fireRequest;
  let fireTimer;
  let fireScopeKey;
  let lastMunicipality = null;
  let labelFontReady = false;
  let lastFlat = true;
  let hexZoomDrawn = 0;
  let hexRedrawTimer;
  let yearOptions = [];
  let currentView = {...BRAZIL_2D};
  let municipalityRequest;
  let searchTimer = null;
  const sessionHistory = [];

  function makeLighting() {
    const ambientLight = new deck.AmbientLight({color: [255, 255, 255], intensity: 1.1});
    const dirLight1 = new deck.DirectionalLight({color: [255, 248, 235], intensity: 1.8, direction: [-2, -6, -3]});
    const dirLight2 = new deck.DirectionalLight({color: [180, 215, 255], intensity: 0.8, direction: [4, 2, -2]});
    return new deck.LightingEffect({ambientLight, dirLight1, dirLight2});
  }

  function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  }

  function renderInline(s) {
    return escapeHtml(s)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");
  }

  function renderMarkdown(text) {
    const lines = String(text ?? "").split("\n");
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (/^\s*#{1,4}\s+/.test(l)) {
        out.push(`<h4>${renderInline(l.replace(/^\s*#{1,4}\s+/, ""))}</h4>`);
      } else if (/^\s*[-*•]\s+/.test(l)) {
        let html = "<ul>";
        for (; i < lines.length && /^\s*[-*•]\s+/.test(lines[i]); i++) {
          html += `<li>${renderInline(lines[i].replace(/^\s*[-*•]\s+/, ""))}</li>`;
        }
        i--;
        out.push(html + "</ul>");
      } else if (/^\s*\d+[.)]\s+/.test(l)) {
        let html = "<ol>";
        for (; i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i]); i++) {
          html += `<li>${renderInline(lines[i].replace(/^\s*\d+[.)]\s+/, ""))}</li>`;
        }
        i--;
        out.push(html + "</ol>");
      } else if (l.trim()) {
        out.push(`<p>${renderInline(l)}</p>`);
      }
    }
    return out.join("");
  }

  // Brasil inteiro na tela: em telas estreitas (celular) o zoom fixo 3,7 mostrava só o centro do país.
  function brazilView() {
    const el = $("map-canvas");
    const width = el?.clientWidth || 800, height = el?.clientHeight || 600;
    if (width >= 700) return {...BRAZIL_2D};
    const [minLon, minLat, maxLon, maxLat] = BRAZIL_BOUNDS;
    const vp = new deck.WebMercatorViewport({width, height})
      .fitBounds([[minLon, minLat], [maxLon, maxLat]], {padding: 12});
    return {longitude: vp.longitude, latitude: vp.latitude, zoom: vp.zoom, pitch: 0, bearing: 0};
  }

  const flatView = () => (currentView.pitch ?? 0) < 1;

  function setView(viewState) {
    const next = {
      longitude: viewState.longitude ?? currentView.longitude ?? BRAZIL_3D.longitude,
      latitude: viewState.latitude ?? currentView.latitude ?? BRAZIL_3D.latitude,
      zoom: viewState.zoom ?? currentView.zoom ?? BRAZIL_3D.zoom,
      pitch: viewState.pitch ?? currentView.pitch ?? 0,
      bearing: viewState.bearing ?? currentView.bearing ?? 0,
      transitionDuration: 600,
      transitionInterpolator: new deck.FlyToInterpolator(),
    };
    currentView = {
      longitude: next.longitude,
      latitude: next.latitude,
      zoom: next.zoom,
      pitch: next.pitch,
      bearing: next.bearing,
    };
    $("cam-2d").setAttribute("aria-pressed", String(next.pitch < 1));
    $("cam-3d").setAttribute("aria-pressed", String(next.pitch >= 1));
    deckgl.setProps({initialViewState: next});
    syncDeter3d();
  }

  function fitBbox(bbox, maxZoom = 8.5) {
    if (!bbox || bbox.length !== 4) return;
    const [minLon, minLat, maxLon, maxLat] = bbox;
    const el = $("map-canvas");
    const width = el.clientWidth || 800;
    const height = el.clientHeight || 600;
    const pad = Math.round(Math.min(72, width * 0.12, height * 0.14));
    // Espaço embaixo para a legenda e a barra de ano, que cobriam a origem das rotas.
    const padding = {top: pad, left: pad, right: pad, bottom: Math.min(height * 0.4, pad + 110)};
    const vp = new deck.WebMercatorViewport({width, height})
      .fitBounds([[minLon, minLat], [maxLon, maxLat]], {padding, maxZoom, minExtent: 0.02});
    setView({
      longitude: vp.longitude,
      latitude: vp.latitude,
      zoom: vp.zoom,
      pitch: currentView.pitch,
      bearing: currentView.bearing,
    });
  }

  function rampColor(value, maxVal, paletteName, alpha = 195) {
    if (!value || value <= 0 || !maxVal) {
      return AppState.basemap === "light" ? [230, 236, 233, 110] : [26, 38, 35, 75];
    }
    const pal = PALETTES[paletteName] || PALETTES.reds;
    const t = Math.min(1, value / maxVal);
    const idx = Math.min(pal.length - 1, Math.floor(t * pal.length));
    return [...pal[idx], alpha];
  }

  function switchTab(tabName) {
    AppState.activeTab = tabName;
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("is-active", b.dataset.tab === tabName));
    document.querySelectorAll(".tab-panel").forEach(p => {
      const active = p.id === `tab-${tabName}`;
      p.classList.toggle("is-active", active);
      p.hidden = !active;
    });
  }

  function setPanel(open) {
    $("left-drawer").hidden = !open;
    $("reopen-left").hidden = open;
    document.body.classList.toggle("panel-closed", !open);
  }

  function snapshotState() {
    return {
      preset: AppState.preset,
      chain: AppState.chain,
      uf: AppState.uf,
      bioma: AppState.bioma,
      year: AppState.year,
      yearPinned: AppState.yearPinned,
      facilityChain: AppState.facilityChain,
      metric: AppState.metric,
      basemap: AppState.basemap,
      extrudeMun: AppState.extrudeMun,
      hexMode: AppState.hexMode,
      deterHeat: AppState.deterHeat,
      deterClasses: {...AppState.deterClasses},
      layers: {...AppState.layers},
      flowCountry: AppState.flowCountry,
      fireHours: AppState.fireHours,
      selectedCode: AppState.selectedCode,
      aiMunicipalityCode: AppState.aiMunicipalityCode,
      highlightCodes: [...AppState.highlightCodes],
    };
  }

  function deterTriples(uf = "", bioma = "") {
    const targetBiome = bioma ? biomeKey(bioma) : "";
    return (meta?.alert_triples || []).filter(([ano, rowUf, rowBiome]) =>
      ano != null &&
      (!uf || rowUf === uf) &&
      (!targetBiome || biomeKey(rowBiome || "") === targetBiome)
    );
  }

  function syncFlowCountries() {
    const countries = meta?.flow_countries_by_product?.[AppState.chain] || meta?.flow_countries || {};
    const entries = Object.entries(countries).sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
    const select = $("flow-country");
    select.replaceChildren(new Option("Todos os destinos", ""), ...entries.map(([id, name]) => new Option(name, id)));
    if (AppState.flowCountry && !Object.hasOwn(countries, AppState.flowCountry)) AppState.flowCountry = "";
    select.value = AppState.flowCountry;
  }

  function syncBiomes(adjustNotes = []) {
    const {layers, uf, metric} = AppState;
    const anyLayer = layers.choro || layers.flows || layers.deter || layers.facilities;
    const select = $("bioma-select");
    if (!anyLayer) {
      AppState.bioma = "";
      select.replaceChildren(new Option("Todos", ""));
      select.value = "";
      select.disabled = true;
      return;
    }
    const allBiomes = meta?.biomes || [];
    const ufBiomes = new Set(uf ? (meta?.biomes_by_uf?.[uf] || []) : allBiomes);
    const validKeys = new Set();
    if (layers.choro && metric) {
      const mBiomes = meta?.metric_biomes?.[metric] || allBiomes;
      for (const b of mBiomes) {
        if (ufBiomes.has(b)) validKeys.add(biomeKey(b));
      }
    }
    if (layers.flows || layers.facilities) {
      for (const b of ufBiomes) validKeys.add(biomeKey(b));
    }
    if (layers.deter) {
      for (const [, , b] of deterTriples(uf, "")) {
        if (b) validKeys.add(biomeKey(b));
      }
    }
    const options = allBiomes.filter(name => validKeys.has(biomeKey(name)));
    select.replaceChildren(new Option("Todos", ""), ...options.map(name => new Option(name, name)));
    if (AppState.bioma && !options.includes(AppState.bioma)) {
      adjustNotes.push(`Bioma ${AppState.bioma} redefinido por ausência de dados neste recorte.`);
      AppState.bioma = "";
    }
    select.value = AppState.bioma;
    select.disabled = !options.length;
  }

  function syncUFs(adjustNotes = []) {
    const {layers, metric, bioma, chain, facilityChain} = AppState;
    const allUfs = meta?.ufs || states?.features.map(feature => feature.properties.uf) || [];
    const anyLayer = layers.choro || layers.flows || layers.deter || layers.facilities;
    let validSet;
    if (!anyLayer || layers.fires) {
      validSet = new Set(allUfs);
    } else {
      validSet = new Set();
      const biomeUfs = bioma
        ? new Set(allUfs.filter(u => (meta?.biomes_by_uf?.[u] || []).includes(bioma)))
        : new Set(allUfs);
      if (layers.choro && metric) {
        for (const u of (meta?.metric_ufs?.[metric] || allUfs)) {
          if (biomeUfs.has(u)) validSet.add(u);
        }
      }
      if (layers.flows) {
        for (const u of (meta?.flow_ufs?.[chain] || allUfs)) {
          if (biomeUfs.has(u)) validSet.add(u);
        }
      }
      if (layers.deter) {
        for (const [, u] of deterTriples("", bioma)) {
          if (u) validSet.add(u);
        }
      }
      if (layers.facilities) {
        for (const u of (meta?.facility_ufs?.[facilityChain] || allUfs)) {
          if (biomeUfs.has(u)) validSet.add(u);
        }
      }
    }
    const validUfs = allUfs.filter(u => validSet.has(u));
    const stateNames = new Map((states?.features || []).map(f => [f.properties.uf, f.properties.name]));
    const select = $("uf-select");
    select.replaceChildren(new Option("Brasil", ""), ...validUfs.map(u => new Option(stateNames.get(u) || u, u)));
    let changed = false;
    if (AppState.uf && !validSet.has(AppState.uf)) {
      adjustNotes.push(`Território voltou para Brasil porque ${AppState.uf} não tem dados neste recorte.`);
      AppState.uf = "";
      clearMunicipality();
      changed = true;
    }
    select.value = AppState.uf;
    return changed;
  }

  function syncYear(adjustNotes = []) {
    const {metric, layers, chain, yearPinned, uf, bioma} = AppState;
    const activeAnnual = [];
    if (metric && layers.choro) {
      activeAnnual.push({key: "choro", label: "Indicador", years: meta?.metric_years?.[metric] || []});
    }
    if (layers.flows) {
      activeAnnual.push({key: "flows", label: "Fluxos", years: meta?.flow_years?.[chain] || []});
    }
    if (layers.deter) {
      const dYears = [...new Set(deterTriples(uf, bioma).map(t => t[0]))].sort((a, b) => a - b);
      activeAnnual.push({key: "deter", label: "Alertas", years: dYears});
    }
    const available = new Set(activeAnnual.flatMap(item => item.years));
    let year = AppState.year;
    if (!activeAnnual.length) {
      year = null;
    } else {
      const commonYears = activeAnnual[0].years.filter(y => activeAnnual.every(item => item.years.includes(y)));
      if (year == null || !yearPinned || !available.has(year)) {
        const choroYears = activeAnnual.find(item => item.key === "choro")?.years || [];
        const picked = commonYears.length
          ? commonYears[commonYears.length - 1]
          : (choroYears.length ? choroYears[choroYears.length - 1] : Math.max(...available));
        if (Number.isFinite(picked)) {
          if (year != null && year !== picked) {
            adjustNotes.push(`Ano ajustado de ${year} para ${picked} conforme disponibilidade do recorte.`);
          }
          year = picked;
        } else {
          year = null;
        }
      }
      if (activeAnnual.length > 1 && year != null) {
        const missing = activeAnnual.filter(item => item.years.length && !item.years.includes(year)).map(item => item.label);
        if (missing.length) {
          const spanText = commonYears.length ? ` Em comum: ${commonYears[0]}–${commonYears[commonYears.length - 1]}.` : "";
          adjustNotes.push(`${missing.join(" e ")} sem dados em ${year}.${spanText}`);
        }
      }
    }
    if (!Number.isFinite(year)) year = null;
    AppState.year = year;
    if (year == null) AppState.yearPinned = false;
    yearOptions = [...available].sort((a, b) => a - b);
    if (year != null && !available.has(year)) yearOptions.push(year);
    yearOptions.sort((a, b) => a - b);
    const select = $("year-select");
    select.replaceChildren(...(yearOptions.length
      ? [...yearOptions].reverse().map(value => {
        const missing = activeAnnual.filter(item => item.years.length && !item.years.includes(value)).map(item => item.label);
        const label = !available.has(value) ? `${value} (sem cobertura)`
          : (missing.length && activeAnnual.length > 1 ? `${value} (sem ${missing.join(", ")})` : String(value));
        return new Option(label, value);
      })
      : [new Option(activeAnnual.length ? "Sem anos carregados" : "Sem recorte", "")]));
    select.disabled = !yearOptions.length;
    select.value = year ?? "";
    const slider = $("year-slider");
    slider.min = 0;
    slider.max = Math.max(0, yearOptions.length - 1);
    slider.value = Math.max(0, yearOptions.indexOf(year));
    slider.disabled = yearOptions.length < 2;
    slider.closest(".timeline-group").hidden = year == null;
    slider.setAttribute("aria-valuetext", year ?? "");
    $("year-label").textContent = year ?? "";
  }

  function syncUI() {
    const {layers} = AppState;
    const adjustNotes = [];
    syncFlowCountries();
    syncBiomes(adjustNotes);
    if (syncUFs(adjustNotes)) syncBiomes(adjustNotes);
    syncYear(adjustNotes);
    document.querySelectorAll(".preset-btn").forEach(button => {
      const active = button.dataset.preset === AppState.preset;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    $("chain-select").value = AppState.chain;
    $("chain-select").disabled = !layers.flows;
    $("flow-country").value = AppState.flowCountry;
    $("flow-country").disabled = !layers.flows;
    $("facility-chain").value = AppState.facilityChain;
    $("facility-chain").disabled = !layers.facilities;
    $("uf-select").value = AppState.uf;
    $("metric-select").value = AppState.metric;
    $("toggle-choro").checked = layers.choro;
    $("toggle-choro").disabled = !AppState.metric;
    $("toggle-deter").checked = layers.deter;
    const deterView = AppState.deterHeat ? `heat-${AppState.deterHeat}` : AppState.hexMode ? "hex" : "points";
    $("deter-view-help").textContent = DETER_VIEW_HELP[deterView];
    $("deter-view").value = deterView;
    $("deter-view").disabled = !layers.deter;
    $("deter-classes").disabled = !layers.deter || deterView.startsWith("heat");
    for (const box of document.querySelectorAll("[data-deter-class]")) {
      box.checked = AppState.deterClasses[box.dataset.deterClass];
    }
    $("deter-point-controls").hidden = !layers.deter || deterView !== "points";
    $("deter-size").value = String(AppState.deterSize);
    $("deter-size-val").textContent = `${AppState.deterSize.toFixed(1).replace(".", ",")}×`;
    $("deter-height").value = String(AppState.deterHeight);
    $("deter-height-val").textContent = `${AppState.deterHeight.toFixed(2).replace(/0$/, "").replace(".", ",")}×`;
    $("toggle-flows").checked = layers.flows;
    $("toggle-facilities").checked = layers.facilities;
    $("toggle-recent-fires").checked = layers.fires;
    $("show-recent-fires").setAttribute("aria-pressed", String(layers.fires));
    $("recent-fire-hours").value = String(AppState.fireHours);
    $("recent-fire-options").hidden = !layers.fires;
    $("fire-map-status").hidden = !layers.fires;

    $("basemap-mode").value = AppState.basemap;
    $("toggle-extrude-mun").checked = AppState.extrudeMun;
    $("toggle-extrude-mun").disabled = !layers.choro || AppState.basemap === "terrain";
    $("toggle-hex-mode").checked = AppState.hexMode;
    $("toggle-hex-mode").disabled = !layers.deter || Boolean(AppState.deterHeat);
    $("opts-deter").hidden = !layers.deter;
    $("opts-flows").hidden = !layers.flows;
    $("opts-facilities").hidden = !layers.facilities;
    $("ai-spec-banner").hidden = !AppState.undoSnapshot;
    $("clear-filters").hidden = !(AppState.uf || AppState.bioma || AppState.metric || Object.values(layers).some(Boolean));

    const area = lastMunicipality?.municipio || (AppState.uf
      ? states?.features.find(feature => feature.properties.uf === AppState.uf)?.properties.name || AppState.uf : "Brasil");
    const {year, bioma, chain} = AppState;
    const indicator = layers.choro ? meta?.metrics[AppState.metric]?.label : null;
    const layerLabel = indicator || (layers.flows ? `Fluxos de ${chain} (Trase)` : layers.deter
      ? "Alertas por satélite" : layers.facilities ? "Cadastro de instalações" : null);
    const scope = [area, bioma, layerLabel, year, layers.fires ? `Focos · ${AppState.fireHours} h` : ""]
      .filter(Boolean).join(" · ");
    $("context-pill").textContent = `Contexto: ${scope}`;
    $("explore-scope").textContent = scope;
    const notes = [...adjustNotes];
    if (layers.facilities) notes.push("O cadastro de instalações é independente do ano.");
    if (indicator && AppState.metric.startsWith("comex_")) notes.push("Comex Stat localiza o domicílio fiscal do exportador.");
    if (bioma && (layers.choro || layers.flows || layers.facilities)) notes.push("Bioma predominante do município.");
    if (bioma && layers.deter) notes.push("Nos alertas, vale o bioma registrado pelo INPE.");
    $("filter-note").textContent = notes.join(" ");
    $("filter-note").hidden = !notes.length;
    const metric = indicator ? AppState.metric : layers.flows ? `flows_${chain}`
      : layers.deter ? `deter_${AppState.deterHeat || "count"}` : null;
    $("explore-timeline").hidden = !metric || year == null;
    const municipalityOutside = lastMunicipality && bioma && biomeKey(lastMunicipality.bioma || "") !== biomeKey(bioma);
    $("mun-dashboard").hidden = !indicator || year == null || Boolean(municipalityOutside);
    if (metric && year != null) {
      const route = new URLSearchParams({view: "timeline", metric, start_year: Math.max(1985, year - 10), end_year: year});
      if (AppState.uf) route.set("uf", AppState.uf);
      if (bioma) route.set("bioma", bioma);
      if (lastMunicipality?.code && !municipalityOutside) route.set("code", lastMunicipality.code);
      $("explore-timeline").href = `/studio?${route}`;
      route.set("view", "dashboard");
      $("mun-dashboard").href = `/studio?${route}`;
    }
  }

  function selectMetric(metric) {
    AppState.metric = metric;
    AppState.layers.choro = Boolean(metric);
    AppState.preset = Object.keys(THEMES).find(key => THEMES[key].includes(metric)) || "";
    if (metric) {
      AppState.deterHeat = "";
      const chain = METRIC_CHAIN[metric];
      if (chain) {
        AppState.chain = chain;
        if (!AppState.layers.facilities) AppState.facilityChain = chain;
      }
      const validYears = meta?.metric_years?.[metric];
      if (AppState.yearPinned && validYears?.length && !validYears.includes(AppState.year)) {
        AppState.yearPinned = false;
      }
    }
    if (!metric) AppState.extrudeMun = false;
  }

  function clearMunicipality() {
    AppState.aiMunicipalityCode = "";
    municipalityRequest?.abort();
    AppState.selectedCode = null;
    lastMunicipality = null;
    $("mun-drawer").hidden = true;
    document.body.classList.remove("municipality-open");
  }

  function drillState(uf, fit = true) {
    if (uf !== AppState.uf && AppState.layers.deter && !AppState.deterViewPinned) AppState.hexMode = !uf;
    AppState.uf = uf;
    clearMunicipality();
    syncUI();
    return refreshActiveLayers(fit);
  }

  function showTooltip(info) {
    const tip = $("map-tooltip");
    if (!info || !info.object) {
      tip.hidden = true;
      return;
    }
    const o = info.object;
    let html = "";
    if (info.layer.id === "states") {
      const {uf, name} = o.properties;
      const value = choroData?.values?.[uf];
      html = `<strong>${escapeHtml(name)}</strong><br>` +
        (choroData ? `${escapeHtml(choroData.meta.label)} · ${choroData.year}<br>` +
          `${value == null ? "Sem registros no recorte" : AmbianceMap.formatTerritoryValue(value) + " " + escapeHtml(choroData.meta.unit)}<br>` : "") +
        "<small>Clique para ver os municípios</small>";
    } else if (info.layer.id === "municipalities") {
      const code = String(o.properties?.codarea || "");
      const val = choroData?.values?.[code];
      const unit = choroData?.meta?.unit || "";
      html = `<strong>${escapeHtml(AmbianceMap.municipalityLabel(code))}</strong><br>` +
        (choroData ? `${escapeHtml(choroData.meta.label)} · ${choroData.year}<br>` +
          `<strong>${val != null ? AmbianceMap.formatTerritoryValue(val) + " " + escapeHtml(unit) : "Sem registros no recorte"}</strong><br>` : "") +
        `<small>Clique para abrir o Raio-X</small>`;
    } else if (info.layer.id === "deter-hex") {
      const pts = o.points || [];
      const count = o.count ?? pts.length;
      const area = o.elevationValue ?? pts.reduce((acc, p) => acc + (p.source?.area_km2 || p.area_km2 || 0), 0);
      html = `<strong>Alertas por satélite (${escapeHtml(deterData?.year || AppState.year)})</strong><br>` +
        `Alertas no hexágono: <strong>${n(count, 0)}</strong><br>` +
        `Área somada: <strong>${n(area, 2)} km²</strong>`;
    } else if (info.layer.id === "trade-flows") {
      html = `<strong>${escapeHtml(o.origin_name)} → ${escapeHtml(o.target_name)}</strong><br>` +
        `Volume: ${n(o.volume_t)} t<br>Exposição 5a: ${n(o.exposicao_ha)} ha`;
    } else if (info.layer.id === "deter-alerts" || info.layer.id === "deter-columns") {
      html = `<strong>Alerta por satélite · ${escapeHtml(o.bioma)}</strong><br>` +
        `${escapeHtml(o.municipio || "—")} (${escapeHtml(o.uf || "—")})<br>` +
        `Classe: ${escapeHtml(o.classname || "—")} · ${n(o.area_km2, 2)} km²<br>` +
        "<small>Clique para comparar imagens</small>";
    } else if (info.layer.id === "recent-fires") {
      const place = [o.municipality || (o.code ? `IBGE ${o.code}` : ""), o.uf].filter(Boolean).join(" · ");
      html = "<strong>Foco de fogo detectado</strong><br>" +
        `${escapeHtml(place)}<br>Detecção: ${escapeHtml(fireDate(o.detected_at))}<br>` +
        `Satélite: ${escapeHtml(o.satellite)}`;
    } else if (info.layer.id === "facilities") {
      if (facilitiesData?.grain === "state") {
        html = `<strong>${escapeHtml(o.uf_name)}</strong><br>${n(o.total, 0)} instalações de ${o.cadeia === "soja" ? "soja" : "bovinos"}<br><small>Clique para ver as instalações</small>`;
      } else {
        const cap = o.capacidade_valor ? `${n(o.capacidade_valor, 0)} ${escapeHtml(o.capacidade_unidade || "")}` : "Sem capacidade";
        html = `<strong>${escapeHtml(o.empresa || "Instalação")}</strong><br>` +
          `${escapeHtml(o.tipo || o.cadeia)} · ${escapeHtml(o.nivel_inspecao || "")} ${escapeHtml(o.numero_inspecao || "")}<br>` +
          `${escapeHtml(o.municipio || "—")} (${escapeHtml(o.uf || "—")})<br><small>${cap}</small>`;
      }
    }
    if (!html) {
      tip.hidden = true;
      return;
    }
    tip.innerHTML = html;
    tip.style.left = `${info.x + 12}px`;
    tip.style.top = `${info.y + 12}px`;
    tip.hidden = false;
  }

  function updateLegendAndUncertainty() {
    $("legend-card").hidden = !choroData && !deterHeatData;
    if (deterHeatData) {
      const frame = deterHeatData.frames[0];
      $("legend-title").textContent = deterHeatData.label;
      $("legend-bar").style.background = "linear-gradient(90deg, #ffffb2, #fd8d3c, #f03b20, #bd0026)";
      $("legend-mid").textContent = n(deterHeatData.max / 2);
      $("legend-max").textContent = `${n(deterHeatData.max)} ${deterHeatData.unit}`;
      $("ub-source").textContent = `INPE (DETER) · ${frame.period}`;
      $("ub-coverage").textContent = frame.value == null ? "Sem registros no recorte" : `${n(frame.records, 0)} registros na agregação`;
      $("ub-caveat").textContent = "Os registros com localização foram agrupados em células de 0,25°. A taxa anual oficial vem do PRODES.";
      $("ub-method").href = "/metodologia#" + deterHeatData.metric;
      return;
    }
    if (!choroData) return;
    const territory = choroData.grain === "state" ? "estados" : "municípios";
    const pal = PALETTES[choroData.meta.palette] || PALETTES.reds;
    const stops = pal.map(c => `rgb(${c[0]},${c[1]},${c[2]})`).join(", ");
    $("legend-bar").style.background = `linear-gradient(90deg, ${stops})`;
    $("legend-title").textContent = `${choroData.meta.label} (${choroData.meta.unit})`;
    $("legend-mid").textContent = n((choroData.p95 || choroData.max || 0) * 0.5, 0);
    $("legend-max").textContent = `${n(choroData.p95 || choroData.max || 0, 0)}+`;

    $("ub-source").textContent = `Fonte: ${choroData.meta.source} · Ano ${choroData.year}`;
    if (choroData.coverage) {
      const pct = choroData.coverage.pct_rastreado;
      const unk = (100 - Number(pct)).toFixed(1).replace(".", ",");
      $("ub-coverage").textContent = `Rastreabilidade no Brasil: ${n(pct)}% (${unk}% sem município de origem).`;
    } else {
      $("ub-coverage").textContent = `${n(choroData.count, 0)} ${territory} com registro neste recorte.`;
    }
    $("ub-caveat").textContent = choroData.meta.caveat;
    $("ub-method").href = "/metodologia#" + (deterHeatData?.metric || choroData.metric);
  }

  function renderRanking() {
    const list = $("top-list");
    const byState = choroData ? choroData.grain === "state" : !AppState.uf;
    const territory = byState ? "estados" : "municípios";
    $("top-title").textContent = choroData ? (byState ? "Estados por valor" : "Municípios por valor") : "Ranking territorial";
    if (!choroData) {
      $("top-count").textContent = "";
      list.innerHTML = "<li class='meta'>Selecione um indicador para comparar os territórios.</li>";
      return;
    }
    if (!choroData?.top?.length) {
      $("top-count").textContent = `0 ${territory}`;
      list.innerHTML = "<li class='meta'>Sem dados neste recorte.</li>";
      return;
    }
    const unit = choroData.meta.unit;
    const topMax = choroData.top[0]?.value || 1;
    $("top-count").textContent = `${choroData.year} · ${n(choroData.count, 0)} ${territory} com dados`;
    list.replaceChildren(...choroData.top.slice(0, 15).map((row, idx) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rank-item";
      const pct = Math.max(4, Math.min(100, (row.value / topMax) * 100));
      btn.innerHTML = `
        <div class="rank-row">
          <span>${idx + 1}. ${escapeHtml(row.name)}${byState ? "" : ` · ${escapeHtml(row.uf)}`}</span>
          <strong>${n(row.value)} ${escapeHtml(unit)}</strong>
        </div>
        <div class="rank-bar-bg"><div class="rank-bar-fill" style="width:${pct.toFixed(1)}%"></div></div>
      `;
      btn.addEventListener("click", () => {
        if (byState) { drillState(row.code); return; }
        openMunicipality(row.code);
      });
      li.append(btn);
      return li;
    }));
  }

  function drawLayers() {
    if (!deckgl) return;
    const layers = [];
    const values = choroData?.values || {};
    const maxRef = choroData?.p95 || choroData?.max || 1;
    const palette = choroData?.meta?.palette || "reds";
    const terrainMode = AppState.basemap === "terrain";
    const extrudeMun = AppState.extrudeMun && AppState.layers.choro && Boolean(AppState.uf) && !terrainMode;
    const hlSet = new Set(AppState.highlightCodes);
    // Mesma chave "3D" vale para a visão Brasil: os estados sobem com a mesma escala logarítmica.
    const byStateView = !AppState.uf && !AppState.highlightCodes.length;
    const extrudeStates = AppState.extrudeMun && AppState.layers.choro && Boolean(choroData) && !deterHeatData
      && byStateView && !terrainMode;
    const statesSolid = extrudeStates || (leaving3d && AppState.layers.choro && Boolean(choroData) && !deterHeatData
      && byStateView && !terrainMode);

    const terrainExtensions = [];
    if (terrainMode && deck.TerrainLayer) {
      layers.push(new deck.TerrainLayer({
        id: "terrain-3d",
        minZoom: 0,
        maxZoom: 12,
        strategy: "no-overlap",
        elevationData: TERRARIUM_URL,
        elevationDecoder: ELEVATION_DECODER,
        texture: SATELLITE_URL,
        meshMaxError: 6.0,
        operation: "terrain+draw",
      }));
      if (deck._TerrainExtension) terrainExtensions.push(new deck._TerrainExtension());
    }

    const byState = !AppState.uf && !AppState.highlightCodes.length;
    if (byState && states) {
      layers.push(new deck.GeoJsonLayer({
        id: "states",
        data: states,
        pickable: true,
        filled: true,
        stroked: !statesSolid,
        // No 3D o contorno vira aresta (wireframe) para os blocos também ganharem borda preta.
        wireframe: statesSolid,
        extruded: statesSolid,
        transitions: EXTRUDE_TRANSITION,
        material: MATERIAL_3D,
        lineWidthMinPixels: 1,
        getElevation: f => {
          if (!extrudeStates) return 0;
          const v = values[f.properties.uf] || 0;
          if (!v || !maxRef) return 0;
          // Estados são bem maiores que municípios: teto mais alto para os blocos não parecerem chapas.
          return Math.min(360000, (Math.log1p(v) / Math.log1p(Math.max(maxRef, 1))) * 280000);
        },
        getFillColor: f => AppState.layers.choro && !deterHeatData
          ? rampColor(values[f.properties.uf], maxRef, palette, 255) : [100, 130, 124, 28],
        // Preto só nas arestas do 3D; no 2D mantém o contorno claro original.
        getLineColor: statesSolid ? [0, 0, 0, 255] : [160, 184, 174, 170],
        updateTriggers: {
          getFillColor: [choroData, AppState.layers.choro, deterHeatData, extrudeStates],
          getElevation: [choroData, extrudeStates],
        },
        onHover: showTooltip,
        onClick: info => { if (info.object) drillState(info.object.properties.uf); },
      }));
    }
    if (!byState && geojson) {
      // Cores sólidas; só no satélite fica um pouco translúcido para o relevo aparecer por baixo.
      const munSolid = extrudeMun || (leaving3d && AppState.layers.choro && !terrainMode);
      const munAlpha = terrainMode ? 210 : 255;
      const munFeatures = AmbianceMap.municipalitiesIn(geojson, states, AppState.uf);
      const munElevation = code => {
        const v = values[code] || 0;
        if (!v || !maxRef) return 0;
        return Math.min(180000, (Math.log1p(v) / Math.log1p(Math.max(maxRef, 1))) * 140000);
      };
      layers.push(new deck.GeoJsonLayer({
        id: "municipalities",
        data: munFeatures,
        pickable: true,
        stroked: !munSolid,
        wireframe: munSolid,
        transitions: EXTRUDE_TRANSITION,
        filled: true,
        extruded: munSolid,
        elevationScale: 1,
        material: MATERIAL_3D,
        lineWidthMinPixels: 0.8,
        extensions: terrainExtensions,
        terrainDrawMode: terrainMode ? "drape" : undefined,
        getElevation: f => {
          if (!extrudeMun) return 0;
          return munElevation(String(f.properties?.codarea || ""));
        },
        getFillColor: f => {
          const code = String(f.properties?.codarea || "");
          // Selecionado e destacados mantêm a cor do indicador (o contorno é que marca).
          return choroData ? rampColor(values[code], maxRef, palette, munAlpha) : [216, 225, 218, 32];
        },
        getLineColor: f => {
          const code = String(f.properties?.codarea || "");
          if (code === AppState.selectedCode) return [20, 62, 42, 255];
          if (hlSet.has(code)) return [217, 119, 6, 255];
          // No 3D as arestas dos blocos ficam pretas; no 2D, contorno escuro e opaco
          // para distinguir os municípios vizinhos de mesma cor.
          if (munSolid) return [0, 0, 0, 255];
          if (terrainMode) return [255, 255, 255, 150];
          return AppState.basemap === "dark" ? [210, 225, 218, 150] : [55, 75, 68, 170];
        },
        getLineWidth: f => {
          const code = String(f.properties?.codarea || "");
          return code === AppState.selectedCode ? 3.5 : (hlSet.has(code) ? 2 : 0.9);
        },
        lineWidthUnits: "pixels",
        updateTriggers: {
          getFillColor: [choroData, AppState.selectedCode, AppState.basemap, extrudeMun, AppState.highlightCodes.join(",")],
          getElevation: [choroData, extrudeMun],
          getLineColor: [AppState.selectedCode, AppState.basemap, munSolid, AppState.highlightCodes.join(",")],
          getLineWidth: [AppState.selectedCode, AppState.highlightCodes.join(",")],
        },
        onHover: showTooltip,
        onClick: info => {
          const code = String(info?.object?.properties?.codarea || "");
          if (code) openMunicipality(code);
        },
      }));

      // No 3D a aresta (wireframe) tem sempre 1 px, então o selecionado e os destacados ganham
      // um contorno grosso só no topo do bloco (300 m acima da tampa, para não brigar com ela).
      if (extrudeMun && !rising3d && (AppState.selectedCode || hlSet.size)) {
        const outlines = [];
        // municipalitiesIn devolve um FeatureCollection, não um array.
        for (const f of (munFeatures?.features || [])) {
          const code = String(f.properties?.codarea || "");
          const selected = code === AppState.selectedCode;
          if (!selected && !hlSet.has(code)) continue;
          const z = munElevation(code);
          const geom = f.geometry || {};
          const polys = geom.type === "Polygon" ? [geom.coordinates]
            : geom.type === "MultiPolygon" ? geom.coordinates : [];
          for (const poly of polys) {
            const ring = poly[0] || [];
            outlines.push({selected, path: ring.map(([lon, lat]) => [lon, lat, z + 300])});
          }
        }
        layers.push(new deck.PathLayer({
          id: "mun-3d-selection",
          data: outlines,
          getPath: d => d.path,
          // Amarelo para o selecionado (o verde-escuro do 2D some entre as arestas pretas).
          getColor: d => d.selected ? [250, 204, 21, 255] : [217, 119, 6, 255],
          getWidth: d => d.selected ? 4 : 3,
          widthUnits: "pixels",
          // billboard: a largura da linha encara a câmera, então a espessura não afina com a inclinação.
          billboard: true,
          jointRounded: true,
          capRounded: true,
        }));
      }
    }

    if (!byState && states && !terrainMode) {
      layers.push(new deck.GeoJsonLayer({
        id: "state-outlines",
        data: states,
        filled: false,
        stroked: true,
        getLineColor: feature => feature.properties.uf === AppState.uf ? [59, 100, 76, 220] : [116, 151, 122, 95],
        lineWidthMinPixels: 1,
        updateTriggers: {getLineColor: [AppState.uf]},
      }));
    }

    if (AppState.layers.flows && flowsData?.arcs?.length) {
      // Rotas como curvas planas (PathLayer): o arco em "grande círculo" passava por cima do polo e
      // era cortado na borda do mapa Mercator conforme o zoom.
      layers.push(new deck.PathLayer({
        id: "trade-flows",
        data: flowsData.arcs,
        pickable: true,
        getPath: d => flowCurve(d),
        getColor: [14, 116, 144, 200],
        getWidth: d => Math.min(5, 1.2 + Math.log1p(d.volume_t / 20000) * 0.6),
        widthUnits: "pixels",
        capRounded: true,
        jointRounded: true,
        autoHighlight: true,
        highlightColor: [217, 119, 6, 230],
        onHover: showTooltip,
        onClick: info => {
          const flow = info.object;
          if (!flow) return;
          if (flowsData.grain === "state") drillState(flow.origin_uf);
          else openMunicipality(flow.origin_code);
        },
      }));
    }

    const heat = deterHeatData?.frames[0];
    if (AppState.layers.deter && heat?.cells.length && deck.HeatmapLayer) {
      layers.push(new deck.HeatmapLayer({
        id: "deter-heat", data: heat.cells, radiusPixels: 42, aggregation: "SUM",
        colorDomain: [0, deterHeatData.max || 1], getPosition: d => d.position,
        getWeight: d => d.value ?? 0,
      }));
    }

    const deterPoints = visibleDeterPoints();
    if (AppState.layers.deter && deterPoints.length) {
      // Tamanho do hexágono acompanha o zoom (~18 px de largura na tela): fixo em km, ele virava
      // pontinho de longe e palito de perto.
      const hexRadius = Math.max(1500, Math.min(40000, metersPerPixel() * 9));
      hexZoomDrawn = currentView.zoom;
      if (AppState.hexMode && deck.HexagonLayer) {
        layers.push(new deck.HexagonLayer({
          id: "deter-hex",
          data: deterPoints,
          pickable: true,
          // 2D: hexágonos deitados e coloridos (vistos de cima, colunas em pé viravam manchas iguais).
          // 3D: colunas. Células menores: 12 km no Brasil, 6 km dentro de um estado (antes 18 km).
          extruded: !flatView(),
          opacity: flatView() ? 0.9 : 0.95,
          gpuAggregation: false,
          radius: hexRadius,
          coverage: 0.88,
          upperPercentile: 98,
          // Coluna mais alta = 4 larguras do hexágono: antes a altura não tinha limite e, de perto,
          // virava um palito fino e altíssimo.
          elevationScale: 1,
          elevationRange: [0, hexRadius * 8],
          autoHighlight: true,
          highlightColor: [20, 62, 42, 200],
          colorRange: HEX_DETER_RANGE,
          material: MATERIAL_3D,
          getPosition: d => [d.lon, d.lat],
          getElevationWeight: d => Math.max(0.05, d.area_km2 || 0.1),
          elevationAggregation: "SUM",
          getColorWeight: d => Math.max(0.05, d.area_km2 || 0.1),
          colorAggregation: "SUM",
          extensions: terrainExtensions,
          onHover: showTooltip,
        }));
      } else if (deterRise > 0 && !terrainMode) {
        // Colunas: raio e altura definidos em pixels de tela e convertidos para metros no zoom
        // atual, para continuarem legíveis tanto na visão Brasil quanto num município.
        const mpp = metersPerPixel();
        layers.push(new deck.ColumnLayer({
          id: "deter-columns",
          data: deterPoints,
          pickable: true,
          extruded: true,
          diskResolution: 12,
          radius: 2.6 * AppState.deterSize * mpp,
          elevationScale: mpp * deterRise * AppState.deterHeight,
          material: MATERIAL_3D,
          getPosition: d => [d.lon, d.lat],
          getElevation: deterColumnHeight,
          getFillColor: deterAlertColor,
          autoHighlight: true,
          highlightColor: [250, 204, 21, 255],
          onHover: showTooltip,
          onClick: info => AmbianceMap.compareAlert(info.object),
        }));
      } else {
        layers.push(new deck.ScatterplotLayer({
          id: "deter-alerts",
          data: deterPoints,
          pickable: true,
          radiusUnits: "pixels",
          radiusMinPixels: 2.5 * AppState.deterSize,
          radiusMaxPixels: 9 * AppState.deterSize,
          radiusScale: AppState.deterSize,
          extensions: terrainExtensions,
          getPosition: d => [d.lon, d.lat],
          getRadius: d => Math.min(9, 2.5 + Math.sqrt(d.area_km2 || 0.1) * 2.5),
          getFillColor: deterAlertColor,
          onHover: showTooltip,
          onClick: info => AmbianceMap.compareAlert(info.object),
        }));
      }
    }

    if (AppState.layers.fires && recentFires?.points.length) {
      layers.push(new deck.ScatterplotLayer({
        id: "recent-fires",
        data: recentFires.points,
        pickable: true,
        radiusUnits: "pixels",
        getRadius: 5,
        getPosition: point => [point.lon, point.lat],
        stroked: true,
        lineWidthUnits: "pixels",
        getLineWidth: 1.1,
        getLineColor: [111, 43, 20, 255],
        getFillColor: [249, 128, 35, 228],
        extensions: terrainExtensions,
        onHover: showTooltip,
        onClick: info => { if (info.object) showTooltip(info); },
      }));
    }

    if (AppState.layers.facilities && facilitiesData?.points?.length) {
      layers.push(AmbianceMap.facilityLayer(facilitiesData, terrainExtensions, showTooltip, drillState));
    }

    if (lastMunicipality?.code === AppState.selectedCode && lastMunicipality?.lon != null && lastMunicipality.lat != null && !terrainMode && !extrudeMun) {
      const data = [lastMunicipality];
      layers.push(new deck.ScatterplotLayer({
        id: "selected-municipality-marker", data,
        getPosition: d => [d.lon, d.lat], radiusUnits: "pixels", getRadius: 4,
        getFillColor: [20, 62, 42], stroked: true, getLineColor: [255, 254, 249],
        lineWidthUnits: "pixels", getLineWidth: 1.5,
      }), new deck.TextLayer({
        id: "selected-municipality-label", data,
        getPosition: d => [d.lon, d.lat], getText: d => d.municipio,
        // Abaixo e à esquerda do ponto: as rotas de exportação saem para cima/direita e a caixa,
        // à direita, cobria o começo delas (pareciam nascer da borda do rótulo).
        getTextAnchor: "end", getAlignmentBaseline: "top", getPixelOffset: [-7, 7], getSize: 13,
        getColor: [20, 62, 42], background: true,
        getBackgroundColor: [255, 254, 249, 240], backgroundPadding: [6, 4], fontWeight: 650,
        // Fonte do site (antes saía a fonte padrão do deck.gl, com cara de máquina de escrever)
        // e caracteres acentuados ("São Félix do Xingu").
        fontFamily: labelFontReady ? '"Plus Jakarta Sans", -apple-system, "Segoe UI", sans-serif'
          : '-apple-system, "Segoe UI", sans-serif',
        characterSet: "auto",
        getBorderColor: [20, 62, 42, 90], getBorderWidth: 1,
      }));
    }

    deckgl.setProps({layers});
  }

  function deterAlertClass(d) {
    const c = String(d.classname || "").toUpperCase();
    if (c.includes("QUEIM")) return "queimada";
    if (c.includes("DESMAT")) return "desmat";
    return "outros";
  }

  const DETER_COLORS = {queimada: [249, 115, 22, 215], desmat: [239, 68, 68, 230], outros: [168, 85, 247, 210]};
  function deterAlertColor(d) {
    return DETER_COLORS[deterAlertClass(d)];
  }

  // Filtra pelos tipos marcados no card; guarda o resultado para não refiltrar a cada quadro
  // da animação 2D/3D (e para o deck.gl ver o mesmo array e não recalcular atributos).
  let deterFilterCache = {source: null, key: "", points: []};
  function visibleDeterPoints() {
    const source = deterData?.points;
    if (!source?.length) return [];
    const classes = AppState.deterClasses;
    const key = ["desmat", "queimada", "outros"].filter(k => classes[k]).join(",");
    if (deterFilterCache.source !== source || deterFilterCache.key !== key) {
      const points = key === "desmat,queimada,outros" ? source : source.filter(d => classes[deterAlertClass(d)]);
      deterFilterCache = {source, key, points};
    }
    return deterFilterCache.points;
  }

  // Altura da coluna em "pixels": raiz da área (km²) para que alertas grandes não engulam o resto.
  function deterColumnHeight(d) {
    return Math.min(140, 6 + Math.sqrt(Math.max(0, d.area_km2 || 0)) * 22);
  }

  function metersPerPixel() {
    const lat = currentView.latitude ?? BRAZIL_2D.latitude;
    return 156543.03 * Math.cos(lat * Math.PI / 180) / Math.pow(2, currentView.zoom ?? BRAZIL_2D.zoom);
  }

  // Chamado a cada mudança de câmera: sobe/desce as colunas ao cruzar o limiar 2D/3D e
  // redesenha quando o zoom muda o bastante para alterar a escala metros/pixel.
  function syncDeter3d() {
    const want = (currentView.pitch ?? 0) >= 1;
    if (want !== deter3d) {
      deter3d = want;
      cancelAnimationFrame(deterRiseFrame);
      const from = deterRise;
      const to = want ? 1 : 0;
      const start = performance.now();
      const step = now => {
        const t = Math.min(1, (now - start) / EXTRUDE_MS);
        deterRise = from + (to - from) * (1 - Math.pow(1 - t, 3));
        if (AppState.layers.deter && deterData) drawLayers();
        if (t < 1) deterRiseFrame = requestAnimationFrame(step);
      };
      deterRiseFrame = requestAnimationFrame(step);
      return;
    }
    if (deterRise > 0 && AppState.layers.deter && deterData && !AppState.hexMode) {
      const key = Math.round((currentView.zoom ?? 0) * 4) + ":" + Math.round(currentView.latitude ?? 0);
      if (key !== deterZoomKey) {
        deterZoomKey = key;
        drawLayers();
      }
    }
  }

  function territoryBounds(uf) {
    const state = states?.features.find(feature => feature.properties.uf === uf);
    if (!state) return BRAZIL_BOUNDS;
    return geometryBounds(state.geometry);
  }

  // Limites do município a partir da malha já carregada (mesma lógica do estado).
  function municipalityBounds(code) {
    const feature = geojson?.features.find(f => String(f.properties?.codarea || "") === code);
    return feature ? geometryBounds(feature.geometry) : null;
  }

  function geometryBounds(geometry) {
    const coords = geometry.coordinates.flat(Infinity);
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < coords.length; i += 2) {
      bounds[0] = Math.min(bounds[0], coords[i]);
      bounds[1] = Math.min(bounds[1], coords[i + 1]);
      bounds[2] = Math.max(bounds[2], coords[i]);
      bounds[3] = Math.max(bounds[3], coords[i + 1]);
    }
    return bounds;
  }

  async function refreshRecentFires(force = false) {
    if (!AppState.layers.fires) {
      clearTimeout(fireTimer);
      fireRequest?.abort();
      fireScopeKey = null;
      if (recentFires) {
        recentFires = null;
        drawLayers();
      }
      return;
    }
    const code = AppState.selectedCode;
    const params = new URLSearchParams({hours: AppState.fireHours});
    if (AppState.uf) params.set("uf", AppState.uf);
    if (code) params.set("code", code);
    $("clear-fire-municipality").hidden = !code;
    $("recent-fire-scope").textContent = code
      ? `Município selecionado · IBGE ${code}` : AppState.uf || "Brasil";

    const key = params.toString();
    if (!force && key === fireScopeKey) return;
    clearTimeout(fireTimer);
    fireRequest?.abort();
    const request = new AbortController();
    fireRequest = request;
    const status = $("fire-map-status");
    if (key !== fireScopeKey) {
      fireScopeKey = key;
      recentFires = null;
      drawLayers();
      status.textContent = "Consultando focos do INPE…";
    }
    try {
      const response = await fetch(`/api/agro/focos-recentes?${key}`, {signal: request.signal, cache: "no-store"});
      if (!response.ok) throw new Error("Fonte indisponível");
      const payload = await response.json();
      if (request.signal.aborted) return;
      recentFires = payload;
      const count = payload.total > payload.points.length
        ? `${n(payload.points.length, 0)} de ${n(payload.total, 0)} focos`
        : `${n(payload.total, 0)} focos`;
      const warnings = [payload.stale && "Feed atrasado", payload.partial && "Cobertura parcial"].filter(Boolean);
      status.textContent = [`${count} · ${payload.hours} h`, `Feed INPE: ${fireDate(payload.published_at)}`, ...warnings].join(" · ");
      drawLayers();
    } catch {
      if (request.signal.aborted) return;
      const now = Date.now();
      if (recentFires && now - Date.parse(recentFires.fetched_at) <= 30 * 60_000) {
        const start = now - AppState.fireHours * 60 * 60_000;
        recentFires = {...recentFires, points: recentFires.points.filter(point => {
          const detectedAt = Date.parse(point.detected_at);
          return detectedAt >= start && detectedAt <= now;
        })};
        status.textContent = `Fonte indisponível · exibindo dados do feed de ${fireDate(recentFires.published_at)}`;
      } else {
        recentFires = null;
        status.textContent = "Focos recentes indisponíveis no INPE.";
      }
      drawLayers();
    } finally {
      if (!request.signal.aborted) {
        fireTimer = setTimeout(() => refreshRecentFires(true), 60_000);
      }
    }
  }

  async function refreshActiveLayers(autoFit = false) {
    refreshRecentFires();
    layersRequest?.abort();
    const request = new AbortController();
    layersRequest = request;
    const {uf, bioma, year, chain, facilityChain, metric, layers, flowCountry, deterHeat, aiMunicipalityCode} = AppState;
    const byState = !uf && !AppState.highlightCodes.length && !aiMunicipalityCode;
    const scope = {uf, bioma};
    const grain = byState ? "state" : "municipality";
    const annualScope = {...scope, year, strict_year: "1"};
    const tasks = {};
    if (year != null && layers.choro && metric) tasks.indicator = ["choropleth", {...annualScope, metric, grain, codes: aiMunicipalityCode}];
    if (year != null && layers.flows) tasks.flows = ["flows", {
      ...annualScope, product: chain, country: flowCountry, origin: AppState.selectedCode || "",
      // Só as maiores rotas: 15 no recorte geral; 20 quando um município está selecionado.
      grain: uf ? "municipality" : "state", limit: AppState.selectedCode ? 20 : 15,
    }];
    if (year != null && layers.deter) tasks.alerts = deterHeat
      ? ["deter-grid", {...annualScope, weight: deterHeat, code: AppState.selectedCode || ""}]
      : ["deter", {...annualScope, code: AppState.selectedCode || "", limit: 10000}];
    if (layers.facilities) tasks.facilities = ["facilities", {...scope, chain: facilityChain, grain, code: aiMunicipalityCode, limit: 10000}];

    const entries = Object.entries(tasks);
    if (entries.length) $("map-status").textContent = "Atualizando camadas…";
    const responses = await Promise.allSettled(entries.map(async ([, [name, params]]) => {
      const qs = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== ""));
      const res = await fetch(`/api/agro/${name}?${qs}`, {signal: request.signal});
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    }));
    if (request.signal.aborted) return;

    const results = Object.fromEntries(responses.map((response, index) => [entries[index][0], response.value]));
    choroData = results.indicator || null;
    flowsData = results.flows || null;
    deterData = deterHeat ? null : results.alerts || null;
    deterHeatData = deterHeat ? results.alerts || null : null;
    facilitiesData = results.facilities || null;

    const labels = {indicator: "Indicador", flows: "Fluxos", alerts: "Alertas", facilities: "Instalações"};
    const notes = entries.filter((_, index) => responses[index].status === "rejected")
      .map(([key]) => `${labels[key]} indisponíveis`);
    if (choroData && !choroData.count) notes.push(`Indicador sem registros em ${year}`);
    if (flowsData) {
      const scale = flowsData.grain === "state" ? "estados → países" : "municípios → países";
      $("flow-scope").textContent = flowsData.count ? `${n(flowsData.count, 0)} rotas em ${year} · ${scale} · Trase` : `Sem rotas em ${year} neste recorte.`;
      if (!flowsData.count) notes.push(`Sem fluxos em ${year}`);
    }
    $("flow-scope").hidden = !flowsData;
    const alertFrame = deterHeatData?.frames[0];
    // Texto curto; com município aberto, avisa que os alertas são só dele.
    const deterWhere = AppState.selectedCode ? " no município selecionado" : "";
    if (deterData) $("deter-scope").textContent = `${n(deterData.returned, 0)} alertas em ${year}${deterWhere}`;
    if (alertFrame) $("deter-scope").textContent = alertFrame.value == null ? `Sem alertas em ${year} neste recorte.`
      : `${n(alertFrame.records, 0)} alertas em ${year}${deterWhere}`;
    $("deter-scope").hidden = !deterData && !alertFrame;
    if (deterData?.total_alerts === 0 || (alertFrame && alertFrame.value == null)) notes.push(`Sem alertas registrados em ${year}`);
    $("facility-scope").hidden = !facilitiesData;
    if (facilitiesData) {
      $("facility-scope").textContent = `${n(facilitiesData.total, 0)} instalações neste recorte`;
      if (!facilitiesData.total) notes.push("Sem instalações cadastradas");
    }

    updateLegendAndUncertainty();
    renderRanking();
    drawLayers();
    $("map-status").textContent = notes.join(" · ") || (choroData
      ? `${n(choroData.count, 0)} ${byState ? "estados" : "municípios"} com registros`
      : uf ? "Clique no mapa para selecionar um município" : "Clique no mapa para selecionar um estado");
    if (autoFit) fitBbox(withRouteDestinations((bioma && choroData?.bbox) || territoryBounds(uf)));
  }

  // Com as rotas ligadas, o enquadramento inclui os países de destino: antes o mapa ficava no
  // estado e as linhas saíam da tela sem mostrar para onde vai a exportação.
  function withRouteDestinations(bbox) {
    if (!AppState.layers.flows || !flowsData?.arcs?.length || !bbox) return bbox;
    const out = [...bbox];
    for (const arc of flowsData.arcs) {
      for (const [lon, lat] of [arc.source, arc.target]) {
        out[0] = Math.min(out[0], lon); out[1] = Math.min(out[1], lat);
        out[2] = Math.max(out[2], lon); out[3] = Math.max(out[3], lat);
      }
    }
    return out;
  }

  function renderSparkline(series, metricKey) {
    const wrap = $("mun-sparkline");
    const pts = (series || [])
      .map(r => ({ano: r.ano, val: r[metricKey]}))
      .filter(p => p.val != null && Number.isFinite(Number(p.val)));
    if (pts.length < 2) {
      $("spark-title").textContent = "Série histórica";
      $("spark-range").textContent = "";
      wrap.innerHTML = "<p class='meta'>Sem série suficiente para esta métrica.</p>";
      return;
    }
    const vals = pts.map(p => Number(p.val));
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = maxV - minV || 1;
    const W = 280;
    const H = 64;
    const pad = 6;
    const coords = pts.map((p, i) => {
      const x = pad + (i / (pts.length - 1)) * (W - pad * 2);
      const y = H - pad - ((Number(p.val) - minV) / span) * (H - pad * 2);
      return [x, y];
    });
    const pathD = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const areaD = `${pathD} L${coords[coords.length - 1][0].toFixed(1)},${H - pad} L${coords[0][0].toFixed(1)},${H - pad} Z`;
    const last = coords[coords.length - 1];

    $("spark-title").textContent = `${choroData?.meta?.label?.split("(")[0]?.trim() || metricKey} (${pts[0].ano}–${pts[pts.length - 1].ano})`;
    $("spark-range").textContent = `${n(minV, 0)} – ${n(maxV, 0)}`;
    wrap.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="sparkFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#10b981" stop-opacity="0.45"/>
            <stop offset="100%" stop-color="#10b981" stop-opacity="0.02"/>
          </linearGradient>
        </defs>
        <path d="${areaD}" fill="url(#sparkFill)"/>
        <path d="${pathD}" fill="none" stroke="#10b981" stroke-width="2" stroke-linecap="round"/>
        <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.5" fill="#fcd34d"/>
      </svg>
    `;
  }

  async function openMunicipality(code, reloadFlows = true) {
    if (AppState.aiMunicipalityCode !== code) AppState.aiMunicipalityCode = "";
    AppState.selectedCode = code;
    refreshRecentFires();
    if (reloadFlows) {
      // Igual à passagem Brasil -> estado: o mapa foca no município e os alertas passam a ser só dele.
      if (AppState.layers.deter && !AppState.deterViewPinned) AppState.hexMode = false;
      const bounds = municipalityBounds(code);
      if (bounds) fitBbox(bounds, 11);
      syncUI();
    }
    drawLayers();
    if (reloadFlows && (AppState.layers.flows || AppState.layers.deter)) refreshActiveLayers(false);
    municipalityRequest?.abort();
    const request = new AbortController();
    municipalityRequest = request;
    let data;
    try {
      const args = new URLSearchParams({code, strict_year: "1"});
      if (AppState.year != null && AppState.layers.choro) args.set("year", AppState.year);
      else args.set("profile", "territory");
      const response = await fetch(`/api/agro/municipality?${args}`, {signal: request.signal});
      if (!response.ok) throw new Error("Detalhes municipais indisponíveis.");
      data = await response.json();
    } catch (error) {
      if (!request.signal.aborted) $("map-status").textContent = error.message;
      return;
    }
    if (request.signal.aborted || AppState.selectedCode !== code) return;
    lastMunicipality = data.municipality;
    const m = data.municipality;
    const s = data.snapshot || {};
    $("mun-title").textContent = m.municipio;
    $("mun-sub").textContent = [m.uf, data.effective_year, `IBGE ${m.code}`].filter(Boolean).join(" · ");
    const metric = data.effective_year != null ? meta.metrics[AppState.metric] : null;
    const inScope = !AppState.bioma || biomeKey(m.bioma || "") === biomeKey(AppState.bioma);
    const value = inScope ? s[AppState.metric] : null;
    $("mun-feature-label").textContent = metric?.label || "Bioma predominante";
    $("mun-feature-value").textContent = metric
      ? (!inScope ? "Fora do bioma selecionado" : value == null ? "Sem dados para o ano" : `${n(value)} ${metric.unit}`)
      : m.bioma || "Sem informação";
    $("mun-feature-source").textContent = metric?.source || `${n(m.area_km2)} km² · IBGE`;
    $("mun-method").href = "/metodologia" + (metric ? "#" + AppState.metric : "#indicadores");
    document.querySelector(".spark-card").hidden = !metric || !inScope;
    document.querySelector(".mun-details").hidden = !metric || !inScope;

    const kpis = [
      ["Rebanho (IBGE PPM)", s.ibge_bovinos_rebanho_cab != null ? `${n(s.ibge_bovinos_rebanho_cab, 0)} cab.` : "—"],
      ["Soja (IBGE PAM)", s.ibge_soja_producao_t != null ? `${n(s.ibge_soja_producao_t, 0)} t` : "—"],
      ["Desmat. (MapBiomas)", s.mapbiomas_desmatamento_ha != null ? `${n(s.mapbiomas_desmatamento_ha)} ha` : "—"],
      ["SEEG Agro / MUT (tCO2e)", `${s.seeg_emissao_agro_tco2e != null ? n(s.seeg_emissao_agro_tco2e, 0) : "—"} / ${s.seeg_emissao_mut_tco2e != null ? n(s.seeg_emissao_mut_tco2e, 0) : "—"}`],
      ["Exp. Bovinos / Soja 5a", `${s.trase_bovinos_exposicao_5a_ha != null ? n(s.trase_bovinos_exposicao_5a_ha) : "—"} / ${s.trase_soja_exposicao_5a_ha != null ? n(s.trase_soja_exposicao_5a_ha) : "—"} ha`],
      ["Frigoríficos / Silos", `${n(s.inst_bovinos_total || 0, 0)} / ${n(s.inst_soja_total || 0, 0)}`],
    ];
    $("mun-grid").innerHTML = kpis.map(([k, v]) => `<div class="kpi"><strong>${v}</strong><span>${k}</span></div>`).join("");

    if (metric && inScope) renderSparkline(data.series, AppState.metric);

    if (data.deter_recent?.length) {
      $("mun-deter").textContent = "Alertas por satélite desde 2023 (INPE): " + data.deter_recent
        .map(d => `${d.ano}: ${n(d.alertas, 0)} alertas (${n(d.area_km2)} km²)`)
        .join(" · ");
    } else {
      $("mun-deter").textContent = "Sem alertas por satélite registrados na base local desde 2023.";
    }
    $("mun-drawer").hidden = false;
    document.body.classList.add("municipality-open");
    syncUI();
    drawLayers();
  }

  // Liga/desliga a extrusão dos municípios junto com a câmera. A extrusão não convive com
  // "Satélite e relevo" (o TerrainLayer drapeja os polígonos), então o fundo volta para o claro.
  function setBasemap(mode) {
    if (!BASEMAPS[mode] || AppState.basemap === mode) return;
    AppState.basemap = mode;
    deckgl.setProps({mapStyle: BASEMAPS[mode]});
  }

  function canExtrudeMun() {
    return Boolean(AppState.layers.choro && AppState.metric);
  }

  function setMun3d(on) {
    const wasOn = AppState.extrudeMun;
    AppState.extrudeMun = Boolean(on);
    clearTimeout(leaving3dTimer);
    leaving3d = wasOn && !AppState.extrudeMun;
    clearTimeout(rising3dTimer);
    rising3d = !wasOn && AppState.extrudeMun;
    if (rising3d) {
      rising3dTimer = setTimeout(() => { rising3d = false; drawLayers(); }, EXTRUDE_MS + 50);
    }
    if (leaving3d) {
      // Depois que os blocos terminam de descer, volta ao polígono plano com contorno do 2D.
      leaving3dTimer = setTimeout(() => { leaving3d = false; drawLayers(); }, EXTRUDE_MS + 50);
    }
    if (AppState.extrudeMun && AppState.basemap === "terrain") setBasemap("light");
  }

  async function applyMapSpec(spec) {
    if (!spec) return;
    AppState.undoSnapshot = snapshotState();
    if (spec.metric || spec.show_flows || spec.show_deter || spec.show_facilities || spec.show_recent_fires) {
      AppState.layers = {choro: false, deter: false, flows: false, facilities: false, fires: false};
      AppState.flowCountry = "";
      AppState.uf = spec.uf || "";
      AppState.bioma = spec.bioma || "";
      clearMunicipality();
    }
    if (spec.metric && meta?.metrics?.[spec.metric]) selectMetric(spec.metric);
    if (spec.year || spec.deter_year) {
      AppState.year = spec.year || spec.deter_year;
      AppState.yearPinned = true;
    }
    if ("uf" in spec && (spec.uf || "") !== AppState.uf) {
      AppState.uf = spec.uf || "";
      clearMunicipality();
    }
    if ("bioma" in spec) AppState.bioma = spec.bioma || "";
    if (typeof spec.show_flows === "boolean") {
      AppState.layers.flows = spec.show_flows;
      if (spec.flow_product) AppState.chain = spec.flow_product;
    }
    if (typeof spec.show_deter === "boolean") {
      AppState.layers.deter = spec.show_deter;
      AppState.deterHeat = "";
      if (["hex", "points"].includes(spec.deter_mode)) {
        AppState.hexMode = spec.deter_mode === "hex";
        AppState.deterViewPinned = true;
      }
    }
    if (typeof spec.show_recent_fires === "boolean") {
      AppState.layers.fires = spec.show_recent_fires;
      if ([1, 6, 24].includes(spec.fire_hours)) AppState.fireHours = spec.fire_hours;
    }
    if (typeof spec.show_facilities === "boolean") AppState.layers.facilities = spec.show_facilities;
    if (["all", "soja", "bovinos"].includes(spec.facilities_chain)) AppState.facilityChain = spec.facilities_chain;
    AppState.highlightCodes = Array.isArray(spec.highlight_codes) ? spec.highlight_codes : [];
    // view_3d tem prioridade sobre basemap "terrain": a IA costuma mandar os dois juntos ao ler
    // "3D", mas relevo e municípios extrudados não funcionam ao mesmo tempo.
    if (["dark", "terrain", "light"].includes(spec.basemap) && !(spec.view_3d === true && spec.basemap === "terrain")) {
      setBasemap(spec.basemap);
      if (spec.basemap === "terrain") AppState.extrudeMun = false;
    }
    if (typeof spec.view_3d === "boolean") {
      setMun3d(spec.view_3d && canExtrudeMun());
      setView(spec.view_3d ? {pitch: 48, bearing: -12} : {pitch: 0, bearing: 0});
    }
    const code = /^\d{7}$/.test(spec.municipality_code || "") ? spec.municipality_code : "";
    if (code) {
      AppState.selectedCode = code;
      AppState.aiMunicipalityCode = code;
      const bounds = municipalityBounds(code);
      if (bounds) fitBbox(bounds, 11);
    }
    syncUI();
    await refreshActiveLayers(!code);
  }

  function renderAIResponse(data) {
    $("ai-answer").innerHTML = renderMarkdown(data.answer);
    const tablesWrap = $("ai-tables");
    tablesWrap.innerHTML = "";
    for (const tbl of (data.tables || [])) {
      if (!tbl.rows?.length) continue;
      const wrap = document.createElement("div");
      wrap.className = "table-wrap";
      const cols = tbl.columns.slice(0, 6);
      wrap.innerHTML = `<table><thead><tr>${cols.map(c => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead>` +
        `<tbody>${tbl.rows.slice(0, 10).map(r => `<tr>${cols.map(c => `<td>${escapeHtml(r[c] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
      tablesWrap.append(wrap);
    }

    const laws = data.sources || [];
    $("ai-laws-box").hidden = laws.length === 0;
    if (laws.length) {
      $("ai-laws-summary").textContent = `Fontes jurídicas (${laws.length} trechos)`;
      $("ai-laws").innerHTML = laws.map(s =>
        `<li>${s.label ? "[" + escapeHtml(s.label) + "] " : ""}<strong>${escapeHtml(s.title)}</strong>, art. ${escapeHtml(s.artigo)} — ` +
        `<a href="${escapeHtml(s.url)}" target="_blank" rel="noopener">fonte</a></li>`
      ).join("");
    }

    const calls = data.tool_calls || [];
    $("ai-sql-box").hidden = calls.length === 0;
    $("ai-sql").innerHTML = calls.map(c =>
      `<div class="sql-block"><strong>[${escapeHtml(c.label)}] ${escapeHtml(c.summary)} (${c.rows} linhas · ${c.seconds}s)</strong>\n${escapeHtml(c.output)}</div>`
    ).join("");

    $("ai-usage").textContent = `Tempo: ${data.seconds}s · Tokens: ${data.input_tokens} in / ${data.output_tokens} out · Domínio: ${data.domain}`;
    $("ai-result").hidden = false;
  }

  function renderHistory() {
    $("history-box").hidden = sessionHistory.length === 0;
    $("history-count").textContent = String(sessionHistory.length);
    $("history-list").replaceChildren(...sessionHistory.map(item => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.innerHTML = `<span>${escapeHtml(item.question.slice(0, 56))}${item.question.length > 56 ? "…" : ""}</span><strong>${escapeHtml(item.data.domain || "")}</strong>`;
      btn.addEventListener("click", async () => {
        $("question").value = item.question;
        renderAIResponse(item.data);
        if (item.data.map_spec) await applyMapSpec(item.data.map_spec);
      });
      li.append(btn);
      return li;
    }));
  }

  async function askAI(question) {
    $("mun-drawer").hidden = true;
    document.body.classList.remove("municipality-open");
    setPanel(true);
    switchTab("ai");
    $("ask-btn").disabled = true;
    const mode = $("ask-mode").value;
    $("ask-status").textContent = mode === "laws" ? "Buscando nas 29 leis…" : "Consultando PostgreSQL + Leis…";

    const viewContext = {
      preset: AppState.preset,
      chain: AppState.chain,
      uf: AppState.uf || null,
      bioma: AppState.bioma || null,
      year: AppState.year,
      metric: AppState.metric,
      selected_municipality: lastMunicipality && AppState.selectedCode
        ? {code: AppState.selectedCode, municipio: lastMunicipality.municipio, uf: lastMunicipality.uf}
        : null,
    };

    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({question, mode, domain: mode === "laws" ? "law" : "auto", k: 6, view_context: viewContext}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao consultar IA.");

      renderAIResponse(data);
      sessionHistory.unshift({question, data});
      if (sessionHistory.length > 12) sessionHistory.pop();
      renderHistory();

      if (data.map_spec) await applyMapSpec(data.map_spec);
      $("ask-status").textContent = "";
    } catch (err) {
      $("ask-status").textContent = err.message;
    } finally {
      $("ask-btn").disabled = false;
    }
  }

  function setupListeners() {
    document.querySelectorAll(".preset-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        selectMetric(THEMES[btn.dataset.preset][0]);
        refreshSelection();
      });
    });

    document.querySelectorAll(".tab-btn").forEach(btn => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    $("toggle-left").addEventListener("click", () => setPanel(false));
    $("reopen-left").addEventListener("click", () => setPanel(true));
    $("btn-presentation").addEventListener("click", () => {
      document.body.classList.add("presentation-mode");
      $("exit-presentation").hidden = false;
    });
    $("exit-presentation").addEventListener("click", () => {
      document.body.classList.remove("presentation-mode");
      $("exit-presentation").hidden = true;
    });

    $("chain-select").addEventListener("change", () => {
      AppState.chain = $("chain-select").value;
      refreshSelection();
    });
    $("facility-chain").addEventListener("change", () => {
      AppState.facilityChain = $("facility-chain").value;
      refreshSelection();
    });
    $("bioma-select").addEventListener("change", () => {
      AppState.bioma = $("bioma-select").value;
      refreshSelection(true);
    });
    $("uf-select").addEventListener("change", () => {
      drillState($("uf-select").value);
    });

    $("year-slider").addEventListener("input", () => {
      const year = yearOptions[Number($("year-slider").value)];
      $("year-label").textContent = year;
      $("year-select").value = year;
      $("year-slider").setAttribute("aria-valuetext", year);
    });
    function refreshSelection(fit = false) {
      syncUI();
      refreshActiveLayers(fit);
      if (AppState.selectedCode && !$("mun-drawer").hidden) openMunicipality(AppState.selectedCode, false);
    }
    function changeYear(event) {
      const selector = event.currentTarget;
      AppState.year = selector.id === "year-slider" ? yearOptions[Number(selector.value)] : Number(selector.value);
      AppState.yearPinned = true;
      refreshSelection();
    }
    $("year-slider").addEventListener("change", changeYear);
    $("year-select").addEventListener("change", changeYear);

    $("metric-select").addEventListener("change", () => {
      selectMetric($("metric-select").value);
      refreshSelection();
    });
    $("toggle-choro").addEventListener("change", () => {
      AppState.layers.choro = $("toggle-choro").checked;
      if (AppState.layers.choro) AppState.deterHeat = "";
      refreshSelection();
    });
    // Uma escolha só para o usuário: hexágonos, pontos (colunas no 3D) ou mapa de calor.
    $("deter-view").addEventListener("change", () => {
      const view = $("deter-view").value;
      const heat = view.startsWith("heat-") ? view.slice(5) : "";
      const heatChanged = heat !== AppState.deterHeat;
      AppState.deterHeat = heat;
      AppState.hexMode = view === "hex";
      AppState.deterViewPinned = true;
      if (heat) AppState.layers.choro = false;
      // Mapa de calor vem de outra consulta; pontos e hexágonos usam os mesmos dados já carregados.
      if (heatChanged) { refreshSelection(); return; }
      syncUI();
      drawLayers();
    });
    for (const box of document.querySelectorAll("[data-deter-class]")) {
      box.addEventListener("change", () => {
        AppState.deterClasses = {...AppState.deterClasses, [box.dataset.deterClass]: box.checked};
        drawLayers();
      });
    }
    $("deter-size").addEventListener("input", () => {
      AppState.deterSize = Number($("deter-size").value);
      syncUI();
      drawLayers();
    });
    $("deter-height").addEventListener("input", () => {
      AppState.deterHeight = Number($("deter-height").value);
      syncUI();
      drawLayers();
    });
    $("deter-cam-2d").addEventListener("click", () => $("cam-2d").click());
    $("deter-cam-3d").addEventListener("click", () => $("cam-3d").click());
    $("toggle-deter").addEventListener("change", () => {
      AppState.layers.deter = $("toggle-deter").checked;
      if (!AppState.layers.deter) AppState.deterHeat = "";
      refreshSelection();
    });
    function setRecentFires(enabled) {
      AppState.layers.fires = enabled;
      refreshSelection();
    }
    $("toggle-recent-fires").addEventListener("change", event => setRecentFires(event.target.checked));
    $("show-recent-fires").addEventListener("click", () => {
      setRecentFires(!AppState.layers.fires);
      if (AppState.layers.fires) {
        setPanel(true);
        switchTab("layers");
      }
    });
    $("recent-fire-hours").addEventListener("change", event => {
      AppState.fireHours = Number(event.target.value);
      syncUI();
      refreshRecentFires();
    });
    $("clear-fire-municipality").addEventListener("click", () => {
      clearMunicipality();
      refreshSelection();
    });

    $("toggle-flows").addEventListener("change", () => {
      AppState.layers.flows = $("toggle-flows").checked;
      refreshSelection(AppState.layers.flows);
    });
    $("flow-country").addEventListener("change", () => {
      AppState.flowCountry = $("flow-country").value;
      if (AppState.layers.flows) refreshActiveLayers(false);
    });
    $("toggle-facilities").addEventListener("change", () => {
      AppState.layers.facilities = $("toggle-facilities").checked;
      refreshSelection();
    });

    $("basemap-mode").addEventListener("change", () => {
      AppState.basemap = $("basemap-mode").value;
      deckgl.setProps({mapStyle: BASEMAPS[AppState.basemap] || BASEMAPS.dark});
      if (AppState.basemap === "terrain") {
        AppState.extrudeMun = false;
        setView({pitch: 56, zoom: Math.max(currentView.zoom || 4, 5.2)});
      }
      syncUI();
      drawLayers();
    });
    $("toggle-extrude-mun").addEventListener("change", () => {
      setMun3d($("toggle-extrude-mun").checked);
      if (AppState.extrudeMun && (currentView.pitch || 0) < 30) setView({pitch: 48});
      syncUI();
      drawLayers();
    });
    $("toggle-hex-mode").addEventListener("change", () => {
      AppState.hexMode = $("toggle-hex-mode").checked;
      AppState.deterViewPinned = true;
      syncUI();
      drawLayers();
    });

    // O botão 3D também levanta os municípios quando há estado + indicador; o 2D achata de volta.
    // Sempre redesenha: os hexágonos deitam no 2D e viram colunas no 3D.
    $("cam-2d").addEventListener("click", () => {
      setView({pitch: 0, bearing: 0});
      lastFlat = true;
      if (AppState.extrudeMun) {
        setMun3d(false);
        syncUI();
      }
      drawLayers();
    });
    $("cam-3d").addEventListener("click", () => {
      setView({pitch: 48, bearing: -12});
      lastFlat = false;
      if (canExtrudeMun() && !AppState.extrudeMun) {
        setMun3d(true);
        syncUI();
      }
      drawLayers();
    });
    $("zoom-in").addEventListener("click", () => setView({zoom: currentView.zoom + 1}));
    $("zoom-out").addEventListener("click", () => setView({zoom: Math.max(0, currentView.zoom - 1)}));
    $("reset-view").addEventListener("click", () => {
      AppState.bioma = "";
      AppState.highlightCodes = [];
      setView(brazilView());
      drillState("");
    });
    $("clear-filters").addEventListener("click", () => {
      selectMetric("");
      Object.assign(AppState, {
        year: null, yearPinned: false, bioma: "", chain: "soja", facilityChain: "all",
        flowCountry: "", deterHeat: "", fireHours: 6, highlightCodes: [], undoSnapshot: null,
        deterClasses: {desmat: true, queimada: true, outros: true}, deterSize: 1, deterHeight: 1,
        deterViewPinned: false,
        layers: {choro: false, deter: false, flows: false, facilities: false, fires: false},
      });
      $("mun-search").value = "";
      drillState("");
    });

    $("toggle-caveat").addEventListener("click", () => {
      const box = $("ub-caveat");
      box.hidden = !box.hidden;
      $("legend-card").classList.toggle("is-open", !box.hidden);  // legenda compacta; detalhes no "i"
      $("toggle-caveat").setAttribute("aria-expanded", String(!box.hidden));
    });

    // Busca autocomplete de municípios
    $("mun-search").addEventListener("input", () => {
      clearTimeout(searchTimer);
      const q = $("mun-search").value.trim();
      const box = $("mun-search-results");
      if (q.length < 2) {
        box.hidden = true;
        return;
      }
      searchTimer = setTimeout(async () => {
        try {
          const searchQs = new URLSearchParams({q});
          if (AppState.uf) searchQs.set("uf", AppState.uf);
          if (AppState.bioma) searchQs.set("bioma", AppState.bioma);
          const res = await fetch(`/api/agro/search?${searchQs}`);
          if (!res.ok) return;
          const {results} = await res.json();
          if (!results?.length) {
            const scopeHint = AppState.uf || AppState.bioma ? " neste recorte (UF/bioma)" : "";
            box.innerHTML = `<div class='search-item'><span>Nenhum município encontrado${scopeHint}</span></div>`;
            box.hidden = false;
            return;
          }
          box.replaceChildren(...results.map(item => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "search-item";
            btn.innerHTML = `<strong>${escapeHtml(item.municipio)} (${escapeHtml(item.uf)})</strong><span>${escapeHtml(item.bioma || item.code)}</span>`;
            btn.addEventListener("click", () => {
              box.hidden = true;
              $("mun-search").value = `${item.municipio} (${item.uf})`;
              if (AppState.bioma && item.bioma && biomeKey(item.bioma) !== biomeKey(AppState.bioma)) {
                AppState.bioma = "";
              }
              if (AppState.uf !== item.uf) drillState(item.uf, false);
              openMunicipality(item.code);
              if (item.lon && item.lat) setView({longitude: item.lon, latitude: item.lat, zoom: 8});
            });
            return btn;
          }));
          box.hidden = false;
        } catch {
          box.hidden = true;
        }
      }, 220);
    });
    document.addEventListener("click", e => {
      if (!e.target.closest(".search-wrap")) $("mun-search-results").hidden = true;
    });

    $("mun-close").addEventListener("click", () => {
      clearMunicipality();
      if (AppState.layers.deter && !AppState.deterViewPinned) AppState.hexMode = !AppState.uf;
      syncUI();
      // Volta ao recorte anterior (estado ou Brasil), com os alertas de todo o território.
      fitBbox(territoryBounds(AppState.uf));
      if (AppState.layers.flows || AppState.layers.deter) refreshActiveLayers(false);
      else refreshRecentFires();
      drawLayers();
    });
    $("mun-ask-ai").addEventListener("click", () => {
      if (!lastMunicipality) return;
      const m = lastMunicipality;
      const q = `Faça uma análise socioambiental completa de ${m.municipio} (${m.uf}, IBGE ${m.code}) cruzando IBGE, MapBiomas, SEEG, Trase e alertas INPE DETER recentes, e indique quais obrigações do Código Florestal se aplicam ao bioma ${m.bioma || ""}.`;
      $("question").value = q;
      askAI(q);
    });

    $("undo-ai-spec").addEventListener("click", async () => {
      const snap = AppState.undoSnapshot;
      if (!snap) return;
      if (snap.uf !== AppState.uf) clearMunicipality();
      Object.assign(AppState, snap);
      AppState.undoSnapshot = null;
      deckgl.setProps({mapStyle: BASEMAPS[AppState.basemap] || BASEMAPS.dark});
      syncUI();
      await refreshActiveLayers(true);
    });

    $("question").addEventListener("keydown", e => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        $("ask-form").requestSubmit();
      }
    });
    $("ask-form").addEventListener("submit", e => {
      e.preventDefault();
      const q = $("question").value.trim();
      if (q) askAI(q);
    });
    document.querySelectorAll(".chip").forEach(btn => {
      btn.addEventListener("click", () => {
        $("question").value = btn.dataset.q;
        askAI(btn.dataset.q);
      });
    });
  }

  async function init() {
    setPanel(!matchMedia("(max-width: 650px)").matches);
    void AmbianceMap.loadTerritoryNames();
    $("map-canvas").addEventListener("pointerleave", () => showTooltip(null));
    deckgl = new deck.DeckGL({
      container: "map-canvas",
      mapLib: maplibregl,
      mapStyle: BASEMAPS.light,
      initialViewState: brazilView(),
      controller: {maxPitch: 75},
      effects: [makeLighting()],
      onViewStateChange: ({viewState: raw, width, height}) => {
        const viewState = clampView(raw, width ?? raw.width ?? $("map-canvas").clientWidth,
          height ?? raw.height ?? $("map-canvas").clientHeight);
        currentView = {
          longitude: viewState.longitude,
          latitude: viewState.latitude,
          zoom: viewState.zoom,
          pitch: viewState.pitch,
          bearing: viewState.bearing,
        };
        $("cam-2d").setAttribute("aria-pressed", String(viewState.pitch < 1));
        $("cam-3d").setAttribute("aria-pressed", String(viewState.pitch >= 1));
        syncDeter3d();
        if ((viewState.pitch < 1) !== lastFlat) { lastFlat = viewState.pitch < 1; drawLayers(); }
        if (AppState.layers.deter && AppState.hexMode && Math.abs(viewState.zoom - hexZoomDrawn) > 0.6) {
          clearTimeout(hexRedrawTimer);
          hexRedrawTimer = setTimeout(drawLayers, 180);
        }
        return viewState === raw ? undefined : viewState;
      },
      layers: [],
    });
    // A caixa do rótulo é medida com a fonte disponível na hora; se a fonte do site chega depois,
    // o texto saía cortado. Redesenha quando ela terminar de carregar.
    document.fonts?.load('650 13px "Plus Jakarta Sans"').then(() => { labelFontReady = true; drawLayers(); }).catch(() => {});
    // Sem cópias do mundo lado a lado no mapa-base (o deck.gl já não repete as camadas).
    deckgl.getMapboxMap?.()?.setRenderWorldCopies?.(false);

    for (const help of document.querySelectorAll(".explore-layer-help")) {
      help.addEventListener("pointerleave", () => help.classList.remove("help-dismissed"));
      help.addEventListener("focusout", () => help.classList.remove("help-dismissed"));
      help.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          help.open = false;
          help.classList.add("help-dismissed");
        }
      });
    }
    setupListeners();
    syncUI();

    const scope = new URLSearchParams(location.search);
    if (scope.get("focos") === "1") {
      AppState.layers.fires = true;
      switchTab("layers");
      syncUI();
      refreshRecentFires();
    }

    try {
      const [metaRes, geoRes, stateShapes] = await Promise.all([
        fetch("/api/agro/meta").catch(() => null),
        fetch("/api/agro/geojson").catch(() => null),
        AmbianceMap.loadStates().catch(() => null),
      ]);
      states = stateShapes;
      if (geoRes?.ok) geojson = await geoRes.json();
      if (!metaRes?.ok) {
        if (states?.features.some(feature => feature.properties.uf === scope.get("uf"))) {
          AppState.uf = scope.get("uf");
        }
        if (/^\d{7}$/.test(scope.get("code") || "")) AppState.selectedCode = scope.get("code");
        syncUI();
        drawLayers();
        refreshRecentFires();
        $("map-status").textContent = "Indicadores históricos indisponíveis.";
        return;
      }
      meta = await metaRes.json();

      $("metric-select").replaceChildren(
        new Option("Nenhum indicador", ""),
        ...[...document.querySelectorAll(".preset-btn")].map(button => {
          const group = document.createElement("optgroup");
          group.label = button.textContent;
          group.append(...THEMES[button.dataset.preset].map(key => new Option(meta.metrics[key].label, key)));
          return group;
        })
      );
      const stateNames = new Map((states?.features || []).map(feature => [feature.properties.uf, feature.properties.name]));
      $("uf-select").replaceChildren(new Option("Brasil", ""), ...meta.ufs.map(u => new Option(stateNames.get(u) || u, u)));
      $("flow-country").replaceChildren(new Option("Todos os destinos", ""),
        ...Object.entries(meta.flow_countries).sort((a, b) => a[1].localeCompare(b[1], "pt-BR"))
          .map(([id, name]) => new Option(name, id)));

      const metric = scope.get("metric") || "";
      const requestedUF = scope.get("uf");
      const requestedYear = Number(scope.get("year"));
      const requestedBioma = scope.get("bioma");
      const chain = scope.get("flow") || /^flows_(soja|bovinos)$/.exec(metric)?.[1];
      if (meta.ufs.includes(requestedUF)) AppState.uf = requestedUF;
      if (meta.biomes.includes(requestedBioma)) AppState.bioma = requestedBioma;
      if (Number.isInteger(requestedYear) && requestedYear >= 1985 && requestedYear <= 2100) {
        AppState.year = requestedYear;
        AppState.yearPinned = true;
      }
      if (Object.hasOwn(meta.metrics, metric)) selectMetric(metric);
      if (chain === "soja" || chain === "bovinos") {
        AppState.chain = chain;
        AppState.layers.flows = true;
      }
      if (metric === "deter_count" || metric === "deter_area") {
        AppState.layers.deter = true;
        AppState.deterHeat = metric === "deter_count" ? "count" : "area";
      }
      syncUI();
      await refreshActiveLayers(true);
      const code = scope.get("code");
      if (code && /^\d{7}$/.test(code)) await openMunicipality(code);
    } catch (err) {
      $("map-status").textContent = `Erro na inicialização: ${err.message}`;
    }
  }

  window.addEventListener("DOMContentLoaded", init);
})();
