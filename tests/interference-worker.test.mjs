import {Worker as Thread,isMainThread,parentPort,workerData} from 'node:worker_threads';
import test from 'node:test';
import assert from 'node:assert/strict';
import {scan} from '../interference-scan.js';
import {BoxGeometry,Matrix4} from '../vendor/three/build/three.module.js';

if(!isMainThread){
  globalThis.self=globalThis;
  globalThis.postMessage=message=>parentPort.postMessage(message);
  await import(workerData.url);
  parentPort.on('message',data=>self.onmessage({data}));
}else{
  test('Module worker transfers a single clone per prototype and terminates on result or cancellation',async t=>{
    const previous=Object.getOwnPropertyDescriptor(globalThis,'Worker');
    const live=new Set(),closing=[];
    let payload;
    class WorkerAdapter{
      constructor(url,options){
        assert.equal(options.type,'module');
        this.thread=new Thread(new URL(import.meta.url),{workerData:{url:url.href}});
        this.thread.on('message',data=>this.onmessage?.({data}));
        this.thread.on('error',error=>this.onerror?.(error));
        live.add(this);
      }
      postMessage(data,transfers){
        payload={geometries:data.geometries.length,count:data.instances.length,transfers:transfers.length};
        this.thread.postMessage(data,transfers);
      }
      terminate(){live.delete(this);closing.push(this.thread.terminate());}
    }
    Object.defineProperty(globalThis,'Worker',{value:WorkerAdapter,configurable:true});
    t.after(async()=>{
      for(const w of live)w.terminate();
      await Promise.all(closing);
      if(previous)Object.defineProperty(globalThis,'Worker',previous);else delete globalThis.Worker;
    });
    const geometry=new BoxGeometry(15,10,1);
    const parts=[0,.25].map(z=>({matrix:new Matrix4().makeTranslation(0,0,z),mesh:{geometry}}));
    const original=geometry.attributes.position.array.slice();
    const result=await scan(parts);
    assert.deepEqual(payload,{geometries:1,count:2,transfers:2});
    assert.equal(result.pairs[0].depth,.75);assert.equal(result.pairs[0].a,parts[0]);assert.equal(result.pairs[0].b,parts[1]);
    assert.deepEqual(geometry.attributes.position.array,original);assert.equal(live.size,0);
    const controller=new AbortController();
    await assert.rejects(scan(parts,{signal:controller.signal,progress:done=>{if(done>=420)controller.abort();}}),{name:'AbortError'});
    assert.equal(live.size,0);assert.deepEqual(geometry.attributes.position.array,original);
  });
}
