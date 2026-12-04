import { chromium } from "playwright-core";
import assert from "node:assert/strict";

const EDGE_PATH = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
const URL = "http://127.0.0.1:5175/";

async function runDesktopValidation(browser) {
  console.log("\n=== DESKTOP VALIDATION (1440x900) ===");
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("response", (res) => {
    if (res.status() >= 400) httpErrors.push(`${res.status()} ${res.url()}`);
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));

  // Step 1: Open app and navigate the planet
  await page.goto(URL, { waitUntil: "networkidle" });
  await page.waitForSelector(".maplibregl-canvas", { timeout: 15000 });
  await page.waitForTimeout(1200);

  // Verify initial state: panels collapsed, no floating windows open, 4 landmarks present
  assert.equal(await page.locator(".side-drawer").count(), 0, "Side drawer should start collapsed");
  assert.equal(await page.locator(".floating-card").count(), 0, "No cards should be open initially");
  assert.equal(await page.getByRole("tab", { name: "Mapa" }).count(), 1);
  assert.equal(await page.getByRole("tab", { name: "Investigações" }).count(), 1);
  assert.equal(await page.getByRole("tab", { name: "Recentes" }).count(), 1);

  const searchInput = page.getByPlaceholder("Busque um lugar ou faça uma pergunta");
  await searchInput.waitFor({ state: "visible" });

  const fab = page.getByRole("button", { name: "Adicionar ferramenta" });
  const fabBox = await fab.boundingBox();
  assert(fabBox && Math.round(fabBox.width) === 56 && Math.round(fabBox.height) === 56, `FAB must be 56x56, got ${JSON.stringify(fabBox)}`);
  assert(Math.abs(900 - (fabBox.y + fabBox.height) - 24) <= 2, `FAB should be 24px from bottom edge, got ${900 - (fabBox.y + fabBox.height)}`);

  await page.getByRole("button", { name: "Livre" }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Grade" }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Aproximar mapa" }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Alinhar orientação ao norte" }).waitFor({ state: "visible" });
  const attribText = await page.locator(".map-attribution").textContent();
  assert(attribText && attribText.includes("Esri, Maxar"), "Visible satellite attribution required");

  // Navigate the planet: zoom in + drag globe
  await page.getByRole("button", { name: "Aproximar mapa" }).click();
  await page.waitForTimeout(400);
  await page.mouse.move(720, 450);
  await page.mouse.down();
  await page.mouse.move(640, 410, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);

  // Open Mapa drawer & collapse without breaking map canvas
  await page.getByRole("tab", { name: "Mapa" }).click();
  await page.locator(".side-drawer").waitFor({ state: "visible" });
  await page.getByRole("button", { name: /Recolher Camadas do mapa/i }).click();
  assert.equal(await page.locator(".side-drawer").count(), 0);
  console.log("✓ Step 1 passed: globe, 4 landmarks, pan/zoom, collapsible panel");

  // Step 2: Search Sorriso & start soy question
  await searchInput.click();
  await searchInput.fill("Sorriso");
  await page.locator("#search-autocomplete").waitFor({ state: "visible" });
  const geoGroup = await page.locator(".search-group-label").first().textContent();
  const askGroup = await page.locator(".search-group-label").nth(1).textContent();
  assert(geoGroup?.includes("Lugares") && askGroup?.includes("Perguntas analíticas"), "Autocomplete must distinguish places vs analytical questions");

  // First click Sorriso, MT to verify territorial selection
  await page.locator(".search-option", { hasText: "Sorriso, MT" }).click();
  await page.waitForTimeout(500);
  assert(await page.locator(".legend-badge--select").isVisible(), "Selecting place shows territorial selection legend");
  assert.equal(await page.locator(".floating-card").count(), 0, "Selecting a place alone does not open chat");

  // Now run the full soy question
  await searchInput.click();
  await searchInput.fill("Quanto a soja avançou em Sorriso desde 2000?");
  await searchInput.press("Enter");
  await page.locator(".floating-card[data-window-type='chat']").waitFor({ state: "visible" });
  await page.locator(".chat-text.is-pending").waitFor({ state: "detached", timeout: 45000 }).catch(() => null);
  await page.waitForTimeout(400);

  const chatText = await page.locator(".floating-card[data-window-type='chat']").textContent();
  assert(chatText?.includes("Sorriso (MT)"), "Chat must display Sorriso (MT)");
  assert(chatText?.includes("373.879,8 ha"), "Chat must display 2000 initial area");
  assert(chatText?.includes("552.634,5 ha"), "Chat must display 2025 final area");
  assert(chatText?.includes("+178.754,7 ha"), "Chat must display variation in ha");
  assert(chatText?.includes("MapBiomas"), "Chat must cite MapBiomas source");
  assert(
    chatText?.includes("Dados de demonstração") || chatText?.includes("Pipeline ao vivo"),
    `AI synthesis must be marked either Dados de demonstração or Pipeline ao vivo, got: ${chatText}`,
  );
  assert(await page.locator(".legend-badge--measure").isVisible(), "Measurement symbology legend must appear");
  console.log("✓ Step 2 passed: Sorriso selection vs analytical question + chat + map legend");

  // Step 3: Open dashboard chart, select year 2015, verify chart/legend/table sync
  await page.getByRole("button", { name: "Ver evolução" }).click();
  const dashCard = page.locator(".floating-card[data-window-type='dashboard']");
  await dashCard.waitFor({ state: "visible" });
  await dashCard.locator("svg.dash-svg").waitFor({ state: "visible" });

  // Click year 2015 point (index 15 in 2000..2025)
  await dashCard.locator(".chart-point-group").nth(15).click();
  const dashVal = await dashCard.getByTestId("dash-selected-value").textContent();
  assert.equal(dashVal?.trim(), "538.535,7 ha", `Expected 2015 value 538.535,7 ha, got ${dashVal}`);

  const legendText = await page.locator(".map-legend").textContent();
  assert(legendText?.includes("Ano 2015") && legendText?.includes("538.535,7 ha"), "Map legend must sync with selected year 2015");

  // Switch to Tabela and confirm row 2015 is highlighted and matches
  await dashCard.getByRole("tab", { name: "Tabela" }).click();
  const selectedRowText = await dashCard.locator("tr.is-selected").textContent();
  assert(selectedRowText?.includes("2015") && selectedRowText?.includes("538.535,7"), "Table row 2015 must be highlighted and match exact value");
  console.log("✓ Step 3 passed: Dashboard chart, year 2015 sync across KPI, map legend, and table");

  // Step 4: Via "+", create a note, record finding, and pin card
  await fab.click();
  await page.getByRole("menuitem", { name: "Nova nota" }).click();
  const noteCard = page.locator(".floating-card[data-window-type='note']");
  await noteCard.waitFor({ state: "visible" });

  await dashCard.getByRole("button", { name: "Adicionar às notas" }).click();
  await noteCard.locator(".finding-card").waitFor({ state: "visible" });
  const findingText = await noteCard.locator(".finding-card").textContent();
  assert(findingText?.includes("Sorriso (MT)") && findingText?.includes("2015") && findingText?.includes("538.535,7 ha"), "Recorded finding must include territory, year, value, and source");

  const beforeBox = await noteCard.boundingBox();
  await noteCard.getByRole("button", { name: "Fixar cartão" }).click();
  assert(await noteCard.evaluate((el) => el.classList.contains("is-pinned")), "Note card should have is-pinned class");

  // Try dragging pinned header: position must remain unchanged
  const headerBox = await noteCard.locator(".card-header").boundingBox();
  await page.mouse.move(headerBox.x + 60, headerBox.y + 20);
  await page.mouse.down();
  await page.mouse.move(headerBox.x - 100, headerBox.y + 80, { steps: 5 });
  await page.mouse.up();
  const afterBox = await noteCard.boundingBox();
  assert.equal(Math.round(beforeBox.x), Math.round(afterBox.x), "Pinned card must not drag horizontally");
  assert.equal(Math.round(beforeBox.y), Math.round(afterBox.y), "Pinned card must not drag vertically");

  // Edit note textarea while pinned
  const textarea = noteCard.locator("textarea.note-textarea");
  await textarea.fill("Pico em 2015 verificado antes da consolidação em 2025.");
  assert.equal(await textarea.inputValue(), "Pico em 2015 verificado antes da consolidação em 2025.");
  console.log("✓ Step 4 passed: + tool palette, note created, finding recorded, pin blocks drag while keeping editable");

  // Step 5: Open second chat, type draft, toggle Livre -> Grade -> Livre
  await fab.click();
  await page.getByRole("menuitem", { name: "Novo chat" }).click();
  const chatCards = page.locator(".floating-card[data-window-type='chat']");
  assert.equal(await chatCards.count(), 2, "Must support two independent chats");
  const secondChat = chatCards.nth(1);
  await secondChat.locator(".chat-composer input").fill("Comparar com Lucas do Rio Verde");

  const noteRectBeforeGrid = await noteCard.boundingBox();

  await page.getByRole("button", { name: "Grade" }).click();
  await page.locator(".grid-panel").waitFor({ state: "visible" });
  assert.equal(await page.locator(".grid-card").count(), 4, "All 4 open modules must appear in Grade panel");

  // Expand dashboard in Grade mode
  await page.getByRole("button", { name: "Ampliar dashboard" }).click();
  assert(await page.locator(".grid-card.is-expanded").count() === 1, "Dashboard should expand in Grade mode");

  await page.getByRole("button", { name: "Livre" }).click();
  await page.locator(".floating-card").first().waitFor({ state: "visible" });
  const restoredNoteRect = await page.locator(".floating-card[data-window-type='note']").boundingBox();
  assert(Math.abs(noteRectBeforeGrid.x - restoredNoteRect.x) <= 2, "Returning to Livre restores previous positions");
  const restoredDraft = await page.locator(".floating-card[data-window-type='chat']").nth(1).locator(".chat-composer input").inputValue();
  assert.equal(restoredDraft, "Comparar com Lucas do Rio Verde", "Draft text preserved across layout switches");
  console.log("✓ Step 5 passed: second chat + draft preserved across Livre -> Grade -> Livre");

  // Step 6: Save, reload, reopen investigation
  await page.getByRole("button", { name: /Salvar/i }).click();
  await page.waitForTimeout(300);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".maplibregl-canvas", { timeout: 15000 });
  assert.equal(await page.locator(".floating-card").count(), 0, "Reload opens clean globe first");

  await page.getByRole("tab", { name: "Investigações" }).click();
  await page.locator(".inv-card").first().waitFor({ state: "visible" });
  const invListText = await page.locator(".inv-list").textContent();
  assert(invListText?.includes("Avanço da soja em Sorriso desde 2000"), "Seeded Sorriso investigation must exist");

  // Open the most recently saved investigation (first card)
  await page.locator(".inv-card").first().getByRole("button", { name: "Abrir" }).click();
  await page.waitForTimeout(600);
  assert.equal(await page.locator(".floating-card[data-window-type='chat']").count(), 2, "Reopened investigation restores 2 chats");
  assert.equal(
    await page.locator(".floating-card[data-window-type='note'] textarea.note-textarea").inputValue(),
    "Pico em 2015 verificado antes da consolidação em 2025.",
    "Reopened investigation restores note content",
  );
  const reopenedLegend = await page.locator(".map-legend").textContent();
  assert(reopenedLegend?.includes("Ano 2015") && reopenedLegend?.includes("538.535,7 ha"), "Reopened investigation restores selected year and measurement");
  console.log("✓ Step 6 passed: save, page reload, and full state restoration from Investigações");

  // Bonus check: gap-demo Altamira series renders missing 2000 explicitly
  await page.getByRole("tab", { name: "Investigações" }).click();
  await page.locator(".inv-card", { hasText: "Altamira" }).getByRole("button", { name: "Abrir" }).click();
  await page.waitForTimeout(400);
  const altText = await page.locator(".floating-card[data-window-type='chat']").textContent();
  assert(altText?.includes("2000 não possui observação") && altText?.includes("2003"), "Missing 2000 gap notice and first observed year 2003 must be explicit");
  console.log("✓ Gap-series check passed: Altamira explicitly flags missing 2000 and starts comparison at 2003");

  if (httpErrors.length) console.log("HTTP >= 400 responses:", httpErrors);
  assert.equal(pageErrors.length, 0, `Uncaught page errors: ${pageErrors.join("; ")}`);
  assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join("; ")}`);
  await context.close();
}

async function runMobileValidation(browser) {
  console.log("\n=== MOBILE VALIDATION (390x844) ===");
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("response", (res) => {
    if (res.status() >= 400) httpErrors.push(`${res.status()} ${res.url()}`);
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto(URL, { waitUntil: "networkidle" });
  await page.waitForSelector(".maplibregl-canvas", { timeout: 15000 });
  await page.waitForTimeout(800);

  // Check zero horizontal overflow
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, "Mobile view must have zero horizontal overflow");

  // Open Investigações -> verify bottom sheet layout
  await page.getByRole("tab", { name: "Investigações" }).click();
  const drawerBox = await page.locator(".side-drawer").boundingBox();
  assert(drawerBox && drawerBox.y > 180 && drawerBox.width >= 380, `Mobile drawer must be a bottom sheet, got ${JSON.stringify(drawerBox)}`);

  // Open seeded Sorriso investigation
  await page.locator(".inv-card", { hasText: "Avanço da soja em Sorriso desde 2000" }).getByRole("button", { name: "Abrir" }).click();
  await page.waitForTimeout(500);

  // Verify mobile module switcher pills & ability to switch between modules and Mapa
  await page.locator(".mobile-module-switcher").waitFor({ state: "visible" });
  const modPills = page.locator(".mobile-mod-pill");
  assert((await modPills.count()) >= 4, "Mobile module switcher must list Mapa + open modules");

  await page.locator(".mobile-mod-pill", { hasText: "Dashboard" }).click();
  await page.locator(".mobile-module-sheet .module-dashboard").waitFor({ state: "visible" });

  await page.locator(".mobile-mod-pill", { hasText: "Mapa" }).click();
  assert.equal(await page.locator(".mobile-module-sheet").count(), 0, "Clicking Mapa collapses mobile module sheet");

  // Verify >= 44px touch targets on visible buttons
  const smallButtons = await page.evaluate(() => {
    return [...document.querySelectorAll("button")]
      .filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && (r.width < 44 || r.height < 44);
      })
      .map((b) => ({ text: b.textContent?.trim(), aria: b.getAttribute("aria-label"), w: b.getBoundingClientRect().width, h: b.getBoundingClientRect().height }));
  });
  console.log("Mobile buttons < 44px:", smallButtons);
  assert.equal(smallButtons.length, 0, `All visible mobile buttons must be >= 44px: ${JSON.stringify(smallButtons)}`);

  assert.equal(pageErrors.length, 0, `Mobile page errors: ${pageErrors.join("; ")}`);
  assert.equal(consoleErrors.length, 0, `Mobile console errors: ${consoleErrors.join("; ")}`);
  console.log("✓ Mobile validation passed: bottom sheet, module switcher, >=44px touch targets, 0 overflow");
  await context.close();
}

const browser = await chromium.launch({
  executablePath: EDGE_PATH,
  headless: true,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"],
});

try {
  await runDesktopValidation(browser);
  await runMobileValidation(browser);
  console.log("\nALL E2E CHECKS PASSED SUCCESSFULLY!");
} finally {
  await browser.close();
}
