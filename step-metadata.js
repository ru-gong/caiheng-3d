import {hashFile} from './step-cache.js';
import {inventoryStep} from './step-summary.js';

// Keep the bytes of one immutable File snapshot associated with this job.
// No step source is retained in a cache or transferred back to the UI.
export async function describeFile(file,signal){
  signal?.throwIfAborted();
  const bytes=await file.arrayBuffer();
  signal?.throwIfAborted();
  const fingerprint=hashFile(bytes).catch(()=>null);
  const inventory=inventoryStep(new Uint8Array(bytes));
  const hash=await fingerprint;
  signal?.throwIfAborted();
  return {inventory,hash};
}

export function backgroundMetadata(file,signal){
  signal?.throwIfAborted();
  if(typeof Worker!=='function'||file.size<1_500_000)return describeFile(file,signal);
  return new Promise((resolve,reject)=>{
    let worker,finished=false;
    const cleanup=()=>{
      finished=true;worker?.terminate();
      signal?.removeEventListener('abort',abort);
    };
    function abort(){if(finished)return;cleanup();reject(signal.reason)}
    const fallback=event=>{
      event?.preventDefault?.();
      if(finished)return;
      cleanup();describeFile(file,signal).then(resolve,reject);
    };
    try{
      worker=new Worker(new URL('./step-metadata-worker.js',import.meta.url),{type:'module'});
      worker.onerror=worker.onmessageerror=fallback;
      worker.onmessage=({data})=>{
        if(finished)return;
        if(!data?.inventory){fallback();return}
        cleanup();resolve(data);
      };
      signal?.addEventListener('abort',abort,{once:true});
      worker.postMessage(file);
    }catch{fallback()}
  });
}
