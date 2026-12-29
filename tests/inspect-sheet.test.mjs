import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import * as T from '../vendor/three/build/three.module.js';
import {sectionMeshes} from '../inspect-geometry.js';
import {sheetData,sheetSubset,nearestSheetPoint,sheetMarks,sheetSvg} from '../inspect-sheet.js';
import {contourIndex,wallAt,scanThin,radiusAt,ringAt,profileIssue,meterMass} from '../inspect-contours.js';
import {checkProfile} from '../inspect-profile.js';
import {measureMesh} from '../procurement-geometry.js';
import {createInspect} from '../inspect.js';

const V=(...xyz)=>new T.Vector3(...xyz);
const near=(a,b,epsilon=1e-6)=>assert.ok(Math.abs(a-b)<epsilon,`${a} differs from ${b}`);
const point=(d,x,y,r=.1)=>nearestSheetPoint(d,x,y,r);
function make(g,id=0) {
  const mesh=new T.Mesh(g);mesh.updateMatrixWorld(true);
  return {id,mesh,name:'Fixture '+id,matrix:mesh.matrixWorld.clone()};
}
const extrude=(s,curveSegments=24)=>new T.ExtrudeGeometry(s,{depth:40,steps:1,bevelEnabled:false,curveSegments}).translate(0,0,-20);
const rect=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]].map(([a,b])=>new T.Vector2(a,b));
async function cut(parts,n=V(0,0,1),p=V()) {
  return sheetData(await sectionMeshes(Array.isArray(parts)?parts:[parts],new T.Plane().setFromNormalAndCoplanarPoint(n.clone().normalize(),p)));
}
function twoBores() {
  const shape=new T.Shape(rect(-20,-10,40,20));
  for(const x of [-10,10]) {
    const bore=new T.Path();bore.absarc(x,0,3,0,Math.PI*2,true);shape.holes.push(bore);
  }
  return make(extrude(shape));
}

test('Sheet walls follow material, not the air gap in a U-channel or nearby parts',async()=>{
  const u=new T.Shape([[0,0],[4,0],[4,16],[4.1,16],[4.1,0],[8.1,0],[8.1,20],[0,20]].map(p=>new T.Vector2(...p)));
  const channel=make(extrude(u));
  for(const n of [V(0,0,1),V(0,0,-1)]) {
    const d=await cut(channel,n);
    const m=wallAt(d,point(d,4,10,.04));
    near(m.a.x,4);near(m.b.x,0);near(m.distance,4);
    assert.equal(wallAt(d,point(d,4.05,n.z>0?4:16)),null);
    const result=await scanThin(d);
    near(result.candidates[0].distance,4);
    assert.ok(result.candidates.every(c=>c.distance>=3.99));
    assert.equal(await scanThin(d,{cancelled:()=>true}),null);
  }
  const a=make(new T.BoxGeometry(20,3,10)),b=make(new T.BoxGeometry(20,3,10).translate(0,3.02,0),1);
  const d=await cut([a,b]);
  assert.match((await scanThin(d)).error,/选择/);assert.match(profileIssue(d),/筛选/);
  const single=sheetSubset(d,'0');
  near(wallAt(single,point(single,10,3.02)).distance,3);
  assert.equal((await checkProfile(single)).part,a);
});

test('Nested contours subtract voids. A concentric tube wall is distinct from a round bar',async()=>{
  const shape=new T.Shape();shape.absarc(0,0,10,0,Math.PI*2,false);
  const solid=await cut(make(extrude(shape)));
  assert.equal((await scanThin(solid)).candidates.length,0);
  const hole=new T.Path();hole.absarc(0,0,9,0,Math.PI*2,true);shape.holes.push(hole);
  const d=await cut(make(extrude(shape)));
  for(const [x,y] of [[0,10],[10,1],[10,20],[19,10]]) {
    const p=point(d,x,y);
    near(wallAt(d,p).distance,1);
    near(radiusAt(d,p).radius,y===1||x===19?9:10,.00001);
  }
  const m=(await scanThin(d)).candidates[0];
  near(m.distance,Math.cos(Math.PI/48),.00001);
  near(m.gap,1,.00001);assert.equal(m.rings.length,6);
  const r=await checkProfile(d);
  near(r.area,24*(100-81)*Math.sin(Math.PI/24),.00002);
  near(meterMass(r.area,2.7),r.area*.0027);
  for(const rho of [-1,0,undefined,NaN,101,Infinity])assert.equal(meterMass(r.area,rho),null);
});

test('Pointed and chamfered tips are not classified as thin opposing walls',async()=>{
  const shape=new T.Shape([[0,0],[30,0],[30.1,.1],[30.1,2.9],[30,3],[0,3]].map(p=>new T.Vector2(...p)));
  const d=await cut(make(extrude(shape)));
  near((await scanThin(d)).candidates[0].distance,3);
  const chamfer=point(d,30.05,.05);
  assert.equal(wallAt(d,chamfer),null);assert.equal(radiusAt(d,chamfer),null);
  assert.equal(wallAt(d,point(d,0,0)),null);
  const wedge=new T.Shape([[0,0],[15,0],[30,3],[0,3]].map(p=>new T.Vector2(...p)));
  const t=await cut(make(extrude(wedge)));
  assert.ok((await scanThin(t)).candidates.every(c=>c.distance>2.99));
});

test('Arc fitting recognizes the full fillet but rejects flats, sparse corners and oblique ellipses',async()=>{
  const fillet=new T.Shape();fillet.moveTo(0,0);fillet.lineTo(17,0);
  fillet.absarc(17,3,3,-Math.PI/2,0,false);fillet.lineTo(20,6);fillet.lineTo(0,6);fillet.closePath();
  const d=await cut(make(extrude(fillet,6)));
  const p=point(d,19.12,5.12),r=radiusAt(d,p);
  near(r.radius,3,.00001);near(r.a.x,17,.00001);near(r.a.y,3,.00001);near(r.angle,90,.001);
  assert.equal(ringAt(d,p),null);assert.equal(radiusAt(d,point(d,5,6)),null);
  const sparse=await cut(make(extrude(fillet,2)));
  assert.equal(radiusAt(sparse,point(sparse,19.12,5.12)),null);
  for(const ratio of [1.005,1.2,2,5]) {
    const shape=new T.Shape();shape.absellipse(0,0,10,10/ratio,0,Math.PI*2);
    const ell=await cut(make(extrude(shape)));
    for(const e of contourIndex(ell).edges) {
      const pointOnEdge=point(ell,e.x+e.dx*e.len*.5,e.y+e.dy*e.len*.5);
      assert.equal(radiusAt(ell,pointOnEdge),null);
      assert.equal(ringAt(ell,pointOnEdge),null);
    }
  }
});

test('Matching a clicked bore never falls through to a nearby circle',async()=>{
  const part=twoBores(),d=await cut(part);
  const a=ringAt(d,point(d,7,10)),b=ringAt(d,point(d,33,10));
  near(a.circle.radius,3);near(b.circle.radius,3);
  near(a.circle.center.distanceTo(b.circle.center),20);
  assert.equal(ringAt(d,point(d,10,0)),null);
  const rec={id:7,refs:[{mesh:part.mesh}],shift:V(),sheet:{kind:'centers',normal:[0,0,1],id:3},
    points:[...a.circle.samples,...b.circle.samples]};
  const marks=sheetMarks(d,[rec],3);
  assert.equal(marks.length,1);assert.equal(marks[0].text,'圆心距 20 mm');
  assert.match(sheetSvg(d,'test',marks),/圆心距 20 mm/);
  assert.equal(sheetMarks(d,[rec],4).length,0);
  assert.equal(sheetMarks(await cut(part,V(0,0,1),V(0,0,1)),[rec],3).length,0);
  assert.equal(sheetMarks(await cut(part,V(1,0,0)),[rec],3).length,0);
});

test('Profile checks reject open meshes, oblique cuts, exploded views, disjoint islands and overlapping outlines',async()=>{
  const p=make(new T.BoxGeometry(20,3,40)),d=await cut(p);
  const result=await checkProfile(d);
  near(result.area,60);near(meterMass(result.area,2.7),.162);assert.equal(result.part,p);
  assert.deepEqual(result.normal,[0,0,1]);
  assert.match((await checkProfile(d,true)).error,/爆炸/);
  assert.match((await checkProfile(await cut(p,V(.25,0,1)))).error,/斜截面/);
  const abort=new AbortController();abort.abort();assert.equal(await checkProfile(d,false,abort.signal),null);
  const openTube=make(new T.CylinderGeometry(5,5,20,36,1,true).rotateX(Math.PI/2));
  const openSlice=await cut(openTube);
  assert.ok(openSlice.area>0);assert.match((await checkProfile(openSlice)).error,/开口/);
  const unclosed=await cut(make(new T.PlaneGeometry(8,8).rotateX(Math.PI/2)));
  assert.match((await scanThin(unclosed)).error,/闭环/);
  function pair(dx) {
    const a=new T.BoxGeometry(10,10,30).toNonIndexed().getAttribute('position').array;
    const b=new T.BoxGeometry(10,10,30).toNonIndexed().translate(dx,2,0).getAttribute('position').array;
    return make(new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute([...a,...b],3)));
  }
  assert.match(profileIssue(await cut(pair(12))),/独立材料/);
  const crossing=await cut(pair(6));assert.match(profileIssue(crossing),/自交/);
  assert.match((await scanThin(crossing)).error,/自交/);
});

test('Large offsets, mirrored scale and a rotating plane retain submillimetre dimensions',async()=>{
  const part=make(new T.BoxGeometry(10,.125,40));
  part.mesh.position.set(1e7,2e7,3e7);part.mesh.rotation.set(.31,.17,.1);part.mesh.scale.set(-1.5,2,1);
  part.mesh.updateMatrixWorld(true);part.matrix.copy(part.mesh.matrixWorld);
  const n=V(0,0,1).transformDirection(part.matrix);
  const d=await cut(part,n,part.mesh.position);
  const r=await checkProfile(d);
  near(r.area,3.75,.00001);
  const w=(await scanThin(d)).candidates[0];
  near(w.distance,.25,.000001);
  near(d.toWorld(w.a).distanceTo(d.toWorld(w.b)),.25,.000001);
});

test('Large profile checks transfer a copy of just one mesh and cancel pending work',async()=>{
  const d=await cut(make(new T.BoxGeometry(20,3,40,40,40,40)));
  const g=d.paths[0].part.mesh.geometry,positions=g.getAttribute('position').array;
  const prior=globalThis.Worker;
  let stopped=0,sent=0,copied=0;
  try {
    globalThis.Worker=class {
      terminate(){stopped++;}
      postMessage(message,transfer) {
        const {task,items}=structuredClone(message,{transfer});
        sent++;copied=items[0].p.length;
        assert.equal(task,'measure');assert.equal(items.length,1);
        if(sent===1)queueMicrotask(()=>this.onmessage({data:{results:items.map(measureMesh)}}));
      }
    };
    const profile=await checkProfile(d);near(profile.area,60);
    assert.equal(copied,positions.length);assert.ok(copied>0);assert.equal(stopped,1);
    const controller=new AbortController();
    const pending=checkProfile(d,false,controller.signal);
    controller.abort();assert.equal(await pending,null);
    assert.equal(sent,2);assert.equal(stopped,2);assert.ok(g.index.array.length>45000);
  } finally {
    if(prior===undefined)delete globalThis.Worker;else globalThis.Worker=prior;
  }
});

test('Sheet controls keep 3D session marks, undo and gate the profile hand-off',{skip:!process.env.INSPECT_JSDOM},async()=>{
  const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
  const {window}=new JSDOM('<body><div id="o"></div><div id="m"></div><div id="s"></div></body>');
  const {document}=window,find=selector=>document.querySelector(selector);
  const noop=()=>{},frameQueue=new Map();
  let seq=0;
  Object.assign(globalThis,{window,document,Option:window.Option,Path2D:class {moveTo(){}lineTo(){}closePath(){}},
    ResizeObserver:class{observe(){}disconnect(){}},requestAnimationFrame:fn=>{frameQueue.set(++seq,fn);return seq;},
    cancelAnimationFrame:id=>frameQueue.delete(id)});
  const paint=()=>{for(const [id,fn] of frameQueue){frameQueue.delete(id);fn();}};
  window.HTMLCanvasElement.prototype.setPointerCapture=noop;
  window.HTMLCanvasElement.prototype.getContext=()=>new Proxy({measureText:s=>({width:s.length*8})},{get:(t,p)=>t[p]||noop});
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new window.Event('close'));};
  Object.defineProperties(window.HTMLElement.prototype,{
    clientWidth:{get(){return 800;}},clientHeight:{get(){return 400;}}
  });
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(45,2,.01,500);
  camera.position.set(0,0,100);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
  const canvas={clientWidth:800,clientHeight:400,getBoundingClientRect:()=>({left:0,top:0,width:800,height:400})};
  const part=twoBores();scene.add(part.mesh);scene.updateMatrixWorld(true);
  let payload=null,open=null;
  const inspect=createInspect({scene,camera,canvas,overlay:find('#o'),measureEl:find('#m'),sectionEl:find('#s'),
    getParts:()=>[part],getSelected:()=>[],setPlane:noop,lookAlong:noop,
    onProfileSection:p=>{payload=p;open=!!find('dialog[open]');}});
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const openSheet=async()=>{
    for(let i=0;i<60&&find('[data-sec="sheet"]').disabled;i++)await pause(10);
    assert.ok(!find('[data-sec="sheet"]').disabled);
    find('[data-sec="sheet"]').click();paint();assert.ok(find('dialog[open]'));
  };
  const btn=(key,value)=>find('[data-'+key+'="'+value+'"]');
  const mode=key=>btn('dir',key).click();
  const pick=(x,y)=>{
    for(const evt of ['pointermove','pointerdown','pointerup'])
      find('dialog canvas').dispatchEvent(new window.MouseEvent(evt,{button:0,clientX:400+16*x,clientY:200-16*y}));
    paint();
  };
  inspect.reset();inspect.setTool('section');inspect.setAxis('z');await openSheet();
  mode('wall');pick(0,10);assert.match(btn('sheet','result').textContent,/壁厚 20 mm/);
  mode('diameter');pick(-13,0);assert.match(btn('sheet','result').textContent,/Ø 6 mm/);
  mode('radius');pick(13,0);assert.match(btn('sheet','result').textContent,/R 3 mm/);
  mode('centers');pick(-13,0);pick(-7,0);assert.match(btn('sheet','tip').textContent,/另/);
  pick(13,0);assert.match(btn('sheet','result').textContent,/圆心距 20 mm/);
  btn('analysis','thin').click();await pause(10);paint();
  assert.ok(btn('sheet','spots').children.length>0);
  const before=inspect.saveState();assert.equal(before.records.length,4);
  btn('sheet','spots').firstChild.click();btn('sheet','keep').click();paint();
  const save=JSON.parse(JSON.stringify(inspect.saveState()));
  assert.equal(save.records.at(-1).sheet.kind,'thin');
  assert.equal(save.records.length,5);assert.ok(btn('sheet','keep').disabled);
  btn('sheet','close').click();
  inspect.reset();inspect.restoreState(save);inspect.update();await openSheet();
  assert.equal(inspect.saveState().records.length,5);
  assert.match(btn('sheet','result').textContent,/薄处候选/);
  assert.match(inspect.svg().outerHTML,/圆心距 20 mm/);
  btn('sheet','undo').click();assert.match(btn('sheet','result').textContent,/圆心距 20 mm/);
  const rows=inspect.report().rows.filter(([k])=>k.startsWith('M'));
  assert.match(rows[0][0],/截面壁厚/);assert.match(rows[2][0],/弧半径/);
  for(const patch of [{kind:'__proto__'},{id:-1},{normal:[0,.1,0]},{kind:'centers'}]) {
    const wrong=structuredClone(save);Object.assign(wrong.records[0].sheet,patch);
    assert.throws(()=>inspect.restoreState(wrong));
  }
  btn('analysis','profile').click();await pause(10);paint();
  assert.equal(btn('ip','form').hidden,false);
  const rho=btn('ip','density'),apply=btn('ip','transfer');
  assert.ok(apply.disabled);rho.value='2.7';rho.dispatchEvent(new window.Event('input'));
  assert.ok(apply.disabled);btn('ip','check').click();assert.ok(!apply.disabled);
  assert.match(btn('ip','mass').textContent,/kg\/m/);
  rho.value='0';rho.dispatchEvent(new window.Event('input'));assert.ok(apply.disabled);
  const mat=btn('ip','material');mat.value='al';mat.dispatchEvent(new window.Event('change'));
  assert.equal(rho.value,'2.7');apply.click();assert.equal(open,false);assert.equal(payload.part,part);
  assert.equal(payload.density,2.7);assert.deepEqual(payload.normal,[0,0,1]);assert.equal(payload.name,'截面 A');
  near(payload.area,(await cut(part)).area);
  const tube=new T.Shape(),bore=new T.Path();
  tube.absarc(0,0,10,0,Math.PI*2,false);bore.absarc(0,0,9,0,Math.PI*2,true);
  tube.holes.push(bore);part.mesh.geometry=extrude(tube);
  inspect.reset();inspect.setAxis('z');await openSheet();
  btn('analysis','thin').click();await pause(10);paint();
  assert.match(btn('sheet','roundGap').textContent,/净距约 1 mm/);
  btn('sheet','keep').click();btn('sheet','close').click();
  const record=inspect.saveState();
  assert.equal(record.records[0].sheet.rings.length,6);
  inspect.reset();inspect.restoreState(record);
  assert.match(inspect.report().rows.at(-1)[1],/净距约 1 mm/);
  record.records[0].sheet.rings[0][2]=10;
  assert.throws(()=>inspect.restoreState(record));
  assert.equal(inspect.saveState().records[0].sheet.rings[0][2],0);
  inspect.reset();window.close();
});
