import {Vector3,Box3} from './vendor/three/build/three.module.js';
import {circumcircle,planeGap} from './inspect-geometry.js';

const V=(...xyz)=>new Vector3(...xyz);
const deg=x=>x*180/Math.PI;
const clamp=x=>Math.max(-1,Math.min(1,x));
const f=(v,d=3)=>String(+v.toFixed(d));
const mm=v=>v>1e-7&&v<.0005?'<0.0005 mm':f(v)+' mm';
const angleText=x=>f(x)+'°';
const xyz=(v,d=3)=>['X','Y','Z'].map((k,i)=>k+' '+f(v.getComponent(i),d)).join('  ');
const dotAngle=(a,b)=>deg(Math.acos(Math.abs(clamp(a.dot(b)))));
const coord=v=>xyz(v)+' mm';
const midpoint=(a,b)=>a.clone().lerp(b,.5);

function arcFromSamples(points) {
  const circle=circumcircle(...points);
  if(!circle)return null;
  const [a,b,c]=points;
  const turn=(p,q)=>{
    const u=p.clone().sub(circle.center),v=q.clone().sub(circle.center);
    return Math.atan2(V().crossVectors(u,v).dot(circle.normal),u.dot(v));
  };
  const first=turn(a,b),second=turn(b,c);
  const sweep=first+second;
  if(!(first>0&&second>0&&deg(sweep)>=54.99&&deg(sweep)<359.99))return null;
  return {...circle,sweep,samples:points};
}

// A patch may be reused by many instances. Cache statistics per transform
// without pinning discarded face buffers or mutating the source geometry.
const statistics=new WeakMap();
export function measurePatch(patch,matrix) {
  if(!patch||patch.local||!patch.values?.length||patch.values.length%9)return null;
  const old=statistics.get(patch);
  if(old&&(patch.world||old.matrix.equals(matrix)))return old.value;
  const a=V(),b=V(),c=V(),cross=V(),bounds=new Box3();
  let area=0;
  for(let i=0;i<patch.values.length;i+=9){
    a.fromArray(patch.values,i);b.fromArray(patch.values,i+3);c.fromArray(patch.values,i+6);
    if(!patch.world){a.applyMatrix4(matrix);b.applyMatrix4(matrix);c.applyMatrix4(matrix);}
    bounds.expandByPoint(a);bounds.expandByPoint(b);bounds.expandByPoint(c);
    area+=cross.crossVectors(b.sub(a),c.sub(a)).length()*.5;
  }
  if(!(area>0&&Number.isFinite(area)))return null;
  const value={area,bounds,count:patch.values.length/9};
  statistics.set(patch,{value,matrix:matrix.clone()});
  return value;
}

// A single descriptor carries only geometric data. Both live previews and
// restored review files evaluate it through the exact same measurement path.
export function smartEntity(p,asPoint=false) {
  if(!p?.point)return null;
  if(!asPoint) {
    const ring=p.ring||p.outline;
    if(ring?.samples?.length===3)return {
      type:ring.sweep?'arc':ring.wall?'wall':'circle',points:ring.samples,count:ring.count,point:ring.center,ring
    };
    if(p.line){
      const [a,b]=p.line;
      return {type:'line',points:p.line,point:midpoint(a,b)};
    }
    if(p.kind==='face'&&p.normal){
      const stats=measurePatch(p.patch,p.mesh.matrixWorld);
      if(stats)return {type:p.patch.world?'cap':'plane',point:p.point,normal:p.normal,...stats,
        points:[p.point,p.normal,stats.bounds.min,stats.bounds.max]};
    }
  }
  return {type:'point',point:p.point,points:[p.point]};
}
const types={line:2,circle:3,wall:3,arc:3,plane:4,cap:4,point:1};
const isPlane=e=>e.type==='plane'||e.type==='cap';
const isCircle=e=>e.type==='arc'||e.type==='circle'||e.type==='wall';
const name=e=>({line:'直线段',circle:'整圆',wall:'圆柱壁',arc:'圆弧',plane:'平面',cap:'剖切平面',point:'点'})[e.type];
const descriptor=e=>({type:e.type,...(e.count?{count:e.count}:{}),...(e.area?{area:e.area}:{})});
const okCount=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;

// Do not accept restored display strings or arbitrary additional vertices.
export function decodeSmart(points,spec) {
  if(!Array.isArray(spec)||!spec.length||spec.length>2)return null;
  const list=[];let at=0;
  for(const d of spec) {
    if(!d||typeof d.type!=='string'||!Object.hasOwn(types,d.type))return null;
    const type=d.type,n=types[type],pts=points.slice(at,at+n),[a,b,c,m]=pts;
    at+=n;
    if(pts.length!==n)return null;
    const e={type,points:pts,point:a};
    if(type==='line'){
      if(a.distanceTo(b)<1e-8)return null;
      e.point=midpoint(a,b);
    }else if(isCircle(e)){
      if(!okCount(d.count,type==='arc'?7:12,50000))return null;
      const ring=type==='arc'?arcFromSamples(pts):circumcircle(...pts);
      if(!ring||ring.radius>1e11)return null;
      if(type==='wall')ring.wall=true;
      Object.assign(e,{count:d.count,ring,point:ring.center});
    }else if(isPlane(e)){
      const bounds=new Box3(c,m),diagonal=c.distanceTo(m);
      if(!(Number.isFinite(d.area)&&d.area>0&&d.area<=diagonal**2*1.05)||
         !okCount(d.count,1,2000000)||Math.abs(b.lengthSq()-1)>1e-7||bounds.isEmpty()||
         bounds.distanceToPoint(a)>Math.max(1e-4,diagonal*1e-5))return null;
      Object.assign(e,{normal:b,bounds,count:d.count,area:d.area});
    }
    list.push(e);
  }
  return at===points.length?list:null;
}

function toSegment(p,[a,b]){
  const dir=b.clone().sub(a),t=p.clone().sub(a).dot(dir)/dir.lengthSq();
  return {t,foot:a.clone().addScaledVector(dir,t),point:a.clone().addScaledVector(dir,Math.max(0,Math.min(1,t)))};
}
function segmentDistance([a,b],[c,d]){
  // The minimizer on [0,1]² is either the common perpendicular or one
  // of the four boundary projections. This also covers parallel segments.
  const u=b.clone().sub(a),v=d.clone().sub(c),w=a.clone().sub(c);
  const A=u.dot(u),B=u.dot(v),C=v.dot(v),D=u.dot(w),E=v.dot(w),det=A*C-B*B;
  const pairs=[[a,toSegment(a,[c,d]).point],[b,toSegment(b,[c,d]).point],
    [toSegment(c,[a,b]).point,c],[toSegment(d,[a,b]).point,d]];
  if(det>1e-12*A*C){
    const x=(B*E-C*D)/det,y=(A*E-B*D)/det;
    if(x>=0&&x<=1&&y>=0&&y<=1)pairs.push([a.clone().addScaledVector(u,x),c.clone().addScaledVector(v,y)]);
  }
  return pairs.reduce((best,p)=>p[0].distanceToSquared(p[1])<best[0].distanceToSquared(best[1])?p:best);
}
const dir=e=>e.points[1].clone().sub(e.points[0]).normalize();

function one(e){
  const [a,b]=e.points;
  if(e.type==='line')return {title:'直线长度',label:mm(a.distanceTo(b)),details:['Δ '+coord(b.clone().sub(a)),'沿相连共线折边，未跨越分叉'],span:[a,b]};
  if(e.type==='point')return {title:'点坐标',label:coord(a),details:['取点时的世界坐标'],anchor:a};
  if(isCircle(e)) {
    const {radius:r,center,sweep}=e.ring;
    return {title:sweep?'弧半径':e.type==='wall'?'圆柱壁直径':'圆径测量',label:sweep?'R '+mm(r):'Ø '+mm(2*r),
      details:[sweep?'弧长 '+mm(r*sweep)+' · 圆心角 '+angleText(deg(sweep)):'半径 '+mm(r)+' · 周长 '+mm(2*Math.PI*r),
        '圆心 '+coord(center),e.type==='wall'?'以两端圆边拟合，圆心取点击处的轴向位置':e.count+' 个网格顶点拟合'+(sweep?' · 短弧请按图复核':'')],anchor:center};
  }
  return {title:e.type==='cap'?'截面填充面积':'平面面积',
    label:(e.area<.0005?'<0.0005':f(e.area))+' mm²',
    details:['世界轴包络 '+coord(e.bounds.getSize(V())),'法向 '+xyz(e.normal,4),
      (e.type==='cap'?'此件截面填充合计':'整块相连共面区')+' · '+e.count+' 个三角面'],anchor:a};
}
function angular(title,angle,a,b,u,v,details) {
  const mid=midpoint(a,b);
  const k=Math.max(.01,a.distanceTo(b))*.32;
  const rays=[mid.clone().addScaledVector(u,k),mid,mid.clone().addScaledVector(v,u.dot(v)<0?-k:k)];
  return {title,label:angleText(angle),details,rays};
}
function lineAngle(p,q,x,y,u,v,angle,finite){
  const title='两线夹角',supplement='补角 '+angleText(180-angle);
  const pivot=midpoint(x,y);
  const arm=([a,b])=>(a.distanceToSquared(pivot)>b.distanceToSquared(pivot)?a:b).clone().sub(pivot);
  const a=arm(p.points),b=arm(q.points),reach=Math.min(a.length(),b.length());
  if(x.distanceTo(y)>Math.max(1e-8,reach*1e-6)){
    return angular(title,angle,p.point,q.point,u,v,[finite,supplement+' · 方向示意']);
  }
  // Intersecting segments have a true vertex. Draw the acute angle at
  // that vertex, extending one ray only for an obtuse material corner.
  const extension=a.normalize().dot(b.normalize())< -1e-8,k=reach*.43;
  const rays=[pivot.clone().addScaledVector(a,k),pivot,pivot.clone().addScaledVector(b,extension?-k:k)];
  return {title,label:angleText(angle),details:[finite,supplement+(extension?' · 虚线为延长线':'')],rays,extension};
}
// Some calculations naturally start at the point/center and project onto a
// line or plane. Put the endpoints back in pick order for signed XYZ labels.
const reverseSpan=result=>result.span?{...result,span:[result.span[1],result.span[0]]}:result;
function between(p,q) {
  const a=p.point,b=q.point;
  if(isCircle(p)&&isCircle(q)){
    const delta=b.clone().sub(a),n=p.ring.normal,tilt=dotAngle(n,q.ring.normal);
    const details=['两圆直径 '+mm(2*p.ring.radius)+' / '+mm(2*q.ring.radius)];
    if(tilt<=.1){
      const axial=delta.dot(n),spacing=delta.clone().addScaledVector(n,-axial).length();
      details.push('轴线距 '+mm(spacing)+' · 轴向差 '+mm(Math.abs(axial)),'以首圆平面为基准 · 平行容差 0.1°');
      if(!p.ring.sweep&&!q.ring.sweep&&tilt<=.001&&Math.abs(axial)<=1e-4){
        const gap=Math.max(0,spacing-p.ring.radius-q.ring.radius,Math.abs(p.ring.radius-q.ring.radius)-spacing);
        details.push('同面拟合圆周净距 '+mm(gap));
      }
    }else details.push('圆轴夹角 '+angleText(tilt)+' · 按空间圆心距计算');
    details.push('取点圆心 Δ '+coord(delta));
    return {title:'圆心距',label:'圆心距 '+mm(delta.length()),span:[a,b],details};
  }
  if(isPlane(p)&&isPlane(q)){
    const angle=dotAngle(p.normal,q.normal);
    if(angle>.1)return angular('两面夹角',angle,a,b,p.normal,q.normal,['补角 '+angleText(180-angle)+' · 法向示意']);
    const {distance,foot}=planeGap(a,b,q.normal);
    return {title:'平行面距',label:mm(distance),span:[a,foot],details:['法向偏差 '+angleText(angle)+' · 平行容差 0.1°','首面取点至第二面延伸平面的垂距']};
  }
  if(isPlane(p))return reverseSpan(between(q,p));
  if(isPlane(q)) {
    const gap=planeGap(a,b,q.normal);
    if(p.type==='line'){
      const u=dir(p),v=u.clone().addScaledVector(q.normal,-u.dot(q.normal));
      const angle=deg(Math.asin(Math.abs(clamp(u.dot(q.normal)))));
      if(angle>.1){
        if(v.lengthSq()<1e-12)v.crossVectors(q.normal,Math.abs(q.normal.x)<.8?V(1,0,0):V(0,1,0));
        return angular('线面夹角',angle,a,b,u,v.normalize(),['两端面距 '+p.points.map(x=>mm(planeGap(x,b,q.normal).distance)).join(' / '),'取直线与延伸平面之间的角']);
      }
      return {title:'线面距离',label:mm(gap.distance),span:[a,gap.foot],details:['线段中点到延伸平面 · 线面夹角 '+angleText(angle)]};
    }
    return {title:isCircle(p)?'圆心到面':'点到面',label:mm(gap.distance),span:[a,gap.foot],
      details:['到延伸平面的垂距，垂足可在面外',...(isCircle(p)?['圆轴与面法向夹角 '+angleText(dotAngle(p.ring.normal,q.normal))]:[])]};
  }
  if(p.type==='line'&&q.type==='line'){
    const u=dir(p),v=dir(q),angle=dotAngle(u,v);
    const [x,y]=segmentDistance(p.points,q.points);
    const finite='线段最近距 '+mm(x.distanceTo(y));
    if(angle>.1)return lineAngle(p,q,x,y,u,v,angle,finite);
    const {foot}=toSegment(a,q.points);
    return {title:'平行线距',label:mm(a.distanceTo(foot)),span:[a,foot],details:[finite,'首段中点至第二条延长线 · 偏角 '+angleText(angle)]};
  }
  if(p.type==='line')return reverseSpan(between(q,p));
  if(q.type==='line'){
    const {point,t,foot}=toSegment(a,q.points);
    return {title:isCircle(p)?'圆心到线段':'点到线段',label:mm(a.distanceTo(point)),span:[a,point],
      details:[t<0||t>1?'垂足在线段外 · 取最近端点':'垂足在线段内','延长线垂距 '+mm(a.distanceTo(foot))]};
  }
  return {title:isCircle(p)||isCircle(q)?'圆心到点':'两点距离',label:mm(a.distanceTo(b)),span:[a,b],
    details:['Δ '+coord(b.clone().sub(a))]};
}

export function smartDimension(entities) {
  const [a,b]=entities;
  const result=b?between(a,b):one(a);
  if(b&&(a.type==='wall'||b.type==='wall'))result.details.push('圆柱壁圆心取点击处的轴向位置');
  if(b&&(isPlane(a)||isPlane(b)))result.details.push(name(a)+' / '+name(b));
  return {...result,mode:'smart',entities,spec:entities.map(descriptor),points:entities.flatMap(e=>e.points)};
}

export function sameEntity(a,b) {
  if(a.type!==b.type)return false;
  if(a.type==='line')return a.points.every(p=>b.points.some(q=>q.distanceTo(p)<1e-7));
  if(isCircle(a))return a.point.distanceTo(b.point)<1e-7&&Math.abs(a.ring.radius-b.ring.radius)<1e-7&&
    dotAngle(a.ring.normal,b.ring.normal)<.0001&&(a.type!=='arc'||a.points.every(p=>b.points.some(q=>q.distanceTo(p)<1e-7)));
  if(isPlane(a))return a.bounds.equals(b.bounds)&&Math.abs(a.area-b.area)<1e-7&&
    dotAngle(a.normal,b.normal)<.0001&&Math.abs(a.point.clone().sub(b.point).dot(a.normal))<1e-6;
  return a.point.distanceTo(b.point)<1e-8;
}

// A fitted circle can extend far beyond its three samples. Include all
// world-axis extrema before framing, and never frame the normal as a point.
export function inspectionBox(record) {
  const box=new Box3(),offset=record.shift||V();
  function ring(r) {
    if(r.sweep){
      for(const point of r.samples)box.expandByPoint(point);
      for(let i=0;i<3;i++){
        const t=Math.atan2(r.tangent.getComponent(i),r.radial.getComponent(i));
        for(const angle of [t,t+Math.PI]){
          const turn=angle<0?angle+2*Math.PI:angle;
          if(turn<=r.sweep)box.expandByPoint(r.center.clone().addScaledVector(r.radial,r.radius*Math.cos(turn)).addScaledVector(r.tangent,r.radius*Math.sin(turn)));
        }
      }
      box.expandByPoint(r.center);return;
    }
    const reach=r.normal.clone().set(...r.normal.toArray().map(x=>r.radius*Math.sqrt(Math.max(0,1-x*x))));
    box.expandByPoint(r.center.clone().sub(reach));box.expandByPoint(r.center.clone().add(reach));
  }
  if(record.entities){
    for(const e of record.entities){
      if(isCircle(e))ring(e.ring);
      else if(isPlane(e)&&record.entities.length===1)box.union(e.bounds);
      else if(e.type==='line')for(const p of e.points)box.expandByPoint(p);
      else box.expandByPoint(e.point);
    }
    for(const p of record.span||record.rays||[])box.expandByPoint(p);
  }else if(record.circle)ring(record.circle);
  else if(record.circles)record.circles.forEach(ring);
  else box.setFromPoints(record.points);
  const span=box.getSize(V()).length();
  let pad=span*.16;
  if(span<1e-6){
    const g=record.refs?.[0]?.mesh.geometry;
    if(g&&!g.boundingSphere)g.computeBoundingSphere();
    pad=Math.max(.05,(g?.boundingSphere?.radius||10)*(record.refs?.[0]?.mesh.matrixWorld.getMaxScaleOnAxis()||1)*.14);
  }
  return box.expandByScalar(pad).translate(offset);
}
