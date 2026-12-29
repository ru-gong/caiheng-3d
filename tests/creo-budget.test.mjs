
// Local synthetic geometry only. A few small arrays are shared across
// occurrences so capacity behavior can be tested without giant fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import {transferBudget,backupQuality} from '../creo-budget.js';
import {assessCreoTransfer,prepareCreoTransfer} from '../creo-transfer.js';

test('Both limits prefer the largest relevant reduction and cannot reuse a released group',()=>{
 const b=transferBudget(100,280);
 assert.deepEqual(b.stage(59,2,17,'first'),[]);
 assert.deepEqual(b.stage(35,4,12,'second'),[]);
 // Distinct triangles exceed 100. The first group releases 17, not 12.
 assert.deepEqual(b.stage(12,1),['first']);
 // Expanded instances now exceed 280. The second group releases 48.
 assert.deepEqual(b.stage(10,5),['second']);
 assert.equal(b.stage(2,35),null);
 assert.equal(b.stage(1,1),null);
 assert.equal(transferBudget(98,100).stage(99,1,25,'single'),null);
 assert.deepEqual(transferBudget(100,100).stage(40,3,10,'current'),['current']);
 assert.throws(()=>transferBudget(1,1).stage(3,2,4,'bad'),/数量无效/);
});

test('Streaming reduction decisions match a direct reference ledger at both bounds',()=>{
 let state=127;
 const next=n=>((state=(Math.imul(1664525,state)+1013904223)>>>0)%n);
 for(let k=0;k<90;k++){
  const maxUnique=100+next(1000),maxTotal=1000+next(5000);
  const budget=transferBudget(maxUnique,maxTotal);let u=0,t=0;
  const options=[];
  for(let i=1;i<=120;i++){
   const dense=2+next(38),n=1+next(9),save=next(dense);
   const actual=budget.stage(dense,n,save,i);
   if(n>1 && save)options.push({id:i,u:save,t:n*save});
   u+=dense;t+=dense*n;
   const expected=[];
   while(u>maxUnique || t>maxTotal){
    if(!options.length)break;
    const key=u>maxUnique?'u':'t';
    options.sort((a,b)=>b[key]-a[key]||a.id-b.id);
    const best=options.shift();expected.push(best.id);u-=best.u;t-=best.t;
   }
   if(u>maxUnique || t>maxTotal){assert.equal(actual,null);break}
   assert.deepEqual(actual,expected);
  }
 }
});
function sample(coarse,triangles){
 const faces=new Float32Array(triangles*9);
 for(let i=0;i<faces.length;i+=9){faces[i+3]=1;faces[i+7]=1}
 return {faces,triangles,solid:{coarse,surfaceCount:20,curveCount:50,gap:0,agreement:'ok',
  mm3:coarse?99.95:100,mm2:coarse?201.12:201,volumeError:.0005,areaError:.001}};
}
test('Fallback checks both areas and volumes, density, provenance and surface counts',()=>{
 const dense=sample(false,40),small=sample(true,20);
 assert.equal(backupQuality(dense,small),true);
 for(const bad of [{agreement:'no-ol'},{mm2:202},{mm3:100.11},{mm3:NaN},{surfaceCount:19},{curveCount:49},
   {volumeError:.0051},{areaError:.008},{coarse:false},{mixed:{}}]){
  assert.equal(backupQuality(dense,{...small,solid:{...small.solid,...bad}}),false);
 }
 assert.equal(backupQuality(dense,{...small,faces:new Float32Array(9)}),false);
 assert.equal(backupQuality(dense,dense),false);
});
function assembly(early){
 const frame=[1,0,0,0,1,0,0,0,1,0,0,0];
 const g=(id,name,type='prt')=>({id,type,file:new File([name],name+'.'+type+'.1')});
 const top=g(0,'root','asm'),a=g(1,'full'),b=g(2,'adjustable');
 const root={id:0,group:top,children:[],issues:[],matrix:frame};
 const nodes=[root],slots=[];
 for(const group of early?[b,a]:[a,b])for(let i=0;i<(group===a?799:2);i++){
  const id=nodes.length,matrix=frame.slice();matrix[9]=id;
  const node={id,parent:root,children:[],group,issues:[],ref:{id,frame:matrix},matrix};
  nodes.push(node);root.children.push(node);
  if(group===b)slots.push(node);
 }
 const info={units:{mm:1,source:'active'},index:new Map()};
 const preview=sample(true,8000),dense=sample(false,14000);
 const catalog={async geometry(group){assert.equal(group,b);return dense}};
 const records=new Map([[top,{info}],[a,{info,data:sample(false,20000)}],[b,{info,data:preview}]]);
 return {catalog,graph:{nodes,crossFolder:new Set(),issues:[]},preview:{records},small:preview,dense,slots};
}
for(const early of [true,false])test('Budget changes only the eligible repeated group ('+(early?'earlier':'current')+')',async()=>{
 const {catalog,graph,preview,small,dense,slots}=assembly(early);
 const out=await prepareCreoTransfer(catalog,graph,preview);
 const report=await assessCreoTransfer(catalog,graph,preview);
 assert.deepEqual(out.scope,report.scope);assert.equal(out.scope.included,801);
 assert.equal(out.result.meshes.length,2);
 const found=out.result.meshes.find(m=>m.cad.detail==='compact');
 assert.equal(found.positions,small.faces);assert.equal(found.indices.length,small.triangles*3);
 assert.equal(out.result.root.children.length,801);
 const counts=out.result.root.children.reduce((sum,n)=>sum+out.result.meshes[n.meshes[0]].indices.length/3,0);
 assert.equal(counts,15996000);
 for(const slot of slots)assert.equal(report.decisions.get(slot).compact,true);
 const isolated=await prepareCreoTransfer(catalog,graph,preview,{selection:new Set([slots[0].id])});
 assert.equal(isolated.result.meshes[0].positions,dense.faces);
 assert.equal(isolated.result.meshes[0].cad.detail,undefined);
 small.solid.mm3=99.7;
 await assert.rejects(prepareCreoTransfer(catalog,graph,preview),/容量/);
 const denied=await assessCreoTransfer(catalog,graph,preview);
 assert.equal(denied.scope.included,0);assert.equal(denied.scope.omitted,801);
 assert.equal(denied.scope.moduleSummary[0].included,0);
});


test('A deferred change to compact density rechecks the historical area tolerance',async()=>{
 for(const early of [true,false]){
  const {catalog,graph,preview,slots}=assembly(early);
  const rec=preview.records.get(slots[0].group);
  // Standard 201 and compact 201.12 are close to each other, but the
  // deviation relative to the stored 200.1 exceeds 0.5% only for compact.
  rec.info={...rec.info,verified:true,index:new Map([['VisibGeom',{}],['NeuPrtSld',{}]]),
    validation:{score:'PASS',mm3:100,mm2:200.1}};
  const compact=await prepareCreoTransfer(catalog,graph,preview);
  const mesh=compact.result.meshes.find(m=>m.cad.detail==='compact');
  assert.equal(mesh.cad.recordedArea,undefined);
  const one=await prepareCreoTransfer(catalog,graph,preview,{selection:new Set([slots[0].id])});
  assert.equal(one.result.meshes[0].cad.recordedArea,200.1);
 }
});

