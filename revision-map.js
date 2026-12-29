import {linkedProbe,nearestVersionPoint} from './revision-probe.js';
import {pickMeshSafe} from './inspect-ray.js';
import * as T from './vendor/three/build/three.module.js';
const vector=()=>new T.Vector3();
const baseTone=0xaebecd, swatches={old:0xe46b24,now:0x027eaa};
const keys=['old','now'];
export function frames(sets,result){
 const parts=[],bounds=new T.Box3();
 const transform=new T.Matrix4().fromArray(result.alignment.matrix);
 for(const side of keys)sets[side].forEach((p,k)=>{
  const m=p.matrix.clone();
  if(side==='old')m.premultiply(transform);
  const g=p.mesh.geometry,src=g.attributes.position;
  const box=(g.boundingBox||new T.Box3().setFromBufferAttribute(src)).clone().applyMatrix4(m);
  bounds.union(box);
  parts.push({p,g,src,m,box,side,k,info:result[side][k]});
 });
 return {parts,bounds};
}
// Group nearby changed surface samples to support navigation. These are
// neighbourhoods, not a count of engineering changes or disconnected solids.
export function regions({parts,bounds},tolerance){
 tolerance=Math.fround(tolerance);
 const size=bounds.getSize(vector()).length(),stride=Math.max(size/46,1e-9);
 const a=vector(),b=vector(),c=vector(),probe=vector(),cells=new Map();
 for(const part of parts){
  const {src,g,info,m,side}=part,idx=g.index;
  if(info.max<=tolerance)continue;
  const id=j=>idx?idx.getX(j):j;
  for(let j=0;j<info.face.length;j++){
   const d=info.face[j];if(d<=tolerance)continue;
   const u=id(j*3),v=id(j*3+1),w=id(j*3+2);
   a.fromBufferAttribute(src,u);b.fromBufferAttribute(src,v);c.fromBufferAttribute(src,w);
   if(info.center[j]===d)probe.copy(a).add(b).add(c).multiplyScalar(1/3);
   else probe.copy(info.vertex[u]===d?a:info.vertex[v]===d?b:c);
   probe.applyMatrix4(m);
   const x=Math.floor((probe.x-bounds.min.x)/stride),y=Math.floor((probe.y-bounds.min.y)/stride),z=Math.floor((probe.z-bounds.min.z)/stride);
   const key=x+64*y+4096*z;
   let region=cells.get(key);
   if(!region){
    region={key,max:0,count:0,old:0,now:0,box:new T.Box3()};
    cells.set(key,region);
   }
   region.count++;region[side]++;region.box.expandByPoint(probe);
   if(d>region.max){
    region.peak=probe.clone();region.max=d;region.side=side;region.name=part.p.name;region.id=part.p.id;
    region.normal=b.sub(a).cross(c.sub(a)).applyMatrix3(new T.Matrix3().getNormalMatrix(m)).normalize();
   }
  }
 }
 const out=[];
 for(const [key,seed] of cells){
  const queue=[seed];cells.delete(key);
  const group={...seed,box:seed.box.clone()};
  for(let i=0;i<queue.length;i++){
   const cell=queue[i];
   for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++){
    const neighbor=cell.key+dx+dy*64+dz*4096;
    const other=cells.get(neighbor);if(!other)continue;
    cells.delete(neighbor);queue.push(other);group.box.union(other.box);
    for(const k of ['count','old','now'])group[k]+=other[k];
    if(other.max>group.max)for(const k of ['max','peak','name','side','normal','id'])group[k]=other[k];
   }
  }
  out.push(group);
 }
 return out.sort((a,b)=>b.max-a.max||b.count-a.count);
}

export function renderMap(host,data,inspect){
 const renderer=new T.WebGLRenderer({antialias:true,powerPreference:'low-power',alpha:true});
 const canvas=renderer.domElement;canvas.setAttribute('aria-label','两版三维差异图');
 canvas.tabIndex=0;host.prepend(canvas);
 renderer.setPixelRatio(Math.min(1.8,window.devicePixelRatio||1));
 renderer.autoClear=false;renderer.setClearColor(0xeff4f7,0);
 const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.001,1e5);
 const light=new T.DirectionalLight(0xffffff,2);light.position.set(6,7,5);
 const rim=new T.DirectionalLight(0xe3f3ff,1.25);rim.position.set(-4,0,-5);
 scene.add(light,rim,new T.HemisphereLight(0xffffff,0xd6e1ed,1.65));
 const neutral=new T.MeshStandardMaterial({color:baseTone,roughness:.68,metalness:.16,side:T.DoubleSide});
 const bright=keys.map((s,i)=>new T.MeshPhongMaterial({color:swatches[s],emissive:swatches[s],emissiveIntensity:.14,
   side:T.DoubleSide,polygonOffset:true,polygonOffsetUnits:-3-i,polygonOffsetFactor:-2,
   shininess:26,specular:0x293744}));
 const shapes=data.parts.map((part,j)=>{
  const {g,side,m}=part;
  // Separate renderer and attribute shells, never change source indices.
  const geom=new T.BufferGeometry();
  geom.setAttribute('position',g.attributes.position);
  if(g.attributes.normal)geom.setAttribute('normal',g.attributes.normal);
  if(g.index)geom.setIndex(g.index);
  if(!geom.attributes.normal)geom.computeVertexNormals();
  const overlay=new T.BufferGeometry();
  overlay.setAttribute('position',geom.attributes.position);overlay.setAttribute('normal',geom.attributes.normal);
  const solid=new T.Mesh(geom,neutral),change=new T.Mesh(overlay,bright[side==='now'?1:0]);
  for(const item of [solid,change]){
   item.matrixAutoUpdate=false;item.matrix.copy(m);item.userData.part=j;item.frustumCulled=false;scene.add(item);
  }
  change.renderOrder=side==='now'?3:2;
  return {part,geom,solid,change,overlay,side};
 });
 const center=data.bounds.getCenter(vector()),diameter=Math.max(.00001,data.bounds.getSize(vector()).length());
 const focus=center.clone(),spin=new T.Quaternion(),up=vector(),right=vector();
 let xray=true,markers=[],w=1,h=1,frame=0,drag=null,active=null,zoom=1,layout='overlay',only=false,wipe=.5,free=false;
 const marker=host.querySelector('.rv-cross');
 const indicator=linkedProbe(host);let probe=null;
 function clearProbe(){
  probe=null;indicator.setCursor(null);inspect(null);request();
 }
 function approach(){
  if(!probe?.pair)return;
  const {old,now,distance}=probe.pair;
  focus.lerpVectors(old,now,.5);
  const d=now.clone().sub(old).normalize();
  if(d.lengthSq()>.5){
   const aim=new T.Vector3(0,0,1).applyQuaternion(spin);
   const cameraUp=new T.Vector3(0,1,0).applyQuaternion(spin);
   aim.addScaledVector(d,-aim.dot(d));
   if(aim.lengthSq()<1e-7)aim.set(1,0,0).applyQuaternion(spin);
   spin.setFromRotationMatrix(new T.Matrix4().lookAt(aim.normalize(),vector(),cameraUp));
  }
  zoom=Math.max(1,Math.min(180,diameter/Math.max(diameter*.055,distance*3.5)));
  request();
 }
 const pins=document.createElement('div');pins.className='rv-pins';host.append(pins);
 function labelZones(zones){
  pins.replaceChildren();
  markers=zones.slice(0,12).map((zone,i)=>{
   const dot=document.createElement('button');
   dot.className='rv-pin rv-'+zone.side;dot.dataset.area=i;
   dot.textContent=i+1;
   dot.setAttribute('aria-label','放大差异 '+(i+1));
   dot.title=zone.name+' · '+Number(zone.max.toFixed(3))+' mm';
   pins.append(dot);return {zone,dot};
  });
 }
 function positionPins(){
  const occupied=[];
  for(const {zone,dot} of markers){
   dot.hidden=true;
   if(active||probe||layout!=='overlay'||!xray||only)continue;
   const p=zone.peak.clone().project(camera);
   const x=(p.x+1)*w/2,y=(1-p.y)*h/2;
   if(x<0||x>w||y<0||y>h)continue;
   for(let k=0;k<16;k++){
    const a=-.95+2.4*k,r=30+3*k;
    const dx=Math.cos(a)*r,dy=Math.sin(a)*r,u=x+dx,v=y+dy;
    if(u<16||u>w-16||v<16||v>h-16||occupied.some(([m,n])=>Math.hypot(u-m,v-n)<29))continue;
    occupied.push([u,v]);dot.style.left=u+'px';dot.style.top=v+'px';
    dot.style.setProperty('--len',r+'px');dot.style.setProperty('--turn',(a+Math.PI)+'rad');
    dot.hidden=false;break;
   }
  }
 }
 const ray=new T.Raycaster();
 function reset(){
  clearProbe();zoom=1.08;focus.copy(center);active=null;
  spin.setFromEuler(new T.Euler(-.45,.68,0,'YXZ'));request();
 }
 function select(area){
  clearProbe();active=area;
  const l=Math.max(diameter*.21,area.box.getSize(vector()).length()*2.2);
  focus.copy(area.box.getCenter(vector()));zoom=Math.max(1,Math.min(32,diameter/l));
  const dir=area.normal.clone();
  const outward=area.peak.clone().sub(center).normalize();
  if(outward.dot(dir)<0)dir.negate();
  dir.addScaledVector(outward,.45).normalize();
  if(!dir.lengthSq())dir.set(.4,.6,1);
  const offset=Math.abs(dir.y)>.95?vector().set(1,0,0):vector().set(0,1,0);
  dir.addScaledVector(offset,.16).normalize();
  spin.setFromRotationMatrix(new T.Matrix4().lookAt(dir,vector(),offset));
  request();
 }
 function showThreshold(tol){
  for(const {part,overlay} of shapes){
   const {g,info}=part;let count=0;
   for(const d of info.face)if(d>tol)count++;
   const indices=new Uint32Array(3*count);let j=0;
   for(let i=0;i<info.face.length;i++)if(info.face[i]>tol){
    for(let v=3*i;v<3*i+3;v++)indices[j++]=g.index?g.index.getX(v):v;
   }
   // Dispose the old index buffer before repeated tolerance changes.
   overlay.dispose();overlay.setIndex(new T.BufferAttribute(indices,1));
  }
  active=null;clearProbe();request();
 }
 function cameraFor(width){
  const r=diameter*.53/zoom,hw=r*Math.max(1,width/h),hh=r*Math.max(1,h/width);
  camera.left=-hw;camera.right=hw;camera.bottom=-hh;camera.top=hh;
  camera.near=.00001*diameter;camera.far=diameter*12;
  camera.quaternion.copy(spin);
  camera.position.set(0,0,diameter*5).applyQuaternion(spin).add(focus);
  camera.updateProjectionMatrix();camera.updateMatrixWorld();
 }
 function display(side){
  // On local focus keep the opposite version as a translucent reference.
  // Coplanar or overlapping changes must not hide the chosen peak.
  for(let k=0;k<bright.length;k++){
   const m=bright[k],muted=!!(side==='both'&&active&&active.side!==keys[k]&&xray);
   if(m.transparent!==muted){
    m.transparent=muted;m.opacity=muted?.24:1;m.depthWrite=!muted;m.needsUpdate=true;
   }
  }
  for(const s of shapes){
   s.solid.visible=!only&&(side==='both'?s.side==='now':s.side===side);
   s.change.visible=(side==='both'||s.side===side)&&s.overlay.index?.count>0;
  }
 }
 function paint(){
  frame=0;if(free)return;
  w=host.clientWidth;h=host.clientHeight;if(w<1||h<1)return;
  if(canvas.clientWidth!==w||canvas.clientHeight!==h||canvas.width!==Math.floor(w*renderer.getPixelRatio())||canvas.height!==Math.floor(h*renderer.getPixelRatio()))renderer.setSize(w,h,false);
  renderer.setScissorTest(false);renderer.clear();
  renderer.setScissorTest(true);
  const mid=Math.round(w*(layout==='split'?.5:wipe));
  function draw(side,start,len){
   if(!len)return;
   const left=layout==='split'?start:0,width=layout==='split'?len:w;
   renderer.setScissor(start,0,len,h);renderer.setViewport(left,0,width,h);
   cameraFor(width);display(side);renderer.render(scene,camera);
  }
  if(layout==='split'||layout==='wipe'){draw('old',0,mid);draw('now',mid,w-mid)}
  else draw(layout==='overlay'?'both':layout,0,w);
  positionPins();marker.hidden=true;
  indicator.draw(probe,camera,layout,w,h,wipe);
  if(active&&!probe&&layout!=='split'){
   const p=active.peak.clone().project(camera);
   marker.style.left=(p.x+1)*50+'%';marker.style.top=(1-p.y)*50+'%';marker.hidden=false;
  }
 }
 function request(){if(!free&&!frame)frame=requestAnimationFrame(paint)}
 function point(e){
  indicator.setCursor(null);
  const rect=canvas.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top;
  const half=layout==='split',width=half?w/2:w,left=half&&x>=width?width:0;
  const side=half||layout==='wipe'?(x<w*(half?.5:wipe)?'old':'now'):layout;
  cameraFor(width);ray.setFromCamera(new T.Vector2((x-left)*2/width-1,1-2*y/h),camera);
  const list=shapes.filter(s=>side==='overlay'||s.side===side).flatMap(s=>only?[s.change]:xray?[s.change,s.solid]:side==='overlay'&&s.side==='old'?[s.change]:[s.solid]);
  const candidates=list.map(m=>pickMeshSafe(ray,m)[0]).filter(Boolean).sort((a,b)=>a.distance-b.distance);
  const hit=(xray&&active&&candidates.find(h=>h.object.userData.lookup&&data.parts[h.object.userData.part].side===active.side))||
    (xray&&candidates.find(h=>h.object.userData.lookup))||candidates[0];if(!hit){clearProbe();return}
  const part=data.parts[hit.object.userData.part];
  const face=hit.object.userData.lookup?.[hit.faceIndex]??hit.faceIndex;
  probe={point:hit.point,side:part.side,value:part.info.face[face],name:part.p.name,pair:nearestVersionPoint(data.parts,part.side,hit.point)};
  inspect(probe);request();
 }
 function update(tol,zones){
  labelZones(zones);
  tol=Math.fround(tol);showThreshold(tol);
  for(const s of shapes){
   const lookup=new Uint32Array(s.overlay.index.count/3);let i=0;
   for(let j=0;j<s.part.info.face.length;j++)if(s.part.info.face[j]>tol)lookup[i++]=j;
   s.change.userData.lookup=lookup;
  }
 }
 function setLayout(mode,alone,cut,seeInside){
  indicator.setCursor(null);layout=mode;only=alone;wipe=cut;xray=seeInside;
  // Draw the coloured geometry with its own depth first. In X-ray mode the
  // nearer outside surface becomes translucent so blind changes remain legible.
  if(neutral.transparent!==xray){
   neutral.transparent=xray;neutral.depthWrite=!xray;
   neutral.side=xray?T.FrontSide:T.DoubleSide;neutral.opacity=xray?.38:1;
   neutral.needsUpdate=true;
  }
  request();
 }
 canvas.oncontextmenu=e=>e.preventDefault();
 canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag={id:e.pointerId,startX:e.clientX,startY:e.clientY,x:e.clientX,y:e.clientY,pan:!!e.button||e.shiftKey}};
 canvas.onpointermove=e=>{
  if(!drag||drag.id!==e.pointerId){
    if(layout==='split'){const rect=canvas.getBoundingClientRect();indicator.setCursor({x:e.clientX-rect.left,y:e.clientY-rect.top});indicator.draw(probe,camera,layout,w,h,wipe)}
    return;
  }
  const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.x=e.clientX;drag.y=e.clientY;
  if(drag.pan){
   const scale=camera.top*2/h;up.set(0,1,0).applyQuaternion(spin);right.set(1,0,0).applyQuaternion(spin);
   focus.addScaledVector(right,-dx*scale).addScaledVector(up,dy*scale);
  }else spin.multiply(new T.Quaternion().setFromEuler(new T.Euler(-dy*.008,-dx*.008,0,'YXZ'))).normalize();
  request();
 };
 canvas.onpointerup=e=>{
  if(drag&&drag.id===e.pointerId&&!drag.pan&&Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<4)point(e);
  drag=null;
 };
 canvas.onlostpointercapture=()=>drag=null;
 canvas.onpointerleave=()=>{indicator.setCursor(null);indicator.draw(probe,camera,layout,w,h,wipe)};
 canvas.onwheel=e=>{
  e.preventDefault();if(!e.deltaY||!h||!w)return;
  const r=canvas.getBoundingClientRect(),width=layout==='split'?w/2:w;
  cameraFor(width);
  const u=((e.clientX-r.left)%width)/width*2-1,v=1-(e.clientY-r.top)/h*2;
  const x=camera.right*u,y=camera.top*v;
  zoom=Math.max(.35,Math.min(180,zoom*Math.exp(-e.deltaY*.0015)));
  cameraFor(width);
  focus.add(vector().set(x-camera.right*u,y-camera.top*v,0).applyQuaternion(spin));request();
 };
 canvas.ondblclick=reset;
 const observer=new ResizeObserver(request);observer.observe(host);reset();
 return {update,select,reset,setLayout,request,approach,clearProbe,dispose(){
  indicator.dispose();
  free=true;cancelAnimationFrame(frame);observer.disconnect();canvas.remove();pins.remove();
  for(const s of shapes){s.overlay.dispose();s.geom.dispose()}
  for(const m of [neutral,...bright])m.dispose();
  renderer.dispose();renderer.forceContextLoss();
 }};
}
