import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/build/three.module.js';
import {candidates,scanBatches,checkSurfaces,relationship,incidence} from '../interference-batches.js';
import {referencedGeometry} from '../model-import.js';
import {samePlace} from '../model-quality.js';
import {issueLine,overlapCsv} from '../interference.js';
const box=(x=2,y=x,z=x)=>new T.BoxGeometry(x,y,z);
function part(id,geometry,x=0,y=0,z=0,angle=0){
 const matrix=new T.Matrix4().makeRotationZ(angle);
 matrix.setPosition(x,y,z);
 if(!geometry.boundingBox)geometry.computeBoundingBox();
 return {id,matrix,name:'item '+id,raw:'item '+id,mesh:{geometry},path:[],tris:geometry.index.count/3,
  box:geometry.boundingBox.clone().applyMatrix4(matrix)};
}
const limits={steps:1e6,pairs:2000,instances:10,tris:1000,bytes:1e6,perBatch:2,batches:100,results:500};
test('disjoint, contained and crossing parts are accounted separately across tiny batches',async()=>{
 const g=box(1);
 const parts=[part(0,box(10)),part(1,g),part(2,g,4.8),part(3,g,5.2),part(4,g,6.2),part(5,g,7.2),part(6,g,40)];
 const r=await scanBatches(parts,{limits});
 assert.equal(r.batches,2);assert.equal(r.invalid,0);
 assert.equal(r.candidates,4);assert.equal(r.tested,4);
 assert.equal(r.pairs.length,4);
 assert.equal(new Set(r.pairs.map(p=>p.a.id+','+p.b.id)).size,4);
 assert.deepEqual(incidence(r.pairs)[0],[parts[0],3]);
 const checked=await checkSurfaces(r.pairs);
 const inside=checked.find(p=>p.b===parts[1]);
 assert.equal(inside.gap,4.5);assert.equal(relationship(inside),'包入待核');
 assert.ok(checked.filter(p=>p!==inside).every(r=>r.gap===0));
 assert.match(issueLine(inside),/4.5 mm/);
 assert.match(overlapCsv(checked,'example','all'),/包入待核/);
});
test('reject contact alone, open shells and zero thickness candidates, count invalid explicitly',async()=>{
 const a=part(1,box()),b=part(2,box(),2),open=part(3,box(),1);
 open.mesh.geometry.setIndex(new T.BufferAttribute(open.mesh.geometry.index.array.slice(0,-3),1));
 const sheet=part(4,box());sheet.cad={kind:'surface'};
 const r=await scanBatches([a,b,open,sheet,a],{limits});
 assert.equal(r.pairs.length,0);assert.equal(r.eligible,undefined);assert.equal(r.screened,3);
 assert.equal(r.candidates,2);assert.equal(r.invalid,2);assert.equal(r.skipped,2);assert.equal(r.tested,0);
});
test('secondary directions prune diagonal boards without dropping a true overlap',async()=>{
 const size=20,g=box(50,.8,9),items=[];
 for(let i=0;i<size;i++)items.push(part(i,g,-i,i,0,Math.PI/4));
 items.push(part(55,g,-3.04,3.04,0,Math.PI/4));
 const broad=await candidates(items,{limits});
 assert.ok(broad.edges.length>100);
 const narrow=await candidates(items,{limits:{...limits,pairs:50}});
 assert.deepEqual(narrow.edges.map(e=>e.map(x=>x.index).sort((a,b)=>a-b)),[[3,20]]);
});
test('budgets and cancellation never yield a completed empty finding',async()=>{
 const p=Array.from({length:9},(_,i)=>part(i,box(4),i*.3));
 const r=await scanBatches(p,{limits:{...limits,batches:1}});
 assert.ok(r.truncated);assert.equal(r.tested+r.skipped,r.candidates);
 const c=new AbortController();
 await assert.rejects(scanBatches(p,{limits,signal:c.signal,progress:()=>c.abort()}),e=>e.name==='AbortError');
 await assert.rejects(checkSurfaces(r.pairs,{signal:c.signal}),e=>e.name==='AbortError');
 await assert.rejects(candidates(p,{limits:{...limits,pairs:5}}),/包络候选/);
});
test('same physical bounds with matching tessellation alert even if CAD labels disagree',()=>{
 const a=part(0,box(5)),b=part(1,box(5)),c=part(2,box(5),.005);
 assert.deepEqual(samePlace([a,b,c]).get(a),[a,b]);assert.equal(samePlace([a,b,c]).has(c),false);
});
test('unreferenced GLB vertices cannot move the envelope or change part centroid',()=>{
 const origin=box(3);
 const g=origin.clone(),src=g.attributes.position.array;
 const p=new Float32Array(src.length+6);p.set(src,3);p.set([-99999,0,0]);p.set([2222222,0,0],src.length+3);
 g.setAttribute('position',new T.BufferAttribute(p,3));g.deleteAttribute('normal');
 g.setIndex(Array.from(g.index.array,k=>k+1));g.computeBoundingBox();
 const r=referencedGeometry(g);
 assert.deepEqual(r.boundingBox.getSize(new T.Vector3()).toArray(),[3,3,3]);
 assert.equal(r.attributes.position.count,src.length/3);
 assert.equal(r.boundingBox.getCenter(new T.Vector3()).length(),0);
 assert.equal(g.attributes.position.getX(0),-99999);
 for(let i=0;i<origin.index.count;i++){
   const a=new T.Vector3().fromBufferAttribute(origin.attributes.position,origin.index.getX(i));
   const b=new T.Vector3().fromBufferAttribute(r.attributes.position,r.index.getX(i));
   assert.ok(a.equals(b));
 }
 g.setDrawRange(0,6);assert.equal(referencedGeometry(g).index.count,6);
 g.index.setX(0,950);assert.throws(()=>referencedGeometry(g),/越界/);
});
test('unindexed draw ranges and interleaved or normalized vertices are deinterleaved',()=>{
 const g=box(20).toNonIndexed();
 g.setDrawRange(6,6);const plain=referencedGeometry(g);
 assert.equal(plain.attributes.position.count,6);
 const packed=new T.InterleavedBuffer(new Int16Array([32767,0,0,1,0,32767,0,1,0,0,32767,1]),4);
 const a=new T.BufferGeometry().setAttribute('position',new T.InterleavedBufferAttribute(packed,3,0,true));
 assert.deepEqual([...referencedGeometry(a).attributes.position.array],[1,0,0,0,1,0,0,0,1]);
});
