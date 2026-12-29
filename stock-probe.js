// Columns through the triangulated solids, in the same U,V,W coordinate
// system used for nesting. Never turn a 2-D footprint into a solid length.
const EPS=1e-7;
export const toLocal=(data,xyz)=>data.axes.map((a,j)=>a.reduce((s,c,i)=>s+c*xyz[i],0)-data.origin[j]);
export const toWorld=(data,p)=>data.origin.map((_,i)=>data.axes.reduce((s,a,j)=>s+a[i]*(p[j]+data.origin[j]),0));
export const directions=data=>data.axes.map(a=>{
 const index=a.findIndex(c=>c!==0);
 return {index,sign:a[index],name:'XYZ'[index]};
});
export function axialExtent(data,intervals){
 if(!intervals)return null;
 const sign=directions(data)[2].sign;
 const a=intervals.map(pair=>pair.map(w=>sign*(w+data.origin[2])));
 return sign>0?a:a.reverse().map(p=>p.reverse());
}
export const totalSpan=a=>a?a.reduce((s,[x,y])=>s+y-x,0):null;
function lineDistance(x,y,a,b,c,d){
 const u=c-a,v=d-b,t=Math.max(0,Math.min(1,((x-a)*u+(y-b)*v)/(u*u+v*v||1)));
 return Math.hypot(x-a-t*u,y-b-t*v);
}
// Pair signed crossings, not every triangle hit. Shared diagonals on a
// cap can produce two identical crossings. A tangent or a ray on a side
// wall has no unique inside/outside answer, so leave that row unmeasured.
export function axialIntervals({v,i},x,y){
 if(!Number.isFinite(x)||!Number.isFinite(y))throw Error('请填写取点坐标。');
 const hits=[],n=i?.length??v.length/3;
 for(let k=0;k<n;k+=3){
  const a=i?3*i[k]:3*k,b=i?3*i[k+1]:a+3,c=i?3*i[k+2]:a+6;
  const ax=v[a],bx=v[b],cx=v[c];
  if(x<Math.min(ax,bx,cx)-EPS||x>Math.max(ax,bx,cx)+EPS)continue;
  const ay=v[a+1],by=v[b+1],cy=v[c+1];
  if(y<Math.min(ay,by,cy)-EPS||y>Math.max(ay,by,cy)+EPS)continue;
  const dx=bx-ax,dy=by-ay,ux=cx-ax,uy=cy-ay,det=dx*uy-ux*dy;
  if(Math.abs(det)<=EPS*Math.max(Math.abs(dx),Math.abs(dy),Math.abs(ux),Math.abs(uy),EPS)){
   if(Math.min(lineDistance(x,y,ax,ay,bx,by),lineDistance(x,y,bx,by,cx,cy),lineDistance(x,y,cx,cy,ax,ay))<=EPS)return null;
   continue;
  }
  const u=((x-ax)*uy-(y-ay)*ux)/det,t=((y-ay)*dx-(x-ax)*dy)/det;
  if(u< -1e-9||t< -1e-9||u+t>1+1e-9)continue;
  hits.push({w:(1-u-t)*v[a+2]+u*v[b+2]+t*v[c+2],sign:Math.sign(det)});
 }
 hits.sort((a,b)=>a.w-b.w);
 const unique=[];
 for(const hit of hits){
  const last=unique.at(-1);
  if(last&&hit.w-last.w<=EPS){
   if(last.sign!==hit.sign)return null;
  }else{
   if(last?.sign===hit.sign)return null;
   unique.push(hit);
  }
 }
 if(unique.length%2)return null;
 const spans=[];
 for(let j=0;j<unique.length;j+=2)spans.push([unique[j].w,unique[j+1].w]);
 return spans;
}
// Axial intervals of the blank are known from its verified straight
// profile. Check all loops including voids and islands, plus grid error.
function blankIntervals({blank,scale},x,y){
 let inside=false;
 for(const loop of blank.loops){
  let [a,b]=loop.at(-1);
  for(const [c,d] of loop){
   if(lineDistance(x,y,a,b,c,d)<=Math.max(EPS,1/scale))return null;
   if((b>y)!==(d>y)&&x<a+(c-a)*(y-b)/(d-b))inside=!inside;
   a=c;b=d;
  }
 }
 return inside?[[blank.lo,blank.hi]]:[];
}
// Ordered, disjoint intervals in, disjoint intervals out. A null input
// carries ambiguity through subtraction instead of silently becoming air.
export function subtractSpans(a,b){
 if(!a||!b)return null;
 const out=[];
 let i=0;
 for(const [lo,hi] of a){
  let start=lo;
  while(i<b.length&&b[i][1]<=lo+EPS)i++;
  for(let j=i;j<b.length&&b[j][0]<hi-EPS;j++){
   const [l,r]=b[j];
   if(l>start+EPS)out.push([start,l]);
   start=Math.max(start,r);
   if(start>=hi-EPS)break;
  }
  if(start<hi-EPS)out.push([start,hi]);
 }
 return out;
}
export function columnMaterial(data,[x,y]){
 const old=axialIntervals(data.old.mesh,x,y),now=axialIntervals(data.now.mesh,x,y);
 const blank=blankIntervals(data,x,y);
 const add=subtractSpans(now,old),remove=subtractSpans(old,now);
 const before=subtractSpans(old,blank),after=subtractSpans(now,blank);
 const extra=subtractSpans(after,before);
 return {uv:[x,y],old,now,blank,add,remove,before,after,extra,uncertain:!old||!now||!blank};
}
// Offer a deliberate nearby check if a peak is on a seam or side wall.
// Do not move an entered probe automatically. Prefer a column witnessing
// an actual change, keeping the new coordinates visible to the operator.
export function nearbyColumn(data,[x,y],step=.05){
 if(!Number.isFinite(step)||step<=0)throw Error('请检查取点步长。');
 let best=null,score=-1;
 for(const [u,v] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]]){
  const q=columnMaterial(data,[x+step*u,y+step*v]);
  if(q.uncertain||!q.old.length&&!q.now.length)continue;
  const length=totalSpan(q.add)+totalSpan(q.remove);
  if(length>score){best=q;score=length}
 }
 return best;
}
export function columnPlane(q){
 const spans=q.add?.length?q.add:q.remove?.length?q.remove:q.now?.length?q.now:q.old;
 if(!spans?.length)return null;
 const [a,b]=spans.reduce((p,t)=>t[1]-t[0]>p[1]-p[0]?t:p);
 return (a+b)/2;
}
