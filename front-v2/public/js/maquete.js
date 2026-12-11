import * as THREE from "three";
import gsap from "gsap";

const container = document.querySelector("#maquete-container");
const canvas = document.querySelector("#maquete-canvas");
const hotspotsHost = document.querySelector("#maquete-hotspots");
const detailCard = document.querySelector("#maquete-detail-card");
const jumpPillsHost = document.querySelector("#maquete-jump-pills");
const resetBtn = document.querySelector("#maquete-reset-btn");
const dragHint = document.querySelector("#maquete-drag-hint");
const lightingBtns = document.querySelectorAll("[data-lighting]");

if (container && canvas) {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const HOTSPOTS = [
        {
            id: "floresta",
            tag: "COBERTURA 30 M",
            shortLabel: "Floresta",
            title: "Vegetação Nativa e Uso da Terra",
            subtitle: "Cobertura florestal primária e transições de uso do solo em resolução de 30 metros.",
            specs: "MapBiomas Col. 11 · Séries 1985–2025 por município",
            features: [
                "Estoque de carbono e fronteira natural contra abertura de pastos",
                "Mapeamento anual entre floresta, pastagem e agricultura",
                "Base territorial para medir pressão sobre biomas",
            ],
            moduleId: "mod-uso-terra",
            diveQuery: "Mostre a cobertura do solo MapBiomas no Pará em 2024: floresta e pastagem",
            position3D: [-2.15, 1.45, -1.05],
            cameraFocus: {
                position: [-4.6, 3.1, 4.2],
                target: [-2.0, 0.9, -0.9],
            },
        },
        {
            id: "pecuaria",
            tag: "PECUÁRIA",
            shortLabel: "Pecuária",
            title: "Áreas de Pastagem e Rebanho Bovino",
            subtitle: "Expansão pastoral e densidade de rebanho municipal correlacionadas à conversão do solo.",
            specs: "IBGE PPM · Abate inspecionado por UF · Pastagens",
            features: [
                "Efetivo bovino municipal e evolução histórica",
                "Sobreposição entre áreas de pastagem e novas aberturas",
                "Indicadores de pressão produtiva por município",
            ],
            moduleId: "mod-pecuaria",
            diveQuery: "Quais os 10 municípios com maior rebanho bovino no último ano disponível?",
            position3D: [0.55, 1.05, 1.35],
            cameraFocus: {
                position: [2.2, 2.35, 5.1],
                target: [0.55, 0.7, 1.1],
            },
        },
        {
            id: "desmatamento",
            tag: "ALERTAS",
            shortLabel: "Desmatamento",
            title: "Desmatamento e Focos de Incêndio",
            subtitle: "Polígonos DETER e detecções térmicas recentes na borda entre floresta e pasto.",
            specs: "INPE DETER · MapBiomas Alerta · Focos 1h / 6h / 24h",
            features: [
                "Alertas de supressão vegetal georreferenciados",
                "Focos ativos de calor associados à limpeza de área",
                "Visualização em pontos ou colunas hexagonais 3D",
            ],
            moduleId: "mod-desmatamento",
            diveQuery: "Mostre os alertas de desmatamento no Pará em hexágonos 3D em 2025",
            position3D: [-1.45, 0.9, 1.25],
            cameraFocus: {
                position: [-3.8, 2.5, 4.9],
                target: [-1.4, 0.6, 1.15],
            },
        },
        {
            id: "emissoes",
            tag: "CLIMA · SEEG",
            shortLabel: "Emissões CO₂",
            title: "Emissões Estimadas de CO₂",
            subtitle: "Inventário de gases de efeito estufa gerados por mudança do uso do solo e cadeia pecuária.",
            specs: "SEEG · Estimativa municipal em tCO₂e",
            features: [
                "Fermentação entérica, manejo e desmatamento integrados",
                "Séries comparativas por estado, bioma e município",
                "Leitura conjunta com volume de abate e pastagem",
            ],
            moduleId: "mod-emissoes",
            diveQuery: "Qual a evolução das emissões de gases de efeito estufa da agropecuária no Pará?",
            position3D: [1.35, 1.85, -0.85],
            cameraFocus: {
                position: [4.1, 3.15, 2.8],
                target: [1.3, 1.35, -0.8],
            },
        },
        {
            id: "exportacao",
            tag: "ROTAS · TRASE",
            shortLabel: "Exportação",
            title: "Produção, Frigoríficos e Exportação",
            subtitle: "Fluxos de carne bovina da origem municipal até os mercados internacionais compradores.",
            specs: "Trase Beef v2 · Plantas SIF · Arcos de destino",
            features: [
                "Localização de frigoríficos e capacidade instalada",
                "Rotas geográficas de exportação por volume e destino",
                "Indicadores territoriais de exposição na cadeia",
            ],
            moduleId: "mod-exportacao",
            diveQuery: "Para quais países vai a carne bovina exportada do Pará? Mostre as rotas no mapa.",
            position3D: [2.75, 1.25, 0.75],
            cameraFocus: {
                position: [5.6, 2.55, 3.9],
                target: [2.5, 0.85, 0.65],
            },
        },
        {
            id: "hub",
            tag: "NÚCLEO IA",
            shortLabel: "Hub Ambiance",
            title: "Hub Analítico e Legislação",
            subtitle: "Núcleo central que cruza bases territoriais, SQL direto e as 29 leis ambientais federais.",
            specs: "Bob IA · @mapa · @evolucao · @dashboard · @sql · @leis",
            features: [
                "Consultas em linguagem natural com evidência e fontes",
                "Relatórios completos em Markdown e PDF editável",
                "Modo Conversa por Voz em português",
            ],
            moduleId: "mod-hub",
            diveQuery: "Compare desmatamento, rebanho bovino e emissões no Pará entre 2020 e 2024",
            position3D: [0.0, 2.55, -0.1],
            cameraFocus: {
                position: [3.6, 3.7, 4.9],
                target: [0.0, 1.6, -0.1],
            },
        },
    ];

    const OVERVIEW_CAM = {
        position: new THREE.Vector3(7.4, 4.7, 9.6),
        target: new THREE.Vector3(0.0, 0.55, 0.0),
    };

    // =========================================================================
    // Scene, Camera & Renderer
    // =========================================================================
    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(
        39,
        Math.max(container.clientWidth, 1) / Math.max(container.clientHeight, 1),
        0.1,
        100,
    );
    camera.position.copy(OVERVIEW_CAM.position);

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
    // Build Floating Architectural Ecosystem Island (RealEstate3DHero spirit)
    // =========================================================================
    const islandGroup = new THREE.Group();
    scene.add(islandGroup);

    const rockMat = new THREE.MeshStandardMaterial({
        color: 0x3b3834,
        roughness: 0.92,
        metalness: 0.05,
        flatShading: true,
    });
    const soilMat = new THREE.MeshStandardMaterial({ color: 0x2f2b25, roughness: 0.95 });
    const pastureMat = new THREE.MeshStandardMaterial({ color: 0x566c36, roughness: 0.85 });
    const forestPlateauMat = new THREE.MeshStandardMaterial({ color: 0x224a31, roughness: 0.88 });
    const clearingMat = new THREE.MeshStandardMaterial({ color: 0x6b3a2b, roughness: 0.92 });
    const stoneTrimMat = new THREE.MeshStandardMaterial({ color: 0xc8d0c4, roughness: 0.65 });
    const riverMat = new THREE.MeshStandardMaterial({
        color: 0x1c8b99,
        roughness: 0.16,
        metalness: 0.22,
        transparent: true,
        opacity: 0.88,
    });

    // 1. Inverted Craggy Floating Bedrock
    const rockGeo = new THREE.ConeGeometry(4.5, 4.9, 15, 8);
    const rPos = rockGeo.attributes.position;
    for (let i = 0; i < rPos.count; i += 1) {
        const x = rPos.getX(i);
        const y = rPos.getY(i);
        const z = rPos.getZ(i);
        const n = Math.sin(x * 1.45 + y) * Math.cos(z * 1.45) * 0.44;
        const ledge = Math.sin(y * 2.8) * 0.18;
        rPos.setXYZ(i, x + n * 0.42, y, z + n * 0.42 + ledge);
    }
    rockGeo.computeVertexNormals();
    const rockBase = new THREE.Mesh(rockGeo, rockMat);
    rockBase.rotation.x = Math.PI;
    rockBase.position.y = -2.0;
    rockBase.castShadow = true;
    rockBase.receiveShadow = true;
    islandGroup.add(rockBase);

    const cragGeo = new THREE.DodecahedronGeometry(1.45, 1);
    const crag1 = new THREE.Mesh(cragGeo, rockMat);
    crag1.scale.set(1.3, 2.0, 1.1);
    crag1.position.set(-1.15, -3.0, 0.35);
    crag1.castShadow = true;
    islandGroup.add(crag1);

    const crag2 = new THREE.Mesh(cragGeo, rockMat);
    crag2.scale.set(1.05, 1.7, 1.0);
    crag2.position.set(1.35, -2.6, -0.55);
    crag2.castShadow = true;
    islandGroup.add(crag2);

    // 2. Top Plateau & Ecological Terraces
    const topSoil = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.4, 0.46, 18), soilMat);
    topSoil.position.y = 0.23;
    topSoil.receiveShadow = true;
    islandGroup.add(topSoil);

    const pastureLawn = new THREE.Mesh(new THREE.CylinderGeometry(4.05, 4.15, 0.14, 18), pastureMat);
    pastureLawn.position.y = 0.44;
    pastureLawn.receiveShadow = true;
    islandGroup.add(pastureLawn);

    // Native Forest Elevated West Sector
    const forestTerrace = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 2.2, 0.34, 12), forestPlateauMat);
    forestTerrace.position.set(-1.95, 0.62, -0.85);
    forestTerrace.scale.set(1.05, 1, 1.25);
    forestTerrace.receiveShadow = true;
    forestTerrace.castShadow = true;
    islandGroup.add(forestTerrace);

    // MapBiomas Stepped Land-Use Mosaic (North-Center)
    const mosaicColors = [0x226341, 0x3b7d53, 0x7da348, 0xc3b45a, 0x2c6f48];
    for (let m = 0; m < 6; m += 1) {
        const col = mosaicColors[m % mosaicColors.length];
        const mh = 0.16 + (m % 3) * 0.07;
        const tile = new THREE.Mesh(
            new THREE.BoxGeometry(0.54, mh, 0.48),
            new THREE.MeshStandardMaterial({ color: col, roughness: 0.72 }),
        );
        tile.position.set(-0.35 + (m % 3) * 0.58, 0.5 + mh * 0.5, -1.95 + Math.floor(m / 3) * 0.52);
        tile.castShadow = true;
        tile.receiveShadow = true;
        islandGroup.add(tile);
    }

    // River Dividing Forest & Pasture
    const riverCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.9, 0.52, -2.9),
        new THREE.Vector3(-0.65, 0.52, -0.9),
        new THREE.Vector3(-0.3, 0.52, 0.7),
        new THREE.Vector3(-0.55, 0.52, 2.9),
    ]);
    const river = new THREE.Mesh(new THREE.TubeGeometry(riverCurve, 32, 0.11, 6, false), riverMat);
    river.scale.y = 0.18;
    islandGroup.add(river);

    // 3. Instanced Native Forest Canopy
    const treeCount = 42;
    const trunkGeo = new THREE.CylinderGeometry(0.032, 0.048, 0.34, 6);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3b2f26, roughness: 0.9 });
    const crownGeo = new THREE.DodecahedronGeometry(0.24, 0);
    const crownMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.82,
        flatShading: true,
    });
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
    const crownInst = new THREE.InstancedMesh(crownGeo, crownMat, treeCount);
    trunkInst.castShadow = true;
    crownInst.castShadow = true;
    crownInst.receiveShadow = true;

    const treePalette = [new THREE.Color("#1d5a37"), new THREE.Color("#297347"), new THREE.Color("#164228")];
    const dummy = new THREE.Object3D();
    let seed = 731;
    const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < treeCount; i += 1) {
        const angle = rand() * Math.PI * 2;
        const rad = Math.sqrt(rand()) * 1.75;
        const tx = -1.95 + Math.cos(angle) * rad * 0.95;
        const tz = -0.95 + Math.sin(angle) * rad * 1.15;
        const sc = 0.75 + rand() * 0.6;

        dummy.position.set(tx, 0.92, tz);
        dummy.scale.setScalar(sc);
        dummy.rotation.set(0, rand() * Math.PI, 0);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tx, 1.12 + sc * 0.16, tz);
        dummy.scale.set(sc * 1.05, sc * 1.25, sc * 1.05);
        dummy.updateMatrix();
        crownInst.setMatrixAt(i, dummy.matrix);
        crownInst.setColorAt(i, treePalette[i % treePalette.length]);
    }
    crownInst.instanceColor.needsUpdate = true;
    islandGroup.add(trunkInst, crownInst);

    // 4. Deforestation Clearing + Tree Stumps + Fire Embers (South-West Frontier)
    const clearing = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.2, 0.16, 10), clearingMat);
    clearing.position.set(-1.45, 0.48, 1.25);
    clearing.receiveShadow = true;
    islandGroup.add(clearing);

    const stumpGeo = new THREE.CylinderGeometry(0.05, 0.068, 0.14, 7);
    [
        [-1.85, 0.62, 1.05],
        [-1.2, 0.62, 1.55],
        [-0.95, 0.62, 0.95],
        [-1.65, 0.62, 1.72],
    ].forEach(([sx, sy, sz]) => {
        const stump = new THREE.Mesh(stumpGeo, trunkMat);
        stump.position.set(sx, sy, sz);
        stump.castShadow = true;
        islandGroup.add(stump);
    });

    const emberMat = new THREE.MeshStandardMaterial({
        color: 0xff9a44,
        emissive: 0xff5518,
        emissiveIntensity: 1.5,
        roughness: 0.3,
    });
    const fireEmbers = [];
    [
        [-1.55, 0.62, 1.32],
        [-1.25, 0.62, 1.12],
        [-1.42, 0.62, 1.62],
    ].forEach(([fx, fy, fz], idx) => {
        const ember = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), emberMat);
        ember.position.set(fx, fy, fz);
        ember.userData = { baseY: fy, phase: idx * 1.4 };
        islandGroup.add(ember);
        fireEmbers.push(ember);
    });

    // 5. Minimalist Architectural Cattle on Pasture (South-Center)
    const cattleMat = new THREE.MeshStandardMaterial({ color: 0xe3ddcd, roughness: 0.55 });
    const cattleSpots = [
        [0.15, 0.52, 0.85, 0.3],
        [0.58, 0.52, 1.35, -0.7],
        [0.98, 0.52, 0.95, 1.2],
        [0.45, 0.52, 1.85, 2.2],
        [1.15, 0.52, 1.65, -1.6],
        [0.78, 0.52, 0.5, 0.1],
    ];
    const cattleMeshes = [];
    cattleSpots.forEach(([cx, cy, cz, cr], idx) => {
        const cow = new THREE.Group();
        cow.position.set(cx, cy, cz);
        cow.rotation.y = cr;

        const torso = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.12, 0.11), cattleMat);
        torso.position.y = 0.11;
        torso.castShadow = true;
        cow.add(torso);

        const head = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.08, 0.075), cattleMat);
        head.position.set(0.14, 0.15, 0);
        head.rotation.z = -0.22;
        head.castShadow = true;
        cow.add(head);

        [
            [-0.08, 0.04, -0.035],
            [-0.08, 0.04, 0.035],
            [0.08, 0.04, -0.035],
            [0.08, 0.04, 0.035],
        ].forEach(([lx, ly, lz]) => {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.08, 0.024), cattleMat);
            leg.position.set(lx, ly, lz);
            cow.add(leg);
        });

        cow.userData = { phase: idx * 1.1 };
        islandGroup.add(cow);
        cattleMeshes.push(cow);
    });

    // 6. CO₂ Telemetry Flux Columns & Halo (North-East Quadrant)
    const co2Mat = new THREE.MeshStandardMaterial({
        color: 0xe9ba56,
        emissive: 0xc28119,
        emissiveIntensity: 0.55,
        transparent: true,
        opacity: 0.82,
        roughness: 0.25,
    });
    const co2Bars = [];
    [
        [1.15, -0.85, 0.72],
        [1.45, -0.72, 1.05],
        [1.72, -0.92, 0.82],
    ].forEach(([bx, bz, bh], idx) => {
        const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, bh, 12), co2Mat);
        bar.position.set(bx, 0.75 + bh * 0.5, bz);
        bar.userData = { baseY: 0.75 + bh * 0.5, phase: idx * 0.9 };
        islandGroup.add(bar);
        co2Bars.push(bar);
    });

    const co2Halo = new THREE.Mesh(
        new THREE.TorusGeometry(0.58, 0.014, 8, 42),
        new THREE.MeshBasicMaterial({ color: 0xe9ba56, transparent: true, opacity: 0.45 }),
    );
    co2Halo.rotation.x = Math.PI / 2;
    co2Halo.position.set(1.42, 1.55, -0.82);
    islandGroup.add(co2Halo);

    // 7. Export Logistics Pad, Silos & Curved Export Arcs (East Cliff)
    const logisticsPad = new THREE.Mesh(
        new THREE.BoxGeometry(1.75, 0.16, 1.85),
        new THREE.MeshStandardMaterial({ color: 0x26353a, roughness: 0.72 }),
    );
    logisticsPad.position.set(2.55, 0.54, 0.65);
    logisticsPad.receiveShadow = true;
    islandGroup.add(logisticsPad);

    const plantMat = new THREE.MeshStandardMaterial({ color: 0xdbe3e5, roughness: 0.45 });
    const plant = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.34, 0.65), plantMat);
    plant.position.set(2.42, 0.78, 0.78);
    plant.castShadow = true;
    islandGroup.add(plant);

    [
        [2.98, 0.86, 0.25],
        [2.98, 0.86, 0.62],
    ].forEach(([sx, sy, sz]) => {
        const silo = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.48, 14), plantMat);
        silo.position.set(sx, sy, sz);
        silo.castShadow = true;
        islandGroup.add(silo);
    });

    const exportArcs = [];
    [
        new THREE.Vector3(4.5, 1.5, -0.9),
        new THREE.Vector3(4.7, 1.75, 0.55),
        new THREE.Vector3(4.35, 1.35, 1.85),
    ].forEach((endPt, idx) => {
        const startPt = new THREE.Vector3(2.8, 0.85, 0.68);
        const midPt = new THREE.Vector3(3.85, 1.85 + idx * 0.12, (startPt.z + endPt.z) * 0.5);
        const curve = new THREE.QuadraticBezierCurve3(startPt, midPt, endPt);
        const arc = new THREE.Mesh(
            new THREE.TubeGeometry(curve, 24, 0.022, 6, false),
            new THREE.MeshStandardMaterial({
                color: 0x8cd4e6,
                emissive: 0x3da7c4,
                emissiveIntensity: 0.75,
                transparent: true,
                opacity: 0.78,
            }),
        );
        islandGroup.add(arc);
        const pulse = new THREE.Mesh(
            new THREE.SphereGeometry(0.055, 8, 8),
            new THREE.MeshBasicMaterial({ color: 0xe6fcff }),
        );
        islandGroup.add(pulse);
        exportArcs.push({ curve, pulse, offset: idx * 0.33 });
    });

    // 8. Central Hub Ambiance Spire
    const hubPedestal = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 0.58, 0.28, 8),
        stoneTrimMat,
    );
    hubPedestal.position.set(0, 0.62, -0.1);
    hubPedestal.castShadow = true;
    islandGroup.add(hubPedestal);

    const hubSpire = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.36, 0),
        new THREE.MeshStandardMaterial({
            color: 0xd7ed9f,
            emissive: 0x7cb342,
            emissiveIntensity: 0.65,
            roughness: 0.18,
            metalness: 0.32,
            transparent: true,
            opacity: 0.92,
        }),
    );
    hubSpire.scale.set(0.85, 1.45, 0.85);
    hubSpire.position.set(0, 1.68, -0.1);
    islandGroup.add(hubSpire);

    const hubRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.68, 0.016, 8, 44),
        new THREE.MeshBasicMaterial({ color: 0xd7ed9f, transparent: true, opacity: 0.65 }),
    );
    hubRing.position.set(0, 1.66, -0.1);
    hubRing.rotation.x = 1.08;
    islandGroup.add(hubRing);

    // 9. Low Atmospheric Mist Clouds Beneath Island + Floating Motes
    const cloudMeshes = [];
    const cloudMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.14,
        roughness: 1.0,
        depthWrite: false,
    });
    const cloudGeo = new THREE.SphereGeometry(1.5, 10, 8);
    [
        [-2.9, -3.5, 1.3, 1.7],
        [2.6, -3.9, -1.0, 2.0],
        [0.1, -4.3, 2.1, 2.2],
        [-1.6, -4.0, -2.3, 1.8],
    ].forEach(([cx, cy, cz, csc]) => {
        const cloud = new THREE.Mesh(cloudGeo, cloudMat);
        cloud.scale.set(csc, csc * 0.42, csc * 0.85);
        cloud.position.set(cx, cy, cz);
        cloudMeshes.push(cloud);
        islandGroup.add(cloud);
    });

    const moteCount = 65;
    const moteGeo = new THREE.BufferGeometry();
    const motePos = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i += 1) {
        motePos[i * 3] = (rand() - 0.5) * 9;
        motePos[i * 3 + 1] = rand() * 4.2 - 0.6;
        motePos[i * 3 + 2] = (rand() - 0.5) * 7.5;
    }
    moteGeo.setAttribute("position", new THREE.BufferAttribute(motePos, 3));
    const moteMat = new THREE.PointsMaterial({
        color: 0xd7ed9f,
        size: 0.065,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
    });
    const moteSystem = new THREE.Points(moteGeo, moteMat);
    islandGroup.add(moteSystem);

    // =========================================================================
    // Lighting & GSAP Atmosphere Presets
    // =========================================================================
    const ambientLight = new THREE.AmbientLight(0xdff0e4, 0.7);
    const hemiLight = new THREE.HemisphereLight(0xbce2cf, 0x222a24, 0.85);
    const dirLight = new THREE.DirectionalLight(0xfff1d6, 2.0);
    dirLight.position.set(8, 12, 6);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    dirLight.shadow.camera.near = 1;
    dirLight.shadow.camera.far = 28;
    dirLight.shadow.camera.left = -6.5;
    dirLight.shadow.camera.right = 6.5;
    dirLight.shadow.camera.top = 6.5;
    dirLight.shadow.camera.bottom = -6.5;
    dirLight.shadow.bias = -0.0005;

    const rimLight = new THREE.DirectionalLight(0x7ac9a6, 1.15);
    rimLight.position.set(-9, 4.5, -7.5);

    const fireLight = new THREE.PointLight(0xff7722, 1.8, 5);
    fireLight.position.set(-1.4, 1.1, 1.3);
    islandGroup.add(fireLight);

    const hubPointLight = new THREE.PointLight(0xd7ed9f, 1.4, 5.5);
    hubPointLight.position.set(0, 1.8, -0.1);
    islandGroup.add(hubPointLight);

    scene.add(ambientLight, hemiLight, dirLight, rimLight);

    const LIGHTING_PRESETS = {
        day: {
            ambient: 0xdff0e4,
            ambientInt: 0.72,
            hemiSky: 0xbce2cf,
            hemiGround: 0x222a24,
            dir: 0xfff1d6,
            dirInt: 2.05,
            dirPos: [8, 12, 6],
            rim: 0x7ac9a6,
            rimInt: 1.15,
            fireInt: 1.7,
            hubInt: 1.3,
        },
        sunset: {
            ambient: 0x7a4836,
            ambientInt: 0.58,
            hemiSky: 0xff8a52,
            hemiGround: 0x251713,
            dir: 0xff702b,
            dirInt: 2.45,
            dirPos: [10, 4.5, 3.5],
            rim: 0xffc06b,
            rimInt: 1.85,
            fireInt: 2.8,
            hubInt: 1.9,
        },
        twilight: {
            ambient: 0x354454,
            ambientInt: 0.44,
            hemiSky: 0x36506e,
            hemiGround: 0x10171d,
            dir: 0x6e8ab8,
            dirInt: 0.85,
            dirPos: [-6, 8, -6],
            rim: 0x5cc4a3,
            rimInt: 2.0,
            fireInt: 3.6,
            hubInt: 2.6,
        },
    };

    const applyLighting = (mode) => {
        const p = LIGHTING_PRESETS[mode];
        if (!p) return;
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

        gsap.to(ambientLight, { intensity: p.ambientInt, duration: dur, ease: "power2.out" });
        gsap.to(ambientLight.color, { r: cAmb.r, g: cAmb.g, b: cAmb.b, duration: dur });
        gsap.to(hemiLight.color, { r: cSky.r, g: cSky.g, b: cSky.b, duration: dur });
        gsap.to(hemiLight.groundColor, { r: cGnd.r, g: cGnd.g, b: cGnd.b, duration: dur });
        gsap.to(dirLight, { intensity: p.dirInt, duration: dur, ease: "power2.out" });
        gsap.to(dirLight.color, { r: cDir.r, g: cDir.g, b: cDir.b, duration: dur });
        gsap.to(dirLight.position, { x: p.dirPos[0], y: p.dirPos[1], z: p.dirPos[2], duration: dur });
        gsap.to(rimLight, { intensity: p.rimInt, duration: dur });
        gsap.to(rimLight.color, { r: cRim.r, g: cRim.g, b: cRim.b, duration: dur });
        gsap.to(fireLight, { intensity: p.fireInt, duration: dur });
        gsap.to(hubPointLight, { intensity: p.hubInt, duration: dur });
    };

    lightingBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
            applyLighting(btn.getAttribute("data-lighting"));
        });
    });

    // =========================================================================
    // Camera Orbit, GSAP Focus Flights & Hotspots UI
    // =========================================================================
    const currentLookAt = OVERVIEW_CAM.target.clone();
    const spherical = new THREE.Spherical().setFromVector3(
        OVERVIEW_CAM.position.clone().sub(OVERVIEW_CAM.target),
    );
    const camTweenState = {
        cx: OVERVIEW_CAM.position.x,
        cy: OVERVIEW_CAM.position.y,
        cz: OVERVIEW_CAM.position.z,
        tx: OVERVIEW_CAM.target.x,
        ty: OVERVIEW_CAM.target.y,
        tz: OVERVIEW_CAM.target.z,
        active: false,
    };

    let selectedId = null;
    let isHovered = false;
    let isPointerDown = false;
    let prevX = 0;
    let prevY = 0;
    const hotspotEls = new Map();
    const jumpPillEls = new Map();

    const flyCameraTo = (posArr, targetArr) => {
        camTweenState.cx = camera.position.x;
        camTweenState.cy = camera.position.y;
        camTweenState.cz = camera.position.z;
        camTweenState.tx = currentLookAt.x;
        camTweenState.ty = currentLookAt.y;
        camTweenState.tz = currentLookAt.z;
        camTweenState.active = true;

        gsap.killTweensOf(camTweenState);
        gsap.to(camTweenState, {
            cx: posArr[0],
            cy: posArr[1],
            cz: posArr[2],
            tx: targetArr[0],
            ty: targetArr[1],
            tz: targetArr[2],
            duration: reducedMotion ? 0 : 1.05,
            ease: "power3.inOut",
            onComplete: () => {
                camTweenState.active = false;
            },
        });
    };

    const navigateToModule = (moduleId) => {
        const el = document.getElementById(moduleId);
        if (!el) return;
        el.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
        document.querySelectorAll(".feature-row.is-targeted").forEach((r) => r.classList.remove("is-targeted"));
        el.classList.add("is-targeted");
        window.setTimeout(() => el.classList.remove("is-targeted"), 2200);
    };

    const renderDetailCard = (spot) => {
        if (!detailCard) return;
        if (!spot) {
            detailCard.hidden = true;
            detailCard.innerHTML = "";
            return;
        }
        detailCard.hidden = false;
        detailCard.innerHTML = `
            <div class="mq-dc-head">
                <span class="mq-dc-tag">${spot.tag}</span>
                <button type="button" class="mq-dc-close" aria-label="Fechar detalhes">×</button>
            </div>
            <h3 class="mq-dc-title">${spot.title}</h3>
            <p class="mq-dc-sub">${spot.subtitle}</p>
            <div class="mq-dc-specs">${spot.specs}</div>
            <ul class="mq-dc-list">
                ${spot.features.map((f) => `<li><span class="mq-dc-dot"></span><span>${f}</span></li>`).join("")}
            </ul>
            <div class="mq-dc-actions">
                <a class="mq-dc-btn-pri js-dive-link" href="/globo/?q=${encodeURIComponent(spot.diveQuery)}">
                    Explorar no globo ↗
                </a>
                <button type="button" class="mq-dc-btn-sec" data-goto-module="${spot.moduleId}">
                    Ver módulo ↓
                </button>
            </div>
        `;
        if (!reducedMotion) {
            gsap.fromTo(
                detailCard,
                { opacity: 0, y: 14, scale: 0.98 },
                { opacity: 1, y: 0, scale: 1, duration: 0.35, ease: "power2.out" },
            );
        }
    };

    const syncSelectionUI = () => {
        const spot = HOTSPOTS.find((h) => h.id === selectedId) ?? null;
        container.classList.toggle("is-focused", Boolean(spot));
        if (resetBtn) resetBtn.hidden = !spot;

        HOTSPOTS.forEach((h) => {
            const isSel = h.id === selectedId;
            const btn = hotspotEls.get(h.id);
            if (btn) {
                btn.classList.toggle("is-selected", isSel);
                btn.setAttribute("aria-expanded", String(isSel));
            }
            const pill = jumpPillEls.get(h.id);
            if (pill) {
                pill.classList.toggle("is-active", isSel);
                pill.setAttribute("aria-pressed", String(isSel));
            }
        });

        renderDetailCard(spot);
    };

    const selectHotspot = (spot) => {
        if (!spot || selectedId === spot.id) {
            selectedId = null;
            flyCameraTo(
                [OVERVIEW_CAM.position.x, OVERVIEW_CAM.position.y, OVERVIEW_CAM.position.z],
                [OVERVIEW_CAM.target.x, OVERVIEW_CAM.target.y, OVERVIEW_CAM.target.z],
            );
        } else {
            selectedId = spot.id;
            flyCameraTo(spot.cameraFocus.position, spot.cameraFocus.target);
        }
        syncSelectionUI();
    };

    detailCard?.addEventListener("click", (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest(".mq-dc-close")) {
            selectedId = null;
            flyCameraTo(
                [OVERVIEW_CAM.position.x, OVERVIEW_CAM.position.y, OVERVIEW_CAM.position.z],
                [OVERVIEW_CAM.target.x, OVERVIEW_CAM.target.y, OVERVIEW_CAM.target.z],
            );
            syncSelectionUI();
            return;
        }
        const modBtn = target.closest("[data-goto-module]");
        if (modBtn) {
            navigateToModule(modBtn.getAttribute("data-goto-module"));
        }
    });

    resetBtn?.addEventListener("click", () => {
        selectedId = null;
        flyCameraTo(
            [OVERVIEW_CAM.position.x, OVERVIEW_CAM.position.y, OVERVIEW_CAM.position.z],
            [OVERVIEW_CAM.target.x, OVERVIEW_CAM.target.y, OVERVIEW_CAM.target.z],
        );
        syncSelectionUI();
    });

    // Build spatial "+" hotspot buttons & quick-jump pills
    HOTSPOTS.forEach((spot) => {
        if (hotspotsHost) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "mq-hotspot-btn";
            btn.setAttribute("aria-expanded", "false");
            btn.setAttribute("aria-label", `${spot.title}: ${spot.subtitle}`);
            btn.innerHTML = `
                <span class="mq-hotspot-ring" aria-hidden="true"></span>
                <span class="mq-hotspot-plus" aria-hidden="true">+</span>
                <span class="mq-hotspot-tip">${spot.shortLabel}</span>
            `;
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                selectHotspot(spot);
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
            pill.addEventListener("click", () => selectHotspot(spot));
            jumpPillsHost.appendChild(pill);
            jumpPillEls.set(spot.id, pill);
        }
    });

    // Pointer Drag Orbit (without blocking vertical page scroll!)
    container.addEventListener("pointerenter", () => {
        isHovered = true;
    });
    container.addEventListener("pointerleave", () => {
        isHovered = false;
    });

    canvas.addEventListener("pointerdown", (e) => {
        isPointerDown = true;
        prevX = e.clientX;
        prevY = e.clientY;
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

        spherical.theta -= dx * 0.0065;
        spherical.phi = THREE.MathUtils.clamp(spherical.phi - dy * 0.0055, 0.35, Math.PI / 2 - 0.12);
    });

    window.addEventListener("pointerup", () => {
        if (!isPointerDown) return;
        isPointerDown = false;
        container.classList.remove("is-dragging");
    });

    // =========================================================================
    // Resize, Visibility & Animation Loop
    // =========================================================================
    const resize = () => {
        const w = Math.max(container.clientWidth, 1);
        const h = Math.max(container.clientHeight, 1);
        camera.aspect = w / h;
        camera.fov = w < 640 ? 46 : 39;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    resize();

    let isVisible = true;
    const io = new IntersectionObserver(
        (entries) => {
            isVisible = entries[0]?.isIntersecting ?? true;
        },
        { threshold: 0.04 },
    );
    io.observe(container);

    const clock = new THREE.Clock();
    const tmpVec = new THREE.Vector3();
    const projVec = new THREE.Vector3();
    let rafId = 0;

    const animate = () => {
        rafId = window.requestAnimationFrame(animate);
        if (!isVisible) return;

        const dt = Math.min(clock.getDelta(), 0.05);
        const t = reducedMotion ? 0 : clock.elapsedTime;

        if (!reducedMotion) {
            islandGroup.position.y = Math.sin(t * 1.15) * 0.1;
            islandGroup.rotation.z = Math.sin(t * 0.75) * 0.012;

            if (!isPointerDown && !selectedId && !isHovered && !camTweenState.active) {
                spherical.theta += dt * 0.11;
            }

            cloudMeshes.forEach((cloud, idx) => {
                cloud.rotation.y += dt * (0.04 + idx * 0.01);
            });

            const mAttr = moteSystem.geometry.attributes.position;
            for (let i = 0; i < mAttr.count; i += 1) {
                let py = mAttr.getY(i) + dt * 0.22;
                if (py > 4.0) py = -0.6;
                mAttr.setY(i, py);
            }
            mAttr.needsUpdate = true;

            hubSpire.rotation.y = t * 0.45;
            hubRing.rotation.z = t * 0.35;
            co2Halo.rotation.z = t * 0.28;

            fireEmbers.forEach((e) => {
                e.position.y = e.userData.baseY + Math.abs(Math.sin(t * 3.5 + e.userData.phase)) * 0.12;
            });

            cattleMeshes.forEach((cow) => {
                cow.rotation.z = Math.sin(t * 1.2 + cow.userData.phase) * 0.045;
            });

            co2Bars.forEach((bar) => {
                bar.position.y = bar.userData.baseY + Math.sin(t * 1.6 + bar.userData.phase) * 0.04;
            });

            exportArcs.forEach(({ curve, pulse, offset }) => {
                const u = ((t * 0.36 + offset) % 1 + 1) % 1;
                curve.getPointAt(u, tmpVec);
                pulse.position.copy(tmpVec);
            });
        }

        if (camTweenState.active) {
            camera.position.set(camTweenState.cx, camTweenState.cy, camTweenState.cz);
            currentLookAt.set(camTweenState.tx, camTweenState.ty, camTweenState.tz);
            spherical.setFromVector3(camera.position.clone().sub(currentLookAt));
        } else {
            tmpVec.setFromSpherical(spherical);
            camera.position.copy(tmpVec).add(currentLookAt);
        }
        camera.lookAt(currentLookAt);
        renderer.render(scene, camera);

        // Project 3D Hotspot Positions into 2D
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

                const vis = projVec.z < 1.0;
                btn.style.display = vis ? "flex" : "none";
                if (vis) {
                    btn.style.left = `${((projVec.x + 1) * 0.5) * 100}%`;
                    btn.style.top = `${((-projVec.y + 1) * 0.5) * 100}%`;
                }
            });
        }
    };

    syncSelectionUI();
    animate();

    // Subtle GSAP Scroll Entrances for Editorial Sections Below
    if (!reducedMotion) {
        const revealEls = document.querySelectorAll(".chain-step, .feature-row, .final-cta-card");
        if (revealEls.length && "IntersectionObserver" in window) {
            gsap.set(revealEls, { opacity: 0, y: 18 });
            const revObserver = new IntersectionObserver(
                (entries) => {
                    entries.forEach((entry) => {
                        if (!entry.isIntersecting) return;
                        gsap.to(entry.target, {
                            opacity: 1,
                            y: 0,
                            duration: 0.65,
                            ease: "power2.out",
                            clearProps: "transform",
                        });
                        revObserver.unobserve(entry.target);
                    });
                },
                { threshold: 0.12 },
            );
            revealEls.forEach((el) => revObserver.observe(el));
        }
    }

    window.addEventListener("beforeunload", () => {
        window.cancelAnimationFrame(rafId);
        ro.disconnect();
        io.disconnect();
        renderer.dispose();
    }, { once: true });
}
