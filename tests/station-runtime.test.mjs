import test from 'node:test';
import assert from 'node:assert/strict';
import {Worker as Thread} from 'node:worker_threads';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import * as T from '../vendor/three/build/three.module.js';
import {createStation} from '../station.js';
import {analyzeStations} from '../station-task.js';

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function fixture(g) {
  const pts=[[0,0],[1000,0],[1000,15],[61.1,15],[61.1,5],[61,5],[61,15],[0,15]];
  const geometry=g||new T.ExtrudeGeometry(new T.Shape(pts.map(xy=>new T.Vector2(...xy))),
    {depth:8,steps:1,bevelEnabled:false});
  const mesh=new T.Mesh(geometry);mesh.position.set(35,0,0);mesh.updateMatrixWorld(true);
  return {mesh,matrix:mesh.matrixWorld.clone(),id:0,name:'<img src="a"> & assembly'};
}

test('Module worker with live transfers, deferred outlines, abort and fallback',async()=>{
  const prior=globalThis.Worker;
  let terminated=0;
  const running=new Set();
  try {
    globalThis.Worker=class {
      constructor(url,options){
        assert.equal(options.type,'module');
        const bootstrap=`import {parentPort} from 'node:worker_threads';
          globalThis.self={postMessage:(data,transfer)=>parentPort.postMessage(data,transfer)};
          await import(${JSON.stringify(url.href)});
          parentPort.on('message',data=>self.onmessage({data}));`;
        this.thread=new Thread(new URL('data:text/javascript,'+encodeURIComponent(bootstrap)));
        running.add(this.thread);
        this.thread.on('message',data=>this.onmessage({data}));
        this.thread.on('error',e=>this.onerror({message:e.message,preventDefault(){}}));
      }
      postMessage(message,transfer){this.thread.postMessage(message,transfer);}
      terminate(){terminated++;this.thread.terminate();running.delete(this.thread);}
    };
    const p=fixture(new T.BoxGeometry(13,15,62)),a=p.mesh.geometry.attributes.position,b=p.mesh.geometry.index;
    const positions=a.array.slice(),indices=b.array.slice(),progress=[];
    const controller=new AbortController();
    const task=await analyzeStations(p,[0,0,1],{signal:controller.signal,progress:f=>progress.push(f)});
    assert.ok(!task.report.fallback);assert.equal(terminated,0);
    assert.deepEqual(a.array,positions);assert.deepEqual(b.array,indices);
    assert.equal(progress.at(-1),1);assert.equal(task.report.reference.area,195);
    const first=task.section(0),last=task.section(1);
    assert.equal(await first,null);assert.ok(await last instanceof Float32Array);
    assert.equal(await task.section(-1),null);
    const pending=task.section(2);controller.abort();
    assert.equal(await pending,null);assert.equal(await task.section(3),null);
    task.dispose();assert.equal(terminated,1);
    const stop=new AbortController();
    const load=analyzeStations(p,[0,0,1],{signal:stop.signal});stop.abort();
    assert.equal(await load,null);assert.equal(terminated,2);
    assert.equal(await analyzeStations(p,[0,0,1],{signal:stop.signal}),null);assert.equal(terminated,2);
    await assert.rejects(analyzeStations(fixture(new T.PlaneGeometry()),[0,0,1]),/开口/);
    assert.equal(terminated,3);
    globalThis.Worker=class {constructor(){throw Error('Worker unavailable');}};
    const fallback=await analyzeStations(p,[0,0,1]);
    assert.ok(fallback.report.fallback);
    assert.deepEqual(fallback.report.samples,task.report.samples);
    assert.ok(fallback.section(0).length>0);fallback.dispose();assert.equal(fallback.section(0),null);
    const big=new T.BufferGeometry();big.setAttribute('position',new T.BufferAttribute(new Float32Array(195003),3));
    await assert.rejects(analyzeStations(fixture(big),[0,0,1]),/后台计算/);
    const late=new AbortController();
    const work=analyzeStations(p,[0,0,1],{signal:late.signal,progress:()=>late.abort()});
    assert.equal(await work,null);
  } finally {
    for(const t of running)t.terminate();
    if(prior===undefined)delete globalThis.Worker;else globalThis.Worker=prior;
  }
});

test('Modal chart, precise feature selection, cancellation, and plane hand-off after close',
  {skip:!process.env.INSPECT_JSDOM},async()=>{
  const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
  const {window}=new JSDOM('<body></body>');
  const {document}=window,find=q=>document.querySelector(q),$=key=>find('[data-station="'+key+'"]');
  const before=globalThis.document;
  globalThis.document=document;
  const style=document.createElement('style');
  style.textContent=fs.readFileSync(new URL('../station.css',import.meta.url),'utf8');
  document.head.append(style);
  let painted=0;
  window.HTMLCanvasElement.prototype.getContext=()=>new Proxy({fill:()=>painted++},{get:(t,p)=>t[p]||(()=>{})});
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new window.Event('close'));};
  let emitted=null,visible=null;
  const notices=[],p=fixture(),axis=[2,0,0],original=p.mesh.geometry.attributes.position.array.slice();
  const modal=createStation({notify:v=>notices.push(v),onCut:x=>{emitted=x;visible=!!find('dialog');}});
  async function loaded(){
    for(let i=0;i<100&&$('body')?.hidden;i++)await wait(5);
    assert.equal($('body').hidden,false,$('progressText')?.textContent);
    $('chart').getBoundingClientRect=()=>({left:0,top:0,width:760,height:278});
  }
  const press=key=>$('chart').dispatchEvent(new window.KeyboardEvent('keydown',{key,bubbles:true}));
  try {
    assert.equal(modal.open({}),false);assert.equal(modal.open({part:p,normal:[0,0,0]}),false);
    assert.equal(notices.length,2);
    assert.equal(modal.open({part:p,normal:axis,density:2.7}),true);
    await loaded();await wait(60);assert.ok(painted>0);assert.equal($('outline').hidden,false);
    assert.equal(window.getComputedStyle($('loading')).display,'none');
    assert.equal(window.getComputedStyle($('body')).display,'grid');
    assert.equal($('variable').hidden,true);assert.equal(find('img'),null);
    assert.ok($('name').textContent.includes(p.name));
    assert.match($('nominal').textContent,/0\.324 kg\/m/);assert.match($('area').textContent,/40 mm²/);
    assert.match($('mass').textContent,/0\.108 kg\/m/);
    assert.match($('kind').textContent,/几何补查/);assert.match($('sampleInfo').textContent,/81 点/);
    assert.equal($('bands').children.length,1);
    find('[data-focus=typical]').click();
    assert.match($('area').textContent,/120 mm²/);
    find('[data-zoom=first]').click();assert.ok($('prev').disabled);
    find('[data-zoom=last]').click();assert.ok($('next').disabled);
    press('Home');assert.equal($('range').value,'0');
    press('ArrowRight');assert.equal($('range').value,'1');
    $('range').value='4';$('range').dispatchEvent(new window.Event('input'));
    assert.equal($('chart').getAttribute('aria-valuenow'),'4');
    $('next').click();assert.equal($('range').value,'5');$('prev').click();
    find('[data-zoom=all]').click();
    find('[data-plot=perimeter]').click();assert.match($('chart').textContent,/交线周长/);
    find('[data-plot=shift]').click();assert.match($('chart').textContent,/形心偏移/);
    $('threshold').value='3';$('threshold').dispatchEvent(new window.Event('change'));
    find('[data-plot=area]').click();
    $('chart').dispatchEvent(new window.MouseEvent('pointermove',{clientX:413,clientY:0}));
    assert.match($('hover').textContent,/120 mm²/);
    $('chart').dispatchEvent(new window.MouseEvent('click',{clientX:413,clientY:0}));
    assert.match($('position').textContent,/500 mm/);
    $('bands').firstChild.click();
    assert.equal(find('[data-zoom=near]').getAttribute('aria-pressed'),'true');
    assert.match($('area').textContent,/40 mm²/);
    assert.equal(emitted,null);$('cut').click();
    assert.equal(visible,false);assert.equal(emitted.part,p);assert.deepEqual(emitted.normal,[1,0,0]);
    assert.ok(emitted.constant<-96&&emitted.constant>-96.1);
    assert.equal(find('dialog'),null);assert.deepEqual(p.mesh.geometry.attributes.position.array,original);
    emitted=null;modal.open({part:p,normal:[-1,0,0]});await loaded();
    assert.equal($('mass').textContent,'—');assert.ok($('density').textContent.includes('补充'));
    $('cut').click();assert.deepEqual(emitted.normal,[-1,0,0]);
    assert.ok(emitted.constant>96&&emitted.constant<96.1);
    emitted=null;modal.open({part:p,normal:[1,1,0],density:2.7});await loaded();
    assert.equal($('variable').hidden,false);$('close').click();
    modal.open({part:fixture(new T.PlaneGeometry()),normal:[0,0,1]});
    for(let i=0;i<100&&!$('progress').hidden;i++)await wait(5);
    assert.match($('progressText').textContent,/开口/);assert.ok($('body').hidden);
    $('stop').click();assert.equal(find('dialog'),null);
    modal.open({part:p,normal:axis});modal.open({part:p,normal:axis});
    assert.equal(document.querySelectorAll('dialog').length,1);modal.reset();await wait(40);
    assert.equal(emitted,null);assert.equal(find('dialog'),null);
  }finally{
    modal.reset();window.close();
    if(before===undefined)delete globalThis.document;else globalThis.document=before;
  }
});

test('Offline guide resources and the stock, groove and net weight examples',
  {skip:!process.env.INSPECT_JSDOM},()=>{
  const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
  const url=new URL('../station-guide.html',import.meta.url),source=fs.readFileSync(url,'utf8');
  for(const [key,expected] of [['plain',.324],['cut',.108],['avg',.323568]]){
    const {window}=new JSDOM(source),doc=window.document;
    try{
      for(const n of doc.querySelectorAll('[src],[href]')) {
        const target=new URL(n.getAttribute('src')||n.getAttribute('href'),url);
        assert.equal(target.protocol,'file:');assert.ok(fs.existsSync(target));
      }
      doc.getElementById(key).click();
      const visible=[...doc.querySelectorAll('.view')].filter(el=>window.getComputedStyle(el).display==='block');
      assert.equal(visible.length,1);
      assert.equal(visible[0].querySelector('strong').textContent,expected+' kg/m');
    }finally{window.close();}
  }
});
