// Orthogonal material union. The mesh of a finished part only constrains the
// smallest possible constant section. The die, tolerances and stock are inputs.
import {union,difference,area,areaPaths,inflatePaths,JoinType,EndType,FillRule} from './vendor/clipper2/clipper2.mjs';
const sum=paths=>union(paths,FillRule.NonZero);
const toMM=(a,s)=>a/(s*s);
export function unionSection({meshes,b,dims}){
 const [width,height,length]=dims;
 if(!(width>0&&height>0&&length>0))throw Error('该方向没有完整三维跨度。');
 const scale=Math.min(100000,Math.floor(20000000/Math.max(width,height)));
 if(scale<10||Math.min(width,height)*scale<100)throw Error('跨度超出截面解析范围。');
 const [cx,cy]=[b.min[0]+width/2,b.min[1]+height/2];
 let groups=[],chunk=[],num=0;
 // Group union keeps coincident edges on long features from causing a huge
 // single event list. Front and back are BOTH included, always same winding.
 const flush=()=>{if(chunk.length){groups.push(sum(chunk));chunk=[]}};
 for(const {v,i} of meshes){
  const n=i?.length??v.length/3,points=new Array(v.length/3);
  function point(j){
   return points[j]??(points[j]={x:Math.round((v[3*j]-cx)*scale),y:Math.round((v[3*j+1]-cy)*scale)});
  }
  for(let k=0;k<n;k+=3){
   const a=point(i?i[k]:k),d=point(i?i[k+1]:k+1),c=point(i?i[k+2]:k+2);
   const turn=(d.x-a.x)*(c.y-a.y)-(d.y-a.y)*(c.x-a.x);
   if(!turn)continue;
   if(++num>280000)throw Error('投影细节超过 28 万面，请用简化单件或提供毛坯图。');
   chunk.push(turn>0?[a,d,c]:[a,c,d]);
   if(chunk.length===1200)flush();
  }
 }
 flush();
 while(groups.length>1){
   const next=[];
   for(let k=0;k<groups.length;k+=4)next.push(sum(groups.slice(k,k+4).flat()));
   groups=next;
 }
 const paths=(groups[0]||[]).filter(path=>Math.abs(area(path))>Math.max(1,1e-5*scale*scale));
 const section=toMM(areaPaths(paths),scale);
 if(!(section>0&&section<=width*height*1.0005))throw Error('覆盖截面异常，请核对原图。');
 if(paths.length>2000||paths.reduce((n,p)=>n+p.length,0)>45000)throw Error('投影有太多碎片，请使用净化的单件。');
 const pockets=[];
 let bodies=0;
 for(const [idx,path] of paths.entries()){
   const value=toMM(area(path),scale);
   if(value>0){if(value>1e-5)bodies++;continue}
   if(value>=-1e-5)continue;
   const x=path.map(p=>p.x),y=path.map(p=>p.y);
   pockets.push({idx,area:-value,x:(Math.min(...x)+Math.max(...x))/2/scale,y:(Math.min(...y)+Math.max(...y))/2/scale});
 }
 pockets.sort((a,b)=>b.area-a.area||a.x-b.x||a.y-b.y);
 return {paths,scale,section,pockets,bodies,center:b.min.map((x,k)=>x+dims[k]/2)};
}
const cache=new WeakMap();
// Hole ids are sorted by area and position. The 3-argument form retains the
// former equal offsets. Open channels are part of the outside boundary.
export function designSection(shape,mask=0,outerSkin=0,innerSkin=outerSkin,arcTol=.001){
 if(!shape)return null;
 const {pockets,scale,section}=shape;
 if(!Number.isInteger(mask)||mask<0||mask>=2**Math.min(30,pockets.length)||
   ![outerSkin,innerSkin].every(n=>Number.isFinite(n)&&n>=0&&n<=100&&n*scale<20000000))return null;
 const last=cache.get(shape);
 if(last&&last.arcTol===arcTol&&last.mask===mask&&last.outerSkin===outerSkin&&last.innerSkin===innerSkin)return last;
 const removed=new Set(pockets.filter((h,k)=>k<30&&mask&(1<<k)).map(h=>h.idx));
 let paths=shape.paths;
 if(removed.size)paths=sum(paths.filter((_,i)=>!removed.has(i)));
 const offset=(loops,delta)=>delta&&loops.length?inflatePaths(loops,delta*scale,JoinType.Round,EndType.Polygon,2,Math.max(1,scale*arcTol)):loops;
 if(outerSkin===innerSkin)paths=offset(paths,outerSkin);
 else{
  // Work on positively wound cavity regions as separate polygons. Shrink
  // them only after the selected holes have been made solid. A narrow
  // cavity can disappear entirely or split into several disconnected ones.
  const outside=offset(paths.filter(p=>area(p)>0),outerSkin);
  const voids=offset(paths.filter(p=>area(p)<0).map(h=>h.slice().reverse()),-innerSkin);
  paths=voids.length?difference(outside,voids,FillRule.NonZero):outside;
 }
 const value=toMM(areaPaths(paths),scale);
 if(!Number.isFinite(value)||value<section*.999999)return null;
 if((outerSkin||innerSkin)&&toMM(areaPaths(difference(shape.paths,paths,FillRule.NonZero)),scale)>Math.max(1e-5,section*1e-8))return null;
 const out={mask,arcTol,outerSkin,innerSkin,innerApplied:pockets.length>removed.size,paths,scale,section:value,filled:removed.size,holes:paths.filter(p=>area(p)<-scale*scale*.00001).length};
 cache.set(shape,out);
 return out;
}
export function axialPath(d){
 return d?.paths.map(loop=>loop.map((p,k)=>(k?'L':'M')+(p.x/d.scale).toFixed(5)+' '+(-p.y/d.scale).toFixed(5)).join('')+'Z').join('')||'';
}

// The candidate tube is coaxial with the projection's bounding box. An
// unbroken round bore can extend only to the nearest point of ANY edge,
// including the middle of a flat rib. Sampled vertex radii are not enough.
const radialCache=new WeakMap();
export function roundBounds(shape){
 if(radialCache.has(shape))return radialCache.get(shape);
 let outer=0,inner=Infinity,metal=false;
 for(const loop of shape.paths){
  let a=loop.at(-1);
  for(const b of loop){
   const dx=b.x-a.x,dy=b.y-a.y;
   outer=Math.max(outer,Math.hypot(b.x,b.y));
   const t=Math.max(0,Math.min(1,-(a.x*dx+a.y*dy)/(dx*dx+dy*dy||1)));
   inner=Math.min(inner,Math.hypot(a.x+t*dx,a.y+t*dy));
   if((a.y>0)!==(b.y>0)&&a.x-a.y*dx/dy>0)metal=!metal;
   a=b;
  }
 }
 const bounds={outer:2*outer/shape.scale,inner:metal||inner<=1?0:2*inner/shape.scale};
 radialCache.set(shape,bounds);return bounds;
}
export const stockKinds=['异形挤压','同心圆管','实心圆棒'];
export function stockSection(shape,p){
 const kind=+p.stockKind||0,outerSkin=+p.outerSkin,innerSkin=+p.innerSkin;
 if(![p.outerSkin,p.innerSkin].every(x=>x!==''&&x!=null&&+x>=0&&+x<=100))throw Error('请分别填写外形与内腔余量，未留余量填 0。');
 if(!kind)return designSection(shape,+p.fillMask,outerSkin,innerSkin);
 if(![1,2].includes(kind))throw Error('请检查料型与径向余量。');
 const {outer,inner}=roundBounds(shape);
 const min=outer+2*outerSkin,max=kind===1?inner-2*innerSkin:0;
 if(kind===1&&!(max>0))throw Error('投影中心有料或内孔已闭合。请改用圆棒或异形截面。');
 // A supplied OD/ID is the purchased nominal, not another offset.
 const od=p.stockOD===''||p.stockOD==null?min:+p.stockOD;
 const id=kind===2?0:p.stockID===''||p.stockID==null?max:+p.stockID;
 const fmt=x=>String(+x.toFixed(4));
 const eps=2/shape.scale;
 if(!(od>=min-eps&&od<=1e6))throw Error('外径不能包住全长轮廓，含余量约需 Ø'+fmt(min)+' mm 或以上。');
 if(kind===1&&!(id>0&&id<=max+eps))throw Error('内径过大会削掉筋或管壁，含余量约需 Ø'+fmt(max)+' mm 或以下。');
 if(od<=id||od-id<eps*8)throw Error('管壁过薄，请核对尺寸与单位。');
 const scale=Math.min(shape.scale,Math.floor(40000000/od));
 if(scale<10)throw Error('圆料直径超出支持范围。');
 // Charge by analytic annulus. For rendering and clipping use a conservative
 // outer tangent polygon and a bore inscribed in the circle.
 const n=2048,step=2*Math.PI/n;
 const ring=(diam,reverse)=>{
  const rad=reverse?diam*scale/2-1:(diam*scale/2+1)/Math.cos(step/2);
  return Array.from({length:n},(_,i)=>({x:Math.round(rad*Math.cos(i*step)),y:Math.round(rad*Math.sin((reverse?-i:i)*step))}));
 };
 const paths=[ring(od,false)];
 if(id)paths.push(ring(id,true));
 const section=Math.PI*(od-id)*(od+id)/4;
 if(Math.abs(areaPaths(paths)/scale**2-section)>.0001*section)throw Error('圆料近似轮廓精度不足，请用实际毛坯图。');
 return {paths,scale,section,kind,od,id,min,max,wall:(od-id)/2,outerSkin,innerSkin:kind===1?innerSkin:0,innerApplied:kind===1,holes:id?1:0,filled:0,mask:0};
}
