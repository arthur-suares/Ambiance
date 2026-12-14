import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";

const BACKEND_URL = process.env.AMBIANCE_BACKEND_URL || "http://127.0.0.1:8000";
const MAPBIOMAS_API = "https://prd.plataforma.mapbiomas.org/api/v1/brazil/maps/map";
const MAPBIOMAS_PIXELS = [
  3, 6, 4, 7, 5, 49, 12, 77, 11, 84, 50, 32, 29, 15, 39, 20,
  40, 62, 41, 46, 47, 35, 48, 9, 21, 23, 24, 30, 75, 91, 25, 33, 31,
];

interface CachedTile {
  url: string;
  expiresAt: number;
}

const tileCache = new Map<string, CachedTile>();

function mapbiomasMiddleware() {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url || !req.url.startsWith("/api/mapbiomas-tiles")) {
      return next();
    }

    const parsed = new URL(req.url, "http://127.0.0.1");
    const yearParam = Number(parsed.searchParams.get("year") ?? "2025");
    const year = Number.isFinite(yearParam) ? Math.min(2025, Math.max(1985, Math.trunc(yearParam))) : 2025;
    const rawClasses = (parsed.searchParams.get("classes") ?? "")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);

    // 1. Try live Ambiance backend endpoint first when available
    try {
      const backendQs = new URLSearchParams({ year: String(year) });
      if (rawClasses.length > 0) backendQs.set("classes", rawClasses.join(","));
      const localRes = await fetch(`${BACKEND_URL}/api/agro/mapbiomas-tiles?${backendQs.toString()}`, {
        signal: AbortSignal.timeout(4500),
      });
      if (localRes.ok) {
        const body = await localRes.text();
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(body);
        return;
      }
    } catch {
      // Fall back to direct MapBiomas public API when backend is offline
    }

    const pixels = rawClasses.length > 0
      ? MAPBIOMAS_PIXELS.filter((id) => rawClasses.includes(id))
      : MAPBIOMAS_PIXELS;

    if (pixels.length === 0) {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "Nenhuma classe válida selecionada." }));
      return;
    }

    const cacheKey = `${year}:${pixels.join(",")}`;
    const now = Date.now();
    const cached = tileCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ url: cached.url, year, classes: pixels, cached: true }));
      return;
    }

    try {
      const params = new URLSearchParams({
        subthemeKey: "coverage_coverage-30m-droufo",
        legendKey: "coverage-bypu14",
        year: String(year),
        propertyCode: "",
        view3D: "false",
        territoryCategoryId: "213",
      });
      for (const px of pixels) {
        params.append("pixelValue", String(px));
      }

      const upstream = await fetch(`${MAPBIOMAS_API}?${params.toString()}`, {
        headers: { "tenant-id": "mapbiomas" },
        signal: AbortSignal.timeout(9000),
      });

      if (!upstream.ok) {
        throw new Error(`HTTP ${upstream.status}`);
      }

      const data = (await upstream.json()) as { url?: string };
      if (
        !data.url ||
        !data.url.startsWith("https://earthengine.googleapis.com/") ||
        !data.url.endsWith("/tiles/{z}/{x}/{y}")
      ) {
        throw new Error("Resposta inválida do serviço MapBiomas.");
      }

      tileCache.set(cacheKey, {
        url: data.url,
        expiresAt: now + 15 * 60 * 1000,
      });

      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ url: data.url, year, classes: pixels, cached: false }));
    } catch (err) {
      res.statusCode = 502;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(
        JSON.stringify({
          error: "Camada raster MapBiomas 30 m indisponível no momento (verifique conectividade).",
          detail: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  };
}

function mapbiomasPlugin(): Plugin {
  const middleware = mapbiomasMiddleware();
  return {
    name: "mapbiomas-tiles-proxy",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(cacheMiddleware());
      server.middlewares.use(middleware);
    },
  };
}

// Páginas do site (todas servidas por este projeto; o backend Python só responde a API):
// - "/"            -> public/index.html (landing, HTML/JS puros, copiados sem processar para o build)
// - "/metodologia" -> public/methodology.html
// - "/pipeline"    -> public/pipeline.html (demonstração guiada pelo Bob)
// - "/globo/"      -> globo/index.html (app React, empacotado pelo Vite)
// O mapa abaixo vale para o `npm run dev` e para o `npm run preview`. Num servidor estático
// (nginx etc.), reproduza as mesmas regras: ver frontend/README.md.
const PAGE_REWRITES: Record<string, string> = {
  "/": "/index.html",
  "/metodologia": "/methodology.html",
  "/metodologia/": "/methodology.html",
  "/pipeline": "/pipeline.html",
  "/pipeline/": "/pipeline.html",
};

function pagesMiddleware() {
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const raw = req.url ?? "/";
    const qIndex = raw.indexOf("?");
    const path = qIndex === -1 ? raw : raw.slice(0, qIndex);
    const query = qIndex === -1 ? "" : raw.slice(qIndex);
    if (path === "/globo") {
      res.statusCode = 302;
      res.setHeader("Location", "/globo/" + query);
      res.end();
      return;
    }
    const target = PAGE_REWRITES[path];
    if (target) req.url = target + query;
    next();
  };
}

// Só em produção (`vite preview`): o sirv responde "no-cache" para tudo, então a cada página o navegador
// reconferia ~70 arquivos (texturas 4096 px, modelos 3D). Arquivos com hash em /assets nunca mudam;
// imagens e modelos mudam raramente; JS/CSS sem hash ficam 1 h para uma versão nova chegar logo.
function cachePolicy(path: string): string | null {
  if (PROXY_PATHS.some((prefix) => path === prefix || path.startsWith(prefix + "/"))) return null;
  if (path.startsWith("/assets/")) return "public, max-age=31536000, immutable";
  if (/^\/(img|models|fonts)\//.test(path) || /\.(png|jpe?g|webp|glb|gltf|svg|ico|woff2?)$/.test(path)) {
    return "public, max-age=86400";
  }
  if (/\.(js|css|json)$/.test(path)) return "public, max-age=3600";
  return null;
}

function cacheMiddleware() {
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const raw = req.url ?? "/";
    const policy = cachePolicy(raw.split("?")[0]);
    if (policy) {
      const setHeader = res.setHeader.bind(res);
      res.setHeader = ((name: string, value: number | string | readonly string[]) =>
        setHeader(name, name.toLowerCase() === "cache-control" ? policy : value)) as typeof res.setHeader;
      setHeader("Cache-Control", policy);
    }
    next();
  };
}

function pagesPlugin(): Plugin {
  const middleware = pagesMiddleware();
  return {
    name: "ambiance-pages",
    // Sem retornar função: entra antes dos middlewares internos do Vite (public, html).
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

// Tudo o que é do backend passa pelo proxy: a API, os painéis gerados e a área administrativa
// (Shift + A em qualquer página abre /admin, que continua sendo servido pelo Python).
const PROXY_PATHS = [
  "/api",
  "/dashboards",
  "/admin",
  "/monitor",
  "/atalho-admin.js",
  "/admin-base.css",
  "/product.css",
  "/health.js",
];

const proxyConfig = Object.fromEntries(
  PROXY_PATHS.map((prefix) => [
    prefix,
    {
      target: BACKEND_URL,
      changeOrigin: false,
      timeout: 180000,
      proxyTimeout: 180000,
    },
  ]),
);

export default defineConfig({
  base: "/",
  appType: "mpa",
  plugins: [react(), mapbiomasPlugin(), pagesPlugin()],
  build: {
    rollupOptions: {
      input: { globo: fileURLToPath(new URL("./globo/index.html", import.meta.url)) },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5175,
    strictPort: true,
    proxy: proxyConfig,
  },
  preview: {
    host: "127.0.0.1",
    port: 5175,
    strictPort: true,
    proxy: proxyConfig,
    // Em produção (Azure), o endereço público do site; vários separados por vírgula.
    allowedHosts: (process.env.AMBIANCE_ALLOWED_HOSTS || "").split(",").map((h) => h.trim()).filter(Boolean),
  },
});
