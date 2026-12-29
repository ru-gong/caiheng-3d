import {test} from 'node:test';
import assert from 'node:assert/strict';
import {arrange,scaled,millimetres,metres,kilograms,valueCents,unitValue,categories} from '../cutlist-engine.js';
import {newPlan,newRow,demoPlan,sourceSeed,writePlans,readPlans,cutCsv,readCuts} from '../cutlist-data.js';
import {resultBody,summary,caveats} from '../cutlist-view.js';

const row=(length,qty=1,extra='')=>({...newRow(),length:String(length),qty:String(qty),extra:String(extra)});
const sample=(updates={})=>({...newPlan(),stock:'6000',front:'5',back:'5',kerf:'3',extra:'2',reuse:'250',moq:'2',
 kgm:'1.2',price:'25',confirmed:true,rows:[row(1980,3)],...updates});
const simple=(rows,updates={})=>({...newPlan(),stock:'1000',kerf:'3',reuse:'100',rows,confirmed:true,...updates});
const check=(r)=>{
 assert.equal(r.valid,true,JSON.stringify(r.errors));
 assert.equal(r.balanced,true);
 assert.ok(r.bars>=r.lower);
 const openedKeys=categories.map(([k])=>k).filter(k=>k!=='sealed');
 assert.equal(openedKeys.reduce((n,k)=>n+r.ledger[k],0),r.opened);
 if(r.gross!=null)assert.equal(r.gross,r.opened+r.ledger.sealed);
 let bars=0,parts=0,cuts=0;
 const counts=Array(r.demands.length).fill(0);
 for(const group of r.groups){
  let occupied=r.front+r.back;
  for(const step of group.sequence){
   const d=r.demands[step.index];
   counts[step.index]+=step.count*group.copies;
   parts+=step.count*group.copies;
   occupied+=d.blank*step.count+r.kerf*step.cuts;
  }
  assert.equal(occupied+group.tail,r.stock);
  assert.ok(group.tail>=0);
  if(group.direct){assert.equal(group.tail,0);assert.equal(group.cuts,group.pieces-1);assert.ok(r.flush)}
  else assert.equal(group.cuts,group.pieces);
  cuts+=group.totalCuts*group.copies;bars+=group.copies;
 }
 assert.deepEqual(counts,r.demands.map(d=>d.count));
 assert.equal(cuts,r.cuts);
 assert.equal(parts,r.pieces);
 assert.equal(bars,r.bars);
};
test('6 米定尺三件，端切锯缝计一次，起订多买的整支不切',()=>{
 const r=arrange(sample());check(r);
 assert.deepEqual(r.ledger,{net:5940000,allowance:6000,kerf:15000,ends:4000,short:35000,reuse:0,unknown:0,sealed:6000000});
 assert.equal(r.cutPieces,3);assert.equal(r.cutTrims,2);assert.equal(r.cuts,5);
 assert.equal(r.purchased,2);assert.equal(r.unopened,1);assert.equal(r.scrap,54000);assert.equal(r.occupied,6000000);
 assert.equal(kilograms(r,r.gross),'14.4');assert.equal(valueCents(r,r.gross),36000n);
 assert.equal(unitValue(r,r.gross),'360.00');assert.equal(unitValue(r,r.ledger.net),'178.20');assert.equal(unitValue(r,r.occupied),'180.00');
});
test('复用门槛按含边界判断，有待判尾料时保留未知',()=>{
 for(const [reuse,kind] of [['35','reuse'],['0','reuse'],['35.001','short'],['','unknown']]){
  const r=arrange(sample({reuse}));check(r);
  assert.equal(r.groups[0].kind,kind);assert.equal(r.ledger[kind],35000);
  assert.equal(r.scrap,kind==='unknown'?null:kind==='short'?54000:19000);
  assert.equal(r.occupied,kind==='unknown'?null:kind==='short'?6000000:5965000);
  assert.equal(unitValue(r,r.gross),'360.00');
 }
 const exact=arrange(simple([row(997)],{reuse:''}));check(exact);
 assert.equal(exact.occupied,1000000);
});
test('工艺加长按行覆盖，0 与留白不同，不加倍',()=>{
 const r=arrange(sample({rows:[row(1000,2),row(1000,1,0),row(1000,2,3.1)]}));check(r);
 assert.deepEqual(r.demands.map(d=>millimetres(d.blank)),['1002','1000','1003.1']);
 assert.equal(r.ledger.allowance,10200);assert.equal(r.ledger.net,5000000);
 assert.equal(metres(r.blank),'5.0102');
});
test('圆棒净长及两端加工余量分列，毛坯只向上取整一次，不再叠加统一加长',()=>{
 for(const [length,coreLength,expectedCore,expectedExtra] of [
  [100.0123,96.0122,'96.013','4'],[100.0123,96.0118,'96.012','4.001'],[100,100,'100','0']
 ]){
  const seed=sourceSeed({key:'2',name:'棒料',length,coreLength});
  assert.equal(seed.length,expectedCore);assert.equal(seed.extra,expectedExtra);
  const p=newPlan(seed);Object.assign(p,{stock:'2000',kerf:'1',extra:'3'});p.rows[0].qty='5';
  const r=arrange(p);check(r);
  assert.equal(r.demands[0].blank,Math.ceil(length*1000));assert.equal(r.ledger.allowance,scaled(expectedExtra)*5);
 }
 assert.equal(sourceSeed({key:'7',length:90,coreLength:91}).length,'');
});
test('相同毛坯长度跨需求行汇总，分切刀数保留齐端节省',()=>{
 const p=simple([row(497,2,3),row(500,2),row(100,3,0)],{stock:'1003',flush:true});
 const r=arrange(p);check(r);
 assert.deepEqual(r.byBlank,[
  {blank:500000,rows:[1,2],count:4,cuts:2,totalBlank:2000000},
  {blank:100000,rows:[3],count:3,cuts:3,totalBlank:300000}
 ]);
 assert.match(resultBody(r,'demands',1),/按毛坯长度合并/);
 assert.match(cutCsv(p,r),/按毛坯长度汇总/);
});
test('齐端只允许恰好用尽，不能消失一部分锯缝',()=>{
 for(const flush of [false,true]){
  for(const n of [998,999,1001])assert.equal(arrange(simple([row(n)],{flush})).valid,false);
  const zero=arrange(simple([row(997)],{flush}));check(zero);
  assert.equal(zero.saved,0);assert.equal(zero.cutPieces,1);
 }
 assert.equal(arrange(simple([row(1000)])).valid,false);
 const direct=arrange(simple([row(1000,7)],{flush:true}));check(direct);assert.equal(direct.cuts,0);assert.equal(direct.bars,7);
 const mixed=arrange(simple([row(497,2),row(500,2)],{flush:true}));check(mixed);
 assert.equal(mixed.bars,2);assert.equal(mixed.saved,2);assert.equal(mixed.cuts,2);assert.equal(mixed.ledger.kerf,6000);
 const narrow=arrange(simple([row(498),row(498)],{flush:true}));check(narrow);
 assert.equal(narrow.bars,2);assert.equal(narrow.saved,0);
 const trimmed=arrange(sample({rows:[row(5988,1)],flush:true}));
 check(trimmed);assert.equal(trimmed.cuts,2);assert.equal(trimmed.ledger.ends,4000);assert.equal(trimmed.ledger.kerf,6000);
});
test('米数和公斤 MOQ 对十进制边界精确向上取整，然后满足整包倍数',()=>{
 for(const [unit,moq,minBars] of [['kg','14.4',2],['kg','14.400001',3],['meters','12',2],['meters','12.000001',3],['bars','0',0],['bars','4',4]]){
  const r=arrange(sample({moq,unit,multiple:'2'}));check(r);
  assert.equal(r.minBars,minBars);assert.equal(r.purchased,Math.ceil(Math.max(1,minBars)/2)*2);
 }
 const enough=arrange(simple([row(700,7)],{moq:'3',multiple:'4'}));check(enough);assert.equal(enough.purchased,8);assert.equal(enough.unopened,1);
});
test('未知米重、料价、按重起订和明确零价分别处理',()=>{
 const mass=arrange(sample({kgm:'',unit:'kg',moq:'100'}));check(mass);
 assert.equal(mass.gross,null);assert.equal(mass.minBars,null);assert.equal(mass.unopened,null);assert.equal(mass.ledger.sealed,null);
 assert.equal(mass.purchased,null);assert.equal(kilograms(mass,mass.opened),null);assert.equal(unitValue(mass,mass.opened),null);
 const free=arrange(sample({price:'0'}));check(free);assert.equal(unitValue(free,free.gross),'0.00');
 assert.ok(free.warnings.some(s=>s.includes('零元')));
 const missing=arrange(sample({price:''}));check(missing);assert.equal(unitValue(missing,missing.gross),null);
 const optional=arrange(sample({unit:'kg',moq:'0',kgm:''}));check(optional);
 assert.equal(optional.purchased,1);assert.equal(kilograms(optional,optional.gross),null);
 const half=arrange(simple([row(900)],{kgm:'1',price:'0.005'}));check(half);assert.equal(unitValue(half,half.gross),'0.01');
});
test('仅接受约定精度和范围，不自动修正缺失、负数或异常数量',()=>{
 assert.equal(scaled('１２，３４５．６７８'),12345678);
 assert.equal(scaled('.5'),500);
 for(const bad of ['1e3','-1','',null,'0.1234','12,34','12mm','00.','1,2,3','    ','Infinity','NaN'])assert.equal(scaled(bad),null);
 for(const o of [{stock:''},{stock:'0'},{kerf:'-'},{front:'2.999'},{back:'2'},{front:'5999'},{price:'-1'},{price:'0.0000001'},
  {kgm:'0'},{multiple:'0'},{unit:'g'},{moq:'1.01'},{extra:''},{reuse:'-0.1'},{rows:[]},{rows:[row(200,0)]},{rows:[row(100,'1.5')]},
  {rows:[row(1,1000000),row(1,1)]},{rows:[row(7000)]},{rows:[row(10,1,'invalid')]},{unit:'kg',moq:'100000000',kgm:'0.000001'},
  {multiple:'999999',moq:'1000000'},{rows:Array(121).fill(row(1))}]){
  const r=arrange(sample(o));
  assert.equal(r.valid,false,JSON.stringify(o));assert.ok(r.errors.length>0);
 }
});
test('相同裁法合并存储，数量不生成逐件数组',()=>{
 const r=arrange(simple([row(97,1000000)],{moq:'0',multiple:'1'}));
 check(r);assert.equal(r.groups.length,1);assert.equal(r.groups[0].sequence.length,1);assert.equal(r.groups[0].copies,100000);
 assert.equal(r.bars,100000);assert.equal(r.gap,0);
});
test('长件下界强于总长度；有下界差额时不能宣称可节省',()=>{
 const count=arrange(simple([row(510,7)]));check(count);assert.equal(count.sumBound,4);assert.equal(count.countBound,7);assert.equal(count.lower,7);
 const p=simple([row(47,2),row(32,5),row(66,2),row(73,5)],{stock:'100',kerf:'0',reuse:'12'});
 const r=arrange(p);check(r);assert.equal(r.lower,8);assert.equal(r.gap,1);
 assert.match(caveats(p,r),/下界差额不等于/);
});
function optimum(lengths,stock,kerf,flush){
 const used=[];const sorted=lengths.slice().sort((a,b)=>b-a);
 let best=lengths.length;
 function search(i){
  if(i===sorted.length){best=Math.min(best,used.length);return}
  if(used.length>=best)return;
  const v=sorted[i]+kerf,seen=new Set();
  for(let j=0;j<used.length;j++){
   const prev=used[j],next=prev+v;
   if(seen.has(prev)||next>stock&&!(flush&&next===stock+kerf))continue;
   seen.add(prev);used[j]=next;search(i+1);used[j]=prev;
  }
  used.push(v);search(i+1);used.pop();
 }
 search(0);return best;
}
test('与小规模独立穷举对照，上下界包住最少开料支数',()=>{
 let state=90210;
 const next=n=>{state=state*48271%2147483647;return state%n};
 for(let t=0;t<40;t++){
  const stock=35+next(20),kerf=next(4),flush=!!next(2);
  const lengths=Array.from({length:3+next(5)},()=>1+next(stock-kerf));
  const rows=Array.from(new Set(lengths),len=>row(len,lengths.filter(x=>x===len).length));
  const r=arrange(simple(rows,{stock:String(stock),kerf:String(kerf),flush,reuse:'6'}));
  check(r);
  const best=optimum(lengths,stock,kerf,flush);
  assert.ok(r.lower<=best&&r.bars>=best);
 }
});
test('示例独立，排料图、用量表、平衡表和 CSV 使用同一结果',()=>{
 const p=demoPlan(),r=arrange(p);check(r);
 assert.deepEqual([r.pieces,r.bars,r.lower,r.purchased,r.cuts],[20,5,5,8,30]);
 assert.equal(unitValue(r,r.gross),'1440.00');
 assert.equal(metres(r.occupied),'28.252');
 for(const [tab,pattern] of [['graphics',/种排法/],['demands',/28\.072/],['balance',/1\.748/]])assert.match(resultBody(r,tab,1),pattern);
 assert.match(summary(r),/¥1,440\.00/);assert.match(cutCsv(p,r,true),/虚构演练/);
 const unknown=arrange(sample({kgm:'',unit:'kg'}));
 assert.match(resultBody(unknown,'balance',1),/开料总长已平衡/);
 assert.doesNotMatch(summary(unknown),/¥0\.00/);
});
test('复制表格仅追加经过检查的行，未知单位禁止混排',()=>{
 const rows=readCuts('\ufeff名称\t净长 mm\t件数\t加长 mm\r\n长边\t1000\t2\t4\r\n短边\t500\t4\t0');
 assert.equal(rows.length,2);assert.equal(rows[1].extra,'0');
 assert.equal(readCuts('短边\t500\t4')[0].extra,'');
 for(const s of ['','名称\t净长 inch\t件数\nA\t2\t1','名称\t净长\t件数\t备注\nA\t2\t1\t3',
  'A\t5\t0','A\t5\t1.2','A\t-10\t2','A\t5\t1\t-1','A\t5\t1\t2\t3','A\t5\t999999\nB\t1\t2','A\t=1+2\t5'])assert.throws(()=>readCuts(s));
});
test('底稿按选件独立，保留输入错误以便恢复后纠正，严格处理形状与实例范围',()=>{
 const a=sourceSeed({key:'12,0,1,1',name:'A<图>',length:158.23406,kgm:1.0254971,price:null});
 assert.deepEqual(a,{key:'0,1,12',name:'A<图>',length:'158.235',kgm:'1.025497',price:''});
 assert.equal(sourceSeed({length:1.005}).length,'1.005');
 const p=newPlan(a);p.price='-1';
 const record=writePlans(new Map([['',newPlan()],[p.key,p]]),p.key);
 const parsed=readPlans(record,[{id:0},{id:1},{id:12}]);
 assert.equal(parsed.active,p.key);assert.equal(parsed.plans.get(p.key).price,'-1');assert.equal(arrange(parsed.plans.get(p.key)).valid,false);
 p.price='17';assert.equal(record.plans[1].price,'-1');parsed.plans.get(p.key).price='19';assert.equal(record.plans[1].price,'-1');
 assert.throws(()=>readPlans(record,[{id:0}]));assert.deepEqual(readPlans(undefined),{plans:new Map(),active:''});
 assert.equal(writePlans(new Map(),''),undefined);
 for(const mutate of [d=>d.version=2,d=>d.active='-1',d=>d.plans[0].extra=0,d=>d.plans[0].flush='yes',d=>d.plans[0].unit='constructor',
  d=>d.plans[0].script='<script>',d=>d.plans[0].note='a'.repeat(501),d=>d.plans[0].profile='\n',d=>d.plans[0].rows=[],
  d=>d.plans[1].rows.push(d.plans[1].rows[0]),d=>d.plans.push(d.plans[0]),d=>d.plans[1].rows[0].key='1,0',d=>d.plans[0].key='__proto__']){
  const tampered=structuredClone(record);mutate(tampered);assert.throws(()=>readPlans(tampered));
 }
});
test('CSV 仅整支采购行列出采购金额，文本防公式，页面内容转义',()=>{
 const p=sample({title:'=2+3',profile:'\u200b@危险',note:'\u2060＋cmd',rows:[{...row(200,4),name:'<img src=x onerror=foo>'}]});
 const r=arrange(p);check(r);
 const csv=cutCsv(p,r);
 assert.ok(csv.startsWith('\ufeff'));assert.match(csv,/"'=2\+3"/);assert.match(csv,/"'@危险"/);assert.match(csv,/"'＋cmd"/);
 assert.doesNotMatch(resultBody(r,'graphics',1),/<img/);
 assert.doesNotMatch(resultBody(r,'demands',1),/<img/);
 const lines=csv.trim().split('\r\n').slice(1).map(s=>s.split(','));
 assert.equal(lines.filter(c=>c[16]!=='""'&&c[16]!=='').length,1);
 assert.equal(lines.filter(c=>c[3]==='"长度平衡"').length,8);
 assert.throws(()=>cutCsv(p,arrange(sample({stock:''}))));
});

