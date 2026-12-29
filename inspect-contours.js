import {circumcircle} from './inspect-geometry.js';

// Geometry in millimetres on an orthonormal section plane. All intersections
// stay inside one part. The sheet Y axis points down, so do not reuse CAD winding.
const length=(x,y)=>Math.hypot(x,y);
const cos=degrees=>Math.cos(degrees*Math.PI/180);
const deg=r=>r*180/Math.PI;
const open='交线未形成可靠闭环，请在材料中段重建截面。';
const complex='这件的截面过于复杂，请换一个截面，或用两点距离核对。';
const invalid='交线有自交、重合或退化，无法区分材料和空腔。';
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
const cache=new WeakMap();
const adjacent=(a,b)=>a===b||a.prev===b||a.next===b;
const aligned=(a,b)=>a.nx*b.nx+a.ny*b.ny;
const foot=(e,t)=>({x:e.x+t*e.dx,y:e.y+t*e.dy,part:e.part});

function boundsTree(list) {
  let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity;
  for(const e of list) {l=Math.min(l,e.l);r=Math.max(r,e.r);t=Math.min(t,e.t);b=Math.max(b,e.b);}
  const node={l,r,t,b};
  if(list.length<=8) node.edges=list;
  else {
    if(r-l>b-t) list.sort((x,y)=>x.l+x.r-y.l-y.r);
    else list.sort((x,y)=>x.t+x.b-y.t-y.b);
    const mid=list.length>>1;
    node.left=boundsTree(list.slice(0,mid));node.right=boundsTree(list.slice(mid));
  }
  return node;
}

function crossing(a,b,eps) {
  // Bounds are already known to intersect. Check both directed lines.
  const x=b.x-a.x,y=b.y-a.y;
  const u=x*a.dy-y*a.dx,v=u+b.len*(b.dx*a.dy-b.dy*a.dx);
  if(Math.min(u,v)>eps||Math.max(u,v)<-eps)return false;
  const p=x*b.dy-y*b.dx,q=p-a.len*(a.dx*b.dy-a.dy*b.dx);
  return Math.min(p,q)<=eps&&Math.max(p,q)>=-eps;
}
function validate(index) {
  const {tree,edges,eps}=index;
  let budget=1200000;
  function check(e,node) {
    if(node.l>e.r+eps||node.r<e.l-eps||node.t>e.b+eps||node.b<e.t-eps)return true;
    if(--budget<0)return false;
    if(node.edges) {
      for(const f of node.edges) {
        if(f.id<=e.id||adjacent(e,f)||f.l>e.r+eps||f.r<e.l-eps||f.t>e.b+eps||f.b<e.t-eps)continue;
        if(crossing(e,f,eps))return false;
      }
      return true;
    }
    return check(e,node.left)&&check(e,node.right);
  }
  for(const e of edges) if(!check(e,tree))return budget<0?complex:invalid;
  return '';
}

function build(entry,lines) {
  if(!(entry.area>0)||!entry.loops2d?.length)return {error:open};
  if((entry.end-entry.begin)/4>24000)return {error:complex};
  const size=Math.max(entry.right-entry.left,entry.bottom-entry.top);
  const eps=Math.max(1e-8,size*1e-8),edges=[],lookup=[];
  for(const loop of entry.loops2d) {
    const {begin,end,depth}=loop;
    const vertices=[];
    let signed=0;
    for(let i=begin;i<end;i+=4) {
      const j=i===begin?end-4:i-4;
      const x=lines[i],y=lines[i+1],a=x-lines[j],b=y-lines[j+1],c=lines[i+2]-x,d=lines[i+3]-y;
      signed+=(x-entry.left)*d-(y-entry.top)*c;
      // A tessellation diagonal splits each cylinder chord into two lines.
      // Retain genuine bends and avoid fitting the interior of a flat chord.
      const norm=Math.sqrt((a*a+b*b)*(c*c+d*d));
      if(!norm)return {error:invalid};
      if(a*c+b*d>0&&Math.abs(a*d-b*c)<norm*1e-4)continue;
      vertices.push({x,y,i});
    }
    if(vertices.length<3||Math.abs(signed)<eps*eps)return {error:invalid};
    if(edges.length+vertices.length>12000)return {error:complex};
    const orientation=Math.sign(signed)*(depth%2?-1:1);
    const ring=[];
    for(let k=0;k<vertices.length;k++) {
      const {x,y,i}=vertices[k],z=vertices[(k+1)%vertices.length];
      const len=length(z.x-x,z.y-y);
      if(!(len>eps))return {error:invalid};
      const dx=(z.x-x)/len,dy=(z.y-y)/len;
      const seg={id:edges.length,x,y,dx,dy,len,nx:-dy*orientation,ny:dx*orientation,loop,
        part:entry.part,l:Math.min(x,z.x),r:Math.max(x,z.x),t:Math.min(y,z.y),b:Math.max(y,z.y)};
      ring.push(seg);edges.push(seg);
      for(let j=i;j!==z.i;j=j+4===end?begin:j+4)lookup[(j-entry.begin)/4]=seg;
    }
    for(let k=0;k<ring.length;k++) {
      const e=ring[k];
      e.prev=ring[(k+ring.length-1)%ring.length];e.next=ring[(k+1)%ring.length];
      if(aligned(e,e.next)<-.99999999)return {error:invalid};
    }
  }
  const index={entry,edges,lookup,eps,size,tree:boundsTree(edges.slice())};
  const error=validate(index);
  return error?{error}:index;
}

export function contourIndex(data,entry=data.paths[0]) {
  if(!entry||data.section.truncated)return {error:open};
  // Hovering across an assembly must not retain a full segment index for
  // every crossed part. A subset and its parent share the same line buffer.
  if(!cache.has(data.lines))cache.set(data.lines,new Map());
  const recent=cache.get(data.lines);
  const index=recent.get(entry)||build(entry,data.lines);
  recent.delete(entry);recent.set(entry,index);
  if(recent.size>4)recent.delete(recent.keys().next().value);
  return index;
}

function segmentAt(index,point) {
  if(index.error||!point||point.entry!==index.entry)return null;
  return index.lookup[(point.offset-index.entry.begin)/4];
}

// Shoot into the material side of a boundary. Reject an ambiguous first
// crossing instead of skipping to a farther wall across an air gap.
function opposite(index,origin,source,normal) {
  const {nx,ny}=normal,{x,y}=origin,{eps}=index;
  let distance=Infinity,dst=null,u=0,tie=false,vertex=false;
  function visit(node) {
    let lo=0,hi=distance+eps;
    if(Math.abs(nx)<1e-14) {if(x<node.l-eps||x>node.r+eps)return;}
    else {
      const left=(node.l-x)/nx,right=(node.r-x)/nx;
      lo=Math.max(lo,Math.min(left,right));hi=Math.min(hi,Math.max(left,right));
    }
    if(Math.abs(ny)<1e-14) {if(y<node.t-eps||y>node.b+eps)return;}
    else {
      const a=(node.t-y)/ny,b=(node.b-y)/ny;
      lo=Math.max(lo,Math.min(a,b));hi=Math.min(hi,Math.max(a,b));
    }
    if(hi+eps<lo)return;
    if(!node.edges){visit(node.left);visit(node.right);return;}
    for(const e of node.edges) {
      if(e===source)continue;
      const ax=e.x-x,ay=e.y-y;
      const det=nx*e.dy-ny*e.dx,cross=ax*ny-ay*nx;
      if(Math.abs(det)<1e-12) {
        if(Math.abs(cross)>eps)continue;
        const along=ax*nx+ay*ny,end=along+(e.dx*nx+e.dy*ny)*e.len;
        if(Math.max(along,end)<=eps)continue;
        const near=Math.max(0,Math.min(along,end));
        if(near<=distance+eps){tie=true;distance=near;}
        continue;
      }
      const t=cross/det;
      if(t< -eps||t>e.len+eps)continue;
      const d=(ax*e.dy-ay*e.dx)/det;
      if(d<=eps||d>distance+eps)continue;
      if(d>=distance-eps) {
        // Two consecutive smooth chords can meet exactly at a bore crown.
        // Require both to be exits, and use the greater angular deviation.
        if(dst&&!vertex&&!tie&&adjacent(dst,e)&&aligned(dst,e)>=cos(18)&&
            aligned(dst,normal)<-.8&&aligned(e,normal)<-.8&&
            Math.min(t,e.len-t)<2*eps&&Math.min(u,dst.len-u)<2*eps) {
          vertex=true;
          if(aligned(e,normal)>aligned(dst,normal)){dst=e;u=t;}
          continue;
        }
        tie=true;continue;
      }
      distance=d;dst=e;u=t;tie=false;vertex=false;
    }
  }
  visit(index.tree);
  if(!dst||tie||(!vertex&&(u<=eps||u>=dst.len-eps))||adjacent(source,dst))return null;
  return {dst,u:clamp(u,0,dst.len),distance};
}

// Both ends of a thin-wall reading must be supported by a strip of wall.
// Very short chamfers, pointy corners and the tip of a round end fail this
// check. It deliberately leaves tight blends for manual CAD review.
function strip(e,t,need) {
  for(const dir of ['prev','next']) {
    let have=dir==='prev'?t:e.len-t,other=e,steps=0;
    while(have<need) {
      other=other[dir];
      if(other===e||aligned(e,other)<cos(18)||++steps>96)return false;
      have+=other.len;
    }
  }
  return true;
}
function probe(index,e,t,auto) {
  if(!e)return null;
  let normal=e;
  if(t<=index.eps||t>=e.len-index.eps) {
    const other=t<=index.eps?e.prev:e.next;
    if(auto||!e.loop.circle||aligned(e,other)<cos(18))return null;
    const x=e.nx+other.nx,y=e.ny+other.ny,r=length(x,y);
    normal={nx:x/r,ny:y/r};
    t=t<=index.eps?0:e.len;
  }
  const a=foot(e,t);
  const hit=opposite(index,a,e,normal);
  if(!hit)return null;
  const {dst,u,distance}=hit;
  const dot=-aligned(normal,dst);
  if(dot<cos(auto?8:14)||distance<=index.eps*5)return null;
  const need=distance*(auto ? .24 : .13);
  if(!strip(e,t,need)||!strip(dst,u,need))return null;
  const b=foot(dst,u);
  return {a,b,distance,slope:deg(Math.acos(clamp(dot,0,1))),source:e,target:dst};
}

// A distance to a chord and a distance to a nominal circular wall can differ
// visibly on coarse meshes. Keep the mesh measurement primary. When both
// complete rings support it, separately report the fitted-circle clearance.
export function fittedGap(a,b,samples) {
  const one=circumcircle(...samples.slice(0,3)),two=circumcircle(...samples.slice(3));
  if(!one||!two||Math.abs(one.normal.dot(two.normal))<.999999)return null;
  const axis=two.center.clone().sub(one.center),sep=axis.length();
  const offset=b.clone().sub(a),distance=offset.length();
  if(!distance||Math.abs(axis.dot(one.normal))>.0001)return null;
  if(Math.abs(a.distanceTo(one.center)-one.radius)>Math.max(.00001,one.radius*.08)||
     Math.abs(b.distanceTo(two.center)-two.radius)>Math.max(.00001,two.radius*.08))return null;
  if(sep>Math.min(one.radius,two.radius)*1e-5&&Math.abs(axis.dot(offset))<sep*distance*cos(8))return null;
  const gap=Math.max(sep-one.radius-two.radius,Math.abs(one.radius-two.radius)-sep);
  if(!(gap>0)||Math.abs(gap-distance)>.1*distance)return null;
  return gap;
}
function compareRings(data,hit) {
  const one=hit?.source.loop.circle,two=hit?.target.loop.circle;
  if(one&&two&&one!==two) {
    const samples=[...one.samples,...two.samples];
    const gap=fittedGap(data.toWorld(hit.a),data.toWorld(hit.b),samples);
    if(gap!=null){hit.gap=gap;hit.rings=samples.map(p=>p.toArray());}
  }
  return hit;
}

export function wallAt(data,point) {
  if(!point)return null;
  const index=contourIndex(data,point.entry),e=segmentAt(index,point);
  if(!e)return null;
  const t=(point.x-e.x)*e.dx+(point.y-e.y)*e.dy;
  return compareRings(data,probe(index,e,t,false));
}

export async function scanThin(data,{cancelled=()=>false,yieldControl=()=>new Promise(resolve=>setTimeout(resolve,0))}={}) {
  if(data.paths.length!==1)return {error:'请先在左上角选择一个相交零件。'};
  if(cancelled())return null;
  const index=contourIndex(data);
  if(index.error)return {error:index.error};
  const matches=[];
  let tested=0,tick=performance.now();
  const spacing=index.size/48;
  for(const e of index.edges) {
    // Include the midpoint even on short faceted walls; sample long edges
    // more densely to catch a narrow rib or an off-centre bore.
    const n=Math.min(49,1+2*Math.floor(e.len/spacing/2));
    for(let i=0;i<n;i++) {
      const t=e.len*(.5+(i%2?1:-1)*Math.ceil(i/2)/n);
      const hit=probe(index,e,t,true);
      tested++;
      if(hit)matches.push(hit);
      if((tested&63)===0&&performance.now()-tick>6) {
        await yieldControl();
        if(cancelled())return null;
        tick=performance.now();
      }
      if(tested>=45000)return {error:complex};
    }
  }
  if(cancelled())return null;
  matches.sort((a,b)=>a.distance-b.distance);
  const candidates=[];
  for(const hit of matches) {
    const same=candidates.some(m=>{
      const pair=(x,y)=>x===y||x.loop===y.loop&&x.loop.circle;
      return (pair(hit.source,m.source)&&pair(hit.target,m.target))||
        (pair(hit.source,m.target)&&pair(hit.target,m.source))||
        length(hit.a.x+hit.b.x-m.a.x-m.b.x,hit.a.y+hit.b.y-m.a.y-m.b.y)<Math.max(index.size*.07,m.distance*4);
    });
    if(!same)candidates.push(compareRings(data,hit));
    if(candidates.length===4)break;
  }
  return {tested,candidates};
}

// Match only the clicked loop. A neighbouring circle of similar radius must
// never substitute for a straight side or a nearby concentric bore.
export function ringAt(data,point) {
  const circle=point?.entry?.loops2d?.find(r=>r.begin<=point.offset&&point.offset<r.end)?.circle;
  if(!circle||data.section.truncated)return null;
  const center=data.toSheet(circle.center,point.part);
  return {circle,center,part:point.part};
}

function bend(e) {
  const p=e.prev,cross=p.dx*e.dy-p.dy*e.dx;
  // Signed local circumradius; skip straight spans and sharp corners.
  if(Math.abs(cross)<1e-5||aligned(p,e)<cos(24))return NaN;
  return length(p.dx*p.len+e.dx*e.len,p.dy*p.len+e.dy*e.len)/(2*cross);
}
function fitArc(data,point,seed) {
  const base=bend(seed);
  if(!Number.isFinite(base))return null;
  let left=seed,right=seed,count=1;
  const similar=e=>Math.abs(bend(e)/base-1)<.045;
  while(count<1024&&left.prev!==right&&similar(left.prev)) {left=left.prev;count++;}
  while(count<1024&&right.next!==left&&similar(right.next)) {right=right.next;count++;}
  if(count<5||count>=1024||left.prev===right||left.prev===right.next)return null;
  // An ellipse often has a short locally round patch. Do not crop a smooth,
  // progressively changing curvature run to make it pass a circular fit.
  if([left.prev,right.next].some(e=>Math.abs(bend(e)/base-1)<.20))return null;
  const vertices=[left.prev];
  for(let j=0;j<=count;j++)vertices.push(vertices.at(-1).next);
  const samples=[vertices[0],vertices[vertices.length>>1],vertices.at(-1)].map(data.toWorld);
  const arc=circumcircle(...samples);
  if(!arc)return null;
  const radius=arc.radius,a=data.toSheet(arc.center,point.part);
  if(Math.abs(Math.abs(base)/radius-1)>.05)return null;
  let angle=0,maxError=0;
  for(let i=1;i<vertices.length;i++) {
    const p=vertices[i-1],q=vertices[i];
    const x=p.x-a.x,y=p.y-a.y,X=q.x-a.x,Y=q.y-a.y;
    const delta=Math.atan2(x*Y-y*X,x*X+y*Y);
    if(delta*base<=0||Math.abs(delta)>Math.PI/7.5)return null;
    angle+=delta;
    maxError=Math.max(maxError,Math.abs(length(X,Y)-radius));
  }
  if(Math.abs(deg(angle))<55||maxError>Math.max(.000005,radius*.00065))return null;
  return {a,radius,count:vertices.length,angle:Math.abs(deg(angle))};
}

export function radiusAt(data,point) {
  if(!point)return null;
  const ring=ringAt(data,point);
  let arc;
  if(ring)arc={a:ring.center,radius:ring.circle.radius,count:ring.circle.count,angle:360};
  else {
    const index=contourIndex(data,point.entry),e=segmentAt(index,point);
    if(!e)return null;
    arc=fitArc(data,point,e)||fitArc(data,point,e.next);
  }
  if(!arc)return null;
  const {a,radius}=arc,x=point.x-a.x,y=point.y-a.y,h=length(x,y);
  if(h<1e-10)return null;
  return {...arc,b:{x:a.x+radius*x/h,y:a.y+radius*y/h,part:point.part}};
}

export function profileIssue(data,exploded=false) {
  if(exploded)return '请先收拢爆炸视图，再选择型材截面。';
  if(data.paths.length!==1)return '请在上方筛选一件型材，再估算米重。';
  const e=data.paths[0],index=contourIndex(data,e);
  if(index.error)return index.error;
  if(e.loops2d.filter(r=>!(r.depth%2)).length!==1)return '截面包含多块独立材料，请选择单根型材的连续截面。';
  if(!Number.isFinite(e.unknown)||e.unknown>index.eps)return '部分侧壁方向不可核实，请将截面移到型材内部。';
  if(!Number.isFinite(e.sloped)||e.sloped>e.perimeter*.005)
    return '可能是斜截面、变截面或加工段。请垂直型材轴线，避开端部、孔槽和倒角。';
  return '';
}

export function meterMass(area,density) {
  if(!(Number.isFinite(area)&&area>0&&Number.isFinite(density)&&density>=.000001&&density<=100))return null;
  const value=area*density/1000;
  return Number.isFinite(value)?value:null;
}
