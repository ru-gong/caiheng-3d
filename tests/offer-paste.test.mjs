import test from 'node:test';
import assert from 'node:assert/strict';
import {pasteStart,planAppend,parsePaste,mapPaste,templateKeys,pastedExample,headingTSV,headingCSV} from '../offer-paste.js';
import {newBook,newQuote,example,readOffers,saveOffers,compare} from '../offer-engine.js';

const parts=[{id:0,name:'左'},{id:1,name:'右'}];
const make=()=>({...newBook(parts),qty:'2000',date:'2026-06-10',spec:'测试 R1'});
function mapped(text,book=make()){
 const p=parsePaste(text);return mapPaste(p,p.mapping,book);
}
test('Complete template and fictional example resolve every heading, grouping tiers without approving scope',()=>{
 const p=parsePaste(pastedExample());
 assert.equal(headingTSV().split('\t').length,30);
 assert.equal(headingCSV().charCodeAt(0),0xfeff);
 assert.deepEqual(p.mapping,templateKeys);
 const b=make(),report=mapPaste(p,p.mapping,b);
 assert.deepEqual(report.errors,[]);assert.equal(report.items.length,2);
 const [x,y]=report.items;
 assert.equal(x.q.tiers.length,2);
 assert.equal(x.q.scope,'');assert.equal(y.q.scope,'');
 assert.equal(x.q.gaugeMoney,'2600');assert.equal(y.q.moldMoney,'2');assert.equal(y.q.moldEnd,'5000');
 assert.equal(y.q.taxMode,'gross');assert.equal(y.q.pass,'98');assert.equal(y.q.freightRate,'9');
 assert.equal(x.trial.net,3712000);assert.equal(y.trial.net,2609026);
 assert.equal(pasteStart(b),0);
 const plan=planAppend(b,report,[1,0],true,false);
 assert.equal(plan.start,0);assert.equal(plan.offers[0].code,'示例-甲');
 assert.equal(plan.offers[1].code,'示例-乙');assert.equal(b.offers[0].supplier,'');
 b.offers=plan.offers;
 assert.equal(compare(b).primary[1].diff,null);
 const snapshot=saveOffers(new Map([['0,1',b]]));
 assert.deepEqual(saveOffers(readOffers(snapshot,parts)),snapshot);
});

test('Excel TSV escaping, dates, percentage points and unit-compatible prices normalize without inference',()=>{
 const x=mapped('\ufeff供应商名称\t起量\t含税单价\t税率\t报价日\t有效期至\t备注\t币种\t单位\r\n"甲""乙"\t1,000\t￥1,300.40\t13%\t2026/6/1\t2026年7月5日\t"第一行\r\n第二行"\tCNY\t组\r\n');
 assert.deepEqual(x.errors,[]);assert.deepEqual(x.items[0].errors,[]);
 const q=x.items[0].q;
 assert.equal(q.supplier,'甲"乙');assert.deepEqual(q.tiers,[{from:'1000',unit:'1300.4'}]);
 assert.equal(q.risk,'第一行\n第二行');assert.equal(q.taxMode,'gross');assert.equal(q.tax,'13');
 assert.equal(q.quoted,'2026-06-01');assert.equal(q.valid,'2026-07-05');assert.equal(q.pack,'');
 assert.equal(x.items[0].trial.net,undefined);
 const y=mapped('供方\t阶梯起量\t不含税单价\t税率\t是否含税\n甲\t10\t20.0300\t0.13%\t否');
 assert.equal(y.items[0].q.tax,'0.13');assert.equal(y.items[0].q.taxMode,'net');
 assert.deepEqual(y.items[0].errors,[]);
});

test('No implicit grouping by supplier name. Explicit codes reject conflicting terms and duplicate tiers',()=>{
 const ungrouped=mapped('供应商\t起量\t单价\n甲\t10\t12\n甲\t20\t10');
 assert.equal(ungrouped.items.length,2);assert.equal(ungrouped.items[0].duplicate,true);
 assert.throws(()=>planAppend(make(),ungrouped,[0,1],true,false));
 const grouped=mapped('方案号\t供应商\t起量\t单价\t税率\nA\t甲\t200\t10\t13\nA\t甲\t10\t12\t13.00%');
 assert.equal(grouped.items.length,1);assert.equal(grouped.items[0].q.tiers[0].from,'10');
 assert.deepEqual(grouped.items[0].errors,[]);
 for(const row of ['A\t甲\t10\t12\t13','A\t甲\t20\t12\t3','A\t乙\t20\t12\t13']){
  const r=mapped('方案编号\t供应商\t起量\t单价\t税率\nA\t甲\t10\t12\t13\n'+row);
  assert.ok(r.items[0].errors.length);assert.throws(()=>planAppend(make(),r,[0],true,true));
 }
});

test('Ambiguous duplicate price columns, unsupported units and unmapped columns require review',()=>{
 const b=make(),p=parsePaste('厂商\t档位\t含税单价\t未税单价\t说明\n甲\t10\t11.3\t10\t略');
 const r=mapPaste(p,p.mapping,b);
 assert.ok(r.errors.some(s=>s.includes('重复')));assert.ok(r.errors.some(s=>s.includes('阶梯起量')));
 assert.throws(()=>planAppend(b,r,[0],true,true));
 const mapping=['supplier','from','grossUnit','',''];
 const valid=mapPaste(p,mapping,b);
 assert.deepEqual(valid.errors,[]);assert.deepEqual(valid.ignored,['未税单价','说明']);
 assert.equal(valid.items[0].q.tiers[0].unit,'11.3');
 const inverted=mapPaste(p,['supplier','from','netUnit','',''],b);
 assert.ok(inverted.errors.some(s=>s.includes('相反')));
 for(const heading of ['单价（元/件）','美元单价','USD/组','单价（万元）','单价（元/kg）']){
  const table=parsePaste('供应商\t起量\t'+heading+'\n甲\t10\t20');
  assert.ok(mapPaste(table,['supplier','from','unit'],b).errors.length,heading);
 }
 const table=parsePaste('供应商\t起量\t单价（元/件）\n甲\t10\t20');
 assert.deepEqual(mapPaste(table,['supplier','from','unit'],newBook([parts[0]])).errors,[]);
});

test('Wrong rates, inconsistent fees, formulas and unsupported source data block just the affected groups',()=>{
 const b=make();
 for(const [header,value] of [
  ['税率','0.13'],['运费税率','1'],['良率','0.98'],['税价口径','含税待议'],['币种','USD'],['单位','件'],
  ['结算口径\t合格率','按合格量付\t98%'],['模具口径\t模具费','已含\t20000'],
  ['检具口径\t检具摊额','另付\t10'],['模具口径\t模具摊额\t模具止摊量','到量降价\t21\t50'],
  ['打样费','-500'],['量产交期','30工作日'],['报价日','45200'],['报价日','2025-02-29'],
  ['起订量','=50+5'],['是否含税','否']
 ]){
  const x=mapped('供应商\t起量\t含税单价\t'+header+'\n甲\t1\t20\t'+value+'\n乙\t1\t25');
  assert.ok(x.items[0].errors.length,header+' '+value);
  assert.throws(()=>planAppend(b,x,[0,1],true,true));
  assert.equal(planAppend(b,x,[1],true,false).offers[0].supplier,'乙');
 }
});

test('An explicit approval and duplicate check are mandatory. No overwrite or write-through to existing offers',()=>{
 const b=make();b.offers[0].supplier='甲';
 const r=mapped('供应商\t起量\t单价\n甲\t1\t10',b);
 assert.equal(pasteStart(b),1);
 assert.equal(r.items[0].duplicate,true);
 assert.throws(()=>planAppend(b,r,[0],false,true));
 assert.throws(()=>planAppend(b,r,[0],true,false));
 assert.throws(()=>planAppend(b,r,[0,0],true,true));
 assert.throws(()=>planAppend(b,r,[99],true,true));
 const plan=planAppend(b,r,[0],true,true);
 assert.equal(plan.start,1);assert.equal(plan.offers.length,2);assert.deepEqual(b.offers[0],plan.offers[0]);
 plan.offers[1].supplier='改名';assert.equal(r.items[0].q.supplier,'甲');
 b.offers=Array.from({length:12},newQuote);assert.throws(()=>planAppend(b,r,[0],true,true));
});

test('Paste format limits and original field-length bounds are enforced',()=>{
 for(const value of ['','x\ty','x\ny','x\ty\n1\t2\t3','x\ty\n"abc\t2','x\ty\n"a"broken\t2',
  'x\ty\n1\t2\u202e','a'.repeat(150001),('a\tb\n').repeat(122),'a\t'.repeat(49)+'\n1\t2'])assert.throws(()=>parsePaste(value));
 const excessive=mapped('供应商\t起量\t单价\n'+'名'.repeat(101)+'\t1\t10');
 assert.ok(excessive.items[0].errors.length);
 const tiers=mapped('方案号\t供应商\t起量\t单价\n'+Array.from({length:11},(_,i)=>'A\t甲\t'+(i+1)+'\t11').join('\n'));
 assert.ok(tiers.items[0].errors.some(v=>v.includes('10 档')));
 const b=example();
 assert.equal(pasteStart(b),3);
});

test('手动映射不能把公斤、米、千件、包装箱或批次的价格当每组价格',()=>{
 const b=make();
 for(const header of ['单价（元/公斤）','元/米','单价（元/千件）','单价（元/100PCS）','日元单价','单价（元/个）','元/箱','元/盒','元/片','单价（元/批）','订单总价']){
  const p=parsePaste('供应商\t阶梯起量\t'+header+'\n乙\t20\t5');
  const result=mapPaste(p,['supplier','from','unit'],b);
  assert.ok(result.errors.length,header);
  assert.throws(()=>planAppend(b,result,[0],true,true));
 }
 for(const [header,value] of [['币种','USD'],['currency','EUR'],['计价单位','kg'],['UOM','米'],['是否含税','否']]){
  const p=parsePaste('供应商\t起量\t含税单价\t'+header+'\n甲\t1\t10\t'+value);
  const result=mapPaste(p,['supplier','from','grossUnit',''],b);
  assert.ok(result.items[0].errors.length,header);
  assert.throws(()=>planAppend(b,result,[0],true,true));
 }
 const p=parsePaste('供应商\t起量\t含税单价\t未税运费（元/批）\n乙\t1\t10\t20');
 assert.ok(mapPaste(p,['supplier','from','grossUnit','freight'],b).items[0].errors.length);
});
