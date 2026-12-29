import {Vector3 as V} from './vendor/three/build/three.module.js';
import {viewRotation} from './camera-orbit.js';

const names=[['左','右'],['底','顶'],['后','前']],colors=['#c45441','#138767','#366cb6'];
const titleFor=vec=>vec.map((s,k)=>s?names[k][+(s>0)]:'').join('');
const clip=(v,a,b)=>Math.min(Math.max(v,a),b);
// A tile represents one of the 26 canonical viewing directions. Tiles on
// adjacent faces that indicate the same bevel share the same hover state.
export function cubePlan(quaternion){
 const basis=quaternion.clone().invert(),faces=[],axes=[];
 const screen=p=>{
  const t=p.clone().applyQuaternion(basis);
  return [+(56+t.x*26).toFixed(2),+(56-t.y*26).toFixed(2)];
 };
 for(let axis=0;axis<3;axis++){
  const v=new V().setComponent(axis,1),depth=v.clone().applyQuaternion(basis).z;
  const sign=depth<0?-1:1,normal=v.clone().multiplyScalar(sign);
  const code=normal.toArray(),a=(axis+1)%3,b=(axis+2)%3;
  const project=(i,j)=>screen(normal.clone().setComponent(a,i).setComponent(b,j));
  if(Math.abs(depth)>.0001){
   const cuts=[-1,-.58,.58,1],tiles=[];
   for(let i=0;i<3;i++)for(let j=0;j<3;j++){
    const d=code.slice();d[a]=i-1;d[b]=j-1;
    const points=[project(cuts[i],cuts[j]),project(cuts[i+1],cuts[j]),project(cuts[i+1],cuts[j+1]),project(cuts[i],cuts[j+1])];
    tiles.push({d:d.join(','),title:titleFor(d),points:points.join(' ')});
   }
   faces.push({depth:Math.abs(depth),axis,label:titleFor(code),center:project(0,0),tiles,
    edge:[project(-1,-1),project(1,-1),project(1,1),project(-1,1)].join(' ')});
  }
  if(Math.abs(depth)<.84){
   const [x,y]=screen(v);
   const f=48/Math.hypot(x-56,y-56);
   axes.push({axis,x:56+(x-56)*f,y:56+(y-56)*f});
  }
 }
 return {faces:faces.sort((a,b)=>a.depth-b.depth),axes};
}
export function viewCube(stage,svg){
 let last,drag;
 const paint=()=>{
  const q=stage.camera.quaternion;
  if(last&&1-Math.abs(last.dot(q))<1e-10)return;
  last=q.clone();
  const {faces,axes}=cubePlan(q);
  svg.innerHTML=faces.map(({depth,axis,label,center:[x,y],tiles,edge})=>
   `<g><polygon class="vc-side" points="${edge}" fill="${['#d7e4ed','#fdfefe','#edf5fa'][axis]}"/>${tiles.map(t=>`<polygon data-vc="${t.d}" points="${t.points}"><title>${t.title}视图 · 拖动可旋转</title></polygon>`).join('')}${depth>.33?`<text class="vc-name" x="${x}" y="${y}" font-size="${depth>.65?14:11}">${label}</text>`:''}</g>`
  ).join('')+axes.map(({x,y,axis})=>`<text class="vc-axis" x="${x}" y="${y}" fill="${colors[axis]}">${'XYZ'[axis]}</text>`).join('');
 };
 function over(e){
  if(drag)return;
  const id=e.target?.dataset?.vc;
  for(const el of svg.querySelectorAll('[data-vc].vc-lit'))el.classList.remove('vc-lit');
  if(id)for(const el of svg.querySelectorAll('[data-vc="'+id+'"]'))el.classList.add('vc-lit');
 }
 svg.addEventListener('pointerover',over);
 svg.addEventListener('pointerleave',()=>over({}));
 svg.addEventListener('pointerdown',e=>{
  if(!stage.model||e.button||drag||!stage.controls.enabled)return;
  const dir=e.target.dataset.vc;
  if(!dir)return;
  e.preventDefault();svg.setPointerCapture(e.pointerId);
  drag={id:e.pointerId,dir,x:e.clientX,y:e.clientY};
 });
 svg.addEventListener('pointermove',e=>{
  if(drag?.id!==e.pointerId)return;
  let dx=e.clientX-drag.x,dy=e.clientY-drag.y;
  if(!drag.started){
   if(Math.hypot(dx,dy)<4)return;
   stage.controls.start();drag.started=true;
  }
  const speed=clip(stage.h/112,.8,5);
  stage.controls.dragRotate(dx*speed,dy*speed);
  drag.x=e.clientX;drag.y=e.clientY;
 });
 function end(e){
  if(drag?.id!==e.pointerId)return;
  const {started,dir}=drag;drag=null;
  if(started)stage.controls.finish();
  else if(e.type==='pointerup')faceView(stage,new V(...dir.split(',').map(Number)),null,true);
 }
 for(const name of ['pointerup','pointercancel','lostpointercapture'])svg.addEventListener(name,end);
 return paint;
}

// Orient around the actual detail after zooming. A framing action on a
// fully fitted model may refit. A detail view must retain its scale.
export function faceView(stage,dir,point=null,canonical=false){
 if(!stage.model||dir.lengthSq()<1e-16)return;
 const {camera,controls}=stage,normal=dir.clone().normalize();
 if(canonical&&stage.fitted&&!point){stage.look(normal);return}
 const center=(point||controls.currentPivot()).clone();
 const forward=new V(0,0,-1).applyQuaternion(camera.quaternion);
 const d=forward.dot(center.clone().sub(camera.position));
 const depth=d>controls.minDistance?d:controls.getDistance();
 const q=viewRotation(normal,canonical?undefined:camera.up);
 pose(stage,center,depth,camera.halfHeight(depth),q);
}
function pose(stage,c,d,half,orientation){
 const {camera,controls}=stage;
 controls.stop();stage.tween=null;
 const d0=controls.getDistance(),h0=camera.halfHeight(d0);
 stage.fitted=false;
 if(stage.lite||matchMedia('(prefers-reduced-motion: reduce)').matches){
   if(camera.isOrthographicCamera)camera.setHalfHeight(half);
   camera.position.set(0,0,d).applyQuaternion(orientation).add(c);
   controls.target.copy(c);controls.align(orientation);
 }else stage.tween={target:controls.target.clone(),c,from:camera.quaternion.clone(),orientation,h0,half,d0,d,start:performance.now()};
 stage.request();
}
export function dragTarget(stage,rect){
 const {camera,canvas,controls}=stage,r=canvas.getBoundingClientRect();
 const u=clip(rect.x+r.left, r.left,r.right),v=clip(rect.y+r.top,r.top,r.bottom);
 const hit=stage.pick({clientX:u,clientY:v})[0]?.point||controls.currentPivot();
 const q=camera.quaternion,back=new V(0,0,1).applyQuaternion(q);
 let depth=camera.position.clone().sub(hit).dot(back);
 if(depth<=controls.minDistance)depth=controls.getDistance();
 const old=camera.halfHeight(depth),unit=2*old/r.height;
 const center=new V((u-r.left-r.width/2)*unit,(r.top+r.height/2-v)*unit,-depth).applyQuaternion(q).add(camera.position);
 const ratio=clip(Math.max(rect.w/r.width,rect.h/r.height)*1.08,.005,1);
 const min=controls.minDistance;
 return {center,d:camera.isOrthographicCamera?depth:Math.max(min,depth*ratio),half:Math.max(old*ratio,min*camera.slope),q:q.clone()};
}
export function windowZoom(stage,button,pad,box){
 let drag=null;
 const stop=()=>{drag=null;box.hidden=true;pad.hidden=true;button.setAttribute('aria-pressed','false')};
 function rect(e){
  const area=pad.getBoundingClientRect(),x=clip(e.clientX-area.left,0,area.width),y=clip(e.clientY-area.top,0,area.height);
  return {x:(x+drag.x)/2,y:(y+drag.y)/2,w:Math.abs(x-drag.x),h:Math.abs(y-drag.y)};
 }
 button.onclick=()=>{
  if(!stage.model)return;
  if(!pad.hidden){stop();return}
  stage.controls.stop();stage.tween=null;pad.hidden=false;button.setAttribute('aria-pressed','true');
 };
 pad.oncontextmenu=e=>e.preventDefault();
 pad.onpointerdown=e=>{
  if(e.button===2)return stop();
  if(drag||e.button)return;
  const r=pad.getBoundingClientRect();
  drag={x:e.clientX-r.left,y:e.clientY-r.top,id:e.pointerId};
  pad.setPointerCapture(e.pointerId);e.preventDefault();
 };
 pad.onpointermove=e=>{
  if(drag?.id!==e.pointerId)return;
  const {x,y,w,h}=rect(e);
  Object.assign(box.style,{left:(x-w/2)+'px',top:(y-h/2)+'px',width:w+'px',height:h+'px'});box.hidden=false;
 };
 pad.onpointerup=e=>{
  if(drag?.id!==e.pointerId)return;
  const region=rect(e);stop();
  if(Math.max(region.w,region.h)<7)return;
  const {center,d,half,q}=dragTarget(stage,region);
  pose(stage,center,d,half,q);
 };
 pad.onpointercancel=pad.onlostpointercapture=stop;
 return {stop,cancel:()=>{if(pad.hidden)return false;stop();return true}};
}

// The timeline is local to one drawing. It does not restore estimates,
// inspection records or the user's list of saved section planes.
export class ViewTrail {
 constructor(max=32){this.max=max;this.reset()}
 reset(){this.entries=[];this.index=-1}
 get back(){return this.index>0}
 get next(){return this.index<this.entries.length-1}
 get context(){return this.entries[this.index]?.context}
 record(view,context){
  const signature=JSON.stringify(view,(_,n)=>typeof n==='number'?+n.toPrecision(10):n);
  if(signature===this.entries[this.index]?.signature)return;
  this.entries.splice(++this.index,Infinity,{signature,view,context});
  if(this.entries.length>this.max){this.entries.shift();--this.index}
 }
 step(amount){
  const i=this.index+amount;
  if(!this.entries[i])return null;
  this.index=i;return this.entries[i].view;
 }
}
export function splitDocks(settings,remember){
 for(const [id,prop,lo,hi,sign] of [['tree','left',228,525,1],['side','right',306,540,-1]]){
  const elem=document.getElementById(id),grip=elem.querySelector('.split-grip');
  let start;
  function set(value){
   if(Number.isFinite(value)){
    settings[prop]=clip(Math.round(value),lo,hi);
    elem.style.setProperty('--dock-size',settings[prop]+'px');
   }else{delete settings[prop];elem.style.removeProperty('--dock-size')}
   grip.setAttribute('aria-valuenow',String(settings[prop]||elem.offsetWidth));
  }
  set(settings[prop]);
  grip.onpointerdown=e=>{
   if(e.button||start)return;
   e.preventDefault();start={x:e.clientX,w:elem.offsetWidth};
   grip.setPointerCapture(e.pointerId);
  };
  grip.onpointermove=e=>{if(start)set(start.w+sign*(e.clientX-start.x))};
  grip.onlostpointercapture=()=>{if(start){start=null;remember()}};
  grip.ondblclick=()=>{set(null);remember()};
  grip.onkeydown=e=>{
   if(!['ArrowLeft','ArrowRight','Home'].includes(e.key))return;
   e.preventDefault();e.stopPropagation();
   set(e.key==='Home'?null:elem.offsetWidth+(e.key==='ArrowLeft'?-1:1)*sign*16);remember();
  };
 }
}
