import test from 'node:test';
import assert from 'node:assert/strict';
import {createBom} from '../bom.js';
import {readTable,mapTable} from '../bom-data.js';
import {catalog,createBook,changeLink,inspect,differenceCSV,writeBook,readBook} from '../bom-core.js';
import {loadedScope} from '../bom-range.js';
const parts=[{id:0,name:'P-008 压板',path:['机架'],size:[20,40,5]},{id:1,name:'P-009 衬板',path:['外壳'],size:[20,10,2]}];
const table=readTable('料号\t名称\t单套数量\t单位\t未税单价（元）\nP-008\t压板\t1\t件\t10.50\nP-009\t衬板\t2\t件\t8.00');
const mapped=mapTable(table,table.map);
const scopes=[
 [{config:{scope:{stepBranch:true,included:2,selected:5,omitted:3,picks:[0,1],source:'私有原文件'}}},/STEP 选读 2 \/ 5 项 · 略过 3 项/],
 [{config:{scope:{included:2,selected:2,omitted:0,moduleSummary:[{unknown:true,name:'私有原文件'}],filled:2}}},/Creo.*2 \/ 2.*补面 2 处.*未知分支/],
 [{config:{scope:{included:2,selected:4,omitted:2,duplicateSkipped:1}},skipped:2},/Creo.*2 \/ 4.*略过 2 项.*跳过 2 个空网格/],
 [{skipped:4},/跳过 4 个空网格/]
];
function linked(ids=null){
 const full=catalog(parts);
 const first=changeLink(createBook(mapped,full,ids),0,'each',[[0]]);
 return ids?first:changeLink(first,1,'each',[[1]]);
}

test('BOM 按当前模型范围核对，旧底稿保持原有关联及金额，局部读入不能集中确认或宣称齐套',()=>{
 const full=catalog(parts),a=inspect(linked(),full),state=writeBook(a.book);
 assert.equal(loadedScope({parts}),'');
 assert.equal(inspect(createBook(mapped,full),full).batch.length,1);
 assert.deepEqual(a.entries.map(e=>e.status),['equal','gap']);
 for(const [src,pattern] of scopes){
  const model={...src,parts},all=catalog(parts,model);
  assert.match(all.range,pattern);
  const manual=inspect(createBook(mapped,all),all);
  assert.equal(manual.batch.length,0);assert.equal(manual.suggested,1);
  const restored=inspect(readBook(structuredClone(state),all),all);
  assert.deepEqual(writeBook(restored.book),state);
  assert.deepEqual(restored.entries.map(e=>e.status),['check','gap']);
  assert.deepEqual(restored.entries.map(e=>e.delta),[0,-1]);
  for(const csv of [differenceCSV(restored),differenceCSV(restored,model),differenceCSV(a,model)]){
   assert.doesNotMatch(csv,/私有原文件|整图|全图|数量相符/);
   const data=readTable(csv);
   assert.equal(data.rows.length,4);
   assert.ok(data.rows.every(r=>pattern.test(r.cells[2])&&r.cells[2].includes('完整性待核')));
   assert.equal(data.rows[0].cells[14],'证据待核');assert.equal(data.rows[1].cells[14],'数量有差');
   assert.deepEqual(data.rows.map(r=>r.cells[12]),['10.50','16.00','','']);
  }
  const subset=inspect(readBook(writeBook(linked([0])),all),all);
  const exportSubset=readTable(differenceCSV(subset,model));
  assert.equal(exportSubset.rows.length,3);
  assert.match(exportSubset.rows[0].cells[2],/已载入中指定 1 实例/);
 }
 assert.equal(inspect(readBook(state,full),full).entries[0].status,'equal');
});
import {JSDOM} from './optional-dom.mjs';
test('BOM 弹窗在首次导入、旧底稿回读和重新打开完整图时正确重建范围', {skip:!JSDOM},()=>{
 const dom=new JSDOM('<!doctype html><body></body>'),w=dom.window,oldDocument=globalThis.document;
 globalThis.document=w.document;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false};
 let model={parts,...scopes[0][0]};
 const messages=[],bom=createBom({getModel:()=>model,notify:t=>messages.push(t)});
 const find=k=>w.document.querySelector('[data-b="'+k+'"]');
 try{
  bom.open();assert.match(find('coverage').textContent,scopes[0][1]);
  assert.match(w.document.querySelector('[data-bf="scope"]').options[0].textContent,/本图已载入 · 2 件/);
  const state=writeBook(linked());bom.restoreState(state);bom.open();
  assert.match(find('coverage').textContent,scopes[0][1]);
  assert.match(find('stats').textContent,/本图已载入 2/);
  assert.match(find('lines').textContent,/证据待核/);
  assert.match(w.document.querySelector('[data-bact="export"]').title,/全部 2 行.*含隐藏件/);
  assert.deepEqual(bom.saveState(),state);
  model={parts};bom.restoreState(state);bom.open();
  assert.equal(find('coverage'),null);assert.match(find('lines').textContent,/数量相符/);
  assert.deepEqual(messages,[]);
 }finally{bom.reset();w.close();globalThis.document=oldDocument}
});

test('自动识别件/套不能乘元/套，手动选择毫米数量不能乘米价。旧底稿重算时保留字面价格',()=>{
 for(const [qty,price] of [['件/套','未税单价元/套'],['单套数量（mm）','单价（元/米）'],['单套数量（毫米）','单价（元/米）'],['单套数量 (PCS)','未税单价元/套'],['单套数量（件）','千件价（元）'],['单套数量（个）','未税百件价'],['数量（g）','单价（元/kg）']]){
  const source='名称\t'+qty+'\t'+price+'\n压板\t1000\t42';
  const t=readTable(source),mapping=qty==='件/套'?t.map:['name','qty','price'];
  const all=catalog(parts),state={version:1,source,sep:'\t',map:mapping,scope:null,sample:false,links:[],excluded:[]};
  const restored=readBook(state,all);
  const row=restored.mapped.rows[0];
  assert.equal(row.amount,null,qty+price);assert.equal(row.price,'42');assert.ok(row.problems.includes('数量与单价单位不一致'));
  assert.deepEqual(writeBook(restored),state);
  assert.equal(readTable(differenceCSV(inspect(restored,all))).rows[0].cells[12],'');
 }
 for(const [qty,unit] of [['单套数量（毫米）','mm'],['单套数量（PCS）','件'],['件/套','件'],['数量(千克)','kg'],['用量(m²)','平方米']]){
  const t=readTable('名称\t'+qty+'\t未税单价（元/'+unit+'）\n压板\t2\t42');
  const a=mapTable(t,['name','qty','price']);
  assert.equal(a.rows[0].amount,'84.00',qty+' '+unit);
  assert.ok(a.rows[0].displayUnit);assert.equal(a.rows[0].unit,'');
 }
});
