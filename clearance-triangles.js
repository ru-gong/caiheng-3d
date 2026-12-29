// Distances between *closed triangles*, including all their edges and points.
// No CAD-size snapping: a small positive gap must not be treated as contact.
// The sign of a determinant near cancellation is resolved on the exact binary
// values of the transformed coordinates. Projection and witnesses use doubles.
const EPS=Number.EPSILON,ABS=Math.abs;
const bits=new DataView(new ArrayBuffer(8));

function dyadic(n) {
  if(!n)return [0n,0];
  bits.setFloat64(0,n);
  const hi=bits.getUint32(0),lo=bits.getUint32(4),e=(hi>>>20)&2047;
  const mag=(BigInt((hi&1048575)|(e?1048576:0))<<32n)|BigInt(lo);
  return [hi>>>31?-mag:mag,(e||1)-1075];
}
function integers(points) {
  const values=points.flatMap(p=>p.map(dyadic));
  let e=2048;
  for(const [v,k] of values)if(v&&k<e)e=k;
  if(e===2048)e=0;
  return [values.map(([v,k])=>v?v<<BigInt(k-e):v),e];
}
function fromInteger(n,e) {
  if(!n)return 0;
  const negative=n<0n;
  let value=negative?-n:n;
  if(value>1n<<970n){
    const shift=value.toString(2).length-60;
    value>>=BigInt(shift);e+=shift;
  }
  // Keep the sign of tiny nonzero determinants, even if their magnitudes
  // lie below the range representable by a double.
  if(e < -1000){value=Number(value)*2**-1000;e+=1000;}
  const magnitude=Number(value)*2**e||Number.MIN_VALUE;
  return negative?-magnitude:magnitude;
}
function exactPlane(a,b,c,d) {
  const [q,e]=integers([a,b,c,d]);
  const x=q[3]-q[0],y=q[4]-q[1],z=q[5]-q[2];
  const s=q[6]-q[0],t=q[7]-q[1],u=q[8]-q[2];
  return fromInteger((y*u-z*t)*(q[9]-q[0])+(z*s-x*u)*(q[10]-q[1])+(x*t-y*s)*(q[11]-q[2]),3*e);
}
function area(a,b,c,i,j) {
  const p=(b[i]-a[i])*(c[j]-a[j]),q=(b[j]-a[j])*(c[i]-a[i]);
  const d=p-q;
  if(!p&&!q||ABS(d)>8*EPS*(ABS(p)+ABS(q)))return d;
  if(a[i]===b[i]&&a[j]===b[j]||a[i]===c[i]&&a[j]===c[j]||b[i]===c[i]&&b[j]===c[j])return 0;
  const [v,e]=integers([[a[i],a[j]],[b[i],b[j]],[c[i],c[j]]]);
  return fromInteger((v[2]-v[0])*(v[5]-v[1])-(v[3]-v[1])*(v[4]-v[0]),2*e);
}
function orient(a,b,c,d) {
  const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2];
  const s=c[0]-a[0],t=c[1]-a[1],u=c[2]-a[2];
  const i=d[0]-a[0],j=d[1]-a[1],k=d[2]-a[2];
  const det=(y*u-z*t)*i+(z*s-x*u)*j+(x*t-y*s)*k;
  const size=(ABS(y*u)+ABS(z*t))*ABS(i)+(ABS(z*s)+ABS(x*u))*ABS(j)+(ABS(x*t)+ABS(y*s))*ABS(k);
  if(!size||ABS(det)>32*EPS*size)return det;
  if(!i&&!j&&!k||!x&&!y&&!z||!s&&!t&&!u)return 0;
  return exactPlane(a,b,c,d);
}

const point=()=>[0,0,0];
export function triangle() {
  const p=[point(),point(),point()];
  return {p,e:p.map((a,i)=>({a,b:p[(i+1)%3],x:0,y:0,z:0,sq:0})),n:point(),scale:point(),
    sq:0,dominant:0,id:0,base:0,box:new Float64Array(6)};
}
export function loadTriangle(t,g,id) {
  t.id=id;
  const {p:v,i:index}=g;
  const p=t.p,box=t.box;
  for(let j=0;j<3;j++){
    const a=p[j],k=3*(index?index[id*3+j]:id*3+j);
    a[0]=v[k];a[1]=v[k+1];a[2]=v[k+2];
  }
  const a=p[0],b=p[1],c=p[2];
  for(let k=0;k<3;k++) {
    box[k]=Math.min(a[k],b[k],c[k]);box[k+3]=Math.max(a[k],b[k],c[k]);
  }
  t.base=0;
  return t;
}
// Delay normals and feature vectors until a leaf's own AABB test passes.
function prepare(t) {
  if(t.base)return;
  const p=t.p,a=p[0],b=p[1],c=p[2],n=t.n;
  for(let k=0;k<3;k++) {
    const edge=t.e[k],i=(k+1)%3,j=(k+2)%3;
    edge.x=edge.b[0]-edge.a[0];edge.y=edge.b[1]-edge.a[1];edge.z=edge.b[2]-edge.a[2];
    edge.sq=edge.x*edge.x+edge.y*edge.y+edge.z*edge.z;
    n[k]=area(a,b,c,i,j);
    t.scale[k]=ABS((b[i]-a[i])*(c[j]-a[j]))+ABS((b[j]-a[j])*(c[i]-a[i]));
  }
  t.sq=n[0]*n[0]+n[1]*n[1]+n[2]*n[2];
  t.dominant=ABS(n[0])>ABS(n[1])?(ABS(n[0])>ABS(n[2])?0:2):(ABS(n[1])>ABS(n[2])?1:2);
  t.base=1;
}
function signed(t,p) {
  const n=t.n,a=t.p[0],s=t.scale;
  const x=p[0]-a[0],y=p[1]-a[1],z=p[2]-a[2];
  const d=n[0]*x+n[1]*y+n[2]*z;
  const bound=s[0]*ABS(x)+s[1]*ABS(y)+s[2]*ABS(z);
  if(!bound||ABS(d)>32*EPS*bound)return d;
  if(!x&&!y&&!z)return 0;
  return exactPlane(a,t.p[1],t.p[2],p);
}
function sameSide(a,b,c) {
  return a>=0&&b>=0&&c>=0||a<=0&&b<=0&&c<=0;
}
function inFace(t,q) {
  const k=t.dominant,i=(k+1)%3,j=(k+2)%3,p=t.p;
  return sameSide(area(p[0],p[1],q,i,j),area(p[1],p[2],q,i,j),area(p[2],p[0],q,i,j));
}

export function witness() {
  return {a:point(),b:point(),sq:Infinity,i:-1,j:-1,query:point(),dist:[0,0,0]};
}
function put(hit,x,y,z,u,v,w,flip) {
  const dx=x-u,dy=y-v,dz=z-w,d=dx*dx+dy*dy+dz*dz;
  if(d<hit.sq) {
    hit.sq=d;
    const a=flip?hit.b:hit.a,b=flip?hit.a:hit.b;
    a[0]=x;a[1]=y;a[2]=z;b[0]=u;b[1]=v;b[2]=w;
  }
}
function common(hit,x,y,z) {
  hit.sq=0;hit.a[0]=hit.b[0]=x;hit.a[1]=hit.b[1]=y;hit.a[2]=hit.b[2]=z;
}
function edgePoint(hit,e,p,flip) {
  const a=e.a,b=e.b,x=p[0],y=p[1],z=p[2];
  const d=(x-a[0])*e.x+(y-a[1])*e.y+(z-a[2])*e.z;
  if(d<=0||!e.sq)put(hit,x,y,z,a[0],a[1],a[2],flip);
  else if(d>=e.sq)put(hit,x,y,z,b[0],b[1],b[2],flip);
  else {
    const u=d/e.sq;
    const qx=a[0]+u*e.x,qy=a[1]+u*e.y,qz=a[2]+u*e.z;
    const dx=qx-x,dy=qy-y,dz=qz-z,sq=dx*dx+dy*dy+dz*dz;
    if(sq&&sq<=e.sq*1e-28&&!area(a,b,p,0,1)&&!area(a,b,p,1,2)&&!area(a,b,p,2,0)){
      common(hit,x,y,z);return;
    }
    put(hit,x,y,z,qx,qy,qz,flip);
  }
}
// A segment crossing the interior of a face need not touch a boundary edge.
// Test the infinite line against all three oriented sides and check that its
// endpoints straddle the plane. Coplanar cases are covered by projections and
// by the nine bounded edge pairs.
function faceDistances(hit,t,source,flip) {
  const n=t.n,p=t.p,d=hit.dist,q=hit.query;
  for(let k=0;k<3;k++) {
    const a=source.p[k],v=d[k]=signed(t,a);
    if(v*v>=hit.sq*t.sq)continue;
    const r=v/t.sq;
    q[0]=a[0]-r*n[0];q[1]=a[1]-r*n[1];q[2]=a[2]-r*n[2];
    if(inFace(t,q)){
      put(hit,a[0],a[1],a[2],q[0],q[1],q[2],flip);
      if(!hit.sq)return;
    }
  }
  for(let k=0;k<3;k++) {
    const j=(k+1)%3;
    if(!(d[k]>0&&d[j]<0||d[k]<0&&d[j]>0))continue;
    const a=source.p[k],b=source.p[j];
    const s=orient(a,b,p[0],p[1]),r=orient(a,b,p[1],p[2]);
    if(s>0&&r<0||s<0&&r>0||!sameSide(s,r,orient(a,b,p[2],p[0])))continue;
    const u=d[k]/(d[k]-d[j]),e=source.e[k];
    common(hit,a[0]+u*e.x,a[1]+u*e.y,a[2]+u*e.z);
    return;
  }
}
// Nearly parallel line parameters are ill-conditioned. Compute the two
// rational parameters from the original binary coordinates when the sine of
// the angle is tiny, then round the fractions once for the witness points.
function nearlyParallel(hit,e,f) {
  const [v]=integers([e.a,e.b,f.a,f.b]);
  const diff=(i,j)=>[v[i]-v[j],v[i+1]-v[j+1],v[i+2]-v[j+2]];
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const u=diff(3,0),w=diff(9,6),r=diff(6,0),n=cross(u,w);
  const den=dot(n,n);if(!den)return;
  const x=dot(cross(r,w),n),y=dot(cross(r,u),n);
  if(x<=0n||x>=den||y<=0n||y>=den)return;
  const a=Number((x<<64n)/den)*2**-64,b=Number((y<<64n)/den)*2**-64;
  const i=e.a[0]+e.x*a,j=e.a[1]+e.y*a,k=e.a[2]+e.z*a;
  if(!dot(r,n))common(hit,i,j,k);
  else put(hit,i,j,k,f.a[0]+b*f.x,f.a[1]+b*f.y,f.a[2]+b*f.z,false);
}
// The constrained edge minimum is either an endpoint projection or the
// common perpendicular of the two lines. Cross products avoid subtracting
// nearly equal squared lengths on almost parallel edges.
function edgeEdge(hit,e,f) {
  if(!e.sq||!f.sq)return;
  const nx=e.y*f.z-e.z*f.y,ny=e.z*f.x-e.x*f.z,nz=e.x*f.y-e.y*f.x;
  const n2=nx*nx+ny*ny+nz*nz;
  if(!n2)return;
  if(n2<=e.sq*f.sq*1e-14){nearlyParallel(hit,e,f);return;}
  const a=e.a,b=f.a,x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2];
  const p=(y*f.z-z*f.y)*nx+(z*f.x-x*f.z)*ny+(x*f.y-y*f.x)*nz;
  if(p<=0||p>=n2)return;
  const q=(y*e.z-z*e.y)*nx+(z*e.x-x*e.z)*ny+(x*e.y-y*e.x)*nz;
  if(q<=0||q>=n2)return;
  const u=p/n2,v=q/n2;
  const ax=a[0]+e.x*u,ay=a[1]+e.y*u,az=a[2]+e.z*u;
  const bx=b[0]+f.x*v,by=b[1]+f.y*v,bz=b[2]+f.z*v;
  const dx=ax-bx,dy=ay-by,dz=az-bz,dist=dx*dx+dy*dy+dz*dz;
  if(dist<=(e.sq+f.sq)*1e-25&&orient(a,e.b,b,f.b)===0) {
    const k=ABS(nx)>ABS(ny)?(ABS(nx)>ABS(nz)?0:2):(ABS(ny)>ABS(nz)?1:2);
    const i=(k+1)%3,j=(k+2)%3;
    const m=area(a,e.b,b,i,j),n=area(a,e.b,f.b,i,j),s=area(b,f.b,a,i,j),t=area(b,f.b,e.b,i,j);
    if((m<0&&n>0||m>0&&n<0)&&(s<0&&t>0||s>0&&t<0)){
      const w=s/(s-t);
      common(hit,a[0]+w*e.x,a[1]+w*e.y,a[2]+w*e.z);return;
    }
  }
  put(hit,ax,ay,az,bx,by,bz,false);
}
export function compareTriangles(a,b,hit) {
  if(!hit.sq)return;
  prepare(a);prepare(b);
  const before=hit.sq;
  if(a.sq)faceDistances(hit,a,b,true);
  if(hit.sq&&b.sq)faceDistances(hit,b,a,false);
  for(let i=0;i<3&&hit.sq;i++)for(let j=0;j<3&&hit.sq;j++){
    edgePoint(hit,a.e[i],b.p[j],true);
    edgePoint(hit,b.e[j],a.p[i],false);
    if(hit.sq)edgeEdge(hit,a.e[i],b.e[j]);
  }
  if(hit.sq<before){hit.i=a.id;hit.j=b.id;}
}
export function closestTriangles(a,b) {
  const left=loadTriangle(triangle(),{p:a.flat()},0),right=loadTriangle(triangle(),{p:b.flat()},0);
  const hit=witness();
  compareTriangles(left,right,hit);
  return {pointA:hit.a,pointB:hit.b,distance:Math.sqrt(hit.sq)};
}
