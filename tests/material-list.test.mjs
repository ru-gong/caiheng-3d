// node --test tests/material-list.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/build/three.module.js';
import {materialRow,materialTotals,materialCSV,savedEntries,readEntries,createMaterialList,packageGeometry,createVolumeQueue} from '../material-list.js';
import {measureBatch} from '../material-list-worker.js';

const base=new T.BoxGeometry(10,10,10);
const part=(id,g=base,m=new T.Matrix4())=>({id,name:'零件 #'+id,path:['分总成'],type:'零件',mesh:{geometry:g},matrix:m});
const entry={material:'6063',density:2.7,process:'挤压',note:'',volume:null,weight:null};
const mesh={volume:1,problem:'',degenerate:0};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,a+' ≠ '+b);

test('No implicit density or mass, even with a supplied weight',()=>{
 const p=part(0);
 const empty=materialRow(p,undefined,mesh);
 assert.equal(empty.mass,null);assert.deepEqual(empty.issues,['未赋材']);
 const noMaterial=materialRow(p,{...entry,material:'',density:null,weight:100},mesh);
 assert.equal(noMaterial.mass,null);assert.equal(noMaterial.manual,true);
 const pending=materialRow(p,entry);
 assert.equal(pending.mass,null);assert.deepEqual(pending.issues,['待算体积']);
 const totals=materialTotals([empty,noMaterial,pending]);
 assert.equal(totals.counted,0);assert.equal(totals.missing,2);assert.equal(totals.review,3);
});

test('One row per instance, split totals by material and density, preserve overrides',()=>{
 const rows=[
  materialRow(part(0),entry,mesh),
  materialRow(part(1),{...entry,density:2.74},mesh),
  materialRow(part(2),{...entry,material:'钢',density:7.85,volume:2,note:'原图'},mesh),
  materialRow(part(3),{...entry,weight:7.1,note:'称重单'},mesh),
  materialRow(part(4),{...entry,volume:100},{volume:null,problem:'网格存在开口'}),
  materialRow(part(5),entry,{volume:null,problem:'非流形'})
 ];
 const t=materialTotals(rows);
 assert.equal(t.groups.length,3);assert.equal(t.groups[0].parts,4);assert.equal(t.groups[0].counted,3);
 assert.equal(t.counted,5);assert.equal(t.review,2);assert.equal(t.abnormal,2);assert.equal(t.manual,3);
 assert.ok(Math.abs(t.total-(2.7+2.74+15.7+7.1+270))<1e-8);
 assert.equal(rows[2].usedVolume,2);assert.equal(rows[3].mass,7.1);
 assert.equal(rows[4].issues.includes('待补手填依据'),true);assert.equal(rows[5].mass,null);
});

test('State validation is atomic and rejects unknown IDs, schema drift, and invalid types',()=>{
 const parts=[part(0),part(2)];
 const e=new Map([[0,{...entry,weight:15,note:'称重记录'}],[2,{...entry,volume:20}]]);
 const state=savedEntries(e);
 assert.deepEqual(readEntries(state,parts),e);
 const view=createMaterialList({getParts:()=>parts,getSelected:()=>[],choose:()=>{}});
 view.restoreState(state);
 state.items[0].weight=42;
 assert.equal(view.saveState().items[0].weight,15);
 const copy=view.saveState();copy.items[1].volume=300;
 assert.equal(view.saveState().items[1].volume,20);
 const original=view.saveState();
 const bad=[null,[],{...state,version:2},{...state,other:true},{...state,items:['x']},{...state,items:[state.items[0],state.items[0]]}];
 for(const patch of [{id:1},{id:'0'},{id:-1},{extra:1},{material:''},{material:7},{density:0},{density:Infinity},{density:'2.7'},{density:101},{volume:0},{weight:NaN},{volume:3,weight:2},{note:'a\n'},{process:'a'.repeat(61)}]){
  bad.push({version:1,items:[{id:0,...entry,...patch}]});
 }
 for(const b of bad){assert.throws(()=>view.restoreState(b));assert.deepEqual(view.saveState(),original)}
 view.restoreState(undefined);assert.deepEqual(view.saveState(),{version:1,items:[]});
 view.restoreState(original);view.reset();view.restoreState(undefined);assert.equal(view.saveState().items.length,0);
});

test('Offline CSV preserves units and text, excludes unassigned mass, escapes spreadsheet formulas',()=>{
 const p=part(0);p.name='\t =2*20';p.path=['a,b','位置"甲"'];
 const value=materialCSV([materialRow(p,{...entry,note:'@危险函数',process:' +1',material:'-1'},mesh),materialRow(part(1),undefined,mesh)]);
 assert.ok(value.startsWith('\ufeff'));assert.ok(value.includes('计入重量 g'));
 assert.ok(value.includes('"\'=2*20"'));assert.ok(value.includes('"\'@危险函数"'));assert.ok(value.includes('"\'+1"'));assert.ok(value.includes('"\'-1"'));
 assert.ok(value.includes('"a,b / 位置""甲"""'));
 assert.equal(value.split('\r\n').length,4);
 assert.ok(value.includes(',2.7,"网格估算","已计入"'));assert.ok(value.includes(',"未计入","未赋材"'));
});

test('Only transfer each geometry view, retain input buffers, keep scaling and reflection',()=>{
 const g=base.clone(),buf=new ArrayBuffer(2**20);
 const pos=new Float32Array(buf,1000,g.attributes.position.array.length);
 const idx=new Uint16Array(buf,10000,g.index.array.length);
 pos.set(g.attributes.position.array);idx.set(g.index.array);
 g.setAttribute('position',new T.BufferAttribute(pos,3));
 g.setIndex(new T.BufferAttribute(idx,1));
 const transfers=[],seen=new Map();
 const a=packageGeometry(part(0,g),transfers,seen);
 const b=packageGeometry(part(1,g,new T.Matrix4().makeScale(-1,2,3).setPosition(1e10,-1e11,0)),transfers,seen);
 assert.equal(transfers.length,2);assert.equal(a.p,b.p);assert.equal(a.i,b.i);
 assert.equal(transfers[0].byteLength,pos.byteLength);assert.equal(transfers[1].byteLength,idx.byteLength);
 const sent=structuredClone([a,b,{p:new Float32Array(2)}],{transfer:transfers});
 const [x,y,z]=measureBatch(sent);
 near(x.volume,1);near(y.volume,6);assert.equal(z.volume,null);
 assert.equal(buf.byteLength,2**20);assert.equal(pos[0],base.attributes.position.array[0]);
});

test('7882 parts reuse translated meshes, bounded batches, stale messages ignored and cancelled work resumes',async t=>{
 const prior=globalThis.Worker;
 const batches=[];let handles=0;
 class StubWorker {
  constructor(){handles++}
  terminate(){handles--}
  postMessage(items,transfer){
   const copy=structuredClone(items,{transfer});
   batches.push(copy.length);
   const reply=this.onmessage;
   // Simulate a late reply even when terminated.
   setImmediate(()=>reply({data:measureBatch(copy)}));
  }
 }
 globalThis.Worker=StubWorker;
 t.after(()=>{if(prior===undefined)delete globalThis.Worker;else globalThis.Worker=prior});
 const q=createVolumeQueue();
 const parts=Array.from({length:7882},(_,i)=>part(i,base,new T.Matrix4().makeScale(1,1,i%201+1).setPosition(i,0,0)));
 let stale=0;
 q.start(parts,()=>stale++);
 q.cancel();
 assert.equal(handles,0);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(stale,1);
 assert.equal(q.result(parts[0]),undefined);
 const history=[];
 const run=items=>new Promise((resolve,reject)=>q.start(items,(n,size,error)=>{
  if(error)reject(Error(error));
  history.push(n);
  if(n===size)resolve();
 }));
 await run(parts.slice(0,1));near(q.result(parts[0]).volume,1);
 batches.length=0;
 await run(parts);
 assert.equal(history.at(-1),7882);assert.equal(handles,0);
 assert.ok(batches.every(n=>n<=80));assert.equal(batches.reduce((s,n)=>s+n,0),200);
 for(const p of parts)near(q.result(p).volume,p.id%201+1);
 const count=batches.length;
 await run(parts);
 assert.equal(count,batches.length);assert.equal(handles,0);
});

test('Dialog controller applies same-name batches, undoes changes, locates a single instance and closes', t=>{
 const ui={},orig={Worker:globalThis.Worker,document:globalThis.document};
 let dialog,marks=0,located;
 t.after(()=>{for(const [k,v] of Object.entries(orig)){if(v===undefined)delete globalThis[k];else globalThis[k]=v}});
 function node(ref){return {dataset:{ref},value:'',hidden:false,options:[{}],listeners:{},classList:{toggle(){}},
  get valueAsNumber(){return this.value===''?NaN:Number(this.value)},
  addEventListener(k,f){this.listeners[k]=f},setAttribute(){},append(){},
  showModal(){this.open=true},close(){this.open=false},remove(){this.removed=true},
  focus(){},contains(){return false},querySelectorAll(){
   for(const m of this.innerHTML.matchAll(/data-ref="([^"]+)"/g))ui[m[1]]=node(m[1]);
   ui.groups.hidden=true;
   return Object.values(ui);
  }}}
 globalThis.document={body:{append(){}},createElement(tag){
  assert.equal(tag,'dialog');
  dialog=node();dialog.ownerDocument=document;return dialog;
 }};
 globalThis.Worker=class{terminate(){}postMessage(items){this.onmessage({data:measureBatch(items)})}};
 const parts=[part(0),part(1),{...part(2),type:'不同组'}];
 const w=createMaterialList({getParts:()=>parts,getSelected:()=>[parts[0]],choose:(...a)=>located=a,mark:()=>marks++});
 const click=(act,id)=>dialog.listeners.click({target:{closest:()=>({dataset:{act,id}})}});
 const edit=(target,value)=>{ui[target].value=value;ui.form.listeners.input({target:ui[target]})};
 const apply=()=>ui.form.listeners.submit({preventDefault(){}});
 w.open();
 assert.equal(ui.editing.textContent,'编辑单件');
 assert.equal(ui.mass.textContent,'—');
 edit('preset','al');apply();
 assert.equal(marks,1);assert.equal(ui.mass.textContent,'2.7 g');
 click('all');click('same','1');edit('preset','steel');edit('process','冲压');apply();
 assert.equal(w.saveState().items.length,2);
 assert.ok(w.saveState().items.every(x=>x.process==='冲压'&&x.density===7.85));
 assert.equal(ui.mass.textContent,'15.7 g');
 click('undo');assert.equal(ui.mass.textContent,'2.7 g');
 click('selected');edit('override','weight');edit('value','300');edit('note','原图复核');apply();
 assert.equal(ui.mass.textContent,'300 g');
 click('locate','0');assert.equal(located[0][0].id,0);assert.equal(located[1],'only');assert.equal(located[2],true);
 assert(dialog.removed);assert.equal(dialog.open,false);
});
