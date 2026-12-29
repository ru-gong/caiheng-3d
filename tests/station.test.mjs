import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import * as T from '../vendor/three/build/three.module.js';
import {createStepScene} from '../model-import.js';
import {sectionMeshes} from '../inspect-geometry.js';
import {stationInput,scanStations,stationFindings,stationMass} from '../station-geometry.js';
import {stationChart,aroundStation} from '../station-chart.js';

const x=[1,0,0],z=[0,0,1],noop=()=>{};
const near=(a,b,eps=1e-7)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=eps,`${a} vs ${b} (±${eps})`);
function part(g,matrix=new T.Matrix4()) {
  const mesh=new T.Mesh(g);mesh.matrixAutoUpdate=false;mesh.matrix.copy(matrix);mesh.updateMatrixWorld(true);
  return {mesh,matrix:matrix.clone()};
}
const rect=()=>new T.BoxGeometry(10,4,120);
const vecs=pts=>pts.map(p=>new T.Vector2(...p));
function profile(points,holes=[],depth=8) {
  const s=new T.Shape(vecs(points));s.holes.push(...holes);
  return new T.ExtrudeGeometry(s,{depth,steps:1,bevelEnabled:false});
}
const slot=(offset,width)=>profile([[0,0],[1000,0],[1000,15],[offset+width,15],
  [offset+width,5],[offset,5],[offset,15],[0,15]]);
const scan=(p,direction,options={})=>scanStations(stationInput(p),direction,{yieldControl:noop,...options});
const regular=r=>r.samples.filter(s=>s.type==='uniform');
const span=r=>[0,r.length];
async function compare(p,r,i,tol=.00001) {
  const s=r.samples[i],plane=new T.Plane(new T.Vector3(...r.normal),s.constant);
  const cut=await sectionMeshes([p],plane,{yieldControl:noop});
  assert.equal(cut.closedParts,1);assert.equal(cut.truncated,false);
  near(cut.area,s.area,tol);near(cut.perimeter,s.perimeter,tol);
  near(cut.width,s.width,tol);near(cut.height,s.height,tol);
}

test('Regular stations, dense ends, directed coordinates and kg/m conversion',async()=>{
  for(const count of [41,81,101]) {
    const p=part(rect(),new T.Matrix4().makeTranslation(21,-30,150));
    const {report:r,section}=await scan(p,[0,0,8],{count});
    assert.deepEqual(r.normal,z);near(r.start,90);near(r.end,210);near(r.length,120);
    assert.equal(regular(r).length,count);
    assert.ok(r.samples[0].offset<.02&&r.samples.at(-1).offset>119.98);
    assert.equal(r.samples[0].type,'end');assert.equal(r.samples.at(-1).type,'end');
    const a=stationFindings(r,.1);
    assert.equal(a.flagged,0);assert.equal(a.peak,a.typical);assert.equal(a.changed,0);
    near(r.average,40);near(r.reference.area,40);near(r.samples[a.typical].offset,60);
    for(const [i,s] of r.samples.entries()){
      assert.ok(!i||s.offset>r.samples[i-1].offset);
      near(s.area,40);near(s.perimeter,28);near(s.width,10);near(s.height,4);near(s.shift,0);
      near(s.constant,-r.start-s.offset);
    }
    assert.equal(section(0).length,r.samples[0].segments*4);assert.equal(section(-1),null);
    await compare(p,r,a.typical);
  }
  near(stationMass(40,2.70),.108);near(stationMass(120,'2.70'),.324);
  for(const d of [-1,0,NaN,Infinity,101,'',{},false,null])assert.equal(stationMass(120,d),null);
  assert.equal(stationMass(null,2.7),null);assert.equal(stationMass(0,2.7),null);
});

test('Hollow sections subtract the void, count both boundaries and preserve a thin web',async()=>{
  const p=part(profile([[0,0],[100,0],[100,50],[0,50]],
    [new T.Path(vecs([[2,2],[2,48],[98,48],[98,2]]))],1200));
  const {report:r,section}=await scan(p,z),a=stationFindings(r);
  assert.equal(a.flagged,0);near(r.reference.area,5000-96*46);near(r.average,584);
  near(r.reference.perimeter,300+2*(96+46));near(stationMass(r.reference.area,2.7),1.5768);
  const lines=section(a.typical);
  let signed=0;
  for(let j=0;j<lines.length;j+=4)signed+=lines[j]*lines[j+3]-lines[j+1]*lines[j+2];
  near(Math.abs(signed*.5),584,.0001);
  await compare(p,r,a.typical);
});

test('Additional geometry probes catch narrow slots missed by every uniform sample',async()=>{
  for(const width of [.01,.11,2])for(const sign of [-1,1]) {
    const p=part(slot(61,width)),{report:r}=await scan(p,[sign,0,0]),a=stationFindings(r);
    assert.ok(regular(r).every(s=>Math.abs(s.area-120)<1e-6));
    assert.ok(a.flagged>=1);assert.equal(a.bands.length,1);
    near(r.reference.area,120);near(r.average,120-.08*width,1e-6);
    const s=r.samples[a.minimum];
    assert.equal(s.type,'feature');near(s.area,40);near(s.perimeter,26);
    const world=-s.constant/sign;
    assert.ok(world>61&&world<61+width);near(world,sign===1?s.offset:1000-s.offset);
    assert.equal(a.findings[a.peak].subject,'截面减小');
    await compare(p,r,a.minimum);
  }
});

test('Transverse bore, end machining and equal-area offset all trigger review',async()=>{
  const hole=new T.Path();hole.absarc(62.7,7,.4,0,Math.PI*2,true);
  const p=part(profile([[0,0],[1000,0],[1000,15],[0,15]],[hole]));
  const {report:r}=await scan(p,x),a=stationFindings(r);
  assert.equal(a.changed,0);assert.ok(a.flagged>0);
  near(r.samples[a.minimum].area,120-8*.8,.003);
  assert.equal(a.findings[a.peak].subject,'周长增大');
  // The main contour welds nearly coincident nodes, the scan integrates
  // individual segments. Allow that tolerance on a 1 m bar with a Ø0.8 bore.
  await compare(p,r,a.minimum,.002);
  const shoulder=part(profile([[0,0],[1000,0],[1000,15],[.1,15],[.1,5],[0,5]]));
  const {report:e}=await scan(shoulder,x),b=stationFindings(e);
  assert.ok(e.samples[b.minimum].offset<.1);near(e.samples[b.minimum].area,40);
  const shifted=part(profile([[0,0],[60,0],[61,2],[63,2],[64,0],[1000,0],
    [1000,15],[64,15],[63,17],[61,17],[60,15],[0,15]]));
  const {report:t}=await scan(shifted,x),c=stationFindings(t);
  assert.ok(t.samples.every(s=>Math.abs(s.area-120)<1e-7&&Math.abs(s.perimeter-46)<1e-7));
  near(t.samples[c.peak].shift,2);assert.equal(c.findings[c.peak].subject,'形心偏移');
  assert.ok(c.flagged>0);assert.equal(stationFindings(t,15).flagged,0);
});

test('Original assembly pose, tilted mirrored instance, anisotropic scale and arbitrary direction',async()=>{
  const rotation=new T.Matrix4().makeRotationFromEuler(new T.Euler(.43,.63,1.21));
  const m=rotation.clone().scale(new T.Vector3(2,-3,1.5)).setPosition(1000004,-472951,342910);
  const p=part(rect(),m),axis=new T.Vector3(...z).transformDirection(m).toArray();
  p.mesh.matrixWorld.makeTranslation(100,200,300);
  const {report:r}=await scan(p,axis),a=stationFindings(r,.1);
  near(r.length,180);near(r.reference.area,240,1e-6);near(r.reference.perimeter,64);
  assert.equal(a.flagged,0);
  const point=new T.Vector3().setFromMatrixPosition(m);
  near(point.dot(new T.Vector3(...r.normal))+r.samples[a.typical].constant,0);
  p.mesh.matrixWorld.copy(m);
  await compare(p,r,a.typical);
  const skew=part(rect()),{report:t}=await scan(skew,[1,1,1]),c=stationFindings(t);
  assert.ok(c.changed>.8*c.regular);
  for(const i of [c.peak,c.minimum,c.typical,c.maximum])await compare(skew,t,i);
});

test('Unusable positions, invalid thresholds, budget limits and cancellation fail explicitly',async()=>{
  const p=part(rect()),input=stationInput(p);
  await assert.rejects(scan(p,[0,0,0]),/方向/);
  await assert.rejects(scan(p,z,{count:9}),/抽样/);
  await assert.rejects(scan(part(new T.PlaneGeometry()),z),/开口/);
  await assert.rejects(scanStations({...input,i:new Uint32Array([1,2,100000])},z),/网格/);
  await assert.rejects(scanStations({...input,p:{length:2400003}},z),/过密/);
  const invalid=stationInput(part(rect()));invalid.p[2]=NaN;
  await assert.rejects(scanStations(invalid,z),/无效/);
  assert.throws(()=>stationInput({}),/网格/);
  assert.throws(()=>stationFindings({},NaN),/阈值/);
  assert.equal(await scan(p,z,{cancelled:()=>true}),null);
  let tick=0;
  assert.equal(await scan(p,z,{cancelled:()=>tick>1,yieldControl:()=>tick++}),null);
});

test('Chart point selection, compressed local zoom, missing samples and gap markers',async()=>{
  const {report:r}=await scan(part(slot(61,.01)),x),a=stationFindings(r);
  const domain=aroundStation(r,a.minimum);
  assert.ok(domain[1]-domain[0]<.15*r.length);
  assert.ok(domain[0]>=0&&domain[1]<=r.length);
  for(const mode of ['area','perimeter','shift'])for(const d of [span(r),domain]){
    const plot=stationChart(r,a,mode,1,d,a.minimum),focus=plot.points.find(p=>p.index===a.minimum);
    assert.ok(focus);assert.equal(plot.nearest(focus.x,focus.y),a.minimum);
    assert.doesNotMatch(plot.markup,/NaN|Infinity|undefined/);
  }
  const {report:b}=await scan(part(rect()),z);
  b.samples[3].area=null;
  const before=stationFindings(b);
  assert.equal(before.peak,3);assert.equal(before.flagged,1);assert.equal(before.findings[3].dp,null);
  b.samples[15]={...b.samples[15],area:0,perimeter:0,cx:null,cy:null,shift:null,segments:0};
  const after=stationFindings(b);
  assert.equal(after.bands.length,2);assert.equal(after.findings[15].subject,'交线中断');
  assert.doesNotMatch(stationChart(b,after,'area',1,span(b),15).markup,/NaN|Infinity|undefined/);
});

test('Teaching STEP extrusion, flange and shaft cross-checked against independent main sections',async()=>{
  const occt=await createRequire(import.meta.url)('../vendor/occt/occt-import-js.js')();
  const raw=occt.ReadStepFile(fs.readFileSync(new URL('../assets/drive.step',import.meta.url)),
    {linearUnit:'millimeter',linearDeflectionType:'bounding_box_ratio',linearDeflection:.001,angularDeflection:.5});
  const root=createStepScene({root:raw.root,meshes:raw.meshes.map(m=>({name:m.name,
    positions:Float32Array.from(m.attributes.position.array),indices:Uint32Array.from(m.index.array)}))});
  root.updateMatrixWorld(true);
  const list=[];root.traverse(o=>{if(o.isMesh&&/^(H01|H02|R01)/.test(o.name))list.push(o);});
  assert.equal(list.length,3);
  for(const mesh of list) {
    const p={mesh,matrix:mesh.matrixWorld.clone()}, {report:r}=await scan(p,z);
    const a=stationFindings(r);assert.equal(r.invalid,0);
    if(mesh.name.startsWith('H01')) {
      near(r.length,80);near(r.reference.area,2961.930682,.002);near(stationMass(r.reference.area,2.7),7.997213,.00001);
      assert.equal(a.flagged,0);
      const {report:wrong}=await scan(p,x);
      assert.ok(stationFindings(wrong).changed>40);
    } else if(mesh.name.startsWith('H02')) {
      near(r.length,17);assert.ok(a.changed>60);near(r.reference.area,r.samples[a.typical].area);
    } else {
      near(r.length,125);assert.ok(a.flagged>0&&a.flagged<r.samples.length);
      assert.ok(a.bands.length>=2);
    }
    for(const i of new Set([a.peak,a.minimum,a.maximum,a.typical]))await compare(p,r,i,.003);
  }
});
