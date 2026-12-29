import {arrangeModules} from './group-spread.js';
import {PickIndex} from './fast-pick.js';
import * as T from 'three';
import {viewCube,faceView} from './navigation.js';
import {ProductOrbit,viewRotation} from './camera-orbit.js';
import {ViewCamera} from './projection.js';
import {edgeLayer} from './edges.js';
import {bounds} from './model.js';
import {disposeModel} from './model-import.js';
import {productStudio} from './studio.js';
import {$,fmt,notify} from './ui.js';

const V=T.Vector3;
const directions={front:[0,0,1],back:[0,0,-1],right:[1,0,0],left:[-1,0,0],top:[0,1,0],bottom:[0,-1,0],home:[.91,.62,1.19]};
const pixelRatio=()=>Math.min(2,devicePixelRatio||1);
// Thin inserts are sometimes supplied as overlapping panels with identical
// front and rear planes. Prefer the smaller insert in that specific tie.
export function resolvePanels(parts){
 const layers=new Map();
 for(const p of parts){
   const d=p.size.toArray(),axis=d.indexOf(Math.min(...d));
   if(d[axis]>Math.max(...d)*.04)continue;
   const key=[axis,Math.round(p.box.min.getComponent(axis)*100000),Math.round(p.box.max.getComponent(axis)*100000)].join('/');
   if(!layers.has(key))layers.set(key,[]);
   layers.get(key).push(p);
 }
 for(const group of layers.values()){
   if(group.length<2||group.length>96)continue;
   group.sort((a,b)=>a.radius-b.radius||a.id-b.id);
   for(let i=0;i<group.length;i++){
     const p=group[i];
     for(let j=0;j<i;j++)if(group[j].box.intersectsBox(p.box)){
       const q=group[j];
       q.panelLayer??=0;
       p.panelLayer=Math.min(4,Math.max(p.panelLayer||0,q.panelLayer+1));
     }
   }
 }
}
export class Stage{
 constructor(){
  const renderer=this.renderer=new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance'});
  renderer.localClippingEnabled=true;renderer.setPixelRatio(pixelRatio());renderer.setClearColor(0xffffff,0);
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
  const scene=this.scene=new T.Scene(),camera=this.camera=new ViewCamera(27,1,.1,1e5);
  camera.position.set(100,100,100);
  const canvas=this.canvas=renderer.domElement;
  $('viewport').append(canvas);
  const controls=this.controls=new ProductOrbit(this);
  controls.addEventListener('start',()=>{
    if(this.tween){this.tween=null;controls.invalidate()}
    if(this.expTween)this.expTween.manual=true;
    this.dragging=true;this.request();
  });
  controls.addEventListener('end',()=>{this.dragging=false;this.request()});
  controls.addEventListener('change',()=>this.request());
  const ambient=new T.HemisphereLight(0xf6fbff,0xc4d1db,1.6);
  const key=this.key=new T.DirectionalLight(0xfffbf5,1.87);
  key.shadow.mapSize.set(1536,1536);key.shadow.bias=-.00018;
  const side=new T.DirectionalLight(0xd8ecff,1.06);side.position.set(3,1,1);
  const rim=new T.DirectionalLight(0xe2f8ff,1.26);rim.position.set(-1,2,-3);
  scene.add(ambient,key,key.target,side,rim);
  const floor=this.floor=new T.Mesh(new T.PlaneGeometry(1,1),new T.ShadowMaterial({color:0x163853,opacity:.14,depthWrite:false}));
  floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;floor.visible=false;scene.add(floor);
  this.boxHelper=new T.Box3Helper(new T.Box3(),0x108d83);this.boxHelper.visible=false;scene.add(this.boxHelper);
  this.ink=edgeLayer(()=>this.request(),notify);
  this.viewMode='edges';this.palette='auto';this.ghost=false;this.plane=null;this.explode=0;this.expMode='radial';this.lite=false;
  this.picker=new PickIndex();this.ray=new T.Raycaster();this.w=0;this.h=0;this.parts=[];this.renderCount=0;
  this.lights=[ambient,key,side,rim];
  this.cube=viewCube(this,$('axes'));
  this.resizeObserver=new ResizeObserver(()=>this.resize());this.resizeObserver.observe($('viewport'));
  this.resize();
 }
 resize(){
  const w=Math.max(1,$('viewport').clientWidth),h=Math.max(1,$('viewport').clientHeight);
  if(w===this.w&&h===this.h)return;
  const old=this.w/this.h;this.w=w;this.h=h;
  this.camera.aspect=w/h;this.camera.updateProjectionMatrix();
  this.controls.invalidate();
  this.renderer.setSize(w,h,false);
  if(this.model&&old>0&&old!==w/h&&this.fitted)this.fit(this.visible(),null,false);
  this.request();
 }
 install(m){
  this.previewLayer(null);
  this.controls.stop();
  this.studio?.dispose();this.studio=null;
  if(this.model){
   this.ink.clear();this.scene.remove(this.model.root);disposeModel(this.model.root);
   for(const mat of this.materials.values())mat.dispose();
  }
  this.grouping=null;this.materials=new Map();this.model=m;this.parts=m.parts;this.scene.add(m.root);
  this.tween=null;this.explode=0;this.expTween=null;this.ghost=false;this.isolate=false;this.plane=null;
  this.viewMode='edges';
  this.palette=m.config.demo?'file':'auto';this.boxHelper.visible=false;this.hovered=null;
  const c=m.center,r=m.radius;
  this.camera.near=r/1000;this.camera.far=r*80;this.camera.updateProjectionMatrix();
  this.controls.minDistance=r*.000015;this.controls.maxDistance=r*400;
  this.key.position.copy(c).addScaledVector(new V(-1,2.1,1.1),r*2);this.key.target.position.copy(c);
  this.key.shadow.normalBias=r*.0007;const sc=this.key.shadow.camera;
  Object.assign(sc,{left:-r*1.18,right:r*1.18,bottom:-r*1.18,top:r*1.18,near:r,far:r*9});sc.updateProjectionMatrix();
  this.floor.position.copy(c);this.floor.position.y=m.box.min.y-.015*r;this.floor.scale.setScalar(r*8);
  this.large=m.triangles>1500000||m.parts.length>850;
  this.shadows=!this.large&&m.triangles<600000;
  this.ordered=m.parts.slice().sort((a,b)=>b.radius-a.radius);
  resolvePanels(m.parts);
  const centers=new Map();
  for(const p of m.parts){
    const k=p.path[0]||p.type;
    if(!centers.has(k))centers.set(k,new T.Box3());centers.get(k).union(p.box);
    p.family=centers.get(k);p.mesh.castShadow=p.mesh.receiveShadow=this.shadows;
  }
  for(const p of m.parts){p.family=p.family.getCenter(new V());p.displayColor=this.baseColor(p)}
  this.ink.clip(null);this.ink.mode(this.viewMode==='edges');this.applyVisibility();
  this.look('home',false);this.ink.load(m.parts);this.picker.load(m.parts);this.request();
 }
 baseColor(p){
  if(this.palette==='file'&&p.color)return p.color;
  if(this.palette==='mono')return new T.Color(0xb0c5d4);
  return p.auto;
 }
 material(p){
  const faded=p.faded;
  const hover=this.hovered===p;
  const col=hover?0x43b4b3:p.selected&&!this.isolate?(this.multi?p.displayColor.clone().lerp(new T.Color(0xffb145),.35).getHex():0xefaa45):faded?0x92adbf:p.displayColor.getHex();
  // The input can contain exactly coplanar panels. Give each a stable
  // depth tie-breaker at render time only. Coordinates used for picking,
  // measurement, sectioning and export remain untouched.
  const priority=hover||p.selected&&!this.multi&&!this.isolate;
  const bias=priority?1:p.panelLayer!=null?8+p.panelLayer*160:5+((p.id*7)%13)*4;
  if(this.viewMode==='studio'&&!faded&&!hover&&(!p.selected||this.isolate)){
    return this.studio.material(p,bias);
  }
  const key=col+'_'+faded+'_'+this.viewMode+'_'+bias;
  if(this.materials.has(key))return this.materials.get(key);
  const mat=new T.MeshPhongMaterial({color:col,side:T.DoubleSide,shininess:38,specular:0x293440,
    transparent:faded,opacity:faded?.062:1,depthWrite:!faded,wireframe:this.viewMode==='wire',
    polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:bias,clippingPlanes:this.plane?[this.plane]:null});
  if(faded)mat.forceSinglePass=true;
  this.materials.set(key,mat);return mat;
 }
 updatePart(p){p.mesh.material=this.material(p);this.ink.highlight(p)}
 applySelection(prior,selected){
  // For ordinary picks only selection styling changes. Layer visibility and
  // model bounds are untouched. Zoom/isolation and ghosting use the full pass.
  const changeMode=this.multi!==(selected.size>1);
  this.multi=selected.size>1;
  for(const p of prior)if(!selected.has(p))this.updatePart(p);
  for(const p of selected)if(changeMode||!prior.has(p)){
   this.updatePart(p);if(!p.line)this.ink.prioritize(p);
  }
  this.request();
 }
 applyVisibility(){
  if(this.ghost&&!this.parts.some(p=>p.selected&&(this.isolate||p.visible)))this.ghost=false;
  const count=this.parts.reduce((n,p)=>n+Number(p.selected),0),some=count>0;this.multi=count>1;
  for(const p of this.parts){
    p.mesh.visible=this.isolate?p.selected:p.visible;
    p.faded=this.ghost&&some&&!p.selected;
    this.updatePart(p);
  }
  this.worldBounds=bounds(this.visible());this.controls.invalidate();this.ink.refresh();this.request();
 }
 // A transient mesh renders only the occluded fragments of a hovered
 // layer. It never enters the pick set or mutates part visibility.
 previewLayer(p){
  if(p&&this.layerPreview?.part===p)return;
  if(this.layerPreview){
    const {mesh}=this.layerPreview;
    this.scene.remove(mesh);mesh.material.dispose();this.layerPreview=null;this.request();
  }
  if(!p)return;
  const material=new T.MeshPhongMaterial({color:0x00bfa8,emissive:0x00423d,shininess:25,
    depthFunc:T.GreaterDepth,depthTest:true,depthWrite:false,transparent:true,opacity:.76,
    side:T.FrontSide,clippingPlanes:this.plane?[this.plane]:null});
  const mesh=new T.Mesh(p.mesh.geometry,material);
  mesh.matrixAutoUpdate=false;mesh.matrix.copy(p.mesh.matrixWorld);
  mesh.renderOrder=850;mesh.frustumCulled=false;
  this.layerPreview={mesh,part:p};this.scene.add(mesh);this.request();
 }
 hover(p){
  const old=this.hovered;if(p===old)return;
  this.hovered=p;if(old)this.updatePart(old);if(p)this.updatePart(p);this.request();
 }
 style(viewMode=this.viewMode,palette=this.palette){
  if(viewMode==='studio'&&!this.studio)this.studio=productStudio(this);
  this.studio?.activate(viewMode==='studio');
  this.viewMode=viewMode;this.palette=palette;
  // Shading does not change geometry. Preserve the exact orbit pivot and zoom anchor.
  this.ink.mode(viewMode==='edges');
  for(const p of this.parts){p.displayColor=this.baseColor(p);this.updatePart(p)}
  this.ink.refresh();this.request();
 }
 setPlane(plane){
  this.controls.invalidate();
  const enabled=!!this.plane!==!!plane;this.plane=plane;
  for(const m of this.materials?.values()||[]){m.clippingPlanes=plane?[plane]:null;if(enabled)m.needsUpdate=true}
  this.ink.clip(plane);this.request();
 }
 visible(){return this.parts.filter(p=>p.mesh.visible)}
 canonical(dir){if(directions[dir])faceView(this,new V(...directions[dir]),null,true)}
 look(dir,animate=true){
  this.fit(this.visible(),typeof dir==='string'?new V(...directions[dir]):dir,animate)
 }
 fit(list,dir,animate=true){
  const box=bounds(list);if(box.isEmpty())return;
  const c=box.getCenter(new V()),radius=Math.max(1e-8,c.distanceTo(box.max));
  const {camera,controls}=this;
  const back=(dir||camera.position.clone().sub(controls.target)).clone().normalize();
  if(!back.lengthSq())back.set(1,1,1).normalize();
  const orientation=viewRotation(back,dir?undefined:camera.up);
  const right=new V(1,0,0).applyQuaternion(orientation),up=new V(0,1,0).applyQuaternion(orientation);
  const ty=Math.tan(T.MathUtils.degToRad(camera.fov)/2),tx=ty*camera.aspect;
  let d=0,half=0;
  // Fit per-part extents; a global box overestimates empty corners in long or exploded assemblies.
  const v=new V();
  for(const p of list){
   const a=p.current.min,b=p.current.max;
   for(let k=0;k<8;k++){
    v.set(k&1?b.x:a.x,k&2?b.y:a.y,k&4?b.z:a.z).sub(c);
    const extent=Math.max(Math.abs(v.dot(right))/(tx*.84),Math.abs(v.dot(up))/(ty*.79));
    half=Math.max(half,extent*ty);
    d=Math.max(d,v.dot(back)+extent);
   }
  }
  d=Math.max(d,radius*.45,controls.minDistance*2);
  half=Math.max(half,radius*.01,controls.minDistance*ty*2);
  const pos=c.clone().addScaledVector(back,d);
  this.tween=null;
  controls.stop();
  if(animate&&!this.lite&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
    const d0=controls.getDistance();
    this.tween={target:controls.target.clone(),c,from:camera.quaternion.clone(),orientation,h0:camera.halfHeight(d0),half,d0,d,start:performance.now()};
  }else{
    if(camera.isOrthographicCamera)camera.setHalfHeight(half);
    camera.position.copy(pos);controls.target.copy(c);controls.align(orientation);
    if(this.plane)controls.invalidate();
  }
  this.fitted=list.length===this.parts.reduce((n,p)=>n+Number(p.mesh.visible),0)&&!!list[0].mesh;this.request();
 }
 setExplode(value,mode=this.expMode,animate=false){
  if(!this.model)return;
  if(mode!==this.expMode||!this.parts[0].expVec||mode==='axial'||mode==='assembly'||!this.explode){
    const local=this.visible(),localBox=bounds(local,true);
    const m=localBox.isEmpty()?this.model:{center:localBox.getCenter(new V()),radius:localBox.getSize(new V()).length()/2};
    this.expMode=mode;this.grouping=null;
    const stack=new Map();
    if(mode==='axial'){
      const list=this.visible(),ext=bounds(list).getSize(new V());
      const k=ext.z>=ext.x&&ext.z>=ext.y?'z':ext.x>=ext.y?'x':'y';
      const spacing=ext[k]*.035;
      list.sort((a,b)=>a.center[k]-b.center[k]||a.radius-b.radius);
      let offset=bounds(list).getCenter(new V())[k]-list.reduce((s,p)=>s+p.size[k]+spacing,0)/2;
      for(const p of list){
       const c=offset+(p.size[k]+spacing)/2,v=new V();
       v[k]=(c-p.center[k])/.65;stack.set(p,v);offset+=p.size[k]+spacing;
      }
    }
    for(const p of this.parts){
      const rel=p.center.clone().sub(m.center),v=new V();
      if(mode==='axial'){if(stack.has(p))v.copy(stack.get(p))}
      else if(mode==='assembly'){v.copy(p.family).sub(m.center);if(v.length()<.00001*m.radius)v.copy(rel);v.normalize().multiplyScalar(m.radius*.72).addScaledVector(rel,.6)}
      else if('xyz'.includes(mode)){
        const k=mode;v[k]=(p.center[k]-m.center[k])*1.95;
      }else{
        v.copy(rel);if(v.length()<.000001*m.radius)v.set(0,.01,0);
        v.normalize().multiplyScalar(m.radius*.34).addScaledVector(rel,1.4);
      }
      p.expVec=v;
    }
    if(mode==='assembly')this.grouping=arrangeModules(local);
  }
  this.expTween=null;
  if(animate&&!this.large&&!this.lite&&!matchMedia('(prefers-reduced-motion: reduce)').matches)this.expTween={start:performance.now(),from:this.explode,to:value};
  else this.applyExplosion(value);
  this.request();
 }
 applyExplosion(value){
  this.explode=value;
  for(const p of this.parts){
    const delta=p.delta.copy(p.expVec).multiplyScalar(value);
    p.mesh.matrix.copy(p.matrix);const m=p.mesh.matrix.elements;m[12]+=delta.x;m[13]+=delta.y;m[14]+=delta.z;
    p.mesh.matrixWorldNeedsUpdate=true;p.current.copy(p.box).translate(delta);
  }
  this.model.root.updateMatrixWorld(true);this.worldBounds=bounds(this.visible());this.controls.invalidate();
 }
 setBox(show,list){
   this.boxHelper.visible=show&&!!list.length;if(this.boxHelper.visible)this.boxHelper.box=bounds(list,true);
   this.request();
 }
 pick(e,all=false){
   const rect=this.canvas.getBoundingClientRect(),ray=this.ray;
   ray.setFromCamera(new T.Vector2((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2),this.camera);
   const pt=new V(),candidates=[];
   for(const p of this.parts){
     if(!p.mesh.visible)continue;
     if(!ray.ray.intersectBox(p.current,pt))continue;
     candidates.push({p,d:p.current.containsPoint(ray.ray.origin)?0:pt.distanceTo(ray.ray.origin)});
   }
   candidates.sort((a,b)=>a.d-b.d);
   const hits=this.plane&&this.capHits?this.capHits(ray.ray,all):[];
   const caps=new Set(hits.map(h=>h.part));
   let best=hits[0]?.distance??Infinity;
   for(const {p,d} of candidates){
     if(!all&&d>best)break;
     if((!all&&p.faded)||caps.has(p))continue;
     const h=this.picker.pick(ray,p.mesh).find(h=>!this.plane||this.plane.distanceToPoint(h.point)>=-1e-6);
     if(h){h.part=p;hits.push(h);best=Math.min(best,h.distance)}
   }
   return hits.sort((a,b)=>a.distance-b.distance);
 }
 request(){
   if(!this.raf)this.raf=requestAnimationFrame(now=>{this.raf=0;this.paint(now)});
 }
 paint(now=performance.now(),force=false){
  const {renderer,camera,controls,model}=this;if(!model)return;
  let moving=this.dragging;
  if(this.tween){
   const a=this.tween,u=Math.min(1,Math.max(0,(now-a.start)/290)),t=u*u*(3-2*u);
   controls.target.lerpVectors(a.target,a.c,t);
   if(camera.isOrthographicCamera)camera.setHalfHeight(a.h0+(a.half-a.h0)*t);
   const q=a.from.clone().slerp(a.orientation,t);
   camera.position.set(0,0,a.d0+(a.d-a.d0)*t).applyQuaternion(q).add(controls.target);
   controls.align(q);
   if(this.plane)controls.invalidate();
   if(u===1)this.tween=null;else moving=true;
  }
  if(this.expTween){
    const a=this.expTween,u=Math.min(1,Math.max(0,(now-a.start)/440));this.applyExplosion(a.from+(a.to-a.from)*u*u*(3-2*u));
    if(!a.manual)this.fit(this.visible(),null,false);
    if(u===1){this.expTween=null;this.onSettled?.()}else{moving=true;this.request()}
  }
  if(controls.update())moving=true;
  let gap=controls.getDistance();
  // Keep the depth range tight enough for thin stacked panels. Never cut an
  // isolated part when the eye is inside the assembly bounds.
  const clip=this.worldBounds,back=camera.position.clone().sub(controls.target).normalize();
  let front=gap*.005,rear=gap+model.radius*6;
  if(clip&&!clip.isEmpty()){
    let d=camera.position.clone().sub(clip.getCenter(new V())).dot(back);
    const sz=clip.getSize(new V()),span=(Math.abs(back.x)*sz.x+Math.abs(back.y)*sz.y+Math.abs(back.z)*sz.z)/2;
    if(camera.isOrthographicCamera&&d-span<Math.max(gap*.01,model.radius*.00001)){
      const retreat=span-d+Math.max(gap*.04,span*.05,model.radius*.001);
      controls.retreat(back,retreat);gap+=retreat;d+=retreat;front=gap*.005;
    }
    front=Math.max(front,d-span-Math.max(span*.05,gap*.02));rear=Math.max(gap*1.25,d+1.2*span);
  }
  camera.near=Math.max(front,model.radius*.0000005);camera.far=Math.max(camera.near*1.3,rear);
  if(this.shadows&&!this.isolate)camera.far=Math.max(camera.far,gap+model.radius*3);
  camera.updateProjectionMatrix();camera.updateMatrixWorld();
  const fast=!force&&moving&&(this.large||this.lite);
  const dpr=this.lite?1:this.large?Math.min(pixelRatio(),1.4):pixelRatio();
  if(renderer.getPixelRatio()!==dpr)renderer.setPixelRatio(dpr);
  if(fast){
    const cutoff=camera.halfHeight(gap)*5/this.h;
    for(const p of this.parts){
      if(p.line)p.line.layers.mask=0;
      if(!p.selected&&p.radius<cutoff)p.mesh.layers.mask=0;
    }
  }
  this.key.castShadow=this.shadows&&!this.lite&&!this.plane&&!this.ghost&&this.viewMode!=='wire';
  this.floor.visible=this.key.castShadow&&!this.isolate&&!this.explode;
  renderer.render(this.scene,camera);this.renderCount++;
  if(fast)for(const p of this.parts){p.mesh.layers.mask=1;if(p.line)p.line.layers.mask=1}
  this.afterPaint?.();
  if(moving&&!this.dragging)this.request();
  if(this.tween)this.request();
  this.orientation();
 }
 orientation(){
   this.cube();
   const perPixel=2*this.camera.halfHeight(this.controls.getDistance())/this.h;
   const step=10**Math.floor(Math.log10(74*perPixel)),n=[5,2,1].find(x=>step*x<=74*perPixel)*step;
   $('scale').hidden=this.w<570||this.explode>0;
   $('scale').style.width=n/perPixel+'px';$('scale').innerHTML='<span>'+fmt(n,6)+' mm</span>';
 }
}
