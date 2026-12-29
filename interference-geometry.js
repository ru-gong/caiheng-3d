// Fast procurement screening, not a Boolean intersection or a contact solver.
// All distances, intervals and evidence points use the original assembly in mm.
import {measureMesh} from './procurement-geometry.js';
const ID=[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
const MAX_PAIRS=3600,MAX_RESULTS=200,MAX_WORK=46000000;
const min=Math.min,max=Math.max,abs=Math.abs;
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
function check(signal){if(signal?.aborted)throw new DOMException('已取消干涉抽查','AbortError')}

function validate(g){
  const {p,i}=g;
  if(!p.every(Number.isFinite))return false;
  if(i)for(const k of i)if(k>=p.length/3)return false;
  const {b,volume,problem}=measureMesh({p,i,m:ID});
  if(!volume||problem)return false;
  g.b=b;g.faces=(i?i.length:p.length/3)/3;
  return true;
}

// Repeated instances share the topology check and local triangle tree.
// Transform each world ray into this frame without normalising its direction,
// so the parameter along the ray remains a physical millimetre distance.
function instance({m,id},g,chord){
  const [a,d,h,,b,e,j,,c,f,k]=m;
  const det=a*(e*k-f*j)+b*(f*h-d*k)+c*(d*j-e*h);
  const scale=max(abs(a),abs(b),abs(c),abs(d),abs(e),abs(f),abs(h),abs(j),abs(k));
  if(!Number.isFinite(det)||abs(det)<=scale**3*1e-13)return null;
  const inverse=[e*k-f*j,c*j-b*k,b*f-c*e, f*h-d*k,a*k-c*h,c*d-a*f, d*j-e*h,b*h-a*j,a*e-b*d].map(x=>x/det);
  if(!inverse.every(Number.isFinite))return null;
  const origin=m.slice(12,15),lo=origin.slice(),hi=origin.slice();
  for(let r=0;r<3;r++)for(let t=0;t<3;t++){
    const u=m[4*t+r]*g.b.min[t],v=m[4*t+r]*g.b.max[t];
    lo[r]+=min(u,v);hi[r]+=max(u,v);
  }
  const dims=hi.map((v,i)=>v-lo[i]),volume=dims[0]*dims[1]*dims[2];
  if(!Number.isFinite(volume)||volume<=0)return null;
  const local=max(...g.b.min.map(abs),...g.b.max.map(abs))*scale;
  // Avoid treating contact, round-off or sub-five-micron slivers as evidence.
  const eps=max(.005,local*(g.p.BYTES_PER_ELEMENT===4?2e-7:1e-13),max(...origin.map(abs))*1e-13);
  const stretch=max(Math.hypot(a,d,h),Math.hypot(b,e,j),Math.hypot(c,f,k));
  return {id,g,origin,inverse,lo,hi,dims,volume,eps,chord,stretch};
}

// Build only for shapes that have a broad-phase candidate. A bounded depth
// and a positional split fallback keep flat or coincident centroids safe.
function indexTriangles(g){
  const {p,i,faces}=g;
  const order=g.order=new Uint32Array(faces);
  for(let k=0;k<faces;k++)order[k]=k*3;
  function build(start,end,level){
    const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    for(let k=start;k<end;k++){
      const q=order[k];
      for(let j=q;j<q+3;j++){
        const n=(i?i[j]:j)*3,x=p[n],y=p[n+1],z=p[n+2];
        if(x<lo[0])lo[0]=x;if(x>hi[0])hi[0]=x;
        if(y<lo[1])lo[1]=y;if(y>hi[1])hi[1]=y;
        if(z<lo[2])lo[2]=z;if(z>hi[2])hi[2]=z;
      }
    }
    const node={start,end,lo,hi};
    if(end-start<=20||level>=22)return node;
    let dim=0;
    for(let j=1;j<3;j++)if(hi[j]-lo[j]>hi[dim]-lo[dim])dim=j;
    const mid=1.5*(hi[dim]+lo[dim]);
    let pivot=start;
    for(let k=start;k<end;k++){
      const q=order[k];
      const center=i?p[i[q]*3+dim]+p[i[q+1]*3+dim]+p[i[q+2]*3+dim]:p[3*q+dim]+p[3*q+3+dim]+p[3*q+6+dim];
      if(center<mid){order[k]=order[pivot];order[pivot++]=q;}
    }
    if(min(pivot-start,end-pivot)<(end-start)*.08)pivot=(start+end)>>1;
    node.left=build(start,pivot,level+1);node.right=build(pivot,end,level+1);
    return node;
  }
  g.root=build(0,faces,0);
}
function crosses(node,o,d){
  let enter=-Infinity,exit=Infinity;
  for(let k=0;k<3;k++){
    if(d[k]===0){
      if(o[k]<node.lo[k]||o[k]>node.hi[k])return false;
    }else{
      const a=(node.lo[k]-o[k])/d[k],b=(node.hi[k]-o[k])/d[k];
      enter=max(enter,min(a,b));exit=min(exit,max(a,b));
      if(enter>exit)return false;
    }
  }
  return true;
}

// Intersect an infinite line with every relevant triangle. Reject samples
// on shared edges, near-duplicate surfaces and non-alternating crossings.
// This keeps a bore, gap or air space between two walls outside the solid.
function intervals(body,world,axis,budget){
  const {inverse:r,origin,g}=body,{p,i}=g;
  if(!g.root&&g.faces>96){indexTriangles(g);budget.work+=g.faces*4;}
  const u=world[0]-origin[0],v=world[1]-origin[1],w=world[2]-origin[2];
  const x=r[0]*u+r[1]*v+r[2]*w,y=r[3]*u+r[4]*v+r[5]*w,z=r[6]*u+r[7]*v+r[8]*w;
  const dx=r[axis],dy=r[3+axis],dz=r[6+axis];
  const o=[x,y,z],d=[dx,dy,dz],dd=dx*dx+dy*dy+dz*dz;
  const nodes=g.root?[g.root]:[null],hits=[];
  const edge=1e-9;
  while(nodes.length){
    const node=nodes.pop();
    if(node){
      budget.work++;
      if(!crosses(node,o,d))continue;
      if(node.left){nodes.push(node.left,node.right);continue;}
    }
    const first=node?node.start:0,end=node?node.end:g.faces;
    budget.work+=end-first;
    if(budget.work>MAX_WORK)return null;
    for(let j=first;j<end;j++){
      const q=node?g.order[j]:3*j;
      const A=(i?i[q]:q)*3,B=(i?i[q+1]:q+1)*3,C=(i?i[q+2]:q+2)*3;
      const ax=p[A],ay=p[A+1],az=p[A+2];
      const ex=p[B]-ax,ey=p[B+1]-ay,ez=p[B+2]-az;
      const fx=p[C]-ax,fy=p[C+1]-ay,fz=p[C+2]-az;
      const hx=dy*fz-dz*fy,hy=dz*fx-dx*fz,hz=dx*fy-dy*fx;
      const det=ex*hx+ey*hy+ez*hz;
      if(det*det<=1e-26*dd*(ex*ex+ey*ey+ez*ez)*(fx*fx+fy*fy+fz*fz))continue;
      const sx=x-ax,sy=y-ay,sz=z-az;
      const s=(sx*hx+sy*hy+sz*hz)/det;
      if(s< -edge||s>1+edge)continue;
      const qx=sy*ez-sz*ey,qy=sz*ex-sx*ez,qz=sx*ey-sy*ex;
      const t=(dx*qx+dy*qy+dz*qz)/det;
      if(t< -edge||s+t>1+edge)continue;
      if(s<edge||t<edge||s+t>1-edge)return null;
      const at=(fx*qx+fy*qy+fz*qz)/det;
      if(!Number.isFinite(at)||hits.length>=256)return null;
      const nx=ey*fz-ez*fy,ny=ez*fx-ex*fz,nz=ex*fy-ey*fx;
      const normal=Math.hypot(nx*r[0]+ny*r[3]+nz*r[6],nx*r[1]+ny*r[4]+nz*r[7],nx*r[2]+ny*r[5]+nz*r[8]);
      hits.push({at,positive:det>0,q,incidence:min(1,abs(det)/normal)});
    }
  }
  if(hits.length%2)return null;
  hits.sort((a,b)=>a.at-b.at);
  for(let j=1;j<hits.length;j++){
    if(hits[j].positive===hits[j-1].positive||hits[j].at-hits[j-1].at<body.eps*.001)return null;
  }
  return hits;
}
// A triangle soup can repeat the same corner in every triangle. Recover
// exact shared corners for the uncertainty estimate only, never for hits.
function adjacentIndices(g){
  if(g.i)return g.i;
  if(g.adjacent)return g.adjacent;
  const {p,b}=g,n=p.length/3;
  const size=2**Math.ceil(Math.log2(2*n)),table=new Uint32Array(size);
  const out=g.adjacent=new Uint32Array(n);
  const scale=1e7/max(...b.max.map((v,k)=>v-b.min[k]));
  for(let k=0;k<n;k++){
    const x=p[3*k],y=p[3*k+1],z=p[3*k+2];
    let h=(Math.imul((x-b.min[0])*scale,73856093)^Math.imul((y-b.min[1])*scale,19349663)^
      Math.imul((z-b.min[2])*scale,83492791))&(size-1);
    while(table[h]){
      const a=(table[h]-1)*3;
      if(p[a]===x&&p[a+1]===y&&p[a+2]===z)break;
      h=(h+1)&(size-1);
    }
    if(!table[h])table[h]=k+1;
    out[k]=table[h]-1;
  }
  return out;
}

// A coarse bore and a finer, concentric shaft can overlap in a polygonal
// approximation even at nominal clearance. For adjacent, nearly smooth
// facets estimate a local sagitta from chord width and turning angle.
// Apply it only as a rejection margin. Sharp edges are not rounded here.
function sagitta(g,q){
  if(g.faces<24)return 0;
  const {p}=g,i=adjacentIndices(g);
  if(!g.head){
    const head=g.head=new Int32Array(p.length/3).fill(-1),next=g.next=new Int32Array(i.length);
    for(let j=0;j<i.length;j++){next[j]=head[i[j]];head[i[j]]=j;}
    g.sag=new Float64Array(g.faces).fill(-1);
  }
  if(g.sag[q/3]>=0)return g.sag[q/3];
  let result=0;
  for(let j=0;j<3;j++){
    const a=i[q+j],b=i[q+(j+1)%3],c=i[q+(j+2)%3];
    let n=-1,steps=0;
    for(let at=g.head[b];at>=0&&steps++<256;at=g.next[at]){
      const base=at-at%3;
      if(base!==q&&i[base+(at+1)%3]===a){n=i[base+(at+2)%3];break;}
    }
    if(n<0)continue;
    const x=p[3*b]-p[3*a],y=p[3*b+1]-p[3*a+1],z=p[3*b+2]-p[3*a+2];
    const u=p[3*c]-p[3*a],v=p[3*c+1]-p[3*a+1],w=p[3*c+2]-p[3*a+2];
    const l=p[3*a]-p[3*n],m=p[3*a+1]-p[3*n+1],r=p[3*a+2]-p[3*n+2];
    const px=y*w-z*v,py=z*u-x*w,pz=x*v-y*u;
    const sx=y*r-z*m,sy=z*l-x*r,sz=x*m-y*l;
    const len=Math.hypot(px,py,pz),other=Math.hypot(sx,sy,sz);
    const cosine=(px*sx+py*sy+pz*sz)/(len*other);
    if(!(cosine>.76&&cosine<.9999999999))continue;
    const width=min(len,other)/Math.hypot(x,y,z);
    result=max(result,.5*width*Math.tan(.25*Math.acos(cosine)));
  }
  g.sag[q/3]=result;
  return result;
}

function clearOfSurface(body,line,k,at,eps){
  const front=line[k],back=line[k+1];
  const before=(at-front.at)*front.incidence,after=(back.at-at)*back.incidence;
  // A point must be inside by a normal distance, not just by a long
  // grazing path. Cap the file-wide chord margin for genuinely thin foil.
  const wall=(back.at-front.at)*min(front.incidence,back.incidence);
  const guard=max(eps*.5,min(body.chord,wall*.1));
  if(!(before>guard&&after>guard))return false;
  return before>body.stretch*sagitta(body.g,front.q)&&after>body.stretch*sagitta(body.g,back.q);
}
function longest(a,b,eps,first,second){
  let best=null;
  for(let i=0,j=0;i<a.length&&j<b.length;){
    const low=max(a[i].at,b[j].at),high=min(a[i+1].at,b[j+1].at);
    const mid=(high+low)*.5;
    if(high-low>eps&&(!best||high-low>best.depth)&&
      clearOfSurface(first,a,i,mid,eps)&&clearOfSurface(second,b,j,mid,eps))best={depth:high-low,mid};
    if(a[i+1].at<b[j+1].at)i+=2;else j+=2;
  }
  return best;
}
function interior(body,point,k,eps,budget){
  const span=intervals(body,point,k,budget);
  if(!span)return false;
  for(let i=0;i<span.length;i+=2)if(span[i].at<0&&span[i+1].at>0)return clearOfSurface(body,span,i,0,eps);
  return false;
}

// Staggered samples avoid symmetry planes and triangle diagonals, with
// extra near-edge lines for sleeves. All positions are deterministic.
const offsets=[
  [.481,.527],[.267,.319],[.764,.238],[.641,.852],[.347,.713],[.121,.469],[.897,.552],[.535,.087],[.439,.928],
  [.009,.475],[.991,.533],[.472,.011],[.526,.992],[.079,.078],[.936,.089],[.091,.917],[.909,.938],
  [.627,.398],[.429,.286],[.763,.63],[.186,.728],[.505,.756],[.216,.167],[.714,.134],[.795,.786],
  [.52,.344],[.334,.542],[.333,.921],[.082,.349],[.873,.361],[.841,.874],[.634,.650],[.142,.814]
];
const neighbours=[[-.021,.003],[.017,-.002],[.003,.019],[-.004,-.022],
  [.025,.017],[-.018,.022],[.016,-.021],[-.021,-.019]];
function supported(lines){
  if(lines.length<3)return false;
  const [p,q]=lines;
  return lines.some(r=>abs((q.u-p.u)*(r.v-p.v)-(q.v-p.v)*(r.u-p.u))>1e-4);
}
function sample(a,b,count,budget){
  const eps=max(a.eps,b.eps),lo=a.lo.map((x,k)=>max(x,b.lo[k])),dims=a.hi.map((x,k)=>min(x,b.hi[k])-lo[k]);
  const axes=[0,1,2].sort((i,j)=>dims[i]-dims[j]);
  let valid=0,evidence=null;
  for(const axis of axes){
    const U=(axis+1)%3,V=(axis+2)%3;
    const hits=[];
    // Refine a sparse hit with a small local stencil instead of accepting
    // an isolated line or missing a narrow, oblique overlap outright.
    for(let j=0;j<count+neighbours.length;j++){
      if(budget.work>MAX_WORK)return null;
      if(j>=count&&(!hits.length||hits.length>=3&&supported(hits)))break;
      let u,v;
      if(j<count)[u,v]=offsets[j];
      else{
        const [du,dv]=neighbours[j-count];
        u=hits[0].u+du;v=hits[0].v+dv;
        if(u<=0||u>=1||v<=0||v>=1)continue;
      }
      const point=lo.slice();
      point[axis]+=.5*dims[axis];point[U]+=dims[U]*u;point[V]+=dims[V]*v;
      const x=intervals(a,point,axis,budget);
      if(!x)continue;
      if(!x.length){valid++;continue;}
      const y=intervals(b,point,axis,budget);
      if(!y)continue;
      valid++;
      const hit=longest(x,y,eps,a,b);
      if(!hit)continue;
      point[axis]+=hit.mid;
      // Reject tangencies or a ray lying on an exterior side. The reported
      // midpoint must be inside both objects in the other two axes as well.
      if(interior(a,point,U,eps,budget)&&interior(b,point,U,eps,budget)&&
         interior(a,point,V,eps,budget)&&interior(b,point,V,eps,budget)){
        hits.push({u,v,point,depth:hit.depth});
      }
    }
    if(supported(hits)&&(!evidence||hits.length>evidence.hits)){
      const best=hits.reduce((p,q)=>p.depth>=q.depth?p:q);
      evidence={a:min(a.id,b.id),b:max(a.id,b.id),axis:'XYZ'[axis],hits:hits.length,point:best.point,depth:best.depth};
      if(hits.length>=count*.5)return evidence;
    }
  }
  return evidence||(valid>=3?false:null);
}


// Bounded min-heap: favour near-coincident envelopes and then substantial
// overlaps. A high broad-phase score alone never generates a reported pair.
function retain(heap,score,a,b){
  if(heap.length<MAX_PAIRS){
    let at=heap.length;
    while(at){
      const parent=(at-1)>>1;
      if(heap[parent].score<=score)break;
      heap[at]=heap[parent];at=parent;
    }
    heap[at]={score,a,b};
  }else if(score>heap[0].score){
    let at=0;
    for(;;){
      let next=at*2+1;
      if(next>=heap.length)break;
      if(next+1<heap.length&&heap[next+1].score<heap[next].score)next++;
      if(heap[next].score>=score)break;
      heap[at]=heap[next];at=next;
    }
    heap[at]={score,a,b};
  }
}
function sweepAxis(list){
  let axis=0,best=0;
  for(let k=0;k<3;k++){
    let lower=Infinity,upper=-Infinity,width=0;
    for(const item of list){lower=min(lower,item.lo[k]);upper=max(upper,item.hi[k]);width+=item.dims[k];}
    const ratio=(upper-lower)/width;
    if(ratio>best){best=ratio;axis=k;}
  }
  return axis;
}

export async function sampleInterferences(data,progress=()=>{},signal){
  if(data.surfaceTargets)return compareSurfaces(data,progress,signal);
  const {geometries,instances,count,budgetExcluded}=data;
  let stamp=performance.now(),truncated=!!budgetExcluded;
  const tick=async value=>{
    check(signal);progress(Math.floor(value));
    // A no-Worker environment uses the same path, cooperatively.
    if(signal||typeof document!=='undefined')await pause();
    check(signal);stamp=performance.now();
  };
  check(signal);
  for(let k=0;k<geometries.length;k++){
    const g=geometries[k];
    try{g.valid=validate(g);}catch{g.valid=false;}
    if(performance.now()-stamp>=15)await tick(80+320*(k+1)/geometries.length);
  }
  const solids=[];
  for(const entry of instances){
    const g=geometries[entry.geom];
    if(!g.valid)continue;
    const part=instance(entry,g,data.chord||0);
    if(part)solids.push(part);
  }
  if(data.targets){
    const map=new Map(solids.map(b=>[b.id,b]));
    const pairs=[];
    let tested=0,invalid=0,incomplete=0;
    for(let j=0;j<data.targets.length;j++){
      const [i,k]=data.targets[j],a=map.get(i),b=map.get(k);
      if(!a||!b)invalid++;
      else{
        const budget={work:0};
        const result=sample(a,b,data.density,budget);
        if(result===null||budget.work>MAX_WORK)incomplete++;
        else{
          tested++;
          if(result)pairs.push(result);
        }
      }
      if(performance.now()-stamp>=20)await tick(420+570*(j+1)/data.targets.length);
    }
    check(signal);
    return {pairs,tested,invalid,incomplete,validIds:Array.from(map.keys()),budgetExcluded};
  }
  const eligible=solids.length,excluded=count-eligible,axis=sweepAxis(solids);
  solids.sort((a,b)=>a.lo[axis]-b.lo[axis]||a.id-b.id);
  await tick(420);
  let candidates=0;
  const queue=[];
  for(let i=0;i<eligible;i++){
    const a=solids[i];
    for(let j=i+1;j<eligible;j++){
      const b=solids[j];
      if(b.lo[axis]>=a.hi[axis]-a.eps)break;
      const eps=max(a.eps,b.eps);
      const x=min(a.hi[0],b.hi[0])-max(a.lo[0],b.lo[0]);if(x<=eps)continue;
      const y=min(a.hi[1],b.hi[1])-max(a.lo[1],b.lo[1]);if(y<=eps)continue;
      const z=min(a.hi[2],b.hi[2])-max(a.lo[2],b.lo[2]);if(z<=eps)continue;
      const overlap=x*y*z;
      const score=overlap/min(a.volume,b.volume)+overlap/max(a.volume,b.volume)+.005*Math.log1p(overlap);
      candidates++;retain(queue,score,a,b);
    }
    if(performance.now()-stamp>=15)await tick(420+100*(i+1)/eligible);
  }
  if(candidates>queue.length)truncated=true;
  queue.sort((x,y)=>y.score-x.score||x.a.id-y.a.id||x.b.id-y.b.id);
  const budget={work:0},pairs=[];
  const density=queue.length>1200?13:queue.length>250?17:queue.length>48?25:offsets.length;
  let tested=0;
  await tick(520);
  for(let j=0;j<queue.length;j++){
    if(pairs.length>=MAX_RESULTS||budget.work>MAX_WORK){truncated=true;break;}
    const {a,b}=queue[j];
    const hit=sample(a,b,density,budget);
    if(budget.work>MAX_WORK){truncated=true;break;}
    if(hit!==null)tested++;
    if(hit)pairs.push(hit);
    if(performance.now()-stamp>=15)await tick(520+470*(j+1)/queue.length);
  }
  check(signal);
  return {pairs,tested,skipped:candidates-tested,candidates,truncated,eligible,excluded,budgetExcluded};
}
async function compareSurfaces(data,progress,signal){
 const {computeClearance}=await import('./clearance-geometry.js');
 const meshes=new Map();
 for(const {id,m,geom} of data.instances){
   const {p,i}=data.geometries[geom];
   meshes.set(id,{p,i,m});
 }
 let start=performance.now(),stamp=start;
 const facts=[];
 for(const [x,y] of data.surfaceTargets){
   check(signal);
   const a=meshes.get(x),b=meshes.get(y);
   let row=null;
   if(a&&b&&performance.now()-start<50000)try{
     const r=computeClearance(a,b,{timeLimitMs:1250});
     if(r.complete&&Number.isFinite(r.distance)&&r.distance>=0)row={gap:r.distance,precision:r.precision,pointA:r.pointA,pointB:r.pointB};
   }catch{}
   facts.push(row);
   if(performance.now()-stamp>18){
     progress(Math.floor(80+900*facts.length/data.surfaceTargets.length));
     if(signal||typeof document!=='undefined')await pause();
     stamp=performance.now();
   }
 }
 return {facts};
}
