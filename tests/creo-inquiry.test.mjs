// Synthetic, nonproprietary records. A material name is a question, not a quote.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {creoInquiry} from '../creo-inquiry.js';
import {creoCoverage} from '../creo-coverage.js';

const assignment='\xfb\xe3\xf7\x17PTC_ASSIGNED_MATERIAL\0j\xc8\x88\0\xe33PTC_MASTER_MATERIAL\0';
const field=name=>'\xf6\0\0\xe3PTC_MATERIAL_NAME\0\x53\x88\0\xe33'+name+'\0';
function part(id,name,material,outline={},version='5'){
 const raw=Uint8Array.from(material,c=>c.charCodeAt(0)),file=new File(['#LargeText\n',raw],name);
 const check=[0,0];
 for(const n of raw){check[0]=(check[0]+n)&65535;check[1]=(check[1]+check[0])&65535}
 const index=new Map([['LargeText',{start:0,length:file.size,decoded:raw.length,check}]]);
 const info={verified:true,units:{mm:1,source:'active'},index};
 const data={edges:12,segments:12,triangles:0,faces:new Float32Array(),kinds:new Uint8Array(12).fill(5),
   outline:{dimensions:[11.25,22,3.75],axes:3,mode:'line',gap:.005,...outline}};
 const group={id,type:'prt',file,version,folder:'sensitive/'+id,choice:-1};
 return {group,record:{info,data,issues:[]}};
}
const frame=()=>[1,0,0,0,1,0,0,0,1,0,0,0];
function fixture(){
 const root={id:0,type:'asm',file:new File(['base'],'private-assembly.asm')};
 const parent={id:0,name:'internal_parent',group:root,matrix:frame(),children:[],issues:[]};
 const graph={nodes:[parent],issues:[],crossFolder:new Set()};
 const preview={visible:[],records:new Map([[root,{info:{verified:true,units:{mm:1,source:'active'}}}]])};
 const a=part(1,'plate.prt.5',field('ALL0Y-6')+assignment);
 const b=part(2,'plate.prt.5',field('OTHER')+assignment,{dimensions:[80,null,6],axes:2});
 const c=part(3,'+1,"a".prt.5',field('=1+1')+assignment);
 c.record.data.solid={surfaceCount:6,coarse:false,mm3:36,mm2:55,volumeError:0,gap:.00001};
 c.record.data.faces=new Float32Array(108);c.record.data.triangles=12;
 function add(item,x,issues=[],name='reference.prt'){
   const id=graph.nodes.length,m=frame();m[9]=x;
   const node={id,parent,name,ref:{id,frame:m},group:item?.group,matrix:m,children:[],issues};
   if(item){
    preview.records.set(item.group,item.record);
    preview.visible.push({node,data:item.record.data});
   }
   graph.nodes.push(node);parent.children.push(node);return node;
 }
 add(a,0);add(a,10);add(b,1);const d=add(c,8,['overlap']),e=add(c,8,['overlap']);
 d.samePlace=e;e.samePlace=d;
 add(null,13,['missing'],'hidden-folder/@bad\rname.asm');
 const run=(options={},catalog={})=>creoInquiry(catalog,graph,preview,options);
 return {a,b,c,add,run,graph,preview};
}
async function csvRows(result){
 const text=await result.blob.text();
 const rows=text.trimEnd().split('\r\n').map(line=>line.slice(1,-1).split('","').map(t=>t.replaceAll('""','"')));
 const header=rows.shift();
 assert.equal(rows.length,result.count);
 for(const row of rows)assert.equal(row.length,header.length);
 return rows;
}
test('Inquiry groups by selected file, never by name. Its placement totals agree with original coverage',async()=>{
 const {run,graph,preview}=fixture();
 const x=await run(),rows=await csvRows(x),csv=await x.blob.text();
 assert.deepEqual((await creoCoverage({},graph,preview)).scope,x.scope);
 assert.equal(x.count,4);
 assert.deepEqual(x.stats,{parts:3,unresolved:1,assemblies:1,threeAxes:1,partial:1,missing:0,
   wireFull:1,material:3,withPairs:0,possible:1});
 assert.deepEqual(rows[0].slice(1,8),['plate.prt.5','序号 5','2','11.25','22','3.75','ALL0Y-6']);
 assert.deepEqual(rows[1].slice(1,8),['plate.prt.5','序号 5','4','80','','6','OTHER']);
 assert.match(rows[0][19],/同名原件已分列/);
 assert.deepEqual(rows[0].slice(15,19),['2','0','0','2']);
 assert.deepEqual(rows[3].slice(15,19),['2','1','1','0']);
 assert.match(rows[2][20],/下级数量未知/);
 assert.match(rows[2][1],/^'@bad name.asm$/);assert.match(rows[3][7],/^'=1\+1$/);
 assert.equal(rows[3][1],'\'+1,"a".prt.5');
 assert(!csv.includes('hidden-folder'));assert(!csv.includes('private-assembly'));assert(!csv.includes('sensitive'));
 assert.match(csv,/单件局部坐标/);assert.match(csv,/不能下料或估重/);
});
test('Selection does not disclose other names, materials, folders, associations or unresolved references',async()=>{
 const {run}=fixture(),x=await run({selection:new Set([1]),hidden:new Set([3])});
 const csv=await x.blob.text();assert.equal(x.count,1);
 assert(!/OTHER|bad name|同名原件已分列|=1\+1/.test(csv));
 assert.equal(x.scope.selected,1);assert.match(csv,/仅勾选/);
 const hidden=await run({hidden:new Set([1,2,4,5,6])});
 assert.equal(hidden.count,1);assert(!(await hidden.blob.text()).includes('ALL0Y'));
 await assert.rejects(run({selection:new Set([1]),hidden:new Set([1])}),/隐藏/);
 await assert.rejects(run({hidden:new Set([1,2,3,4,5,6])}),/没有可核对/);
});
test('Ambiguous, unplaced and family members never inherit a plausible file or another occurrence’s dimensions',async()=>{
 for(const issue of ['family','duplicate','ambiguous','placement','cycle']){
  const {run,graph}=fixture();
  for(const n of graph.nodes.slice(1,3)){
   n.issues.push(issue);n.match={status:issue};n.name='requested.prt';
  }
  const x=await run({selection:new Set([1,2])});
  assert.equal(x.count,2);assert.equal(x.stats.parts,0);
  for(const r of await csvRows(x)){
   assert.equal(r[1],'requested.prt');assert.equal(r[2],'未确认');assert(!r.slice(4,8).some(Boolean));
  }
  const text=await x.blob.text();assert(!/plate|ALL0Y/.test(text));
 }
});
test('Material declarations require an intact unique field with recognized boundaries and master assignment',async()=>{
 const {run,add}=fixture(),selection=new Set();
 const source=field('NOT-CLEARED');
 for(const raw of [source,source+source+assignment,source+assignment+assignment,source+assignment.replace('MASTER','TEST'),
   source.slice(4)+assignment,field('')+'\xe33NOT-CLEARED\0'+assignment,field('N-A')+assignment,
   field('PTC_SYSTEM_MTRL_PROPS')+assignment,field('PTC_MASTER_MATERIAL')+assignment,field('UNASSIGNED')+assignment]){
    const newPart=part(12+selection.size,'separate.prt.5',raw);
    selection.add(add(newPart,3).id);
 }
 for(const mode of ['corrupt','unchecked','too-large']){
   const item=part(20+selection.size,'candidate.prt',source+assignment),ref=item.record.info.index.get('LargeText');
   if(mode==='unchecked')delete ref.check;else if(mode==='corrupt')ref.check[0]++;else ref.decoded=2000000;
   selection.add(add(item,1).id);
 }
 const x=await run({selection});assert.equal(x.stats.material,0);
 assert((await csvRows(x)).every(r=>!r[7]));assert(!(await x.blob.text()).includes('NOT-CLEARED'));
});
test('Uncertain local shape, a conflicting unit or failed standard re-read cannot become dimensions',async()=>{
 for(const mode of ['units','size','mesh','axis','limit','skipped','recheck']){
  const {a,run}=fixture(),{info,data}=a.record,o=data.outline;
  if(mode==='units')info.units.conflictingLength='in';
  if(mode==='size')o.dimensions[0]=0;
  if(mode==='mesh')o.meshGap=Infinity;
  if(mode==='axis')o.dimensions[1]=null;
  if(mode==='limit')o.gap=.021;
  if(mode==='skipped')data.skipped=1;
  if(mode==='recheck')data.solid={coarse:true};
  const x=await run({selection:new Set([1])},{async geometry(){throw Error('stale')}});
  assert.equal(x.stats.threeAxes,0);assert.equal(x.stats.missing,1);
  const [row]=await csvRows(x);assert(!row.slice(4,7).some(Boolean));
 }
});
test('Same-site wires retain all unresolved occurrences without fabricating duplicate removals',async()=>{
 const {graph,run}=fixture(),[a,b]=graph.nodes.slice(1,3);
 a.matrix=b.matrix;a.samePlace=b;b.samePlace=a;
 const x=await run({selection:new Set([1,2])});
 assert.equal(x.scope.duplicateSkipped,0);
 const [r]=await csvRows(x);
 assert.deepEqual(r.slice(15,19),['2','0','0','2']);
 assert.match(r[19],/不能重复计价/);
});
test('Cancellation, stale source metadata and a version change refuse partial exports',async()=>{
 const {run,a}=fixture(),controller=new AbortController();
 await assert.rejects(run({signal:controller.signal,progress:()=>controller.abort()}),e=>e.name==='AbortError');
 await assert.rejects(run({selection:new Set([1])},{read:async()=>({...a.record.info})}),/变更/);
 await assert.rejects(run({selection:new Set([1]),progress(){a.group.file=new File(['changed'],'plate.prt.6')}}),/版本/);
});


test('Offline inquiry sheet preserves grouped totals, literal filenames and only one interactive script',async()=>{
 const {run}=fixture();
 const source='Case </script><svg onload=bad()> filename';
 const normal=await run(), report=await run({ledger:true,source});
 assert.equal(report.blob.type,'text/html;charset=utf-8');
 assert.equal(report.count,normal.count);
 const html=await report.blob.text();
 assert.equal(html.includes(source),false);
 assert.equal((html.match(/<script/g)||[]).length,2);
 const data=JSON.parse(html.match(/<script type="application\/json" id="data">(.*?)<\/script>/s)[1]);
 assert.equal(data.source,source);assert.equal(data.rows.length,normal.count);
 assert.equal(data.rows.reduce((n,r)=>n+r[15],0),normal.scope.selected);
 assert.equal(data.rows.reduce((n,r)=>n+r[16],0),normal.scope.included);
 assert.equal(data.rows.reduce((n,r)=>n+r[17],0),normal.scope.duplicateSkipped);
});
