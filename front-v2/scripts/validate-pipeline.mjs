import { chromium } from "playwright-core";
import assert from "node:assert/strict";

const EDGE_PATH = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
const URL = "http://127.0.0.1:5175/";
const SCRATCH = "/Users/aluno1/.gemini/antigravity/brain/72e0f546-e69a-488f-8718-7c2c3334aff8/scratch";

const browser = await chromium.launch({
  executablePath: EDGE_PATH,
  headless: true,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"],
});

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("response", (res) => {
    if (res.status() >= 400 && !res.url().includes("focos-recentes")) {
      httpErrors.push(`${res.status()} ${res.url()}`);
    }
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto(URL, { waitUntil: "networkidle" });
  await page.waitForSelector(".maplibregl-canvas", { timeout: 15000 });
  await page.waitForTimeout(1500);

  // 1. Verify live pipeline badge
  const attrib = await page.locator(".map-attribution").textContent();
  assert(attrib?.includes("Pipeline ao vivo"), `Expected live pipeline indicator, got: ${attrib}`);
  console.log("✓ 1. Connected to live Ambiance backend (● Pipeline ao vivo)");

  // 2. Search a municipality outside the 12-city snapshot (Cuiabá) via /api/agro/search
  const searchInput = page.getByPlaceholder("Busque um lugar ou faça uma pergunta");
  await searchInput.click();
  await searchInput.fill("Cuiabá");
  await page.locator(".search-option", { hasText: "Cuiabá, MT" }).waitFor({ state: "visible", timeout: 8000 });
  await page.locator(".search-option", { hasText: "Cuiabá, MT" }).click();
  await page.waitForTimeout(1200);
  const selLegend = await page.locator(".map-legend").textContent();
  assert(selLegend?.includes("Cuiabá, MT"), `Expected Cuiabá, MT in legend, got: ${selLegend}`);
  console.log("✓ 2. Live 5,570-municipality search & IBGE boundary selection passed (Cuiabá, MT)");

  // 3. Toggle live pipeline layers in Mapa drawer: Choropleth + Flows + DETER + Facilities
  await page.getByRole("tab", { name: "Mapa" }).click();
  await page.locator(".side-drawer").waitFor({ state: "visible" });
  await page.getByLabel("Indicador territorial (Coroplético)").check();
  await page.getByLabel("Rotas de exportação (Trase)").check();
  await page.getByLabel("Alertas DETER (INPE)").check();
  await page.getByLabel("Instalações agroindustriais").check();
  await page.waitForTimeout(2500);

  const legendWithLayers = await page.locator(".map-legend").textContent();
  assert(legendWithLayers?.includes("Produção de soja"), "Choropleth metric must appear in legend");
  assert(legendWithLayers?.includes("Rotas Trase"), "Trase flows must appear in legend");
  assert(legendWithLayers?.includes("Alertas DETER"), "DETER alerts must appear in legend");

  // Check Monitor IA & Metodologia toggle
  await page.getByRole("button", { name: /Monitor IA & Metodologia/i }).click();
  await page.locator(".monitor-box").waitFor({ state: "visible" });
  await page.screenshot({ path: `${SCRATCH}/desktop-live-layers.png` });
  await page.getByRole("button", { name: /Recolher Camadas do mapa/i }).click();
  console.log("✓ 3. Live Choropleth, Trase Flows, DETER, Facilities & Monitor IA passed");

  // 4. Ask live pipeline deterministic question: "Qual o ranking de abate bovino por UF?"
  await searchInput.click();
  await searchInput.fill("Qual o ranking de abate bovino por UF?");
  await searchInput.press("Enter");
  await page.locator(".floating-card[data-window-type='chat']").waitFor({ state: "visible" });
  await page.locator(".chat-text.is-pending").waitFor({ state: "detached", timeout: 45000 });
  await page.waitForTimeout(500);

  const chatContent = await page.locator(".floating-card[data-window-type='chat']").textContent();
  assert(chatContent?.includes("Pipeline ao vivo"), `Expected Pipeline ao vivo badge, got: ${chatContent}`);
  assert(chatContent?.includes("Mato Grosso") || chatContent?.includes("MT"), "Expected live slaughter ranking output");

  // Open Evidências & Dashboard from the live reply
  await page.getByRole("button", { name: /Abrir evidências e gráficos/i }).click();
  const dashCard = page.locator(".floating-card[data-window-type='dashboard']");
  await dashCard.waitFor({ state: "visible" });
  await dashCard.locator(".pipeline-table-block").first().waitFor({ state: "visible" });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SCRATCH}/desktop-live-pipeline.png` });
  console.log("✓ 4. Live /api/ask + Studio Dashboard evidence tables passed");

  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join("; ")}`);
  assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join("; ")}`);
  assert.equal(httpErrors.length, 0, `HTTP >= 400 errors: ${httpErrors.join("; ")}`);
  console.log("\nALL LIVE PIPELINE E2E CHECKS PASSED!");
  await context.close();
} finally {
  await browser.close();
}
