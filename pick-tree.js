// Object-space range tree for fixed triangle meshes. Build once per shared
// geometry. Leaf items are original face numbers, not new topology.
const leaf=24;
export function makeTree(p,idx){
 const n=(idx?.length??p.length/3)/3;
 if(!n||!Number.isInteger(n)||n>3800000)return null;
 const order=new Uint32Array(n),mid=new Float32Array(3*n);
 for(let f=0;f<n;f++){
  const i=f*3,a=idx?3*idx[i]:i*3,b=idx?3*idx[i+1]:a+3,c=idx?3*idx[i+2]:a+6;
  order[f]=f;
  for(let k=0;k<3;k++)mid[i+k]=(p[a+k]+p[b+k]+p[c+k])/3;
 }
 // A fixed, balanced tree keeps recursion depth bounded even for coplanar
 // or coincident triangles. Bounds come from the vertices in double precision.
 const count=2**Math.max(0,Math.ceil(Math.log2(n/leaf)))*2;
 const boxes=new Float64Array(count*6);
 const elem=(i,k)=>mid[3*order[i]+k];
 function partition(lo,hi,at,k){
  let retries=0;
  while(hi-lo>1&&++retries<36){
   let i=lo,j=hi-1;
   const a=elem(i,k),b=elem((i+j)>>>1,k),c=elem(j,k);
   const m=Math.max(Math.min(a,b),Math.min(Math.max(a,b),c));
   while(i<=j){
    while(i<=j&&elem(i,k)<m)i++;
    while(j>=i&&elem(j,k)>m)j--;
    if(i<=j){const q=order[i];order[i++]=order[j];order[j--]=q}
   }
   if(at<=j)hi=j+1;
   else if(at>=i)lo=i;
   else break;
  }
 }
 function build(lo,hi,node){
  const off=node*6;
  let x=Infinity,y=x,z=x,X=-x,Y=-y,Z=-z;
  if(hi-lo>leaf){
   for(let i=lo;i<hi;i++){
    const j=order[i]*3,a=mid[j],b=mid[j+1],c=mid[j+2];
    x=Math.min(x,a);X=Math.max(X,a);y=Math.min(y,b);Y=Math.max(Y,b);z=Math.min(z,c);Z=Math.max(Z,c);
   }
   const s=X-x,t=Y-y,u=Z-z;
   const center=(lo+hi)>>>1;
   partition(lo,hi,center,s>=t&&s>=u?0:t>=u?1:2);
   build(lo,center,node*2);build(center,hi,node*2+1);
   for(let k=0;k<3;k++){
    boxes[off+k]=Math.min(boxes[off*2+k],boxes[off*2+k+6]);
    boxes[off+k+3]=Math.max(boxes[off*2+k+3],boxes[off*2+k+9]);
   }
   return;
  }
  for(let i=lo;i<hi;i++){
   const fi=order[i]*3;
   for(let k=fi;k<fi+3;k++){
    const j=(idx?idx[k]:k)*3,a=p[j],b=p[j+1],c=p[j+2];
    x=Math.min(x,a);X=Math.max(X,a);y=Math.min(y,b);Y=Math.max(Y,b);z=Math.min(z,c);Z=Math.max(Z,c);
   }
  }
  // Allow arithmetic roundoff on the slab boundary. Tighter final tests
  // use the same raycaster and original vertex data as the linear scan.
  const eps=1e-10*Math.max(1,Math.abs(x),Math.abs(y),Math.abs(z),Math.abs(X),Math.abs(Y),Math.abs(Z));
  boxes[off]=x-eps;boxes[off+1]=y-eps;boxes[off+2]=z-eps;
  boxes[off+3]=X+eps;boxes[off+4]=Y+eps;boxes[off+5]=Z+eps;
 }
 build(0,n,1);
 return {boxes,order};
}
export function pickFaces({order,boxes},ray,bb){
 const ids=[];
 function visit(lo,hi,node){
  const i=node*6;
  bb.min.fromArray(boxes,i);bb.max.fromArray(boxes,i+3);
  if(!ray.intersectsBox(bb))return;
  if(hi-lo<=leaf){
   for(let j=lo;j<hi;j++)ids.push(order[j]);return;
  }
  const at=(lo+hi)>>>1;
  visit(lo,at,node*2);visit(at,hi,node*2+1);
 }
 visit(0,order.length,1);
 return ids;
}
