// node --test tests/bom*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {readTable,mapTable,textExample,csvExample,decodeBytes,millionths,extension,csvCell} from '../bom-data.js';
import {catalog,inBranch,inspect,confirmBatch,changeLink,exclude,include,createBook,writeBook,readBook,differenceCSV} from '../bom-core.js';
import {createBom} from '../bom.js';

const tab=(input,sep='auto')=>{const t=readTable(input,sep);return mapTable(t,t.map)};
const fixture=(name,id,extra={})=>({name,id,type:name.replace(/\s*#\d+$/,''),path:['整机','侧框'],size:[2,3,4],...extra});
const make=(parts,source,ids=null)=>{
 const all=catalog(parts);
 const book=createBook(tab(source),all,ids);
 return {all,book};
};
const source='料号\t名称\t单套数量\t单位\t未税单价（元）\t分总成\t备注\r\n';
const first='A-100-L\t左支架\t1\t件\t12.30\t侧框\t测试';
const second='A-100-R\t右支架\t1\t件\t12.30\t侧框\t右侧';
const small=[fixture('A-100-L 左支架',0),fixture('A-100-R 右支架',1)];
const smallSource=source+first+'\r\n'+second;

test('UTF, CSV, TSV, semicolon, quoted fields and physically numbered source rows',()=>{
 const text='\ufeff料号,名称,单套数量,备注\r\n\r\n0012,"左,支架","1,234","第一行\r\n第二行""证据"""\r\n0004,  垫圈  ,2,OK';
 const t=readTable(text);
 assert.equal(t.source,text);assert.equal(t.rows.length,2);
 assert.deepEqual(t.rows.map(r=>r.line),[3,5]);
 const m=mapTable(t,t.map);
 assert.equal(m.rows[0].code,'0012');assert.equal(m.rows[0].name,'左,支架');
 assert.equal(m.rows[0].quantity,1234e6);
 assert.equal(m.rows[0].note,'第一行\n第二行"证据"');
 assert.equal(m.rows[1].name,'  垫圈  ');
 assert.equal(readTable(textExample()).sep,'\t');assert.equal(readTable(csvExample(true)).sep,',');
 assert.equal(tab('名称;每套数量;单位\n螺钉;2;件').rows[0].quantity,2e6);
 assert.equal(decodeBytes(Buffer.from(text)).slice(0,2),'料号');
 assert.equal(decodeBytes(Buffer.from(text,'utf16le')).slice(0,2),'料号');
 assert.throws(()=>decodeBytes(new Uint8Array([0xff,0xb1,0x81])),/解码/);
 assert.equal(decodeBytes(new Uint8Array([0xc1,0xcf,0xba,0xc5]),'gb18030'),'料号');
});

test('Ambiguous columns, malformed input and duplicate headings block import',()=>{
 for(const text of ['名称,数量\na,1,2','名称,数量\na,"1','名称,数量\na,"1"k','名称,数量\na,\u00002','名称,数量','标题\n正文']){
  assert.throws(()=>readTable(text),text);
 }
 for(const text of ['名称,数量,单套数量\n螺钉,1,1','单套数量,包装\n1,箱','名称,数量\n,1','名称,备注\na,b']){
  assert.throws(()=>tab(text),text);
 }
 const t=readTable('PN,Qty,Name,单价,合计\nA-10,1,框架,8,8');
 const mapped=mapTable(t,t.map);
 assert.equal(mapped.priced,false);assert.deepEqual(mapped.skipped,['单价','合计']);
 const remap=mapTable(t,['code','qty','name','price','']);
 assert.equal(remap.rows[0].amount,'8.00');
 assert.throws(()=>mapTable(t,['code','qty','name','__proto__','']));
});

test('Gross, non-CNY and aggregate prices never silently become ex-tax CNY prices',()=>{
 for(const heading of ['金额','含税单价','总价','单价(USD)','价税合计','价格美元','单价（含税）']){
  const t=readTable('料号,数量,'+heading+'\nA,1,100');
  assert.throws(()=>mapTable(t,['code','qty','price']),/疑似/);
 }
 const t=readTable('物料号,数量,未税单价,币种,是否含税\nA,2,1.23,USD,否\nB,1,3,元,是\nC,2,0,人民币,否\nD,1,85,,');
 const m=mapTable(t,['code','qty','price','','']);
 assert.equal(m.rows[0].unitPrice,null);assert.equal(m.rows[1].amount,null);assert.equal(m.rows[2].amount,'0.00');assert.equal(m.rows[3].amount,null);
 assert.deepEqual(m.rows[0].problems,['币种待核']);assert.deepEqual(m.rows[1].problems,['税价待核']);
});

test('Decimal quantities and unit prices use exact arithmetic; blanks remain unknown',()=>{
 assert.equal(millionths('１２，３４５．６'),12345600000);
 assert.equal(extension(3_000_000,135000), '0.405');
 assert.equal(extension(500000,1), '0.0000005');
 assert.equal(extension(1e14,1e14),'10000000000000000.00');
 for(const value of ['','-1','+1','2.5e3','1,2','1+2','0x45','3.0000001','100000001','NaN','Infinity','￥2','2元']){
  assert.equal(millionths(value),null,value);
 }
 const rows=tab('料号,数量,未税单价\nA,1,\nB,0,7.59\nC,2,0\nD,3,-1').rows;
 assert.deepEqual(rows.map(r=>r.amount),[null,null,'0.00',null]);
 assert.deepEqual(rows[1].problems,['用量待核']);
});

test('Only a unique exact candidate is offered and it remains unlinked',()=>{
 const {all,book}=make(small,smallSource);
 const a=inspect(book,all);
 assert.equal(a.suggested,2);assert.equal(a.graph.linked,0);
 assert.equal(a.entries[0].suggestion.id,0);assert.equal(a.entries[0].status,'pending');
 assert.equal(a.entries[0].count,null);assert.equal(a.entries[0].delta,null);
 assert.equal(a.entries[0].basis,'料号完全相同');
 assert.equal(a.entries[1].suggestion.id,1);
 const linked=inspect(changeLink(book,0,'each',[[0]]),all);
 assert.equal(linked.entries[0].status,'equal');assert.equal(linked.entries[0].delta,0);
 assert.equal(linked.entries[1].status,'pending');
});

test('Similar names, generic names, wrong side, conflicting codes, other branches and repeated parts need manual review',()=>{
 const cases=[
  [fixture('A-100-L 左支撑件',0)], [fixture('A-100-R 左支架',0)], [fixture('A-100-L 右支架',0)],
  [fixture('A-100-L 左支架',0,{path:['后桥']})],[fixture('A-100-L 左支架',0,{cad:{kind:'surface'}})],
  [fixture('A-100-L 左支架',0),fixture('A-100-L 左支架 #2',1)]
 ];
 for(const parts of cases){
  const {all,book}=make(parts,source+first);
  assert.equal(inspect(book,all).suggested,0,JSON.stringify(parts));
 }
 for(const s of ['Part_1','实体 1','组件 / 实体 2','MANIFOLD_SOLID_BREP']){
  const {all,book}=make([fixture(s,0)],'名称,数量\n'+s+',1');
  assert.equal(inspect(book,all).suggested,0);
 }
 const {all,book}=make(small,source+first+'\n'+first);
 const a=inspect(book,all);
 assert.equal(a.suggested,0);assert.ok(a.entries.every(e=>e.flags.includes('料号重复')));
});

test('Using one duplicate does not automatically promote the only remaining instance',()=>{
 const {all,book}=make([fixture('支架',0),fixture('支架 #2',1)],'名称,数量\n支架,1\n另件,1');
 const audit=inspect(changeLink(book,1,'each',[[1]]),all);
 assert.equal(audit.entries[0].pool.length,2);assert.equal(audit.suggested,0);
 assert.equal(audit.graph.free,1);
});

test('Repeated physical instances count individually and selected scope follows the complete tree prefix',()=>{
 const parts=Array.from({length:7},(_,id)=>fixture('垫片 #'+id,id,{path:['机架',id<4?'前盖':'后盖']}));
 const {book,all}=make(parts,'名称,单套数量\n垫片,4',[0,1,2,3]);
 const branch=all.paths.find(p=>p.label==='机架 / 前盖');
 assert.equal(branch.count,4);
 assert.deepEqual(all.items.filter(x=>inBranch(x,branch.key)).map(x=>x.id),[0,1,2,3]);
 const audit=inspect(changeLink(book,0,'each',[[0,1,2]]),all);
 assert.equal(audit.entries[0].instances,3);assert.equal(audit.entries[0].delta,-1);assert.equal(audit.entries[0].status,'gap');
 assert.equal(audit.graph.all,4);assert.equal(audit.graph.free,1);
 assert.throws(()=>changeLink(book,0,'each',[[0,4]]),/越界/);
});

test('Explicit kits count complete user combinations, never divide arbitrary part totals',()=>{
 const parts=['轴','套圈','轴','套圈','垫片'].map((name,i)=>fixture(name,i));
 const {book,all}=make(parts,'名称,数量,单位,未税单价\n传动组件,2,套,30\n限位件,1,个,12');
 const linked=changeLink(book,0,'kit',[[0,1],[2,3]]);
 const a=inspect(linked,all);
 assert.equal(a.entries[0].count,2);assert.equal(a.entries[0].instances,4);
 assert.equal(a.entries[0].delta,0);assert.equal(a.entries[0].status,'equal');
 assert.equal(a.entries[0].row.amount,'60.00');assert.equal(a.graph.free,1);
 assert.deepEqual(a.owner.get(2),{index:0,set:2});
 const mixed=inspect(changeLink(book,0,'kit',[[0,1],[2,3,4]]),all);
 assert.match(mixed.entries[0].flags.join(','),/各套构成不同/);
 assert.equal(mixed.entries[0].status,'check');
 assert.throws(()=>changeLink(book,0,'kit',[[0,1],[2,0]]),/重复/);
 assert.throws(()=>changeLink(linked,1,'each',[[2]]),/重复/);
 assert.throws(()=>changeLink(linked,0,'kit',[[]]));
});

test('Coincident copies remain distinct but flagged until explicitly accounted for',()=>{
 const mesh={geometry:{}},matrix={elements:[]},box={min:{x:0,y:0,z:0},max:{x:1,y:2,z:3}};
 const parts=[0,1].map(id=>fixture('端板 #'+id,id,{mesh,matrix,box,tris:12}));
 const {book,all}=make(parts,'名称,数量\n端板,2');
 const audit=inspect(changeLink(book,0,'each',[[0,1]]),all);
 assert.equal(audit.graph.overlap,2);assert.equal(audit.entries[0].instances,2);
 assert.equal(audit.entries[0].delta,0);assert.match(audit.entries[0].flags.join(','),/同位/);
 assert.equal(audit.entries[0].status,'check');
 const skipped=exclude(book,[1],'受控清单确认重复');
 assert.equal(inspect(skipped,all).graph.excluded,1);
 assert.equal(inspect(include(skipped,[1]),all).graph.free,2);
 assert.throws(()=>changeLink(skipped,0,'each',[[1]]));
 assert.throws(()=>exclude(book,[0],''));assert.throws(()=>exclude(skipped,[1],'重复'));
});

test('Left/right conflicts, mixed part names and different bounding boxes produce actionable signals',()=>{
 const parts=[fixture('左支架',0),fixture('右支架',1,{size:[20,3,4]})];
 const {book,all}=make(parts,'名称,数量\n左支架,2');
 const r=inspect(changeLink(book,0,'each',[[0,1]]),all).entries[0];
 assert.equal(r.status,'check');
 for(const t of ['左右标记不一致','混有左右件','同组包络不同'])assert.ok(r.flags.includes(t));
});

test('Unmodeled consumables and parent headings preserve original quantities and monetary boundaries',()=>{
 const {all,book}=make(small,'名称,单套数量,单位,未税单价\n胶水,0.05,kg,120\n侧框合计,1,套,100\n辅件,1,m,8');
 assert.throws(()=>changeLink(book,0,'noModel',[],'  '));
 const linked=changeLink(changeLink(changeLink(book,0,'noModel',[],'点胶工艺未建模'),1,'summary',[],'费用由子项计'),2,'each',[[0]]);
 const a=inspect(linked,all);
 assert.equal(a.entries[0].delta,null);assert.equal(a.entries[0].row.amount,'6.00');
 assert.equal(a.entries[2].delta,null);assert.equal(a.entries[2].status,'check');assert.equal(a.counts.summary,1);
 const csv=readTable(differenceCSV(a));
 const col=csv.header.indexOf('单套未税金额（元）');
 assert.equal(csv.rows[0].cells[col],'6.00');assert.equal(csv.rows[1].cells[col],'');
 assert.equal(csv.rows[3].cells[col],'');assert.equal(csv.rows[4].cells[col],'');
});

test('A restored worksheet recomputes original text, rows and identities and isolates mutation',()=>{
 const {book,all}=make(small,smallSource,[0,1]);
 const initial=exclude(changeLink(book,0,'each',[[0]],'核对版本'),[1],'只作参考');
 const state=writeBook(initial);
 const restored=readBook(JSON.parse(JSON.stringify(state)),all);
 assert.deepEqual(writeBook(restored),state);assert.equal(restored.mapped.table.source,smallSource);
 state.links[0].groups[0][0]=88;state.excluded[0].ids[0]=99;state.scope[0]=-1;
 for(const b of [initial,restored]){
  assert.deepEqual(b.links[0].groups,[[0]]);assert.deepEqual(b.excluded[0].ids,[1]);assert.deepEqual(b.scope,[0,1]);
 }
 assert.deepEqual(readBook(undefined,all),null);assert.equal(writeBook(null),undefined);
 assert.equal(book.links.length,0);
 assert.equal(changeLink(initial,0,null).links.length,0);
});

test('Malformed restore is atomic and does not mark the review dirty',()=>{
 const {book}=make(small,smallSource);
 const state=writeBook(changeLink(book,0,'each',[[0]]));
 let marked=0;
 const model={parts:small};
 const c=createBom({getModel:()=>model,mark:()=>marked++});
 assert.equal(c.restoreState(state),true);
 const mutations=[s=>s.version++,s=>s.sample=1,s=>s.map[1]='constructor',s=>s.map.push(''),s=>s.separator='\n',
  s=>s.source='bad',s=>s.scope=[],s=>s.scope=[0,0],s=>s.scope=[1],s=>s.scope=['0'],s=>s.scope=undefined,
  s=>s.links[0].mode='not-real',s=>s.links[0].groups=[[2]],s=>s.links[0].groups=[[-1]],
  s=>s.links[0].groups=[['0']],s=>s.links.push(s.links[0]),s=>s.links[0].index=2,s=>s.links[0].note=9,
  s=>s.links[0].note='a'.repeat(501),s=>s.links[0].groups=[[0],[1]],s=>s.excluded=[{ids:[0],note:'核实'}],
  s=>s.excluded=[{ids:[1],note:''}],s=>s.links[0].__untrusted=true];
 for(const mutate of mutations){
  const bad=structuredClone(state);mutate(bad);
  assert.throws(()=>c.restoreState(bad),String(mutate));
  assert.deepEqual(c.saveState(),state);
 }
 assert.equal(c.restoreState(undefined),true);assert.equal(c.saveState(),undefined);assert.equal(marked,0);
});

test('Internal CSV has distinct row types, one price per purchasing row and inert formula payloads',()=>{
 const parts=[fixture('=HYPERLINK("x")',0),fixture('-2+3',1)];
 const {all,book}=make(parts,'料号,名称,数量,未税单价,备注,私有列\n00042,试件,2,5,@cmd,隐藏原文');
 const audit=inspect(changeLink(book,0,'kit',[[0,1]],'\t＝隐藏'),all);
 const csv=differenceCSV(audit,{config:{name:'@敏感图名'}});
 const t=readTable(csv);
 assert.equal(t.rows.length,3);assert.equal(t.rows[0].cells[3],'BOM 行');
 assert.equal(t.rows[1].cells[3],'图纸实例');
 assert.equal(t.rows.filter(x=>x.cells[12]).length,1);
 assert.ok(csv.includes("'00042"));assert.ok(csv.includes("'@cmd"));assert.ok(csv.includes("'=HYPERLINK"));
 assert.ok(csv.includes("'-2+3"));assert.ok(csv.includes("'＝隐藏"));
 assert.doesNotMatch(csv,/隐藏原文/);assert.match(writeBook(book).source,/隐藏原文/);
 assert.ok(csvCell(' \u200b+1').startsWith('"\'+'));
});

test('Reciprocal uniqueness also blocks distinct rows using code and name to claim the same drawing',()=>{
 const {book,all}=make([small[0]],'料号,名称,数量,单位\nA-100-L,,1,件\n,左支架,1,件');
 const audit=inspect(book,all);
 assert.equal(audit.batch.length,0);assert.equal(audit.suggested,0);
 assert.ok(audit.entries.every(e=>!e.suggestion&&e.flags.includes('多行指向同一实例')));
});

test('Batch confirmation is explicit, atomic and restricted to two-sided unique name, code and one piece',()=>{
 const {all,book}=make(small,smallSource);
 const a=inspect(book,all);
 assert.equal(a.batch.length,2);
 const linked=confirmBatch(a,[1,0]);
 assert.equal(book.links.length,0);assert.equal(linked.links.length,2);
 assert.equal(inspect(linked,all).counts.equal,2);
 assert.throws(()=>confirmBatch(a,[0,2]));assert.throws(()=>confirmBatch(a,[0,0]));
 for(const text of [first.replace('件','套'),first.replace('件',''),first.replace('左支架',''),first.replace('1\t件','2\t件'),first.replace('A-100-L','')]){
  const example=make([small[0]],source+text);
  assert.equal(inspect(example.book,example.all).batch.length,0,text);
 }
});

test('Potential duplicate exclusion does not alter the count or membership in the source data',()=>{
 const {all,book}=make([fixture('支架',0),fixture('支架 #2',1)],'名称,数量\n支架,1');
 const candidate=inspect(exclude(book,[1],'重复实体'),all);
 assert.equal(candidate.suggested,0);
 assert.equal(candidate.items.length,2);assert.equal(candidate.graph.free,1);
});

test('An exact subset count still warns about unclaimed copies with the same identifier',()=>{
 const parts=[0,1,2,3].map(id=>fixture('垫圈 #'+id,id));
 const {all,book}=make(parts,'名称,数量\n垫圈,2');
 const a=inspect(changeLink(book,0,'each',[[0,1]]),all);
 assert.equal(a.entries[0].delta,0);assert.equal(a.entries[0].status,'check');
 assert.equal(a.entries[0].available,2);
 assert.ok(a.entries[0].flags.includes('还有 2 件同标识未关联'));
 const csv=readTable(differenceCSV(a));
 assert.deepEqual(csv.rows[0].cells.slice(-2),['4','2']);
 assert.equal(inspect(exclude(a.book,[2,3],'备件不随整机采购'),all).entries[0].status,'equal');
});

test('The local example remains explicitly fictional after being loaded from the CSV template',()=>{
 const {book,all}=make(small,csvExample(true));
 assert.ok(book.sample);assert.match(differenceCSV(inspect(book,all)),/虚构示例/);
});

test('BOM 数量与单价必须同单位，隐藏原始单位列也不能把公斤当件',()=>{
 for(const [unit,rate] of [['件','套'],['kg','件'],['箱','个'],['米','千克']]){
  const t=readTable('名称,数量,单位,未税单价（元/'+rate+'）\n空心料,10,'+unit+',15');
  for(const visible of [true,false]){
   const m=mapTable(t,['name','qty',visible?'unit':'','price']);
   assert.equal(m.rows[0].unitPrice,null);assert.equal(m.rows[0].amount,null);assert.ok(m.rows[0].problems.some(s=>s.includes('单位不一致')));
  }
 }
 for(const rate of ['元/百件','元/1000PCS','万元','千元','欧元','日元']){
  const t=readTable('名称,数量,未税单价（'+rate+'）\n模拟,10,12');
  assert.throws(()=>mapTable(t,['name','qty','price']),/疑似/);
 }
 for(const [u,r] of [['千克','kg'],['kg','公斤'],['件','PCS'],['只','件']]){
  const t=readTable('名称,数量,单位,未税单价（元/'+r+'）\n模拟,2,'+u+',1.25');
  assert.equal(mapTable(t,['name','qty','unit','price']).rows[0].amount,'2.50');
 }
 const conflict=tab('名称,数量,单位,计价单位,未税单价\n型材,2,kg,米,10');
 assert.equal(conflict.rows[0].amount,null);
});
test('一盒、一袋及一箱的 BOM 不能自动对成一件图纸',()=>{
 for(const unit of ['盒','袋','箱','包']){
  const {all,book}=make([fixture('螺钉',0)],'名称,数量,单位\n螺钉,1,'+unit);
  assert.equal(inspect(book,all).suggested,0);
  const linked=inspect(changeLink(book,0,'each',[[0]]),all).entries[0];
  assert.equal(linked.status,'check');assert.equal(linked.delta,null);assert.match(linked.flags.join(' '),/换算/);
 }
});
