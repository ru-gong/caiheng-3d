import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import * as T from '../vendor/three/build/three.module.js';
import {createStepScene} from '../model-import.js';
import {computeClearance,checkClearanceSize} from '../clearance-geometry.js';
import {closestTriangles} from '../clearance-triangles.js';

const tri=[[0,0,0],[6,0,0],[0,8,0]];
const point=(...p)=>[p,p,p],line=(a,b)=>[a,b,a];
const V=p=>new T.Vector3(...p);
const near=(a,b,eps=1e-9)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=eps,`${a} vs ${b} ± ${eps}`);
const nearPoint=(a,b,eps=1e-9)=>near(V(a).distanceTo(V(b)),0,eps);
function flat(t){return {p:new Float64Array(t.flat()),m:new T.Matrix4().elements};}
function raw(g,t=[0,0,0],rot=[0,0,0],scale=[1,1,1]){
  const m=new T.Matrix4().makeRotationFromEuler(new T.Euler(...rot)).scale(V(scale)).setPosition(...t);
  return {p:g.attributes.position.array,i:g.index?.array,m:m.elements};
}
const cube=(d,t)=>raw(new T.BoxGeometry(d,d,d),t);
function face(g,id){
  const m=new T.Matrix4().fromArray(g.m);
  return [0,1,2].map(k=>{
    const i=id*3+k;
    return new T.Vector3().fromArray(g.p,3*(g.i?g.i[i]:i)).applyMatrix4(m).toArray();
  });
}
function on(t,p,tol){
  const a=V(t[0]),b=V(t[1]),c=V(t[2]),q=V(p);
  const f=new T.Triangle(a,b,c),d=f.getArea()>1e-14?
    f.closestPointToPoint(q,new T.Vector3()).distanceTo(q):
    Math.min(...[[a,b],[b,c],[a,c]].map(([u,v])=>u.equals(v)?u.distanceTo(q):
      new T.Line3(u,v).closestPointToPoint(q,true,new T.Vector3()).distanceTo(q)));
  near(d,0,tol);
}
function checkPair(a,b,d,tol=1e-9) {
  for(const [x,y] of [[a,b],[b,a],[[a[2],a[1],a[0]],[b[1],b[2],b[0]]]]){
    const r=closestTriangles(x,y);
    near(r.distance,d,tol);on(x,r.pointA,tol);on(y,r.pointB,tol);
    near(V(r.pointA).distanceTo(V(r.pointB)),r.distance,tol);
    if(d===0)assert.equal(r.distance,0);
  }
}
function verify(r,a,b,d,tol=1e-8){
  assert.ok(r.complete);assert.equal(r.reason,'');
  near(r.distance,d,tol);near(r.lower,d,tol);near(r.upper,d,tol);
  on(face(a,r.triangleA),r.pointA,tol);on(face(b,r.triangleB),r.pointB,tol);
  near(V(r.pointA).distanceTo(V(r.pointB)),r.distance,tol);
}

test('Face projection, vertex-edge, corner and interior skew edge witnesses',()=>{
  checkPair(tri,[[1,1,.25],[2,1,3],[1,2,4]],.25);
  checkPair(tri,point(3,4,7),7);
  checkPair(tri,point(8,0,1),Math.sqrt(5));
  checkPair(tri,point(1,-3,4),5);
  checkPair(tri,point(-1,-2,-2),3);
  const a=[[-3,0,0],[3,0,0],[0,-2,-1]],b=[[0,-4,.02],[0,4,.02],[2,0,1]];
  checkPair(a,b,.02);
  const r=closestTriangles(a,b);nearPoint(r.pointA,[0,0,0]);nearPoint(r.pointB,[0,0,.02]);
});

test('Face penetration, coplanar containment, crossing without an interior vertex, edge and point contact',()=>{
  checkPair(tri,[[1,1,-4],[1,1,1],[1,2,5]],0);
  checkPair(tri,[[1,1,0],[2,1,0],[1,2,0]],0);
  checkPair([[-2,-1,0],[2,-1,0],[0,2,0]],[[0,-2,0],[2,1,0],[-2,1,0]],0);
  checkPair(tri,[[6,0,0],[0,8,0],[7,9,0]],0);
  checkPair(tri,[[6,0,0],[9,-1,3],[8,0,0]],0);
  checkPair(tri,line([1,1,-1],[1,1,2]),0);
  checkPair(tri,[[7,0,0],[10,1,0],[7,2,0]],1);
  checkPair(tri,tri,0);
  const tilted=tri.map(([x,y])=>[x,y,x+y+3]);
  checkPair(tilted,point(1,1,5),0);
});

test('Collapsed points and segments, exact collinearity, thin triangles and near-parallel edges',()=>{
  checkPair(point(1,2,3),point(4,6,3),5);
  checkPair(point(-1,0,0),line([-5,0,0],[6,0,0]),0);
  checkPair(line([0,0,0],[99,231,165]),point(3,7,5),0);
  checkPair(line([0,0,0],[4,0,0]),line([2,0,0],[8,0,0]),0);
  checkPair(line([0,0,0],[4,0,0]),line([7,0,0],[8,0,0]),3);
  checkPair(line([0,0,0],[4,0,0]),line([2,1,0],[8,1,0]),1);
  const edge=line([-25,-30,0],[25,30,0]);
  for(const tilt of [1e-6,1e-9,1e-12]) {
    const a=line([-25+tilt,-30-tilt,0],[25-tilt,30+tilt,0]);
    const b=line([-25+tilt,-30-tilt,.001],[25-tilt,30+tilt,.001]);
    checkPair(edge,a,0);nearPoint(closestTriangles(edge,a).pointA,[0,0,0],1e-8);
    checkPair(edge,b,.001);
  }
  // Direct analytical projection. Dot-product barycentrics in Three's
  // closestPointToPoint lose precision on this 10,000,000:1 aspect ratio.
  const thin=closestTriangles([[0,0,0],[1,0,0],[.5,1e-7,0]],point(.25,1e-9,1e-5));
  near(thin.distance,1e-5,1e-15);nearPoint(thin.pointA,[.25,1e-9,0],1e-15);
});

test('Positive sub-micron gaps stay distinct from contact; indexed and unindexed open shells',()=>{
  for(const d of [.01,.00002,1e-9,1e-14]) {
    const high=tri.map(([x,y])=>[x,y,d]),a=flat(tri),b=flat(high);
    const r=computeClearance(a,b);
    verify(r,a,b,d);assert.ok(r.distance>0);near(r.distance,d,d*1e-9);
  }
  const p=raw(new T.PlaneGeometry(40,80));
  const q=raw(new T.PlaneGeometry(6,12).toNonIndexed(),[5,3,.003]);
  verify(computeClearance(p,q),p,q,.003);
  const r=raw(new T.PlaneGeometry(9,12),[0,0,0],[Math.PI/2,0,0]);
  verify(computeClearance(p,r),p,r,0);
});

test('AABB overlap alone, full containment, contact and shifted assembly are distinct',()=>{
  const a=cube(10,[0,0,0]);
  for(const [size,offset,d] of [[4,[0,0,0],3],[10,[10,0,0],0],[10,[6,3,2],0],
    [10,[10.00002,0,0],.00002],[10,[13,14,0],5],[10,[13,14,22],13]]) {
    const b=cube(size,offset);
    verify(computeClearance(a,b),a,b,d);
  }
  const x=raw(new T.BoxGeometry(4,8,2),[1e7+21,-2e7,3e7],[.12,.29,.36],[-1.25,.5,2]);
  const dir=new T.Vector3(0,0,1).transformDirection(new T.Matrix4().fromArray(x.m));
  const y=raw(new T.BoxGeometry(4,8,2),V([1e7+21,-2e7,3e7]).addScaledVector(dir,4.0023).toArray(),
    [.12,.29,.36],[-1.25,.5,2]);
  verify(computeClearance(x,y),x,y,.0023,2e-8);
});

test('A shaft inside an open tube has a positive faceted surface clearance',()=>{
  const n=96;
  const tube=raw(new T.CylinderGeometry(15,15,50,n,1,true));
  const shaft=raw(new T.CylinderGeometry(14.9,14.9,80,n,1,true));
  const r=computeClearance(tube,shaft);
  verify(r,tube,shaft,.1*Math.cos(Math.PI/n),.00001);
  assert.ok(r.tested<r.triangles[0]*r.triangles[1]/4);
  const inside=raw(new T.CylinderGeometry(15,15,80,n,1,true),[.2,0,0]);
  verify(computeClearance(tube,inside),tube,inside,0);
});

test('Shared rigid frame keeps rotated parallel planes tight and leaves shear in the original world metric',()=>{
  const g=new T.PlaneGeometry(180,125,48,48),rot=[.62,.173,.82],shift=[100,400,550];
  const normal=new T.Vector3(0,0,1).applyEuler(new T.Euler(...rot));
  const a=raw(g,shift,rot,[-2,1,1]),b=raw(g,V(shift).addScaledVector(normal,.03).toArray(),rot,[-2,1,1]);
  const r=computeClearance(a,b);
  verify(r,a,b,.03);assert.ok(r.tested<20);
  const one=flat(tri),two=flat(tri);
  one.m[2]=1;two.m[2]=1;two.m[14]=.1;
  verify(computeClearance(one,two),one,two,.1/Math.SQRT2);
});

test('Bounded tree traversal matches exhaustive triangle pairs, including unordered point clouds and budgets',()=>{
  let seed=9948;
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const triple=s=>[rand()*s,rand()*s,rand()*s];
  function source(offset,n) {
    const xyz=[];
    for(let i=0;i<n;i++){
      const center=triple(14),size=.01+rand()*6;
      for(let k=0;k<3;k++)xyz.push(...triple(size).map((x,j)=>x+center[j]));
    }
    const p=new Float64Array(xyz);
    const m=new T.Matrix4().makeRotationFromEuler(new T.Euler(...triple(.4))).setPosition(...offset).elements;
    return {p,m};
  }
  let tested=0,count=0,zeros=0;
  for(let j=0;j<24;j++){
    const a=source(triple(2),13+j%7),b=source(triple(j%2?42:4),17+j%13);
    let min=Infinity;
    for(let l=0;l<a.p.length/9;l++)for(let r=0;r<b.p.length/9;r++){
      min=Math.min(min,closestTriangles(face(a,l),face(b,r)).distance);count++;
    }
    if(!min)zeros++;
    const result=computeClearance(a,b);verify(result,a,b,min);tested+=result.tested;
    const first=computeClearance(a,b,{maxPairs:2,maxVisits:8});
    assert.ok(first.lower<=min+1e-9&&first.upper>=min-1e-9);
  }
  assert.ok(zeros>0&&zeros<24);assert.ok(tested<count/3);
});

test('Invalid transforms, malformed indices, cancellation, memory and elapsed-time limits',()=>{
  const a=flat(tri),b=flat(tri.map(([x,y])=>[x,y,4]));
  for(const i of [new Uint32Array([0,1,3]),new Float64Array([0,1,1.2]),new Uint32Array(2)])
    assert.throws(()=>computeClearance({...a,i},b),/无效/);
  assert.throws(()=>computeClearance({...a,m:[...a.m.slice(0,15),2]},b),/无效/);
  assert.throws(()=>computeClearance({...a,p:[NaN,0,0,0,0,0,0,0,0]},b),/无效/);
  assert.throws(()=>checkClearanceSize([a,{p:{length:3600000},m:b.m}],true),/过大/);
  assert.throws(()=>computeClearance(a,b,{cancelled:()=>true}),{name:'AbortError'});
  let calls=0;
  assert.throws(()=>computeClearance(a,b,{cancelled:()=>++calls>2}),{name:'AbortError'});
  const outer=cube(10,[0,0,0]),other=cube(10,[13,14,0]);
  let tick=0;
  for(const options of [{maxPairs:1},{maxVisits:0},{now:()=>tick++,timeLimitMs:7}]) {
    const r=computeClearance(outer,other,options);
    assert.equal(r.complete,false);assert.ok(r.reason);
    assert.equal(r.distance,null);assert.equal(r.pointA,null);assert.equal(r.pointB,null);
    assert.ok(r.lower<=5&&r.upper>=5);
  }
  assert.throws(()=>computeClearance(a,b,{timeLimitMs:0}),/预算/);
});

test('Offline teaching STEP contact, 2 mm housing gap and radial faceting error',async()=>{
  const occt=await createRequire(import.meta.url)('../vendor/occt/occt-import-js.js')();
  const r=occt.ReadStepFile(fs.readFileSync(new URL('../assets/drive.step',import.meta.url)),{
    linearUnit:'millimeter',linearDeflectionType:'bounding_box_ratio',linearDeflection:.001,angularDeflection:.32
  });
  const root=createStepScene({root:r.root,meshes:r.meshes.map(m=>({name:m.name,
    positions:Float32Array.from(m.attributes.position.array),indices:Uint32Array.from(m.index.array)}))});
  root.updateMatrixWorld(true);
  const meshes={};
  root.traverse(o=>{if(o.isMesh)meshes[o.name.split(' ')[0]]={p:o.geometry.attributes.position.array,
    i:o.geometry.index.array,m:o.matrixWorld.elements};});
  for(const [l,r,d] of [['H01','H02',2],['H01','S01',0],['B01','S04',2.3],['R03','R04',5.73635483]]){
    const a=meshes[l],b=meshes[r],result=computeClearance(a,b);
    verify(result,a,b,d,1e-5);
    assert.ok(result.tested<result.triangles[0]*result.triangles[1]/20);
  }
});
