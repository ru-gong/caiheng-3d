import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import * as T from '../vendor/three/build/three.module.js';
import {stockProfile,stockItem,compareSections,compareSupplier,verifyStep} from '../extrusion-compare.js';
import {designSection} from '../extrusion-shape.js';
import {extrusion} from '../extrusion-engine.js';

const X=[1,0,0],Y=[0,1,0],Z=[0,0,1];
function item(geo){
 const positions=geo.attributes.position.array;
 const indices=geo.index?.array??Uint32Array.from({length:positions.length/3},(_,i)=>i);
 return {positions,indices};
}
const source=(geo,root)=>stockItem({meshes:[item(geo)],root});
const box=(x=40,y=20,z=100)=>new T.BoxGeometry(x,y,z);
function prism(points,depth=100,holes=[]){
 const path=(p,pts)=>{
  p.moveTo(...pts[0]);for(const pt of pts.slice(1))p.lineTo(...pt);
  return p.closePath();
 };
 const outline=path(new T.Shape(),points);
 for(const pts of holes)outline.holes.push(path(new T.Path(),pts));
 return new T.ExtrudeGeometry(outline,{depth,bevelEnabled:false});
}
const solid=(geo,axis=Z)=>stockProfile(source(geo),axis);
const target=(projection,mask=0,skin=0)=>({projection,design:designSection(projection.shape,mask,skin),length:104,density:2.7});
const near=(x,y,d=1e-6)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<d,String(x)+' != '+y);
const regular=solid(box());
const rect=[[0,0],[40,0],[40,20],[0,20]];
const tube=(size=8)=>solid(prism(rect,100,[[[20-size/2,5],[20-size/2,15],[20+size/2,15],[20+size/2,5]]]));

test('profile mass uses the required cut, independently flags a short drawing, never counts kerf',()=>{
 const sub=target(regular),a=compareSections(sub,regular);
 assert.deepEqual([a.gap,a.allowance,a.covered,a.actual,a.endGap],[0,0,800,100,-4]);
 near(a.section,800);near(a.kgm,2.16);near(a.cutMass,224.64);near(a.cutVolume,83.2);
 assert.equal(a.focus.length,0);assert.ok(a.provided);assert.equal(a.missing,'');
 const longer=compareSections(sub,solid(box(40,20,6000)));
 assert.equal(longer.endGap,5896);near(longer.cutMass,a.cutMass);
 const unknown=compareSections({...sub,density:null,length:99},regular);
 for(const field of ['cut','cutMass','kgm','cutVolume','endGap'])assert.equal(unknown[field],null);
 near(unknown.section,800);near(unknown.gap,0);
 const zero=compareSections({...sub,density:0,design:null},regular);
 assert.equal(zero.kgm,null);assert.equal(zero.designArea,null);near(zero.cutVolume,83.2);
});
test('a wider blank can still cut through a rib; show exact missing groove and locator extent',()=>{
 const stock=solid(prism([[-1,-1],[41,-1],[41,21],[23,21],[23,16],[17,16],[17,21],[-1,21]]));
 const a=compareSections(target(regular),stock);
 assert.ok(a.section>regular.shape.section);near(a.gap,24);near(a.covered,776);near(a.allowance,0);
 assert.deepEqual(a.focus,[{kind:'part',extent:[-3,6,3,10],a:24}]);
 assert.match(a.missing,/M/);assert.equal(a.unmet,'');
});
test('Supplier overlay separates outside buildup from cavity reduction and ignores the filled cavity allowance',()=>{
 const q=tube(8);
 const compare=(outerSkin,innerSkin,mask=0)=>compareSections({...target(q),design:designSection(q.shape,mask,outerSkin,innerSkin)},q);
 const a=compare(.5,0),b=compare(0,1),c=compare(.5,1);
 near(a.gap+b.gap+c.gap,0);near(a.allowance,60+Math.PI/4,.015);
 near(b.allowance,8*10-6*8);near(c.allowance,a.allowance+b.allowance,.001);
 near(compare(.5,1,1).allowance,a.allowance+80,.001);
 near(compare(.5,0,1).allowance,compare(.5,1,1).allowance,.001);
 near(c.cutMass,a.cutMass);
});
test('Supplier overlay exposes the two offsets and end lengths separately on opening', {skip:!process.env.INSPECT_JSDOM},t=>{
 const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
 const w=new JSDOM('<body></body>').window;
 const old=globalThis.document;
 globalThis.document=w.document;
 t.after(()=>{globalThis.document=old;w.close()});
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
 const projection=tube(),design=designSection(projection.shape,0,.25,1);
 compareSupplier({part:{name:'tube'},projection,design,length:104,density:2.7,endA:1,endB:3});
 const lines=w.document.querySelector('.xc-data').textContent;
 assert.match(lines,/首端 \/ 尾端加长1 mm \/ 3 mm需锯坯长104 mm/);
 assert.match(lines,/外形余量 · 单边0\.25 mm内腔余量 · 单边1 mm/);
 w.document.querySelector('[data-action=close]').click();
 assert.ok(!w.document.querySelector('.xc-compare'));
});
test('hollow profiles retain through holes; hole fill or allowance must not double-count red area',()=>{
 const need=tube(8),stock=tube(12);
 const a=compareSections(target(need,1),stock);
 near(a.gap,40);near(a.allowance,80);near(a.covered,680);near(a.section,680);near(a.designArea,800);
 assert.deepEqual(a.focus.map(r=>r.kind),['part','part','allowance']);
 assert.ok(a.missing&&a.unmet);
 const b=compareSections(target(need),need);
 near(b.gap,0);near(b.allowance,0);near(b.covered,720);
 const c=compareSections(target(regular,0,1),regular);
 near(c.gap,0);near(c.allowance,120+Math.PI,.02);
 const d=compareSections(target(regular,0,1),solid(box(42,22)));
 near(d.gap,0);near(d.allowance,0);
});
test('centering, 90 degree turns, signed translations and fully separated profiles',()=>{
 const trans=solid(box(20,40).translate(-700,42,35));
 const a=compareSections(target(regular),trans);
 near(a.gap,400);near(a.covered,400);
 const b=compareSections(target(regular),trans,{degrees:90,u:1,v:2});
 near(b.covered,39*18);near(b.gap,98);assert.deepEqual(b.bounds,[-20,-10,21,12]);
 const c=compareSections(target(regular),trans,{degrees:-90});
 near(c.gap,0);
 const d=compareSections(target(regular),trans,{degrees:-90,u:-2});
 assert.deepEqual(d.focus[0].extent,[18,-10,20,10]);
 const e=compareSections(target(regular),regular,{v:25});
 near(e.gap,800);near(e.covered,0);assert.equal(e.provided,'');
 const f=compareSections(target(regular),regular,{degrees:30});
 near(f.gap+f.covered,800,.002);assert.ok(f.gap>0);
 assert.equal(compareSections(target(regular),regular).gap,0,'no input shape mutation');
});
test('reversing a stock axis mirrors an asymmetric profile as viewed from the other end',()=>{
 const shape=prism([[0,0],[40,0],[40,10],[10,10],[10,20],[0,20]]);
 const q=solid(shape),opposite=solid(shape,[0,0,-1]);
 near(compareSections(target(q),q).gap,0);
 near(compareSections(target(q),opposite).gap,100);
 const rot=shape.clone().rotateZ(-Math.PI/2);
 near(compareSections(target(q),solid(rot),{degrees:90}).gap,0);
});
test('all three stock axes and a custom rigid axis produce the same material and length',()=>{
 for(const [shape,axis] of [[box(100,40,20),X],[box(40,100,20),Y],[box(),Z]]){
  const a=solid(shape,axis);near(a.shape.section,800);near(a.dims[2],100);
 }
 const matrix=new T.Matrix4().makeRotationY(.25).setPosition(80,60,30);
 const axis=new T.Vector3(...Z).transformDirection(matrix).multiplyScalar(4).toArray();
 const candidate=source(box(),{matrix:matrix.elements,children:[{meshes:[0]}]});
 const q=stockProfile(candidate,axis);
 near(q.shape.section,800);near(q.dims[2],100);assert.throws(()=>stockProfile(candidate,Z),/等截面/);
});
test('one short notch far from both ends and all three slices still blocks use as uniform stock',()=>{
 const geo=prism([[0,0],[40,0],[40,7],[39.9,7],[39.9,7.03],[40,7.03],[40,100],[0,100]],20);
 const src=source(geo),q=extrusion([src.item],Y,src.volume);
 assert.deepEqual(q.areas,[800,800,800]);near(q.shape.section,800);
 assert.ok(Math.abs(src.volume/(800*100)-1)<.0001);
 assert.throws(()=>stockProfile(src,Y),/等截面/);
 // This same geometry is still valid as the finished component.
 near(compareSections(target(q),regular).gap,0);
 assert.throws(()=>solid(new T.CylinderGeometry(20,19,100,50),Y),/等截面/);
});
test('open, incomplete, repeated, scaled or excessive solids are rejected',()=>{
 const m=item(box());
 const rejected=(r,reason)=>assert.throws(()=>stockItem({meshes:[m],...r}),reason);
 rejected({meshes:[{...m,indices:m.indices.slice(3)}]},/开口/);
 rejected({meshes:[{...m,indices:m.indices.slice(0,3)}]},/单个截面/);
 rejected({meshes:[{...m,cad:{kind:'surface'}}]},/曲面/);
 rejected({meshes:[{...m,cad:{kind:'solid',original:8,faces:7}}]},/缺面/);
 rejected({skipped:1},/跳过/);rejected({originalCount:2},/多件/);
 rejected({meshes:[m,m]},/多件/);
 rejected({root:{meshes:[0],children:[{meshes:[0]}]}},/多次装配/);
 rejected({root:{meshes:[]}},/未在模型树/);
 rejected({root:{meshes:[0],matrix:new T.Matrix4().makeScale(2,1,1).elements}},/缩放/);
 rejected({meshes:[{...m,indices:new Uint32Array(360003)}]},/12 万/);
 rejected({meshes:[{...m,indices:[...m.indices,-1,0,1]}]},/无效坐标或索引/);
 rejected({meshes:[{...m,indices:[...m.indices,1,1,1]}]},/退化/);
});
test('invalid edits, untrusted projections and distant shapes fail closed',()=>{
 for(const edit of [{u:NaN},{degrees:365},{v:-10001}])assert.throws(()=>compareSections(target(regular),regular,edit),/偏移/);
 assert.throws(()=>stockProfile(source(box()),[0,0,0]),/非零/);
 assert.throws(()=>solid(box().translate(50000,0,0)),/原点过远/);
 assert.throws(()=>compareSections({projection:{...regular,reason:'请核图'}},regular),/请核图/);
 const bad={...regular.shape,section:900};
 assert.throws(()=>compareSections({...target(regular),design:bad},regular),/叠图面积/);
});
test('STEP gate masks quoted text and comments, holds unsupported shells and assemblies',()=>{
 const step=s=>new TextEncoder().encode("ISO-10303-21;\nHEADER;ENDSEC;DATA;\n"+s+"\nENDSEC;END-ISO-10303-21;").buffer;
 const ok="#1 = MANIFOLD_SOLID_BREP('''=OPEN_SHELL(' ,#5);/* #2=OPEN_SHELL(); */";
 const b=step(ok),before=b.slice();verifyStep(b);assert.deepEqual(b,before);
 assert.throws(()=>verifyStep(step("/* "+ok)),/未识别/);
 for(const extra of ["#2=MANIFOLD_SOLID_BREP('',#8);","#2 =OPEN_SHELL('',#8);","#2=SHELL_BASED_SURFACE_MODEL('',#8);","#2=NEXT_ASSEMBLY_USAGE_OCCURRENCE('id',#8);"]){
  assert.throws(()=>verifyStep(step(ok+extra)),/多个实体|曲面|装配/);
 }
 assert.throws(()=>verifyStep(step("'unclosed\n")),/没有闭合/);
 assert.throws(()=>verifyStep(step("/* open\n")),/没有闭合/);
 assert.throws(()=>verifyStep(step(ok+"#5=CLOSED_SHELL('',());#6=CLOSED_SHELL('',());")),/多个封闭壳/);
 assert.throws(()=>verifyStep(step(ok).slice(15)),/标准/);
 assert.throws(()=>verifyStep(new ArrayBuffer(24*1024*1024+1)),/24 MB/);
});

// AP203 synthetic 40 × 20 × 200 mm prism. Nothing is read from user drawings.
function sampleStep(){
 const pts=[[0,0,0],[40,0,0],[40,20,0],[0,20,0],[0,0,200],[40,0,200],[40,20,200],[0,20,200]];
 const faces=[[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]];
 const data=[],add=s=>{data.push('#'+(data.length+1)+'='+s+';');return '#'+data.length};
 const nodes=pts.map(pt=>add("CARTESIAN_POINT('',("+pt.map(x=>x+'.').join(',')+"))"));
 const verts=nodes.map(n=>add("VERTEX_POINT('',"+n+")"));
 const xyz=i=>new T.Vector3(...pts[i]);
 const dir=v=>add("DIRECTION('',("+v.toArray().map(c=>c+'.').join(',')+"))");
 const edgeMap=new Map();
 const walls=faces.map(face=>{
  const oriented=face.map((i,k)=>{
   const j=face[(k+1)%4],key=[i,j].sort().join();
   if(!edgeMap.has(key)){
    const v=add("VECTOR('',"+dir(xyz(j).sub(xyz(i)).normalize())+",1.)");
    const line=add("LINE('',"+nodes[i]+","+v+")");
    const edge=add("EDGE_CURVE('',"+verts[i]+","+verts[j]+","+line+",.T.)");
    edgeMap.set(key,{i,edge});
   }
   const e=edgeMap.get(key);
   return add("ORIENTED_EDGE('',*,*,"+e.edge+","+(e.i===i?".T.":".F.")+")");
  });
  const loop=add("EDGE_LOOP('',("+oriented.join(',')+"))");
  const bound=add("FACE_OUTER_BOUND('',"+loop+",.T.)");
  const [p,q,r]=face.map(xyz),x=q.sub(p).normalize(),z=x.clone().cross(r.sub(p)).normalize();
  const basis=add("AXIS2_PLACEMENT_3D('',"+nodes[face[0]]+","+dir(z)+","+dir(x)+")");
  const plane=add("PLANE('',"+basis+")");
  return add("ADVANCED_FACE('',("+bound+"),"+plane+",.T.)");
 });
 const shell=add("CLOSED_SHELL('',("+walls.join(',')+"))");
 const body=add("MANIFOLD_SOLID_BREP('BAR',"+shell+")");
 const app=add("APPLICATION_CONTEXT('configuration controlled 3d designs of mechanical parts and assemblies')");
 const productCt=add("MECHANICAL_CONTEXT('',"+app+",'mechanical')");
 const product=add("PRODUCT('BAR','BAR','',("+productCt+"))");
 const formation=add("PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE('','',"+product+",.NOT_KNOWN.)");
 const defCt=add("DESIGN_CONTEXT('',"+app+",'design')");
 const def=add("PRODUCT_DEFINITION('','',"+formation+","+defCt+")");
 const desc=add("PRODUCT_DEFINITION_SHAPE('','',"+def+")");
 const mm=add("(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))");
 const rad=add("(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))");
 const sr=add("(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())");
 const ctx=add("(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT(("+[mm,rad,sr].join(',')+")) REPRESENTATION_CONTEXT('','3D'))");
 const repr=add("ADVANCED_BREP_SHAPE_REPRESENTATION('',("+body+"),"+ctx+")");
 add("SHAPE_DEFINITION_REPRESENTATION("+desc+","+repr+")");
 return new TextEncoder().encode(["ISO-10303-21;","HEADER;","FILE_DESCRIPTION(('Test'),'2;1');","FILE_NAME('bar.stp','2000-01-01T00:00:00',(''),(''),'test','test','');","FILE_SCHEMA(('CONFIG_CONTROL_DESIGN'));","ENDSEC;","DATA;",...data,"ENDSEC;","END-ISO-10303-21;"].join('\n'));
}

async function parseStep(buffer){
 const script=readFileSync(new URL('../step-import-worker.js',import.meta.url),'utf8');
 const occt=await createRequire(import.meta.url)('../vendor/occt/occt-import-js.js')();
 let result;
 const self={
  location:{href:import.meta.url},
  postMessage(data,transfer){
   if(data.type==='result')result=structuredClone(data,{transfer});
   if(data.type==='error')throw Error(data.message);
  }
 };
 runInNewContext(script,{self,URL,importScripts(){},occtimportjs:async()=>occt});
 await self.onmessage({data:{buffer,detail:true}});
 return result;
}
test('real OCCT STEP conversion and module worker exchange, axis retry and offset recompute',{timeout:15000},async t=>{
 const worker=new Worker([
  "const {workerData,parentPort}=require('node:worker_threads');",
  "globalThis.self=globalThis;",
  "globalThis.WorkerGlobalScope=Object;",
  "self.postMessage=(a,b)=>parentPort.postMessage(a,b);",
  "import(workerData).then(()=>parentPort.on('message',data=>self.onmessage({data})));"
 ].join('\n'),{eval:true,workerData:new URL('../extrusion-compare.js',import.meta.url).href});
 t.after(()=>worker.terminate());
 async function send(data,transfer=[]){
  const next=once(worker,'message');worker.postMessage(data,transfer);
  return (await next)[0];
 }
 const bytes=sampleStep(),buf=bytes.buffer;
 const first=await send({type:'verify',buffer:buf},[buf]);
 assert.equal(first.type,'verified');assert.equal(buf.byteLength,0);
 const result=await parseStep(first.buffer);
 assert.equal(result.meshes.length,1);
 const mesh=result.meshes[0];
 const prep=await send({type:'prepare',result,target:target(regular)},[mesh.positions.buffer,mesh.indices.buffer]);
 assert.equal(prep.type,'ready',prep.message);
 assert.deepEqual(prep.dims,[40,20,200]);
 const miss=await send({type:'align',id:1,axis:[1,1,1]});
 assert.equal(miss.type,'error');assert.equal(miss.stage,'align');assert.equal(miss.id,1);
 const base=await send({type:'align',id:2,axis:Z});
 assert.equal(base.type,'overlay',base.message);assert.equal(base.id,2);
 near(base.overlay.section,800);near(base.overlay.actual,200);near(base.overlay.endGap,96);
 near(base.overlay.gap,0);near(base.overlay.cutMass,224.64);
 const move=await send({type:'align',id:3,axis:Z,u:1});
 assert.equal(move.id,3);near(move.overlay.gap,20);
});
