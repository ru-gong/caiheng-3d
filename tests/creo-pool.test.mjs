import test from 'node:test';
import assert from 'node:assert/strict';
import {createCreoPool} from '../creo-pool.js';
import {readCreoJob} from '../creo-reader.js';

const input={kind:'header',file:new File(['#UGC:2 PART\n#Creo fixture 12.0.1.1\n'],'piece.prt.1')};
function replaceWorker(t,implementation){
 const previous=globalThis.Worker;
 globalThis.Worker=implementation;
 t.after(()=>{if(previous)globalThis.Worker=previous;else delete globalThis.Worker});
}
test('Disabled module workers return to the identical local reader',async t=>{
 replaceWorker(t,class{constructor(){throw Error('worker unavailable')}});
 assert.equal(createCreoPool(50),null);
 assert.equal(createCreoPool(1),null);
 assert.ok((await readCreoJob(input)).verified);
});
test('A failed worker startup releases every waiting job and terminates workers',async t=>{
 let closed=0;
 replaceWorker(t,class{
   terminate(){closed++}
   postMessage(){queueMicrotask(()=>this.onerror({preventDefault(){}}))}
 });
 const pool=createCreoPool(40);
 const result=await Promise.all([pool.run(input),pool.run(input),pool.run(input)]);
 assert.ok(result.every(x=>x.verified && x.build==='12.0.1.1'));
 assert.equal(closed,pool.width);
 assert.ok((await pool.run(input)).verified);
 pool.close();assert.equal(closed,pool.width);
});
test('Cancelling a read tears down all tasks without starting a second parse',async t=>{
 let closed=0,work=0;
 replaceWorker(t,class{terminate(){closed++}postMessage(){work++}});
 const control=new AbortController(),pool=createCreoPool(100,control.signal);
 const pending=Promise.all([pool.run(input),pool.run(input)]);
 control.abort();
 await assert.rejects(pending,e=>e.name==='AbortError');
 assert.equal(closed,pool.width);assert.equal(work,2);
 await assert.rejects(pool.run(input),e=>e.name==='AbortError');
});
test('Out-of-order replies remain paired to their input and empty geometry remains empty',async t=>{
 replaceWorker(t,class{
   terminate(){}
   postMessage({id,job}){setTimeout(()=>this.onmessage({data:{id,value:id===1?null:job.name}}),id===1?8:0)}
 });
 const pool=createCreoPool(40);
 const output=await Promise.all([pool.run(input),pool.run(input)]);
 assert.deepEqual(output,[null,input.file.name]);
 pool.close();
});

test('A stalled worker cannot retry the stalled file on the main thread',async t=>{
 let started=0,closed=0,held=true;
 const original=globalThis.setTimeout;
 let timeout;
 t.after(()=>{globalThis.setTimeout=original});
 globalThis.setTimeout=(fn,ms,...args)=>{
   if(ms===45000){timeout??=fn;return undefined}
   return original(fn,ms,...args);
 };
 replaceWorker(t,class{
   constructor(){this.id=++started}
   terminate(){closed++}
   postMessage({id}){
     if(this.id===1 && held)return;
     queueMicrotask(()=>this.onmessage({data:{id,value:'ok'}}));
   }
 });
 const pool=createCreoPool(40);
 const stuck=pool.run(input),next=[pool.run(input),pool.run(input)];
 held=false;timeout();
 await assert.rejects(stuck,/超时/);
 assert.deepEqual(await Promise.all(next),['ok','ok']);
 assert.equal(await pool.run(input),'ok');assert.equal(started,pool.width+1);
 pool.close();assert.equal(closed,started);
});

test('At preview capacity, completion order cannot change which geometry is kept',async()=>{
 const {loadCreoGeometry}=await import('../creo.js');
 const groups=Array.from({length:6},(_,id)=>({type:'ol',id}));
 const graph={nodes:groups.map(group=>({group,id:group.id,issues:[],matrix:[1,0,0,0,1,0,0,0,1,0,0,0]})),
   unique:groups,issues:[]};
 const catalog={
   async read(){return {verified:true,units:{mm:1000}}},
   async geometry(group){
     await new Promise(resolve=>setTimeout(resolve,group.id===0?20:2));
     // Use advertised array sizes to exercise the budget without allocating 200MB in a test.
     const blank=new Uint8Array(0);
     return {circles:{byteLength:50*1048576},positions:new Float32Array([0,0,0,1,1,1]),
       faces:blank,kinds:blank,ranges:blank,edges:1,segments:1};
   }
 };
 const preview=await loadCreoGeometry(catalog,graph);
 assert.deepEqual(preview.visible.map(v=>v.node.id),[0,1,2]);
 assert.deepEqual([...preview.records.keys()],groups);
 assert.deepEqual(preview.issues.map(i=>i.reason),['capacity','capacity','capacity']);
});
