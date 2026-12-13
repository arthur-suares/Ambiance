import * as THREE from "three";

export function createFieldView(scene, camera, ground, activities, block) {
    const sky = new THREE.Mesh(new THREE.SphereGeometry(330, 48, 24), new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false,
        uniforms: { clock: { value: 0 }, horizon: { value: scene.fog.color }, zenith: { value: new THREE.Color() } },
        vertexShader: `
            varying vec3 direction;
            void main(){
                direction = position;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
            }`,
        fragmentShader: `
            uniform vec3 horizon, zenith;
            uniform float clock;
            varying vec3 direction;
            float hash(vec2 p) { return fract(sin(dot(p,vec2(41.31,289.1)))*43758.54); }
            float noise(vec2 p) {
                vec2 i=floor(p), f=fract(p);
                f=f*f*(3.-2.*f);
                return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),
                           mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
            }
            void main(){
                vec3 d=normalize(direction);
                float h=max(d.y,0.);
                vec3 c=mix(horizon,zenith,smoothstep(0.,.65,h));
                float sun=max(dot(d,normalize(vec3(.68,.51,.45))),0.);
                c+=vec3(1.,.79,.46)*(pow(sun,32.)*.39+smoothstep(.9992,.9997,sun)*3.);
                vec2 p=d.xz/(h+.085)*2.3+vec2(clock*.018,0.);
                float density=noise(p)*.55+noise(p*2.35)*.28+noise(p*5.2)*.17;
                c=mix(c,vec3(.98,.98,.95)*(.45+horizon.g),smoothstep(.5,.69,density)*smoothstep(.03,.22,h)*.87);
                gl_FragColor=vec4(c,1.);
                #include <tonemapping_fragment>
                #include <colorspace_fragment>
            }`,
    }));
    sky.renderOrder = -10;
    scene.add(sky, camera);
    const hands = new THREE.Group();
    camera.add(hands);
    function piece(group, geometry, color, x, y, z, angle = 0) {
        const material = new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.8 });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set(x,y,z);
        mesh.rotation.z = angle;
        group.add(mesh);
        return mesh;
    }
    for (const side of [-1,1]) {
        const arm = new THREE.Group();
        arm.position.set(side * 0.205, -0.176, -0.47);
        arm.rotation.y = side * 0.42;
        arm.rotation.x = 0.34;
        hands.add(arm);
        const sleeve = piece(arm, new THREE.CylinderGeometry(0.052,0.064,0.31,8),0x43543a,0,0,0.18);
        sleeve.rotation.x = Math.PI / 2;
        piece(arm, new THREE.DodecahedronGeometry(0.065),0xbc855f,0,0,0);
    }
    const pick = new THREE.Group();
    hands.add(pick);
    pick.position.set(0.205,-0.176,-0.47);
    piece(pick, new THREE.CylinderGeometry(0.016,0.021,0.51,9),0x98613e,0,0.094,0);
    piece(pick, new THREE.BoxGeometry(0.085,0.072,0.065),0x53636a,0,0.32,0);
    for (const side of [-1,1]) {
        piece(pick, new THREE.ConeGeometry(0.037,0.21,6),0x788991,side*0.119,0.3,0,-side * 1.78);
    }
    const can = piece(hands,new THREE.CylinderGeometry(.057,.063,.142,10),0x4593ad,.165,-.15,-.55);
    const nozzle = piece(hands,new THREE.CylinderGeometry(.018,.028,.19,8),0x9dc4c7,.135,-.12,-.66);
    nozzle.rotation.x = -1.4;
    const drops = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.014,0),
        new THREE.MeshBasicMaterial({color:0x9eeaff}),32);
    drops.frustumCulled = false;
    hands.add(drops);
    const droplet = new THREE.Matrix4();
    let swing = 0;
    let tool = "hands";
    let samples = 0;
    const container = document.querySelector("#maquete-container");
    const journal = document.createElement("div");
    journal.className = "mq-equipment";
    journal.setAttribute("aria-label","Inventário de campo");
    container.append(journal);
    const kit = {
        hands: ["Mãos", null],
        pick: ["Picareta", pick],
        water: ["Água", new THREE.Group()],
        rope: ["Corda", new THREE.Group()],
        seed: ["Muda", new THREE.Group()],
        meter: ["Sensor", new THREE.Group()],
        book: ["Diário", new THREE.Group()],
    };
    const items = Object.keys(kit);
    kit.water[1].position.set(.205,-.176,-.47);
    // Camera space and world space differ even before the first rendered frame.
    kit.water[1].add(can,nozzle);
    can.position.set(-.042,.052,-.055);
    nozzle.position.set(-.06,.084,-.18);
    const rope = kit.rope[1];
    for (let i=0;i<4;i++) piece(rope,new THREE.TorusGeometry(.09,.009,5,20),0xd0a466,0,0,i*.015);
    const seed = kit.seed[1];
    piece(seed,new THREE.CylinderGeometry(.045,.033,.076,8),0x85472d,0,.025,0);
    piece(seed,new THREE.CylinderGeometry(.004,.005,.13,6),0x8ab63b,0,.12,0);
    for (const side of [-1,1]) {
        piece(seed,new THREE.OctahedronGeometry(.055),0x97cc50,side*.036,.163,0,side*.55).scale.set(1,.5,.65);
    }
    for (const key of ["meter","book"]) {
        const model = kit[key][1];
        piece(model,new THREE.BoxGeometry(.124,.185,.035),key==="meter"?0x384e56:0x745136,0,.055,0);
        piece(model,new THREE.BoxGeometry(.091,.11,.008),key==="meter"?0x9ce8cd:0xffeccc,0,.072,.02);
        for (let i=0;i<3;i++) piece(model,new THREE.BoxGeometry(.066-i*.01,.006,.01),0x335749,0,.095-i*.021,.025);
    }
    const third = new THREE.Group();
    for (const key of items.slice(1)) {
        const model = kit[key][1];
        if (key !== "pick" && key !== "water") model.position.set(.205,-.176,-.47);
        hands.add(model);
        const held = model.clone();
        held.position.set(0,0,0);
        held.name = key;
        third.add(held);
    }
    const title = document.createElement("output");
    journal.append(title);
    const icons = [
        '<path fill="#e5bc93" d="M8 15V6a1.5 1.5 0 0 1 3 0v6-9a1.5 1.5 0 0 1 3 0v9-8a1.5 1.5 0 0 1 3 0v8-5a1.5 1.5 0 0 1 3 0v8q0 7-7 7-4 0-6-3l-4-6q0-3 3-1z"/>',
        '<path stroke="#c38e5b" stroke-width="3" d="M4 21 17 5"/><path fill="#b9d5da" d="M5 3Q18 0 22 17L14 8Z"/>',
        '<path fill="#69cef4" d="M12 2Q5 11 5 15a7 7 0 0 0 14 0Q19 11 12 2Z"/><path stroke="white" fill="none" d="M8 14q0 4 4 5"/>',
        '<g fill="none" stroke="#efbf79" stroke-width="2"><ellipse cx="11" cy="10" rx="8" ry="7"/><ellipse cx="11" cy="10" rx="5" ry="4"/><path d="M9 15q2 10 11 5M8 17h6"/></g>',
        '<path fill="#9bd467" d="M12 18Q9 6 22 5q0 10-10 10Q13 2 2 3q0 10 10 10Z"/><path fill="#c58252" d="M6 15h12l-2 7H8Z"/>',
        '<rect fill="#94a9a6" x="5" y="3" width="14" height="19" rx="2"/><path fill="#b8ef96" d="M7 5h10v8H7Z"/><path fill="none" d="M8 10h2l1-3 2 5 1-3h2M9 17h6"/>',
        '<path fill="#be7947" d="M4 2h16v20H4z"/><path fill="#ffe6bf" d="M7 2h12v17H7z"/><path d="M9 7h8m-8 3h8m-8 3h5"/>',
    ].map(shape=>'<svg width="1.08em" height="1.08em" viewBox="0 0 24 24" stroke="#152721" stroke-linejoin="round" stroke-linecap="round">'+shape+'</svg>');
    const buttons = items.map((key,index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.title = kit[key][0];
        button.setAttribute("aria-label",kit[key][0]);
        button.innerHTML = '<small>'+(index+1)+'</small><span aria-hidden="true">'+icons[index]+'</span>';
        button.onclick = () => select(key);
        journal.append(button);
        return button;
    });
    const drawTools = () => {
        title.textContent = kit[tool][0] + (tool === "pick" || tool === "book" ? "  ·  "+samples+"/4 amostras" : "");
        buttons.forEach((btn,i)=>btn.setAttribute("aria-pressed",String(items[i]===tool)));
        for (const key of items.slice(1)) kit[key][1].visible = key === tool;
        third.children.forEach(item=>item.visible=item.name===tool);
    };
    function select(key) {
        if (!kit[key]) return;
        tool = key;
        swing = 0;
        drawTools();
    }
    drawTools();
    window.addEventListener("keydown",event=>{
        if (!container.classList.contains("is-game-open") || event.target.matches?.("input,textarea,select") || event.ctrlKey || event.altKey) return;
        if (/^[1-7]$/.test(event.key)) select(items[Number(event.key)-1]);
    });
    container.querySelector("canvas").addEventListener("wheel",event=>{
        if (!container.classList.contains("is-game-open")) return;
        event.preventDefault();
        select(items[(items.indexOf(tool)+Math.sign(event.deltaY)+items.length)%items.length]);
    },{passive:false});
    for (const [x,z] of [[-15,-8],[18,-14],[19,18],[-18,10]]) {
        const stone = piece(scene,new THREE.DodecahedronGeometry(.86),0x838782,x,ground(x,z)+.28,z);
        stone.scale.set(1.28,.86,1);
        stone.castShadow = true;
        block(x,z,1.2,1.05,1);
        let sampled = false;
        activities.push({ x,z,range:2.6, label:()=>sampled ? "Amostra registrada" : "Extrair amostra · picareta",
            use() {
                if (sampled) return "Rocha já analisada";
                sampled = true;
                swing = 1;
                tool = "pick";
                samples++;
                drawTools();
                stone.material.color.setHex(0x657672);
                return "Amostras de rocha · " + samples + "/4";
            },
        });
    }
    return {
        attach(hand) {
            if (!hand) return;
            hand.add(third);
            third.scale.setScalar(1 / hand.getWorldScale(new THREE.Vector3()).x);
        },
        equipFor(id) {
            select(({floresta:"seed",desmatamento:"water",pecuaria:"rope",emissoes:"meter",exportacao:"book",hub:"book"})[id] || "hands");
        },
        swing() { swing = 1; },
        update(t,dt,mode,first,mission,walking) {
            sky.position.copy(camera.position);
            sky.material.uniforms.clock.value = t;
            sky.material.uniforms.zenith.value.setHex(mode === "day" ? 0x448fce : mode === "sunset" ? 0x986482 : 0x0c1938);
            hands.visible = first;
            swing = Math.max(0,swing-dt*1.65);
            const progress = 1-swing;
            const arc = Math.sin(Math.PI * Math.pow(progress,1.32));
            const windup = Math.sin(Math.min(1,progress*3)*Math.PI);
            const strike = tool==="pick" ? 1.22 : 0.34;
            third.rotation.x = -0.4 + windup*0.45 - strike*arc;
            hands.rotation.x = windup*.09 - arc*.08;
            hands.rotation.z = arc*.035;
            hands.children[1].position.z = -.47 - .08*arc;
            hands.children[1].position.y = -.176 + windup*.046 - arc*.039;
            for (const key of items.slice(1)) {
                kit[key][1].position.copy(hands.children[1].position);
            }
            const fire = mission === "desmatamento";
            can.visible = nozzle.visible = true;
            drops.visible = fire && tool==="water" && swing > 0;
            if (drops.visible) {
                for (let i = 0; i < drops.count; i++) {
                    const f = (1 - swing) * 1.8 - i / 40;
                    drops.setMatrixAt(i,f < 0 ? droplet.makeScale(0,0,0) :
                        droplet.makeTranslation(.135 - f*.19 + Math.sin(i*5)*f*.12,
                            -.12 + .68*f - 1.52*f*f + Math.sin(i*2)*.035, -.72 - f*4.6));
                }
                drops.instanceMatrix.needsUpdate = true;
            }
            pick.visible = tool === "pick";
            pick.rotation.x = -0.34 + windup*0.69 - arc*1.16;
            pick.rotation.z = -0.19;
            hands.position.y = (walking ? Math.sin(t * 9) * 0.012 : 0) - arc * 0.045;
            hands.position.z = -arc * 0.08;
        },
    };
}

export function addFlame(parent, position) {
    const fire = new THREE.Group();
    fire.position.copy(position);
    const material = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        uniforms: { time: { value: 0 }, seed: { value: position.x + position.z } },
        vertexShader: `
            varying vec2 flameUV;
            void main(){
                flameUV = uv;
                vec4 center = modelViewMatrix * vec4(0.,0.,0.,1.);
                center.xy += position.xy * vec2(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz));
                gl_Position = projectionMatrix * center;
            }`,
        fragmentShader: `
            varying vec2 flameUV;
            uniform float time, seed;
            float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
            float noise(vec2 p){
                vec2 i=floor(p),f=fract(p);
                f=f*f*(3.-2.*f);
                return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),
                    mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
            }
            void main(){
                vec2 p=flameUV;
                vec2 flow=vec2(p.x*4.+seed,p.y*3.-time*3.1);
                float turbulence=noise(flow)*.6+noise(flow*2.7)*.28+noise(flow*5.1)*.12;
                float x=p.x-.5+.07*sin(time*4.+p.y*8.)*p.y;
                float heat=1.-p.y*1.14-abs(x)*2.1+(turbulence-.5)*1.04;
                float alpha=smoothstep(-.07,.16,heat)*smoothstep(0.,.075,p.y)*(1.-smoothstep(.83,1.,p.y));
                vec3 c=mix(vec3(1.,.075,.006),vec3(1.,.54,.035),smoothstep(.1,.54,heat));
                c=mix(c,vec3(1.,.95,.59),smoothstep(.45,.82,heat));
                gl_FragColor=vec4(c,alpha);
                #include <colorspace_fragment>
            }`,
    });
    const plane = new THREE.PlaneGeometry(2.05,2.15);
    plane.translate(0,0.98,0);
    const flame = new THREE.Mesh(plane,material);
    fire.add(flame);
    parent.add(fire);
    return { fire, update(t) { material.uniforms.time.value = t; } };
}
