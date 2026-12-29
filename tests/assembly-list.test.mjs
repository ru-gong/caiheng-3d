import test from 'node:test';
import assert from 'node:assert/strict';
import {occurrenceWarning,sourceBadge,showAssembly} from '../assembly-file.js';
import {JSDOM} from './optional-dom.mjs';

function item(id){
  const name='plate-'+id;
  return {id,name,raw:name,path:['fixture','row '+(id%4)],tris:12,mesh:{visible:true},cad:{kind:'solid',faces:6,original:6}};
}
test('Assembly warnings explain geometric evidence for each imported occurrence',()=>{
  const p=item(0);
  assert.equal(occurrenceWarning(p),'');
  assert.match(occurrenceWarning({...p,cad:null}),/网格/);
  assert.match(occurrenceWarning({...p,cad:{kind:'surface'}}),/曲面/);
  assert.match(occurrenceWarning({...p,cad:{...p.cad,missing:1}}),/缺面/);
  assert.match(occurrenceWarning({...p,cad:{...p.cad,original:7}}),/面数不一致/);
  const html=sourceBadge({...p,path:['<img>'],raw:'<script>',cad:{scopeProblem:'<b>error</b>'}});
  assert.doesNotMatch(html,/<img>|<script>|<b>/);
  assert.match(html,/&lt;script&gt;/);
});

test('Assembly list searches the loaded scope, paginates, and locates actual occurrences',{skip:!JSDOM},t=>{
  const dom=new JSDOM('<dialog id="dialog"><div id="dialogTitle"></div><div id="dialogBody"></div></dialog>');
  const old=globalThis.document;
  globalThis.document=dom.window.document;
  t.after(()=>{dom.window.close();if(old)globalThis.document=old;else delete globalThis.document;});
  const $=sel=>document.querySelector(sel);
  const dialog=$('#dialog');
  dialog.showModal=()=>{dialog.open=true;};
  dialog.close=()=>{dialog.open=false;};
  const parts=Array.from({length:83},(_,i)=>item(i));
  parts[26].alias='shaft <img>';parts[26].mesh.visible=false;
  parts[7].selected=true;
  parts[82].cad=null;
  parts[17].siblings=parts[57].siblings=[17,57];
  const model={parts,config:{name:'fixture <script>',format:'STEP',scope:{stepBranch:true}},skipped:3};
  let located,solo;
  const open=()=>showAssembly(model,v=>located=v,v=>solo=v);
  const filter=(kind,text='')=>{
    $('#asSelect').value=kind;
    $('#asFilter').value=text;
    $('#asFilter').dispatchEvent(new dom.window.Event('input'));
    return [...document.querySelectorAll('[data-locate]')].map(b=>Number(b.dataset.locate));
  };
  open();
  assert.match($('#dialogBody').textContent,/仅统计已载入范围/);
  assert.equal($('#dialogBody script, #dialogBody img'),null);
  assert.equal(document.querySelectorAll('[data-locate]').length,80);
  $('#asNext').click();
  assert.equal(document.querySelectorAll('[data-locate]').length,3);
  assert.equal($('#asNext').disabled,true);
  $('#asPrev').click();
  assert.deepEqual(filter('review'),[82]);
  assert.deepEqual(filter('selected'),[7]);
  assert.deepEqual(filter('hidden','SHAFT'),[26]);
  assert.deepEqual(filter('repeated','row 1'),[17,57]);
  assert.deepEqual(filter('selected','#26'),[]);
  assert.deepEqual(filter('all','#26'),[26]);
  $('[data-locate]').click();
  assert.equal(located[0],parts[26]);assert.equal(dialog.open,false);
  open();filter('review');$('[data-solo]').click();
  assert.equal(solo[0],parts[82]);assert.equal(dialog.open,false);
});
