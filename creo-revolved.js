// Isolated standard-density case: two trimmed charts per support, positive
// axial progression, one inner cone and a closed chain of outer cones and
// two-knot interpolating cubics. No inferred seam, closure or end face.
import {revolutionCharts} from './creo-faces.js';
import {readBodyOutline} from './creo-outline.js';
const HALF=Math.PI/2,TAU=4*HALF,Q=128,N=4*Q;
const good=(v,r)=>{if(!v)throw Error('revolution-'+r)};
const close=(x,y,t=1e-8)=>Math.abs(x-y)<t;
const same=(a,b,t)=>a.length===b.length && a.every((v,i)=>close(v,b[i],t));
const sub=(a,b)=>a.map((x,i)=>x-b[i]),dot=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0);
const norm=a=>Math.hypot(...a);
const axis=(f,i)=>[f.frame[i],f.frame[i+3],f.frame[i+6]];
const mod=(i,n)=>(i%n+n)%n;
function quarter(x){
 const q=Math.round(x/HALF);
 good(close(q*HALF,x,1e-10),'angle');
 return q;
}
function cubic(b,t){
 const u=1-t;
 return b[0]*u*u*u+3*b[1]*u*u*t+3*b[2]*u*t*t+b[3]*t*t*t;
}
function derivative(b,t){
 const u=1-t;
 return 3*((b[1]-b[0])*u*u+2*(b[2]-b[1])*u*t+(b[3]-b[2])*t*t);
}
const lerp=(a,b,t)=>a+(b-a)*t;
const line=(a,b)=>[a,lerp(a,b,1/3),lerp(a,b,2/3),b];
function profile(f,origin,x,y,z){
 const [u0,v0,u1,v1]=f.extent;
 good(f.loops.length===1 && f.contours.length===1 && same(f.contours[0].bounds,f.extent) &&
   f.loops[0].length>=4 && f.loops[0].length<=8 && v0<v1 && u0<u1 &&
   Math.abs(u0)<TAU+1e-8 && Math.abs(u1)<TAU+1e-8,'extent');
 const shift=sub(f.frame.slice(9),origin),d=dot(z,shift),A=axis(f,0),B=axis(f,1);
 good(norm(shift.map((q,i)=>q-d*z[i]))<1e-8 && same(z,axis(f,2),1e-11),'axis');
 const phase=Math.atan2(dot(A,y),dot(A,x));
 good(close(dot(B,x),-Math.sin(phase)) && close(dot(B,y),Math.cos(phase)),'frame');
 let r,h,phi=phase,dir=1;
 if(f.type===37){
  const k=Math.tan(f.alpha);
  good(k>0 && k<100,'slope');
  r=line(k*v0,k*v1);h=line(v0+d,v1+d);
 }else{
  good(f.type===43&&f.sweep?.type===12,'profile');
  const {points:p,tangents:a,params:k,flip}=f.sweep;
  good(p.length===6 && a.length===6 && same(k,[0,1],1e-10) &&
   close(v0,0,1e-10)&&close(v1,1,1e-10)&&[p[1],p[4],a[1],a[4]].every(q=>Math.abs(q)<1e-10),'planar');
  const controls=i=>[p[i],p[i]+a[i]*k[1]/3,p[i+3]-a[i+3]*k[1]/3,p[i+3]];
  r=controls(0);h=controls(2).map(q=>q+d);
  if(r[0]<0){phi+=Math.PI;r=r.map(q=>-q)}
  dir=flip;
  if(h[3]<h[0]){h.reverse();r.reverse();dir*=-1}
 }
 good(r.every(q=>q>1e-3 && q<1000) && h[3]-h[0]>1e-3 &&
    h.every((q,i)=>!i || q>=h[i-1]-1e-9),'profile-order');
 const slope=f.orient*dir;
 const start=quarter(phi+u0),end=quarter(phi+u1);
 good(start<end && end-start<4,'coverage');
 return {f,phi,r,h,start,end,slope,u0,u1,v0,v1,
   v:t=>lerp(v0,v1,dir>0?t:1-t),t:v=>dir>0?(v-v0)/(v1-v0):(v1-v)/(v1-v0)};
}
function modelProfiles(model){
 const faces=[...model.faces.values()];
 good(faces.length>=6&&faces.length<=32&&faces.length%2===0,'charts');
 const origin=faces[0].frame.slice(9),x=axis(faces[0],0),y=axis(faces[0],1),z=axis(faces[0],2);
 for(const vec of [x,y,z])good(vec.filter(q=>Math.abs(q)>1e-10).length===1 && close(norm(vec),1,1e-10),'principal');
 const charts=new Map(faces.map(f=>[f.id,profile(f,origin,x,y,z)])),layers=[];
 for(const c of charts.values()){
  const peers=[];
  for(const side of c.f.sides.values())if(side.edge.type===1)peers.push(charts.get(side.edge.refs[1-side.side]));
  good(peers.length===2 && peers[0]===peers[1] && peers[0]!==c,'peer');
  const other=peers[0];
  good(same(other.r,c.r) && same(other.h,c.h) && other.f.type===c.f.type &&
     other.slope===c.slope && other.f.orient===c.f.orient && other.f.sweep?.id===c.f.sweep?.id && other.f.feature===c.f.feature,'meridian');
  if(c.layer){good(c.layer===other.layer,'peer-chain');continue}
  good(!other.layer,'peer-chain');
  const l={charts:[c,other],n:c.f.type===37?1:32,r:c.r,h:c.h,slope:c.slope,base:0,at:[new Set(),new Set()]};
  c.layer=other.layer=l;
  const seen=new Set();
  for(const q of [c,other])for(let j=q.start;j<q.end;j++)seen.add(mod(j,4));
  good(seen.size===4 && c.end-c.start+other.end-other.start===4,'complete-turn');
  layers.push(l);
 }
 const ins=layers.filter(l=>l.slope<0),outer=layers.filter(l=>l.slope>0).sort((a,b)=>a.h[0]-b.h[0]);
 good(ins.length===1 && ins[0].n===1 && outer.length===layers.length-1 && outer.some(l=>l.n>1),'layers');
 const inner=ins[0];
 for(let i=1;i<outer.length;i++){
  const a=outer[i-1],b=outer[i];
  const ar=derivative(a.r,1),az=derivative(a.h,1),br=derivative(b.r,0),bz=derivative(b.h,0);
  const den=Math.hypot(ar,az)*Math.hypot(br,bz);
  good(den>1e-8&&Math.abs(ar*bz-br*az)<den*1e-8&&ar*br+az*bz>0,'tangency');
 }
 let count=0,r0=inner.r[0],z0=inner.h[0];
 const [h0,,,h1]=inner.h;
 for(const l of outer){
  good(close(l.r[0],r0)&&close(l.h[0],z0),'continuity');
  for(let k=0;k<4;k++){
   const interior=l.r[k]-lerp(inner.r[0],inner.r[3],(l.h[k]-h0)/(h1-h0));
   const terminal=l===outer[0] && k===0 || l===outer.at(-1)&&k===3;
   good(terminal?Math.abs(interior)<1e-8:interior>1e-6,'thickness');
  }
  l.base=count;count+=l.n;r0=l.r[3];z0=l.h[3];
 }
 good(close(r0,inner.r[3])&&close(z0,h1)&&count<200,'closure');
 return {origin,x,y,z,inner,outer,count,charts,layers};
}
// The complete parametric trim of each chart must be its rectangle once.
// Internal seams must run along matched supports. Physical edges must be
// full circular isolines between adjacent (and different) profile layers.
function trims(c){
 const [loop]=c.f.loops,parts=[[],[],[],[]];
 let sense=0;
 for(let i=0;i<loop.length;i++){
   const {params:p,edge:e}=loop[i],a=p[0],b=p.at(-1),next=loop[(i+1)%loop.length];
   good(same(b,next.params[0])&&p.length>=2,'corners');
   const internal=e.type===1,k=internal?1:0,j=1-k;
   const high=internal?c.u1:c.v1,low=internal?c.u0:c.v0;
   const h=close(a[j],high)?1:0,index=k*2+h;
   good(close(a[j],h?high:low)&&[0,1,8].includes(e.type),'edge-type');
   const direction=Math.sign(b[k]-a[k]);
   good(direction && p.every((v,i)=>close(v[j],a[j]) && (!i || direction*(v[k]-p[i-1][k])>1e-13)),'straight-trim');
   const gen=direction*[1,-1,-1,1][index];
   if(!sense)sense=gen;
   good(sense===gen,'orientation');
   if(!internal){quarter(c.phi+a[0]);quarter(c.phi+b[0])}
   parts[index].push([Math.min(a[k],b[k]),Math.max(a[k],b[k])]);
 }
 for(let k=0;k<4;k++){
   let cursor=k>=2?c.v0:c.u0;
   for(const [a,b] of parts[k].sort((x,y)=>x[0]-y[0])){
    good(close(cursor,a),'trim-gap');cursor=b;
   }
   good(close(cursor,k>=2?c.v1:c.u1),'trim-end');
 }
}
function ring(c,u,v,du,base){
 const {origin,x,y,z}=base,t=c.t(v),r=cubic(c.r,t),h=cubic(c.h,t),a=c.phi+u;
 const sign=Math.sign(du);
 return {c:origin.map((v,i)=>v+h*z[i]),a:x.map((v,i)=>r*(v*Math.cos(a)+y[i]*Math.sin(a))),
   b:x.map((v,i)=>sign*r*(y[i]*Math.cos(a)-v*Math.sin(a))),span:Math.abs(du)};
}
function difference(a,b){
 return norm(sub(a.c,b.c))+norm(sub(a.a,b.a))+norm(sub(a.b,b.b))+
  Math.abs(a.span-b.span)*(norm(b.a)+norm(b.b));
}
function sourceArc({c,x,y,t0,t1},reverse){
 const t=reverse?t1:t0,s=Math.sign(reverse?t0-t1:t1-t0);
 return {c,a:x.map((q,i)=>q*Math.cos(t)+y[i]*Math.sin(t)),
   b:x.map((q,i)=>s*(y[i]*Math.cos(t)-q*Math.sin(t))),span:Math.abs(t1-t0)};
}
function independentArcs(model,base,ol,conics){
 good(ol?.edges>0 && ol.edges===conics?.size && !ol.triangles && !ol.skipped &&
   ol.kinds.length===ol.edges && ol.kinds.every(kind=>kind===1),'display');
 good(ol.edges<=model.edges.size && ol.segments>0 && ol.segments<=24000 &&
   ol.positions?.length===ol.segments*6 && ol.ranges?.length===ol.edges+1 &&
   ol.ranges[0]===0 && ol.ranges.at(-1)===ol.segments,'display-size');
 const arcs=Array.from(ol.kinds,(_,i)=>conics.get(ol.ranges[i]));
 good(arcs.every((a,j)=>a && a.n===ol.ranges[j+1]-ol.ranges[j]),'arc-inventory');
 for(let i=0;i<arcs.length;i++){
   const {n,c,x,y,t0,t1}=arcs[i];
   good(Number.isInteger(n) && n>=2 && n<=360,'display-samples');
   for(let j=0;j<=n;j++){
    const t=t0+(t1-t0)*j/n;
    for(let k=0;k<3;k++){
     const v=c[k]+x[k]*Math.cos(t)+y[k]*Math.sin(t),idx=(ol.ranges[i]+j)*6+k;
     if(j<n)good(close(ol.positions[idx],v,.00016),'packed-display');
     if(j>0)good(close(ol.positions[idx-3],v,.00016),'packed-display');
    }
   }
 }
 const matched=new Set();
 let worst=0,seams=0;
 for(const e of model.edges.values()){
  const a=base.charts.get(e.refs[0]),b=base.charts.get(e.refs[1]),p=e.uv;
  if(e.type===1){
   good(a.layer===b.layer,'seam');
   for(let i=0;i<p.length;i+=4)good(close(a.t(p[i+1]),b.t(p[i+3])),'seam-curve');
   seams++;continue;
  }
  good(a.layer!==b.layer && (e.type===0)===(a.layer===base.inner || b.layer===base.inner),'boundary');
  const ra=ring(a,p[0],p[1],p.at(-4)-p[0],base);
  const rb=ring(b,p[2],p[3],p.at(-2)-p[2],base);
  good(difference(ra,rb)<1e-7,'arc-pair');
  a.layer.at[+(a.t(p[1])>.5)].add(b.layer);
  b.layer.at[+(b.t(p[3])>.5)].add(a.layer);
  const hits=[];
  // The affine reparametrization is a bijection. Bound the supremum
  // over the entire curve using |sin'|, |cos'|, |sin|, |cos| <= 1.
  for(const arc of arcs){
   const err=Math.min(difference(ra,sourceArc(arc,false)),difference(ra,sourceArc(arc,true)));
   if(err<.00016)hits.push({arc,err});
  }
  good(hits.length===1&&!matched.has(hits[0].arc),'arc-proof');
  matched.add(hits[0].arc);worst=Math.max(worst,hits[0].err);
 }
 good(matched.size===arcs.length,'extra-arc');
 for(const l of base.layers)for(let end=0;end<2;end++)good(l.at[end].size===1,'adjacent');
 return {bound:worst,verifiedEdges:matched.size,seams};
}


const blank=()=>[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
function widen(box,p){
 for(let i=0;i<3;i++){box[i]=Math.min(box[i],p[i]);box[3+i]=Math.max(box[3+i],p[i])}
}
function derivativeRoots(b){
 const a=3*(-b[0]+3*b[1]-3*b[2]+b[3]),v=6*(b[0]-2*b[1]+b[2]),c=3*(b[1]-b[0]);
 if(Math.abs(a)<1e-14)return Math.abs(v)>1e-14?[-c/v]:[];
 const d=v*v-4*a*c;
 if(d<0)return [];
 const h=-(v+Math.sign(v||1)*Math.sqrt(d))/2;
 return h?[h/a,c/h]:[0];
}
// Require an independently stored surface outline for every chart, a shared
// padding on its six sides and the same margin across the cubic charts.
// The stationary radial extrema of the cubic must fit the saved bounds too.
function envelopes(base,box,lift){
 good(box?.length===6,'body-outline');
 let margin,interior=false;
 const combined=blank(),exact=blank();
 for(const c of base.charts.values()){
  const f=c.f,record=f.outline,quarterBox=blank();
  good(record?.length===6&&record.every(Number.isFinite),'patch-outline');
  const points=[0,.25,.5,.75,1];
  const extrema=derivativeRoots(c.r).filter(t=>t>0&&t<1);
  for(let j=c.start;j<=c.end;j++){
   const u=j*HALF-c.phi;
   for(const t of points)widen(quarterBox,lift(f,u,c.v(t)));
   for(const t of [...points,...extrema]){
    const p=lift(f,u,c.v(t));
    good(p.every((q,i)=>q>=record[i]-1e-7&&q<=record[i+3]+1e-7),'stationary-point');
    widen(exact,p);
   }
  }
  const gaps=record.map((v,i)=>(v-quarterBox[i])*(i<3?-1:1));
  good(gaps.every(d=>d>=-1e-8&&d<=.2&&close(d,gaps[0],1e-7)),'patch-margin');
  if(f.type===43){
   if(margin==null)margin=gaps[0];
   good(close(gaps[0],margin,1e-7),'shared-margin');
   for(const t of points)if(cubic(c.r,t)>Math.max(c.r[0],c.r[3])+1e-5)interior=true;
  }else good(close(gaps[0],0,1e-7),'cone-bounds');
  widen(combined,record.slice(0,3));widen(combined,record.slice(3));
 }
 good(same(combined,box,1e-7)&&interior,'outline-agreement');
 return {margin,exact};
}
// An independent integration of the meridian in Bernstein form. Gauss
// quadrature integrates the volume polynomial exactly through degree nine.
// A separate refinement check is required on the non-polynomial area.
function integrate(base,n){
 const xs=[0,.5384693101056831,-.5384693101056831,.906179845938664,-.906179845938664];
 const ws=[.5688888888888889,.47862867049936647,.47862867049936647,.23692688505618908,.23692688505618908];
 let volume=0,area=0;
 for(const l of base.layers)for(let i=0;i<n;i++)for(let j=0;j<5;j++){
  const t=(i+.5*(1+xs[j]))/n,w=ws[j]/(2*n);
  const r=cubic(l.r,t),dr=derivative(l.r,t),dz=derivative(l.h,t);
  good(dz>0,'monotone');
  volume+=w*Math.PI*r*r*dz*l.slope;
  area+=w*TAU*r*Math.hypot(dr,dz);
 }
 return {volume,area};
}

// Independently discretize the two analytic descriptions to a 0.1 µm
// chord bound. These polylines undergo the ordinary two-way tube check in
// addition to the stricter, continuous per-arc supremum test above.
function corroborate(model,base,ol,conics,tubeWitness){
 const edges=new Map(),nodes=[],points=[];
 function sample({c,a,b,span},put){
   const n=Math.ceil(span*Math.sqrt((norm(a)+norm(b))/.0008));
   good(n>0 && n<=24000,'arc-budget');
   for(let i=0;i<=n;i++){
    const t=i*span/n;
    put(c.map((v,j)=>v+a[j]*Math.cos(t)+b[j]*Math.sin(t)));
   }
 }
 for(const e of model.edges.values()){
  if(e.type===1)continue;
  const c=base.charts.get(e.refs[0]),p=e.uv,poly=[];
  sample(ring(c,p[0],p[1],p.at(-4)-p[0],base),point=>{
   good(nodes.length<24000,'edge-budget');poly.push(nodes.length);nodes.push(point);
  });
  edges.set(e.id,{...e,poly});
 }
 for(let i=0;i<ol.edges;i++){
  let previous;
  sample(sourceArc(conics.get(ol.ranges[i]),false),point=>{
   if(previous){
    good(points.length<6*24000,'ol-budget');
    points.push(...previous,...point);
   }
   previous=point;
  });
 }
 good(tubeWitness({edges,faces:model.faces},1,{segments:points.length/6,positions:new Float64Array(points)},{nodes},null),'tube');
}
function grid(base,lift,normal){
 const {count,inner,layers}=base;
 const nodes=new Array((count+1)*N),triangleCount=(count+1)*N*2;
 const indices=new Uint32Array(triangleCount*3);
 let offset=0,volume=0,area=0;
 const index=(l,row,k)=>((l===inner?row*count:l.base+row)*N+mod(k,N));
 function triangle(f,i,j,k,u,v){
  const a=nodes[i],b=nodes[j],c=nodes[k],norm=normal(f,a,b,c,u,v);
  const s=sub(b,a),t=sub(c,a),cross=s.map((_,m)=>s[(m+1)%3]*t[(m+2)%3]-s[(m+2)%3]*t[(m+1)%3]);
  good(dot(cross,norm)*f.orient>1e-10,'triangle-normal');
  volume+=dot(sub(a,base.origin),cross)/6;area+=Math.hypot(...cross)/2;
  indices[offset++]=i;indices[offset++]=j;indices[offset++]=k;
 }
 for(const l of layers)for(const c of l.charts){
  for(let j=0;j<=l.n;j++){
   for(let k=c.start*Q;k<=c.end*Q;k++){
    const i=index(l,j,k),p=lift(c.f,k*HALF/Q-c.phi,c.v(j/l.n));
    if(!nodes[i])nodes[i]=p;else good(same(p,nodes[i],1e-7),'shared-node');
    if(!j || k===c.start*Q)continue;
    const a=index(l,j-1,k-1),b=index(l,j-1,k),d=index(l,j,k-1);
    const u=(k-.5)*HALF/Q-c.phi,v=c.v((j-.5)/l.n);
    if(l===inner){triangle(c.f,a,i,b,u,v);triangle(c.f,a,d,i,u,v)}
    else{triangle(c.f,a,b,i,u,v);triangle(c.f,a,i,d,u,v)}
   }
  }
 }
 good(offset===indices.length,'triangle-count');
 const array=new Float32Array(indices.length*3),keys=new Map();
 const add=(a,b)=>{
  const key=Math.min(a,b)*nodes.length+Math.max(a,b),dir=a>b?1:-1;
  if(!keys.has(key))keys.set(key,dir);
  else{good(keys.get(key)===-dir,'winding');keys.set(key,0)}
 };
 for(let i=0;i<indices.length;i++){
   const at=indices[i];
   add(at,indices[i%3===2?i-2:i+1]);
   for(let j=0;j<3;j++){
    const v=nodes[at][j];array[i*3+j]=v;
    good(close(v,array[i*3+j],.00016),'packed-surface');
   }
 }
 for(const n of keys.values())good(n===0,'open');
 good(nodes.length-keys.size+triangleCount===0,'topology');
 for(const c of base.charts.values())for(const side of c.f.sides.values()){
   const {edge:e,params:p}=side;
   if(side.side!==0)continue;
   const a=p[0],b=p.at(-1),i=Math.round(c.t(a[1])*c.layer.n),j=Math.round(c.t(b[1])*c.layer.n);
   const start=quarter(c.phi+a[0])*Q,end=quarter(c.phi+b[0])*Q;
   const n=Math.max(Math.abs(j-i),Math.abs(end-start));
   e.poly=Array.from({length:n+1},(_,k)=>index(c.layer,i+Math.sign(j-i)*k,start+Math.sign(end-start)*k));
 }
 return {nodes,array,volume,area};
}
function buildRevolution(model,box,ol,conics,api){
 const {join,normal,lift,witness,floatMetrics,touchingVertices}=api;
 const joins=join(model,1e-7);good(!joins.error,'lift');
 const base=modelProfiles(model);
 for(const c of base.charts.values())trims(c);
 const proof=independentArcs(model,base,ol,conics),extent=envelopes(base,box,lift);
 const check=integrate(base,8),shape=integrate(base,32);
 for(const key of ['volume','area'])good(shape[key]>0 && close(check[key]/shape[key],1,1e-8),'integration');
 corroborate(model,base,ol,conics,api.tubeWitness);
 const generated=grid(base,lift,normal);
 generated.worst=joins.worst;
 good(witness(model,1,ol,generated)==='ok','display-witness');
 good(!touchingVertices(generated.nodes,1),'coincidence');
 const metrics=floatMetrics(generated.array);
 good(close(metrics.volume/generated.volume,1,.003) &&
  close(metrics.area/generated.area,1,.003),'display-metrics');
 const dv=Math.abs(metrics.volume/shape.volume-1),da=Math.abs(metrics.area/shape.area-1);
 good(dv<.0008 && da<.0008,'integral-comparison');
 return {generated,shape,extent,proof,metrics,dv,da};
}


// Positional form of the previously named interpolating spline. The table
// must declare its schema before the first explicit two-point replay.
function readProfile(){
 let first=true;
 return (p,row)=>{
   good(row.prototype===first,'prototype');
   if(first){
    const s=p.s,start=s.indexOf('\xe0\x00curve(spline)\0\xe3\xe0\x01id\0');
    const kind=s.indexOf('\xe0\x01type\0\x0c\xe0\x00gen_info\0\xe2\xe0\x01flip\0',start);
    const pts=s.indexOf('\xe0\x01tan_cond\0\x00\xe0\x02i_pnts\0\xf9',kind);
    const tan=s.indexOf('\xe0\x02end_tangts\0\xf9\x02\x03',pts);
    const par=s.indexOf('\xe0\x02params\0\xf8',tan);
    good(start>0 && kind>start && pts>kind && tan>pts && par>tan && par<row.pos,'schema');
    p.token('\xf7');good(p.int()>0,'reference');
   }
   p.token('\xe3');const id=p.code();good(id>0,'profile-id');
   p.token('\x0c\xe2');
   const flip=p.dir();p.token('\x00');
   if(first)p.token('\xfc\x02');
   const points=p.array(6),tangents=p.array(6);
   if(first)p.token('\xf8\x02');
   const params=p.array(2);
   good(params[0]===0 && Math.abs(params[1]-1)<1e-10,'parameter');
   first=false;
   return {id,type:12,flip,points,tangents,params,tangent:0,fullTangents:false};
 };
}
export function reconstructTurn(raw,info,ol,conics){
 good(raw?.length<=1048576 && !info.validation && info.units?.mm===1 &&
   info.units?.source==='active' && info.build==='12.4.0.0' &&
   ['VisibGeom','CGFPersistTable','ND:0:UnitSystemDef_L03:1'].every(k=>info.index?.get(k)?.check),'source');
 const box=readBodyOutline(raw,info);good(box,'outline');
 const api=revolutionCharts(raw,readProfile()),{model}=api;
 const {generated,proof,metrics,dv,da}=buildRevolution(model,box,ol,conics,api);
 return {faces:generated.array,solid:{
   gap:generated.worst,families:['圆锥','回转面'],coarse:false,agreement:'ok',
   surfaceCount:model.faces.size,curveCount:model.edges.size,
   mm3:metrics.volume,mm2:metrics.area,volumeError:null,areaError:null,
   mixed:{...model.mixed,verifiedEdges:proof.verifiedEdges,seams:proof.seams},
   revolved:{volumeDifference:dv,areaDifference:da,arcBound:proof.bound}
 }};
}

