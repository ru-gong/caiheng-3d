import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {quickOutline} from '../step-sketch.js';
import {decodeNative,nativeHost,readNative} from '../step-native.js';
import {qualify} from '../volume-control.js';

function frame(k,value){
 const raw=ArrayBuffer.isView(value)?new Uint8Array(value.buffer,value.byteOffset,value.byteLength):new TextEncoder().encode(typeof value==='string'?value:JSON.stringify(value));
 const head=new Uint32Array([0x32534843,k,raw.byteLength]);
 return Buffer.concat([new Uint8Array(head.buffer),raw]);
}
function payload(changes={}){
 const meta={engine:'occt79.2',originalCount:2,skipped:0,native:{pending:true,solids:2},
   root:{name:'根',meshes:[0,1],children:[]},meshes:[0,1].map(id=>({name:'料'+id,xyz:9,index:3,cad:{kind:'solid',faces:1,missing:0,volume:999}}))};
 Object.assign(meta,changes);
 const g=Buffer.concat([Buffer.from(new Float32Array([0,0,0,1,0,0,0,1,0]).buffer),Buffer.from(new Uint32Array([0,1,2]).buffer)]);
 return [frame(1,{phase:'wire',ms:12}),frame(2,new Float32Array([0,0,0,1,0,0])),frame(3,meta),frame(4,Buffer.concat([g,g]))];
}
const early=frame(7,{items:[[0,2000,.0001]],ms:30});
const done=frame(6,{items:[[0,2000,.0001],[1,1000,0]],ms:104});
const split=frames=>new ReadableStream({start(s){
 const raw=Buffer.concat(frames);
 for(let i=0;i<raw.length;i+=7)s.enqueue(raw.subarray(i,i+7));
 s.close();
}});
test('Arbitrary frame splits preserve preview, mesh and an independent early quantity update',async()=>{
 let ctl,seen,first,called;
 const earlyEvent=new Promise(r=>called=r);
 const st=new ReadableStream({start(c){ctl=c;for(const chunk of payload())ctl.enqueue(chunk)}});
 const parsed=await decodeNative(st,{onPreview:v=>seen=v.length,onChecked:e=>{first=e;called()}});
 assert.equal(seen,6);
 assert.equal(parsed.meshes[0].name,'料0');assert.equal(parsed.meshes[1].indices[2],2);
 for(const m of parsed.meshes){assert.equal(m.cad.pending,true);assert.equal(m.cad.volume,undefined)}
 ctl.enqueue(early);await earlyEvent;
 assert.equal(first.ms,30);assert.equal(first.count,1);
 assert.equal(qualify({volume:2000},parsed.meshes[0].cad).volume,2000);
 assert.equal(qualify({volume:1000},parsed.meshes[1].cad).volume,null);
 ctl.enqueue(done);ctl.close();assert.equal(await parsed.settled,true);
 assert.equal(parsed.native.integrated,2);assert.equal(parsed.native.pending,false);
 assert.equal(parsed.meshes[1].cad.volume,1000);
 const old=await decodeNative(split([...payload(),done]));
 assert.equal(await old.settled,true);assert.equal(old.meshes[0].cad.volume,2000);
});
test('Interrupted and inconsistent final quantities cannot survive in the model',async()=>{
 for(const end of [[],[early],[early,early,done],[early,frame(6,{items:[[0,2010,.0001]],ms:88})],
   [frame(6,{items:[[0,2000,0],[0,2000,0]],ms:90})],[frame(6,{items:[[8,1000,0]],ms:90})],
   [frame(6,{items:[[1,1000,-1]],ms:90})]]){
    const out=await decodeNative(split([...payload(),...end]));
    assert.equal(await out.settled,false);assert.equal(out.native.incomplete,true);
    assert.equal(out.native.integrated,0);
    for(const m of out.meshes){assert.equal(m.cad.volume,undefined);assert.equal(m.cad.pending,false)}
 }
});
test('Accept only a complete bounded mesh tree and stop on cancellation or external refs',async()=>{
 const invalid=[payload({root:{name:'错',meshes:[1],children:[]}}),payload({originalCount:0}),payload({engine:'other'}),
    [frame(2,new Float32Array(6))],[frame(1,{phase:'unknown',ms:0})],payload().slice(0,3)];
 for(const chunks of invalid)await assert.rejects(decodeNative(split(chunks)),/不完整/);
 await assert.rejects(decodeNative(split([frame(5,'EXTERNAL')])),/外部/);
 const c=new AbortController();c.abort();
 await assert.rejects(decodeNative(split(payload()),{signal:c.signal}),{name:'AbortError'});
});
test('Strict mode refuses a busy or missing local engine. The normal path can use the browser.',async t=>{
 assert.equal(nativeHost(new URL('https://example.invalid:8901/')),false);
 assert.equal(nativeHost(new URL('http://localhost:8901/')),false);
 assert.equal(nativeHost(new URL('http://127.0.0.1:8901/')),true);
 const prev=globalThis.fetch,loc=globalThis.location;
 t.after(()=>{globalThis.fetch=prev;if(loc)globalThis.location=loc;else delete globalThis.location});
 globalThis.location=new URL('http://127.0.0.1:8901/');
 let busy=true,posts=0;
 const data=new Blob([new Uint8Array(1500000)]);
 globalThis.fetch=async(path,o)=>{
   assert.equal(path,'/.caiheng-step');assert.equal(o.mode,'same-origin');assert.equal(o.redirect,'error');
   const headers={'X-Caiheng-Step':'1','X-Caiheng-Source':'f'.repeat(64)};
   if(o.method==='HEAD')return new Response(null,{status:204,headers});
   assert.equal(o.body,data);posts++;
   if(busy)return new Response(null,{status:503});
   assert.equal(o.headers['X-Caiheng-Preview'],'1');
   assert.equal(o.headers['X-Caiheng-Detail'],'full-fine');
   return new Response(split([...payload(),early,done]),{headers});
 };
 await assert.rejects(readNative(data,{full:true}),/忙/);
 assert.equal(await readNative(data,{}),null);
 busy=false;
 const valid=await readNative(data,{full:true,detail:true,onPreview:()=>{}});
 assert.equal(valid.sourceHash,'f'.repeat(64));assert.equal(await valid.settled,true);
 assert.equal(posts,3);
});
test('Preview respects placements and dimensions, with a strict fallback for inch and mixed units',()=>{
 const drive=fs.readFileSync(new URL('../assets/drive.step',import.meta.url));
 const {vertices,info}=quickOutline(drive);
 assert.ok(info.quick&&info.edges>1500);
 let box=[1e5,1e5,1e5,-1e5,-1e5,-1e5];
 for(let i=0;i<vertices.length;i++){const k=i%3;box[k]=Math.min(box[k],vertices[i]);box[k+3]=Math.max(box[k+3],vertices[i])}
 const expected=[-65,-52.8,-79,65,44.8,75.5];
 for(let j=0;j<6;j++)assert.ok(Math.abs(box[j]-expected[j])<.01);
 const bad=Buffer.from(drive.toString('ascii').replace('.MILLI.,.METRE.','.CENTI.,.METRE.'));
 assert.throws(()=>quickOutline(bad));
 assert.throws(()=>quickOutline(drive.subarray(0,5000)));
});

