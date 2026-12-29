// Copy only referenced geometry views. A cached STEP can pack many unrelated
// meshes in one ArrayBuffer. Never detach model memory or send part metadata.
const TOTAL=1000,MAX_PARTS=6000,MAX_TRIANGLES=2400000,MAX_BYTES=96*1024*1024;
const abort=()=>new DOMException('已取消干涉抽查','AbortError');
function check(signal){if(signal?.aborted)throw abort()}
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));

async function prepare(parts,progress,signal){
  const geometries=[],instances=[],seen=new Map(),unique=new Set(),transfers=[];
  let triangles=0,bytes=0,budgetExcluded=0,stamp=performance.now();
  function copy(g){
    const attr=g.attributes?.position,index=g.index;
    if(!attr||attr.itemSize!==undefined&&attr.itemSize!==3)return null;
    const n=attr.count??attr.array?.length/3,count=index?(index.count??index.array?.length):n;
    if(!Number.isInteger(n)||!Number.isInteger(count)||n<4||count<12||count%3)return null;
    const single=attr.array instanceof Float32Array&&!attr.isInterleavedBufferAttribute&&!attr.normalized;
    const size=n*3*(single?4:8)+(index?count*4:0);
    if(count>3*800000||n>1800000||triangles+count/3>MAX_TRIANGLES||bytes+size>MAX_BYTES)return -1;
    let p;
    if(attr.isInterleavedBufferAttribute||attr.normalized||attr.isFloat16BufferAttribute){
      p=new Float64Array(n*3);
      for(let i=0;i<n;i++){
        p[3*i]=attr.getX(i);p[3*i+1]=attr.getY(i);p[3*i+2]=attr.getZ(i);
      }
    }else{
      if(attr.array?.length!==n*3)return null;
      p=single?new Float32Array(attr.array):new Float64Array(attr.array);
    }
    let i=null;
    if(index){
      if(index.array?.length!==count||index.itemSize!==undefined&&index.itemSize!==1)return null;
      const src=index.array;
      if(!(src instanceof Uint32Array||src instanceof Uint16Array||src instanceof Uint8Array)){
        for(const k of src)if(!Number.isInteger(k)||k<0||k>=n)return null;
      }
      i=new Uint32Array(src);
    }
    const slot=geometries.length;
    geometries.push({p,i});transfers.push(p.buffer);if(i)transfers.push(i.buffer);
    triangles+=count/3;bytes+=size;
    return slot;
  }
  for(let id=0;id<parts.length;id++){
    check(signal);
    if(performance.now()-stamp>10){
      progress(Math.floor(80*id/parts.length));await pause();check(signal);stamp=performance.now();
    }
    const part=parts[id],g=part?.mesh?.geometry,cad=part?.cad;
    if(!g||unique.has(part)||cad&&(cad.kind!=='solid'||cad.missing!=null&&cad.missing!==0||cad.faces===0))continue;
    unique.add(part);
    const m=part.matrix?.elements??part.matrix;
    if(m?.length!==16||!Array.from(m).every(Number.isFinite)||m[3]||m[7]||m[11]||m[15]!==1)continue;
    if(instances.length>=MAX_PARTS){budgetExcluded++;continue;}
    if(!seen.has(g)){
      try{seen.set(g,copy(g));}catch{seen.set(g,null);}
    }
    const geom=seen.get(g);
    if(geom===-1){budgetExcluded++;continue;}
    if(geom!==null)instances.push({id,geom,m:Array.from(m)});
  }
  progress(80);check(signal);
  return {data:{geometries,instances,count:parts.length,budgetExcluded},transfers};
}

async function dispatch(data,transfers,progress,signal){
  check(signal);
  if(typeof Worker==='undefined'){
    const {sampleInterferences}=await import('./interference-geometry.js');
    return sampleInterferences(data,progress,signal);
  }
  return new Promise((resolve,reject)=>{
    let worker,finished=false,timer;
    function finish(value,error){
      if(finished)return;
      finished=true;clearTimeout(timer);signal?.removeEventListener('abort',onAbort);
      worker?.terminate();
      if(error)reject(error);else resolve(value);
    }
    const onAbort=()=>finish(null,abort());
    const fail=e=>{e?.preventDefault?.();finish(null,Error('无法完成网格干涉抽查，请缩小选取范围重试。'));};
    try{
      worker=new Worker(new URL('./interference-worker.js',import.meta.url),{type:'module'});
      signal?.addEventListener('abort',onAbort,{once:true});
      timer=setTimeout(fail,60000);
      worker.onerror=worker.onmessageerror=fail;
      worker.onmessage=({data})=>{
        if(finished)return;
        try{
          if(data?.type==='progress')progress(data.done);
          else if(data?.type==='result')finish(data.result);
          else fail();
        }catch(e){finish(null,e)}
      };
      worker.postMessage(data,transfers);
    }catch(e){finish(null,e)}
  });
}

// Progress spans copying, topology checks, broad phase and sampling. AABB
// disjoint and contact-only pairs are not counted as sampled or skipped.
export async function scan(parts,{progress=()=>{},signal,chord=0}={}){
  if(!Array.isArray(parts))throw TypeError('需要零件列表');
  const source=parts.slice();
  let previous=-1;
  const update=value=>{
    check(signal);
    const done=Math.min(TOTAL,Math.floor(value));
    if(done>previous){previous=done;progress(done,TOTAL);}
    check(signal);
  };
  update(0);
  const {data,transfers}=await prepare(source,update,signal);
  data.chord=Number.isFinite(chord)&&chord>0?chord:0;
  const result=await dispatch(data,transfers,update,signal);
  update(TOTAL);
  return {...result,pairs:result.pairs.map(({a,b,...hit})=>({...hit,a:source[a],b:source[b]}))};
}

// Extended scan sends only candidate pairs. Bytes copied for one batch are
// released before the next batch. Across the whole scan we retain no geometry.
export async function targeted(parts,targets,{signal,progress=()=>{},density=17,chord=0}={}){
  check(signal);
  const {data,transfers}=await prepare(parts,progress,signal);
  data.chord=Number.isFinite(chord)&&chord>0?chord:0;
  data.targets=targets;
  data.density=density;
  return dispatch(data,transfers,progress,signal);
}

// Second pass evaluates only pairs already flagged by the occupancy sampler.
export async function surfaceBatch(parts,targets,{signal,progress=()=>{}}={}){
  check(signal);
  const {data,transfers}=await prepare(parts,progress,signal);
  data.surfaceTargets=targets;
  return dispatch(data,transfers,progress,signal);
}
