import {pickMeshSafe} from '../inspect-ray.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import * as T from '../vendor/three/build/three.module.js';
import {createStepScene} from '../model-import.js';
import {buildFeatures,facePatch,worldLoops} from '../inspect-features.js';
import {createSnap} from '../inspect-snap.js';
import {createInspect} from '../inspect.js';
import {sectionMeshes} from '../inspect-geometry.js';
import {nearestSheetPoint,sheetData} from '../inspect-sheet.js';
const require=createRequire(import.meta.url);
const V=(...c)=>new T.Vector3(...c);
const near=(a,b,tol=1e-5)=>assert.ok(Math.abs(a-b)<=tol,a+' ≠ '+b);
const local=g=>{
  const iterator=buildFeatures(g);
  for(;;){const step=iterator.next();if(step.done)return step.value;}
};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const next=async fn=>{
  for(let i=0;i<80;i++){
    const p=fn();
    if(p)return p;
    await pause(10);
  }
  return null;
};
function holes() {
  const body=new T.Shape();
  body.moveTo(-15,-10);body.lineTo(15,-10);body.lineTo(15,10);body.lineTo(-15,10);body.closePath();
  for(const x of [-7,7]){
    const hole=new T.Path();hole.absarc(x,0,3,0,2*Math.PI,true);body.holes.push(hole);
  }
  return new T.ExtrudeGeometry(body,{depth:6,bevelEnabled:false,curveSegments:32});
}
function stage(models,{ortho=true,half=24,distance=60}={}) {
  const scene=new T.Scene(),parts=models.map((item,id)=>{
    const mesh=item.isMesh?item:new T.Mesh(item,new T.MeshBasicMaterial({side:T.DoubleSide}));
    scene.add(mesh);mesh.updateMatrixWorld(true);
    return {mesh,id,name:'sample '+id,matrix:mesh.matrixWorld.clone(),current:new T.Box3().setFromObject(mesh,true)};
  });
  const camera=ortho?new T.OrthographicCamera(-half,half,half,-half,.001,2000):new T.PerspectiveCamera(45,1,.001,2000);
  camera.position.set(0,0,distance);camera.lookAt(0,0,0);camera.updateMatrixWorld();
  const rect={width:960,height:960,left:41,top:17};
  const canvas={getBoundingClientRect:()=>rect,clientWidth:rect.width,clientHeight:rect.height};
  const event=(p,dx=0,dy=0)=>{
    const q=p.clone().project(camera);
    return {clientX:rect.left+(q.x+1)*480+dx,clientY:rect.top+(1-q.y)*480+dy};
  };
  let plane=null;
  const ray=new T.Raycaster();
  const pickAt=(x,y)=>{
    ray.setFromCamera({x:(x-rect.left)/480-1,y:1-(y-rect.top)/480},camera);
    return parts.filter(p=>p.mesh.visible&&!p.faded).flatMap(p=>pickMeshSafe(ray,p.mesh)).sort((a,b)=>a.distance-b.distance)
      .find(h=>!plane||plane.distanceToPoint(h.point)>=-1e-6)||null;
  };
  const hit=e=>pickAt(e.clientX,e.clientY);
  const options={canvas,scene,camera,pickAt,getParts:()=>parts,getSelected:()=>parts,setPlane:value=>{plane=value;},lookAlong:()=>{}};
  const snap=createSnap(options);
  const pick=(e,mode='auto')=>snap.pick(hit(e),e,plane,mode,null,false,true);
  return {camera,scene,parts,snap,options,event,pick,hit};
}

test('Welded planar islands avoid coplanar diagonals, keep sharp corners and exclude disconnected panels',()=>{
  for(const g of [new T.BoxGeometry(10,8,6),new T.BoxGeometry(10,8,6).toNonIndexed()]){
    const data=local(g);
    assert.equal(data.edges.length,24);assert.ok(data.corners.every(Boolean));
    const s=stage([g]);
    const e=s.event(V(0,0,3)),h=s.hit(e);
    const patch=facePatch(h,data);assert.equal(patch.values.length,18);
    assert.equal(s.pick(e,'edge'),null);
    assert.equal(s.pick(e,'vertex'),null);
    const nearVertex=s.event(V(5,4,3),3,-4),nearEdge=s.event(V(5,-1,3),5,0);
    assert.equal(s.hit(nearVertex),null);assert.equal(s.hit(nearEdge),null);
    const v=s.pick(nearVertex),p=s.pick(nearEdge);
    assert.equal(v.kind,'vertex');near(v.point.distanceTo(V(5,4,3)),0);
    assert.equal(p.kind,'edge');near(p.point.distanceTo(V(5,-1,3)),0);
  }
  const panel=new T.PlaneGeometry(4,4).toNonIndexed().getAttribute('position').array;
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute([...panel,...panel.map((n,i)=>n+(i%3?0:10))],3));
  const s=stage([g]);
  assert.equal(s.snap.face(s.hit(s.event(V()))).patch.faces.length,2);
  const divided=stage([new T.BoxGeometry(16,8,6,8,1,1)]);
  const middle=divided.event(V(0,4,3));
  assert.equal(divided.pick(middle,'vertex'),null);
  assert.equal(divided.pick(middle,'edge').kind,'edge');
});

test('Tilted perspective edges interpolate in 3D, clipping and foreground parts block hidden snapping',()=>{
  const g=new T.BoxGeometry(10,8,6);
  const m=new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide}));
  m.rotation.y=.5;
  const s=stage([m],{ortho:false,distance:25});
  const p=V(1,4,3).applyMatrix4(m.matrixWorld);
  const pick=s.pick(s.event(p),'edge');near(pick.point.distanceTo(p),0);
  const pair=stage([new T.BoxGeometry(10,8,6),new T.BoxGeometry(18,18,1).translate(0,0,5)]);
  const e=pair.event(V(5,4,3));
  assert.equal(pair.pick(e,'vertex'),null);
  pair.parts[1].faded=true;
  near(pair.pick(e,'vertex').point.distanceTo(V(5,4,3)),0);
  pair.options.setPlane(new T.Plane(V(0,0,-1),0));
  near(pair.pick(e,'vertex').point.distanceTo(V(5,4,-3)),0);
  pair.parts[0].mesh.visible=false;
  assert.equal(pair.pick(e,'vertex'),null);
});

test('Bore center on empty space and near-edge round picks resolve to the front, not a back rim or a polygon',()=>{
  const g=holes();
  const data=local(g);
  assert.equal(worldLoops(data,new T.Matrix4()).rings.length,4);
  assert.equal(worldLoops(data,new T.Matrix4().makeScale(-3,2,1)).rings.length,0);
  for(const ortho of [true,false]){
    const s=stage([g],{ortho});
    const center=V(-7,0,6),e=s.event(center);
    assert.equal(s.hit(e),null);
    const p=s.pick(e);
    assert.equal(p.kind,'center');near(p.point.distanceTo(center),0);
    const onEdge=s.event(V(-4,0,6),-3,0);
    near(s.pick(onEdge,'center').point.distanceTo(center),0);
    assert.equal(s.pick(onEdge,'auto').kind,'edge');
    assert.equal(s.pick(s.event(V(0,7,6)),'center'),null);
    s.parts[0].mesh.position.x=20;s.parts[0].mesh.updateMatrixWorld();
    s.parts[0].current.translate(V(20,0,0));
    const moved=s.pick(s.event(V(13,0,6)),'center');
    near(moved.point.x,13);
  }
  const square=new T.CylinderGeometry(5,5,20,4);
  assert.equal(worldLoops(local(square),new T.Matrix4()).rings.length,0);
  const blocked=stage([holes(),new T.BoxGeometry(10,10,1).translate(-7,0,10)]);
  assert.equal(blocked.pick(blocked.event(V(-7,0,6)),'center'),null);
});

test('Sheet, section contours and empty hole centers agree; quick lookup has a bounded fallback',async()=>{
  const s=stage([holes()]);
  const plane=new T.Plane(V(0,0,-1),3);
  s.options.setPlane(plane);
  const contour=await sectionMeshes(s.parts,plane);
  const data=sheetData(contour),world=V(7,0,3),p=data.toSheet(world,s.parts[0]);
  const center=nearestSheetPoint(data,p.x,p.y,.1,null,'centers');
  assert.ok(center.isCenter);near(data.toWorld(center).distanceTo(world),0);
  const e=s.event(world);
  const sample=s.snap.pick(s.hit(e),e,plane,'curve',contour,true,true);
  assert.ok(sample.ring);near(sample.point.distanceTo(world),0);
  const over=new T.BufferGeometry();
  over.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));
  over.setIndex(new T.BufferAttribute(new Uint16Array(400001*3),1));
  assert.equal(local(over),null);
});

test('Bundled STEP H01 and H02, real through bores, nested rims, oblique occlusion and 64 mm spacing',async()=>{
  const occt=await require('../vendor/occt/occt-import-js.js')();
  const result=occt.ReadStepFile(fs.readFileSync(new URL('../assets/drive.step',import.meta.url)),{
    linearUnit:'millimeter',linearDeflectionType:'bounding_box_ratio',linearDeflection:.001,angularDeflection:.5});
  assert.ok(result.success);
  const root=createStepScene({root:result.root,meshes:result.meshes.map(m=>({name:m.name,
    positions:Float32Array.from(m.attributes.position.array),indices:Uint32Array.from(m.index.array)}))});
  const samples=[];
  root.traverse(o=>{if(o.isMesh)samples.push(o);});
  const g=prefix=>samples.find(m=>m.name.startsWith(prefix)).geometry;
  for(const ortho of [true,false]){
    const s=stage([g('H01')],{ortho,half:50,distance:165});
    const e=s.event(V(-32,32,40));
    if(ortho)assert.equal(s.hit(e),null);
    else assert.ok(s.hit(e).point.z<40);
    const a=await next(()=>s.pick(e,'center')),b=s.pick(s.event(V(32,32,40)),'center');
    near(a.point.distanceTo(b.point),64);near(a.point.z,40);near(b.point.z,40);
    near(a.ring.radius,2.65);
    if(!ortho)assert.equal(s.pick(s.event(V(-32,32,-40)),'center'),null);
  }
  const flange=stage([g('H02')],{half:50,distance:165});
  const front=await next(()=>flange.pick(flange.event(V(-32,32,55)),'curve'));
  near(front.ring.radius,5.7);near(front.point.z,55);
  const inner=flange.pick(flange.event(V(-29,32,50.1)),'curve');
  near(inner.ring.radius,3);near(inner.point.z,50.1);
});

const jsdom={skip:!process.env.INSPECT_JSDOM};
function panel(models){
  const {JSDOM}=require(process.env.INSPECT_JSDOM);
  const {window}=new JSDOM('<body><div id="o"></div><div id="m"></div><div id="s"></div></body>');
  Object.assign(globalThis,{document:window.document,Option:window.Option});
  const s=stage(models);
  const find=sel=>document.querySelector(sel);
  const ai=createInspect({...s.options,overlay:find('#o'),measureEl:find('#m'),sectionEl:find('#s')});
  ai.reset();ai.setTool('measure');
  const point=(event,method='click')=>{ai[method](s.hit(event),event);ai.update();};
  const set=(key,v)=>{
    const field=find('[data-number="'+key+'"]');field.value=String(v);
    field.dispatchEvent(new window.Event('change'));
  };
  return {...s,ai,find,point,set};
}

test('Plane hover, constrained vertices, Alt override, point-plane projection and exact cleanup on both delete paths',jsdom,()=>{
  const {ai,scene,point,event,find,parts}=panel([new T.BoxGeometry(10,8,6)]);
  const glow=()=>scene.children.find(c=>c.userData.inspectHover);
  const preview=()=>find('.iq-preview').textContent;
  const top=event(V(1,0,3)),corner=event(V(5,4,3),4,-4),edge=event(V(5,1,3),3,0);
  point(top,'hover');assert.match(preview(),/面上点/);assert.equal(glow().geometry.attributes.position.count,6);
  assert.equal(ai.svg().childElementCount,0);
  point(edge,'hover');assert.match(preview(),/线段/);assert.equal(glow(),undefined);
  point(corner,'hover');assert.match(preview(),/顶点/);
  point(corner);point(event(V(-5,4,3),-4,-4));
  assert.match(ai.report().rows[0][1],/^10 mm/);
  ai.setMode('coordinate');
  find('[data-snap="vertex"]').click();point(top);assert.equal(ai.saveState().records.length,1);
  point({...top,altKey:true});assert.equal(ai.saveState().records.length,2);
  find('[data-snap="face"]').click();point(event(V(4.9,0,3)));
  near(ai.saveState().records[2].points[0][0],4.9);
  ai.setMode('pointPlane');point(event(V(0,0,3)));
  parts[0].mesh.rotation.y=Math.PI;parts[0].mesh.updateMatrixWorld();
  ai.setMode('pointPlane');
  const hitObj=parts[0].mesh;
  const face={a:0,b:1,c:2,normal:V(0,0,1)};
  ai.click({object:hitObj,point:V(0,0,-3),face},{...top,altKey:true});
  point(top,'hover');assert.match(preview(),/平面区域/);
  point(top);assert.match(ai.report().rows.at(-1)[1],/^6 mm/);
  const previous=ai.saveState();assert.equal(previous.records.length,4);
  find('[data-delete-record="2"]').click();assert.doesNotMatch(ai.svg().textContent,/M2/);
  assert.equal(find('[data-delete-measure="2"]'),null);
  find('[data-delete-measure="1"]').click();assert.doesNotMatch(ai.svg().textContent,/M1/);
  assert.deepEqual(ai.saveState().records.map(r=>r.id),[3,4]);
  assert.equal(ai.svg().querySelector('button'),null);
  point(top,'hover');find('[data-mi="clear"]').click();
  assert.equal(ai.svg().innerHTML,'');assert.equal(find('.iq-preview').innerHTML,'');
  assert.equal(find('[data-delete-measure]'),null);assert.equal(glow(),undefined);
  assert.equal(ai.report().rows.length,0);assert.equal(ai.saveState().records.length,0);
  assert.equal(scene.children.length,1);
});

test('Center filter, hollow 3D queries, cancellable drafts and restore do not leave stale labels',jsdom,async()=>{
  const {ai,event,find,point}=panel([holes()]);
  const a=event(V(-7,0,6)),b=event(V(7,0,6)),rim=event(V(-4,0,6));
  find('[data-snap="center"]').click();
  point(rim,'hover');assert.match(find('.iq-preview').textContent,/圆心 Ø 6/);
  point(rim);point(b);assert.match(ai.report().rows.at(-1)[1],/^14 mm/);
  ai.setMode('centers');point(a);point(b);
  assert.match(ai.report().rows.at(-1)[1],/^圆心距 14 mm/);
  ai.setMode('diameter');point(a);assert.match(ai.report().rows.at(-1)[1],/^Ø 6 mm/);
  const state=ai.saveState();
  ai.clearMeasurements();ai.restoreState(state);ai.update();
  assert.equal(ai.saveState().records.length,3);
  point(event(V(1,8,6)));ai.clearMeasurements();
  await pause(30);ai.update();assert.equal(ai.report().rows.length,0);
  assert.equal(find('#o').textContent,'');
});

test('Reset affects only the current section, keeps names, IDs, off state and clears all angles',jsdom,async()=>{
  const {ai,find,set}=panel([new T.BoxGeometry(10,8,6).translate(20,30,-5)]);
  ai.setTool('section');ai.setAxis('z');set('offset',2);
  const first=ai.planeState().definitions[0];
  find('[data-sec="add"]').click();
  const id=ai.planeState().definitions[1].id;
  set('azimuth',67);set('elevation',-21);set('offset',1);
  find('[data-sec="flip"]').click();
  find('[data-sec="reset"]').click();
  const state=ai.planeState();
  assert.equal(state.enabled,true);assert.equal(state.current,1);
  assert.deepEqual(state.definitions[0],first);
  assert.deepEqual(state.definitions[1],{id,name:'截面 B',n:[1,0,0],anchor:[20,30,-5],az:0,el:0,flip:false});
  for(const key of ['azimuth','elevation','offset'])near(+find('[data-number="'+key+'"]').value,0);
  assert.ok(await next(()=>find('[data-sec="stats"]').textContent.includes('48 mm²')));
  ai.clearMeasurements();assert.deepEqual(ai.planeState(),state);
  ai.clearSection();ai.resetCurrentSection();assert.equal(ai.planeState().enabled,false);
});

test('A visible cut cap can be a reference plane. Alt samples the real mesh instead. Reset closes a pending pick',jsdom,async()=>{
  const {ai,point,event,find}=panel([new T.BoxGeometry(10,8,6)]);
  ai.setAxis('z');
  assert.ok(await next(()=>!find('[data-sec="sheet"]').disabled));
  ai.setMode('pointPlane');
  const q=event(V());
  point({...q,altKey:true});
  point(q,'hover');assert.match(find('.iq-preview').textContent,/剖切平面/);
  point(q);
  assert.match(ai.report().rows.at(-1)[1],/^3 mm/);
  ai.setTool('section');
  find('[data-sec="three"]').click();
  point(event(V(5,4,3),1,-2));
  assert.match(find('[data-sec="hint"]').textContent,/1\/3/);
  ai.resetCurrentSection();ai.update();
  assert.equal(ai.wantsHit(),false);
  assert.equal(find('.iq-preview').textContent,'');
  assert.equal(ai.saveState().records.length,1);
});

test('A procedural hollow profile supports placed center queries after a cancelled lookup',jsdom,async()=>{
  const outline=new T.Shape(),bore=new T.Path();
  outline.absarc(0,0,28,0,Math.PI*2,false);
  bore.absarc(0,0,16,0,Math.PI*2,true);
  outline.holes.push(bore);
  const g=new T.ExtrudeGeometry(outline,{depth:24,bevelEnabled:false,curveSegments:48}).rotateX(-Math.PI/2);
  const mesh=new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide}));
  mesh.position.set(15,30,-60);
  const {ai,camera,parts,event,point}=panel([mesh]);
  const center=parts[0].current.getCenter(V());
  camera.position.copy(center).add(V(0,650,0));camera.up.set(1,0,0);camera.lookAt(center);
  camera.zoom=.4;camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
  const e=event(center);
  ai.setMode('diameter');point(e);ai.clearMeasurements();
  await pause(80);ai.update();assert.equal(ai.saveState().records.length,0);
  ai.setMode('coordinate');point(e);
  const record=await next(()=>ai.saveState().records.at(-1));
  assert.ok(record);
  near(record.points[0][0],15,.001);near(record.points[0][1],54,.001);near(record.points[0][2],-60,.001);
  ai.setMode('diameter');point(e);
  assert.match(ai.report().rows.at(-1)[1],/^Ø 32 mm/);
  ai.reset();
});

test('Exact seam intersection retries without editing vertex normals, indices or placement',()=>{
  const g=holes(),s=stage([g]);
  const normals=g.attributes.normal,index=g.index,matrix=s.parts[0].matrix;
  const mesh=s.parts[0].mesh;
  const h=s.hit(s.event(V(-4,0,6)));
  assert.ok(h?.face);assert.equal(h.object,mesh);
  assert.equal(g.attributes.normal,normals);assert.equal(g.index,index);assert.ok(matrix.equals(mesh.matrixWorld));
});

test('2D individual and scoped clears synchronize 3D labels without removing unrelated dimensions',jsdom,async()=>{
  const {ai,event,point,find}=panel([holes()]);
  const noop=()=>{};
  const window=document.defaultView;
  Object.assign(globalThis,{window,Path2D:class {moveTo(){}lineTo(){}closePath(){}},
    ResizeObserver:class{observe(){}disconnect(){}},requestAnimationFrame:()=>1,cancelAnimationFrame:noop});
  window.HTMLCanvasElement.prototype.setPointerCapture=noop;
  window.HTMLCanvasElement.prototype.getContext=()=>new Proxy({},{get:()=>noop});
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new window.Event('close'));};
  Object.defineProperties(window.HTMLElement.prototype,{clientWidth:{get(){return 800;}},clientHeight:{get(){return 400;}}});
  ai.setMode('coordinate');point(event(V(0,8,6)));
  ai.setTool('section');ai.setAxis('z');
  assert.ok(await next(()=>!find('[data-sec="sheet"]').disabled));
  find('[data-sec="sheet"]').click();
  const sheet=key=>find('[data-sheet="'+key+'"]');
  function bore(x){
    for(const type of ['pointermove','pointerdown','pointerup']){
      find('dialog canvas').dispatchEvent(new window.MouseEvent(type,{button:0,clientX:400+16*x,clientY:200}));
    }
  }
  find('[data-dir="diameter"]').click();bore(-7);bore(7);
  find('[data-dir="centers"]').click();bore(-7);bore(7);
  assert.equal(ai.saveState().records.length,4);
  assert.match(sheet('result').textContent,/圆心距 14 mm/);
  sheet('record').value='2';sheet('delete').click();
  assert.deepEqual(ai.saveState().records.map(r=>r.id),[1,3,4]);assert.doesNotMatch(ai.svg().textContent,/M2/);
  sheet('clear').click();
  assert.deepEqual(ai.saveState().records.map(r=>r.id),[1]);
  assert.equal(sheet('actions').hidden,true);assert.doesNotMatch(ai.svg().textContent,/M[234]/);
  sheet('close').click();ai.reset();
});
