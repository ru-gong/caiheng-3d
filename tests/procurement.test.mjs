// node --test tests/procurement.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/build/three.module.js';
import {measureMesh,summarize,silhouette,profileSections} from '../procurement-geometry.js';
import {defaults,estimate,saveScenarios,loadScenarios} from '../procurement-cost.js';
import {createProcurement} from '../procurement.js';

function close(actual,expected,tol=1e-7){
  assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<=Math.max(1,Math.abs(expected))*tol,
    'Expected '+expected+' ± '+tol+', got '+actual);
}
const pack=(g,m=new T.Matrix4())=>({p:g.attributes.position.array,i:g.index?.array??null,m:m.elements});
const solid=pack(new T.BoxGeometry(200,100,50));
const props=summarize([measureMesh(solid)]);
test('Boxes: closed seams, unindexed vertices, negative scaling and translated origin',()=>{
  const box=new T.BoxGeometry(2,3,4);
  for(const geo of [box,box.toNonIndexed()]){
    const m=new T.Matrix4().makeScale(-2,3,4).setPosition(1e7,-1e8,2.5e7);
    const g=measureMesh(pack(geo,m));
    assert.equal(g.problem,'');
    close(g.volume,4*9*16);close(g.area,2*(4*9+9*16+16*4));
    assert.deepEqual(summarize([g]).dims,[4,9,16]);
  }
  close(props.volume,1e6);close(props.envelope,1e6);close(props.area,70000);
});
test('Rotation: true axis-aligned extents and oblique section',()=>{
  const m=new T.Matrix4().makeRotationZ(Math.PI/4).setPosition(211,-101,33);
  const shape=pack(new T.BoxGeometry(200,100,50),m);
  const g=summarize([measureMesh(shape)]);
  close(g.dims[0],300/Math.SQRT2);close(g.dims[1],300/Math.SQRT2);
  close(g.envelope,2250000);close(g.volume,1e6);
  const prof=profileSections([shape],[1,1,0]);
  close(prof.dims[2],200);
  for(const a of prof.areas)close(a,5000);
});
test('Open, non-manifold, flipped and partially invalid assemblies require CAD override',()=>{
  const missing=measureMesh({...solid,i:solid.i.subarray(3)});
  const doubled=measureMesh({...solid,i:new Uint32Array([...solid.i,...solid.i.subarray(0,3)])});
  const backward=solid.i.slice();
  [backward[0],backward[1]]=[backward[1],backward[0]];
  const rev=measureMesh({...solid,i:backward});
  assert.equal(missing.open,3);assert.equal(doubled.nonManifold,3);assert.equal(rev.flipped,3);
  for(const g of [missing,doubled,rev]){
    assert.equal(g.volume,null);
    const mixed=summarize([g,measureMesh(solid)]);
    assert.equal(mixed.volume,null);assert.equal(mixed.invalid,1);
    assert.equal(estimate(mixed,defaults(),null,2).mass,null);
    close(estimate(mixed,{...defaults(),cadVolume:123},null,2).mass,332.1);
  }
});
test('Translated and overlapping components form one projection, volumes stay additive',()=>{
  const shifted=pack(new T.BoxGeometry(200,100,50),new T.Matrix4().makeTranslation(100,0,110));
  assert.equal(silhouette([solid,shifted],[0,0,-1]).area,30000);
  assert.equal(silhouette([solid,solid],[0,0,1]).area,20000);
  close(summarize([measureMesh(solid),measureMesh(shifted)]).volume,2e6);
  const slanted=silhouette([solid],[1,2,3]);
  close(slanted.area,(5000+2*10000+3*20000)/Math.sqrt(14),.001);
  assert.throws(()=>silhouette([solid],[0,0,0]));
});
test('Ring prism: through hole stays open in projection, profiles and mass',()=>{
  const shape=new T.Shape();
  shape.moveTo(-15,-15);shape.lineTo(15,-15);shape.lineTo(15,15);shape.lineTo(-15,15);shape.closePath();
  const hole=new T.Path();
  hole.moveTo(-5,-5);hole.lineTo(-5,5);hole.lineTo(5,5);hole.lineTo(5,-5);hole.closePath();
  shape.holes.push(hole);
  const ring=pack(new T.ExtrudeGeometry(shape,{depth:50,bevelEnabled:false}));
  close(measureMesh(ring).volume,40000);
  const footprint=silhouette([ring],[0,0,1]);
  close(footprint.area,800);
  assert.equal(footprint.preview[64*128+64],0);
  close(silhouette([ring],[1,0,0]).area,1500);
  const profile=profileSections([ring],[0,0,1]);
  for (const a of profile.areas) close(a,800);
});
test('Profile mass, blank, net section, machining and yield are separated',()=>{
  const scenario={...defaults('profile'),saw:3,manualSection:5500,price:25,utilization:90,yield:80,hourly:120,cycle:30,tool:10000,lot:5000,extra:3};
  const result=estimate(props,scenario,profileSections([solid],[1,0,0]));
  close(result.avgSection,5000);close(result.meterMass,14.85);close(result.rawMass,14.85*200);close(result.sawMass,14.85*3);
  close(result.stock,14.85*203);close(result.backcast,result.mass/.9);
  close(result.cost,((14.85*.203)*25+1+3)/.8+2);
  assert.equal(estimate(props,{...scenario,manualSection:4500}).cost,undefined);
  assert.equal(estimate(props,{...scenario,yield:0}).cost,undefined);
  assert.equal(estimate(props,{...scenario,utilization:101}).stock,null);
});
test('Clamp force as projected area × pressure × margin; manual area uses cm²',()=>{
  const r=estimate(props,{...defaults('injection'),cavities:2,manualProjected:100,cycle:60,hourly:120});
  close(r.forceKn,1150);close(r.forceTf,1150/9.80665);close(r.machineCost,1);
  const proj=silhouette([solid],[0,0,1]);
  const die=estimate(props,defaults('die'),proj);
  close(die.forceKn,20000*60*1.25*1.25/1000);
  assert.equal(estimate(props,{...defaults('die'),cavities:1.5},proj).forceTf,undefined);
  assert.equal(estimate(props,{...defaults('die'),pressure:0},proj).forceTf,undefined);
  assert.equal(estimate(props,{...defaults('die'),safety:.9},proj).forceTf,undefined);
});
test('Sheet and CNC estimates require realistic stock',()=>{
  const s=estimate(props,{...defaults('sheet'),plateLength:300,plateWidth:200,thickness:20});
  close(s.rawMass,9420);close(s.removal,100/6);
  assert.equal(estimate(props,defaults('sheet')).rawMass,null);
  assert.equal(estimate(props,{...defaults('cnc'),blankZ:49}).rawMass,null);
  close(estimate(props,{...defaults('cnc'),blankX:220}).rawMass,2970);
});
test('Saved review validates numeric parameters, zero-based ids, keys and enums atomically',()=>{
  const group=new Map([['0,5',{active:'profile',scenarios:new Map([
    ['profile',{...defaults('profile'),price:'12.50',axis:'custom',nx:'-2'}],
    ['injection',defaults('injection')]
  ])}]]);
  const doc=saveScenarios(group);
  const parts=[{id:0},{id:5}];
  const restored=loadScenarios(JSON.parse(JSON.stringify(doc)),parts);
  assert.deepEqual(saveScenarios(restored),doc);
  assert.equal(restored.get('0,5').scenarios.get('profile').price,12.5);
  for (const [k,v] of [['price','12'],['price','<img>'],['axis','undefined'],['material','__proto__'],
    ['safety',0],['density',Infinity],['material',[]],['process','constructor'],['cycle',-1],
    ['utilization',101],['lot',.5],['unknown',{}],['pressure',[8]]]){
    const copy=structuredClone(doc);copy.entries[0].values[0][k]=v;
    assert.equal(loadScenarios(copy,parts),null,k);
  }
  for(const ids of [[0,0],[0,1],['0',5],[5,0],[],[-1],[null]]){
    const copy=structuredClone(doc);copy.entries[0].ids=ids;
    assert.equal(loadScenarios(copy,parts),null);
  }
});
test('Worker messages use bounded per-view copies and retain the original shared STEP buffer',async()=>{
  const original=new ArrayBuffer(10*1024*1024);
  const pos=new Float32Array(original,2048,solid.p.length),index=new Uint32Array(original,4096,solid.i.length);
  pos.set(solid.p);index.set(solid.i);
  const geom=new T.BufferGeometry();
  geom.setAttribute('position',new T.BufferAttribute(pos,3));geom.setIndex(new T.BufferAttribute(index,1));
  const parts=[0,1].map(id=>({mesh:new T.Mesh(geom),id,matrix:new T.Matrix4().makeTranslation(id*100,0,0)}));
  let resolve,reject;
  const completion=new Promise((a,b)=>{resolve=a;reject=b;});
  const prev=globalThis.Worker;
  globalThis.Worker=class {
    postMessage(msg,transfers){
      try{
        assert.equal(transfers.length,2);
        const clone=structuredClone(msg,{transfer:transfers});
        assert.equal(clone.items[0].p.buffer.byteLength,pos.byteLength);
        assert.equal(clone.items[0].i.buffer.byteLength,index.byteLength);
        assert.equal(clone.items[0].p.buffer,clone.items[1].p.buffer);
        assert.equal(original.byteLength,10*1024*1024);
        assert.deepEqual(measureMesh(clone.items[1]).b.min,[0,-50,-25]);
        resolve();
      } catch(e){reject(e);}
    }
    terminate(){}
  };
  const fake={addEventListener(){},classList:{add(){}},innerHTML:''};
  try{
    const panel=createProcurement({el:fake});
    panel.setSelection(parts);await completion;panel.reset();
  }finally{globalThis.Worker=prev;}
});

test('Sensitivity isolates one change and reproduces marginal costs',async()=>{
  const {costDrivers}=await import('../procurement-cost.js');
  const p={...defaults('injection'),price:17,yield:95,hourly:120,cycle:45,cavities:3,tool:10000,lot:101};
  const r=estimate(props,p),s=costDrivers(r,p);
  assert.equal(s.impact.length,4);
  for(const [idx,change] of [{price:18},{yield:94},{cycle:46},{lot:50}].entries()){
    const updated=estimate(props,{...p,...change});
    close(updated.cost-r.cost,s.impact[idx][1]);
  }
});

test('Short extrusion finds the consistent axis instead of a larger outer diameter',async()=>{
  const {suggestProfileAxis}=await import('../procurement-geometry.js');
  const tube=pack(new T.CylinderGeometry(25,25,8,64));
  const g=summarize([measureMesh(tube)]);
  const suggested=suggestProfileAxis([tube],g.volume);
  assert.equal(suggested.axis,'Y');
  close(estimate(g,defaults('profile'),suggested).length,8);
  assert.equal(suggestProfileAxis([solid],props.volume).axis,'X');
});

test('Invalid draft fields remain explicit across save/load and cannot produce a fallback subtotal',()=>{
  const scenarioMap=entry=>new Map([['0',{active:entry.process,scenarios:new Map([[entry.process,entry]])}]]);
  const parts=[{id:0}];
  for(const [key,value,process] of [
    ['cadVolume','-1','basic'],['cadVolume',0,'cnc'],['cadVolume','1e-13','basic'],
    ['cadVolume','1e500','basic'],['cadVolume','-','basic'],['cadVolume',NaN,'basic'],
    ['pressure',10001,'die'],['cavities','1.1','injection'],['manualSection','-10','profile'],
    ['blankX',0,'cnc'],['price',-1,'basic'],['density',-1,'basic'],['lot',2.5,'basic']
  ]){
    const p={...defaults(process),price:10,[key]:value};
    const draft=saveScenarios(scenarioMap(p));
    assert.equal(draft.version,2);
    assert.deepEqual(draft.entries[0].values[0][key],{invalid:Number.isFinite(+value)?+value:null});
    const read=loadScenarios(JSON.parse(JSON.stringify(draft)),parts);
    assert.ok(read);
    const restored=read.get('0').scenarios.get(process);
    const result=estimate(props,restored);
    assert.equal(result.cost,undefined,key);
    assert.ok(result.issues.some(issue=>issue.includes('小计暂停')));
    if(key==='cadVolume'){
      assert.equal(result.hasManualVolume,true);
      assert.equal(result.volume,null);
      assert.equal(result.mass,null);
    }
    assert.deepEqual(saveScenarios(read),draft);
  }
  const valid={...defaults(),price:10,cadVolume:''};
  const saved=saveScenarios(scenarioMap(valid));
  assert.equal(saved.version,1);
  close(estimate(props,loadScenarios(saved,parts).get('0').scenarios.get('basic')).cost,27);
  for(const bad of [-1,0,'-1',{invalid:'-1'},{invalid:1},{invalid:true},{invalid:[]},{invalid:{x:-1}},
      {invalid:null,extra:1},{invalid:'<img>'},{invalid:Infinity}]){
    const input=structuredClone(saved);input.version=2;input.entries[0].values[0].cadVolume=bad;
    assert.equal(loadScenarios(input,parts),null);
  }
  saved.entries[0].values[0].cadVolume={invalid:-1};
  assert.equal(loadScenarios(saved,parts),null);
});

test('257th edited group keeps the first, snapshots are silent and rollback retains invalid fields',async t=>{
  const prev=globalThis.Worker;
  t.after(()=>{if(prev===undefined)delete globalThis.Worker;else globalThis.Worker=prev});
  let ready;
  const complete=new Promise(resolve=>{ready=resolve});
  globalThis.Worker=class{
    postMessage({items}){this.onmessage({data:{results:items.map(measureMesh)}});ready()}
    terminate(){}
  };
  const events={},slots=new Map(),messages=[];
  const fields={focus(){this.focused=true},scrollIntoView(){},closest(){return null},setCustomValidity(){},setAttribute(){},dataset:{key:'cadVolume'}};
  const fake={classList:{add(){}},addEventListener(k,f){events[k]=f},innerHTML:'',
    querySelectorAll:q=>q==='input[data-key]'?[fields]:[],
    querySelector(q){
      if(q==='[data-key="cadVolume"]')return fields;
      if(!slots.has(q))slots.set(q,{parentElement:{parentElement:{}}});
      return slots.get(q);
    }};
  const panel=createProcurement({el:fake,notify:text=>messages.push(text)});
  const geometry=new T.BoxGeometry(200,100,50);
  const parts=Array.from({length:257},(_,id)=>({id,name:'零件 '+id,mesh:{geometry},matrix:new T.Matrix4()}));
  const input=(key,value,badInput=false)=>events.input({target:{dataset:{key},tagName:'INPUT',value,validity:{badInput}}});
  const initial={version:1,entries:parts.slice(0,256).map(({id})=>({ids:[id],active:'basic',values:[{...defaults(),price:id+1}]}))};
  assert.equal(panel.restoreState(initial,parts),true);
  panel.setSelection([parts[256]]);await complete;
  input('price','10');input('cadVolume','-1');
  assert.ok(messages.some(x=>x.includes('257')));
  const notices=messages.length;
  const old=panel.saveState({snapshot:true});
  assert.equal(notices,messages.length);
  assert.equal(old.entries.length,257);assert.deepEqual(old.entries.slice(0,256),initial.entries);
  assert.deepEqual(old.entries[256].values[0].cadVolume,{invalid:-1});
  assert.deepEqual(panel.saveState(),old);
  assert.match(messages.at(-1),/257.*零件 256.*手填 CAD 净体积/);
  assert.equal(panel.restoreState(initial,parts),true);
  assert.equal(panel.restoreState(old,parts),true);
  assert.match(slots.get('[data-calc="geometry"]').innerHTML,/定位修改/);
  assert.match(slots.get('[data-calc="subtotal"]').innerHTML,/小计<\/span><b>待核投料.*手填 CAD 净体积有误/);
  assert.doesNotMatch(slots.get('[data-calc="subtotal"]').innerHTML,/¥/);
  events.click({target:{closest:()=>({dataset:{fix:'cadVolume'}})}});
  assert.ok(fields.focused);
  input('cadVolume','');
  assert.match(slots.get('[data-calc="subtotal"]').innerHTML,/¥27/);
  input('cadVolume','',true);
  assert.deepEqual(panel.saveState({snapshot:true}).entries[256].values[0].cadVolume,{invalid:null});
  assert.match(slots.get('[data-calc="subtotal"]').innerHTML,/小计<\/span><b>待核投料.*手填 CAD 净体积有误/);
  assert.doesNotMatch(slots.get('[data-calc="subtotal"]').innerHTML,/¥/);
  const {scenarioCapacity}=await import('../procurement-cost.js');
  const all=Array.from({length:scenarioCapacity.groups+1},(_,id)=>parts[id]||{id});
  const full={version:2,entries:all.filter(p=>p.id!==256).map(({id})=>({ids:[id],active:'basic',values:[defaults()]}))};
  assert.equal(panel.restoreState(full,all),true);
  assert.match(slots.get('[data-calc="geometry"]').innerHTML,/已有参数均保留/);
  input('price','999');
  const preserved=panel.saveState({snapshot:true});
  assert.equal(preserved.entries.length,scenarioCapacity.groups);
  assert.deepEqual(preserved.entries[0],full.entries[0]);
  assert.equal(preserved.entries.some(e=>e.ids[0]===256),false);
  panel.reset();
});

test('Capacity limits reject an oversized import atomically and allow a full 7882-part assembly',async()=>{
  const {scenarioCapacity}=await import('../procurement-cost.js');
  const parts=Array.from({length:scenarioCapacity.groups+1},(_,id)=>({id}));
  const basic=defaults();
  const draft={version:2,entries:parts.map(({id})=>({ids:[id],active:'basic',values:[basic]}))};
  assert.equal(loadScenarios(draft,parts),null);
  draft.entries.length=7882;
  const saved=saveScenarios(loadScenarios(draft,parts));
  assert.equal(saved.entries.length,7882);
  assert.equal(saved.entries.at(-1).ids[0],7881);
});
