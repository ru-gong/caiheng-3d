import test from 'node:test';
import assert from 'node:assert/strict';
import {validateFill} from '../creo-fill-geometry.js';
import {pairRows,fillMesh} from '../creo-fill-core.js';
import {qualify,compareVolumes,evidenceRows} from '../volume-control.js';
import {samePlace,partCheck,qualityCsv} from '../model-quality.js';
const points=Array.from({length:8},(_,i)=>[i&1,(i>>1)&1,i>>2]);
const faces=Float32Array.from([0,3,1,0,2,3, 4,5,7,4,7,6, 0,1,5,0,5,4, 2,6,7,2,7,3, 0,4,6,0,6,2, 1,3,7,1,7,5].flatMap(i=>points[i]));
const edges=Float32Array.from([0,1,1,3,3,2,2,0,4,5,5,7,7,6,6,4,0,4,1,5,2,6,3,7].flatMap(i=>points[i]));
const cad={kind:'solid',faces:6,volume:1,original:6,error:.00001,recorded:1};
const sample={faces,edges,reference:edges.slice(),local:[0,0,0,1,1,1],validation:{mm3:1,mm2:6},cad};
test('Supplement: matched local solid checks all 72 endpoint and midpoint distances',()=>{
 const check=validateFill(sample);
 assert.equal(check.samples,72);assert.equal(check.mm3,1);assert.equal(check.mm2,6);assert.equal(check.maxWire,0);
 assert.deepEqual(check.box,sample.local);
});
test('Supplement: no silent alignment, missing faces, nonmanifold shells or unchecked integrals',()=>{
 for(const [arg,re] of [
   [{local:[10,10,10,11,11,11]},/包络/],[{local:[0,0,0,1,1,0]},/范围/],
   [{cad:{...cad,original:7}},/积分/],[{cad:{...cad,error:.1}},/误差/],
   [{cad:{...cad,missing:1}},/积分/],[{cad:{...cad,pending:true}},/积分/],
   [{validation:{mm3:2}},/历史体积/],[{validation:{mm2:4}},/历史面积/],
   [{faces:faces.slice(9)},/待核/],[{faces:new Float32Array([...faces,...faces])},/待核/]
 ])assert.throws(()=>validateFill({...sample,...arg}),re);
});
test('Supplement: equal bounding boxes and volume cannot hide an extra or missing internal feature',()=>{
 const variant=Float32Array.from([...edges,0,.5,.5,1,.5,.5]);
 for(const key of ['edges','reference'])assert.throws(()=>validateFill({...sample,[key]:variant}),/边线不符/);
 assert.throws(()=>validateFill({...sample,edges:edges.slice(6)}),/边线不符/);
});
test('Supplement: zero-thickness wire comparisons split trees without mutating either file',()=>{
 const many=Float32Array.from(Array(6).fill([...edges]).flat());
 const copy=many.slice();
 assert.equal(validateFill({...sample,edges:many}).maxWire,0);
 assert.deepEqual(many,copy);
});
test('Supplement: never promote a lower-priority match over an ambiguous save',()=>{
 const base={file:{name:'a.stp',size:100},sameFolder:true};
 const inputs=new Map([['a',{nodes:[{}],record:{data:{positions:edges}}}]]);
 const run=rows=>pairRows(inputs,{companions:()=>rows})[0].problem;
 assert.equal(run([base]),'');
 assert.match(run([{...base,ambiguous:true,warnings:['保存序号冲突']},base]),/冲突/);
 assert.match(run([{...base,sameFolder:false}]),/同目录/);
 assert.match(run([{...base,glb:true}]),/同名/);
 inputs.set('b',inputs.get('a'));
 assert.ok(pairRows(inputs,{companions:()=>[base]}).every(r=>r.problem));
});
test('Supplement: guard against duplicate bindings, non-local placements and assembly roots',()=>{
 const raw={native:{inventory:{solid:1},solids:1,integrated:1},root:{meshes:[0],children:[]},
 meshes:[{positions:faces,indices:Uint32Array.from({length:36},(_,i)=>i),cad}]};
 assert.deepEqual(fillMesh(raw).faces,faces);
 assert.throws(()=>fillMesh({...raw,skipped:1}),/单一/);
 assert.throws(()=>fillMesh({...raw,root:{...raw.root,meshes:[0,0]}}),/多个/);
 assert.throws(()=>fillMesh({...raw,root:{...raw.root,matrix:[1,0,0,1]}}),/变换/);
 assert.throws(()=>fillMesh({...raw,native:{...raw.native,inventory:{solid:1,assembly:1}}}),/单一/);
});
test('Quality: ordered comparisons, units, supplements and boundary values',()=>{
 assert.equal(compareVolumes(102,100).conflict,false);
 assert.equal(compareVolumes(102.001,100).conflict,true);
 assert.equal(compareVolumes(101.3,100,99).conflict,true);
 assert.equal(qualify({volume:.001},cad,1000).volume,.001);
 const source={...cad,origin:'step-supplement',fillName:'a.step',fillGap:.002};
 const result=qualify({volume:1},source);
 assert.match(result.basis,/配套 STEP/);
 assert.match(JSON.stringify(evidenceRows([result])),/0.002 mm/);
 const row=partCheck({name:'=cmd',id:0,cad:source},{volume:.001},null);
 assert.equal(row.status,'pass');assert.match(row.why,/补面/);
 assert.match(qualityCsv([row],'scope','test'),/"'=cmd"/);
 for(const [arg,re] of [[{pending:true},/等待/],[{recorded:.7},/偏差/],[{error:.011},/误差/],[{missing:1},/缺面/],[{kind:'surface'},/曲面/],[{volume:null},/积分/]]){
   const x=qualify({volume:1},{...cad,...arg});
   assert.equal(x.volume,null);assert.match(x.problem,re);
 }
});
test('Quality: flag co-located named instances while retaining their independent identity',()=>{
 const a={id:0,name:'轴',mesh:{geometry:{}},matrix:{elements:[]},box:{min:{x:0,y:0,z:0},max:{x:3,y:4,z:2}},tris:12};
 const b={...a,id:1,mesh:{geometry:{}}},c={...a,id:2,name:'轴套'};
 const groups=samePlace([a,b,c]);
 assert.deepEqual(groups.get(a),[a,b]);assert.equal(groups.has(c),false);
});
