import {test} from 'node:test';
import assert from 'node:assert/strict';
import {catalog} from '../bom-core.js';
import {importPane} from '../bom-import.js';
import {JSDOM} from './optional-dom.mjs';
test('BOM 重选、拖入多份、读文件失败和查看示例均不丢失前表；不能沿用替换确认', {skip:!JSDOM},async()=>{
 const dom=new JSDOM('<body><div id="host"></div></body>'),w=dom.window,oldDocument=globalThis.document;
 globalThis.document=w.document;
 const parts=[{id:0,name:'模拟转轴',path:['本体']}],all=catalog(parts),host=document.getElementById('host');
 let next=null,last='';
 const close=importPane({host,all,existing:true,selection:parts,say(t){last=t||''},commit(book){next=book},back(){}});
 const get=k=>host.querySelector('[data-bf="'+k+'"]');
 const act=k=>host.querySelector('[data-bia="'+k+'"]');
 const raw='名称\t单套数量\t未税单价\n模拟转轴\t2\t25';
 const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
 async function drop(...files){
  const evt=new w.Event('drop',{bubbles:true,cancelable:true});
  Object.defineProperty(evt,'dataTransfer',{value:{files}});
  host.querySelector('.bom-import').dispatchEvent(evt);await tick();
 }
 function approve(){act('preview').click();get('net').click();get('replace').click();assert.ok(!act('commit').disabled)}
 try{
  get('source').value=raw;get('source').dispatchEvent(new w.Event('input',{bubbles:true}));approve();
  await drop({name:'一.csv'},{name:'二.csv'});
  assert.match(last,/一份/);assert.equal(get('source').value,raw);assert.ok(act('commit').disabled);assert.equal(next,null);
  approve();await drop({name:'原始报价.xlsx'});assert.ok(act('commit').disabled);assert.equal(get('source').value,raw);
  await drop({name:'编码错误.csv',size:2,arrayBuffer:async()=>new Uint8Array([0xff,0x81])});
  assert.ok(act('commit').disabled);assert.equal(get('source').value,raw);
  let resolve;
  await drop({name:'慢文件.csv',size:50,arrayBuffer:()=>new Promise(r=>resolve=r)});
  await drop({name:'一.csv'},{name:'二.csv'});resolve(Buffer.from('名称,数量\n过期表,100'));await tick();
  assert.equal(get('source').value,raw);assert.ok(act('commit').disabled);
  approve();act('example').click();
  assert.match(get('source').value,/虚构示例/);assert.equal(get('replace').checked,false);
  act('example').click();assert.equal(get('source').value,raw);
  approve();get('scope').value='selected';get('scope').dispatchEvent(new w.Event('change',{bubbles:true}));
  assert.ok(!get('replace').checked);assert.ok(act('commit').disabled);
  get('replace').click();act('commit').click();
  assert.equal(next.mapped.table.source,raw);assert.deepEqual(next.scope,[0]);assert.equal(next.sample,false);
 }finally{close.dispose();dom.window.close();globalThis.document=oldDocument}
});
