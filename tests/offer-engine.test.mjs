// node --test tests/offer*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {newBook,newQuote,example,decimal,quantity,dateOk,calculate,audit,compare,crossover,limits,
  materialScenario,captureReference,readOffers,saveOffers,tierOpportunity} from '../offer-engine.js';
import {createOffers} from '../offer.js';

const parts=[{id:0,name:'测试件'},{id:1,name:'第二件'}];
function quote(changes={}){
 return {...newQuote(),supplier:'模拟厂',process:'路线',scope:'match',source:'书面报价单 1',
  quoted:'2026-01-01',valid:'2026-01-31',terms:'到厂结算',risk:'需复核材料',
  taxMode:'net',tax:'13',moq:'1',multiple:'1',quality:'accepted',tiers:[{from:'1',unit:'10'}],
  pack:'0',freight:'0',mold:'none',gauge:'none',sample:'0',sampleDays:'6',leadDays:'25',...changes};
}
function plan(...offers){
 return {...newBook(parts),date:'2026-01-05',spec:'测试图号 A',qty:'100',offers:offers.length?offers:[quote()]};
}
const run=(qty,changes)=>calculate(audit(plan(),quote(changes)),qty);

test('Decimal, quantity and date parsing reject partial or ambiguous numbers and preserve explicit zero',()=>{
 assert.equal(decimal('１２，３００．５２',2,20000),1230052);
 assert.equal(quantity('1,000'),1000);
 assert.equal(decimal('0',6,1),0);
 for(const k of ['','  ','1,23','-1','1e2','0x12','+3','1.','1.001','0.01+1','1 200','100.01','NaN',99,null])assert.equal(decimal(k,2,100),null,k);
 for(const v of ['0','1.0','100000001','1.5'])assert.equal(quantity(v),null,v);
 assert.ok(dateOk('2028-02-29'));assert.ok(!dateOk('2026-02-29'));assert.ok(!dateOk('0000-01-01'));
});

test('Price, fee mode, tax and yield gaps never silently become zero',()=>{
 const b=plan();
 for(const k of ['taxMode','tax','moq','multiple','quality','pack','freight','mold','gauge','sample']){
  const a=audit(b,quote({[k]:''}));
  assert.equal(a.config,null,k);assert.ok(a.gaps.some(v=>v.key===k),k);
  assert.equal(calculate(a,500).net,undefined);
 }
 for(const changes of [
  {tax:'101'},{sample:'-0.1'},{moq:'0'},{multiple:'1.5'},{quality:'delivered',pass:'0'},
  {quality:'delivered',pass:'100.1'},{quality:'delivered'},{freight:'100'},{freight:'1',freightTax:'custom'},
  {mold:'extra'},{gauge:'extra',gaugeMoney:'0'},{mold:'cap',moldMoney:'1'},
  {mold:'cap',moldMoney:'11',moldEnd:'100'},{tiers:[{from:'100',unit:'0'}]},
  {tiers:[{from:'100',unit:'5'},{from:'100',unit:'4'}]},
  {tiers:[{from:'100',unit:'5'},{from:'90',unit:'4'}]}
 ])assert.equal(run(500,changes).net,undefined,JSON.stringify(changes));
 const r=run(1,{tax:'0'});
 assert.equal(r.net,1000);assert.equal(r.gross,1000);
 assert.equal(run(1,{tiers:[{from:'2',unit:'1'}]}).net,undefined);
 assert.equal(run(0).net,undefined);
 assert.equal(run(limits.qty,{quality:'delivered',pass:'0.0001'}).net,undefined);
 assert.equal(run(limits.qty,{tiers:[{from:'1',unit:'10000000'}]}).net,undefined);
});

test('MOQ, whole-pack increments and expected rejects alter the actual charged tier only once',()=>{
 const opt={moq:'500',multiple:'20',tiers:[{from:'1',unit:'20'},{from:'1000',unit:'10'}]};
 const delivered=run(998,{...opt,quality:'delivered',pass:'98'});
 assert.equal(delivered.base,1019);assert.equal(delivered.paid,1020);
 assert.equal(delivered.good,999);assert.equal(delivered.over,1);assert.equal(delivered.net,1020000);
 const accepted=run(998,opt);
 assert.equal(accepted.paid,1000);assert.equal(accepted.tier,10);assert.equal(accepted.net,1000000);
 assert.equal(accepted.unit,10000/998);
 const small=run(1,{...opt,moq:'501'});assert.equal(small.paid,520);assert.equal(small.over,519);
 assert.equal(small.tier,20);assert.equal(small.net,1040000);
});

test('Net and gross offers normalize on each line, with freight on its own tax rate',()=>{
 const b=plan(quote({pack:'0.5',freight:'20',freightTax:'custom',freightRate:'9',sample:'100',mold:'extra',moldMoney:'1000'}),
  quote({taxMode:'gross',tiers:[{from:'1',unit:'11.30'}],pack:'0.565',freight:'21.80',freightTax:'custom',freightRate:'9',
   sample:'113',mold:'extra',moldMoney:'1130'}));
 const [a,z]=compare(b).primary;
 assert.equal(a.net,217000);assert.equal(a.gross,245130);assert.equal(a.oneTime,110000);
 assert.equal(z.net,a.net);assert.equal(z.gross,a.gross);assert.equal(z.diff,0);
 assert.equal(a.lines[2].gross,2180);
 assert.equal(run(1,{tax:'0',tiers:[{from:'1',unit:'0.005'}]}).net,1);
 assert.equal(run(3,{tax:'0',tiers:[{from:'1',unit:'0.335'}]}).net,101);
});

test('Tool and gauge fees are separated, already included fees never double count and caps reduce future units only',()=>{
 const opt={mold:'cap',moldMoney:'1',moldEnd:'100',gauge:'cap',gaugeMoney:'0.5',gaugeEnd:'150'};
 const r=run(200,opt);
 assert.equal(r.net,187500);assert.equal(r.oneTime,0);assert.equal(r.retained,17500);assert.equal(r.reduction,12500);
 assert.equal(r.shock,8500);
 assert.equal(run(99,opt).net,99000);assert.equal(run(101,opt).net,100900);
 assert.equal(run(200,{mold:'included',gauge:'included'}).net,200000);
 assert.equal(run(200,{mold:'extra',moldMoney:'5000',gauge:'extra',gaugeMoney:'200'}).oneTime,520000);
});

test('Buying above demand is a separate scenario with retained inventory, never an implicit change',()=>{
 const q=quote({multiple:'20',tiers:[{from:'1',unit:'20'},{from:'1001',unit:'18'},{from:'1050',unit:'15'}]});
 const a=audit(plan(),q), r=calculate(a,995);
 const option=tierOpportunity(a,r);
 assert.equal(r.paid,1000);assert.equal(r.net,2000000);assert.equal(r.over,5);
 assert.equal(option.from,1050);assert.equal(option.paid,1060);assert.equal(option.extra,60);
 assert.equal(option.net,1590000);assert.equal(option.difference,410000);assert.equal(option.over,65);
 assert.equal(tierOpportunity(a,calculate(a,100)),null);
});

test('A price can be calculated without comparable scope but no difference may be claimed',()=>{
 for(const patch of [{supplier:''},{process:''},{scope:''},{scope:'deviation'},{source:''},{terms:''},{quoted:'2026-01-07'},
   {quoted:'2025-02-29'},{valid:'2026-01-02'},{valid:'2025-12-31'},{sampleDays:''},{leadDays:'-1'}]){
  const b=plan(quote(),quote(patch));
  const {primary,audits}=compare(b);
  assert.ok(primary[1].net);assert.equal(primary[1].diff,null);assert.equal(audits[1].ready,false);
  b.base=1;
  assert.equal(compare(b).primary[0].diff,null);
 }
 const b=plan(quote());b.sampleTarget='3';b.leadTarget='30';
 const a=audit(b,b.offers[0]);
 assert.equal(a.lead.sampleDays.late,3);assert.equal(a.lead.leadDays.late,-5);
 assert.ok(a.alerts.some(x=>x.key==='sampleDays'));
 b.spec='';assert.equal(compare(b).primary[0].diff,null);
});

test('Demonstration has multiple price lead changes and an incomplete third supplier',()=>{
 const b=example(),{audits,primary,columns}=compare(b);
 assert.equal(primary[0].net,4245000);assert.equal(primary[1].net,4545872);
 assert.equal(primary[1].diff,300872);assert.equal(primary[2].net,undefined);
 assert.equal(columns[2].results[1].diff,-2491517);
 const result=crossover(audits[0],audits[1],6000);
 assert.equal(result.first,2381);assert.equal(result.sustained,2441);
 assert.equal(result.turns,3);assert.equal(result.spanCount,4);
 assert.deepEqual(result.spans[2],{from:2401,to:2440,sign:1});
 assert.throws(()=>crossover(audits[0],audits[2],3000));
 assert.throws(()=>crossover(audits[0],audits[1],limits.scan+1));
});

test('Crossover matches exhaustive demand-by-demand calculation for randomized tier, tax, pack and quality cases',()=>{
 let seed=84211;
 const rnd=n=>{seed=(1664525*seed+1013904223)>>>0;return seed%n};
 function sample(){
  return quote({moq:String(1+rnd(41)),multiple:String(1+rnd(19)),taxMode:rnd(2)?'net':'gross',tax:String(rnd(23)),
    quality:'delivered',pass:String((6200+rnd(3801))/100),pack:String(rnd(99)/100),sample:String(rnd(400)),
    mold:'cap',moldEnd:String(15+rnd(125)),moldMoney:'0.5',freight:'3.20',freightTax:'custom',freightRate:'7',
    tiers:[{from:String(1+rnd(55)),unit:String(10+rnd(5))},{from:String(60+rnd(31)),unit:String(6+rnd(4))},{from:'150',unit:'5.03'}]});
 }
 for(let k=0;k<160;k++){
  const b=plan(sample(),sample()),[a,z]=compare(b).audits;
  const result=crossover(a,z,200);
  const signs=Array.from({length:200},(_,index)=>{
   const x=calculate(a,index+1),y=calculate(z,index+1);
   return x.error||y.error?null:Math.sign(y.net-x.net);
  });
  const first=signs.findIndex(s=>s!==null&&s<=0)+1||null;
  let sustained=null;
  for(let i=signs.length-1;i>=0&&signs[i]!==null&&signs[i]<=0;i--)sustained=i+1;
  assert.equal(result.first,first);
  assert.equal(result.sustained,sustained);
  assert.equal(result.start,signs.findIndex(s=>s!==null)+1||null);
  assert.equal(result.lower,signs.indexOf(-1)+1||null);
  const transitions=signs.filter(s=>s!==null&&s!==0);
  assert.equal(result.turns,transitions.filter((s,i)=>i&&s!==transitions[i-1]).length);
 }
});

test('Internal references are explicit display snapshots, no guessed mass or hidden price import',()=>{
 assert.equal(captureReference({pending:true,rows:[]}),null);
 assert.equal(captureReference({rows:[['状态','等待']]}),null);
 const b=plan();
 b.ref=captureReference({rows:[['工艺','型材'],['材料假设','材料'],['计价用量','1,260.2 g'],['每组试算小计','¥20'],['内部无关项','敏感']]});
 assert.equal(b.ref.subtotal,'¥20');assert.ok(!JSON.stringify(b.ref).includes('敏感'));
 b.rawShock='２．５';const result=materialScenario(b);
 assert.ok(Math.abs(result.unit-3.1505)<1e-10);
 b.ref.stock='0.98 kg';assert.equal(materialScenario(b).kg,.98);
 b.ref.stock='—';assert.equal(materialScenario(b),null);
});

test('Atomic restoration supports ID 0 and raw partial entries, rejects scope drift and hidden stale fees',()=>{
 const b=plan();b.qty='-';b.offers[0].pack='1.';b.offers[0].tiers[0].unit='';
 const state={version:1,books:[b]};
 const copy=saveOffers(readOffers(state,parts));
 assert.deepEqual(copy,state);
 const module=createOffers({getParts:()=>parts,getSelected:()=>parts});
 module.restoreState(copy);copy.books[0].qty='44';
 assert.deepEqual(module.saveState(),state);
 for(const patch of [
  x=>x.ids=[0,0],x=>x.ids=[1,0],x=>x.ids=[0,2],x=>x.ids=[],x=>x.base=2,x=>x.offers=[],
  x=>x.unknown=1,x=>x.ref={net:123},x=>x.spec='x'.repeat(501),x=>x.date=null,x=>x.title='bad\u202Etext',
  x=>x.offers[0].tiers=[],x=>x.offers[0].tiers[0].bad=0,x=>x.offers[0].moldMoney='30',x=>x.offers[0].pass='90',
  x=>x.offers[0].freightRate='7',x=>x.offers[0].scope='constructor',x=>x.offers[0].taxMode='__proto__',
  x=>x.offers[0].moq=0,x=>x.offers[0].gaugeEnd='10',x=>x.offers[0].leadDays=[],x=>x.offers[0].tiers[0].unit=Infinity
 ]){
  const bad=structuredClone(state);patch(bad.books[0]);assert.throws(()=>module.restoreState(bad));
  assert.deepEqual(module.saveState(),state);
 }
 assert.throws(()=>module.restoreState({version:1,books:[b,b]}));
 assert.throws(()=>module.restoreState({version:1,books:[example()]}));
 assert.throws(()=>module.restoreState(null));module.restoreState(undefined);
 assert.deepEqual(module.saveState(),{version:1,books:[]});
});
