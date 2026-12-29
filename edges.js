import * as T from 'three';
export function edgeLayer(invalidate,notify){
 let last=0,scheduled=0;
 let worker,queue=[],pending=false,gen=0,enabled=true,byId=new Map(),cache=new Map(),plane=null;
 const ink=new T.LineBasicMaterial({color:0x1d3548,transparent:true,opacity:.85,depthWrite:false});
 const focus=new T.LineBasicMaterial({color:0x512e16,transparent:true,opacity:.97,depthWrite:false});
 const lineMat=[ink,focus];
 function attach(p,geo){
   const line=new T.LineSegments(geo,ink);line.renderOrder=3;line.frustumCulled=true;line.matrixAutoUpdate=false;
   line.raycast=()=>{};p.mesh.add(line);p.line=line;line.material=p.selected?focus:ink;line.visible=enabled&&!p.faded;
 }
 function next(){
   if(pending||!worker||!enabled)return;
   const jobs=[],transfers=[];let faces=0;
   while(queue.length&&jobs.length<70&&faces<110000){
     const p=queue.pop(),geom=p.mesh.geometry;
     if(cache.has(geom)||!p.mesh.visible)continue;
     const attr=geom.attributes.position;
     if(p.tris>3200000){p.tooLarge=true;notify('超大单件暂用实体着色。可用较低网格精度重开。');continue}
     const xyz=new Float32Array(attr.count*3);
     if(!attr.isInterleavedBufferAttribute&&!attr.normalized)xyz.set(attr.array);
     else for(let i=0;i<attr.count;i++){xyz[i*3]=attr.getX(i);xyz[i*3+1]=attr.getY(i);xyz[i*3+2]=attr.getZ(i)}
     const idx=geom.index?.array.slice();transfers.push(xyz.buffer);if(idx)transfers.push(idx.buffer);
     jobs.push({xyz,idx,id:p.id,angle:26});faces+=p.tris;cache.set(geom,null);
   }
   if(jobs.length){pending=true;worker.postMessage(jobs,transfers)}
 }
 function clear(){
   clearTimeout(scheduled);scheduled=last=0;gen++;worker?.terminate();worker=null;pending=false;queue=[];byId.clear();
   for(const geo of cache.values())geo?.dispose();
   cache.clear();
 }
 function load(parts){
   clear();const id=gen;
   worker=new Worker(new URL('./edge-worker.js',import.meta.url));
   worker.onmessage=({data})=>{
     if(gen!==id)return;
     pending=false;
     for(const row of data){
       if(row.error)notify('部分轮廓未算出，已保留实体。');
       const p=byId.get(row.id),geom=p.mesh.geometry,geo=new T.BufferGeometry();
       geo.setAttribute('position',geom.attributes.position);geo.setIndex(new T.BufferAttribute(row.index,1));
       geo.boundingSphere=geom.boundingSphere;cache.set(geom,geo);
       for(const part of p.sharing)attach(part,geo);
     }
     next();
     // Batch initial outline updates. A full multi-million-face repaint on
     // every worker message would compete with interactive frames.
     if(!pending||performance.now()-last>78||data.some(row=>byId.get(row.id)?.selected)){
       clearTimeout(scheduled);scheduled=0;last=performance.now();invalidate();
     }else if(!scheduled)scheduled=setTimeout(()=>{
       scheduled=0;last=performance.now();invalidate();
     },80);
   };
   worker.onerror=()=>{clear();notify('轮廓计算失败，可继续使用实体着色')};
   const instances=new Map();
   for(const p of parts){
     const g=p.mesh.geometry;
     if(!instances.has(g))instances.set(g,[]);
     p.sharing=instances.get(g);p.sharing.push(p);byId.set(p.id,p);
   }
   refresh();
 }
 function prioritize(p){
   if(!worker||!enabled||!p.mesh.visible||cache.has(p.mesh.geometry)||p.tooLarge)return;
   queue.push(p);next();
 }
 function refresh(){
   if(!worker||!enabled)return;
   queue=[...byId.values()].filter(p=>!cache.has(p.mesh.geometry)&&p.mesh.visible&&!p.tooLarge).sort((a,b)=>(a.selected-b.selected)||a.radius-b.radius);next();
 }
 function mode(value){
   enabled=value;
   for(const p of byId.values())if(p.line)p.line.visible=enabled&&!p.faded;
   refresh();
 }
 function clip(value){plane=value;for(const mat of lineMat){mat.clippingPlanes=plane?[plane]:null;mat.needsUpdate=true}}
 function highlight(p){if(p.line){p.line.material=p.selected?focus:ink;p.line.visible=enabled&&!p.faded}}
 return {load,clear,mode,clip,highlight,refresh,prioritize};
}
