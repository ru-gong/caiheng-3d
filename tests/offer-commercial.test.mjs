import test from 'node:test';
import assert from 'node:assert/strict';
import {example,compare,crossover} from '../offer-engine.js';
import {scanText,offerHTML,offerCSV} from '../offer-output.js';

test('回本扫描先低后高或末段缺少可比金额时，页面和内部表都应显示实际终点',()=>{
 for(const gap of [false,true]){
  const book=example(),base=book.offers[0];
  Object.assign(base,{moq:'1',multiple:'1',tiers:[{from:'1',unit:'10'},{from:'100',unit:gap?'0.000001':'5'}]});
  book.offers=[base,{...base,supplier:'虚构乙',tiers:[{from:'1',unit:'8'}]}];
  const [x,y]=compare(book).audits, result=crossover(x,y,1000),scan={index:1,result};
  assert.equal(result.first,1);assert.equal(result.sustained,null);
  assert.equal(result.last.sign,gap?null:1);assert.equal(result.last.from,100);
  for(const text of [scanText(scan,0),offerHTML(book,{scan}),offerCSV(book,{scan})]){
   assert.match(text,/1 组首次不高于基准/);
   assert.match(text,gap?/扫描上限处暂无可比金额/:/至上限已再次高于基准/);
  }
 }
});

import {newBook} from '../offer-engine.js';
import {mapPaste,parsePaste,planAppend} from '../offer-paste.js';
test('手动映射的阶梯、MOQ、整包和止摊列也检查数量单位，按整组报价不改变原文',()=>{
 const parts=[{id:0,name:'左'},{id:1,name:'右'}],book=newBook(parts);
 for(const [heading,column] of [['阶梯起量（件）','from'],['起量（公斤）','from'],['MOQ（箱）','moq'],['MOQ (PCS)','moq'],['整包倍数（只）','multiple'],['模具止摊量（个）','moldEnd'],['检具止摊量（根）','gaugeEnd'],['单价（元/根）','unit']]){
  const extra=!['from','unit'].includes(column);
  const headers=['供应商',column==='from'?heading:'起量',column==='unit'?heading:'单价',...extra?[heading]:[]];
  const keys=['supplier','from','unit',...extra?[column]:[]];
  const parsed=parsePaste(headers.join('\t')+'\n虚构一\t100\t42'+(extra?'\t50':''));
  const result=mapPaste(parsed,keys,book);
  assert.ok(result.errors.length,heading);
  assert.throws(()=>planAppend(book,result,[0],true,true));
 }
 const table=parsePaste('供应商\t起量（件）\t单价（元/件）\tMOQ（件）\n虚构一\t100\t42\t10');
 const ok=mapPaste(table,['supplier','from','unit','moq'],newBook([parts[0]]));
 assert.deepEqual(ok.errors,[]);assert.equal(ok.items[0].q.moq,'10');
});

import {newQuote,saveOffers,readOffers} from '../offer-engine.js';
import {requestScope,rfqCodec} from '../rfq-codec.js';
import {activePacket,issuePlan,appendReply,reviewRemoved} from '../rfq-engine.js';
import {createOffers} from '../offer.js';
const items=[{id:0,name:'左框'},{id:1,name:'右框'}];
function setup(adopt=false,extra={}){
 const packet={token:'a'.repeat(32),request:{version:'R1',unit:'1 套',spec:'演练件',quantities:['100'],delivery:'按套到货',questions:'',deadline:'2099-12-30T12:00',...extra}};
 const book=newBook(items),now=Date.parse('2026-12-21T02:30:00Z');
 book.date='2026-12-21';
 Object.assign(book,issuePlan(book,packet,adopt,now));
 const quote={...newQuote(),supplier:'虚构甲厂',code:'M-01',process:'车铣',scope:'match',source:'模拟报价单',quoted:'2026-12-20',
  valid:'2099-12-31',terms:'到厂',risk:'供方反馈待确认',taxMode:'net',tax:'13',moq:'1',multiple:'1',quality:'accepted',
  tiers:[{from:'1',unit:'8.32'}],pack:'0',freight:'0',mold:'none',gauge:'none',sample:'0',sampleDays:'1',leadDays:'2'};
 const data={...packet,id:'b'.repeat(32),schema:rfqCodec.schema,quote,detail:{deviation:'',evidence:'模拟凭证',answer:''}};
 const {rfq,offers}=appendReply(book,data,true,true,now);
 Object.assign(book,{rfq,offers,qty:'100'});
 book.offers[0].scope='match';
 return {packet,book,data,now};
}
const state=b=>saveOffers(new Map([['0,1',b]]));
test('回执供方或方案号与原文不符时，不能替其他报价计价。内部表标明供方自报身份及原凭证',()=>{
 for(const field of ['supplier','code']){
  const {book,data}=setup(true);
  const q=book.offers[0];q[field]='新的身份';q.source='其他凭证';
  const next=readOffers(state(book),items).get('0,1');
  const {primary,audits}=compare(next);
  assert.equal(audits[0].ready,false);
  assert.equal(primary[0].net,undefined);assert.equal(primary[0].diff,null);
  for(const text of [offerHTML(next),offerCSV(next)]){
   assert.match(text,/回执身份不符/);assert.ok(text.includes(data.quote.supplier));assert.ok(text.includes(data.quote.code));assert.ok(text.includes(data.quote.source));
  }
  q[field]=data.quote[field];assert.equal(compare(book).primary[0].net,83200);
 }
});
test('登记时空白范围只能补回公开询价边界，不能改版套用，超长规格以原始轮次标识关联',()=>{
 for(const extra of [{},{spec:'演练件'.repeat(160)}]){
  const {book,packet,data,now}=setup(false,extra);
  const round=book.rfq.rounds[0];
  assert.equal(round.scope,'');assert.equal(compare(book).audits[0].ready,false);
  book.spec='改成 R2 一箱 10 个';
  assert.equal(compare(book).primary[0].net,undefined);assert.throws(()=>activePacket(book),/已改/);
  book.spec=requestScope(round);assert.ok(book.spec.length<=500);
  assert.equal(compare(book).audits[0].ready,true);
  const restored=readOffers(state(book),items).get('0,1');
  assert.deepEqual(activePacket(restored),packet);assert.equal(compare(restored).primary[0].net,83200);
  assert.equal(restored.rfq.rounds[0].scope,'');
  restored.offers=[newQuote()];assert.equal(reviewRemoved(restored,data.id,now).start,0);
 }
});
test('同名、同数量和相同手报报价的两组内部 CSV 可以根据实例号区分，虚构演示不引用真实成员',()=>{
 const b=example();b.ids=[0,1,2,4];
 const other={...b,ids:[0,1,2,5]};
 assert.notEqual(offerCSV(b),offerCSV(other));
 assert.match(offerCSV(b),/#0 至 #2、#4/);
 assert.doesNotMatch(offerCSV(b,{demo:true}),/#0 至 #2/);
});
import {JSDOM} from './optional-dom.mjs';
test('比价页只能向空白范围带入登记信息，重核范围前不能用价差，旧回执原文不变', {skip:!JSDOM},()=>{
 const {book,packet}=setup();
 const dom=new JSDOM('<!doctype html><body></body>'),w=dom.window,prior=globalThis.document;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false};
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 globalThis.document=w.document;
 const offers=createOffers({getParts:()=>items,getSelected:()=>items});
 const pick=key=>document.querySelector('[data-do="'+key+'"]');
 const read=()=>offers.saveState().books[0];
 try{
  offers.restoreState(state(book));offers.open();
  pick('scope').click();pick('adopt-scope').click();
  assert.equal(read().spec,requestScope(packet));
  assert.equal(read().qty,'100');assert.equal(read().offers[0].scope,'');assert.deepEqual(read().rfq,book.rfq);
  const spec=document.querySelector('[data-field="spec"]');
  spec.value='其他范围 R2';spec.dispatchEvent(new w.Event('input',{bubbles:true}));
  pick('adopt-scope')?.click();
  assert.equal(read().spec,'其他范围 R2');assert.equal(compare(read()).primary[0].net,undefined);
 }finally{offers.reset();w.close();globalThis.document=prior}
});

test('英文 SET 和 Minimum 不应误判为吨或米，表头含倍数、箱装或长度面积时不能直接按组计价',()=>{
 for(const n of [1,2]){
  const book=newBook(items.slice(0,n));
  function map(moq,unit='单价 (CNY/SET)'){
   const t=parsePaste('供应商\t起量\t'+unit+'\t'+moq+'\t计价单位\n虚构一\t100\t42\t10\tSET');
   return mapPaste(t,['supplier','from','unit','moq','measure'],book);
  }
  for(const h of ['MOQ(SET)','Minimum','MOQ（套）']){
   const result=map(h);
   assert.deepEqual(result.errors,[],h);
   assert.deepEqual(result.items[0].errors,[],h);
   assert.equal(result.items[0].q.moq,'10');
  }
  for(const h of ['MOQ(10套)','MOQ(1000pcs)','MOQ(100件)','MOQ (pair)','MOQ (m)','最小起订量(cm²)','Minimum (T)','MOQ(箱)']){
   assert.ok(map(h).errors.length,h);
  }
  for(const h of ['千片价','100组价','每盒单价','单价 (CNY/BOX)','单价(元/cm)','单价(元/cm²)']){
   assert.ok(map('MOQ',h).errors.length,h);
  }
  assert.equal(!!map('MOQ (PCS.)').errors.length,n>1);
 }
});

test('同名组合含相同的开头与末件，显示中间不同的实例，切换后内部询价页跟随对应组',{skip:!JSDOM},()=>{
 const dom=new JSDOM('<!doctype html><body></body>'),w=dom.window,prior=globalThis.document;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false};
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 globalThis.document=w.document;
 const parts=Array.from({length:10},(_,id)=>({id,name:'垫片'}));
 const groups=[[0,1,2,4,7],[0,1,2,6,7],[0,1,2,4,8],[0,1,2,4,8,9]];
 const books=new Map(groups.map(ids=>[ids.join(','),newBook(ids.map(id=>parts[id]))]));
 const offers=createOffers({getParts:()=>parts,getSelected:()=>[]});
 try{
  offers.restoreState(saveOffers(books));offers.open();
  const select=document.querySelector('[data-of="books"]'),labels=[...select.options].map(o=>o.textContent);
  assert.equal(new Set(labels).size,groups.length);assert.match(labels[0],/第 4 件 #4、第 5 件 #7/);
  assert.match(labels[1],/第 4 件 #6/);assert.match(labels[2],/第 4 件 #4、第 5 件 #8/);
  select.value='1';select.dispatchEvent(new w.Event('change',{bubbles:true}));
  document.querySelector('[data-do="rfq"]').click();
  assert.match(document.querySelector('[data-rf="name"]').textContent,/第 4 件 #6/);
  for(const field of document.querySelectorAll('[data-public]'))assert.equal(field.value,'');
 }finally{offers.reset();w.close();globalThis.document=prior}
});
