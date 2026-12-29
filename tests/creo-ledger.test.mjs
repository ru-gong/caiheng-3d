import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {ledgerHtml} from '../creo-ledger.js';

const row=n=>['未转 · 三轴参考','零件'+n+'.prt.1','序号 1',n+1,'12.5','0.5','2','铝材','补材料','原因','原件','','测试','','',n+1,0,n,1,'','仅内部',''];
test('Cannot silently change the scope or issue an empty ledger',()=>{
 assert.throws(()=>ledgerHtml({rows:[]}));
 const sample=row(2);
 sample[15]=4;assert.throws(()=>ledgerHtml({rows:[sample]}));
});
test('Ledger isolates the name, paginates and filters while keeping matching detail',{skip:!process.env.INSPECT_JSDOM},async()=>{
 const {JSDOM,VirtualConsole}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
 const errs=[],vc=new VirtualConsole();vc.on('jsdomError',e=>errs.push(e));
 const rows=Array.from({length:109},(_,i)=>row(i));
 const raw='</script><em>name</em>';rows[0][1]=raw;rows[1][7]='';
 const html=ledgerHtml({source:raw,range:'#1',rows});
 const doc=new JSDOM(html,{runScripts:'dangerously',virtualConsole:vc});
 const $=id=>doc.window.document.getElementById(id);
 assert.equal($('items').children.length,48);
 assert.equal($('detail').querySelectorAll('em').length,0);
 assert.equal($('name').textContent,raw);
 $('next').click();$('next').click();
 assert.equal($('items').children.length,13);
 assert.equal($('name').textContent,rows[96][1]);
 $('cards').children[3].click();
 assert.equal($('items').children.length,1);
 assert.equal($('name').textContent,rows[1][1]);
 $('reset').click();$('order').value='count';$('order').onchange();
 assert.equal($('name').textContent,rows.at(-1)[1]);
 $('search').value='牌号不存在';$('search').oninput();
 await new Promise(resolve=>setTimeout(resolve,130));
 assert.equal($('detail').hidden,true);assert.equal($('none').hidden,false);
 $('reset').click();assert.equal($('name').textContent,raw);
 assert.deepEqual(errs,[]);
 doc.window.close();
});
