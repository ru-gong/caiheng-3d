import * as T from 'three';

// A small, locally generated light probe gives metal broad reflections without
// introducing files, an HDR decoder or per-frame shadow maps for the assembly.
function lightProbe(renderer){
 const room=new T.Scene();
 room.background=new T.Color(0x79838f);
 const wall=(x,y,z,w,h,r,g,b)=>{
   const m=new T.MeshBasicMaterial({color:new T.Color(r,g,b),side:T.DoubleSide});
   const panel=new T.Mesh(new T.PlaneGeometry(w,h),m);
   panel.position.set(x,y,z);panel.lookAt(0,0,0);room.add(panel);
 };
 wall(-2.4,1.6,2.7,2,5,2.86,2.72,2.53);
 wall(2.4,1.3,1.4,1.2,4.1,1.52,1.69,1.86);
 wall(-2,.5,-1.9,.63,4,2.9,3,3.3);
 wall(0,3,-.5,4,3.5,1.72,1.83,1.95);
 wall(2.1,.5,-2.3,2.5,5,1.4,1.45,1.5);
 wall(0,-2,.3,5,5,.43,.48,.53);
 wall(0,.1,3.25,2.9,1.4,.072,.095,.118);
 const generator=new T.PMREMGenerator(renderer);
 try{return generator.fromScene(room,.038,.01,20)}
 finally{
  generator.dispose();
  room.children.forEach(m=>{m.geometry.dispose();m.material.dispose()});
 }
}

// STEP and Creo geometry has no reliable optical finish. Use the same
// neutral finish as createStepScene, without assigning a material grade.
const defaultFinish={metalness:.25,roughness:.55};

export function productStudio(stage){
 const levels=stage.lights.map(l=>l.intensity);
 let probe=null,enabled=false,attempted=false;
 function activate(show){
   if(enabled===show)return;
   enabled=show;
   if(show&&!attempted){
     attempted=true;
     if(stage.renderer.extensions.has('EXT_color_buffer_float')||stage.renderer.extensions.has('EXT_color_buffer_half_float')){
       try{probe=lightProbe(stage.renderer)}
       catch(e){console.warn('Studio reflections unavailable',e)}
     }
   }
   const values=enabled&&probe?[.23,.78,.28,.39]:levels;
   stage.lights.forEach((l,i)=>l.intensity=values[i]);
   stage.canvas.classList.toggle('studio-mode',enabled);
   stage.canvas.style.background=enabled?'radial-gradient(ellipse at 49% 66%, #edf0f3 0%, #d8dfe5 58%, #bfccd6 100%)':'';
 }
 function material(p,bias){
   const {roughness,metalness}=p.finish??defaultFinish;
   // Different GLB primitives can have the same material name. Cache only
   // by the rendered attributes, including the coplanar surface offset.
   const color=p.displayColor.getHex();
   const key=['studio',color,roughness,metalness,bias].join(':');
   if(stage.materials.has(key))return stage.materials.get(key);
   const mat=new T.MeshStandardMaterial({
     color,roughness,metalness:probe?metalness:Math.min(.3,metalness),
     side:T.DoubleSide,envMap:probe?.texture||null,envMapIntensity:.92,
     polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:bias,
     clippingPlanes:stage.plane?[stage.plane]:null
   });
   stage.materials.set(key,mat);return mat;
 }
 function dispose(){
   activate(false);
   // The render target owns the environment map shared by all finishes.
   for(const [key,m] of stage.materials)if(key.startsWith('studio:'))m.envMap=null;
   probe?.dispose();
 }
 return {activate,material,dispose};
}
