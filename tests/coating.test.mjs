import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/build/three.module.js';
import {areaEvidence,assess,measureCoating} from '../coating-geometry.js';
import {blankDraft,draftKey,orderedParts,loadDrafts,storeDrafts,maxRows} from '../coating-data.js';
import {evaluateCoating,readDecimal,taxSplit} from '../coating-engine.js';
import {supplierSheet,internalSheet,questions} from '../coating-output.js';

const near=(n,ref,eps=1e-7)=>assert.ok(Number.isFinite(n)&&Math.abs(n-ref)<eps,n+' vs '+ref);
const box=()=>new T.BoxGeometry(100,50,10);
function part(id,g=box()){
  const mesh=new T.Mesh(g),matrix=new T.Matrix4().makeTranslation(id*200,0,0);
  mesh.matrixWorld.makeScale(2,2,2);
  const bounds=new T.Box3().setFromBufferAttribute(g.attributes.position).applyMatrix4(matrix);
  return {id,name:'PRIVATE '+id,mesh,matrix,box:bounds,tris:(g.index||g.attributes.position).count/3,visible:true};
}
function setup(n=1,mm2=13000){
  const parts=Array.from({length:n},(_,id)=>part(id));
  const d=Object.assign(blankDraft(parts),{qty:'100',rateSqm:'20',extra:'0',sample:'0',fixture:'0',floor:'0',rackMode:'included',tax:'0'});
  const facts=parts.map(({id})=>({id,...areaEvidence(null,{area:mm2})}));
  const scope={parts,facts,warnings:[]};
  return {parts,d,facts,scope,run:()=>evaluateCoating(d,facts)};
}

test('Assembly millimetres, mirrored nonuniform scales, exploded mesh ignored, repeated occurrences retained',async()=>{
  const g=box(),parts=[part(0,g),part(1,g),part(2,g),part(3,g.toNonIndexed())];
  parts[1].matrix.makeRotationFromEuler(new T.Euler(.9,.85,.77)).scale(new T.Vector3(-2,3,4)).setPosition(1e12,-1e10,1e8);
  parts[2].mesh.visible=false;
  const original=g.attributes.position.array.slice();
  const results=await measureCoating(parts);
  near(results[0].area,13000);near(results[1].area,88000);near(results[2].area,13000);near(results[3].area,13000);
  assert.equal(results[0],results[2]);assert.deepEqual(g.attributes.position.array,original);
  const {facts,hidden,warnings}=assess(parts,results,{config:{scope:{stepBranch:true}}});
  assert.equal(hidden,1);assert.ok(warnings.some(s=>s.includes('选读')));
  assert.deepEqual(facts.map(f=>f.source),Array(4).fill('mesh'));
  const d=blankDraft(parts);d.qty='5';
  const res=evaluateCoating(d,facts);
  assert.equal(res.totals.goodsArea,6350);assert.equal(res.totals.goods,20);
  assert.equal(res.price,null);assert.equal(res.errors[0].key,'rateSqm');
});

test('Validated original areas take precedence, conflicts, missing faces and open shells block automatic costing',async()=>{
  const f=(cad,area=10200)=>areaEvidence(cad,{area});
  assert.equal(f({area:10000,recordedArea:10030}).source,'integral');
  assert.equal(f({area:10000,recordedArea:10030}).mm2,10000);
  assert.equal(f({recordedArea:10050}).source,'recorded');
  assert.equal(f(null).source,'mesh');
  assert.equal(f({area:10000},10200.001).source,'hold');
  assert.equal(f({areaHold:true}).source,'hold');
  assert.equal(f({areaHold:false,area:10200}).source,'integral');
  assert.equal(f({area:10100,recordedArea:9920}).source,'hold');
  for(const cad of [{area:-2},{recordedArea:'10200'},{area:Infinity},{faces:2,original:3},{missing:2},{kind:'surface'},{area:10200,areaError:.2}])
    assert.equal(f(cad).mm2,null);
  const {d,parts}=setup(3);parts[0].cad={kind:'solid',area:13020};
  parts[1]=part(1,new T.PlaneGeometry(50,10));parts[2].cad={kind:'surface',area:13000};
  const {facts}=assess(parts,await measureCoating(parts));
  assert.equal(facts[1].mesh,500);assert.match(facts[1].issue,/开口/);assert.match(facts[2].issue,/曲面/);
  d.unit='piece';d.ratePiece='8';
  let r=evaluateCoating(d,facts);
  assert.equal(r.rows[0].net,130.2);assert.equal(r.totals.net,null);assert.equal(r.totals.goodsArea,null);assert.equal(r.price,null);
  d.rows[1].full='6';d.rows[2].full='130.05';d.rows[1].evidence='受控图纸 A';
  assert.equal(evaluateCoating(d,facts).price,null);
  d.rows[2].evidence='受控图纸 B';r=evaluateCoating(d,facts);
  assert.equal(r.price.base,240000);assert.equal(r.totals.goodsArea,26625);assert.equal(r.rows[2].source,'manual');
  assert.equal(evaluateCoating(d,facts.slice(1)).price,null);
});

test('Interleaved positions, partial ranges, invalid index and shifted same-place evidence',async()=>{
  const g=box(),attr=g.attributes.position;
  const keyed=new Float32Array(attr.count*4);
  for(let i=0;i<attr.count;i++){keyed[i*4]=NaN;keyed.set(attr.array.subarray(i*3,i*3+3),i*4+1);}
  g.setAttribute('position',new T.InterleavedBufferAttribute(new T.InterleavedBuffer(keyed,4),3,1));
  const parts=[part(0,g),part(1),part(2),part(3)];
  parts[1].mesh.geometry.setDrawRange(0,3);
  parts[2].mesh.geometry.index.array[1]=65000;
  parts[3].box.copy(parts[0].box);parts[3].matrix.copy(parts[0].matrix);
  const r=await measureCoating(parts),scope=assess(parts,r);
  assert.equal(r[0].area,13000);assert.ok(r[1].problem);assert.ok(r[2].problem);
  assert.equal(scope.duplicates,2);assert.equal(scope.facts[0].source,'mesh');
  const c=new AbortController();c.abort();await assert.rejects(measureCoating(parts,{signal:c.signal}),{name:'AbortError'});
});

test('Exclusions in cm² or percent, direct net area, quantity overrides and unit equivalence',()=>{
  const {d,run}=setup(3,10000);
  Object.assign(d.rows[0],{mask:'percent',percent:'25'});
  Object.assign(d.rows[1],{mask:'excluded',excluded:'17.25',count:'50'});
  Object.assign(d.rows[2],{mask:'net',net:'33.25',count:'40'});
  const r=run();assert.equal(r.totals.full,300);assert.equal(r.totals.net,191);assert.equal(r.totals.excluded,109);
  assert.equal(r.totals.goods,190);assert.equal(r.totals.sets,null);assert.equal(r.totals.billedArea,12967.5);
  assert.equal(r.price.base,2594);
  d.unit='dm';assert.equal(run().price,null);d.rateDm='.2';assert.equal(run().price.base,r.price.base);
  d.unit='piece';d.ratePiece='1.005';assert.equal(run().price.base,19095);
  d.rows[0].percent='100';assert.equal(run().price,null);assert.equal(run().totals.net,null);
  d.rows[0].percent='0';d.rows[1].excluded='100.000001';assert.equal(run().price,null);
  d.rows[1].excluded='0';d.rows[2].net='101';assert.equal(run().price,null);
  d.rows[2].net='0';assert.equal(run().price,null);
});

test('Lot floor is a top-up, recovered rework is not a second material loss, rack quantities round by pass',()=>{
  const {d,run}=setup(2);
  Object.assign(d,{tax:'13',rackMode:'pool',capacity:'12',racks:'3',rackFee:'0.5',batchFee:'5',yield:'96',redo:'2',redoPrice:'1',extra:'0.1',sample:'150',floor:'200'});
  d.rows[1].mask='percent';d.rows[1].percent='25';
  const r=run();
  assert.deepEqual({...r.totals},{full:260,excluded:32.5,net:227.5,goods:200,starts:210,repeat:6,billed:200,goodsArea:22750,
    startsArea:23887.5,repeatArea:682.5,scrap:10,sets:100,billedArea:22750});
  assert.deepEqual(r.racks,{initial:{racks:18,batches:6},repeat:{racks:1,batches:1},racks:19,batches:7});
  assert.equal(r.price.base,4550);assert.equal(r.price.lines[1].cents,15450);
  assert.deepEqual(r.price.first,{net:42050,tax:5467,gross:47517,cents:42050,partial:false});
  assert.deepEqual(r.price.again,{net:27050,tax:3517,gross:30567,cents:27050,partial:false});
  d.rackMode='separate';assert.equal(run().racks.racks,20);assert.equal(run().racks.batches,8);
  assert.equal(run().price.first.net,42600);
  d.floor='1';d.bill='starts';assert.equal(run().price.base,4778);assert.equal(run().price.lines[1].cents,0);
  assert.equal(run().price.lines[2].cents,2100);
  d.redoPrice='';assert.equal(run().price,null);d.redo='0';assert.ok(run().price);
  d.capacity='0';assert.equal(run().price,null);d.rackMode='pending';assert.ok(run().price.first.partial);
});

test('Blank fees remain unknown, no automatic prices, tax conversion and exact decimal ceilings',()=>{
  const {d,run}=setup(1,10000);
  Object.assign(d,{taxMode:'gross',tax:'13',sample:'',rateSqm:'113',qty:'29',yield:'29',redo:'29',redoPrice:'0'});
  const r=run();
  assert.equal(r.totals.starts,100);assert.equal(r.totals.repeat,29);assert.equal(r.price.first.partial,true);
  assert.equal(r.price.again.partial,false);assert.deepEqual(r.pending,['打样费']);
  assert.deepEqual(taxSplit(11300,'gross',13),{gross:11300,net:10000,tax:1300});
  assert.deepEqual(taxSplit(12345,'gross',null),{gross:12345,net:null,tax:null});
  assert.deepEqual(taxSplit(12345,'net',null),{gross:null,net:12345,tax:null});
  d.qty='1';d.unit='piece';d.ratePiece='1.005';d.tax='';assert.equal(run().price.base,101);
  d.ratePiece='';assert.equal(run().price,null);d.ratePiece='0';assert.equal(run().price,null);
  for(const v of ['','-1','5.','1.0000009','5e2','Infinity','1,000','+0x2','0b111','000000000000000000000000003'])assert.equal(readDecimal(v),null);
  d.ratePiece='100000000';d.qty='10000000';assert.equal(run().price,null);
  assert.ok(run().errors.some(e=>e.text.includes('金额超出')));
});

test('Session data remains drawing-bound, strict, detached and preserves incomplete edits',()=>{
  const {parts,d}=setup(3);
  assert.deepEqual(orderedParts({parts},parts.slice().reverse()),parts);
  assert.throws(()=>orderedParts({parts},[parts[1],parts[1]]));
  assert.throws(()=>orderedParts({parts},Array(maxRows+1).fill(parts[0])));
  assert.throws(()=>orderedParts({parts},[{...parts[1]}]));
  d.rateSqm='0.';d.rows[1].evidence='手填';
  const initial=new Map([[draftKey(d),d]]),packed=storeDrafts(initial);
  assert.deepEqual(loadDrafts(packed,parts),initial);
  assert.equal(loadDrafts(undefined,parts).size,0);assert.equal(loadDrafts(null).size,0);
  for(const breakIt of [
    v=>v.version++,v=>v.drafts.push(v.drafts[0]),v=>v.drafts[0].rows.reverse(),
    v=>v.drafts[0].rows[0].id=-1,v=>v.drafts[0].rows[0].id=1,v=>v.drafts[0].rows[2].id=99,
    v=>v.drafts[0].rows[1].full=5,v=>v.drafts[0].process='constructor',v=>v.drafts[0].bill='',
    v=>v.drafts[0].unit='__proto__',v=>v.drafts[0].source='\u202ePRICE',v=>v.drafts[0].rows[0].surprise=42
  ]){
    const modified=structuredClone(packed);breakIt(modified);assert.throws(()=>loadDrafts(modified,parts),/底稿/);
  }
  packed.drafts[0].rateSqm='5000';assert.equal(d.rateSqm,'0.');
});

test('Supplier HTML uses a narrow projection and is invariant to private edits; per-process questions remain useful',()=>{
  const {parts,d,scope,run}=setup(2);
  d.rows[1].full='12';d.rows[1].evidence='PRIVATE witness';d.rows[1].code='Ref-42';
  d.rows[0].note='</div><img src=x onerror=alert(1)>';d.material='AL-XYZ';d.source='PRIVATE PRICING';
  d.rateSqm='325982.77';d.rows[0].mask='excluded';d.rows[0].excluded='10';
  for(const [key,must] of [['anodize','封孔'],['paint','固化'],['plate','去氢']]){
    d.process=key;
    const supplier=supplierSheet(d,run()),internal=internalSheet(d,run(),scope);
    assert.match(supplier,/Ref-42/);assert.match(supplier,/AL-XYZ/);assert.match(supplier,/P001/);
    assert.ok(supplier.includes(must));assert.ok(questions(key).length>=5);
    assert.doesNotMatch(supplier,/PRIVATE|325982|<img|<script|<iframe/i);
    assert.match(supplier,/&lt;img/);assert.match(internal,/PRIVATE PRICING/);assert.match(internal,/325982\.77/);
    parts[0].name='SECRET'+key;d.fixture='840223.11';d.yield='72';d.redo='1.24';d.redoPrice='3.19';
    d.tax='7.123';d.source='PRIVACY';d.rows[1].evidence='Private notes';
    assert.equal(supplierSheet(d,run()),supplier);
    d.source='PRIVATE PRICING';
  }
});

test('Equivalent full and net billing policies preserve actual treated quantity, floor erases or clips the price gap',()=>{
  const {d,run}=setup(2);
  Object.assign(d.rows[1],{mask:'percent',percent:'25'});
  const before=run(),outside=supplierSheet(d,before);
  assert.deepEqual(before.price.comparison,{net:4550,full:5200,raw:650,after:650});
  d.areaBasis='full';d.floor='50';
  const full=run();
  assert.equal(full.price.comparison.after,200);
  assert.equal(full.totals.billedArea,26000);assert.equal(full.totals.goodsArea,before.totals.goodsArea);
  assert.equal(full.price.first.net,5200);assert.equal(full.price.base,5200);
  assert.equal(supplierSheet(d,full),outside);
  d.floor='75';assert.equal(run().price.comparison.after,0);
  d.floor='';assert.equal(run().price.comparison.after,null);
  d.unit='piece';d.ratePiece='2';assert.equal(run().price.comparison,null);
  assert.equal(run().price.base,40000);
  const old=storeDrafts(new Map([[draftKey(d),d]]));delete old.drafts[0].areaBasis;
  const legacy=loadDrafts(old,d.rows);
  assert.equal([...legacy.values()][0].areaBasis,'net');
});

test('Main STEP property publication holds a failed comparison and only releases the row after a fresh successful check',async()=>{
  const {reconcileProperties,publishAreas}=await import('../step-properties.js');
  const {areaRefs}=await import('../coating-data.js');
  const {parts,d}=setup();
  const geo=await measureCoating(parts);
  const publish=area=>{
    const props=[{id:0,area,volume:50000,solid:true,faces:6}];
    const result=reconcileProperties(parts,props,{meshes:geo,density:2.7,manual:false});
    publishAreas(result);
  };
  publish(13010);
  assert.equal(parts[0].cad.area,13010);
  assert.equal(evaluateCoating(d,assess(parts,geo).facts).rows[0].full,130.1);
  publish(13900);
  assert.equal(parts[0].cad.areaHold,true);assert.equal(parts[0].cad.area,undefined);
  const failed=assess(parts,geo).facts;
  assert.equal(failed[0].mm2,null);assert.equal(evaluateCoating(d,failed).price,null);
  d.refs=areaRefs(failed);assert.deepEqual(d.refs,[['conflict',null]]);
  delete parts[0].cad;
  const reopened=assess(parts,geo).facts;
  assert.equal(reopened[0].source,'mesh');
  assert.equal(evaluateCoating(d,reopened).price,null);
  for(const bad of [[['conflict',3]],[['integral',0]],[['mesh',Infinity]],[['manual',4]],[['hold',null],['hold',null]]]){
    const tmp=structuredClone(d);tmp.refs=bad;
    assert.throws(()=>loadDrafts({version:1,drafts:[tmp]},parts),/无效/);
  }
  publish(13005);
  assert.equal(parts[0].cad.areaHold,false);
  assert.equal(evaluateCoating(d,assess(parts,geo).facts).rows[0].net,130.05);
});
