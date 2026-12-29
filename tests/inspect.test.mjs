import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import * as T from '../vendor/three/build/three.module.js';
import {sectionMeshes,circumcircle,planeGap,pointAngle,wallThickness,faceNormal,detectCircularEdge} from '../inspect-geometry.js';
import {sheetData,sheetSvg,nearestSheetPoint,sheetSubset} from '../inspect-sheet.js';
import {ringAt,radiusAt,scanThin,meterMass} from '../inspect-contours.js';
import {checkProfile} from '../inspect-profile.js';
import {createInspect} from '../inspect.js';
import {createStepScene} from '../model-import.js';
const require = createRequire(import.meta.url);
const V=(...a)=>new T.Vector3(...a);
const P=(x,y,z,d=0)=>new T.Plane(V(x,y,z).normalize(),d);
const mesh=(g=new T.BoxGeometry(10,8,6))=>new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide}));
const near=(a,b,tol=1e-6)=>assert.ok(Math.abs(a-b)<=tol,`${a} != ${b}±${tol}`);
const cut=(m,p)=>sectionMeshes([{mesh:m}],p);
function fillArea(fill) {
  let total=0;
  for(let i=0;i<fill.length;i+=9){
    const a=V().fromArray(fill,i),b=V().fromArray(fill,i+3),c=V().fromArray(fill,i+6);
    total+=V().crossVectors(b.sub(a),c.sub(a)).length()/2;
  }
  return total;
}
test('Axis cuts, exact coplanar boundary, reversed plane and empty slice',async()=>{
  const m=mesh();
  for (const [plane,area,perimeter] of [[P(1,0,0),48,28],[P(-1,0,0),48,28],[P(0,1,0),60,32],[P(0,0,1),80,36],[P(1,0,0,5),48,28],[P(1,0,0,-5),48,28]]) {
    const s=await cut(m,plane);
    assert.equal(s.loops,1);assert.equal(s.openParts,0);
    near(s.area,area);near(s.perimeter,perimeter);near(fillArea(s.fill),area);
  }
  const outside=await cut(m,P(1,0,0,5.1));assert.equal(outside.parts,0);
});
test('Transformed non-indexed mesh and diagonal cuts',async()=>{
  const m=mesh(new T.BoxGeometry(10,8,6).toNonIndexed());
  const slice=await cut(m,P(1,1,0));
  near(slice.area,48*Math.sqrt(2));
  m.position.set(57,-120,10);m.rotation.set(.3,.54,.12);m.scale.set(1.5,2,3);m.updateMatrixWorld(true);
  const plane=new T.Plane().setFromNormalAndCoplanarPoint(V(0,0,1).transformDirection(m.matrixWorld),m.position);
  const r=await cut(m,plane);near(r.area,15*16);near(r.perimeter,62);near(fillArea(r.fill),240,.001);
  for (let i=0;i<r.lines.length;i+=3) near(plane.distanceToPoint(V().fromArray(r.lines,i)),0,.00002);
});
test('Hollow material subtracts holes and supports touching triangulation seams',async()=>{
  const shape=new T.Shape();
  shape.moveTo(-5,-5);shape.lineTo(5,-5);shape.lineTo(5,5);shape.lineTo(-5,5);shape.closePath();
  for(const offset of [-2,2]) {
    const hole=new T.Path();hole.moveTo(offset-1,-1);hole.lineTo(offset-1,1);hole.lineTo(offset+1,1);hole.lineTo(offset+1,-1);hole.closePath();shape.holes.push(hole);
  }
  const m=mesh(new T.ExtrudeGeometry(shape,{depth:10,bevelEnabled:false}));
  for (const z of [0,5,10]) {
    const s=await cut(m,P(0,0,1,-z));
    near(s.area,92);near(s.perimeter,56);near(fillArea(s.fill),92);assert.equal(s.loops,3);
  }
});
test('Open geometry, part visibility, overlap, cancellation and budget guards',async()=>{
  const open=await cut(mesh(new T.PlaneGeometry(12,8)),P(1,0,0));
  assert.equal(open.area,null);assert.equal(open.openParts,1);near(open.perimeter,8);
  const hidden=mesh();hidden.visible=false;
  const parts=[{mesh:mesh()},{mesh:mesh()},{mesh:hidden}];
  const r=await sectionMeshes(parts,P(1,0,0));near(r.area,96);assert.equal(r.parts,2);
  let abort=false;
  const stale=await sectionMeshes(parts,P(1,0,0),{budget:0,yieldControl:async()=>{abort=true},cancelled:()=>abort});
  assert.equal(stale,null);
  const limited=await sectionMeshes(parts,P(1,0,0),{maxSegments:3});
  assert.equal(limited.truncated,true);assert.equal(limited.area,null);
});
test('3D circle, angles, perpendicular projection and opposing wall thickness',()=>{
  const o=V(18,-54,101),u=V(1,2,-3).normalize(),n=V(1,1,1).normalize(),v=V().crossVectors(n,u);
  const r=circumcircle(o.clone().addScaledVector(u,10),o.clone().addScaledVector(v,10),o.clone().addScaledVector(u,-10));
  near(r.radius,10);near(r.center.distanceTo(o),0);
  assert.equal(circumcircle(V(),V(1,2,3),V(2,4,6)),null);
  near(pointAngle(V(1,1,0),V(),V(-1,0,0)),135);
  assert.equal(pointAngle(V(),V(),V(-1,0,0)),null);
  const projection=planeGap(V(4,5,6),V(-2,7,1),V(0,0,2));near(projection.distance,5);near(projection.foot.distanceTo(V(4,5,1)),0);
  const m=mesh();m.rotation.set(.14,.44,.28);m.position.set(12,25,17);m.scale.set(2,1,3);m.updateMatrixWorld(true);
  const origin=V(0,0,45).applyMatrix4(m.matrixWorld),dir=m.position.clone().sub(origin).normalize();
  const hit=new T.Raycaster(origin,dir).intersectObject(m,false)[0];
  near(Math.abs(faceNormal(hit).dot(dir)),1);
  const thickness=wallThickness(hit,origin);near(thickness.distance,18);near(thickness.slope,0,.0001);
  const surf=mesh(new T.PlaneGeometry(10,10));
  const flat=new T.Raycaster(V(0,0,5),V(0,0,-1)).intersectObject(surf)[0];
  assert.equal(wallThickness(flat,V(0,0,5)),null);
});
test('One-click rim, bore-wall and rejected noncircular features', async()=>{
  for(const [top,bottom,accepted] of [[10,10,true],[7,10,false],[9.98,10,false]]) {
    const m=mesh(new T.CylinderGeometry(top,bottom,20,64));m.updateMatrixWorld(true);
    const hit=new T.Raycaster(V(32,2,3),V(-1,0,0)).intersectObject(m)[0];
    const circle=await detectCircularEdge(hit,.5);
    assert.equal(!!circle,accepted);if(accepted)near(circle.radius,10,.00002);
    const topHit=new T.Raycaster(V(top-.1,25,0),V(0,-1,0)).intersectObject(m)[0];
    const rim=await detectCircularEdge(topHit,.5);near(rim.radius,top,.00002);
  }
  const square=mesh(new T.CylinderGeometry(10,10,30,4));
  assert.equal((await cut(square,P(0,1,0))).circles.length,0);
});
test('2D U/V distances, SVG scale, exported labels and coordinate restoration',async()=>{
  const m=mesh();
  const s=await sectionMeshes([{mesh:m,name:'<script>test</script>'}],P(0,0,1));
  const d=sheetData(s),a=nearestSheetPoint(d,.05,2,.1),b=nearestSheetPoint(d,9.98,4,.1,a,'u');
  near(a.x,0);near(a.y,2);near(b.x,10);near(b.y,2);near(d.toWorld(a).distanceTo(d.toWorld(b)),10);
  near(d.toWorld(a).distanceTo(V(-5,2,0)),0);
  const svg=sheetSvg(d,'ABC <bad>',[{a,b,text:'10 mm'}]);
  assert.ok(svg.includes('width="12mm" height="10mm"'));assert.ok(!svg.includes('<script>'));assert.ok(svg.includes('10 mm'));
  const oblique=sheetData(await cut(m,P(1,1,0)));
  const c=nearestSheetPoint(oblique,.05,4,.2),e=nearestSheetPoint(oblique,oblique.width,2,.1,c,'u');
  near(oblique.toWorld(c).distanceTo(oblique.toWorld(e)),8*Math.sqrt(2),1e-5);
});
test('Real-scale focused drawing and separate open vs closed totals',async()=>{
  const m=mesh(),open=mesh(new T.PlaneGeometry(10,10));
  m.position.set(0,250,125);m.updateMatrixWorld();
  const section=await sectionMeshes([{mesh:open,name:'Plate'},{mesh:m,name:'Housing'}],P(1,0,0));
  assert.equal(section.area,null);assert.equal(section.openParts,1);assert.equal(section.closedParts,1);
  near(section.closedArea,48);
  const all=sheetData(section),part=sheetSubset(all,'1'),issues=sheetSubset(all,'open');
  near(part.width,8);near(part.height,6);near(part.area,48);
  assert.equal(issues.paths.length,1);assert.equal(issues.area,null);near(issues.width,10);
  assert.equal(nearestSheetPoint(part,5,128,1),null);
  const a=nearestSheetPoint(part,part.left+.01,part.top+.01,.1);
  near(part.toWorld(a).distanceTo(V(0,246,128)),.01);near(part.toWorld(a).distanceTo(all.toWorld(a)),0);
  const exported=sheetSvg(part,'Solo');
  assert.ok(exported.includes('Housing'));assert.ok(!exported.includes('Plate'));assert.ok(exported.includes('width="8.4mm"'));
});
test('Offline OCCT teaching assembly and synthetic cube sections',async()=>{
  const occt=await require('../vendor/occt/occt-import-js.js')();
  const sample=fs.readFileSync(new URL('../assets/drive.step',import.meta.url));
  const result=occt.ReadStepFile(sample,{linearUnit:'millimeter',linearDeflectionType:'bounding_box_ratio',linearDeflection:.001,angularDeflection:.5});
  assert.ok(result.success);
  const root=createStepScene({root:result.root,meshes:result.meshes.map(m=>({name:m.name,positions:Float32Array.from(m.attributes.position.array),indices:Uint32Array.from(m.index.array)}))});
  root.updateMatrixWorld(true);
  const parts=[];root.traverse(o=>{if(o.isMesh)parts.push({mesh:o,name:o.name})});
  {
    const housing=parts.find(p=>p.name.startsWith('H01')).mesh;
    const rim=new T.Raycaster(V(-29.29,32,50),V(0,0,-1)).intersectObject(housing)[0];
    const wall=new T.Raycaster(V(32,32,35.02),V(1,0,0)).intersectObject(housing)[0];
    const r1=await detectCircularEdge(rim,.5),r2=await detectCircularEdge(wall,.5);
    near(r1.radius,2.65,.001);near(r2.radius,2.65,.001);
    near(r1.center.distanceTo(r2.center),64.193,.001);
    near(Math.hypot(r1.center.x-r2.center.x,r1.center.y-r2.center.y),64,.001);
    const housingPart=parts.find(p=>p.mesh===housing);
    const section=sheetData(await sectionMeshes([housingPart],P(0,0,1)));
    const pick=(x,y)=>{
      const p=section.toSheet(V(x,y,0),housingPart);
      return nearestSheetPoint(section,p.x,p.y,.1);
    };
    const holes=[-32,32].map(x=>ringAt(section,pick(x+2.65,32)).circle);
    near(holes[0].center.distanceTo(holes[1].center),64,.001);
    near(radiusAt(section,pick(-29.35,32)).radius,2.65,.001);
    const profile=await checkProfile(section);
    near(profile.area,2961.93,.01);near(meterMass(profile.area,2.7),7.99721,.0001);
    const thin=await scanThin(section);
    near(thin.candidates[0].distance,2.7,.001);
    const flange=parts.find(p=>p.name.startsWith('H02'));
    const front=sheetData(await sectionMeshes([flange],P(0,0,1,-50.5)));
    const web=(await scanThin(front)).candidates[0];
    near(web.distance,1.3131,.001);near(web.gap,1.3,.00001);
    const shaft=parts.find(p=>p.name.startsWith('R01')).mesh;
    for(const [y,z] of [[0,-20],[2,0],[5,36],[8,65]]) {
      const hit=new T.Raycaster(V(20,y,z),V(-1,0,0)).intersectObject(shaft)[0];
      const rim=await detectCircularEdge(hit,.5);
      near(rim.radius,11,.00001);near(rim.center.distanceTo(V(0,0,z)),0,.00001);
    }
    const keyway=new T.Raycaster(V(0,20,65),V(0,-1,0)).intersectObject(shaft)[0];
    assert.equal(await detectCircularEdge(keyway,.5),null);
  }
  const cube=new T.Mesh(new T.BoxGeometry(300,300,300));
  const sections=[
    [parts,new T.Box3().setFromObject(root).getCenter(V())],
    [[{mesh:cube,name:'cube'}],V()]
  ];
  for(const [items,center] of sections){
    for(const n of [[1,0,0],[0,1,0],[0,0,1],[1,1,1]]){
      const r=await sectionMeshes(items,new T.Plane().setFromNormalAndCoplanarPoint(V(...n).normalize(),center));
      assert.ok(r.area>0);assert.ok(!r.openParts);assert.ok(r.parts>0);
      if(items[0].mesh===cube)near(r.area,n[0]+n[1]+n[2]===3?90000*3*Math.sqrt(3)/4:90000,.1);
    }
  }
});
test('Measure and section UI, persistence, SVG, projection, changes and cancellation',{skip:!process.env.INSPECT_JSDOM},async()=>{
  const {JSDOM}=require(process.env.INSPECT_JSDOM);
  const {window}=new JSDOM('<body><div id="o"></div><div id="m"></div><div id="s"></div></body>');
  const {document}=window;globalThis.document=document;globalThis.Option=window.Option;
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(45,4/3,.01,200);
  camera.position.set(0,0,40);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
  const canvas={clientWidth:800,clientHeight:600,getBoundingClientRect:()=>({left:0,top:0,width:800,height:600})};
  const m=mesh();scene.add(m);scene.updateMatrixWorld(true);
  const parts=[{id:0,name:'A <test>',mesh:m,matrix:m.matrixWorld.clone()}],alerts=[];
  let actualPlane=null,exploded=false;
  const ai=createInspect({scene,camera,canvas,overlay:document.querySelector('#o'),measureEl:document.querySelector('#m'),sectionEl:document.querySelector('#s'),
    getParts:()=>parts,getSelected:()=>parts,setPlane:p=>{actualPlane=p;},render:()=>{},notify:t=>alerts.push(t),onChange:()=>{},lookAlong:()=>{},openTool:t=>ai.setTool(t),isExploded:()=>exploded});
  ai.reset();ai.setTool('measure');
  const ray=new T.Raycaster(V(0,0,40),V(0,0,-1)),hit=ray.intersectObject(m)[0];
  const click=(p,n=V(0,0,1))=>ai.click({...hit,point:p,face:{...hit.face,normal:n}},{altKey:true,clientX:400,clientY:300});
  click(V(0,0,3));click(V(3,4,3));ai.update();
  assert.match(ai.report().rows[0][1],/^5 mm/);assert.match(ai.svg().outerHTML,/5 mm/);
  const svgXml=new window.XMLSerializer().serializeToString(ai.svg());
  const doc=new window.DOMParser().parseFromString(svgXml,'image/svg+xml');
  assert.equal(doc.documentElement.localName,'svg');
  assert.equal(doc.documentElement.getAttribute('viewBox'),'0 0 800 600');
  assert.ok(doc.querySelector('text').textContent.includes('5 mm'));
  assert.equal(document.querySelectorAll('test').length,0);
  ai.setMode('angle');click(V(0,3,3));click(V());click(V(3,0,-3));assert.match(ai.report().rows.at(-1)[1],/^120°/);
  ai.setMode('thickness');click(V(0,0,3));assert.match(ai.report().rows.at(-1)[1],/^6 mm/);
  ai.setMode('parallel');click(V(0,0,3));click(V(0,0,-3));assert.match(ai.report().rows.at(-1)[1],/^6 mm/);
  ai.setMode('diameter');click(V(-3,0,3));click(V(3,0,3));click(V(0,3,3));assert.match(ai.report().rows.at(-1)[1],/^Ø 6 mm/);
  ai.setMode('bbox');click(V());assert.match(ai.report().rows.at(-1)[1],/^10 × 8 × 6 mm/);
  ai.setTool('section');ai.setAxis('z');
  assert.equal(actualPlane.normal.z,-1);const state=ai.planeState();
  document.querySelector('[data-sec="add"]').click();
  document.querySelector('[data-axis="x"]').click();
  assert.equal(ai.planeState().definitions.length,2);assert.equal(actualPlane.normal.x,-1);
  document.querySelector('[data-sec="three"]').click();assert.equal(actualPlane,null);
  click(V(1,0,0));click(V(0,1,0));click(V(0,0,1));near(Math.abs(actualPlane.normal.x),1/Math.sqrt(3));
  document.querySelector('[data-sec="face"]').click();assert.equal(ai.cancel(),true);assert.ok(actualPlane);
  ai.restorePlane(JSON.parse(JSON.stringify(state)));assert.equal(actualPlane.normal.z,-1);
  await new Promise(resolve=>setTimeout(resolve,25));
  assert.match(document.querySelector('[data-sec="stats"]').textContent,/80 mm²/);
  document.querySelector('[data-sec="measure"]').click();
  assert.equal(ai.wantsHit(),true);assert.equal(document.querySelector('[data-mi="sectionOnly"]').checked,true);
  for(const x of [-5,5]) {
    const pos=V(x,0,0).project(camera);
    ai.click(null,{clientX:400+pos.x*400,clientY:300-pos.y*300});
  }
  assert.match(ai.report().rows.at(-1)[1],/^10 mm/);
  const snapshot=JSON.parse(JSON.stringify(ai.saveState()));
  const previousRows=ai.report().rows;
  ai.reset();ai.restoreState(snapshot);
  await new Promise(resolve=>setTimeout(resolve,105));
  assert.deepEqual(ai.report().rows,previousRows);
  assert.equal(ai.saveState().plane.definitions.length,1);
  for(const mutate of [
    s=>s.records[0].refs[0].id=44,s=>s.records[1].points[0][1]=Infinity,
    s=>s.records[2].points[0]=[],s=>s.plane.definitions[0].n=[0,0,0],
    s=>s.plane.current=99,s=>s.records[0].mode='constructor',s=>s.records[1].id=s.records[0].id,
    s=>s.records[5].points[0][0]=8
  ]) {
    const broken=structuredClone(snapshot);mutate(broken);
    assert.throws(()=>ai.restoreState(broken));assert.deepEqual(ai.report().rows,previousRows);
  }
  ai.clearSection();assert.equal(actualPlane,null);
  m.visible=false;ai.onVisibilityChange();ai.update();assert.equal(ai.svg().innerHTML,'');
  m.visible=true;ai.onVisibilityChange();ai.update();assert.ok(ai.svg().innerHTML.includes('10 mm'));
  m.position.set(15,20,0);m.updateMatrixWorld(true);exploded=true;
  ai.onVisibilityChange();ai.setMode('distance');click(V(15,20,3));click(V(18,24,3));
  const motion=JSON.parse(JSON.stringify(ai.saveState()));assert.deepEqual(motion.records.at(-1).refs[0].at,[15,20,0]);
  ai.reset();ai.restoreState(motion);assert.deepEqual(ai.saveState(),motion);
  assert.match(ai.report().rows.at(-1)[1],/爆炸位置/);
  ai.reset();assert.equal(ai.report().rows.length,0);
});
test('Round-to-round spatial spacing, parallel axis spacing, point query and restore',{skip:!process.env.INSPECT_JSDOM},async()=>{
  const {JSDOM}=require(process.env.INSPECT_JSDOM);
  const {window}=new JSDOM('<body><div id="o"></div><div id="m"></div><div id="s"></div></body>');
  const {document}=window;globalThis.document=document;globalThis.Option=window.Option;
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(45,4/3,.01,200);
  camera.position.set(0,0,40);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
  const canvas={clientWidth:800,clientHeight:600,getBoundingClientRect:()=>({left:0,top:0,width:800,height:600})};
  const parts=[-6,6].map((x,id)=>{
    const m=mesh(new T.CylinderGeometry(2,2,4,64));
    m.position.set(x,0,id*5);m.rotation.x=Math.PI/2;scene.add(m);m.updateMatrixWorld(true);
    return {name:'B'+id,id,mesh:m,matrix:m.matrixWorld.clone()};
  });
  const ai=createInspect({scene,camera,canvas,overlay:document.querySelector('#o'),measureEl:document.querySelector('#m'),sectionEl:document.querySelector('#s'),
    getParts:()=>parts,getSelected:()=>parts,setPlane:()=>{},lookAlong:()=>{}});
  ai.reset();ai.setTool('measure');ai.setMode('centers');
  for(const {mesh:m} of parts) {
    const hit=new T.Raycaster(V(m.position.x+1.98,0,40),V(0,0,-1)).intersectObject(m)[0];
    ai.click(hit,{clientX:400,clientY:300,altKey:true});await new Promise(r=>setTimeout(r,25));
  }
  ai.update();
  assert.match(ai.report().rows[0][1],/^圆心距 13 mm/);
  assert.match(ai.report().rows[0][1],/轴线距 12 mm · 轴向差 5 mm/);
  assert.match(ai.svg().outerHTML,/圆心距 13 mm/);
  assert.doesNotMatch(ai.report().rows[0][1],/-0 /);
  ai.setMode('coordinate');
  const hit=new T.Raycaster(V(-6,0,40),V(0,0,-1)).intersectObject(parts[0].mesh)[0];
  ai.click(hit,{altKey:true,clientX:300,clientY:300});ai.update();
  assert.match(ai.report().rows[1][1],/X -6  Y 0  Z 2 mm/);
  const record=JSON.parse(JSON.stringify(ai.saveState()));
  // Concentric end rims on one part. One axis, two distinct centres.
  const axial=structuredClone(record);
  axial.records.length=1;
  axial.records[0].refs.length=1;
  axial.records[0].points=[[32.8,20,0],[0,20,32.8],[-32.8,20,0],[35,-20,0],[0,-20,35],[-35,-20,0]];
  camera.position.z=100;camera.updateMatrixWorld(true);
  ai.restoreState(axial);ai.update();
  assert.match(ai.report().rows[0][1],/^圆心距 40 mm .*两圆直径 65.6 mm . 70 mm .*轴线距 0 mm · 轴向差 40 mm/);
  assert.match(ai.svg().outerHTML,/圆心距 40 mm/);
  assert.doesNotMatch(ai.svg().outerHTML,/轴线距/);
  const ends=[...ai.svg().querySelectorAll('circle')].map(c=>+c.getAttribute('cy'));
  assert.equal(ends.length,2);
  assert.ok(Math.abs(ends[1]-ends[0])>280);
  const prior=JSON.parse(JSON.stringify(ai.saveState()));
  prior.records[0].points[3][0]+=0.000003;
  ai.restoreState(prior);ai.update();
  assert.match(ai.report().rows[0][1],/^圆心距 40 mm .*轴线距 <0.005 mm · 轴向差 40 mm/);
  assert.match(ai.svg().outerHTML,/圆心距 40 mm/);
  camera.position.z=40;camera.updateMatrixWorld(true);
  const skew=structuredClone(record);
  skew.records[0].points.splice(3,3,[6,2,7],[6,0,9],[6,-2,7]);
  ai.restoreState(skew);
  assert.match(ai.report().rows[0][1],/^圆心距 13 mm/);
  assert.match(ai.report().rows[0][1],/圆轴夹角 90°/);
  const mixed=structuredClone(record);
  mixed.records[0].points=[[-29.35,32,40],[-32,34.65,40],[-34.65,32,40],[34.65,31.9999999,35.02],[32,34.65,35.02],[29.35,32,35.02]];
  ai.restoreState(mixed);ai.update();
  assert.match(ai.report().rows[0][1],/^圆心距 64.19 mm/);
  assert.match(ai.report().rows[0][1],/轴线距 64 mm · 轴向差 4.98 mm/);
  assert.doesNotMatch(ai.report().rows[0][1],/Y -0 /);
  ai.reset();ai.restoreState(record);ai.update();
  assert.match(ai.report().rows[0][1],/轴线距 12 mm/);
  assert.match(ai.svg().outerHTML,/X -6  Y 0  Z 2 mm/);
  record.records[0].points[0]=[...record.records[0].points[2]];
  assert.throws(()=>ai.restoreState(record));
  parts[0].mesh.position.x-=2;parts[0].mesh.updateMatrixWorld(true);
  ai.onVisibilityChange();ai.update();assert.equal(ai.svg().innerHTML,'');
});
test('Section colors, selected highlighting and review filters prevent stale part data',{skip:!process.env.INSPECT_JSDOM},async()=>{
  const {JSDOM}=require(process.env.INSPECT_JSDOM);
  const {window}=new JSDOM('<body><div id="o"></div><div id="m"></div><div id="s"></div></body>');
  const {document}=window;globalThis.document=document;globalThis.Option=window.Option;
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(45,4/3,.01,200);
  camera.position.set(0,0,40);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
  const canvas={clientWidth:800,clientHeight:600,getBoundingClientRect:()=>({left:0,top:0,width:800,height:600})};
  const parts=[-7,7].map((x,id)=>{
    const m=mesh();m.position.x=x;scene.add(m);m.updateMatrixWorld(true);
    return {id,name:'PrivatePart'+id,mesh:m,matrix:m.matrixWorld.clone(),selected:false,
      auto:new T.Color(id?0x43a175:0x6a87d2),displayColor:new T.Color(0xdddddd)};
  });
  const ai=createInspect({scene,camera,canvas,overlay:document.querySelector('#o'),measureEl:document.querySelector('#m'),sectionEl:document.querySelector('#s'),
    getParts:()=>parts,getSelected:()=>parts.filter(p=>p.selected),setPlane:()=>{},lookAlong:()=>{}});
  ai.reset();ai.setTool('measure');ai.setMode('distance');
  const pick=(i,z)=>ai.click({point:V(parts[i].mesh.position.x,0,z),object:parts[i].mesh},{altKey:true,clientX:400,clientY:300});
  pick(0,1);pick(0,2);pick(1,1);pick(1,3);pick(0,1);pick(1,1);
  const visible={visibleOnly:true},selected={visibleOnly:true,selectedOnly:true};
  const size=opts=>ai.report(opts).rows.filter(([key])=>/^M\d/.test(key)).length;
  assert.equal(size(),3);assert.equal(size(visible),3);assert.equal(size(selected),0);
  parts[0].selected=true;
  assert.equal(size(selected),1);
  assert.ok(!JSON.stringify(ai.report(selected)).includes('PrivatePart1'));
  parts[1].selected=true;assert.equal(size(selected),3);
  document.querySelectorAll('.iq-record input')[1].click();
  assert.equal(size(visible),2);assert.equal(size(),3);
  parts[1].mesh.visible=false;ai.onVisibilityChange();
  assert.equal(size(visible),1);assert.equal(size(),3);
  assert.ok(!JSON.stringify(ai.report(visible)).includes('PrivatePart1'));
  parts[1].mesh.visible=true;parts[0].selected=false;parts[1].selected=false;
  ai.onVisibilityChange();ai.setTool('section');ai.setAxis('z');
  await new Promise(r=>setTimeout(r,35));
  const group=scene.children.find(c=>c.userData.inspect);
  assert.equal(group.children.length,2);
  const fill=group.children.find(c=>c.isMesh),line=group.children.find(c=>c.isLineSegments);
  const colors=obj=>{
    const c=obj.geometry.attributes.color;
    return [0,c.count/2].map(i=>new T.Color().fromBufferAttribute(c,i).getHex());
  };
  const vertices=fill.geometry.attributes.position.array.slice(),original=colors(fill);
  assert.notEqual(original[0],original[1]);assert.notEqual(colors(line)[0],colors(line)[1]);
  parts[0].selected=true;ai.update();assert.equal(colors(fill)[0],0xffbd39);
  parts[0].selected=false;ai.update();assert.deepEqual(colors(fill),original);
  const control=document.querySelector('[data-sec="palette"]');
  control.value='orange';control.dispatchEvent(new window.Event('change'));
  assert.equal(ai.planeState().partColors,false);
  assert.deepEqual(colors(fill),[0xffae52,0xffae52]);
  assert.deepEqual(vertices,fill.geometry.attributes.position.array);
  const hits=[];fill.raycast(new T.Raycaster(V(7,0,40),V(0,0,-1)),hits);assert.equal(hits.length,0);
  document.querySelector('[data-mi="show"]').click();
  assert.equal(size(visible),0);assert.equal(size(),3);
  assert.ok(ai.report(visible).rows.some(([key])=>key==='当前截面'));
  const save=ai.saveState();ai.reset();ai.restoreState(save);assert.equal(ai.planeState().partColors,false);
  save.plane.partColors='no';assert.throws(()=>ai.restoreState(save));
  delete save.plane.partColors;ai.restoreState(save);assert.equal(ai.planeState().partColors,true);
  ai.clearSection();assert.deepEqual(ai.report(visible).rows,[]);
});

