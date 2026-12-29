import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';

// Keep the old Stage and review untouched until the replacement model is ready.
export function wirePreview(host,vertices,info){
 let geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.BufferAttribute(vertices,3));
 geometry.computeBoundingBox();
 const box=geometry.boundingBox;
 const target=box.getCenter(new T.Vector3()),size=box.getSize(new T.Vector3()),radius=size.length()/2;
 if(!(radius>0)){geometry.dispose();return null}
 const renderer=new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'});
 renderer.setPixelRatio(Math.min(1.5,devicePixelRatio||1));
 const material=new T.LineBasicMaterial({color:0x264b60,transparent:true,opacity:.84,depthWrite:false});
 const scene=new T.Scene(),lines=new T.LineSegments(geometry,material);scene.add(lines);
 const camera=new T.PerspectiveCamera(27,1,.0001*radius,radius*100);
 host.classList.add('wire');
 const div=document.createElement('section');
 div.className='pendingModel';
 div.innerHTML='<div class="previewTitle"><b>三维边线预览</b><span></span></div><div class="previewBar"><span>拖动旋转　滚轮缩放　右键平移</span><button type="button">回到初始视角</button></div>';
 const label=state=>{
   div.querySelector('.previewTitle b').textContent=state.quick?'快速轮廓':'三维边线预览';
   div.querySelector('.previewTitle span').textContent=(state.quick?'局部边线 · ':state.light?'轻量预览 · ':'')+(state.edges||0).toLocaleString('zh-CN')+' 条边'+(!state.quick&&state.omitted?' · '+state.omitted+' 条边暂未展示':'')+'　·　着色完成后可量测';
 };
 label(info);
 const canvas=renderer.domElement;
 canvas.setAttribute('aria-label','可旋转的三维边线预览');div.prepend(canvas);host.prepend(div);
 const controls=new OrbitControls(camera,canvas);
 controls.enableDamping=false;controls.zoomToCursor=true;
 controls.minDistance=radius*.001;controls.maxDistance=radius*40;
 let touched=false,frame=0,ended=false;
 const draw=()=>{if(!ended)renderer.render(scene,camera);frame=0};
 const refresh=()=>{if(!frame&&!ended)frame=requestAnimationFrame(draw)};
 const fit=()=>{
   const back=new T.Vector3(.91,.62,1.19).normalize();
   const right=new T.Vector3().crossVectors(camera.up,back).normalize();
   const up=new T.Vector3().crossVectors(back,right).normalize();
   const ty=Math.tan(T.MathUtils.degToRad(13.5)),tx=ty*camera.aspect;
   let d=0;
   for(let i=0;i<8;i++){
     const v=new T.Vector3((i&1?1:-1)*size.x/2,(i&2?1:-1)*size.y/2,(i&4?1:-1)*size.z/2);
     d=Math.max(d,back.dot(v)+1.13*Math.max(Math.abs(v.dot(right))/tx,Math.abs(v.dot(up))/ty));
   }
   controls.target.copy(target);camera.position.copy(target).addScaledVector(back,d);
   controls.update();touched=false;refresh();
 };
 const resize=()=>{
   const w=Math.max(2,div.clientWidth),h=Math.max(2,div.clientHeight);
   renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();
   if(!touched)fit();refresh();
 };
 controls.addEventListener('change',refresh);
 controls.addEventListener('start',()=>touched=true);
 div.querySelector('button').onclick=fit;
 const watcher=new ResizeObserver(resize);
 watcher.observe(div);resize();cancelAnimationFrame(frame);draw();
 return {replace(vertices,next){
   if(ended||next.quick)return false;
   // Do not regress a detailed first view to a thinner repeated-part sample.
   if(info.quick&&next.light&&next.omitted>0&&next.edges<info.edges)return false;
   const updated=new T.BufferGeometry();
   updated.setAttribute('position',new T.BufferAttribute(vertices,3));
   updated.computeBoundingBox();
   const center=updated.boundingBox.getCenter(new T.Vector3()),dim=updated.boundingBox.getSize(new T.Vector3());
   if(dim.length()<1e-8){updated.dispose();return false}
   geometry.dispose();geometry=updated;lines.geometry=geometry;label(next);info=next;
   if(!touched){target.copy(center);size.copy(dim);fit()}
   refresh();return true;
 },end(app,model){
   if(ended)return;
   ended=true;watcher.disconnect();cancelAnimationFrame(frame);
   if(touched&&app&&model){
     const old=camera.position.clone().sub(controls.target);
     const back=old.clone().normalize(),right=new T.Vector3().crossVectors(camera.up,back).normalize(),up=new T.Vector3().crossVectors(back,right);
     // Preserve the user's relative zoom even when the side panels appear.
     // A pure aspect ratio incorrectly shrinks tall, portrait assemblies.
     const fitDistance=cam=>{
       const slope=Math.tan(T.MathUtils.degToRad(cam.fov)*.5),v=new T.Vector3();
       let d=0;
       for(let i=0;i<8;i++){
         v.set((i&1?.5:-.5)*model.size.x,(i&2?.5:-.5)*model.size.y,(i&4?.5:-.5)*model.size.z);
         d=Math.max(d,v.dot(back)+1.13*Math.max(Math.abs(v.dot(up))/slope,Math.abs(v.dot(right))/(slope*cam.aspect)));
       }
       return d;
     };
     const distance=old.length()*fitDistance(app.camera)/Math.max(1e-9,fitDistance(camera));
     const compatible=target.distanceTo(model.center)<radius*.25&&model.radius>radius*.5&&model.radius<radius*2;
     if(compatible){
       app.controls.target.copy(controls.target);
       app.camera.position.copy(controls.target).addScaledVector(old.normalize(),distance);
       if(app.camera.isOrthographicCamera)app.camera.setHalfHeight(distance*app.camera.slope);
       app.controls.update();app.request();
     }
   }
   controls.dispose();geometry.dispose();material.dispose();renderer.dispose();renderer.forceContextLoss();
   div.remove();host.classList.remove('wire');
 }};
}

// The preview and final parser consume the same immutable source in parallel.
// Early completion, cancellation and errors all release the optional worker.
export function beginOutline(file,signal,onPreview){
 let worker=null,deadline;
 function stop(){
   signal?.removeEventListener('abort',stop);
   worker?.terminate();worker=null;
   clearTimeout(deadline);
 }
 const mem=navigator.deviceMemory,cores=navigator.hardwareConcurrency;
 if(!onPreview||signal?.aborted||typeof Worker!=='function'||!(file instanceof Blob)||
   file.size<8*1024*1024||file.size>640*1024*1024||cores&&cores<4||
   mem&&mem<=4&&file.size>80*1024*1024)return stop;
 try{
   worker=new Worker(new URL('./step-sketch-worker.js',import.meta.url),{type:'module'});
   worker.onerror=worker.onmessageerror=e=>{e.preventDefault?.();stop()};
   worker.onmessage=({data})=>{
     if(!worker||signal?.aborted)return;
     stop();
     if(data?.vertices instanceof Float32Array&&data.vertices.length%6===0&&data.info?.quick){
       try{onPreview(data.vertices,data.info)}catch{}
     }
   };
   signal?.addEventListener('abort',stop,{once:true});
   deadline=setTimeout(stop,Math.min(14000,3000+file.size/42000));
   worker.postMessage(file);
 }catch{stop()}
 return stop;
}
