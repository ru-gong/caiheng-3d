import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from '../vendor/three/build/three.module.js';
import {buildReport,csvCell} from '../report.js';
import {transferPart,shareDocument} from '../share.js';
import {inventoryStep} from '../step-summary.js';
import {runInNewContext} from 'node:vm';
const note={category:'模具与成型',status:'待确认',parts:'转子',picture:'',reply:'',question:'<script>doSomething()</script>',measure:[['直径','5.3']],shape:[['密度','2.7']],money:[['含税','内部金额998']],warnings:['内部风险334'],share:true};
test('Supplier HTML contains no internal fields or excluded notes, even their screenshots',()=>{
 const data=[note,{...note,share:false,parts:'私有材料',picture:'data:image/jpeg;base64,PRIVATE'}];
 const meta={subject:'A&X',batch:'<img>'};
 const publicHTML=buildReport(data,meta,false);
 assert.match(publicHTML,/A&amp;X/);assert.match(publicHTML,/5\.3/);assert.match(publicHTML,/2\.7/);
 assert.doesNotMatch(publicHTML,/内部金额|内部风险|PRIVATE|私有材料|<script>|<img>/);
 assert.equal(buildReport(data.slice(1),meta,false),'');
 const internal=buildReport(data,meta,true);for(const v of ['内部金额','内部风险','PRIVATE','私有材料'])assert.ok(internal.includes(v));
});
test('Spreadsheet cells are quoted and formula-looking part names are text',()=>{
 assert.equal(csvCell(' +COUNT(1)'),'"\' +COUNT(1)"');
 assert.equal(csvCell('a"b'),'"a""b"');
 assert.equal(csvCell('=42'),'"\'=42"');
});
function make(){
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,900,700,600],3));g.setIndex([0,1,2]);
 return {name:'MY_PRIVATE_TEXT </script> <iframe>',mesh:new T.Mesh(g),matrix:new T.Matrix4().makeTranslation(11,11,11),box:new T.Box3(new T.Vector3(11,11,11),new T.Vector3(12,12,11)),displayColor:new T.Color(0xffaa00)};
}
test('Portable geometry excludes private unreferenced vertices and resets world origin',()=>{
 const o=transferPart(make(),new T.Vector3(11,11,11),'零件 1');
 assert.deepEqual([...new Float32Array(Uint8Array.from(Buffer.from(o.v,'base64')).buffer)],[0,0,0,1,0,0,0,1,0]);
 assert.doesNotMatch(JSON.stringify(o),/PRIVATE/);
});
test('Portable document embeds all scripts, escapes names and defaults to anonymous parts',async()=>{
 const prev=global.fetch;
 global.fetch=async url=>({ok:true,text:async()=>readFileSync(new URL('../'+url,import.meta.url),'utf8')});
 try{
  const anon=await shareDocument([make()],false),named=await shareDocument([make()],true);
  assert.doesNotMatch(anon,/MY_PRIVATE_TEXT|<script src|<iframe>|\.glb\b/);assert.match(anon,/data:text\/javascript;base64/);
  assert.match(named,/MY_PRIVATE_TEXT/);assert.doesNotMatch(named,/<iframe>/);assert.equal((named.match(/<\/script>/g)||[]).length,2);
 }finally{global.fetch=prev}
});
test('STEP representation inventory ignores comments, strings and escaped apostrophes',()=>{
 const t="/* #2=OPEN_SHELL() */ #33=MANIFOLD_SOLID_BREP('A''=CLOSED_SHELL()');#102= OPEN_SHELL(); #59=closed_shell('');";
 assert.deepEqual(inventoryStep(new TextEncoder().encode(t)),{solid:1,open:1,closed:1,surfaces:0,assembly:0});
 const r=inventoryStep(readFileSync(new URL('../assets/drive.step',import.meta.url)));
 assert.equal(r.closed,21);assert.equal(r.solid,21);assert.equal(r.open,0);
});
test('CAD edge pass: boundary and creases visible, planar diagonal and seams removed',()=>{
 const script=readFileSync(new URL('../edge-worker.js',import.meta.url),'utf8');
 let out;
 const self={postMessage(v){out=v[0]}};
 runInNewContext(script,{self});
 const g=new T.BoxGeometry(10,10,10).toNonIndexed();
 self.onmessage({data:[{xyz:g.attributes.position.array,id:0,angle:26}]});
 assert.equal(out.index.length,24);
 self.onmessage({data:[{xyz:new Float32Array([0,0,0, 1,0,0, 0,1,0, 1,0,0, 1,1,0, 0,1,0]),id:1,angle:26}]});
 assert.equal(out.index.length,8);
});
