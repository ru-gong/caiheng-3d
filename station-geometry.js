import {measureMesh} from './procurement-geometry.js';
import {normalizeAxis,stockInput} from './stock-geometry.js';

const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const pause=()=>new Promise(r=>setTimeout(r,0));
const limited='零件网格过密，请用普通精度或简化后的单件重试。';
const broken='网格或坐标无效，请核对原始实体。';
const fail=msg=>{throw Error(msg);};
const upper=(sorted,n)=>{
  let lo=0,hi=sorted.length;
  while(lo<hi){const mid=(lo+hi)>>1;if(sorted[mid]<=n)lo=mid+1;else hi=mid;}
  return lo;
};
function median(numbers){
  const n=numbers.length;
  if(!n)return null;
  numbers.sort((a,b)=>a-b);
  return (numbers[n>>1]+numbers[(n-1)>>1])*.5;
}

export function stationInput(part) {
  let input;
  try{input=stockInput(part);}
  catch{fail('无法取得此件的完整原位网格。请检查原图或改用普通精度重新导入。');}
  if(input.p.length>2400000||input.i?.length>3600000)fail(limited);
  return input;
}

function prepare(input,direction) {
  const normal=normalizeAxis(direction);
  if(!normal)fail('请先指定非零挤压方向。');
  const {p,i:index,m}=input,vertices=p.length/3,total=index?.length??vertices;
  if(!Number.isInteger(vertices)||!vertices||!total||total%3||m?.length!==16||!m.every(Number.isFinite))fail(broken);
  if(vertices>800000||total>3600000)fail(limited);
  if(index)for(let j=0;j<total;j++)if(!Number.isInteger(index[j])||index[j]<0||index[j]>=vertices)fail(broken);
  const measured=measureMesh(input);
  if(measured.problem||!(measured.volume>0))fail((measured.problem||'无法核实网格体积')+'。请用闭合单件，局部轮廓可改在主图手动剖切。');
  // Same U/V convention as the main inspector. Recenter before projecting to
  // stabilize the signed area and centroid on remote assembly instances.
  const ref=Math.abs(normal[0])>.9?[0,1,0]:[1,0,0];
  const v=normalizeAxis(cross(normal,ref)),u=normalizeAxis(cross(v,normal));
  const center=measured.b.min.map((x,j)=>(x+measured.b.max[j])*.5);
  const diag=Math.hypot(...measured.b.max.map((x,j)=>x-measured.b.min[j]));
  const origin=dot(center,normal),clear=Math.max(diag*5e-7,Math.abs(origin)*Number.EPSILON*12,1e-7);
  const xyz=new Float64Array(p.length);
  for(let j=0;j<p.length;j+=3) {
    const a=p[j],b=p[j+1],c=p[j+2];
    const x=m[0]*a+m[4]*b+m[8]*c+m[12]-center[0];
    const y=m[1]*a+m[5]*b+m[9]*c+m[13]-center[1];
    const z=m[2]*a+m[6]*b+m[10]*c+m[14]-center[2];
    if(!Number.isFinite(x+y+z))fail(broken);
    xyz[j]=x*u[0]+y*u[1]+z*u[2];xyz[j+1]=x*v[0]+y*v[1]+z*v[2];
    xyz[j+2]=x*normal[0]+y*normal[1]+z*normal[2];
  }
  const weights=new Float64Array(vertices),used=new Uint8Array(vertices);
  let span=0;
  // A face parallel to extrusion contributes zero projected area. Machined
  // shoulders and cross-drilled walls generate concentrated axial events.
  for(let j=0;j<total;j+=3) {
    const a=index?index[j]:j,b=index?index[j+1]:j+1,c=index?index[j+2]:j+2;
    const x=xyz[3*a],y=xyz[3*a+1];
    const z0=xyz[3*a+2],z1=xyz[3*b+2],z2=xyz[3*c+2];
    span+=Math.max(z0,z1,z2)-Math.min(z0,z1,z2);
    const w=Math.abs((xyz[3*b]-x)*(xyz[3*c+1]-y)-(xyz[3*c]-x)*(xyz[3*b+1]-y));
    weights[a]+=w;weights[b]+=w;weights[c]+=w;
    used[a]=used[b]=used[c]=1;
  }
  const levels=new Float64Array(vertices);
  let count=0;
  for(let k=0;k<vertices;k++)if(used[k])levels[count++]=xyz[k*3+2];
  const heights=levels.subarray(0,count).sort();
  const first=heights[0],last=heights.at(-1),length=last-first;
  if(!Number.isFinite(length)||length<clear*100)fail('沿该方向的长度过短，请核对挤压方向和单位。');
  // A very long bar with a narrow slot can have only a few dozen vertices.
  // Do not let sparse tessellation reduce axial resolution for those parts.
  const bins=Math.max(4,Math.min(vertices<48000?2000000:65000,Math.floor(length/clear)));
  const groups=new Map();
  for(let k=0;k<vertices;k++)if(weights[k]){
    const z=xyz[3*k+2],j=Math.round((z-first)/length*bins);
    const event=groups.get(j)||{j,weight:0,location:0};
    event.weight+=weights[k];event.location+=z*weights[k];groups.set(j,event);
  }
  return {normal,u,v,xyz,index,total,diag,origin,clear,first,last,length,heights,groups,bins,
    meanSegments:span/length,volume:measured.volume,degenerate:measured.degenerate};
}

function makeStations(mesh,requested) {
  const {clear,first,last,length,heights,bins,groups,meanSegments,origin}=mesh;
  const reduced=meanSegments*requested>5500000;
  const count=reduced?41:requested;
  const gap=length/count,chosen=[];
  const safe=x=>{
    const k=upper(heights,x);
    return (k===0||x-heights[k-1]>clear)&&(k===heights.length||heights[k]-x>clear);
  };
  function take(z,type,margin=gap*.16) {
    if(z<first+clear||z>last-clear)return;
    // Move off triangulation vertices instead of taking a one-sided reading
    // on a shoulder. Keep the true, slightly adjusted position in reports.
    let position=z;
    if(!safe(position)) {
      search: for(let d=1.35*clear;d<margin;d*=1.7)for(const sign of [1,-1]){
        const x=z+sign*d;
        if(x>first+clear&&x<last-clear&&safe(x)){position=x;break search;}
      }
    }
    const t=position+origin;position=t-origin;
    if(chosen.some(a=>Math.abs(a.z-position)<=Math.max(2*clear,length*1e-8)))return;
    chosen.push({z:position,constant:t===0?0:-t,offset:position-first,type,near:!safe(position)});
  }
  for(let j=0;j<count;j++)take(first+gap*(j+.5),'uniform');
  const positions=[.0001,.0005,.001,.0025,.005,.01].map(p=>p*length);
  for(const n of [.1,.5,1,2,5])if(n<length*.08)positions.push(n);
  for(const delta of positions){
    take(first+delta,'end',delta*.3);take(last-delta,'end',delta*.3);
  }
  const initial=chosen.map(s=>s.z).sort((a,b)=>a-b);
  // Add midpoints between important levels, especially when no regular
  // sample falls between the two sides of a narrow slot. Bound the number
  // of probes by projected influence, not triangle order.
  const events=[{z:first,weight:groups.get(0)?.weight||0}],features=[];
  let peak=0;
  for(const e of groups.values())peak=Math.max(e.weight,peak);
  for(const {j,weight,location} of groups.values())if(j>0&&j<bins&&weight>peak*1e-9){
    events.push({z:location/weight,weight});
  }
  events.sort((a,b)=>a.z-b.z);
  events.push({z:last,weight:groups.get(bins)?.weight||0});
  // A transverse bore creates a short cluster of curved-wall levels. Probe
  // its middle in addition to the gaps between individual mesh chords.
  for(let j=1;j<events.length-1;){
    const a=events[j];
    let end=j,weight=a.weight;
    while(end+1<events.length-1&&events[end+1].z-events[end].z<gap*.6)weight+=events[++end].weight;
    const length=events[end].z-a.z;
    if(end-j>=2&&length>4*clear&&length<4*gap)
      features.push({z:a.z+length/2,w:weight,margin:length*.08});
    j=end+1;
  }
  for(let j=1;j<events.length;j++){
    const a=events[j-1],b=events[j],d=b.z-a.z;
    if(d<=4*clear)continue;
    const start=upper(initial,a.z+d*.15),stop=upper(initial,b.z-d*.15);
    if(start===stop)features.push({z:(a.z+b.z)/2,w:a.weight+b.weight,margin:d*.3});
    // Bracket a strong shoulder on both sides without deliberately placing
    // the section exactly on a coplanar face.
    if(d>gap*.4&&events.length>2) {
      const inset=Math.min(gap*.05,d*.2);
      if(j>1)features.push({z:a.z+inset,w:a.weight*.6,margin:inset*.5});
      if(j<events.length-1)features.push({z:b.z-inset,w:b.weight*.6,margin:inset*.5});
    }
  }
  const limit=reduced?18:88;
  features.sort((a,b)=>b.w-a.w);
  for(const p of features.slice(0,limit))take(p.z,'feature',p.margin);
  chosen.sort((a,b)=>a.z-b.z);
  return {samples:chosen,reduced,capped:features.length>limit};
}

const empty=s=>({...s,area:0,perimeter:0,cx:0,cy:0,minU:Infinity,minV:Infinity,
  maxU:-Infinity,maxV:-Infinity,sx:0,sy:0,compensation:0,segments:0});
function sweep(mesh,at,outline) {
  const {xyz:v,index,total}=mesh,cuts=at.map(s=>s.z);
  let work=0;
  return (start,end)=>{
    for(let k=start;k<Math.min(end,total);k+=3){
      let a=3*(index?index[k]:k),b=3*(index?index[k+1]:k+1),c=3*(index?index[k+2]:k+2);
      let sign=1,tmp;
      if(v[a+2]>v[b+2]){tmp=a;a=b;b=tmp;sign=-sign;}
      if(v[b+2]>v[c+2]){tmp=c;c=b;b=tmp;sign=-sign;}
      if(v[a+2]>v[b+2]){tmp=a;a=b;b=tmp;sign=-sign;}
      const lo=v[a+2],mid=v[b+2],hi=v[c+2];
      if(hi<=lo||lo>=cuts.at(-1)||hi<cuts[0])continue;
      const from=upper(cuts,lo),to=upper(cuts,hi);
      if(from===to)continue;
      if((work+=to-from)>18000000)fail(limited);
      // Half-open crossings on (lo,hi]. Only visit stations that intersect
      // this triangle. Reversing its winding reverses the area contribution.
      const x=v[a],y=v[a+1],dx=v[c]-x,dy=v[c+1]-y;
      for(let j=from;j<to;j++){
        const s=at[j],z=s.z;
        const r=(z-lo)/(hi-lo);
        const qx=x+dx*r,qy=y+dy*r;
        const left=z<=mid,start=left?a:b,stop=left?b:c;
        const f=left?(z-lo)/(mid-lo):(z-mid)/(hi-mid);
        const px=v[start]+(v[stop]-v[start])*f,py=v[start+1]+(v[stop+1]-v[start+1])*f;
        const du=qx-px,dv=qy-py;
        if(!du&&!dv)continue;
        if(outline) {
          const offset=4*s.segments;
          outline[offset]=sign>0?px:qx;outline[offset+1]=sign>0?py:qy;
          outline[offset+2]=sign>0?qx:px;outline[offset+3]=sign>0?qy:py;
        }
        s.segments++;
        const area=sign*(px*qy-py*qx);
        const correction=area-s.compensation,next=s.area+correction;
        s.compensation=next-s.area-correction;s.area=next;
        s.sx+=sign*du;s.sy+=sign*dv;
        s.cx+=(px+qx)*area;s.cy+=(py+qy)*area;
        s.perimeter+=Math.sqrt(du*du+dv*dv);
        s.minU=Math.min(s.minU,px,qx);s.maxU=Math.max(s.maxU,px,qx);
        s.minV=Math.min(s.minV,py,qy);s.maxV=Math.max(s.maxV,py,qy);
      }
    }
  };
}

function summarize(mesh,at) {
  const {clear,diag}=mesh;
  const samples=at.map(s=>{
    const {offset,constant,type,near,segments,perimeter}=s;
    const data={offset,constant,type,near,segments,perimeter};
    if(!segments)return {...data,area:0,width:0,height:0,cx:null,cy:null};
    const area=Math.abs(s.area)*.5,width=s.maxU-s.minU,height=s.maxV-s.minV;
    const cx=s.cx/(3*s.area),cy=s.cy/(3*s.area);
    if(!Number.isFinite(area+perimeter+cx+cy)||area<=0||area>width*height*(1+1e-5)+diag*clear||
      Math.hypot(s.sx,s.sy)>clear*(2+Math.sqrt(segments))||
      cx<s.minU-clear||cx>s.maxU+clear||cy<s.minV-clear||cy>s.maxV+clear)
      return {...data,area:null,width,height,cx:null,cy:null};
    return {...data,area,width,height,cx,cy};
  });
  const uniform=samples.filter(s=>s.type==='uniform'&&s.area!=null);
  const valid=uniform.filter(s=>s.area>0);
  if(!valid.length)fail('未取得有效的截面，请核对原图或另选轴向。');
  const area=median(uniform.map(s=>s.area)),perimeter=median(uniform.map(s=>s.perimeter));
  const x=median(valid.map(s=>s.cx)),y=median(valid.map(s=>s.cy));
  const span=median(valid.map(s=>Math.hypot(s.width,s.height)));
  for(const s of samples)s.shift=s.cx==null?null:Math.hypot(s.cx-x,s.cy-y);
  return {samples,reference:{area,perimeter,span,x,y},invalid:samples.filter(s=>s.area==null).length};
}

export async function scanStations(input,normal,{
  count=81,cancelled=()=>false,progress=()=>{},yieldControl=pause
}={}) {
  if(![41,81,101].includes(count))fail('请选择有效的抽样密度。');
  if(cancelled())return null;
  progress(0,'校验网格闭合与轴向');
  await yieldControl();if(cancelled())return null;
  const mesh=prepare(input,normal);
  progress(.25,'定位端面和截面变化');
  await yieldControl();if(cancelled())return null;
  const {samples,reduced,capped}=makeStations(mesh,count),at=samples.map(empty);
  const step=sweep(mesh,at),block=4096*3;
  let tick=performance.now();
  for(let j=0;j<mesh.total;j+=block){
    step(j,j+block);
    if(performance.now()-tick>8){
      progress(.32+.66*Math.min(1,(j+block)/mesh.total),'按轴向积分交线');
      await yieldControl();if(cancelled())return null;
      tick=performance.now();
    }
  }
  const summary=summarize(mesh,at);
  const {first,last,origin,length,volume,degenerate}=mesh;
  const report={...summary,normal:mesh.normal,start:first+origin,end:last+origin,length,average:volume/length,
    reduced,capped,degenerate};
  progress(1,'完成');
  // Retain only what a requested outline needs. All analysis arrays and the
  // original input copy may be reclaimed before the dialog closes.
  const {xyz,index,total}=mesh;
  return {report,section:k=>{
    const s=at[k];if(!s||s.segments>70000)return null;
    const lines=new Float32Array(4*s.segments),row=empty(s);
    sweep({xyz,index,total},[row],lines)(0,total);
    if(row.segments!==s.segments)return null;
    return lines;
  }};
}

export function stationMass(area,density) {
  const rho=typeof density==='string'?+density:density;
  return Number.isFinite(area)&&area>0&&Number.isFinite(rho)&&rho>0&&rho<=100?
    area*rho/1000:null;
}

export function stationFindings(report,threshold=1) {
  if(!Number.isFinite(threshold)||threshold<.01||threshold>100)fail('请选有效的关注阈值。');
  const {reference:r,samples,length}=report;
  const change=(n,base)=>n!=null&&base>0?(n/base-1)*100:null;
  const bands=[];
  let minimum=-1,maximum=-1,typical=-1,peak=-1,score=Infinity,best=Infinity,worst=-1,flagged=0;
  let regular=0,changed=0;
  const findings=samples.map((sample,j)=>{
    const {area,perimeter,shift}=sample;
    const da=change(area,r.area),dp=area==null?null:change(perimeter,r.perimeter);
    const dc=shift!=null&&r.span>0?shift/r.span*100:null;
    const level=Math.max(Math.abs(da??0),Math.abs(dp??0),dc??0);
    const subject=area==null?'待复核':!area?'交线中断':!r.area?'主截面不明':
      level===Math.abs(da)?(da<0?'截面减小':'截面增大'):
      level===Math.abs(dp)?(dp<0?'周长减小':'周长增大'):'形心偏移';
    const alert=!(area>0&&r.area>0)||level>=threshold-1e-10;
    if(sample.type==='uniform'){regular++;if(alert)changed++;}
    if(area!=null) {
      if(minimum<0||area<samples[minimum].area)minimum=j;
      if(maximum<0||area>samples[maximum].area)maximum=j;
      if(sample.type==='uniform'&&area>0){
        const difference=Math.abs(da??0);
        const d=level+Math.abs(sample.offset/length-.5)*1e-7;
        if(difference<best-1e-8||Math.abs(difference-best)<1e-8&&d<score){
          best=difference;score=d;typical=j;
        }
      }
      if(alert&&level>worst){peak=j;worst=level;}
    }
    if(alert) {
      flagged++;
      const prior=bands.at(-1);
      if(prior&&prior.last===j-1) {
        prior.last=j;
        if(level>prior.level){prior.level=level;prior.peak=j;prior.subject=subject;}
      } else bands.push({first:j,last:j,peak:j,level,subject});
    }
    return {da,dp,dc,level,subject,alert};
  });
  return {bands,findings,flagged,minimum,maximum,typical,regular,changed,
    peak:peak>=0?peak:bands[0]?.peak??typical};
}
