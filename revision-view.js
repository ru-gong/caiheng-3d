// This module is lazy-loaded only when the user requests a local pair view.
// Geometry shells and GPU resources are private. Source buffers, transforms,
// visibility and materials in the main scene are never mutated.
import * as T from './vendor/three/build/three.module.js';

export function createRevisionView(){
 const renderer=new T.WebGLRenderer({antialias:true,alpha:false,powerPreference:'low-power'});
 renderer.setClearColor(0xf4f7f9,1);
 renderer.setPixelRatio(Math.min(1.6,globalThis.devicePixelRatio||1));
 const canvas=renderer.domElement;
 canvas.tabIndex=0;
 canvas.setAttribute('aria-label','局部对照。拖动旋转，滚轮缩放，双击复位');
 const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.001,100000);
 const sky=new T.HemisphereLight(0xffffff,0xc1cbd6,1.9);
 const light=new T.DirectionalLight(0xffffff,2.1);light.position.set(4,8,6);
 const rim=new T.DirectionalLight(0xe5f3ff,1.1);rim.position.set(-6,1,-4);
 scene.add(sky,light,rim);
 let objects=[],host=null,mode='split',az=.79,elevation=.46,zoom=1,drag=null,frame=0,freed=false;
 const observer=new ResizeObserver(()=>request());
 function rootOf(part,old){
  if(!part)return null;
  const source=part.mesh.geometry,geometry=new T.BufferGeometry();
  geometry.setAttribute('position',source.attributes.position);
  if(source.attributes.normal)geometry.setAttribute('normal',source.attributes.normal);
  if(source.index)geometry.setIndex(source.index);
  const mat=new T.MeshStandardMaterial({color:old?0xc47927:0x11867e,side:T.DoubleSide,roughness:.75,metalness:.08,
   flatShading:!source.attributes.normal,transparent:true,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1});
  const mesh=new T.Mesh(geometry,mat);
  mesh.frustumCulled=false;
  mesh.renderOrder=old?0:1;mesh.matrixAutoUpdate=false;
  const faces=(source.index?.count||source.attributes.position.count)/3;
  if(faces<=30000){
   const edges=new T.EdgesGeometry(geometry,32);
   const line=new T.LineSegments(edges,new T.LineBasicMaterial({color:old?0x814300:0x034e49,transparent:true,opacity:.72}));
   line.frustumCulled=false;line.renderOrder=old?2:3;mesh.add(line);
  }
  scene.add(mesh);
  return {mesh,part,old};
 }
 function release(){
  for(const o of objects){
   if(!o)continue;
   scene.remove(o.mesh);
   o.mesh.traverse(child=>{child.geometry.dispose();child.material.dispose()});
  }
  objects=[];
 }
 function request(){
  if(!freed&&!frame)frame=requestAnimationFrame(()=>{frame=0;render()});
 }
 function render(onlyOld=false){
  if(!host||!host.isConnected||freed)return;
  const w=host.clientWidth,h=host.clientHeight;
  if(w<2||h<2)return;
  renderer.setSize(w,h,false);
  const [old,now]=objects;
  const pieces=onlyOld?[old]:objects.filter(Boolean);
  if(!pieces.length||!pieces[0])return;
  const both=pieces.length>1,split=both&&mode==='split',overlay=both&&!split;
  const box=new T.Box3();
  let radius=.001;
  for(const o of pieces){
   box.union(o.part.box);
   radius=Math.max(radius,o.part.size.length()/2);
  }
  const origin=box.getCenter(new T.Vector3());
  if(overlay&&mode==='world')radius=Math.max(radius,box.getSize(new T.Vector3()).length()/2);
  for(const o of pieces){
   const {mesh,part}=o;
   mesh.matrix.copy(part.matrix);
   const pos=overlay&&mode==='world'?origin:part.center;
   const e=mesh.matrix.elements;
   e[12]-=pos.x;e[13]-=pos.y;e[14]-=pos.z;
   mesh.matrixWorldNeedsUpdate=true;
   mesh.material.opacity=overlay ? (o.old ? .49 : .56) : 1;
   mesh.material.depthWrite=!overlay;
   for(const edge of mesh.children)edge.material.opacity=overlay ? .54 : .8;
  }
  camera.position.set(Math.cos(elevation)*Math.sin(az),Math.sin(elevation),Math.cos(elevation)*Math.cos(az)).multiplyScalar(4*radius);
  camera.lookAt(0,0,0);camera.near=.001*radius;camera.far=10*radius;
  const half=Math.floor(w/2);
  function viewport(left,width,showOld,showNew){
   if(old)old.mesh.visible=showOld;
   if(now)now.mesh.visible=showNew;
   const aspect=width/h,vertical=radius*1.05*Math.max(1,1/aspect)/zoom;
   camera.left=-vertical*aspect;camera.right=vertical*aspect;camera.top=vertical;camera.bottom=-vertical;
   camera.updateProjectionMatrix();
   renderer.setScissor(left,0,width,h);renderer.setViewport(left,0,width,h);
   renderer.render(scene,camera);
  }
  renderer.setScissorTest(true);
  if(split){viewport(0,half,true,false);viewport(half,w-half,false,true)}
  else viewport(0,w,true,!onlyOld);
  renderer.setScissorTest(false);
 }
 function reset(){
  az=.79;elevation=.46;zoom=1;request();
 }
 function rotate(x,y){
  az-=x*.009;elevation=Math.min(1.55,Math.max(-1.55,elevation+y*.009));request();
 }
 function magnify(k){zoom=Math.min(30,Math.max(.35,zoom*k));request()}
 canvas.addEventListener('pointerdown',e=>{
  if(e.button!==0)return;
  canvas.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,e.pointerId];
 });
 canvas.addEventListener('pointermove',e=>{
  if(!drag||drag[2]!==e.pointerId)return;
  rotate(e.clientX-drag[0],e.clientY-drag[1]);drag[0]=e.clientX;drag[1]=e.clientY;
 });
 canvas.addEventListener('lostpointercapture',()=>{drag=null});
 canvas.addEventListener('dblclick',reset);
 canvas.addEventListener('wheel',e=>{e.preventDefault();magnify(Math.exp(-e.deltaY*.0015))},{passive:false});
 canvas.addEventListener('keydown',e=>{
  const keys={ArrowLeft:[15,0],ArrowRight:[-15,0],ArrowUp:[0,15],ArrowDown:[0,-15]};
  if(keys[e.key])rotate(...keys[e.key]);
  else if(e.key==='+'||e.key==='=')magnify(1.2);
  else if(e.key==='-')magnify(1/1.2);
  else if(e.key==='Home')reset();
  else return;
  e.preventDefault();
 });
 function show(nextHost,o,n,variant='split'){
  if(freed)return;
  observer.disconnect();host=nextHost;
  if(objects[0]?.part!==o||objects[1]?.part!==n){
   release();objects=[rootOf(o,true),rootOf(n,false)];reset();
  }
  mode=variant;host.replaceChildren(canvas);observer.observe(host);request();
 }
 function thumbnail(){
  if(!host?.isConnected||!objects[0])return '';
  const prior=zoom;zoom=1;
  try{
   render(true);
   const out=document.createElement('canvas');out.width=300;
   out.height=Math.max(1,Math.floor(300*canvas.height/canvas.width));
   if(out.height>460)return '';
   out.getContext('2d').drawImage(canvas,0,0,out.width,out.height);
   return out.toDataURL('image/jpeg',.72);
  }catch{return ''}
  finally{zoom=prior;request()}
 }
 function dispose(){
  freed=true;observer.disconnect();cancelAnimationFrame(frame);release();
  canvas.remove();renderer.dispose();renderer.forceContextLoss();host=null;
 }
 return {show,reset,thumbnail,dispose};
}
