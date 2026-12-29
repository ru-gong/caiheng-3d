import test from 'node:test';
import assert from 'node:assert/strict';
import {tryParallelStep} from '../step-parallel.js';
import {MIN_BYTES} from '../step-parallel-split.js';

const bytes=new Uint8Array(MIN_BYTES);
bytes.set(new TextEncoder().encode("ISO-10303-21;\nHEADER;\nFILE_NAME('','','','','ST-DEVELOPER v19.2','Rhino 8.30','');\nFILE_SCHEMA (('CONFIG_CONTROL_DESIGN'));\nENDSEC;\nDATA;"));
const input=bytes.buffer;
test('Planner abort, bad worker, missing worker support and timeouts leave input untouched',async()=>{
  const old=['navigator','Worker'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
  try{
    Object.defineProperty(globalThis,'navigator',{configurable:true,value:{hardwareConcurrency:16,deviceMemory:8}});
    const live=new Set();
    for(const mode of ['missing','unsupported','reader','worker-error','abort','timeout','over-limit','partial','early','success']){
      const ctl=new AbortController(),status=[];
      let peak=0;
      class StubWorker {
        constructor(url){
          this.planner=url.pathname.endsWith('planner.js');
          if(mode==='missing')throw new Error('worker disabled');
          live.add(this);
          peak=Math.max(peak,live.size);
        }
        postMessage(data,transfers) {
          if(!this.planner){
            if(mode==='abort')ctl.abort();
            if(mode==='reader')queueMicrotask(()=>this.onmessage({data:{type:'fallback'}}));
            if(mode==='worker-error')queueMicrotask(()=>this.onerror({}));
            return;
          }
          assert.equal(transfers,undefined);
          assert.equal(data.buffer,input);
          if(['over-limit','partial','early','success'].includes(mode)){
            const emit=data=>queueMicrotask(()=>this.onmessage({data}));
            for(let i=0;i<(mode==='over-limit'?5:4);i++)emit({type:'run',id:i,buffer:new ArrayBuffer(128)});
            if(mode!=='early')for(let i=0;i<4;i++)emit({type:'release',id:i});
            emit({type:'result',originalCount:1,meshes:[{}],skipped:Number(mode==='partial'),parallel:{groups:4}});
            return;
          }
          if(mode==='unsupported')queueMicrotask(()=>this.onmessage({data:{type:'fallback'}}));
          else queueMicrotask(()=>this.onmessage({data:{type:'run',id:0,buffer:new ArrayBuffer(128)}}));
        }
        terminate(){live.delete(this);}
      }
      Object.defineProperty(globalThis,'Worker',{configurable:true,value:StubWorker});
      const result=tryParallelStep(input,{signal:ctl.signal,timeoutMs:25,onProgress:text=>status.push(text)});
      if(mode==='abort')await assert.rejects(result,{name:'AbortError'});
      else if(mode==='success')assert.equal((await result).type,'result');
      else assert.equal(await result,null);
      assert.equal(live.size,0);
      assert.ok(peak<=5);
      assert.equal(status.length,mode==='missing'?0:1);
      assert.equal(input.byteLength,MIN_BYTES);
      assert.equal(bytes[0],73);
    }
  }finally{
    for(const [name,desc] of old) {
      if(desc)Object.defineProperty(globalThis,name,desc);
      else delete globalThis[name];
    }
  }
});
