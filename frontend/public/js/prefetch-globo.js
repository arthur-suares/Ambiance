/**
 * Baixa o globo (/globo/) enquanto a pessoa ainda está na landing, para a tela branca da
 * passagem durar pouco: ao clicar em perguntar, o JS e o CSS do app já estão no cache.
 *
 * O nome dos arquivos muda a cada build (hash), então lemos o HTML do /globo/ e pedimos um
 * <link rel="prefetch"> para cada script e folha de estilo dele. Começa quando o navegador fica
 * ocioso depois do carregamento, ou antes, se a pessoa clicar no campo de pergunta ou passar o
 * mouse num link que leva ao globo. No `npm run dev` não há pacote para baixar: nada acontece.
 */

const GLOBO_URL = "/globo/";
// Estilo do mapa de fundo: o globo pede logo ao abrir (MapCanvas.tsx, POSITRON_STYLE).
const BASEMAP_STYLE = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";
const BASEMAP_ORIGINS = ["https://basemaps.cartocdn.com", "https://tiles.basemaps.cartocdn.com"];

let started = false;

function addLink(attrs) {
  const link = document.createElement("link");
  for (const [k, v] of Object.entries(attrs)) link.setAttribute(k, v);
  document.head.appendChild(link);
}

function saveData() {
  const c = navigator.connection;
  return Boolean(c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || "")));
}

async function prefetchGlobo() {
  if (started) return;
  started = true;
  if (saveData()) return;
  try {
    const res = await fetch(GLOBO_URL, { credentials: "same-origin" });
    if (!res.ok) return;
    const doc = new DOMParser().parseFromString(await res.text(), "text/html");
    const urls = [];
    doc.querySelectorAll('script[type="module"][src]').forEach((s) => urls.push(["script", s.getAttribute("src")]));
    doc.querySelectorAll('link[rel="stylesheet"][href], link[rel="modulepreload"][href]').forEach((l) =>
      urls.push([l.rel === "stylesheet" ? "style" : "script", l.getAttribute("href")]),
    );
    // Só arquivos do build (/assets/...); no dev o HTML aponta para /src/main.tsx.
    const built = urls.filter(([, href]) => href && href.startsWith("/assets/"));
    if (!built.length) return;
    // crossorigin igual ao do HTML gerado pelo Vite, para o cache servir a mesma requisição.
    for (const [as, href] of built) addLink({ rel: "prefetch", href, as, crossorigin: "" });
    for (const origin of BASEMAP_ORIGINS) addLink({ rel: "preconnect", href: origin, crossorigin: "" });
    addLink({ rel: "prefetch", href: BASEMAP_STYLE, as: "fetch", crossorigin: "" });
  } catch {
    // Sem prefetch o globo só demora um pouco mais para abrir.
  }
}

const isGloboLink = (el) => {
  const a = el instanceof Element ? el.closest("a[href]") : null;
  return Boolean(a && a.getAttribute("href").startsWith(GLOBO_URL));
};

document.addEventListener("focusin", (e) => {
  if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement || isGloboLink(e.target)) prefetchGlobo();
});
document.addEventListener("pointerover", (e) => {
  if (isGloboLink(e.target)) prefetchGlobo();
}, { passive: true });

const whenIdle = () => {
  if ("requestIdleCallback" in window) window.requestIdleCallback(prefetchGlobo, { timeout: 4000 });
  else window.setTimeout(prefetchGlobo, 2000);
};
if (document.readyState === "complete") whenIdle();
else window.addEventListener("load", whenIdle, { once: true });
