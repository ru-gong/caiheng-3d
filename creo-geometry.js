// Independent reader for public Creo View OL records, including the DIV-OL07BL
// curve subset found in embedded CGFPersistTable. Format reference & limits
// are in creo-guide.html. OL lengths are metres regardless of model units.
const MiB=1024*1024, MAX_SIZE=48*MiB,MAX_EXPANDED=72*MiB;
const TAU=Math.PI*2;
const invalid=()=>{throw Error('内嵌显示数据不完整或此版本暂不支持。')};
const tooBig=()=>{throw Error('该图超出当前预览容量，请改选较小的子装配或零件。')};
const viewOf=a=>new DataView(a.buffer,a.byteOffset,a.byteLength);
const LE=true;
export async function inflateBytes(data,bytes,signal,format='gzip') {
  if(!globalThis.DecompressionStream)throw Error('浏览器无法离线解压，请改用新版浏览器。');
  if(!Number.isSafeInteger(bytes) || bytes<1 || bytes>MAX_EXPANDED)tooBig();
  signal?.throwIfAborted();
  const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  let used=0;
  const out=new Uint8Array(bytes);
  try{
    for(;;){
      signal?.throwIfAborted();
      const {done,value}=await reader.read();
      if(done)break;
      used+=value.length;
      if(used>bytes)invalid();
      out.set(value,used-value.length);
    }
    if(used!==bytes)invalid();
    return out;
  }catch(e){
    await reader.cancel().catch(()=>{});
    signal?.throwIfAborted();
    invalid();
  }
}
export function olDirectory(bytes){
  if(bytes.length>MAX_SIZE)tooBig();
  if(bytes.length<38 || !/^DIV-OL0[789]BL$/.test(String.fromCharCode(...bytes.subarray(0,10))))invalid();
  const v=viewOf(bytes),entryCount=v.getUint32(18,LE);
  if(v.getUint32(10,LE)!==1 || entryCount>16 || entryCount<2 ||
     v.getUint32(14,LE)!==entryCount*8+4 || bytes.length<22+entryCount*8)invalid();
  const streams=new Map();
  let previous=-1,expanded=0;
  for(let i=0;i<entryCount;i++){
    const at=22+i*8,tag=v.getUint32(at,LE),start=v.getUint32(at+4,LE);
    if(i===entryCount-1){
      if(tag!==0xffffff || start!==bytes.length)invalid();
      break;
    }
    const id=tag-0x1000000,end=v.getUint32(at+12,LE);
    if(id<=previous || id>255 || start<22+entryCount*8 || end>bytes.length || end-start<18 ||
      bytes[start]!==31 || bytes[start+1]!==139 || bytes[start+2]!==8)invalid();
    previous=id;
    const size=v.getUint32(end-4,LE);
    expanded+=size;
    if(expanded>MAX_EXPANDED || size<12)tooBig();
    streams.set(id,{start,end,size});
  }
  if(!streams.has(0))invalid();
  return streams;
}
async function readStream(bytes,id,streams,signal,visit) {
  const {start,end,size}=streams.get(id);
  const raw=await inflateBytes(bytes.subarray(start,end),size,signal);
  const v=viewOf(raw);
  if(v.getUint32(0,LE)!==0x1000002 || v.getUint32(4,LE)!==4 || v.getUint32(8,LE)!==id)invalid();
  let records=0,last=performance.now();
  for(let i=12;i<raw.length;){
    if(i+8>raw.length || ++records>1500000)invalid();
    const tag=v.getUint32(i,LE),n=v.getUint32(i+4,LE);
    i+=8;if(i+n>raw.length || (!tag && n))invalid();
    visit(tag,new DataView(raw.buffer,raw.byteOffset+i,n));
    i+=n;
    if(!(records%1024) && performance.now()-last>14){
      await new Promise(resolve=>setTimeout(resolve,0));
      signal?.throwIfAborted();last=performance.now();
    }
  }
}
class BufferList {
  constructor(Type,max){this.data=new Type(256);this.n=0;this.max=max}
  grow(n){
    if(this.n+n>this.max)tooBig();
    if(this.n+n>this.data.length){
      const bigger=new this.data.constructor(Math.min(this.max,Math.max(this.data.length*2,this.n+n)));
      bigger.set(this.data);this.data=bigger;
    }
  }
  add(...values){this.grow(values.length);this.data.set(values,this.n);this.n+=values.length}
  finish(){return this.data.slice(0,this.n)}
}
const valid=x=>Number.isFinite(x) && Math.abs(x)<1e8;
function checkPoint(pt){if(!pt.every(valid))invalid();return pt}
function addSegment(lines,a,b){
  if(a[0]===b[0] && a[1]===b[1] && a[2]===b[2])return;
  lines.add(a[0],a[1],a[2],b[0],b[1],b[2]);
}
function builder(maxSegments,coarse,conics){
  const lines=new BufferList(Float32Array,maxSegments*6);
  const ranges=new BufferList(Uint32Array,600001);
  const kinds=new BufferList(Uint8Array,600000);
  const circles=new BufferList(Float32Array,600000*4);
  const faces=new BufferList(Float32Array,9*650000);
  let skipped=0;
  ranges.add(0);
  function edge(type,center,radius){
    const seg=lines.n/6;
    if(seg===ranges.data[ranges.n-1])return;
    ranges.add(seg);kinds.add(type);
    if(radius)circles.add(center[0],center[1],center[2],radius);
    else circles.add(0,0,0,0);
  }
  function finish(){
    return {positions:lines.finish(),ranges:ranges.finish(),kinds:kinds.finish(),circles:circles.finish(),
      faces:faces.finish(),skipped,segments:lines.n/6,triangles:faces.n/9,edges:kinds.n,coarse};
  }
  return {lines,faces,edge,finish,coarse,conics,skip(){skipped++}};
}
// Geometry is retained as tight typed arrays. A picked line segment resolves
// to the original edge, so a circle is measured from its basis, not its chords.
export function edgeAt(g,segment){
  if(!Number.isSafeInteger(segment) || segment<0 || segment>=g.segments)return null;
  let lo=0,hi=g.edges;
  while(lo+1<hi){
    const mid=(hi+lo)>>>1;
    if(g.ranges[mid]>segment)hi=mid;else lo=mid;
  }
  const from=g.ranges[lo],to=g.ranges[lo+1],kind=g.kinds[lo];
  const start=g.positions.subarray(from*6,from*6+3),end=g.positions.subarray(to*6-3,to*6);
  const radius=g.circles[lo*4+3],center=radius?g.circles.subarray(lo*4,lo*4+3):null;
  return {index:lo,from,to,kind,start,end,center,radius};
}

function conic(build,type,c,x,y,t0,t1){
  const a=Math.hypot(...x),b=Math.hypot(...y);
  const dot=x[0]*y[0]+x[1]*y[1]+x[2]*y[2];
  if(!(a>0 && b>0 && Math.abs(dot)<a*b*.00015) ||
     (type===1 && Math.abs(a-b)>Math.max(a,b)*.00015) ||
     !(Math.abs(t1-t0)<=TAU+.0001 && Math.abs(t0)<1e7))invalid();
  const point=t=>checkPoint(c.map((v,i)=>v+x[i]*Math.cos(t)+y[i]*Math.sin(t)));
  const r=Math.max(a,b),maxStep=build.coarse?Math.PI/9:Math.PI/22;
  const step=2*Math.acos(Math.max(-1,1-(build.coarse?.06:.006)/r));
  const n=Math.min(build.coarse?80:360,Math.max(2,Math.ceil(Math.abs(t1-t0)/Math.min(maxStep,step))));
  // Keep the source basis only for a pending local curve comparison.
  // The caller discards this temporary map before posting any result.
  if(build.conics && build.conics.size<2048)build.conics.set(build.lines.n/6,{c,x,y,t0,t1,n});
  build.trace?.arc(c,x,y,t0,t1,type);
  let prev=point(t0);
  for(let j=1;j<=n;j++){
    const next=point(t0+(t1-t0)*j/n);
    addSegment(build.lines,prev,next);prev=next;
  }
  build.edge(type,c,type===1?(a+b)/2:0);
}
function spline(build,knots,order,poles){
  const degree=order-1,n=poles.length;
  let samples=0;
  const evalAt=(j,t)=>{
    const d=poles.slice(j-degree,j+1).map(p=>p.slice());
    for(let r=1;r<=degree;r++)for(let k=degree;k>=r;k--){
      const i=j-degree+k,width=knots[i+order-r]-knots[i];
      if(!(width>0))invalid();
      const f=(t-knots[i])/width;
      for(let m=0;m<4;m++)d[k][m]=d[k-1][m]*(1-f)+d[k][m]*f;
    }
    const p=d[degree];
    if(!(p[3]>0))invalid();
    return checkPoint([p[0]/p[3],p[1]/p[3],p[2]/p[3]]);
  };
  for(let j=degree;j<n;j++){
    const start=knots[j],end=knots[j+1];
    if(end===start)continue;
    const steps=degree===1?1:build.coarse?5:16;
    if((samples+=steps)>120000)tooBig();
    let prev=evalAt(j,start);
    for(let i=1;i<=steps;i++){
      const pt=evalAt(j,start+(end-start)*i/steps);
      addSegment(build.lines,prev,pt);prev=pt;
    }
  }
  build.edge(6);
}
function curve(build,v,width){
  if(v.byteLength<3 || v.getUint8(v.byteLength-1)!==0)invalid();
  const type=v.getUint8(0),flags=v.getUint8(1);
  let p=2;
  const uint=()=>{if(p+4>=v.byteLength)invalid();p+=4;return v.getUint32(p-4,LE)};
  const scalar=()=>{
    if(p+width>=v.byteLength)invalid();
    const x=width===4?v.getFloat32(p,LE):v.getFloat64(p,LE);
    p+=width;
    if(!Number.isFinite(x))invalid();
    return x;
  };
  const point=()=>checkPoint([scalar()*1000,scalar()*1000,scalar()*1000]);
  if(flags&~10){build.skip();return}
  if(type===1 || type===4){
    const c=point(),x=point(),y=point();
    const t0=flags&8?scalar():0,t1=flags&8?scalar():TAU;
    conic(build,type,c,x,y,t0,t1);
  }else if(type===5){
    const a=point(),d=point();
    addSegment(build.lines,a,checkPoint(a.map((v,i)=>v+d[i])));build.edge(5);
  }else if(type===7){
    const count=uint();
    if(count<2 || count>500000 || p+count*3*width+1!==v.byteLength)invalid();
    let prev=point();
    for(let i=1;i<count;i++){
      const pt=point();addSegment(build.lines,prev,pt);prev=pt;
    }
    build.edge(7);
  }else if(type===6){
    const rational=v.getUint8(p++),order=uint(),n=uint();
    if(rational>1 || order<2 || order>12 || n<order*2 || n>50000)invalid();
    const knots=Array.from({length:n},scalar);
    if(knots.some((x,i)=>i&&x<knots[i-1]) || knots[n-order]<=knots[order-1])invalid();
    const num=uint();
    if(num!==n-order || p+num*4*width+1!==v.byteLength)invalid();
    const poles=Array.from({length:num},()=>{
      const pt=point(),w=scalar();
      if(!(w>0) || (!rational && w!==1))invalid();
      return [...pt,w];
    });
    spline(build,knots,order,poles);
  }else if(type===2){
    // Composites reference other records that are already drawn separately.
    const n=uint();p+=4*n;
  }else if(type===3)point();
  else {build.skip();return}
  if(p+1!==v.byteLength)invalid();
}

function primitives(build,allowFaces=true,allowLines=true){
  let points=null,group=0;
  return (tag,v)=>{
    const len=v.byteLength;
    if(tag===0x100000d || tag===0x1000012){
      group=tag===0x100000d?1:2;points=null;
      if(group===2 && len!==12 || group===1 && (len<13 || len!==13+4*v.getUint32(9,LE)))invalid();
    }else if(tag===0x1000016){
      if(!group || len<5)invalid();
      const layout=v.getUint8(0),n=v.getUint32(1,LE),stride=({0:12,1:24,5:32})[layout];
      if(!stride || len!==5+n*stride || n>1500000)invalid();
      points=new Float32Array(n*3);
      for(let i=0;i<n;i++)for(let j=0;j<3;j++){
        const x=v.getFloat32(5+i*stride+4*j,LE)*1000;
        if(!valid(x))invalid();
        points[i*3+j]=x;
      }
    }else if(tag>=25 && tag<=29){
      if(!points || len%4)invalid();
      const n=len/4;
      const at=i=>{
        const index=v.getUint32(i*4,LE)*3;
        if(index>=points.length)invalid();
        return points.subarray(index,index+3);
      };
      if(tag<=27){
        if(group!==1 || n<3 || (tag===27 && n%3))invalid();
        if(!allowFaces)return;
        for(let i=0;i<n-2;i+=tag===27?3:1){
          const a=tag===25?0:tag===26 && i%2?i+1:i,b=tag===26 && i%2?i:i+1;
          build.faces.add(...at(a),...at(b),...at(i+2));
        }
      }else{
        if(group!==2 || n<2 || (tag===29 && n%2))invalid();
        if(!allowLines)return;
        for(let i=0;i<n-1;i+=tag===29?2:1){
          addSegment(build.lines,at(i),at(i+1));
          if(tag===29)build.edge(5);
        }
        if(tag===28)build.edge(7);
      }
    }else if(!tag){points=null;group=0}
  };
}
export async function readOL(bytes,{signal,coarse=false,maxSegments=1000000,conics=null,trace=null}={}){
  const streams=olDirectory(bytes),build=builder(Math.max(1,Math.min(1600000,maxSegments)),coarse,conics);
  build.trace=trace;
  const exact=streams.has(3) && streams.has(4)?0:streams.has(4)?4:streams.has(3)?3:0;
  if(exact)await readStream(bytes,exact,streams,signal,(tag,v)=>{
    if(tag===20)curve(build,v,exact===4?8:4);
  });
  if(streams.has(1))await readStream(bytes,1,streams,signal,primitives(build,true,!build.lines.n));
  if(!build.lines.n && streams.has(2))await readStream(bytes,2,streams,signal,primitives(build,false,true));
  return build.finish();
}

