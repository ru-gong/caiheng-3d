import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/build/three.module.js';
import {extrusion} from '../extrusion-engine.js';
import {designSection} from '../extrusion-shape.js';
import {measureMesh,summarize} from '../procurement-geometry.js';
import {defaults,estimate,saveScenarios,loadScenarios} from '../procurement-cost.js';
import {profileDefaults} from '../extrusion-cost.js';
import {sourceSeed,newPlan} from '../cutlist-data.js';
import {createProcurement} from '../procurement.js';
import {createRequire} from 'node:module';
const near=(x,y,d=1e-6)=>assert.ok(Math.abs(x-y)<d,String(x)+' != '+y);
const pack=(geo,m=new T.Matrix4())=>({p:geo.attributes.position.array,i:geo.index?.array,m:m.elements});
const props=x=>summarize([measureMesh(x)]);
const box=pack(new T.BoxGeometry(40,30,100));
const g=props(box);
const cfg={...defaults('profile'),axis:'Z',price:30};
const run=(options={},geo=g,q=solid,count=1)=>estimate(geo,{...cfg,...options},q,count);
const solid=extrusion([box],[0,0,1],g.volume);
function hollow(){
 const shape=new T.Shape().moveTo(0,0).lineTo(40,0).lineTo(40,30).lineTo(0,30).lineTo(0,0);
 shape.holes.push(new T.Path().moveTo(5,5).lineTo(5,25).lineTo(35,25).lineTo(35,5).lineTo(5,5));
 return new T.ExtrudeGeometry(shape,{depth:100,bevelEnabled:false});
}
test('Material seen only at opposite ends must be included even when every local section is smaller',()=>{
 const shape=new T.Shape().moveTo(0,0).lineTo(25,0).lineTo(25,45).lineTo(40,45).lineTo(40,100).lineTo(15,100).lineTo(15,55).lineTo(0,55).closePath();
 const part=pack(new T.ExtrudeGeometry(shape,{depth:10,bevelEnabled:false})),geom=props(part);
 const q=extrusion([part],[0,1,0],geom.volume);
 near(q.shape.section,400);near(run({axis:'Y'},geom,q).rawMass,108);
 assert.ok(geom.volume<40000);
});
test('A full-length hollow stays open in a rotated translated part. Fill exactly one specified bore',()=>{
 const m=new T.Matrix4().makeRotationY(Math.PI/4).setPosition(100000,-9e5,4000);
 const item=pack(hollow(),m),geo=props(item),q=extrusion([item],[1,0,1],geo.volume);
 near(q.shape.section,600);near(q.dims[2],100);
 assert.equal(q.shape.pockets.length,1);
 near(designSection(q.shape,1,0).section,1200);
 assert.equal(designSection(q.shape,2,0),null);
 near(designSection(q.shape,0,.5).section,1200+70+Math.PI*.25-29*19,.01);
 near(run({fillMask:1,axis:'custom',nx:1},geo,q).rawMass,324);
});
test('Tube with lateral cut only at the centre still requires the original full section',()=>{
 const shape=new T.Shape().moveTo(0,0).lineTo(40,0).lineTo(40,100).lineTo(0,100).closePath();
 shape.holes.push(new T.Path().moveTo(15,25).lineTo(15,75).lineTo(25,75).lineTo(25,25).closePath());
 const part=pack(new T.ExtrudeGeometry(shape,{depth:10,bevelEnabled:false})),geo=props(part);
 const q=extrusion([part],[0,1,0],geo.volume),r=run({axis:'Y'},geo,q);
 near(r.minimum,400);near(r.avgSection,350);near(q.areas[1],300);near(r.mass,94.5);near(r.rawMass,108);
 assert.equal(run({axis:'Y',manualSection:375},geo,q).cost,undefined);
});
test('Asymmetric allowances, saw and budget recovery remain distinct from mass and processing yield',()=>{
 const r=run({endA:1,endB:2,saw:3,utilization:88,yield:96,extrudeFee:10,chipMass:5,chipPrice:14});
 near(r.mass,324);near(r.blankLength,103);near(r.rawMass,333.72);near(r.stock,343.44);near(r.backcast,324/.88);
 near(r.sawMass,9.72);near(r.removed,9.72);near(r.cost,(.34344*40-.005*14)/.96);
 const plan=newPlan(sourceSeed({length:r.blankLength,coreLength:r.length,kgm:r.meterMass}));
 assert.equal(plan.rows[0].length,'100');assert.equal(plan.rows[0].extra,'3');assert.equal(plan.kerf,'');
});
test('Invalid inputs, insufficient external section, double override and unearned credits stop pricing',()=>{
 for(const a of [{manualSection:1190},{supplierMeter:3.2},{manualSection:1250,supplierMeter:4},
  {fillMask:2},{chipPrice:4},{endB:-2},{saw:''},{skin:''},{chipPrice:10,chipMass:1},{skin:.5,manualSection:1220}]){
   assert.ok(!Number.isFinite(run(a).cost),JSON.stringify(a));
 }
 near(run({supplierMeter:3.29}).rawMass,329);near(run({manualSection:1240}).rawMass,334.8);
 assert.equal(run({},g,solid,2).stock,null);assert.equal(run({},{...g,volume:null,invalid:1}).stock,null);
 assert.equal(run({},g,{...solid,reason:'failed'}).stock,null);
});
test('Auto axis for short stock, and no fallback to net V / L without a material footprint',()=>{
 const tube=pack(new T.CylinderGeometry(30,30,6,64)),geo=props(tube);
 const q=extrusion([tube],null,geo.volume);
 assert.equal(q.axis,'Y');near(q.dims[2],6);
 assert.equal(run({},g,{dims:g.dims,areas:[1200,1200,1200]}).stock,null);
});
test('Old record reads one kerf without stacking recovery or inheriting nonexistent inputs',()=>{
 const sample={...cfg,saw:4,utilization:88};
 const row=saveScenarios(new Map([['0',{active:'profile',scenarios:new Map([['profile',sample]])}]]));
 for(const k of Object.keys(profileDefaults))delete row.entries[0].values[0][k];
 const s=loadScenarios(row,[{id:0}]).get('0').scenarios.get('profile');near(run(s).stock,3.24*104);
 s.endB=2;s.outerSkin=.4;s.innerSkin=.2;s.extrudeFee=10;
 const next=saveScenarios(new Map([['0',{active:'profile',scenarios:new Map([['profile',s]])}]]));
 assert.deepEqual(loadScenarios(next,[{id:0}]).get('0').scenarios.get('profile'),s);
});
test('Extrusion panel has a working axis switch, one-time cut transfer and no confidential supplier rows',{skip:!process.env.INSPECT_JSDOM},async t=>{
 const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
 const dom=new JSDOM('<div></div>'),w=dom.window;
 globalThis.document=w.document;globalThis.Event=w.Event;
 globalThis.Worker=class{
  postMessage({items,task,normal,volume}){queueMicrotask(()=>this.onmessage({data:task==='measure'?{results:items.map(measureMesh)}:{result:extrusion(items,normal,volume)}}))}
  terminate(){}
 };
 const el=document.querySelector('div');
 let sent;
 const c=createProcurement({el,openCuts:v=>sent=v});
 t.after(()=>{c.reset();w.close()});
 const part={id:0,name:'Sample',mesh:new T.Mesh(hollow()),matrix:new T.Matrix4()};
 const field=k=>el.querySelector('[data-key="'+k+'"]');
 function put(k,v){const f=field(k);f.value=v;f.dispatchEvent(new Event('input',{bubbles:true}))}
 c.setSelection([part]);await new Promise(r=>setTimeout(r,350));
 el.querySelector('[data-action="openProfile"]').click();
 el.querySelector('[data-axis="Z"]').click();
 await new Promise(r=>setTimeout(r,350));
 assert.ok(el.querySelector('.xp-card'));
 put('endA','2');put('saw','3');put('supplierMeter','1.7');put('price','11.35');put('extrudeFee','3');put('utilization','88');
 el.querySelector('[data-action="cut"]').click();
 near(sent.length,102);near(sent.coreLength,100);near(sent.kgm,1.7);
 const report=c.report();assert.doesNotMatch(JSON.stringify(report.publicRows),/11\.35|元\/kg|88%|¥/);
 assert.match(JSON.stringify(report.financialRows),/11\.35/);
 put("supplierMeter","1.1");assert.match(JSON.stringify(c.report().publicRows),/暂停采用/);assert.doesNotMatch(JSON.stringify(c.report().publicRows),/407.407|1.1 kg.m/);
 put("density","7.85");for(const k of ["price","supplierMeter","extrudeFee"])assert.equal(field(k).value,"");
 el.querySelector('[data-axis="X"]').click();
 assert.equal(field('endA').value,'0');assert.equal(field('supplierMeter').value,'');
 el.querySelector('[data-axis="custom"]').click();
 assert.ok(field('nx'));assert.ok(field('ny'));assert.ok(field('nz'));
});

test('Coaxial tube must cover all ribs including a flat span between vertices. A bar has no bore',()=>{
 const item=pack(hollow()),geo=props(item),q=extrusion([item],[0,0,1],geo.volume);
 const pipe=run({stockKind:1},geo,q);
 near(pipe.design.od,50);near(pipe.design.id,20);
 near(pipe.section,Math.PI*(625-100));
 near(run({stockKind:1,skin:1},geo,q).section,Math.PI*(676-81));
 near(run({stockKind:1,stockOD:52,stockID:18},geo,q).section,Math.PI*(676-81));
 near(run({stockKind:2},geo,q).section,625*Math.PI);
 for(const p of [{stockOD:49},{stockID:21},{stockID:0},{stockOD:50,skin:.2},{stockOD:52,stockID:19,skin:1}]){
   const r=run({stockKind:1,...p},geo,q);assert.equal(r.rawMass,null);assert.equal(r.section,null);
 }
 assert.equal(run({stockKind:1}).rawMass,null);
 assert.equal(run({stockKind:2,manualSection:1205}).section,null);
});

test('An inconsistent net volume, even just 0.05% higher, cannot silently increase profile area',()=>{
 const item=pack(hollow()),geo=props(item),q=extrusion([item],[0,0,1],geo.volume);
 const conflict=run({cadVolume:60.03},geo,q);
 near(conflict.minimum,600);near(conflict.avgSection,600.3);
 assert.equal(conflict.section,null);assert.equal(conflict.rawMass,null);assert.equal(conflict.stock,null);
});

test('Separate outside and cavity offsets conserve area, mass and price, then stop on an under-sized override',()=>{
 const item=pack(hollow()),geo=props(item),q=extrusion([item],[0,0,1],geo.volume);
 const original=structuredClone(q.shape);
 const onlyOuter=designSection(q.shape,0,.5,0);
 const onlyInner=designSection(q.shape,0,0,1);
 const combined=designSection(q.shape,0,.5,1);
 near(onlyOuter.section,1200+70+Math.PI/4-600,.01);
 near(onlyInner.section,1200-28*18);
 near(combined.section,onlyOuter.section+onlyInner.section-600,.001);
 near(designSection(q.shape,1,.5,1).section,onlyOuter.section+600,.001);
 near(designSection(q.shape,0,0,10).section,1200);
 assert.equal(designSection(q.shape,0,0,10).holes,0);
 assert.equal(designSection(q.shape,0,0,-.01),null);
 assert.equal(designSection(q.shape,0,101,0),null);
 assert.deepEqual(q.shape,original);
 const plan={outerSkin:.5,innerSkin:1,endA:2,endB:1,saw:4,yield:98,extrudeFee:5};
 const r=run(plan,geo,q);
 near(r.blankLength,103);near(r.rawMass,r.designArea*2.7*.103);
 near(r.stock,r.designArea*2.7*.107);near(r.cost,r.stock*.035/.98);
 assert.equal(run({...plan,manualSection:onlyOuter.section},geo,q).stock,null);
 assert.equal(run({...plan,supplierMeter:onlyInner.section*.0027},geo,q).stock,null);
 for(const key of ['innerSkin','outerSkin']){
  for(const value of ['','-',-1,101,Infinity]){
   const bad=run({...plan,[key]:value},geo,q);
   assert.equal(bad.stock,null,key);assert.equal(bad.cost,undefined,key);
  }
 }
});
test('Open channels follow the outer contour, selected closed holes are filled before applying the inner distance',()=>{
 const s=new T.Shape().moveTo(0,0).lineTo(40,0).lineTo(40,30).lineTo(24,30).lineTo(24,24).lineTo(16,24).lineTo(16,30).lineTo(0,30).closePath();
 const hole=(x,y,w)=>new T.Path().moveTo(x,y).lineTo(x,y+w).lineTo(x+w,y+w).lineTo(x+w,y).closePath();
 s.holes.push(hole(6,6,10),hole(26,6,6));
 const item=pack(new T.ExtrudeGeometry(s,{depth:100,bevelEnabled:false}));
 const q=extrusion([item],[0,0,1],props(item).volume);
 assert.equal(q.shape.pockets.length,2);
 const full=1200-8*6;
 near(designSection(q.shape,0,0,1).section,full-8**2-4**2);
 near(designSection(q.shape,1,0,1).section,full-4**2);
 near(designSection(q.shape,2,0,1).section,full-8**2);
 near(designSection(q.shape,3,0,1).section,full);
 const expanded=designSection(q.shape,3,.4,0);
 assert.ok(expanded.section>full);
 near(designSection(q.shape,3,.4,1).section,expanded.section);
});
test('Pipe diameters apply the correct offset exactly once; solid round ignores cavity clearance',()=>{
 const item=pack(hollow()),geo=props(item),q=extrusion([item],[0,0,1],geo.volume);
 const base={stockKind:1,outerSkin:.25,innerSkin:1.5};
 const r=run(base,geo,q);near(r.design.min,50.5);near(r.design.max,17);
 near(r.section,Math.PI/4*(50.5**2-17**2));
 near(run({...base,stockOD:51,stockID:16},geo,q).section,Math.PI/4*(51**2-16**2));
 for(const p of [{stockOD:50.4},{stockID:17.1},{innerSkin:10}])assert.equal(run({...base,...p},geo,q).stock,null);
 const solid=run({...base,stockKind:2},geo,q);
 near(solid.section,Math.PI/4*50.5**2);assert.equal(solid.design.innerSkin,0);
 assert.ok(solid.risks.some(v=>v.includes('内腔余量未计')));
});
test('2.1 equal offset records migrate on both boundaries, including invalid drafts. Ambiguous or partial layouts are held',()=>{
 const parts=[{id:0}];
 const original=saveScenarios(new Map([['0',{active:'profile',scenarios:new Map([['profile',{...cfg,saw:1.5,endA:2,endB:3}]])}]]));
 const legacy=structuredClone(original),values=legacy.entries[0].values[0];
 delete values.innerSkin;delete values.outerSkin;values.skin=.7;
 const get=data=>loadScenarios(data,parts)?.get('0').scenarios.get('profile');
 for(const preRound of [false,true]){
  const form=structuredClone(legacy),s=form.entries[0].values[0];
  if(preRound)for(const k of ['stockKind','stockOD','stockID'])delete s[k];
  const migr=get(form);
  assert.equal(migr.outerSkin,.7);assert.equal(migr.innerSkin,.7);assert.ok(!('skin' in migr));
  const a=run(migr);near(a.blankLength,105);near(a.stock,106.5*a.meterMass);
  const modern=saveScenarios(loadScenarios(form,parts));
  assert.deepEqual(get(modern),migr);assert.ok(!('skin' in modern.entries[0].values[0]));
 }
 assert.equal(get({...original,entries:[{...original.entries[0],values:[{...values,outerSkin:.4}]}]}),undefined);
 const partial=structuredClone(original);delete partial.entries[0].values[0].innerSkin;assert.equal(get(partial),undefined);
 values.skin='';assert.equal(run(get(legacy)).stock,null);
 values.skin={invalid:-1};assert.equal(get(legacy),undefined);
 legacy.version=2;
 const err=get(legacy);assert.equal(err.innerSkin,-1);assert.equal(err.outerSkin,-1);assert.equal(run(err).cost,undefined);
});
test('3D dialog inputs survive hole toggles and pipe selection, manual diameter overrides include allowances', {skip:!process.env.INSPECT_JSDOM},async t=>{
 const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
 const {openExtrusion}=await import('../extrusion-view.js');
 const w=new JSDOM('<body></body>').window;
 const old={document:globalThis.document,ResizeObserver:globalThis.ResizeObserver,window:globalThis.window};
 t.after(()=>{Object.assign(globalThis,old);w.close()});
 globalThis.document=w.document;
 globalThis.ResizeObserver=class{observe(){}disconnect(){}};
 // Without WebGL the same dialog uses its 2D section preview. Silence
 // Three's expected diagnostic without swallowing any other errors.
 const error=console.error;
 t.mock.method(console,'error',(...args)=>{if(!String(args[0]).includes('THREE.WebGLRenderer'))error(...args)});
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
 const item={name:'Test',mesh:new T.Mesh(hollow()),matrix:new T.Matrix4()};
 const raw=pack(item.mesh.geometry),geo=props(raw),q=extrusion([raw],[0,0,1],geo.volume);
 let applied;
 openExtrusion(item,q,cfg,run({},geo,q),v=>applied=v);
 const find=selector=>w.document.querySelector(selector);
 const put=(key,v)=>{
   const x=find('[data-field="'+key+'"], [data-dia="'+key+'"]');
   x.value=String(v);x.dispatchEvent(new w.Event('input',{bubbles:true}));
 };
 put('outerSkin',.25);put('innerSkin',1);put('endA',2);put('endB',1);
 const a=find('.xp-metrics').textContent;
 find('[data-do=solid]').click();const full=find('.xp-metrics').textContent;
 assert.notEqual(a,full);
 put('innerSkin',2);assert.equal(find('.xp-metrics').textContent,full);
 find('[data-do=empty]').click();assert.notEqual(find('.xp-metrics').textContent,a);
 put('innerSkin',1);assert.equal(find('.xp-metrics').textContent,a);
 find('[data-kind="1"]').click();
 assert.match(find('.xp-radii').textContent,/外径下限 50\.5 mm.*内径上限 18 mm/);
 put('stockID',19);assert.ok(find('[data-do=apply]').disabled);
 put('stockID',17);put('stockOD',51);assert.equal(find('[data-do=apply]').disabled,false);
 find('[data-do=apply]').click();
 assert.deepEqual(applied,{stockKind:1,stockOD:51,stockID:17,fillMask:0,outerSkin:.25,innerSkin:1,endA:2,endB:1});
 const result=run(applied,geo,q);
 near(result.blankLength,103);near(result.section,Math.PI/4*(51**2-17**2));
});
