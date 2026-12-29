import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/build/three.module.js';
import {cubePlan,ViewTrail} from '../navigation.js';
import {viewRotation} from '../camera-orbit.js';
import {makeTree} from '../pick-tree.js';
import {indexedPick} from '../fast-pick.js';
import {contactBoundary,contactCircle,coverageCheck} from '../coverage.js';

const V=(...xs)=>new T.Vector3(...xs);
const near=(v,t)=>assert.ok(Math.abs(v-t)<1e-8,String(v)+' ≠ '+t);
test('cube face, edge and corner tiles represent exactly 26 distinct normalized directions',()=>{
 const all=new Set();
 for(const direction of [V(1,2,3),V(-1,-2,-3),V(1,0,0),V(-1,0,0),V(0,1,0),V(0,-1,0),V(0,0,1),V(0,0,-1)]){
  const {faces}=cubePlan(viewRotation(direction.normalize()));
  for(const face of faces){
   assert.equal(face.tiles.length,9);
   for(const t of face.tiles){assert.ok(t.title);assert.ok(!t.points.includes('NaN'));all.add(t.d)}
  }
 }
 assert.equal(all.size,26);
});
test('bounded pose trail discards forward poses only after a distinct new pose',()=>{
 const m=new ViewTrail(3);
 for(const i of [1,2,3,4])m.record({d:i});
 assert.equal(m.index,2);assert.equal(m.step(-1).d,3);
 m.record({d:3.000000000001});assert.equal(m.next,true);
 assert.equal(m.step(1).d,4);assert.equal(m.step(-1).d,3);
 m.record({d:5});assert.equal(m.next,false);
 assert.equal(m.step(-1).d,3);assert.equal(m.step(-1).d,2);assert.equal(m.back,false);
 m.reset();assert.equal(m.step(1),null);
});
for(const indexed of [true,false])test('accelerated picking retains original face numbers, vertices and normals, indexed='+indexed,()=>{
 const geo=new T.TorusGeometry(2,.4,20,73);
 const g=indexed?geo:geo.toNonIndexed(),mesh=new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide}));
 g.computeBoundingBox();g.computeBoundingSphere();
 mesh.position.set(4.3,-2,.1);mesh.rotation.set(.21,.3,-.4);
 mesh.scale.set(-1,.83,2.37);mesh.updateMatrixWorld(true);
 const tree=makeTree(g.attributes.position.array,g.index?.array);
 let total=0;
 for(let k=0;k<237;k++){
  const x=k%15-7,y=(k/15|0)-7;
  const ray=new T.Raycaster(V(4.3+x/3,-2+y/3,4.1),V(0,0,-1));
  const a=ray.intersectObject(mesh,false),b=indexedPick(ray,mesh,tree);
  assert.equal(b.length,a.length);total+=a.length;
  for(let j=0;j<a.length;j++){
   const left=a[j],right=b[j];
   assert.equal(right.object,mesh);
   assert.equal(left.faceIndex,right.faceIndex);
   assert.deepEqual(left.face,right.face);
   near(left.distance,right.distance);near(left.point.distanceTo(right.point),0);
  }
 }
 assert.ok(total>64);
});
test('exactly shared edges stay in input order after acceleration',()=>{
 const g=new T.PlaneGeometry(16,16,36,36),mesh=new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide}));
 const tree=makeTree(g.attributes.position.array,g.index.array);
 for(const s of [-8,-4,0,4,8]){
  const ray=new T.Raycaster(V(s,s,1),V(0,0,-1));
  assert.deepEqual(indexedPick(ray,mesh,tree).map(h=>h.faceIndex),ray.intersectObject(mesh,false).map(h=>h.faceIndex));
 }
});
const surface={point:V(2,3,1),normal:V(0,0,-2)};
test('contact geometry reports projected distance, not the 3D distance to an edge on another surface',()=>{
 const result=contactBoundary(surface,{line:[V(1,-8,17),V(1,8,17)]});
 near(result.distance,1);near(result.foot.z,1);
 assert.ok(contactBoundary(surface,{line:[V(1,-2,0),V(1,2,0)]}).reason);
 assert.ok(contactBoundary(surface,{line:[V(1,3,10),V(1,3,0)]}).reason);
});
test('oblique shielding planes intersect at a real line, near-parallel cases are rejected',()=>{
 const b=contactBoundary(surface,{plane:{point:V(2,2,2),normal:V(-1,0,1)}});
 near(b.distance,1);near(b.foot.z,1);near(b.foot.x,1);near(b.line.x,0);
 assert.ok(contactBoundary(surface,{plane:surface}).reason);
});
test('contact diameter, worst-case shift, coverage side and limits',()=>{
 const r=coverageCheck(1.3,2,.5,true);
 near(r.nominal,.3);near(r.residual,-.2);near(r.exposure,.2);
 assert.equal(coverageCheck(1,.5,.75,true).status,'limit');
 assert.equal(coverageCheck(1,.5,2,true).exposure,.5);
 assert.equal(coverageCheck(1,.5,0,true).status,'margin');
 assert.equal(coverageCheck(1,.5,'',true).status,undefined);
 assert.equal(coverageCheck(1,.5,0,false).status,undefined);
 for(const d of [-1,NaN,Infinity,null,0,'','abc'])assert.equal(coverageCheck(1,d,1,true).status,undefined);
 for(const p of contactCircle(surface,.72)){near(p.z,1);near(surface.point.distanceTo(p),.72)}
});

