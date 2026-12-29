// Worker-only numeric geometry for comparing two static assemblies. Original
// occurrence order is preserved. Search order belongs to the BVH alone.
const bad=()=>{throw Error('叠合数据不完整。请核对三维坐标、三角索引与原件安装位。')};
export const comparisonLimits=Object.freeze({parts:3000,triangles:1000000,vertices:3000000});
export function checkPair(old,now){
 let vertices=0,triangles=0,parts=0;
 for(const list of [old,now]){
  if(!Array.isArray(list)||!list.length)throw Error('请在两侧各选择至少一个可见几何件。');
  parts+=list.length;
  for(const item of list){
   const {p,i,m}=item||{},n=i?.length??(p?.length/3);
   if(!p?.length||p.length%3||!n||n%3||m?.length!==16||!m.every(Number.isFinite)||
     m[3]||m[7]||m[11]||m[15]!==1)bad();
   vertices+=p.length/3;triangles+=n/3;
  }
 }
 if(parts>comparisonLimits.parts||triangles>comparisonLimits.triangles||vertices>comparisonLimits.vertices)
  throw Error('两图合计限 100 万个三角面、300 万个顶点和 3000 个实例。请缩小范围，按子装或零件比较。');
 return {vertices,triangles,parts};
}

// Surface moments are integrated over each triangle. Sampling a large planar
// patch in a different way should not change its registration frame.
export function prepareSurface(list){
 let nv=0,nf=0;
 const parts=list.map(({p,i})=>{
  const vertices=p.length/3,faces=(i?.length??vertices)/3,result={v:nv,f:nf,vertices,faces};
  nv+=vertices;nf+=faces;return result;
 });
 const xyz=new Float64Array(nv*3),tri=new Uint32Array(nf*3),area=new Float64Array(nf);
 const order=new Uint32Array(nf),origin=Array.from(list[0].m.slice(12,15));
 let live=0,total=0;
 const center=[0,0,0];
 for(let l=0;l<list.length;l++){
  const {p,i,m}=list[l],{v,f,vertices,faces}=parts[l];
  const u=m[12]-origin[0],w=m[13]-origin[1],q=m[14]-origin[2];
  for(let k=0;k<p.length;k+=3){
   const x=p[k],y=p[k+1],z=p[k+2],j=3*v+k;
   xyz[j]=m[0]*x+m[4]*y+m[8]*z+u;
   xyz[j+1]=m[1]*x+m[5]*y+m[9]*z+w;
   xyz[j+2]=m[2]*x+m[6]*y+m[10]*z+q;
   if(!(Math.max(Math.abs(xyz[j]),Math.abs(xyz[j+1]),Math.abs(xyz[j+2]))<=2e11))bad();
  }
  for(let k=0;k<3*faces;k++){
   const index=i?i[k]:k;
   if(!Number.isInteger(index)||index<0||index>=vertices)bad();
   tri[f*3+k]=(index+v)*3;
  }
  let active=0,weight=0;
  const anchor=[0,0,0];
  for(let t=f;t<f+faces;t++){
   const a=tri[3*t],b=tri[3*t+1],c=tri[3*t+2];
   const x=xyz[b]-xyz[a],y=xyz[b+1]-xyz[a+1],z=xyz[b+2]-xyz[a+2];
   const r=xyz[c]-xyz[a],s=xyz[c+1]-xyz[a+1],h=xyz[c+2]-xyz[a+2];
   const A=Math.hypot(y*h-z*s,z*r-x*h,x*s-y*r)/2;
   if(!(A>0))continue;
   active++;order[live++]=t;total+=A;area[t]=A;
   weight+=A;
   for(let k=0;k<3;k++){
    const q=A*((xyz[a+k]+xyz[b+k]+xyz[c+k])/3);
    center[k]+=q;anchor[k]+=q;
   }
  }
  parts[l].weight=weight;
  parts[l].anchor=anchor.map(x=>x/weight);
  if(!active)throw Error('选件中存在没有有效表面的网格，请排除该件后再试。');
 }
 for(let k=0;k<3;k++)center[k]/=total;
 for(const part of parts)for(let k=0;k<3;k++)part.anchor[k]-=center[k];
 for(let k=0;k<xyz.length;k++)xyz[k]-=center[k%3];
 for(let k=0;k<3;k++)center[k]+=origin[k];
 if(!center.every(x=>Math.abs(x)<=2e11))bad();
 const moments=new Float64Array(9),s=new Float64Array(3);
 for(let j=0;j<live;j++){
  const t=order[j],a=tri[3*t],b=tri[3*t+1],c=tri[3*t+2],d=area[t]/(12*total);
  for(let i=0;i<3;i++)s[i]=xyz[a+i]+xyz[b+i]+xyz[c+i];
  for(let i=0;i<3;i++)for(let k=0;k<=i;k++)
   moments[i*3+k]+=d*(s[i]*s[k]+xyz[a+i]*xyz[a+k]+xyz[b+i]*xyz[b+k]+xyz[c+i]*xyz[c+k]);
 }
 for(let i=0;i<3;i++)for(let k=0;k<i;k++)moments[k*3+i]=moments[i*3+k];
 const radius=Math.sqrt(moments[0]+moments[4]+moments[8]);
 if(!(radius>0)||!Number.isFinite(radius))bad();
 const mesh={xyz,tri,order,live,nv,nf,parts,area,total,center,moments,radius};
 // A long extrusion may be at an arbitrary angle in assembly coordinates.
 // Bound the search tree in the largest part's frame, but always run the
 // final triangle test on the original centred world coordinates.
 const largest=parts.reduce((a,b)=>a.weight>=b.weight?a:b);
 const basis=searchFrame(list[parts.indexOf(largest)].m);
 mesh.tree=hierarchy(mesh,basis);
 return mesh;
}

function searchFrame(m){
 const x=[m[0],m[1],m[2]],y=[m[4],m[5],m[6]];
 const normalize=p=>{
  const d=Math.hypot(...p);
  return p.map(u=>u/d);
 };
 const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
 const a=normalize(x),c=normalize(cross(a,normalize(y))),b=normalize(cross(c,a));
 // Re-orthogonalise ill-conditioned frames. Disabled for axis permutations.
 const z=cross(a,b),r=[...a,...b,...z];
 return r.every(Number.isFinite)&&r.some(v=>Math.abs(v)>1e-7&&Math.abs(v)<.9999999)?r:null;
}
function splitAt(order,centers,axis,lo,hi,mid){
 // Bounded three-way selection also handles repeated centroids, as in a
 // fan of triangles sharing one axis. A poor split only affects traversal.
 for(let j=0;lo<hi-1&&j<22;j++){
  const key=centers[3*order[(lo+hi)>>1]+axis];
  let a=lo,b=hi;
  for(let i=lo;i<b;){
   const q=order[i],x=centers[3*q+axis];
   if(x<key){order[i++]=order[a];order[a++]=q}
   else if(x>key){order[i]=order[--b];order[b]=q}
   else i++;
  }
  if(mid<a)hi=a;
  else if(mid>=b)lo=b;
  else return;
 }
}

// Balanced range splits with midpoint partitioning. The fallback may change
// search speed for coincident triangles, never the set of candidates tested.
function hierarchy({xyz,tri:i,order,live,radius},basis){
 const p=basis?new Float64Array(xyz.length):xyz;
 if(basis)for(let k=0;k<p.length;k+=3){
  const x=xyz[k],y=xyz[k+1],z=xyz[k+2],r=basis;
  p[k]=r[0]*x+r[1]*y+r[2]*z;p[k+1]=r[3]*x+r[4]*y+r[5]*z;p[k+2]=r[6]*x+r[7]*y+r[8]*z;
 }
 const counts=Math.ceil(live/2)+4;
 const bbox=new Float64Array(counts*6),left=new Int32Array(counts),right=new Int32Array(counts);
 // Indexed by original face id, including any skipped degenerate slots.
 const centers=new Float64Array(i.length);
 for(let j=0;j<live;j++){
  const t=order[j]*3;
  for(let a=0;a<3;a++)centers[t+a]=(p[i[t]+a]+p[i[t+1]+a]+p[i[t+2]+a])/3;
 }
 let id=0;
 function build(lo,hi){
  const node=id++,o=node*6,n=hi-lo;
  if(node>=counts)throw Error('叠合数据过大。请按子装分批比较。');
  let x=Infinity,y=Infinity,z=Infinity,u=-Infinity,v=-Infinity,w=-Infinity;
  if(n<=12){
   for(let j=lo;j<hi;j++)for(let k=3*order[j];k<3*order[j]+3;k++){
    const t=i[k],a=p[t],b=p[t+1],c=p[t+2];
    if(a<x)x=a;if(a>u)u=a;
    if(b<y)y=b;if(b>v)v=b;
    if(c<z)z=c;if(c>w)w=c;
   }
   bbox[o]=x;bbox[o+1]=y;bbox[o+2]=z;bbox[o+3]=u;bbox[o+4]=v;bbox[o+5]=w;
   left[node]=~lo;right[node]=hi;
  }else{
   for(let j=lo;j<hi;j++){
    const t=order[j]*3,a=centers[t],b=centers[t+1],c=centers[t+2];
    if(a<x)x=a;if(a>u)u=a;
    if(b<y)y=b;if(b>v)v=b;
    if(c<z)z=c;if(c>w)w=c;
   }
   const axis=u-x>=v-y&&u-x>=w-z?0:v-y>=w-z?1:2;
   const split=axis===0?(x+u)/2:axis===1?(y+v)/2:(z+w)/2;
   let mid=lo;
   for(let j=lo;j<hi;j++)if(centers[3*order[j]+axis]<split){
    const t=order[mid];order[mid++]=order[j];order[j]=t;
   }
   // Keep at least four triangles on either side and depth below 56.
   if(Math.min(mid-lo,hi-mid)<Math.max(4,n*.22)){
    mid=lo+(n>>1);splitAt(order,centers,axis,lo,hi,mid);
   }
   const a=left[node]=build(lo,mid),b=right[node]=build(mid,hi);
   for(let j=0;j<3;j++){
    bbox[o+j]=Math.min(bbox[a*6+j],bbox[b*6+j]);
    bbox[o+3+j]=Math.max(bbox[a*6+3+j],bbox[b*6+3+j]);
   }
  }
  return node;
 }
 build(0,live);
 if(basis){
  const extent=Math.max(radius,...bbox.subarray(0,6).map(Math.abs)),guard=extent*1e-13;
  for(let k=0;k<id*6;k++)bbox[k]+=k%6<3?-guard:guard;
 }
 return {bbox,left,right,basis,stack:new Int32Array(72),dist:new Float64Array(72)};
}
function bound(b,k,x,y,z){
 const a=Math.max(b[k]-x,0,x-b[k+3]),c=Math.max(b[k+1]-y,0,y-b[k+4]),d=Math.max(b[k+2]-z,0,z-b[k+5]);
 return a*a+c*c+d*d;
}
function segment(x,y,z,u,v,w,a,b,c,id,hit){
 const d=a*a+b*b+c*c;
 const t=Math.max(0,Math.min(1,((x-u)*a+(y-v)*b+(z-w)*c)/d));
 u+=t*a;v+=t*b;w+=t*c;
 const p=x-u,q=y-v,r=z-w,sq=p*p+q*q+r*r;
 if(sq<hit.d){hit.d=sq;hit.t=id;hit.x=u;hit.y=v;hit.z=w}
}
function test(p,i,t,x,y,z,hit){
 const a=i[3*t],b=i[3*t+1],c=i[3*t+2];
 const u=p[a],v=p[a+1],w=p[a+2],ax=p[b]-u,ay=p[b+1]-v,az=p[b+2]-w,bx=p[c]-u,by=p[c+1]-v,bz=p[c+2]-w;
 const nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx;
 const sx=x-u,sy=y-v,sz=z-w;
 const h=nx*sx+ny*sy+nz*sz,l=nx*nx+ny*ny+nz*nz;
 if(h*h>hit.d*l)return;
 // Edge tests use the triangle normal. An inside projection has the
 // exact perpendicular distance, otherwise the minimum is on an edge.
 const dx=ny*sz-nz*sy,dy=nz*sx-nx*sz,dz=nx*sy-ny*sx;
 const beta=dx*bx+dy*by+dz*bz,gamma=-(dx*ax+dy*ay+dz*az);
 if(beta>=0&&gamma>=0&&beta+gamma<=l&&l>0){
  const q=h/l,sq=h*q;
  if(sq<hit.d){hit.d=sq;hit.t=t;hit.x=x-q*nx;hit.y=y-q*ny;hit.z=z-q*nz}
  return;
 }
 segment(x,y,z,u,v,w,ax,ay,az,t,hit);
 segment(x,y,z,u,v,w,bx,by,bz,t,hit);
 segment(x,y,z,p[b],p[b+1],p[b+2],bx-ax,by-ay,bz-az,t,hit);
}
export function hitRecord(){return {x:0,y:0,z:0,t:-1,d:Infinity}}
export function nearest(mesh,x,y,z,hit){
 const {tree:{bbox:b,left,right,stack,dist},xyz:p,tri:i,order}=mesh;
 const r=mesh.tree.basis;
 const u=r?r[0]*x+r[1]*y+r[2]*z:x,v=r?r[3]*x+r[4]*y+r[5]*z:y,w=r?r[6]*x+r[7]*y+r[8]*z:z;
 let n=1;stack[0]=0;dist[0]=0;hit.d=Infinity;
 if(hit.t>=0)test(p,i,hit.t,x,y,z,hit);
 while(n){
  const node=stack[--n],l=left[node],r=right[node];
  if(dist[n]>=hit.d)continue;
  if(l<0){
   for(let k=~l;k<r;k++)test(p,i,order[k],x,y,z,hit);
  }else{
   const a=bound(b,l*6,u,v,w),c=bound(b,r*6,u,v,w);
   if(a<c){
    if(c<hit.d){stack[n]=r;dist[n++]=c}
    if(a<hit.d){stack[n]=l;dist[n++]=a}
   }else{
    if(a<hit.d){stack[n]=l;dist[n++]=a}
    if(c<hit.d){stack[n]=r;dist[n++]=c}
   }
  }
 }
 return hit.d;
}
export function unitNormal(mesh,t){
 const {xyz:p,tri:i}=mesh,a=i[3*t],b=i[3*t+1],c=i[3*t+2];
 const ax=p[b]-p[a],ay=p[b+1]-p[a+1],az=p[b+2]-p[a+2],bx=p[c]-p[a],by=p[c+1]-p[a+1],bz=p[c+2]-p[a+2];
 const x=ay*bz-az*by,y=az*bx-ax*bz,z=ax*by-ay*bx,r=Math.hypot(x,y,z);
 return [x/r,y/r,z/r];
}
