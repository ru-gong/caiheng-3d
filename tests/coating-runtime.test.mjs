import test from 'node:test';
import assert from 'node:assert/strict';
import {Worker as Thread} from 'node:worker_threads';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import * as T from '../vendor/three/build/three.module.js';
import {createCoating} from '../coating.js';
import {measureCoating,assess} from '../coating-geometry.js';
import {evaluateCoating} from '../coating-engine.js';
import {blankDraft,maxRows} from '../coating-data.js';

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function part(id,g=new T.BoxGeometry(100,50,10)){
  const mesh=new T.Mesh(g);
  const matrix=new T.Matrix4().makeTranslation(id*190,0,0);
  return {id,name:'<img src=x>PRIVATE_'+id,raw:'HIDDEN FILE '+id,mesh,matrix,visible:true,
    cad:{kind:'solid',area:13000,material:'HIDDEN MATERIAL '+id},tris:g.index.count/3};
}
test('Dedicated background measurement transfers slices only and returns the original arrays intact',async()=>{
  const old=globalThis.Worker,active=new Set();
  let jobs=0;
  const g=new T.BoxGeometry(100,50,10,42,42,42);
  for(const a of [g.attributes.position,g.index]){
    const arr=a.array,big=new arr.constructor(arr.length+1009);
    big.fill(1945);big.set(arr,5);a.array=big.subarray(5,arr.length+5);
  }
  const oldPos=g.attributes.position.array.slice(),oldIndex=g.index.array.slice();
  const parts=[part(0,g),part(1,g)];
  try{
    globalThis.Worker=class {
      constructor(url){
        const script='import {parentPort} from "node:worker_threads";'+
          'globalThis.self={postMessage:data=>parentPort.postMessage(data)};'+
          'await import('+JSON.stringify(url.href)+');parentPort.on("message",data=>self.onmessage({data}));';
        this.t=new Thread(new URL('data:text/javascript,'+encodeURIComponent(script)));
        this.t.on('message',data=>this.onmessage?.({data}));
        this.t.on('error',()=>this.onerror?.({}));
        active.add(this.t);
      }
      postMessage(data,transfer){
        assert.equal(data.task,'measure');assert.equal(data.items.length,1);jobs++;
        const {p,i}=data.items[0];
        assert.equal(p.byteLength,p.buffer.byteLength);assert.equal(i.byteLength,i.buffer.byteLength);
        assert.deepEqual(Object.keys(data.items[0]).sort(),['i','m','p']);
        this.t.postMessage(data,transfer);
      }
      terminate(){active.delete(this.t);this.t.terminate();}
    };
    const results=await measureCoating(parts);
    assert.equal(active.size,0);assert.equal(jobs,1);assert.equal(results[0],results[1]);
    assert.equal(results[0].problem,'');assert.ok(Math.abs(results[0].area-13000)<1e-4);
    assert.deepEqual(g.attributes.position.array,oldPos);assert.deepEqual(g.index.array,oldIndex);
    const token=new AbortController();
    const task=measureCoating(parts,{signal:token.signal});token.abort();
    await assert.rejects(task,{name:'AbortError'});assert.equal(active.size,0);
    delete globalThis.Worker;
    const [fallback]=await measureCoating(parts);
    assert.match(fallback.problem,/后台/);
    assert.equal(assess(parts,[fallback,fallback]).facts[0].source,'hold');
  }finally{
    for(const t of active)t.terminate();
    if(old===undefined)delete globalThis.Worker;else globalThis.Worker=old;
  }
});

test('Capacity-size repeated instances are independently billed without repeated geometry checks',async t=>{
  const g=new T.BoxGeometry(100,50,10),parts=Array.from({length:maxRows},(_,i)=>part(i,g));
  const start=performance.now();
  const measured=await measureCoating(parts);assert.equal(new Set(measured).size,1);
  const {facts}=assess(parts,measured);
  const d=Object.assign(blankDraft(parts),{qty:'400',rateSqm:'100'});
  const r=evaluateCoating(d,facts);assert.equal(r.price.base,130*400*maxRows);
  assert.equal(r.totals.goods,maxRows*400);
  t.diagnostic(maxRows+' selected references + calculation in '+Math.ceil(performance.now()-start)+' ms');
});

const optional={skip:!process.env.INSPECT_JSDOM};
async function fixture(fn){
  const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
  const {window}=new JSDOM('<body></body>'),{document}=window;
  const before=globalThis.document,create=URL.createObjectURL,revoke=URL.revokeObjectURL;
  globalThis.document=document;
  const style=document.createElement('style');
  style.textContent=fs.readFileSync(new URL('../coating.css',import.meta.url),'utf8');document.head.append(style);
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new window.Event('close'));};
  const files=[],links=[],notices=[];
  URL.createObjectURL=blob=>{files.push(blob);return 'blob:local/'+files.length;};
  URL.revokeObjectURL=()=>{};
  window.HTMLAnchorElement.prototype.click=function(){links.push(this.download);};
  const parts=Array.from({length:9},(_,id)=>part(id));parts[1].mesh.visible=false;
  let model={parts,config:{format:'STEP',scope:{stepBranch:true}}},selected=parts.slice(0,2),marks=0;
  const tool=createCoating({getModel:()=>model,getSelected:()=>selected,notify:txt=>notices.push(txt),mark:()=>marks++});
  const q=v=>document.querySelector(v);
  const pane=k=>q('[data-co-pane="'+k+'"]'),value=k=>q('[data-co-value="'+k+'"]')?.textContent,
    action=k=>q('[data-co-action="'+k+'"]'),field=(k,i=-1)=>q('[data-co-key="'+k+'"][data-co-index="'+i+'"]');
  const click=k=>{assert.ok(action(k),k);action(k).click();};
  const edit=(k,v,i=-1)=>{
    const el=k==='process'||k==='search'?action(k):field(k,i);
    assert.ok(el,k);el.value=v;el.dispatchEvent(new window.Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));
  };
  const tab=j=>q('[data-ct-tab="'+j+'"]').click();
  async function open(){
    assert.equal(tool.open(),true);
    for(let i=0;i<200&&pane('loading')&&!pane('loading').hidden;i++)await delay(3);
    assert.ok(pane('loading')?.hidden,notices.join('/'));
  }
  try{
    await fn({tool,open,q,pane,action,value,click,edit,field,tab,parts,files,links,notices,marks:()=>marks,
      select:p=>{selected=p;},model,swap:()=>{model={...model};},window,JSDOM});
  }finally{
    tool.close();
    if(before===undefined)delete globalThis.document;else globalThis.document=before;
    URL.createObjectURL=create;URL.revokeObjectURL=revoke;window.close();
  }
}

test('UI · hidden and partial scope, masking, tax, real local downloads and sanitized public review',optional,
  ()=>fixture(async({tool,open,q,pane,action,value,click,edit,field,tab,files,links,marks,JSDOM})=>{
    await open();assert.equal(tool.saveState(),undefined);assert.equal(marks(),0);
    assert.match(pane('warnings').textContent,/隐藏/);assert.match(pane('warnings').textContent,/选读/);
    assert.equal(q('img'),null);assert.equal(value('net'),'260 cm²');assert.equal(value('lot'),'待补');
    edit('qty','100');edit('mask','percent',1);edit('percent','25',1);
    assert.equal(value('net'),'227.5 cm²');assert.equal(value('lot'),'2.275 m²');
    tab(1);assert.ok(field('redoPrice').disabled);
    for(const [k,v] of Object.entries({rateSqm:'20',tax:'13',rackMode:'pool',capacity:'12',racks:'3',rackFee:'0.5',
      batchFee:'5',yield:'96',redo:'2',redoPrice:'1',extra:'0.1',sample:'150',floor:'200',fixture:'0',source:'PRIVATE cost basis'}))edit(k,v);
    assert.match(pane('results').textContent,/475\.17/);assert.match(pane('results').textContent,/270\.50/);
    assert.ok(!field('redoPrice').disabled);assert.ok(marks()>=16);
    edit('unit','piece');assert.equal(field('ratePiece').value,'');assert.match(pane('results').textContent,/待填/);
    edit('unit','sqm');assert.equal(field('rateSqm').value,'20');
    tab(2);edit('code','ITEM-X',0);edit('note','</td><script>BAD()<\/script>',1);
    edit('acceptance','按封样 A\n按图复检');click('internal');
    assert.equal(files.length,1);assert.match(links[0],/内部/);
    const internal=await files[0].text();assert.match(internal,/PRIVATE cost basis/);assert.match(internal,/PRIVATE_0/);
    assert.match(internal,/475\.17/);assert.match(internal,/原件曲面积分/);
    click('preview');assert.ok(action('supplier').disabled);
    assert.equal(q('iframe').getAttribute('sandbox'),'');
    const text=q('iframe').srcdoc;
    assert.match(text,/ITEM-X/);assert.match(text,/2\.275 m²/);assert.ok(text.includes('按封样 A<br>按图复检'));assert.match(text,/封孔/);
    assert.doesNotMatch(text,/HIDDEN|PRIVATE|270\.50|475\.17|<script|<img|返工占首次/);
    const pub=new JSDOM(text);
    assert.equal(pub.window.document.querySelectorAll('img,script,iframe,form,link').length,0);
    assert.ok(pub.window.document.querySelectorAll('[contenteditable]').length>=11);pub.window.close();
    click('supplier');assert.equal(files.length,1);
    click('confirm');click('supplier');assert.equal(files.length,2);
    assert.equal(await files[1].text(),text);assert.doesNotMatch(links[1],/内部|PRIVATE/);
    click('back');click('preview');assert.equal(action('confirm').checked,false);click('back');
    tool.close();assert.equal(q('dialog'),null);
  }));

test('UI · grouped draft restore, process separation and invalid state rollback',optional,
  ()=>fixture(async({tool,open,action,value,click,edit,field,tab,parts,select})=>{
    await open();edit('qty','45');tab(1);edit('rateSqm','123.');
    edit('process','paint');assert.equal(field('rateSqm').value,'');assert.equal(field('qty').value,'');
    edit('qty','60');edit('rateSqm','50');
    tool.close();select([parts[2]]);await open();assert.equal(field('qty').value,'');
    edit('qty','900');tool.close();const packed=tool.saveState();
    assert.equal(packed.drafts.length,3);assert.doesNotMatch(JSON.stringify(packed),/PRIVATE|HIDDEN|"area"|"mesh"|"mm2"/);
    tool.reset();assert.equal(tool.saveState(),undefined);
    assert.equal(tool.restoreState(packed),true);
    const bad=structuredClone(packed);bad.drafts[0].rows[0].id=99999;
    assert.throws(()=>tool.restoreState(bad),/无效/);assert.deepEqual(tool.saveState(),packed);
    parts[0].cad.area=13030;select([parts[1],parts[0]]);await open();
    assert.equal(action('process').value,'paint');assert.equal(field('qty').value,'60');assert.equal(value('full'),'260.3 cm²');
    edit('process','anodize');assert.equal(field('qty').value,'45');tab(1);assert.equal(field('rateSqm').value,'123.');
    click('clear');click('cancel');assert.equal(field('rateSqm').value,'123.');
    click('clear');click('confirmEdit');assert.equal(field('rateSqm').value,'');
    assert.equal(tool.saveState().drafts.length,2);
    assert.equal(tool.restoreState(undefined),true);assert.equal(tool.saveState(),undefined);
  }));

test('UI · missing area correction, default propagation and paging do not change selected scope',optional,
  ()=>fixture(async({tool,open,q,pane,action,value,click,edit,field,tab,parts,select})=>{
    select(parts);parts[8].cad.kind='surface';delete parts[6].cad.area;
    await open();edit('qty','10');tab(1);edit('rateSqm','20');
    assert.equal(value('lot'),'待补');assert.match(pane('results').textContent,/P009/);
    click('fix');assert.ok(field('full',8));assert.equal(q('[data-co-details="8"]').open,true);
    edit('full','130',8);assert.equal(value('lot'),'待补');edit('evidence','受控图纸确认',8);
    assert.equal(value('lot'),'1.17 m²');click('prev');
    edit('mask','percent',0);edit('percent','20',0);click('copy');click('confirmEdit');
    assert.equal(value('lot'),'0.936 m²');
    assert.match(pane('results').textContent,/原件面积与体积/);
    edit('search','P009');await delay(160);
    assert.equal(pane('list').childElementCount,1);assert.equal(field('full',8).value,'130');
    assert.equal(field('percent',8).value,'20');assert.ok(action('next').disabled);
    assert.equal(tool.saveState().drafts[0].rows.length,9);
    click('preview');const s=q('iframe').srcdoc;
    assert.match(s,/P001/);assert.match(s,/P009/);assert.doesNotMatch(s,/受控图纸确认/);
  }));

test('UI · close, cancellation and late source/selection changes cannot export stale assumptions',optional,
  ()=>fixture(async({tool,open,q,action,value,click,parts,files,select,notices,swap})=>{
    select([]);assert.equal(tool.open(),false);
    select([parts[0]]);assert.equal(tool.open(),true);tool.close();await delay(8);
    assert.equal(q('dialog'),null);await open();click('preview');click('confirm');
    parts[0].cad.area=13010;click('supplier');
    assert.equal(files.length,0);assert.match(value('status'),/变化/);assert.equal(value('full'),'130.1 cm²');
    click('preview');assert.ok(action('supplier').disabled);click('confirm');
    select([parts[1]]);click('supplier');assert.equal(files.length,0);assert.match(notices.at(-1),/选件/);
    await open();parts[1].matrix.makeScale(2,2,2);click('internal');assert.equal(files.length,0);assert.equal(q('dialog'),null);
    await open();swap();click('internal');assert.equal(files.length,0);assert.equal(q('dialog'),null);
  }));


test('Guide example matches the engine at both endpoints, different billing bases and mixed or dedicated racks',optional,()=>{
  const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
  const file=fs.readFileSync(new URL('../coating-guide.html',import.meta.url),'utf8');
  const dom=new JSDOM(file,{runScripts:'dangerously'}),{window}=dom;
  try{
    const doc=window.document,id=k=>doc.getElementById(k);
    for(const anchor of doc.querySelectorAll('a[href]')){
      const url=anchor.getAttribute('href');
      if(url.startsWith('#'))assert.ok(doc.querySelector(url));
      else assert.ok(fs.existsSync(new URL('../'+url,import.meta.url)));
    }
    const parts=[0,1].map(n=>part(n));
    const d=Object.assign(blankDraft(parts),{rateSqm:'50',yield:'96',redo:'2',redoPrice:'0',capacity:'12',racks:'3'});
    d.rows[1].mask='percent';
    for(const qty of [1,100,400])for(const mask of [0,25,95])for(const mode of ['split','pool'])for(const base of ['good','start']){
      id('q').value=d.qty=String(qty);id('p').value=d.rows[1].percent=String(mask);
      id('bill').value=base;id('group').value=mode;
      id('q').dispatchEvent(new window.Event('input'));
      d.rackMode=mode==='split'?'separate':'pool';d.bill=base==='good'?'goods':'starts';
      const res=evaluateCoating(d,[{id:0,mm2:13000},{id:1,mm2:13000}]);
      assert.equal(parseFloat(id('area').textContent),res.totals.billedArea/10000);
      assert.equal(parseInt(id('racks').textContent),res.racks.racks);
      assert.equal(parseInt(id('batches').textContent),res.racks.batches);
    }
  }finally{window.close();}
});


test('A saved STEP integral cannot silently turn into mesh or history pricing when the drawing is reopened',optional,
  ()=>fixture(async({tool,open,select,parts,field,tab,edit,click,q,action,pane,value,files})=>{
    select([parts[0]]);
    await open();edit('qty','100');tab(1);edit('rateSqm','100');
    const saved=tool.saveState();
    assert.deepEqual(saved.drafts[0].refs,[['integral',130000000]]);
    tool.close();delete parts[0].cad.area;parts[0].cad.recordedArea=13010;
    tool.restoreState(saved);await open();
    assert.equal(value('net'),'待复核');
    assert.equal(value('lot'),'待补');assert.match(value('changes'),/上次采用 STEP 曲面积分/);
    assert.ok(action('acceptReadings').hidden);assert.ok(q('[data-co-details="0"]').open);
    edit('qty','125');assert.ok(action('acceptReadings').hidden);
    tab(1);assert.doesNotMatch(pane('results').textContent,/¥130\.00/);
    click('internal');
    const blocked=await files[0].text();
    assert.match(blocked,/暂停/);assert.match(blocked,/原件曲面积分 130 cm² → 原图记录 130\.1 cm²/);
    click('preview');assert.match(pane('review').textContent,/待补/);assert.doesNotMatch(q('iframe').srcdoc,/130\.1|130\.0|上次采用/);
    click('back');tab(0);edit('full','140',0);assert.equal(value('lot'),'待补');
    edit('evidence','复核依据',0);assert.equal(value('lot'),'1.75 m²');
    edit('full','',0);assert.equal(value('lot'),'待补');
    tool.close();parts[0].cad.area=13002;parts[0].cad.areaHold=true;await open();
    assert.equal(value('lot'),'待补');assert.match(pane('editor').textContent,/复核未通过/);
    tool.close();delete parts[0].cad.areaHold;await open();
    assert.equal(value('full'),'130.02 cm²');assert.ok(!action('acceptReadings').hidden);
    click('acceptReadings');assert.ok(pane('changes').hidden);
    assert.equal(field('qty').value,'125');assert.deepEqual(tool.saveState().drafts[0].refs,[['integral',130020000]]);
  }));

