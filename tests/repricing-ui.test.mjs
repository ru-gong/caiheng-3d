import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {BoxGeometry,Mesh,Matrix4} from '../vendor/three/build/three.module.js';
import {createProcurement} from '../procurement.js';
import {measureMesh} from '../procurement-geometry.js';
import {openRepricing} from '../repricing.js';
import {snapshot} from '../repricing-core.js';

import {JSDOM} from './optional-dom.mjs';
const optional={skip:!JSDOM};
const file=s=>readFileSync(new URL('../'+s,import.meta.url),'utf8');
async function mount(run){
 const w=new JSDOM('<!doctype html><head><style>'+file('repricing.css')+'</style></head><body><div id="cost"></div></body>').window;
 const previous=globalThis.document,worker=globalThis.Worker,create=URL.createObjectURL,revoke=URL.revokeObjectURL;
 const notices=[],downloads=[],blobs=[];
 globalThis.document=w.document;
 URL.createObjectURL=b=>{blobs.push(b);return 'blob:local-test-'+blobs.length};
 URL.revokeObjectURL=()=>{};
 w.HTMLAnchorElement.prototype.click=function(){downloads.push({name:this.download,blob:blobs.at(-1)})};
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 const get=s=>document.querySelector(s);
 const field=k=>get('[data-rp-field="'+k+'"]');
 const role=k=>get('[data-rp-role="'+k+'"]');
 const button=k=>get('[data-rp-action="'+k+'"]');
 const click=k=>{const node=button(k);assert.ok(node,k);node.click()};
 const put=(k,v)=>{
  const node=field(k);assert.ok(node,k);node.value=v;
  node.dispatchEvent(new w.Event(node.localName==='select'?'change':'input',{bubbles:true}));
 };
 const selected={name:'测试夹架 <i>图号</i>',id:0,mesh:new Mesh(new BoxGeometry(100,40,25)),matrix:new Matrix4()};
 const options={
  model:{parts:[selected],name:'不应带入机密图名.stp'},selection:[selected],
  cost:{physicalBasis:p=>({density:2.7,material:'铝材',manual:false,meshes:[{volume:100000}]}),
   report:()=>({title:'内部成本',rows:[['工艺','挤压型材'],['原料单价','599763.88 元/kg'],['净重估算','270 g']],risks:['私有说明']})},
  notify:t=>notices.push(t)
 };
 try{
  assert.ok(w.document.styleSheets[0].cssRules.length>10);
  await run({w,document:w.document,get,field,role,button,click,put,selected,options,notices,downloads});
 }finally{
  w.close();globalThis.document=previous;globalThis.Worker=worker;URL.createObjectURL=create;URL.revokeObjectURL=revoke;
 }
}

test('实际采购侧栏的原位净体积、密度与 CAD 手填值均可准确带入，修改弹窗不改变原始参数',optional,()=>mount(async({w,options,get,field,put,click})=>{
 // Simulate only message transport. The side panel and geometry run unchanged.
 globalThis.Worker=class {
  postMessage({task,items}){assert.equal(task,'measure');this.onmessage({data:{results:items.map(measureMesh)}})}
  terminate(){}
 };
 const cost=createProcurement({el:get('#cost')});
 options.cost=cost;
 cost.setSelection(options.selection);
 await new Promise(resolve=>setTimeout(resolve,100));
 const edit=(k,v)=>{
  const node=get('#cost [data-key="'+k+'"]');assert.ok(node,k);
  node.value=v;node.dispatchEvent(new w.Event('input',{bubbles:true}));
 };
 assert.equal(snapshot(options).mass,'270');
 edit('density','2.745');
 edit('price','513.123');
 const before=cost.saveState({snapshot:true});
 openRepricing(options);
 assert.equal(field('net').value,'274.5');assert.equal(field('rawOld').value,'');
 put('net','270');put('grade','人工记录');put('feed','300');
 click('close');click('leave');
 assert.deepEqual(cost.saveState({snapshot:true}),before);
 edit('cadVolume','99.12345');
 const b=cost.physicalBasis(options.selection);
 assert.ok(b.manual);assert.ok(Math.abs(b.manualVolumeMm3-99123.45)<1e-6);
 openRepricing(options);
 assert.equal(field('net').value,'272.09387');assert.match(get('.rp-origin').textContent,/手填/);
 click('close');
 edit('cadVolume','200');
 assert.equal(snapshot(options).mass,'');
 edit('cadVolume','-1');
 assert.equal(snapshot(options).mass,'');
 cost.reset();
}));

test('每组和整批交互、单独税率、缺项定位和升降价可在一个弹窗完成，下载仅含激活字段',optional,()=>mount(async({options,get,field,role,button,click,put,downloads})=>{
 openRepricing(options);openRepricing(options);
 assert.equal(document.querySelectorAll('.rp-dialog').length,1);
 assert.equal(field('net').value,'270');assert.equal(field('feed').value,'');assert.equal(field('owner').value,'');
 assert.equal(field('qty').value,'');assert.equal(field('rawMode').value,'');assert.equal(get('.rp-scope i'),null);
 click('locate');assert.equal(document.activeElement,field('feed'));
 for(const [k,v] of Object.entries({feed:'100',basis:'lot',good:'200',owner:'credit',scrap:'30',
  rawOld:'22,600',rawNew:'24,860',rawMode:'gross',rawOldRate:'13'}))put(k,v);
 assert.ok(!role('rawTax').hidden&&!role('good').hidden);
 assert.equal(field('rawNewRate').value,'');
 click('same-raw');assert.equal(field('rawNewRate').value,'13');
 for(const [k,v] of Object.entries({saleOld:'12',saleNew:'13.2',saleMode:'net',request:'5650',
  requestUnit:'lot',requestMode:'gross',requestRate:'13',qty:'5000'}))put(k,v);
 assert.match(get('.rp-hero').textContent,/\+0.82/);
 assert.match(role('normalized').textContent,/折未税元\/kg.*20 → 22.*12 → 13.2/);
 assert.match(role('result').textContent,/\+900\.00/);assert.match(role('result').textContent,/590 g/);
 assert.equal(role('status').textContent,'依据待补');
 click('locate');assert.ok(role('evidence').open);assert.equal(document.activeElement,field('caseName'));
 put('source','虚构月均价 <x-tag>折让</x-tag>');put('record','称重与返还单');put('caseName','虚构乙厂');put('oldTime','原月');put('newTime','现月');
 assert.equal(role('status').textContent,'试算完成 · 待复核');
 put('saleOld','');assert.doesNotMatch(get('.rp-hero').textContent,/\+0.82/);
 put('saleOld','12');put('scrap','60');
 assert.equal(field('scrap').getAttribute('aria-invalid'),'true');
 assert.doesNotMatch(get('.rp-calc').textContent,/\+900\.00/);
 click('locate');assert.equal(document.activeElement,field('scrap'));
 put('scrap','30');put('owner','buyer');
 assert.match(get('.rp-calc').textContent,/我方净支出变化\D*0\.82/);assert.equal(role('share').hidden,true);
 put('owner','split');assert.equal(role('share').hidden,false);put('share','50');
 assert.match(get('.rp-hero').textContent,/\+0.91/);
 put('request','-5650');assert.match(role('result').textContent,/相反/);
 put('request','5650');put('owner','none');
 assert.ok(role('share').hidden&&role('scrap').hidden&&role('saleLine').hidden);
 assert.doesNotMatch(role('normalized').textContent,/废料/);
 click('html');assert.equal(downloads.length,1);
 const html=await downloads[0].blob.text();
 assert.match(downloads[0].name,/仅内部/);assert.doesNotMatch(downloads[0].name,/夹架|图号/);
 const doc=new JSDOM(html).window.document;
 assert.equal(doc.querySelector('link,[src],script,iframe,x-tag,.rp-scope i'),null);
 assert.match(doc.body.textContent,/虚构乙厂/);assert.match(doc.body.textContent,/测试夹架 <i>/);
 assert.match(doc.body.textContent,/22,600 元 \/ 吨/);
 assert.doesNotMatch(doc.body.textContent,/废料新价|13\.2|私有说明|599763\.88|不应带入机密图名/);
 assert.match(doc.querySelector('meta[http-equiv]').content,/default-src 'none'/);
 click('close');assert.equal(get('.rp-dialog'),null);
}));

test('无选件提示，侧栏未就绪可刷新，换牌号停用旧估值，示例单独下载且不写回，关闭确认不泄漏表单',optional,()=>mount(async({w,options,get,field,role,button,click,put,notices,downloads})=>{
 openRepricing({...options,selection:[]});assert.ok(notices.length);assert.equal(get('dialog'),null);
 let pending=true;
 options.cost.physicalBasis=()=>pending?{density:null,meshes:[null]}:{density:2.7,material:'铝材',meshes:[{volume:100000}]};
 options.cost.report=()=>({pending,rows:[['工艺','铣削']]});
 openRepricing(options);
 assert.equal(field('net').value,'');assert.match(role('mass-note').textContent,/测算/);assert.equal(button('mass').hidden,false);
 put('qty','400');pending=false;click('mass');
 assert.equal(field('net').value,'270');assert.equal(field('qty').value,'400');
 put('grade','铜');assert.equal(field('net').getAttribute('aria-invalid'),'true');
 put('net','738.52');assert.equal(field('net').getAttribute('aria-invalid'),'false');
 put('caseName','内部代号');click('demo');
 assert.equal(field('net').value,'320');assert.match(role('result').textContent,/900\.00/);
 put('request','0');click('html');
 const html=await downloads[0].blob.text();assert.match(html,/虚构演练/);assert.doesNotMatch(html,/内部代号|测试夹架|738\.52/);
 click('demo');assert.equal(field('net').value,'738.52');assert.equal(field('caseName').value,'内部代号');
 const dialog=get('.rp-dialog');
 dialog.dispatchEvent(new w.Event('cancel',{cancelable:true}));
 assert.equal(role('confirm').hidden,false);click('back');assert.ok(role('confirm').hidden);
 click('demo');click('close');assert.equal(field('caseName').value,'内部代号');
 click('leave');assert.equal(get('.rp-dialog'),null);
 openRepricing(options);assert.equal(field('caseName').value,'');assert.equal(field('net').value,'270');
 click('close');assert.equal(get('.rp-dialog'),null);
}));
test('下载失败保留录入并明确报错，指南不依赖网络或脚本',optional,()=>mount(async({options,field,role,click,put})=>{
 openRepricing(options);put('qty','966');
 URL.createObjectURL=()=>{throw Error('模拟下载失败')};
 click('html');assert.match(role('message').textContent,/模拟下载失败/);
 assert.equal(field('qty').value,'966');click('close');assert.equal(role('confirm').hidden,false);
 click('leave');
 const doc=new JSDOM(file('repricing-guide.html')).window.document;
 assert.match(doc.title,/原料调价核对/);
 assert.equal(doc.querySelector('script,link,[src],iframe,a:not([href^="#"])'),null);
 for(const a of doc.querySelectorAll('a'))assert.ok(doc.querySelector(a.hash));
}));

test('打开早于网格就绪，未触碰的表单自动带重，已填实称值不得被后到结果覆盖',optional,()=>mount(async({options,field,put,click})=>{
 let pending=true;
 const calculated=options.cost.physicalBasis;
 options.cost.physicalBasis=p=>pending?{density:null}:calculated(p);
 options.cost.report=()=>({pending,rows:[]});
 openRepricing(options);assert.equal(field('net').value,'');
 pending=false;
 await new Promise(resolve=>setTimeout(resolve,250));
 assert.equal(field('net').value,'270');
 click('close');
 pending=true;openRepricing(options);put('net','123.4');pending=false;
 await new Promise(resolve=>setTimeout(resolve,250));
 assert.equal(field('net').value,'123.4');click('close');click('leave');
}));
