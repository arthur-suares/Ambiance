import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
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
      server.middlewares.use(middleware);
    },
  };
}

// Landing (web/landing.html + web/css, web/js, web/img) servida pelo próprio Vite, sem cópia:
// a fonte continua em ../web, a mesma que o backend Python serve em "/". Assim o `npm run dev`
// reproduz a porta 8000: landing em "/" e o globo (este app) em "/globo/".
const WEB_ROOT = fileURLToPath(new URL("../web/", import.meta.url));
const LANDING_ASSET_TYPES: Record<string, string> = {
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  svg: "image/svg+xml",
};

function landingMiddleware() {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = (req.url ?? "").split("?")[0];
    let file: string | undefined;
    if (path === "/" || path === "/index.html") {
      file = "landing.html";
    } else if (path === "/globo") {
      res.statusCode = 302;
      res.setHeader("Location", "/globo/" + (req.url ?? "").slice(path.length));
      res.end();
      return;
    } else {
      // Só nomes simples dentro de css/, js/ e img/ (sem "..", sem subpastas).
      const m =
        path.match(/^\/(css|js)\/([A-Za-z0-9_-]+\.(?:css|js))$/) ||
        path.match(/^\/(img)\/([A-Za-z0-9_-]+\.(?:jpg|png|webp))$/);
      if (m) file = `${m[1]}/${m[2]}`;
      else if (path === "/favicon.svg") file = "favicon.svg";
    }
    if (!file) return next();
    try {
      const body = await readFile(WEB_ROOT + file);
      const ext = file.endsWith(".html") ? "html" : file.split(".").pop() ?? "";
      res.statusCode = 200;
      res.setHeader("Content-Type", ext === "html" ? "text/html; charset=utf-8" : LANDING_ASSET_TYPES[ext]);
      res.end(body);
    } catch {
      next();
    }
  };
}

function landingPlugin(): Plugin {
  const middleware = landingMiddleware();
  return {
    name: "ambiance-landing",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

const PROXY_PATHS = [
  "/api/health",
  "/api/ask",
  "/api/chat",
  "/api/dashboard",
  "/api/session",
  "/api/voice",
  "/api/llm",
  "/api/agro",
  "/dashboards",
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

export default defineConfig(({ command }) => ({
  // No dev o app fica em /globo/ (como na porta 8000); a landing ocupa "/".
  // O build:site já passa --base /globo/; o build comum continua na raiz.
  base: command === "serve" ? "/globo/" : "/",
  plugins: [react(), mapbiomasPlugin(), landingPlugin()],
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
  },
}));
