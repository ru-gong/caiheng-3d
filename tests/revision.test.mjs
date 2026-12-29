// node --test tests/revision*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/build/three.module.js';
import {packageGeometry} from '../material-list.js';
import {revisionMeasure} from '../revision-worker.js';
import {measureParts} from '../revision-measure.js';
import {defaults,describePart,describeModel,manualState,cloneManual,setManual,matchParts,describeRows,
 pairDetails,candidates,ask} from '../revision-core.js';
import {revisionCSV,revisionHTML,counts,compareWarnings,detailRows,evidenceRows,searchable} from '../revision-output.js';
const close=(actual,expected,epsilon=1e-7)=>assert.ok(Math.abs(actual-expected)<epsilon,actual+' ≈ '+expected);
function part(id=0,name='FX-001 横梁',options={}){
 const {size=[10,12,20],xyz=[0,0,0],path=[],raw=name,div=1,cad=null,geometry,matrix}=options;
 const g=geometry||new T.BoxGeometry(...size,div,div,div);
 const transform=matrix||new T.Matrix4().makeTranslation(...xyz);
 const box=new T.Box3().setFromBufferAttribute(g.attributes.position).applyMatrix4(transform);
 return {id,name,raw,path,cad,mesh:{geometry:g},matrix:transform,box,center:box.getCenter(new T.Vector3()),
  size:box.getSize(new T.Vector3()),tris:(g.index||g.attributes.position).count/3};
}
const source=(p=part())=>revisionMeasure(packageGeometry(p,[],new Map()));
const describe=p=>describePart(p,source(p));
const model=(parts,config={})=>({parts,name:'测试图',format:'STEP',scale:1,hash:'',detail:true,...config});
const single=(id=0,name,options)=>describe(part(id,name,options));
const paired=(o,n)=>describeRows(matchParts(model([o]),model([n]))).rows[0];
const CAD={kind:'solid',original:6,faces:6,missing:0,error:1e-7,volume:2400,material:'Al 6061'};
function context(old,newer,more={}){
 const reference=model(old),current=model(newer);
 const rows=describeRows(matchParts(reference,current)).rows;
 return {reference,current,settings:defaults,rows,filter:'all',search:'',warnings:[],...more};
}

test('Independent mesh integration is invariant to subdivision, indexing, translation and unchanged envelope',()=>{
 const a=single(),b=single(4,undefined,{div:9});
 const c=single(6,undefined,{geometry:new T.BoxGeometry(10,12,20,5,3,2).toNonIndexed(),xyz:[1e6,2,5]});
 assert.notEqual(a.triangles,b.triangles);
 for(const item of [a,b,c]){
  close(item.area,1120,1e-4);close(item.volume,2400,1e-4);close(item.radius,a.radius);
  item.offset.forEach(x=>close(x,0));assert.equal(item.source,'mesh');
 }
 assert.equal(paired(a,b).group,'quiet');
 assert.equal(paired(a,c).group,'place');
 assert.deepEqual(paired(a,c).shift,[1e6,2,5]);
});

test('Mesh opening or malformed coordinates cannot silently become a valid solid',()=>{
 const p=part(0,'Test',{cad:CAD}),g=p.mesh.geometry;
 const data=packageGeometry(p,[],new Map());
 data.i=data.i.slice(0,-3);
 const opened=revisionMeasure(data);
 assert.match(opened.problem,/开口/);
 const blocked=describePart(p,opened);
 assert.equal(blocked.volume,null);assert.equal(blocked.cad,2400);
 assert.equal(pairDetails(blocked,blocked).volDelta,null);
 data.i=g.index.array.slice();data.p[0]=NaN;
 const broken=revisionMeasure(data);
 assert.equal(broken.volume,null);assert.match(broken.problem,/读取失败/);
});

test('Surfaces, incomplete imports, degenerate meshes, unreliable volumes and incomplete integral results are guarded',()=>{
 const good=single(0,undefined,{cad:CAD});
 assert.equal(good.volume,2400);assert.equal(good.source,'CAD');
 for(const patch of [{kind:'surface'},{missing:2},{original:7},{volume:2200},{volume:4200},{error:.04}]){
  const result=single(0,undefined,{cad:{...CAD,...patch}});
  assert.equal(result.volume,null,JSON.stringify(patch));
  const d=paired(good,result);
  assert.equal(d.canCompare,false);assert.equal(d.missing,true);assert.equal(d.volDelta,null);
  assert.match(ask(d).join(' '),/证据不足/);
 }
 const p=part(0,undefined,{cad:CAD});
 const degenerate=describePart(p,{...source(p),degenerate:1});
 assert.equal(degenerate.volume,null);
 const uncertain=describeModel({parts:[p],config:{}},[source(p)],false).parts[0];
 assert.equal(uncertain.source,'');assert.equal(uncertain.volume,null);assert.ok(uncertain.issues.length);
 assert.equal(paired(good,uncertain).bothCad,false);
});

test('CAD-vs-mesh uses two mesh values and CAD-vs-CAD accounts for estimated numerical errors',()=>{
 const o=single(0,undefined,{cad:{...CAD,volume:2370}});
 const n=single(0,undefined,{cad:CAD});
 const other=single();
 const mixed=paired(o,other);
 assert.equal(mixed.volRatio,0);assert.equal(mixed.bothCad,false);
 assert.equal(mixed.group,'lack'); // material was only on one side
 const pure=paired(o,n);
 assert.equal(pure.volDelta,30);assert.ok(pure.solidChanged);assert.equal(pure.group,'change');
 const uncertain=paired(n,{...n,cad:2401,error:.002});
 assert.equal(uncertain.solidChanged,false);
 assert.match(ask(pure).join(' '),/投料/);
});

test('Original orientation, reflected transforms and local surface cues are independent signals',()=>{
 const o=single(),n=single(1,undefined,{matrix:new T.Matrix4().makeRotationY(Math.PI/2)});
 const d=paired(o,n);
 close(d.turn,90);assert.equal(d.group,'place');assert.ok(d.outerChanged);assert.equal(d.shape,false);
 const mirror=paired(o,single(2,undefined,{matrix:new T.Matrix4().makeScale(-1,1,1)}));
 assert.ok(mirror.reflected);assert.equal(mirror.turn,null);
 const cue=pairDetails(o,{...o,offset:[.3,0,0]});
 assert.ok(cue.surfaceCue);assert.equal(cue.shape,true);
 assert.equal(pairDetails(o,{...o,offset:[.3,0,0]},{distance:.4,meshPercent:1}).shape,false);
});

test('Material strings come from the source and never from user colour or inferred density',()=>{
 const o=single(0,undefined,{cad:CAD}),n=single(1,undefined,{cad:{...CAD,material:'PA66 GF30'}});
 const change=paired(o,n);
 assert.equal(change.material,true);
 assert.equal(change.group,'change');
 assert.match(ask(change).join(' '),/材质证明/);
 assert.equal(paired(o,{...o,material:'ＡＬ  6061'}).material,false);
 const absent=paired(o,{...n,material:''});
 assert.equal(absent.material,false);assert.equal(absent.group,'lack');
 assert.equal(detailRows(absent)[0][2],'未提供');
});

test('Exact origin and assembly identity can disambiguate repeated names without array order',()=>{
 const a=single(0,'销钉 #1',{path:['上层'],xyz:[-20,0,0]});
 const b=single(1,'销钉 #2',{path:['下层'],xyz:[20,0,0]});
 const reversed=[{...b,id:0},{...a,id:1}];
 const paths=matchParts(model([a,b]),model(reversed));
 assert.deepEqual(paths.rows.map(r=>[r.o.id,r.n.id]),[[0,1],[1,0]]);
 assert.match(paths.rows[0].basis,/路径/);
 const list=[0,1,2].map(i=>single(i,'螺钉 #'+i,{path:['组装'],xyz:[i*50,0,0]}));
 const shifted=list.map((p,i)=>({...p,id:2-i})).reverse();
 const aligned=matchParts(model(list),model(shifted));
 assert.equal(aligned.rows.length,3);
 for(const r of aligned.rows){assert.deepEqual(r.o.center,r.n.center);assert.match(r.basis,/原位/)}
});

test('Repeated names in auto-numbered branches with changed placement require explicit matching',()=>{
 const p=[0,1].map(i=>single(i,'螺钉 #'+(i+1),{path:['Part'+i],xyz:[i*10,0,0]}));
 const q=p.map(o=>({...o,center:[1+o.center[0],0,0]}));
 const old=model(p),now=model(q),manual=manualState();
 const unlinked=matchParts(old,now,manual);
 assert.equal(unlinked.rows.length,4);assert.ok(unlinked.rows.every(r=>r.unresolved));
 const before=cloneManual(manual);
 setManual(manual,'link',0,1);
 const linked=matchParts(old,now,manual);
 assert.equal(linked.rows.length,3);
 assert.equal(linked.rows[0].confidence,'人工');
 assert.equal(linked.rows[0].n.id,1);
 assert.equal(linked.rows.filter(r=>r.unresolved).length,2);
 assert.equal(before.links.size,0);
 setManual(manual,'split',0,1);
 assert.equal(matchParts(old,now,manual).rows.length,4);
 setManual(manual,'solo',undefined,0);
 const rows=describeRows(matchParts(old,now,manual)).rows;
 assert.equal(rows.find(r=>r.id==='n0').group,'new');
 setManual(manual,'revoke',undefined,0);
 assert.equal(matchParts(old,now,manual).rows.filter(r=>r.unresolved).length,4);
});

test('Renames, drawing-prefix candidates, missing identities and file fingerprints are conservative',()=>{
 const o=single(0,'AB-785 一次版本'),n=single(1,'AB-785 二次版本');
 assert.match(paired(o,n).basis,/图号前缀/);
 const unknown=single(1,'Part_1');
 assert.equal(unknown.nameKey,'');
 assert.equal(paired(o,unknown).group,'uncertain');
 const renamed=single(2,'其他料号');
 assert.equal(paired(o,renamed).group,'uncertain');
 assert.ok(candidates(o,[renamed,n]).list[0].reasons.includes('图号前缀'));
 assert.equal(candidates(o,[renamed,n],'#2').list[0].part.id,2);
 const exact=model([unknown],{hash:'same'});
 assert.match(matchParts(exact,exact).rows[0].basis,/文件指纹/);
 assert.ok(matchParts(exact,{...exact,scale:1000}).rows[0].unresolved);
 const labelled={...o,name:'已翻译的测试名称',nameKey:'已翻译的测试名称',pathKey:'translated'};
 assert.match(matchParts(model([o],{hash:'same'}),model([labelled],{hash:'same'})).rows[0].basis,/文件指纹/);
});

test('Common translation is opt-in with at least three supporting pairs and retains raw coordinates',()=>{
 const orig=[0,1,2,3,4].map(i=>single(i,'机构'+i,{xyz:[i*20,0,0]}));
 const moved=orig.map((o,i)=>({...o,center:[o.center[0]+45,100,i===3?8:0]}));
 const m=matchParts(model(orig),model(moved)),direct=describeRows(m);
 assert.equal(direct.common.supported,4);assert.equal(direct.subtract,false);assert.equal(direct.rows.length,5);
 const adjusted=describeRows(m,defaults,true);
 assert.equal(adjusted.rows.filter(r=>r.group==='quiet').length,4);
 assert.deepEqual(adjusted.rows[0].delta,[0,0,8]);assert.deepEqual(adjusted.rows[0].shift,[45,100,8]);
 assert.equal(adjusted.rows[0].centerDelta,8);
 const few=matchParts(model(orig.slice(0,2)),model(moved.slice(0,2)));
 assert.equal(describeRows(few,defaults,true).subtract,false);
 assert.equal(describeRows(few).common,null);
});

test('Unmatched old and new parts stay separate; no filtering by triangle count',()=>{
 const o=single(),n=single(1,'附加件',{size:[4,10,14]});
 const removed=single(1,'底座',{size:[50,70,60]});
 const ctx=context([o,removed],[{...o,triangles:589},n]);
 const stats=counts(ctx.rows);
 assert.deepEqual([stats.all,stats.old,stats.new,stats.quiet],[3,1,1,1]);
 assert.match(ask(ctx.rows.find(r=>r.group==='old')).join(' '),/在途/);
 assert.match(ask(ctx.rows.find(r=>r.group==='new')).join(' '),/阶梯价/);
 assert.ok(searchable(ctx.rows.find(r=>r.group==='new')).includes('附加件'));
});

test('Export includes only requested rows, escapes formula-like strings and omits scene data',()=>{
 const payload='=HYPERLINK("x")\r\n<script>alert(1)</script>';
 const o=single(0,payload,{cad:{...CAD,material:'   \t+1+2'},path:['@cmd']});
 const ctx=context([o],[{...o,material:'-2+3'}],{search:'</style><script>',warnings:['<img onerror=x>']});
 const csv=revisionCSV(ctx),html=revisionHTML(ctx);
 assert.ok(csv.startsWith('\ufeff'));
 assert.match(csv,/"'=HYPERLINK/);assert.match(csv,/"'\+1\+2"/);assert.match(csv,/"'@cmd"/);
 assert.match(csv,/"'-2\+3"/);assert.equal(csv.split('\r\n').length,3);
 assert.doesNotMatch(html,/<script|<img|<iframe|blob:|data:image/);
 assert.match(html,/&lt;script&gt;/);assert.match(html,/内部采购评审/);
 assert.doesNotMatch(revisionHTML({...ctx,rows:[]}),/HYPERLINK/);
 assert.doesNotMatch(JSON.stringify(o),/geometry|attributes|matrixWorld|arrayBuffer/);
});

test('Unit and source warnings cover inch/mm, different formats and skipped geometry',()=>{
 const old=model([single()],{skipped:3}),now=model([single(0,undefined,{matrix:new T.Matrix4().makeScale(25.4,25.4,25.4)})],{format:'GLB',detail:false});
 const notices=compareWarnings(old,now).join('\n');
 for(const term of ['单位差','格式不同','跳过','网格精度'])assert.ok(notices.includes(term));
});

test('Measure queue reuses geometry across translated instances and does not transfer source buffers',async t=>{
 const queued=[],workers=[];
 const original=globalThis.Worker;
 t.after(()=>{if(original)globalThis.Worker=original;else delete globalThis.Worker});
 globalThis.Worker=class{
  constructor(){workers.push(this)}
  postMessage(items,transfers){
   const data=structuredClone(items,{transfer:transfers});
   queued.push({data,bytes:data[0].p.buffer.byteLength,count:transfers.length});
   setImmediate(()=>this.onmessage({data:data.map(revisionMeasure)}));
  }
  terminate(){this.done=true}
 };
 const p=part(),g=p.mesh.geometry,sourcePosition=g.attributes.position.array;
 const backing=new ArrayBuffer(2**20),subarray=new Float32Array(backing,4096,sourcePosition.length);
 subarray.set(sourcePosition);g.setAttribute('position',new T.BufferAttribute(subarray,3));
 const q=part(1,'平移件',{geometry:g,xyz:[100,100,100]});
 const r=part(2,'缩放件',{geometry:g,matrix:new T.Matrix4().makeScale(2,2,2)});
 const metrics=await measureParts([p,q,r,{id:3}],new AbortController().signal);
 assert.equal(metrics[0],metrics[1]);close(metrics[2].volume,19200);
 assert.match(metrics[3].problem,/无有效/);
 assert.equal(queued.length,1);assert.equal(queued[0].data.length,2);
 assert.equal(queued[0].count,2);assert.equal(queued[0].bytes,sourcePosition.byteLength);
 assert.equal(backing.byteLength,2**20);assert.ok(workers[0].done);assert.equal(g.index.count,36);
});

test('Measure queue rejects cancellation and malformed responses while stopping the worker',async t=>{
 const original=globalThis.Worker;
 t.after(()=>{if(original)globalThis.Worker=original;else delete globalThis.Worker});
 let terminated=0,mode='hold';
 globalThis.Worker=class{
  postMessage(){if(mode==='short')setImmediate(()=>this.onmessage({data:[]}))}
  terminate(){terminated++}
 };
 const controller=new AbortController(),pending=measureParts([part()],controller.signal);
 controller.abort();await assert.rejects(pending,{name:'AbortError'});
 await assert.rejects(measureParts([part()],controller.signal),{name:'AbortError'});
 mode='short';await assert.rejects(measureParts([part()],new AbortController().signal),/不完整/);
 assert.equal(terminated,2);
});

test('Each available mesh / integral / recorded pair is checked independently, including sub-mm³ solids',()=>{
 const p=part(0,undefined,{cad:{...CAD,volume:100}});
 for(const [mesh,integral,recorded,label] of [
  [103,100,101.5,'网格 / 积分'],
  [101.5,103,100,'积分 / 原图'],
  [103,101.5,100,'网格 / 原图'],
  [.00103,.001,.001015,'网格 / 积分']
 ]){
  const actual=describePart({...p,cad:{...CAD,volume:integral,recorded}},{volume:mesh});
  assert.equal(actual.volume,null);assert.equal(actual.check.conflict,true);
  assert.ok(actual.issues.join(' ').includes(label),actual.issues);
  assert.equal(actual.check.pairs.length,3);
  assert.equal(actual.recorded,recorded);
  assert.ok(evidenceRows({o:actual,n:actual}).some(row=>row[0]===label&&row[1]==='+3%'));
 }
 const permitted=describePart({...p,cad:{...CAD,volume:100,recorded:100}},{volume:102});
 assert.equal(permitted.check.conflict,false);
 assert.equal(permitted.volume,100);
});

test('Native STEP solid requires successful integral; Creo may use qualified closed mesh with optional audit value',()=>{
 const p=part(0,undefined,{cad:{...CAD,volume:null,recorded:2400}});
 const native=describe(p);
 assert.equal(native.volume,null);assert.match(native.issues.join(' '),/实体积分/);
 const creo=describe({...p,cad:{...p.cad,origin:'creo'}});
 assert.equal(creo.source,'mesh');assert.equal(creo.volume,2400);
 assert.equal(creo.check.pairs.length,1);
 const onlyMesh=describe({...p,cad:{kind:'solid',origin:'creo'}});
 assert.equal(onlyMesh.source,'mesh');assert.equal(onlyMesh.volume,2400);
 assert.equal(pairDetails(native,creo).canCompare,false);
 const rejected=describe({...p,cad:{kind:'solid',origin:'creo',recorded:1834}});
 assert.equal(rejected.source,'');assert.equal(rejected.volume,null);
 const pending=describe({...p,cad:{...CAD,pending:true}});
 assert.equal(pending.volume,null);
 const ctx=context([creo],[rejected]);
 assert.match(revisionCSV(ctx),/原图校验值/);assert.match(revisionCSV(ctx),/1834/);
 assert.match(revisionHTML(ctx),/1,834/);
 assert.match(compareWarnings(ctx.reference,ctx.current).join(' '),/偏差超过 2%/);
 assert.equal(ctx.rows[0].canCompare,false);
});

test('Imported solid and surface fallback ordinals cannot create identity by themselves',()=>{
 const fallback=[0,1].map(i=>single(i,'实体 '+(i+1),{raw:'COMPOUND / 实体 '+(i+1),path:['实体组']}));
 const named=[0,1].map(i=>single(i,'侧板 / 实体 '+(i+1),{path:['侧板']}));
 for(const entries of [fallback,named]){
  const m=matchParts(model(entries),model(entries.slice().reverse()));
  assert.equal(m.rows.length,4);assert.ok(m.rows.every(r=>r.unresolved));
 }
});

test('镜像件、相反分总成和同名不同图号不因外形接近而自动绑定',()=>{
 const pairs=[
  [single(0,'A101 左支架'),single(1,'A101 右支架')],
  [single(0,'A101 LH bracket'),single(1,'A101 RH bracket')],
  [single(0,'支架',{path:['左框']}),single(1,'支架',{path:['右框']})],
  [single(0,'同名盖板',{raw:'A101'}),single(1,'同名盖板',{raw:'A102'})]
 ];
 for(const [o,n] of pairs){
  const old=model([o]),next=model([n]);
  const v=matchParts(old,next);assert.equal(v.rows.length,2);assert.ok(v.rows.every(r=>r.unresolved));
  assert.match(candidates(o,[n]).list[0].reasons.join('、'),/人工核实/);
  const manual=manualState();setManual(manual,'link',o.id,n.id);
  const linked=describeRows(matchParts(old,next,manual)).rows[0];
  assert.equal(linked.confidence,'人工');assert.ok(linked.metadata);assert.match(linked.tags.join('、'),/图号不同|左右相反|左右标记相反/);
 }
});
test('GLB 封闭网格总体积超出包络时暂缓自动体积比较',()=>{
 const p=part(),x=describePart(p,{volume:4800,area:2000});
 assert.equal(x.volume,null);assert.match(x.issues.join(' '),/网格体积超过包络/);
 assert.equal(pairDetails(x,x).canCompare,false);
});

test('同一文件经不同引擎导入、同名实例换位或绑定变更，不继承上轮的人工关系',async()=>{
 const {canKeepLinks}=await import('../revision-core.js');
 const old=model([single(0,'Part_1')],{hash:'same',engine:'engine01',binding:'members-a'});
 assert.equal(canKeepLinks(old,structuredClone(old)),true);
 for(const patch of [{engine:'engine02'},{binding:'members-b'},{parts:[single(0,'Part_1',{xyz:[1,0,0]})]}]){
  const fresh={...old,...patch};
  assert.equal(canKeepLinks(old,fresh),false);
  assert.ok(matchParts(old,fresh).rows.every(r=>r.unresolved));
 }
 const source=model([single(0,'条材',{cad:{...CAD,origin:'step-supplement'}})]);
 const compared=paired(source.parts[0],source.parts[0]);
 assert.match(detailRows(compared).flat().join(' '),/配套 STEP 积分/);
});
