// Synthetic, internally generated occurrences. No proprietary drawing data.
import test from 'node:test';
import assert from 'node:assert/strict';
import {creoCoverage} from '../creo-coverage.js';
import {prepareCreoTransfer,assessCreoTransfer} from '../creo-transfer.js';

function fixture(){
  const axis=[1,0,0,0,1,0,0,0,1,0,0,0];
  const top={id:0,type:'asm',file:new File(['base'],'base.asm.11'),version:'11'};
  const part={id:1,type:'prt',file:new File(['unit'],'=1+1,unit".prt.3'),version:'3'};
  const root={id:0,group:top,name:'@SUM(1,1)',children:[],issues:[],matrix:axis};
  const rows=[root];
  for(let i=1;i<=4;i++){
    const frame=axis.slice();frame[9]=i===3?11:9;
    const node={parent:root,id:i,group:i===4?null:part,name:i===4?'    -1+2\r\n':'member',ref:{frame,id:100+i},
      children:[],issues:i===4?['missing']:i===3?[]:['overlap'],matrix:frame};
    root.children.push(node);rows.push(node);
  }
  rows[1].samePlace=rows[2];rows[2].samePlace=rows[1];
  const graph={nodes:rows,issues:[],crossFolder:new Set()};
  const data={edges:12,segments:12,triangles:12,faces:new Float32Array(108),
    solid:{surfaceCount:6,coarse:false,mm3:12,mm2:22,volumeError:0,gap:.00001}};
  const info={units:{mm:1,source:'active'},index:new Map(),validation:{mm3:12}};
  const preview={records:new Map([[top,{info}],[part,{info,data}]]),visible:rows.slice(1,4).map(node=>({node,data}))};
  return {graph,preview,data,rows,part};
}
test('Coverage keeps every occurrence, neutralizes spreadsheet formulas and agrees with transfer scope',async()=>{
 const {graph,preview,rows}=fixture();
 const report=await creoCoverage({},graph,preview);
 const model=await prepareCreoTransfer({},graph,preview);
 assert.equal(model.decisions,undefined);
 assert.deepEqual(report.scope,model.scope);
 assert.equal(report.count,5);
 assert.equal(report.scope.duplicateSkipped,1);
 assert.equal(report.scope.included,2);
 assert.equal(report.scope.omitted,2);
 const raw=new Uint8Array(await report.blob.arrayBuffer());
 assert.deepEqual([...raw.subarray(0,3)],[239,187,191]);
 const csv=await report.blob.text();
 assert.equal(csv.trimEnd().split('\r\n').length,6);
 assert.ok(csv.includes('"\u0027@SUM(1,1)'));
 assert.ok(csv.includes('"\u0027=1+1,unit"".prt.3"'));
 assert.ok(csv.includes('序号 3'));
 assert.ok(csv.includes('同一原件重复放在同一位置'));
 assert.ok(csv.includes('缺少原件'));
 const decision=await assessCreoTransfer({},graph,preview);
 assert.equal(decision.decisions.get(rows[2]).kept,rows[1]);
});
test('Selecting only the second overlapping reference keeps that reference and omits zero duplicates',async()=>{
 const {graph,preview,rows}=fixture();
 const options={selection:new Set([2]),hidden:new Set([1]),shaded:false};
 const report=await creoCoverage({},graph,preview,options);
 const result=await prepareCreoTransfer({},graph,preview,options);
 assert.deepEqual(report.scope,result.scope);
 assert.equal(report.scope.duplicateSkipped,0);
 assert.equal(report.scope.selected,1);
 assert.equal(report.scope.included,1);
 const csv=await report.blob.text();
 assert.ok(csv.includes('当前已隐藏'));
 assert.ok(csv.includes('不在本次勾选范围'));
 assert.ok(csv.includes('线框'));
 assert.ok((await assessCreoTransfer({},graph,preview,options)).decisions.get(rows[2]).included);
});
test('Pairs that both fail standard confirmation cannot inflate the duplicate count',async()=>{
 const {graph,preview,data}=fixture();data.solid.coarse=true;
 const catalog={async geometry(){return {rejected:'winding'}}};
 const result=await prepareCreoTransfer(catalog,graph,preview);
 const report=await creoCoverage(catalog,graph,preview);
 assert.deepEqual(report.scope,result.scope);
 assert.equal(report.scope.duplicateSkipped,0);
 assert.equal(report.scope.included,0);
 assert.ok((await report.blob.text()).includes('标准精度复核未通过'));
});
test('Coverage can be cancelled and never hashes source files',async()=>{
 const {graph,preview,part}=fixture();
 part.file.arrayBuffer=async()=>{throw Error('unexpected source read')};
 assert.equal((await creoCoverage({},graph,preview)).scope.included,2);
 const controller=new AbortController();controller.abort();
 await assert.rejects(creoCoverage({},graph,preview,{signal:controller.signal}),e=>e.name==='AbortError');
});

test('A read failure omits only its instances, never disclosing filenames in a reason',async()=>{
 const {graph,preview,data,rows,part}=fixture();
 const other={...part,id:2,file:new File(['other part'],'other.prt.4'),version:'4'};
 rows[3].group=other;preview.records.set(other,preview.records.get(part));
 data.solid.coarse=true;
 const catalog={async geometry(g){
   if(g===part)throw new Error('INTERNAL_ERROR_DESCRIPTION');
   return {...data,solid:{...data.solid,coarse:false}};
 }};
 const result=await prepareCreoTransfer(catalog,graph,preview);
 const report=await creoCoverage(catalog,graph,preview);
 assert.deepEqual(report.scope,result.scope);
 assert.equal(report.scope.included,1);assert.equal(report.scope.duplicateSkipped,0);
 assert.equal(result.result.meshes[0].name,other.file.name);
 const csv=await report.blob.text();
 assert.ok(csv.includes('原件复读失败'));assert.equal(csv.includes('INTERNAL_ERROR_DESCRIPTION'),false);
 const abort=new AbortController();
 const cancel={async geometry(){abort.abort();throw abort.signal.reason}};
 await assert.rejects(creoCoverage(cancel,graph,preview,{signal:abort.signal}),e=>e.name==='AbortError');
});
test('A source binding error blocks the hand-off, even with a valid preview',async()=>{
 const {graph,preview,part}=fixture();
 part.file.arrayBuffer=async()=>{throw Error('fixture unavailable')};
 await assert.rejects(prepareCreoTransfer({},graph,preview),/fixture unavailable/);
});

import {fillCandidates} from '../creo-transfer.js';
function fillFixture(){
 const test=fixture(),{graph,preview,data,part,rows}=test;
 const info=preview.records.get(part).info;
 info.verified=true;
 const record=preview.records.get(part);
 record.local=[0,0,0,2,2,3];record.issues=[];
 for(const n of rows.slice(1,4))n.match={status:'matched'};
 const cad={kind:'solid',origin:'step',stepFill:true,faces:6,volume:12};
 const stepData={faces:data.faces,triangles:data.triangles,solid:{coarse:false}};
 const file=new File(['ISO-10303-21;'],'piece.stp');
 const fill={data:stepData,cad,file,hash:'a'.repeat(64)};
 const catalog={companions(g){return g===part?[{file:fill.file,sameFolder:true,ambiguous:false,glb:false}]:[]}};
 const fills=new Map([[part,fill]]);
 const saved=data.solid;
 delete data.solid;data.faces=new Float32Array();data.triangles=0;
 return {...test,record,saved,catalog,file,fill,fills};
}
test('A checked STEP follows the original tree and all distinct locations, with no preview mutation',async()=>{
 const {graph,preview,part,rows,catalog,data,fill,fills}=fillFixture();
 const choices=fillCandidates(graph,preview);
 assert.deepEqual(choices.get(part).nodes,rows.slice(1,4));
 const standard=await prepareCreoTransfer(catalog,graph,preview);
 const mixed=await prepareCreoTransfer(catalog,graph,preview,{fills});
 assert.equal(standard.scope.included,0);
 assert.equal(mixed.scope.included,2);assert.equal(mixed.scope.filled,2);
 assert.equal(mixed.scope.duplicateSkipped,1);
 assert.deepEqual(mixed.result.root.children.map(n=>n.matrix[12]),[9,11]);
 assert.equal(mixed.result.meshes.length,1);
 assert.deepEqual(mixed.result.meshes[0].cad,fill.cad);
 assert.equal(mixed.result.meshes[0].positions,fill.data.faces);
 assert.equal(data.solid,undefined);assert.equal(data.triangles,0);
 assert.deepEqual((await creoCoverage(catalog,graph,preview,{fills})).scope,standard.scope);
 const second=await prepareCreoTransfer(catalog,graph,preview,{fills,selection:new Set([2])});
 assert.equal(second.scope.filled,1);assert.equal(second.scope.duplicateSkipped,0);
 assert.equal(second.result.root.children[0].matrix[12],9);
 const hidden=await prepareCreoTransfer(catalog,graph,preview,{fills,hidden:new Set([1,3])});
 assert.equal(hidden.scope.filled,1);assert.equal(hidden.scope.duplicateSkipped,0);
});
test('Name and source digest bind supplemental STEP independently of the geometry digest',async()=>{
 const {graph,preview,catalog,fill,fills}=fillFixture();
 const key=async()=>(await prepareCreoTransfer(catalog,graph,preview,{fills})).sourceKey;
 const a=await key();assert.equal(a,await key());
 fill.hash='b'.repeat(64);const b=await key();assert.notEqual(a,b);
 fill.file=new File([fill.file],'piece.step');assert.notEqual(b,await key());
 fill.hash='broken';await assert.rejects(key,/STEP/);
 fill.hash='c'.repeat(64);fill.data.faces[0]=NaN;await assert.rejects(key,/STEP/);
 fill.data.faces[0]=0;fill.data.triangles++;await assert.rejects(key,/STEP/);
 fill.data.triangles--;catalog.companions=()=>[{file:fill.file,sameFolder:false,ambiguous:true}];
 await assert.rejects(key,/STEP/);
});
test('A supplement cannot override a solid, unresolved occurrence, inconsistent units or parent',async()=>{
 const {graph,preview,rows,catalog,data,saved,fills,record}=fillFixture();
 const choices=()=>fillCandidates(graph,preview);
 data.solid=saved;assert.equal(choices().size,0);
 const a=await prepareCreoTransfer(catalog,graph,preview),b=await prepareCreoTransfer(catalog,graph,preview,{fills});
 assert.equal(a.sourceKey,b.sourceKey);assert.equal(b.scope.filled,0);
 assert.equal(a.result,undefined);assert.equal(b.result,undefined);
 assert.equal(a.scope.included,0);assert.equal(b.scope.included,0);
 delete data.solid;data.rejected='touching';assert.equal(choices().size,0);delete data.rejected;
 record.info.units.conflictingLength='in';assert.equal(choices().size,0);delete record.info.units.conflictingLength;
 rows[0].issues.push('incomplete');assert.equal(choices().size,0);rows[0].issues.pop();
 rows[0].matrix=[1,0,0];assert.equal(choices().size,0);rows[0].matrix=rows[1].ref.frame;
 rows[1].match.status='ambiguous';rows[2].ref.family='family';rows[3].matrix=null;
 assert.equal(choices().size,0);
 assert.equal((await prepareCreoTransfer(catalog,graph,preview,{fills})).scope.filled,0);
});
test('Native and STEP groups retain independent metadata and share one placement scope',async()=>{
 const {graph,preview,rows,catalog,data,saved,record,fill,fills}=fillFixture();
 const other={id:2,type:'prt',file:new File(['second'],'second.prt.8'),version:'8'};
 rows[3].group=other;
 preview.records.set(other,{...record,data:{...data,faces:fill.data.faces.slice(),triangles:12,solid:saved}});
 const mixed=await prepareCreoTransfer(catalog,graph,preview,{fills});
 assert.equal(mixed.scope.included,2);
 assert.equal(mixed.scope.filled,1);
 assert.equal(mixed.scope.duplicateSkipped,1);
 assert.deepEqual(mixed.result.meshes.map(m=>m.cad.origin),['step','creo']);
 assert.deepEqual(mixed.result.root.children.map(n=>n.meshes[0]),[0,1]);
});


test('Modules distinguish nested empty branches, direct leaves and copies in separate placements',async()=>{
 const {graph,preview,rows}=fixture();
 const [root,a,b,c,missing]=rows;
 function assembly(id,children,label='group',parent=root){
   const group={id,type:'asm',file:new File([label],label+'.asm.1'),version:'1'};
   const node={id,name:label,group,parent,issues:[],children,ref:{frame:root.matrix,id},matrix:root.matrix};
   for(const child of children)child.parent=node;
   preview.records.set(group,preview.records.get(root.group));return node;
 }
 const one=assembly(6,[a]),two=assembly(7,[b]),empty=assembly(8,[],'empty');
 empty.issues=['incomplete'];
 const wrapper=assembly(5,[one,two,empty],'wrap');
 root.children=[wrapper,c,missing];graph.nodes=[root,wrapper,one,a,two,b,empty,c,missing];
 const outcome=await prepareCreoTransfer({},graph,preview);
 const info=outcome.scope.moduleSummary;
 assert.deepEqual(info.map(x=>[x.selected,x.included,x.omitted,x.duplicateSkipped,!!x.unknown]),
   [[1,1,0,0,false],[1,0,1,1,false],[1,0,1,0,true],[2,1,1,0,false]]);
 assert.notEqual(info[0].label,info[1].label);
 assert.equal(info[2].label,'empty.asm.1');
 assert.deepEqual(info.map(x=>x.focusId),[6,7,8,c.id]);
 assert.equal(JSON.stringify(outcome.scope).includes('focusId'),false);
 assert.ok(info.every(x=>!Object.keys(x).includes('focusId')));
 assert.equal(outcome.scope.issues.some(x=>x.includes('empty.asm')),false);
 assert.equal(outcome.scope.selected,5);
 assert.deepEqual((await assessCreoTransfer({},graph,preview)).scope,outcome.scope);
 const pick=await prepareCreoTransfer({},graph,preview,{selection:new Set([b.id])});
 assert.deepEqual(pick.scope.moduleSummary.map(x=>[x.selected,x.included,x.duplicateSkipped]),[[1,1,0]]);
});
test('A supplement and its same-place copy affect only their own module counters',async()=>{
 const {graph,preview,catalog,fills}=fillFixture();
 const out=await prepareCreoTransfer(catalog,graph,preview,{fills});
 assert.deepEqual(out.scope.moduleSummary.map(x=>[x.selected,x.included,x.filled,x.duplicateSkipped]),[[4,2,2,1]]);
 assert.equal((await prepareCreoTransfer(catalog,graph,preview)).scope.moduleSummary[0].filled,0);
});


test('A conflicted parent scale is only a placement witness when the alternative misses both saved and visible bounds',async()=>{
 const {placementEvidence}=await import('../creo.js');
 const {rows}=fixture(),node=rows[1],frame=node.ref.frame;
 frame[9]=1;
 const owner={info:{complete:true,units:{source:'active',mm:25.4,conflictingLength:'mm',conflictingMm:1}},
   envelope:[25.4,0,0,35.4,5,5]};
 const item={info:{units:{source:'active',mm:1}},envelope:[0,0,0,4,4,4],
   data:{solid:{},faces:new Float32Array([0,0,0,2,0,1,1,2,4])}};
 const check=()=>placementEvidence(node,item,owner);
 assert.equal(check(),'envelope');
 owner.envelope[0]=0;assert.equal(check(),'unresolved');
 owner.envelope[0]=25.4;item.envelope[0]=.03;assert.equal(check(),'unresolved');
 item.envelope[0]=0;item.data.faces[0]=.1;assert.equal(check(),'unresolved');
 item.data.faces[0]=0;owner.info.complete=false;assert.equal(check(),'unresolved');
 owner.info.complete=true;item.info.units.source='attribute';assert.equal(check(),'unresolved');
 item.info.units.source='active';item.envelope=null;assert.equal(check(),'unresolved');
 frame[9]=0;assert.equal(check(),'zero');
 node.parent.unitPath='unresolved';assert.equal(check(),'unresolved');
});
test('Unknown parent translation never reaches measurement, corroborated translation is disclosed',async()=>{
 const {graph,preview,rows}=fixture();
 rows[1].unitPath='unresolved';rows[1].issues.push('parentUnits');
 rows[2].unitPath='envelope';
 const actual=await prepareCreoTransfer({},graph,preview);
 assert.equal(actual.scope.included,2);assert.equal(actual.scope.duplicateSkipped,0);
 assert.ok(actual.scope.issues.some(s=>s.includes('上级平移单位')));
 assert.ok(actual.scope.issues.some(s=>s.includes('两级包络')));
 const csv=await (await creoCoverage({},graph,preview)).blob.text();
 assert.ok(csv.includes('上级平移单位'));assert.ok(csv.includes('两级包络'));
});
function areaFixture(){
 const test=fixture(),{preview,part,data}=test;
 const info=preview.records.get(part).info;
 info.verified=true;info.index.set('NeuPrtSld',{});info.index.set('VisibGeom',{});
 Object.assign(info.validation,{mm2:22,score:'PASS'});
 Object.assign(data.solid,{curveCount:12,agreement:'ok'});
 return {...test,info};
}
test('Only a reviewed area from this part and save is forwarded to surface treatment',async()=>{
 const {graph,preview,info,data,rows}=areaFixture();
 const read=async()=>(await prepareCreoTransfer({},graph,preview)).result.meshes[0].cad;
 assert.equal((await read()).recordedArea,22);
 for(const [target,key,value] of [
  [info,'verified',false],[info,'index',new Map()],[info.units,'source','attribute'],
  [info.units,'conflictingMass','kg'],[info.units,'conflictingLength','in'],[info.validation,'mm2',0],
  [info.validation,'mm2',Infinity],[info.validation,'mm3',undefined],[info.validation,'mm3',12.1],
  [info.validation,'mm2',22.2],[info.validation,'score',undefined],[info.validation,'score','FAIL'],
  [info.validation,'caution',true],[info.validation,'originalArea',27],[info.validation,'originalVolume',15],
  [data,'skipped',1],[data.solid,'mixed',{}],[data.solid,'agreement','no-ol'],
  [rows[3],'unitPath','attribute']
 ]){
   const old=target[key];target[key]=value;
   assert.equal((await read()).recordedArea,undefined,key);
   target[key]=old;
 }
 assert.equal((await read()).recordedArea,22);
 const sup=fillFixture();sup.fill.cad.recordedArea=99;
 const out=await prepareCreoTransfer(sup.catalog,sup.graph,sup.preview,{fills:sup.fills});
 assert.equal(out.result.meshes[0].cad.recordedArea,undefined);assert.equal(sup.fill.cad.recordedArea,99);
});


test('A local saved outline is only an internal reference, never a solid or supplier measurement',async()=>{
 const {graph,preview,data}=fixture();
 const before=await prepareCreoTransfer({},graph,preview);
 data.outline={axes:3,dimensions:[2,4,6],gap:.005,meshGap:.004,mode:'conic'};
 const after=await prepareCreoTransfer({},graph,preview);
 assert.deepEqual(after,before);
 const contents=async()=>(await (await creoCoverage({},graph,preview)).blob.text());
 const complete=await contents();
 assert.ok(complete.includes('"2","4","6","0.048","0.005","0.004"'));
 assert.ok(complete.includes('已复核标准网格'));
 data.outline={axes:2,dimensions:[2,null,6],gap:.003,mode:'polyline'};
 delete data.solid;
 const partial=await contents();
 assert.ok(partial.includes('"2","","6","","0.003",""'));
 assert.ok(!partial.includes('"0.048"'));assert.equal((await prepareCreoTransfer({},graph,preview)).scope.included,0);
 assert.ok(partial.includes('空白轴未确认'));
});

