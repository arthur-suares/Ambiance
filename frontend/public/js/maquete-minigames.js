import * as THREE from "three";
import gsap from "gsap";

const GAME_META = {
    floresta: {
        title: "Reflorestamento Relâmpago",
        badge: "Guardião da Mata",
        goal: 6,
        objective: "Clique ou passe pelos 6 anéis verdes para plantar novas árvores",
        accent: "#4de094",
    },
    desmatamento: {
        title: "Brigada de Satélite",
        badge: "Brigadista Territorial",
        goal: 5,
        objective: "Clique ou chegue perto dos 5 focos para apagar o incêndio",
        accent: "#ff7a3d",
    },
    pecuaria: {
        title: "Pasto Rotacionado",
        badge: "Pecuária Inteligente",
        goal: 4,
        objective: "Clique nos 4 bovinos soltos para guiá-los ao piquete sustentável",
        accent: "#b7dc68",
    },
    emissoes: {
        title: "Captura de Carbono",
        badge: "Carbono Neutro",
        goal: 7,
        objective: "Clique nas 7 nuvens âmbar de CO₂ para neutralizá-las",
        accent: "#f4c152",
    },
    exportacao: {
        title: "Carga Rastreável",
        badge: "Exportação Transparente",
        goal: 4,
        objective: "Embarque apenas os 4 blocos verdes rastreados (evite os vermelhos!)",
        accent: "#66d2e8",
    },
    hub: {
        title: "Sincronizar Satélites",
        badge: "Mestre do Hub",
        goal: 5,
        objective: "Clique nos 5 cristais orbitais na ordem para conectar ao Hub",
        accent: "#d7ed9f",
    },
};

export function createMinigameManager({
    islandGroup,
    camera,
    canvas,
    reducedMotion,
    hudEl,
    getTerrainHeight,
    spawnTreeSapling,
    spawnCowModel,
    onBadgeEarned,
    onCelebrate,
    onShipSail,
    onStop,
}) {
    const mgGroup = new THREE.Group();
    const plantedGroup = new THREE.Group();
    islandGroup.add(mgGroup, plantedGroup);

    const badges = new Set();
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    let activeId = null;
    let score = 0;
    let goal = 0;
    let won = false;
    let feedbackMsg = "";
    let clickables = [];
    let updaters = [];
    let activeStepIdx = 0;

    const groundAt = (x, z) => (typeof getTerrainHeight === "function" ? getTerrainHeight(x, z) : 1.5);

    const clearGroup = () => {
        while (mgGroup.children.length > 0) {
            const child = mgGroup.children[0];
            mgGroup.remove(child);
            child.traverse?.((node) => {
                node.geometry?.dispose?.();
                if (Array.isArray(node.material)) {
                    node.material.forEach((m) => m.dispose?.());
                } else {
                    node.material?.dispose?.();
                }
            });
        }
        clickables = [];
        updaters = [];
    };

    const spawnBurst = (pos, colorHex, count = 18, targetVec = null) => {
        const group = new THREE.Group();
        mgGroup.add(group);
        const geo = new THREE.OctahedronGeometry(0.18, 0);
        const mat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 1 });
        for (let i = 0; i < count; i += 1) {
            const p = new THREE.Mesh(geo, mat);
            p.position.copy(pos);
            group.add(p);
            const tx = targetVec
                ? targetVec.x + (Math.random() - 0.5) * 2.0
                : pos.x + (Math.random() - 0.5) * 3.8;
            const ty = targetVec
                ? targetVec.y + Math.random() * 1.4
                : pos.y + 1.0 + Math.random() * 2.4;
            const tz = targetVec
                ? targetVec.z + (Math.random() - 0.5) * 2.0
                : pos.z + (Math.random() - 0.5) * 3.8;
            gsap.to(p.position, {
                x: tx,
                y: ty,
                z: tz,
                duration: reducedMotion ? 0.05 : 0.85 + Math.random() * 0.25,
                ease: targetVec ? "power2.in" : "power2.out",
            });
            gsap.to(p.scale, {
                x: 0.01,
                y: 0.01,
                z: 0.01,
                duration: reducedMotion ? 0.05 : 0.9,
                ease: "power1.in",
                onComplete: () => {
                    if (i === 0) mgGroup.remove(group);
                },
            });
        }
    };

    const spawnPermanentSapling = (x, y, z) => {
        if (typeof spawnTreeSapling === "function" && spawnTreeSapling(plantedGroup, x, y, z)) {
            return;
        }
        const tree = new THREE.Group();
        tree.position.set(x, y, z);
        const trunk = new THREE.Mesh(
            new THREE.CylinderGeometry(0.09, 0.14, 0.9, 6),
            new THREE.MeshStandardMaterial({ color: 0x4b382a, roughness: 0.9 }),
        );
        trunk.position.y = 0.45;
        const crown = new THREE.Mesh(
            new THREE.DodecahedronGeometry(0.68, 0),
            new THREE.MeshStandardMaterial({ color: 0x3bd47f, roughness: 0.72, flatShading: true }),
        );
        crown.position.y = 1.15;
        crown.castShadow = true;
        tree.add(trunk, crown);
        tree.scale.setScalar(0.01);
        plantedGroup.add(tree);
        gsap.to(tree.scale, { x: 1, y: 1, z: 1, duration: reducedMotion ? 0.05 : 0.7, ease: "elastic.out(1, 0.5)" });
    };

    const renderHud = () => {
        if (!hudEl) return;
        if (!activeId) {
            hudEl.hidden = true;
            hudEl.innerHTML = "";
            hudEl.classList.remove("is-won");
            return;
        }
        const meta = GAME_META[activeId];
        hudEl.hidden = false;
        hudEl.classList.toggle("is-won", won);
        const objText = won
            ? `Selo desbloqueado: ${meta.badge}!`
            : feedbackMsg || meta.objective;
        hudEl.innerHTML = `
            <div class="mq-mg-info">
                <span class="mq-mg-title">${won ? "🏆 Missão concluída!" : `🎮 ${meta.title}`}</span>
                <span class="mq-mg-obj">${objText}</span>
            </div>
            <span class="mq-mg-score">${score}/${goal}</span>
            <button type="button" class="mq-mg-exit" data-mg-exit>${won ? "Concluir" : "✕ Sair"}</button>
        `;
    };

    const advanceScore = (delta = 1) => {
        if (won) return;
        score = Math.min(goal, score + delta);
        feedbackMsg = "";
        if (score >= goal) {
            won = true;
            const meta = GAME_META[activeId];
            badges.add(activeId);
            onBadgeEarned?.({ id: activeId, badge: meta.badge, count: badges.size, total: Object.keys(GAME_META).length });
            onCelebrate?.(activeId);
            if (activeId === "exportacao") onShipSail?.();
        }
        renderHud();
    };

    // -------------------------------------------------------------------------
    // Builders Aligned to Spaced 92x92 Biomes (3-4 km Separation)
    // -------------------------------------------------------------------------
    const setupFloresta = () => {
        const spots = [
            [-18.5, -16.5],
            [-21.0, -14.0],
            [-27.5, -15.5],
            [-29.5, -23.0],
            [-23.5, -28.0],
            [-18.0, -24.5],
        ];
        spots.forEach(([x, z], idx) => {
            const y = groundAt(x, z);
            const ring = new THREE.Mesh(
                new THREE.RingGeometry(0.68, 1.05, 24),
                new THREE.MeshBasicMaterial({ color: 0x4de094, side: THREE.DoubleSide, transparent: true, opacity: 0.92 }),
            );
            ring.rotation.x = -Math.PI / 2;
            ring.position.set(x, y + 0.1, z);

            const hitOrb = new THREE.Mesh(
                new THREE.SphereGeometry(1.3, 10, 10),
                new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
            );
            hitOrb.position.set(x, y + 0.7, z);
            hitOrb.userData = {
                mgDone: false,
                onHit: () => {
                    if (hitOrb.userData.mgDone) return;
                    hitOrb.userData.mgDone = true;
                    mgGroup.remove(ring, hitOrb);
                    spawnPermanentSapling(x, y, z);
                    spawnBurst(new THREE.Vector3(x, y + 0.8, z), 0x6ef7a9, 16);
                    advanceScore(1);
                },
            };
            mgGroup.add(ring, hitOrb);
            clickables.push(hitOrb);
            updaters.push((t) => {
                if (hitOrb.userData.mgDone) return;
                ring.scale.setScalar(0.9 + Math.sin(t * 3.8 + idx) * 0.14);
            });
        });
    };

    const setupDesmatamento = () => {
        const spots = [
            [-29.5, 16.0],
            [-25.5, 21.0],
            [-21.5, 16.8],
            [-28.5, 21.8],
            [-24.0, 13.5],
        ];
        spots.forEach(([x, z], idx) => {
            const y = groundAt(x, z);
            const flame = new THREE.Mesh(
                new THREE.ConeGeometry(0.6, 1.6, 7),
                new THREE.MeshStandardMaterial({
                    color: 0xff6f2b,
                    emissive: 0xff4500,
                    emissiveIntensity: 1.85,
                    roughness: 0.3,
                }),
            );
            flame.position.set(x, y + 0.8, z);

            const halo = new THREE.Mesh(
                new THREE.RingGeometry(0.75, 1.1, 22),
                new THREE.MeshBasicMaterial({ color: 0xff9a44, side: THREE.DoubleSide, transparent: true, opacity: 0.8 }),
            );
            halo.rotation.x = -Math.PI / 2;
            halo.position.set(x, y + 0.08, z);

            const hit = new THREE.Mesh(
                new THREE.SphereGeometry(1.4, 8, 8),
                new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
            );
            hit.position.set(x, y + 0.8, z);
            hit.userData = {
                mgDone: false,
                onHit: () => {
                    if (hit.userData.mgDone) return;
                    hit.userData.mgDone = true;
                    mgGroup.remove(flame, halo, hit);
                    spawnBurst(new THREE.Vector3(x, y + 0.8, z), 0x8ae8ff, 18);
                    advanceScore(1);
                },
            };
            mgGroup.add(flame, halo, hit);
            clickables.push(hit);
            updaters.push((t) => {
                if (hit.userData.mgDone) return;
                flame.scale.y = 0.85 + Math.abs(Math.sin(t * 7 + idx)) * 0.45;
                flame.rotation.y = t * 2 + idx;
                halo.scale.setScalar(0.95 + Math.sin(t * 5 + idx) * 0.16);
            });
        });
    };

    const setupPecuaria = () => {
        const px = 8.0;
        const pz = 27.0;
        const py = groundAt(px, pz);
        const paddock = new THREE.Mesh(
            new THREE.RingGeometry(2.8, 3.25, 42),
            new THREE.MeshBasicMaterial({ color: 0xb7dc68, side: THREE.DoubleSide, transparent: true, opacity: 0.86 }),
        );
        paddock.rotation.x = -Math.PI / 2;
        paddock.position.set(px, py + 0.1, pz);
        mgGroup.add(paddock);

        const cowStarts = [
            [2.0, 31.5],
            [12.5, 32.0],
            [12.8, 22.8],
            [2.5, 22.5],
        ];
        cowStarts.forEach(([cx, cz], idx) => {
            const cy = groundAt(cx, cz);
            const cow = new THREE.Group();
            cow.position.set(cx, cy, cz);
            const cowVisual = typeof spawnCowModel === "function" ? spawnCowModel(cow) : null;
            if (!cowVisual) {
                const body = new THREE.Mesh(
                    new THREE.BoxGeometry(0.95, 0.55, 0.48),
                    new THREE.MeshStandardMaterial({ color: 0xf7f2df, emissive: 0x3b4d1b, emissiveIntensity: 0.38 }),
                );
                body.position.y = 0.4;
                cow.add(body);
            }
            const beacon = new THREE.Mesh(
                new THREE.SphereGeometry(0.22, 10, 10),
                new THREE.MeshBasicMaterial({ color: 0xd7ed9f }),
            );
            beacon.position.y = 1.6;
            const hit = new THREE.Mesh(
                new THREE.SphereGeometry(1.4, 8, 8),
                new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
            );
            hit.position.y = 0.7;
            cow.add(beacon, hit);

            const targetAngle = (idx / 4) * Math.PI * 2;
            const dx = px + Math.cos(targetAngle) * 1.65;
            const dz = pz + Math.sin(targetAngle) * 1.65;
            const dy = groundAt(dx, dz);
            cow.lookAt(dx, dy, dz);

            hit.userData = {
                mgDone: false,
                onHit: () => {
                    if (hit.userData.mgDone) return;
                    hit.userData.mgDone = true;
                    beacon.visible = false;
                    gsap.to(cow.position, {
                        x: dx,
                        y: dy,
                        z: dz,
                        duration: reducedMotion ? 0.1 : 0.95,
                        ease: "power2.out",
                    });
                    spawnBurst(new THREE.Vector3(dx, dy + 0.8, dz), 0xb7dc68, 16);
                    advanceScore(1);
                },
            };
            mgGroup.add(cow);
            clickables.push(hit);
            updaters.push((t) => {
                if (hit.userData.mgDone) return;
                beacon.position.y = 1.6 + Math.sin(t * 4.5 + idx) * 0.18;
            });
        });
    };

    const setupEmissoes = () => {
        const forestTarget = new THREE.Vector3(-24.0, 5.2, -22.0);
        for (let i = 0; i < 7; i += 1) {
            const ang = (i / 7) * Math.PI * 2;
            const r = 1.4 + (i % 3) * 1.05;
            const bx = 24.0 + Math.cos(ang) * r;
            const bz = -22.0 + Math.sin(ang) * r;
            const baseY = groundAt(bx, bz) + 1.8 + (i % 4) * 0.75;

            const orb = new THREE.Mesh(
                new THREE.SphereGeometry(0.56, 14, 14),
                new THREE.MeshStandardMaterial({
                    color: 0xf4c152,
                    emissive: 0xd98c1c,
                    emissiveIntensity: 0.95,
                    transparent: true,
                    opacity: 0.92,
                }),
            );
            orb.position.set(bx, baseY, bz);
            orb.userData = {
                mgDone: false,
                onHit: () => {
                    if (orb.userData.mgDone) return;
                    orb.userData.mgDone = true;
                    const origin = orb.position.clone();
                    mgGroup.remove(orb);
                    spawnBurst(origin, 0x57f09f, 18, forestTarget);
                    advanceScore(1);
                },
            };
            mgGroup.add(orb);
            clickables.push(orb);
            updaters.push((t) => {
                if (orb.userData.mgDone) return;
                orb.position.y = baseY + Math.sin(t * 2.2 + i * 0.9) * 0.45;
                orb.position.x = bx + Math.cos(t * 1.3 + i) * 0.22;
            });
        }
    };

    const setupExportacao = () => {
        const defs = [
            { x: 32.0, z: 8.6, safe: true },
            { x: 33.8, z: 8.8, safe: false },
            { x: 35.6, z: 8.4, safe: true },
            { x: 36.8, z: 6.4, safe: true },
            { x: 32.2, z: 3.4, safe: false },
            { x: 36.4, z: 3.6, safe: true },
        ];
        defs.forEach((d, idx) => {
            const py = groundAt(d.x, d.z) + 0.55;
            const col = d.safe ? 0x45e0b8 : 0xff5a52;
            const crate = new THREE.Mesh(
                new THREE.BoxGeometry(0.95, 0.85, 0.9),
                new THREE.MeshStandardMaterial({
                    color: col,
                    emissive: col,
                    emissiveIntensity: 0.62,
                    roughness: 0.35,
                }),
            );
            crate.position.set(d.x, py, d.z);
            crate.castShadow = true;

            crate.userData = {
                mgDone: false,
                onHit: () => {
                    if (crate.userData.mgDone) return;
                    if (!d.safe) {
                        feedbackMsg = "⚠️ Carga sem rastreabilidade! Escolha apenas os blocos verdes.";
                        renderHud();
                        gsap.fromTo(
                            crate.position,
                            { x: d.x - 0.25 },
                            { x: d.x + 0.25, duration: 0.07, repeat: 5, yoyo: true, ease: "sine.inOut" },
                        );
                        return;
                    }
                    crate.userData.mgDone = true;
                    gsap.to(crate.position, {
                        x: 52.0,
                        y: 3.2,
                        z: 6.0,
                        duration: reducedMotion ? 0.1 : 0.85,
                        ease: "power2.inOut",
                        onComplete: () => mgGroup.remove(crate),
                    });
                    gsap.to(crate.scale, { x: 0.2, y: 0.2, z: 0.2, duration: 0.85 });
                    spawnBurst(crate.position.clone(), 0x66d2e8, 16);
                    advanceScore(1);
                },
            };
            mgGroup.add(crate);
            clickables.push(crate);
            updaters.push((t) => {
                if (crate.userData.mgDone) return;
                crate.position.y = py + Math.sin(t * 3 + idx) * 0.1;
            });
        });
    };

    const setupHub = () => {
        const relays = [];
        const hubPos = new THREE.Vector3(0, 5.2, 0);
        for (let i = 0; i < 5; i += 1) {
            const ang = (i / 5) * Math.PI * 2 - 0.3;
            const rx = Math.cos(ang) * 8.2;
            const rz = Math.sin(ang) * 8.2;
            const crystal = new THREE.Mesh(
                new THREE.OctahedronGeometry(0.68, 0),
                new THREE.MeshStandardMaterial({
                    color: 0x3b4e43,
                    emissive: 0xd7ed9f,
                    emissiveIntensity: i === 0 ? 1.65 : 0.14,
                    roughness: 0.25,
                }),
            );
            crystal.position.set(rx, groundAt(rx, rz) + 2.2, rz);
            crystal.userData = {
                idx: i,
                onHit: () => {
                    if (crystal.userData.idx !== activeStepIdx || won) return;
                    crystal.material.color.setHex(0xd7ed9f);
                    crystal.material.emissiveIntensity = 0.85;
                    spawnBurst(crystal.position.clone(), 0xd7ed9f, 20, hubPos);
                    activeStepIdx += 1;
                    if (relays[activeStepIdx]) {
                        relays[activeStepIdx].material.emissiveIntensity = 1.65;
                    }
                    advanceScore(1);
                },
            };
            mgGroup.add(crystal);
            clickables.push(crystal);
            relays.push(crystal);
            updaters.push((t) => {
                crystal.rotation.y = t * 1.4 + i;
                const active = crystal.userData.idx === activeStepIdx && !won;
                crystal.scale.setScalar(active ? 1.28 + Math.sin(t * 6) * 0.14 : 0.9);
            });
        }
    };

    const start = (id) => {
        const meta = GAME_META[id];
        if (!meta) return;
        clearGroup();
        activeId = id;
        score = 0;
        goal = meta.goal;
        won = false;
        feedbackMsg = "";
        activeStepIdx = 0;

        if (id === "floresta") setupFloresta();
        else if (id === "desmatamento") setupDesmatamento();
        else if (id === "pecuaria") setupPecuaria();
        else if (id === "emissoes") setupEmissoes();
        else if (id === "exportacao") setupExportacao();
        else if (id === "hub") setupHub();

        renderHud();
    };

    const stop = () => {
        clearGroup();
        activeId = null;
        won = false;
        renderHud();
        onStop?.();
    };

    const handleCanvasClick = (clientX, clientY) => {
        if (!activeId || !clickables.length) return false;
        const rect = canvas.getBoundingClientRect();
        ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObjects(clickables, false);
        if (!hits.length) return false;
        const obj = hits[0].object;
        if (typeof obj.userData?.onHit === "function") {
            obj.userData.onHit();
            return true;
        }
        return false;
    };

    const checkProximityTrigger = (explorerPos) => {
        if (!activeId || won || !clickables.length) return;
        const tmp = new THREE.Vector3();
        for (const obj of clickables) {
            if (obj.userData?.mgDone) continue;
            obj.getWorldPosition(tmp);
            const dist = Math.hypot(tmp.x - explorerPos.x, tmp.z - explorerPos.z);
            if (dist < 2.2 && typeof obj.userData?.onHit === "function") {
                obj.userData.onHit();
                break;
            }
        }
    };

    const update = (t) => {
        if (!activeId) return;
        for (let i = 0; i < updaters.length; i += 1) {
            updaters[i](t);
        }
    };

    hudEl?.addEventListener("click", (e) => {
        if (e.target instanceof Element && e.target.closest("[data-mg-exit]")) {
            stop();
        }
    });

    return {
        start,
        stop,
        update,
        handleCanvasClick,
        checkProximityTrigger,
        isActive: () => Boolean(activeId),
        getActiveId: () => activeId,
        getBadgeCount: () => badges.size,
        hasBadge: (id) => badges.has(id),
    };
}
