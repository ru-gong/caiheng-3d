import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import * as T from '../vendor/three/build/three.module.js';

const hook=registerHooks({resolve(spec,ctx,next) {
  if(spec==='three')return {url:new URL('../vendor/three/build/three.module.js',import.meta.url).href,shortCircuit:true};
  return next(spec,ctx);
}});
const {productStudio}=await import('../studio.js');
hook.deregister();

test('Studio view falls back to ordinary lighting and preserves per-material finishes',()=>{
  const toggles=[];
  const stage={
    renderer:{extensions:{has(){return false}}},
    canvas:{style:{},classList:{toggle(name,enabled){toggles.push([name,enabled])}}},
    lights:[.1,.2,.3,.4].map(intensity=>({intensity})),
    materials:new Map(),
    plane:new T.Plane()
  };
  const studio=productStudio(stage);
  studio.activate(true);
  const a={displayColor:new T.Color(0x446688),finish:{roughness:.4,metalness:.2}};
  const one=studio.material(a,1);
  assert.equal(one.color.getHex(),a.displayColor.getHex());
  assert.equal(one.roughness,.4);
  assert.equal(one.clippingPlanes[0],stage.plane);
  assert.equal(studio.material(a,1),one);
  assert.notEqual(studio.material(a,2),one);
  const b={...a,finish:{roughness:.8,metalness:.2}};
  const two=studio.material(b,1);
  assert.equal(two.roughness,.8);
  assert.notEqual(one,two);
  assert.ok(studio.material({displayColor:a.displayColor},1).isMeshStandardMaterial);
  studio.dispose();
  assert.equal(stage.canvas.style.background,'');
  assert.deepEqual(toggles,[['studio-mode',true],['studio-mode',false]]);
  assert.deepEqual(stage.lights.map(x=>x.intensity),[.1,.2,.3,.4]);
  for(const mat of stage.materials.values())mat.dispose();
});
