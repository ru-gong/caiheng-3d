import test from 'node:test';
import assert from 'node:assert/strict';
import {describeModel,matchParts,describeRows,ask,manualState,setManual,defaults,canKeepLinks} from '../revision-core.js';
import {compareWarnings,revisionCSV,revisionHTML} from '../revision-output.js';

function drawing(n,scope,skipped=0){
 const parts=['P001 压板','P002 底座','P003 轴套','P004 轴','P005 防尘罩'].slice(0,n)
   .map((name,id)=>({id,name,path:['本体'],size:[20,40,5],center:[id*12,0,0],cad:{kind:'solid',volume:2200}}));
 return describeModel({config:{name:'虚构件',format:'STEP',scale:1,scope},hash:'测试指纹',parts,skipped},parts.map(()=>({volume:2200,area:1600})));
}
const step={stepBranch:true,included:1,selected:5,omitted:4,source:'私有文件路径'};
const creo={included:1,selected:3,omitted:2,moduleSummary:[{unknown:true,name:'私有文件路径'}]};
test('局部选读、Creo 或缺件时，任一侧少载入的 4 件只列待核，内部表列两侧范围',()=>{
 const whole=drawing(5);
 for(const partial of [drawing(1,step),drawing(1,creo),drawing(1,null,4)]){
  for(const [reference,current] of [[whole,partial],[partial,whole]]){
   const rows=describeRows(matchParts(reference,current)).rows;
   const warnings=compareWarnings(reference,current);
   assert.ok(warnings.some(s=>s.includes(partial.range)));
   assert.equal(rows.filter(r=>r.group==='quiet').length,1);
   assert.equal(rows.filter(r=>r.group==='uncertain').length,4);
   for(const r of rows.filter(r=>!r.o||!r.n)){
    assert.ok(r.tags.includes('可能未载入'));
    assert.match(ask(r).join(''),/完整装配/);
   }
   const ctx={reference,current,settings:defaults,rows,filter:'all',search:'',warnings};
   for(const text of [revisionHTML(ctx),revisionCSV(ctx)]){
    assert.ok(text.includes(partial.range));assert.match(text,/对应待核/);
    assert.doesNotMatch(text,/取消供货|疑新增|疑移除|私有文件路径/);
   }
  }
 }
 assert.equal(canKeepLinks(drawing(1),drawing(1,step)),false);
 assert.equal(canKeepLinks(drawing(1,step),drawing(1,step)),true);
});
test('保留核齐原图后的单边人工确认，撤回后恢复待核，完整导入仍保留疑移除提示',()=>{
 const ref=drawing(5),cur=drawing(1,step),manual=manualState();
 const row=()=>describeRows(matchParts(ref,cur,manual)).rows.find(r=>r.o?.id===3);
 setManual(manual,'solo',3,undefined);
 assert.equal(row().group,'old');assert.deepEqual(row().tags,['确认移除','载入范围受限']);
 setManual(manual,'revoke',3,undefined);
 assert.equal(row().group,'uncertain');
 assert.equal(describeRows(matchParts(ref,drawing(1))).rows.filter(r=>r.tags.includes('仅参考 · 疑移除')).length,4);
});
