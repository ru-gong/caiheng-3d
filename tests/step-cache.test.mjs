// node --test tests/step-cache.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as modules from 'node:module';
import {hashFile} from '../step-cache.js';

// Provide the browser import map and observe cache calls without touching a
// user's storage. Use the real model loader and Three.js geometry.
test('STEP late opt-in uses the original buffers, hierarchy and precision', {
  skip:!modules.registerHooks && 'Needs Node 22.15 or newer for import mapping'
},async t=>{
  const stored=new Map();
  let reads=0,writes=0,parses=0,fileReads=0,lastMesh,deny=false;
  let generation=0;
  const store={
    hashFile, cacheGeneration:()=>generation,
    async readCache(key){reads++;return stored.get(key)||null},
    async writeCache(key,name,result){
      writes++;
      if(deny)throw new Error('Storage denied');
      stored.set(key,result);return true;
    }
  };
  const map=modules.registerHooks({
    resolve(spec,ctx,next){
      let path;
      if(spec==='three')path='../vendor/three/build/three.module.js';
      else if(spec.startsWith('three/addons/'))path='../vendor/three/examples/jsm/'+spec.slice('three/addons/'.length);
      else if(spec==='./step-cache.js'&&ctx.parentURL?.endsWith('/model.js'))
        path='data:text/javascript,export const {hashFile,readCache,writeCache,cacheGeneration}=globalThis.__stepTestStore';
      return path?{shortCircuit:true,url:new URL(path,import.meta.url).href}:next(spec,ctx);
    }
  });
  const oldWorker=globalThis.Worker;
  t.after(()=>{
    map.deregister();delete globalThis.__stepTestStore;
    if(oldWorker)globalThis.Worker=oldWorker;else delete globalThis.Worker;
  });
  globalThis.__stepTestStore=store;
  globalThis.Worker=class {
    postMessage(){
      parses++;
      lastMesh={name:'A',positions:Float32Array.of(0,0,0,1,0,0,0,1,0),indices:Uint32Array.of(0,1,2)};
      const root={name:'assembly',meshes:[0],children:[{name:'instance',meshes:[0]}]};
      this.onmessage({data:{type:'result',root,meshes:[lastMesh],skipped:1,originalCount:2}});
    }
    terminate(){}
  };
  const {loadSource,cacheCurrent}=await import('../model.js');
  const file={name:'test.step',async arrayBuffer(){
    fileReads++;
    return new TextEncoder().encode('ISO-10303-21; #1=CLOSED_SHELL();').buffer;
  }};
  const load=(cache,detail=false)=>loadSource({format:'STEP',file,cache,detail},new AbortController().signal,()=>{});
  const model=await load(false);
  const std='std.2.'+model.hash,fine='fine.2.'+model.hash;
  assert.equal(reads+writes,0);
  const g=model.parts[0].mesh.geometry;
  assert.equal(g.attributes.position.array,lastMesh.positions);
  model.config.detail=true;model.parts[0].alias='Private';
  assert.deepEqual(await Promise.all([cacheCurrent(model),cacheCurrent(model)]),[true,true]);
  assert.deepEqual([writes,parses,fileReads],[1,1,1]);
  assert.equal(stored.has(fine),false);
  const saved=stored.get(std);
  assert.equal(saved.meshes[0].positions,g.attributes.position.array);
  assert.equal(saved.meshes[0].indices,g.index.array);
  assert.deepEqual([saved.skipped,saved.originalCount,saved.inventory.closed],[1,2,1]);
  assert.doesNotMatch(JSON.stringify(saved),/Private/);
  const hit=await load(true);
  assert.equal(hit.hit,true);assert.equal(hit.parts.length,2);
  assert.deepEqual([parses,reads,writes],[1,1,1]);
  stored.clear();deny=true;
  await assert.rejects(cacheCurrent(hit),/Storage denied/);
  assert.equal(hit.parts.length,2);
  deny=false;assert.equal(await cacheCurrent(hit),true);
  await load(true,true);
  assert.equal(parses,2);assert.ok(stored.has(std)&&stored.has(fine));
  let release;
  hit.settled=new Promise(resolve=>{release=resolve});
  const waiting=cacheCurrent(hit),alsoWaiting=cacheCurrent(hit);
  stored.clear();generation++;release(true);
  assert.deepEqual(await Promise.all([waiting,alsoWaiting]),[false,false]);
  assert.equal(stored.size,0);
  assert.equal(await cacheCurrent(hit),true);
  assert.equal(stored.size,1);
  assert.equal(await cacheCurrent(null),false);
  assert.equal(await cacheCurrent({config:{format:'GLB'}}),false);
});
