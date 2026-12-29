import {Vector3 as V} from './vendor/three/build/three.module.js';
import {fmt} from './ui.js';
const clip=(v,a,b)=>Math.max(a,Math.min(v,b));
export function cutMotion(app,inspect,panel,bar,enabled){
 const grip=bar.querySelector('[data-move]'),dot=bar.querySelector('[data-arrow]');
 let drag=null,roller=null,range=null;
 const ctrl=key=>panel.querySelector('[data-sec="'+key+'"]');
 const pos=()=>inspect.sectionPosition();
 const number=v=>+v.toFixed(5);
 function move(p,value,commit=true){
  const val=clip(number(value),p.min,p.max);
  return inspect.moveSection(val,commit,p.id);
 }
 function direction(p){
  const v=new V(...p.n).applyQuaternion(app.camera.quaternion.clone().invert());
  const len=Math.hypot(v.x,v.y);
  const anchor=new V(...p.anchor).sub(app.camera.position);
  const depth=-anchor.applyQuaternion(app.camera.quaternion.clone().invert()).z;
  const px=2*app.camera.halfHeight(depth>0?depth:app.controls.getDistance())/app.h;
  // When looking down the section normal, the projected axis has no stable
  // direction. Use a vertical depth gesture along the positive normal.
  return len>.22?{x:v.x/len,y:-v.y/len,scale:px/len}:{x:0,y:-1,scale:px};
 }
 function draw(){
  const p=app.plane&&enabled()?pos():null;
  bar.hidden=!p;
  if(!p)return;
  const {x,y}=drag||direction(p);
  const k=p.n.findIndex(v=>Math.abs(v)>.9999999);
  const label=(k<0?'斜面':(p.n[k]<0?'−':'')+'XYZ'[k])+'　'+fmt(p.offset,4)+' mm';
  const target=bar.querySelector('output');
  if(target.textContent!==label)target.textContent=label;
  grip.setAttribute('aria-valuenow',p.offset);grip.setAttribute('aria-valuemin',p.min);grip.setAttribute('aria-valuemax',p.max);
  grip.setAttribute('aria-valuetext',label);
  dot.style.transform='rotate('+Math.atan2(y,x)+'rad)';
  bar.querySelector('[data-cut=flip]').setAttribute('aria-pressed',p.flip);
  bar.querySelector('[data-cut=sheet]').disabled=ctrl('sheet').disabled;
  for(const b of bar.querySelectorAll('[data-step]'))b.disabled=+b.dataset.step>0?p.offset>=p.max:p.offset<=p.min;
 }
 function release(cancel=false){
  const start=drag||range;if(!start)return false;
  drag=range=null;clearTimeout(roller);roller=null;
  bar.classList.remove('moving');
  if(pos()?.id===start.id)move(start,cancel?start.offset:pos().offset,true);
  return true;
 }
 function nudge(delta,precise=false){
  const p=pos();if(!p||drag)return;
  if(!range)range={...p};
  move(range,p.offset+delta*(precise?.1:1),false);
  clearTimeout(roller);roller=setTimeout(release,170);
 }
 grip.onpointerdown=e=>{
  if(e.button||!pos()||drag)return;
  release();
  const p=pos();drag={...p,...direction(p),lastX:e.clientX,lastY:e.clientY,value:p.offset};
  bar.classList.add('moving');grip.setPointerCapture(e.pointerId);drag.pointer=e.pointerId;
 };
 grip.onpointermove=e=>{
  const g=drag;if(!g||e.pointerId!==g.pointer)return;
  const d=(e.clientX-g.lastX)*g.x+(e.clientY-g.lastY)*g.y;
  g.lastX=e.clientX;g.lastY=e.clientY;
  g.value=clip(g.value+d*g.scale*(e.shiftKey?.1:1),g.min,g.max);
  move(g,g.value,false);
 };
 grip.onlostpointercapture=()=>{if(drag)release()};
 grip.onpointercancel=()=>release(true);
 grip.onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home'].includes(e.key))return;
  e.preventDefault();e.stopPropagation();
  if(e.key==='Home'){release();if(pos())move(pos(),0);return}
  nudge(e.key==='ArrowLeft'||e.key==='ArrowDown'?-1:1,e.shiftKey);
 };
 grip.ondblclick=()=>{release();if(pos())move(pos(),0)};
 bar.onclick=e=>{
  const b=e.target.closest('button');
  if(!b)return;
  if(b.dataset.step)nudge(Number(b.dataset.step),e.shiftKey);
  if(b.dataset.cut){release();ctrl(b.dataset.cut)?.click()}
 };
 function wheel(e){
  if(!app.plane||!enabled()||drag||!e.deltaY)return;
  if(e.currentTarget!==bar&&!e.altKey)return;
  e.preventDefault();e.stopImmediatePropagation();
  nudge(e.deltaY>0?-1:1,e.shiftKey);
 }
 bar.addEventListener('wheel',wheel,{passive:false});
 app.canvas.addEventListener('wheel',wheel,{capture:true,passive:false});
 return {draw,finish:()=>release(false),cancel:()=>release(true)};
}
