import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import * as T from '../vendor/three/build/three.module.js';
import {createInspect} from '../inspect.js';

const require=createRequire(import.meta.url);
const dom={skip:!process.env.INSPECT_JSDOM};
const V=(...xyz)=>new T.Vector3(...xyz);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function stage(g=new T.BoxGeometry(10,8,6,5,2,2)){
  const {JSDOM}=require(process.env.INSPECT_JSDOM);
  const {window}=new JSDOM('<body><div id="o"></div><div id="m"></div><div id="s"></div></body>');
  Object.assign(globalThis,{document:window.document,Option:window.Option});
  const $=s=>document.querySelector(s),mi=s=>$('[data-mi="'+s+'"]');
  const camera=new T.OrthographicCamera(-20,20,15,-15,.001,1000);
  camera.position.set(0,0,50);camera.lookAt(0,0,0);camera.updateMatrixWorld();
  const scene=new T.Scene(),mesh=new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide}));
  scene.add(mesh);mesh.updateMatrixWorld();
  const canvas={clientWidth:800,clientHeight:600,getBoundingClientRect:()=>({width:800,height:600,left:10,top:20})};
  const part={id:0,mesh,name:'<part> DUT',matrix:mesh.matrixWorld.clone(),current:new T.Box3().setFromObject(mesh,true)};
  const model=[part],located=[],planes=[],alerts=[];
  let selected=model;
  const select=parts=>{selected=parts;inspect.onSelectionChange();};
  function duplicate(name,x,y,z){
    const m=mesh.clone();
    m.name=name;m.position.set(x,y,z);m.updateMatrixWorld();
    const p={id:model.length,name,mesh:m,matrix:m.matrixWorld.clone(),current:new T.Box3().setFromObject(m,true)};
    model.push(p);return p;
  }
  const hit=(x,y)=>{
    const ray=new T.Raycaster();ray.setFromCamera({x:(x-10)/400-1,y:1-(y-20)/300},camera);
    return ray.intersectObject(mesh,false).find(h=>!planes.at(-1)||planes.at(-1).distanceToPoint(h.point)>-1e-6)||null;
  };
  const inspect=createInspect({camera,canvas,scene,overlay:$('#o'),measureEl:$('#m'),sectionEl:$('#s'),
    getParts:()=>model,getSelected:()=>selected,pickAt:hit,notify:v=>alerts.push(v),
    setPlane:p=>planes.push(p),locateMeasure:(box,dir)=>located.push({box,dir}),openTool:t=>inspect.setTool(t)});
  inspect.reset();inspect.setTool('measure');
  const act=(x,y,what='click',extra={})=>{
    const e={clientX:410+x*20,clientY:320-y*20,...extra};
    const value=inspect[what](hit(e.clientX,e.clientY),e);inspect.update();return value;
  };
  const key=(key,extra={})=>{const ok=inspect.handleKey({key,...extra});inspect.update();return ok;};
  const rows=()=>inspect.report().rows.filter(([k])=>k.startsWith('M'));
  const save=()=>JSON.parse(JSON.stringify(inspect.saveState()));
  const close=()=>{inspect.reset();window.close();};
  return {inspect,mesh,camera,part,scene,located,planes,alerts,act,key,rows,save,$,mi,close,duplicate,select};
}

test('Smart click immediately records one line, extends the same ID to a gap and restores the first pick on undo',dom,()=>{
  const {inspect,act,key,rows,save,$,mi,located,close}=stage();
  assert.equal(save().mode,'smart');
  act(2,4,'hover');
  assert.match($('.iq-preview').textContent,/直线段 10 mm/);
  assert.equal(inspect.svg().textContent,'');
  act(2,4);
  assert.deepEqual(rows().map(([k])=>k),['M1 · 直线长度']);assert.match(rows()[0][1],/^10 mm/);
  assert.match(inspect.svg().textContent,/M1 · 10 mm/);
  assert.equal(mi('draftActions').hidden,false);
  act(2,-4,'hover');assert.match($('.iq-preview').textContent,/平行线距 8 mm/);
  assert.equal(rows().length,1);act(2,-4);
  assert.equal(rows()[0][0],'M1 · 平行线距');assert.match(rows()[0][1],/^8 mm/);
  assert.equal(key('Backspace'),true);assert.equal(rows()[0][0],'M1 · 直线长度');
  assert.equal(key('Enter'),true);assert.equal(mi('draftActions').hidden,true);
  act(5,1);assert.equal(rows().length,2);assert.match(rows()[1][1],/^8 mm/);
  assert.equal(inspect.cancel(),true);assert.equal(rows().length,2);
  $('[data-locate-record="1"]').click();assert.equal(located.length,1);
  assert.ok(located[0].box.containsPoint(V(-5,4,3)));
  assert.equal($('#m part'),null);
  close();
});

test('Tab cycles a visible adjacent face before pointerdown. Post-click reselection and true midpoint picks remain available',dom,()=>{
  const {inspect,act,key,rows,save,$,mi,close}=stage();
  act(2,3.94,'hover');
  assert.match($('.iq-preview').textContent,/1\/2 Tab/);
  assert.equal(key('Tab'),true);assert.match($('.iq-preview').textContent,/80 mm²/);
  inspect.hover(null,{type:'pointerleave'});act(2,3.94);
  assert.equal(rows()[0][0],'M1 · 平面面积');
  assert.equal(mi('switch').hidden,false);mi('switch').click();
  assert.equal(rows()[0][0],'M1 · 直线长度');
  assert.equal(key('Enter',{target:mi('switch')}),false);
  mi('finish').click();
  $('[data-snap=middle]').click();act(2,-4,'hover');
  assert.match($('.iq-preview').textContent,/中点/);
  act(2,-4);act(-5,2);
  const rec=save().records[1];
  assert.equal(rec.mode,'distance');assert.deepEqual(rec.points,[[0,-4,3],[-5,0,3]]);
  assert.equal(key('Backspace',{ctrlKey:true}),false);
  assert.equal(key('Backspace',{target:mi('snap')}),false);
  close();
});

test('Connected face, normal thickness, same-plane distance, projections and state validation remain coherent',dom,()=>{
  const {inspect,act,key,rows,save,$,mi,close}=stage();
  act(-2,-2);assert.match(rows()[0][1],/^80 mm²/);
  assert.equal(mi('depth').hidden,false);mi('depth').click();
  assert.equal(rows()[0][0],'M1 · 法向厚度');assert.match(rows()[0][1],/^6 mm/);
  key('Backspace');act(1,2,'hover');assert.match($('.iq-preview').textContent,/同面点距 5 mm/);
  act(1,2);assert.match(rows()[0][1],/^5 mm/);
  assert.doesNotMatch(inspect.svg().textContent,/ΔX/);
  $('[data-projection="1"]').click();
  assert.match(inspect.svg().textContent,/ΔX \+3 mm/);assert.match(inspect.svg().textContent,/ΔY \+4 mm/);
  assert.match(rows()[0][1],/A　X -2  Y -2  Z 3 mm/);
  assert.match(rows()[0][1],/B　X 1  Y 2  Z 3 mm/);
  act(0,0);key('Enter');act(1,4);key('Enter');
  const before=save(),original=rows();
  inspect.reset();inspect.restoreState(before);inspect.update();
  assert.deepEqual(rows(),original);assert.deepEqual(save(),before);
  assert.match(inspect.svg().textContent,/ΔY \+4 mm/);
  for(const mutate of [
    s=>s.records[0].projectXYZ=1,
    s=>s.records[1].spec[0].area=9999,
    s=>s.records[1].points[1]=[0,0,0],
    s=>s.records[1].spec[0].type='constructor',
    s=>s.records[1].projectXYZ=true,
    s=>s.records[2].points.pop(),
    s=>s.records[2].spec=[]
  ]){
    const broken=structuredClone(before);mutate(broken);
    assert.throws(()=>inspect.restoreState(broken));
    assert.deepEqual(save(),before);
  }
  const forged=structuredClone(before);forged.records[1].label='<script>alert(1)</script>';
  inspect.restoreState(forged);assert.deepEqual(rows(),original);
  mi('clear').click();assert.equal(inspect.svg().textContent,'');
  close();
});

test('Explicit first and second points can still be measured in the default mode. Locate follows a rigid part shift',dom,()=>{
  const {inspect,act,mesh,rows,located,save,$,close}=stage();
  act(-2,-2,'click',{altKey:true});act(1,2,'click',{altKey:true});
  assert.match(rows()[0][1],/^5 mm/);assert.equal(save().records[0].mode,'distance');
  mesh.position.x=25;mesh.updateMatrixWorld();inspect.onVisibilityChange();
  $('[data-locate-record="1"]').click();
  assert.ok(located[0].box.containsPoint(V(23,-2,3)));
  assert.ok(!located[0].box.containsPoint(V(-2,-2,3)));
  mesh.visible=false;inspect.onVisibilityChange();
  assert.equal($('[data-locate-record="1"]'),null);assert.equal(inspect.svg().textContent,'');
  close();
});

test('A section drag reuses the clipping plane, removes stale caps, rebuilds only on commit and preserves other definitions',dom,async()=>{
  const {inspect,planes,$,close}=stage();
  assert.equal(inspect.sectionPosition(),null);
  inspect.setTool('section');inspect.setAxis('z');
  $('[data-sec=add]').click();
  await wait(30);
  const before=inspect.planeState(),start=inspect.sectionPosition(),p=planes.at(-1),n=planes.length;
  assert.equal(start.min,-3);assert.equal(start.max,3);
  assert.equal(inspect.moveSection(1,false,start.id+1),false);
  assert.equal(inspect.moveSection(NaN,false,start.id),false);
  for(const offset of [-2,1,1.5]){
    assert.equal(inspect.moveSection(offset,false,start.id),true);
    assert.equal(inspect.sectionPosition().offset,offset);
    assert.equal(planes.at(-1),p);assert.equal(planes.length,n);
    assert.equal(p.distanceToPoint(V(0,0,offset)),0);
  }
  await wait(110);
  assert.equal($('[data-sec=sheet]').disabled,true);
  assert.match($('[data-sec=stats]').textContent,/移动截面/);
  assert.equal(inspect.moveSection(1.5,true,start.id),true);
  await wait(35);
  assert.equal(planes.length,n+1);assert.equal($('[data-sec=sheet]').disabled,false);
  assert.match($('[data-sec=stats]').textContent,/80 mm²/);
  assert.deepEqual(inspect.planeState().definitions[0],before.definitions[0]);
  inspect.moveSection(start.offset,true,start.id);
  assert.deepEqual(inspect.planeState(),before);
  inspect.clearSection();assert.equal(inspect.sectionPosition(),null);
  assert.equal(inspect.moveSection(1,false,start.id),false);
  close();
});

test('Axis tags link into the model, save the cylinder span, preserve a projected measure, and open an axial section',dom,async()=>{
  const g=new T.LatheGeometry([[4,0],[12,0],[12,10],[7,10],[7,5],[4,5],[4,0]].map(x=>new T.Vector2(...x)),64);
  const {inspect,mi,save,$,rows,located,close}=stage(g);
  mi('scan').click();
  for(let i=0;!$('[data-rim-axis]')&&i<80;i++)await wait(8);
  assert.equal(document.querySelectorAll('[data-rim-axis]').length,1);
  $('[data-marks]').click();assert.equal($('.iq-axis-markers').hidden,true);
  $('[data-marks]').click();assert.equal($('.iq-axis-markers').hidden,false);
  assert.match(mi('rims').textContent,/沉孔候选/);
  Array.from(mi('rims').querySelectorAll('[data-group]')).find(b=>b.textContent.includes('沉孔候选')).click();
  assert.match($('[data-proof]').textContent,/5 mm/);
  $('[data-length]').click();assert.match(rows()[0][0],/圆柱段长/);
  assert.match(rows()[0][1],/^段长 5 mm/);
  $('[data-projection="1"]').click();const snapshot=save();
  assert.equal(snapshot.records[0].cylinder,true);
  $('[data-locate]').click();assert.equal(located.length,1);
  $('[data-section]').click();
  assert.equal($('[data-rim-axis]'),null);
  const state=inspect.planeState(),d=state.definitions.at(-1);
  assert.equal(state.enabled,true);assert.match(d.name,/过轴 Ø 14/);
  assert.ok(Math.abs(d.n[1])<1e-5);
  inspect.reset();inspect.restoreState(snapshot);inspect.update();
  assert.deepEqual(save(),snapshot);assert.match(rows()[0][1],/^段长 5 mm/);
  assert.match(inspect.svg().textContent,/ΔY/);
  close();
});

test('A complete cylindrical wall reads its diameter at the clicked axial position, a taper falls back to a point',dom,()=>{
  const cylinder=stage(new T.CylinderGeometry(4,4,12,64));
  cylinder.act(1.2,1.5,'hover');
  assert.match(cylinder.$('.iq-preview').textContent,/圆柱壁 Ø 8 mm/);
  cylinder.act(1.2,1.5);
  assert.match(cylinder.rows()[0][0],/圆柱壁直径/);
  assert.match(cylinder.rows()[0][1],/圆心 X 0  Y 1.5  Z 0 mm/);
  const before=cylinder.save();
  cylinder.act(-1.8,-2.5);
  assert.match(cylinder.rows()[0][1],/圆心距 4 mm/);
  assert.match(cylinder.rows()[0][1],/轴线距 0 mm · 轴向差 4 mm/);
  cylinder.inspect.restoreState(before);
  assert.match(cylinder.rows()[0][0],/圆柱壁直径/);
  cylinder.close();
  const taper=stage(new T.CylinderGeometry(4,7,12,64));
  taper.act(1.2,1.5,'hover');
  assert.doesNotMatch(taper.$('.iq-preview').textContent,/圆柱壁/);
  taper.act(1.2,1.5);
  assert.equal(taper.rows().length,0);
  taper.close();
});

test('Accidental label deletion and clear are reversible without exporting discarded records',dom,()=>{
  const {inspect,act,mi,key,save,rows,$,close}=stage();
  act(2,4);key('Enter');act(-5,2);key('Enter');
  const prior=save();
  $('[data-delete-measure="1"]').click();
  assert.equal(save().records.length,1);
  assert.equal(mi('undo').textContent,'恢复删除');
  mi('undo').click();assert.deepEqual(save(),prior);
  inspect.clearMeasurements();assert.deepEqual(save().records,[]);assert.equal(rows().length,0);
  assert.equal(mi('undo').textContent,'恢复清空');
  key('Backspace');assert.deepEqual(save(),prior);
  inspect.clearMeasurements();inspect.reset();assert.equal(mi('undo').disabled,true);
  close();
});

test('Projected seams prefer the selected component and then the first edge, with adjacent parts available via Tab',dom,()=>{
  const {act,key,rows,mesh,part,duplicate,select,$,close}=stage();
  mesh.name=part.name='盖板 · cover';
  const chassis=duplicate('夹具.prt.3',0,-.01,0);
  select([chassis]);
  act(2,4,'hover');assert.match($('.iq-preview').textContent,/夹具/);
  assert.equal(key('Tab'),true);assert.match($('.iq-preview').textContent,/盖板/);
  act(2,4);assert.match(rows()[0][1],/盖板/);
  act(2,-4.01,'hover');assert.match($('.iq-preview').textContent,/平行线距 8 mm.*盖板/);
  act(2,-4.01);
  assert.doesNotMatch(rows()[0][1],/夹具|2 件/);
  close();
});

test('A dense assembly keeps curved point hover lightweight, explains a missed pick, and does not discard the origin',dom,()=>{
  const {inspect,scene,act,duplicate,alerts,rows,$,mi,close}=stage(new T.CylinderGeometry(4,7,12,64));
  for(let i=0;i<160;i++)duplicate('remote-'+i,50+15*i,0,0);
  inspect.onVisibilityChange();
  act(1.2,1.5,'hover');
  assert.match($('.iq-preview').textContent,/仅取面上点/);
  assert.equal(scene.children.filter(x=>x.userData.inspectHover).length,0);
  act(1.2,1.5);
  assert.match(mi('description').textContent,/未识别连续平面/);
  act(18,11);assert.match(alerts.at(-1),/未命中可见轮廓或表面/);
  assert.equal(rows().length,0);
  act(-2,-2,'hover');
  const preview=$('.iq-preview').textContent;
  act(-2,-2);
  assert.ok(preview.includes(rows()[0][1].split(' | ')[0]));
  close();
});

test('Scanning one visible part by a direct model click can be cancelled or completed after missing it',dom,async()=>{
  const {inspect,mi,act,alerts,$,duplicate,select,close}=stage(new T.CylinderGeometry(4,4,12,64));
  duplicate('remote',80,0,0);select([]);
  mi('scan').click();
  assert.match(mi('rims').textContent,/点模型/);
  assert.equal(inspect.cancel(),true);assert.equal(mi('rims').hidden,true);
  mi('scan').click();act(18,11);
  assert.match(alerts.at(-1),/可见零件/);
  act(0,0);
  for(let i=0;!$('[data-length]')&&i<80;i++)await wait(8);
  assert.match(mi('rims').textContent,/1 轴位/);
  assert.match(mi('rims').textContent,/2 圆边/);
  $('[data-axis]').click();
  assert.equal(mi('undo').disabled,false);
  mi('undo').click();
  assert.equal(mi('undo').disabled,true);
  assert.equal(mi('rims').hidden,false);
  $('[data-axis]').click();assert.equal(inspect.cancel(),true);
  assert.equal(mi('rims').hidden,false);
  $('[data-dia]').click();mi('undo').click();
  assert.equal(mi('rims').hidden,false);
  assert.equal(inspect.saveState().records.length,0);
  close();
});

test('A second pick during the first cooperative feature scan extends the original edge, without dropping a click',dom,async()=>{
  const {act,rows,close}=stage(new T.PlaneGeometry(10,8,240,240));
  act(2,4);act(2,-4);
  for(let k=0;!rows().some(r=>r[0].includes('平行线距'))&&k<200;k++)await wait(8);
  assert.equal(rows().length,1);
  assert.equal(rows()[0][0],'M1 · 平行线距');
  assert.match(rows()[0][1],/^8 mm/);
  close();
});

test('Deleting an older measurement can be reversed while a newer single-entity measurement remains active',dom,()=>{
  const {act,key,mi,$,rows,close}=stage();
  act(2,4);key('Enter');act(-5,1);
  $('[data-delete-measure="1"]').click();
  assert.equal(mi('undo').textContent,'恢复删除');
  key('Backspace');
  assert.deepEqual(rows().map(r=>r[0]),['M1 · 直线长度','M2 · 直线长度']);
  act(5,1);assert.equal(rows()[1][0],'M2 · 平行线距');
  close();
});

test('Selected envelopes retain the tree scope or arm a direct component pick when nothing is selected',dom,()=>{
  const {act,mi,rows,save,select,part,duplicate,close}=stage();
  const other=duplicate('other',25,0,0);
  select([]);mi('box').click();
  assert.equal(save().mode,'bbox');assert.equal(rows().length,0);
  act(0,0);assert.match(rows()[0][1],/^10 × 8 × 6 mm/);
  select([part,other]);mi('box').click();
  assert.match(rows()[1][1],/^35 × 8 × 6 mm/);
  other.mesh.visible=false;select([]);mi('box').click();
  assert.match(rows()[2][1],/^10 × 8 × 6 mm/);
  close();
});
