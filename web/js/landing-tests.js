// Roteiro de testes das visualizações. Abre com /#testes (ou Shift+T na landing).
// Cada pergunta preenche o campo do hero e é enviada pelo mesmo fluxo do usuário:
// perguntas só de lei respondem aqui; as demais mergulham até o globo.

const GROUPS = [
    {
        title: "Só legislação (fica na landing)",
        items: [
            {
                q: "O que é reserva legal segundo o Código Florestal?",
                expect: "Painel lateral na landing com a resposta, citações [L1], [L2] e a lista de trechos da lei.",
            },
            {
                q: "Quais as penas previstas na Lei de Crimes Ambientais por destruir floresta em área de preservação permanente?",
                expect: "Painel lateral com artigos da Lei 9.605/1998 e do Código Florestal.",
            },
        ],
    },
    {
        title: "Mapa coroplético (municípios coloridos)",
        items: [
            {
                q: "Quais municípios do Pará tiveram mais desmatamento em 2023 segundo o MapBiomas? Mostre no mapa.",
                expect: "Mergulho até o globo, municípios do PA coloridos em vermelho e os maiores em destaque. Tabela e gráfico de ranking no chat.",
            },
            {
                q: "Mostre no mapa a exposição da soja ao desmatamento nos municípios de Mato Grosso em 2022.",
                expect: "Coroplético laranja em MT (Trase, janela de 5 anos), com o aviso de que exposição não prova ilegalidade.",
            },
        ],
    },
    {
        title: "Alertas de satélite (hexágonos 3D / pontos)",
        items: [
            {
                q: "Mostre no mapa os alertas de desmatamento em Mato Grosso em 2025 em hexágonos 3D.",
                expect: "Câmera inclinada com colunas 3D, mais altas onde há mais alertas.",
            },
            {
                q: "Mostre os focos de alerta de desmatamento em Altamira em 2024 como pontos no mapa.",
                expect: "Zoom em Altamira (PA) com os alertas desenhados como pontos.",
            },
        ],
    },
    {
        title: "Rotas de exportação (arcos)",
        items: [
            {
                q: "Para onde vai a soja exportada de Sorriso e qual a exposição ao desmatamento?",
                expect: "Arcos saindo de Sorriso (MT) para os países compradores, com menção à parcela sem origem identificada.",
            },
            {
                q: "Para quais países vai a carne bovina exportada do Pará? Mostre as rotas no mapa.",
                expect: "Arcos de exportação da cadeia bovina partindo do PA.",
            },
        ],
    },
    {
        title: "Frigoríficos e armazéns",
        items: [
            {
                q: "Onde ficam os frigoríficos de bovinos no Pará? Mostre no mapa.",
                expect: "Marcadores das instalações sobre o PA.",
            },
        ],
    },
    {
        title: "Cobertura do solo (MapBiomas)",
        items: [
            {
                q: "Mostre a cobertura do solo MapBiomas em Mato Grosso em 2025: floresta, pastagem e soja.",
                expect: "Mapa por classes de uso da terra, com filtro por classe e comparação entre anos.",
            },
        ],
    },
    {
        title: "Linha do tempo animada",
        items: [
            {
                q: "Como evoluiu o desmatamento no Pará de 2010 a 2024?",
                expect: "Linha do tempo com play, mapa animado ano a ano, marcos e gráfico de linha.",
            },
            {
                q: "Evolução mensal dos alertas de desmatamento em Mato Grosso em 2025.",
                expect: "Série mensal (só alertas de satélite têm meses) com a animação mês a mês.",
            },
            {
                q: "Quanto a soja avançou em Sorriso desde 2000?",
                expect: "Série de cobertura de soja em Sorriso, com o mapa focado no município.",
            },
        ],
    },
    {
        title: "Gráficos e tabelas",
        items: [
            {
                q: "Qual o ranking de abate bovino por UF?",
                expect: "Gráfico de barras (horizontal) por estado e tabela exportável para Excel.",
            },
            {
                q: "Quais os 10 municípios com maior rebanho bovino em 2023?",
                expect: "Ranking em barras e municípios em destaque no mapa.",
            },
            {
                q: "Qual a participação de cada bioma no desmatamento do Brasil em 2023?",
                expect: "Gráfico de rosca (participação) por bioma.",
            },
        ],
    },
    {
        title: "Dados + lei na mesma pergunta",
        items: [
            {
                q: "Quantos alertas de desmatamento Altamira teve em 2024 e o que a legislação prevê para desmatamento ilegal?",
                expect: "Vai para o globo (tem dados), com mapa e números, além de um bloco 'Ler trechos da lei'.",
            },
        ],
    },
];

// Refinamentos: digitar no chat do globo depois de uma pergunta de mapa.
const FOLLOW_UPS = [
    "troque para hexágonos 3D",
    "filtre só 2025",
    "mostre os frigoríficos",
    "compare com Altamira",
    "troque o mapa para imagem de satélite",
];

const escapeHtml = (text) =>
    text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

const drawer = document.createElement("aside");
drawer.className = "test-drawer";
drawer.hidden = true;
drawer.setAttribute("aria-label", "Roteiro de testes das visualizações");
drawer.innerHTML = `
    <div class="test-drawer-head">
        <div>
            <p class="test-drawer-kicker">Roteiro de testes</p>
            <h2>Uma pergunta para cada visualização</h2>
        </div>
        <button type="button" class="test-drawer-close" aria-label="Fechar roteiro">×</button>
    </div>
    <div class="test-drawer-body">
        ${GROUPS.map(
            (group) => `
            <section>
                <h3>${escapeHtml(group.title)}</h3>
                ${group.items
                    .map(
                        (item) => `
                    <button type="button" class="test-item" data-question="${escapeHtml(item.q)}">
                        <span class="test-q">${escapeHtml(item.q)}</span>
                        <span class="test-expect">${escapeHtml(item.expect)}</span>
                    </button>`,
                    )
                    .join("")}
            </section>`,
        ).join("")}
        <section>
            <h3>Refinamentos (no chat do globo)</h3>
            <p class="test-note">Depois de uma pergunta de mapa, digite no chat do globo. Clique para copiar.</p>
            <div class="test-chips">
                ${FOLLOW_UPS.map((text) => `<button type="button" class="test-chip" data-copy="${escapeHtml(text)}">${escapeHtml(text)}</button>`).join("")}
            </div>
        </section>
        <section>
            <h3>Painel (dashboard)</h3>
            <p class="test-note">No globo, depois de qualquer resposta com dados, use o botão “Gerar painel completo”.</p>
        </section>
    </div>`;
document.body.appendChild(drawer);

const input = document.querySelector("#hero-ask-input");
const form = document.querySelector("#hero-ask");

const openDrawer = () => {
    drawer.hidden = false;
};
const closeDrawer = () => {
    drawer.hidden = true;
    if (location.hash === "#testes") history.replaceState(null, "", location.pathname + location.search);
};

drawer.querySelector(".test-drawer-close").addEventListener("click", closeDrawer);

drawer.querySelectorAll(".test-item").forEach((button) => {
    button.addEventListener("click", () => {
        if (!input || !form) return;
        closeDrawer();
        input.value = button.dataset.question || "";
        form.requestSubmit();
    });
});

drawer.querySelectorAll(".test-chip").forEach((chip) => {
    chip.addEventListener("click", async () => {
        try {
            await navigator.clipboard.writeText(chip.dataset.copy || "");
            chip.classList.add("is-copied");
            setTimeout(() => chip.classList.remove("is-copied"), 1200);
        } catch {
            /* sem permissão de área de transferência: o texto continua visível */
        }
    });
});

const syncWithHash = () => (location.hash === "#testes" ? openDrawer() : null);
window.addEventListener("hashchange", syncWithHash);
syncWithHash();

document.addEventListener("keydown", (event) => {
    const typing = event.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(event.target.tagName);
    if (event.key === "T" && event.shiftKey && !typing) drawer.hidden ? openDrawer() : closeDrawer();
    if (event.key === "Escape" && !drawer.hidden) closeDrawer();
});
