import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newBook,newQuote,saveOffers,readOffers,compare,audit,calculate} from '../offer-engine.js';
import {createOffers} from '../offer.js';
import {offerCSV,offerHTML,status,yuan} from '../offer-output.js';
import {rfqCodec} from '../rfq-codec.js';
import {activePacket,requestFrom,issuePlan,reviewReply,readReply,appendReply,scopeDraft} from '../rfq-engine.js';
import {supplierHTML} from '../rfq-supplier.js';
import {mapPaste,parsePaste,planAppend} from '../offer-paste.js';

const now=Date.parse('2026-12-20T00:00:00Z');
const parts=[{id:0,name:'QA_PRIVATE_GEAR_99.step'}];
const packet=()=>({token:'a'.repeat(32),request:requestFrom({version:'模拟 R1',unit:'1 件',spec:'虚构支架，绿色',
 quantities:'100、1000、5000',delivery:'到厂，指定包装，每档单独报价',questions:'请给出验收方法。',deadline:'2027-02-01T18:00'})});
const reply=()=>({schema:rfqCodec.schema,id:'b'.repeat(32),...packet(),
  quote:{...newQuote(),supplier:'模拟甲厂',code:'AJ-001',scope:'match',process:'铝挤压 + 阳极',terms:'到厂月结',
   source:'演练报价 0023',quoted:'2026-12-01',valid:'2027-01-31',risk:'外观限度样待确认',taxMode:'net',tax:'13',
   moq:'100',multiple:'1',quality:'accepted',tiers:[{from:'100',unit:'113'},{from:'1000',unit:'99'},{from:'5000',unit:'98'}],
   pack:'0',freight:'0',mold:'none',gauge:'none',sample:'0',sampleDays:'3',leadDays:'20'},
  detail:{deviation:'',evidence:'演练记录',answer:'参考双方书面约定的样板。'}});
function fresh(){
 const b={...newBook(parts),date:'2026-12-20'};
 Object.assign(b,issuePlan(b,packet(),true,now));
 return b;
}
function received(){
 const b=fresh();
 const {rfq,offers}=appendReply(b,reply(),true,true,now);
 Object.assign(b,{rfq,offers});b.offers[0].scope='match';
 return b;
}
const saved=b=>saveOffers(new Map([['0',b]]));
const restored=b=>readOffers(JSON.parse(JSON.stringify(saved(b))),parts).get('0');

test('独立空单重下仅保留七个公开字段，既有手填数量不被前三个询价档覆盖',()=>{
 const book=fresh();
 book.title='QA_INTERNAL_BOOK';book.ref={price:'QA_INTERNAL_RATE'};
 book.offers[0].supplier='QA_INTERNAL_VENDOR';book.offers[0].risk='QA_INTERNAL_RISK';
 const html=supplierHTML(activePacket(book));
 assert.match(html,/虚构支架/);assert.match(html,/模拟 R1/);
 assert.doesNotMatch(html,/QA_|\.step|\/Users\/|\.glb|127\.0\.0\.1|<img |<script src|localStorage|fetch\(/);
 const draft={...newBook(parts),qty:'5000',qty2:'100',qty3:''};
 const fields=scopeDraft(draft,packet());
 assert.deepEqual(Object.keys(fields),['spec']);
 const next=issuePlan(draft,packet(),true,now);
 Object.assign(draft,next);
 assert.equal(draft.qty,'5000');assert.equal(draft.qty2,'100');assert.equal(draft.qty3,'');
 assert.equal(draft.spec,draft.rfq.rounds[0].scope);
 assert.doesNotThrow(()=>reviewReply(draft,reply(),now));
});

test('凭证文字不能冒充实际回执。批量粘贴、手填、顺序颠倒及删掉回执列后的底稿均可回读',()=>{
 const b=received(),first=b.offers[0],raw=first.source;
 assert.ok(raw.includes(' · 回执 '));
 const parsed=parsePaste('供应商\t起量\t单价\t报价凭证\n另一家\t1\t32\t'+raw);
 const map=mapPaste(parsed,parsed.mapping,b);
 assert.deepEqual(map.errors,[]);
 assert.deepEqual(map.items[0].errors,[]);
 const appended=planAppend(b,map,[0],true,true);
 b.offers=appended.offers;
 assert.equal(b.offers[1].source,raw);
 for(const pair of [b.offers,[...b.offers].reverse()]){
   const source={...b,offers:pair};
   const upgraded=readOffers({version:1,books:[source]},parts).get('0');
   for(const book of [upgraded,restored(source)]){
     const linked=book.offers.filter(q=>q.receipt),manual=book.offers.find(q=>q.supplier==='另一家');
     assert.equal(linked.length,1);assert.equal(linked[0].receipt,reply().id);
     assert.equal(manual.receipt,undefined);assert.equal(manual.source,raw);
     const result=audit(book,manual);
     assert.equal(result.trace,null);assert.ok(result.holds.some(x=>x.key==='source'));
   }
 }
 // A manually transcribed second offer with the same name and code must never
 // become the original after the linked offer has been explicitly removed.
 const standalone={...b,offers:[{...first}]};delete standalone.offers[0].receipt;
 const detached=restored(standalone);
 assert.equal(detached.offers[0].receipt,undefined);assert.equal(compare(detached).audits[0].ready,false);
 const legacy=readOffers({version:1,books:[standalone]},parts).get('0');
 assert.equal(legacy.offers[0].receipt,reply().id,'唯一旧版后缀式回执可以升级');
 const ambiguous=readOffers({version:1,books:[{...standalone,offers:[...standalone.offers,...standalone.offers]}]},parts).get('0');
 assert.ok(compare(ambiguous).audits.every(a=>!a.trace&&!a.ready));
 const malformed=structuredClone(b);malformed.offers[1].receipt=first.receipt;
 assert.throws(()=>readOffers({version:1,books:[malformed]},parts));
});

test('版本、计价单位、原内部范围改变时旧回执停止比较，非同一轮回执不接收',()=>{
 const b=received();
 const origin=b.spec;
 b.spec='新规格 · R2 · 每组十件';b.offers[0].scope='match';
 assert.throws(()=>activePacket(b),/登记后/);
 const stale=compare(b);assert.equal(stale.audits[0].ready,false);
 assert.equal(stale.primary[0].net,undefined);
 assert.match(offerCSV(b),/登记范围已变/);assert.match(offerHTML(b),/仅存查/);
 b.spec=origin;assert.equal(compare(b).primary[0].gross,1276900);
 const next=packet();next.token='c'.repeat(32);next.request.unit='一箱十件';next.request.version='模拟 R2';
 Object.assign(b,issuePlan(b,next,false,now));b.offers[0].scope='match';
 assert.ok(compare(b).audits[0].blocked);assert.equal(compare(b).primary[0].net,undefined);
 assert.throws(()=>reviewReply(b,reply(),now),/不一致/);
 const old=reply();old.token=next.token;old.id='d'.repeat(32);
 assert.throws(()=>reviewReply(b,old,now),/不一致/);
 const repeated=reply();
 assert.throws(()=>reviewReply(received(),repeated,now),/已登记/);
 repeated.id='e'.repeat(32);
 assert.throws(()=>reviewReply(received(),repeated,now),/同一轮/);
 repeated.quote.code='AJ-2';
 assert.throws(()=>reviewReply(received(),repeated,now),/内容重复/);
});

test('手改旧回收报价升级时撤回旧确认，经明确复核后的新底稿保留采购改值标志和原文',()=>{
 const b=received();
 b.offers[0].tiers[0].unit='1.13';
 const upgrade=readOffers({version:1,books:[b]},parts).get('0');
 assert.equal(upgrade.offers[0].scope,'');
 const check=compare(upgrade);
 assert.equal(check.audits[0].ready,false);assert.equal(check.primary[0].diff,null);
 assert.match(status(check.audits[0],check.primary[0]),/采购改值/);
 upgrade.offers[0].scope='match';
 const after=restored(upgrade);assert.equal(compare(after).audits[0].ready,true);
 assert.equal(after.rfq.rounds[0].replies[0].quote.tiers[0].unit,'113');
 assert.match(offerHTML(after),/采购改值/);assert.match(offerCSV(after),/采购改值/);
});

// Independent integer reference. Intermediate prices are millionths of
// a yuan. Round each line once, never the unit before multiplying by quantity.
const decimal=(s,d)=>BigInt(s.split('.')[0]+(s.split('.')[1]||'').padEnd(d,'0'));
const up=(a,b)=>a/b+(a%b?1n:0n),round=(a,b)=>a/b+(2n*(a%b)>=b?1n:0n);
const micro=s=>decimal(s,6);
function reference(q,qty){
 const required=BigInt(qty),step=BigInt(q.multiple),moq=BigInt(q.moq);
 const pass=q.quality==='accepted'?1000000n:decimal(q.pass,4);
 const base=up(required*1000000n,pass);
 const paid=up(base>moq?base:moq,step)*step;
 const tier=[...q.tiers].reverse().find(t=>BigInt(t.from)<=paid);
 let piece=paid*micro(tier.unit);
 const separate=[];
 for(const kind of ['mold','gauge']){
  if(q[kind]==='cap'){
    const end=BigInt(q[kind+'End']);
    if(end<paid)piece-=(paid-end)*micro(q[kind+'Money']);
  }
  separate.push(q[kind]==='extra'?micro(q[kind+'Money']):0n);
 }
 const rows=[piece,micro(q.pack)*paid,micro(q.freight),...separate,micro(q.sample)];
 const lines=rows.map((r,i)=>{
   const percent=decimal(i===2&&q.freightTax==='custom'?q.freightRate:q.tax,2),grossFactor=10000n+percent;
   const convert=(a,b)=>Number(round(r*a,10000n*b));
   return {net:q.taxMode==='net'?convert(1n,1n):convert(10000n,grossFactor),
    gross:q.taxMode==='gross'?convert(1n,1n):convert(grossFactor,10000n)};
 });
 return {lines,paid:Number(paid),good:Number(paid*pass/1000000n),
   net:lines.reduce((s,v)=>s+v.net,0),gross:lines.reduce((s,v)=>s+v.gross,0)};
}

test('多档、毛数备料、MOQ 包规、工装封顶和运费独立税率按逐行分币精确对照，含税与未税都可回读',()=>{
 let count=0;
 for(const taxMode of ['net','gross'])for(const quality of ['accepted','delivered'])for(const mode of ['extra','cap']){
  const b=fresh(),r=reply();
  Object.assign(r.quote,{taxMode,quality,pass:quality==='accepted'?'':'97.33',moq:'100',multiple:'12',
   tiers:[{from:'100',unit:'13.956821'},{from:'1000',unit:'12.372701'},{from:'5000',unit:'10.548504'}],
   pack:'0.007324',freight:'18.45',freightTax:'custom',freightRate:'9',sample:'6.29',
   mold:'cap',moldMoney:'0.017901',moldEnd:'1000',
   gauge:mode,gaugeMoney:mode==='extra'?'107.13':'0.199996',gaugeEnd:mode==='extra'?'':'1300'});
  const text=JSON.stringify(r,null,2),parsed=readReply(text);
  const preview=reviewReply(b,parsed,now);assert.equal(preview.incoming.scope,'');
  assert.throws(()=>appendReply(b,parsed,false,false,now));
  const {rfq,offers}=appendReply(b,parsed,true,true,now);
  const resumed=restored({...b,rfq,offers});
  const actual=compare(resumed);assert.equal(actual.audits[0].ready,false);
  for(const [i,str] of r.request.quantities.entries()){
    const expected=reference(r.quote,str);
    for(const row of [preview.totals[i],actual.columns[i].results[0]]){
      for(const k of ['net','gross','lines','good','paid'])assert.deepEqual(row[k],expected[k],k);
    }
    assert.ok(offerHTML(resumed).includes(yuan(expected.gross)));
    assert.ok(offerCSV(resumed).includes((expected.net/100).toFixed(2)));
    count++;
  }
 }
 assert.equal(count,24);
});
test('半分向上、临界包数、双税率、实付大额和缺项不会被误读为零',()=>{
 const b=fresh(),q=reply().quote;
 Object.assign(q,{tiers:[{from:'1',unit:'0.005'}],moq:'1',pack:'0.005',freight:'0.05',freightTax:'custom',freightRate:'9',tax:'13'});
 let one=calculate(audit(b,q),1);
 assert.equal(one.lines[0].net,1);assert.equal(one.lines[1].net,1);assert.equal(one.lines[2].gross,5);
 assert.equal(one.net,7);assert.equal(one.gross,7);
 q.taxMode='gross';q.tiers[0].unit='0.00565';q.pack='0.005649';
 one=calculate(audit(b,q),1);assert.equal(one.lines[0].net,1);assert.equal(one.lines[1].net,0);
 assert.deepEqual(one.lines,reference(q,'1').lines);
 q.quality='delivered';q.multiple='100';q.pass='99.99';
 assert.equal(calculate(audit(b,q),9999).paid,10000);
 assert.equal(calculate(audit(b,q),10000).paid,10100);
 q.pass='';assert.equal(calculate(audit(b,q),100).net,undefined);
 q.pass='99.99';q.taxMode='net';q.tiers[0].unit='9999999.99';
 assert.match(calculate(audit(b,q),100000000).error,/精度/);
});

import {JSDOM} from './optional-dom.mjs';
test('实际比价表单改阶梯、税率、工装及交期撤回确认，重新确认后保留采购改值，原始报价不变', {skip:!JSDOM},()=>{
 const dom=new JSDOM('<!doctype html><body></body>'),w=dom.window,old=globalThis.document;
 globalThis.document=w.document;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 const el=key=>document.querySelector('[data-field="'+key+'"]'),act=key=>document.querySelector('[data-do="'+key+'"]');
 const app=createOffers({getParts:()=>parts,getSelected:()=>parts});
 const book=()=>app.saveState().books[0];
 const change=(field,value)=>{
   const control=el(field);assert.ok(control,field);control.value=value;
   control.dispatchEvent(new w.Event(control.tagName==='SELECT'?'change':'input',{bubbles:true}));
 };
 const confirm=()=>change('scope','match');
 const unconfirmed=()=>{
   const b=book(),result=compare(b);
   assert.equal(b.offers[0].scope,'');assert.equal(el('scope').value,'');
   assert.equal(result.primary[0].diff,null);assert.equal(result.audits[0].ready,false);
   assert.equal(b.rfq.rounds[0].replies[0].quote.tiers[0].unit,'113');
 };
 try{
   app.restoreState(saved(received()));app.open();
   assert.equal(compare(book()).primary[0].gross,1276900);
   change('unit-0','1.13');unconfirmed();
   assert.equal(compare(book()).primary[0].gross,12769);
   assert.match(document.querySelector('[data-of="view"]').textContent,/采购改值/);
   confirm();assert.ok(compare(book()).audits[0].ready);
   const edited=app.saveState();app.restoreState(edited);app.open();
   assert.ok(compare(book()).audits[0].ready);
   for(const [k,v] of [['tax','9'],['mold','included'],['leadDays','21'],['from-0','90'],['freight','9'],['freightTax','same']]){
     change(k,v);unconfirmed();confirm();
   }
   act('remove-tier').click();unconfirmed();confirm();act('add-tier').click();unconfirmed();
 }finally{app.reset();w.close();globalThis.document=old}
});


test('定尺排料和机台 CSV 明示内部，原料金额不能暗记为零或带到供方技术核对单',async()=>{
 const {arrange,unitValue}=await import('../cutlist-engine.js');
 const {demoPlan,cutCsv}=await import('../cutlist-data.js');
 const {exampleBook}=await import('../press-data.js');
 const {internalCSV,supplierHTML:questions}=await import('../press-output.js');
 const plan=demoPlan();
 const marker='AUDIT_RAW_FICTION_ONLY_42';
 plan.rows[0].name=marker+'.stp';plan.note=marker+'_内部备注';
 const r=arrange(plan),csv=cutCsv(plan,r,true);
 assert.equal(unitValue(r,r.gross),'1440.00');
 assert.match(csv,/虚构演练 · 内部试排/);assert.ok(csv.includes(marker));
 assert.equal(csv.split(/\r\n/).filter(row=>row.includes('1440.00')).length,1);
 plan.price='';
 const noPrice=arrange(plan);
 assert.equal(unitValue(noPrice,noPrice.gross),null);assert.match(cutCsv(plan,noPrice,true),/未填/);
 for(const process of ['die','injection']){
   const b=exampleBook(process);
   b.plans[0].vendor=marker;b.plans[1].evidence=marker+'_供方内部文件名';b.plans[0].tool='92813.23';
   const internal=internalCSV(b,{demo:true});
   assert.ok(internal.includes(marker)&&internal.includes('92813.23')&&internal.includes('内部试算'));
   const supplier=questions(process,b);
   assert.ok(!supplier.includes(marker)&&!supplier.includes('92813.23'));
   assert.doesNotMatch(supplier,/报价|未税|含税|机时费|<script|<form|https?:/);
 }
 const quote=received();
 quote.title=marker;quote.offers[0].supplier=marker;quote.offers[0].risk=marker;
 assert.ok(offerCSV(quote).includes('内部比价')&&offerCSV(quote).includes(marker));
 assert.ok(offerHTML(quote).includes('内部资料')&&offerHTML(quote).includes(marker));
 assert.ok(!supplierHTML(activePacket(quote)).includes(marker));
});


test('止摊扣减按货款分币前后真实差额，整行未税货款舍零时不进入比较或回本扫描',async()=>{
 const {crossover}=await import('../offer-engine.js');
 const b=fresh(),plain={...reply().quote,tiers:[{from:'1',unit:'1.13'}],moq:'1'};
 const cap={...plain,mold:'cap',moldMoney:'0.005',moldEnd:'1'};
 const before=calculate(audit(b,plain),2),after=calculate(audit(b,cap),2);
 assert.equal(before.net,226);assert.equal(after.net,226);
 assert.equal(after.reduction,before.net-after.net);
 for(const taxMode of ['net','gross']){
   for(const amount of ['0.004999','0.005','0.00565','0.01695']){
     const ordinary=calculate(audit(b,{...plain,taxMode}),2);
     const v=calculate(audit(b,{...cap,taxMode,moldMoney:amount}),2);
     assert.equal(v.reduction,ordinary.net-v.net);
     const noMold={...plain,taxMode,tiers:[{from:'1',unit:(1.13-Number(amount)).toFixed(6)}]};
     assert.equal(v.retained,v.net-calculate(audit(b,noMold),2).net);
   }
 }
 const data=reply();data.quote={...plain,tiers:[{from:'1',unit:'0.000001'}]};
 const preview=reviewReply(b,data,now);
 assert.ok(preview.warnings.some(m=>m.includes('舍入为零')));
 assert.throws(()=>appendReply(b,data,true,false,now));
 b.offers=[plain,data.quote];b.qty='100';b.qty2='5000';
 const cmp=compare(b),small=cmp.primary[1];assert.equal(small.net,0);assert.ok(small.subcent);
 assert.equal(small.diff,null);assert.ok(status(cmp.audits[1],small).includes('待核'));
 assert.equal(cmp.columns[1].results[1].net,1);assert.ok(cmp.columns[1].results[1].diff<0);
 assert.equal(crossover(...cmp.audits,5001).start,5000);
 b.offers[1].tiers.unshift({from:'1',unit:'0.1'});b.offers[1].tiers[1].from='50';
 const interrupted=compare(b).audits;
 assert.equal(crossover(...interrupted,4999).sustained,null);
 assert.equal(crossover(...interrupted,5001).sustained,5000);
});
test('原始回执中的供货偏差不会因采购的后续核对与风险改写而消失',()=>{
 const b=fresh(),r=reply();r.quote.scope='deviation';r.detail.deviation='改用替代材料';
 const {rfq,offers}=appendReply(b,r,true,true,now);Object.assign(b,{rfq,offers});
 b.offers[0].scope='match';b.offers[0].risk='采购已核对';
 const a=compare(restored(b)).audits[0];
 assert.ok(a.trace.deviation);assert.ok(a.alerts.some(e=>e.text.includes('供方原报有偏差')));
 assert.match(offerHTML(b),/供方原报有偏差/);assert.match(offerCSV(b),/供方原报有偏差/);
});

