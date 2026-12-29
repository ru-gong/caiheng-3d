// A separate bridge for a file the user explicitly pairs. Compare coordinates
// in local mm before applying a single original assembly placement. Never fit,
// scale, re-center or mirror a supplier's STEP to force a match.
import {measureMesh} from './procurement-geometry.js';
import {qualify} from './volume-control.js';
const requireMatch=(ok,reason)=>{if(!ok)throw Error(reason)};
const finite=v=>Number.isFinite(v)&&Math.abs(v)<1e9;
const I=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
function lineIndex(lines){
 const ids=Uint32Array.from({length:lines.length/6},(_,i)=>6*i);
 function build(lo,hi,depth){
   const b=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
   for(let i=lo;i<hi;i++){
     const at=ids[i];
     for(let k=0;k<3;k++){
       const a=lines[at+k],c=lines[at+k+3];
       b[k]=Math.min(b[k],a,c);b[k+3]=Math.max(b[k+3],a,c);
     }
   }
   const node={b,lo,hi};
   if(hi-lo>12){
     let axis=0;
     for(let k=1;k<3;k++)if(b[k+3]-b[k]>b[axis+3]-b[axis])axis=k;
     const split=(b[axis]+b[axis+3])*.5;
     let mid=lo;
     for(let i=lo;i<hi;i++){
       const at=ids[i];
       if(lines[at+axis]+lines[at+axis+3]<2*split){
         ids[i]=ids[mid];ids[mid++]=at;
       }
     }
     if(depth>25||mid<=lo+(hi-lo)*.05||mid>=hi-(hi-lo)*.05)mid=(lo+hi)>>1;
     node.l=build(lo,mid,depth+1);node.r=build(mid,hi,depth+1);
   }
   return node;
 }
 const root=build(0,ids.length,0);
 let budget=30000000;
 function distance(x,y,z){
   let best=Infinity;
   const bound=({b})=>{
     const a=Math.max(0,b[0]-x,x-b[3]),d=Math.max(0,b[1]-y,y-b[4]),c=Math.max(0,b[2]-z,z-b[5]);
     return a*a+d*d+c*c;
   };
   function visit(node){
     if(--budget<0)throw Error('边线核对量过大，请单独核对原图');
     if(node.l){
       const a=bound(node.l),b=bound(node.r);
       if(a<b){if(a<best)visit(node.l);if(b<best)visit(node.r)}
       else{if(b<best)visit(node.r);if(a<best)visit(node.l)}
       return;
     }
     for(let i=node.lo;i<node.hi;i++){
       const k=ids[i],a=x-lines[k],b=y-lines[k+1],c=z-lines[k+2];
       const u=lines[k+3]-lines[k],v=lines[k+4]-lines[k+1],w=lines[k+5]-lines[k+2];
       const t=Math.max(0,Math.min(1,(a*u+b*v+c*w)/(u*u+v*v+w*w||1)));
       const q=a-u*t,r=b-v*t,s=c-w*t;
       best=Math.min(best,q*q+r*r+s*s);
     }
   }
   visit(root);
   return Math.sqrt(best);
 }
 return distance;
}
function maximumGap(from,to,limit){
 const nearest=lineIndex(to);
 let max=0;
 for(let i=0;i<from.length;i+=6){
   for(const t of [0,.5,1]){
     const d=nearest(from[i]*(1-t)+from[i+3]*t,from[i+1]*(1-t)+from[i+4]*t,from[i+2]*(1-t)+from[i+5]*t);
     requireMatch(d<=limit,'边线不符，抽样距离 '+Number(d.toFixed(4))+' mm 超过 '+Number(limit.toFixed(4))+' mm');
     max=Math.max(max,d);
   }
 }
 return max;
}
export function validateFill({faces,edges,reference,local,validation,cad}){
 for(const lines of [edges,reference])requireMatch(lines instanceof Float32Array&&lines.length>=18&&lines.length<=600000&&lines.length%6===0&&lines.every(finite),'双向比对需要两套有效边线，各限十万段');
 requireMatch(Array.isArray(local)&&local.length===6&&local.every(finite),'无法核对原件局部包络');
 requireMatch(faces instanceof Float32Array&&faces.length>=36&&faces.length%9===0&&faces.length<=4500000&&faces.every(finite),'限 50 万三角面以内的单个实体');
 requireMatch(cad?.kind==='solid'&&cad.original>0&&cad.original===cad.faces&&!cad.missing&&cad.volume>0&&!cad.pending,'STEP 的实体或积分检查未通过');
 const measured=measureMesh({p:faces,m:I});
 const result=qualify(measured,cad);
 requireMatch(result.volume&&!result.problem,'STEP 待核 · '+(result.problem||'体积无效'));
 const box=[...measured.b.min,...measured.b.max];
 const dims=local.slice(3).map((v,k)=>v-local[k]);
 requireMatch(dims.every(v=>v>0),'原件缺少可比的空间范围');
 const span=Math.hypot(...dims);
 // Screening limits in mm, deliberately bounded for tiny hardware. These
 // thresholds are for correspondence, not manufacturing acceptance.
 const tol=Math.max(.015,Math.min(.2,span*.0015));
 let gap=0;
 for(let k=0;k<6;k++){
   const d=Math.abs(box[k]-local[k]);
   gap=Math.max(gap,d);
   requireMatch(d<=Math.min(tol,.02+dims[k%3]*.005),'局部包络不一致，请核对坐标原点、单位与保存版本');
 }
 if(validation&&!validation.caution){
   if(validation.mm3>0)requireMatch(Math.abs(cad.volume/validation.mm3-1)<=.02,'与原件历史体积相差超过 2%');
   if(validation.mm2>0)requireMatch(Math.abs(measured.area/validation.mm2-1)<=.02,'与原件历史面积相差超过 2%');
 }
 const maxWire=Math.max(maximumGap(reference,edges,tol),maximumGap(edges,reference,tol));
 return {box,gap,tol,maxWire,samples:(edges.length+reference.length)/2,mm2:measured.area,mm3:cad.volume,mesh:measured.volume};
}
