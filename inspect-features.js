import {Vector3} from './vendor/three/build/three.module.js';
import {circumcircle} from './inspect-geometry.js';

// Local topology is shared by repeated instances. No writes to the source
// buffers. Only vertices referenced by the active draw range participate.
const V=()=>new Vector3();
const power=x=>2**Math.ceil(Math.log2(x));
const CREASE=Math.cos(24*Math.PI/180),FLAT=Math.cos(.02*Math.PI/180);
const MAX_FACES=400000, MAX_EDGES=180000;
const keyHash=(u,v,mask)=>(Math.imul(u,73856093)^Math.imul(v,19349663))&mask;
const vertex=(a,i,v)=>v.fromBufferAttribute(a,i);

export function* buildFeatures(g) {
  const pos=g?.getAttribute('position'),idx=g?.index;
  const start=g?.drawRange?.start||0;
  const end=Math.min(idx?.count??pos?.count,start+(g?.drawRange?.count??Infinity));
  const n=(end-start)/3;
  if(!pos||pos.itemSize<3||!Number.isInteger(start)||start<0||start%3||!Number.isInteger(n)||n<1||
     n>MAX_FACES||pos.count>1200000)return null;
  const ids=new Uint32Array(n*3);
  let x=Infinity,y=x,z=x,X=-x,Y=X,Z=X;
  for(let i=0;i<ids.length;i++) {
    if(!(i&8191))yield;
    const k=idx?idx.getX(start+i):start+i;
    if(!Number.isSafeInteger(k)||k<0||k>=pos.count)return null;
    const a=pos.getX(k),b=pos.getY(k),c=pos.getZ(k);
    x=Math.min(x,a);y=Math.min(y,b);z=Math.min(z,c);X=Math.max(X,a);Y=Math.max(Y,b);Z=Math.max(Z,c);
    ids[i]=k;
  }
  const extent=Math.max(X-x,Y-y,Z-z);
  if(!(extent>0)||!Number.isFinite(extent))return null;
  // Merge duplicate CAD seams without moving any measured point.
  const tol=Math.max(1e-13,extent*1e-8);
  const mask=power(Math.min(pos.count,ids.length)*2)-1;
  let cells=new Uint32Array(mask+1);
  for(let i=0;i<ids.length;i++) {
    if(!(i&4095))yield;
    const k=ids[i],a=Math.round((pos.getX(k)-x)/tol),b=Math.round((pos.getY(k)-y)/tol),c=Math.round((pos.getZ(k)-z)/tol);
    let h=(keyHash(a,b,mask)^Math.imul(c,83492791))&mask;
    while(cells[h]) {
      const prior=cells[h]-1;
      if(prior===k || (Math.round((pos.getX(prior)-x)/tol)===a&&Math.round((pos.getY(prior)-y)/tol)===b&&Math.round((pos.getZ(prior)-z)/tol)===c))break;
      h=(h+1)&mask;
    }
    if(!cells[h])cells[h]=k+1;
    ids[i]=cells[h]-1;
  }
  cells=null;
  const em=power(n*4.8)-1, count=pos.count;
  let keys=new Float64Array(em+1),first=new Int32Array(em+1),second=new Int32Array(em+1);
  const normals=new Float32Array(3*n),adj=new Int32Array(3*n),smooth=new Uint8Array(n);
  function edge(a,b,slot){
    if(a>b){const t=b;b=a;a=t;}
    const key=a*count+b+1;
    let h=keyHash(a,b,em);
    while(keys[h]&&keys[h]!==key)h=(h+1)&em;
    if(!keys[h]){keys[h]=key;first[h]=slot+1;}
    else second[h]=second[h]?-1:slot+1;
  }
  const a=V(),b=V(),c=V(),normal=V();
  for(let i=0;i<ids.length;i+=3) {
    if(!(i&4095))yield;
    const u=ids[i],v=ids[i+1],w=ids[i+2];
    if(u===v||v===w||u===w)continue;
    vertex(pos,u,a);vertex(pos,v,b);vertex(pos,w,c);
    normal.crossVectors(b.sub(a),c.sub(a));
    if(!(normal.lengthSq()>0))continue;
    normal.normalize().toArray(normals,i);
    edge(u,v,i);edge(v,w,i+1);edge(w,u,i+2);
  }
  const edges=[];
  for(let i=0;i<keys.length;i++) {
    if(!(i&8191))yield;
    if(!keys[i]||second[i]<0)continue;
    if(second[i]){
      const s=first[i]-1,t=second[i]-1,f=s-s%3,g=t-t%3;
      const dot=Math.abs(a.fromArray(normals,f).dot(b.fromArray(normals,g)));
      if(dot>=FLAT){adj[s]=g+1;adj[t]=f+1;continue;}
      if(dot>CREASE){smooth[f/3]=smooth[g/3]=1;continue;}
    }
    const key=keys[i]-1,u=Math.floor(key/count);
    edges.push(u,key-u*count);
    if(edges.length>MAX_EDGES*2)return null;
  }
  keys=first=second=null;
  // Walk isolated crease loops. Branches, broken contours and polygonal
  // holes are left as edges. A fitted loop must also pass the world-space
  // circle test after transforms (including non-uniform scale).
  const deg=new Uint8Array(count),links=new Uint32Array(2*count);
  const corners=new Uint8Array(edges.length),next=new Uint32Array(edges.length);
  for(let i=0;i<edges.length;i++){
    if(!(i&8191))yield;
    const j=edges[i];
    if(deg[j]<2)links[j*2+deg[j]]=i;
    if(deg[j]<3)deg[j]++;
  }
  const loops=[];
  const seen=new Uint8Array(count);
  for(let i=0;i<edges.length;i++){
    if(!(i&4095))yield;
    const k=edges[i];
    if(deg[k]!==2){corners[i]=1;continue;}
    next[i]=(links[2*k]===i?links[2*k+1]:links[2*k])+1;
    vertex(pos,k,a);
    vertex(pos,edges[links[2*k]^1],b).sub(a).normalize();
    vertex(pos,edges[links[2*k+1]^1],c).sub(a).normalize();
    // A subdivided straight edge has no extra geometric endpoints. Smooth
    // bends are valid mesh samples only when the user explicitly asks for one.
    const bend=b.dot(c);
    if(bend>-CREASE)corners[i]=1;
    else if(bend>-1+1e-8)corners[i]=2;
    if(seen[k])continue;
    let j=k,last=-1;
    const path=[];
    while(deg[j]===2&&!seen[j]){
      seen[j]=1;
      const slot=links[2*j]===last?links[2*j+1]:links[2*j];
      path.push(slot);
      last=slot^1;j=edges[last];
      if(!(path.length&4095))yield;
    }
    if(j===k&&path.length>=16&&path.length<=8192)loops.push(Uint32Array.from(path));
  }
  // Associate a triangle with two *actual* complete crease loops only if
  // all three welded vertices belong to those loops. Never extrapolate a
  // cylinder from an isolated triangle or from nearby unrelated circles.
  let bridges=null;
  if(loops.length>=2&&loops.length<65535){
    bridges=new Uint32Array(n);
    const owner=new Uint16Array(pos.count);
    for(let j=0;j<loops.length;j++)for(const k of loops[j])owner[edges[k]]=j+1;
    for(let i=0;i<ids.length;i+=3){
      if(!(i&4095))yield;
      const x=owner[ids[i]],y=owner[ids[i+1]],z=owner[ids[i+2]];
      if(!x||!y||!z||x===y&&y===z||x!==y&&y!==z&&x!==z)continue;
      bridges[i/3]=(x<<16)|(x===y?z:y);
    }
  }
  return {pos,idx,start,n,edges:Uint32Array.from(edges),corners,loops,adj,smooth,next,bridges,
    weight:adj.byteLength+smooth.byteLength+edges.length*9+next.byteLength+(bridges?.byteLength||0)};
}

// Connected coplanar island. Never select a second panel merely because
// it lies in the same plane. On excess complexity show just a local patch.
export function facePatch(hit,data) {
  const mesh=hit.object,g=mesh.geometry,attr=g.getAttribute('position'),index=g.index;
  const face=hit.faceIndex,offset=face*3-data?.start;
  function lone(){
    const values=new Float32Array(9),p=V();
    [hit.face.a,hit.face.b,hit.face.c].forEach((i,j)=>vertex(attr,i,p).toArray(values,j*3));
    return {values,faces:[face],local:true};
  }
  if(!data||!Number.isInteger(offset)||offset<0||offset>=data.adj.length)return lone();
  const queue=[offset],seen=new Set(queue);
  const n=hit.face.normal,anchor=vertex(attr,hit.face.a,V()),p=V();
  let local=false;
  const at=i=>index?index.getX(i+data.start):i+data.start;
  for(let i=0;i<queue.length;i++){
    if(queue.length>16000)return lone();
    const a=queue[i];
    if(data.smooth[a/3])local=true;
    for(let k=a;k<a+3;k++){
      const next=data.adj[k]-1;
      if(next<0||seen.has(next))continue;
      seen.add(next);
      let ok=true;
      for(let j=0;j<3;j++){
        vertex(attr,at(next+j),p).sub(anchor);
        if(Math.abs(p.dot(n))>Math.max(1e-10,p.length()*1e-5)){ok=false;break;}
      }
      if(ok)queue.push(next);
    }
  }
  const values=new Float32Array(queue.length*9);
  for(let j=0;j<queue.length;j++)for(let k=0;k<3;k++)
    vertex(attr,at(queue[j]+k),p).toArray(values,j*9+k*3);
  return {values,faces:queue.map(i=>(i+data.start)/3),local:local||queue.length<2};
}

function fitLoop(samples) {
  const a=samples[0],u=V(),v=V(),cross=V();
  let b=a,c=a,span=0,height=0;
  for(const p of samples){
    const d=p.distanceToSquared(a);
    if(d>span){b=p;span=d;}
  }
  u.subVectors(b,a);
  for(const p of samples) {
    const d=cross.crossVectors(u,v.subVectors(p,a)).lengthSq();
    if(d>height){c=p;height=d;}
  }
  if(!(height>span*span*.09))return null;
  const circle=circumcircle(a,b,c);
  if(!circle)return null;
  const {center,normal,radius}=circle;
  let turn=0,sign=0;
  for(let i=0;i<samples.length;i++){
    u.subVectors(samples[i],center);v.subVectors(samples[(i+1)%samples.length],center);
    if(Math.abs(u.length()-radius)>radius*.0015 || Math.abs(u.dot(normal))>radius*.0003)return null;
    const step=Math.atan2(cross.crossVectors(u,v).dot(normal),u.dot(v));
    if(!sign)sign=Math.sign(step);
    if(step*sign<=0||Math.abs(step)>Math.PI/7.5+1e-7)return null;
    turn+=step;
  }
  return Math.abs(Math.abs(turn)-2*Math.PI)<.0005?{...circle,samples:[a,b,c],count:samples.length}:null;
}

export function worldLoops(data,matrix) {
  const rings=[],edgeRings=new Map(),byLoop=[];
  for(const [index,loop] of data.loops.entries()){
    const points=[];
    for(const k of loop)if(data.corners[k])points.push(vertex(data.pos,data.edges[k],V()).applyMatrix4(matrix));
    if(points.length<16)continue;
    const ring=fitLoop(points);
    if(!ring)continue;
    rings.push(ring);byLoop[index]=ring;
    for(const slot of loop)edgeRings.set(slot>>1,ring);
  }
  return {rings,edgeRings,byLoop};
}

// Trace the edge under the pointer in *world* units. A degree-two seam may
// subdivide a straight line or a smooth arc. A branch always stops the trace.
export function traceEdge(data,matrix,edge){
  const {edges,next,pos}=data;
  if(!next||edge<0||edge*2>=edges.length)return null;
  const point=k=>vertex(pos,edges[k],V()).applyMatrix4(matrix);
  const start=2*edge,a=point(start),b=point(start+1);
  const reverse=k=>next[k]?((next[k]-1)^1):-1;
  const opposite=k=>next[k]?next[k]-1:-1;
  function forward(slot,origin,from){
    let p=from;
    const u=V().subVectors(from,origin).normalize(),v=V(),cross=V();
    for(let i=0;i<8192;i++){
      const target=reverse(slot);
      if(target===-1)return {end:p,slot};
      const q=point(target);
      v.subVectors(q,p);
      if(u.dot(v)<=0||cross.crossVectors(u,v).lengthSq()>v.lengthSq()*1e-8)return {end:p,slot,neighbor:q};
      v.subVectors(q,origin);
      if(cross.crossVectors(u,v).lengthSq()>v.lengthSq()*1e-10)return {end:p,slot,neighbor:q};
      p=q;slot=target;
    }
    return null;
  }
  if(a.distanceToSquared(b)<1e-16)return null;
  const left=forward(start,b,a),right=forward(start+1,a,b);
  if(!left||!right)return null;
  const segment=[left.end,right.end];
  // Edge table order follows source triangle winding. Canonical orientation
  // keeps delta signs and arc samples stable when hovering a different chord.
  const reversed=(p,q)=>{
    const d=V().subVectors(q,p);
    const major=['x','y','z'].reduce((a,b)=>Math.abs(d[a])>=Math.abs(d[b])?a:b);
    return d[major]<0;
  };
  // Require a stable, uninterrupted run. Never extend measured geometry
  // through a corner, or fit a circle through only the clicked chord.
  const turn=(p,q,r)=>{
    const x=V().subVectors(q,p),y=V().subVectors(r,q);
    const n=V().crossVectors(x,y),den=x.length()*y.length(),sin=n.length()/den;
    if(!(sin>.0001&&x.dot(y)>den*CREASE))return null;
    return {n:n.normalize(),r:p.distanceTo(r)/(2*sin)};
  };
  const seeds=[];
  if(left.neighbor)seeds.push(turn(left.neighbor,...segment));
  if(right.neighbor)seeds.push(turn(...segment,right.neighbor));
  for(const seed of seeds){
    if(!seed)continue;
    const chain=[...segment];
    let reject=false;
    for(const side of [0,1]){
      let slot=side?right.slot:left.slot;
      while(chain.length<=2048){
        const k=reverse(slot);
        if(k<0)break;
        const p=point(k),bend=side?turn(chain.at(-2),chain.at(-1),p):turn(p,chain[0],chain[1]);
        if(!bend||bend.n.dot(seed.n)<.985)break;
        const error=Math.abs(bend.r/seed.r-1);
        if(error>.055){
          if(error<.20)reject=true; // don't crop a progressively varying ellipse
          break;
        }
        if(side)chain.push(p);else chain.unshift(p);
        slot=k;
        if(edges[slot]===edges[side?left.slot:right.slot]||opposite(slot)===start||opposite(slot)===start+1){reject=true;break;}
      }
      if(reject)break;
    }
    if(reject||chain.length<7||chain.length>2048)continue;
    if(reversed(chain[0],chain.at(-1)))chain.reverse();
    const samples=[chain[0],chain[chain.length>>1],chain.at(-1)],circle=circumcircle(...samples);
    if(!circle||Math.abs(seed.r/circle.radius-1)>.06)continue;
    const {center,normal,radius}=circle;
    let sweep=0;
    const u=V(),v=V(),cross=V();
    for(let i=0;i<chain.length;i++){
      v.subVectors(chain[i],center);
      if(Math.abs(v.dot(normal))>Math.max(1e-6,radius*.0003)||Math.abs(v.length()-radius)>Math.max(1e-6,radius*.00065)){reject=true;break;}
      if(i){
        const step=Math.atan2(cross.crossVectors(u,v).dot(normal),u.dot(v));
        if(!(step>0&&step<=Math.PI/7.5+1e-6)){reject=true;break;}
        sweep+=step;
      }
      u.copy(v);
    }
    if(reject||sweep<55*Math.PI/180||sweep>359*Math.PI/180)continue;
    // Do not allow one half of a major arc to silently wrap at 180 degrees.
    const delta=(a,b)=>Math.atan2(cross.crossVectors(u.subVectors(a,center),v.subVectors(b,center)).dot(normal),u.dot(v));
    if(delta(samples[0],samples[1])<=0||delta(samples[1],samples[2])<=0)continue;
    return {arc:{...circle,samples,count:chain.length,sweep},chain};
  }
  // An individual chord from a smooth, noncircular curve is still a mesh
  // sample. Avoid implying that it is the whole feature.
  function probablyChord(end,other) {
    if(!end.neighbor)return false;
    const t=turn(other.end,end.end,end.neighbor);
    if(!t)return false;
    const prev=reverse(end.slot),k=reverse(prev);
    if(k<0)return true;
    const nextBend=turn(end.end,end.neighbor,point(k));
    // A straight tangent can meet a fillet with only a small angle. Its
    // apparent radius at the junction is much larger than the fillet's.
    return !nextBend||t.r<nextBend.r*3;
  }
  if(reversed(...segment))segment.reverse();
  return {line:segment,chord:left.slot===start&&right.slot===start+1&&
    (probablyChord(left,right)||probablyChord(right,left))};
}

// Cylinder hover reports the circular section through the actual hit, not
// the depth of either end. Require equal radii and coaxial, parallel ends;
// annular shelves, cones and heavily distorted transforms fail these checks.
export function wallSection(data,loops,faceIndex,point,normal){
  const pair=data?.bridges?.[faceIndex-data.start/3];
  if(!pair||!normal)return null;
  const a=loops.byLoop[(pair>>>16)-1],b=loops.byLoop[(pair&65535)-1];
  if(!a||!b||Math.abs(a.normal.dot(b.normal))<.99999998||Math.abs(a.normal.dot(normal))>.0005)return null;
  const d=Math.max(1e-6,a.radius*.00015);
  if(Math.abs(a.radius-b.radius)>d)return null;
  const step=b.center.clone().sub(a.center),h=step.dot(a.normal);
  if(Math.abs(h)<d||step.addScaledVector(a.normal,-h).length()>d)return null;
  const depth=point.clone().sub(a.center).dot(a.normal);
  if(depth/h<-.00001||depth/h>1.00001)return null;
  const shift=a.normal.clone().multiplyScalar(depth),center=a.center.clone().add(shift);
  if(Math.abs(normal.dot(point.clone().sub(center)))<.97*a.radius)return null;
  return {...a,center,samples:a.samples.map(p=>p.clone().add(shift)),wall:true};
}
