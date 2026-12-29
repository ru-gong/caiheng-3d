import {Vector3} from './vendor/three/build/three.module.js';

const V=(...xyz)=>new Vector3(...xyz);
const face=s=>s-s%3;
const next=s=>s%3===2?s-2:s+1;
const maxChecks=12000000;

// Classification deliberately requires more evidence than fitting a rim.
// Winding is evaluated per closed component, then the entire wall is walked.
// Neither a pair of similar circles nor an axial ray alone is a hole.
export function* traceBores({rings,paths,coords,corners,twin,normals,tolerance,translate}){
  const vertices=coords.length/3,faces=corners.length/3;
  const walls=[],result={walls,limited:false,open:false};
  if(!rings.length)return result;
  if(rings.length>1500){result.limited=true;return result;}
  const read=(slot,v)=>v.fromArray(coords,3*corners[slot]);
  const winding=new Int8Array(faces),queue=new Uint32Array(faces);
  const a=V(),b=V(),c=V(),u=V(),v=V(),w=V(),n=V(),o=V();
  for(let i=0;i<corners.length;i+=3){
    if(!(i&4095))yield;
    if(winding[i/3]||!twin[i]&&!twin[i+1]&&!twin[i+2])continue;
    // Require every edge of the connected shell to have a unique reverse.
    let total=0,absolute=0,closed=true,len=1;
    queue[0]=i;winding[i/3]=2;read(i,o);
    for(let j=0;j<len;j++){
      if((j&4095)===4095)yield;
      const k=queue[j];
      read(k,a).sub(o);read(k+1,b).sub(o);read(k+2,c).sub(o);
      const vol=a.dot(u.crossVectors(b,c));
      total+=vol;absolute+=Math.abs(vol);
      for(let s=k;s<k+3;s++){
        const t=twin[s]-1;
        if(t<0||twin[t]!==s+1){closed=false;continue;}
        const q=face(t);
        if(!winding[q/3]){winding[q/3]=2;queue[len++]=q;}
      }
    }
    if(!closed||!Number.isFinite(total)||Math.abs(total)<=absolute*1e-10){result.open=true;continue;}
    for(let j=0;j<len;j++)winding[queue[j]/3]=Math.sign(total);
  }

  const owner=new Uint16Array(vertices),successor=new Uint32Array(vertices),seam=new Uint16Array(corners.length);
  const rims=rings.map((r,i)=>{
    const path=paths[i],center=V(...r.center).sub(translate),axis=V(...r.normal);
    let area=0;
    for(let k=0;k<path.length;k++){
      const p=path[k],q=path[(k+1)%path.length];
      owner[p]=i+1;successor[p]=q;
      u.fromArray(coords,3*p).sub(center);v.fromArray(coords,3*q).sub(center);
      area+=w.crossVectors(u,v).dot(axis);
    }
    return {index:i,slots:[],center,axis,r:r.diameter/2,area:Math.abs(area)*.5};
  });
  for(let s=0;s<corners.length;s++){
    if(!(s&16383))yield;
    const p=corners[s],q=corners[next(s)];
    if(!owner[p]||successor[p]!==q||twin[s]<=0)continue;
    const t=twin[s]-1;
    seam[s]=seam[t]=owner[p];rims[owner[p]-1].slots.push(s);
  }
  let work=0,stamp=0;
  const seen=new Uint32Array(faces);
  const tol=r=>Math.max(5*tolerance,r*.00025,1e-6);
  const coaxial=(x,y,d)=>{
    if(Math.abs(x.axis.dot(y.axis))<.99999995)return false;
    const axial=u.subVectors(x.center,y.center).dot(x.axis);
    return u.addScaledVector(x.axis,-axial).length()<=d;
  };
  const radial=(s,m)=>Math.abs(n.fromArray(normals,face(s)).dot(m.axis))<.0005;
  function wallSlot(s,m){
    if(radial(s,m))return s;
    if(twin[s]>0&&radial(twin[s]-1,m))return twin[s]-1;
    return -1;
  }
  function* wall(m){
    if(m.slots.length!==paths[m.index].length||m.wall)return;
    const seed=wallSlot(m.slots[0],m);
    if(seed<0)return;
    const orientation=winding[face(seed)/3];
    if(Math.abs(orientation)!==1)return;
    const d=tol(m.r),axis=m.axis,center=m.center;
    let len=1,opposite,sign,lo=Infinity,hi=-Infinity,left=0,right=0,clearance=Infinity;
    queue[0]=face(seed);seen[queue[0]/3]=++stamp;
    for(let j=0;j<len;j++){
      if(!(++work&2047))yield;
      if(work>maxChecks){result.limited=true;return;}
      const k=queue[j];
      if(!radial(k,m))return;
      const dist=read(k,a).sub(center).dot(n)*orientation;
      if(Math.abs(dist)<.97*m.r)return;
      if(sign&&sign!==Math.sign(dist))return;
      sign=Math.sign(dist);
      for(let s=k;s<k+3;s++){
        const z=read(s,a).sub(center).dot(axis);
        if(Math.abs(a.addScaledVector(axis,-z).length()-m.r)>d)return;
        clearance=Math.min(clearance,Math.abs(a.dot(n)));
        lo=Math.min(lo,z);hi=Math.max(hi,z);
        if(seam[s]){
          const r=rims[seam[s]-1];
          if(r===m)left++;
          else{
            if(opposite&&opposite!==r)return;
            opposite=r;right++;
          }
          continue;
        }
        const t=twin[s]-1;
        if(t<0)return;
        const q=face(t);
        if(seen[q/3]!==stamp){seen[q/3]=stamp;queue[len++]=q;}
      }
    }
    if(!opposite||opposite.wall||left!==m.slots.length||right!==opposite.slots.length||
       right!==paths[opposite.index].length||Math.abs(opposite.r-m.r)>d||!coaxial(m,opposite,d))return;
    const z=u.subVectors(opposite.center,center).dot(axis),length=Math.abs(z);
    if(length<d*2||Math.abs(lo-Math.min(0,z))>d||Math.abs(hi-Math.max(0,z))>d)return;
    const info={id:walls.length,ends:[m.index,opposite.index],length,kind:sign<0?'inside':'outside'};
    walls.push(info);
    for(const r of [m,opposite]){
      r.wall=info;r.clearance=clearance;rings[r.index].wallIndex=info.id;
      const other=r===m?opposite:m;
      r.direction=Math.sign(u.subVectors(r.center,other.center).dot(r.axis));
      for(const s of r.slots){
        const wall=wallSlot(s,r);
        if(wall<0){r.side=0;break;}
        const cap=twin[wall]-1;
        const slope=n.fromArray(normals,face(cap)).dot(r.axis)*orientation*r.direction;
        if(Math.abs(slope)<.9999995||r.side&&r.side!==Math.sign(slope)){r.side=0;break;}
        r.side=Math.sign(slope);r.cap=face(cap);
      }
    }
  }

  // An inward cap must be exactly a disk or an annulus bounded by a
  // single smaller coaxial rim. Interrupted shelves and drill tips stop here.
  function* base(m){
    let len=1,area=0,inner,left=0,right=0;
    const d=tol(m.r);
    queue[0]=m.cap;seen[m.cap/3]=++stamp;
    for(let j=0;j<len;j++){
      if(!(++work&2047))yield;
      if(work>maxChecks){result.limited=true;return null;}
      const k=queue[j];
      if(Math.abs(n.fromArray(normals,k).dot(m.axis))<.9999995)return null;
      read(k,a);read(k+1,b);read(k+2,c);
      area+=u.crossVectors(b.sub(a),c.sub(a)).length()*.5;
      for(let s=k;s<k+3;s++){
        read(s,v).sub(m.center);
        if(Math.abs(v.dot(m.axis))>d||v.length()>m.r+d)return null;
        if(seam[s]){
          const r=rims[seam[s]-1];
          if(r===m)left++;
          else{
            if(inner&&inner!==r)return null;
            inner=r;right++;
          }
          continue;
        }
        const t=twin[s]-1;
        if(t<0)return null;
        const q=face(t);
        if(seen[q/3]!==stamp){seen[q/3]=stamp;queue[len++]=q;}
      }
    }
    if(left!==m.slots.length||inner&&(right!==inner.slots.length||inner.side!==1||
       inner.r>=m.r-d||inner.center.distanceTo(m.center)>d||!coaxial(m,inner,d)))return null;
    const expected=m.area-(inner?.area||0);
    if(!(expected>0)||Math.abs(area-expected)>expected*.0002)return null;
    return {inner};
  }

  // Project the whole mesh into a disk, not just a few axial rays. A
  // membrane, central post or second solid in the swept core is a veto.
  // For a blind recess include only the open side of its verified base.
  function* clearCore(m,stop){
    // Use the inscribed radius of the actual faceted wall. A fixed 3%
    // margin would miss a thin rib just inside a finely tessellated bore.
    const axis=m.axis,center=m.center,d=tol(m.r),limit=m.clearance-d*2;
    if(!(limit>.96*m.r))return false;
    const y=w.crossVectors(axis,Math.abs(axis.x)<.8?u.set(1,0,0):u.set(0,1,0)).normalize();
    const x=v.crossVectors(y,axis).normalize();
    const distance=(A,B,C,D)=>{
      const dx=C-A,dy=D-B;
      const t=Math.max(0,Math.min(1,(-A*dx-B*dy)/(dx*dx+dy*dy||1)));
      return (A+t*dx)**2+(B+t*dy)**2;
    };
    for(let k=0;k<corners.length;k+=3){
      if(!(++work&4095))yield;
      if(work>maxChecks){result.limited=true;return false;}
      if(corners[k]===corners[k+1])continue;
      read(k,a).sub(center);read(k+1,b).sub(center);read(k+2,c).sub(center);
      if(stop&&Math.max(a.dot(axis)*stop,b.dot(axis)*stop,c.dot(axis)*stop)<=d)continue;
      const ax=a.dot(x),bx=b.dot(x),cx=c.dot(x);
      if(Math.min(ax,bx,cx)>=limit||Math.max(ax,bx,cx)<=-limit)continue;
      const ay=a.dot(y),by=b.dot(y),cy=c.dot(y);
      if(Math.min(ay,by,cy)>=limit||Math.max(ay,by,cy)<=-limit)continue;
      const u=ax*by-ay*bx,v=bx*cy-by*cx,w=cx*ay-cy*ax;
      if(u>0&&v>0&&w>0||u<0&&v<0&&w<0)return false;
      if(Math.min(distance(ax,ay,bx,by),distance(bx,by,cx,cy),distance(cx,cy,ax,ay))<limit**2)return false;
    }
    return true;
  }

  for(const m of rims){
    if(result.limited)break;
    yield* wall(m);
  }
  // Smaller diameters first so a counterbore is accepted only when its
  // downstream cylindrical passage has already passed the same checks.
  const order=walls.filter(x=>x.kind==='inside').sort((a,b)=>rims[a.ends[0]].r-rims[b.ends[0]].r);
  for(const info of order){
    if(result.limited)break;
    const [a,b]=info.ends.map(i=>rims[i]);
    if(!a.side||!b.side)continue;
    if(a.side===1&&b.side===1){
      if(yield* clearCore(a,0))Object.assign(info,{kind:'through',depth:info.length});
      continue;
    }
    if(a.side===b.side)continue;
    const bottom=a.side<0?a:b,mouth=bottom===a?b:a;
    const plate=yield* base(bottom);
    if(!plate||!(yield* clearCore(bottom,-bottom.direction)))continue;
    const lower=plate.inner?.wall;
    if(!plate.inner)Object.assign(info,{kind:'blind',mouth:mouth.index,depth:info.length});
    else if(lower&&['through','blind'].includes(lower.kind)){
      Object.assign(info,{kind:'step',mouth:mouth.index,depth:info.length,lower:lower.id});
      lower.upper=info.id;
    }
  }
  return result;
}
