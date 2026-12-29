import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import * as T from '../vendor/three/build/three.module.js';
import {createProcurement} from '../procurement.js';
import {measureMesh,profileSections,suggestProfileAxis} from '../procurement-geometry.js';
import {extrusion} from '../extrusion-engine.js';
import {compareStocks} from '../stock.js';
import {solveStock,stockInput,stockProposal} from '../stock-geometry.js';
const raw=(id=0)=>{
 const geometry=new T.BoxGeometry(10,20,125);
 const matrix=new T.Matrix4().makeTranslation(30.5,40,50);
 const mesh=new T.Mesh(geometry);mesh.matrixAutoUpdate=false;mesh.matrix.copy(matrix);mesh.updateMatrixWorld(true);
 const box=new T.Box3().setFromObject(mesh,true);
 return {id,name:'样件 '+id,mesh,matrix,box,tris:12,selected:true};
};
const task=class{
 postMessage({task,items,normal,volume}){
   const data=task==='measure'?{results:items.map(measureMesh)}:{result:task==='profile'?profileSections(items,normal):
      task==='profile-auto'?suggestProfileAxis(items,volume):{area:200,spread:0}};
   queueMicrotask(()=>{if(!this.stop)this.onmessage({data})});
 }
 terminate(){this.stop=true}
};
async function mock(t,restore={}){
 const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM||'jsdom');
 const d=new JSDOM('<div id="test"></div>'),old={};
 for(const [k,v] of Object.entries({document:d.window.document,Event:d.window.Event,Worker:task})){
   old[k]=globalThis[k];globalThis[k]=v;
 }
 t.after(()=>{for(const k in old)globalThis[k]=old[k];d.window.close()});
 const el=document.getElementById('test'),log={};
 const panel=createProcurement({el,openCuts:x=>log.cut=x,openStock:x=>log.stock=x,openStation:x=>log.station=x,
   openPress:x=>log.press=x,notify:x=>log.message=x});
 const action=k=>{const b=el.querySelector('[data-action="'+k+'"]');assert.ok(b,k);b.click()};
 const put=(k,v)=>{
   const f=el.querySelector('[data-key="'+k+'"]');assert.ok(f,k);f.value=String(v);
   f.dispatchEvent(new Event(f.tagName==='SELECT'?'change':'input',{bubbles:true}));
 };
 return {panel,action,put,el,log};
}
const sleep=t=>new Promise(r=>setTimeout(r,t));
const enabled={skip:!process.env.INSPECT_JSDOM};
test('Process comparison: retain an unpriced prior process, focus missing inputs, preserve explicit zero and distinguish fee scope',enabled,async t=>{
 const {el,panel,put}=await mock(t);
 panel.setSelection([raw()]);await sleep(120);
 const compare=()=>el.querySelector('.pc-compare');
 const row=k=>compare().querySelector('[data-scenario="'+k+'"]').parentElement;
 const values=k=>[...row(k).querySelector('.pc-amounts').children].map(v=>v.textContent);
 const complete=k=>row(k).querySelector('button[data-complete]').click();
 assert.deepEqual(values('basic'),['67.5','67.5','待填料价']);
 const add=compare().querySelector('select[data-add-scenario]');
 add.value='sheet';add.dispatchEvent(new Event('change',{bubbles:true}));
 assert.equal(el.querySelector('[data-key=process]').value,'sheet');
 assert.deepEqual(values('basic'),['67.5','67.5','待填料价']);
 assert.deepEqual(values('sheet'),['196.25','待填展开','待填料价']);
 assert.match(row('sheet').textContent,/待填展开长.*未填原料价/);
 assert.doesNotMatch(compare().textContent,/—|¥0\b/);
 complete('basic');
 assert.equal(document.activeElement.dataset.key,'price');
 put('price',0);assert.deepEqual(values('basic'),['67.5','67.5','¥0']);
 put('price',20);put('utilization',90);put('yield',75);
 assert.deepEqual(values('basic'),['67.5','75','¥2']);
 assert.match(row('basic').textContent,/仅原料/);
 complete('sheet');assert.equal(document.activeElement.dataset.key,'plateLength');
 put('plateLength',125);put('plateWidth',20);put('thickness',10);
 complete('sheet');assert.equal(document.activeElement.dataset.key,'price');
 put('price',10);put('hourly',120);
 assert.match(row('sheet').textContent,/机时费与周期未填齐/);
 assert.deepEqual(values('sheet'),['196.25','196.25','待补齐']);
 complete('sheet');assert.equal(document.activeElement.dataset.key,'cycle');
 assert.equal(document.activeElement.closest('details').open,true);
 put('cycle',30);assert.deepEqual(values('sheet'),['196.25','196.25','¥2.9625']);
 assert.match(row('sheet').textContent,/原料、机台/);
 put('cadVolume',20);
 assert.deepEqual(values('sheet'),['157','196.25','¥2.9625']);
 assert.deepEqual(values('basic'),['54','60','¥1.6']);
 assert.doesNotMatch(JSON.stringify(panel.report().publicRows),/¥|未税|1\.6"|原料价|机台|工艺对比/);
 put('price',-1);assert.match(row('sheet').textContent,/原料单价有误/);
 assert.doesNotMatch(row('sheet').textContent,/¥-1|¥2\.9625/);
 panel.reset();
});
test('Inactive profile has no substitute projection on restore. Rerun once and recover weight and price',enabled,async t=>{
 const {el,panel,put}=await mock(t);
 let calculations=0;
 globalThis.Worker=class extends task{
  postMessage(data){
   if(!data.task.startsWith('profile'))return super.postMessage(data);
   calculations++;const {items,task,normal,volume}=data;
   queueMicrotask(()=>{if(!this.stop)this.onmessage({data:{result:extrusion(items,task==='profile-auto'?null:normal,volume)}})});
  }
 };
 const part=raw();
 const row=()=>el.querySelector('.pc-compare [data-scenario="profile"]').parentElement;
 const values=()=>[...row().querySelector('.pc-amounts').children].map(v=>v.textContent);
 panel.setSelection([part]);await sleep(110);
 put('process','profile');put('price',10);
 assert.match(row().textContent,/全长投影计算中/);
 assert.doesNotMatch(row().querySelector('.pc-amounts').textContent,/¥|—/);
 await sleep(155);assert.deepEqual(values(),['67.5','67.5','¥0.675']);
 put('outerSkin',.5);put('innerSkin',1);put('endA',1);put('endB',2);put('saw',3);
 const expected=values();
 assert.ok(+expected[1]>67.5);
 const report=panel.report(),out=new Map(report.publicRows);
 assert.equal(out.get('外形余量 · 单边'),'0.5 mm');assert.equal(out.get('内腔余量 · 单边'),'1 mm · 无保留孔，未计');
 assert.equal(out.get('首端加长'),'1 mm');assert.equal(out.get('尾端加长'),'2 mm');
 assert.equal(out.get('锯切坯长'),'128 mm');
 put('process','basic');
 assert.deepEqual(values(),expected);
 const saved=panel.saveState();
 panel.reset();assert.ok(panel.restoreState(saved,[part]));panel.setSelection([part]);
 await sleep(110);
 assert.deepEqual(values(),['67.5','待算投影','待核投料']);
 assert.match(row().textContent,/未载入本方案全长投影/);
 row().querySelector('[data-complete=project]').click();assert.match(row().textContent,/全长投影计算中/);
 await sleep(145);assert.deepEqual(values(),expected);assert.equal(calculations,2);
 put('innerSkin','');assert.match(row().textContent,/待填内腔余量/);assert.doesNotMatch(values()[2],/¥/);
 row().querySelector('[data-complete=innerSkin]').click();assert.equal(document.activeElement.dataset.key,'innerSkin');
 put('innerSkin',1);el.querySelector('[data-axis=X]').click();
 for(const k of ['outerSkin','innerSkin','endA','endB'])assert.equal(el.querySelector('[data-key='+k+']').value,'0');
 panel.reset();
});
test('CNC fit: price and end stock transferred once, grade-specific campaign retained after a JSON round trip',enabled,async t=>{
 const {panel,action,put,el,log}=await mock(t);
 const part=raw();
 panel.setSelection([part]);await sleep(125);put('price',25);
 action('stock');
 assert.equal(log.stock.price,25);
 const jobs=await solveStock(stockInput(part));
 const {round}=compareStocks(jobs.candidates,{density:2.7,side:.5,end:2,crossStep:2,lengthStep:5});
 const best=round[0];
 assert.ok(panel.applyStock(stockProposal(part,best.candidate,best.quote)));
 assert.deepEqual(best.quote.size,[24,24,130]);
 const expected=Math.PI*12**2*2.7/1000;
 action('cut');
 assert.equal(log.cut.coreLength,125);assert.equal(log.cut.length,130);
 assert.ok(Math.abs(log.cut.kgm-expected)<1e-9);
 assert.equal(log.cut.price,25);assert.match(el.textContent,/定向圆棒/);
 const s=JSON.parse(JSON.stringify({c:panel.saveState(),stock:panel.exportStocks()}));
 assert.equal(s.stock[0][1].lengthStep,5);
 assert.doesNotMatch(JSON.stringify(panel.report().publicRows),/¥|未税原料价|机时费/);
 panel.reset();assert.ok(panel.restoreState(s.c,[part]));panel.importStocks(s.stock,[part]);
 panel.setSelection([part]);await sleep(130);
 assert.deepEqual(panel.exportStocks(),s.stock);
 action('cut');assert.equal(log.cut.length,130);
 s.stock[0][1].size[2]-=1;
 assert.throws(()=>panel.importStocks(s.stock,[part]),/毛坯/);
 assert.equal(panel.exportStocks()[0][1].size[2],130);
 panel.reset();
});
test('Extrusion: cross-section to normal and fixed measured source, no carryover of unrelated prices or blade loss',enabled,async t=>{
 const {panel,action,put,el,log}=await mock(t);
 const part=raw();
 panel.setSelection([part]);await sleep(120);put('price',42);
 const options={part,normal:[0,0,1],area:204,density:2.7,name:'核对截面'};
 assert.equal(panel.applyProfile({...options,part:raw(1)}),false);
 assert.equal(panel.applyProfile({...options,normal:[0,0,0]}),false);
 assert.ok(panel.applyProfile(options));await sleep(130);
 put('saw',4);
 action('station');assert.deepEqual(log.station.normal,[0,0,1]);assert.equal(log.station.part,part);
 assert.equal(log.station.density,2.7);action('cut');
 assert.equal(log.cut.length,125);assert.equal(log.cut.price,null);
 assert.ok(Math.abs(log.cut.kgm-.5508)<1e-9);
 assert.match(el.textContent,/核对截面/);
 put('manualSection',207);
 assert.deepEqual(panel.exportSources(),[]);
 panel.reset();
});
test('Pending integral is resolved without reselection. Supplement file names stay out of supplier rows',enabled,async t=>{
 const {panel,el,put,action,log}=await mock(t);
 const part=raw();
 part.cad={kind:'solid',origin:'step-supplement',fillName:'PRIVATE.step',fillGap:0,faces:6,original:6,pending:true};
 panel.setSelection([part]);await sleep(120);
 assert.match(el.textContent,/等待实体积分/);
 part.cad.pending=false;part.cad.volume=25000;part.cad.error=0;
 panel.refreshNative();
 assert.match(el.textContent,/配套 STEP 积分/);
 assert.match(el.textContent,/PRIVATE/);
 assert.doesNotMatch(JSON.stringify(panel.report().publicRows),/PRIVATE/);
 put('process','injection');
 put('manualProjected',3);put('cavities',2);
 action('press');assert.equal(log.press.projected,300);assert.equal(log.press.manualProjected,true);
 assert.equal(log.press.cavities,2);assert.equal(log.press.process,'injection');
 assert.ok(Math.abs(log.press.mass-26.25)<1e-6);
 part.cad.recorded=11000;panel.refreshNative(true);
 assert.match(el.textContent,/偏差超过 2%/);
 panel.reset();
});
