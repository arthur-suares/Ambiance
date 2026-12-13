import * as THREE from "three";

export const fireSites = [[-23,13],[-34,10],[-44,19],[-36,31],[-24,27]];
export const stations = [
    [46,-15,"energia","Transporte · consumo de diesel",0x90daff],
    [16,-33,"manejo","Rebanho · metano da digestão",0xffc967],
    [40,-40,"solo","Solo · conversão da vegetação",0xb7dc68],
];
export const cisterns = [[-19,19],[-40,25]];
export const evidence = [[-29,7],[-31,29]];
export const routes = [
    [-26,18,-34,10],[-34,10,-44,19],[-44,19,-40,25],[-40,25,-36,31],
    [-36,31,-24,27],[-24,27,-19,19],[-19,19,-26,18],
    [24,-22,16,-33],[16,-33,26,-41],[26,-41,40,-40],[40,-40,46,-15],
    [46,-15,24,-22],[46,-15,34,6],[-24,-22,-33,-28],[-33,-28,-39,-15],
    [-39,-15,-28,-9],[-28,-9,-24,-22],[-28,-9,-29,7],
];

export function populateRegions({parent,ground,block,spawn,random,shore,river,trail,clock}) {
    const batches = new Map();
    const shapes = {
        box:new THREE.BoxGeometry(),
        drum:new THREE.CylinderGeometry(.5,.5,1,12),
        roof:new THREE.ConeGeometry(.5,1,8),
    };
    const model = new THREE.Object3D();
    function part(shape,color,x,y,z,w,h,d,angle=0) {
        model.position.set(x,y,z);
        model.scale.set(w,h,d);
        model.rotation.z=angle;
        model.updateMatrix();
        if (!batches.has(shape)) batches.set(shape,[]);
        batches.get(shape).push([model.matrix.clone(),new THREE.Color(color)]);
    }
    const box = (...args)=>part("box",...args);
    const drum = (...args)=>part("drum",...args);
    const steel=0x445860, brass=0xd79c47, wood=0x865937, cream=0xe1d5b7;
    for (const [x,z] of cisterns) {
        const y=ground(x,z);
        drum(0x48899a,x,y+.72,z,1.9,1.55,1.9);
        for(const h of [.14,1.27,1.5]) drum(steel,x,y+h,z,2,.09,2);
        box(cream,x,y+.9,z+.94,.55,.14,.09);
        box(cream,x,y+.9,z+.94,.14,.55,.09);
        block(x,z,1.65,1.65,1.56);
    }
    for(const [x,z] of evidence) {
        for(let i=0;i<4;i++){
            const y=ground(x,z);
            const dz=z+(i%3)*.58;
            const h=y+.32+(i===3?.52:0);
            drum(wood,x,h,i===3?z+.32:dz,.57,3.4,.57,Math.PI/2);
            drum(cream,x+1.7,h,i===3?z+.32:dz,.49,.035,.49,Math.PI/2);
        }
        block(x,z+.4,3.4,1.5,1.2);
    }
    for(let i=0;i<80;i++){
        const x=-49+random()*30,z=5+random()*30;
        if (Math.hypot(x,z)>shore(x,z)-4 || trail(x,z)<4) continue;
        const y=ground(x,z);
        const h=.15+random()*.49;
        drum(0x51392c,x,y+h/2,z,.68,h,.68);
        drum(0xc69460,x,y+h,z,.57,.035,.57);
        block(x,z,.46,.46,h);
    }
    for(let i=0;i<24;i++) {
        const x=-49+i*1.45,z=2+Math.sin(i)*1.65;
        if(Math.hypot(x,z)<shore(x,z)-4 && trail(x,z)>5){
            spawn("CommonTree_3.glb",{x,z,height:4+random()*4,rotY:i});
            block(x,z,.45,.45,5);
        }
    }
    // Field laboratory and instrument mast.
    const y=ground(29,-26);
    box(cream,29,y+1.65,-26,7.8,3.5,4.4);
    block(29,-26,7.8,4.4,3.6);
    box(steel,29,y+3.48,-26,8.6,.33,5.2);
    for(let i=0;i<4;i++) box(0x31566a,26+i*1.95,y+3.7,-26,1.84,.12,4.35);
    for(let i=0;i<3;i++) box(0x568c96,26.7+i*2.25,y+1.82,-23.76,1.84,1.45,.1);
    drum(steel,29,y+6,-26,.16,5,.16);
    box(brass,29,y+8.4,-26,2.5,.09,.13);
    for(const [x,z,,label,color] of stations) {
        const h=ground(x,z);
        box(steel,x,h+.75,z,.12,1.5,.12);
        box(steel,x,h+1.46,z,1.27,.94,.2);
        box(color,x,h+1.48,z+.11,1.09,.78,.025);
        block(x,z,.36,.35,1.85);
        const tag=document.createElement("canvas");
        tag.width=512;tag.height=96;
        const ctx=tag.getContext("2d");
        ctx.fillStyle="#182e2a";ctx.fillRect(0,0,512,96);
        ctx.fillStyle="#f2efd3";ctx.font="bold 38px system-ui";ctx.textAlign="center";
        ctx.fillText(label.split(" · ")[0],256,62);
        const map=new THREE.CanvasTexture(tag);
        map.colorSpace=THREE.SRGBColorSpace;
        const plaque=new THREE.Mesh(new THREE.PlaneGeometry(2.65,.5),new THREE.MeshBasicMaterial({map}));
        plaque.position.set(x,h+2.2,z);
        parent.add(plaque);
    }
    // Diesel truck and its loading apron.
    const deck=ground(46,-19);
    box(steel,46,deck+.73,-19,6,.4,2.3);
    box(brass,48,deck+1.77,-19,1.86,1.95,2.19);
    box(0x3d6069,48.15,deck+2.03,-19,1.6,.75,2.23);
    box(cream,44.88,deck+2,-19,3.7,2.52,2.28);
    for(const side of [-1,1])for(const x of [44,45.3,48]){
        const wheel=new THREE.Mesh(new THREE.CylinderGeometry(.52,.52,.31,12),new THREE.MeshStandardMaterial({color:0x273137}));
        wheel.rotation.x=Math.PI/2;
        wheel.position.set(x,deck+.49,-19+side*1.09);
        parent.add(wheel);
    }
    block(46,-19,6.1,2.7,3.4);
    for(let i=0;i<3;i++){
        spawn("Cow.glb",{x:13+i*2.7,z:-37,skinned:true,height:1.35,rotY:i*.5});
        spawn("Fence.glb",{x:13+i*2.7,z:-35.3,height:1.1});
        block(13+i*2.7,-35.3,2.65,.12,1.1);
        spawn("CommonTree_1.glb",{x:34+i*2.6,z:-44,height:5+i});
        block(34+i*2.6,-44,.5,.5,5);
    }
    for(const [key,instances] of batches){
        const mesh=new THREE.InstancedMesh(shapes[key],new THREE.MeshStandardMaterial({flatShading:true}),instances.length);
        instances.forEach(([matrix,color],i)=>{mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,color);});
        mesh.castShadow=mesh.receiveShadow=true;
        parent.add(mesh);
    }
    const blades=new THREE.BufferGeometry();
    blades.setAttribute("position",new THREE.Float32BufferAttribute([-.055,0,0,.055,0,0,.06,.39,0,0,0,-.055,0,0,.055,-.07,.31,.02],3));
    blades.computeVertexNormals();
    const mat=new THREE.MeshLambertMaterial({side:THREE.DoubleSide});
    mat.onBeforeCompile=shader=>{
        shader.uniforms.breeze=clock;
        shader.vertexShader="uniform float breeze;\n"+shader.vertexShader.replace("#include <begin_vertex>",`
            #include <begin_vertex>
            vec3 root=instanceMatrix[3].xyz;
            float wind=sin(root.x*.8+root.z*.3+breeze*2.)+.4*sin(root.z*1.6+breeze*3.7);
            transformed.x+=wind*position.y*.36;
        `);
    };
    const grass=new THREE.InstancedMesh(blades,mat,28500);
    let n=0;
    for(let i=0;i<5100;i++){
        const x=random()*138-69,z=random()*126-65;
        if(Math.hypot(x,z)>shore(x,z)-4 || Math.abs(x-river(z))<2.4 || trail(x,z)<2.9)continue;
        if((x<-17 && z>4 && z<37)||(x>25&&z>-10&&z<14)||(x>-4&&x<17&&z>11&&z<33))continue;
        const size=.42+random()*.72;
        for(let j=0;j<10 && n<grass.count;j++){
            const px=x+random()*1.8-.9,pz=z+random()*1.8-.9;
            model.position.set(px,ground(px,pz)-.04,pz);
            model.scale.setScalar(size*(.65+random()*.58));
            model.rotation.set(0,random()*6.28,0);
            model.updateMatrix();
            grass.setMatrixAt(n,model.matrix);
            grass.setColorAt(n++,new THREE.Color().setHSL(.19+random()*.075,.46,.32+random()*.18));
        }
    }
    grass.count=n;
    grass.receiveShadow=true;
    parent.add(grass);
}
