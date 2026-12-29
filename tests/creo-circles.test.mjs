
// Synthetic analytic display curves. Contours never imply a manufacturing feature.
import test from 'node:test';
import assert from 'node:assert/strict';
import {circleReview,inspectCircles} from '../creo-circles.js';
import {matchPatches} from '../creo-round-witness.js';
const P=Math.PI;
const xyz=(axis,u,v,z)=>Array.from({length:3},(_,i)=>[z,u,v][(i+3-axis)%3]);
function ring(t,{axis=2,u=0,v=0,z=0,r=1,ry=r,angles=[[0,2*P]],phase=0,flip=1,type=1}={}){
 const c=xyz(axis,u,v,z),x=xyz(axis,r*Math.cos(phase),r*Math.sin(phase),0);
 const y=xyz(axis,-ry*flip*Math.sin(phase),ry*flip*Math.cos(phase),0);
 for(const [l,h] of angles)t.arc(c,x,y,l,h,type);
}
test('Complete opposing circular contours can be divided differently and use reversed normals',()=>{
 for(const axis of [0,1,2]){
  const t=circleReview();
  for(const [u,v] of [[0,0],[3,4],[18,21]]){
   ring(t,{axis,u,v,r:1.5,angles:[[0,P],[P,2*P]],phase:1.45});
   ring(t,{axis,u,v,r:1.5,angles:[[P,0],[P+1,P],[2*P,P+1]],flip:-1,z:9,phase:-.51});
  }
  const x=t.result(),g=x.groups[0];
  assert.equal(x.used,15);assert.equal(x.complete,6);assert.equal(x.paired,3);
  assert.equal(g.axis,'XYZ'[axis]);assert.equal(g.count,3);assert.equal(g.pitch,5);
  assert.equal(g.diameter,3);assert.equal(g.distance,9);
 }
});
test('Rings on a cylinder, blind recess and protrusion can yield identical contour evidence',()=>{
 // No choice of engineering interpretation can be deduced from these arcs.
 const t=circleReview();ring(t);ring(t,{z:4});
 const out=t.result();
 assert.equal(out.paired,1);assert.equal(out.groups[0].pitch,null);
 assert.deepEqual(Object.keys(out).sort(),['complete','complex','groups','paired','seen','used']);
 assert.deepEqual(Object.keys(out.groups[0]).sort(),['axis','count','diameter','distance','from','pitch','to']);
});
test('A repeated, partial, overlapping, oblique, or eccentric contour cannot complete a pair',()=>{
 for(const row of [{angles:[[0,P]]},{angles:[[0,P],[0,P]]},{angles:[[0,P],[P+.0001,2*P]]},
  {angles:[[0,P],[P-.0001,2*P]]},{angles:[[0,2*P],[0,2*P]]},{axis:1},{u:.00011},{r:1.0001},{ry:1.0001},
  {type:4},{z:.00015}]){
   const t=circleReview();ring(t);ring(t,{z:2,...row});
   assert.equal(t.result().paired,0,JSON.stringify(row));
 }
 const sloped=circleReview();ring(sloped);
 sloped.arc([0,0,2],[1,0,0],[0,.8,.6],0,P*2,1);
 assert.equal(sloped.result().paired,0);
});
test('Additional coaxial levels, diameters, rounded junction arcs and tolerance chains remain unpaired',()=>{
 for(const extra of [[{z:1}],[{z:0,r:2},{z:2,r:2}],[{z:1,r:2,angles:[[0,.7]]}],
   [{z:1,u:.00009},{z:2,u:.00018}]]){
    const t=circleReview();ring(t);ring(t,{z:2});for(const r of extra)ring(t,r);
    assert.equal(t.result().paired,0);
 }
});
test('A nearest distance is reported only within a single diameter, axis and pair of levels',()=>{
 const t=circleReview();
 for(const [u,r,z] of [[0,1,0],[3,1.1,0],[6,1,0],[9,1,.4]])for(const d of [0,5])ring(t,{u,r,z:z+d});
 const s=t.result();assert.equal(s.paired,4);assert.equal(s.groups.length,3);
 assert.equal(s.groups[0].pitch,6);
});
test('Independent cylinder patches require the same axis, radius, endpoints and scale',()=>{
 const item={r:1,axis:2,a:[2,0,1],b:[2,0,0]};
 const p={point:{u:50.8,v:0},a:0,b:25.4,r:25.4,axis:2};
 const good=matchPatches([item,item],[p],25.4);
 assert.equal(good.size,1);assert(good.has(p));
 for(const override of [{r:1.02},{axis:0},{b:[2,0,-.002]},{a:[2,.02,1]}])
  assert.equal(matchPatches([{...item,...override}],[p],25.4).size,0);
 assert.equal(matchPatches([item],[p],1).size,0);
 assert.equal(matchPatches([item],[p,{...p}],25.4),null);
});
test('Unverified source, conflicting units, invalid display or cancellation never yields contour data',async()=>{
 const group={type:'prt',file:new File(['opaque'],'test.prt')};
 const active={verified:true,units:{source:'active'},index:new Map([['CGFPersistTable',{check:[1,2],decoded:1,length:4,start:0}]])};
 for(const override of [{verified:false},{units:{source:'attribute'}},{units:{source:'active',conflictingLength:'in'}},{index:new Map()},{}])
  await assert.rejects(inspectCircles(group,{...active,...override}));
 const controller=new AbortController();controller.abort();
 await assert.rejects(inspectCircles(group,active,{signal:controller.signal}),e=>e.name==='AbortError');
});

test('Excessively dense positions and oversized input fail before producing a partial count',()=>{
 const t=circleReview();
 for(let i=0;i<2850;i++)ring(t,{u:0,v:i});
 assert.throws(()=>t.result(),/过密/);
 const h=circleReview();
 for(let i=0;i<18000;i++)ring(h,{u:i});
 assert.throws(()=>ring(h),/过密/);
});
