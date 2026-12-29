import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {catalogue,searchActions as find,openActions} from '../actions.js';

test('catalogue: synonyms and discovery from drawing and RFQ vocabulary',()=>{
 assert.equal(new Set(catalogue.map(x=>x[0])).size,catalogue.length);
 for(const [key,wanted] of [['ＰＲＴ','creo'],['铝价','repricing'],['阳极氧化','coating'],['间隙','gap'],['大图 STP','branch'],['机台 穴数','die'],['核价 模具吨位','injection'],['询价 回执','offers'],['毛坯','stock'],['GLB','light'],['孔距','m.centers'],['压铸','die'],['沿轴','station'],['爆炸','explode'],['混材','materialList'],['穿透','through']]){
   assert.ok(find(key).some(x=>x.row[0]===wanted),'Missing '+key);
 }
 assert.equal(find('返回原件').length,0);
 assert.equal(find('返回原件',{origin:true})[0].row[0],'origin');
 assert.deepEqual(find('注塑',{group:'看图'}),[]);
 assert.equal(find('间隙',{count:2})[0].row[0],'gap');
 assert.equal(find('间隙',{count:0}).find(x=>x.row[0]==='gap').hint,'需选 2 件');
 assert.equal(find('',{count:2})[0].row[0],'gap');
 assert.equal(find('',{count:1})[0].row[0],'money');
 assert.ok(find('选择工程师确认无误的牌号').length===0);
});
test('keyboard search respects IME, selection count, activation and closing',{skip:!process.env.INSPECT_JSDOM},()=>{
 const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
 const {window}=new JSDOM('<body><div id="popup"></div></body>'),{document}=window;
 const prev=globalThis.document;globalThis.document=document;
 window.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 window.HTMLElement.prototype.scrollIntoView=()=>{};
 window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new window.Event('close'))};
 const actions=[],execute=x=>actions.push(x);
 try{
   openActions({count:1,execute});openActions({count:1,execute});assert.equal(document.querySelectorAll('dialog').length,1);
   const input=document.querySelector('input'),key=(key,isComposing=false)=>input.dispatchEvent(new window.KeyboardEvent('keydown',{key,isComposing}));
   const enter=v=>{input.value=v;input.dispatchEvent(new window.Event('input'))};
   key('Enter',true);assert.deepEqual(actions,[]);
   enter('两件最短');key('Enter');assert.deepEqual(actions,[]);
   enter('<img>');assert.equal(document.querySelector('img'),null);
   document.querySelector('[data-group="量测"]').click();enter('角度');
   const first=input.getAttribute('aria-activedescendant');key('ArrowDown');assert.notEqual(input.getAttribute('aria-activedescendant'),first);
   key('ArrowUp');assert.equal(input.getAttribute('aria-activedescendant'),first);
   enter('圆心距');key('Enter');
   assert.deepEqual(actions,['m.centers']);assert.equal(document.querySelector('dialog'),null);
 }finally{window.close();globalThis.document=prev}
});

test('inspection link verifies file, range, duplicates and membership before applying',async()=>{
 const {partsFromLink}=await import('../actions.js');
 const model={hash:'a'.repeat(64),parts:[{id:0},{id:1},{id:2}]};
 const tag='#parts='+model.hash.slice(0,20)+',';
 assert.deepEqual(partsFromLink(tag+'2,0',model),[model.parts[2],model.parts[0]]);
 for(const x of ['0,0','0,','3','0,1,3','01','-1','', '1x','1\n','5e-1',Array(90).fill(1).join(',')])
   assert.equal(partsFromLink(tag+x,model),null,x);
 assert.equal(partsFromLink(tag+'1',{...model,hash:'b'.repeat(64)}),null);
});

import {reviewMember,reviewTarget} from '../actions.js';
test('the local STEP index only focuses exact, complete and known source occurrences',()=>{
 const h='da'.repeat(32),f={hash:h,count:1,items:[[0,7,24,'hold','order <x>']]};
 const url='#item='+h.slice(0,20)+',0';
 const t=reviewTarget([f],url);
 assert.ok(t&&t.mode==='hold'&&t.prototype===7);
 assert.equal(reviewTarget([f,f],url),null);
 for(const s of ['#item=',url+'7',url+'x',url+',2',url.replace('da','dc'),url.replace(',0',',1'),url.replace(',0',',00')])assert.equal(reviewTarget([f],s),null);
 const p={id:0,stepPrototype:7,cad:{kind:'solid',original:24,faces:24,missing:0}};
 const m={parts:[p],engine:'occt79.2',config:{file:{},format:'STEP'},hash:h,native:{missing:0}};
 assert.equal(reviewMember(t,m),p);
 for(const override of [{hash:h.slice(0,63)+'2'},{native:null},{skipped:1},{engine:'legacy'},{config:{...m.config,scope:{}}},{parts:[]},{parts:[{...p,stepPrototype:4}]},{parts:[{...p,cad:{...p.cad,faces:25}}]}])
   assert.equal(reviewMember(t,{...m,...override}),null);
});
