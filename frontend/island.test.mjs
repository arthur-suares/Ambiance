// Run with Node 24 from frontend. Only animation timing and the HUD are stubbed.
import {registerHooks} from 'node:module';
import * as THREE from 'three';
import assert from 'node:assert/strict';

registerHooks({
    resolve(specifier, context, next) {
        if (specifier === 'gsap') {
            const stub = 'export default {to(){},killTweensOf(){}}';
            return { shortCircuit:true, url:'data:text/javascript,' + encodeURIComponent(stub) };
        }
        return next(specifier,context);
    }
});
const {createMinigameManager} = await import('./public/js/maquete-minigames.js');

let click;globalThis.document={};globalThis.Element=class{};
const hudEl={classList:{toggle(){}},style:{setProperty(){}},contains(){return false},replaceChildren(){},addEventListener(_,cb){click=cb}};
function action(key){click({target:Object.assign(new Element(),{closest:q=>q.includes('exit')?null:{dataset:{mgAction:key}}})})}
const player=new THREE.Vector3(),door={open:false};
const manager=createMinigameManager({hudEl,islandGroup:new THREE.Group(),playerPosition:()=>player,door,onAction(){},spawnCowModel(){},reducedMotion:true});
manager.start('pecuaria');
const go=(x,z)=>player.set(x,1.5,z);
const hit=(x,z)=>manager.interactNearby(go(x,z));
hit(8,22);assert(door.open);
for(const x of [4.3,7.1,10.2,13.1]){
 hit(x,20.2);go(8,28);
 for(let i=0;i<360;i++)manager.update(i/60,1/60);
}
hit(8,23);
assert(door.open);
hit(8,21); assert(manager.hasBadge('pecuaria'));assert(!door.open);

function start(id){manager.stop();manager.start(id)}
function check(id){assert(manager.hasBadge(id),id+' '+hudEl.innerHTML);console.log('pass',id)}
check("pecuaria");
start("desmatamento");
for(const [x,z] of [[-29,7],[-31,29],[-23,13],[-34,10],[-34,10],[-40,25],[-44,19],[-36,31],[-36,31],[-19,19],[-24,27]]) hit(x,z);
check("desmatamento");
start('emissoes');
hit(46,-15);action('solo');assert.equal(manager.targets().length,3);action('energia');hit(16,-33);action('manejo');hit(40,-40);action('solo');hit(24,-22);check('emissoes');
start('floresta');
manager.targets().forEach(({x,z},i)=>{hit(x,z);action(i<3?'pioneira':'diversidade');hit(x,z)});
check('floresta');
start('exportacao');
manager.targets().forEach(({x,z},i)=>{hit(x,z);action(i%3===1?'reter':'embarcar')});
check('exportacao');
start('hub');
const order=manager.targets();
for (let i=0;i<5;i++) {manager.update(i,i===0?1.4:.9);const pt=manager.targets().find(p=>p.active);assert(pt);order[i]=pt}
manager.update(6,1);for (const p of order)hit(p.x,p.z);
check('hub');
assert.equal(manager.getBadgeCount(),6);
manager.stop();
assert.equal(manager.targets().length,0);
