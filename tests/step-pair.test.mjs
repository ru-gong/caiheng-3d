import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {native,nativePath as path} from './native-helpers.mjs';
import {execFileSync} from 'node:child_process';
import {Readable} from 'node:stream';
import {Box3} from '../vendor/three/build/three.module.js';
import {createStepScene,disposeModel} from '../model-import.js';
import {decodeNative} from '../step-native.js';
import {availableStepPair,matchStepPair,budget} from '../step-pair.js';
const drawing=readFileSync(new URL('../assets/drive.step',import.meta.url));
const solve=(i,j,bytes=drawing)=>JSON.parse(execFileSync(path('chverify'),[String(i),String(j)],{input:bytes,timeout:15000}));
export async function modelFromNative(bytes=drawing){
 const data=execFileSync(path('chstep'),['--preview'],{input:bytes,maxBuffer:80<<20,timeout:60000});
 const r=await decodeNative(Readable.toWeb(Readable.from([data])));
 assert.equal(await r.settled,true);
 const root=createStepScene(r),parts=[];
 root.updateMatrixWorld(true);
 root.traverse(p=>{
   if(!p.isMesh)return;
   parts.push({id:parts.length,stepPrototype:p.userData.prototypeNumber,raw:p.name,cad:p.userData.cad,
      matrix:p.matrixWorld,box:new Box3().setFromObject(p,true)});
 });
 disposeModel(root);
 return {parts,hash:'a'.repeat(64),config:{format:'STEP',file:new Blob([bytes])},native:r.native,engine:r.engine,originalCount:r.originalCount};
}
test('a coating is the net added thickness per side, never a density or price change',()=>{
 const result=budget(5.8,['.05','0.03','15','10','5.7']);
 assert.ok(Math.abs(result.remaining-5.695)<1e-9);
 assert.ok(Math.abs(result.margin+.005)<1e-9);
 assert.ok(budget(1,['.4','.55','20','30','0']).uncertain);
 assert.equal(budget(0,['0','0','0','0','0']),null);
 for(const v of [' -1','-1','','0.00000001','1e6','NaN',0,null,Infinity])assert.equal(budget(2,['0','0',v,'0','1']),null);
});
test('match occurrences and reject partial, missing or shifted members',{skip:!native},async()=>{
 const m=await modelFromNative(),a=m.parts[18],b=m.parts[19],r=solve(18,19);
 const host={protocol:'http:',hostname:'127.0.0.1',port:'8686'};
 assert.ok(availableStepPair(m,a,b,host));
 assert.ok(!availableStepPair(m,a,a,host));
 assert.ok(!availableStepPair(m,a,b,{...host,hostname:'example.org'}));
 assert.ok(!availableStepPair({...m,skipped:1},a,b,host));
 assert.ok(!availableStepPair({...m,config:{format:'GLB'}},a,b,host));
 assert.ok(!availableStepPair(m,{...a},b,host));
 assert.ok(Math.abs(matchStepPair(m,{a,b},r).distance-5.8)<1e-6);
 for(const tweak of [
   s=>s.count--,s=>s.unique++,s=>s.a.id++,s=>s.a.name='unrelated',
   s=>s.b.prototype--,s=>s.b.matrix[12]+=1,s=>s.distance=NaN,
   s=>s.b.box[1]+=4,s=>s.b.volume*=1.04,s=>s.pointA[0]+=2,
   s=>s.a.faces++,s=>s.b.area=Infinity,s=>s.intersection=true,s=>s.b.solid=false
 ]){
   const t=structuredClone(r);tweak(t);
   assert.throws(()=>matchStepPair(m,{a,b},t));
 }
});
test('independent surface checks on contact, repetition and accurately spaced metal parts',{skip:!native},async()=>{
 const m=await modelFromNative();
 const pair=(i,j)=>matchStepPair(m,{a:m.parts[i],b:m.parts[j]},solve(i,j));
 const ref=pair(0,1);
 assert.ok(Math.abs(ref.distance-2)<1e-6);
 assert.ok(Math.abs(ref.a.volume-236384.61872294068)<.01);
 assert.ok(Math.abs(ref.b.volume-71996.36937870499)<.01);
 assert.equal(pair(0,2).distance,0);
 const repeated=pair(28,31);assert.equal(repeated.a.prototype,repeated.b.prototype);
 assert.notDeepEqual(repeated.a.matrix,repeated.b.matrix);
 assert.ok(repeated.distance>10);
});
import {canMeasureStep,matchStepProperties} from '../step-pair.js';
import {reconcileProperties,propertyEvidence,publishAreas} from '../step-properties.js';
test('native STEP properties preserve order, physical units, duplicate prototypes and old volume basis',{skip:!native},async()=>{
 const m=await modelFromNative(),parts=m.parts,[h01,h02]=parts;
 for(const p of parts)p.name=p.raw;
 const host={protocol:'http:',hostname:'127.0.0.1',port:'8660'};
 assert.equal(canMeasureStep(m,parts,host),true);
 assert.equal(canMeasureStep(m,[h01],host),true);
 assert.equal(canMeasureStep(m,[h01,h01],host),false);
 assert.equal(canMeasureStep(m,parts.concat(h01),host),false);
 assert.equal(canMeasureStep(m,[],host),false);
 const read=ids=>JSON.parse(execFileSync(path('chverify'),['--properties',...ids.map(String)],{input:drawing,timeout:30000}));
 const result=read(parts.map(x=>x.id));
 const rows=matchStepProperties(m,parts,result);
 assert.equal(rows.length,32);
 assert.ok(Math.abs(rows[0].volume-236384.6187229)<.001);
 assert.ok(Math.abs(rows[1].volume-71996.3693787)<.001);
 assert.ok(Math.abs(rows[1].area-20151.58)<.1);
 const member={...rows[1],area:-1};
 assert.throws(()=>matchStepProperties(m,[h02],{...result,items:[member]}));
 assert.throws(()=>matchStepProperties(m,parts,{...result,items:rows.slice(0,31)}));
 assert.throws(()=>matchStepProperties(m,parts.toReversed(),result));
 assert.throws(()=>matchStepProperties(m,parts,{...result,count:31}));
 assert.deepEqual(matchStepProperties(m,[h02,h01],read([1,0])),[rows[1],rows[0]]);
 for(const ids of [[0,0],[1,32],[0,'1.9'],[-1],['a'],parts.map(x=>x.id).concat(0)])assert.throws(()=>execFileSync(path('chverify'),['--properties',...ids.map(String)],{input:drawing,timeout:30000}));
 const basis={density:2.7,material:'铝',meshes:rows.map(x=>({volume:x.volume,area:x.area})),manual:false};
 const source=h01.cad.volume,old=h01.cad;
 const r=reconcileProperties(parts,rows,basis);
 assert.equal(r.reason,'');assert.equal(r.records,32);
 assert.ok(Math.abs(r.mass-rows.reduce((s,x)=>s+x.volume*2.7/1000,0))<.001);
 assert.ok(propertyEvidence(r).rows.some(([k])=>k==='积分试重'));
 publishAreas(r);
 assert.ok(h01.cad.area>82000);assert.notEqual(old,h01.cad);assert.equal(h01.cad.volume,source);
 assert.equal(reconcileProperties(parts,rows,{...basis,manual:true}).mass,null);
 assert.equal(reconcileProperties(parts,rows,{...basis,density:null}).mass,null);
 assert.equal(reconcileProperties(parts,rows,{...basis,meshes:rows.map(()=>null)}).mass,null);
 const suspect=reconcileProperties(parts,rows,{...basis,meshes:rows.map(x=>({volume:x.volume,area:x.area*1.05}))});
 assert.equal(suspect.mass,null);publishAreas(suspect);
 assert.equal(h01.cad.areaHold,true);assert.equal(h01.cad.area,undefined);
 publishAreas(r);assert.equal(h01.cad.areaHold,false);assert.equal(h01.cad.area,rows[0].area);
 assert.equal(reconcileProperties(parts,rows,{...basis,meshes:rows.map(x=>({volume:x.volume*.97,area:x.area}))}).mass,null);
 assert.equal(reconcileProperties(parts,rows.with(0,{...rows[0],volume:0,solid:false}),basis).volume,null);
});

test('Dense frame supports properties while surface pairs keep their own work bounds',()=>{
 const sample=n=>({stepPrototype:0,cad:{faces:n}});
 const parts=[sample(5485),sample(10000),sample(5000),sample(500),sample(501)];
 parts.forEach((p,i)=>{p.id=i;p.stepPrototype=i});
 const cfg={engine:'occt79.2',config:{format:'STEP',file:{}},hash:'a',native:{},parts};
 const host={protocol:'http:',hostname:'127.0.0.1',port:'8686'};
 assert.ok(canMeasureStep(cfg,[parts[0],parts[1]],host));
 assert.ok(!canMeasureStep(cfg,parts.slice(0,3),host));
 assert.ok(!availableStepPair(cfg,parts[0],parts[3],host));
 assert.ok(availableStepPair(cfg,parts[2],parts[3],host));
 assert.ok(!availableStepPair(cfg,parts[2],parts[4],host));
 parts[1].cad.faces=10001;
 assert.ok(!canMeasureStep(cfg,[parts[1]],host));
})

import {createRequire} from 'node:module';
import {StepVolumeMismatch} from '../step-pair.js';
import {holdAffected,disputeEvidence,openProperties} from '../step-properties.js';
import {qualify,evidenceRows} from '../volume-control.js';
import {areaEvidence} from '../coating-geometry.js';
test('a numerical dispute names the prototype and pauses estimates without changing the input geometry',{skip:!native},async()=>{
 const m=await modelFromNative(),first=m.parts[28],other=m.parts[31],a=m.parts[0];
 const result=solve(28,0),previous=first.cad,baseline=previous.volume;
 assert.equal(first.stepPrototype,other.stepPrototype);
 assert.equal(first.cad.volume,other.cad.volume);
 result.a.volume*=1.002445;
 let error;
 assert.throws(()=>matchStepPair(m,{a:first,b:a},result),e=>(error=e) instanceof StepVolumeMismatch);
 assert.ok(error.message.includes('#28')&&error.message.includes('0.2439%'));
 const shifted=structuredClone(result);shifted.a.box[0]+=2;
 assert.throws(()=>matchStepPair(m,{a:first,b:a},shifted),/未对应/);
 assert.deepEqual(holdAffected({...m,parts:[]},error),[]);
 assert.deepEqual(holdAffected(m,new Error('invalid')),[]);
 const affected=holdAffected(m,error);
 assert.ok(affected.includes(first)&&affected.includes(other)&&!affected.includes(a));
 assert.equal(previous.reviewVolume,undefined);
 for(const p of affected){
   assert.equal(p.cad.volume,baseline);
   const r=qualify({volume:baseline},p.cad);
   assert.equal(r.volume,null);
   assert.ok(r.problem.includes('积分'));
   assert.ok(evidenceRows([r]).some(([k])=>k==='体积待核'));
   assert.ok(evidenceRows([r]).some(([k,v])=>k==='复核提醒'&&v.includes('0.2%')));
   assert.equal(areaEvidence(p.cad,{area:12}).mm2,null);
 }
 assert.ok(qualify({volume:a.cad.volume},a.cad).volume>0);
 const ev=disputeEvidence(error,affected.length);
 assert.ok(ev.question.includes('图纸版本'));
 assert.ok(ev.rows[1][1].includes('cm³')&&ev.rows[1][1]!==ev.rows[2][1]);
});
test('a conflicted selection offers focused follow-up, remaining items only and review evidence',{skip:!native||!process.env.INSPECT_JSDOM},async t=>{
 const m=await modelFromNative(),selection=[m.parts[0],m.parts[1]];
 const result=JSON.parse(execFileSync(path('chverify'),['--properties','0','1'],{input:drawing,timeout:30000}));
 result.items[0].volume*=1.002445;
 const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
 const dom=new JSDOM('<body></body>',{url:'http://127.0.0.1:8686/'});
 const {document}=dom.window;
 dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 const prior=Object.fromEntries(['document','location','fetch'].map(k=>[k,globalThis[k]]));
 globalThis.document=document;globalThis.location=dom.window.location;
 globalThis.fetch=async()=>new Response(JSON.stringify(result),{headers:{'X-Caiheng-Properties':'1','X-Caiheng-Source':m.hash}});
 t.after(()=>{dom.window.close();for(const [k,v] of Object.entries(prior))if(v===undefined)delete globalThis[k];else globalThis[k]=v});
 selection[0].name='<b>Part</b>';
 for(const action of ['locate','rest','record']){
   let got;
   const callback=x=>got=x;
   const d=openProperties({model:m,selection,getBasis:()=>assert.fail('no basis on failed verification'),onDispute:holdAffected,retryOthers:callback,showAffected:callback,record:callback});
   try{
     await new Promise(r=>setImmediate(r));
     assert.equal(document.querySelector('dialog b'),null);
     assert.ok(document.body.textContent.includes('单独复核其余 1 件'),document.body.textContent);
     document.querySelector('[data-'+action+']').click();
     if(action==='locate')assert.equal(got,selection[0]);
     if(action==='rest')assert.deepEqual(got,[selection[1]]);
     if(action==='record')assert.ok(got.question.includes('图纸版本'));
     assert.equal(document.querySelector('dialog'),null);
   }finally{d.close()}
 }
});
