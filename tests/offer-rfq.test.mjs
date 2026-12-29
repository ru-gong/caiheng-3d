// Small deterministic fixtures only. No browser, network or filesystem needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {newBook,newQuote,readOffers,saveOffers,audit} from '../offer-engine.js';
import {rfqCodec as c} from '../rfq-codec.js';
import {requestFrom,activePacket,scopeDraft,issuePlan,readReply,reviewReply,appendReply} from '../rfq-engine.js';
import {supplierHTML} from '../rfq-supplier.js';

const now=Date.parse('2026-01-12T00:00:00Z');
const parts=[{id:0,name:'禁止外发的私有图名'},{id:1,name:'第二张图'}];
function setup(){
 const request=requestFrom({spec:'虚构支架 & 附件',version:'V2',unit:'1 件',quantities:'100、200、500',delivery:'每档一次下单',
  questions:'如何验收？',deadline:'2026-01-20T16:30'});
 const packet={token:'a'.repeat(32),request};
 const quote={...newQuote(),supplier:'模拟工厂',code:'Q-1',scope:'match',process:'挤压加机加工',terms:'到厂结算',
  source:'演练报价 1',quoted:'2026-01-01',valid:'2026-01-31',taxMode:'net',tax:'13',quality:'accepted',moq:'100',
  multiple:'20',tiers:[{from:'100',unit:'10'},{from:'500',unit:'8'}],pack:'0.5',freight:'100',freightTax:'custom',freightRate:'9',
  mold:'cap',moldMoney:'1',moldEnd:'200',gauge:'extra',gaugeMoney:'300',sample:'100',sampleDays:'7',leadDays:'20',risk:'需核对色差'};
 const detail={deviation:'',evidence:'首件记录',answer:'以双方签署的限度样为准。'};
 const data={schema:c.schema,id:'b'.repeat(32),...packet,quote,detail};
 const book={...newBook(parts.slice(0,1)),date:'2026-01-12'};
 Object.assign(book,issuePlan(book,packet,true,now));
 return {book,packet,data};
}

test('Only the public request enters the standalone file; foreign, markup and unknown fields are blocked',()=>{
 const {book,packet}=setup();
 book.title='内部图名 XYZ';book.offers[0].supplier='不允许带出的供应商';book.ref={price:'765432.77'};book.spec='内部成本估价';
 const r=requestFrom({...book,...packet.request,quantities:'１００ ２００、５００'});
 assert.deepEqual(r,packet.request);
 const html=supplierHTML(packet);
 assert.match(html,/虚构支架 &amp; 附件/);
 assert.doesNotMatch(html,/禁止外发|内部图名|765432\.77|内部成本估价|不允许带出的供应商|fetch\s*\(|localStorage|https?:\/\//);
 assert.match(html,/default-src 'none'/);assert.match(html,/connect-src 'none'/);
 assert.equal((html.match(/<script /g)||[]).length,1);
 const nonce=html.match(/script-src 'nonce-([a-f0-9]+)'/)[1];
 assert.ok(html.includes('<script nonce="'+nonce+'">'));
 assert.throws(()=>supplierHTML({...packet,book}));
 assert.throws(()=>supplierHTML({token:packet.token,request:{...packet.request,targetPrice:'888'}}));
 for(const s of ['</script><script>alert(1)</script>','<img src=x onerror=alert(1)>','X\u202eZ','\u0000']){
  assert.throws(()=>supplierHTML({token:packet.token,request:{...packet.request,unit:s}}));
 }
});

test('Issue requires an unexpired Beijing deadline and explicit order quantities, without mutating the book',()=>{
 const {book,packet}=setup();
 assert.equal(c.cutoff(packet.request.deadline),Date.parse('2026-01-20T08:30Z'));
 assert.throws(()=>issuePlan(book,packet,false,Date.parse('2026-01-20T08:30Z')),/截止时间/);
 assert.throws(()=>issuePlan(book,packet,false,now),/重复/);
 for(const quantities of ['','100、1','100、100','0','1e6','1,000','1.5','100000001']){
  assert.throws(()=>requestFrom({...packet.request,quantities}));
 }
 assert.equal(scopeDraft(book,packet),null);
 const clean=newBook(parts);
 assert.deepEqual(issuePlan(clean,packet,false,now).rfq.rounds[0].scope,'');
 assert.equal(clean.rfq,undefined);assert.equal(clean.qty,'');
 assert.equal(scopeDraft(clean,packet).qty2,'200');
});

test('Validated response retains whole-order tiers, capped amortization, tax and non-recurring charges',()=>{
 const {book,data}=setup();
 const preview=reviewReply(book,data,now);
 assert.equal(preview.start,0);assert.equal(preview.incoming.scope,'');
 assert.equal(preview.totals[0].net,155000);
 assert.equal(preview.totals[2].net,445000);
 assert.equal(preview.totals[2].paid,500);
 assert.ok(audit(book,preview.incoming).holds.some(h=>h.key==='scope'));
 assert.equal(book.rfq.rounds[0].replies.length,0);
 assert.throws(()=>appendReply(book,data,false,true,now));
 const plan=appendReply(book,data,true,true,now);
 assert.equal(plan.offers.length,1);assert.equal(plan.rfq.rounds[0].replies.length,1);
 assert.equal(plan.offers[0].supplier,data.quote.supplier);
 plan.offers[0].supplier='内部联系人修改';assert.notEqual(plan.offers[0].supplier,data.quote.supplier);
 assert.equal(plan.rfq.rounds[0].replies[0].quote.supplier,data.quote.supplier);
});

test('Existing nonblank records cannot be overwritten and cap prevents partial imports',()=>{
 const {book,data}=setup();
 book.offers[0].risk='内部留存';
 const plan=appendReply(book,data,true,true,now);
 assert.equal(plan.start,1);assert.equal(plan.offers[0].risk,'内部留存');assert.equal(plan.offers.length,2);
 book.offers=Array.from({length:12},()=>newQuote());
 assert.throws(()=>reviewReply(book,data,now),/12/);
});

test('Conflicting version, identifier, scope, deadline and demand boundaries fail closed',()=>{
 const {book,data}=setup();
 const mutators=[
  d=>d.request.version='其他版',d=>d.request.spec='不同',d=>d.request.unit='2 件',
  d=>d.request.delivery='其他地点',d=>d.request.questions='',d=>d.request.quantities[0]='99',
  d=>d.request.deadline='2026-01-20T16:31',d=>d.token='c'.repeat(32)
 ];
 for(const change of mutators){const d=structuredClone(data);change(d);assert.throws(()=>reviewReply(book,d,now),/不一致/)}
 book.spec+=' 修改';assert.throws(()=>activePacket(book),/已改/);assert.throws(()=>reviewReply(book,data,now),/已改/);
});

test('Stale or hidden inputs, unsupported values and incomplete terms cannot bypass validation',()=>{
 const {data}=setup();
 for(const patch of [{tax:'0.123'},{tax:'-1'},{taxMode:'__proto__'},{quality:'constructor'},{pass:'100'},{supplier:''},
  {code:'a\u0000b'},{process:'<iframe>'},{source:'x'.repeat(181)},{valid:'2025-12-31'},{quoted:'2026-02-30'},
  {moq:'0'},{multiple:'2.5'},{mold:'none'},{moldEnd:''},{gaugeMoney:'0'},{sample:''},{sampleDays:''},{pack:' '},
  {leadDays:'1.5'},{freightTax:''},{freightRate:'0x11'},{extra:'unknown'},{risk:' '},{quality:'delivered',pass:'0'},
  {scope:'deviation'},{tiers:[]},{tiers:[{from:'101',unit:'8'}]},{tiers:[{from:'100',unit:'1'}]},
  {tiers:[{from:'100',unit:'10'},{from:'100',unit:'8'}]}]){
  assert.throws(()=>c.check({...data,quote:{...data.quote,...patch}}),JSON.stringify(patch));
 }
 for(const patch of [{deviation:'偏差'},{answer:''},{evidence:''},{answer:'</script>'}]){
  assert.throws(()=>c.check({...data,detail:{...data.detail,...patch}}));
 }
});

test('Scope deviations, expiry, unusual tax rates and same-name suppliers require visible acknowledgement',()=>{
 const {book,data}=setup();
 data.quote.scope='deviation';data.detail.deviation='替代材料';data.quote.tax='0.13';data.quote.valid='2026-01-05';
 book.offers[0].supplier=' 模 拟 工 厂 ';
 const preview=reviewReply(book,data,now);
 assert.equal(preview.incoming.scope,'deviation');
 for(const term of ['偏差','1%','有效期','同名'])assert.match(preview.warnings.join(' '),new RegExp(term));
 assert.throws(()=>appendReply(book,data,true,false,now),/风险提示/);
 assert.equal(appendReply(book,data,true,true,now).start,1);
});

test('Duplicate replies, re-numbered duplicates and prior-round returns cannot be appended again',()=>{
 const {book,data,packet}=setup();
 const plan=appendReply(book,data,true,true,now);
 book.rfq=plan.rfq;book.offers=plan.offers;
 assert.throws(()=>reviewReply(book,data,now),/已登记/);
 const second=structuredClone(data);second.id='c'.repeat(32);
 assert.throws(()=>reviewReply(book,second,now),/方案编号/);
 second.quote.code='Q-2';assert.throws(()=>reviewReply(book,second,now),/重复/);
 second.quote.tiers[0].unit='12';
 assert.ok(reviewReply(book,second,now).warnings.some(w=>w.includes('同名')));
 Object.assign(book,issuePlan(book,{...packet,token:'d'.repeat(32)},false,now));
 assert.throws(()=>reviewReply(book,second,now),/不一致/);
});

test('Only the original offline JSON format is accepted; duplicate keys and wrong schemas are rejected',()=>{
 const {data}=setup();
 const text=JSON.stringify(data,null,2);
 assert.deepEqual(readReply('\ufeff'+text.replaceAll('\n','\r\n')),data);
 assert.throws(()=>readReply(text.replace('"quote": {','"quote": {"supplier":"A",')),/重复键/);
 assert.throws(()=>readReply(text.replace(data.schema,'caiheng.reply.v1')));
 assert.throws(()=>readReply(text.replace('"detail": {','"detail": {"__proto__":{},')));
 assert.throws(()=>readReply(' '.repeat(120001)));
});

test('Optional RFQ records round trip in old and new offer drafts and reject forged nested records',()=>{
 const {book,data}=setup();
 const plan=appendReply(book,data,true,true,now);
 book.rfq=plan.rfq;book.offers=plan.offers;
 const legacy=newBook([parts[1]]);
 const state={version:1,books:[book,legacy]};
 assert.deepEqual(saveOffers(readOffers(state,parts)),state);
 for(const change of [
  item=>item.request.unit='wrong',item=>item.token='0',item=>item.scope=null,
  item=>item.replies.push(item.replies[0]),item=>item.replies[0].quote.tiers[0].unit='-9',
  item=>item.replies[0].request.version='V8',item=>item.replies[0].id=item.token,item=>item.bad=1
 ]){
  const copy=structuredClone(state);change(copy.books[0].rfq.rounds[0]);
  assert.throws(()=>readOffers(copy,parts));
 }
 const duplicate=structuredClone(state);duplicate.books[1].rfq=structuredClone(book.rfq);
 assert.throws(()=>readOffers(duplicate,parts));
});

test('跨版本和单位后的旧回执保留来源，原始记录、手填方案和新版回收分开',async()=>{
 const {compare}=await import('../offer-engine.js');
 const {offerCSV,offerHTML}=await import('../offer-output.js');
 const {book,data,packet}=setup();
 const first=appendReply(book,data,true,true,now);
 Object.assign(book,{rfq:first.rfq,offers:first.offers});
 const old=book.offers[0];old.scope='match';
 const independent=structuredClone(data.quote);independent.code='手填';
 book.offers.push(independent);
 assert.equal(compare(book).audits[0].ready,true);
 const next={token:'d'.repeat(32),request:{...packet.request,unit:'1 箱，每箱 10 件',version:'V3'}};
 const changed=issuePlan(book,next,false,now);
 assert.equal(old.scope,'match');assert.equal(independent.scope,'match');
 Object.assign(book,changed);
 assert.deepEqual(book.offers.map(q=>q.scope),['','']);
 book.offers[0].scope='match';
 book.offers[0].source='人工重写的说明';
 const check=compare(book);
 assert.equal(check.audits[0].ready,false);
 assert.ok(check.audits[0].trace.edited);
 assert.match(check.audits[0].trace.label,/第 1 轮.*V2.*1 件.*仅存查/);
 assert.ok(check.primary[0].error);assert.equal(check.primary[0].net,undefined);
 assert.equal(check.primary[1].diff,null);assert.equal(check.primary[1].net,155000);
 assert.match(offerCSV(book),/旧轮回执仅存查/);assert.match(offerHTML(book),/旧轮回执仅存查/);
 const saved={version:1,books:[book]},copy=readOffers(saved,parts).get('0');
 assert.equal(compare(copy).primary[0].net,undefined);
 assert.equal(copy.rfq.rounds[0].replies[0].quote.source,data.quote.source);
 const newData=structuredClone({...data,...next,id:'e'.repeat(32)});
 newData.quote.code='报价-新';newData.quote.tiers[0].unit='100';
 const plan=appendReply(copy,newData,true,true,now);
 const mixed={...copy,offers:plan.offers,rfq:plan.rfq};
 assert.ok(compare(mixed).primary[2].net>0);assert.equal(compare(mixed).audits[2].trace.same,true);
 for(const id of [undefined,'','1'.repeat(32),null,{},'__proto__']){
  const malformed=structuredClone(saved);malformed.books[0].offers[0].receipt=id;
  assert.throws(()=>readOffers(malformed,parts));
 }
});
test('同口径后续轮次可复核原报价，旧底稿凭证后缀可找回准确来源',async()=>{
 const {compare}=await import('../offer-engine.js');
 const {book,data,packet}=setup(),first=appendReply(book,data,true,true,now);
 Object.assign(book,{rfq:first.rfq,offers:first.offers});
 delete book.offers[0].receipt;
 book.offers[0].scope='match';
 const restored=readOffers({version:1,books:[book]},parts).get('0');
 assert.equal(restored.offers[0].receipt,data.id);
 const later={token:'c'.repeat(32),request:{...packet.request,quantities:['500','1000'],deadline:'2026-01-21T16:30'}};
 Object.assign(restored,issuePlan(restored,later,false,now));
 const result=compare(restored);
 assert.equal(result.audits[0].ready,true);assert.equal(result.audits[0].trace.historical,true);
 assert.ok(result.audits[0].alerts.some(item=>item.text.includes('历史轮次')));
 assert.equal(result.primary[0].net,155000);
});
test('千分位不会被拆成两个询价档，尾零与不可见空格不能绕过重复回收核对',()=>{
 const {book,data,packet}=setup();
 for(const v of ['1,500','１，５００','100,500','100、1,500'])
  assert.throws(()=>requestFrom({...packet.request,quantities:v}),/千分位/);
 const first=appendReply(book,data,true,true,now);Object.assign(book,{rfq:first.rfq,offers:first.offers});
 const repeat=structuredClone(data);
 repeat.id='d'.repeat(32);repeat.quote.supplier='模拟\u200d工厂';repeat.quote.code='Q-2';
 repeat.quote.tax='13.00';repeat.quote.pack='0.500';repeat.quote.tiers[0].unit='10.0000';
 assert.throws(()=>reviewReply(book,repeat,now),/重复|纯文本/);
 repeat.quote.supplier='模拟工厂';assert.throws(()=>reviewReply(book,repeat,now),/重复/);
});
test('仅在能追溯到不同询价范围的旧回执时，才允许沿用供方方案编号并确认追加',()=>{
 const {book,data,packet}=setup(),first=appendReply(book,data,true,true,now);
 Object.assign(book,{rfq:first.rfq,offers:first.offers});
 const next={token:'e'.repeat(32),request:{...packet.request,version:'V3'}};
 Object.assign(book,issuePlan(book,next,false,now));
 const newer=structuredClone({...data,...next,id:'d'.repeat(32)});
 const preview=reviewReply(book,newer,now);
 assert.match(preview.warnings.join(' '),/沿用/);
 assert.throws(()=>appendReply(book,newer,true,false,now),/风险提示/);
 const imported=appendReply(book,newer,true,true,now);
 assert.equal(imported.offers.length,2);
 assert.deepEqual(imported.offers.map(q=>q.receipt),[data.id,newer.id]);
 assert.equal(imported.rfq.rounds[0].replies[0].request.version,'V2');
 book.offers.push({...data.quote});assert.throws(()=>reviewReply(book,newer,now),/方案编号/);
});

test('供方页面在下载前拦住回收端无法核算的计费量和整单金额',()=>{
 const {data}=setup(),q=data.quote;
 assert.throws(()=>c.check({...data,quote:{...q,quality:'delivered',pass:'0.0001',multiple:'1'},request:{...data.request,quantities:['10000']}}),/10 亿/);
 const costly={...q,moq:'100000000',tiers:[{from:'1',unit:'10000000'}]};
 assert.throws(()=>c.check({...data,quote:costly}),/总额超出精度范围/);
 const normal={...q,moq:'100000000',tiers:[{from:'1',unit:'8.36'}],sample:'9999999999.99'};
 assert.doesNotThrow(()=>c.check({...data,quote:normal}));
});

test('仅从本轮原始回执恢复已移除方案，不重复登记，不恢复手改值，不越过版本或确认',async()=>{
 const {reviewRemoved,recoverReply}=await import('../rfq-engine.js');
 const {book,data,packet}=setup();
 const received=appendReply(book,data,true,true,now);
 Object.assign(book,{offers:received.offers,rfq:received.rfq});
 book.offers[0].supplier='手改名';book.offers[0].tiers[0].unit='999';
 assert.throws(()=>reviewRemoved(book,data.id,now),/重复恢复/);
 const q=structuredClone(data);q.id='c'.repeat(32);q.quote.supplier='机构丙';q.quote.code='R-1';
 const second=appendReply(book,q,true,true,now);Object.assign(book,{rfq:second.rfq,offers:second.offers.slice(1)});
 const before=JSON.stringify(book.rfq);
 assert.throws(()=>reviewReply(book,data,now),/已登记/);
 assert.equal(reviewRemoved(book,data.id,now).start,1);
 assert.throws(()=>recoverReply(book,data.id,false,true,now),/核对/);
 const recovered=recoverReply(book,data.id,true,true,now);
 assert.equal(recovered.offers[1].supplier,data.quote.supplier);
 assert.equal(recovered.offers[1].tiers[0].unit,data.quote.tiers[0].unit);
 assert.equal(recovered.offers[1].scope,'');
 assert.equal(JSON.stringify(recovered.rfq),before);
 assert.equal(recovered.rfq.rounds[0].replies.length,2);
 assert.throws(()=>reviewRemoved({...book,spec:'另版'},data.id,now),/已改/);
 const newRound=issuePlan(book,{...packet,token:'f'.repeat(32)},false,now);
 assert.throws(()=>recoverReply({...book,...newRound},data.id,true,true,now),/当前轮次/);
});
