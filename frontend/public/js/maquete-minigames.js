import { fireSites, cisterns, evidence, stations } from "./regions.js";
import { addFlame } from "./field.js";
import * as THREE from "three";
import gsap from "gsap";

const GAME_META = {
    floresta: {
        title: "Corredor ecológico",
        badge: "Guardião da Mata",
        goal: 6,
        objective: "Alterne as espécies e plante cada muda no solo indicado.",
        accent: "#4de094",
    },
    desmatamento: {
        title: "Patrulha da clareira",
        badge: "Brigadista Territorial",
        goal: 7,
        objective: "Apague cinco focos e registre duas pilhas de toras. Procure água nas cisternas azuis.",
        accent: "#ff7a3d",
    },
    pecuaria: {
        title: "Pasto Rotacionado",
        badge: "Pecuária Inteligente",
        goal: 5,
        objective: "Abra a porteira e guie o rebanho ao piquete em descanso.",
        accent: "#b7dc68",
    },
    emissoes: {
        title: "Reduzir Emissões",
        badge: "Ação Climática",
        goal: 4,
        objective: "Identifique cada fonte e aplique a medida que reduz suas emissões.",
        accent: "#f4c152",
    },
    exportacao: {
        title: "Carga Rastreável",
        badge: "Exportação Transparente",
        goal: 6,
        objective: "Inspecione os documentos e decida o destino de cada carga.",
        accent: "#66d2e8",
    },
    hub: {
        title: "Sincronizar Satélites",
        badge: "Mestre do Hub",
        goal: 5,
        objective: "Memorize a sequência dos sinais e depois reproduza a ordem.",
        accent: "#d7ed9f",
    },
};

export function createMinigameManager({
    islandGroup,
    door,
    playerPosition,
    onAction,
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
    const plantedSpots = new Set();
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    let activeId = null;
    let score = 0;
    let goal = 0;
    let won = false;
    let feedbackMsg = "";
    let clickables = [];
    let updaters = [];
    let tool = "";
    let water = 0;
    let lead = null;
    let gateTarget = null;
    let selectedCrate = null;
    let shipped = 0;
    let reading = null;
    let relayOrder = [];
    let previewTime = 0;
    let previewIndex = -1;
    const proximity = new THREE.Vector3();

    const dispose = (object) => {
        object.traverse((node) => {
            gsap.killTweensOf(node.position);
            gsap.killTweensOf(node.scale);
            if (!node.isMesh) return;
            node.geometry.dispose();
            const materials = Array.isArray(node.material) ? node.material : [node.material];
            materials.forEach((material) => material.dispose());
        });
        object.removeFromParent();
    };

    const groundAt = (x, z) => (typeof getTerrainHeight === "function" ? getTerrainHeight(x, z) : 1.5);

    const clearGroup = () => {
        for (const child of [...mgGroup.children]) dispose(child);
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
                    if (i === 0 && group.parent) dispose(group);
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

    const toolsForGame = {
        floresta: [["pioneira", "Pioneira"], ["diversidade", "Diversidade"]],
        desmatamento: [],
        pecuaria: [],
        emissoes: [["energia", "Eletrificar frota"], ["manejo", "Ajustar dieta"], ["solo", "Proteger vegetação"]],
        exportacao: [["embarcar", "Embarcar"], ["reter", "Reter"]],
        hub: [["sinal", "Rever sinal"]],
    };

    const renderHud = () => {
        if (!hudEl) return;
        hudEl.hidden = !activeId;
        hudEl.classList.toggle("is-won", won);
        if (!activeId) {
            hudEl.replaceChildren();
            return;
        }
        const meta = GAME_META[activeId];
        const focused = hudEl.contains(document.activeElement) ? document.activeElement.dataset.mgAction : null;
        const status = {
            floresta: "E para sondar · Escolha a muda e use E para plantar",
            desmatamento: `Água ${water}/3 · Azul para encher · Dourado para registrar`,
            pecuaria: score===4 ? "Feche a porteira por fora" : lead ? "Com a corda · atravesse o portão e siga até o círculo" : door.open ? "Porteira aberta · aproxime-se de uma vaca e pressione E" : "Mire na porteira e clique ou pressione E",
            emissoes: "Leia os três sensores com E e volte ao laboratório",
            exportacao: selectedCrate?.manifest || "Selecione uma caixa para ler o manifesto",
            hub: previewTime > 0 ? "Observe os pulsos" : `Sinal ${Math.min(score + 1, goal)} de ${goal}`,
        }[activeId];
        const actions = toolsForGame[activeId].map(([key, label]) =>
            `<button type="button" data-mg-action="${key}" aria-pressed="${tool === key}" >${label}</button>`,
        ).join("");
        hudEl.style.setProperty("--mg-accent", meta.accent);
        hudEl.innerHTML = `
            <div class="mq-mg-info">
                <span class="mq-mg-title">${won ? "Missão concluída" : meta.title}</span>
                <span class="mq-mg-obj" role="status">${won ? `Selo conquistado · ${meta.badge}` : feedbackMsg || meta.objective}</span>
            </div>
            <span class="mq-mg-score" aria-label="Progresso">${score}/${goal}</span>
            <button type="button" class="mq-mg-exit" data-mg-exit>${won ? "Concluir" : "Sair"}</button>
            <progress class="mq-mg-progress" value="${score}" max="${goal}" aria-label="Objetivos concluídos"></progress>
            ${won ? "" : `<div class="mq-mg-controls"><span>${status}</span><div>${actions}</div></div>`}
        `;
        if (focused) hudEl.querySelector(`[data-mg-action="${focused}"]`)?.focus({ preventScroll: true });
    };

    const feedback = (message) => {
        if (feedbackMsg === message) return;
        feedbackMsg = message;
        renderHud();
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

    function waypoint(x,z,label,color,interact) {
        const hit = new THREE.Mesh(new THREE.SphereGeometry(1.12,8,6),
            new THREE.MeshBasicMaterial({visible:false}));
        hit.position.set(x,groundAt(x,z)+1,z);
        const indicator = new THREE.Mesh(new THREE.ConeGeometry(.21,.4,5),new THREE.MeshBasicMaterial({color}));
        indicator.rotation.z=Math.PI;
        hit.add(indicator);
        hit.userData={label,color,onHit:()=>interact(hit)};
        mgGroup.add(hit);
        clickables.push(hit);
        updaters.push(t=>{
            indicator.position.y=1.9+.12*Math.sin(3*t+x);
            hit.visible=!hit.userData.mgDone;
        });
        return hit;
    }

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
            const species = idx < 3 ? "pioneira" : "diversidade";
            const color = species === "pioneira" ? 0xf4c152 : 0x4de094;
            const ring = new THREE.Mesh(
                new THREE.RingGeometry(0.68, 1.05, 24),
                new THREE.MeshBasicMaterial({ color:0xfff4cd, side: THREE.DoubleSide, transparent: true, opacity: 0.92 }),
            );
            ring.rotation.x = -Math.PI / 2;
            ring.position.set(x, y + 0.1, z);

            const hitOrb = new THREE.Mesh(
                new THREE.SphereGeometry(1.3, 10, 10),
                new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
            );
            hitOrb.position.set(x, y + 0.7, z);
            hitOrb.userData = {
                mgDone: false, label:"Área de plantio",
                onHit: () => {
                    if (hitOrb.userData.mgDone) return;
                    if (!hitOrb.userData.sampled) {
                        hitOrb.userData.sampled=true;
                        onAction("emissoes");
                        ring.material.color.setHex(color);
                        return feedback(species==="pioneira" ? "Solo exposto. Plante uma pioneira para criar sombra." : "Já existe sombra. Plante para ampliar a diversidade.");
                    }
                    if (tool !== species) {
                        feedback(species === "pioneira" ? "Solo aberto: escolha uma espécie pioneira." : "Enriqueça a mata com a muda de diversidade.");
                        return;
                    }
                    onAction("floresta");
                    hitOrb.userData.mgDone = true;
                    ring.visible = false;
                    hitOrb.visible = false;
                    if (!plantedSpots.has(idx)) {
                        plantedSpots.add(idx);
                        spawnPermanentSapling(x, y, z);
                    }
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
        for (const [x,z] of cisterns) waypoint(x,z,"Cisterna",0x59ceff,()=>{
            water=3;
            onAction("desmatamento");
            feedbackMsg="Tanque cheio. Siga para o próximo foco.";
            renderHud();
        });
        for (const [x,z] of evidence) waypoint(x,z,"Registrar toras",0xffda75,hit=>{
            onAction("exportacao");
            hit.userData.mgDone=true;
            spawnBurst(hit.position,0xffda75,9);
            advanceScore();
            if(!won) feedback("Registro de corte salvo. Continue a vistoria.");
        });
        fireSites.forEach(([x,z], idx) => {
            const y = groundAt(x, z);
            let intensity = idx % 2 === 0 ? 1 : 2;
            const { fire: flame, update: animateFire } = addFlame(mgGroup,new THREE.Vector3(x,y,z));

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
                mgDone: false, label:"Combater foco", color:0xff673a,
                onHit: () => {
                    if (hit.userData.mgDone) return;
                    if (water === 0) {
                        feedback("Tanque vazio. Reabasteça para continuar.");
                        return;
                    }
                    onAction("desmatamento");
                    water -= 1;
                    intensity -= 1;
                    if (intensity > 0) {
                        flame.scale.setScalar(0.65);
                        spawnBurst(hit.position, 0x8ae8ff, 8);
                        feedback("O foco diminuiu. Aplique água mais uma vez.");
                        renderHud();
                        return;
                    }
                    hit.userData.mgDone = true;
                    flame.visible = false;
                    halo.visible = false;
                    hit.visible = false;
                    spawnBurst(new THREE.Vector3(x, y + 0.8, z), 0x8ae8ff, 18);
                    advanceScore(1);
                },
            };
            mgGroup.add(flame, halo, hit);
            clickables.push(hit);
            updaters.push((t) => {
                if (hit.userData.mgDone) return;
                flame.scale.y = (0.68 + intensity * 0.22) * (0.9 + Math.abs(Math.sin(t * 7 + idx)) * 0.3);
                animateFire(t + idx);
                halo.scale.setScalar(0.95 + Math.sin(t * 5 + idx) * 0.16);
            });
        });
    };

    const setupPecuaria = () => {
        door.open = false;
        const destination = new THREE.Mesh(
            new THREE.RingGeometry(2.45,2.65,48),
            new THREE.MeshBasicMaterial({ color:0xd3ed87,side:THREE.DoubleSide }),
        );
        destination.rotation.x = -Math.PI / 2;
        destination.position.set(8,groundAt(8,27)+0.15,27);
        mgGroup.add(destination);
        const transparent = () => new THREE.MeshBasicMaterial({ transparent:true, opacity:0, depthWrite:false });
        gateTarget = new THREE.Mesh(new THREE.BoxGeometry(4,1.6,0.45),transparent());
        gateTarget.position.set(8,groundAt(8,22)+0.75,22);
        gateTarget.userData.label="Porteira";
        gateTarget.userData.onHit = () => {
            if (score===4) {
                if (playerPosition().z>=21.5) return feedback("Saia do piquete antes de fechar a porteira.");
                door.open=false;
                gateTarget.userData.mgDone=true;
                onAction("hands");
                return advanceScore();
            }
            door.open = true;
            gateTarget.userData.mgDone = true;
            onAction();
            feedback("Aproxime-se de uma vaca para prender a corda.");
        };
        mgGroup.add(gateTarget);
        clickables.push(gateTarget);
        const ropePoints = new Float32Array(13 * 3);
        const geometry = new THREE.BufferGeometry();
        const attribute = new THREE.BufferAttribute(ropePoints,3);
        geometry.setAttribute("position",attribute);
        const rope = new THREE.Line(geometry,new THREE.LineBasicMaterial({color:0xffdb8c}));
        rope.visible = false;
        rope.frustumCulled = false;
        mgGroup.add(rope);
        const targets = [[5.2,26],[10,26],[5.2,29],[9,29]];
        for (const [idx,x] of [4.3,7.1,10.2,13.1].entries()) {
            const cow = new THREE.Group();
            cow.position.set(x,groundAt(x,20.2),20.2);
            const mixer = spawnCowModel(cow);
            const hit = new THREE.Mesh(new THREE.SphereGeometry(1.02,10,8),transparent());
            hit.position.y = 0.78;
            const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(.17),new THREE.MeshBasicMaterial({color:0xffda75}));
            beacon.position.y = 1.8;
            cow.add(beacon,hit);
            mgGroup.add(cow);
            clickables.push(hit);
            let entered = false;
            let delivered = false;
            hit.userData.label="Conduzir vaca";
            hit.userData.onHit = () => {
                if (!door.open) return feedback("Abra a porteira no centro da cerca.");
                if (lead && lead !== cow) return feedback("Conduza primeiro o animal que está na corda.");
                lead = cow;
                onAction("pecuaria");
                beacon.visible = false;
                rope.visible = true;
                feedback("Passe pela abertura e caminhe até o círculo no pasto.");
            };
            updaters.push((t,dt) => {
                if (delivered) return;
                beacon.position.y = 1.8 + 0.12*Math.sin(t*3+idx);
                if (lead !== cow) return;
                const player = playerPosition();
                const p = cow.position;
                const inPasture = player.z > 22 && player.x > 3 && player.x < 14;
                const approaching = inPasture && !entered;
                const tx = approaching ? 8 : THREE.MathUtils.clamp(player.x,3.8,13.3);
                const tz = approaching ? (Math.abs(p.x-8)>0.45 ? 20.6 : 23.1) :
                    entered ? THREE.MathUtils.clamp(player.z,23,33) : Math.min(20.8,player.z);
                const distance = Math.hypot(tx-p.x,tz-p.z);
                const step = Math.min(3.7*dt,Math.max(0,distance-(approaching ? 0 : 1.25)));
                if (step > 0) {
                    cow.rotation.y = Math.atan2(tx-p.x,tz-p.z);
                    p.x += (tx-p.x)*step/distance;
                    p.z += (tz-p.z)*step/distance;
                    p.y = groundAt(p.x,p.z);
                    mixer?.update(dt);
                }
                if (p.z >= 22.7) entered = true;
                for (let j=0;j<=12;j++) {
                    const f=j/12;
                    attribute.setXYZ(j,THREE.MathUtils.lerp(player.x,p.x,f),
                        THREE.MathUtils.lerp(player.y+1,p.y+1.07,f)-0.36*Math.sin(f*Math.PI),
                        THREE.MathUtils.lerp(player.z,p.z,f));
                }
                attribute.needsUpdate = true;
                if (entered && Math.hypot(p.x-8,p.z-27) < 2.6) {
                    delivered = true;
                    lead = null;
                    hit.userData.mgDone = true;
                    rope.visible = false;
                    const [x,z] = targets[idx];
                    gsap.to(p,{x,z,y:groundAt(x,z),duration:reducedMotion ? 0 : 0.9});
                    spawnBurst(p.clone(),0xc5f477,10);
                    advanceScore();
                    if (score===4) {
                        gateTarget.userData.mgDone=false;
                        feedback("Rebanho reunido. Volte para fora do piquete e feche a porteira com E.");
                    }
                }
            });
        }
    };

    const setupEmissoes = () => {
        for(const [x,z,key,label,color] of stations) {
            waypoint(x,z,label,color,hit=>{
                onAction("emissoes");
                reading={key,label,hit,color};
                feedback(label+" · Escolha uma intervenção.");
            });
        }
    };

    function applyMeasure(action) {
        if(!reading) return feedback(score===3?"Volte ao laboratório.":"Aproxime-se de um sensor e faça a leitura com E.");
        const {key,label,hit,color}=reading;
        if(action!==key) return feedback(label+" · Essa medida não atua na fonte observada.");
        hit.userData.mgDone=true;
        reading=null;
        spawnBurst(hit.position,color,12);
        advanceScore();
        if(score===3){
            feedback("Retorne à antena do laboratório para transmitir o relatório.");
            waypoint(24,-22,"Enviar relatório",0x96ffdb,target=>{
                target.userData.mgDone=true;
                onAction("exportacao");
                advanceScore();
            });
        } else feedback("Medida registrada. Localize o próximo sensor.");
    }

    const setupExportacao = () => {
        const definitions = [
            [31,5,"A","GO-74","GO-74"], [33,5,"B","MT-18","MT-81"],
            [35,5,"C","PA-32","PA-32"], [31,7.4,"D","TO-21","TO-21"],
            [33,7.4,"E","MG-09","ausente"], [35,7.4,"F","MS-62","MS-62"],
        ];
        for (const [x,z,id,seal,record] of definitions) {
            const safe=seal===record;
            const manifest="Lote "+id+" · Lacre "+seal+" · Guia "+record;
            const material = new THREE.MeshStandardMaterial({ color: 0xd0a46d, roughness: 0.83 });
            const crate = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1, 1.12), material);
            crate.position.set(x, groundAt(x, z) + 0.56, z);
            crate.castShadow = true;
            crate.userData.label="Lote "+id;
            const wood=new THREE.MeshStandardMaterial({color:0x945d39});
            const metal=new THREE.MeshStandardMaterial({color:0x3c5555});
            function trim(mat,x,y,z,w,h,d) {
                const part=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);
                part.position.set(x,y,z);
                crate.add(part);
            }
            for (const side of [-1,1]) {
                trim(wood,0,side*.445,0,1.22,.12,1.16);
                trim(metal,0,0,side*.37,1.24,1.04,.062);
                trim(wood,side*.575,0,0,.06,.095,1.13);
                trim(new THREE.MeshStandardMaterial({color:0xffefcd}),side*.61,.14,0,.03,.26,.42);
                for (let i=0;i<6;i++) trim(metal,side*.632,.14,-.14+i*.05,.015,.15,i%2?.018:.029);
            }
            crate.userData.onHit = () => {
                if (selectedCrate) selectedCrate.crate.material.emissive.setHex(0);
                onAction("exportacao");
                selectedCrate = { crate, safe, manifest };
                material.emissive.setHex(0x4daac2);
                material.emissiveIntensity = 0.45;
                feedbackMsg = "Embarque apenas se os códigos coincidirem.";
                renderHud();
            };
            mgGroup.add(crate);
            clickables.push(crate);
        }
    };

    const classifyCrate = (ship) => {
        if (!selectedCrate) {
            feedback("Abra o manifesto de uma caixa primeiro.");
            return;
        }
        const { crate, safe } = selectedCrate;
        if (safe !== ship) {
            feedback("Revise o manifesto. A origem precisa estar comprovada para embarcar.");
            return;
        }
        crate.userData.mgDone = true;
        crate.material.emissive.setHex(0);
        crate.material.color.setHex(ship ? 0x65cfa9 : 0xe19a58);
        selectedCrate = null;
        const destination = ship
            ? {x:46.9-1.4*shipped++,y:2.1,z:6.65}
            : {x:28.5,y:groundAt(28.5,9)+.55,z:9+(score-shipped)*1.4};
        gsap.to(crate.position, { ...destination, duration: reducedMotion ? 0 : 0.85, ease: "power2.inOut" });
        spawnBurst(crate.position.clone(), ship ? 0x66d2e8 : 0xe19a58, 12);
        advanceScore();
    };

    const previewRelays = () => {
        previewTime = 0.001;
        previewIndex = -1;
        score = 0;
        for (const o of clickables) o.userData.mgDone=false;
        feedbackMsg = "Memorize os pulsos brancos no radar e visite os pontos em ordem.";
        renderHud();
    };

    const setupHub = () => {
        relayOrder = [0, 1, 2, 3, 4];
        for (let i = relayOrder.length - 1; i > 0; i -= 1) {
            const swap = Math.floor(Math.random() * (i + 1));
            [relayOrder[i], relayOrder[swap]] = [relayOrder[swap], relayOrder[i]];
        }
        const hub = new THREE.Vector3(0, 5.2, 0);
        for (let i = 0; i < goal; i += 1) {
            const angle = i * Math.PI * 2 / goal - 0.3;
            const x = Math.cos(angle) * 6.7;
            const z = Math.sin(angle) * 6.7;
            const material = new THREE.MeshStandardMaterial({ color: 0x89a587, emissive: 0xd7ed9f, emissiveIntensity: 0.2 });
            const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.67), material);
            crystal.position.set(x, groundAt(x, z) + 1.25, z);
            crystal.userData.label="Sinal";
            crystal.userData.onHit = () => {
                if (previewTime > 0) return;
                if (relayOrder[score] !== i) {
                    feedback("Sinal fora de ordem. Procure o próximo pulso ou reveja a sequência.");
                    return;
                }
                onAction("emissoes");
                crystal.userData.mgDone=true;
                spawnBurst(crystal.position.clone(), 0xd7ed9f, 13, hub);
                advanceScore();
            };
            mgGroup.add(crystal);
            clickables.push(crystal);
            updaters.push((t) => {
                const flashing = relayOrder[previewIndex] === i;
                crystal.userData.active=flashing;
                const connected = relayOrder.indexOf(i) < score;
                material.emissiveIntensity = flashing ? 2.5 : connected ? 0.95 : 0.12;
                crystal.scale.setScalar(flashing ? 1.45 : 1);
                crystal.rotation.y = t * 0.9 + i;
            });
        }
        previewRelays();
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
        tool = "";
        water = 3;
        lead = null;
        gateTarget = null;
        shipped = 0;
        selectedCrate = reading = null;
        previewTime = 0;
        previewIndex = -1;

        if (id === "floresta") setupFloresta();
        else if (id === "desmatamento") setupDesmatamento();
        else if (id === "pecuaria") setupPecuaria();
        else if (id === "emissoes") setupEmissoes();
        else if (id === "exportacao") setupExportacao();
        else if (id === "hub") setupHub();

        renderHud();
    };

    const stop = () => {
        if (activeId === "pecuaria") door.open = false;
        lead = null;
        gateTarget = null;
        clearGroup();
        activeId = null;
        won = false;
        renderHud();
        onStop?.();
    };

    const handleCanvasClick = (clientX, clientY) => {
        if (!activeId || won || !clickables.length) return false;
        const rect = canvas.getBoundingClientRect();
        ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObjects(clickables.filter((target) => !target.userData.mgDone), false);
        if (!hits.length) return false;
        const obj = hits[0].object;
        {
            obj.getWorldPosition(proximity);
            const player = playerPosition();
            if (Math.hypot(proximity.x-player.x,proximity.z-player.z) > 4.2) {
                feedback("Aproxime-se para interagir.");
                return true;
            }
        }
        if (typeof obj.userData?.onHit === "function") {
            obj.userData.onHit();
            return true;
        }
        return false;
    };

    const interactNearby = (explorerPos) => {
        if (!activeId || won) return false;
        let closest = null;
        let range = activeId==="desmatamento" ? 3.3 : 2.2;
        for (const object of clickables) {
            if (object.userData.mgDone) continue;
            object.getWorldPosition(proximity);
            const distance = Math.hypot(proximity.x - explorerPos.x, proximity.z - explorerPos.z);
            if (distance >= range) continue;
            closest = object;
            range = distance;
        }
        if (!closest) return false;
        closest.userData.onHit();
        return true;
    };

    const update = (t, dt) => {
        if (!activeId) return;
        if (previewTime > 0) {
            previewTime += dt;
            const pulseTime = previewTime - 1.25;
            previewIndex = pulseTime >= 0 && pulseTime % 0.9 < 0.64 ? Math.floor(pulseTime / 0.9) : -1;
            if (pulseTime >= relayOrder.length * 0.9) {
                previewTime = 0;
                previewIndex = -1;
                feedback("Sua vez. Selecione os cristais na ordem dos pulsos.");
            }
        }
        for (const updater of updaters) updater(t,dt);
    };

    hudEl?.addEventListener("click", (event) => {
        if (!(event.target instanceof Element)) return;
        if (event.target.closest("[data-mg-exit]")) {
            stop();
            return;
        }
        const action = event.target.closest("[data-mg-action]")?.dataset.mgAction;
        if (!action || won) return;
        if (activeId==="emissoes") return applyMeasure(action);
        if (action === "embarcar" || action === "reter") {
            classifyCrate(action === "embarcar");
            return;
        } else if (action === "sinal") {
            previewRelays();
            return;
        } else {
            tool = action;
            feedbackMsg = "";
        }
        renderHud();
    });

    return {
        start,
        stop,
        update,
        handleCanvasClick,
        interactNearby,
        targets: () => !activeId || won ? [] : lead ? [Object.assign(new THREE.Vector3(8,0,27),{label:"Piquete"})] :
            clickables.filter(o=>!o.userData.mgDone).map(o=>{
            const point=o.getWorldPosition(new THREE.Vector3());
            point.label=o.userData.label?.split(" · ")[0];
            point.active=o.userData.active;
            point.color=point.active ? 0xffffff : o.userData.color;
            return point;
        }),
        isActive: () => Boolean(activeId),
        getActiveId: () => activeId,
        getBadgeCount: () => badges.size,
        hasBadge: (id) => badges.has(id),
    };
}
