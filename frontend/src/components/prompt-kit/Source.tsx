import React, { createContext, useContext, useState } from "react";
import { ExternalLink } from "lucide-react";
import type { ChatMessage } from "../../types";

export type AmbianceSourceId =
  | "mapbiomas"
  | "ibge"
  | "inpe"
  | "seeg"
  | "trase"
  | "comex"
  | "firms"
  | "planalto";

export interface AmbianceSourceBadge {
  key: string;
  sourceId: AmbianceSourceId;
  href: string;
  domain: string;
  label: string;
  title: string;
  description: string;
}

interface CatalogEntry {
  sourceId: AmbianceSourceId;
  href: string;
  domain: string;
  shortLabel: string;
  title: string;
  description: string;
  color: string;
}

export const AMBIANCE_SOURCE_CATALOG: Record<AmbianceSourceId, CatalogEntry> = {
  mapbiomas: {
    sourceId: "mapbiomas",
    href: "https://brasil.mapbiomas.org/",
    domain: "brasil.mapbiomas.org",
    shortLabel: "MapBiomas",
    title: "MapBiomas Brasil (Coleção 11)",
    description:
      "Mapeamento anual da cobertura e uso da terra em resolução de 30 m e alertas/estatísticas de supressão por município.",
    color: "#15803d",
  },
  ibge: {
    sourceId: "ibge",
    href: "https://sidra.ibge.gov.br/",
    domain: "sidra.ibge.gov.br",
    shortLabel: "IBGE",
    title: "IBGE · SIDRA (PAM e PPM)",
    description:
      "Estatísticas municipais oficiais de Produção Agrícola Municipal (soja) e Pesquisa da Pecuária Municipal (rebanho bovino).",
    color: "#1d4ed8",
  },
  inpe: {
    sourceId: "inpe",
    href: "https://terrabrasilis.dpi.inpe.br/",
    domain: "terrabrasilis.dpi.inpe.br",
    shortLabel: "INPE DETER",
    title: "INPE TerraBrasilis (DETER)",
    description:
      "Sistema oficial de detecção rápida de desmatamento e degradação florestal por satélite em tempo quase real.",
    color: "#b45309",
  },
  seeg: {
    sourceId: "seeg",
    href: "https://seeg.eco.br/",
    domain: "seeg.eco.br",
    shortLabel: "SEEG",
    title: "SEEG Brasil · Coleção 14",
    description:
      "Sistema de Estimativas de Emissões e Remoções de Gases de Efeito Estufa em tCO2e (GWP-AR5) por setor e município.",
    color: "#0f766e",
  },
  trase: {
    sourceId: "trase",
    href: "https://trase.earth/",
    domain: "trase.earth",
    shortLabel: "Trase",
    title: "Trase Earth (Soja & Bovinos)",
    description:
      "Rastreabilidade subnacional de cadeias agropecuárias, logística de exportação e exposição territorial de 5 anos.",
    color: "#0369a1",
  },
  comex: {
    sourceId: "comex",
    href: "https://comexstat.mdic.gov.br/",
    domain: "comexstat.mdic.gov.br",
    shortLabel: "Comex Stat",
    title: "MDIC Comex Stat",
    description:
      "Base oficial brasileira de estatísticas de comércio exterior por produto (SH4) e município de domicílio fiscal.",
    color: "#4338ca",
  },
  firms: {
    sourceId: "firms",
    href: "https://firms.modaps.eosdis.nasa.gov/",
    domain: "firms.modaps.eosdis.nasa.gov",
    shortLabel: "NASA FIRMS",
    title: "NASA FIRMS (Focos de Calor)",
    description:
      "Monitoramento global de focos de calor ativos por sensores VIIRS e MODIS para detecção de incêndios recentes.",
    color: "#c2410c",
  },
  planalto: {
    sourceId: "planalto",
    href: "https://www.planalto.gov.br/ccivil_03/legis.htm",
    domain: "www.planalto.gov.br",
    shortLabel: "Planalto",
    title: "Legislação Ambiental Federal (Planalto)",
    description:
      "Texto compilado oficial das 29 normas ambientais federais brasileiras (Código Florestal, Lei de Crimes Ambientais, CAR).",
    color: "#14532d",
  },
};

const SourceBadgeSvg: React.FC<{ sourceId: AmbianceSourceId }> = ({ sourceId }) => {
  const color = AMBIANCE_SOURCE_CATALOG[sourceId].color;
  switch (sourceId) {
    case "mapbiomas":
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <circle cx="8" cy="8" r="7" fill={color} />
          <path d="M8 3.5c2 1.8 3 3.7 3 5.4a3 3 0 1 1-6 0c0-1.7 1-3.6 3-5.4z" fill="#ffffff" />
        </svg>
      );
    case "ibge":
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <rect x="1" y="1" width="14" height="14" rx="3.5" fill={color} />
          <path d="M4 11V8m4 3V5m4 6V6.5" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case "inpe":
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <circle cx="8" cy="8" r="7" fill={color} />
          <circle cx="8" cy="8" r="2.2" fill="#ffffff" />
          <ellipse cx="8" cy="8" rx="5.5" ry="2.2" fill="none" stroke="#ffffff" strokeWidth="1.1" transform="rotate(-28 8 8)" />
        </svg>
      );
    case "seeg":
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <circle cx="8" cy="8" r="7" fill={color} />
          <path d="M4.8 10.2h6a1.9 1.9 0 0 0 .2-3.8A2.8 2.8 0 0 0 5.6 6a2.1 2.1 0 0 0-.8 4.2z" fill="#ffffff" />
        </svg>
      );
    case "trase":
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <rect x="1" y="1" width="14" height="14" rx="4" fill={color} />
          <path d="M4 10.5Q8 4.5 12 6.5" fill="none" stroke="#ffffff" strokeWidth="1.7" strokeLinecap="round" />
          <circle cx="4" cy="10.5" r="1.4" fill="#ffffff" />
          <circle cx="12" cy="6.5" r="1.4" fill="#ffffff" />
        </svg>
      );
    case "comex":
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <rect x="1" y="1" width="14" height="14" rx="3.5" fill={color} />
          <path d="M4 6h8m-2-2 2 2-2 2M12 10H4m2 2-2-2 2-2" fill="none" stroke="#ffffff" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "firms":
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <circle cx="8" cy="8" r="7" fill={color} />
          <path d="M8.5 3.3c1.6 1.8 2.5 3.4 2.5 5a3 3 0 1 1-6 0c0-1.1.5-2.1 1.4-3-.1 1 .4 1.7 1.1 1.7.8 0 1-1.3 1-3.7z" fill="#ffffff" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <circle cx="8" cy="8" r="7" fill={color} />
          <path d="M8 3.6v7.8M5 12h6M4.8 6.2h6.4" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
  }
};

export const SourceIcon: React.FC<{ domain: string; sourceId: AmbianceSourceId }> = ({
  domain,
  sourceId,
}) => {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span className="pk-source-favicon-fallback" aria-hidden="true">
        <SourceBadgeSvg sourceId={sourceId} />
      </span>
    );
  }
  return (
    <span className="pk-source-favicon-wrap" aria-hidden="true">
      <img
        src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`}
        alt=""
        width={14}
        height={14}
        className="pk-source-favicon-img"
        onError={() => setFailed(true)}
      />
    </span>
  );
};

interface SourceContextValue {
  href: string;
}

const SourceContext = createContext<SourceContextValue>({ href: "#" });

export const Source: React.FC<{
  href: string;
  children: React.ReactNode;
  className?: string;
}> = ({ href, children, className = "" }) => (
  <SourceContext.Provider value={{ href }}>
    <span className={`pk-source ${className}`}>{children}</span>
  </SourceContext.Provider>
);

export const SourceTrigger: React.FC<{
  label?: string | number;
  showFavicon?: boolean;
  domain?: string;
  sourceId?: AmbianceSourceId;
  className?: string;
}> = ({ label, showFavicon = true, domain, sourceId = "planalto", className = "" }) => {
  const { href } = useContext(SourceContext);
  const resolvedDomain = domain || (() => {
    try {
      return new URL(href).hostname;
    } catch {
      return AMBIANCE_SOURCE_CATALOG[sourceId].domain;
    }
  })();

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`pk-source-trigger ${className}`}
    >
      {showFavicon && <SourceIcon domain={resolvedDomain} sourceId={sourceId} />}
      {label !== undefined && <span className="pk-source-label">{label}</span>}
    </a>
  );
};

export const SourceContent: React.FC<{
  title: string;
  description: string;
  domain?: string;
  sourceId?: AmbianceSourceId;
  className?: string;
}> = ({ title, description, domain, sourceId = "planalto", className = "" }) => {
  const { href } = useContext(SourceContext);
  const resolvedDomain = domain || (() => {
    try {
      return new URL(href).hostname;
    } catch {
      return AMBIANCE_SOURCE_CATALOG[sourceId].domain;
    }
  })();

  return (
    <div className={`pk-source-content ${className}`} role="tooltip">
      <div className="pk-source-content-head">
        <SourceIcon domain={resolvedDomain} sourceId={sourceId} />
        <span className="pk-source-domain">{resolvedDomain}</span>
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="pk-source-open"
          aria-label={`Abrir ${title}`}
        >
          <ExternalLink size={12} aria-hidden="true" />
        </a>
      </div>
      <strong className="pk-source-title">{title}</strong>
      <p className="pk-source-desc">{description}</p>
    </div>
  );
};

function detectSourceIds(blob: string): AmbianceSourceId[] {
  const s = blob.toLowerCase();
  const out: AmbianceSourceId[] = [];
  if (/mapbiomas|desmat|floresta|pastagem|land_cover|agropecuar/.test(s)) out.push("mapbiomas");
  if (/ibge|sidra|rebanho|bovino|pam|ppm|soja_producao/.test(s)) out.push("ibge");
  if (/inpe|deter|terrabrasilis|prodes|alerta/.test(s)) out.push("inpe");
  if (/seeg|emissao|emissões|tco2e|gwp/.test(s)) out.push("seeg");
  if (/trase|fluxo|exposicao|exposição|rastread/.test(s)) out.push("trase");
  if (/comex|exporta|mdic|sh4/.test(s)) out.push("comex");
  if (/firms|nasa|foco|queimad|fogo/.test(s)) out.push("firms");
  return out;
}

export function resolveMessageSources(msg: ChatMessage): AmbianceSourceBadge[] {
  const badges: AmbianceSourceBadge[] = [];
  const seenAgro = new Set<AmbianceSourceId>();

  const addAgro = (id: AmbianceSourceId) => {
    if (seenAgro.has(id) || id === "planalto") return;
    seenAgro.add(id);
    const meta = AMBIANCE_SOURCE_CATALOG[id];
    badges.push({
      key: `agro-${id}`,
      sourceId: id,
      href: meta.href,
      domain: meta.domain,
      label: meta.shortLabel,
      title: meta.title,
      description: meta.description,
    });
  };

  if (msg.summary?.source) {
    detectSourceIds(msg.summary.source).forEach(addAgro);
  }
  if (msg.temporal?.source || msg.temporal?.metric) {
    detectSourceIds(`${msg.temporal?.source ?? ""} ${msg.temporal?.metric ?? ""}`).forEach(addAgro);
  }
  if (msg.tables) {
    for (const tb of msg.tables) {
      detectSourceIds(`${tb.purpose ?? ""} ${tb.columns?.join(" ") ?? ""}`).forEach(addAgro);
    }
  }
  if (msg.mapSpec) {
    detectSourceIds(JSON.stringify(msg.mapSpec)).forEach(addAgro);
  }
  if (msg.toolCalls) {
    for (const tc of msg.toolCalls) {
      if (tc.name === "generate_report") {
        (["mapbiomas", "ibge", "inpe", "seeg", "trase"] as AmbianceSourceId[]).forEach(addAgro);
      } else {
        detectSourceIds(`${tc.summary ?? ""} ${tc.label ?? ""} ${tc.name ?? ""}`).forEach(addAgro);
      }
    }
  }
  if (msg.report) {
    (["mapbiomas", "ibge", "inpe", "seeg", "trase"] as AmbianceSourceId[]).forEach(addAgro);
  }

  if (msg.sources && msg.sources.length > 0) {
    msg.sources.forEach((s, idx) => {
      const href = s.url || AMBIANCE_SOURCE_CATALOG.planalto.href;
      let domain = AMBIANCE_SOURCE_CATALOG.planalto.domain;
      try {
        domain = new URL(href).hostname;
      } catch {
        domain = AMBIANCE_SOURCE_CATALOG.planalto.domain;
      }
      const shortLaw =
        s.title.length > 26 ? `${s.title.slice(0, 24)}…` : s.title;
      badges.push({
        key: `law-${idx}-${s.label ?? idx}`,
        sourceId: "planalto",
        href,
        domain,
        label: s.artigo ? `${shortLaw} · Art. ${s.artigo}` : shortLaw,
        title: `${s.label ? `[${s.label}] ` : ""}${s.title}${s.artigo ? ` · Art. ${s.artigo}` : ""}`,
        description:
          (s.excerpt || "").trim() || AMBIANCE_SOURCE_CATALOG.planalto.description,
      });
    });
  }

  return badges;
}
