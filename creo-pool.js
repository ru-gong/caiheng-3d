// Bounded, operation-scoped workers. They receive only user-picked Files
// and the local decoder options, with no path strings or network requests.
// The caller bounds the number of in-flight jobs. Unsupported module workers
// fall back to the identical decoder on the main thread.
import {readCreoJob} from './creo-reader.js';

export function createCreoPool(count,signal){
  if(count<36 || typeof Worker!=='function')return null;
  signal?.throwIfAborted();
  const cpu=globalThis.navigator?.hardwareConcurrency||2;
  const mem=globalThis.navigator?.deviceMemory||4;
  const width=cpu>=4 && mem>=4?2:1;
  const jobs=new Map(),workers=[];
  let next=0,active=true;
  function abort(){close(signal.reason||new DOMException('已取消','AbortError'))}
  function close(error){
    if(!active)return;
    active=false;signal?.removeEventListener('abort',abort);
    for(const worker of workers)worker.terminate();
    for(const task of jobs.values()){
      clearTimeout(task.timer);
      if(error)task.reject(error);else task.resolve(undefined);
    }
    jobs.clear();
  }
  function finish(event){
    const response=event.data,task=jobs.get(response?.id);
    if(!task)return;
    if(response.fallback){close();return}
    jobs.delete(response.id);clearTimeout(task.timer);
    task.owner.inFlight--;
    if(response.error)task.reject(Error(response.error));
    else task.resolve(response.value);
  }
  function retry(event){
    event?.preventDefault?.();
    close();
  }
  function start(i){
    const w=new Worker(new URL('./creo-worker.js',import.meta.url),{type:'module',name:'Creo local '+(i+1)});
    w.inFlight=0;
    w.onmessage=finish;w.onerror=retry;w.onmessageerror=retry;
    return w;
  }
  function timeout(owner,id){
    if(!active || !jobs.has(id))return;
    const i=workers.indexOf(owner);
    if(i<0)return;
    // Do not repeat an expensive timeout in the UI thread. A worker
    // may have several reads in flight; retry only the other jobs.
    owner.onmessage=owner.onerror=owner.onmessageerror=null;
    owner.terminate();
    const task=jobs.get(id);
    jobs.delete(id);task.reject(Error('原件后台读取超时，请单独核对。'));
    try{workers[i]=start(i)}catch{close();return}
    for(const [key,pending] of jobs){
      if(pending.owner!==owner)continue;
      clearTimeout(pending.timer);jobs.delete(key);
      pending.resolve(run(pending.job));
    }
  }
  try{
    for(let i=0;i<width;i++)workers.push(start(i));
  }catch{close();return null}
  signal?.addEventListener('abort',abort,{once:true});
  async function run(job){
    signal?.throwIfAborted();
    if(active){
      const result=await new Promise((resolve,reject)=>{
        const id=++next;
        const owner=workers.reduce((a,b)=>a.inFlight<=b.inFlight?a:b);
        owner.inFlight++;
        const timer=setTimeout(()=>timeout(owner,id),45000);
        jobs.set(id,{owner,timer,resolve,reject,job});
        try{owner.postMessage({id,job:{...job,name:job.file.name}})}
        catch{close()}
      });
      signal?.throwIfAborted();
      if(result!==undefined)return result;
    }
    return await readCreoJob(job,signal);
  }
  return {run,close,width};
}

