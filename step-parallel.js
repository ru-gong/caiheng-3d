import {looksLikeFlatStep} from './step-parallel-split.js';
import {buffersOf} from './step-parallel-merge.js';

export function stepWorkerCount({detail=false,maxWorkers=4,lowMemory=false}={},hardware=globalThis.navigator) {
  if(lowMemory||!Number.isFinite(maxWorkers)||maxWorkers<2)return 0;
  const cores=Number(hardware?.hardwareConcurrency)||0,gb=Number(hardware?.deviceMemory)||0;
  if(!Number.isFinite(cores)||cores<6||(gb&&gb<=4))return 0;
  // One planner plus at most four readers by default. Missing deviceMemory
  // is common in Safari. High detail and explicit concurrency above four
  // require positive memory evidence, not merely a high CPU count.
  const enough=Number.isFinite(gb)&&gb>=8;
  const cap=cores>=12&&enough?7:cores>=8?4:3;
  if(detail&&(cores<8||!enough))return 0;
  return Math.min(cap,Math.floor(maxWorkers));
}

// Successful results use the serial readStep contract. All unsupported,
// inconsistent and unavailable cases resolve to null, with the exact same
// input ArrayBuffer still available to the caller's ordinary STEP reader.
// Cancellation is propagated rather than starting a second, unwanted import.
export async function tryParallelStep(buffer,options={}) {
  const {signal,detail=false,onProgress=()=>{},timeoutMs=6*60*1000}=options;
  const abortError=()=>new DOMException('已取消导入','AbortError');
  if(signal?.aborted)throw abortError();
  const workers=stepWorkerCount(options);
  if(workers<2||typeof Worker==='undefined'||!looksLikeFlatStep(buffer))return null;
  return new Promise((resolve,reject)=>{
    let planner=null,settled=false,timer;
    const slots=new Map();
    const abort=()=>finish(null,abortError());
    function finish(result,error){
      if(settled)return;
      settled=true;
      clearTimeout(timer);signal?.removeEventListener('abort',abort);
      planner?.terminate();
      for(const worker of slots.values())worker.terminate();
      slots.clear();
      if(error)reject(error);else resolve(result);
    }
    const fallback=()=>finish(null);
    const problem=e=>{e.preventDefault?.();fallback();};
    function dispatch(data){
      const {id,buffer}=data;
      if(!Number.isInteger(id)||id<0||id>=7||!(buffer instanceof ArrayBuffer))return fallback();
      let reader=slots.get(id);
      if(!reader) {
        if(slots.size>=workers)return fallback();
        reader=new Worker(new URL('./step-parallel-reader.js',import.meta.url));
        slots.set(id,reader);
        reader.onerror=problem;reader.onmessageerror=problem;
        reader.onmessage=({data})=>{
          if(settled)return;
          try{
            if(data?.type!=='chunk')return fallback();
            planner.postMessage({type:'chunk',id,result:data.result},buffersOf(data.result));
          }catch{fallback();}
        };
      }
      reader.postMessage(data,[buffer]);
    }
    try {
      signal?.addEventListener('abort',abort,{once:true});
      timer=setTimeout(fallback,timeoutMs);
      planner=new Worker(new URL('./step-parallel-planner.js',import.meta.url),{type:'module'});
      planner.onerror=problem;planner.onmessageerror=problem;
      planner.onmessage=({data})=>{
        if(settled)return;
        try{
          if(data.type==='run')dispatch(data);
          else if(data.type==='release'){
            slots.get(data.id)?.terminate();slots.delete(data.id);
          }else if(data.type==='progress')onProgress(data.message);
          else if(data.type==='result'&&!slots.size&&data.skipped===0&&data.meshes?.length>0&&
            data.meshes.length===data.originalCount&&data.parallel?.groups===(detail?(workers>=5?7:6):workers))finish(data);
          else fallback();
        }catch{fallback();}
      };
      onProgress('正在检查 STEP 的分组与边界…');
      // Structured clone intentionally preserves the caller's only copy.
      if(!settled)planner.postMessage({type:'start',buffer,workers,detail});
    }catch{fallback();}
  });
}
