// Independent, millimetre-based stock fitting. Samples propose orientations
// only. Every accepted extent and radius is recomputed on ALL mesh vertices.
const XYZ=[[1,0,0],[0,1,0],[0,0,1]];
const MAX_COORD=1e11;
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const plus=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const times=(a,s)=>[a[0]*s,a[1]*s,a[2]*s];
const validVec=a=>Array.isArray(a)&&a.length===3&&a.every(n=>Number.isFinite(n)&&Math.abs(n)<=MAX_COORD);
const unit=a=>validVec(a)&&Math.abs(dot(a,a)-1)<1e-8;
const format=(n,d=3)=>String(+n.toFixed(d));
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
const fail=message=>{throw Error(message);};
const invalid='网格或装配坐标不完整，未生成毛坯。请检查原图。';

export function normalizeAxis(v) {
  if(!validVec(v))return null;
  const r=Math.hypot(...v);
  return r>1e-12?times(v,1/r):null;
}
function normalized(v) {
  const d=Math.hypot(...v);
  return Number.isFinite(d)&&d>1e-24?times(v,1/d):null;
}
function canonical(n) {
  let j=0;
  if(Math.abs(n[1])>Math.abs(n[j]))j=1;
  if(Math.abs(n[2])>Math.abs(n[j]))j=2;
  return n[j]<0?times(n,-1):n;
}
function frame(w) {
  const ref=Math.abs(w[0])<.9?XYZ[0]:XYZ[1];
  const v=normalized(cross(w,ref));
  return [normalized(cross(v,w)),v,w];
}
function validMatrix(m) {
  return m?.length===16&&m.every(Number.isFinite)&&m[3]===0&&m[7]===0&&m[11]===0&&m[15]===1;
}

// Only transport the current part's own typed slices; do not detach a buffer
// used by the viewer or a different occurrence of the same component.
export function stockInput(part,{copy=false}={}) {
  const mesh=part?.mesh,g=mesh?.geometry;
  if(!g||mesh.isInstancedMesh||mesh.isSkinnedMesh||g.morphAttributes?.position?.length)fail(invalid);
  const attr=g.getAttribute('position'),index=g.index;
  const matrix=part.matrix||mesh.matrixWorld;
  if(!attr||attr.itemSize!==3||!Number.isInteger(attr.count)||attr.count<3||!validMatrix(matrix?.elements))fail(invalid);
  if(index&&(!Number.isInteger(index.count)||index.itemSize!==1||index.normalized||index.isInterleavedBufferAttribute))fail(invalid);
  if(attr.count>3500000||index?.count>10500000)fail('单件网格超过分析上限，请按零件或普通精度重新导入。');
  let p;
  if(attr.isInterleavedBufferAttribute||attr.normalized||attr.isFloat16BufferAttribute) {
    if(attr.count>1000000)fail('特殊顶点格式过大，请选择普通精度网格。');
    p=new Float64Array(attr.count*3);
    for(let j=0;j<attr.count;j++){
      p[3*j]=attr.getX(j);p[3*j+1]=attr.getY(j);p[3*j+2]=attr.getZ(j);
    }
  } else p=copy?attr.array.slice():attr.array;
  const i=copy?index?.array.slice():index?.array;
  if(!p||p.length!==3*attr.count||(index&&!i)||i&&i.length!==index.count)fail(invalid);
  return {p,i,m:Array.from(matrix.elements)};
}

function checkRaw({p,i,m}) {
  const count=i?.length??p?.length/3;
  if(!p||p.length<9||p.length%3||!count||count%3||!validMatrix(m))fail(invalid);
  if(p.length>10500000||count>10500000)fail('单件网格过大，请降低导入精度。');
}
// Calculations, preview and import verification always use the original
// assembly transform. The assembly's transient exploded pose is irrelevant.
export function vertexAt({p,m},j) {
  const a=p[j],b=p[j+1],c=p[j+2];
  return [m[0]*a+m[4]*b+m[8]*c+m[12],m[1]*a+m[5]*b+m[9]*c+m[13],m[2]*a+m[6]*b+m[10]*c+m[14]];
}
function bounds(input) {
  const {p,i,m}=input;
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  if(i)for(let j=0;j<i.length;j++)if(!Number.isInteger(i[j])||i[j]<0||i[j]>=p.length/3)fail(invalid);
  for(let j=0;j<p.length;j+=3){
    const a=p[j],b=p[j+1],c=p[j+2];
    const x=m[0]*a+m[4]*b+m[8]*c+m[12],y=m[1]*a+m[5]*b+m[9]*c+m[13],z=m[2]*a+m[6]*b+m[10]*c+m[14];
    if(!(Math.abs(x)<=MAX_COORD&&Math.abs(y)<=MAX_COORD&&Math.abs(z)<=MAX_COORD))fail(invalid);
    min[0]=Math.min(min[0],x);max[0]=Math.max(max[0],x);
    min[1]=Math.min(min[1],y);max[1]=Math.max(max[1],y);
    min[2]=Math.min(min[2],z);max[2]=Math.max(max[2],z);
  }
  const center=times(plus(min,max),.5);
  const core=max.map((a,j)=>2*Math.max(a-center[j],center[j]-min[j]));
  if(!(Math.max(...core)>0)||!validVec(core))fail(invalid);
  return {center,core};
}
function worldPositions({p,m}) {
  const coords=new Float64Array(p.length);
  for(let j=0;j<p.length;j+=3){
    const a=p[j],b=p[j+1],c=p[j+2];
    coords[j]=m[0]*a+m[4]*b+m[8]*c+m[12];
    coords[j+1]=m[1]*a+m[5]*b+m[9]*c+m[13];
    coords[j+2]=m[2]*a+m[6]*b+m[10]*c+m[14];
  }
  return coords;
}

// Jacobi sweeps over a symmetric 3×3 covariance. Columns of V are its
// orthonormal principal directions, ordered by decreasing variance.
function principal(cov) {
  const a=cov.map(row=>row.slice()),v=XYZ.map(row=>row.slice());
  for(let iter=0;iter<32;iter++) {
    let p=0,q=1;
    if(Math.abs(a[0][2])>Math.abs(a[p][q])){p=0;q=2;}
    if(Math.abs(a[1][2])>Math.abs(a[p][q])){p=1;q=2;}
    if(Math.abs(a[p][q])<=1e-14*Math.max(1e-20,Math.abs(a[p][p]),Math.abs(a[q][q])))break;
    const theta=.5*Math.atan2(2*a[p][q],a[q][q]-a[p][p]),c=Math.cos(theta),s=Math.sin(theta);
    const A=a[p][p],B=a[q][q],C=a[p][q];
    a[p][p]=c*c*A+s*s*B-2*s*c*C;
    a[q][q]=s*s*A+c*c*B+2*s*c*C;
    a[p][q]=a[q][p]=0;
    for(let j=0;j<3;j++){
      if(j!==p&&j!==q) {
        const x=a[j][p],y=a[j][q];
        a[j][p]=a[p][j]=c*x-s*y;a[j][q]=a[q][j]=s*x+c*y;
      }
      const x=v[j][p],y=v[j][q];
      v[j][p]=c*x-s*y;v[j][q]=s*x+c*y;
    }
  }
  return [0,1,2].sort((j,k)=>a[k][k]-a[j][j]).map(j=>normalized([v[0][j],v[1][j],v[2][j]]));
}

function clusters(limit=14000) {
  const bins=new Map();
  function add(vec,wt) {
    if(!vec||!(wt>0))return;
    const n=canonical(vec),key=(Math.round(n[0]*320)+320)*1e6+(Math.round(n[1]*320)+320)*1000+Math.round(n[2]*320)+320;
    const old=bins.get(key);
    if(old) {
      old.weight+=wt;old.count++;
      // Use the strongest actual normal, not an average tilted off its face.
      if(wt>old.peak){old.vec=n;old.peak=wt;}
    } else if(bins.size<limit)bins.set(key,{weight:wt,peak:wt,count:1,vec:n});
  }
  const sorted=()=>[...bins.values()].sort((a,b)=>b.weight-a.weight);
  return {add,sorted};
}

function observedAxes(coords,index,center,m) {
  const faces=clusters(),edges=clusters(),parallel=clusters();
  const zero=()=>[[0,0,0],[0,0,0],[0,0,0]];
  const cov=zero(),normals=zero(),mean=[0,0,0];
  let total=0;
  const count=(index?.length??coords.length/3)/3;
  const sample=Math.min(count,65000);
  const read=j=>{
    const k=index?index[j]*3:j*3;
    return [coords[k]-center[0],coords[k+1]-center[1],coords[k+2]-center[2]];
  };
  const sub=(p,q)=>[p[0]-q[0],p[1]-q[1],p[2]-q[2]];
  for(let s=0;s<sample;s++) {
    const j=Math.floor(s*count/sample)*3;
    const a=read(j),b=read(j+1),c=read(j+2);
    const ab=sub(b,a),ac=sub(c,a),bc=sub(c,b);
    const normal=cross(ab,ac),weight=Math.hypot(...normal);
    if(weight<1e-20)continue;
    const n=times(normal,1/weight);
    total+=weight;faces.add(n,weight);
    for(const edge of [ab,ac,bc])edges.add(normalized(edge),Math.sqrt(dot(edge,edge)));
    // Integrating over triangle areas gives large faces their fair weight,
    // independent of how densely the triangulator split them.
    const t=plus(plus(a,b),c);
    for(let r=0;r<3;r++){
      mean[r]+=t[r]*weight/3;
      for(let k=r;k<3;k++){
        cov[r][k]+=weight*(t[r]*t[k]+a[r]*a[k]+b[r]*b[k]+c[r]*c[k])/12;
        normals[r][k]+=weight*n[r]*n[k];
      }
    }
  }
  if(!total)return [];
  for(let j=0;j<3;j++)for(let k=j;k<3;k++){
    cov[j][k]=cov[k][j]=cov[j][k]/total-(mean[j]/total)*(mean[k]/total);
    normals[j][k]=normals[k][j]=normals[j][k]/total;
  }
  const sorted=faces.sorted(),dirs=[];
  function add(n,label,source) {
    if(n)dirs.push({axis:canonical(n),label,source});
  }
  // The normals of many facets of a cylindrical or extruded wall span a
  // plane. Repeated intersections support its axis even for an open shell.
  const top=sorted.slice(0,26);
  for(let i=0;i<top.length;i++)for(let j=0;j<i;j++){
    const n=cross(top[i].vec,top[j].vec),sin=Math.sqrt(dot(n,n));
    if(sin>.08)parallel.add(times(n,1/sin),sin*Math.sqrt(top[i].weight*top[j].weight));
  }
  parallel.sorted().filter(d=>d.count>=4).slice(0,2).forEach(d=>add(d.vec,'侧壁候选轴','wall'));
  const axes=principal(cov);
  axes.forEach((n,i)=>add(n,'形状主轴 '+(i+1),'principal'));
  for(const f of sorted.slice(0,6))add(f.vec,'主要面法向','face');
  for(const e of edges.sorted().filter(d=>d.count>1).slice(0,4))add(e.vec,'平行棱边','edge');
  for(const j of [0,4,8])add(normalized([m[j],m[j+1],m[j+2]]),'零件局部轴','local');
  const eig=principal(normals);
  for(const j of [2,0,1])add(eig[j],'法向分布','normal');
  return dirs;
}

function hull(points) {
  const orient=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  points.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const lo=[],hi=[];
  function insert(list,p){
    while(list.length>1&&orient(list.at(-2),list.at(-1),p)<=0)list.pop();
    list.push(p);
  }
  const n=points.length;
  for(let i=0;i<n;i++){insert(lo,points[i]);insert(hi,points[n-i-1]);}
  if(lo.length<=1)return lo;
  lo.pop();hi.pop();
  return lo.concat(hi);
}

// Rotating calipers on the projected convex polygon. The fitted rectangle is
// an orientation proposal. Its eventual spans come from another complete pass.
export function rectangleDirection(poly) {
  if(poly.length<2)return [1,0];
  let best=[1,0],area=Infinity;
  const supports=[0,0,0,0],n=poly.length;
  function support(k,x,y,init) {
    const score=j=>poly[j][0]*x+poly[j][1]*y;
    let i=supports[k];
    if(init){
      for(let j=0;j<n;j++)if(score(j)>score(i))i=j;
    } else {
      let count=0;
      while(count++<n&&score((i+1)%n)>score(i))i=(i+1)%n;
    }
    supports[k]=i;return score(i);
  }
  for(let j=0;j<n;j++) {
    const a=poly[j],b=poly[(j+1)%n];
    let x=b[0]-a[0],y=b[1]-a[1];
    const len=Math.hypot(x,y);if(!len)continue;x/=len;y/=len;
    const u=support(0,x,y,!j)+support(1,-x,-y,!j);
    const v=support(2,-y,x,!j)+support(3,y,-x,!j);
    if(u*v<area) {area=u*v;best=u>=v?[x,y]:[-y,x];}
  }
  return best;
}

const distance2=(p,x,y)=>(p[0]-x)**2+(p[1]-y)**2;
// Incrementally fit an enclosing circle. With two fixed contacts its centre
// lies on the perpendicular bisector. Other points constrain a 1D interval.
export function circleCenter(poly) {
  const points=poly.slice();
  if(!points.length)return [0,0];
  let seed=53129,budget=400000;
  for(let j=points.length-1;j>0;j--){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    const k=seed%(j+1);
    [points[k],points[j]]=[points[j],points[k]];
  }
  let cx=0,cy=0,r2=-1;
  const outside=p=>distance2(p,cx,cy)>r2*(1+1e-12);
  for(let i=0;i<points.length;i++){
    const p=points[i];
    if(!outside(p))continue;
    cx=p[0];cy=p[1];r2=0;
    for(let j=0;j<i;j++){
      const q=points[j];
      if(!outside(q))continue;
      const x=(p[0]+q[0])*.5,y=(p[1]+q[1])*.5;
      const dx=p[1]-q[1],dy=q[0]-p[0],base=distance2(p,x,y);
      if(!base)continue;
      let lo=-Infinity,hi=Infinity;
      for(let k=0;k<j;k++){
        if(--budget<0)return [cx,cy];
        const a=points[k][0]-x,b=points[k][1]-y;
        const dot2=2*(dx*a+dy*b),err=a*a+b*b-base;
        if(dot2>0)lo=Math.max(lo,err/dot2);
        else if(dot2<0)hi=Math.min(hi,err/dot2);
      }
      const t=lo<=hi?Math.max(lo,Math.min(hi,0)):0;
      const X=x+dx*t,Y=y+dy*t;
      if(!Number.isFinite(X+Y))return [cx,cy];
      cx=X;cy=Y;r2=distance2(p,cx,cy);
    }
  }
  return [cx,cy];
}

function projection(coords,origin,basis) {
  const [u,v,w]=basis;
  const points=[],n=coords.length/3;
  // Keep angular support in addition to uniform samples. A lone extreme
  // tip at the end of a dense file must not disappear from the proposal.
  const all=n<=6000,step=Math.max(1,Math.ceil(n/2200)),sectors=256;
  const bins=all?null:new Float64Array(8*sectors);
  const bx=all?null:new Float64Array(bins.length),by=all?null:new Float64Array(bins.length);
  let low=Infinity,high=-Infinity;
  for(let j=0;j<coords.length;j+=3) {
    const x=coords[j]-origin[0],y=coords[j+1]-origin[1],z=coords[j+2]-origin[2];
    const X=x*u[0]+y*u[1]+z*u[2],Y=x*v[0]+y*v[1]+z*v[2],Z=x*w[0]+y*w[1]+z*w[2];
    if(Z<low)low=Z;if(Z>high)high=Z;
    if(all||j/3%step===0)points.push([X,Y]);
    if(all)continue;
    const a=Math.abs(X),b=Math.abs(Y);
    if(!a&&!b)continue;
    const side=(X<0?1:0)+(Y<0?2:0)+(b>a?4:0);
    const r=Math.min(a,b)/Math.max(a,b);
    const k=side*sectors+Math.min(sectors-1,Math.floor(sectors*r)),d=X*X+Y*Y;
    if(d>bins[k]){bins[k]=d;bx[k]=X;by[k]=Y;}
  }
  if(!all)for(let i=0;i<bins.length;i++)if(bins[i])points.push([bx[i],by[i]]);
  return {poly:hull(points),middle:(low+high)*.5};
}

function boxPosition(coords,origin,[u,v,w],middle) {
  let minU=Infinity,minV=Infinity,maxU=-Infinity,maxV=-Infinity;
  for(let j=0;j<coords.length;j+=3){
    const x=coords[j]-origin[0],y=coords[j+1]-origin[1],z=coords[j+2]-origin[2];
    const a=x*u[0]+y*u[1]+z*u[2],b=x*v[0]+y*v[1]+z*v[2];
    minU=Math.min(minU,a);maxU=Math.max(maxU,a);
    minV=Math.min(minV,b);maxV=Math.max(maxV,b);
  }
  return plus(origin,plus(times(w,middle),plus(times(u,(minU+maxU)*.5),times(v,(minV+maxV)*.5))));
}

function fitPair(coords,origin,dir) {
  const w=dir.axis,base=frame(w);
  const {poly,middle}=projection(coords,origin,base);
  const [c,s]=rectangleDirection(poly);
  const u=normalized(plus(times(base[0],c),times(base[1],s)));
  const v=normalized(cross(w,u)),basis=[u,v,w];
  const center=boxPosition(coords,origin,basis,middle);
  const [a,b]=circleCenter(poly);
  let rod=plus(origin,plus(times(w,middle),plus(times(base[0],a),times(base[1],b))));
  if(!validVec(rod))rod=center;
  let U=0,V=0,W=0,H=0,rr=0,alt=0;
  // Do not round centres before this pass. In particular a rotated box's
  // world-space centre may be far from the CAD origin. Recheck relative to
  // the actual exported centres, including any floating-point cancellation.
  for(let j=0;j<coords.length;j+=3){
    const x=coords[j]-center[0],y=coords[j+1]-center[1],z=coords[j+2]-center[2];
    const du=x*u[0]+y*u[1]+z*u[2],dv=x*v[0]+y*v[1]+z*v[2],dw=x*w[0]+y*w[1]+z*w[2];
    U=Math.max(U,Math.abs(du));V=Math.max(V,Math.abs(dv));W=Math.max(W,Math.abs(dw));
    alt=Math.max(alt,du*du+dv*dv);
    const X=coords[j]-rod[0],Y=coords[j+1]-rod[1],Z=coords[j+2]-rod[2];
    const x1=X*u[0]+Y*u[1]+Z*u[2],y1=X*v[0]+Y*v[1]+Z*v[2];
    rr=Math.max(rr,x1*x1+y1*y1);H=Math.max(H,Math.abs(X*w[0]+Y*w[1]+Z*w[2]));
  }
  if(alt<rr){rr=alt;rod=center;H=W;}
  const D=2*Math.sqrt(rr);
  return [
    {...dir,id:dir.key+'-box',kind:'box',basis,center,core:[2*U,2*V,2*W]},
    {...dir,id:dir.key+'-round',kind:'round',basis,center:rod,core:[D,D,2*H]}
  ];
}

export async function solveStock(input,{
  axis=null,onlyAxis=false,lite=false,cancelled=()=>false,progress=()=>{},yieldControl=pause
}={}) {
  if(cancelled())return null;
  checkRaw(input);
  const given=axis==null?null:normalizeAxis(axis);
  if((axis!=null||onlyAxis)&&!given)fail('请填写三个有效的方向分量，向量不能为零。');
  const {center,core}=bounds(input),vertices=input.p.length/3;
  const triangles=(input.i?.length??vertices)/3;
  const base={id:'world-box',key:'world',kind:'box',label:'装配 XYZ',source:'world',axis:XYZ[2].slice(),
    basis:XYZ.map(v=>v.slice()),center,core};
  const candidates=[base],dirs=[];
  const add=(d,unique=true)=>{
    if(!unit(d.axis))return;
    if(unique&&dirs.some(v=>v.source!=='custom'&&Math.abs(dot(d.axis,v.axis))>1-1e-10))return;
    dirs.push({...d,key:d.key||d.source+dirs.length});
  };
  if(given)add({axis:given,label:'指定方向',key:'custom',source:'custom'},false);
  if(!onlyAxis)XYZ.forEach((axis,j)=>add({axis:axis.slice(),label:'世界 '+'XYZ'[j]+' 轴',source:'orth',key:'xyz'[j]}));
  const reduced=lite||vertices>1250000;
  const stats={vertices,triangles,reduced,sampled:vertices>6000||triangles>65000};
  if(lite&&vertices>900000)return {candidates,stats:{...stats,baseOnly:true}};
  progress(0,1,'正在分析装配方向');
  await yieldControl();if(cancelled())return null;
  const coords=worldPositions(input);
  if(!onlyAxis&&!lite){
    const axes=observedAxes(coords,input.i,center,input.m);
    const limit=vertices>1250000?7:vertices>350000?11:18;
    for(const d of axes)if(dirs.length<limit)add(d);
  }
  progress(0,dirs.length,'正在复核全部顶点');
  let tick=performance.now();
  for(const dir of dirs) {
    if(cancelled())return null;
    const pair=fitPair(coords,center,dir);
    for(const c of pair)if(validVec(c.center)&&validVec(c.core)&&c.core.every(x=>x>=0))candidates.push(c);
    progress(dirs.indexOf(dir)+1,dirs.length,'正在复核全部顶点');
    if(performance.now()-tick>8){await yieldControl();tick=performance.now();}
  }
  if(cancelled())return null;
  return {candidates,stats:{...stats,axes:dirs.length}};
}


function number(value) {
  if(typeof value==='number')return Number.isFinite(value)?value:null;
  if(typeof value==='string'&&value.trim())return Number.isFinite(+value)?+value:null;
  return null;
}
// Compare to the nearby step before taking a ceiling. A one-ULP arithmetic
// artefact must not jump a full commercial size. Retain the actual value in
// that case, so even the unrounded numerical bound still covers the mesh.
export const stockSteps=Object.freeze([.001,.1,.5,1,2,5,10]);
export function outward(x,step=.001) {
  if(!Number.isFinite(x)||x<0||x>MAX_COORD||!stockSteps.includes(step))return NaN;
  const unit=step*1000;
  const mills=Math.round(x*1000/unit)*unit,near=mills/1000;
  if(near>=x)return near;
  const tol=Math.min(1e-7,32*Number.EPSILON*Math.max(1,x));
  if(near>0&&x-near<=tol)return x;
  return (mills+unit)/1000;
}
function stepWarnings(kind,minimum,size,steps) {
  const warnings=[];
  for(let j=0;j<3;j++) {
    if(j===1&&kind==='round')continue;
    const step=steps[j];
    if(step<=.001)continue;
    const lower=Math.round((size[j]-step)*1000)/1000;
    const excess=minimum[j]-lower;
    // Float32 tessellation can genuinely place the furthest vertex just
    // outside a nominal diameter. Never silently drop such a point.
    if(lower>0&&excess>0&&excess<=.001000001)
      warnings.push({dimension:kind==='round'?(j===0?'棒径':'长度'):'UVW'[j],
        required:minimum[j],lower,excess,step,next:size[j]});
  }
  return warnings;
}
export function stockVolume(kind,size) {
  if(!validVec(size)||!size.every(n=>n>0)||!['box','round'].includes(kind))return null;
  if(kind==='round'&&size[0]!==size[1])return null;
  return size[0]*size[1]*size[2]*(kind==='round'?Math.PI/4:1);
}
export function stockQuote(candidate,{side=0,end=0,crossStep=.001,lengthStep=.001,volume=null,density=null,price=null}={}) {
  side=number(side);end=number(end);
  if(side===null||end===null||side<0||end<0||side>10000||end>10000)return null;
  const {core,kind}=candidate;
  if(!validVec(core)||core.some(x=>x<0))return null;
  const allowance=[side,side,end];
  const minimum=core.map((x,i)=>x+2*allowance[i]);
  const steps=[crossStep,crossStep,lengthStep];
  const size=minimum.map((x,i)=>outward(x,steps[i]));
  const mm3=stockVolume(kind,size);
  if(!mm3)return null;
  const cm3=mm3/1000,net=number(volume),rho=number(density),unitPrice=number(price);
  const kg=rho>0&&rho<=100?cm3*rho/1000:null;
  const cost=kg!=null&&unitPrice!=null&&unitPrice>=0&&unitPrice<=1e12?kg*unitPrice:null;
  const tight=stockVolume(kind,core);
  const conflict=net>0&&(!tight||net>tight/1000*(1+1e-6));
  const utilization=!conflict&&net>0?Math.min(100,net/cm3*100):null;
  const warnings=stepWarnings(kind,minimum,size,steps);
  return {size,allowance,crossStep,lengthStep,mm3,cm3,kg,cost,utilization,conflict,warnings};
}

export function stockProposal(part,candidate,quote) {
  const {kind,axis,basis,center,core,label}=candidate;
  const {size,allowance}=quote;
  const copy=row=>row.map(v=>v===0?0:v); // stable across JSON's -0 → 0 conversion
  const description=label+' · '+(kind==='round'?'圆棒':'矩形坯')+
    ' · 侧面每侧至少 '+format(allowance[0],6)+' mm · 端面每端至少 '+format(allowance[2],6)+' mm'+
    ' · 横向 / 长度进位 '+quote.crossStep+' / '+quote.lengthStep+' mm';
  return {part,kind,size:copy(size),axis:copy(axis),basis:basis.map(copy),center:copy(center),
    core:copy(core),allowance:copy(allowance),crossStep:quote.crossStep,lengthStep:quote.lengthStep,description};
}

// Re-derive coverage on application and when reopening a saved session.
// A part name, a total volume or cached dimensions alone cannot establish it.
export function verifyStock(part,proposal) {
  try {
    const {kind,size,axis,basis,center,core,allowance}=proposal;
    if(!stockVolume(kind,size)||!validVec(center)||!unit(axis)||!validVec(core)||core.some(v=>v<0)||
        !validVec(allowance)||allowance.some(v=>v<0||v>10000))return false;
    if(!Array.isArray(basis)||basis.length!==3||!basis.every(unit))return false;
    const [u,v,w]=basis;
    if(Math.abs(dot(u,v))>1e-8||Math.abs(dot(v,w))>1e-8||Math.abs(dot(w,u))>1e-8||
        dot(cross(u,v),w)<1-1e-8||axis.some((a,j)=>Math.abs(a-w[j])>1e-8))return false;
    if(kind==='round'&&(core[0]!==core[1]||allowance[0]!==allowance[1]))return false;
    const legacy=proposal.crossStep===undefined&&proposal.lengthStep===undefined;
    const {crossStep,lengthStep}=legacy?{crossStep:.001,lengthStep:.001}:proposal;
    if(!stockSteps.includes(crossStep)||!stockSteps.includes(lengthStep))return false;
    for(let j=0;j<3;j++) {
      const minimum=core[j]+2*allowance[j],step=j===2?lengthStep:crossStep;
      if(size[j]<minimum)return false;
      const required=outward(minimum,step);
      if(size[j]===required)continue;
      // Compatibility for the earlier fixed 0.001 mm setting. The previous
      // ceiling could add a millimetre thousandth at an ULP boundary.
      const old=Math.ceil(minimum*1000)/1000;
      if(step!==.001||size[j]!== (old>=minimum?old:old+.001))return false;
    }
    const input=stockInput(part);checkRaw(input);
    const {p,i,m}=input;
    if(i)for(let j=0;j<i.length;j++)if(!Number.isInteger(i[j])||i[j]<0||i[j]>=p.length/3)return false;
    let A=0,B=0,C=0;
    for(let j=0;j<p.length;j+=3) {
      const a=p[j],b=p[j+1],c=p[j+2];
      const x=m[0]*a+m[4]*b+m[8]*c+m[12]-center[0];
      const y=m[1]*a+m[5]*b+m[9]*c+m[13]-center[1];
      const z=m[2]*a+m[6]*b+m[10]*c+m[14]-center[2];
      const X=x*u[0]+y*u[1]+z*u[2],Y=x*v[0]+y*v[1]+z*v[2],Z=x*w[0]+y*w[1]+z*w[2];
      if(kind==='round')A=Math.max(A,X*X+Y*Y);
      else {A=Math.max(A,Math.abs(X));B=Math.max(B,Math.abs(Y));}
      C=Math.max(C,Math.abs(Z));
    }
    if(kind==='round')A=B=Math.sqrt(A);
    return [2*A,2*B,2*C].every((value,j)=>Number.isFinite(value)&&value<=size[j]&&
      Math.abs(value-core[j])<=Math.max(1e-8,value*1e-12));
  } catch{return false;}
}
