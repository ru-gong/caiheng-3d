import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/build/three.module.js';
import {prepareStockPair,prepareSupplier,runStockFit} from '../stock-fit.js';
import {sliceAll,sliceModel} from '../stock-sheet.js';
import {axialIntervals,subtractSpans,toLocal,toWorld,directions,columnMaterial,nearbyColumn,columnPlane,axialExtent,totalSpan} from '../stock-probe.js';
import {endChanges,marginBound,evidenceLevel,historyCheck,locationStory} from '../stock-proof.js';
import {changeSummary,probeImpact,stockRecord,sliceAnnotation,boundTable} from '../stock-evidence.js';

const close=(a,b,e=1e-5)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<e,a+' should be '+b);
const opts={axisStock:'same',source:'trial',datum:'center',turn:0,u:0,v:0,w:0,fill:false,skin:.1,core:.2,front:1,back:2,
 req:{outer:.2,inner:.2,a:1,b:1}};
const box=(x,y,z)=>new T.BoxGeometry(x,y,z);
const input=(g,...t)=>({p:g.attributes.position.array,i:g.index?.array,m:new T.Matrix4().makeTranslation(...(t.length?t:[0,0,0])).elements});
function shape(g){return {v:g.attributes.position.array,i:g.index?.array}}
function original(g){
 const {p,i}=input(g);
 return prepareSupplier({meshes:[{positions:p,indices:i}]});
}
function fit(old,now=old,opt=opts,stock=null,key='Z'){
 const pair=prepareStockPair({old,now},key),data=runStockFit(pair,opt,stock);
 data.old.mesh=pair.old;data.now.mesh=pair.now;
 return data;
}
const external={...opts,source:'file',datum:'world'};
const fixture=(a,b,w=10)=>fit(input(box(10,8,8),a,0,0),input(box(10,8,8),b,0,0),external,original(box(w,12,12)));

test('Equal missing areas on opposite walls are new and retired, never reported as the same old gap',()=>{
 const d=fixture(1,-1);
 close(d.old.deficit,8);close(d.now.deficit,8);
 const {held,added,gone}=d.delta.missing;
 close(held.size,0);close(added.size,8);close(gone.size,8);
 assert.ok(added.at[0]<gone.at[0]);
 assert.match(locationStory(d),/缺料面积相同，位置有变/);
 assert.match(changeSummary(d),/新增缺料/);
 const local=columnMaterial(d,added.at);
 assert.deepEqual(local.blank,[]);assert.deepEqual(local.old,[]);
 close(totalSpan(local.extra),8);
 const shared=fixture(1,1).delta.missing;
 close(shared.held.size,8);close(shared.added.size,0);close(shared.gone.size,0);
});

test('A moving allowance-only failure and conversion between allowance and stock loss are explicit',()=>{
 const d=fixture(.1,-.1,10.3);
 close(d.old.deficit,0);close(d.now.deficit,0);close(d.old.short,d.now.short);
 close(d.delta.unmet.held.size,0);assert.ok(d.delta.unmet.added.size>.5);
 assert.match(locationStory(d),/余量不足区面积相同，位置有变/);
 const worse=fixture(.1,.3,10.3),better=fixture(.3,.1,10.3);
 close(worse.delta.toMissing,1.2,.001);close(better.delta.toUnmet,1.2,.001);
 assert.match(changeSummary(worse),/新增缺料/);
});

test('Filled cavities have no stock bore wall to measure or extrapolate',()=>{
 const outline=new T.Shape(),hole=new T.Path();
 outline.moveTo(-5,-4);outline.lineTo(5,-4);outline.lineTo(5,4);outline.lineTo(-5,4);outline.closePath();
 hole.moveTo(-2,-1);hole.lineTo(-2,1);hole.lineTo(2,1);hole.lineTo(2,-1);hole.closePath();
 outline.holes.push(hole);
 const part=input(new T.ExtrudeGeometry(outline,{depth:8,bevelEnabled:false}).translate(0,0,-4));
 const unpierced=fit(part,part,external,original(box(11,9,12)));
 const filled=fit(part,part,{...opts,fill:true}),asDrawn=fit(part);
 for(const d of [unpierced,filled]){
  const m=d.now.marks.find(a=>a.id==='inner');
  assert.ok(m.filled);assert.equal(m.edge,null);assert.deepEqual(m.q,m.p);
  assert.ok(!marginBound(d,'now',{profile:.1}).rows.some(a=>a.id==='inner'));
 }
 const wall=asDrawn.now.marks.find(a=>a.id==='inner');
 assert.equal(wall.filled,false);assert.equal(wall.edge,'坯内壁');close(wall.d,.2);
});

test('End loss is not another transverse area or double-counted process stock',()=>{
 const g=box(10,8,8);
 const d=fit(input(g),input(g,0,0,-1.5),{...opts,front:.5,back:.5});
 close(d.now.deficit,0);close(d.delta.missing.added.size,0);
 const [a,b]=endChanges(d);
 close(a.missing,1);close(a.unmet,.5);close(b.missing,0);close(b.unmet,-.5);
 const q=columnMaterial(d,[0,0]);
 close(totalSpan(q.extra),1);close(totalSpan(q.add),1.5);close(totalSpan(q.remove),1.5);
 assert.match(probeImpact(q,true)[1],/沿轴有 1 mm 超出试坯/);
});

test('Ray handling merges a cap diagonal, detects tangent walls and rejects an unpaired shell',()=>{
 const g=box(10,8,6),mesh=shape(g);
 assert.deepEqual(axialIntervals(mesh,0,0),[[-3,3]]);
 assert.equal(axialIntervals(mesh,5,0),null);
 assert.deepEqual(axialIntervals(mesh,5.1,0),[]);
 assert.equal(axialIntervals({v:mesh.v,i:mesh.i.slice(0,-6)},0,0),null);
 const curved=shape(new T.CylinderGeometry(5,5,12,64).rotateX(Math.PI/2));
 const intervals=axialIntervals(curved,0,0);
 assert.equal(intervals.length,1);close(intervals[0][0],-6);close(intervals[0][1],6);
 assert.equal(axialIntervals(curved,5,0),null);
 const d=fit(input(g)),edge=columnMaterial(d,[5,0]);
 assert.ok(edge.uncertain);assert.equal(edge.add,null);assert.equal(edge.extra,null);
 const near=nearbyColumn(d,edge.uv);
 assert.deepEqual(edge.uv,[5,0]);close(near.uv[0],4.95);assert.equal(near.uncertain,false);
 assert.throws(()=>axialIntervals(mesh,NaN,0),/取点/);
});

test('Disconnected material intervals retain internal air and both signs, even at zero net change',()=>{
 const slab=(...dims)=>box(...dims).toNonIndexed();
 const stack=(a,b)=>({p:new Float32Array([...shape(a).v,...shape(b).v]),m:new T.Matrix4().elements});
 const d=fit(stack(slab(8,8,2).translate(0,0,-3),slab(8,8,2).translate(0,0,3)),
  stack(slab(8,8,3).translate(0,0,-2.5),slab(8,8,1).translate(0,0,3.5)));
 const q=columnMaterial(d,[0,0]);
 assert.deepEqual(q.old,[[-4,-2],[2,4]]);assert.deepEqual(q.now,[[-4,-1],[3,4]]);
 assert.deepEqual(q.add,[[-2,-1]]);assert.deepEqual(q.remove,[[2,3]]);assert.deepEqual(q.blank,[[-5,6]]);
 close(columnPlane(q),-1.5);assert.deepEqual(q.extra,[]);
 assert.deepEqual(subtractSpans([[0,10]],[[1,2],[3,5],[7,15]]),[[0,1],[2,3],[5,7]]);
 assert.equal(subtractSpans([[0,10]],null),null);
});

test('A blank-wall ambiguity does not invalidate independently measured part intervals',()=>{
 const d=fit(input(box(10,8,8)),input(box(12,8,8)),external,original(box(11,10,10)));
 const q=columnMaterial(d,[5.5,0]);
 assert.equal(q.blank,null);assert.equal(q.extra,null);
 close(totalSpan(q.add),8);
 const [title,note]=probeImpact(q,false);
 assert.match(title,/新增 8 mm/);assert.match(note,/覆盖待核/);
});

test('Same projected shortage and same missing length, but shifted along the axis, is exposed as a sample only',()=>{
 const g=box(10,8,4),d=fit(input(g,1,0,-2),input(g,1,0,2),external,original(box(10,12,14)));
 close(d.delta.missing.added.size,0);close(d.delta.missing.gone.size,0);
 close(d.delta.missing.held.size,8);
 assert.ok(!d.delta.sample.uncertain);
 close(totalSpan(d.delta.sample.added),4);close(totalSpan(d.delta.sample.gone),4);
 assert.match(locationStory(d),/新增未覆盖段沿轴共 4 mm/);assert.equal(changeSummary(d),'样点新增缺料');
});

test('Drawing coordinates round-trip for all extrusion axes, including negative local U',()=>{
 for(const [index,key] of [...'XYZ'].entries()){
  const center=[43,512,-20],extent=[16,12,10],p=input(box(...extent),...center);
  const d=fit(p,p,opts,null,key),local=toLocal(d,center);
  assert.deepEqual(toWorld(d,local),center);
  const axis=directions(d);
  assert.equal(axis[2].name,key);
  if(key==='Y')assert.deepEqual(axis[0],{index:0,name:'X',sign:-1});
  const q=columnMaterial(d,local);
  assert.deepEqual(axialExtent(d,q.old),[[center[index]-extent[index]/2,center[index]+extent[index]/2]]);
 }
});

test('Whole-profile twist and orthogonal positioning use independent bounds, not nominal offsets',()=>{
 const d=fit(input(box(10,8,8)));
 const options={profile:.02,bow:.03,u:.03,v:.04,twist:1,w:.2,head:.1,tail:.25};
 const r=marginBound(d,'now',options);
 close(r.offset,.05);
 close(r.rotation,2*d.blank.radius*Math.sin(Math.PI/360));
 close(r.section,.1+r.rotation);
 close(r.rows[0].lower,r.rows[0].d-r.section);
 assert.equal(r.rows[0].tone,'risk');
 close(r.rows.find(m=>m.id==='lo').lower,.7);close(r.rows.find(m=>m.id==='hi').lower,1.55);
 assert.match(boundTable(d,r),/只提示风险/);
 assert.equal(d.now.status,'warn');close(d.now.deficit,0);
 assert.equal(marginBound(d,'now').active,false);
 assert.throws(()=>marginBound(d,'now',{twist:181}),/上限/);
 assert.throws(()=>marginBound(d,'now',{head:-1}),/上限/);
 const absent=fixture(.1,.3,10.3),loss=marginBound(absent,'now',options);
 assert.equal(loss.rows[0].lower,null);
 assert.ok(loss.rows.filter(m=>m.id==='lo'||m.id==='hi').every(m=>m.lower!==null));
});

test('Entered sources are separate from alignment quality and historical estimates are axis-specific',()=>{
 const trial=evidenceLevel({source:'trial',record:{drawing:'provided',datum:'A'}});
 assert.equal(trial.registered,false);assert.ok(trial.missing.includes('供方原坯图'));
 const proof=evidenceLevel({source:'file',record:{drawing:'D2',datum:'A'},mode:'auto',alignment:{ambiguous:true}});
 assert.ok(proof.registered&&proof.weak&&proof.missing.includes('两版套合方向'));
 assert.equal(evidenceLevel({source:'file',record:{drawing:'  ',datum:'A'}}).registered,false);
 const d=fit(input(box(10,8,8)));
 assert.equal(historyCheck(d,{axis:'X',mass:3,density:2.7},'Z'),null);
 assert.equal(historyCheck(d,{axis:'Z',mass:3,density:NaN},'Z'),null);
 const m=historyCheck(d,{axis:'Z',mass:1,density:2.7},'Z');
 close(m.lower,10*8*8*2.7/1000);assert.ok(m.nominal>m.lower);
});

test('An old-only slice remains available beyond the new ends and reports removed width and old-side gaps',async()=>{
 const d=fit(input(box(16,12,10)),input(box(16,12,4)),{...opts,u:1});
 const cut=await sliceAll(d,4,[0,0]);
 close(cut.oldArea,192);close(cut.newArea,0);close(cut.span,16);
 close(cut.lack,0);close(cut.priorLack,10.8);assert.equal(cut.kind,'less');
 assert.match(sliceAnnotation(d,cut),/移除 16 mm/);
});

test('Synthetic revisions share the projected footprint but differ in axial material',async()=>{
  const meta={axis:'Z',probe:[1,1,2],density:2.7,mass:1},key=meta.axis;
  const d=fit(input(box(12,8,6)),input(box(12,8,7),0,0,-.5),opts,null,key);
  assert.ok(Math.max(...d.change)<.0001);
  close(d.old.marks[0].req-d.old.marks[0].d,.1,.0001);
  close(d.now.marks[0].req-d.now.marks[0].d,.1,.0001);
  const p=toLocal(d,meta.probe),q=columnMaterial(d,p);
  for(const [k,range] of Object.entries({old:[-3,3],now:[-4,3],blank:[-4,5],add:[-4,-3]})){
   const spans=axialExtent(d,q[k]);assert.equal(spans.length,1);range.forEach((v,j)=>close(spans[0][j],v));
  }
  assert.deepEqual(q.extra,[]);close(totalSpan(q.add),1);
  const cut=await sliceAll(d,-3.5,q.uv);close(cut.newArea-cut.oldArea,96,.001);close(cut.span,12,.002);
  // Independent verification by cutting across the part on both sides
  // of every predicted material transition. This uses contour parity,
  // not the column's ray/triangle intersection implementation.
  for(const k of ['old','now'])for(const w of q[k].flat())for(const offset of [-.05,.05]){
   const loops=await sliceModel(d[k].mesh,w+offset);
   let inside=false;
   for(const loop of loops){
    let [a,b]=loop.at(-1);
    for(const [x,y] of loop){
     if((b>p[1])!==(y>p[1])&&p[0]<a+(x-a)*(p[1]-b)/(y-b))inside=!inside;
     a=x;b=y;
    }
   }
   assert.equal(inside,q[k].some(([lo,hi])=>w+offset>lo&&w+offset<hi));
  }
  assert.equal(await sliceAll(d,-3.5,q.uv,()=>true),null);
  const mass=historyCheck(d,meta,key);
  close(mass.lower,12*8*6*2.7/1000);
  const proof=evidenceLevel({source:'trial'});
  const result=stockRecord({data:d,opt:opts,key,proof,record:{},mode:'world',sources:[{name:'A'},{name:'B'}],drawing:{parts:[]},mass,q,cut});
  assert.match(result,/旧版反推试坯/);assert.match(result,/旧版 -3～3/);
  assert.match(result,/新增 1 mm/);assert.match(result,/新增 12 mm/);
  assert.match(result,/净变化 \+96 mm²/);assert.match(result,/网格净体积变化 \+0.096 cm³/);
});
