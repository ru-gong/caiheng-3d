import {compareTriangles,loadTriangle,triangle,witness} from './clearance-triangles.js';

const LEAF=5;
const FORMAT='网格、索引或原装配坐标无效，请核对这两件的原图。';
const LARGE='两件合计网格过大。请改用普通精度，或导入简化后的两件再试。';
const fail=message=>{throw Error(message);};
const abort=()=>{throw new DOMException('已取消距离测量','AbortError');};
const nowDefault=()=>performance.now();
const numbers=a=>a&&Number.isInteger(a.length)&&a.length>0&&a.length%3===0;
export function checkClearanceSize(inputs,lowMemory=false) {
  let vertices=0,triangles=0,bytes=0;
  for(const {p,i,m} of inputs) {
    if(!numbers(p)||i!=null&&!numbers(i)||m?.length!==16||!m.every(Number.isFinite)||
      m[3]!==0||m[7]!==0||m[11]!==0||m[15]!==1)fail(FORMAT);
    vertices+=p.length/3;triangles+=(i?.length??p.length/3)/3;
    bytes+=(p.byteLength||8*p.length)+(i?.byteLength||0);
  }
  // Inputs, double world coordinates, triangle order, balanced nodes and
  // temporary centroid keys are priced separately. No material or texture data.
  const estimate=bytes+24*vertices+76*triangles;
  if(vertices>2000000||triangles>1200000||bytes>64*1048576||
     estimate>(lowMemory?68:176)*1048576)fail(LARGE);
  return {vertices,triangles,estimate};
}
function worldMesh({p:src,i,m},origin,tick) {
  const p=new Float64Array(src.length),n=(i?.length??p.length/3)/3;
  const box=new Float64Array([Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]);
  let scale=1;
  const u=m[12]-origin[0],v=m[13]-origin[1],w=m[14]-origin[2];
  for(let j=0;j<src.length;j+=3){
    const a=src[j],b=src[j+1],c=src[j+2];
    const x=m[0]*a+m[4]*b+m[8]*c+u,y=m[1]*a+m[5]*b+m[9]*c+v,z=m[2]*a+m[6]*b+m[10]*c+w;
    scale=Math.max(scale,Math.abs(x),Math.abs(y),Math.abs(z));
    if(!(scale<=2e11))fail(FORMAT);
    p[j]=x;p[j+1]=y;p[j+2]=z;
    if(!(j&32767))tick();
  }
  // Only indexed vertices contribute to bounds. Validate the complete range
  // first so no bad triangle can be silently omitted by an early bound.
  for(let j=0;j<n*3;j++){
    const k=i?i[j]:j;
    if(!Number.isInteger(k)||k<0||k>=p.length/3)fail(FORMAT);
    const at=k*3,x=p[at],y=p[at+1],z=p[at+2];
    if(x<box[0])box[0]=x;if(x>box[3])box[3]=x;
    if(y<box[1])box[1]=y;if(y>box[4])box[4]=y;
    if(z<box[2])box[2]=z;if(z>box[5])box[5]=z;
    if(!(j&65535))tick();
  }
  return {p,i,n,scale,box};
}
function boundsSquared(a,x,b,y){
  const i=Math.max(0,a[x]-b[y+3],b[y]-a[x+3]);
  const j=Math.max(0,a[x+1]-b[y+4],b[y+1]-a[x+4]);
  const k=Math.max(0,a[x+2]-b[y+5],b[y+2]-a[x+5]);
  return i*i+j*j+k*k;
}
// If the occurrences have the very same linear transform with orthogonal
// columns, remove their common rigid motion first. The metric is unchanged,
// including reflections and non-uniform scale. Thin parallel parts then keep
// useful bounds instead of producing thousands of overlapping world boxes.
// Non-identical transforms and intentional shear always take the world path.
function sharedFrame(a,b,origin){
  const m=a.m;
  if((!m[1]&&!m[2]&&!m[4]&&!m[6]&&!m[8]&&!m[9])||
    m.slice(0,12).some((x,i)=>x!==b.m[i]))return null;
  const dot=(v,w)=>v[0]*w[0]+v[1]*w[1]+v[2]*w[2];
  const directions=[0,4,8].map(k=>[m[k],m[k+1],m[k+2]]);
  const length=directions.map(v=>Math.hypot(...v));
  if(length.some(x=>!x||!Number.isFinite(x)))return null;
  const basis=directions.map((v,k)=>v.map(x=>x/length[k]));
  for(let i=0;i<3;i++)if(Math.abs(dot(basis[i],basis[(i+1)%3]))>4*Number.EPSILON)return null;
  const delta=origin.map((x,k)=>b.m[12+k]-x);
  const matrix=t=>[length[0],0,0,0,0,length[1],0,0,0,0,length[2],0,t[0],t[1],t[2],1];
  return {a:{...a,m:matrix([0,0,0])},b:{...b,m:matrix(basis.map(v=>dot(delta,v)))},
    offset:q=>[0,1,2].map(k=>origin[k]+(q[0]*basis[0][k]+q[1]*basis[1][k]+q[2]*basis[2][k]))};
}
function nodeCount(n,memo=new Map()) {
  if(n<=LEAF)return 1;
  const count=memo.get(n);if(count)return count;
  const k=n>>1,num=1+nodeCount(k,memo)+nodeCount(n-k,memo);
  memo.set(n,num);return num;
}
// Median partition on the dominant centroid extent. Only the BVH quality
// depends on the keys; every actual bound and distance uses all three corners.
// The iteration cap prevents adversarial inputs from making selection quadratic.
function partition(order,centres,left,end,mid,axis) {
  let right=end-1;
  for(let attempt=0;left<right&&attempt<20;attempt++) {
    const a=centres[3*order[left]+axis],b=centres[3*order[(left+right)>>1]+axis],c=centres[3*order[right]+axis];
    const pivot=Math.max(Math.min(a,b),Math.min(Math.max(a,b),c));
    let i=left,j=right;
    while(i<=j) {
      while(centres[3*order[i]+axis]<pivot)i++;
      while(centres[3*order[j]+axis]>pivot)j--;
      if(i<=j){const v=order[i];order[i++]=order[j];order[j--]=v;}
    }
    if(mid<=j)right=j;
    else if(mid>=i)left=i;
    else return;
  }
}
function hierarchy(mesh,tick) {
  const {p,i,n}=mesh,capacity=nodeCount(n);
  const order=new Uint32Array(n),centres=new Float64Array(n*3);
  const box=new Float64Array(capacity*6),link=new Int32Array(capacity),size=new Uint32Array(capacity);
  let used=0;
  for(let id=0;id<n;id++){
    const k=id*3,a=(i?i[k]:k)*3,b=(i?i[k+1]:k+1)*3,c=(i?i[k+2]:k+2)*3;
    order[id]=id;
    centres[k]=p[a]+p[b]+p[c];centres[k+1]=p[a+1]+p[b+1]+p[c+1];centres[k+2]=p[a+2]+p[b+2]+p[c+2];
    if(!(id&16383))tick();
  }
  function build(first,end) {
    const id=used++,k=id*6,num=end-first;
    size[id]=num;
    if(!(id&1023)||num>32768)tick();
    let x=Infinity,y=Infinity,z=Infinity,u=-Infinity,v=-Infinity,w=-Infinity;
    if(num<=LEAF) {
      link[id]=~first;
      for(let a=first;a<end;a++)for(let b=order[a]*3,c=b+3;b<c;b++) {
        const j=(i?i[b]:b)*3,X=p[j],Y=p[j+1],Z=p[j+2];
        if(X<x)x=X;if(Y<y)y=Y;if(Z<z)z=Z;if(X>u)u=X;if(Y>v)v=Y;if(Z>w)w=Z;
      }
      box[k]=x;box[k+1]=y;box[k+2]=z;box[k+3]=u;box[k+4]=v;box[k+5]=w;
      return id;
    }
    for(let a=first;a<end;a++){
      const j=order[a]*3,X=centres[j],Y=centres[j+1],Z=centres[j+2];
      if(X<x)x=X;if(Y<y)y=Y;if(Z<z)z=Z;if(X>u)u=X;if(Y>v)v=Y;if(Z>w)w=Z;
    }
    const dx=u-x,dy=v-y,dz=w-z,mid=first+(num>>1);
    if(dx||dy||dz)partition(order,centres,first,end,mid,dx>dy?(dx>dz?0:2):(dy>dz?1:2));
    const left=build(first,mid)*6,right=(link[id]=build(mid,end))*6;
    for(let j=0;j<3;j++){
      box[k+j]=Math.min(box[left+j],box[right+j]);box[k+j+3]=Math.max(box[left+j+3],box[right+j+3]);
    }
    return id;
  }
  build(0,n);
  return {order,box,link,size};
}

export function computeClearance(left,right,{
  timeLimitMs=10000,maxPairs=12000000,maxVisits=20000000,
  now=nowDefault,progress=()=>{},cancelled=()=>false,lowMemory=false
}={}) {
  if(cancelled())abort();
  const {estimate}=checkClearanceSize([left,right],lowMemory);
  const start=now(),deadline=start+Math.max(0,timeLimitMs);
  let stamp=start,phase='坐标与索引校验',tested=0,visited=0,reason='',active=0;
  // Balanced trees with at most 1.2M triangles need < 50 stack slots,
  // independent of overlap. Far siblings stay on the stack, never in a
  // potentially unbounded priority queue.
  const stackA=new Uint32Array(96),stackB=new Uint32Array(96),stackD=new Float64Array(96);
  let count=0;
  const hit=witness(),stop={};
  function lowerBound() {
    let d=Math.min(active,hit.sq);
    for(let i=0;i<count;i++)if(stackD[i]<d)d=stackD[i];
    return d;
  }
  function tick(change) {
    if(cancelled())abort();
    const time=now();
    if(change||time-stamp>=100){
      stamp=time;phase=change||phase;
      progress({phase,elapsed:time-start,tested,visited});
    }
    if(time>=deadline){reason='时间预算';throw stop;}
  }
  // Use a common translation, retaining the exact offset between two
  // occurrences of the same mesh even far from the global origin.
  const origin=Array.from(left.m.slice(12,15));
  if(origin.some((x,k)=>Math.abs(x)>1e11||Math.abs(right.m[12+k])>1e11))fail(FORMAT);
  const frame=sharedFrame(left,right,origin);
  let a,b;
  const scratchA=Array.from({length:LEAF},triangle),scratchB=Array.from({length:LEAF},triangle);
  try{
    tick(phase);
    if(frame){
      a=worldMesh(frame.a,[0,0,0],tick);b=worldMesh(frame.b,[0,0,0],tick);
    }else{
      a=worldMesh(left,origin,tick);b=worldMesh(right,origin,tick);
    }
    active=boundsSquared(a.box,0,b.box,0);
    compareTriangles(loadTriangle(scratchA[0],a,0),loadTriangle(scratchB[0],b,0),hit);
    tested=1;
    if(active<hit.sq) {
      tick('建立 A 件包围盒树');
      const treeA=hierarchy(a,tick);
      tick('建立 B 件包围盒树');
      const treeB=hierarchy(b,tick);
      const {box:boxA,link:linkA,size:sizeA,order:orderA}=treeA;
      const {box:boxB,link:linkB,size:sizeB,order:orderB}=treeB;
      tick('逐层排除较远区域');
      const push=(i,j,d)=>{
        if(d>=hit.sq)return;
        if(count===stackD.length){reason='遍历上限';throw stop;}
        stackA[count]=i;stackB[count]=j;stackD[count++]=d;
      };
      push(0,0,active);
      while(count&&hit.sq>0) {
        const i=stackA[--count],j=stackB[count];
        active=stackD[count];
        if(active>=hit.sq)continue;
        if(visited>=maxVisits){reason='包围盒遍历上限';throw stop;}
        visited++;
        if(!(visited&511))tick();
        const branchA=linkA[i],branchB=linkB[j];
        if(branchA<0&&branchB<0) {
          const n=sizeA[i],m=sizeB[j];
          for(let u=0;u<n;u++)loadTriangle(scratchA[u],a,orderA[(~branchA)+u]);
          for(let v=0;v<m;v++)loadTriangle(scratchB[v],b,orderB[(~branchB)+v]);
          for(let u=0;u<n&&active<hit.sq;u++)for(let v=0;v<m&&active<hit.sq;v++){
            const l=scratchA[u],r=scratchB[v];
            if((!l.id&&!r.id)||boundsSquared(l.box,0,r.box,0)>=hit.sq)continue;
            if(tested>=maxPairs){reason='三角片比较上限';throw stop;}
            if(!(tested&511))tick();
            compareTriangles(l,r,hit);tested++;
          }
        }else {
          const f=i*6,g=j*6;
          const extentA=boxA[f+3]-boxA[f]+boxA[f+4]-boxA[f+1]+boxA[f+5]-boxA[f+2];
          const extentB=boxB[g+3]-boxB[g]+boxB[g+4]-boxB[g+1]+boxB[g+5]-boxB[g+2];
          const splitA=branchB<0||branchA>=0&&(extentA>extentB||extentA===extentB&&sizeA[i]>=sizeB[j]);
          const l=splitA?i+1:i,r=splitA?branchA:i,s=splitA?j:j+1,t=splitA?j:branchB;
          const dl=boundsSquared(boxA,l*6,boxB,s*6),dr=boundsSquared(boxA,r*6,boxB,t*6);
          if(dl<dr){push(r,t,dr);push(l,s,dl);}
          else{push(l,s,dl);push(r,t,dr);}
        }
      }
    }
  }catch(e){if(e!==stop)throw e;}
  if(cancelled())abort();
  if(!Number.isFinite(hit.sq)||!a||!b)fail('未在预算内完成网格校验，请降低精度后重试。');
  const complete=!reason;
  const offset=frame?.offset??(v=>v.map((x,i)=>x+origin[i]));
  const scale=Math.max(a.scale,b.scale,...origin.map(Math.abs));
  const precision=64*Number.EPSILON*scale;
  const upper=Math.sqrt(hit.sq);
  // Partial runs expose a conservative interval, never a witness or a
  // distance that could accidentally be filed as a finished measurement.
  return {complete,reason,precision,elapsed:now()-start,estimate,triangles:[a.n,b.n],tested,visited,
    lower:complete?upper:Math.max(0,Math.sqrt(lowerBound())-precision),upper:complete?upper:upper+precision,
    distance:complete?upper:null,pointA:complete?offset(hit.a):null,pointB:complete?offset(hit.b):null,
    triangleA:complete?hit.i:null,triangleB:complete?hit.j:null};
}
