// Straight stock analysis. Both finished parts share the same datum. In
// particular, the new part is NEVER re-centred on the stock independently.
import {measureMesh,profileBasis} from './procurement-geometry.js';
import {unionSection,designSection} from './extrusion-shape.js';
import {stockItem,stockProfile} from './extrusion-compare.js';
import {area,areaPaths,difference,intersect,FillRule} from './vendor/clipper2/clipper2.mjs';
import {columnMaterial,subtractSpans} from './stock-probe.js';
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const axis=k=>{
 if(!/^-?[XYZ]$/.test(k))throw Error('请指定挤压方向。');
 return [...'XYZ'].map(c=>k.endsWith(c)?(k[0]==='-'?-1:1):0);
};
function project(item,key){
 const measured=measureMesh(item);
 if(measured.problem)throw Error(measured.problem+'。请先检查成品是否为封闭单件。');
 const basis=profileBasis([item],axis(key));
 const shape=unionSection(basis),{v,i}=basis.meshes[0];
 if(shape.bodies!==1||shape.section*basis.dims[2]<measured.volume*.999)throw Error('全长投影与实体不一致，请检查挤压方向和零件完整性。');
 return {shape,v,i,axes:basis.axes,length:basis.dims[2],volume:measured.volume,changed:item.changed};
}
export function prepareStockPair(pair,key){
 const old=project(pair.old,key),now=project(pair.now,key),origin=old.shape.center;
 for(const piece of [old,now]){
  piece.offset=sub(piece.shape.center,origin);
  for(let j=0;j<piece.v.length;j++)piece.v[j]-=origin[j%3];
 }
 return {old,now,origin,key};
}
function profile(shape,offset,angle=0){
 const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180);
 return shape.paths.map(l=>l.map(p=>[(p.x*c-p.y*s)/shape.scale+offset[0],(p.x*s+p.y*c)/shape.scale+offset[1]]));
}
function makeBlank(pair,opt,supplier){
 const {old,key,origin}=pair;
 let loops,lo,hi,section,drift,eps;
 const delta=[opt.u,opt.v,opt.w];
 if(opt.source==='file'){
  if(!supplier)throw Error('请先导入一份原毛坯 STEP。');
  const k=opt.axisStock==='same'?key:opt.axisStock;
  if(k!==supplier.key){
   supplier.profile=stockProfile(supplier.source,axis(k));supplier.key=k;
  }
  const q=supplier.profile;
  if(opt.datum==='world'){
   if(k!==key||opt.turn!==0)throw Error('同坐标原位需要成品与毛坯同轴向、转角为 0°。');
   sub(q.shape.center,origin).forEach((x,i)=>delta[i]+=x);
  }
  loops=profile(q.shape,delta,opt.turn);section=q.shape.section;drift=q.drift;eps=q.eps;
  lo=delta[2]-q.dims[2]/2;hi=delta[2]+q.dims[2]/2;
 }else{
  if(opt.fill&&old.shape.pockets.length>30)throw Error('超过 30 个孔腔，请用真实毛坯 STEP 核对。');
  const d=designSection(old.shape,opt.fill?2**old.shape.pockets.length-1:0,opt.skin,opt.core,.00001);
  if(!d)throw Error('试坯尺寸无效，请检查外形和内腔预留。');
  loops=profile(d,delta,opt.turn);section=d.section;
  lo=delta[2]-old.length/2-opt.front;hi=delta[2]+old.length/2+opt.back;
 }
 let radius=0;
 for(const loop of loops)for(const [u,v] of loop)radius=Math.max(radius,Math.hypot(u-delta[0],v-delta[1]));
 const pockets=loops.filter(l=>signedArea(l)<0).length;
 return {loops,lo,hi,section,drift,eps,delta,radius,pockets};
}
export function prepareSupplier(result){return {source:stockItem(result)}}
const signedArea=l=>l.reduce((s,p,i)=>{const q=l[(i+1)%l.length];return s+p[0]*q[1]-p[1]*q[0]},0)/2;
function edges(loops){
 const seg=[];
 for(const l of loops){
  const inner=signedArea(l)<0;
  let [x,y]=l.at(-1);
  for(const [u,v] of l){
   const a=u-x,b=v-y,ss=a*a+b*b;
   if(ss>1e-18)seg.push({x,y,u,v,a,b,ss,inner});
   x=u;y=v;
  }
 }
 return seg;
}
// 2D bounding tree for signed distance and material parity. All holes in the
// supplied section participate, including holes entirely within finished metal.
function tree(lines){
 const b={x:Infinity,y:Infinity,u:-Infinity,v:-Infinity};
 for(const s of lines){
  b.x=Math.min(b.x,s.x,s.u);b.y=Math.min(b.y,s.y,s.v);
  b.u=Math.max(b.u,s.x,s.u);b.v=Math.max(b.v,s.y,s.v);
 }
 if(lines.length<=10)b.lines=lines;
 else{
  const k=b.u-b.x>b.v-b.y?'x':'y';
  lines.sort((l,r)=>l[k]-r[k]);const mid=lines.length>>1;
  b.l=tree(lines.slice(0,mid));b.r=tree(lines.slice(mid));
 }
 return b;
}
function query(b,x,y,out){
 const dx=Math.max(b.x-x,0,x-b.u),dy=Math.max(b.y-y,0,y-b.v);
 if(dx*dx+dy*dy>=out.d&&(y<b.y||y>=b.v||x>b.u))return;
 if(!b.lines){query(b.l,x,y,out);query(b.r,x,y,out);return}
 for(const s of b.lines){
  if((s.y>y)!==(s.v>y)&&x<s.x+(y-s.y)*s.a/s.b)out.inside=!out.inside;
  const t=Math.min(1,Math.max(0,((x-s.x)*s.a+(y-s.y)*s.b)/s.ss));
  const u=s.x+t*s.a,v=s.y+t*s.b,d=(x-u)**2+(y-v)**2;
  if(d<out.d){out.d=d;out.x=u;out.y=v;out.inner=s.inner}
 }
}
function point(t,x,y){
 const a={d:Infinity,inside:false};query(t,x,y,a);
 return {d:(a.inside?1:-1)*Math.sqrt(a.d),p:[x,y],q:[a.x,a.y],inner:a.inner};
}
// Lift an actual point in the material footprint to the visible end of
// that column. Handle near-vertical silhouette facets and grid rounding.
function lift({v,i},[x,y]){
 let w=-Infinity,best=Infinity,fallback;
 const n=i?.length??v.length/3;
 for(let k=0;k<n;k+=3){
  let a=i?i[k]*3:k*3,b=i?i[k+1]*3:a+3,c=i?i[k+2]*3:a+6;
  if(x<Math.min(v[a],v[b],v[c])-.0003||x>Math.max(v[a],v[b],v[c])+.0003||
   y<Math.min(v[a+1],v[b+1],v[c+1])-.0003||y>Math.max(v[a+1],v[b+1],v[c+1])+.0003)continue;
  const ax=v[a],ay=v[a+1],bx=v[b]-ax,by=v[b+1]-ay,cx=v[c]-ax,cy=v[c+1]-ay,det=bx*cy-by*cx;
  if(Math.abs(det)>1e-14){
   const u=((x-ax)*cy-(y-ay)*cx)/det,t=((y-ay)*bx-(x-ax)*by)/det;
   if(u>=-1e-7&&t>=-1e-7&&u+t<=1.0000001)w=Math.max(w,(1-u-t)*v[a+2]+u*v[b+2]+t*v[c+2]);
  }
  for(let j=0;j<3;j++){
   const dx=v[b]-v[a],dy=v[b+1]-v[a+1];
   const t=Math.max(0,Math.min(1,((x-v[a])*dx+(y-v[a+1])*dy)/(dx*dx+dy*dy||1)));
   const d=(x-v[a]-t*dx)**2+(y-v[a+1]-t*dy)**2,z=v[a+2]+t*(v[b+2]-v[a+2]);
   if(d<best-1e-10||d<=best+1e-10&&z>fallback){best=d;fallback=z}
   [a,b,c]=[b,c,a];
  }
 }
 if(Number.isFinite(w))return w;
 if(best<1e-6)return fallback;
 throw Error('未能在成品上定位截面点，请检查局部网格。');
}
function ends({v,i},blank,req){
 const a=[],n=i?.length??v.length/3;
 for(const sign of [-1,1]){
  let p=null;
  for(let j=0;j<n;j++){
   const k=i?3*i[j]:3*j;
   if(!p||sign*(v[k+2]-p[2])>1e-7||Math.abs(v[k+2]-p[2])<1e-7&&sign*(v[k+1]-p[1])>0)
    p=[v[k],v[k+1],v[k+2]];
  }
  const z=sign<0?blank.lo:blank.hi;
  a.push({id:sign<0?'lo':'hi',name:sign<0?'首端':'尾端',p,q:[p[0],p[1],z],d:sign*(z-p[2]),req:sign<0?req.a:req.b});
 }
 return a;
}
function clipOps(scale){
 const to=ls=>ls.map(l=>l.map(([x,y])=>({x:Math.round(x*scale),y:Math.round(y*scale)})));
 const from=ps=>ps.map(l=>l.map(p=>[p.x/scale,p.y/scale]));
 const minus=(a,b)=>difference(a,b,FillRule.NonZero);
 return {to,from,minus,mm:p=>Math.max(0,areaPaths(p)/scale**2)};
}
function check(piece,blank,supply,stockTree,ops,req){
 const loops=profile(piece.shape,piece.offset);
 const desired=designSection(piece.shape,0,req.outer,req.inner,.00001);
 if(!desired)throw Error('要求的加工余量无法构成有效截面。');
 const {to,from,minus,mm}=ops,raw=to(loops),plan=to(profile(desired,piece.offset));
 const gaps=minus(raw,supply),lack=minus(minus(plan,raw),supply);
 const missing=from(gaps),unmet=from(lack),deficit=mm(gaps),short=mm(lack);
 const result=[null,null],outline=edges(loops),partTree=tree(outline);
 const consider=(a,inner)=>{
  const i=+inner,prev=result[i];
  if(!prev||a.d<prev.d-1e-7||(Math.abs(prev.d-a.d)<=1e-7&&a.p[0]>prev.p[0]))result[i]=a;
 };
 // Probe both sets of vertices. For non-intersecting line segments the
 // closest pair always has an endpoint. Also sample inside missing regions
 // to locate intrusion by a stock bore with no boundary intersection.
 let budget=360000;
 for(const s of outline){
  const steps=Math.min(1500,Math.max(1,Math.ceil(Math.sqrt(s.ss)/.12)));
  budget-=steps;if(budget<0)throw Error('截面过于复杂，请简化零件再核对。');
  for(let j=0;j<steps;j++)consider(point(stockTree,s.x+s.a*j/steps,s.y+s.b*j/steps),s.inner);
 }
 // In the covered case the closest outer rim and closest cavity rim
 // must be solved independently. A nearer outer edge can otherwise
 // conceal a stock vertex's perpendicular foot on a cavity edge.
 const rims=deficit===0&&result[1]?[tree(outline.filter(s=>!s.inner)),tree(outline.filter(s=>s.inner))]:[partTree];
 for(const loop of blank.loops)for(const [x,y] of loop)for(const rim of rims){
  const a=point(rim,x,y);
  if(deficit===0||a.d<=0)consider(point(stockTree,...a.q),a.inner);
 }
 const regions=[];
 for(const loop of missing){
  const size=signedArea(loop);if(size<1e-7)continue;
  const bounds=[Infinity,Infinity,-Infinity,-Infinity];
  let worst=null;
  function sample(x,y){
   const b=point(stockTree,x,y);if(b.d>=0||worst&&b.d>=worst.d)return;
   const a=point(partTree,x,y);if(a.d<-.00003)return;
   worst=b;
   if(a.d<=.00003)consider(b,a.inner);
  }
  for(const [x,y] of loop){
   bounds[0]=Math.min(bounds[0],x);bounds[1]=Math.min(bounds[1],y);
   bounds[2]=Math.max(bounds[2],x);bounds[3]=Math.max(bounds[3],y);sample(x,y);
  }
  const [x,y,u,v]=bounds,local=tree(edges([loop]));
  const step=Math.max((u-x)/32,(v-y)/32,.0001);
  for(let m=0;m<=32;m++)for(let n=0;n<=32;n++){
   const a=x+(u-x)*m/32,b=y+(v-y)*n/32;
   if(point(local,a,b).d>0)sample(a,b);
  }
  for(let h=step/2;worst&&h>.00005;h/=2){
   const [cx,cy]=worst.p;
   for(let m=-1;m<=1;m++)for(let n=-1;n<=1;n++){
    const a=cx+m*h,b=cy+n*h;
    if(point(local,a,b).d>0)sample(a,b);
   }
  }
  if(worst&&worst.d<-.00005)regions.push({...worst,bounds});
  if(regions.length>300)throw Error('缺料碎区过多，请检查毛坯方向、位置和图纸单位。');
 }
 regions.sort((a,b)=>a.d-b.d);
 const marks=[];
 for(const [j,a] of result.entries())if(a){
  const z=lift(piece,a.p);
  // An unpierced blank containing the finished footprint also fills its
  // through cavities. The distance to the *outer* skin of such a blank
  // must never be presented as an allowance measured to a bore wall.
  const filled=!!j&&!blank.pockets&&deficit===0&&a.d>0;
  marks.push({id:j?'inner':'outer',name:j?'内腔':'外形',d:a.d,req:j?req.inner:req.outer,p:[...a.p,z],
   q:[...(filled?a.p:a.q),z],filled,edge:filled?null:a.inner?'坯内壁':'坯外缘'});
 }
 marks.push(...ends(piece,blank,req));
 for(const [j,r] of regions.slice(0,40).entries()){
  const z=lift(piece,r.p);r.p.push(z);r.q.push(z);r.id='gap'+j;r.name='缺料区 '+(j+1);r.req=0;
 }
 for(const m of [...marks,...regions]){
  if(Math.abs(m.d)<.00005)m.d=0;
  m.tone=m.filled?'neutral':m.d<0?'bad':m.d+.00005<m.req?'warn':'good';
 }
 const bad=marks.some(m=>m.tone==='bad')||regions.length>0;
 // Clipped areas are an independent safeguard against missed local extrema.
 // Tiny tessellation/offset chords are explicitly flagged for verification.
 const eps=Math.max(.0001,piece.shape.section*1e-7);
 const status=bad?'bad':deficit>eps?'neutral':marks.some(m=>m.tone==='warn')?'warn':short>eps?'neutral':'good';
 return {loops,missing,unmet,deficit,short,status,marks,regions:regions.slice(0,40),count:regions.length,length:piece.length,
  section:piece.shape.section,pockets:piece.shape.pockets.length,volume:piece.volume,raw,gaps,lack};
}
// Keep the two types of non-coverage separate. Equal totals say nothing
// about whether the problem has moved to a different wall or a new hole.
function compareLocations(old,now,ops){
 const {from,minus,mm}=ops;
 const both=(a,b)=>intersect(a,b,FillRule.NonZero);
 function region(paths){
  const size=mm(paths);
  if(size<.0001)return {size};
  // A point inside the largest positive loop. Intersect scan lines
  // with ALL boundaries, so the witness cannot fall inside a void.
  let largest=0,poly=null;
  for(const loop of paths){
   const a=area(loop);
   if(a>largest){largest=a;poly=loop}
  }
  const loops=from(paths);
  if(!poly)return {size,loops};
  const [first]=from([poly]),box=[Infinity,Infinity,-Infinity,-Infinity];
  for(const [x,y] of first){
   box[0]=Math.min(x,box[0]);box[1]=Math.min(y,box[1]);
   box[2]=Math.max(x,box[2]);box[3]=Math.max(y,box[3]);
  }
  let at=null,width=0;
  for(const f of [.5,.25,.75,.125,.875,.375,.625,.04,.96]){
   const line=box[1]+(box[3]-box[1])*f;
   const cuts=ls=>{
    const hits=[];
    for(const l of ls){
     let [x,y]=l.at(-1);
     for(const [u,v] of l){
      if((y>line)!==(v>line))hits.push(x+(u-x)*(line-y)/(v-y));
      x=u;y=v;
     }
    }
    return hits.sort((a,b)=>a-b);
   };
   const outer=cuts([first]),all=cuts(loops);
   for(let k=1,j=0;k<all.length;k+=2){
    const x=(all[k]+all[k-1])/2;
    while(j<outer.length&&outer[j]<x)j++;
    if(j%2&&all[k]-all[k-1]>width){width=all[k]-all[k-1];at=[x,line]}
   }
  }
  return {size,loops,at,box};
 }
 function parts(a,b){
  return {held:region(both(a,b)),added:region(minus(b,a)),gone:region(minus(a,b))};
 }
 return {missing:parts(old.gaps,now.gaps),unmet:parts(old.lack,now.lack),
  toMissing:mm(both(old.lack,now.gaps)),toUnmet:mm(both(old.gaps,now.lack))};
}
export function runStockFit(pair,opt,supplier){
 const req=opt.req;
 for(const [k,x] of Object.entries({...opt,...req})){
  if(['source','req','axisStock','fill','datum'].includes(k))continue;
  if(!Number.isFinite(x)||Math.abs(x)>10000||(!['u','v','w','turn'].includes(k)&&x<0))throw Error('请检查尺寸和角度。');
 }
 if(![req.outer,req.inner,req.a,req.b].every(x=>x>=0&&x<=100))throw Error('余量范围为 0 到 100 mm。');
 const blank=makeBlank(pair,opt,supplier);
 let max=1;
 for(const loop of blank.loops)for(const [x,y] of loop)max=Math.max(max,Math.abs(x),Math.abs(y));
 for(const p of [pair.old,pair.now])for(const loop of p.shape.paths)for(const v of loop)
  max=Math.max(max,Math.abs(v.x/p.shape.scale+p.offset[0]),Math.abs(v.y/p.shape.scale+p.offset[1]));
 const scale=Math.min(100000,Math.floor(20000000/(max+req.outer+1)));
 if(scale<1000)throw Error('跨度太大，请核对单位与图纸原点。');
 const ops=clipOps(scale),supply=ops.to(blank.loops),index=tree(edges(blank.loops));
 const old=check(pair.old,blank,supply,index,ops,req),now=check(pair.now,blank,supply,index,ops,req);
 const change=[ops.mm(ops.minus(old.raw,now.raw)),ops.mm(ops.minus(now.raw,old.raw))];
 const delta=compareLocations(old,now,ops);
 // A shared transverse gap can still cut *different* ribs along the
 // extrusion axis. One interior witness can disprove equivalence but
 // cannot certify all the columns of a region or a missing volume.
 const at=delta.missing.held.at;
 if(at){
  const q=columnMaterial({old:{mesh:pair.old},now:{mesh:pair.now},blank,scale},at);
  delta.sample={uv:at,before:q.before,after:q.after,added:q.extra,gone:subtractSpans(q.before,q.after),
   uncertain:q.uncertain||!q.before?.length||!q.after?.length};
 }
 for(const part of [old,now]){delete part.raw;delete part.gaps;delete part.lack}
 return {old,now,blank,change,delta,axes:pair.old.axes,origin:pair.origin,scale};
}

// Straight-blank setup is chosen against the OLD drawing only. Score the
// 24 proper axial frame orientations, retaining a reproducible manual pose.
// The first score is absent finished prism volume; the second is missing
// process stock. A tie is a reason to check the datum, never to scale a part.
export function suggestStock(pair,supplier,req){
 if(!supplier)throw Error('请先导入毛坯实体。');
 const piece=pair.old;
 const options=[];
 const plan=designSection(piece.shape,0,req.outer,req.inner,.00001);
 if(!plan)throw Error('请检查要求余量。');
 const d=Math.max(...supplier.source.dims,1);
 const scale=Math.min(10000,piece.shape.scale,Math.floor(20000000/d));
 if(scale<100)throw Error('图纸跨度异常，请核对单位。');
 const {to,minus,mm}=clipOps(scale);
 const raw=to(profile(piece.shape,[0,0])),full=to(profile(plan,[0,0]));
 const keys=[pair.key,...['X','Y','Z'].filter(k=>k!==pair.key)];
 for(const axisStock of [...keys,...keys.map(k=>'-'+k)]){
  let q;
  try{q=stockProfile(supplier.source,axis(axisStock))}catch{continue}
  const L=q.dims[2],extra=Math.max(0,(L-piece.length)/2);
  for(const turn of [0,90,180,270]){
   const stock=to(profile(q.shape,[0,0],turn));
   const loss=mm(minus(raw,stock))*Math.min(L,piece.length)+piece.shape.section*Math.max(0,piece.length-L);
   const shortage=mm(minus(full,stock))*Math.min(L,piece.length)+plan.section*(Math.max(0,req.a-extra)+Math.max(0,req.b-extra));
   options.push({axisStock,turn,loss,shortage});
  }
 }
 if(!options.length)throw Error('未找到与 X、Y 或 Z 同向的等截面轴。请检查毛坯实体并按挤压方向导出。');
 const compare=(a,b)=>Math.abs(a.loss-b.loss)>.001?a.loss-b.loss:Math.abs(a.shortage-b.shortage)>.001?a.shortage-b.shortage:0;
 options.sort(compare);
 const best=options[0];
 return {axisStock:best.axisStock,turn:best.turn,ties:options.filter(o=>compare(o,best)===0).length};
}
