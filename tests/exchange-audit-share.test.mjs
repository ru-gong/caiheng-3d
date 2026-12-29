// Synthetic purchasing fixtures only. No network, real model or browser required.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as nodeModule from 'node:module';
import * as T from '../vendor/three/build/three.module.js';
import {buildReport,supplierScope} from '../report.js';
import {shareDocument,shareDialog} from '../share.js';
import {matchFeedback} from '../feedback.js';

const data={source:'QA_BUDGET_FILE_8242.stp',price:'QA_RATE_8224',hidden:'QA_HIDE_8881',
  proof:'QA_PROOF_4322',answer:'QA_ANSWER_559',internal:'QA_PRIVATE_ONLY_630',
  path:'QA_RELEASE_ROOT_734',raw:'QA_DRAWING_RAW_193',shown:'QA_WIDGET_653',letter:'QA_TEST_63'};
const good={subject:'场景演练件-RevA',batch:'100 件，到厂验收'};
const note=(i,extra={})=>({category:'尺寸与装配',status:'待确认',parts:'台架件 '+i,picture:'',question:'请确认安装尺寸 Rev-A',
  reply:data.proof,feedback:[data.answer],measure:[['孔距','12 mm']],shape:[['重量','9 g']],
  money:[['内部费用',data.price]],warnings:[data.internal],share:true,
  token:i.toString(16).padStart(32,'0'),view:{hidden:[],selected:[0],isolate:false},...extra});
const disputed=()=>[
  note(1),
  note(2,{parts:'双件组合',view:{hidden:[7,8],selected:[0,7]},shape:[['合计重量',data.hidden]],picture:'data:image/jpeg;base64,SURERU4='}),
  note(3,{measure:[['孔距',data.raw+'.prt.12']]}),
  note(4,{parts:data.internal,share:false}),
  note(5,{parts:'局部显示',view:{hidden:[8],selected:[8],isolate:true}})
];

test('供应商版按记录快照隔离隐藏件的名称、截图、合计和标识，内部仍完整，单次确认互不影响',()=>{
 const notes=disputed(),original=structuredClone(notes);
 const meta={...good,subject:data.source};
 const scope=supplierScope(notes,meta);
 assert.deepEqual(scope.hidden,[2]);assert.deepEqual(scope.files,[3]);
 assert.deepEqual(scope.reply,[1,2,3,5]);assert.deepEqual(scope.source,['subject']);
 assert.equal(scope.marked,4);assert.deepEqual(scope.entries.map(e=>e.token),[notes[0].token,notes[4].token]);
 const external=buildReport(notes,meta,false);
 for(const s of [notes[1].token,notes[2].token,notes[3].token,'SURERU4=',...Object.values(data)])assert.ok(!external.includes(s),s);
 assert.match(external,/局部显示/);assert.match(external,/100 件，到厂验收/);
 const allowed=buildReport(notes,meta,false,undefined,{hidden:true});
 for(const s of ['SURERU4=',data.hidden,notes[1].token])assert.ok(allowed.includes(s),s);
 for(const s of [data.proof,data.raw,data.price,data.source])assert.ok(!allowed.includes(s),s);
 const confirmed=buildReport(notes,meta,false,undefined,{source:true,files:true,reply:true,hidden:true});
 for(const s of [data.proof,data.raw,data.hidden,data.source])assert.ok(confirmed.includes(s),s);
 for(const s of [data.price,data.internal,data.answer,notes[3].token])assert.ok(!confirmed.includes(s),s);
 const internal=buildReport(notes,meta,true);
 for(const s of [data.proof,data.raw,data.hidden,data.source,data.internal,data.price,data.answer])assert.ok(internal.includes(s),s);
 assert.deepEqual(notes,original);
 assert.equal(buildReport([notes[1]],meta,false),'');
 assert.doesNotMatch(buildReport(notes,meta,false),/QA_PROOF|QA_HIDE|QA_DRAWING|QA_BUDGET/);
});

test('手填正式编号保留，疑似源文件名、交付条件中的文件路径和旧底稿标题需要单独确认',()=>{
 const n=[note(1,{reply:''})];
 for(const raw of ['C:\\QA_RELEASE_ROOT_734\\资料','/home/QA_RELEASE_ROOT_734/样档','\\\\QA_RELEASE_ROOT_734\\资料','零件.Q.PRT.6','组件.ASM.2','机壳.GlB']){
   const meta={subject:good.subject,batch:raw};
   assert.equal(supplierScope(n,meta).meta.batch,'');
   assert.equal(supplierScope(n,meta,{source:true}).meta.batch,raw);
   assert.ok(buildReport(n,meta,false).includes(good.subject));
 }
 const formal='A108/03-修订B';
 assert.ok(buildReport(n,{subject:formal,batch:''},false).includes(formal));
 assert.equal(supplierScope(n,{subject:formal,batch:''},{modelName:formal}).meta.subject,'');
 assert.equal(supplierScope(n,{subject:formal,batch:''},{modelName:formal,source:true}).meta.subject,formal);
});

function part(id,visible){
 const g=new T.BufferGeometry();
 // Each primitive references exactly one half of a shared position array.
 g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,10,0,0,13,0,0,10,4,0],3));
 g.setIndex(id?[3,4,5]:[0,1,2]);
 const mesh=new T.Mesh(g);mesh.visible=visible;
 const box=id?new T.Box3(new T.Vector3(10,0,0),new T.Vector3(13,4,0)):new T.Box3(new T.Vector3(),new T.Vector3(1,1,0));
 return {mesh,id,name:id?data.hidden:data.shown,path:[data.path],alias:data.internal,rate:data.price,box,visible,size:box.getSize(new T.Vector3()),siblings:[id],
   matrix:new T.Matrix4(),displayColor:new T.Color(0x345678),tris:1};
}
const items=html=>JSON.parse(html.split(')(T,OrbitControls,').at(-1).split(');</script>')[0]);
const hostFetch=globalThis.fetch,hostURL=globalThis.URL;
function mockLocal(){
 globalThis.fetch=async url=>{
   assert.ok(url.startsWith('./vendor/three/'),'只读取本地显示库');
   const text=readFileSync(new hostURL('../'+url,import.meta.url),'utf8');
   return {ok:true,text:async()=>text};
 };
}

test('交互讲图默认去除隐藏选中网格，重算局部中心，原名称与隐藏网格须分别同意',async()=>{
 const parts=[part(0,true),part(1,false)];
 mockLocal();
 try{
   const anon=await shareDocument(parts,false),named=await shareDocument(parts,true);
   assert.equal(items(anon).length,1);assert.equal(items(named).length,1);assert.ok(named.includes(data.shown));
   assert.ok(!named.includes(data.hidden));assert.ok(!anon.includes(data.shown));
   const xyz=Buffer.from(items(anon)[0].v,'base64');
   assert.deepEqual([...new Float32Array(xyz.buffer,xyz.byteOffset,xyz.byteLength/4)],[-.5,-.5,0,.5,-.5,0,-.5,.5,0]);
   const all=await shareDocument(parts,false,true);
   assert.equal(items(all).length,2);
   for(const s of Object.values(data))assert.ok(!all.includes(s),s);
   await assert.rejects(()=>shareDocument([parts[1]],false),/没有可导出/);
 }finally{globalThis.fetch=hostFetch}
});
test('共享访问器的未引用顶点不会经原点或裁剪范围进入讲图，保留原始选件相对位置',async()=>{
 const a=part(0,true),b=part(1,true);
 mockLocal();
 try{
   const g=a.mesh.geometry;
   g.setIndex([3,4,5,0,1,2]);g.setDrawRange(3,3);
   g.attributes.position.setXYZ(3,9999999,9999999,9999999);g.computeBoundingBox();
   a.box=g.boundingBox.clone();
   const xyz=p=>{
     const bytes=Uint8Array.from(Buffer.from(p.v,'base64'));
     return [...new Float32Array(bytes.buffer)];
   };
   const one=items(await shareDocument([a],false));
   assert.deepEqual(xyz(one[0]),[-.5,-.5,0,.5,-.5,0,-.5,.5,0]);
   const pair=items(await shareDocument([a,b],false));
   assert.equal(xyz(pair[1])[0]-xyz(pair[0])[0],10);
   assert.equal(xyz(pair[0])[0],-6.5);
 }finally{globalThis.fetch=hostFetch}
});

import {JSDOM} from './optional-dom.mjs';
const canDOM=!!JSDOM&&typeof nodeModule.registerHooks==='function';
async function harness(run){
 const hooks=nodeModule.registerHooks({resolve(spec,ctx,next){
   if(spec==='three')return {shortCircuit:true,url:new URL('../vendor/three/build/three.module.js',import.meta.url).href};
   return next(spec,ctx);
 }});
 let createReview;
 try{({createReview}=await import('../review.js'))}finally{hooks.deregister()}
 const dom=new JSDOM('<!doctype html><body><dialog id="dialog"><div id="dialogTitle"></div><div id="dialogBody"></div></dialog><div id="parent"></div><div id="noteCount"></div><div id="markers"></div><input id="sessionInput"><button id="reviewBtn"></button><div id="cost"></div><div id="panel-section"></div><div id="panel-measure"></div>',{url:'http://127.0.0.1:55301/'});
 const w=dom.window,doc=w.document,$=key=>doc.getElementById(key),errors=[],notices=[];
 doc.body.insertAdjacentHTML('beforeend','<button id="export"></button><div id="popup" hidden></div>');
 w.addEventListener('error',e=>errors.push(e.error));
 const globals={window:w,document:doc,location:w.location,innerWidth:1240,innerHeight:800,URL:{createObjectURL(blob){file=blob;return 'blob:external-demo'},revokeObjectURL(){}}};
 const prior=Object.fromEntries(Object.keys(globals).map(k=>[k,globalThis[k]]));
 Object.assign(globalThis,globals);
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
 w.HTMLCanvasElement.prototype.getContext=()=>({fillRect(){},drawImage(){}});
 w.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/jpeg;base64,QUJD';
 w.HTMLCanvasElement.prototype.toBlob=cb=>cb(new Blob(['synthetic image'],{type:'image/png'}));
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 let file=null,name='';
 w.HTMLAnchorElement.prototype.click=function(){name=this.download};
 const download=async id=>{
   file=null;name='';
   const original=globalThis.setTimeout;
   globalThis.setTimeout=(fn,ms,...args)=>ms>=10000?0:original(fn,ms,...args);
   try{
     if(typeof id==='function')id();else $(id).click();
     // PNG capture resolves through several asynchronous encode steps.
     await new Promise(resolve=>setImmediate(resolve));
   }finally{globalThis.setTimeout=original}
   assert.ok(file,'expected a local download: '+notices.join(', '));
   return {name,text:await file.text()};
 };
 const both=[part(0,true),part(1,false)],visible=both.slice(0,1);
 const state={selection:visible,parts:both};
 const app={parts:both,visible:()=>visible,model:{config:{name:data.source,scale:1,format:'STEP'},hash:'md-fixture-only'},canvas:Object.assign(doc.createElement('canvas'),{width:40,height:40}),paint(){}};
 const getView=()=>({pos:[1,2,3],target:[0,0,0],parallel:0.4,mode:'edges',palette:'auto',axis:'x',explode:0,isolate:false,
  hidden:[1],selected:state.selection.map(p=>p.id)});
 const dummy={saveState(){return []},restoreState(){return true}};
 const inspect={...dummy,svg:()=>null,report:()=>({rows:[['直径','12 mm']]})};
 const cost={...dummy,report:()=>({publicRows:[['毛重',state.selection.length===2?'97.321 g':'5.432 g']],
   financialRows:[['内部机时费用',data.price]],risks:[data.internal]})};
 const review=createReview({app,tree:dummy,materials:dummy,draft:{active:()=>false,report:()=>({rows:[]})},
    el:$('parent'),inspect,cost,getSelected:()=>state.selection,getView,restoreView(){},selectTool(){},notify:t=>notices.push(t)});
 const edit=(id,value)=>{$(id).value=value;$(id).dispatchEvent(new w.Event('input',{bubbles:true}))};
 const saveNote=async()=>{
   await review.capture();
   edit('rvReply',data.proof);$('rvShare').checked=true;$('rvOK').click();
 };
 const close=()=>$('dialog').close();
 const option=k=>doc.querySelector('[data-rv-allow="'+k+'"]');
 try{
   review.reset();
   await run({review,w,$,state,saveNote,edit,download,close,option,notices});
   assert.deepEqual(errors,[]);
 }finally{w.close();Object.assign(globalThis,prior);globalThis.fetch=hostFetch}
}

test('真实评审弹窗默认中性文件名，旧标题可沿用，隐藏项与回复独立确认，关闭后恢复默认', {skip:!canDOM},async()=>{
 await harness(async({review,$,state,saveNote,edit,download,close,option})=>{
   assert.equal($('rvName').value,'');
   await saveNote();state.selection=state.parts;await saveNote();
   $('rvPublic').click();
   assert.match($('rvScopeCount').textContent,/1 \/ 2/);
   assert.ok(!option('source'));assert.ok(option('hidden'));assert.ok(option('reply'));
   const r1=await download('rvDownload');
   assert.doesNotMatch(r1.name,/QA_|\.stp/);assert.match(r1.text,/5\.432 g/);
   for(const t of [data.source,data.hidden,data.proof,data.price,data.internal,'97.321 g','127.0.0.1'])assert.ok(!r1.text.includes(t),t);
   assert.ok(!$('rvPreview').srcdoc.includes(data.hidden));
   option('hidden').click();
   const r2=await download('rvDownload');
   assert.ok(r2.text.includes(data.hidden));assert.match(r2.text,/97\.321 g/);assert.ok(!r2.text.includes(data.proof));
   option('reply').click();
   const r3=await download('rvDownload');assert.ok(r3.text.includes(data.proof));assert.ok(!r3.text.includes(data.price));
   close();$('rvPublic').click();assert.ok(!option('reply').checked&&!option('hidden').checked);
   close();edit('rvName',data.source);$('rvPublic').click();
   assert.ok(option('source'));assert.ok(!$('rvPreview').srcdoc.includes(data.source));option('source').click();
   const r4=await download('rvDownload');assert.ok(r4.text.includes(data.source));assert.ok(!r4.name.includes(data.source));
   close();edit('rvName',good.subject);$('rvPublic').click();
   const r5=await download('rvDownload');assert.ok(r5.text.includes(good.subject));assert.ok(r5.name.includes(good.subject));
   close();$('rvOwn').click();
   const internal=await download('rvDownload');for(const t of [data.hidden,data.price,data.internal,data.proof])assert.ok(internal.text.includes(t),t);
   close();
   const stateJSON=JSON.parse((await download('rvSave')).text);
   assert.equal(stateJSON.notes.length,2);assert.ok(stateJSON.notes.every(n=>n.share&&n.reply===data.proof));
   stateJSON.meta.subject=data.source;
   review.reset();
   await review.open({size:15000,text:async()=>JSON.stringify(stateJSON)});
   assert.equal($('rvName').value,data.source);$('rvPublic').click();assert.ok(!option('source').checked);
   assert.ok(!$('rvPreview').srcdoc.includes(data.source));
 });
});

test('全隐藏选件默认不能下载澄清单或交互讲图，明确选择后预览匹配，跨版答复不会回写', {skip:!canDOM},async()=>{
 await harness(async({$,state,saveNote,edit,download,close,option,review})=>{
   state.selection=state.parts.slice(1);await saveNote();$('rvPublic').click();
   assert.ok($('rvDownload').disabled&&$('rvPreview').hidden);
   option('hidden').click();const r=await download('rvDownload');
   const token=r.text.match(/data-token="([a-f0-9]{32})"/)[1];
   const answer={schema:'caiheng.reply.v1',supplier:'虚拟制造甲',contact:'演练员',date:'2026-12-26',
    items:[{token,decision:'可满足',deviation:'',impact:'',evidence:'',next:''}]};
   close();
   const before=JSON.parse((await download('rvSave')).text);
   assert.equal(matchFeedback(answer,before.notes).length,1);
   edit('rvName','REV-B');
   const after=JSON.parse((await download('rvSave')).text);
   assert.throws(()=>matchFeedback(answer,after.notes),/不匹配/);
   mockLocal();
   shareDialog(state.selection,()=>{});
   assert.ok($('shareOK').disabled);$('shareHidden').click();
   assert.ok(!$('shareOK').disabled);await $('shareOK').onclick({currentTarget:$('shareOK')});
   const page=await download('shareDownload');assert.equal(items(page.text).length,1);
   assert.ok(!page.text.includes(data.hidden));
   close();
   shareDialog(state.parts,()=>{});
   assert.match($('shareSummary').textContent,/1 \/ 2/);
   $('shareNames').click();await $('shareOK').onclick({currentTarget:$('shareOK')});
   const visible=await download('shareDownload');assert.ok(visible.text.includes(data.shown)&&!visible.text.includes(data.hidden));
   assert.ok(!visible.text.includes(data.path));close();
 });
});


test('导出菜单明确区分可见与含隐藏件的内部 CSV，截图用中性时间戳命名', {skip:!canDOM},async()=>{
 await harness(async({$,review,state,download})=>{
   const image=await download(review.png);assert.match(image.name,/^当前视图-\d{8}-\d{6}\.png$/);
   for(const visibleOnly of [false,true]){
     state.selection=visibleOnly?[]:state.parts;review.exportMenu($('export'));
     const button=Array.from($('popup').querySelectorAll('button')).find(el=>el.textContent.includes('清单'));
     assert.match($('popup').textContent,/内部资料/);
     assert.match(button.textContent,visibleOnly?/含装配路径/:/含隐藏/);
     const list=await download(()=>button.click());
     assert.match(list.name,/^内部零件清单/);
     assert.equal(list.text.includes(data.hidden),!visibleOnly);
     assert.ok(list.text.includes(data.path));
   }
 });
});

