// Review of complete circular contours explicitly present in the display
// record. It makes no claim about holes, through features or part volume.
import {block} from './creo-native.js';
import {cylinderWitness,matchPatches} from './creo-round-witness.js';
import {readOL} from './creo-geometry.js';
const TAU=Math.PI*2,EPS=.0001,ANGLE=.000002,LIMIT=18000;
const mod=t=>((t%TAU)+TAU)%TAU;
const near=(x,y)=>Math.abs(x-y)<=EPS;
const norm=v=>Math.hypot(v[0],v[1],v[2]);
function point(a,t){
 return a.c.map((v,j)=>v+a.x[j]*Math.cos(t)+a.y[j]*Math.sin(t));
}
function convert(c,x,y,t0,t1){
 const a=norm(x),b=norm(y);
 if(!(a>EPS && b>EPS && Math.abs(a-b)<=Math.min(EPS,a*ANGLE) &&
    Math.abs(x[0]*y[0]+x[1]*y[1]+x[2]*y[2])<=a*b*ANGLE))return null;
 const n=x.map((_,j)=>(x[(j+1)%3]*y[(j+2)%3]-x[(j+2)%3]*y[(j+1)%3])/(a*b));
 const axis=n.findIndex(q=>Math.abs(q)>.999999);
 if(axis<0 || n.some((q,i)=>i!==axis && Math.abs(q)>ANGLE))return null;
 const i=(axis+1)%3,j=(axis+2)%3;
 if(!(Math.abs(x[axis])<=EPS && Math.abs(y[axis])<=EPS))return null;
 const sign=Math.sign(n[axis]),delta=(t1-t0)*sign;
 if(!Number.isFinite(delta) || Math.abs(delta)<1e-8 || Math.abs(delta)>TAU+ANGLE)return null;
 const first=delta>0?t0:t1,last=delta>0?t1:t0;
 return {axis,i,j,c,x,y,r:(a+b)/2,u:c[i],v:c[j],z:c[axis],
   start:mod(Math.atan2(x[j],x[i])+first*sign),span:Math.abs(delta),first,last};
}
function exactLoop(row){
 const arcs=row.arcs.sort((a,b)=>a.start-b.start);
 const tolerance=Math.min(ANGLE,EPS/row.r);
 if(Math.abs(arcs.reduce((n,a)=>n+a.span,0)-TAU)>tolerance)return false;
 for(let k=0;k<arcs.length;k++){
  const a=arcs[k],b=arcs[(k+1)%arcs.length],next=b.start+(k+1===arcs.length?TAU:0);
  if(Math.abs(a.start+a.span-next)>tolerance)return false;
  const at=point(a,a.last),bt=point(b,b.first);
  if(norm(at.map((q,j)=>q-bt[j]))>EPS)return false;
 }
 return true;
}
function nearest(rows){
 if(rows.length<2 || rows.length>4000)return null;
 const ordered=rows.slice().sort((a,b)=>a.u-b.u);
 let best=Infinity;
 for(let k=0;k<ordered.length;k++){
  const a=ordered[k];
  for(let j=k+1;j<ordered.length;j++){
   const b=ordered[j],dx=b.u-a.u;
   if(dx*dx>=best)break;
   best=Math.min(best,dx*dx+(a.v-b.v)**2);
  }
 }
 return best>EPS*EPS?Math.sqrt(best):null;
}
const fail=()=>{throw Error('圆弧过密，请先单独核对较小的零件。')};

function spread(list,key){
 let lo=Infinity,hi=-Infinity;
 for(const row of list){lo=Math.min(lo,row[key]);hi=Math.max(hi,row[key])}
 return hi-lo;
}
// Merge only near neighbours. Reject an entire chain if its overall
// tolerance would be exceeded, even when individual neighbours are close.
function components(records,match,work){
 records.sort((a,b)=>a.axis-b.axis || a.u-b.u);
 const parent=records.map((a,i)=>i);
 function root(i){
  while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i]}
  return i;
 }
 for(let i=0;i<records.length;i++){
  const a=records[i];
  for(let j=i-1;j>=0;j--){
   const b=records[j];
   if(b.axis!==a.axis || a.u-b.u>EPS)break;
   if(++work.count>4000000)fail();
   if(match(a,b))parent[root(j)]=root(i);
  }
 }
 const groups=new Map();
 for(let i=0;i<records.length;i++){
  const k=root(i);if(!groups.has(k))groups.set(k,[]);
  groups.get(k).push(records[i]);
 }
 return groups.values();
}
function finish(arcs,seen,retain){
 const work={count:0},groups=[],positions=[];
 let complete=0,paired=0,used=0,complex=0;
 for(const rows of components(arcs,(a,b)=>Math.hypot(a.u-b.u,a.v-b.v)<=EPS,work)){
  if(Math.hypot(spread(rows,'u'),spread(rows,'v'))>EPS){complex++;continue}
  const layers=[];
  // Separate concentric diameters as well as coplanar layers. A stepped or
  // annular feature is deliberately not paired merely by matching its ends.
  for(const disk of components(rows.map(x=>({...x,u:x.r*2})),()=>true,work)){
   if(spread(disk,'u')>EPS){layers.push(null);continue}
   const byZ=[];
   for(const arc of disk.sort((a,b)=>a.z-b.z)){
    let last=byZ.at(-1);
    if(!last || !near(arc.z,last.at(-1).z)){last=[];byZ.push(last)}
    last.push(arc);
   }
   for(const loop of byZ){
    const layer={z:loop[0].z,r:loop[0].r,arcs:loop};
    if(spread(loop,'z')>EPS || !exactLoop(layer)){layers.push(null);continue}
    used+=loop.length;complete++;layers.push(layer);
   }
  }
  if(layers.length!==2 || !layers.every(Boolean) || spread(rows,'r')>EPS/2){
   if(layers.length>1)complex++;
   continue;
  }
  const [lo,hi]=layers;
  if(!(hi.z-lo.z>EPS*2)){complex++;continue}
  const row=rows[0];
  positions.push({axis:row.axis,u:row.r*2,r:row.r,a:lo.z,b:hi.z,
    point:{u:lo.arcs[0].c[row.i],v:lo.arcs[0].c[row.j]}});
 }
 const kept=[];
 for(const rows of components(positions,(a,b)=>near(a.a,b.a)&&near(a.b,b.b),work)){
  const row=rows[0];
  if(spread(rows,'u')>EPS || spread(rows,'a')>EPS || spread(rows,'b')>EPS){complex+=rows.length;continue}
  paired+=rows.length;kept.push(...rows);
  groups.push({axis:'XYZ'[row.axis],diameter:row.u,from:row.a,to:row.b,distance:row.b-row.a,
    count:rows.length,pitch:nearest(rows.map(x=>x.point))});
 }
 groups.sort((a,b)=>b.count-a.count||a.diameter-b.diameter);
 retain?.(kept);
 return {seen,used,complete,paired,complex,groups};
}
export function circleReview(){
 let seen=0;
 const arcs=[];
 return {arc(c,x,y,t0,t1,type){
   if(type!==1)return;
   if(++seen>LIMIT)fail();
   const row=convert(c,x,y,t0,t1);
   if(row)arcs.push(row);
 },result(retain){return finish(arcs,seen,retain)}};
}


export async function inspectCircles(group,info,{signal}={}){
 const meta=info?.index?.get('CGFPersistTable'),file=group?.file;
 if(!file || group?.type!=='prt'||group.duplicate || !info?.verified || info.units?.source!=='active' ||
    info.units.conflictingLength || info.units.conflictingMass || !meta?.check || meta.decoded>12*1048576)
  throw Error('请先核对当前零件的保存版本、单位和显示记录。');
 signal?.throwIfAborted();
 const bytes=await block(file,info.index,'CGFPersistTable');
 if(!bytes)throw Error('独立显示记录未通过完整性校验。');
 const trace=circleReview(),g=await readOL(bytes,{trace,signal,coarse:true,maxSegments:450000});
 signal?.throwIfAborted();
 let positions=[];
 const summary=trace.result(rows=>{positions=rows});
 if(g.skipped || summary.seen!==g.kinds.reduce((n,v)=>n+Number(v===1),0))throw Error('部分显示记录不完整，圆轮廓数量未确认。');
 if(summary.paired){
  const patches=await cylinderWitness(file,info,signal);
  signal?.throwIfAborted();
  const result=matchPatches(patches,positions,info.units.mm);
  if(result)summary.matched=result.size;
 }
 if(group.file!==file)throw Error('保存版本已变化，请重新核对。');
 return summary;
}

