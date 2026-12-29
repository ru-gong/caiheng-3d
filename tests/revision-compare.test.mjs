import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/build/three.module.js';
import {comparisonInput} from '../revision-stage.js';
import {compareGeometry,summarizeDiff} from '../revision-diff.js';
import {frames,regions} from '../revision-map.js';

function piece(name,geo,dx=0,dy=0,dz=0){
 const matrix=new T.Matrix4().makeTranslation(dx,dy,dz);
 const mesh=new T.Mesh(geo);
 // Main viewer presentation may be exploded relative to the source drawing.
 mesh.position.set(0,5000,5000);mesh.updateMatrixWorld(true);
 return {name,matrix,mesh};
}

test('Revision worker keeps original placement and detaches copies only',()=>{
 const geo=new T.BoxGeometry(20,30,15);
 const sets={old:[piece('A',geo,11,12,13)],now:[piece('B',geo,17,22,30)]};
 const {body,transfers}=comparisonInput(sets);
 assert.equal(transfers.length,2);
 const copy=structuredClone(body,{transfer:transfers});
 assert.notEqual(geo.attributes.position.array.byteLength,0);
 assert.notEqual(geo.index.array.byteLength,0);
 assert.deepEqual(copy.old[0].m.slice(12,15),[11,12,13]);
 assert.equal(copy.old[0].p,copy.now[0].p);
 const result=compareGeometry(copy);
 const map=frames(sets,result);
 assert.ok(map.parts[0].box.getCenter(new T.Vector3()).distanceTo(new T.Vector3(17,22,30))<1e-6);
 assert.equal(regions(map,.1).length,0);
 assert.equal(sets.old[0].matrix.elements[12],11);
 assert.notEqual(regions(frames(sets,compareGeometry({...copy,mode:'world'})),.1).length,0);
});
test('Threshold equality and hotspot counts agree with the worker in millimetres',()=>{
 const geo=new T.BoxGeometry(20,30,15);
 const sets={old:[piece('A',geo)],now:[piece('B',geo,.1)]};
 const result=compareGeometry({...comparisonInput(sets).body,mode:'world'});
 const data=frames(sets,result);
 assert.equal(result.now[0].max,Math.fround(.1));
 for(const t of [.1,.09,1]){
  const clusters=regions(data,t),summary=summarizeDiff(result,t);
  for(const side of ['old','now'])assert.equal(clusters.reduce((n,c)=>n+c[side],0),summary[side].changed);
  if(t===.09)assert.ok(clusters.length);
  else assert.equal(clusters.length,0);
 }
});
test('Added remote feature has a navigation target in new coordinates',()=>{
 const geo=new T.BoxGeometry(20,30,15);
 const sets={old:[piece('A',geo)],now:[piece('A',geo),piece('ear',new T.BoxGeometry(3,2,1),21,10,7)]};
 const result=compareGeometry({...comparisonInput(sets).body,mode:'world'});
 const zones=regions(frames(sets,result),.1);
 assert.equal(zones[0].name,'ear');
 assert.equal(zones[0].side,'now');
 assert.equal(zones[0].peak.x,22.5);
 assert.equal(zones[0].max,12.5);
 assert.equal(zones.reduce((n,z)=>n+z.count,0),12);
});
test('Guard combined input size before allocating worker buffers',()=>{
 const piece0=piece('A',new T.BoxGeometry(1,1,1));
 assert.throws(()=>comparisonInput({old:new Array(1500).fill(piece0),now:new Array(1501).fill(piece0)}),/局部对齐/);
 const tooBig=piece('B',new T.BufferGeometry());
 tooBig.mesh.geometry.attributes.position={count:3000001};
 assert.throws(()=>comparisonInput({old:[piece0],now:[tooBig]}),/局部对齐/);
});
