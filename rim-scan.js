import {Vector3} from './vendor/three/build/three.module.js';
import {circumcircle} from './inspect-geometry.js';
import {traceBores} from './inspect-bore.js';

const MAX_TRIANGLES=400000,MAX_VERTICES=900000,MIN_CORNERS=16;
const CREASE=Math.cos(Math.PI/6),MAX_STEP=24*Math.PI/180;
const V=()=>new Vector3();
const pow2=n=>2**Math.ceil(Math.log2(n));
const abort=()=>({rings:[],cancelled:true});

// Fit a stable three-point circle and validate every vertex. Returning those
// same samples lets measurement labels reproduce the diameter exactly.
function fit(points,translate,tolerance) {
  if(points.length<MIN_CORNERS)return null;
  const a=points[0],u=V(),v=V(),cross=V();
  let b=a,c=a,span=0,height=0,corners=0;
  for(const p of points) {
    const d=p.distanceToSquared(a);
    if(d>span){span=d;b=p;}
  }
  u.subVectors(b,a);
  for(const p of points) {
    const s=cross.crossVectors(u,v.subVectors(p,a)).lengthSq();
    if(s>height){height=s;c=p;}
  }
  if(height<span*span*.09)return null;
  const circle=circumcircle(a,b,c);
  if(!circle)return null;
  const {center,normal,radius}=circle;
  if(radius<100*tolerance)return null;
  const radialTol=Math.max(.00001,radius*.0015,tolerance*2);
  const planeTol=Math.max(.00001,radius*.0003,tolerance*2);
  let sign=0,turn=0,error=0;
  for(let i=0;i<points.length;i++) {
    const p=points[i],q=points[(i+1)%points.length];
    u.subVectors(p,center);v.subVectors(q,center);
    const delta=Math.abs(u.length()-radius);
    if(delta>radialTol||Math.abs(u.dot(normal))>planeTol)return null;
    error=Math.max(error,delta);
    const step=Math.atan2(cross.crossVectors(u,v).dot(normal),u.dot(v));
    if(!sign)sign=Math.sign(step);
    if(Math.abs(step)>MAX_STEP+1e-6||step*sign<=0)return null;
    turn+=step;
    u.subVectors(p,points[(i+points.length-1)%points.length]);v.subVectors(q,p);
    if(cross.crossVectors(u,v).lengthSq()>1e-8*u.lengthSq()*v.lengthSq())corners++;
  }
  if(corners<MIN_CORNERS||Math.abs(Math.abs(turn)-2*Math.PI)>.0005)return null;
  // Orientation is canonical, not a claim about inside/outside or accessibility.
  const major=['x','y','z'].reduce((x,y)=>Math.abs(normal[x])>=Math.abs(normal[y])?x:y);
  if(normal[major]<0)normal.negate();
  return {center:center.add(translate).toArray(),normal:normal.toArray(),diameter:radius*2,
    points:[a,b,c].map(p=>p.clone().add(translate).toArray()),count:points.length,error};
}

export async function scanRims(part,{cancelled=()=>false}={}) {
  if(cancelled())return abort();
  const g=part?.mesh?.geometry,pos=g?.getAttribute('position'),idx=g?.index;
  const matrix=part?.matrix||part?.mesh?.matrixWorld,m=matrix?.elements;
  if(!m||!m.every(Number.isFinite)||m[3]||m[7]||m[11]||m[15]!==1||!pos||
    pos.itemSize<3||!pos.count||part.mesh.isInstancedMesh||!matrix.determinant())
    throw new Error('零件缺少有效的原位三角网格。');
  const count=pos.count,start=g.drawRange?.start??0;
  const end=Math.min(idx?.count??count,start+(g.drawRange?.count??Infinity));
  const triangles=(end-start)/3;
  if(!Number.isSafeInteger(start)||start<0||!Number.isSafeInteger(triangles)||triangles<=0)
    throw new Error('零件三角网格不完整，无法扫描圆边。');
  if(triangles>MAX_TRIANGLES||count>MAX_VERTICES)
    throw new Error('圆边扫描上限为 40 万三角面或 90 万顶点，请按单件拆分或以普通精度重开 STEP。');
  let tick=performance.now();
  const pause=async()=>{await new Promise(resolve=>setTimeout(resolve,0));tick=performance.now();return cancelled();};
  const translate=V().set(m[12],m[13],m[14]);
  const coords=new Float64Array(count*3);
  let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
  for(let i=0;i<count;i++) {
    if((i&8191)===0&&performance.now()-tick>=7&&await pause())return abort();
    const u=pos.getX(i),v=pos.getY(i),w=pos.getZ(i);
    const x=m[0]*u+m[4]*v+m[8]*w,y=m[1]*u+m[5]*v+m[9]*w,z=m[2]*u+m[6]*v+m[10]*w;
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))throw new Error('网格含无效顶点。');
    const k=i*3;coords[k]=x;coords[k+1]=y;coords[k+2]=z;
    x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);z0=Math.min(z0,z);z1=Math.max(z1,z);
  }
  if(cancelled())return abort();
  // Weld duplicated face seams. Hash collisions are verified against the
  // coordinates themselves. Never bridge an incomplete arc to manufacture a loop.
  const tolerance=Math.max(1e-8,Math.max(x1-x0,y1-y0,z1-z0)*1e-7);
  const ids=new Uint32Array(count),mask=pow2(count*2)-1;
  let bins=new Uint32Array(mask+1);
  for(let i=0;i<count;i++) {
    if((i&8191)===0&&performance.now()-tick>=7&&await pause())return abort();
    const x=Math.round((coords[i*3]-x0)/tolerance),y=Math.round((coords[i*3+1]-y0)/tolerance),
      z=Math.round((coords[i*3+2]-z0)/tolerance);
    let slot=(Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791))&mask;
    while(bins[slot]) {
      const k=(bins[slot]-1)*3;
      if(Math.round((coords[k]-x0)/tolerance)===x&&Math.round((coords[k+1]-y0)/tolerance)===y&&
         Math.round((coords[k+2]-z0)/tolerance)===z)break;
      slot=(slot+1)&mask;
    }
    if(!bins[slot])bins[slot]=i+1;
    ids[i]=bins[slot]-1;
  }
  bins=null;
  if(cancelled())return abort();
  // An accepted edge has exactly two adjacent triangles at an appreciable
  // angle. Boundary-only edges and non-manifold seams do not qualify.
  const edgeMask=pow2(triangles*4.8)-1;
  const keys=new Float64Array(edgeMask+1),adj=new Int32Array(edgeMask+1);
  const normals=new Float32Array(triangles*3);
  const corners=new Uint32Array(triangles*3),twin=new Int32Array(triangles*3);
  let ambiguous=false;
  function connect(a,b,s) {
    if(a>b){const x=a;a=b;b=x;}
    const key=a*count+b+1;
    let slot=(Math.imul(a,73856093)^Math.imul(b,19349663))&edgeMask;
    while(keys[slot]&&keys[slot]!==key)slot=(slot+1)&edgeMask;
    if(!keys[slot]) {keys[slot]=key;adj[slot]=s+1;return;}
    const prior=adj[slot]-1;
    if(prior<0){ambiguous=true;adj[slot]=-2;return;}
    if(corners[s]!==corners[prior]){
      twin[prior]=s+1;twin[s]=prior+1;
    }
    const old=prior-prior%3,f=s-s%3;
    const dot=normals[f]*normals[old]+normals[f+1]*normals[old+1]+normals[f+2]*normals[old+2];
    adj[slot]=Math.abs(dot)<CREASE?-1:-2;
  }
  let skipped=0;
  for(let i=start;i<end;i+=3) {
    const f=i-start;
    if((f&4095)===0&&performance.now()-tick>=7&&await pause())return abort();
    const a=ids[idx?idx.getX(i):i],b=ids[idx?idx.getX(i+1):i+1],c=ids[idx?idx.getX(i+2):i+2];
    if(a===undefined||b===undefined||c===undefined)throw new Error('网格索引超出范围。');
    if(a===b||b===c||a===c){skipped++;continue;}
    const x=3*a,y=3*b,z=3*c;
    const u=coords[y]-coords[x],v=coords[y+1]-coords[x+1],w=coords[y+2]-coords[x+2];
    const p=coords[z]-coords[x],q=coords[z+1]-coords[x+1],r=coords[z+2]-coords[x+2];
    const nx=v*r-w*q,ny=w*p-u*r,nz=u*q-v*p,len=Math.sqrt(nx*nx+ny*ny+nz*nz);
    if(!len||!Number.isFinite(len)){skipped++;continue;}
    normals[f]=nx/len;normals[f+1]=ny/len;normals[f+2]=nz/len;
    corners[f]=a;corners[f+1]=b;corners[f+2]=c;
    connect(a,b,f);connect(b,c,f+1);connect(c,a,f+2);
  }
  if(cancelled())return abort();
  // Degree-two components only. A branch might be an interrupted rim,
  // intersecting feature or broken tessellation, so skip it conservatively.
  const neighbors=new Uint32Array(count*2),degree=new Uint8Array(count);
  function link(a,b) {
    const k=degree[a];if(k<2)neighbors[a*2+k]=b;
    if(k<3)degree[a]=k+1;
  }
  let creaseEdges=0;
  for(let i=0;i<adj.length;i++) {
    if((i&16383)===0&&performance.now()-tick>=7&&await pause())return abort();
    if(adj[i]!==-1)continue;
    const key=keys[i]-1,a=Math.floor(key/count),b=key-a*count;
    link(a,b);link(b,a);creaseEdges++;
  }
  if(cancelled())return abort();
  const rings=[],paths=[];
  for(let i=0;i<count;i++) {
    if((i&2047)===0&&performance.now()-tick>=7&&await pause())return abort();
    if(degree[i]!==2)continue;
    let id=i,prev=-1;
    const path=[];
    do {
      degree[id]=0;
      path.push(id);
      const next=neighbors[2*id];
      const dst=next===prev?neighbors[2*id+1]:next;
      prev=id;id=dst;
    }while(degree[id]===2);
    if(id!==i||path.length<MIN_CORNERS||path.length>32768)continue;
    const ring=fit(path.map(j=>V().fromArray(coords,3*j)),translate,tolerance);
    if(ring){rings.push(ring);paths.push(path);}
  }
  if(cancelled())return abort();
  // A non-manifold edge invalidates any global solid interpretation. Keep
  // geometric circles available, but withhold all wall/depth judgements.
  let features={walls:[],open:ambiguous,limited:false};
  if(!ambiguous){
    const iter=traceBores({rings,paths,coords,corners,twin,normals,tolerance,translate});
    for(;;){
      const step=iter.next();
      if(step.done){features=step.value;break;}
      if(performance.now()-tick>=7&&await pause())return abort();
    }
  }
  if(cancelled())return abort();
  return {rings,triangles,creaseEdges,skipped,...features};
}
