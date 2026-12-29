// Registration in assembled millimetres. Search uses only SO(3) and
// translations, without changing scale, handedness or relative part poses.
// Rotations are row-major inside this module; the returned 4x4 matrix uses
// Three.js column order and left-multiplies the reference world matrix.
import {nearest,unitNormal,hitRecord} from './revision-spatial.js';
const I=[1,0,0,0,1,0,0,0,1],zero=[0,0,0];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const times=(a,c)=>[a[0]*c,a[1]*c,a[2]*c];
const norm=a=>Math.hypot(a[0],a[1],a[2]);
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const plus=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const unit=a=>times(a,1/norm(a));
const rotate=(r,p)=>[r[0]*p[0]+r[1]*p[1]+r[2]*p[2],r[3]*p[0]+r[4]*p[1]+r[5]*p[2],r[6]*p[0]+r[7]*p[1]+r[8]*p[2]];
const transpose=r=>[r[0],r[3],r[6],r[1],r[4],r[7],r[2],r[5],r[8]];
const mul=(a,b)=>a.map((_,i)=>{const k=i-i%3,j=i%3;return a[k]*b[j]+a[k+1]*b[j+3]+a[k+2]*b[j+6]});
const angle=r=>Math.acos(Math.max(-1,Math.min(1,(r[0]+r[4]+r[8]-1)*.5)));
function frame(x,y){
 x=unit(x);
 const z=unit(cross(x,y));
 return [...x,...cross(z,x),...z];
}
function spin(v){
 const a=norm(v);
 if(a<1e-16)return I;
 const [x,y,z]=times(v,1/a),s=Math.sin(a),c=Math.cos(a),q=1-c;
 return [c+x*x*q,x*y*q-z*s,x*z*q+y*s,x*y*q+z*s,c+y*y*q,y*z*q-x*s,
  x*z*q-y*s,y*z*q+x*s,c+z*z*q];
}

// Symmetric Jacobi diagonalisation. Degenerate eigenspaces are handled by
// additional face frames and competing-pose checks, not an arbitrary sign.
function axes(mesh){
 let m=Array.from(mesh.moments,x=>x/mesh.radius**2),r=I;
 for(let k=0;k<32;k++){
  const ix=[1,2,5].sort((a,b)=>Math.abs(m[b])-Math.abs(m[a]))[0];
  if(Math.abs(m[ix])<1e-13)break;
  const i=Math.floor(ix/3),j=ix%3,v=I.slice();
  const a=.5*Math.atan2(2*m[ix],m[4*i]-m[4*j]);
  v[4*i]=v[4*j]=Math.cos(a);v[ix]=Math.sin(a);v[3*j+i]=-v[ix];
  m=mul(mul(v,m),transpose(v));r=mul(v,r);
 }
 const order=[0,1,2].sort((a,b)=>m[b*4]-m[a*4]);
 const dirs=order.map(i=>r.slice(i*3,i*3+3));
 return {dirs,values:order.map(i=>m[i*4])};
}

// Deterministic area-stratified points. Adjacent samples are spread over
// each triangle, so sparse and dense triangulations receive equal area weight.
function samples(mesh,count,phase){
 const {area,total,nf,tri,xyz}=mesh,out=[];
 let at=0,sum=area[0];
 for(let j=0;j<count;j++){
  const target=total*(j+phase)/count;
  while(at<nf-1&&sum<=target)sum+=area[++at];
  if(!area[at])continue;
  const s=Math.sqrt(((j+phase)*.7548776662466927)%1),t=((j+phase)*.5698402909980532)%1;
  const a=tri[3*at],b=tri[3*at+1],c=tri[3*at+2];
  const p=[];
  for(let k=0;k<3;k++)p.push(xyz[a+k]*(1-s)+xyz[b+k]*(s-s*t)+xyz[c+k]*s*t);
  out.push({p,at});
 }
 return out;
}
function probes(pair,count,detail=false){
 return pair.map((m,i)=>{
  const cloud=samples(m,count,i?.382:.618);
  // Extra triangle centroids during hypothesis ranking keep small, sparse
  // occurrences in play. The reported metrics remain strictly area weighted.
  if(detail&&m.parts.length>1){
   const limit=Math.min(18,m.parts.length*4);
   for(let j=0;j<limit;j++){
    const part=m.parts[j%m.parts.length];
    const at=part.f+Math.floor((((j+.45)*.7548776662466927)%1)*part.faces);
    if(!m.area[at])continue;
    const a=m.tri[at*3],b=m.tri[at*3+1],c=m.tri[at*3+2];
    const p=[0,1,2].map(k=>(m.xyz[a+k]+m.xyz[b+k]+m.xyz[c+k])/3);
    cloud.push({p,at});
   }
  }
  return cloud;
 });
}
function directions(m,cloud){
 const group=[];
 for(const {at} of cloud){
  const n=unitNormal(m,at);
  const g=group.find(t=>Math.abs(dot(n,t.n))>.999999);
  if(g)g.w++;
  else if(group.length<512)group.push({n,w:1});
 }
 return group.filter(g=>g.w>=3).sort((a,b)=>b.w-a.w).slice(0,5).map(t=>t.n);
}
function bases(pair,data,initial){
 const [old,now]=pair,scale=Math.min(old.radius,now.radius),poses=[];
 const add=(r,t=zero)=>{
  if(r.some(x=>!Number.isFinite(x)))return;
  if(poses.some(b=>r.every((v,k)=>Math.abs(v-b.r[k])<1e-7)&&norm(sub(t,b.t))<scale*1e-8))return;
  poses.push({r,t});
 };
 add(I,sub(old.center,now.center)); // Retain the original world placement.
 add(I);
 if(initial)add(initial);
 const [a,b]=pair.map(axes),x=frame(a.dirs[0],a.dirs[1]);
 for(let i=0;i<3;i++)for(let j=0;j<3;j++)if(i!==j)
  for(const s of [-1,1])for(const u of [-1,1]){
   const y=frame(times(b.dirs[i],s),times(b.dirs[j],u));
   add(mul(transpose(y),x));
  }
 // Sharp planar features provide seeds even after a localized revision
 // changes the eigenvectors. Use unordered, unoriented normal pairs.
 const normals=pair.map((m,index)=>directions(m,data[index]));
 const frames=normals.map(dirs=>{
  const out=[];
  for(let i=0;i<dirs.length;i++)for(let j=0;j<dirs.length;j++)if(i!==j){
   const a=dirs[i],b=dirs[j];
   if(Math.abs(dot(a,b))<.965)out.push(frame(a,b));
  }
  return out.slice(0,6);
 });
 for(const p of frames[0])for(const q of frames[1])for(const s of [-1,1])for(const u of [-1,1]){
  const f=q.map((v,i)=>v*(i<3?s:i<6?u:s*u));
  add(mul(transpose(f),p));
 }
 // Near rotational symmetry can hide a small indexing feature. Search
 // around the well-separated axis instead of trusting the secondary axes.
 const gap=z=>[Math.abs(z.values[0]-z.values[1]),Math.abs(z.values[1]-z.values[2])];
 const ga=gap(a),gb=gap(b);
 if(Math.min(...ga,...gb)<.09){
  const i=ga[0]>ga[1]?0:2,j=gb[0]>gb[1]?0:2;
  const p=frame(a.dirs[i],a.dirs[1]);
  for(const sign of [-1,1]){
   const q=frame(times(b.dirs[j],sign),b.dirs[1]),r=mul(transpose(q),p);
   for(let k=0;k<24;k++)add(mul(spin(times(b.dirs[j],k*Math.PI/12)),r));
  }
 }
 // An added or deleted occurrence far from the rest of an assembly
 // can displace both the global centroid and its principal axes. Also try
 // anchoring the translation on an unchanged, substantial component.
 if(old.parts.length>1||now.parts.length>1){
  const largest=s=>s.parts.slice().sort((a,b)=>b.weight-a.weight).slice(0,5);
  const matches=[];
  for(const a of largest(old))for(const b of largest(now)){
   const ratio=Math.min(a.weight,b.weight)/Math.max(a.weight,b.weight);
   if(ratio>.97)matches.push({a,b,priority:Math.min(a.weight,b.weight)*ratio});
  }
  const anchors=matches.sort((a,b)=>b.priority-a.priority).slice(0,2);
  if(anchors.length){
   if(anchors.length===2){
    const [p,q]=anchors,u=sub(p.a.anchor,q.a.anchor),v=sub(p.b.anchor,q.b.anchor);
    if(norm(u)>scale*.01&&norm(v)>scale*.01)for(let k=0;k<4;k++){
     const i=a.dirs[k]||normals[0][0],j=b.dirs[k]||normals[1][0];
     if(!i||!j)continue;
     if(Math.abs(dot(i,unit(u)))>.97||Math.abs(dot(j,unit(v)))>.97)continue;
     for(const sign of [-1,1]){
      const r=mul(transpose(frame(times(j,sign),v)),frame(i,u));
      add(r,sub(p.b.anchor,rotate(r,p.a.anchor)));
     }
    }
   }
   const candidates=poses.slice(0,84);
   for(const {a,b} of anchors)for(const {r} of candidates)add(r,sub(b.anchor,rotate(r,a.anchor)));
  }
 }
 return poses;
}

export function inversePose({r,t}){
 const inv=transpose(r);
 return {r:inv,t:times(rotate(inv,t),-1)};
}
function visit(pair,data,pose,callback){
 const back=inversePose(pose);
 for(let i=0;i<2;i++){
  const hit=hitRecord(),mesh=pair[1-i],{r,t}=i?back:pose;
  for(const {p} of data[i]){
   const q=plus(rotate(r,p),t);
   const d=nearest(mesh,q[0],q[1],q[2],hit);
   callback(Math.sqrt(d),q,hit,mesh,i,p);
  }
 }
}
function score(pair,data,pose,tolerance){
 const d=[];
 visit(pair,data,pose,x=>d.push(x));
 d.sort((a,b)=>a-b);
 const n=d.length,trim=Math.ceil(n*.77);
 let sum=0,robust=0,inside=0,capped=0;
 const cap=.3*Math.min(pair[0].radius,pair[1].radius);
 for(let i=0;i<n;i++){
  const q=d[i]*d[i];
  sum+=q;capped+=Math.min(cap*cap,q);
  if(i<trim)robust+=q;
  if(d[i]<=tolerance)inside++;
 }
 const rms=Math.sqrt(sum/n),fit=Math.sqrt(robust/trim),p95=d[Math.floor(n*.95)];
 // Include a light all-surface term to retain an asymmetric local detail
 // when several global orientations have similar trimmed costs.
 const loss=fit+.14*d[Math.floor(n*.5)]+.022*Math.min(cap,p95)+.008*Math.sqrt(capped/n);
 return {pose,loss,rms,fit,p95,overlap:inside/n,points:n};
}

// Damped 6 x 6 symmetric normal equations. Rotational columns are scaled
// by the surface radius, so the regulariser is independent of model units.
function solve(A,b){
 for(let i=0;i<6;i++){
  for(let j=0;j<i;j++)A[6*j+i]=A[6*i+j];
  A[7*i]+=1e-9;
 }
 for(let k=0;k<6;k++){
  const d=A[7*k];
  if(!(d>1e-15))return null;
  for(let i=k+1;i<6;i++){
   const q=A[i*6+k]/d;
   for(let j=k;j<6;j++)A[i*6+j]-=q*A[k*6+j];
   b[i]-=q*b[k];
  }
 }
 for(let k=5;k>=0;k--){
  for(let j=k+1;j<6;j++)b[k]-=b[j]*A[k*6+j];
  b[k]/=A[7*k];
 }
 return b;
}

function refine(pair,data,start,iterations){
 let pose=start;
 const radius=Math.min(pair[0].radius,pair[1].radius);
 for(let k=0;k<iterations;k++){
  const rows=[],distance=[];
  visit(pair,data,pose,(d,q,hit,mesh,reverse,p)=>{
   const near=[hit.x,hit.y,hit.z],n=unitNormal(mesh,hit.t);
   const point=reverse?plus(rotate(pose.r,near),pose.t):q;
   rows.push({point,d,normal:reverse?rotate(pose.r,n):n,residual:sub(point,reverse?p:near)});
   distance.push(d);
  });
  distance.sort((a,b)=>a-b);
  const q=distance[Math.floor(distance.length*.72)];
  if(q<radius*2e-11)break;
  const scale=Math.max(radius*1e-10,1.8*q);
  const A=new Float64Array(36),b=new Float64Array(6),J=new Float64Array(6);
  function accumulate(x,y,z,nx,ny,nz,e,weight){
   J[0]=(y*nz-z*ny)/radius;J[1]=(z*nx-x*nz)/radius;J[2]=(x*ny-y*nx)/radius;
   J[3]=nx;J[4]=ny;J[5]=nz;
   for(let i=0;i<6;i++){
    const w=weight*J[i];
    b[i]-=w*e;
    for(let j=0;j<=i;j++)A[i*6+j]+=w*J[j];
   }
  }
  for(const {point:[x,y,z],d,normal:n,residual:v} of rows){
   const w=1/(1+(d/scale)**4);
   if(w<1e-9)continue;
   accumulate(x,y,z,n[0],n[1],n[2],dot(n,v),w);
   // Small tangential weight helps planar, open and nearly singular data.
   const c=.026*w;
   accumulate(x,y,z,1,0,0,v[0],c);accumulate(x,y,z,0,1,0,v[1],c);accumulate(x,y,z,0,0,1,v[2],c);
  }
  const dx=solve(A,b);
  if(!dx)break;
  const v=times(dx,1/radius),u=[dx[3],dx[4],dx[5]];
  if(norm(v)+norm(u)/radius<1e-11)break;
  const step=Math.min(1,.33/Math.max(1e-12,norm(v)),.45*radius/Math.max(radius*1e-12,norm(u)));
  const change=spin(times(v,step));
  pose={r:mul(change,pose.r),t:plus(rotate(change,pose.t),times(u,step))};
 }
 return pose;
}

function toWorld([a,b],pose){
 const {r,t}=pose;
 const u=sub(plus(b.center,t),rotate(r,a.center));
 return [r[0],r[3],r[6],0,r[1],r[4],r[7],0,r[2],r[5],r[8],0,...u,1];
}
function originalRotation(item){
 const m=item?.m;
 if(!m)return null;
 const x=m.slice(0,3),y=m.slice(4,7),z=m.slice(8,11);
 if(!(norm(x)*norm(y)*norm(z)>0)||dot(cross(unit(x),unit(y)),unit(z))<.999999)return null;
 return frame(x,y);
}


// A trimmed least-squares minimum can tilt a machined flat to chase one
// changed slot. Keep the unrefined placement and the strongest planar
// frames in competition when the common surface itself fits poorly.
function envelopeCenter({xyz,tri,order,live},r){
 const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
 for(let k=0;k<live;k++)for(let j=0;j<3;j++){
  const o=tri[3*order[k]+j];
  for(let i=0;i<3;i++){
   const x=r[3*i]*xyz[o]+r[3*i+1]*xyz[o+1]+r[3*i+2]*xyz[o+2];
   if(x<lo[i])lo[i]=x;
   if(x>hi[i])hi[i]=x;
  }
 }
 return times(plus(lo,hi),.5);
}
function stablePlacement(pair,cloud,fit,base,poses,rotation,initialOld,initialNow,tolerance){
 const [a,b]=pair,scale=Math.min(a.radius,b.radius);
 const marginal=fit.fit>Math.max(scale*1e-5,Math.min(tolerance*.4,scale*.002));
 if(!marginal)return null;
 const little=fit.overlap>=.85;
 const admissible=q=>q.loss<=fit.loss*(little?1.025:1.24)&&q.rms<=fit.rms*(little?1.015:1.12)&&
  q.overlap>=fit.overlap-(little?.007:.035)&&q.overlap>=.15;
 // Give the published placement priority only for weak fits where it
 // already explains a comparable surface fraction. A real angular change
 // with a good fit is never silently rounded to the nearest CAD axis.
 if(admissible(base))return {...base,retained:'world'};
 if(rotation&&a.parts.length===1&&b.parts.length===1){
  const x=sub(a.center,initialOld.m.slice(12,15)),y=sub(b.center,initialNow.m.slice(12,15));
  const q=score(pair,cloud,{r:rotation,t:sub(rotate(rotation,x),y)},tolerance);
  if(admissible(q))return {...q,retained:'local'};
 }
 const target=envelopeCenter(b,I);
 const candidates=[],seen=[];
 for(const seed of poses){
  if(seen.some(r=>angle(mul(r,transpose(seed.r)))<1e-6))continue;
  seen.push(seed.r);
  for(const t of [seed.t,sub(target,envelopeCenter(a,seed.r))]){
   const q=score(pair,cloud,{r:seed.r,t},tolerance);
   if(admissible(q))candidates.push(q);
  }
  if(seen.length>=5)break;
 }
 if(!candidates.length)return null;
 // Compare normals independently of mesh orientation and winding.
 const normals=pair.map((m,i)=>directions(m,cloud[i]));
 if(normals.some(x=>x.length<2))return null;
 function flat(q){
  let matched=0;
  for(const n of normals[0]){
   const v=rotate(q.pose.r,n);
   if(normals[1].some(m=>Math.abs(dot(v,m))>1-1e-8))matched++;
  }
  return matched;
 }
 const current=flat(fit);
 const planar=candidates.filter(q=>flat(q)>=Math.max(current,2));
 const best=planar.sort((p,q)=>flat(q)-flat(p)||p.loss-q.loss)[0];
 return best&&{...best,retained:'axes'};
}

export function alignSurfaces(old,now,{mode='auto',tolerance=.1,initialOld,initialNow},progress=()=>{}){
 if(mode!=='world'&&mode!=='auto')throw Error('请选自动套合或保留原位。');
 const pair=[old,now],radius=Math.min(old.radius,now.radius);
 const finalProbes=probes(pair,1450),numeric=Math.max(radius*1e-8,1e-9);
 const probeTolerance=Math.max(numeric,tolerance);
 const base=score(pair,finalProbes,{r:I,t:sub(old.center,now.center)},probeTolerance);
 let best=base,ambiguous=false,seeds=1;
 if(mode==='auto'){
  const a=originalRotation(initialOld),b=originalRotation(initialNow);
  const rotation=a&&b?mul(transpose(b),a):null;
  const start=bases(pair,probes(pair,720),rotation);
  seeds=start.length;
  const brief=probes(pair,90,true),medium=probes(pair,245),fine=probes(pair,615,true);
  const rank=(x,y)=>x.loss-y.loss;
  const poses=start.map((p,i)=>{
   if((i&31)===0)progress(.13+.08*i/start.length,'核对双向覆盖');
   return score(pair,brief,p,probeTolerance);
  }).sort(rank).slice(0,8);
  const candidates=[];
  progress(.21,'比较装配坐标与主方向');
  for(let j=0;j<poses.length;j++){
   const trial=refine(pair,medium,poses[j].pose,7);
   candidates.push(score(pair,fine,trial,probeTolerance));
   progress(.21+.17*(j+1)/poses.length,'拟合两图共有表面');
  }
  const finalists=[base];
  for(const {pose} of candidates.sort(rank).slice(0,4)){
   const trial=refine(pair,fine,pose,12);
   finalists.push(score(pair,finalProbes,trial,probeTolerance));
  }
  finalists.sort(rank);
  // Return the original placement when differences are numerical ties.
  const tie=radius*1e-8;
  const first=finalists[0];
  best=finalists.filter(q=>q.loss<=first.loss+tie).sort((a,b)=>angle(a.pose.r)-angle(b.pose.r))[0];
  const refined=refine(pair,finalProbes,best.pose,8);
  const q=score(pair,finalProbes,refined,probeTolerance);
  if(q.loss+tie<best.loss)best=q;
  const stable=stablePlacement(pair,finalProbes,best,base,poses.map(v=>v.pose),rotation,initialOld,initialNow,probeTolerance);
  if(stable)best=stable;
  for(const alt of finalists){
   const distinct=angle(mul(alt.pose.r,transpose(best.pose.r)))>.01||norm(sub(alt.pose.t,best.pose.t))>radius*.002;
   if(distinct&&alt.loss<=best.loss*1.05+Math.max(numeric,radius*1e-6))ambiguous=true;
  }
 }
 const warnings=[];
 const ratio=Math.max(old.radius/now.radius,now.radius/old.radius);
 // A generous colour threshold must not by itself certify a poor fit.
 const trust=Math.min(probeTolerance,Math.max(numeric,radius*.012));
 const coverage=trust<probeTolerance?score(pair,finalProbes,best.pose,trust).overlap:best.overlap;
 let confidence=coverage>=.9&&best.fit<trust*.5?'high':coverage>=.55&&best.fit<trust*2?'medium':'low';
 if(ratio>1.5){
  confidence='low';warnings.push('两图整体尺寸差异大，请核对单位和选择范围。未自动缩放。');
 }
 if(mode==='auto'&&pair.some(m=>axes(m).values[2]<1e-9)){
  if(confidence==='high')confidence='medium';
  warnings.push('有一侧近似平面，请核对轮廓方向及平面内的位置。');
 }
 if(best.retained&&confidence==='low')warnings.push(best.retained==='world'?'微调未显著改善拟合，已优先保留原图坐标。':'微调未显著改善拟合，已优先保留主要方向。');
 if(ambiguous){
  if(confidence==='high')confidence='medium';
  warnings.push('存在几何相近的多个方向，请用不对称特征核对朝向。');
 }
 if(confidence==='low')warnings.push('共有表面拟合不足，着色可能包含位置偏差。请检查单位、对应零件或改用原位。');
 if(old.live<old.nf||now.live<now.nf)warnings.push('已排除零面积三角面。');
 const matrix=(best===base||best.retained==='world')?[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]:toWorld(pair,best.pose);
 return {pose:best.pose,alignment:{mode,matrix,retained:best.retained||null,rms:best.rms,p95:best.p95,fitRms:best.fit,overlap:best.overlap,
  confidence,ambiguous,warnings,angle:angle(best.pose.r)*180/Math.PI,initialRms:base.rms,initialOverlap:base.overlap,
  tolerance:probeTolerance,samples:best.points,seeds}};
}
