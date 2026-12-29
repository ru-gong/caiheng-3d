import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import * as T from '../vendor/three/build/three.module.js';
import {openLightGlb} from '../light-glb.js';

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const optional={skip:!process.env.INSPECT_JSDOM};
async function dialogFixture(callback) {
  const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
  const {window}=new JSDOM('<body></body>'),{document}=window;
  const find=q=>document.querySelector(q),$=k=>find('[data-lgl="'+k+'"]');
  const before=globalThis.document,create=URL.createObjectURL,revoke=URL.revokeObjectURL;
  globalThis.document=document;
  const style=document.createElement('style');
  style.textContent=fs.readFileSync(new URL('../light-glb.css',import.meta.url),'utf8');
  document.head.append(style);
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new window.Event('close'));};
  const downloads=[],snapshots=[];
  URL.createObjectURL=blob=>{snapshots.push(blob);return 'blob:local/'+snapshots.length;};
  URL.revokeObjectURL=()=>{};
  window.HTMLAnchorElement.prototype.click=function(){downloads.push({name:this.download,url:this.href});};
  const geometry=new T.BoxGeometry(12,20,40);
  const parts=Array.from({length:15},(_,id)=>{
    const mesh=new T.Mesh(geometry);mesh.visible=id!==1&&id!==4;
    return {id,mesh,name:'<img src="a"> LocalName '+id,raw:'D:\\CONFIDENTIAL\\Original '+id,
      matrix:new T.Matrix4().makeTranslation(id*20,30,40),alias:'alias '+id,
      color:new T.Color(0x001122),displayColor:new T.Color(0x223344)};
  });
  const model={parts,config:{scope:{stepBranch:true}}},selection=parts.slice(0,3);
  const visible=parts.filter(p=>p.mesh.visible&&p.id!==2);
  const notices=[],open=overrides=>openLightGlb({model,selection,visible,notify:v=>notices.push(v),...overrides});
  async function done(){
    for(let k=0;k<200&&$('progress')&&!$('progress').hidden;k++)await wait(5);
    assert.ok($('progress')?.hidden);
  }
  async function json(i){
    const bytes=Buffer.from(await snapshots[i].arrayBuffer());
    return JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)).toString('utf8'));
  }
  try{await callback({window,document,open,$,find,downloads,snapshots,parts,notices,done,json});}
  finally{
    URL.createObjectURL=create;URL.revokeObjectURL=revoke;
    if(before===undefined)delete globalThis.document;else globalThis.document=before;
    window.close();
  }
}

test('Modal review, explicit hidden or full-display opt-in, re-confirmation, local-only staging and saving',
  optional,()=>dialogFixture(async({window,open,$,find,downloads,snapshots,done,json})=>{
    const panel=open();assert.ok(panel);
    assert.equal($('count').textContent,'1 件');
    assert.equal($('names').checked,false);assert.equal($('colors').value,'file');
    assert.equal($('allVisible').checked,false);assert.equal($('includeHidden').checked,false);
    assert.equal($('build').disabled,true);assert.equal($('save').hidden,true);
    assert.equal(find('img'),null);assert.match($('rangeNote').textContent,/选读/);
    assert.equal(window.getComputedStyle($('progress')).display,'none');
    $('agree').click();assert.equal($('build').disabled,false);
    $('includeHidden').click();assert.equal($('build').disabled,true);
    assert.equal($('count').textContent,'3 件');assert.match($('consent').textContent,/含 2 件隐藏件/);
    assert.equal($('list').querySelectorAll('em').length,2);
    $('allVisible').click();assert.equal($('includeHidden').checked,false);
    assert.equal($('hiddenRow').hidden,true);assert.equal($('count').textContent,'12 件');
    assert.equal($('list').children.length,8);
    $('next').click();assert.equal($('list').children.length,4);
    $('search').value='LocalName 13';$('search').dispatchEvent(new window.Event('input'));await wait(145);
    assert.equal($('list').children.length,1);assert.equal($('count').textContent,'12 件');
    $('agree').click();$('build').click();await done();
    assert.equal($('ready').hidden,false);assert.equal(snapshots.length,0);
    assert.equal($('settings').disabled,true);assert.equal(downloads.length,0);
    $('back').click();assert.equal($('build').disabled,true);assert.equal(snapshots.length,0);
    $('allVisible').click();assert.equal($('count').textContent,'1 件');$('includeHidden').click();
    $('agree').click();$('names').click();assert.equal($('agree').checked,false);
    assert.match($('naming').textContent,/3 个可用原名/);
    $('colors').value='display';$('colors').dispatchEvent(new window.Event('change'));
    $('agree').click();$('build').click();await done();$('save').click();
    assert.equal(downloads.length,1);assert.equal(downloads[0].name,'装配网格-3件.glb');
    const data=await json(0);
    assert.deepEqual(data.nodes.map(n=>n.name),['Original 0','Original 1','Original 2']);
    assert.doesNotMatch(JSON.stringify(data),/alias|CONFIDENTIAL|LocalName/);
    const color=new T.Color().fromArray(data.materials[0].pbrMetallicRoughness.baseColorFactor);
    assert.equal(color.getHex(),0x223344);
    $('back').click();$('names').click();$('allVisible').click();
    $('agree').click();$('build').click();await done();$('save').click();
    assert.equal(downloads.length,2);const anonymous=await json(1);
    assert.equal(anonymous.nodes.length,12);
    assert.ok(anonymous.nodes.every(n=>/^Part_\d{4}$/.test(n.name)));
    assert.doesNotMatch(JSON.stringify(anonymous),/alias|CONFIDENTIAL|Original |LocalName/);
    panel.close();assert.equal(find('dialog'),null);
  }));

test('No implicit full export, cancellation before encoding, stale visibility and stale transforms',
  optional,()=>dialogFixture(async({open,$,find,downloads,snapshots,parts,notices,done})=>{
    assert.equal(open({selection:[],visible:[]}),null);
    assert.equal(open({selection:[{}]}),null);assert.equal(notices.length,2);
    let panel=open({selection:[]});
    assert.equal($('count').textContent,'0 件');assert.ok($('agree').disabled);
    assert.ok(!$('allVisible').checked);$('allVisible').click();
    $('agree').click();$('build').click();$('cancel').click();await done();
    assert.match($('status').textContent,/未保存/);assert.equal(snapshots.length,0);
    assert.ok($('build').disabled);panel.close();
    panel=open({selection:[parts[1]]});assert.equal($('count').textContent,'0 件');
    assert.ok(!$('includeHidden').checked);$('includeHidden').click();assert.equal($('count').textContent,'1 件');
    $('agree').click();$('build').click();panel.close();await wait(15);
    assert.equal(find('dialog'),null);assert.equal(snapshots.length,0);
    panel=open();$('agree').click();parts[0].mesh.visible=false;$('build').click();await done();
    assert.match($('status').textContent,/范围有变化/);assert.equal(downloads.length,0);panel.close();
    parts[0].mesh.visible=true;panel=open();$('agree').click();$('build').click();await done();
    parts[0].matrix.elements[12]+=5;$('save').click();
    assert.match($('status').textContent,/范围有变化/);assert.equal(downloads.length,0);
    assert.equal(snapshots.length,0);$('close').click();assert.equal(find('dialog'),null);
  }));

test('An opt-in source name changed after review cannot enter the saved file',
  optional,()=>dialogFixture(async({open,$,parts,done,snapshots})=>{
    const panel=open();
    $('names').click();$('agree').click();
    parts[0].raw='NEW_VENDOR_CODE';
    $('build').click();await done();assert.match($('status').textContent,/变化/);
    assert.equal(snapshots.length,0);
    $('names').click();$('names').click();$('agree').click();$('build').click();await done();
    parts[0].raw='CHANGED_AGAIN';
    $('save').click();assert.match($('status').textContent,/变化/);assert.equal(snapshots.length,0);
    panel.close();panel.close();
  }));

test('The local guide links exist, and each scope illustrates a different file membership',
  optional,()=>{
    const {JSDOM}=createRequire(import.meta.url)(process.env.INSPECT_JSDOM);
    const path=new URL('../light-glb-guide.html',import.meta.url),source=fs.readFileSync(path,'utf8');
    for(const [id,expected] of [['selected','只导出 A'],['hidden','导出 A 和 B'],['shown','改为导出 A 和 C']]){
      const {window}=new JSDOM(source),doc=window.document;
      try{
        for(const link of doc.querySelectorAll('[href],[src]')){
          const target=new URL(link.getAttribute('href')||link.getAttribute('src'),path);
          assert.equal(target.protocol,'file:');assert.ok(fs.existsSync(target));
        }
        doc.getElementById(id).click();
        const active=[...doc.querySelectorAll('.demo article')].filter(el=>window.getComputedStyle(el).display==='block');
        assert.equal(active.length,1);assert.equal(active[0].querySelector('strong').textContent,expected);
      }finally{window.close();}
    }
  });
