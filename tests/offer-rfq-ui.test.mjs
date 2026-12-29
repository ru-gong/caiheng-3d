import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newBook,newQuote} from '../offer-engine.js';
import {rfqCodec as c} from '../rfq-codec.js';
import {issuePlan,readReply,reviewReply} from '../rfq-engine.js';
import {supplierHTML} from '../rfq-supplier.js';
import {openRfq} from '../rfq.js';

import {JSDOM} from './optional-dom.mjs';
function setup(){
 const packet={token:'1'.repeat(32),request:{spec:'演练外壳 A & B',version:'S1',unit:'1 套',quantities:['100'],
  delivery:'按套到货',questions:'交付检验记录',deadline:'2099-03-30T16:00'}};
 const quote={...newQuote(),supplier:'虚构报价厂甲',code:'示例-01',scope:'match',process:'机加工',source:'模拟单号',quoted:'2025-01-01',
  valid:'2099-03-31',terms:'演练交货',risk:'待核毛刺',taxMode:'net',tax:'13',moq:'10',multiple:'5',quality:'accepted',
  tiers:[{from:'10',unit:'8.32'}],pack:'0.1',freight:'0',mold:'none',gauge:'none',sample:'0',sampleDays:'1',leadDays:'2'};
 const detail={deviation:'',evidence:'模拟检验单号',answer:'拟随货交付'};
 const data={...packet,id:'2'.repeat(32),schema:c.schema,quote,detail};
 const book=newBook([{id:0,name:'不允许外发图名'}]);
 Object.assign(book,issuePlan(book,packet,true));
 return {book,packet,data};
}
test('回收页会作废旧预览，拖入多份、延迟读完和乱码都不能误追加', {skip:!JSDOM}, async()=>{
 const {book,data}=setup();
 const dom=new JSDOM('<body><div id="mount"></div></body>');
 const w=dom.window;
 const oldDocument=globalThis.document;
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 globalThis.document=w.document;
 const mount=w.document.getElementById('mount');
 let result;
 const destroy=openRfq({el:mount,book,record(){},finish:next=>result=next,saveFile(){}});
 const get=k=>mount.querySelector('[data-rf="'+k+'"]');
 const click=k=>mount.querySelector('[data-rfa="'+k+'"]').click();
 const file={name:'测试回执.json',size:5000,text:async()=>JSON.stringify(data)};
 const drop=async files=>{
  const evt=new w.Event('drop',{bubbles:true,cancelable:true});
  Object.defineProperty(evt,'dataTransfer',{value:{files}});
  mount.querySelector('.rfq').dispatchEvent(evt);
  await new Promise(resolve=>setTimeout(resolve,0));
 };
 try{
  await drop([file]);assert.ok(get('verified'));
  get('verified').click();get('warn')?.click();
  await drop([file,file]);
  assert.match(get('message').textContent,/一份/);
  assert.equal(get('verified'),null);assert.equal(result,undefined);
  let release;
  await drop([{...file,text:()=>new Promise(resolve=>release=resolve)}]);
  await drop([file,file]);release(JSON.stringify(data));await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(get('verified'),null);
  const broken={...file,text:async()=>JSON.stringify(data).replace('虚构','\ufffd')};
  await drop([broken]);assert.equal(get('verified'),null);
  await drop([file]);get('verified').click();get('warn')?.click();click('append');
  assert.equal(result.offers[0].receipt,data.id);
  assert.equal(result.offers[0].scope,'');
  assert.equal(result.rfq.rounds[0].replies.length,1);
 }finally{destroy();dom.window.close();globalThis.document=oldDocument}
});
test('独立供方页面填报、核对、下载、回读均离线完成，未下载时提醒离开', {skip:!JSDOM}, async()=>{
 const {packet,data,book}=setup();
 const html=supplierHTML(packet);
 assert.doesNotMatch(html,/不允许外发图名|模拟单号|虚构报价厂甲/);
 let file,filename;
 const dom=new JSDOM(html,{runScripts:'dangerously',beforeParse(w){
  w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.Blob=Blob;w.setTimeout=()=>1;
  w.URL.createObjectURL=f=>{file=f;return 'blob:reply'};
  w.HTMLAnchorElement.prototype.click=function(){filename=this.download};
 }});
 const w=dom.window,d=w.document;
 const type=(k,v)=>{
  const field=d.querySelector('[data-field="'+k+'"]');field.value=v;
  field.dispatchEvent(new w.Event('input',{bubbles:true}));field.dispatchEvent(new w.Event('change',{bubbles:true}));
 };
 const event=()=>{const e=new w.Event('beforeunload',{cancelable:true});w.dispatchEvent(e);return e.defaultPrevented};
 try{
  assert.equal(event(),false);type('supplier',data.quote.supplier);assert.equal(event(),true);
  for(const [k,v] of Object.entries({...data.quote,...data.detail}))if(typeof v==='string'&&v)type(k,v);
  type('from-0','10');type('unit-0','8.32');
  d.getElementById('review').click();assert.ok(!d.getElementById('preview').hidden,d.getElementById('status').textContent);
  d.getElementById('approved').click();d.getElementById('save').click();
  assert.ok(file);assert.match(filename,/报价回执.+\.json/);assert.equal(event(),false);
  const received=readReply(await file.text());
  assert.deepEqual(received.quote,data.quote);
  assert.equal(reviewReply(book,received).totals[0].net,84200);assert.doesNotMatch(html,/localStorage|sessionStorage|XMLHttpRequest|fetch\(/);
  type('unit-0','8.33');assert.equal(event(),true);assert.equal(d.getElementById('save').disabled,true);
 }finally{dom.window.close()}
});

test('历史页只在本轮报价已移除时提供预览恢复，确认前不写入', {skip:!JSDOM}, async()=>{
 const {book,data}=setup();book.rfq.rounds[0].replies=[data];
 const dom=new JSDOM('<body><div id="mount"></div></body>'),w=dom.window,oldDocument=globalThis.document;
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 globalThis.document=w.document;
 const mount=w.document.getElementById('mount');
 let result;
 const destroy=openRfq({el:mount,book,record(){},finish:next=>result=next,saveFile(){}});
 const action=k=>mount.querySelector('[data-rfa="'+k+'"]');
 try{
  action('history').click();action('recover').click();
  assert.match(mount.textContent,/从原回执恢复/);
  assert.equal(action('append').disabled,true);assert.equal(result,undefined);
  mount.querySelector('[data-rf="verified"]').click();mount.querySelector('[data-rf="warn"]')?.click();
  action('append').click();
  assert.equal(result.recovered,true);
  assert.equal(result.rfq.rounds[0].replies.length,1);
  assert.equal(result.offers[0].receipt,data.id);
 }finally{destroy();dom.window.close();globalThis.document=oldDocument}
});
