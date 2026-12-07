import * as THREE from "three";
import { createCloudBurst, loadCloudImages } from "./cloud-burst.js";

const wallpaperToggle = document.querySelector(".wallpaper-toggle");
let savedWallpaper = null;
try {
    savedWallpaper = window.localStorage.getItem("ambiance-wallpaper");
} catch (error) {
    console.warn("Não foi possível ler a preferência de papel de parede.", error);
}
let flatWallpaper = savedWallpaper === "flat";
let renderWallpaper = () => {};
let updateWallpaperScene = () => {};

const setWallpaper = (flat) => {
    flatWallpaper = flat;
    document.body.classList.toggle("flat-wallpaper", flat);
    if (wallpaperToggle) {
        wallpaperToggle.setAttribute("aria-pressed", String(flat));
        wallpaperToggle.setAttribute(
            "aria-label",
            flat ? "Trocar para Terra Redonda" : "Trocar para Terra Plana",
        );
    }
    updateWallpaperScene(flat);
    try {
        window.localStorage.setItem("ambiance-wallpaper", flat ? "flat" : "round");
    } catch (error) {
        console.warn("Não foi possível salvar a preferência de papel de parede.", error);
    }
    renderWallpaper();
};

setWallpaper(flatWallpaper);
wallpaperToggle?.addEventListener("click", () => setWallpaper(!flatWallpaper));

const host = document.querySelector("#globe-scene");
// Tira o véu de carregamento (landing.html): quando a Terra estiver pronta, sem WebGL, ou no
// máximo depois de alguns segundos, para a página nunca ficar presa no escuro.
const revealLanding = () => document.body.classList.add("globe-ready");
window.setTimeout(revealLanding, 8000);
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Sem WebGL (ou com movimento reduzido) a navegação segue direto; a cena substitui isto abaixo.
window.ambianceDive = async (href) => {
    document.body.classList.add("leaving-landing");
    await new Promise((resolve) => window.setTimeout(resolve, reducedMotion ? 0 : 360));
    window.location.assign(href);
};

document.addEventListener("click", (event) => {
    const trigger = event.target instanceof Element
        ? event.target.closest("#explore-platform, .js-dive-link")
        : null;
    if (!trigger) return;
    if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
    ) {
        return;
    }

    event.preventDefault();
    window.ambianceDive(trigger.getAttribute("href") || "/globo/");
});

if (!host) revealLanding();

if (host) {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    camera.position.set(0, 0, 7.5);

    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(host.clientWidth, host.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(renderer.domElement);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const globe = new THREE.Group();
    globe.position.set(0, -1.1, 0);
    scene.add(globe);
    globe.visible = !flatWallpaper;

    const flatWorld = new THREE.Group();
    flatWorld.position.set(0, -1.1, 0);
    flatWorld.rotation.x = 0;
    flatWorld.visible = flatWallpaper;
    scene.add(flatWorld);
    updateWallpaperScene = (flat) => {
        globe.visible = !flat;
        flatWorld.visible = flat;
        if (flat) {
            camera.position.set(0, 2.4, 6.8);
            camera.lookAt(0, 0, 0);
        } else {
            camera.position.set(0, 0, 7.5);
            camera.lookAt(0, 0, 0);
        }
    };
    updateWallpaperScene(flatWallpaper);

    const createPolarMap = () => {
        const canvas = document.createElement("canvas");
        canvas.width = 1536;
        canvas.height = 1536;
        const context = canvas.getContext("2d");
        const center = canvas.width / 2;
        const radius = canvas.width / 2;

        const ocean = context.createRadialGradient(center, center, 30, center, center, radius);
        ocean.addColorStop(0, "#355b73");
        ocean.addColorStop(0.52, "#2e4a63");
        ocean.addColorStop(0.9, "#24445e");
        ocean.addColorStop(1, "#142d42");
        context.fillStyle = ocean;
        context.fillRect(0, 0, canvas.width, canvas.height);

        context.save();
        context.beginPath();
        context.arc(center, center, radius - 4, 0, Math.PI * 2);
        context.clip();

        const landShapes = [
            [[.18,.23],[.25,.16],[.34,.18],[.38,.26],[.35,.33],[.29,.35],[.27,.42],[.20,.39],[.16,.31]],
            [[.40,.12],[.45,.08],[.48,.13],[.46,.20],[.41,.19]],
            [[.54,.12],[.62,.10],[.67,.17],[.63,.24],[.56,.23],[.52,.18]],
            [[.72,.22],[.81,.20],[.88,.27],[.85,.34],[.78,.37],[.73,.32]],
            [[.14,.49],[.22,.44],[.29,.48],[.31,.57],[.25,.64],[.18,.61]],
            [[.39,.38],[.47,.34],[.53,.39],[.55,.47],[.50,.53],[.42,.51],[.37,.45]],
            [[.63,.42],[.73,.40],[.79,.46],[.77,.55],[.70,.59],[.64,.53]],
            [[.34,.69],[.43,.65],[.49,.70],[.47,.78],[.40,.82],[.35,.77]],
            [[.55,.69],[.62,.65],[.68,.69],[.70,.76],[.64,.81],[.57,.78]],
            [[.80,.57],[.87,.55],[.91,.61],[.88,.68],[.82,.67]],
        ];
        context.fillStyle = "#6c7878";
        context.strokeStyle = "rgba(197, 219, 218, .24)";
        context.lineWidth = 5;
        landShapes.forEach((shape, shapeIndex) => {
            const points = shape.map(([x, y]) => [
                center + (x - 0.5) * canvas.width,
                center + (y - 0.5) * canvas.height,
            ]);
            context.beginPath();
            points.forEach(([x, y], index) => {
                if (index === 0) context.moveTo(x, y);
                else {
                    const [previousX, previousY] = points[index - 1];
                    context.quadraticCurveTo(previousX, previousY, (previousX + x) / 2, (previousY + y) / 2);
                }
            });
            context.closePath();
            context.fill();
            context.stroke();
            context.globalAlpha = 0.13;
            context.fillStyle = shapeIndex % 2 ? "#a3b2a1" : "#b7c5ad";
            context.fill();
            context.globalAlpha = 1;
            context.fillStyle = "#6c7878";
        });

        let seed = 193;
        const random = () => {
            seed = (seed * 16807) % 2147483647;
            return (seed - 1) / 2147483646;
        };
        for (let index = 0; index < 14000; index++) {
            const angle = random() * Math.PI * 2;
            const distance = Math.sqrt(random()) * (radius - 8);
            const x = center + Math.cos(angle) * distance;
            const y = center + Math.sin(angle) * distance;
            context.fillStyle = random() > 0.5
                ? "rgba(177, 207, 213, 0.035)"
                : "rgba(5, 24, 35, 0.055)";
            context.fillRect(x, y, 1 + random() * 2, 1 + random() * 2);
        }

        const rings = [0.2, 0.43, 0.69, 0.86];
        context.strokeStyle = "rgba(177, 212, 219, .14)";
        context.lineWidth = 2;
        rings.forEach((ring) => {
            context.beginPath();
            context.arc(center, center, radius * ring, 0, Math.PI * 2);
            context.stroke();
        });
        context.strokeStyle = "rgba(177, 212, 219, .11)";
        context.lineWidth = 1;
        for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 12) {
            context.beginPath();
            context.moveTo(center, center);
            context.lineTo(center + Math.cos(angle) * radius, center + Math.sin(angle) * radius);
            context.stroke();
        }

        const poleGlow = context.createRadialGradient(center, center, 0, center, center, radius * 0.09);
        poleGlow.addColorStop(0, "rgba(242, 250, 246, .96)");
        poleGlow.addColorStop(0.3, "rgba(198, 225, 228, .78)");
        poleGlow.addColorStop(1, "rgba(198, 225, 228, 0)");
        context.fillStyle = poleGlow;
        context.fillRect(center - radius * 0.1, center - radius * 0.1, radius * 0.2, radius * 0.2);
        context.restore();

        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 4);
        return texture;
    };

    const createCloudMap = () => {
        const canvas = document.createElement("canvas");
        canvas.width = 1024;
        canvas.height = 1024;
        const context = canvas.getContext("2d");
        let seed = 79;
        const random = () => {
            seed = (seed * 16807) % 2147483647;
            return (seed - 1) / 2147483646;
        };
        for (let index = 0; index < 900; index++) {
            const x = random() * canvas.width;
            const y = random() * canvas.height;
            const width = 12 + random() * 90;
            const height = 4 + random() * 30;
            context.fillStyle = `rgba(218, 234, 239, ${0.025 + random() * 0.08})`;
            context.beginPath();
            context.ellipse(x, y, width, height, random() * Math.PI, 0, Math.PI * 2);
            context.fill();
        }
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        return texture;
    };

    const surfaceMaterial = new THREE.MeshStandardMaterial({
        map: createPolarMap(),
        roughness: 0.94,
        metalness: 0.02,
    });
    const surfaceLighting = {
        sun: new THREE.Vector2(),
        moon: new THREE.Vector2(),
    };
    surfaceMaterial.onBeforeCompile = (shader) => {
        shader.uniforms.uSunPosition = { value: surfaceLighting.sun };
        shader.uniforms.uMoonPosition = { value: surfaceLighting.moon };
        shader.vertexShader = shader.vertexShader.replace(
            "#include <common>",
            "#include <common>\nvarying vec2 vFlatPosition;",
        );
        shader.vertexShader = shader.vertexShader.replace(
            "#include <begin_vertex>",
            "#include <begin_vertex>\nvFlatPosition = position.xz;",
        );
        shader.fragmentShader = shader.fragmentShader.replace(
            "#include <common>",
            "#include <common>\nuniform vec2 uSunPosition;\nuniform vec2 uMoonPosition;\nvarying vec2 vFlatPosition;",
        );
        shader.fragmentShader = shader.fragmentShader.replace(
            "#include <map_fragment>",
            `#include <map_fragment>
            float sunDistance = distance(vFlatPosition, uSunPosition);
            float moonDistance = distance(vFlatPosition, uMoonPosition);
            float sunGlow = exp(-sunDistance * sunDistance / 1.8);
            float moonShade = exp(-moonDistance * moonDistance / 1.0);
            float dayMix = smoothstep(0.05, 0.72, sunGlow);
            float nightMix = smoothstep(0.12, 0.85, moonShade);
            vec3 nightSurface = diffuseColor.rgb * 0.2;
            vec3 daySurface = diffuseColor.rgb * 1.75 + vec3(0.06, 0.08, 0.1);
            diffuseColor.rgb = mix(nightSurface, daySurface, dayMix);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.07, nightMix);`,
        );
    };
    surfaceMaterial.customProgramCacheKey = () => "flat-earth-sun-moon-lighting-v1";
    const flatSurface = new THREE.Group();
    flatWorld.add(flatSurface);
    const applyPolarEarthTexture = (image) => {
        try {
            const sourceCanvas = document.createElement("canvas");
            sourceCanvas.width = image.naturalWidth || image.width;
            sourceCanvas.height = image.naturalHeight || image.height;
            const sourceContext = sourceCanvas.getContext("2d", { willReadFrequently: true });
            sourceContext.drawImage(image, 0, 0, sourceCanvas.width, sourceCanvas.height);
            const source = sourceContext.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);

            const canvas = document.createElement("canvas");
            canvas.width = 1024;
            canvas.height = 1024;
            const context = canvas.getContext("2d");
            const output = context.createImageData(canvas.width, canvas.height);
            const center = canvas.width / 2;
            const radius = center - 2;
            const sourceWidth = sourceCanvas.width;
            const sourceHeight = sourceCanvas.height;
            const palette = {
                oceanDeep: [36, 68, 94],
                ocean: [46, 74, 99],
                land: [108, 120, 120],
                ice: [131, 154, 171],
            };
            const smooth = (min, max, value) => {
                const amount = Math.max(0, Math.min(1, (value - min) / (max - min)));
                return amount * amount * (3 - 2 * amount);
            };

            for (let y = 0; y < canvas.height; y++) {
                const dy = (y - center) / radius;
                for (let x = 0; x < canvas.width; x++) {
                    const dx = (x - center) / radius;
                    const radial = Math.sqrt(dx * dx + dy * dy);
                    if (radial > 1) continue;

                    const angle = (Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2);
                    const sourceX = Math.floor(angle / (Math.PI * 2) * sourceWidth) % sourceWidth;
                    const sourceY = Math.min(sourceHeight - 1, Math.floor(radial * (sourceHeight - 1)));
                    const sourceIndex = (sourceY * sourceWidth + sourceX) * 4;
                    const red = source.data[sourceIndex];
                    const green = source.data[sourceIndex + 1];
                    const blue = source.data[sourceIndex + 2];
                    const luminance = (red * 0.299 + green * 0.587 + blue * 0.114) / 255;
                    const oceanMask = smooth(0.008, 0.032, (blue - green) / 255);
                    const landIce = smooth(0.26, 0.65, luminance) * 0.45;
                    const detail = 0.58 + smooth(0.02, 0.32, luminance) * 0.92;
                    const oceanBlend = 0.62 + smooth(0.03, 0.26, luminance) * 0.16;
                    const landRed = (palette.land[0] + (palette.ice[0] - palette.land[0]) * landIce) * detail;
                    const landGreen = (palette.land[1] + (palette.ice[1] - palette.land[1]) * landIce) * detail;
                    const landBlue = (palette.land[2] + (palette.ice[2] - palette.land[2]) * landIce) * detail;
                    const oceanRed = (palette.oceanDeep[0] + (palette.ocean[0] - palette.oceanDeep[0]) * oceanBlend) * detail;
                    const oceanGreen = (palette.oceanDeep[1] + (palette.ocean[1] - palette.oceanDeep[1]) * oceanBlend) * detail;
                    const oceanBlue = (palette.oceanDeep[2] + (palette.ocean[2] - palette.oceanDeep[2]) * oceanBlend) * detail;
                    const outputIndex = (y * canvas.width + x) * 4;
                    output.data[outputIndex] = landRed + (oceanRed - landRed) * oceanMask;
                    output.data[outputIndex + 1] = landGreen + (oceanGreen - landGreen) * oceanMask;
                    output.data[outputIndex + 2] = landBlue + (oceanBlue - landBlue) * oceanMask;
                    output.data[outputIndex + 3] = 255;
                }
            }
            context.putImageData(output, 0, 0);
            const texture = new THREE.CanvasTexture(canvas);
            texture.colorSpace = THREE.SRGBColorSpace;
            texture.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 4);
            surfaceMaterial.map.dispose();
            surfaceMaterial.map = texture;
            surfaceMaterial.needsUpdate = true;
            renderWallpaper();
        } catch (error) {
            console.warn("Não foi possível projetar a textura detalhada na Terra Plana.", error);
        }
    };
    const iceMaterial = new THREE.MeshStandardMaterial({
        color: "#c5dce1",
        emissive: "#43647a",
        emissiveIntensity: 0.3,
        roughness: 0.46,
        metalness: 0.08,
    });
    const disk = new THREE.Mesh(
        new THREE.CylinderGeometry(2.85, 2.85, 0.16, 128, 1),
        [new THREE.MeshStandardMaterial({ color: "#20394b", roughness: 0.8 }), surfaceMaterial, new THREE.MeshStandardMaterial({ color: "#142b3a", roughness: 0.85 })],
    );
    disk.receiveShadow = true;
    flatSurface.add(disk);

    const iceWall = new THREE.Mesh(new THREE.TorusGeometry(2.82, 0.13, 16, 144), iceMaterial);
    iceWall.rotation.x = Math.PI / 2;
    iceWall.position.y = -0.015;
    iceWall.castShadow = true;
    iceWall.receiveShadow = true;
    flatSurface.add(iceWall);

    const iceCliff = new THREE.Mesh(
        new THREE.CylinderGeometry(2.87, 2.85, 0.34, 144, 1, true),
        new THREE.MeshStandardMaterial({
            color: "#839AAB",
            emissive: "#43647a",
            emissiveIntensity: 0.32,
            roughness: 0.48,
            metalness: 0.08,
            side: THREE.DoubleSide,
        }),
    );
    iceCliff.position.y = 0.12;
    iceCliff.castShadow = true;
    iceCliff.receiveShadow = true;
    flatSurface.add(iceCliff);

    const iceRim = new THREE.Mesh(
        new THREE.TorusGeometry(2.86, 0.045, 10, 144),
        new THREE.MeshStandardMaterial({
            color: "#e1edf0",
            emissive: "#839AAB",
            emissiveIntensity: 0.24,
            roughness: 0.38,
            metalness: 0.1,
        }),
    );
    iceRim.rotation.x = Math.PI / 2;
    iceRim.position.y = 0.295;
    iceRim.castShadow = true;
    flatSurface.add(iceRim);

    const cloudLayer = new THREE.Mesh(
        new THREE.CircleGeometry(2.72, 96),
        new THREE.MeshBasicMaterial({
            map: createCloudMap(),
            transparent: true,
            opacity: 0.5,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        }),
    );
    cloudLayer.rotation.x = -Math.PI / 2;
    cloudLayer.position.y = 0.088;
    flatSurface.add(cloudLayer);

    const domeGeometry = new THREE.SphereGeometry(3.1, 48, 28, 0, Math.PI * 2, 0, Math.PI / 2);
    const dome = new THREE.Mesh(
        domeGeometry,
        new THREE.MeshBasicMaterial({
            color: "#839AAB",
            transparent: true,
            opacity: 0.085,
            side: THREE.BackSide,
            depthWrite: false,
        }),
    );
    dome.position.y = 0.08;
    dome.scale.y = 0.68;
    flatWorld.add(dome);
    const domeLines = new THREE.LineSegments(
        new THREE.WireframeGeometry(domeGeometry),
        new THREE.LineBasicMaterial({ color: "#839AAB", transparent: true, opacity: 0.075 }),
    );
    domeLines.position.copy(dome.position);
    domeLines.scale.y = 0.68;
    flatWorld.add(domeLines);

    const starPositions = [];
    let starSeed = 109;
    const starRandom = () => {
        starSeed = (starSeed * 16807) % 2147483647;
        return (starSeed - 1) / 2147483646;
    };
    for (let index = 0; index < 380; index++) {
        const angle = starRandom() * Math.PI * 2;
        const height = 0.08 + starRandom() * 0.9;
        const radius = 3.02 + starRandom() * 0.08;
        const horizontal = Math.sqrt(1 - height * height);
        starPositions.push(
            Math.cos(angle) * horizontal * radius,
            height * radius * 0.68 + 0.08,
            Math.sin(angle) * horizontal * radius,
        );
    }
    const starGeometry = new THREE.BufferGeometry();
    starGeometry.setAttribute("position", new THREE.Float32BufferAttribute(starPositions, 3));
    const domeStars = new THREE.Points(
        starGeometry,
        new THREE.PointsMaterial({ color: "#d8eaff", size: 0.035, transparent: true, opacity: 0.8, sizeAttenuation: true }),
    );
    flatWorld.add(domeStars);

    const makeGlowTexture = () => {
        const canvas = document.createElement("canvas");
        canvas.width = 128;
        canvas.height = 128;
        const context = canvas.getContext("2d");
        const glow = context.createRadialGradient(64, 64, 2, 64, 64, 64);
        glow.addColorStop(0, "rgba(255,255,255,0.95)");
        glow.addColorStop(0.12, "rgba(255,231,173,0.75)");
        glow.addColorStop(0.38, "rgba(255,177,91,0.24)");
        glow.addColorStop(1, "rgba(255,177,91,0)");
        context.fillStyle = glow;
        context.fillRect(0, 0, 128, 128);
        return new THREE.CanvasTexture(canvas);
    };
    const glowTexture = makeGlowTexture();
    const sun = new THREE.Group();
    const sunMesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.14, 24, 16),
        new THREE.MeshBasicMaterial({ color: "#ffd48a" }),
    );
    const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture,
        color: "#ffc46b",
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
    }));
    sunGlow.scale.set(1.1, 1.1, 1);
    sun.add(sunGlow, sunMesh);
    flatWorld.add(sun);

    const moon = new THREE.Group();
    const moonMesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.19, 32, 24),
        new THREE.MeshStandardMaterial({
            color: "#c9d3d7",
            emissive: "#526879",
            emissiveIntensity: 0.22,
            roughness: 0.82,
        }),
    );
    moonMesh.castShadow = true;
    moon.add(moonMesh);
    const moonGlow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture,
        color: "#b9d1df",
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
    }));
    moonGlow.scale.set(0.75, 0.75, 1);
    moon.add(moonGlow);
    flatWorld.add(moon);

    const sunLight = new THREE.DirectionalLight("#fff0cf", 2.2);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(512, 512);
    sunLight.shadow.camera.left = -3.5;
    sunLight.shadow.camera.right = 3.5;
    sunLight.shadow.camera.top = 3.5;
    sunLight.shadow.camera.bottom = -3.5;
    flatWorld.add(sunLight);
    const flatAmbient = new THREE.HemisphereLight("#bcd4e2", "#182b3c", 0.68);
    flatWorld.add(flatAmbient);

    const orbitLineMaterial = new THREE.MeshBasicMaterial({
        color: "#839AAB",
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
    });
    [1.65, 2.2].forEach((radius) => {
        const orbit = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.006, 6, 128), orbitLineMaterial);
        orbit.rotation.x = Math.PI / 2;
        orbit.position.y = 0.56;
        flatWorld.add(orbit);
    });

    /* ------------------------------------------------------------------
     * Terra realista: fotos de satélite 4096 px (Solar System Scope, CC BY 4.0),
     * dia/noite com luzes das cidades, relevo, brilho do sol no oceano,
     * nuvens com sombra e atmosfera que fica alaranjada no crepúsculo.
     * ------------------------------------------------------------------ */
    const earthRadius = 2.85;
    // Sol vindo do alto à esquerda: parte do globo fica no lado da noite, com as cidades acesas.
    const SUN_DIRECTION = new THREE.Vector3(-5, 2.4, 2.6).normalize();
    const SUN_BASE = SUN_DIRECTION.clone();
    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

    const earthUniforms = {
        uDay: { value: null },
        uNight: { value: null },
        uDetail: { value: null }, // R = relevo, G = rugosidade (oceano liso)
        uClouds: { value: null }, // mapa de nuvens 8k (Solar System Scope) reduzido a 4096
        uSun: { value: SUN_DIRECTION },
        uCloudOffset: { value: 0 },
        uReady: { value: 0 },
        uAtmosphereDay: { value: new THREE.Color("#4db2ff") },
        uAtmosphereTwilight: { value: new THREE.Color("#bc490b") },
    };

    const sphereTangentVertex = /* glsl */ `
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vTangentW;
        varying vec3 vBitangentW;
        varying vec3 vPositionW;
        void main() {
            vUv = uv;
            vec3 n = normalize(position);
            // Leste (u crescente) e norte (v crescente) na esfera do three.js.
            vec3 t = normalize(vec3(n.z, 0.0, -n.x) + vec3(1e-5, 0.0, 0.0));
            vec3 b = cross(n, t);
            mat3 m = mat3(modelMatrix);
            vNormalW = normalize(m * n);
            vTangentW = normalize(m * t);
            vBitangentW = normalize(m * b);
            vec4 world = modelMatrix * vec4(position, 1.0);
            vPositionW = world.xyz;
            gl_Position = projectionMatrix * viewMatrix * world;
        }
    `;

    const toneMap = /* glsl */ `
        vec3 acesFilm(vec3 x) {
            return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
        }
    `;

    const earthMaterial = new THREE.ShaderMaterial({
        uniforms: earthUniforms,
        vertexShader: sphereTangentVertex,
        fragmentShader: /* glsl */ `
            uniform sampler2D uDay;
            uniform sampler2D uNight;
            uniform sampler2D uDetail;
            uniform sampler2D uClouds;
            uniform vec3 uSun;
            uniform float uCloudOffset;
            uniform float uReady;
            uniform vec3 uAtmosphereDay;
            uniform vec3 uAtmosphereTwilight;
            varying vec2 vUv;
            varying vec3 vNormalW;
            varying vec3 vTangentW;
            varying vec3 vBitangentW;
            varying vec3 vPositionW;
            ${toneMap}
            void main() {
                vec3 geometryNormal = normalize(vNormalW);
                vec3 viewDirection = normalize(cameraPosition - vPositionW);
                vec4 detail = texture2D(uDetail, vUv);

                // Relevo a partir do mapa de altura (diferenças finitas em um texel).
                vec2 texel = vec2(1.0 / 4096.0, 1.0 / 2048.0);
                float hx = texture2D(uDetail, vUv + vec2(texel.x, 0.0)).r - detail.r;
                float hy = texture2D(uDetail, vUv + vec2(0.0, texel.y)).r - detail.r;
                // Oceano liso (rugosidade baixa): sem relevo, para o reflexo do sol ficar limpo.
                float water = 1.0 - smoothstep(0.08, 0.35, detail.g);
                vec3 normal = normalize(geometryNormal - 2.2 * (1.0 - water) * (hx * vTangentW + hy * vBitangentW));

                float sunOrientation = dot(geometryNormal, uSun);
                float dayStrength = smoothstep(-0.22, 0.45, sunOrientation);
                float diffuse = max(dot(normal, uSun), 0.0);

                vec3 day = texture2D(uDay, vUv).rgb;
                // Sombra das nuvens (a camada gira por cima, então a amostra acompanha o giro).
                float cloudShadow = smoothstep(0.3, 1.0, texture2D(uClouds, vUv + vec2(uCloudOffset + 0.0015, -0.001)).r);
                vec3 color = day * (0.05 + 1.5 * diffuse) * (1.0 - 0.22 * cloudShadow);

                // Brilho especular só onde a superfície é lisa (oceano).
                vec3 halfway = normalize(uSun + viewDirection);
                float sheen = max(dot(normal, halfway), 0.0);
                float specular = pow(sheen, 160.0) * 0.38 + pow(sheen, 28.0) * 0.07;
                color += vec3(1.0, 0.9, 0.74) * specular * water * diffuse * (1.0 - 0.8 * cloudShadow);

                vec3 night = texture2D(uNight, vUv).rgb;
                vec3 nightColor = pow(night, vec3(1.35)) * vec3(1.45, 1.12, 0.78) * 1.7 + vec3(0.004, 0.008, 0.016);
                color = mix(nightColor, color, dayStrength);

                // Atmosfera vista de lado: azul no dia, alaranjada no crepúsculo.
                float fresnel = 1.0 - abs(dot(viewDirection, geometryNormal));
                vec3 atmosphereColor = mix(uAtmosphereTwilight, uAtmosphereDay, smoothstep(-0.25, 0.75, sunOrientation));
                float atmosphereMix = clamp(smoothstep(-0.15, 1.0, sunOrientation) * pow(fresnel, 2.4), 0.0, 1.0);
                color = mix(color, atmosphereColor * 1.1, atmosphereMix * 0.85);

                color = acesFilm(color * 1.05);
                // Antes das texturas chegarem, quase preto (fica atrás do véu de carregamento).
                color = mix(vec3(0.004, 0.006, 0.009), color, uReady);
                gl_FragColor = vec4(color, 1.0);
                #include <colorspace_fragment>
            }
        `,
    });

    const earth = new THREE.Mesh(new THREE.SphereGeometry(earthRadius, 192, 128), earthMaterial);
    earth.rotation.z = -0.13;
    globe.add(earth);

    // Nuvens: filhas da Terra, para girarem no mesmo eixo inclinado.
    // Forma vem da foto de satélite (canal B); ruído fractal recorta as bordas e dá detalhe de perto;
    // amostras deslocadas na direção do sol criam volume (lado iluminado x lado na sombra).
    const cloudsMaterial = new THREE.ShaderMaterial({
        uniforms: { uClouds: earthUniforms.uClouds, uSun: earthUniforms.uSun, uReady: earthUniforms.uReady },
        vertexShader: sphereTangentVertex.replace(
            "varying vec2 vUv;",
            "varying vec2 vUv;\n        varying vec3 vObject;",
        ).replace("vUv = uv;", "vUv = uv;\n            vObject = position;"),
        fragmentShader: /* glsl */ `
            uniform sampler2D uClouds;
            uniform vec3 uSun;
            uniform float uReady;
            varying vec2 vUv;
            varying vec3 vObject;
            varying vec3 vNormalW;
            varying vec3 vTangentW;
            varying vec3 vBitangentW;
            varying vec3 vPositionW;
            float hash(vec3 p) {
                p = fract(p * 0.3183099 + 0.1);
                p *= 17.0;
                return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
            }
            float noise(vec3 x) {
                vec3 i = floor(x);
                vec3 f = fract(x);
                f = f * f * (3.0 - 2.0 * f);
                return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x),
                               mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
                           mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
                               mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
            }
            float fbm(vec3 p) {
                float value = 0.0;
                float amplitude = 0.5;
                for (int octave = 0; octave < 4; octave++) {
                    value += amplitude * noise(p);
                    p *= 2.17;
                    amplitude *= 0.5;
                }
                return value;
            }
            float cloudAt(vec2 uv) {
                return texture2D(uClouds, uv).r;
            }
            void main() {
                vec3 normal = normalize(vNormalW);
                vec3 viewDirection = normalize(cameraPosition - vPositionW);
                float sunOrientation = dot(normal, uSun);

                // Densidade: foto + bordas recortadas por ruído (mais fino de perto).
                float base = cloudAt(vUv);
                float erosion = fbm(vObject * 9.0) * 0.6 + fbm(vObject * 38.0) * 0.4;
                float density = smoothstep(0.1, 0.72, base + (erosion - 0.5) * 0.22 * (1.0 - base));

                // Volume: compara com a densidade alguns texels na direção do sol.
                vec2 toSun = vec2(dot(uSun, vTangentW), dot(uSun, vBitangentW));
                vec2 sunStep = toSun * vec2(1.0 / 4096.0, 1.0 / 2048.0) * 5.0;
                float towardSun = cloudAt(vUv + sunStep);
                float awayFromSun = cloudAt(vUv - sunStep);
                float relief = clamp((awayFromSun - towardSun) * 2.4, -0.5, 0.5);
                float thickness = smoothstep(0.35, 1.0, base);
                float shade = clamp(0.86 + relief * 0.55 - thickness * 0.08 + erosion * 0.12, 0.45, 1.08);

                // Luz do dia, que alcança as nuvens um pouco além do terminador (estão mais altas).
                float light = smoothstep(-0.2, 0.5, sunOrientation);
                vec3 dayColor = vec3(1.0, 0.995, 0.985) * shade;
                // Crepúsculo: nuvens tingidas de laranja/rosa na linha do dia.
                float dusk = exp(-pow((sunOrientation - 0.02) / 0.12, 2.0));
                dayColor = mix(dayColor, vec3(1.0, 0.62, 0.42) * shade, dusk * 0.65);
                vec3 color = mix(vec3(0.012, 0.016, 0.026), dayColor, light);

                float rim = 1.0 - abs(dot(viewDirection, normal));
                float alpha = density * mix(0.22, 1.0, light) * (1.0 - 0.5 * pow(rim, 3.0)) * uReady;
                gl_FragColor = vec4(color, alpha);
                #include <colorspace_fragment>
            }
        `,
        transparent: true,
        depthWrite: false,
    });
    const clouds = new THREE.Mesh(new THREE.SphereGeometry(earthRadius * 1.006, 160, 108), cloudsMaterial);
    earth.add(clouds);

    // Halo atmosférico em volta do disco.
    const atmosphereMaterial = new THREE.ShaderMaterial({
        uniforms: {
            uSun: earthUniforms.uSun,
            uAtmosphereDay: earthUniforms.uAtmosphereDay,
            uAtmosphereTwilight: earthUniforms.uAtmosphereTwilight,
            uOpacity: { value: 1 },
            uReady: earthUniforms.uReady,
        },
        vertexShader: sphereTangentVertex,
        fragmentShader: /* glsl */ `
            uniform vec3 uSun;
            uniform vec3 uAtmosphereDay;
            uniform vec3 uAtmosphereTwilight;
            uniform float uOpacity;
            uniform float uReady;
            varying vec3 vNormalW;
            varying vec3 vPositionW;
            void main() {
                vec3 normal = normalize(vNormalW);
                vec3 viewDirection = normalize(cameraPosition - vPositionW);
                float sunOrientation = dot(normal, uSun);
                float fresnel = 1.0 - abs(dot(viewDirection, normal));
                float alpha = pow(clamp((1.0 - fresnel) / 0.27, 0.0, 1.0), 3.0);
                // O halo só acende junto com a Terra (antes disso era um disco azul no escuro).
                alpha *= smoothstep(-0.3, 0.9, sunOrientation) * uOpacity * uReady;
                vec3 color = mix(uAtmosphereTwilight, uAtmosphereDay, smoothstep(-0.25, 0.75, sunOrientation));
                gl_FragColor = vec4(color * 1.25, alpha);
                #include <colorspace_fragment>
            }
        `,
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
    });
    const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(earthRadius * 1.045, 128, 96), atmosphereMaterial);
    globe.add(atmosphere);

    /* ------------------------------------------------------------------
     * Céu: milhares de estrelas com brilho e cor reais (classes espectrais),
     * cintilação nas mais fortes e mais estrelas ao longo da faixa da galáxia.
     * Fica parado durante o mergulho.
     * ------------------------------------------------------------------ */
    const sky = new THREE.Group();
    // A faixa da galáxia passa pelos dois cantos de cima (a parte do céu que o globo não cobre).
    const bandA = new THREE.Vector3(-0.62, 0.34, -1).normalize();
    const bandB = new THREE.Vector3(0.6, 0.16, -1).normalize();
    const bandNormal = new THREE.Vector3().crossVectors(bandA, bandB).normalize();
    sky.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), bandNormal);
    scene.add(sky);

    const skyRandom = (() => {
        let seed = 20260;
        return () => {
            seed = (seed * 16807) % 2147483647;
            return (seed - 1) / 2147483646;
        };
    })();
    const gaussian = () => {
        const u = Math.max(skyRandom(), 1e-6);
        return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * skyRandom());
    };
    // Cores aproximadas das classes O/B (azuladas) até K/M (alaranjadas), com as brancas mais comuns.
    const skyStarPalette = [
        [0.62, 0.72, 1.0, 0.07],
        [0.78, 0.85, 1.0, 0.16],
        [0.94, 0.96, 1.0, 0.32],
        [1.0, 0.97, 0.9, 0.22],
        [1.0, 0.88, 0.72, 0.15],
        [1.0, 0.76, 0.56, 0.08],
    ];
    const skyPickStarColor = () => {
        let r = skyRandom();
        for (const [red, green, blue, weight] of skyStarPalette) {
            if ((r -= weight) <= 0) return [red, green, blue];
        }
        return [1, 1, 1];
    };

    const SKY_RADIUS = 60;
    const STAR_COUNT = 24000;
    const skyStarPositions = new Float32Array(STAR_COUNT * 3);
    const skyStarColors = new Float32Array(STAR_COUNT * 3);
    const skyStarSizes = new Float32Array(STAR_COUNT);
    const skyStarPhases = new Float32Array(STAR_COUNT);
    for (let index = 0; index < STAR_COUNT; index++) {
        // 40% das estrelas se concentram na faixa da galáxia (equador do grupo `sky`).
        const inBand = skyRandom() < 0.4;
        const longitude = skyRandom() * Math.PI * 2;
        const latitude = inBand
            ? gaussian() * 0.12
            : Math.asin(skyRandom() * 2 - 1);
        skyStarPositions[index * 3] = Math.cos(latitude) * Math.cos(longitude) * SKY_RADIUS;
        skyStarPositions[index * 3 + 1] = Math.sin(latitude) * SKY_RADIUS;
        skyStarPositions[index * 3 + 2] = Math.cos(latitude) * Math.sin(longitude) * SKY_RADIUS;
        // Distribuição de magnitudes: muitas fracas, poucas fortes.
        const magnitude = Math.pow(skyRandom(), 11);
        skyStarSizes[index] = 0.6 + magnitude * 5.4 + skyRandom() * 0.5;
        const [red, green, blue] = skyPickStarColor();
        skyStarColors.set([red, green, blue], index * 3);
        skyStarPhases[index] = skyRandom() * Math.PI * 2;
    }
    const skyStarGeometry = new THREE.BufferGeometry();
    skyStarGeometry.setAttribute("position", new THREE.BufferAttribute(skyStarPositions, 3));
    skyStarGeometry.setAttribute("color", new THREE.BufferAttribute(skyStarColors, 3));
    skyStarGeometry.setAttribute("size", new THREE.BufferAttribute(skyStarSizes, 1));
    skyStarGeometry.setAttribute("phase", new THREE.BufferAttribute(skyStarPhases, 1));

    const skyUniforms = {
        uTime: { value: 0 },
        uPixelRatio: { value: renderer.getPixelRatio() },
        uFade: { value: 1 },
    };
    const skyStarMaterial = new THREE.ShaderMaterial({
        uniforms: skyUniforms,
        vertexShader: /* glsl */ `
            attribute float size;
            attribute float phase;
            uniform float uTime;
            uniform float uPixelRatio;
            varying vec3 vColor;
            varying float vBrightness;
            varying float vSize;
            void main() {
                vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
                gl_Position = projectionMatrix * viewPosition;
                // Cintilação: só as estrelas mais fortes, devagar e de leve.
                float strength = smoothstep(1.6, 4.5, size);
                float twinkle = 1.0 + strength * 0.22 * sin(uTime * (0.8 + fract(phase) * 1.7) + phase * 7.0);
                vBrightness = clamp(0.32 + size * 0.2, 0.0, 1.3) * twinkle;
                vColor = color;
                vSize = size;
                gl_PointSize = max(2.6, size * 2.6) * uPixelRatio;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform float uFade;
            varying vec3 vColor;
            varying float vBrightness;
            varying float vSize;
            void main() {
                vec2 p = gl_PointCoord - 0.5;
                float r = length(p) * 2.0;
                // Núcleo nítido + halo suave.
                float core = exp(-r * r * 14.0);
                float halo = exp(-r * r * 5.0) * 0.22;
                // Raios de difração discretos só nas mais brilhantes.
                float spikes = 0.0;
                if (vSize > 3.6) {
                    float cross = max(exp(-abs(p.x) * 70.0) * exp(-abs(p.y) * 5.0), exp(-abs(p.y) * 70.0) * exp(-abs(p.x) * 5.0));
                    spikes = cross * smoothstep(3.6, 5.5, vSize) * 0.55;
                }
                float alpha = (core + halo + spikes) * vBrightness * uFade;
                if (alpha < 0.004) discard;
                gl_FragColor = vec4(mix(vColor, vec3(1.0), core * 0.55), alpha);
                #include <colorspace_fragment>
            }
        `,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
    });
    const skyStars = new THREE.Points(skyStarGeometry, skyStarMaterial);
    skyStars.renderOrder = -2;
    sky.add(skyStars);


    document.body.classList.toggle("webgl-sky", !flatWallpaper);
    sky.visible = !flatWallpaper;
    const applySkyScene = updateWallpaperScene;
    updateWallpaperScene = (flat) => {
        sky.visible = !flat;
        document.body.classList.toggle("webgl-sky", !flat);
        applySkyScene(flat);
    };

    const textureLoader = new THREE.TextureLoader();
    const loadTexture = (url, srgb) =>
        new Promise((resolve, reject) => {
            textureLoader.load(
                url,
                (texture) => {
                    if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
                    texture.anisotropy = maxAnisotropy;
                    resolve(texture);
                },
                undefined,
                reject,
            );
        });

    Promise.all([
        loadTexture("/img/earth_day_4096.jpg", true),
        loadTexture("/img/earth_night_4096.jpg", true),
        loadTexture("/img/earth_bump_roughness_clouds_4096.jpg", false),
        loadTexture("/img/earth_clouds_4096.jpg", false),
    ])
        .then(([day, night, detail, cloudMap]) => {
            earthUniforms.uDay.value = day;
            earthUniforms.uNight.value = night;
            earthUniforms.uDetail.value = detail;
            earthUniforms.uClouds.value = cloudMap;
            const start = performance.now();
            revealLanding();
            const fadeIn = () => {
                const progress = Math.min((performance.now() - start) / 900, 1);
                earthUniforms.uReady.value = progress * progress * (3 - 2 * progress);
                renderWallpaper();
                if (progress < 1) requestAnimationFrame(fadeIn);
            };
            fadeIn();
        })
        .catch((error) => {
            console.warn("Não foi possível carregar as texturas da Terra.", error);
            revealLanding();
        });

    // A Terra Plana monta o disco a partir da textura antiga; só baixa quando esse modo é usado.
    let polarRequested = false;
    const ensurePolarTexture = () => {
        if (polarRequested) return;
        polarRequested = true;
        textureLoader.load("https://threejs.org/examples/textures/planets/earth_atmos_2048.jpg", (texture) =>
            applyPolarEarthTexture(texture.image),
        );
    };
    const applyWallpaperScene = updateWallpaperScene;
    updateWallpaperScene = (flat) => {
        if (flat) ensurePolarTexture();
        applyWallpaperScene(flat);
    };
    if (flatWallpaper) ensurePolarTexture();

    const updateEarthShaders = () => {
        // Deslocamento da camada de nuvens em u (girar +a em y desloca a textura em -a/2π).
        earthUniforms.uCloudOffset.value = -clouds.rotation.y / (Math.PI * 2);
        // Ao mergulhar, a câmera entra no halo: ele some antes disso.
        const distance = camera.position.distanceTo(globe.getWorldPosition(new THREE.Vector3()));
        atmosphereMaterial.uniforms.uOpacity.value = THREE.MathUtils.smoothstep(distance, earthRadius * 1.1, earthRadius * 1.6);
    };

    const resize = () => {
        const width = host.clientWidth;
        const height = host.clientHeight;
        if (!width || !height) return;
        camera.aspect = width / height;
        camera.fov = camera.aspect < 0.8 ? 64 : 34;
        camera.updateProjectionMatrix();
        renderer.setSize(width, height);
    };
    const resizeObserver = new ResizeObserver(resize);
    resize();
    resizeObserver.observe(host);
    window.addEventListener("resize", resize);
    window.addEventListener("beforeunload", () => resizeObserver.disconnect(), { once: true });

    const updateCelestials = (time) => {
        const solarAngle = time * 0.18;
        const lunarAngle = -time * 0.105 + 1.3;
        sun.position.set(
            Math.cos(solarAngle) * 1.65,
            0.62 + Math.sin(solarAngle * 0.5) * 0.14,
            Math.sin(solarAngle) * 1.65,
        );
        moon.position.set(
            Math.cos(lunarAngle) * 2.2,
            0.76 + Math.sin(lunarAngle * 0.5) * 0.12,
            Math.sin(lunarAngle) * 2.2,
        );
        sunLight.position.copy(sun.position);
        moon.rotation.y = time * 0.025;
        flatWorld.updateMatrixWorld(true);
        const sunOnSurface = flatSurface.worldToLocal(flatWorld.localToWorld(sun.position.clone()));
        const moonOnSurface = flatSurface.worldToLocal(flatWorld.localToWorld(moon.position.clone()));
        surfaceLighting.sun.set(sunOnSurface.x, sunOnSurface.z);
        surfaceLighting.moon.set(moonOnSurface.x, moonOnSurface.z);
    };
    const clock = new THREE.Clock();
    let diving = false;
    updateCelestials(0);
    renderWallpaper = () => renderer.render(scene, camera);

    /** Desenha um quadro (o laço normal e, no mergulho, logo depois de mover a câmera). */
    const renderFrame = () => {
        updateEarthShaders();
        skyUniforms.uTime.value = clock.getElapsedTime();
        if (!reducedMotion) sky.rotation.y += 0.000025;
        renderer.render(scene, camera);
    };
    const animate = () => {
        // No mergulho quem desenha é o GSAP, no mesmo passo em que move a câmera: dois laços
        // separados deixavam alguns quadros com a câmera do quadro anterior (tranco irregular).
        if (diving) {
            requestAnimationFrame(animate);
            return;
        }
        const time = clock.getElapsedTime();
        if (!reducedMotion) {
            if (flatWallpaper) {
                flatSurface.rotation.y += 0.00008;
                domeStars.rotation.y += 0.000015;
                updateCelestials(time);
                camera.position.set(Math.sin(time * 0.08) * 0.12, 2.4, 6.8);
                camera.lookAt(0, 0, 0);
            } else if (!diving) {
                globe.rotation.y += 0.00035;
                clouds.rotation.y += 0.0002;
            }
        }
        if (!document.body.classList.contains("flight-covers-globe")) {
            renderFrame();
        }
        if (!reducedMotion) requestAnimationFrame(animate);
    };
    animate();

    /* ------------------------------------------------------------------
     * Mergulho até o Brasil: o globo gira, a câmera desce pela normal da
     * superfície, atravessa uma camada de nuvens e um véu cobre a tela
     * antes de abrir o globo da plataforma (/globo/).
     * ------------------------------------------------------------------ */
    const BRAZIL = { lat: -12.5, lon: -52.5 };
    // Colchão de nuvem que a câmera atravessa no fim do mergulho (alturas acima do chão).
    const DECK_TOP = 0.17;
    const DECK_BOTTOM = 0.025;
    const DECK_SHEETS = 9;
    const HOVER_HEIGHT = 2.1; // bem acima da camada de nuvens (até ~0,6), que aparece sobre o território

    const latLonToLocal = (lat, lon, radius) => {
        // Mesmo mapeamento UV da SphereGeometry do three.js (textura equiretangular).
        const phi = THREE.MathUtils.degToRad(lon + 180);
        const theta = THREE.MathUtils.degToRad(90 - lat);
        return new THREE.Vector3(
            -Math.cos(phi) * Math.sin(theta) * radius,
            Math.cos(theta) * radius,
            Math.sin(phi) * Math.sin(theta) * radius,
        );
    };
    const brazilLocal = latLonToLocal(BRAZIL.lat, BRAZIL.lon, earthRadius);

    // Ponto do Brasil no espaço do globo (a Terra é filha fixa dele), calculado uma vez: girar o
    // globo vira só uma conta, sem atualizar a árvore de objetos (era caro a cada quadro).
    let brazilInGlobe = null;
    const surfaceMatrix = new THREE.Matrix4();
    const surfaceQuat = new THREE.Quaternion();
    const surfaceEuler = new THREE.Euler();
    const surfaceAt = (rotationY) => {
        if (!brazilInGlobe) {
            globe.updateMatrixWorld(true);
            brazilInGlobe = globe.worldToLocal(earth.localToWorld(brazilLocal.clone()));
        }
        surfaceEuler.set(globe.rotation.x, rotationY, globe.rotation.z, globe.rotation.order);
        surfaceMatrix.compose(globe.position, surfaceQuat.setFromEuler(surfaceEuler), globe.scale);
        const point = brazilInGlobe.clone().applyMatrix4(surfaceMatrix);
        return { point, normal: point.clone().sub(globe.position).normalize() };
    };

    // Rotação do globo que deixa o Brasil de frente para a câmera.
    const facingRotation = () => {
        const toCamera = camera.position.clone().sub(globe.getWorldPosition(new THREE.Vector3())).normalize();
        let best = 0;
        let bestDot = -Infinity;
        for (let step = 0; step < 360; step++) {
            const angle = (step / 360) * Math.PI * 2;
            const dot = surfaceAt(angle).normal.dot(toCamera);
            if (dot > bestDot) {
                bestDot = dot;
                best = angle;
            }
        }
        const current = globe.rotation.y;
        const twoPi = Math.PI * 2;
        let delta = ((best - current) % twoPi + twoPi) % twoPi;
        if (delta < 0.9) delta += twoPi; // sempre um giro perceptível, no sentido da rotação
        if (delta > twoPi * 0.92) delta -= twoPi;
        return current + delta;
    };

    /* Campos de nuvens do mergulho: três camadas em alturas diferentes, geradas no shader com
     * ruído fractal distorcido (formas irregulares que se desfazem nas bordas), iluminadas pelo
     * sol e com a sombra da camada baixa projetada no chão. A câmera atravessa as três.
     * Cada camada é calculada uma vez numa textura (o ruído é caro); por quadro só se lê a textura. */
    const cloudFieldShader = /* glsl */ `
        uniform float uCoverage;
        uniform float uScale;
        uniform vec2 uSeed;
        uniform vec2 uSun;
        uniform float uWisp;
        varying vec2 vUv;
        float hash(vec2 p) {
            p = fract(p * vec2(123.34, 456.21));
            p += dot(p, p + 45.32);
            return fract(p.x * p.y);
        }
        float noise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                       mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        float fbm(vec2 p) {
            float value = 0.0;
            float amplitude = 0.5;
            mat2 rotate = mat2(0.8, 0.6, -0.6, 0.8);
            for (int octave = 0; octave < 6; octave++) {
                value += amplitude * noise(p);
                p = rotate * p * 2.02 + 3.7;
                amplitude *= 0.5;
            }
            return value;
        }
        float field(vec2 p) {
            vec2 warp = vec2(fbm(p + 1.3), fbm(p + vec2(5.2, 8.1)));
            return fbm(p + (1.05 + uWisp * 0.6) * warp);
        }
        void main() {
            vec2 p = vUv * uScale + uSeed;
            float d = field(p);
            float density = smoothstep(uCoverage, uCoverage + 0.22 + uWisp * 0.1, d);
            // Bordas do campo somem de forma irregular (sem quadrado nem círculo visível).
            float r = length(vUv - 0.5) * 2.0;
            float fade = 1.0 - smoothstep(0.45, 0.98, r + (fbm(vUv * 6.0 + uSeed) - 0.5) * 0.35);
            float alpha = density * fade;
            // Volume: encosta voltada ao sol mais clara, lado oposto e miolo espesso mais cinza.
            float towardSun = field(p + uSun * 0.06);
            float lit = clamp(0.78 + (d - towardSun) * 4.2, 0.0, 1.0);
            float thick = smoothstep(uCoverage + 0.1, uCoverage + 0.45, d);
            vec3 shadowTone = vec3(0.6, 0.65, 0.72);
            vec3 color = mix(shadowTone, vec3(1.0, 0.995, 0.98), lit) * (1.0 - thick * 0.12);
            gl_FragColor = vec4(color, alpha);
        }
    `;

    const bakeScene = new THREE.Scene();
    const bakeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const bakeQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    bakeScene.add(bakeQuad);
    // Texturas já geradas (o mergulho reaproveita as que a página gerou parada).
    const fieldCache = new Map();
    const fieldKey = (options, sunLocal) =>
        [options.seed, options.scale, options.coverage, options.wisp || 0, options.res || 1024, sunLocal.x.toFixed(3), sunLocal.y.toFixed(3)].join("|");
    const bakeCloudField = (options, sunLocal) => {
        const key = fieldKey(options, sunLocal);
        if (fieldCache.has(key)) return fieldCache.get(key);
        const target = new THREE.WebGLRenderTarget(options.res || 1024, options.res || 1024, { depthBuffer: false });
        target.texture.generateMipmaps = false;
        bakeQuad.material = new THREE.ShaderMaterial({
            uniforms: {
                uCoverage: { value: options.coverage },
                uScale: { value: options.scale },
                uSeed: { value: new THREE.Vector2(options.seed, options.seed * 0.7) },
                uSun: { value: sunLocal },
                uWisp: { value: options.wisp || 0 },
            },
            vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
            fragmentShader: cloudFieldShader,
            depthTest: false,
            depthWrite: false,
        });
        const previous = renderer.getRenderTarget();
        renderer.setRenderTarget(target);
        renderer.render(bakeScene, bakeCamera);
        renderer.setRenderTarget(previous);
        bakeQuad.material.dispose();
        fieldCache.set(key, target.texture);
        return target.texture;
    };

    /** Direção do sol no plano da superfície (as texturas são iluminadas por ela). */
    const sunLocalFor = (normal) => {
        const sunOffset = new THREE.Vector3(-0.35, 0.3, 0);
        const towardSun = sunOffset.clone().addScaledVector(normal, -sunOffset.dot(normal)).normalize();
        const orientation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
        const axisX = new THREE.Vector3(1, 0, 0).applyQuaternion(orientation);
        const axisY = new THREE.Vector3(0, 1, 0).applyQuaternion(orientation);
        return new THREE.Vector2(towardSun.dot(axisX), towardSun.dot(axisY)).normalize();
    };

    /** Camadas do banco de nuvens (só dados; buildCloudBank cria as malhas). */
    const cloudBankSpecs = () => {
        const specs = [];
        // Camada baixa (cúmulos densos) + a sombra dela no chão, deslocada para longe do sol.
        const low = { height: 0.07, size: 2.8, scale: 13, coverage: 0.54, seed: 3.1 };
        specs.push(low, { ...low, height: 0.008, shadow: true });
        // Camada média, mais esparsa; e a alta, fina e esgarçada.
        specs.push({ height: 0.2, size: 3.2, scale: 7, coverage: 0.6, seed: 11.7, strength: 0.85 });
        specs.push({ height: 0.42, size: 3.8, scale: 4, coverage: 0.62, seed: 27.3, wisp: 0.4, strength: 0.55 });
        // Colchão de nuvem logo acima do chão: folhas finas empilhadas, cada vez mais fechadas para
        // baixo. No fim do mergulho a câmera atravessa todas, e cada uma soma um pouco de branco.
        for (let index = 0; index < DECK_SHEETS; index++) {
            const f = index / (DECK_SHEETS - 1); // 0 = a de baixo
            const height = DECK_BOTTOM + (DECK_TOP - DECK_BOTTOM) * f;
            specs.push({
                height,
                // Tamanho proporcional à altura: de perto cada folha ainda mostra os gomos da nuvem
                // (uma folha grande vista de perto vira só um borrão).
                size: 0.1 + height * 2.6,
                scale: 4.5 + f * 2.5,
                coverage: 0.5 - (1 - f) * 0.12,
                seed: 41.3 + index * 7.7,
                strength: 0.5 + (1 - f) * 0.3,
                wisp: 0.25,
                res: 512,
                deck: true,
            });
        }
        return specs;
    };

    const buildCloudBank = (point, normal) => {
        const bank = new THREE.Group();
        const tangent = new THREE.Vector3(0, 1, 0).cross(normal).normalize();
        const orientation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
        // Direção "contra o sol" no plano da superfície (o sol do mergulho vem de cima, à esquerda).
        const sunLocal = sunLocalFor(normal);

        const layers = [];
        const addLayer = (options) => {
            const uniforms = {
                uMap: { value: options.map || bakeCloudField(options, sunLocal) },
                uOpacity: { value: 0 },
                uShift: { value: options.shift || new THREE.Vector2() },
                uShadow: { value: options.shadow ? 1 : 0 },
            };
            const mesh = new THREE.Mesh(
                new THREE.PlaneGeometry(options.size, options.size),
                new THREE.ShaderMaterial({
                    uniforms,
                    vertexShader: /* glsl */ `
                        varying vec2 vUv;
                        void main() {
                            vUv = uv;
                            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                        }
                    `,
                    fragmentShader: /* glsl */ `
                        uniform sampler2D uMap;
                        uniform float uOpacity;
                        uniform vec2 uShift;
                        uniform float uShadow;
                        varying vec2 vUv;
                        void main() {
                            vec4 cloud = texture2D(uMap, vUv + uShift);
                            float alpha = cloud.a * uOpacity;
                            if (alpha < 0.003) discard;
                            if (uShadow > 0.5) {
                                gl_FragColor = vec4(0.0, 0.0, 0.0, alpha * 0.38);
                                return;
                            }
                            gl_FragColor = vec4(cloud.rgb, alpha);
                            #include <colorspace_fragment>
                        }
                    `,
                    transparent: true,
                    depthWrite: false,
                    side: THREE.DoubleSide,
                }),
            );
            mesh.quaternion.copy(orientation);
            mesh.position.copy(point).addScaledVector(normal, options.height);
            // De baixo para cima (a câmera está acima: as mais distantes primeiro).
            mesh.renderOrder = options.height * 100;
            bank.add(mesh);
            layers.push({ mesh, uniforms, strength: options.strength ?? 1, deck: Boolean(options.deck) });
            return uniforms.uMap.value;
        };

        for (const spec of cloudBankSpecs()) {
            if (spec.shadow) {
                // A sombra usa a textura da camada baixa, deslocada para longe do sol.
                const shift = sunLocal.clone().multiplyScalar((0.07 * 0.6) / spec.size);
                addLayer({ ...spec, map: bakeCloudField(spec, sunLocal), shift });
            } else {
                addLayer(spec);
            }
        }

        scene.add(bank);
        // `opacity`: camadas vistas de cima; `deck`: o colchão, que só aparece na descida final.
        const update = (opacity, deck) => {
            layers.forEach((layer) => {
                layer.uniforms.uOpacity.value = (layer.deck ? deck : opacity) * layer.strength;
                // Camada invisível não é desenhada (no fim, várias cobrem a tela inteira).
                layer.mesh.visible = layer.uniforms.uOpacity.value > 0.002;
            });
        };
        return { bank, update, tangent, point: point.clone() };
    };

    /*
     * Prepara o banco de nuvens com a página parada: gera as texturas uma por vez (cada uma num
     * momento ocioso, para o globo não engasgar), monta as malhas escondidas e compila os shaders.
     * O clique só liga o banco pronto.
     */
    let preparedBank = null;
    const idle = () =>
        new Promise((resolve) => {
            if ("requestIdleCallback" in window) window.requestIdleCallback(() => resolve(), { timeout: 500 });
            else window.setTimeout(resolve, 50);
        });
    const prepareCloudBank = async () => {
        await idle();
        const final = surfaceAt(facingRotation());
        const sunLocal = sunLocalFor(final.normal);
        for (const spec of cloudBankSpecs()) {
            if (diving) return;
            bakeCloudField(spec, sunLocal);
            await idle();
        }
        if (diving) return;
        const prepared = buildCloudBank(final.point, final.normal);
        // O compile só passa pelos objetos visíveis: liga tudo, compila (não desenha) e esconde.
        prepared.update(1, 1);
        renderer.compile(scene, camera);
        prepared.update(0, 0);
        prepared.bank.visible = false;
        preparedBank = prepared;
    };

    // Nuvens em tela cheia (DOM): no fim do mergulho fecham a tela vindo das bordas; o globo
    // (/globo/) começa com a mesma tela coberta e as faz explodir para fora.
    const veil = document.querySelector("#dive-veil");
    // Nuvens de foto (cloud-burst.js) por cima do mergulho: desligadas; a transição usa só as
    // nuvens do planeta (o colchão do buildCloudBank). Ligue para o modo híbrido.
    const PHOTO_CLOUDS = false;
    // As fotos das nuvens baixam com a página parada, para o clique não esperar por elas.
    let cloudImages = null;
    const preloadClouds = () => {
        cloudImages ??= loadCloudImages();
        return cloudImages;
    };
    if (PHOTO_CLOUDS) {
        if ("requestIdleCallback" in window) window.requestIdleCallback(preloadClouds, { timeout: 3000 });
        else window.setTimeout(preloadClouds, 1500);
    }

    // Depois que o globo aparece: GSAP e banco de nuvens prontos antes do clique.
    const warmUpDive = () => {
        if (reducedMotion) return;
        loadGsap();
        prepareCloudBank();
    };
    window.setTimeout(() => idle().then(warmUpDive), 2500);

    const loadGsap = async () => {
        try {
            const module = await import("gsap");
            return module.gsap || module.default;
        } catch (error) {
            console.warn("GSAP indisponível; transição simplificada.", error);
            return null;
        }
    };

    window.ambianceDive = async (href) => {
        if (diving) return;
        const gsap = reducedMotion ? null : await loadGsap();
        if (!gsap) {
            document.body.classList.add("leaving-landing");
            window.setTimeout(() => window.location.assign(href), reducedMotion ? 0 : 360);
            return;
        }
        diving = true;
        // Em máquinas lentas o GSAP "segura" o tempo para suavizar quadros atrasados; aqui a
        // transição deve durar o mesmo em qualquer máquina (pula quadros em vez de arrastar).
        gsap.ticker.lagSmoothing(0);
        if (flatWallpaper) setWallpaper(false);
        document.body.classList.add("diving");
        const veilCanvas = veil?.querySelector("canvas");
        const burst = PHOTO_CLOUDS && veilCanvas ? createCloudBurst(veilCanvas, await preloadClouds()) : null;
        let closing = Promise.resolve();

        const startRotation = globe.rotation.y;
        const endRotation = facingRotation();
        const final = surfaceAt(endRotation);
        const startCamera = camera.position.clone();
        const startFov = camera.fov;
        const startDistance = final.point.distanceTo(startCamera);
        // Banco preparado com a página parada (se for o mesmo ponto); senão, monta agora.
        const reuse = preparedBank && preparedBank.point.distanceTo(final.point) < 1e-3;
        const { bank, update: updateCloudBank } = reuse ? preparedBank : buildCloudBank(final.point, final.normal);
        bank.visible = true;
        // Menos pixels no mergulho: no fim várias camadas transparentes cobrem a tela inteira.
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
        const lookTarget = new THREE.Vector3();
        const state = { spin: 0, approach: 0, plunge: 0, pass: 0, clouds: 0, deck: 0, roll: 0 };
        const startNear = camera.near;

        const apply = () => {
            globe.rotation.y = THREE.MathUtils.lerp(startRotation, endRotation, state.spin);
            clouds.rotation.y += 0.0004;
            const { point, normal } = surfaceAt(globe.rotation.y);
            // Distância até a superfície: aproxima, depois mergulha atravessando as nuvens.
            const hover = THREE.MathUtils.lerp(startDistance, HOVER_HEIGHT, state.approach);
            // Mergulha até o topo do colchão de nuvem e o atravessa em ritmo constante (`pass`).
            const toDeck = THREE.MathUtils.lerp(hover, DECK_TOP, state.plunge);
            const distance = THREE.MathUtils.lerp(toDeck, -0.01, state.pass);
            const onNormal = point.clone().addScaledVector(normal, distance);
            camera.position.lerpVectors(startCamera, onNormal, Math.min(1, state.approach * 1.15));
            lookTarget.lerpVectors(new THREE.Vector3(0, 0, 0), point, Math.min(1, state.approach * 1.4));
            camera.up.set(0, 1, 0).applyAxisAngle(normal, state.roll);
            camera.lookAt(lookTarget);
            camera.fov = startFov + state.plunge * 26;
            // Perto das folhas de nuvem o plano de corte padrão as cortaria antes da câmera chegar.
            camera.near = THREE.MathUtils.lerp(startNear, 0.004, state.plunge);
            camera.updateProjectionMatrix();
            // Dentro da nuvem a tela vai ficando branca; fecha de vez ao sair por baixo do colchão.
            if (veil && !burst) {
                const inside = THREE.MathUtils.clamp((DECK_TOP - distance) / (DECK_TOP - DECK_BOTTOM), 0, 1);
                veil.style.opacity = String(THREE.MathUtils.smootherstep(inside, 0.35, 1));
            }
            // O sol gira junto até o Brasil, para a chegada ser de dia (sem a linha do crepúsculo no território).
            const sunTarget = normal.clone().add(new THREE.Vector3(-0.35, 0.3, 0)).normalize();
            SUN_DIRECTION.copy(SUN_BASE).lerp(sunTarget, THREE.MathUtils.smootherstep(state.spin, 0, 1)).normalize();

            // A camada de nuvens acompanha o giro final (fica presa à superfície).
            bank.position.copy(point).sub(final.point);
            updateCloudBank(state.clouds, state.deck);
            renderFrame();
        };

        await new Promise((resolve) => {
            const timeline = gsap.timeline({ onUpdate: apply, onComplete: resolve });
            // Direto ao ponto: o planeta gira até o Brasil enquanto a câmera já desce, e a descida
            // emenda no mergulho sem frear (aproximação e mergulho aceleram e terminam juntos, então
            // a velocidade só cresce); as nuvens fecham a tela ao atravessar a camada.
            timeline
                .to(state, { spin: 1, duration: 1.2, ease: "power2.inOut" }, 0)
                .to(state, { approach: 1, duration: 1.95, ease: "power2.in" }, 0.15)
                .to(state, { clouds: 1, duration: 0.6, ease: "sine.out" }, 0.9)
                .to(state, { roll: 0.3, duration: 1.3, ease: "sine.inOut" }, 0.8)
                .to(state, { plunge: 1, duration: 0.85, ease: "power2.in" }, 1.25)
                // O colchão de nuvem aparece embaixo durante a descida final, e a câmera o
                // atravessa: a tela fica branca dentro da nuvem.
                .to(state, { deck: 1, duration: 0.6, ease: "sine.out" }, 1.4)
                .to(state, { pass: 1, duration: 0.75, ease: "none" }, 2.1)
                // Modo híbrido (PHOTO_CLOUDS): as nuvens de foto fecham a tela no fim do mergulho.
                .call(() => {
                    if (burst) closing = burst.play("close", 950);
                }, null, 1.85);
        });
        await closing;
        try {
            // O globo (/globo/) lê esta marca e abre as mesmas nuvens que cobrem a tela agora.
            window.sessionStorage.setItem("ambiance:arrival", String(Date.now()));
        } catch {
            /* sem sessionStorage: o globo abre sem a revelação das nuvens */
        }
        window.location.assign(href);
    };

    // Ao voltar com o botão "Voltar" do navegador (bfcache), a página reaparece no estado inicial.
    window.addEventListener("pageshow", (event) => {
        if (event.persisted) window.location.reload();
    });
}
