import test from 'node:test';
import assert from 'node:assert/strict';
import {Worker as Thread} from 'node:worker_threads';
import {createRequire} from 'node:module';
import * as T from '../vendor/three/build/three.module.js';
import {createStock,analyzeStock,compareStocks} from '../stock.js';
import {verifyStock} from '../stock-geometry.js';

function fixture() {
  const mesh=new T.Mesh(new T.BoxGeometry(12,40,120));
  mesh.rotation.set(.36,1.156,.45);mesh.position.set(29,-31,19);
  mesh.updateMatrixWorld(true);
  return {mesh,matrix:mesh.matrixWorld.clone(),id:0,name:'<b>test</b> & assembly'};
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('Actual module worker, cloned buffers, failure fallback and prompt cancellation',async()=>{
  const prior=globalThis.Worker;
  let terminated=0;
  try{
    globalThis.Worker=class {
      constructor(url,options){
        assert.equal(options.type,'module');
        const bootstrap=`import {parentPort} from 'node:worker_threads';
          globalThis.self={postMessage:data=>parentPort.postMessage(data)};
          await import(${JSON.stringify(url.href)});
          parentPort.on('message',data=>self.onmessage({data}));`;
        this.thread=new Thread(new URL('data:text/javascript,'+encodeURIComponent(bootstrap)));
        this.thread.on('message',data=>this.onmessage({data}));
        this.thread.on('error',e=>this.onerror({message:e.message,preventDefault(){}}));
      }
      postMessage(message,transfer){this.thread.postMessage(message,transfer);}
      terminate(){terminated++;this.thread.terminate();}
    };
    const part=fixture(),attr=part.mesh.geometry.attributes.position,index=part.mesh.geometry.index;
    const points=attr.array.slice(),sequence=index.array.slice();
    const progress=[];
    const result=await analyzeStock(part,{progress:(done,total)=>progress.push([done,total]),axis:[1,2,3]});
    assert.ok(!result.stats.fallback);assert.equal(terminated,1);
    assert.deepEqual(points,attr.array);assert.deepEqual(sequence,index.array);
    assert.equal(compareStocks(result.candidates).custom.length,2);
    assert.equal(progress.at(-1)[0],progress.at(-1)[1]);
    const controller=new AbortController();
    const running=analyzeStock(part,{signal:controller.signal});controller.abort();
    assert.equal(await running,null);assert.equal(terminated,2);
    assert.equal(await analyzeStock(part,{signal:controller.signal}),null);
    globalThis.Worker=class {constructor(){throw Error('No module worker');}};
    const fallback=await analyzeStock(part,{axis:[1,2,3]});
    assert.ok(fallback.stats.fallback);assert.deepEqual(fallback.candidates,result.candidates);
    assert.deepEqual(points,attr.array);assert.deepEqual(sequence,index.array);
  } finally{
    if(prior===undefined)delete globalThis.Worker;else globalThis.Worker=prior;
  }
});

test('Dialog, independent preview controls, selection, user axis, invalid allowances and hand-off',
  {skip:!process.env.INSPECT_JSDOM},async()=>{
  const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
  const {window}=new JSDOM('<body></body>');
  const {document}=window,find=selector=>document.querySelector(selector),$=key=>find('[data-st="'+key+'"]');
  let seq=0,painted=0;
  const queue=new Map();
  Object.assign(globalThis,{window,document,AbortController:window.AbortController,
    ResizeObserver:class{observe(){}disconnect(){}},requestAnimationFrame:fn=>{queue.set(++seq,fn);return seq;},
    cancelAnimationFrame:id=>queue.delete(id)});
  const paint=()=>{for(const [id,fn] of queue){queue.delete(id);fn();}};
  window.HTMLCanvasElement.prototype.setPointerCapture=()=>{};
  window.HTMLCanvasElement.prototype.getContext=()=>new Proxy({fill:()=>painted++,measureText:s=>({width:s.length*7})},{get:(t,p)=>t[p]||(()=>{})});
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new window.Event('close'));};
  Object.defineProperties(window.HTMLElement.prototype,{clientWidth:{get(){return 600;}},clientHeight:{get(){return 400;}}});
  const part=fixture(),original=part.mesh.matrixWorld.clone(),sourceGeometry=part.mesh.geometry;
  const notices=[];let record=null,visible=null;
  const stock=createStock({notify:text=>notices.push(text),onApply:p=>{record=p;visible=!!find('dialog[open]');}});
  async function loaded() {
    for(let i=0;i<100&&(!$('main')||$('main').hidden||$('compute').disabled);i++)await wait(5);
    assert.ok($('main')&&!$('main').hidden&&!$('compute').disabled);paint();
  }
  const fill=(key,n)=>{$(key).value=String(n);$(key).dispatchEvent(new window.Event('input'));};
  function gesture(x1,y1,x2,y2){
    for(const [evt,x,y] of [['pointerdown',x1,y1],['pointermove',x2,y2],['pointerup',x2,y2]]){
      find('canvas').dispatchEvent(new window.MouseEvent(evt,{button:0,clientX:x,clientY:y}));
      paint();
    }
  }
  assert.ok(!stock.open({}));assert.equal(notices.length,1);
  assert.ok(stock.open({part,density:2.7,volume:57.6,price:20,axis:[0,0,1]}));
  await loaded();
  assert.ok(painted>0);assert.match($('status').textContent,/轻量/);
  assert.equal($('name').textContent,part.name);assert.equal(find('b'),null);
  assert.match($('delta').textContent,/少投/);assert.match($('price').textContent,/¥/);
  find('[data-choice="world-box"]').click();paint();assert.match($('delta').textContent,/装配 XYZ 基准/);
  find('[data-filter="round"]').click();paint();assert.match($('size').textContent,/Ø/);
  $('shell').click();paint();$('shell').click();paint();
  fill('side',-.1);assert.ok($('apply').disabled);assert.match($('notice').textContent,/余量/);
  fill('side',.5);fill('end',1);paint();assert.ok(!$('apply').disabled);
  $('crossStep').value='2';$('crossStep').dispatchEvent(new window.Event('change'));
  $('lengthStep').value='5';$('lengthStep').dispatchEvent(new window.Event('change'));
  find('[data-view="axis"]').click();paint();find('[data-view="iso"]').click();paint();
  gesture(300,200,367,212);$('eye').click();await loaded();
  assert.equal(find('[data-filter="custom"]').getAttribute('aria-pressed'),'true');
  $('face').click();assert.equal($('face').getAttribute('aria-pressed'),'true');
  gesture(300,200,300,200);await loaded();
  assert.equal($('face').getAttribute('aria-pressed'),'false');
  fill('x',0);fill('y',0);fill('z',0);$('compute').click();
  assert.ok($('apply').disabled);assert.match($('axisNote').textContent,/零/);
  fill('z',1);$('compute').click();await loaded();
  find('[data-choice="custom-round"]').click();paint();
  $('apply').click();
  assert.equal(visible,false);assert.equal(record.part,part);assert.equal(record.kind,'round');
  assert.deepEqual(record.axis,[0,0,1]);assert.deepEqual(record.allowance,[.5,.5,1]);
  assert.equal(record.crossStep,2);assert.equal(record.lengthStep,5);
  assert.equal(record.size[0]%2,0);assert.equal(record.size[2]%5,0);
  assert.ok(verifyStock(part,record));assert.ok(!find('dialog'));
  assert.equal(part.mesh.geometry,sourceGeometry);assert.deepEqual(part.mesh.matrixWorld,original);
  stock.open({part,density:2.7});await loaded();
  assert.equal($('efficiency').textContent,'—');assert.equal($('price').textContent,'—');
  assert.match($('notice').textContent,/净体积待核/);
  stock.reset();stock.open({part});stock.reset();await wait(12);paint();
  assert.ok(!find('dialog'));assert.equal(queue.size,0);
  const oversize=fixture();oversize.matrix.makeScale(22.0000005/12,1,1);
  stock.open({part:oversize});await loaded();
  find('[data-choice="world-box"]').click();
  $('crossStep').value='1';$('crossStep').dispatchEvent(new window.Event('change'));
  assert.match($('notice').textContent,/略超 22 mm，进位至 23 mm/);
  assert.equal($('fine').hidden,false);$('fine').click();
  assert.equal($('fine').hidden,true);assert.match($('size').textContent,/22\.001/);
  stock.reset();
  window.close();
});
