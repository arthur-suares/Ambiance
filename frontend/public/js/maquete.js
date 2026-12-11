import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import gsap from "gsap";
import { createMinigameManager } from "./maquete-minigames.js";

const container = document.querySelector("#maquete-container");
const canvas = document.querySelector("#maquete-canvas");
const hotspotsHost = document.querySelector("#maquete-hotspots");
const detailCard = document.querySelector("#maquete-detail-card");
const bobBubble = document.querySelector("#maquete-bob-bubble");
const minigameHud = document.querySelector("#maquete-minigame-hud");
const exploreHint = document.querySelector("#maquete-explore-hint");
const compassEl = document.querySelector("#maquete-compass");
const crosshairEl = document.querySelector("#maquete-crosshair");
const jumpPillsHost = document.querySelector("#maquete-jump-pills");
const resetBtn = document.querySelector("#maquete-reset-btn");
const tourBtn = document.querySelector("#maquete-tour-btn");
const modeBtn = document.querySelector("#maquete-mode-btn");
const horseBtn = document.querySelector("#maquete-horse-btn");
const povBtn = document.querySelector("#maquete-pov-btn");
const camBtn = document.querySelector("#maquete-cam-btn");
const muteBtn = document.querySelector("#maquete-mute-btn");
const fsBtn = document.querySelector("#maquete-fullscreen-btn");
const badgesPill = document.querySelector("#maquete-badges-pill");
const introTourBtn = document.querySelector("#maquete-intro-tour-btn");
const introExploreBtn = document.querySelector("#maquete-intro-explore-btn");
const dragHint = document.querySelector("#maquete-drag-hint");
const lightingBtns = document.querySelectorAll("[data-lighting]");

if (container && canvas) {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Never allow browser context menu on right-click over 3D world
    container.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());

    // =========================================================================
    // 1. Massive 92x92 Open-World Terrain Math (10 units = 1 km -> 3–4 km separation)
    // =========================================================================
    const getRiverX = (z) => -7.5 + Math.sin(z * 0.085) * 3.8 - z * 0.04;
    const BRIDGE_SOUTH = { x: getRiverX(4.0), z: 4.0 };
    const BRIDGE_NORTH = { x: getRiverX(-12.0), z: -12.0 };

    const gaussian = (x, z, cx, cz, sigma) => {
        const d2 = (x - cx) ** 2 + (z - cz) ** 2;
        return Math.exp(-d2 / (2 * sigma * sigma));
    };

    const distToSegSq = (px, pz, ax, az, bx, bz) => {
        const vx = bx - ax;
        const vz = bz - az;
        const wx = px - ax;
        const wz = pz - az;
        const c1 = vx * wx + vz * wz;
        if (c1 <= 0) return wx * wx + wz * wz;
        const c2 = vx * vx + vz * vz;
        if (c2 <= c1) return (px - bx) ** 2 + (pz - bz) ** 2;
        const t = c1 / c2;
        const nx = ax + t * vx;
        const nz = az + t * vz;
        return (px - nx) ** 2 + (pz - nz) ** 2;
    };

    const TRAIL_SEGMENTS = [
        [0, 0, BRIDGE_SOUTH.x, BRIDGE_SOUTH.z],
        [BRIDGE_SOUTH.x, BRIDGE_SOUTH.z, -26, 18],
        [0, 0, BRIDGE_NORTH.x, BRIDGE_NORTH.z],
        [BRIDGE_NORTH.x, BRIDGE_NORTH.z, -24, -22],
        [0, 0, 8, 27],
        [0, 0, 24, -22],
        [0, 0, 34, 6],
    ];

    const getTerrainHeight = (x, z) => {
        const r = Math.hypot(x, z);
        if (r > 47.0) return -1.2;

        let h = 1.45 + Math.sin(x * 0.09) * Math.cos(z * 0.09) * 0.32;

        // 01 Forest Highlands (NW)
        h += gaussian(x, z, -24.0, -22.0, 9.5) * 2.15;

        // 04 Climate Ridge (NE)
        h += gaussian(x, z, 24.0, -22.0, 7.5) * 0.85;

        // 03 Rural Village & Pasture Gently Rolling Valley (S)
        h += gaussian(x, z, 6.0, 23.0, 9.0) * 0.35;

        // 06 Central Hub Sanctuary Plaza (smooth level crown)
        h += gaussian(x, z, 0, 0, 6.5) * 0.55;

        // River Valley Carving (preserved smoothly under north & south bridge approaches)
        const rx = getRiverX(z);
        const distRiver = Math.abs(x - rx);
        const bridgeEase =
            1 -
            Math.max(
                gaussian(x, z, BRIDGE_SOUTH.x, BRIDGE_SOUTH.z, 2.2),
                gaussian(x, z, BRIDGE_NORTH.x, BRIDGE_NORTH.z, 2.2),
            ) *
                0.35;
        if (r < 42.0 && distRiver < 4.2) {
            const carve = Math.cos((distRiver / 4.2) * (Math.PI * 0.5));
            h -= carve * carve * 1.15 * bridgeEase;
        }

        // Smooth Coastal Beach & Cliff Slope
        if (r > 39.5) {
            const tShore = Math.min(1, (r - 39.5) / 6.5);
            h = THREE.MathUtils.lerp(h, -0.85, tShore * tShore);
        }
        return h;
    };

    const getWalkHeight = (x, z) => {
        // Raised South Wooden Arch Bridge
        if (Math.abs(z - BRIDGE_SOUTH.z) < 1.65 && Math.abs(x - BRIDGE_SOUTH.x) < 4.4) {
            return Math.max(getTerrainHeight(x, z), 1.66);
        }
        // Raised North Wooden Arch Bridge
        if (Math.abs(z - BRIDGE_NORTH.z) < 1.65 && Math.abs(x - BRIDGE_NORTH.x) < 4.4) {
            return Math.max(getTerrainHeight(x, z), 1.66);
        }
        // Long East Harbor Pier
        if (x > 37.5 && x < 49.5 && Math.abs(z - 6.0) < 1.8) {
            return 1.56;
        }
        return Math.max(0.7, getTerrainHeight(x, z));
    };

    // -------------------------------------------------------------------------
    // 6 Distant Spaced Biomes (~3.0–4.4 km Apart)
    // -------------------------------------------------------------------------
    const HOTSPOTS = [
        {
            id: "floresta",
            stepNum: "01",
            tag: "ETAPA 01 · BASE NATURAL",
            shortLabel: "01 Floresta",
            title: "Floresta nativa, fauna e uso do solo",
            lead: "Nas colinas ao noroeste fica o maciço florestal: cervos, raposas, araras e um grande estoque de carbono vivo.",
            story: "Acompanhamos a cobertura do solo ano a ano para separar floresta preservada, zonas de transição e áreas abertas.",
            bobSpeech: "Aqui começa tudo! A floresta guarda carbono, segura a chuva e protege o rio. Quer ajudar a plantar novas mudas no minigame?",
            audioFile: "mq_01.mp3",
            highlights: [
                "Mapeamento anual de mata nativa, pasto e lavoura desde 1985",
                "Colinas preservadas protegem as nascentes e a bacia do rio",
                "Base territorial para medir pressão sobre cada bioma",
            ],
            sourceLabel: "Fontes: mapeamento anual de uso e cobertura da terra",
            nextHint: "Cruzando o rio para o sudoeste, a borda sofre pressão →",
            accent: "#4de094",
            moduleId: "mod-uso-terra",
            diveQuery: "Mostre a cobertura do solo MapBiomas no Pará em 2024: floresta e pastagem",
            position3D: [-24, 7.6, -22],
            beaconPos: [-24, getTerrainHeight(-24, -22) + 0.12, -22],
            beaconRadius: 5.5,
            bobPerch: [-18.5, getWalkHeight(-18.5, -17.5) + 0.2, -17.5],
            exploreSpawn: { x: -16.5, z: -15.5, yaw: 0.72 },
            cameraFocus: { position: [-8.0, 14.5, -3.0], target: [-20.0, 3.6, -20.0], fov: 40 },
        },
        {
            id: "desmatamento",
            stepNum: "02",
            tag: "ETAPA 02 · PRESSÃO NA BORDA",
            shortLabel: "02 Desmatamento",
            title: "Desmatamento e focos de fogo",
            lead: "A 4 km da mata fechada, sensores detectam rapidamente áreas recém-derrubadas e focos ativos de calor.",
            story: "Cruzar alertas de supressão e incêndios mostra exatamente onde a fronteira precisa de resposta rápida.",
            bobSpeech: "Alerta vermelho na fronteira! Sensores de satélite flagram novas clareiras e fogo rapidinho. Bora ajudar a apagar os focos?",
            audioFile: "mq_02.mp3",
            highlights: [
                "Detecções contínuas de supressão vegetal por município",
                "Focos ativos de calor ligados à limpeza e manejo da área",
                "Visualização no globo em pontos ou colunas 3D",
            ],
            sourceLabel: "Fontes: alertas de desmatamento e focos de calor por satélite",
            nextHint: "Ao leste do rio, o pasto e a vila rural se consolidam →",
            accent: "#ff7a3d",
            moduleId: "mod-desmatamento",
            diveQuery: "Mostre os alertas de desmatamento no Pará em hexágonos 3D em 2025",
            position3D: [-26, 4.8, 18],
            beaconPos: [-26, getTerrainHeight(-26, 18) + 0.12, 18],
            beaconRadius: 5.0,
            bobPerch: [-19.5, getWalkHeight(-19.5, 16.5) + 0.2, 16.5],
            exploreSpawn: { x: -17.5, z: 14.5, yaw: 1.15 },
            cameraFocus: { position: [-10.0, 12.5, 34.0], target: [-22.5, 2.0, 17.5], fov: 40 },
        },
        {
            id: "pecuaria",
            stepNum: "03",
            tag: "ETAPA 03 · CADEIA PRODUTIVA",
            shortLabel: "03 Pecuária",
            title: "Vila rural, lavouras e rebanho bovino",
            lead: "No vale sul ficam a vila, as lavouras, o curral, o rebanho e nosso cavalo pronto para cavalgar pelo território.",
            story: "Com pasto rotacionado e manejo eficiente, a pecuária produz melhor sem invadir novos trechos de floresta.",
            bobSpeech: "Olha a vila, as vaquinhas e o curral! Aqui dá para organizar o pasto rotacionado no minigame e cavalgar por toda a ilha.",
            audioFile: "mq_03.mp3",
            highlights: [
                "Efetivo bovino municipal e evolução histórica por região",
                "Cruzamento direto entre pastagens e abate inspecionado",
                "Práticas de intensificação que poupam novas áreas de mata",
            ],
            sourceLabel: "Fontes: censos agropecuários, rebanho municipal e abate oficial",
            nextHint: "Uso da terra e criação geram emissões medidas ao nordeste →",
            accent: "#b7dc68",
            moduleId: "mod-pecuaria",
            diveQuery: "Quais os 10 municípios com maior rebanho bovino no último ano disponível?",
            position3D: [8, 4.6, 27],
            beaconPos: [8, getTerrainHeight(8, 27) + 0.12, 27],
            beaconRadius: 5.5,
            bobPerch: [3.8, getWalkHeight(3.8, 24.5) + 0.2, 24.5],
            exploreSpawn: { x: 2.5, z: 19.5, yaw: -2.6 },
            cameraFocus: { position: [18.0, 12.0, 44.0], target: [9.5, 2.0, 26.0], fov: 40 },
        },
        {
            id: "emissoes",
            stepNum: "04",
            tag: "ETAPA 04 · IMPACTO CLIMÁTICO",
            shortLabel: "04 Emissões CO₂",
            title: "Emissões estimadas de CO₂",
            lead: "No setor nordeste acompanham-se as toneladas de gases de efeito estufa emitidas pelo desmatamento e rebanho.",
            story: "Somamos as emissões da mudança do uso do solo com as da atividade agropecuária para comparar municípios e biomas.",
            bobSpeech: "Subindo pro céu! Aqui medimos o rastro de carbono de cada município — clique nas nuvens douradas pra neutralizar!",
            audioFile: "mq_04.mp3",
            highlights: [
                "Balanço conjunto de desmatamento, manejo e fermentação bovina",
                "Séries históricas comparáveis entre estados e municípios",
                "Conexão imediata entre produção local e pegada climática",
            ],
            sourceLabel: "Fontes: inventário municipal de emissões de gases de efeito estufa",
            nextHint: "Da fazenda ao porto leste, as rotas seguem pelo oceano →",
            accent: "#f4c152",
            moduleId: "mod-emissoes",
            diveQuery: "Qual a evolução das emissões de gases de efeito estufa da agropecuária no Pará?",
            position3D: [24, 6.8, -22],
            beaconPos: [24, getTerrainHeight(24, -22) + 0.12, -22],
            beaconRadius: 4.8,
            bobPerch: [19.0, getWalkHeight(19.0, -18.5) + 0.2, -18.5],
            exploreSpawn: { x: 16.5, z: -15.5, yaw: -0.78 },
            cameraFocus: { position: [38.0, 13.0, -5.0], target: [25.5, 3.0, -21.0], fov: 39 },
        },
        {
            id: "exportacao",
            stepNum: "05",
            tag: "ETAPA 05 · PORTO & OCEANO",
            shortLabel: "05 Exportação",
            title: "Silos, cais e navio cargueiro",
            lead: "No extremo leste ficam os silos, o cais de madeira e o navio cargueiro levando cargas rastreadas pelo oceano.",
            story: "Seguimos a rota da origem municipal até os países importadores para separar carga sustentável de risco.",
            bobSpeech: "Olha o cargueiro no mar! No porto embarcamos só blocos verdes rastreados pro mundo todo. Bora testar no minigame?",
            audioFile: "mq_05.mp3",
            highlights: [
                "Localização de silos, frigoríficos e terminais portuários",
                "Rotas marítimas em 3D ligando municípios produtores ao exterior",
                "Auditoria territorial de ponta a ponta na cadeia comercial",
            ],
            sourceLabel: "Fontes: rastreamento de cadeias globais e unidades produtoras",
            nextHint: "Todas essas áreas convergem para o Hub central →",
            accent: "#66d2e8",
            moduleId: "mod-exportacao",
            diveQuery: "Para quais países vai a carne bovina exportada do Pará? Mostre as rotas no mapa.",
            position3D: [34, 5.2, 6],
            beaconPos: [34, getTerrainHeight(34, 6) + 0.12, 6],
            beaconRadius: 5.5,
            bobPerch: [29.0, getWalkHeight(29.0, 7.2) + 0.2, 7.2],
            exploreSpawn: { x: 26.5, z: 5.2, yaw: -1.45 },
            cameraFocus: { position: [56.0, 13.5, 24.0], target: [39.5, 2.2, 6.0], fov: 40 },
        },
        {
            id: "hub",
            stepNum: "06",
            tag: "ETAPA 06 · SÍNTESE INTELIGENTE",
            shortLabel: "06 Hub Ambiance",
            title: "Hub analítico e 29 leis ambientais",
            lead: "No centro do território, o Hub conecta mapas, séries históricas, clima, exportações e legislação em tempo real.",
            story: "Em vez de cruzar dezenas de planilhas, você pergunta em português comum e recebe mapas, gráficos e leis.",
            bobSpeech: "Bem-vindo ao centro da ilha! Tudo que vimos em quilômetros de distância se cruza aqui comigo e com as 29 leis ambientais!",
            audioFile: "mq_06.mp3",
            highlights: [
                "Cruzamento automático entre solo, desmatamento, rebanho e clima",
                "Checagem em tempo real nas 29 leis ambientais federais",
                "Relatórios completos prontos para exportar e compartilhar",
            ],
            sourceLabel: "Fontes: base territorial unificada e biblioteca jurídica ambiental",
            nextHint: "Fim do tour guiado · Monte a cavalo ou explore no globo!",
            accent: "#d7ed9f",
            moduleId: "mod-hub",
            diveQuery: "Compare desmatamento, rebanho bovino e emissões no Pará entre 2020 e 2024",
            position3D: [0, 7.2, 0],
            beaconPos: [0, getTerrainHeight(0, 0) + 0.12, 0],
            beaconRadius: 4.5,
            bobPerch: [-3.5, getWalkHeight(-3.5, 2.5) + 0.2, 2.5],
            exploreSpawn: { x: 0.0, z: 8.0, yaw: 0.0 },
            cameraFocus: { position: [20.0, 15.0, 22.0], target: [2.5, 3.2, -1.0], fov: 40 },
        },
    ];

    const OVERVIEW_CAM = {
        position: new THREE.Vector3(56, 39, 64),
        target: new THREE.Vector3(1.5, 1.5, 1.0),
        fov: 42,
    };

    const CINEMATIC_SHOTS = [
        { label: "🎬 Navio & Porto", position: [62, 10, 26], target: [39, 2.2, 6], fov: 38 },
        { label: "🎬 Vila & Cavalos", position: [14, 9, 38], target: [6, 2.2, 22], fov: 40 },
        { label: "🎬 Mata & Rio", position: [-28, 15, 4], target: [-16, 2.4, -14], fov: 42 },
    ];

    const TOUR_DURATION = 7.5;

    // -------------------------------------------------------------------------
    // Soft Particle Textures & Pre-Loaded Voice Clips
    // -------------------------------------------------------------------------
    const createSoftParticleTexture = (innerRgba, midRgba) => {
        const size = 64;
        const c = document.createElement("canvas");
        c.width = size;
        c.height = size;
        const ctx = c.getContext("2d");
        const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
        grad.addColorStop(0, innerRgba);
        grad.addColorStop(0.45, midRgba);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, size, size);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        return tex;
    };

    const softGlowTex = createSoftParticleTexture("rgba(255,255,255,1)", "rgba(255,255,255,0.45)");
    const softSmokeTex = createSoftParticleTexture("rgba(255,205,155,0.65)", "rgba(180,120,95,0.22)");

    const texLoader = new THREE.TextureLoader();
    const watercraftTex = texLoader.load("/models/Textures/colormap.png");
    watercraftTex.flipY = false;
    watercraftTex.colorSpace = THREE.SRGBColorSpace;

    let isMuted = false;
    let activeAudio = null;
    const audioCache = new Map();

    const stopBobVoice = () => {
        if (activeAudio) {
            activeAudio.pause();
            activeAudio.currentTime = 0;
            activeAudio = null;
        }
    };

    const playBobVoice = (fileName) => {
        if (isMuted || !fileName) return;
        stopBobVoice();
        let clip = audioCache.get(fileName);
        if (!clip) {
            clip = new Audio(`/audio/bob/${fileName}`);
            clip.preload = "auto";
            audioCache.set(fileName, clip);
        }
        clip.currentTime = 0;
        activeAudio = clip;
        clip.play().catch(() => {});
    };

    muteBtn?.addEventListener("click", () => {
        isMuted = !isMuted;
        muteBtn.classList.toggle("is-muted", isMuted);
        muteBtn.setAttribute("aria-pressed", String(isMuted));
        muteBtn.textContent = isMuted ? "🔇" : "🔊";
        if (isMuted) stopBobVoice();
    });

    // =========================================================================
    // Scene, Camera & Renderer
    // =========================================================================
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x071216, 0.0042);

    const getBaseFov = () => (container.clientWidth < 640 ? 48 : OVERVIEW_CAM.fov);

    const camera = new THREE.PerspectiveCamera(
        getBaseFov(),
        Math.max(container.clientWidth, 1) / Math.max(container.clientHeight, 1),
        0.15,
        420,
    );
    camera.position.copy(OVERVIEW_CAM.position);
    camera.rotation.order = "YXZ";

    const renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;

    // =========================================================================
    // 2. Vast Living Ocean & 92x92 Sculpted Terrain with Dirt Trails
    // =========================================================================
    const wavePlaneGeo = new THREE.PlaneGeometry(340, 340, 64, 64);
    wavePlaneGeo.rotateX(-Math.PI / 2);
    const wavePosAttr = wavePlaneGeo.attributes.position;
    const waveBaseXZ = [];
    for (let i = 0; i < wavePosAttr.count; i += 1) {
        waveBaseXZ.push(wavePosAttr.getX(i), wavePosAttr.getZ(i));
    }

    const oceanMat = new THREE.MeshStandardMaterial({
        color: 0x0d5266,
        emissive: 0x052430,
        emissiveIntensity: 0.45,
        roughness: 0.36,
        metalness: 0.24,
        transparent: true,
        opacity: 0.94,
    });
    const oceanMesh = new THREE.Mesh(wavePlaneGeo, oceanMat);
    oceanMesh.position.y = -0.2;
    oceanMesh.receiveShadow = true;
    scene.add(oceanMesh);

    const shorelineFoamMat = new THREE.MeshBasicMaterial({
        color: 0xa6eefc,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
    });
    const shorelineFoam = new THREE.Mesh(new THREE.RingGeometry(42.5, 45.0, 80), shorelineFoamMat);
    shorelineFoam.rotation.x = -Math.PI / 2;
    shorelineFoam.position.y = -0.05;
    scene.add(shorelineFoam);

    const islandGroup = new THREE.Group();
    scene.add(islandGroup);
    const walkTargets = [];

    const terrainGeo = new THREE.PlaneGeometry(98, 98, 120, 120);
    terrainGeo.rotateX(-Math.PI / 2);
    const tPos = terrainGeo.attributes.position;
    const tCols = new Float32Array(tPos.count * 3);

    const cForest = new THREE.Color("#235935");
    const cPasture = new THREE.Color("#5a7a37");
    const cClearing = new THREE.Color("#78442f");
    const cPort = new THREE.Color("#32444a");
    const cTrail = new THREE.Color("#9e8356");
    const cSand = new THREE.Color("#c2ad72");
    const cRiverBed = new THREE.Color("#2d524e");
    const cCliff = new THREE.Color("#36302a");
    const tmpCol = new THREE.Color();

    for (let i = 0; i < tPos.count; i += 1) {
        const vx = tPos.getX(i);
        const vz = tPos.getZ(i);
        const vy = getTerrainHeight(vx, vz);
        tPos.setY(i, vy);

        const r = Math.hypot(vx, vz);
        const wF = gaussian(vx, vz, -24, -22, 10.5);
        const wC = gaussian(vx, vz, -26, 18, 6.2);
        const wP = gaussian(vx, vz, 34, 6, 6.8);

        tmpCol.copy(cPasture);
        tmpCol.lerp(cForest, Math.min(1, wF * 1.4));
        tmpCol.lerp(cClearing, Math.min(1, wC * 1.45));
        tmpCol.lerp(cPort, Math.min(1, wP * 1.35));

        // Paint crisp dirt trails connecting Hub to all 5 distant biomes
        let minTrailD2 = 9999;
        for (let s = 0; s < TRAIL_SEGMENTS.length; s += 1) {
            const [ax, az, bx, bz] = TRAIL_SEGMENTS[s];
            const d2 = distToSegSq(vx, vz, ax, az, bx, bz);
            if (d2 < minTrailD2) minTrailD2 = d2;
        }
        if (minTrailD2 < 2.25 && r < 40) {
            const trailBlend = Math.max(0, 1 - Math.sqrt(minTrailD2) / 1.5);
            tmpCol.lerp(cTrail, trailBlend * 0.85);
        }

        const rx = getRiverX(vz);
        const dRiv = Math.abs(vx - rx);
        if (r < 41.5 && dRiv < 3.2) {
            tmpCol.lerp(cRiverBed, Math.max(0, 1 - dRiv / 3.2) * 0.85);
        }
        if (r > 39.2) {
            const sandT = THREE.MathUtils.clamp((r - 39.2) / 3.2, 0, 1);
            tmpCol.lerp(cSand, sandT);
        }
        if (vy < 0.0) {
            tmpCol.lerp(cCliff, THREE.MathUtils.clamp(-vy / 0.85, 0, 1));
        }

        tCols[i * 3] = tmpCol.r;
        tCols[i * 3 + 1] = tmpCol.g;
        tCols[i * 3 + 2] = tmpCol.b;
    }
    terrainGeo.setAttribute("color", new THREE.BufferAttribute(tCols, 3));
    terrainGeo.computeVertexNormals();

    const terrainMesh = new THREE.Mesh(terrainGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
    terrainMesh.receiveShadow = true;
    terrainMesh.castShadow = true;
    islandGroup.add(terrainMesh);
    walkTargets.push(terrainMesh);

    const rockBase = new THREE.Mesh(
        new THREE.ConeGeometry(44.0, 22.0, 24, 6),
        new THREE.MeshStandardMaterial({ color: 0x332e29, roughness: 0.94, flatShading: true }),
    );
    rockBase.rotation.x = Math.PI;
    rockBase.position.y = -11.0;
    islandGroup.add(rockBase);

    // Winding Turquoise River & Two Raised Wooden Arch Bridges
    const riverPts = [];
    for (let z = -39.0; z <= 39.0; z += 4.5) {
        riverPts.push(new THREE.Vector3(getRiverX(z), 0.72, z));
    }
    const riverCurve = new THREE.CatmullRomCurve3(riverPts);
    const river = new THREE.Mesh(
        new THREE.TubeGeometry(riverCurve, 84, 1.85, 10, false),
        new THREE.MeshStandardMaterial({
            color: 0x26b2c2,
            emissive: 0x0b404d,
            emissiveIntensity: 0.48,
            roughness: 0.14,
            metalness: 0.28,
            transparent: true,
            opacity: 0.9,
        }),
    );
    river.scale.y = 0.16;
    river.position.y = 0.62;
    islandGroup.add(river);

    const riverRipples = [];
    const rippleGeo = new THREE.SphereGeometry(0.16, 6, 6);
    const rippleMat = new THREE.MeshBasicMaterial({ color: 0xc2f8ff, transparent: true, opacity: 0.72 });
    for (let r = 0; r < 18; r += 1) {
        const rip = new THREE.Mesh(rippleGeo, rippleMat);
        rip.scale.set(2.4, 0.3, 1.1);
        islandGroup.add(rip);
        riverRipples.push({ mesh: rip, offset: r / 18 });
    }

    const woodMat = new THREE.MeshStandardMaterial({ color: 0x734f34, roughness: 0.88 });
    const buildBridge = (bx, bz) => {
        const g = new THREE.Group();
        g.position.set(bx, 1.56, bz);
        const deck = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.24, 3.1), woodMat);
        deck.castShadow = true;
        deck.receiveShadow = true;
        g.add(deck);
        walkTargets.push(deck);
        [-1.4, 1.4].forEach((rz) => {
            const rail = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.12, 0.12), woodMat);
            rail.position.set(0, 0.65, rz);
            g.add(rail);
            [-3.6, 0, 3.6].forEach((rx) => {
                const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 1.4, 6), woodMat);
                post.position.set(rx, 0.15, rz);
                g.add(post);
            });
        });
        islandGroup.add(g);
    };
    buildBridge(BRIDGE_SOUTH.x, BRIDGE_SOUTH.z);
    buildBridge(BRIDGE_NORTH.x, BRIDGE_NORTH.z);

    // Long East Harbor Wooden Pier
    const pierDeck = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.24, 3.4), woodMat);
    pierDeck.position.set(43.2, 1.44, 6.0);
    pierDeck.castShadow = true;
    pierDeck.receiveShadow = true;
    islandGroup.add(pierDeck);
    walkTargets.push(pierDeck);
    [39.0, 42.2, 45.4, 48.2].forEach((px) => {
        [-1.35, 1.35].forEach((pzOff) => {
            const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 3.2, 7), woodMat);
            post.position.set(px, 0.1, 6.0 + pzOff);
            islandGroup.add(post);
        });
    });

    // =========================================================================
    // 3. Real CC0/MIT 3D GLB Loader (with Geometry-Verified Bone Posing & Texture Fix)
    // =========================================================================
    const gltfLoader = new GLTFLoader();
    const templateCache = new Map();
    const animatedRigs = [];
    const npcActors = [];
    const clickableLandmarks = [];
    let commonTreeTemplate = null;
    let cowTemplate = null;

    const loadGlbTemplate = (fileName) => {
        if (templateCache.has(fileName)) return templateCache.get(fileName);
        const promise = new Promise((resolve) => {
            gltfLoader.load(
                `/models/${fileName}`,
                (gltf) => {
                    const box = new THREE.Box3().setFromObject(gltf.scene);
                    resolve({ scene: gltf.scene, animations: gltf.animations || [], box });
                },
                undefined,
                () => resolve(null),
            );
        });
        templateCache.set(fileName, promise);
        return promise;
    };

    const findClip = (animations, candidates) => {
        if (!animations?.length) return null;
        for (const cand of candidates) {
            const found = animations.find((a) => a.name.toLowerCase().includes(cand));
            if (found) return found;
        }
        return animations[0];
    };

    const spawnGlb = async (
        fileName,
        {
            x = 0,
            z = 0,
            y = null,
            height = 2.0,
            rotY = 0,
            parent = islandGroup,
            skinned = false,
            applyWatercraftTex = false,
        } = {},
    ) => {
        const tpl = await loadGlbTemplate(fileName);
        if (!tpl) return null;

        const root = skinned ? cloneSkinned(tpl.scene) : tpl.scene.clone();
        const boxH = Math.max(tpl.box.max.y - tpl.box.min.y, 0.01);
        const sc = height / boxH;
        root.scale.setScalar(sc);
        root.position.y = -tpl.box.min.y * sc;

        root.traverse((obj) => {
            if (obj.isMesh) {
                obj.castShadow = true;
                obj.receiveShadow = true;
                if (applyWatercraftTex && obj.material) {
                    obj.material = obj.material.clone();
                    obj.material.map = watercraftTex;
                    obj.material.roughness = 0.55;
                    obj.material.needsUpdate = true;
                }
            }
        });

        const wrapper = new THREE.Group();
        wrapper.add(root);
        wrapper.position.set(x, y ?? getWalkHeight(x, z), z);
        wrapper.rotation.y = rotY;
        parent.add(wrapper);
        return { wrapper, root, animations: tpl.animations };
    };

    // Geometry-Self-Verified Bone Solver: tests both +- signs on each arm & leg so ZERO T-pose or inverted limbs!
    const createHumanPoseRig = (root) => {
        root.updateMatrixWorld(true);
        const rootQ = new THREE.Quaternion();
        root.getWorldQuaternion(rootQ);
        const rootInv = rootQ.clone().invert();
        const xAxis = new THREE.Vector3(1, 0, 0);
        const zAxis = new THREE.Vector3(0, 0, 1);

        const bindLimb = (upperA, upperB, childA, childB, isArm) => {
            const b = root.getObjectByName(upperA) || root.getObjectByName(upperB);
            if (!b) return null;
            const child = root.getObjectByName(childA) || root.getObjectByName(childB) || b.children[0];
            const restQuat = b.quaternion.clone();
            const wq = new THREE.Quaternion();
            b.getWorldQuaternion(wq);
            const relInv = rootInv.clone().multiply(wq).invert();
            const localX = xAxis.clone().applyQuaternion(relInv).normalize();
            const localZ = zAxis.clone().applyQuaternion(relInv).normalize();

            let downSign = 1;
            let fwdSign = 1;
            if (child) {
                const pA = new THREE.Vector3();
                const pB = new THREE.Vector3();
                if (isArm) {
                    b.quaternion.copy(restQuat);
                    b.rotateOnAxis(localZ, 1.15);
                    b.updateMatrixWorld(true);
                    child.getWorldPosition(pA);
                    b.quaternion.copy(restQuat);
                    b.rotateOnAxis(localZ, -1.15);
                    b.updateMatrixWorld(true);
                    child.getWorldPosition(pB);
                    downSign = pA.y < pB.y ? 1 : -1;
                }
                b.quaternion.copy(restQuat);
                if (isArm) b.rotateOnAxis(localZ, downSign * 1.15);
                b.rotateOnAxis(localX, 0.7);
                b.updateMatrixWorld(true);
                child.getWorldPosition(pA);
                root.worldToLocal(pA);

                b.quaternion.copy(restQuat);
                if (isArm) b.rotateOnAxis(localZ, downSign * 1.15);
                b.rotateOnAxis(localX, -0.7);
                b.updateMatrixWorld(true);
                child.getWorldPosition(pB);
                root.worldToLocal(pB);
                fwdSign = pA.z > pB.z ? 1 : -1;
                b.quaternion.copy(restQuat);
                b.updateMatrixWorld(true);
            }
            return { bone: b, restQuat, localX, localZ, downSign, fwdSign };
        };

        return {
            armL: bindLimb("UpperArmL", "UpperArm.L", "HandL", "Hand.L", true),
            armR: bindLimb("UpperArmR", "UpperArm.R", "HandR", "Hand.R", true),
            legL: bindLimb("UpperLegL", "UpperLeg.L", "FootL", "Foot.L", false),
            legR: bindLimb("UpperLegR", "UpperLeg.R", "FootR", "Foot.R", false),
            shinL: bindLimb("LowerLegL", "LowerLeg.L", "FootL", "Foot.L", false),
            shinR: bindLimb("LowerLegR", "LowerLeg.R", "FootR", "Foot.R", false),
            mode: "idle",
        };
    };

    const poseLimb = (entry, downAngle, fwdAngle) => {
        if (!entry) return;
        entry.bone.quaternion.copy(entry.restQuat);
        if (downAngle) entry.bone.rotateOnAxis(entry.localZ, entry.downSign * downAngle);
        if (fwdAngle) entry.bone.rotateOnAxis(entry.localX, entry.fwdSign * fwdAngle);
    };

    const updateHumanPose = (rig, t, phase = 0) => {
        if (!rig) return;
        const { armL, armR, legL, legR, shinL, shinR, mode } = rig;

        if (mode === "ride") {
            poseLimb(armL, 0.95, 0.45);
            poseLimb(armR, 0.95, 0.45);
            poseLimb(legL, 0.35, 0.72);
            poseLimb(legR, 0.35, 0.72);
            poseLimb(shinL, 0, -0.85);
            poseLimb(shinR, 0, -0.85);
            return;
        }
        if (mode === "walk" || mode === "run") {
            const spd = mode === "run" ? 13 : 8;
            const amp = mode === "run" ? 0.65 : 0.45;
            const sw = Math.sin(t * spd + phase) * amp;
            poseLimb(armL, 1.15, -sw * 0.7);
            poseLimb(armR, 1.15, sw * 0.7);
            poseLimb(legL, 0, sw);
            poseLimb(legR, 0, -sw);
            poseLimb(shinL, 0, Math.min(0, -sw * 0.7));
            poseLimb(shinR, 0, Math.min(0, sw * 0.7));
            return;
        }
        if (mode === "wave") {
            poseLimb(armL, 1.15, 0.04);
            poseLimb(armR, -0.45 + Math.sin(t * 7.5) * 0.35, 0.18);
            poseLimb(legL, 0, 0);
            poseLimb(legR, 0, 0);
            poseLimb(shinL, 0, 0);
            poseLimb(shinR, 0, 0);
            return;
        }

        const br = Math.sin(t * 2.2 + phase) * 0.04;
        poseLimb(armL, 1.15 + br, 0);
        poseLimb(armR, 1.15 + br, 0);
        poseLimb(legL, 0, 0);
        poseLimb(legR, 0, 0);
        poseLimb(shinL, 0, 0);
        poseLimb(shinR, 0, 0);
    };

    // Seed Deterministic World Population across 3–4 km Spaced Biomes
    let seed = 919;
    const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return (seed - 1) / 2147483646;
    };

    // 01 Forest Highlands (NW)
    const forestModels = ["CommonTree_1.glb", "CommonTree_3.glb", "PineTree_2.glb"];
    loadGlbTemplate("CommonTree_1.glb").then((tpl) => (commonTreeTemplate = tpl));
    loadGlbTemplate("Cow.glb").then((tpl) => (cowTemplate = tpl));

    for (let i = 0; i < 48; i += 1) {
        const ang = rand() * Math.PI * 2;
        const rad = Math.sqrt(rand()) * 11.5;
        const tx = -24.0 + Math.cos(ang) * rad;
        const tz = -22.0 + Math.sin(ang) * rad;
        if (Math.hypot(tx, tz) > 38.0 || tx > getRiverX(tz) - 3.5) continue;
        const mdl = forestModels[i % forestModels.length];
        spawnGlb(mdl, { x: tx, z: tz, height: 3.4 + rand() * 2.2, rotY: rand() * Math.PI * 2 });
    }

    const natureDetails = ["Bush_1.glb", "BushBerries_1.glb", "Flowers.glb", "Mushroom_1.glb", "Rock_1.glb"];
    for (let i = 0; i < 36; i += 1) {
        const ang = rand() * Math.PI * 2;
        const rad = rand() * 12.0;
        const px = -24.0 + Math.cos(ang) * rad;
        const pz = -22.0 + Math.sin(ang) * rad;
        if (Math.hypot(px, pz) > 38.0 || px > getRiverX(pz) - 3.2) continue;
        const mdl = natureDetails[i % natureDetails.length];
        const h = mdl.includes("Flower") || mdl.includes("Mushroom") ? 0.6 : 1.05 + rand() * 0.55;
        spawnGlb(mdl, { x: px, z: pz, height: h, rotY: rand() * Math.PI * 2 });
    }

    [
        { file: "Deer.glb", cx: -21.0, cz: -23.5, rad: 3.5, speed: 0.24, h: 1.65 },
        { file: "Deer.glb", cx: -27.0, cz: -19.0, rad: 3.0, speed: -0.22, h: 1.58 },
        { file: "Fox.glb", cx: -19.5, cz: -16.5, rad: 2.8, speed: 0.36, h: 0.85 },
        { file: "Fox.glb", cx: -25.5, cz: -26.5, rad: 3.2, speed: -0.32, h: 0.82 },
    ].forEach((w, idx) => {
        spawnGlb(w.file, { x: w.cx, z: w.cz, height: w.h, skinned: true }).then((res) => {
            if (!res) return;
            const mixer = new THREE.AnimationMixer(res.root);
            const clip = findClip(res.animations, ["walk", "trot", "gallop", "run", "idle"]);
            if (clip) mixer.clipAction(clip).play();
            animatedRigs.push({ type: "wander", wrapper: res.wrapper, mixer, cx: w.cx, cz: w.cz, rad: w.rad, speed: w.speed, phase: idx * 1.9 });
        });
    });

    // 02 Deforestation Clearing (SW, ~4 km from Forest & ~3.5 km from Pasture)
    [
        [-29.2, 16.2],
        [-26.0, 20.5],
        [-22.2, 15.8],
        [-28.5, 21.6],
        [-24.2, 13.8],
        [-27.5, 18.2],
    ].forEach(([dx, dz], idx) => {
        spawnGlb("CommonTree_Dead_1.glb", { x: dx, z: dz, height: 2.8 + (idx % 3) * 0.6, rotY: idx * 1.1 });
    });

    const fireEmbers = [];
    const emberMat = new THREE.MeshStandardMaterial({ color: 0xff9a44, emissive: 0xff5518, emissiveIntensity: 1.75, roughness: 0.3 });
    [
        [-26.5, 17.5],
        [-24.8, 19.2],
        [-27.8, 19.0],
        [-24.0, 16.6],
    ].forEach(([fx, fz], idx) => {
        const fy = getTerrainHeight(fx, fz) + 0.28;
        const ember = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), emberMat);
        ember.position.set(fx, fy, fz);
        ember.userData = { baseY: fy, phase: idx * 1.4 };
        islandGroup.add(ember);
        fireEmbers.push(ember);
    });

    const smokeCount = 36;
    const smokeGeo = new THREE.BufferGeometry();
    const smokePos = new Float32Array(smokeCount * 3);
    const smokeMeta = [];
    for (let i = 0; i < smokeCount; i += 1) {
        const sx = -26.0 + (rand() - 0.5) * 4.5;
        const sz = 18.0 + (rand() - 0.5) * 4.5;
        const prog = rand();
        smokePos[i * 3] = sx;
        smokePos[i * 3 + 1] = 1.6 + prog * 5.2;
        smokePos[i * 3 + 2] = sz;
        smokeMeta.push({ baseX: sx, baseZ: sz, prog, speed: 0.2 + rand() * 0.14, phase: rand() * 6.28 });
    }
    smokeGeo.setAttribute("position", new THREE.BufferAttribute(smokePos, 3));
    const smokeMat = new THREE.PointsMaterial({
        map: softSmokeTex,
        color: 0xffa66b,
        size: 0.85,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
    });
    const smokeSystem = new THREE.Points(smokeGeo, smokeMat);
    islandGroup.add(smokeSystem);

    // 03 Rural Village Hamlet & Spacious Pasture (South)
    spawnGlb("House_1.glb", { x: -1.5, z: 17.5, height: 3.4, rotY: 0.4 });
    spawnGlb("House_1.glb", { x: 4.5, z: 16.5, height: 3.2, rotY: -0.55 });
    spawnGlb("Mill.glb", { x: 1.5, z: 13.0, height: 4.6, rotY: 0.15 });
    spawnGlb("Well.glb", { x: 1.5, z: 18.5, height: 1.4, rotY: 0.1 });

    for (let row = 0; row < 2; row += 1) {
        for (let col = 0; col < 5; col += 1) {
            spawnGlb(row === 0 ? "Corn_Crop.glb" : "Pumpkin_Crop.glb", {
                x: -3.5 + col * 1.6,
                z: 21.5 + row * 1.4,
                height: row === 0 ? 1.1 : 0.65,
                rotY: rand() * 0.4,
            });
        }
    }

    spawnGlb("curral_leiteria.glb", { x: 16.5, z: 29.5, height: 1.85, rotY: -1.15 });
    [
        [5.5, 32.0, 0.2],
        [9.0, 32.2, -0.15],
        [12.5, 25.5, 1.3],
    ].forEach(([fx, fz, fr]) => spawnGlb("Fence.glb", { x: fx, z: fz, height: 0.95, rotY: fr }));
    [
        [10.2, 29.5],
        [11.4, 30.2],
        [9.5, 30.6],
    ].forEach(([hx, hz]) => spawnGlb("Hay.glb", { x: hx, z: hz, height: 0.85, rotY: rand() * Math.PI }));

    [
        { file: "Cow.glb", cx: 5.5, cz: 26.5, rad: 2.2, speed: 0.2, h: 1.45 },
        { file: "Cow.glb", cx: 9.8, cz: 27.5, rad: 2.4, speed: -0.18, h: 1.45 },
        { file: "Cow.glb", cx: 4.2, cz: 30.2, rad: 1.8, speed: 0.18, h: 1.4 },
        { file: "Bull.glb", cx: 9.2, cz: 23.8, rad: 2.0, speed: -0.22, h: 1.65 },
        { file: "Bull.glb", cx: 7.2, cz: 29.5, rad: 1.8, speed: 0.21, h: 1.6 },
    ].forEach((c, idx) => {
        spawnGlb(c.file, { x: c.cx, z: c.cz, height: c.h, skinned: true }).then((res) => {
            if (!res) return;
            const mixer = new THREE.AnimationMixer(res.root);
            const clip = findClip(res.animations, ["walk", "idle", "eat"]);
            if (clip) mixer.clipAction(clip).play();
            animatedRigs.push({ type: "wander", wrapper: res.wrapper, mixer, cx: c.cx, cz: c.cz, rad: c.rad, speed: c.speed, phase: idx * 1.4 });
        });
    });

    // Riverbank Capybaras (sunk subtly into bank so built-in pad blends seamlessly)
    [
        { z: 9.5, offX: 3.1, rot: -1.1 },
        { z: 11.2, offX: 3.4, rot: -1.6 },
        { z: -5.5, offX: -3.2, rot: 1.2 },
    ].forEach((cp) => {
        const cx = getRiverX(cp.z) + cp.offX;
        spawnGlb("capivara.glb", { x: cx, z: cp.z, y: getWalkHeight(cx, cp.z) - 0.08, height: 0.72, rotY: cp.rot });
    });

    // 04 CO₂ Telemetry Towers (NE)
    const co2Mat = new THREE.MeshStandardMaterial({
        color: 0xf4c152,
        emissive: 0xc28119,
        emissiveIntensity: 0.65,
        transparent: true,
        opacity: 0.86,
        roughness: 0.24,
    });
    const co2Bars = [];
    [
        [22.6, -22.0, 3.6],
        [24.0, -21.2, 5.0],
        [25.4, -22.6, 4.0],
    ].forEach(([bx, bz, bh], idx) => {
        const barGeo = new THREE.CylinderGeometry(0.32, 0.32, bh, 14);
        barGeo.translate(0, bh * 0.5, 0);
        const bar = new THREE.Mesh(barGeo, co2Mat);
        bar.position.set(bx, getTerrainHeight(bx, bz), bz);
        bar.userData = { phase: idx * 0.95 };
        islandGroup.add(bar);
        co2Bars.push(bar);
    });

    const co2BaseY = getTerrainHeight(24, -22);
    const co2Halo = new THREE.Mesh(
        new THREE.TorusGeometry(2.3, 0.06, 8, 44),
        new THREE.MeshBasicMaterial({ color: 0xf4c152, transparent: true, opacity: 0.52 }),
    );
    co2Halo.rotation.x = Math.PI / 2;
    co2Halo.position.set(24, co2BaseY + 4.4, -22);
    islandGroup.add(co2Halo);

    const co2PlumeCount = 34;
    const co2PlumeGeo = new THREE.BufferGeometry();
    const co2PlumePos = new Float32Array(co2PlumeCount * 3);
    const co2PlumeMeta = [];
    for (let i = 0; i < co2PlumeCount; i += 1) {
        const ang = rand() * Math.PI * 2;
        const rad = rand() * 1.9;
        const cx = 24 + Math.cos(ang) * rad;
        const cz = -22 + Math.sin(ang) * rad;
        const prog = rand();
        co2PlumePos[i * 3] = cx;
        co2PlumePos[i * 3 + 1] = co2BaseY + 1.0 + prog * 6.0;
        co2PlumePos[i * 3 + 2] = cz;
        co2PlumeMeta.push({ prog, speed: 0.2 + rand() * 0.14 });
    }
    co2PlumeGeo.setAttribute("position", new THREE.BufferAttribute(co2PlumePos, 3));
    const co2PlumeMat = new THREE.PointsMaterial({
        map: softGlowTex,
        color: 0xf6cf6d,
        size: 0.55,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
    });
    const co2PlumeSystem = new THREE.Points(co2PlumeGeo, co2PlumeMat);
    islandGroup.add(co2PlumeSystem);

    // 05 East Harbor, Silos, Upright Textured Cargo Ship & Ocean Boats
    spawnGlb("silos_graos.glb", { x: 33.0, z: 2.5, height: 4.5, rotY: -0.4 });
    const harborPad = new THREE.Mesh(
        new THREE.BoxGeometry(7.2, 0.35, 7.6),
        new THREE.MeshStandardMaterial({ color: 0x26353a, roughness: 0.72 }),
    );
    harborPad.position.set(34.0, getTerrainHeight(34.0, 6.0) - 0.04, 6.0);
    harborPad.receiveShadow = true;
    islandGroup.add(harborPad);

    // Dual-wrapper Ship Hierarchy so Euler Roll NEVER Flips Ship Upside Down!
    const shipHolder = new THREE.Group();
    shipHolder.rotation.order = "YXZ";
    const shipRollGroup = new THREE.Group();
    shipHolder.add(shipRollGroup);

    const shipWakeRing = new THREE.Mesh(
        new THREE.RingGeometry(1.8, 2.7, 24),
        new THREE.MeshBasicMaterial({ color: 0xbef5ff, side: THREE.DoubleSide, transparent: true, opacity: 0.45 }),
    );
    shipWakeRing.rotation.x = -Math.PI / 2;
    shipWakeRing.position.set(0, 0.12, -4.4);
    shipRollGroup.add(shipWakeRing);
    scene.add(shipHolder);

    spawnGlb("ship-cargo-a.glb", {
        x: 0,
        z: 0,
        y: 0.0,
        height: 3.4,
        rotY: Math.PI,
        parent: shipRollGroup,
        applyWatercraftTex: true,
    });

    const shipCurve = new THREE.CatmullRomCurve3(
        [
            new THREE.Vector3(53, -0.1, -4),
            new THREE.Vector3(56, -0.1, 14),
            new THREE.Vector3(40, -0.1, 44),
            new THREE.Vector3(-8, -0.1, 56),
            new THREE.Vector3(-48, -0.1, 36),
            new THREE.Vector3(-52, -0.1, -32),
            new THREE.Vector3(24, -0.1, -52),
            new THREE.Vector3(54, -0.1, -24),
        ],
        true,
    );
    let shipProgress = 0.0;
    let shipSpeedMult = 1.0;

    let fishingBoat = null;
    spawnGlb("boat-fishing-small.glb", {
        x: 34,
        z: 36,
        y: -0.08,
        height: 1.85,
        rotY: 0.85,
        parent: scene,
        applyWatercraftTex: true,
    }).then((res) => {
        if (res) fishingBoat = res.wrapper;
    });

    // Export Sea Arcs
    const exportArcs = [];
    const exportDestRings = [];
    [
        new THREE.Vector3(54, 7.2, -8),
        new THREE.Vector3(58, 8.6, 6),
        new THREE.Vector3(53, 6.6, 20),
    ].forEach((endPt, idx) => {
        const startPt = new THREE.Vector3(36, 4.2, 6);
        const midPt = new THREE.Vector3(46, 10.5 + idx * 0.6, (startPt.z + endPt.z) * 0.5);
        const curve = new THREE.QuadraticBezierCurve3(startPt, midPt, endPt);
        const arc = new THREE.Mesh(
            new THREE.TubeGeometry(curve, 28, 0.09, 6, false),
            new THREE.MeshStandardMaterial({
                color: 0x8cd4e6,
                emissive: 0x3da7c4,
                emissiveIntensity: 0.78,
                transparent: true,
                opacity: 0.76,
            }),
        );
        islandGroup.add(arc);
        [0, 0.5].forEach((stagger) => {
            const pulse = new THREE.Mesh(
                new THREE.SphereGeometry(0.22, 8, 8),
                new THREE.MeshBasicMaterial({ color: 0xe6fcff }),
            );
            islandGroup.add(pulse);
            exportArcs.push({ curve, pulse, offset: idx * 0.33 + stagger });
        });
        const destRing = new THREE.Mesh(
            new THREE.RingGeometry(0.45, 0.7, 18),
            new THREE.MeshBasicMaterial({ color: 0x9ae8fa, side: THREE.DoubleSide, transparent: true, opacity: 0.55 }),
        );
        destRing.position.copy(endPt);
        destRing.rotation.x = Math.PI / 2;
        destRing.userData = { phase: idx * 1.3 };
        islandGroup.add(destRing);
        exportDestRings.push(destRing);
    });

    // Overhead Animated Birds
    const birdRigs = [];
    [
        { file: "Parrot.glb", cx: -24, cy: 11.5, cz: -22, rx: 9.0, rz: 10.0, speed: 0.34, h: 1.05 },
        { file: "Parrot.glb", cx: -20, cy: 13.0, cz: -18, rx: 11.0, rz: 8.5, speed: 0.4, h: 0.98 },
        { file: "Parrot.glb", cx: -26, cy: 12.2, cz: -24, rx: 8.0, rz: 10.5, speed: -0.32, h: 1.0 },
        { file: "Flamingo.glb", cx: 12, cy: 12.0, cz: 10, rx: 32.0, rz: 28.0, speed: -0.18, h: 1.3 },
        { file: "Flamingo.glb", cx: 16, cy: 14.0, cz: 6, rx: 36.0, rz: 31.0, speed: 0.16, h: 1.3 },
    ].forEach((bd, idx) => {
        spawnGlb(bd.file, { x: bd.cx, y: bd.cy, z: bd.cz, height: bd.h, parent: scene, skinned: true }).then((res) => {
            if (!res) return;
            const mixer = new THREE.AnimationMixer(res.root);
            if (res.animations[0]) {
                const act = mixer.clipAction(res.animations[0]);
                act.time = idx * 0.35;
                act.play();
            }
            animatedRigs.push({ type: "bird", mixer });
            birdRigs.push({ ...bd, holder: res.wrapper, phase: idx * 1.9 });
        });
    });

    // 06 Clean Sleek Hub Ambiance Sanctuary Plaza (Flush Architectural Base)
    const hubBaseY = getTerrainHeight(0, 0);
    const hubPad = new THREE.Mesh(
        new THREE.CylinderGeometry(3.8, 4.2, 0.24, 32),
        new THREE.MeshStandardMaterial({ color: 0x1b2926, roughness: 0.55, metalness: 0.2 }),
    );
    hubPad.position.set(0, hubBaseY + 0.08, 0);
    hubPad.receiveShadow = true;
    const hubTrimRing = new THREE.Mesh(
        new THREE.RingGeometry(3.45, 3.72, 48),
        new THREE.MeshBasicMaterial({ color: 0xd7ed9f, side: THREE.DoubleSide, transparent: true, opacity: 0.6 }),
    );
    hubTrimRing.rotation.x = -Math.PI / 2;
    hubTrimRing.position.set(0, hubBaseY + 0.22, 0);
    islandGroup.add(hubPad, hubTrimRing);

    const hubSpireMat = new THREE.MeshStandardMaterial({
        color: 0xd7ed9f,
        emissive: 0x7cb342,
        emissiveIntensity: 0.75,
        roughness: 0.18,
        metalness: 0.32,
        transparent: true,
        opacity: 0.94,
    });
    const hubSpire = new THREE.Mesh(new THREE.OctahedronGeometry(1.35, 0), hubSpireMat);
    hubSpire.scale.set(0.85, 1.5, 0.85);
    hubSpire.position.set(0, hubBaseY + 3.6, 0);
    islandGroup.add(hubSpire);

    const hubRing = new THREE.Mesh(
        new THREE.TorusGeometry(2.6, 0.055, 8, 48),
        new THREE.MeshBasicMaterial({ color: 0xd7ed9f, transparent: true, opacity: 0.7 }),
    );
    hubRing.position.set(0, hubBaseY + 3.5, 0);
    hubRing.rotation.x = 1.08;
    islandGroup.add(hubRing);

    const hubRing2 = new THREE.Mesh(
        new THREE.TorusGeometry(3.3, 0.04, 8, 48),
        new THREE.MeshBasicMaterial({ color: 0x76cbb0, transparent: true, opacity: 0.48 }),
    );
    hubRing2.position.set(0, hubBaseY + 3.5, 0);
    hubRing2.rotation.x = -0.82;
    hubRing2.rotation.y = 0.55;
    islandGroup.add(hubRing2);

    // Causal Chain & Hub Telemetry Arcs (Displayed cleanly in Orbital mode; tucked away in 1st-Person game)
    const dioramaArcsGroup = new THREE.Group();
    islandGroup.add(dioramaArcsGroup);

    const causalChain = [];
    for (let i = 0; i < HOTSPOTS.length - 1; i += 1) {
        const fromSpot = HOTSPOTS[i];
        const toSpot = HOTSPOTS[i + 1];
        const p0 = new THREE.Vector3(...fromSpot.beaconPos).add(new THREE.Vector3(0, 1.2, 0));
        const p2 = new THREE.Vector3(...toSpot.beaconPos).add(new THREE.Vector3(0, 1.2, 0));
        const dist = p0.distanceTo(p2);
        const mid = p0.clone().lerp(p2, 0.5);
        mid.y += Math.max(4.5, dist * 0.3);
        const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2);

        const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(toSpot.accent), transparent: true, opacity: 0.26 });
        const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 36, 0.09, 6, false), mat);
        dioramaArcsGroup.add(tube);

        const orbMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });
        const orb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), orbMat);
        dioramaArcsGroup.add(orb);
        causalChain.push({ fromId: fromSpot.id, toId: toSpot.id, curve, mat, orb, orbMat, offset: i * 0.2 });
    }

    const hubBeams = [];
    const hubTop = new THREE.Vector3(0, hubBaseY + 3.5, 0);
    for (let i = 0; i < HOTSPOTS.length - 1; i += 1) {
        const srcSpot = HOTSPOTS[i];
        const start = new THREE.Vector3(...srcSpot.beaconPos).add(new THREE.Vector3(0, 1.2, 0));
        const mid = start.clone().lerp(hubTop, 0.5);
        mid.y += 3.5;
        const curve = new THREE.QuadraticBezierCurve3(start, mid, hubTop);
        const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(srcSpot.accent), transparent: true, opacity: 0.06 });
        const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 26, 0.06, 6, false), mat);
        dioramaArcsGroup.add(tube);

        const orbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(srcSpot.accent), transparent: true, opacity: 0 });
        const orb = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), orbMat);
        dioramaArcsGroup.add(orb);
        hubBeams.push({ curve, mat, orb, orbMat, offset: i * 0.19 });
    }

    // Ground Focus Beacon & Click-to-Walk Ripple
    const focusBeaconGroup = new THREE.Group();
    const beaconOuterMat = new THREE.MeshBasicMaterial({ color: 0xd7ed9f, side: THREE.DoubleSide, transparent: true, opacity: 0, depthWrite: false });
    const beaconOuter = new THREE.Mesh(new THREE.RingGeometry(0.86, 0.98, 40), beaconOuterMat);
    beaconOuter.rotation.x = -Math.PI / 2;
    const beaconInnerMat = new THREE.MeshBasicMaterial({ color: 0xd7ed9f, side: THREE.DoubleSide, transparent: true, opacity: 0, depthWrite: false });
    const beaconInner = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 32), beaconInnerMat);
    beaconInner.rotation.x = -Math.PI / 2;
    beaconInner.position.y = 0.05;
    focusBeaconGroup.add(beaconOuter, beaconInner);
    focusBeaconGroup.visible = false;
    islandGroup.add(focusBeaconGroup);

    const walkRippleMat = new THREE.MeshBasicMaterial({ color: 0xd7ed9f, side: THREE.DoubleSide, transparent: true, opacity: 0, depthWrite: false });
    const walkRipple = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.65, 24), walkRippleMat);
    walkRipple.rotation.x = -Math.PI / 2;
    walkRipple.visible = false;
    islandGroup.add(walkRipple);

    const moteCount = 160;
    const moteGeo = new THREE.BufferGeometry();
    const motePos = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i += 1) {
        motePos[i * 3] = (rand() - 0.5) * 76;
        motePos[i * 3 + 1] = rand() * 12.0 + 0.6;
        motePos[i * 3 + 2] = (rand() - 0.5) * 76;
    }
    moteGeo.setAttribute("position", new THREE.BufferAttribute(motePos, 3));
    const moteMat = new THREE.PointsMaterial({
        map: softGlowTex,
        color: 0xd7ed9f,
        size: 0.42,
        transparent: true,
        opacity: 0.58,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
    });
    const moteSystem = new THREE.Points(moteGeo, moteMat);
    islandGroup.add(moteSystem);

    // 3 Distant Friendly NPCs (Zero T-Pose with bindBone)
    const NPCS = [
        {
            id: "npc-marina",
            file: "NpcMarina.glb",
            name: "Marina · Guardiã da Mata",
            spotId: "floresta",
            x: -20.0,
            z: -18.0,
            height: 1.65,
            speech: "Oi! Sou a Marina. Acompanho a saúde da mata e dos animais silvestres aqui no noroeste. Que tal plantar novas árvores nos anéis verdes?",
        },
        {
            id: "npc-zepedro",
            file: "NpcFarmer.glb",
            name: "Zé Pedro · Pecuária Sustentável",
            spotId: "pecuaria",
            x: 11.5,
            z: 25.5,
            height: 1.68,
            speech: "Bão demais! Com pasto rotacionado e curral bem manejado a fazenda produz forte sem precisar derrubar nenhuma árvore nova.",
        },
        {
            id: "npc-lucas",
            file: "NpcWorker.glb",
            name: "Comandante Lucas · Porto",
            spotId: "exportacao",
            x: 37.5,
            z: 7.4,
            height: 1.68,
            speech: "Tudo pronto no cais! Só embarcamos no cargueiro lá fora os contêineres com origem 100% limpa e rastreada.",
        },
    ];

    NPCS.forEach((npc, idx) => {
        const hit = new THREE.Mesh(
            new THREE.SphereGeometry(1.1, 8, 8),
            new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
        );
        hit.position.set(npc.x, getWalkHeight(npc.x, npc.z) + 0.9, npc.z);
        hit.userData = { npc };
        islandGroup.add(hit);
        clickableLandmarks.push(hit);

        spawnGlb(npc.file, { x: npc.x, z: npc.z, height: npc.height, rotY: 0.4, skinned: true }).then((res) => {
            if (!res) return;
            const poseRig = createHumanPoseRig(res.root);
            npcActors.push({ data: npc, wrapper: res.wrapper, poseRig, phase: idx * 1.3 });
        });
    });

    HOTSPOTS.forEach((spot) => {
        const hit = new THREE.Mesh(
            new THREE.SphereGeometry(1.75, 8, 8),
            new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
        );
        hit.position.set(spot.beaconPos[0], spot.beaconPos[1] + 1.0, spot.beaconPos[2]);
        hit.userData = { spot };
        islandGroup.add(hit);
        clickableLandmarks.push(hit);
    });

    // =========================================================================
    // 4. Companion Bob, Explorer & Rideable Animated Horse
    // =========================================================================
    const bobGroup = new THREE.Group();
    const bobRig = new THREE.Group();
    bobGroup.add(bobRig);

    const bobSkinMat = new THREE.MeshStandardMaterial({ color: 0xb6e35c, emissive: 0x2c4f16, emissiveIntensity: 0.28, roughness: 0.55 });
    const bobDarkMat = new THREE.MeshStandardMaterial({ color: 0x0d120c, roughness: 0.18 });
    const bobBody = new THREE.Mesh(new THREE.SphereGeometry(0.38, 22, 16), bobSkinMat);
    bobBody.scale.set(1.08, 0.85, 0.94);
    bobBody.position.y = 0.34;
    bobBody.castShadow = true;
    bobRig.add(bobBody);

    [-1, 1].forEach((side) => {
        const dome = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 12), bobSkinMat);
        dome.position.set(side * 0.18, 0.58, 0.08);
        bobRig.add(dome);
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10), bobDarkMat);
        eye.scale.set(0.8, 1.15, 0.6);
        eye.position.set(side * 0.19, 0.61, 0.22);
        bobRig.add(eye);
    });
    const bobSmile = new THREE.Mesh(
        new THREE.TubeGeometry(
            new THREE.QuadraticBezierCurve3(
                new THREE.Vector3(-0.13, 0.35, 0.35),
                new THREE.Vector3(0, 0.26, 0.4),
                new THREE.Vector3(0.13, 0.35, 0.35),
            ),
            12,
            0.022,
            6,
            false,
        ),
        bobDarkMat,
    );
    const bobGlasses = new THREE.Group();
    [-0.185, 0.185].forEach((gx) => {
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.016, 6, 18), bobDarkMat);
        rim.position.set(gx, 0.61, 0.26);
        bobGlasses.add(rim);
    });
    const bridgeBar = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.024, 0.024), bobDarkMat);
    bridgeBar.position.set(0, 0.61, 0.27);
    bobGlasses.add(bridgeBar);
    bobGlasses.visible = false;
    bobRig.add(bobSmile, bobGlasses);
    bobGroup.position.set(-2.0, getWalkHeight(-2.0, 5.5), 5.5);
    islandGroup.add(bobGroup);

    // Walkable Human Explorer (hidden during 1st-person mode; visible in 3rd-person/Orbital)
    const explorerGroup = new THREE.Group();
    explorerGroup.position.set(0, getWalkHeight(0, 8.0), 8.0);
    explorerGroup.rotation.y = Math.PI;
    islandGroup.add(explorerGroup);

    const exState = { poseRig: null, mode: "idle" };
    const playExplorerAnim = (key) => {
        exState.mode = key === "celebrate" ? "wave" : key;
        if (exState.poseRig) exState.poseRig.mode = exState.mode;
    };

    spawnGlb("Explorer.glb", { x: 0, y: 0, z: 0, height: 1.65, parent: explorerGroup, skinned: true }).then((res) => {
        if (!res) return;
        exState.poseRig = createHumanPoseRig(res.root);
        exState.poseRig.mode = exState.mode;
    });

    // Rideable Horse waiting near Central Plaza / Trail
    const horseGroup = new THREE.Group();
    horseGroup.position.set(3.2, getWalkHeight(3.2, 6.2), 6.2);
    horseGroup.rotation.y = -0.9;
    islandGroup.add(horseGroup);

    const horseRingMat = new THREE.MeshBasicMaterial({ color: 0xf4c152, side: THREE.DoubleSide, transparent: true, opacity: 0.75 });
    const horseRing = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.2, 32), horseRingMat);
    horseRing.rotation.x = -Math.PI / 2;
    horseRing.position.y = 0.08;
    horseGroup.add(horseRing);

    const horseHit = new THREE.Mesh(
        new THREE.SphereGeometry(1.35, 8, 8),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    );
    horseHit.position.y = 1.05;
    horseHit.userData = { isHorse: true };
    horseGroup.add(horseHit);
    clickableLandmarks.push(horseHit);

    const horseState = { mixer: null, actions: {}, cur: null };
    const playHorseAnim = (key) => {
        const act = horseState.actions[key];
        if (!act || act === horseState.cur) return;
        act.reset().fadeIn(0.22).play();
        if (horseState.cur) horseState.cur.fadeOut(0.22);
        horseState.cur = act;
    };

    spawnGlb("Horse.glb", { x: 0, y: 0, z: 0, height: 1.65, parent: horseGroup, skinned: true }).then((res) => {
        if (!res) return;
        horseState.mixer = new THREE.AnimationMixer(res.root);
        const idle = findClip(res.animations, ["idle"]);
        const walk = findClip(res.animations, ["walk"]);
        const gallop = findClip(res.animations, ["gallop", "run"]);
        const jump = findClip(res.animations, ["jump"]);
        if (idle) horseState.actions.idle = horseState.mixer.clipAction(idle);
        if (walk) horseState.actions.walk = horseState.mixer.clipAction(walk);
        if (gallop) horseState.actions.gallop = horseState.mixer.clipAction(gallop);
        if (jump) {
            horseState.actions.jump = horseState.mixer.clipAction(jump);
            horseState.actions.jump.setLoop(THREE.LoopOnce);
        }
        playHorseAnim("idle");
    });

    // =========================================================================
    // 5. Lighting & Wide-World Shadows (+-54 Frustum)
    // =========================================================================
    const ambientLight = new THREE.AmbientLight(0xdff0e4, 0.78);
    const hemiLight = new THREE.HemisphereLight(0xc2e6d4, 0x222a24, 0.9);
    const dirLight = new THREE.DirectionalLight(0xfff1d6, 2.05);
    dirLight.position.set(42, 62, 34);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(2048, 2048);
    dirLight.shadow.camera.near = 5;
    dirLight.shadow.camera.far = 160;
    dirLight.shadow.camera.left = -54;
    dirLight.shadow.camera.right = 54;
    dirLight.shadow.camera.top = 54;
    dirLight.shadow.camera.bottom = -54;
    dirLight.shadow.bias = -0.0005;

    const rimLight = new THREE.DirectionalLight(0x7ac9a6, 1.15);
    rimLight.position.set(-40, 22, -32);

    const fireLight = new THREE.PointLight(0xff7722, 4.0, 18);
    fireLight.position.set(-26, 4.2, 18);
    islandGroup.add(fireLight);

    const hubPointLight = new THREE.PointLight(0xd7ed9f, 3.0, 16);
    hubPointLight.position.set(0, 6.2, 0);
    islandGroup.add(hubPointLight);

    scene.add(ambientLight, hemiLight, dirLight, rimLight);

    const LIGHTING_PRESETS = {
        day: {
            ambient: 0xdff0e4,
            ambientInt: 0.78,
            hemiSky: 0xc2e6d4,
            hemiGround: 0x222a24,
            dir: 0xfff1d6,
            dirInt: 2.05,
            dirPos: [42, 62, 34],
            rim: 0x7ac9a6,
            rimInt: 1.15,
            fireBase: 4.0,
            hubInt: 3.0,
            moteOpacity: 0.58,
            ocean: 0x0d5266,
            fog: 0x071216,
        },
        sunset: {
            ambient: 0x7a4836,
            ambientInt: 0.62,
            hemiSky: 0xff8a52,
            hemiGround: 0x251713,
            dir: 0xff702b,
            dirInt: 2.45,
            dirPos: [50, 20, 18],
            rim: 0xffc06b,
            rimInt: 1.85,
            fireBase: 5.5,
            hubInt: 4.0,
            moteOpacity: 0.74,
            ocean: 0x273549,
            fog: 0x160d10,
        },
        twilight: {
            ambient: 0x354454,
            ambientInt: 0.46,
            hemiSky: 0x36506e,
            hemiGround: 0x10171d,
            dir: 0x6e8ab8,
            dirInt: 0.9,
            dirPos: [-32, 38, -32],
            rim: 0x5cc4a3,
            rimInt: 2.0,
            fireBase: 6.5,
            hubInt: 4.8,
            moteOpacity: 0.9,
            ocean: 0x061f2e,
            fog: 0x05090e,
        },
    };
    let currentFireBase = LIGHTING_PRESETS.day.fireBase;

    const applyLighting = (mode) => {
        const p = LIGHTING_PRESETS[mode];
        if (!p) return;
        container.dataset.sky = mode;
        currentFireBase = p.fireBase;

        lightingBtns.forEach((btn) => {
            const active = btn.getAttribute("data-lighting") === mode;
            btn.classList.toggle("is-active", active);
            btn.setAttribute("aria-pressed", String(active));
        });

        const dur = reducedMotion ? 0 : 0.9;
        const cAmb = new THREE.Color(p.ambient);
        const cSky = new THREE.Color(p.hemiSky);
        const cGnd = new THREE.Color(p.hemiGround);
        const cDir = new THREE.Color(p.dir);
        const cRim = new THREE.Color(p.rim);
        const cOcean = new THREE.Color(p.ocean);
        const cFog = new THREE.Color(p.fog);

        gsap.to(ambientLight, { intensity: p.ambientInt, duration: dur });
        gsap.to(ambientLight.color, { r: cAmb.r, g: cAmb.g, b: cAmb.b, duration: dur });
        gsap.to(hemiLight.color, { r: cSky.r, g: cSky.g, b: cSky.b, duration: dur });
        gsap.to(hemiLight.groundColor, { r: cGnd.r, g: cGnd.g, b: cGnd.b, duration: dur });
        gsap.to(dirLight, { intensity: p.dirInt, duration: dur });
        gsap.to(dirLight.color, { r: cDir.r, g: cDir.g, b: cDir.b, duration: dur });
        gsap.to(dirLight.position, { x: p.dirPos[0], y: p.dirPos[1], z: p.dirPos[2], duration: dur });
        gsap.to(rimLight, { intensity: p.rimInt, duration: dur });
        gsap.to(rimLight.color, { r: cRim.r, g: cRim.g, b: cRim.b, duration: dur });
        gsap.to(hubPointLight, { intensity: p.hubInt, duration: dur });
        gsap.to(moteMat, { opacity: p.moteOpacity, duration: dur });
        gsap.to(oceanMat.color, { r: cOcean.r, g: cOcean.g, b: cOcean.b, duration: dur });
        gsap.to(scene.fog.color, { r: cFog.r, g: cFog.g, b: cFog.b, duration: dur });
    };

    lightingBtns.forEach((btn) => btn.addEventListener("click", () => applyLighting(btn.getAttribute("data-lighting"))));

    // =========================================================================
    // 6. Camera State, Dedicated Game Mode, First-Person & Minigames
    // =========================================================================
    const currentLookAt = OVERVIEW_CAM.target.clone();
    const spherical = new THREE.Spherical().setFromVector3(OVERVIEW_CAM.position.clone().sub(OVERVIEW_CAM.target));
    const camTweenState = {
        cx: OVERVIEW_CAM.position.x,
        cy: OVERVIEW_CAM.position.y,
        cz: OVERVIEW_CAM.position.z,
        tx: OVERVIEW_CAM.target.x,
        ty: OVERVIEW_CAM.target.y,
        tz: OVERVIEW_CAM.target.z,
        fov: getBaseFov(),
        active: false,
    };

    let selectedId = null;
    let activeBubbleData = null;
    let detailCardOpen = false;
    let exploreMode = false;
    let povMode = "first"; // "first" | "third"
    let fpYaw = 0;
    let fpPitch = -0.06;
    let isMounted = false;
    let hasHeardHorseVoice = false;
    let cinematicIdx = -1;
    let isHovered = false;
    let isPointerDown = false;
    let downX = 0;
    let downY = 0;
    let prevX = 0;
    let prevY = 0;
    let velTheta = 0;
    let velPhi = 0;
    let tourPlaying = false;
    let tourTween = null;
    const tourState = { progress: 0 };

    const keysDown = new Set();
    let clickWalkTarget = null;
    let jumpVelY = 0;
    let jumpOffset = 0;
    let nearbyTarget = null;
    let lastCompassUpdate = 0;
    const bobSpringVel = new THREE.Vector3();
    let bobOverrideTarget = null;

    const hotspotEls = new Map();
    const jumpPillEls = new Map();

    const flyCameraTo = (posArr, targetArr, targetFov = getBaseFov()) => {
        velTheta = 0;
        velPhi = 0;
        camTweenState.cx = camera.position.x;
        camTweenState.cy = camera.position.y;
        camTweenState.cz = camera.position.z;
        camTweenState.tx = currentLookAt.x;
        camTweenState.ty = currentLookAt.y;
        camTweenState.tz = currentLookAt.z;
        camTweenState.fov = camera.fov;
        camTweenState.active = true;

        const desiredFov = container.clientWidth < 640 ? Math.max(targetFov + 6, 44) : targetFov;
        gsap.killTweensOf(camTweenState);
        gsap.to(camTweenState, {
            cx: posArr[0],
            cy: posArr[1],
            cz: posArr[2],
            tx: targetArr[0],
            ty: targetArr[1],
            tz: targetArr[2],
            fov: desiredFov,
            duration: reducedMotion ? 0 : 1.15,
            ease: "power3.inOut",
            onComplete: () => {
                camTweenState.active = false;
            },
        });
    };

    const minigames = createMinigameManager({
        islandGroup,
        camera,
        canvas,
        reducedMotion,
        hudEl: minigameHud,
        getTerrainHeight,
        spawnTreeSapling: (parent, x, y, z) => {
            if (!commonTreeTemplate) return false;
            const clone = commonTreeTemplate.scene.clone();
            const boxH = Math.max(commonTreeTemplate.box.max.y - commonTreeTemplate.box.min.y, 0.01);
            const sc = 3.8 / boxH;
            clone.scale.setScalar(sc);
            clone.position.y = -commonTreeTemplate.box.min.y * sc;
            const holder = new THREE.Group();
            holder.add(clone);
            holder.position.set(x, y, z);
            holder.scale.setScalar(0.01);
            parent.add(holder);
            gsap.to(holder.scale, { x: 1, y: 1, z: 1, duration: reducedMotion ? 0.05 : 0.75, ease: "elastic.out(1, 0.5)" });
            return true;
        },
        spawnCowModel: (parent) => {
            if (!cowTemplate) return null;
            const clone = cloneSkinned(cowTemplate.scene);
            const boxH = Math.max(cowTemplate.box.max.y - cowTemplate.box.min.y, 0.01);
            const sc = 1.4 / boxH;
            clone.scale.setScalar(sc);
            clone.position.y = -cowTemplate.box.min.y * sc;
            parent.add(clone);
            return clone;
        },
        onBadgeEarned: ({ count, total }) => {
            if (badgesPill) badgesPill.textContent = `🌱 ${count}/${total} selos`;
        },
        onCelebrate: () => {
            playExplorerAnim("celebrate");
            window.setTimeout(() => {
                if (exploreMode && !isMounted) playExplorerAnim("idle");
            }, 1600);
            gsap.to(bobRig.rotation, { y: bobRig.rotation.y + Math.PI * 2, duration: 0.75, ease: "back.out(1.4)" });
        },
        onShipSail: () => {
            shipSpeedMult = 3.4;
            window.setTimeout(() => {
                shipSpeedMult = 1.0;
            }, 4500);
        },
        onStop: () => {
            container.classList.remove("is-minigame");
        },
    });

    const launchMinigame = (spotId) => {
        container.classList.add("is-minigame");
        detailCardOpen = false;
        renderBobBubble(null);
        syncSelectionUI();
        minigames.start(spotId);
    };

    const update3DFocusHighlights = (spot) => {
        const dur = reducedMotion ? 0 : 0.65;
        const activeId = spot?.id ?? null;

        causalChain.forEach((link) => {
            const highlighted = activeId && (link.fromId === activeId || link.toId === activeId);
            gsap.to(link.mat, { opacity: activeId ? (highlighted ? 0.92 : 0.1) : 0.26, duration: dur });
            gsap.to(link.orbMat, { opacity: activeId ? (highlighted ? 1.0 : 0.2) : 0.85, duration: dur });
        });

        const isHubFocus = activeId === "hub";
        hubBeams.forEach((beam) => {
            gsap.to(beam.mat, { opacity: isHubFocus ? 0.78 : 0.06, duration: dur });
            gsap.to(beam.orbMat, { opacity: isHubFocus ? 1.0 : 0.0, duration: dur });
        });

        gsap.to(hubSpireMat, { emissiveIntensity: isHubFocus ? 1.35 : 0.75, duration: dur });

        if (spot) {
            focusBeaconGroup.visible = true;
            const accentCol = new THREE.Color(spot.accent);
            beaconOuterMat.color.copy(accentCol);
            beaconInnerMat.color.copy(accentCol);
            gsap.to(focusBeaconGroup.position, {
                x: spot.beaconPos[0],
                y: spot.beaconPos[1],
                z: spot.beaconPos[2],
                duration: dur,
                ease: "power2.out",
            });
            gsap.to(focusBeaconGroup.scale, {
                x: spot.beaconRadius,
                y: 1,
                z: spot.beaconRadius,
                duration: dur,
                ease: "power2.out",
            });
            gsap.to(beaconOuterMat, { opacity: 0.74, duration: dur });
            gsap.to(beaconInnerMat, { opacity: 0.48, duration: dur });
        } else {
            gsap.to([beaconOuterMat, beaconInnerMat], {
                opacity: 0,
                duration: dur * 0.7,
                onComplete: () => {
                    if (!selectedId) focusBeaconGroup.visible = false;
                },
            });
        }
    };

    const renderBobBubble = (data) => {
        activeBubbleData = data;
        bobGlasses.visible = Boolean(data);
        if (!bobBubble) return;
        if (!data) {
            bobBubble.hidden = true;
            bobBubble.innerHTML = "";
            return;
        }
        const spot = data.spot;
        const accent = spot?.accent || "#d7ed9f";
        bobBubble.hidden = false;
        bobBubble.style.setProperty("--bob-accent", accent);
        bobBubble.innerHTML = `
            <div class="mq-bb-head">
                <span class="mq-bb-who"><span class="mq-bb-dot"></span>BOB EXPLICA · ${spot ? spot.shortLabel : data.tag}</span>
                <button type="button" class="mq-bb-close" data-bb-close aria-label="Fechar fala do Bob">×</button>
            </div>
            <h4 class="mq-bb-title">${data.title}</h4>
            <p class="mq-bb-text">${data.text}</p>
            <div class="mq-bb-actions">
                ${data.audioFile ? `<button type="button" class="mq-bb-btn" data-bb-audio="${data.audioFile}">🔊 Ouvir</button>` : ""}
                ${spot ? `<button type="button" class="mq-bb-btn is-primary" data-bb-game="${spot.id}">🎮 Minigame 3D</button>` : ""}
                ${spot ? `<button type="button" class="mq-bb-btn" data-bb-card="${spot.id}">${detailCardOpen ? "Fechar ficha" : "Ficha completa"}</button>` : ""}
            </div>
        `;
        if (!reducedMotion) {
            gsap.fromTo(bobBubble, { opacity: 0, y: 10, scale: 0.96 }, { opacity: 1, y: 0, scale: 1, duration: 0.28, ease: "back.out(1.4)" });
        }
    };

    const renderDetailCard = (spot) => {
        if (!detailCard) return;
        if (!spot || !detailCardOpen) {
            detailCard.hidden = true;
            detailCard.innerHTML = "";
            return;
        }
        const activeIdx = HOTSPOTS.findIndex((h) => h.id === spot.id);
        detailCard.hidden = false;
        detailCard.style.setProperty("--mq-accent", spot.accent);
        detailCard.innerHTML = `
            <div class="mq-dc-progress" role="tablist" aria-label="Etapas do ecossistema">
                ${HOTSPOTS.map((h, idx) => {
                    const cls = idx < activeIdx ? "is-passed" : idx === activeIdx ? "is-current" : "";
                    return `<button type="button" class="mq-dc-seg ${cls}" data-jump-step="${h.id}" aria-label="${h.shortLabel}"><span class="mq-dc-seg-fill"></span></button>`;
                }).join("")}
            </div>
            <div class="mq-dc-head">
                <span class="mq-dc-tag">${spot.tag}</span>
                <button type="button" class="mq-dc-close" aria-label="Fechar detalhes">×</button>
            </div>
            <h3 class="mq-dc-title">${spot.title}</h3>
            <p class="mq-dc-lead">${spot.lead}</p>
            <p class="mq-dc-story">${spot.story}</p>
            <ul class="mq-dc-list">
                ${spot.highlights.map((item) => `<li><span class="mq-dc-dot"></span><span>${item}</span></li>`).join("")}
            </ul>
            <div class="mq-dc-source">${spot.sourceLabel}</div>
            <div class="mq-dc-bridge"><strong>Conexão:</strong> ${spot.nextHint}</div>
            <div class="mq-dc-stepper">
                <button type="button" class="mq-dc-step-btn" data-step-nav="prev">← Anterior</button>
                <button type="button" class="mq-dc-step-btn" data-step-nav="next">Próximo →</button>
            </div>
            <div class="mq-dc-actions">
                <button type="button" class="mq-dc-btn-sec" data-start-mg="${spot.id}">🎮 Minigame 3D</button>
                <a class="mq-dc-btn-pri js-dive-link" href="/globo/?q=${encodeURIComponent(spot.diveQuery)}">
                    Explorar no globo ↗
                </a>
            </div>
        `;
        if (!reducedMotion) {
            gsap.fromTo(detailCard, { opacity: 0, y: 12, scale: 0.985 }, { opacity: 1, y: 0, scale: 1, duration: 0.34, ease: "power2.out" });
        }
    };

    const syncTourButtonUI = () => {
        if (tourBtn) {
            tourBtn.classList.toggle("is-playing", tourPlaying);
            tourBtn.setAttribute("aria-pressed", String(tourPlaying));
            tourBtn.textContent = tourPlaying ? "⏸ Pausar" : "▶ Tour";
        }
    };

    const stopTour = () => {
        if (tourTween) {
            tourTween.kill();
            tourTween = null;
        }
        tourPlaying = false;
        tourState.progress = 0;
        syncTourButtonUI();
    };

    const syncSelectionUI = () => {
        const activeIdx = HOTSPOTS.findIndex((h) => h.id === selectedId);
        const spot = activeIdx >= 0 ? HOTSPOTS[activeIdx] : null;
        const nextSpot = activeIdx >= 0 && activeIdx < HOTSPOTS.length - 1 ? HOTSPOTS[activeIdx + 1] : null;

        container.classList.toggle("is-focused", Boolean(spot || activeBubbleData));
        if (resetBtn) resetBtn.hidden = !spot && !activeBubbleData && cinematicIdx < 0;

        HOTSPOTS.forEach((h) => {
            const isSel = h.id === selectedId;
            const isDim = Boolean(spot) && !isSel;
            const isNext = Boolean(nextSpot && h.id === nextSpot.id);

            const btn = hotspotEls.get(h.id);
            if (btn) {
                btn.classList.toggle("is-selected", isSel);
                btn.classList.toggle("is-dimmed", isDim && !isNext);
                btn.classList.toggle("is-next-step", isNext);
                btn.setAttribute("aria-expanded", String(isSel));
            }
            const pill = jumpPillEls.get(h.id);
            if (pill) {
                pill.classList.toggle("is-active", isSel);
                pill.setAttribute("aria-pressed", String(isSel));
            }
        });

        renderDetailCard(spot);
        update3DFocusHighlights(spot);
    };

    const returnToOverview = () => {
        stopTour();
        stopBobVoice();
        cinematicIdx = -1;
        if (camBtn) {
            camBtn.classList.remove("is-active");
            camBtn.textContent = "🎬 Câmera";
        }
        selectedId = null;
        detailCardOpen = false;
        bobOverrideTarget = null;
        renderBobBubble(null);
        if (!exploreMode) {
            flyCameraTo(
                [OVERVIEW_CAM.position.x, OVERVIEW_CAM.position.y, OVERVIEW_CAM.position.z],
                [OVERVIEW_CAM.target.x, OVERVIEW_CAM.target.y, OVERVIEW_CAM.target.z],
                getBaseFov(),
            );
        }
        syncSelectionUI();
    };

    const openSpotExperience = (spot, { showCard = true, showBubble = true, speak = false, focusCam = true } = {}) => {
        if (!spot) return;
        selectedId = spot.id;
        detailCardOpen = showCard;
        bobOverrideTarget = new THREE.Vector3(...spot.bobPerch);
        if (showBubble) {
            renderBobBubble({
                spot,
                tag: spot.tag,
                title: spot.title,
                text: spot.bobSpeech,
                audioFile: spot.audioFile,
            });
        } else {
            renderBobBubble(null);
        }
        if (speak) playBobVoice(spot.audioFile);
        if (focusCam) {
            cinematicIdx = -1;
            if (camBtn) {
                camBtn.classList.remove("is-active");
                camBtn.textContent = "🎬 Câmera";
            }
            flyCameraTo(spot.cameraFocus.position, spot.cameraFocus.target, spot.cameraFocus.fov);
        }
        syncSelectionUI();
    };

    const openNpcDialogue = (npc) => {
        stopTour();
        selectedId = npc.spotId;
        detailCardOpen = false;
        const relatedSpot = HOTSPOTS.find((h) => h.id === npc.spotId) || null;
        bobOverrideTarget = new THREE.Vector3(npc.x - 1.4, getWalkHeight(npc.x - 1.4, npc.z + 1.1), npc.z + 1.1);
        renderBobBubble({
            spot: relatedSpot,
            tag: npc.name,
            title: npc.name,
            text: npc.speech,
            audioFile: relatedSpot?.audioFile || null,
        });
        if (relatedSpot) playBobVoice(relatedSpot.audioFile);
        syncSelectionUI();
    };

    const selectHotspot = (spot, { keepTour = false, toggleIfSame = true } = {}) => {
        if (!keepTour) stopTour();
        if (!spot || (toggleIfSame && selectedId === spot.id && detailCardOpen)) {
            returnToOverview();
            return;
        }
        openSpotExperience(spot, {
            showCard: !exploreMode,
            showBubble: true,
            speak: !keepTour && exploreMode,
            focusCam: !exploreMode,
        });
    };

    const stepHotspot = (delta, { keepTour = false } = {}) => {
        const idx = HOTSPOTS.findIndex((h) => h.id === selectedId);
        const nextIdx = idx < 0 ? 0 : (idx + delta + HOTSPOTS.length) % HOTSPOTS.length;
        openSpotExperience(HOTSPOTS[nextIdx], {
            showCard: !exploreMode,
            showBubble: true,
            speak: false,
            focusCam: !exploreMode,
        });
        if (!keepTour) stopTour();
    };

    const scheduleTourStep = () => {
        if (!tourPlaying) return;
        if (tourTween) tourTween.kill();
        tourState.progress = 0;
        tourTween = gsap.to(tourState, {
            progress: 100,
            duration: TOUR_DURATION,
            ease: "none",
            onUpdate: () => {
                const fillEl = detailCard?.querySelector(".mq-dc-seg.is-current .mq-dc-seg-fill");
                if (fillEl) fillEl.style.width = `${tourState.progress.toFixed(1)}%`;
            },
            onComplete: () => {
                if (!tourPlaying) return;
                const curIdx = HOTSPOTS.findIndex((h) => h.id === selectedId);
                if (curIdx >= HOTSPOTS.length - 1) {
                    returnToOverview();
                } else {
                    stepHotspot(1, { keepTour: true });
                    scheduleTourStep();
                }
            },
        });
    };

    const startTour = () => {
        if (tourPlaying) {
            stopTour();
            return;
        }
        setExploreMode(false, { silent: true });
        tourPlaying = true;
        syncTourButtonUI();
        openSpotExperience(HOTSPOTS[0], { showCard: true, showBubble: true, speak: false, focusCam: true });
        scheduleTourStep();
    };

    // Horse & POV Toggles
    const syncHorseButtonUI = () => {
        if (!horseBtn) return;
        horseBtn.hidden = !exploreMode;
        horseBtn.classList.toggle("is-mounted", isMounted);
        horseBtn.setAttribute("aria-pressed", String(isMounted));
        horseBtn.textContent = isMounted ? "🚶 Desmontar (F)" : "🐴 Montar cavalo (F)";
    };

    const syncPovButtonUI = () => {
        if (!povBtn) return;
        povBtn.hidden = !exploreMode;
        const isFp = povMode === "first";
        povBtn.classList.toggle("is-active", isFp);
        povBtn.setAttribute("aria-pressed", String(isFp));
        povBtn.textContent = isFp ? "👁 1ª Pessoa (V)" : "👁 3ª Pessoa (V)";
        if (crosshairEl) crosshairEl.hidden = !exploreMode || !isFp;
        explorerGroup.visible = !exploreMode || !isFp;
    };

    const mountHorse = (summonIfFar = false) => {
        if (!exploreMode) setExploreMode(true, { silent: true });
        if (isMounted) return;
        const dist = Math.hypot(explorerGroup.position.x - horseGroup.position.x, explorerGroup.position.z - horseGroup.position.z);
        if (summonIfFar && dist > 3.5) {
            horseGroup.position.set(
                explorerGroup.position.x,
                getWalkHeight(explorerGroup.position.x, explorerGroup.position.z),
                explorerGroup.position.z,
            );
            horseGroup.rotation.y = fpYaw + Math.PI;
        }
        isMounted = true;
        clickWalkTarget = null;
        horseRing.visible = false;
        horseGroup.add(explorerGroup);
        explorerGroup.position.set(0, 0.72, -0.02);
        explorerGroup.rotation.set(0, 0, 0);
        playExplorerAnim("ride");
        playHorseAnim("idle");
        spherical.radius = 9.0;
        spherical.phi = 1.05;
        syncHorseButtonUI();
        if (!hasHeardHorseVoice) {
            hasHeardHorseVoice = true;
            playBobVoice("mq_horse.mp3");
        }
    };

    const dismountHorse = () => {
        if (!isMounted) return;
        isMounted = false;
        clickWalkTarget = null;
        horseRing.visible = true;
        islandGroup.add(explorerGroup);
        const sideX = horseGroup.position.x + Math.cos(horseGroup.rotation.y) * 1.4;
        const sideZ = horseGroup.position.z - Math.sin(horseGroup.rotation.y) * 1.4;
        explorerGroup.position.set(sideX, getWalkHeight(sideX, sideZ), sideZ);
        explorerGroup.rotation.set(0, horseGroup.rotation.y, 0);
        playHorseAnim("idle");
        playExplorerAnim("idle");
        spherical.radius = 7.2;
        syncHorseButtonUI();
    };

    const setExploreMode = (active, { silent = false } = {}) => {
        exploreMode = active;
        container.dataset.mode = active ? "explore" : "orbit";
        container.classList.toggle("is-game-open", active);
        container.closest(".maquete-section")?.classList.toggle("is-game-layer", active);
        document.body.classList.toggle("mq-game-lock", active);
        dioramaArcsGroup.visible = !active;

        if (modeBtn) {
            modeBtn.classList.toggle("is-active", active);
            modeBtn.setAttribute("aria-pressed", String(active));
            modeBtn.textContent = active ? "✕ Sair do jogo (ESC)" : "🎮 Jogar em tela cheia";
        }
        if (exploreHint) exploreHint.hidden = !active;
        if (compassEl) compassEl.hidden = !active;
        if (dragHint) dragHint.classList.toggle("is-hidden", active);
        syncHorseButtonUI();
        syncPovButtonUI();

        if (active) {
            stopTour();
            cinematicIdx = -1;
            if (camBtn) {
                camBtn.classList.remove("is-active");
                camBtn.textContent = "🎬 Câmera";
            }
            detailCardOpen = false;
            bobOverrideTarget = null;
            selectedId = null;
            fpYaw = Math.PI + (isMounted ? horseGroup.rotation.y : explorerGroup.rotation.y);
            fpPitch = -0.06;
            syncSelectionUI();
            if (!silent) playBobVoice("mq_explore.mp3");
            camera.fov = 64;
            camera.updateProjectionMatrix();
        } else {
            if (isMounted) dismountHorse();
            clickWalkTarget = null;
            keysDown.clear();
            renderBobBubble(null);
            stopBobVoice();
            if (document.fullscreenElement === container) {
                document.exitFullscreen?.().catch(() => {});
            }
            flyCameraTo(
                [OVERVIEW_CAM.position.x, OVERVIEW_CAM.position.y, OVERVIEW_CAM.position.z],
                [OVERVIEW_CAM.target.x, OVERVIEW_CAM.target.y, OVERVIEW_CAM.target.z],
                getBaseFov(),
            );
        }
        resize();
    };

    const teleportExplorerToSpot = (spot) => {
        if (!spot?.exploreSpawn) return;
        const { x, z } = spot.exploreSpawn;
        const mover = isMounted ? horseGroup : explorerGroup;
        const tx = spot.beaconPos[0];
        const tz = spot.beaconPos[2];
        const lookYaw = Math.atan2(x - tx, z - tz);
        mover.position.set(x, getWalkHeight(x, z), z);
        mover.rotation.y = lookYaw + Math.PI;
        fpYaw = lookYaw;
        fpPitch = -0.09;
        clickWalkTarget = null;
        openSpotExperience(spot, { showCard: false, showBubble: true, speak: true, focusCam: false });
    };

    modeBtn?.addEventListener("click", () => setExploreMode(!exploreMode));
    introExploreBtn?.addEventListener("click", () => setExploreMode(true));
    horseBtn?.addEventListener("click", () => (isMounted ? dismountHorse() : mountHorse(true)));
    povBtn?.addEventListener("click", () => {
        povMode = povMode === "first" ? "third" : "first";
        syncPovButtonUI();
    });
    tourBtn?.addEventListener("click", startTour);
    introTourBtn?.addEventListener("click", startTour);

    fsBtn?.addEventListener("click", () => {
        if (!document.fullscreenElement) container.requestFullscreen?.().catch(() => {});
        else document.exitFullscreen?.().catch(() => {});
    });
    document.addEventListener("fullscreenchange", () => {
        const isFs = document.fullscreenElement === container;
        container.classList.toggle("is-fullscreen", isFs);
        if (fsBtn) {
            fsBtn.setAttribute("aria-pressed", String(isFs));
            fsBtn.textContent = isFs ? "🗗" : "⛶";
        }
        resize();
    });

    camBtn?.addEventListener("click", () => {
        stopTour();
        if (exploreMode) setExploreMode(false, { silent: true });
        cinematicIdx = (cinematicIdx + 1) % (CINEMATIC_SHOTS.length + 1);
        if (cinematicIdx === CINEMATIC_SHOTS.length) {
            returnToOverview();
            return;
        }
        const shot = CINEMATIC_SHOTS[cinematicIdx];
        camBtn.classList.add("is-active");
        camBtn.textContent = shot.label;
        if (resetBtn) resetBtn.hidden = false;
        flyCameraTo(shot.position, shot.target, shot.fov);
    });

    // Bubble & Detail Card Event Delegation
    bobBubble?.addEventListener("click", (e) => {
        const target = e.target;
        if (!(target instanceof Element)) return;
        if (target.closest("[data-bb-close]")) {
            stopBobVoice();
            renderBobBubble(null);
            syncSelectionUI();
            return;
        }
        const audioBtn = target.closest("[data-bb-audio]");
        if (audioBtn) {
            playBobVoice(audioBtn.getAttribute("data-bb-audio"));
            return;
        }
        const gameBtn = target.closest("[data-bb-game]");
        if (gameBtn) {
            const spot = HOTSPOTS.find((h) => h.id === gameBtn.getAttribute("data-bb-game"));
            if (spot) {
                if (!exploreMode) flyCameraTo(spot.cameraFocus.position, spot.cameraFocus.target, spot.cameraFocus.fov);
                launchMinigame(spot.id);
            }
            return;
        }
        const cardBtn = target.closest("[data-bb-card]");
        if (cardBtn) {
            const spot = HOTSPOTS.find((h) => h.id === cardBtn.getAttribute("data-bb-card"));
            if (spot) {
                detailCardOpen = !detailCardOpen;
                selectedId = spot.id;
                syncSelectionUI();
                renderBobBubble(activeBubbleData);
            }
        }
    });

    detailCard?.addEventListener("click", (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest(".mq-dc-close")) {
            returnToOverview();
            return;
        }
        const navBtn = target.closest("[data-step-nav]");
        if (navBtn) {
            stepHotspot(navBtn.getAttribute("data-step-nav") === "prev" ? -1 : 1);
            return;
        }
        const segBtn = target.closest("[data-jump-step]");
        if (segBtn) {
            const spot = HOTSPOTS.find((h) => h.id === segBtn.getAttribute("data-jump-step"));
            if (spot) selectHotspot(spot, { toggleIfSame: false });
            return;
        }
        const mgBtn = target.closest("[data-start-mg]");
        if (mgBtn) {
            launchMinigame(mgBtn.getAttribute("data-start-mg"));
        }
    });

    exploreHint?.addEventListener("click", () => {
        if (!nearbyTarget) return;
        if (nearbyTarget.type === "horse") mountHorse(false);
        else if (nearbyTarget.type === "spot") {
            openSpotExperience(nearbyTarget.data, { showCard: false, showBubble: true, speak: true, focusCam: false });
        } else if (nearbyTarget.type === "npc") {
            openNpcDialogue(nearbyTarget.data);
        }
    });

    resetBtn?.addEventListener("click", returnToOverview);

    window.addEventListener("keydown", (event) => {
        const activeTag = document.activeElement?.tagName;
        if (activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT") return;

        if (exploreMode) {
            const k = event.key.toLowerCase();
            if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "shift", " "].includes(k)) {
                if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k)) event.preventDefault();
                if (k === " " && jumpOffset <= 0.001) {
                    jumpVelY = isMounted ? 7.4 : 6.0;
                    if (isMounted) playHorseAnim("jump");
                }
                keysDown.add(k);
                clickWalkTarget = null;
                return;
            }
            if (k === "f") {
                event.preventDefault();
                isMounted ? dismountHorse() : mountHorse(true);
                return;
            }
            if (k === "v") {
                event.preventDefault();
                povMode = povMode === "first" ? "third" : "first";
                syncPovButtonUI();
                return;
            }
            if (k === "e" && nearbyTarget) {
                event.preventDefault();
                if (nearbyTarget.type === "horse") mountHorse(false);
                else if (nearbyTarget.type === "spot") {
                    openSpotExperience(nearbyTarget.data, { showCard: false, showBubble: true, speak: true, focusCam: false });
                } else openNpcDialogue(nearbyTarget.data);
                return;
            }
            if (event.key === "Escape") {
                if (minigames.isActive()) minigames.stop();
                else setExploreMode(false);
                return;
            }
        }

        if (selectedId && !exploreMode) {
            if (event.key === "Escape") {
                if (minigames.isActive()) minigames.stop();
                else returnToOverview();
            } else if (event.key === "ArrowRight") {
                event.preventDefault();
                stepHotspot(1);
            } else if (event.key === "ArrowLeft") {
                event.preventDefault();
                stepHotspot(-1);
            }
        }
    });

    window.addEventListener("keyup", (event) => keysDown.delete(event.key.toLowerCase()));

    HOTSPOTS.forEach((spot) => {
        if (hotspotsHost) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "mq-hotspot-btn";
            btn.style.setProperty("--pin-accent", spot.accent);
            btn.setAttribute("aria-expanded", "false");
            btn.setAttribute("aria-label", `${spot.stepNum} ${spot.title}`);
            btn.innerHTML = `
                <span class="mq-hotspot-ring" aria-hidden="true"></span>
                <span class="mq-hotspot-num" aria-hidden="true">${spot.stepNum}</span>
                <span class="mq-hotspot-tip">${spot.shortLabel}</span>
            `;
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                openSpotExperience(spot, {
                    showCard: !exploreMode,
                    showBubble: true,
                    speak: true,
                    focusCam: !exploreMode,
                });
            });
            hotspotsHost.appendChild(btn);
            hotspotEls.set(spot.id, btn);
        }

        if (jumpPillsHost) {
            const pill = document.createElement("button");
            pill.type = "button";
            pill.className = "mq-jump-pill";
            pill.setAttribute("aria-pressed", "false");
            pill.textContent = spot.shortLabel;
            pill.addEventListener("click", () => {
                if (exploreMode) teleportExplorerToSpot(spot);
                else selectHotspot(spot);
            });
            jumpPillsHost.appendChild(pill);
            jumpPillEls.set(spot.id, pill);
        }
    });

    // Pointer Drag (Left OR Right Mouse) Look/Orbit + Clean Click Raycasting
    const clickRaycaster = new THREE.Raycaster();
    const clickNdc = new THREE.Vector2();

    container.addEventListener("pointerenter", () => (isHovered = true));
    container.addEventListener("pointerleave", () => (isHovered = false));

    canvas.addEventListener("pointerdown", (e) => {
        isPointerDown = true;
        downX = e.clientX;
        downY = e.clientY;
        prevX = e.clientX;
        prevY = e.clientY;
        velTheta = 0;
        velPhi = 0;
        stopTour();
        camTweenState.active = false;
        gsap.killTweensOf(camTweenState);
        container.classList.add("is-dragging");
        if (dragHint) dragHint.classList.add("is-hidden");
    });

    window.addEventListener("pointermove", (e) => {
        if (!isPointerDown) return;
        const dx = e.clientX - prevX;
        const dy = e.clientY - prevY;
        prevX = e.clientX;
        prevY = e.clientY;

        if (exploreMode && povMode === "first") {
            fpYaw -= dx * 0.0045;
            fpPitch = THREE.MathUtils.clamp(fpPitch - dy * 0.004, -1.0, 0.95);
        } else {
            const dTheta = -dx * 0.0062;
            const dPhi = -dy * 0.0052;
            spherical.theta += dTheta;
            spherical.phi = THREE.MathUtils.clamp(spherical.phi + dPhi, 0.35, Math.PI / 2 - 0.12);
            velTheta = dTheta * 38;
            velPhi = dPhi * 38;
        }
    });

    window.addEventListener("pointerup", (e) => {
        if (!isPointerDown) return;
        isPointerDown = false;
        container.classList.remove("is-dragging");

        const movedDist = Math.hypot(e.clientX - downX, e.clientY - downY);
        if (movedDist < 6 && e.target === canvas) {
            if (minigames.handleCanvasClick(e.clientX, e.clientY)) return;

            const rect = canvas.getBoundingClientRect();
            clickNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
            clickNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
            clickRaycaster.setFromCamera(clickNdc, camera);

            const lmHits = clickRaycaster.intersectObjects(clickableLandmarks, false);
            if (lmHits.length) {
                const ud = lmHits[0].object.userData;
                if (ud.isHorse) {
                    mountHorse(false);
                    return;
                }
                if (ud.npc) {
                    openNpcDialogue(ud.npc);
                    return;
                }
                if (ud.spot) {
                    openSpotExperience(ud.spot, {
                        showCard: !exploreMode,
                        showBubble: true,
                        speak: true,
                        focusCam: !exploreMode,
                    });
                    return;
                }
            }

            if (exploreMode && e.button === 0) {
                const gHits = clickRaycaster.intersectObjects(walkTargets, false);
                if (gHits.length) {
                    const localPt = islandGroup.worldToLocal(gHits[0].point.clone());
                    clickWalkTarget = new THREE.Vector3(localPt.x, getWalkHeight(localPt.x, localPt.z), localPt.z);
                    walkRipple.position.set(clickWalkTarget.x, clickWalkTarget.y + 0.08, clickWalkTarget.z);
                    walkRipple.visible = true;
                    walkRipple.scale.setScalar(0.5);
                    walkRippleMat.opacity = 0.92;
                    gsap.killTweensOf(walkRipple.scale);
                    gsap.killTweensOf(walkRippleMat);
                    gsap.to(walkRipple.scale, { x: 2.3, y: 2.3, z: 2.3, duration: 0.55, ease: "power2.out" });
                    gsap.to(walkRippleMat, {
                        opacity: 0,
                        duration: 0.55,
                        onComplete: () => {
                            walkRipple.visible = false;
                        },
                    });
                }
            }
        }
    });

    // =========================================================================
    // 7. Resize, Visibility & Main Animation Loop
    // =========================================================================
    const resize = () => {
        const w = Math.max(container.clientWidth, 1);
        const h = Math.max(container.clientHeight, 1);
        camera.aspect = w / h;
        if (!camTweenState.active && !selectedId && !exploreMode) camera.fov = getBaseFov();
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    resize();

    let isVisible = true;
    const io = new IntersectionObserver((entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
    }, { threshold: 0.04 });
    io.observe(container);

    const clock = new THREE.Clock();
    const tmpVec = new THREE.Vector3();
    const camForward = new THREE.Vector3();
    const camRight = new THREE.Vector3();
    const moveVec = new THREE.Vector3();
    const projVec = new THREE.Vector3();
    let rafId = 0;

    const animate = () => {
        rafId = window.requestAnimationFrame(animate);
        if (!isVisible) return;

        const dt = Math.min(clock.getDelta(), 0.05);
        const t = reducedMotion ? 0 : clock.elapsedTime;

        if (!reducedMotion) {
            // 1. Vast Ocean Surface Waves
            for (let i = 0; i < wavePosAttr.count; i += 1) {
                const vx = waveBaseXZ[i * 2];
                const vz = waveBaseXZ[i * 2 + 1];
                const wy = Math.sin(vx * 0.1 + t * 1.35) * 0.32 + Math.cos(vz * 0.12 + t * 1.1) * 0.28;
                wavePosAttr.setY(i, wy);
            }
            wavePosAttr.needsUpdate = true;
            wavePlaneGeo.computeVertexNormals();
            shorelineFoam.scale.setScalar(1 + Math.sin(t * 2.1) * 0.015);
            shorelineFoamMat.opacity = 0.24 + Math.sin(t * 2.1) * 0.08;

            // 2. Upright Sailing Cargo Ship (Pure Yaw on ShipHolder, Gentle Roll on ShipRollGroup)
            shipProgress = (shipProgress + dt * 0.018 * shipSpeedMult) % 1;
            const shipPos = shipCurve.getPointAt(shipProgress);
            const shipAhead = shipCurve.getPointAt((shipProgress + 0.008) % 1);
            shipHolder.position.copy(shipPos);
            shipHolder.position.y += Math.sin(t * 1.8) * 0.14;
            const yaw = Math.atan2(shipAhead.x - shipPos.x, shipAhead.z - shipPos.z);
            shipHolder.rotation.set(0, yaw, 0);
            shipRollGroup.rotation.z = Math.sin(t * 1.4) * 0.032;
            shipRollGroup.rotation.x = Math.cos(t * 1.1) * 0.02;
            shipWakeRing.scale.setScalar(0.85 + Math.sin(t * 4.5) * 0.2);

            if (fishingBoat) {
                fishingBoat.position.y = -0.06 + Math.sin(t * 2.2) * 0.09;
                fishingBoat.rotation.z = Math.sin(t * 1.8) * 0.04;
            }

            // 3. Orbital Camera Inertia & Auto-Spin
            if (!isPointerDown && !camTweenState.active && !exploreMode) {
                if (Math.abs(velTheta) > 0.001 || Math.abs(velPhi) > 0.001) {
                    spherical.theta += velTheta * dt;
                    spherical.phi = THREE.MathUtils.clamp(spherical.phi + velPhi * dt, 0.35, Math.PI / 2 - 0.12);
                    const damp = Math.exp(-dt * 6.2);
                    velTheta *= damp;
                    velPhi *= damp;
                } else if (!selectedId && !isHovered && cinematicIdx < 0) {
                    spherical.theta += dt * 0.055;
                }
            }

            // 4. Update GLB Animated Mixers & Self-Verified Human Rigs
            updateHumanPose(exState.poseRig, t, 0);
            if (horseState.mixer) horseState.mixer.update(dt);
            npcActors.forEach((actor) => updateHumanPose(actor.poseRig, t, actor.phase));
            animatedRigs.forEach((rig) => {
                rig.mixer?.update(dt);
                if (rig.type === "wander") {
                    const a = t * rig.speed + rig.phase;
                    const wx = rig.cx + Math.cos(a) * rig.rad;
                    const wz = rig.cz + Math.sin(a) * rig.rad;
                    const lookX = rig.cx + Math.cos(a + (rig.speed > 0 ? 0.08 : -0.08)) * rig.rad;
                    const lookZ = rig.cz + Math.sin(a + (rig.speed > 0 ? 0.08 : -0.08)) * rig.rad;
                    const wy = getWalkHeight(wx, wz);
                    rig.wrapper.position.set(wx, wy, wz);
                    rig.wrapper.lookAt(lookX, wy, lookZ);
                }
            });
            birdRigs.forEach((b) => {
                const ang = t * b.speed + b.phase;
                const nx = b.cx + Math.cos(ang) * b.rx;
                const nz = b.cz + Math.sin(ang) * b.rz;
                const ny = b.cy + Math.sin(t * 2.1 + b.phase) * 0.35;
                const tx = b.cx + Math.cos(ang + (b.speed > 0 ? 0.08 : -0.08)) * b.rx;
                const tz = b.cz + Math.sin(ang + (b.speed > 0 ? 0.08 : -0.08)) * b.rz;
                b.holder.position.set(nx, ny, nz);
                b.holder.lookAt(tx, ny, tz);
            });

            // 5. Explorer & Horse Movement Controller (Full 3–4 km Scale Speeds!)
            const activeMover = isMounted ? horseGroup : explorerGroup;
            let moving = false;
            let sprinting = keysDown.has("shift");

            if (exploreMode) {
                moveVec.set(0, 0, 0);
                if (povMode === "first") {
                    camForward.set(-Math.sin(fpYaw), 0, -Math.cos(fpYaw)).normalize();
                    camRight.set(Math.cos(fpYaw), 0, -Math.sin(fpYaw)).normalize();
                } else {
                    camera.getWorldDirection(camForward);
                    camForward.y = 0;
                    camForward.normalize();
                    camRight.crossVectors(camForward, THREE.Object3D.DEFAULT_UP).normalize();
                }

                if (keysDown.has("w") || keysDown.has("arrowup")) moveVec.add(camForward);
                if (keysDown.has("s") || keysDown.has("arrowdown")) moveVec.sub(camForward);
                if (keysDown.has("d") || keysDown.has("arrowright")) moveVec.add(camRight);
                if (keysDown.has("a") || keysDown.has("arrowleft")) moveVec.sub(camRight);

                if (moveVec.lengthSq() > 0.001) {
                    moveVec.normalize();
                    moving = true;
                } else if (clickWalkTarget) {
                    moveVec.subVectors(clickWalkTarget, activeMover.position);
                    moveVec.y = 0;
                    if (moveVec.length() > 0.35) {
                        moveVec.normalize();
                        moving = true;
                    } else {
                        clickWalkTarget = null;
                    }
                }

                if (moving) {
                    const speed = isMounted ? (sprinting ? 22.0 : 12.0) : sprinting ? 11.5 : 6.4;
                    const nx = activeMover.position.x + moveVec.x * speed * dt;
                    const nz = activeMover.position.z + moveVec.z * speed * dt;
                    const rad = Math.hypot(nx, nz);
                    const onPier = nx > 37.0 && nx < 48.8 && Math.abs(nz - 6.0) < 1.5;
                    if (rad <= 39.2 || onPier) {
                        activeMover.position.x = nx;
                        activeMover.position.z = nz;
                    } else {
                        clickWalkTarget = null;
                    }

                    const targetYaw = Math.atan2(moveVec.x, moveVec.z);
                    let diff = targetYaw - activeMover.rotation.y;
                    while (diff > Math.PI) diff -= Math.PI * 2;
                    while (diff < -Math.PI) diff += Math.PI * 2;
                    activeMover.rotation.y += diff * Math.min(1, dt * 10);

                    if (jumpOffset <= 0.001) {
                        if (isMounted) playHorseAnim(sprinting ? "gallop" : "walk");
                        else playExplorerAnim(sprinting ? "run" : "walk");
                    }
                    minigames.checkProximityTrigger(activeMover.position);
                } else if (jumpOffset <= 0.001) {
                    if (isMounted) playHorseAnim("idle");
                    else playExplorerAnim("idle");
                }

                if (jumpOffset > 0 || jumpVelY > 0) {
                    jumpOffset += jumpVelY * dt;
                    jumpVelY -= 16.5 * dt;
                    if (jumpOffset <= 0) {
                        jumpOffset = 0;
                        jumpVelY = 0;
                    }
                }
                activeMover.position.y = getWalkHeight(activeMover.position.x, activeMover.position.z) + jumpOffset;

                // Compass & Nearest Landmark km Distance Update
                if (compassEl && t - lastCompassUpdate > 0.14) {
                    lastCompassUpdate = t;
                    let nearest = HOTSPOTS[0];
                    let nearDist = Infinity;
                    HOTSPOTS.forEach((h) => {
                        const d = Math.hypot(activeMover.position.x - h.beaconPos[0], activeMover.position.z - h.beaconPos[2]);
                        if (d < nearDist) {
                            nearDist = d;
                            nearest = h;
                        }
                    });
                    const km = (nearDist / 10).toFixed(1);
                    const modeTag = isMounted ? "🐴 A cavalo" : "🚶 A pé";
                    compassEl.textContent = `🧭 Próximo: ${nearest.shortLabel} (${km} km) · ${modeTag}`;
                }

                // Proximity Trigger Hint
                let best = null;
                let bestDist = 4.2;
                if (!isMounted) {
                    const dh = Math.hypot(activeMover.position.x - horseGroup.position.x, activeMover.position.z - horseGroup.position.z);
                    if (dh < 3.4) {
                        bestDist = dh;
                        best = { type: "horse" };
                    }
                }
                HOTSPOTS.forEach((spot) => {
                    const d = Math.hypot(activeMover.position.x - spot.beaconPos[0], activeMover.position.z - spot.beaconPos[2]);
                    if (d < bestDist) {
                        bestDist = d;
                        best = { type: "spot", data: spot };
                    }
                });
                NPCS.forEach((npc) => {
                    const d = Math.hypot(activeMover.position.x - npc.x, activeMover.position.z - npc.z);
                    if (d < bestDist) {
                        bestDist = d;
                        best = { type: "npc", data: npc };
                    }
                });
                nearbyTarget = best;

                if (exploreHint) {
                    if (best?.type === "horse") {
                        exploreHint.textContent = "Pressione F ou clique aqui para montar no cavalo!";
                        exploreHint.classList.add("is-prompt");
                    } else if (best) {
                        const lbl = best.type === "spot" ? best.data.shortLabel : best.data.name;
                        exploreHint.textContent = `Pressione E ou clique aqui para falar com o Bob sobre ${lbl}`;
                        exploreHint.classList.add("is-prompt");
                    } else {
                        exploreHint.textContent = isMounted
                            ? "WASD cavalga · Arraste olha ao redor · Shift galopa · Espaço salta · F desmonta · V câmera"
                            : "WASD anda · Arraste olha ao redor · Shift corre · F monta cavalo · V câmera";
                        exploreHint.classList.remove("is-prompt");
                    }
                }

                // Smooth Speed FOV
                const baseFpFov = povMode === "first" ? 64 : 42;
                const desiredFov = sprinting && moving ? baseFpFov + (isMounted ? 9 : 5) : baseFpFov;
                if (Math.abs(camera.fov - desiredFov) > 0.05) {
                    camera.fov += (desiredFov - camera.fov) * Math.min(1, dt * 6);
                    camera.updateProjectionMatrix();
                }

                // NPC Wave
                npcActors.forEach((actor) => {
                    const dist = Math.hypot(activeMover.position.x - actor.data.x, activeMover.position.z - actor.data.z);
                    if (dist < 6.0) {
                        actor.wrapper.lookAt(activeMover.position.x, actor.wrapper.position.y, activeMover.position.z);
                        if (actor.poseRig) actor.poseRig.mode = "wave";
                    } else if (actor.poseRig) {
                        actor.poseRig.mode = "idle";
                    }
                });
            }

            if (horseRing.visible) horseRing.scale.setScalar(0.95 + Math.sin(t * 3.5) * 0.12);

            // 6. Companion Bob Spring Follow (Hovering ahead-left in 1st-person when speaking, beside you when walking)
            const moverWorldPos = new THREE.Vector3();
            activeMover.getWorldPosition(moverWorldPos);
            const moverYaw = exploreMode && povMode === "first" ? fpYaw + Math.PI : activeMover.rotation.y;

            let bobTargetPos;
            if (bobOverrideTarget && !exploreMode) {
                bobTargetPos = bobOverrideTarget;
            } else if (exploreMode && povMode === "first") {
                const fwdX = -Math.sin(fpYaw);
                const fwdZ = -Math.cos(fpYaw);
                const rightX = Math.cos(fpYaw);
                const rightZ = -Math.sin(fpYaw);
                const forwardDist = activeBubbleData ? 3.2 : 2.1;
                const sideOffset = activeBubbleData ? -1.35 : -1.55;
                const bx = THREE.MathUtils.clamp(moverWorldPos.x + fwdX * forwardDist + rightX * sideOffset, -38, 48);
                const bz = THREE.MathUtils.clamp(moverWorldPos.z + fwdZ * forwardDist + rightZ * sideOffset, -38, 38);
                bobTargetPos = new THREE.Vector3(bx, Math.max(getWalkHeight(bx, bz), moverWorldPos.y) + (isMounted ? 1.55 : 0.95), bz);
            } else {
                const backX = -Math.sin(moverYaw) * 1.4 + Math.cos(moverYaw) * 1.4;
                const backZ = -Math.cos(moverYaw) * 1.4 - Math.sin(moverYaw) * 1.4;
                const bx = THREE.MathUtils.clamp(moverWorldPos.x + backX, -38, 48);
                const bz = THREE.MathUtils.clamp(moverWorldPos.z + backZ, -38, 38);
                bobTargetPos = new THREE.Vector3(bx, getWalkHeight(bx, bz) + (isMounted ? 0.75 : 0.1), bz);
            }

            tmpVec.subVectors(bobTargetPos, bobGroup.position);
            bobSpringVel.addScaledVector(tmpVec, dt * 16);
            bobSpringVel.multiplyScalar(Math.exp(-dt * 7.2));
            bobGroup.position.addScaledVector(bobSpringVel, dt);
            const speedMag = bobSpringVel.length();
            bobRig.position.y = Math.max(0, Math.abs(Math.sin(t * 4.5)) * Math.min(0.35, speedMag * 0.06) + Math.sin(t * 2.4) * 0.08);
            const sq = Math.sin(t * 4.8) * Math.min(0.08, 0.03 + speedMag * 0.015);
            bobRig.scale.set(1 + sq, 1 - sq, 1 + sq);
            bobRig.lookAt(camera.position.x, bobGroup.position.y + 0.5, camera.position.z);

            // 7. Ambient Scene FX
            const mAttr = moteSystem.geometry.attributes.position;
            for (let i = 0; i < mAttr.count; i += 1) {
                let py = mAttr.getY(i) + dt * 0.35;
                if (py > 13.0) py = 0.6;
                mAttr.setY(i, py);
            }
            mAttr.needsUpdate = true;

            riverRipples.forEach(({ mesh, offset }) => {
                const u = ((t * 0.08 + offset) % 1 + 1) % 1;
                riverCurve.getPointAt(u, tmpVec);
                mesh.position.copy(tmpVec);
                mesh.position.y += 0.2;
            });

            fireEmbers.forEach((e) => {
                e.position.y = e.userData.baseY + Math.abs(Math.sin(t * 3.4 + e.userData.phase)) * 0.35;
                e.rotation.y = t * 1.8 + e.userData.phase;
            });
            fireLight.intensity = currentFireBase + Math.sin(t * 7.2) * 0.5 + Math.cos(t * 11.4) * 0.25;

            const sAttr = smokeSystem.geometry.attributes.position;
            for (let i = 0; i < smokeMeta.length; i += 1) {
                const sm = smokeMeta[i];
                sm.prog = (sm.prog + dt * sm.speed) % 1;
                sAttr.setXYZ(
                    i,
                    sm.baseX + Math.sin(t * 1.8 + sm.phase + sm.prog * 4) * 0.55,
                    1.6 + sm.prog * 5.2,
                    sm.baseZ + Math.cos(t * 1.5 + sm.phase + sm.prog * 3) * 0.45,
                );
            }
            sAttr.needsUpdate = true;

            co2Bars.forEach((bar) => (bar.scale.y = 0.92 + Math.sin(t * 1.65 + bar.userData.phase) * 0.14));
            co2Halo.rotation.z = t * 0.3;

            const cAttr = co2PlumeSystem.geometry.attributes.position;
            for (let i = 0; i < co2PlumeMeta.length; i += 1) {
                const cm = co2PlumeMeta[i];
                cm.prog = (cm.prog + dt * cm.speed) % 1;
                cAttr.setY(i, co2BaseY + 1.0 + cm.prog * 6.0);
            }
            cAttr.needsUpdate = true;

            exportArcs.forEach(({ curve, pulse, offset }) => {
                const u = ((t * 0.32 + offset) % 1 + 1) % 1;
                curve.getPointAt(u, tmpVec);
                pulse.position.copy(tmpVec);
            });
            exportDestRings.forEach((ring) => ring.scale.setScalar(0.85 + Math.sin(t * 2.5 + ring.userData.phase) * 0.28));

            hubSpire.rotation.y = t * 0.45;
            hubSpire.position.y = hubBaseY + 3.6 + Math.sin(t * 1.8) * 0.14;
            hubRing.rotation.z = t * 0.36;
            hubRing2.rotation.z = -t * 0.28;

            causalChain.forEach(({ curve, orb, offset }) => {
                const u = ((t * 0.22 + offset) % 1 + 1) % 1;
                curve.getPointAt(u, tmpVec);
                orb.position.copy(tmpVec);
            });
            hubBeams.forEach(({ curve, orb, offset }) => {
                const u = ((t * 0.36 + offset) % 1 + 1) % 1;
                curve.getPointAt(u, tmpVec);
                orb.position.copy(tmpVec);
            });

            if (focusBeaconGroup.visible) {
                beaconOuter.rotation.z = t * 0.55;
                beaconInner.scale.setScalar(0.92 + Math.sin(t * 3.0) * 0.12);
            }
            minigames.update(t);

            // 8. Resolve Camera Transform
            if (camTweenState.active) {
                camera.position.set(camTweenState.cx, camTweenState.cy, camTweenState.cz);
                currentLookAt.set(camTweenState.tx, camTweenState.ty, camTweenState.tz);
                if (Math.abs(camera.fov - camTweenState.fov) > 0.01) {
                    camera.fov = camTweenState.fov;
                    camera.updateProjectionMatrix();
                }
                camera.lookAt(currentLookAt);
                spherical.setFromVector3(camera.position.clone().sub(currentLookAt));
            } else if (exploreMode && povMode === "first") {
                const bobAmp = moving ? (isMounted ? 0.12 : 0.08) : 0.015;
                const bobFreq = moving ? (sprinting ? 14 : 9) : 2.2;
                const eyeY = activeMover.position.y + (isMounted ? 2.12 : 1.72) + Math.sin(t * bobFreq) * bobAmp;
                const fwdOff = isMounted ? -0.35 : 0.0;
                camera.position.set(
                    activeMover.position.x + Math.sin(activeMover.rotation.y) * fwdOff,
                    eyeY,
                    activeMover.position.z + Math.cos(activeMover.rotation.y) * fwdOff,
                );
                camera.rotation.set(fpPitch, fpYaw, 0, "YXZ");
            } else if (exploreMode) {
                const desiredTarget = tmpVec.set(
                    activeMover.position.x,
                    activeMover.position.y + (isMounted ? 1.85 : 1.25),
                    activeMover.position.z,
                );
                currentLookAt.lerp(desiredTarget, Math.min(1, dt * 8.5));
                const offset = new THREE.Vector3().setFromSpherical(spherical);
                camera.position.lerp(currentLookAt.clone().add(offset), Math.min(1, dt * 8.5));
                camera.lookAt(currentLookAt);
            } else {
                tmpVec.setFromSpherical(spherical);
                camera.position.copy(tmpVec).add(currentLookAt);
                camera.lookAt(currentLookAt);
            }
        } else {
            camera.lookAt(currentLookAt);
        }

        renderer.render(scene, camera);

        // Project 3D Hotspot Pins & Floating Bob Bubble
        const w = container.clientWidth;
        const h = container.clientHeight;
        if (w && h) {
            islandGroup.updateMatrixWorld();
            HOTSPOTS.forEach((spot) => {
                const btn = hotspotEls.get(spot.id);
                if (!btn) return;
                projVec.set(spot.position3D[0], spot.position3D[1], spot.position3D[2]);
                projVec.applyMatrix4(islandGroup.matrixWorld);
                projVec.project(camera);
                const vis = projVec.z < 1.0 && Math.abs(projVec.x) <= 1.04 && Math.abs(projVec.y) <= 1.04;
                btn.style.display = vis ? "flex" : "none";
                if (vis) {
                    btn.style.left = `${((projVec.x + 1) * 0.5) * 100}%`;
                    btn.style.top = `${((-projVec.y + 1) * 0.5) * 100}%`;
                }
            });

            if (bobBubble && !bobBubble.hidden && w > 650) {
                projVec.copy(bobGroup.position).add(new THREE.Vector3(0, 1.35, 0));
                projVec.applyMatrix4(islandGroup.matrixWorld);
                projVec.project(camera);
                if (projVec.z < 1.0) {
                    const screenX = ((projVec.x + 1) * 0.5) * w;
                    const screenY = ((-projVec.y + 1) * 0.5) * h;
                    const bw = bobBubble.offsetWidth || 320;
                    const bh = bobBubble.offsetHeight || 165;
                    const maxLeft = detailCardOpen ? Math.max(16, w - 446 - bw) : w - bw - 20;
                    const clampedLeft = Math.max(18, Math.min(maxLeft, screenX - bw * 0.5));
                    const clampedTop = Math.max(72, Math.min(h - bh - 92, screenY - bh - 18));
                    bobBubble.style.left = `${clampedLeft}px`;
                    bobBubble.style.top = `${clampedTop}px`;
                    const arrowRel = Math.max(24, Math.min(bw - 24, screenX - clampedLeft));
                    bobBubble.style.setProperty("--bob-arrow-x", `${arrowRel}px`);
                }
            }
        }
    };

    syncSelectionUI();
    animate();

    // Subtle GSAP Scroll Entrances Below
    if (!reducedMotion) {
        const revealEls = document.querySelectorAll(".chain-step, .feature-row, .final-cta-card");
        if (revealEls.length && "IntersectionObserver" in window) {
            gsap.set(revealEls, { opacity: 0, y: 18 });
            const revObserver = new IntersectionObserver((entries) => {
                entries.forEach((entry) => {
                    if (!entry.isIntersecting) return;
                    gsap.to(entry.target, { opacity: 1, y: 0, duration: 0.65, ease: "power2.out", clearProps: "transform" });
                    revObserver.unobserve(entry.target);
                });
            }, { threshold: 0.12 });
            revealEls.forEach((el) => revObserver.observe(el));
        }
    }

    window.addEventListener("beforeunload", () => {
        stopTour();
        stopBobVoice();
        document.body.classList.remove("mq-game-lock");
        window.cancelAnimationFrame(rafId);
        ro.disconnect();
        io.disconnect();
        softGlowTex.dispose();
        softSmokeTex.dispose();
        watercraftTex.dispose();
        renderer.dispose();
    }, { once: true });
}
