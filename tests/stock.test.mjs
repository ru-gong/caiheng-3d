import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import * as T from '../vendor/three/build/three.module.js';
import {createStepScene} from '../model-import.js';
import {measureMesh} from '../procurement-geometry.js';
import {compareStocks} from '../stock.js';
import {stockInput,solveStock,stockProposal,stockQuote,verifyStock,stockVolume,outward,
  rectangleDirection,circleCenter,normalizeAxis} from '../stock-geometry.js';

const V=(...v)=>new T.Vector3(...v);
const near=(a,b,eps=1e-7)=>assert.ok(Math.abs(a-b)<eps,`${a} differs from ${b}`);
const make=(g,m=new T.Matrix4())=>{
  const mesh=new T.Mesh(g);mesh.matrixAutoUpdate=false;mesh.matrix.copy(m);mesh.updateMatrixWorld(true);
  return {mesh,matrix:m.clone(),name:'Stock fixture',id:0};
};
const pose=()=>new T.Matrix4().makeRotationFromEuler(new T.Euler(.36,1.156,.45)).setPosition(29,-31,19);
const config={side:.7,end:1.25,density:2.7,price:20};
function assertCovered(part,candidate,quote) {
  const record=stockProposal(part,candidate,quote);
  assert.ok(verifyStock(part,record),candidate.label);
  const [u,v,w]=record.basis.map(row=>V(...row)),center=V(...record.center);
  near(u.clone().cross(v).dot(w),1);
  const points=part.mesh.geometry.getAttribute('position');
  // Independent Three.js transform and basis projection, including unused
  // vertices. Check both the unpadded fit and the purchased dimensions.
  const p=V(),max=[0,0,0];
  for(let j=0;j<points.count;j++){
    p.fromBufferAttribute(points,j).applyMatrix4(part.matrix).sub(center);
    const a=Math.abs(p.dot(u)),b=Math.abs(p.dot(v)),c=Math.abs(p.dot(w));
    if(record.kind==='round')max[0]=max[1]=Math.max(max[0],2*Math.hypot(a,b));
    else {max[0]=Math.max(max[0],2*a);max[1]=Math.max(max[1],2*b);}
    max[2]=Math.max(max[2],2*c);
  }
  for(let j=0;j<3;j++){
    near(max[j],record.core[j],1e-7);
    assert.ok(record.size[j]+1e-9>=max[j]+2*record.allowance[j]);
    assert.ok(record.size[j]-max[j]-2*record.allowance[j]<.001000001);
  }
}
async function run(part,options={},cost=config) {
  const result=await solveStock(stockInput(part),options);
  const comparison=compareStocks(result.candidates,cost);
  for(const row of comparison.rows)assertCovered(part,row.candidate,row.quote);
  return {...comparison,stats:result.stats};
}

test('Rotated box: orientation savings and full coverage use original assembly placement',async()=>{
  const part=make(new T.BoxGeometry(12,40,120),pose());
  part.mesh.matrix.makeTranslation(150,200,-700);part.mesh.updateMatrixWorld(true);
  const result=await run(part,{}, {volume:57.6,density:2.7,price:20});
  const best=result.box[0];
  near(result.base.quote.cm3,520.483755,.0001);
  near(best.quote.cm3,57.6,.01);assert.ok(best.quote.utilization>99.9);
  best.candidate.core.slice().sort((a,b)=>a-b).forEach((x,i)=>near(x,[12,40,120][i]));
  near(best.quote.kg,best.quote.cm3*2.7/1000);near(best.quote.cost,best.quote.kg*20);
  assert.ok(result.round[0].quote.mm3>best.quote.mm3);
});
test('Embedded rotations, reflected and scaled transforms and a remote assembly origin',async()=>{
  const g=new T.BoxGeometry(9,17,50).rotateZ(.327).rotateX(.412).rotateY(.812);
  const m=pose().scale(V(-1,1,1)).setPosition(2e7,3e7,-1e7);
  const r=await run(make(g,m));
  near(r.box[0].candidate.core.reduce((n,v)=>n*v,1)/1000,9*17*50/1000,.00003);
  r.box[0].candidate.core.slice().sort((a,b)=>a-b).forEach((v,i)=>near(v,[9,17,50][i],.0001));
  const scaled=await run(make(new T.BoxGeometry(10,6,20),pose().scale(V(-.5,2,3))));
  scaled.box[0].candidate.core.slice().sort((a,b)=>a-b).forEach((v,i)=>near(v,[5,12,60][i]));
});

test('Round stock: a rotated open tube, user axis and radial versus axial allowances',async()=>{
  for(const open of [false,true]){
    const g=new T.CylinderGeometry(10,10,100,48,1,open).rotateX(.413).rotateY(.841).translate(6.2,-8,1);
    const part=make(g,pose()),result=await run(part,{axis:[-2,2,3]});
    assert.equal(result.custom.length,2);
    const best=result.round[0];
    near(best.candidate.core[0],20,.0001);near(best.candidate.core[2],100,.0001);
    assert.ok(best.quote.size[0]>=21.399&&best.quote.size[0]<=21.402);
    assert.ok(best.quote.size[2]>=102.499&&best.quote.size[2]<=102.502);
    near(best.quote.mm3,Math.PI*best.quote.size[0]**2*best.quote.size[2]/4);
    assert.equal(best.quote.utilization,null);
    result.custom.forEach(row=>near(V(...row.candidate.axis).dot(V(-2,2,3).normalize()),1));
  }
});
test('Projected cylinder centre follows its outer support despite asymmetric internal machining',async()=>{
  const s=new T.Shape(),hole=new T.Path();
  s.absarc(0,0,14,0,2*Math.PI,false);hole.absarc(9,0,3,0,2*Math.PI,true);s.holes.push(hole);
  const part=make(new T.ExtrudeGeometry(s,{bevelEnabled:false,depth:90,curveSegments:32}),pose());
  const axis=V(0,0,1).transformDirection(part.matrix).toArray();
  const result=await run(part,{axis,onlyAxis:true});
  const bar=result.round[0].candidate;
  near(bar.core[0],28,.00001);near(bar.core[2],90,.00001);
  near(V(...bar.center).distanceTo(V(0,0,45).applyMatrix4(part.matrix)),0,.00001);
});
test('Sampled orientation proposals retain a single extreme unindexed vertex',async()=>{
  const source=new T.BoxGeometry(10,6,80);
  const raw=source.getAttribute('position').array;
  const p=new Float32Array(3*8003);
  for(let j=0;j<p.length;j++)p[j]=raw[j%raw.length];
  p.set([36.5,-9.7,5.6],p.length-3);
  source.setAttribute('position',new T.BufferAttribute(p,3));
  const m=pose().makeTranslation(-30,20,40),part=make(source,m);
  const r=await run(part,{axis:[0,0,1]});
  assert.ok(r.stats.sampled);near(r.base.candidate.core[0],41.5);
  for(const c of r.custom)assert.ok(c.quote.size[0]>41);
  assert.equal(source.attributes.position.array.byteLength,p.byteLength);
});

test('Gross material, utilisation and ex-tax differences remain distinct. Missing inputs are not zero',()=>{
  const box={core:[20,30,100],kind:'box'};
  const q=stockQuote(box,{volume:50,density:2.7,price:24});
  near(q.cm3,60);near(q.kg,.162);near(q.cost,3.888);near(q.utilization,500/6);
  assert.equal(stockQuote(box,{price:25,density:''}).cost,null);
  assert.equal(stockQuote(box,{density:2.7,price:null}).cost,null);
  assert.equal(stockQuote(box,{density:2.7,price:0}).cost,0);
  assert.equal(stockQuote(box,{volume:null}).utilization,null);
  assert.equal(stockQuote(box,{volume:61}).conflict,true);
  assert.equal(stockQuote(box,{side:-1}),null);assert.equal(stockQuote(box,{end:''}),null);
  assert.equal(stockVolume('round',[10,11,30]),null);
  assert.equal(stockVolume('other',[10,10,30]),null);
  for(const x of [0,1e-9,.001,1.234001,4.01,9.123,100.0010000000001]) {
    const up=outward(x);assert.ok(up>=x&&up-x<.00100001);
  }
});
test('Commercial steps preserve single-side margins, detect near-boundary jumps and keep old fixed-step plans',async()=>{
  const bar={kind:'round',core:[22.0000005,22.0000005,125.01]};
  const coarse=stockQuote(bar,{crossStep:1,lengthStep:5,end:.2});
  assert.deepEqual(coarse.size,[23,23,130]);
  assert.equal(coarse.warnings.length,1);
  assert.equal(coarse.warnings[0].required,22.0000005);
  assert.equal(coarse.warnings[0].next,23);
  assert.deepEqual(stockQuote(bar).size,[22.001,22.001,125.01]);
  const eps=22+Number.EPSILON*32;
  assert.ok(outward(eps,1)>=eps&&outward(eps,1)<22.000001);
  assert.equal(outward(22,1),22);assert.equal(outward(22.0000005,1),23);
  assert.equal(outward(22.01,.1),22.1);assert.equal(outward(22.51,.5),23);
  assert.equal(stockQuote(bar,{crossStep:0}),null);
  const part=make(new T.BoxGeometry(10,22,31));
  const r=await run(part);
  const c=r.base.candidate;
  const q=stockQuote(c,{side:.2,end:.3,crossStep:2,lengthStep:5});
  assert.deepEqual(q.size,[12,24,35]);
  const current=stockProposal(part,c,q);
  assert.ok(verifyStock(part,current));
  assert.equal(verifyStock(part,{...current,size:[14,24,35]}),false);
  assert.equal(verifyStock(part,{...current,crossStep:5}),false);
  assert.equal(verifyStock(part,{...current,lengthStep:1}),false);
  assert.equal(verifyStock(part,{...current,lengthStep:null}),false);
  const old=stockProposal(part,c,stockQuote(c,{side:.2,end:.3}));
  delete old.crossStep;delete old.lengthStep;assert.ok(verifyStock(part,old));
  assert.equal(verifyStock(part,{...old,size:[11,23,32]}),false);
});
test('Invalid axes, malformed triangles, non-finite world coordinates and cancellation fail closed',async()=>{
  const part=make(new T.BoxGeometry(10,20,30)),input=stockInput(part,{copy:true});
  for(const axis of [[0,0,0],[0,1],[0,0,NaN],['2',0,0]]){
    assert.equal(normalizeAxis(axis),null);
    await assert.rejects(()=>solveStock(input,{axis}),/向量|方向/);
  }
  assert.equal(await solveStock(input,{cancelled:()=>true}),null);
  let halted=false;
  assert.equal(await solveStock(input,{cancelled:()=>halted,yieldControl:async()=>{halted=true;}}),null);
  const other=stockInput(part,{copy:true});other.i[0]=999;
  await assert.rejects(()=>solveStock(other),/网格/);
  input.p[0]=NaN;await assert.rejects(()=>solveStock(input),/网格/);
  const untouched=stockInput(part);assert.ok(Number.isFinite(untouched.p[0]));
  part.matrix.elements[15]=0;assert.throws(()=>stockInput(part),/网格/);
});
test('Saved stock cannot shrink or move, alter the right-handed frame or substitute a different part',async()=>{
  const p=make(new T.BoxGeometry(8,15,20)),r=await run(p);
  const other=make(new T.BoxGeometry(8,15,20),pose());
  for(const row of [r.box[0],r.round[0]]){
    const {part,...snapshot}=stockProposal(p,row.candidate,row.quote);
    const saved=()=>JSON.parse(JSON.stringify(snapshot));
    assert.ok(verifyStock(p,saved()));assert.equal(verifyStock(other,saved()),false);
    for(const edit of [
      x=>x.center[0]+=1,x=>x.size[1]=.001,x=>x.basis[0]=x.basis[1],x=>x.basis[0]=x.basis[0].map(v=>-v),
      x=>x.axis=[1,1,1],x=>x.core[0]+=.01,x=>x.allowance[0]=-1,x=>x.allowance[2]=5,
      x=>x.kind='oval',x=>x.size[0]=null,x=>x.center[1]=Infinity
    ]){const invalid=saved();edit(invalid);assert.equal(verifyStock(p,invalid),false);}
  }
});

test('Calipers and circular fit agree with independent edge and support enumeration',()=>{
  let seed=9171;
  function rand(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;}
  const area=(poly,[x,y])=>{
    const span=(a,b)=>{const v=poly.map(p=>a*p[0]+b*p[1]);return Math.max(...v)-Math.min(...v);};
    return span(x,y)*span(-y,x);
  };
  for(let i=0;i<80;i++){
    const n=4+Math.floor(rand()*10),p=[];
    for(let j=0;j<n;j++){
      const a=(j+rand()*.8)*Math.PI*2/n;
      p.push([7*Math.cos(a)+.7*Math.sin(a)+1.2,3*Math.sin(a)-2.9]);
    }
    let best=Infinity,r2=Infinity;
    const bound=(x,y)=>Math.max(...p.map(([a,b])=>(x-a)**2+(y-b)**2));
    for(let j=0;j<n;j++) {
      const [x,y]=p[j],[a,b]=p[(j+1)%n],len=Math.hypot(x-a,y-b);
      best=Math.min(best,area(p,[(x-a)/len,(y-b)/len]));
      for(let k=0;k<j;k++){
        const [X,Y]=p[k],m=X-x,s=Y-y;
        r2=Math.min(r2,bound((x+X)/2,(y+Y)/2));
        for(let h=0;h<k;h++){
          const u=p[h][0]-x,v=p[h][1]-y,d=2*(m*v-s*u);
          if(Math.abs(d)<1e-10)continue;
          r2=Math.min(r2,bound(x+((m*m+s*s)*v-(u*u+v*v)*s)/d,y+((u*u+v*v)*m-(m*m+s*s)*u)/d));
        }
      }
    }
    near(area(p,rectangleDirection(p)),best,1e-8);
    near(bound(...circleCenter(p)),r2,1e-8);
  }
});

test('Offline teaching STEP housing and shaft, original and tilted as an assembly',async()=>{
  const occt=await createRequire(import.meta.url)('../vendor/occt/occt-import-js.js')();
  const raw=occt.ReadStepFile(fs.readFileSync(new URL('../assets/drive.step',import.meta.url)),
    {linearUnit:'millimeter',linearDeflectionType:'bounding_box_ratio',linearDeflection:.001,angularDeflection:.5});
  const root=createStepScene({root:raw.root,meshes:raw.meshes.map(m=>({name:m.name,
    positions:Float32Array.from(m.attributes.position.array),indices:Uint32Array.from(m.index.array)}))});
  root.updateMatrixWorld(true);
  const list=[];root.traverse(o=>{if(o.isMesh&&/^(H01|H02|R01)/.test(o.name))list.push(o);});
  assert.equal(list.length,3);
  for(const mesh of list) {
    const part={mesh,matrix:mesh.matrixWorld.clone()},tilt=new T.Matrix4().makeRotationFromEuler(new T.Euler(.43,.63,1.21));
    const volume=measureMesh(stockInput(part)).volume/1000;
    const original=await run(part,{}, {volume});
    part.matrix.premultiply(tilt);
    const tilted=await run(part,{}, {volume});
    const best=mesh.name.startsWith('R01')?'round':'box';
    const a=original[best][0].quote,b=tilted[best][0].quote;
    assert.ok(Math.abs(a.cm3/b.cm3-1)<.0002);
    assert.ok(tilted.base.quote.cm3>2.9*b.cm3);assert.ok(!b.conflict);
    if(best==='round'){near(b.size[0],22,.002);near(b.size[2],125,.002);}
  }
});
