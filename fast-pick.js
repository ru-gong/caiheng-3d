import {Box3,BufferAttribute,Matrix4,Mesh,Ray} from './vendor/three/build/three.module.js';
import {pickMeshSafe} from './inspect-ray.js';
import {pickFaces} from './pick-tree.js';

const box=new Box3(),inv=new Matrix4(),local=new Ray();
export function indexedPick(raycaster,mesh,tree){
 const g=mesh.geometry;
 if(!tree||Array.isArray(mesh.material)||g.drawRange.start!==0||g.drawRange.count!==Infinity||
   mesh.isSkinnedMesh||mesh.isInstancedMesh||Object.keys(g.morphAttributes).length)return pickMeshSafe(raycaster,mesh);
 if(!mesh.layers.test(raycaster.layers))return [];
 inv.copy(mesh.matrixWorld).invert();local.copy(raycaster.ray).applyMatrix4(inv);
 const subset=pickFaces(tree,local,box);
 if(!subset.length)return [];
 if(subset.length*2>=tree.order.length)return pickMeshSafe(raycaster,mesh);
 const raw=g.index,arr=new Uint32Array(subset.length*3);
 for(let i=0;i<subset.length;i++){
  const id=subset[i]*3;
  for(let k=0;k<3;k++)arr[i*3+k]=raw?raw.getX(id+k):id+k;
 }
 const slim=Object.create(g);
 slim.index=new BufferAttribute(arr,1);
 const proxy=new Mesh(slim,mesh.material);
 proxy.layers.mask=mesh.layers.mask;proxy.matrixWorld.copy(mesh.matrixWorld);
 const hits=pickMeshSafe(raycaster,proxy);
 for(const hit of hits){hit.object=mesh;hit.faceIndex=subset[hit.faceIndex]}
 // Preserve the stable original traversal for equal-distance shared edges.
 if(hits.length>1)hits.sort((a,b)=>a.distance-b.distance||a.faceIndex-b.faceIndex);
 return hits;
}
function positionCopy(attr){
 if(attr.array instanceof Float32Array&&!attr.normalized&&!attr.isInterleavedBufferAttribute&&attr.itemSize===3)return attr.array.slice();
 const p=new Float64Array(attr.count*3);
 for(let j=0;j<attr.count;j++){
  p[j*3]=attr.getX(j);p[j*3+1]=attr.getY(j);p[j*3+2]=attr.getZ(j);
 }
 return p;
}
export class PickIndex{
 constructor(){this.cache=new WeakMap();this.bytes=0}
 clear(){
  clearTimeout(this.timer);this.worker?.terminate();this.worker=null;
  this.cache=new WeakMap();this.bytes=0;this.count=0;
 }
 load(parts){
  this.clear();
  const used=new Set(),list=[];
  for(const part of parts){
   const g=part.mesh.geometry;
   if(part.tris<2400||part.tris>3800000||used.has(g)||g.attributes.position.count>6e6)continue;
   used.add(g);list.push(part);
  }
  if(!list.length)return;
  list.sort((a,b)=>a.tris-b.tris);
  let worker,job,capacity=(navigator.deviceMemory||8)<5?35:112;
  const retire=()=>{worker?.terminate();worker=this.worker=null;job=null;list.length=0};
  const next=()=>{
   if(!list.length||this.bytes>=capacity*1048576){retire();return}
   job=list.pop().mesh.geometry;
   try{
    const p=positionCopy(job.attributes.position),idx=job.index?.array.slice();
    worker.postMessage({p,idx},idx?[p.buffer,idx.buffer]:[p.buffer]);
   }catch{retire()}
  };
  this.timer=setTimeout(()=>{
   try{
    worker=this.worker=new Worker(new URL('./pick-worker.js',import.meta.url),{type:'module'});
    worker.onerror=e=>{e.preventDefault();if(this.worker===worker)retire()};
    worker.onmessage=({data:tree})=>{
     if(worker!==this.worker)return;
     if(tree){
      this.cache.set(job,tree);this.bytes+=tree.boxes.byteLength+tree.order.byteLength;this.count++;
     }
     next();
    };
    next();
   }catch{retire()}
  },120);
 }
 pick(caster,mesh){return indexedPick(caster,mesh,this.cache.get(mesh.geometry))}
}
