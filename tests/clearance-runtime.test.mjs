import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Worker as Thread} from 'node:worker_threads';
import {createRequire} from 'node:module';
import * as T from '../vendor/three/build/three.module.js';
import {measureClearance,clearanceInfo} from '../clearance-task.js';
import {createClearance} from '../clearance.js';

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function part(id,x,g=new T.BoxGeometry(10,10,10)){
  const mesh=new T.Mesh(g);
  mesh.position.set(x,0,0);mesh.updateMatrixWorld(true);
  return {mesh,id,matrix:mesh.matrixWorld.clone(),name:'<img src="a"> & '+id,path:['A','子组件'],
    selected:true,visible:true,displayColor:new T.Color(0x1a88aa)};
}
const restoreWorker=prior=>{
  if(prior===undefined)delete globalThis.Worker;else globalThis.Worker=prior;
};
const approx=(x,y,eps=1e-8)=>assert.ok(Math.abs(x-y)<=eps,`${x} vs ${y}`);

test('Real worker owns only cloned typed slices, reports progress, terminates and honours cancellation',async()=>{
  const prior=globalThis.Worker,running=new Set();
  let starts=0,stops=0,messages=0;
  try{
    globalThis.Worker=class{
      constructor(url,options){
        assert.equal(options.type,'module');
        const bootstrap=`import {parentPort} from 'node:worker_threads';
          globalThis.self={postMessage:data=>parentPort.postMessage(data)};
          await import(${JSON.stringify(url.href)});
          parentPort.on('message',data=>self.onmessage({data}));`;
        this.thread=new Thread(new URL('data:text/javascript,'+encodeURIComponent(bootstrap)));
        this.thread.on('message',data=>this.onmessage({data}));
        this.thread.on('error',e=>this.onerror({message:e.message,preventDefault(){}}));
        running.add(this.thread);starts++;
      }
      postMessage(data,transfer){
        messages++;
        assert.ok(!JSON.stringify(data).includes('img'));
        for(const k of ['left','right']){
          const {p,i}=data[k];
          assert.equal(p.byteLength,p.buffer.byteLength);
          assert.equal(i.byteLength,i.buffer.byteLength);
        }
        this.thread.postMessage(data,transfer);
      }
      terminate(){this.thread.terminate();running.delete(this.thread);stops++;}
    };
    const g=new T.BoxGeometry(10,10,10),attr=g.attributes.position;
    const larger=new Float32Array(attr.array.length+200);larger.set(attr.array,21);
    attr.array=larger.subarray(21,21+attr.array.length);
    const original=larger.slice(),indices=g.index.array.slice();
    const a=part(0,0,g),b=part(1,10.00002,g);
    b.mesh.matrixWorld.makeTranslation(400,0,0);
    const progress=[];
    const result=await measureClearance(a,b,{progress:s=>progress.push(s.phase)});
    assert.ok(result.complete&&!result.fallback);approx(result.distance,.00002);
    assert.ok(progress.includes('坐标与索引校验'));assert.equal(starts,1);assert.equal(stops,1);
    assert.deepEqual(larger,original);assert.deepEqual(g.index.array,indices);
    const controller=new AbortController();
    await assert.rejects(measureClearance(a,b,{signal:controller.signal,progress:()=>controller.abort()}),{name:'AbortError'});
    assert.equal(starts,2);assert.equal(stops,2);assert.equal(messages,2);
    await assert.rejects(measureClearance(a,b,{signal:controller.signal}),{name:'AbortError'});
    assert.equal(starts,2);
    g.index.array[0]=65000;
    await assert.rejects(measureClearance(a,b),/索引/);assert.equal(stops,3);
    assert.equal(running.size,0);
  }finally{
    for(const t of running)t.terminate();
    restoreWorker(prior);
  }
});

test('Bounded worker-free fallback supports open shells, interleaved positions and limited draw ranges',async()=>{
  const saved=globalThis.Worker;
  try{
    globalThis.Worker=class{constructor(){throw Error('Worker blocked');}};
    const g=new T.BufferGeometry(),arr=new T.InterleavedBuffer(new Float32Array([
      13,-2,-2,0,13,2,-2,0,13,0,2,0, 13,-2,-2,3,13,2,-2,3,13,0,2,3
    ]),4);
    g.setAttribute('position',new T.InterleavedBufferAttribute(arr,3,1));
    g.setDrawRange(0,3);
    const a=part(0,0,g),b=part(1,0,new T.PlaneGeometry(10,10));b.matrix.makeTranslation(0,0,3.125);
    assert.deepEqual(clearanceInfo(a),{triangles:1,partial:true});
    const result=await measureClearance(a,b);
    assert.ok(result.complete&&result.fallback);approx(result.distance,3.125);
    const instance={...a,id:8,matrix:new T.Matrix4().makeTranslation(0,0,.12)};
    approx((await measureClearance(a,instance)).distance,.12);
    await assert.rejects(measureClearance(a,{...b,id:a.id}),/不同/);
    g.setDrawRange(3,3);approx((await measureClearance(a,b)).distance,.125);
    g.setDrawRange(1,3);await assert.rejects(measureClearance(a,b),/网格/);
    await assert.rejects(measureClearance(a,a),/不同/);
    await assert.rejects(measureClearance(a,{...b,matrix:null}),/网格/);
    const large=new T.BufferGeometry();
    large.setAttribute('position',new T.BufferAttribute(new Float32Array(3*60000),3));
    await assert.rejects(measureClearance(b,part(2,0,large)),/后台/);
  }finally{restoreWorker(saved);}
});

async function mockDOM(callback){
  const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
  const {window}=new JSDOM('<body></body>'),{document}=window;
  const before=globalThis.document,worker=globalThis.Worker;
  globalThis.document=document;delete globalThis.Worker;
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new window.Event('close'));};
  const style=document.createElement('style');
  style.textContent=fs.readFileSync(new URL('../clearance.css',import.meta.url),'utf8');
  document.head.append(style);
  const find=q=>document.querySelector(q),$=key=>find('[data-clr="'+key+'"]');
  async function done(){
    for(let k=0;k<200&&$('loading')&&!$('loading').hidden;k++)await wait(5);
    assert.ok($('loading')?.hidden);
    assert.equal(window.getComputedStyle($('loading')).display,'none');
  }
  try{await callback({$,find,window,done});}finally{
    window.close();restoreWorker(worker);
    if(before===undefined)delete globalThis.document;else globalThis.document=before;
  }
}
const optional={skip:!process.env.INSPECT_JSDOM};
test('Modal keeps colors and state, closes before locate/verify, discards stale model and hand-off',
  optional,()=>mockDOM(async({$,find,done})=>{
    const a=part(0,0),b=part(1,10.0125);a.visible=false;a.mesh.visible=false;
    a.cad={kind:'surface',missing:1};b.delta=new T.Vector3(3,5,6);
    const notices=[];let action=null,selection=[a],model={parts:[a,b],config:{scope:{stepBranch:true}}};
    let allow=false;
    const capture=(type,payload)=>{action={type,payload,closed:!find('dialog')};};
    const panel=createClearance({getModel:()=>model,getSelected:()=>selection,notify:s=>notices.push(s),
      locate:x=>capture('locate',x),verifyStep:x=>capture('step',x),
      canVerifyStep:(m,l,r)=>m===model&&l===a&&r===b&&allow});
    assert.equal(panel.open(),false);selection=[a,a];assert.equal(panel.open(),false);
    selection=[a,b];assert.equal(panel.open(),true);await done();
    assert.ok(!$('complete').hidden&&$('verify').hidden);assert.equal(find('img'),null);
    assert.match($('parts').textContent,/已隐藏/);assert.match($('parts').textContent,/曲面/);
    assert.match($('scope').textContent,/选读/);assert.match($('scope').textContent,/爆炸/);
    assert.match($('scope').textContent,/缺面/);assert.match($('advice').textContent,/未计壁厚/);
    assert.equal($('value').textContent,'0.0125');assert.match($('points').textContent,/B − A/);
    assert.equal(find('.clr-part i').style.backgroundColor,'rgb(26, 136, 170)');
    $('locate').click();assert.ok(action.closed);assert.equal(action.type,'locate');
    assert.equal(action.payload.a,a);assert.equal(action.payload.b,b);approx(action.payload.distance,.0125);
    assert.equal(action.payload.pointA.length,3);assert.equal(action.payload.pointB.length,3);
    assert.equal(a.visible,false);assert.equal(a.mesh.visible,false);assert.equal(b.selected,true);
    action=null;allow=true;panel.open();await done();assert.ok(!$('verify').hidden);$('verify').click();
    assert.ok(action.closed);assert.equal(action.type,'step');approx(action.payload.distance,.0125);
    action=null;b.matrix.makeTranslation(10,0,0);panel.open();await done();
    assert.equal($('value').textContent,'约 0');assert.match($('advice').textContent,/零距/);
    allow=false;$('verify').click();assert.equal(action,null);assert.ok($('verify').hidden);
    b.matrix.makeTranslation(16,0,0);$('locate').click();assert.equal(action,null);assert.equal(find('dialog'),null);
    assert.match(notices.at(-1),/变化/);
    panel.open();await done();model={parts:[a,b]};$('locate').click();assert.equal(action,null);
    panel.open();panel.close();await wait(20);assert.equal(find('dialog'),null);
    panel.open();panel.open();await done();$('cancel').click();assert.equal(find('dialog'),null);
  }));

test('A time-limited search has no actionable measurement. Retry uses a larger budget and can be cancelled',
  optional,()=>mockDOM(async({$,find,done})=>{
    let stops=0,deliveries=0;
    const limits=[];
    globalThis.Worker=class{
      postMessage(data){
        limits.push(data.options.timeLimitMs);
        const result={complete:false,lower:0.0200011,upper:0.0300079,reason:'时间预算',tested:2000,elapsed:10000};
        this.timer=setTimeout(()=>this.onmessage({data:{type:'result',result}}),5);
      }
      terminate(){clearTimeout(this.timer);stops++;}
    };
    const parts=[part(0,0),part(1,11)],model={parts};
    const panel=createClearance({getModel:()=>model,getSelected:()=>parts,
      locate:()=>deliveries++,canVerifyStep:()=>true,verifyStep:()=>deliveries++});
    panel.open();await done();
    assert.ok(!$('partial').hidden&&$('complete').hidden&&$('verify').hidden&&$('locate').hidden);
    assert.match($('range').textContent,/0\.020001 ≤ 距离 ≤ 0\.030008/);
    $('verify').click();$('locate').click();assert.equal(deliveries,0);
    assert.ok(!$('retry').hidden);$('retry').click();await done();
    assert.deepEqual(limits,[10000,30000]);assert.ok($('retry').hidden);assert.equal(stops,2);
    panel.close();panel.open();
    for(let k=0;k<50&&limits.length<3;k++)await wait(1);
    panel.close();assert.equal(stops,3);assert.equal(find('dialog'),null);
  }));

test('Local guide has valid links and three distinct contact and containment explanations',
  optional,()=>{
    const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
    const url=new URL('../clearance-guide.html',import.meta.url),source=fs.readFileSync(url,'utf8');
    for(const [id,x] of [['apart',2],['cross',0],['inside',3]]){
      const {window}=new JSDOM(source),doc=window.document;
      try{
        for(const n of doc.querySelectorAll('[href],[src]')){
          const target=new URL(n.getAttribute('src')||n.getAttribute('href'),url);
          assert.equal(target.protocol,'file:');assert.ok(fs.existsSync(target));
        }
        doc.getElementById(id).click();
        const visible=[...doc.querySelectorAll('article.choice')].filter(el=>window.getComputedStyle(el).display==='block');
        assert.equal(visible.length,1);
        assert.equal(visible[0].querySelector('strong').textContent,'表面距离 '+x+' mm');
      }finally{window.close();}
    }
  });
