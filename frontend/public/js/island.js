import * as THREE from "three";

// A unit is one metre. Build static details in batches by geometry.
export function buildIsland(parent, ground, riverX, shore, random) {
    const obstacles = [];
    const activities = [];
    const batches = new Map();
    const shapes = {
        box: new THREE.BoxGeometry(),
        round: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
        cone: new THREE.ConeGeometry(0.5, 1, 12),
        stone: new THREE.DodecahedronGeometry(0.5),
        leaf: new THREE.OctahedronGeometry(0.5),
    };
    const transform = new THREE.Object3D();
    function part(shape, color, x, y, z, w, h, d, roll = 0, yaw = 0, pitch = 0) {
        transform.position.set(x, y, z);
        transform.rotation.set(pitch, yaw, roll, "YXZ");
        transform.scale.set(w, h, d);
        transform.updateMatrix();
        if (!batches.has(shape)) batches.set(shape, []);
        const batch = batches.get(shape);
        batch.push({ matrix: transform.matrix.clone(), color });
        return batch.length - 1;
    }
    const box = (...args) => part("box", ...args);
    function block(x, z, w, d, height, base = ground(x, z)) {
        obstacles.push({ x, z, halfX: w / 2, halfZ: d / 2, top: base + height });
    }
    let gateOpen = false;
    function clear(x, z, radius = 0.34, lift = 0) {
        if (!gateOpen && Math.abs(z - 22) < 0.1 + radius && Math.abs(x - 8) < 2 + radius) return false;
        return !obstacles.some(o => {
            const dx = Math.max(0, Math.abs(o.x - x) - o.halfX);
            const dz = Math.max(0, Math.abs(o.z - z) - o.halfZ);
            return dx * dx + dz * dz < radius * radius && ground(x, z) + lift < o.top;
        });
    }

    const timber = 0x70442f;
    const ivory = 0xffebbd;
    const slate = 0x344955;
    function barn(x, z, width, depth, wall, siding, roof) {
        const y = ground(x, z);
        const front = z + depth / 2;
        block(x, z, width, depth, wall + width * 0.3);
        box(0x827b6b, x, y - 0.16, z, width + 0.32, 0.78, depth + 0.32);
        box(siding, x, y + wall / 2, z, width, wall, depth);
        for (let i = 0; i <= 16; i++) {
            const px = x - width / 2 + width * i / 16;
            const peak = width * 0.3 * (1 - Math.abs(i - 8) / 8);
            box(i % 2 ? siding : 0xb85939, px, y + (wall + peak) / 2, z, width / 16, wall + peak, depth + 0.07);
        }
        for (const side of [-1, 1]) {
            box(roof, x + side * width / 4, y + wall + width * 0.15, z,
                width * 0.59 + 0.84, 0.23, depth + 1.1, -side * 0.54);
            box(ivory, x + side * width / 2, y + wall / 2, front + 0.08, 0.22, wall, 0.22);
            box(ivory, x + side * 1.6, y + 1.52, front + 0.15, 0.15, 3.04, 0.14);
            box(timber, x + side * 0.79, y + 1.5, front + 0.09, 1.56, 3, 0.1);
            box(ivory, x + side * 0.79, y + 1.5, front + 0.18, 0.13, 3.27, 0.1, side * 0.45);
            for (const face of [-1, 1]) {
                for (const offset of [-0.27, 0, 0.27]) {
                    const px = x + face * (width / 2 + 0.04);
                    box(ivory, px, y + 2.25, z + depth * offset, 0.13, 1.51, 1.55);
                    box(slate, px + face * 0.08, y + 2.25, z + depth * offset, 0.06, 1.26, 1.29);
                }
            }
        }
        box(ivory, x, y + 3.08, front + 0.18, 3.55, 0.17, 0.15);
        box(ivory, x, y + wall, front + 0.15, width + 0.25, 0.17, 0.18);
        box(slate, x, y + wall + 0.93, front + 0.09, 1.3, 1.24, 0.18);
        box(roof, x, y + wall + width * 0.3, z, 0.38, 0.32, depth + 1.14);
    }
    barn(14, 15, 9, 7, 4.25, 0x9b3f2c, slate);
    barn(29, -3, 8, 6, 4, 0x90543d, 0x465e66);

    for (const x of [34.8, 38.1]) {
        const z = -0.4;
        const y = ground(x, z);
        part("round", 0xbac5bd, x, y + 4, z, 3, 8.4, 3);
        part("cone", slate, x, y + 8.92, z, 3.4, 1.5, 3.4);
        for (let j = 0; j < 8; j++) part("round", 0x758689, x, y + 0.8 + j, z, 3.07, 0.08, 3.07);
        block(x, z, 2.8, 2.8, 9);
    }
    const pier = ground(36, 9.8);
    box(slate, 36, pier + 0.38, 9.8, 2, 0.86, 2);
    block(36, 9.8, 2, 2, 8);
    const ochre = 0xe4a03b;
    for (const z of [9.35, 10.25]) {
        box(ochre, 36, pier + 4.45, z, 0.36, 7.8, 0.33);
        box(ochre, 39.7, pier + 7.9, z, 12.8, 0.43, 0.37);
        box(ochre, 39.2, pier + 6.23, z, 7.25, 0.25, 0.22, 0.46);
    }
    box(slate, 34, pier + 7, 9.8, 1.6, 1.4, 1.6);
    box(slate, 45, pier + 6.2, 9.8, 0.065, 3.4, 0.065);
    box(ochre, 45, pier + 4.45, 9.8, 0.52, 0.38, 0.5);

    // Raised beds, individually harvestable ears and pumpkins.
    const plots = [];
    for (let row = 0; row < 6; row++) {
        const corn = row < 3;
        const z = 24 + row * 1.38 + (corn ? 0 : 1.15);
        const plot = { x: -0.5, z, parts: [], corn, ready: true };
        plots.push(plot);
        for (let col = 0; col < 8; col++) {
            const x = -2.8 + col * 0.68;
            const y = ground(x, z);
            box(0x694732, x, y + 0.005, z, 0.69, 0.15, 0.94);
            const h = 1.56 + random() * 0.46;
            if (corn) {
                part("round", 0x699239, x, y + h / 2, z, 0.055, h, 0.055);
                for (let i = 0; i < 6; i++) {
                    const side = i % 2 ? -1 : 1;
                    part("leaf", i % 2 ? 0x92b842 : 0x578738, x + side * 0.16, y + h * (0.25 + i * 0.11), z, 0.15, 0.66, 0.19, -side * 0.74, i * 0.28);
                }
                part("leaf", 0xdcb957, x, y + h, z, 0.1, 0.28, 0.1);
                plot.parts.push(part("stone", 0xffbc38, x + 0.09, y + h * 0.66, z + 0.05, 0.14, 0.36, 0.15, -0.32));
            } else {
                for (let i = 0; i < 4; i++) {
                    const a = i * 1.57 + random();
                    part("leaf", 0x497b36, x + Math.cos(a) * 0.24, y + 0.15, z + Math.sin(a) * 0.24, 0.46, 0.16, 0.34, 0, a);
                }
                const size = 0.32 + random() * 0.18;
                plot.parts.push(part("stone", col % 2 ? 0xe37722 : 0xf69532, x, y + 0.22, z, size, size * 0.78, size));
            }
        }
    }

    // Exposed basalt and a wooded ridge along the outer coast.
    for (let i = 0; i < 145; i++) {
        const angle = i * 2.4;
        const r = shore(Math.cos(angle), Math.sin(angle)) - random() * 2.9;
        const x = Math.cos(angle) * r;
        const z = Math.sin(angle) * r;
        if (Math.abs(x - riverX(z)) < 3 || (x > 30 && Math.abs(z - 6) < 9)) continue;
        const size = 0.65 + random() * 2.7;
        part("stone", i % 2 ? 0x887f6c : 0x6d746c, x, ground(x, z) - 0.34, z, size, size * 0.76, size, 0, angle);
        if (size > 1.6) block(x, z, size * 0.65, size * 0.65, size * 0.32);
    }
    const meshes = {};
    for (const [shape, batch] of batches) {
        const mesh = new THREE.InstancedMesh(shapes[shape], new THREE.MeshStandardMaterial({ flatShading: true }), batch.length);
        batch.forEach(({ matrix, color }, index) => {
            mesh.setMatrixAt(index, matrix);
            mesh.setColorAt(index, new THREE.Color(color));
        });
        mesh.castShadow = mesh.receiveShadow = true;
        parent.add(mesh);
        meshes[shape] = mesh;
    }
    let harvest = 0;
    for (const plot of plots) {
        activities.push({
            x: plot.x, z: plot.z, range: 3.3,
            label: () => plot.ready ? (plot.corn ? "Colher milho" : "Colher abóboras") : "Replantar canteiro",
            use() {
                plot.ready = !plot.ready;
                for (const i of plot.parts) {
                    meshes.stone.setMatrixAt(i, plot.ready ? batches.get("stone")[i].matrix : new THREE.Matrix4().makeScale(0, 0, 0));
                }
                meshes.stone.instanceMatrix.needsUpdate = true;
                if (!plot.ready) harvest += 1;
                return plot.ready ? "Canteiro replantado" : "Colheitas feitas · " + harvest;
            },
        });
    }
    const gate = new THREE.Group();
    gate.position.set(6, ground(6,22), 22);
    parent.add(gate);
    const timberMaterial = new THREE.MeshStandardMaterial({ color: 0xaf7543 });
    const rail = (group,x,y,z,length,height,angle = 0) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(length,height,0.14),timberMaterial);
        mesh.position.set(x,y,z);
        mesh.rotation.z = angle;
        mesh.castShadow = true;
        group.add(mesh);
    };
    for (const y of [0.32,0.7,1.08]) rail(gate,2,y,0,3.98,0.15);
    rail(gate,2,0.7,0,3.94,0.11,0.19);
    for (const x of [0.08,3.92]) rail(gate,x,0.69,0,0.15,1.2);
    for (const [x,length] of [[4.5,3],[12,4]]) {
        for (const y of [0.42,0.94]) rail(parent,x,ground(x,22)+y,22,length,0.16);
        block(x,22,length,0.16,1.1);
    }
    for (const x of [3,6,10,14]) rail(parent,x,ground(x,22)+0.63,22,0.21,1.4);
    const door = {
        get open() { return gateOpen; },
        set open(value) { gateOpen = value; },
        update(dt) { gate.rotation.y = THREE.MathUtils.damp(gate.rotation.y,gateOpen ? -1.55 : 0,7,dt); },
        mesh: gate,
    };
    activities.push({ x:8,z:22,range:3.6, label:()=>gateOpen ? "Fechar porteira" : "Abrir porteira",
        use() { gateOpen = !gateOpen; return gateOpen ? "Porteira aberta" : "Porteira fechada"; },
    });
    return { block, clear, activities, door };
}

export function shadeLandscape(terrain, ocean, river) {
    const time = { value: 0 };
    const waves = new THREE.TextureLoader().load("/models/water.jpg");
    waves.wrapS = waves.wrapT = THREE.RepeatWrapping;
    for (const surface of [ocean, river, terrain]) {
        const water = surface !== terrain;
        surface.material.customProgramCacheKey = () => water ? "tidal" : "meadow";
        surface.material.onBeforeCompile = (shader) => {
            shader.uniforms.islandTime = time;
            shader.uniforms.waveMap = { value: waves };
            shader.vertexShader = "varying vec3 islandPos;\n" + shader.vertexShader.replace(
                "#include <begin_vertex>", "#include <begin_vertex>\nislandPos = (modelMatrix * vec4(position, 1.)).xyz;"
            );
            shader.fragmentShader = "varying vec3 islandPos; uniform float islandTime; uniform sampler2D waveMap;\n" + shader.fragmentShader.replace(
                "#include <color_fragment>", "#include <color_fragment>\n" + (water ? `
                vec2 uvSea = islandPos.xz;
                vec3 waveA = texture2D(waveMap,uvSea*.078+islandTime*vec2(.009,.018)).rgb;
                vec3 waveB = texture2D(waveMap,uvSea.yx*.135-islandTime*vec2(.012,.015)).rgb;
                vec2 slope = (waveA.xy + waveB.xy - 1.)*.46;
                vec3 seaNormal = normalize(vec3(slope.x,1.,slope.y));
                vec3 viewRay = normalize(cameraPosition-islandPos);
                float fresnel = pow(1.-clamp(dot(seaNormal,viewRay),0.,1.),3.);
                float sparkle = pow(max(0.,dot(reflect(-viewRay,seaNormal),normalize(vec3(.68,.51,.45)))),96.);
                diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.46,.68,.77),fresnel*.64);
                diffuseColor.rgb += vec3(1.,.88,.66)*sparkle*.8 + vec3(.016,.035,.045)*waveB.y;
                ` : `
                vec2 field = islandPos.xz;
                float patches = sin(field.x*.82 + sin(field.y*.5))*sin(field.y*.73);
                float grain = fract(sin(dot(floor(field*8.),vec2(12.9898,78.233))) * 43758.5453);
                float cloud = smoothstep(.12,.92,sin(field.x*.13 + islandTime*.055)*cos(field.y*.17));
                diffuseColor.rgb *= 1.05 + patches*.08 + (grain-.5)*.07 - cloud*.16;
                `)
            );
        };
    }
    return time;
}
