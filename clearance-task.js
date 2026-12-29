import {checkClearanceSize,computeClearance} from './clearance-geometry.js';

const invalid='请检查两个零件的原装配位置及静态网格。';
const abort=()=>new DOMException('已取消距离测量','AbortError');
const check=signal=>{if(signal?.aborted)throw abort();};
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
const fail=message=>{throw Error(message);};
function geometryInfo(part) {
  const mesh=part?.mesh,g=mesh?.geometry,attr=g?.attributes?.position,index=g?.index;
  const matrix=part?.matrix?.elements??part?.matrix;
  if(!g||mesh.isInstancedMesh||mesh.isSkinnedMesh||g.morphAttributes?.position?.length||
     attr?.itemSize!==3||!Number.isInteger(attr.count)||attr.count<3||matrix?.length!==16||
     index&&(!Number.isInteger(index.count)||index.itemSize!==1||index.normalized||index.isInterleavedBufferAttribute))
    fail(invalid);
  const total=index?.count??attr.count,first=g.drawRange?.start??0,limit=g.drawRange?.count??Infinity;
  const count=Math.min(limit,total-first);
  if(!Number.isInteger(first)||first<0||first%3||!Number.isInteger(count)||count<3||count%3)fail(invalid);
  const vertices=index?attr.count:count;
  if(vertices>2000000||count>3600000)
    fail('单件网格过大，请降低导入精度再试。');
  return {attr,index,first,count,vertices,m:Array.from(matrix),partial:first!==0||count!==total};
}
export function clearanceInfo(part){
  const {count,partial}=geometryInfo(part);
  return {triangles:count/3,partial};
}
// Only the selected view of an import buffer may be transferred. Model and
// occurrence metadata never leave the main thread. Original matrices are
// mandatory, since mesh.matrixWorld may currently include an exploded pose.
function inputFor(info) {
  const {attr,index,first,count,vertices,m}=info;
  const start=index?0:first;
  let p;
  if(attr.isInterleavedBufferAttribute||attr.normalized||attr.isFloat16BufferAttribute){
    if(vertices>400000)fail('交错或压缩顶点较多，请降低导入精度。');
    p=new Float64Array(vertices*3);
    for(let j=0;j<vertices;j++){
      p[j*3]=attr.getX(start+j);p[j*3+1]=attr.getY(start+j);p[j*3+2]=attr.getZ(start+j);
    }
  }else{
    if(!ArrayBuffer.isView(attr.array)||attr.array.length!==attr.count*3)fail(invalid);
    p=attr.array.subarray(start*3,(start+vertices)*3);
  }
  if(index&&(!ArrayBuffer.isView(index.array)||index.array.length!==index.count))fail(invalid);
  if(typeof p[0]!=='number'||index&&typeof index.array[0]!=='number')fail(invalid);
  return {p,i:index?index.array.subarray(first,first+count):null,m};
}
function own(view) {
  // Construct a fresh typed array even for shared buffers and subclasses
  // whose .slice() might return another view of the source allocation.
  if(view instanceof Float32Array)return new Float32Array(view);
  if(view instanceof Uint32Array)return new Uint32Array(view);
  if(view instanceof Uint16Array)return new Uint16Array(view);
  if(view instanceof Uint8Array)return new Uint8Array(view);
  return new Float64Array(view);
}
function runWorker(left,right,options,signal,progress){
  return new Promise((resolve,reject)=>{
    let worker,timer,ended=false;
    function finish(value,error){
      if(ended)return;
      ended=true;clearTimeout(timer);signal?.removeEventListener('abort',onAbort);
      worker?.terminate();
      if(error)reject(error);else resolve(value);
    }
    function onAbort(){finish(null,abort());}
    function fallback(e){e?.preventDefault?.();finish(null);}
    try{
      worker=new Worker(new URL('./clearance-worker.js',import.meta.url),{type:'module'});
      worker.onerror=worker.onmessageerror=fallback;
      worker.onmessage=({data})=>{
        if(ended)return;
        try{
          if(data.type==='progress')progress(data.state);
          else if(data.type==='result')finish(data.result);
          else finish(null,Error(data.message||'未能完成网格距离测量。'));
        }catch(e){finish(null,e);}
      };
      signal?.addEventListener('abort',onAbort,{once:true});
      timer=setTimeout(()=>finish(null,Error('后台计算超时，已停止。请简化零件后重试。')),options.timeLimitMs+4500);
      const transfer=[];
      const copy=({p,i,m})=>{
        const pos=own(p),ids=i?own(i):null;
        transfer.push(pos.buffer);if(ids)transfer.push(ids.buffer);
        return {p:pos,i:ids,m};
      };
      worker.postMessage({left:copy(left),right:copy(right),options},transfer);
    }catch{fallback();}
  });
}

export async function measureClearance(a,b,{signal,progress=()=>{},extended=false}={}) {
  check(signal);
  if(!a||!b||a===b||a.id!=null&&a.id===b.id)fail('请选择两个不同的零件实例。');
  const lowMemory=(globalThis.navigator?.deviceMemory||8)<=4;
  const left=geometryInfo(a),right=geometryInfo(b);
  const descriptor=({vertices,count,index,m})=>({p:{length:vertices*3},i:index?{length:count,byteLength:count*4}:null,m});
  checkClearanceSize([descriptor(left),descriptor(right)],lowMemory);
  const one=inputFor(left);
  await pause();check(signal);
  const two=inputFor(right);
  const {triangles,vertices}=checkClearanceSize([one,two],lowMemory);
  const options=extended?{timeLimitMs:30000,maxPairs:36000000,maxVisits:60000000,lowMemory}:
    {timeLimitMs:10000,maxPairs:12000000,maxVisits:20000000,lowMemory};
  if(typeof Worker==='function'){
    const result=await runWorker(one,two,options,signal,progress);
    check(signal);if(result)return result;
  }
  if(triangles>18000||vertices>54000)
    fail('浏览器未能启动本地后台计算。请检查前端依赖后重启服务或用较小的两件重试。');
  await pause();check(signal);
  // A worker-less browser only gets a short, strictly bounded fallback.
  const result=computeClearance(one,two,{timeLimitMs:95,maxPairs:35000,maxVisits:100000,
    progress,cancelled:()=>!!signal?.aborted});
  return {...result,fallback:true};
}
