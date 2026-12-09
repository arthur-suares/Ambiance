import * as T from "three";

const clamp = T.MathUtils.clamp;
const wave = (x, z, t) => .055 * Math.sin(1.8*x + .9*z - t*1.4) + .028 * Math.sin(3*z - t*1.8 + x);

export function startActors(flight, motion) {
    const stage = flight.querySelector(".flight-stage");
    const shots = [...flight.querySelectorAll(".flight-shot")];
    const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
    renderer.setClearColor(0, 0);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    const canvas = renderer.domElement;
    canvas.className = "flight-render";
    canvas.setAttribute("aria-hidden", "true");
    const camera = new T.PerspectiveCamera(39, 1, .1, 120);
    const loader = new T.TextureLoader();
    const scenes = new Map();
    let active, position = 0, visible = false, raf = 0, last = 0, time = 0;
    let width = 0, height = 0;
    const center = new T.Vector3();

    async function material(name) {
        const version = name === "vaca" ? "?v=2" : "";
        const texture = await loader.loadAsync("img/sobrevoo-" + name + ".webp" + version);
        texture.colorSpace = T.SRGBColorSpace;
        return new T.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: T.DoubleSide });
    }

    function cutout(mat, aspect, segments = 1) {
        const mesh = new T.Mesh(new T.PlaneGeometry(aspect, 1, segments, segments), mat);
        mesh.geometry.translate(0, .5, 0);
        return mesh;
    }

    async function cattle() {
        const scene = new T.Scene();
        const mat = await material("vaca");
        mat.map.generateMipmaps = false;
        mat.map.minFilter = T.LinearFilter;
        mat.map.magFilter = T.LinearFilter;
        mat.map.needsUpdate = true;
        mat.map.repeat.set(.25,.5);
        mat.onBeforeCompile = shader => {
            shader.vertexShader = 'varying vec2 vBodyUv;\n' + shader.vertexShader.replace(
                '#include <begin_vertex>',
                '#include <begin_vertex>\nvBodyUv = uv;'
            );
            shader.fragmentShader = 'varying vec2 vBodyUv;\n' + shader.fragmentShader.replace(
                '#include <map_fragment>',
                `#include <map_fragment>
                if (diffuseColor.a < 0.02) discard;
                vec3 sunsetWarm = mix(vec3(0.95, 0.94, 0.90), vec3(1.03, 0.995, 0.94), smoothstep(0.18, 0.92, vBodyUv.x * 0.65 + vBodyUv.y * 0.35));
                float hoofGround = mix(0.84, 1.0, smoothstep(0.01, 0.15, vBodyUv.y));
                diffuseColor.rgb *= sunsetWarm * hoofGround;`
            );
        };
        const cow = cutout(mat,384/260,32);
        // Curve the flank in depth while the feet stay on their contact plane.
        const flank = cow.geometry.attributes.position;
        for (let i=0; i<flank.count; i++) {
            const x=flank.getX(i), y=flank.getY(i);
            flank.setZ(i,.095*Math.exp(-6*x*x-16*(y-.6)**2));
        }
        const shade = new T.Mesh(new T.PlaneGeometry(1,1), new T.ShaderMaterial({
            transparent: true, depthWrite: false,
            vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
            fragmentShader: 'varying vec2 vUv; void main(){float r=length((vUv-.5)*2.);gl_FragColor=vec4(.08,.09,.035,.42*(1.-smoothstep(.15,1.,r)));}'
        }));
        scene.add(shade, cow);
        return {scene, animate(t, local, w, narrow) {
            const size = Math.min(w * (narrow ? .5 : .28), 4.7);
            const f = Math.floor(t*8) % 8;
            mat.map.offset.set((f%4)/4, f<4 ? .5 : 0);
            cow.scale.setScalar(size);
            cow.position.set(w*(narrow ? .09 : .19) + local*.68 + .23*Math.sin(t*.26),narrow ? -.55 : -1.55,.42);
            shade.position.set(cow.position.x-.09,cow.position.y+.04,.36);
            shade.scale.set(size*1.38,size*.16,1);
        }};
    }

    async function crop() {
        const scene = new T.Scene();
        const mat = await material("soja");
        const gust = {value:0};
        mat.onBeforeCompile = shader => {
            shader.uniforms.gust = gust;
            shader.vertexShader = 'uniform float gust;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
                #include <begin_vertex>
                float phase = instancePhase + gust*1.65;
                float bend = uv.y*uv.y;
                transformed.x += bend*(.044*sin(phase) + .017*sin(phase*2.3 + uv.x*5.));
                transformed.z += bend*(.033*cos(phase+uv.x*3.) + .018*sin(uv.y*9.+gust*3.));
            `);
            shader.vertexShader = 'attribute float instancePhase;\n' + shader.vertexShader;
        };
        const plants = Array.from({length:7}, (_,i) => {
            const plant = cutout(mat,mat.map.image.width/mat.map.image.height,24);
            const count = plant.geometry.attributes.position.count;
            plant.geometry.setAttribute("instancePhase",new T.Float32BufferAttribute(new Float32Array(count).fill(i*.88),1));
            scene.add(plant);
            return plant;
        });
        return {scene, animate(t, local, w, narrow) {
            gust.value=t;
            plants.forEach((plant,i)=>{
                const front=i>=4;
                plant.scale.setScalar((front ? 4.7 : 2.8)*(narrow ? .75 : 1));
                plant.position.set(w*((front ? .15 : -.25)+(i%(front ? 4 : 7))*.17) - local*(front ? 1.6 : .6), front ? -4.95 : -3.35,front ? 1.5 : -.85);
                plant.rotation.y=.2*Math.sin(i*3.6);
            });
        }};
    }

    async function shipping() {
        const scene=new T.Scene();
        const [hullMat, foamMat]=await Promise.all([material("navio"),material("esteira")]);
        const ship=cutout(hullMat,hullMat.map.image.width/hullMat.map.image.height,36);
        const hull=ship.geometry.attributes.position;
        for (let i=0; i<hull.count; i++) {
            hull.setZ(i,.2*Math.sin(Math.PI*hull.getY(i))-.12*hull.getX(i));
        }
        const foam=cutout(foamMat,foamMat.map.image.width/foamMat.map.image.height);
        const seconds={value:0};
        foamMat.onBeforeCompile = shader => {
            shader.uniforms.seconds = seconds;
            shader.fragmentShader = 'uniform float seconds;\n' + shader.fragmentShader.replace('#include <map_fragment>', `
                vec2 ripple=vMapUv;
                float trail=1.-smoothstep(.05,1.,ripple.x);
                ripple.y+=trail*(.021*sin(16.*ripple.x-seconds*2.1)+.012*sin(30.*ripple.x-seconds*3.));
                ripple.x+=.009*trail*sin(22.*ripple.y-seconds);
                diffuseColor*=texture2D(map,clamp(ripple,0.,1.));
            `);
        };
        const sea=new T.Mesh(new T.PlaneGeometry(80,48,140,80),new T.ShaderMaterial({
            uniforms:{seconds}, transparent:true, depthWrite:false,
            vertexShader:`uniform float seconds; varying float crest; varying vec2 location;
            void main(){vec3 p=position;location=p.xy;
              crest=.055*sin(1.8*p.x+.9*p.y-seconds*1.4)+.028*sin(3.*p.y-seconds*1.8+p.x);
              p.z+=crest;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}`,
            fragmentShader:`varying float crest; varying vec2 location;uniform float seconds;
            void main(){float sparkle=.5+.5*sin(location.x*8.+2.*sin(location.y*3.+seconds));
            float a=smoothstep(.04,.08,crest)*sparkle*.24*(1.-smoothstep(8.,23.,abs(location.y)));
            gl_FragColor=vec4(.82,.9,.79,a);}`
        }));
        sea.rotation.x=-Math.PI*.435;
        sea.position.set(0,-1.45,-3);
        scene.add(sea,foam,ship);
        return {scene, animate(t,local,w,narrow) {
            seconds.value=t;
            const length=Math.min(w*(narrow?.77:.48),10.5);
            ship.scale.setScalar(length/ship.geometry.parameters.width);
            ship.position.set(w*(narrow?.035:.15)+local*w*.065+.14*Math.sin(t*.23),-.85+wave(0,0,t),.35);
            ship.rotation.z=.009*Math.sin(t*1.2);
            ship.rotation.x=.018*Math.sin(t*.86);
            foam.scale.set(length*.88/foam.geometry.parameters.width,length*.25,1);
            foam.position.set(ship.position.x-length*.74,ship.position.y+length*.036,-.07);
            foam.rotation.z=-.05+.008*Math.sin(t*1.3);
            foamMat.opacity=.72+.12*Math.sin(t*2.);
        }};
    }

    const builders={gado:cattle,cultivo:crop,porto:shipping};
    function sync() {
        const index=Math.round(position);
        const shot=shots[index];
        const key=shot?.dataset.scene;
        if (active?.shot!==shot || !visible || !motion.matches || document.hidden) {
            active?.shot.classList.remove("has-render");
            active=null;
            cancelAnimationFrame(raf);
            raf=0;
            last=0;
        }
        if (!key || !visible || !motion.matches || document.hidden || renderer.getContext().isContextLost()) return;
        if (!scenes.has(key)) {
            scenes.set(key,null);
            builders[key]().then(result=>{scenes.set(key,result);sync();}).catch(()=>{ /* Keep the cutout fallback. */ });
        }
        const model=scenes.get(key);
        if (!model || active) return;
        shot.insertBefore(canvas,shot.querySelector("figcaption"));
        active={shot,model,index};
        render(performance.now());
    }

    function render(now) {
        if (!active) return;
        time+=last ? Math.min((now-last)/1000,.08) : 0;
        last=now;
        const local=position-active.index;
        if (stage.clientWidth!==width || stage.clientHeight!==height) {
            width=stage.clientWidth;height=stage.clientHeight;
            renderer.setSize(width,height,false);
            camera.aspect=width/height;camera.updateProjectionMatrix();
        }
        const orbit=active.shot.dataset.scene==="porto" ? -2.6 : 1.8;
        camera.position.set(orbit*local,.24+local*.62,14.1-local*1.75);
        camera.lookAt(center);
        active.model.animate(time,local,10*camera.aspect,width<700);
        renderer.render(active.model.scene,camera);
        active.shot.classList.add("has-render");
        raf=requestAnimationFrame(render);
    }

    canvas.addEventListener("webglcontextlost",()=>{active?.shot.classList.remove("has-render");cancelAnimationFrame(raf);active=null;last=0;});
    canvas.addEventListener("webglcontextrestored",sync);
    flight.addEventListener("flight-position",e=>{position=e.detail;sync();});
    new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync();}).observe(flight);
    motion.addEventListener("change",sync);
    document.addEventListener("visibilitychange",sync);
    position=clamp(-flight.getBoundingClientRect().top/Math.max(1,flight.offsetHeight-stage.offsetHeight),0,1)*(shots.length-1);
}
