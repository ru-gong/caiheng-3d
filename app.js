import * as THREE from 'three';
import {shelf} from './step-shelf.js';
import {proximityPanel} from './nearby.js';
import {faceView,windowZoom,ViewTrail,splitDocks} from './navigation.js';
import {groupLabels} from './group-spread.js';
import {showAssembly} from './assembly-file.js';
import {cutMotion} from './cut-motion.js';
import {contactCheck} from './contact-check.js';
import {readPanel} from './reading.js';
import {Stage} from './scene.js';
import {PartTree} from './tree.js';
import {loadSource,bounds,cacheCurrent} from './model.js';
import {disposeModel} from './model-import.js';
import {createCutList} from './cutlist.js';
import {createPress} from './press.js';
import {createProcurement} from './procurement.js';
import {createInspect} from './inspect.js';
import {createDraftCheck} from './draft-check.js';
import {createInterference,issueLine} from './interference.js';
import {createQuality} from './quality.js';
import {createMaterialList,createVolumeQueue} from './material-list.js';
import {createReview} from './review.js';
import {isCreo,openCreoDialog} from './creo.js';
import {createBom} from './bom.js';
import {createRevision} from './revision.js';
import {createOffers} from './offer.js';
import {pickShortcuts} from './quick-parts.js';
import {createCoating} from './coating.js';
import {openProperties,holdAffected} from './step-properties.js';
import {availableStepPair,openStepPair,canMeasureStep} from './step-pair.js';
import {wirePreview} from './step-preview.js';
import {cacheInfo,clearCache} from './step-cache.js';
import {openActions} from './actions.js';
import {$,fmt,dims,esc,icon,initialize,notify,dialog,menu,closeMenu} from './ui.js';

initialize();
let app;
try{app=new Stage()}catch(error){
  dialog('无法初始化三维显示','<p>请在支持 WebGL 2 的新版浏览器打开本机地址，检查显卡加速是否可用。你的图纸仍在本机。</p><a href="平台与图纸说明.html">查看启动说明</a>');
  throw error;
}
const canvas=app.canvas;
const rack=contactCheck(app,$('rackPanel'),$('rackOverlay'));
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();notify('图形设备暂时不可用，请保存底稿，等待恢复。')});
canvas.addEventListener('webglcontextrestored',()=>{app.request();notify('已恢复三维显示')});
let model=null,selected=new Set(),active=null,tool='select',panel='view',beforeFocus=null,loadJob=null,showBox=false;
let branches=[];
const currentBranch=()=>branches.at(-1)?.node;
const chosen=()=>[...selected],parts=()=>app.parts;
window.addEventListener('pagehide',()=>shelf.drop());
const prefs='ca3d_public_v1';
let settings={cache:false,light:false,detail:false,scale:1000,strategy:'auto'};
try{Object.assign(settings,JSON.parse(localStorage.getItem(prefs)||'{}'))}catch{}
const remember=()=>{try{localStorage.setItem(prefs,JSON.stringify(settings))}catch{}};
function onProfileSection(data){
 const {part,area,density,name,normal}=data;
 const owner=model;
 if(!model||model.parts[part?.id]!==part||app.explode||app.expTween){notify('请回到装配原位并重新选择截面');return}
 const known=cost.priorProfile(part);
 const old=known?.manualSection;
 const note=known?
   '该件已有型材试算。'+(old?'原截面值为 '+esc(old)+' mm²。':'')+'将改用此面积、法向与密度，保留锯缝和加工费，重置米重覆盖、截面余量、两端加长、补孔与回收。更改密度时将清空原料单价，请重新确认材料。':
   '将为该件单独建立型材试算，密度按自定义值录入。其他零件和工艺的测算保留。';
 dialog('将截面用于型材核价','<p><b>'+esc(part.name)+'</b>　'+esc(name)+'</p><table>'+
   '<tr><td>毛料截面假设</td><td>'+fmt(area,4)+' mm²</td></tr><tr><td>挤压方向</td><td>'+normal.map(n=>fmt(n,5)).join('，')+'</td></tr>'+
   '<tr><td>所用密度</td><td>'+fmt(density,5)+' g/cm³</td></tr><tr><td>估算米重</td><td>'+fmt(area*density/1000,6)+' kg/m</td></tr></table>'+
   '<p>'+note+'</p><p class="muted">只适用于垂直挤压轴的未加工断面。斜切、开窗、端部加工或加强筋都可能改变截面。保存的是当前截面读数，之后移动剖面不会自动改价。</p>'+
   '<div class="row"><button class="outlined" id="keepProfile">保留原测算</button><div class="space"></div><button id="useProfile" class="primary">确认带入此件</button></div>');
 $('keepProfile').onclick=()=>$('dialog').close();
 $('useProfile').onclick=()=>{
   $('dialog').close();if(model!==owner)return;
   choose([part],'only',true);
   if(!cost.applyProfile(data))return notify('未应用，请检查测算容量、截面及密度');
   review.mark();selectTool('cost');notify('已带入型材截面 · 请核对切损、长度与材料单价');
 };
}
const inspect=createInspect({locateMeasure:(box,dir)=>app.fit([{current:box}],dir),pickAt:(x,y)=>app.pick({clientX:x,clientY:y})[0]||null,onClearance:openClearance,onProfileSection,THREE,scene:app.scene,camera:app.camera,canvas,overlay:$('overlay'),measureEl:$('panel-measure'),sectionEl:$('panel-section'),
 notify,render:()=>app.request(),setPlane:p=>{app.setPlane(p);$('unclip').hidden=!p;$('section').classList.toggle('active',!!p||tool==='section')},
 getParts:parts,getSelected:chosen,lookAlong:v=>app.look(v),onChange:()=>{},isExploded:()=>app.explode>0,openTool:t=>selectTool(t)});
const cutter=cutMotion(app,inspect,$('panel-section'),$('cutMotion'),()=>tool==='section'&&!presenting&&!beforeDraft);
let stock,station;
function useStation({part,normal,constant}){
  if(!part.selected||selected.size!==1||!Number.isFinite(constant)||model.parts[part.id]!==part)return;
  const state=inspect.planeState();
  if(state.definitions.length>=500)return notify('截面数量已达上限，请先移除不需要的截面');
  const n=new THREE.Vector3().fromArray(normal);
  if(Math.abs(n.length()-1)>1e-6)return notify('方向未确定，请重新分析。');
  const anchor=part.center.clone().addScaledVector(n,-constant-n.dot(part.center));
  const id=Math.max(0,...state.definitions.map(x=>x.id))+1;
  if(app.explode||app.expTween)explode(0);
  clearOverlap();
  focus([part]);app.fit(chosen(),null,false);selectTool('section');
  showBox=false;showEnvelope();
  state.definitions.push({id,name:('沿轴 '+fmt(-constant,4)+' · '+part.name).slice(0,36),anchor:anchor.toArray(),n:n.toArray(),flip:false});
  state.enabled=state.lines=state.fill=state.partColors=true;
  state.current=state.definitions.length-1;
  inspect.restorePlane(state);
  app.request();
  notify('已创建截面 · 点“二维截面测量”复核孔槽、壁厚和型材米重');
}
async function openStation(options){
  const owner=model;
  try{
    if(!station){
      const {createStation}=await import('./station.js');
      station??=createStation({notify,onCut:useStation});
    }
    if(model===owner&&options.part.selected&&selected.size===1)station.open(options);
  }catch(e){notify('沿轴截面未能打开。'+e.message)}
}

const cutlist=createCutList({notify,mark:()=>review.mark()});
async function openStock(input){
  const owner=model;
  try{
    if(!stock){
      const {createStock}=await import('./stock.js');
      stock??=createStock({notify,onApply:proposal=>{
        try{
          if(!cost.applyStock(proposal))return;
          selectTool('cost');notify('已带入 CNC 试算 · 请核对原料规格、余量和计价口径');
        }catch(e){notify(e.message)}
      }});
    }
    if(owner!==model||!input.part.selected||selected.size!==1)return;
    const axis=app.plane?.normal?.toArray();
    stock.open({...input,axis});
  }catch{notify('无法打开毛坯摆向，请检查前端模块是否完整。')}
}
const coating=createCoating({getModel:()=>model,getSelected:chosen,notify,mark:()=>review.mark()});
const press=createPress({notify,mark:()=>review.mark()});
const cost=createProcurement({openPress:input=>press.open(input),el:$('cost'),notify,openStock,openStation,openCuts:args=>cutlist.open(args),mark:()=>review.mark(),onChange:()=>updatePhysical()});
const tree=new PartTree({choose,visibility,focus,enter:enterBranch,hover:p=>{app.hover(p);if(!presenting&&!app.isolate)app.previewLayer(p?.mesh.visible?p:null)},menu:contextMenu});
const sharedQueue=createVolumeQueue();
const overlapCheck=createInterference({getModel:()=>model,getSelected:chosen,choose,inspectPair});
let overlapPin=null,gapPanel;
const nearPanel=proximityPanel($('nearPanel'),{getModel:()=>model,
 highlight(p){app.hover(p);tree.mark(p);app.previewLayer(p?.mesh.visible?p:null)},
 go(r,cut,results){
  locateClearance({...r,distance:r.gap},{near:results,scroll:$('panels').scrollTop},cut);
 }});
function openNearby(preset=null){
 if(chosen().length!==1)return notify('请先选中一个零件，或选两件直接测距');
 selectTool('view');
 nearPanel.open(chosen()[0],null,preset);$('panels').scrollTop=0;
}
async function openClearance(){
 const last=model;
 if(!last||chosen().length!==2){
   notify('请在零件树勾选两件，或在图上依次点选两件');return;
 }
 try{
   if(!gapPanel){
     const {createClearance}=await import('./clearance.js');
     gapPanel??=createClearance({getModel:()=>model,getSelected:chosen,locate:locateClearance,notify,
       canVerifyStep:availableStepPair,verifyStep:input=>openStepPair(model,input,{onDispute:stepDispute,locate:locateClearance,reopen:openClearance,notify})});
   }
   if(last===model)gapPanel.open();
 }catch{notify('未能打开两件距离测量，请检查前端依赖是否完整。')}
}
function locateClearance({a,b,pointA,pointB,distance,stepEvidence},original=null,cut=true){
 if(parts()[a.id]!==a||parts()[b.id]!==b||!Number.isFinite(distance)||distance<0)return;
 const A=new THREE.Vector3(...pointA),B=new THREE.Vector3(...pointB);
 const ab=B.clone().sub(A).normalize();
 const dir=app.camera.position.clone().sub(app.controls.target).normalize();
 if(ab.lengthSq()>.9){
   dir.addScaledVector(ab,-dir.dot(ab));
   if(dir.lengthSq()<.0001)dir.crossVectors(ab,Math.abs(ab.x)<.7?new THREE.Vector3(1,0,0):new THREE.Vector3(0,1,0));
   dir.normalize();
 }
 const point=A.clone().lerp(B,.5).toArray();
 const label=distance===0?'约 0 mm':distance<.0001?'小于 0.0001 mm':fmt(distance,4)+' mm';
 const hit={a,b,point,normal:dir.toArray(),depth:distance,gap:{pointA,pointB,label,stepEvidence}};
 inspectPair(hit,cut,original);
}
const quality=createQuality({overlapCheck:()=>overlapCheck.open(),getModel:()=>model,getSelected:chosen,choose,focus,notify,queue:sharedQueue});
$('qualityBtn').onclick=()=>quality.open();
const materials=createMaterialList({getScope:()=>model?.config?.scope?(model.config.scope.stepBranch?'':'Creo ')+scopeLabel(model.config.scope):'',sharedQueue,getParts:parts,getSelected:chosen,choose,notify,mark:()=>review.mark()});
$('materialList').onclick=materials.open;
const draft=createDraftCheck({THREE,scene:app.scene,camera:app.camera,el:$('draftPanel'),getSelected:chosen,notify,render:()=>app.request()});
let beforeDraft=null;
const bom=createBom({getModel:()=>model,getSelected:chosen,choose,mark:()=>review.mark(),notify});
$('bomBtn').onclick=bom.open;
const offers=createOffers({getParts:parts,getSelected:chosen,choose,cost,notify,mark:()=>review.mark()});
$('offers').onclick=offers.open;
const revision=createRevision({getModel:()=>model,loadReference:(file,signal,progress,scale)=>
  loadSource({file,name:file.name,format:/\.glb$/i.test(file.name)?'GLB':'STEP',scale,cache:false,light:settings.light,strategy:settings.strategy,detail:settings.detail},signal,progress),
 disposeReference:m=>{m.cancelRead?.();disposeModel(m.root)},choose,notify});
$('revision').onclick=revision.open;
const review=createReview({app,tree,draft,materials,offers,bom,press,coating,cutlist,el:$('panel-review'),inspect,cost,getSelected:chosen,choose,selectTool,getView,restoreView,notify});
function draftDisplay(on){
 document.body.classList.toggle('drafting',on);
 for(const node of [document.querySelector('.top'),$('tools'),$('tree'),$('tabs'),$('viewStatus'),$('markers'),$('ghost'),$('units')])node.inert=on;
 $('draftTools').hidden=!on;
 $('panels').scrollTop=0;
}
function openDraft(){
 if(!selected.size||beforeDraft)return;
 if(app.expTween){notify('请等待爆炸图定位完成');return}
 beforeDraft=getView();
 const initial=$('cost').querySelector('[data-axis][aria-pressed="true"]')?.dataset.axis;
 const dir=initial==='custom'?new THREE.Vector3(...['nx','ny','nz'].map(k=>Number($('cost').querySelector('[data-key="'+k+'"]')?.value))):
  new THREE.Vector3(...['X','Y','Z'].map(k=>+(k===initial)));
 if(!dir.length())dir.set(0,0,1);
 selectTool('cost');
 if(app.explode||app.expTween)explode(0);
 focus(chosen());app.fit(chosen(),null,false);draftDisplay(true);
 if(!draft.open(dir.normalize()))exitDraft();
}
function exitDraft(){
 if(!beforeDraft)return;
 const saved=beforeDraft;beforeDraft=null;draft.close();draftDisplay(false);
 restoreView(saved);
}
$('draftBack').onclick=exitDraft;
$('draftReport').onclick=async()=>{
 const owner=app.model;await review.capture();
 if(owner===app.model&&$('dialog').open)exitDraft();
};
app.capHits=(ray,all)=>inspect.wantsHit()?[]:inspect.capHits(ray,all);
const labels=groupLabels($('groupLabels'),app,g=>{
 if(presenting||tool!=='select')return;
 if(g.node.part){explode(0);focus(g.parts)}else enterBranch(g.node);
});
app.afterPaint=()=>{labels.draw();cutter.draw();rack.draw();trailPaint();inspect.update();review.update();if(overlapPin)drawOverlap()};
app.onSettled=()=>{inspect.onVisibilityChange();showEnvelope();updateRead();app.request()};
app.controls.addEventListener('start',()=>{app.fitted=false;clearHover()});
function toggleDock(which,value){
 const visible=value??$(which).hidden;
 $(which).hidden=!visible;$(which+'Btn').classList.toggle('active',visible);
 $(which+'Btn').setAttribute('aria-expanded',String(visible));
 if(visible&&innerWidth<=1040){const other=which==='tree'?'side':'tree';$(other).hidden=true;$(other+'Btn').classList.remove('active');$(other+'Btn').setAttribute('aria-expanded','false')}
 app.resize();
}
function initialLayout(){
 toggleDock('tree',innerWidth>760);
 toggleDock('side',innerWidth>1040);
}
initialLayout();splitDocks(settings,remember);
for(const id of ['tree','side'])$(id+'Btn').onclick=()=>toggleDock(id);
$('closeTree').onclick=()=>toggleDock('tree',false);$('closeSide').onclick=()=>{toggleDock('side',false);selectTool('select',false)};
for(const bp of [760,1040])matchMedia('(max-width:'+bp+'px)').addEventListener('change',initialLayout);
$('notesClose').onclick=()=>$('oldNotes').close();
function selectTool(t,open=true){
 zoomWindow.stop();
 cutter.finish();if(rack.active())rack.reset();nearPanel.close();
 if(t==='history'){
    if(!$('oldNotes').open)$('oldNotes').showModal();
    return;
 }
 if(t==='review')t='cost';
 tool=t;
 if(t==='view'||t==='cost'||t==='review')tool='select';
 if(t==='note')panel='cost';
 else if(['measure','section','cost','view','review'].includes(t))panel=t;
 else if(open||t==='select'&&['measure','section'].includes(panel))panel='view';
 inspect.setTool(tool);
 for(const id of ['select','through','measure','section'])$(id).classList.toggle('active',tool===id||(id==='section'&&!!app.plane));
 for(const b of $('tabs').querySelectorAll('[data-tab]')){
    b.classList.toggle('on',b.dataset.tab===panel);$('panel-'+b.dataset.tab).hidden=b.dataset.tab!==panel;
 }
 if(open&&!['select','through'].includes(t))toggleDock('side',true);
 if(open)$('panels').scrollTop=0;
 if(panel==='view')updateRead();
 const prompt=({note:'点击模型放置批注',through:'点选位置，查看前后各层',measure:'在模型上取点 · Esc 退出'})[tool];
 $('toolPrompt').textContent=prompt||'';$('toolPrompt').hidden=!prompt;
 canvas.style.cursor=['note','through','measure'].includes(tool)?'crosshair':'grab';
 $('hitList').hidden=true;
 clearHover();review.toolChanged?.(tool);
}
$('tabs').onclick=e=>{const b=e.target.closest('[data-tab]');if(b)selectTool(b.dataset.tab)};
for(const id of ['select','through','section','measure'])$(id).onclick=()=>selectTool(tool===id&&id!=='select'?'select':id);
$('unclip').onclick=()=>inspect.clearSection();
$('reviewBtn').onclick=()=>selectTool(tool==='note'?'review':'note');
function inventoryMessage(model){
 const a=model?.config?.scope;
 if(a?.stepBranch)return '<div class="modelWarning"><b>'+esc(scopeLabel(a))+'</b><p>仅所选几何。略过 '+a.omitted+' 项，标注、外观和材料请查整图。</p><button id="inspectScope">重选或打开整图 →</button></div>';
 if(a){
   const missing=(a.moduleSummary||[]).filter(x=>!x.included&&x.selected);
   const gap=missing.length?'<p>'+esc(missing.slice(0,3).map(x=>x.label).join('、'))+(missing.length>3?' 等 '+missing.length+' 组':'')+' 未转入。</p>':'';
   return '<div class="modelWarning"><b>Creo 原件 · '+esc(scopeLabel(a))+'</b>'+gap+
     '<p>仅对已载入项试算。装配完整性、其余边线和材料请回原件核对。</p><button id="inspectScope">查看各模块范围 →</button>'+
     (model.config.originRef?'<button id="returnCreo">返回原件装配 →</button>':'')+'</div>';
 }
 const i=model?.inventory;if(!i)return '';
 return (i.open||i.surfaces)?'<div class="modelWarning"><b>含曲面，计重前需核对</b><p>原文件有 '+fmt(i.open,0)+' 条开壳、'+fmt(i.solid,0)+' 条常见实体记录。树中按网格列项，数量不能直接当作 BOM 用量。</p><button id="inspectStock">区分曲面与可计重实体 →</button></div>':'';
}
let byQuantity=false;
function shortcutRows(list){
 const group=parts().length>model.types.size;
 return '<div class="sBlock"><h3>快速查看'+(group?'<span class="space"></span><span class="peekSort"><button data-order="size" aria-pressed="'+(!byQuantity)+'">大件</button><button data-order="qty" aria-pressed="'+byQuantity+'">同名多</button></span>':'')+'</h3>'+
  list.map(p=>{
    const count=p.siblings?.length||1,name=esc(p.name);
    return '<div class="peekRow"><button class="partLink" data-peek="'+p.id+'" title="只看 '+name+'"><i class="swatch" style="background:#'+p.displayColor.getHexString()+'"></i><span>'+name+'</span><small>'+fmt(Math.max(...p.size.toArray()),1)+' mm</small>'+icon('right')+'</button>'+
     (count>1?'<button class="peekSet" data-similar="'+p.id+'" aria-label="放大 '+name+' 的全部 '+count+' 个同名件" title="一起放大已载入的同名件，含隐藏实例。数量仍需核对。">× '+fmt(count,0)+'</button>':'')+'</div>';
  }).join('')+(list.some(p=>p.siblings?.length>1)?'<p class="peekHint">点名称看一件，点数量看全部同名件。<br>同名件含隐藏实例，采购用量请核 BOM。</p>':'')+'</div>';
}
function selectSummary(){
 if(!model)return;
 const list=chosen(),n=list.length,total=parts().length;
 $('selCount').textContent=n;$('selInfo').textContent=n?'已选 '+n+' 件'+(app.isolate?' · 局部查看':''):'点选或勾选多个零件';
 for(const id of ['hide','hideSel','showSel','treeFocus','clearSel','groupSel'])$(id).disabled=!n;
 $('focus').disabled=!n&&!app.isolate&&!branches.length;$('focus').classList.toggle('active',app.isolate);
 const backLabel=branches.length?'返回上级':model.config.scope||model.skipped?'退出局部':'返回整机';
 $('focus').lastChild.textContent=app.isolate||!n&&branches.length?backLabel:'放大选中';
 if($('restore').lastChild.nodeType===3)$('restore').lastChild.textContent=backLabel;
 $('restore').hidden=!app.isolate&&!branches.length;
 $('ghost').classList.toggle('on',app.ghost);$('ghost').disabled=!n;
 $('modelStats').textContent=app.visible().length.toLocaleString()+' / '+total.toLocaleString()+' 件可见　已选 '+n+' 件';
 const box=n?bounds(list,true):model.box;
 const metric=['X','Y','Z'].map(k=>'<div><small>'+k+' · mm</small><b>'+fmt(box.max[k.toLowerCase()]-box.min[k.toLowerCase()])+'</b></div>').join('');
 $('cost').hidden=!n;
 if(!n){
   const largest=pickShortcuts(app.ordered,byQuantity);
   const quick=model.config.demo&&!byQuantity?['H01','H02','R01','R03','R05'].map(code=>parts().find(p=>p.name.startsWith(code))).filter(Boolean):largest;
   $('summary').innerHTML='<div class="sBlock"><div class="caption">图纸概览</div><h3 class="summaryName">'+esc(model.config.name)+'</h3>'+
    '<p>'+fmt(total,0)+' 个零件　·　'+fmt(model.types.size,0)+' 种名称　·　'+model.config.format+'</p>'+inventoryMessage(model)+'</div>'+
    '<div class="sBlock"><h3>装配包络</h3><div class="kpis">'+metric+'</div><div class="rowStat"><span>包络体积</span><b>'+fmt(model.size.x*model.size.y*model.size.z/1000)+' cm³</b></div>'+
    '<button id="toggleBox" class="outlined full">'+icon('box')+(showBox?'收起包络框':'显示包络框')+'</button></div>'+
    shortcutRows(quick)+
    '<div class="sBlock"><h3>采购测算</h3><p>点选单件，查看净重、毛坯与工艺风险。多选按同种材料合计。</p><button class="outlined full" id="allParts">选择全部零件</button></div>';
 }else{
   $('summary').innerHTML='<div class="sBlock"><div class="caption">'+esc(n===1?[active.buy,...active.path].filter(Boolean).join(' / ')||'当前零件':'多件选择')+'</div><h3 class="summaryName">'+esc(n===1?(active.alias?active.alias+' · ':'')+active.name:'已选 '+n+' 个零件')+'</h3>'+
    '<div class="row"><button id="toggleBox" class="outlined">'+icon('box')+(showBox?'收框':'包络')+'</button><button id="quickFocus" class="outlined">'+(app.isolate?backLabel:'单独看')+'</button></div>'+(n===2?'<button class="draftEntry" id="gapEntry" title="按原装配表面计算最短距离　J">两件最短距离 <span>原装配　→</span></button>':'')+(n===1&&Number.isFinite(active.cad?.recordedArea)&&active.cad.recordedArea>0?'<p>历史导入校验面积 '+fmt(active.cad.recordedArea/100,4)+' cm²<br>随原件保存，需另确认表处范围。</p>':'')+(canMeasureStep(model,list)?'<button class="draftEntry" id="propertyEntry">原件面积与体积 <span>STEP 复核　→</span></button>':'')+'<div class="partExtras"><button class="draftEntry" id="draftEntry" title="压铸与注塑 · 检查拔模斜度">拔模角初筛 <span>→</span></button><button class="draftEntry" id="coatEntry" title="阳极、喷涂与电镀，按面积或按件算">表处询价 <span>→</span></button><button class="draftEntry" id="rpEntry" title="核对新旧原料行情、单组投料与回收抵扣">原料调价 <span>→</span></button></div></div>';
 }
 showEnvelope();updateRead();
}
$('summary').onclick=e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.dataset.order){
   byQuantity=b.dataset.order==='qty';selectSummary();
   $('summary').querySelector('[data-order="'+b.dataset.order+'"]')?.focus({preventScroll:true});
 }else if(b.dataset.similar!==undefined){
   const p=parts()[+b.dataset.similar];
   if(p?.siblings?.length){focus(p.siblings);tree.reveal(active);notify('已放大 '+p.siblings.length+' 个同名实例 · 请按图号和版本确认采购范围')}
 }else if(b.dataset.peek!==undefined){focus([parts()[+b.dataset.peek]]);tree.reveal(active)}
 else if(b.id==='toggleBox'){showBox=!showBox;selectSummary()}
 else if(b.id==='inspectScope')modelDetails();
 else if(b.id==='returnCreo')openCreo([],model.config.originRef);
 else if(b.id==='inspectStock')quality.open();
 else if(b.id==='allParts')choose(parts(),'only');
 else if(b.id==='quickFocus')toggleFocus();

 else if(b.id==='gapEntry')openClearance();
 else if(b.id==='propertyEntry')checkProperties();
 else if(b.id==='coatEntry')coating.open();
 else if(b.id==='rpEntry')openPriceCheck();
 else if(b.id==='draftEntry')openDraft();
};
function rangeParts(){return selected.size?chosen():app.visible()}
function showEnvelope(){app.setBox(showBox,showBox?rangeParts():[])}
function sync({geometry=true,selection=false,reveal=false,prior=null}={}){
 if(rack.active()&&(geometry||selection))rack.reset();
 if(geometry||selection)nearPanel.close();
 if(prior&&!geometry&&!app.ghost)app.applySelection(prior,selected);
 else app.applyVisibility();
 poseStamp='';tree.sync(active,{reveal});selectSummary();cost.setSelection(chosen());
 if(selection&&['view','cost'].includes(panel))$('panels').scrollTop=0;
 if(geometry)inspect.onVisibilityChange();else if(selection)inspect.onSelectionChange();
 review.selectionChanged?.();app.request();
}
function choose(items,mode='toggle',reveal=false,defer=false){
 const old=selected,add=mode==='only'?new Set():new Set(old);
 const remove=mode==='toggle'&&items.every(p=>old.has(p));
 for(const p of items)if(remove)add.delete(p);else add.add(p);
 for(const p of old)if(!add.has(p))p.selected=false;
 for(const p of add)p.selected=true;
 selected=add;active=add.has(items.at(-1))?items.at(-1):[...add].at(-1)||null;
 const wasGhost=app.ghost;
 if(!add.size)app.ghost=false;
 if(defer)return;
 if(app.isolate&&!add.size){exitFocus();return}
 if(reveal&&active&&!document.body.classList.contains('presentation')&&innerWidth>760&&($('side').hidden||innerWidth>1040))toggleDock('tree',true);
 sync({geometry:app.isolate,selection:true,reveal:!!(reveal&&active),prior:wasGhost?null:old});
 if(app.isolate)app.fit(chosen());
}
function clearOverlap(){
 overlapPin=null;$('ifTools').hidden=true;$('ifRay').setAttribute('hidden','');
}
function drawOverlap(){
 const {hit,cut}=overlapPin;
 if(app.explode||!app.isolate||chosen().length!==2||!hit.a.selected||!hit.b.selected){clearOverlap();return}
 const svg=$('ifRay');
 const p=new THREE.Vector3().fromArray(hit.point);
 const clipped=app.plane&&Math.abs(app.plane.distanceToPoint(p))>1e-4;
 if(cut&&(!app.plane||clipped)){
  svg.setAttribute('hidden','');
  if(hit.gap){$('ifSwitch').textContent='回到最近处';return}
  clearOverlap();return;
 }
 if(hit.gap)$('ifSwitch').textContent=cut?'看两件':'剖到最近处';
 const coords=[-.5,.5,0].map(k=>{
   const v=p.clone();
   if(hit.gap){
     if(k)v.fromArray(k<0?hit.gap.pointA:hit.gap.pointB);
   }else v[hit.axis.toLowerCase()]+=hit.depth*k;
   v.project(app.camera);
   return [(v.x+1)*app.w/2,(1-v.y)*app.h/2,v.z];
 });
 const [[x1,y1],[x2,y2],[cx,cy,z]]=coords;
 svg.toggleAttribute('hidden',Math.abs(z)>1||clipped);
 const [outer,inner,mid]=svg.children;
 for(const line of [outer,inner])for(const [k,v] of Object.entries({x1,x2,y1,y2}))line.setAttribute(k,v);
 mid.setAttribute('cx',cx);mid.setAttribute('cy',cy);
 const g=$('gapWitness');
 g.style.display=hit.gap?'':'none';
 if(!hit.gap)return;
 const [leader,start,end,badge]=g.children;
 const dx=x2-x1,dy=y2-y1,len=Math.hypot(dx,dy);
 const label=hit.gap.label;
 const w=Math.max(60,Math.min(160,Array.from(label).reduce((n,c)=>n+(c.charCodeAt(0)>127?12:7),18)));
 const side=dy<0?-1:1;
 const tx=Math.max(w/2+5,Math.min(app.w-w/2-5,cx+(len<1?36:Math.abs(dy)/len*36)+w/2));
 const ty=Math.max(20,Math.min(app.h-30,cy-(len<1?30:dx*side/len*34)));
 for(const [el,x,y] of [[start,x1,y1],[end,x2,y2]]){el.setAttribute('cx',x);el.setAttribute('cy',y)}
 for(const [k,v] of Object.entries({x1:cx,y1:cy,x2:tx,y2:ty}))leader.setAttribute(k,v);
 badge.setAttribute('transform','translate('+tx+' '+ty+')');
 badge.children[0].setAttribute('x',-w/2);badge.children[0].setAttribute('width',w);
 if(badge.children[1].textContent!==label)badge.children[1].textContent=label;
}
function inspectPair(hit,cut,original){
 const view=getView();
 if(cut&&view.section.definitions.length>=500){notify('截面数量已达上限，请先移除不需要的截面');return}
 if(app.explode||app.expTween)explode(0);
 focus([hit.a,hit.b]);selectTool(cut?'section':hit.gap?'view':'cost');
 showBox=false;showEnvelope();
 app.fit(chosen(),null,false);
 if(cut){
   const s=inspect.planeState(),id=Math.max(0,...s.definitions.map(d=>d.id))+1;
   const n=hit.normal||(hit.axis==='Z'?[1,0,0]:[0,0,1]);
   const name=(hit.gap?'两件最短距离 #':'重叠抽查 #')+hit.a.id+' / #'+hit.b.id;
   s.definitions.push({id,name,n,anchor:hit.point.slice(),flip:false});
   s.enabled=true;s.current=s.definitions.length-1;s.lines=s.fill=s.partColors=true;
   inspect.restorePlane(s);
   const p=new THREE.Vector3().fromArray(hit.point),back=new THREE.Vector3().fromArray(n);
   const gap=Math.max(hit.a.radius*3,hit.b.radius*3,model.radius*.005,1)+hit.depth;
   const half=Math.max(1.2,Math.min(gap*.32,hit.depth*3.5))/Math.min(1,app.camera.aspect);
   restoreCamera({pos:p.clone().addScaledVector(back,gap).toArray(),target:hit.point,pivot:hit.point,parallel:half});
 }
 const state=inspect.planeState();
 overlapPin={hit,original,view,cut,temporary:cut?state.definitions[state.current]:null};
 $('ifSwitch').hidden=!hit.gap;$('ifCapture').hidden=!!hit.gap;
 $('ifBack').textContent=original?.near?'返回相邻件':hit.gap?'返回测距':'返回抽查';
 $('ifSummary').textContent=hit.gap?(hit.gap.stepEvidence?'STEP 曲面距离 ':[hit.a,hit.b].some(p=>p.cad?.origin==='display')?'展示位置网格距离 ':'网格表面最短距离 ')+hit.gap.label:hit.axis+' 向疑似重叠 '+fmt(hit.depth,4)+' mm';
 $('ifTools').hidden=false;app.request();
}
function leaveOverlap(){
 const {view,temporary}=overlapPin;
 const live=inspect.planeState();
 const prev=view.section.definitions[view.section.current]?.id;
 // Keep any changes made during the check. Only remove the automatically
 // inserted plane when it is still identical to the original temporary one.
 const definitions=live.definitions.filter(d=>d.id!==temporary?.id||JSON.stringify(d)!==JSON.stringify(temporary));
 const current=definitions.findIndex(d=>d.id===prev);
 const section=definitions.length?{...view.section,definitions,current:Math.max(current,0),enabled:current>=0&&view.section.enabled}:live;
 clearOverlap();restoreView({...view,section});selectTool('select',false);
}
$('ifClose').onclick=clearOverlap;
$('ifSwitch').onclick=()=>{
 if(!overlapPin?.hit.gap)return;
 const {hit,cut,original}=overlapPin;
 const returnToCut=!cut||!app.plane||Math.abs(app.plane.distanceToPoint(new THREE.Vector3(...hit.point)))>1e-4;
 leaveOverlap();inspectPair(hit,returnToCut,original);
};
$('ifBack').onclick=()=>{
 if(!overlapPin)return;
 const {original,hit}=overlapPin;
 leaveOverlap();
 if(original?.near){
  selectTool('view');nearPanel.open(hit.a,original.near);$('panels').scrollTop=original.scroll;
 }else if(!hit.gap)overlapCheck.open(original);else openClearance();
};
$('ifCapture').onclick=()=>{
 if(!overlapPin)return;
 const {hit}=overlapPin;
 if(hit.gap){
   const coord=p=>p.map(v=>fmt(v,4)).join('，');
   const {label,pointA,pointB,stepEvidence:ev}=hit.gap;
   const source=ev?'STEP 曲面':'网格';
   const details=ev?[['对应网格读数',fmt(ev.mesh,6)+' mm'],['几何复核',ev.intersection?'求得公共点，需区分接触与干涉':'两件最大几何容差之和 '+fmt(ev.tol,8)+' mm，非制造公差']]:[];
   if(ev?.note)details.push(['间隙试算',ev.note]);
   review.capture({id:hit.a.id,point:pointA.slice()},null,{
     question:([hit.a,hit.b].some(p=>p.cad?.origin==='display')?'按展示位置计算，仅供看图，':'按原装配位置计算，')+source+'最短距离 '+label+'。请按受控图复核该处实际间隙、过盈、尺寸公差和表面处理厚度，并说明检验方法。',
     rows:[['两表面最短距离',label+' · '+source+'，请按原图复核'],...details,['原位 A（mm）',coord(pointA)],['原位 B（mm）',coord(pointB)],['配合复核','零距可能接触或相交。正距离也可能存在包含、缺面或离散误差。']]
   });
 }else review.capture({id:hit.a.id,point:hit.point.slice()},issueLine(hit));
};
function focus(items,add=false){
 if(!items?.length)return;
 if(innerWidth<=760)toggleDock('tree',false);
 if(!app.isolate)beforeFocus=viewCamera();
 choose(items,add?'add':'only',false,true);app.isolate=true;app.ghost=false;
 if(app.plane)inspect.clearSection();
 sync({selection:true,reveal:!!active});app.fit(chosen());
}
function exitFocus(){
 if(!app.isolate&&branches.length)return leaveBranch();
 if(overlapPin){
   leaveOverlap();return;
 }
 app.isolate=false;app.ghost=false;sync();
 if(beforeFocus)restoreCamera(beforeFocus);else app.look('home',false);
 beforeFocus=null;
}
function toggleFocus(){if(app.isolate||!selected.size&&branches.length)exitFocus();else focus(chosen())}
function expandScope(items){
 const scope=branches.at(-1)?.scope;
 if(scope&&items.some(p=>!scope.has(p))){
   const hidden=new Set(branches[0].restore.hidden);
   branches=[];
   for(const p of parts())p.visible=!hidden.has(p.id);
 }
 for(const p of items)p.visible=true;
}
function visibility(items,on){
 if(app.isolate)exitFocus();
 const all=items.length===parts().length;
 if(on){expandScope(items);if(all){branches=[];app.ghost=false}}
 else for(const p of items)p.visible=false;
 sync();if(all&&on)app.fit(app.visible());notify((on?'已显示 ':'已隐藏 ')+items.length+' 件');
}
function assignGroup(items){
 tree.assign(items,()=>{review.mark();selectSummary();toggleDock('tree',true);notify('已更新采购分组，请保存底稿')});
}
$('groupSel').onclick=()=>assignGroup(chosen());
function contextMenu(items,e,hit=null){
 if(!items.length||document.body.classList.contains('presentation'))return;
 const p=items[0];
 menu(null,[items.length>1?'所选 '+items.length+' 件':p.name.slice(0,36),
  ...(hit?.face?.normal?[['cube','正视此处',()=>{
    const n=hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld));
    if(n.dot(app.camera.position.clone().sub(hit.point))<0)n.negate();
    faceView(app,n,hit.point);notify('已面向拾取点 · 方向取自网格三角面');
   }]]:[]),
  ...(items.length===1?[['layers','找相邻件',()=>{choose(items,'only',true);openNearby()},'J']]:[]),
  ['zoomRect','原位放大',()=>frameParts(items),'D'],
  ['focus','单独放大',()=>focus(items),'F'],['plus','加入选择并放大',()=>focus(items,true)],
  ['folder','采购分组与别名',()=>assignGroup(items)],
  ['calc','查看采购测算',()=>{choose(items,'only',true);selectTool('cost')}],
  ['ghost','透视周边',()=>{choose(items,'only',true);app.ghost=true;sync()}],
  ['layers','选择所有同名件',()=>choose(p.siblings,'only',true),String(p.siblings.length)],
  ['hide','隐藏',()=>visibility(items,false),'H'],['eye','显示全部',()=>visibility(parts(),true)]],[e.clientX,e.clientY]);
}
$('focus').onclick=toggleFocus;$('treeFocus').onclick=()=>focus(chosen());$('restore').onclick=exitFocus;
function locateResults(){
 if(!tree.query||!tree.matches?.length)return;
 $('search').blur();
 selectTool('select');frameParts(tree.matches);
}
$('locateMatches').onclick=locateResults;
$('search').addEventListener('keydown',e=>{
 if(e.isComposing)return;
 if(e.key==='Escape'){
  e.stopPropagation();e.preventDefault();
  if($('search').value){$('search').value='';tree.filter()}
  else $('search').blur();
 }
 if(e.key!=='Enter'||!tree.query||!tree.matches?.length)return;
 e.preventDefault();e.stopPropagation();
 if(e.shiftKey){choose(tree.matches,'add');$('search').select();return}
 locateResults();
});
$('hide').onclick=$('hideSel').onclick=()=>visibility(chosen(),false);
$('showSel').onclick=()=>visibility(chosen(),true);$('show').onclick=()=>visibility(parts(),true);
$('clearSel').onclick=()=>choose([],'only');
$('ghost').onclick=()=>{if(!selected.size)return;if(app.isolate)exitFocus();app.ghost=!app.ghost;sync()};
$('fit').onclick=()=>app.fit(app.visible());$('home').onclick=()=>app.look('home');
$('viewBar').onclick=e=>{const b=e.target.closest('[data-view]');if(b)app.canonical(b.dataset.view)};
const zoomWindow=windowZoom(app,$('zoomRect'),$('zoomPad'),$('zoomPad').querySelector('i'));
let down=null,hoverFrame=0,latestMove=null;
// A delegated callback holds the ray list. Keep no mesh references once the
// menu disappears, even when no other pass-through pick is made afterwards.
new MutationObserver(()=>{
 const box=$('hitList');if(!box.hidden)return;
 if(app.layerPreview)clearHover();
 box.onclick=box.onpointerover=box.onfocusin=box.onpointerleave=box.onfocusout=box.onkeydown=null;
 box.replaceChildren();
}).observe($('hitList'),{attributes:true,attributeFilter:['hidden']});
function clearHover(){rack.hover(null,null);app.previewLayer(null);cancelAnimationFrame(hoverFrame);hoverFrame=0;app.hover(null);tree.mark(null);$('hover').hidden=true;inspect.hover(null,{type:'pointerleave'})}
function showHits(hits,e){
 if(!hits.length){$('hitList').hidden=true;clearHover();notify('这里没有可见零件');return}
 const box=$('hitList'),rect=canvas.getBoundingClientRect();
 box.innerHTML='<div class="menuTitle">由近到远 · '+hits.length+' 件　悬停预览（mm）</div>'+hits.map(({part:p,distance},i)=>'<button data-hit="'+i+'" title="'+esc(p.name)+'"><i class="swatch" style="background:#'+p.displayColor.getHexString()+'"></i><span>'+esc(p.name)+'</span><small>+'+fmt(distance-hits[0].distance,1)+'</small></button>').join('');
 box.hidden=false;box.scrollTop=0;
 const x=e.clientX-rect.left,w=box.offsetWidth;
 box.style.left=Math.max(4,Math.min(x>rect.width/2?x-w-40:x+40,rect.width-w-5))+'px';
 box.style.top=Math.max(4,Math.min(e.clientY-rect.top,rect.height-box.offsetHeight-5))+'px';
 const over=ev=>{
   const b=ev.target.closest('[data-hit]');
   const p=b?hits[+b.dataset.hit]?.part:null;
   if(!p){clearHover();return}
   cancelAnimationFrame(hoverFrame);hoverFrame=0;
   app.hover(p);app.previewLayer(p);tree.mark(p);
 };
 box.onpointerover=over;box.onfocusin=over;
 box.onpointerleave=clearHover;box.onfocusout=clearHover;
 box.onkeydown=ev=>{
   if(!['ArrowUp','ArrowDown'].includes(ev.key))return;
   ev.preventDefault();ev.stopPropagation();
   const i=+ev.target.dataset.hit;
   box.querySelector('[data-hit="'+((i+(ev.key==='ArrowDown'?1:-1)+hits.length)%hits.length)+'"]')?.focus();
 };
 box.onclick=ev=>{const btn=ev.target.closest('[data-hit]');if(!btn)return;
   clearHover();
   const p=hits[+btn.dataset.hit].part;box.hidden=true;
   choose([p],ev.shiftKey?'add':'only',true);app.ghost=true;sync();selectTool('select',false);notify('已选中 '+p.name+'，按 F 单独放大');
 };
}
canvas.addEventListener('pointerdown',e=>{down={x:e.clientX,y:e.clientY,id:e.pointerId,btn:e.button};clearHover()});
canvas.addEventListener('pointercancel',()=>down=null);
canvas.addEventListener('contextmenu',e=>e.preventDefault());
canvas.addEventListener('pointerup',e=>{
 const d=down;down=null;if(presenting||beforeDraft||!d||!model||d.id!==e.pointerId||app.controls.lastDrag===e.pointerId||Math.hypot(e.clientX-d.x,e.clientY-d.y)>4||d.btn===1)return;
 if(innerWidth<=760&&!$('tree').hidden){toggleDock('tree',false);return}
 const all=tool==='through'||(e.altKey&&!inspect.wantsHit()&&!rack.picking());
 const hits=app.pick(e,all),hit=hits[0]||null;
 if(rack.picking()&&d.btn===2){rack.reset();return}
 if(d.btn===2){if(hit)contextMenu(selected.has(hit.part)?chosen():[hit.part],e,hit);return}
 if(all){showHits(hits,e);return}
 if(tool==='note'){if(hit)review.place(hit);else notify('请点在需要说明的零件上');return}
 if(rack.click(hit,e))return;
 if(inspect.click(hit,e))return;
 if(hit)choose([hit.part],e.ctrlKey||e.metaKey?'only':'toggle',true);
});
canvas.addEventListener('dblclick',e=>{
 if(presenting||beforeDraft||rack.active()||!model||tool!=='select')return;
 const p=app.pick(e)[0]?.part;if(p){focus([p]);tree.reveal(p)}else choose([],'only');
});
canvas.addEventListener('pointerleave',clearHover);
canvas.addEventListener('pointermove',ev=>{
 const e=latestMove=ev;
 if(beforeDraft||!model||e.buttons||down||e.pointerType==='touch'||hoverFrame||app.tween||app.expTween)return;
 hoverFrame=requestAnimationFrame(()=>{
   const e=latestMove;hoverFrame=0;if(e.buttons||down)return;
   if(!rack.picking()&&tool!=='through'&&!inspect.wantsHit()&&app.lite&&!app.isolate)return;
   const hit=app.pick(e,tool==='through'&&app.ghost)[0]||null;
   if(rack.hover(hit,e)||inspect.hover(hit,e))return;
   const p=hit?.part,tip=$('hover');app.hover(p);tree.mark(p);
   tip.hidden=presenting||!p;if(presenting||!p)return;
   const rect=canvas.getBoundingClientRect();tip.textContent=p.name;
   tip.style.left=Math.max(0,Math.min(e.clientX-rect.left+12,rect.width-tip.offsetWidth-6))+'px';
   tip.style.top=Math.max(0,Math.min(e.clientY-rect.top+18,rect.height-tip.offsetHeight-5))+'px';
 });
});
function showMode(){
 $('productModes').hidden=!model;
 $('productStudio').setAttribute('aria-pressed',String(app.viewMode==='studio'));
 $('productDrawing').setAttribute('aria-pressed',String(app.viewMode!=='studio'));
 $('styleBtn').innerHTML=icon('edges')+({studio:'产品外观',edges:'带边着色',solid:'实体着色',wire:'线框'})[app.viewMode];
 $('quality').textContent=(app.lite?'轻量模式':app.large?'大装配优化':'标准显示')+(model?.hit?' · 快开缓存':'');
}
function changeMode(view,palette){
 if(!model)return;
 app.style(view,palette??(view==='studio'?'file':app.viewMode==='studio'?'auto':app.palette));
 tree.sync(active);selectSummary();showMode();
}
$('productStudio').onclick=()=>changeMode('studio','file');
$('productDrawing').onclick=()=>changeMode('edges','auto');
$('compactActions').onclick=()=>{
 const ids=['walks','through','explode','focus','hide','show','styleBtn','revision','materialList','offers'];
 const entries=ids.filter(id=>!$(id).hidden&&!$(id).offsetWidth).map(id=>{
   const b=$(id);
   return [id==='walks'?'check':b.dataset.icon,b.textContent.trim(),()=>b.click(),'',b.disabled];
 });
 menu($('compactActions'),[...entries,['search','查找零件',()=>runAction('search'),'/'],['help','查看快捷键',()=>$('help').click(),'?']]);
};
$('styleBtn').onclick=()=>menu($('styleBtn').offsetWidth?$('styleBtn'):$('compactActions'),['显示模式',...Object.entries({studio:'产品外观',edges:'带边着色',solid:'实体着色',wire:'线框'}).map(([k,v])=>[app.viewMode===k?'check':'cube',v,()=>changeMode(k)]),
 '零件配色',...Object.entries({auto:'按零件分色',file:'图纸原色',mono:'统一灰蓝'}).map(([k,v])=>[app.palette===k?'check':'layers',v,()=>changeMode(app.viewMode,k)]),
 '性能',[app.lite?'check':'fit','轻量模式',()=>{app.lite=!app.lite;app.request();showMode()}]]);
let expTimer=0;
function explode(to,mode=$('explMode').value,animate=false){
 rack.reset();clearTimeout(expTimer);
 if(mode==='axial'&&app.parts.length>100&&app.visible().length>100){
   notify('逐层拆开适合小装配，请先放大 100 件以内的组合');$('explMode').value=mode='radial';
 }
 if(app.plane)inspect.clearSection();
 $('exploder').hidden=!to;$('workspace').classList.toggle('separated',!!to);app.resize();$('explode').classList.toggle('active',!!to);
 $('distance').value=Math.round(to*100);$('expVal').textContent=$('distance').value+'%';
 app.setExplode(to,mode,animate);
 if(!app.expTween){app.fit(app.visible(),null,false);expTimer=setTimeout(()=>app.onSettled(),90)}
}
$('explode').onclick=()=>explode(app.explode||app.expTween?0:.65,undefined,true);
$('foldExplode').onclick=()=>explode(0,undefined,true);
$('distance').oninput=e=>explode(+e.target.value/100);
$('explMode').onchange=e=>explode(+$('distance').value/100,e.target.value);
function viewCamera(){return {pos:app.camera.position.toArray(),target:app.controls.target.toArray(),
 up:app.camera.up.toArray(),pivot:app.controls.currentPivot().toArray(),
 parallel:app.camera.isOrthographicCamera?app.camera.halfHeight():null}}
function project(parallel,half){
 app.tween=null;app.controls.project(parallel,half);
 $('ortho').setAttribute('aria-pressed',String(parallel));$('ortho').classList.toggle('on',parallel);
 $('ortho').title=(parallel?'切换透视投影':'切换正交投影')+'　O';
 app.request();
}
$('ortho').onclick=()=>{
 if(!model)return;
 project(!app.camera.isOrthographicCamera);
 if(app.fitted)app.fit(app.visible(),null,false);
 notify(app.camera.isOrthographicCamera?'正交投影 · 平行线等比例显示':'透视投影');
};
function restoreCamera(view){app.tween=null;app.camera.position.fromArray(view.pos);app.controls.target.fromArray(view.target);project(!!view.parallel,view.parallel||-1);app.controls.restore(view);app.fitted=false;app.request()}
function getView(){
 return {...viewCamera(),selected:chosen().map(p=>p.id),hidden:parts().filter(p=>!p.visible).map(p=>p.id),isolate:app.isolate,ghost:app.ghost,mode:app.viewMode,palette:app.palette,explode:app.explode,axis:app.expMode,section:inspect.planeState(),beforeFocus,showBox};
}
function restoreView(v){
 if(overlapPin)clearOverlap();
 clearTimeout(expTimer);
 const hidden=new Set(v.hidden);
 app.isolate=false;app.ghost=false;
 for(const p of parts())p.visible=!hidden.has(p.id);
 showBox=v.showBox;beforeFocus=v.beforeFocus;
 $('explMode').value=v.axis;$('distance').value=v.explode*100;$('expVal').textContent=Math.round(v.explode*100)+'%';
 $('exploder').hidden=!v.explode;$('workspace').classList.toggle('separated',!!v.explode);app.resize();$('explode').classList.toggle('active',!!v.explode);
 choose(v.selected.map(i=>parts()[i]).filter(Boolean),'only');
 app.isolate=!!v.isolate&&selected.size>0;app.ghost=!!v.ghost;changeMode(v.mode,v.palette);app.setExplode(v.explode,v.axis,false);sync();
 inspect.restorePlane(v.section);restoreCamera(v);if(active)tree.reveal(active);
}
let presenting=false;
function presentation(){
 if(!model)return;
 if(!presenting&&!app.visible().length){notify('没有可演示的零件，请先显示需要讲解的范围');return}
 closeMenu();presenting=!presenting;
 document.body.classList.toggle('presentation',presenting);
 $('toast').hidden=true;$('leave').hidden=!presenting;
 $('presentationScope').hidden=!presenting;$('presentCount').textContent='演示 '+app.visible().length+' 件';
 $('presentExplode').hidden=!!app.plane;
 $('markers').inert=presenting;$('groupLabels').inert=presenting;
 app.resize();app.fit(app.visible(),null,false);selectTool('select',false);
}
$('presentExplode').onclick=()=>$('explode').click();
$('present').onclick=$('leave').onclick=presentation;
$('shot').onclick=e=>e.shiftKey?review.copyPng():review.png();
$('export').onclick=()=>review.exportMenu($('export'));

function scopeLabel(a){
 if(a.stepBranch)return 'STEP 选读 '+a.included+' / '+a.selected+' 项';
 return (a.moduleSummary?.some(x=>x.unknown)?'含未知分支 · ':'')+'已载入 '+a.included+' / '+a.selected+' 项'+(a.filled?' · STEP 补面 '+a.filled+' 处':'')+(a.omitted?' · 略过 '+a.omitted+' 项':'')+(a.duplicateSkipped?'（含同位 '+a.duplicateSkipped+' 项）':'');
}
function updateReadStatus(){
 const b=$('readStatus'),m=model?.native,p=model?.parallel;
 const a=model?.config?.scope;
 if(a&&!a.stepBranch){
  b.hidden=false;b.classList.toggle('attention',!!(a.omitted||a.duplicateSkipped||a.issues?.length));
  b.textContent=scopeLabel(a);
  return;
 }
 if($('dialog').open&&$('integralStatus')&&m&&!m.pending)$('integralStatus').textContent=m.incomplete?'未完成，请核对原图':m.integrated+' / '+m.solids+' 个实体原型 · 不含重复装配次数';
 b.hidden=!m&&!p;
 if(a?.stepBranch){
   b.hidden=false;b.classList.add('attention');b.textContent=scopeLabel(a)+(m?.pending?' · 核量中':'');
   return;
 }
 if(b.hidden)return;
 b.classList.toggle('attention',!!(m?.missing||m?.incomplete||model.skipped));
 b.textContent=m?(m.missing?'缺 '+m.missing+' 面 · 核对':m.pending?(m.integrated?'已核 '+m.integrated+' / '+m.solids+' 个实体…':'正在核对实体体积…'):m.incomplete?'体积未核完':m.integrated+' 个实体原型已积分'):p.recovered?'重试补回 '+p.recovered+' 片曲面':'并行读取 · 已核对';
}
function moduleReadout(s){
 const list=s?.moduleSummary||[];
 if(!list.length)return '';
 const sorted=list.slice().sort((a,b)=>Number(!!a.included)-Number(!!b.included)||b.omitted-a.omitted);
 return '<section class="moduleReadout"><strong>各模块转入数量</strong><p>以已识别的末级项计数。下级未知的装配只计占位，不代表实际用量或覆盖率。</p><div><table><thead><tr><th>装配或分组</th><th>转入 / 请求</th><th>其中补面</th></tr></thead><tbody>'+
   sorted.slice(0,500).map(x=>'<tr'+(!x.included?' class="empty"':'')+'><td>'+esc(x.label)+(x.unknown?'<br><b>下级件数未知</b>':'')+'</td><td>'+x.included+' / '+x.selected+'</td><td>'+(x.filled||'—')+'</td></tr>').join('')+
   '</tbody></table></div>'+(list.length>500?'<p>此处列出前 500 项，详细目录请回原件导出内部明细。</p>':'')+'</section>';
}
function stepInfo(m){
 if(m?.config?.scope&&!m.config.scope.stepBranch){
   const s=m.config.scope;
   return '<tr><td>原件可读范围</td><td>'+esc(scopeLabel(s))+'<br>'+esc((s.issues||[]).slice(0,10).join(' · '))+'</td></tr>';
 }
 if(!m||m.config.format!=='STEP')return '';
 const a=m.native,p=m.parallel;
 const row=(k,v)=>'<tr><td>'+esc(k)+'</td><td>'+esc(v)+'</td></tr>';
 let out=row('解析方式',a?'本机 OCCT 7.9.3 · '+(a.mode==='parallel'?'并行':'标准')+(a.fallback?' · 已回退':''):p?'浏览器并行 · '+p.groups+' 组':'浏览器兼容');
 if(m.config.scope?.stepBranch){
   const s=m.config.scope;
   out+=row('选读范围',scopeLabel(s)+' · 仅保留所选几何及可关联的部分属性');
   const stage=s.fromPreview?'复用预览时提取的同一片段':s.prepareTime==='0.00'?'提取少于 0.01 s':'提取 '+s.prepareTime+' s';
   out+=row('准备时间','目录 '+s.indexTime+' s · '+stage+'，另计上方片段打开时间');
 }
 if(m.outlineAt&&!m.hit)out+=row('快速轮廓',m.outlineAt+' s · 局部边线');
 if(m.previewAt&&!m.hit)out+=row('边线预览',m.previewAt+' s');
 if(p)out+=row('补回几何',p.recovered+' 片曲面');
 if(a){
   if(a.workers)out+=row('本机计算',a.workers+' 个工作线程'+(m.hit?' · 快开记录':''));
   out+=row('面数核对','几何原型 '+fmt(a.inputFaces,0)+' 面 · 已生成 '+fmt(a.faces-a.missing,0)+' 面'+(a.retried?' · '+a.retried+' 项重试成功':''));
   out+='<tr><td>实体积分</td><td id="integralStatus">'+esc(a.pending?'后台核对中，已可选件和测量':a.incomplete?'未完成，请核对原图':a.integrated+' / '+a.solids+' 个实体原型 · 不含重复装配次数')+'</td></tr>';
   if(a.early&&!m.hit)out+=row('分批计量',a.early.count+' 个实体原型先完成');
   if(a.emptyNodes)out+=row('未带面节点',a.emptyNodes+' 个，可能是基准、曲线或空组件。请核对原始清单');
   out+=row('网格参数','弦差 '+a.chord+' mm'+(a.dense?' · '+a.dense+' 项密集孔面简化相交修复，可切换完整模式复核':''));
 }
 return out;
}
function modelDetails(){
 const info=model?.config;
 dialog('图纸与本机设置','<p><b>'+esc(info?.name||'尚未打开图纸')+'</b></p>'+
 (model?'<table><tr><td>装配包络 / mm</td><td>'+dims(model.box)+'</td></tr><tr><td>显示数据</td><td>'+fmt(model.parts.length,0)+' 件 · '+fmt(model.triangles,0)+' 三角面</td></tr><tr><td>打开用时</td><td>'+model.elapsed+' s'+(model.hit?'（使用了本机快开）':'')+'</td></tr><tr><td>单位换算</td><td>'+esc(info.format==='GLB'?'1 模型单位 = '+info.scale+' mm':info.format==='Creo'?'原件数据换算为毫米':'按 STEP 声明换算为毫米')+'</td></tr>'+
 stepInfo(model)+(model.inventory?'<tr><td>STEP 记录</td><td>常见实体 '+model.inventory.solid+' · 开壳 '+model.inventory.open+' · 闭壳 '+model.inventory.closed+'<br>装配关系 '+model.inventory.assembly+' 条，仅统计常用实体声明</td></tr>':'')+
 (model.skipped?'<tr><td>未显示</td><td>'+model.skipped+' 个无三角面的空网格</td></tr>':'')+'</table>':'')+
 (model?'<button id="asDoc" class="outlined">核对当前装配清单</button>':'')+moduleReadout(info?.scope)+(info?.originRef?'<button id="sourceCreo" class="outlined">返回原件装配和边线</button>':'')+
 (info?.format==='STEP'&&info.file?'<p class="row"><button id="brAgain" class="outlined">'+(info.scope?.stepBranch?'按原图重新选读':'按装配或实体选读')+'</button>'+(info.wholeFile&&info.wholeFile.size<=640*1048576?'<button id="brWhole" class="outlined">打开整图</button>':'')+'</p>':'')+
 '<p>尺寸按网格估算。可用时优先采用核对后的实体积分，材料密度需另确认。精密配合要复核原始 CAD 与公差图。剖切仅改变显示，采购测算使用完整零件原位几何。</p>'+
 '<p><label>外部 GLB 的坐标单位　<select id="glbUnit"><option value="1000">米（标准）</option><option value="1">毫米</option><option value="10">厘米</option><option value="25.4">英寸</option></select></label></p>'+
 '<p class="muted">请用已知尺寸校准外部 GLB。旧版以毫米导出时应选毫米。</p>'+
 '<label>STEP 解析方式<select id="strategy"><option value="auto">自动加速 · 推荐</option><option value="full">本机完整修复 · 复杂曲面核对</option><option value="browser">浏览器并行 · 无需本机内核</option><option value="legacy">旧版兼容 · 恢复旧底稿</option></select></label>'+
 '<p><label><input id="firstCatalogue" type="checkbox"> 大 STEP 优先列装配目录（128 MiB 起）</label></p>'+
 '<p class="muted">可一键只看某组或勾选多组。640 MiB 内仍可选「打开整图」。需使用本机内核，若习惯直接整读可保持关闭。</p>'+
 '<p><label><input id="light" type="checkbox"> 低负载打开 STEP · 最多 3 个本机工作线程</label></p>'+
 '<p class="muted">适合同时开会、演示或电池供电。超过 80 MiB 时不额外生成快速轮廓，仍有内核边线预览。若内存有限，请优先<a href="./step-guide.html#branch" target="_blank" rel="noopener">按需打开</a>。</p>'+
 '<p><label><input id="detail" type="checkbox"> 精细解析 STEP（耗时和内存增加）</label></p>'+
 '<p><label><input id="cache" type="checkbox"> 在此浏览器保留 STEP 网格，用于下次快开</label></p>'+
 '<p class="muted">勾选后点保存，会把当前导入的 STEP 按现有精度加入快开，无需重复解析。仅本机保存最近 3 份或合计 300 MB 网格和名称。关掉开关后不再读写，以前的缓存可单独清理。</p>'+
 '<div class="row"><span id="cacheSize" class="muted">正在读取缓存…</span><div class="space"></div><button id="clean" class="outlined">清空缓存</button></div>'+
 '<div class="row" style="margin-top:18px"><button id="reimport" class="outlined">应用并重新打开当前图</button><div class="space"></div><button id="okSettings" class="primary">保存设置</button></div>');
 $('firstCatalogue').checked=!!settings.firstCatalogue;
 $('strategy').value=settings.strategy||'auto';$('cache').checked=settings.cache;$('light').checked=!!settings.light;$('detail').checked=settings.detail;$('glbUnit').value=settings.scale;
 if($('sourceCreo'))$('sourceCreo').onclick=()=>{$('dialog').close();openCreo([],info.originRef)};
 if($('brAgain'))$('brAgain').onclick=()=>{
   const s=info.scope;$('dialog').close();
   chooseBranch(info.wholeFile||info.file,s?.stepBranch?{schema:1,model:model.hash,branch:{version:1,picks:s.picks,source:s.source}}:null);
 };
 if($('brWhole'))$('brWhole').onclick=()=>{$('dialog').close();local(info.wholeFile,true)};
 const infoEl=$('cacheSize');
 const update=()=>cacheInfo().then(r=>infoEl.textContent=r.count+' 份 · '+fmt(r.bytes/1e6)+' MB').catch(e=>infoEl.textContent=e.message);
 update();$('clean').onclick=async()=>{try{await clearCache();update()}catch(e){infoEl.textContent=e.message}};
 const save=()=>{settings={...settings,firstCatalogue:$('firstCatalogue').checked,light:$('light').checked,strategy:$('strategy').value,cache:$('cache').checked,detail:$('detail').checked,scale:+$('glbUnit').value};$('cacheHint').hidden=true;remember();$('dialog').close()};
 if($('asDoc'))$('asDoc').onclick=()=>openAssemblyList();
 $('okSettings').onclick=async()=>{
   const current=model,wasEnabled=settings.cache;
   save();
   if(!wasEnabled&&settings.cache&&current?.config.file&&current.config.format==='STEP'){
     try{
       const written=await cacheCurrent(current);
       if(current===model)notify(written?'已按当前精度缓存本图 · 再次打开原文件即可快开':'已保存设置，本图未能加入快开');
     }catch(e){if(current===model)notify(e.message)}
   }else notify('设置已保存，下次打开图纸时生效');
 };
 $('reimport').disabled=!model||info?.format==='Creo';
 $('reimport').onclick=()=>{save();load({...info,scale:info.file&&info.format==='GLB'?settings.scale:info.scale})};
}
$('readStatus').onclick=$('fileName').onclick=$('units').onclick=$('cacheHint').onclick=modelDetails;
function safeLoad(action){
 if(review.dirty()){
  dialog('保留当前评审记录','<p>换图会清空本次的测量、截面、批注和测算参数。</p><div class="row"><button id="saveSwitch" class="primary">保存底稿并继续</button><button id="goSwitch" class="outlined">直接换图</button></div>');
  $('goSwitch').onclick=()=>{$('dialog').close();action()};
  $('saveSwitch').onclick=()=>{if(review.save()){$('dialog').close();action()}};
 }else action();
}
function load(config){safeLoad(()=>runLoad(config))}
async function runLoad(config){
 shelf.change(config.wholeFile);
 closeMenu();$('hitList').hidden=true;loadJob?.abort();
 const job=new AbortController();loadJob=job;const start=performance.now();
 let wire,previewAt,outlineAt;
 const preview=(positions,info)=>{
   if(job.signal.aborted||loadJob!==job)return;
   try{
     if(wire){if(!wire.replace(positions,info))return}
     else wire=wirePreview($('busy'),positions,info);
     if(wire){
       const t=((performance.now()-start)/1000).toFixed(2);
       if(info.quick)outlineAt=t;else if(!previewAt)previewAt=t;
     }
   }catch{ $('busy').classList.remove('wire');$('busy').querySelector('.pendingModel')?.remove() }
 };
 job.signal.addEventListener('abort',()=>wire?.end(),{once:true});
 const show=t=>{if(loadJob===job)$('progressText').textContent=t};
 $('switchBranch').hidden=!(config.format==='STEP'&&config.file?.size>=8*1048576&&config.file.size<=640*1048576&&!config.scope);
 $('switchBranch').onclick=()=>{
   if(loadJob!==job||job.signal.aborted)return;
   job.abort();$('busy').hidden=true;$('switchBranch').onclick=null;loadJob=null;clearInterval(timer);
   chooseBranch(config.file);
 };
 $('busy').hidden=false;$('cancel').hidden=false;show('正在读取图纸');
 const tick=()=>$('progressMeta').textContent=config.name+(config.file?.size?'　·　'+fmt(config.file.size/1048576,1)+' MiB':'')+'　·　'+fmt((performance.now()-start)/1000,1)+' s';
 tick();const timer=setInterval(tick,300);
 let next;
 const quantitiesReady=()=>{
   if(next&&model===next){
     updateReadStatus();cost.refreshNative?.(!!next.native?.incomplete);materials.refreshNative?.();quality.refreshNative();
   }
 };
 try{
   const detail=config.demo||settings.detail;
   if(model?.native?.pending)model.cancelRead?.();
   next=await loadSource({...config,light:settings.light,strategy:config.scope?.stepBranch&&settings.strategy!=='full'?'auto':settings.strategy,cache:settings.cache&&!config.url,detail},job.signal,show,preview,quantitiesReady);
   next.previewAt=previewAt;next.outlineAt=outlineAt;
   next.cancelRead=()=>job.abort();
   if(job.signal.aborted||loadJob!==job){disposeModel(next.root);return}
   clearTimeout(expTimer);clearHover();
   cutter.cancel();labels.reset();resetTrail();nearPanel.close();app.install(next);model=next;byQuantity=false;selected=new Set();active=null;beforeFocus=null;showBox=false;
   inspect.reset();cost.reset();stock?.reset();station?.reset();cutlist.reset();press.reset();coating.reset();materials.reset();quality.reset();gapPanel?.close();overlapCheck.reset();clearOverlap();offers.reset();bom.reset();revision.reset();review.reset();tree.install(next);$('exploder').hidden=true;$('workspace').classList.remove('separated');
   $('explode').classList.remove('active');$('explMode').value=app.expMode='radial';
   $('walks').hidden=false;
   $('fileName').textContent=config.name;$('source').textContent=config.demo?'示例':config.format;document.title=config.name+' · 采衡 3D';
   selectTool('select');sync({geometry:false});showMode();app.resize();app.look('home',false);
   wire?.end(app,next);wire=null;
   app.paint(performance.now(),true);
   savePose();
   next.elapsed=((performance.now()-start)/1000).toFixed(2);
   updateReadStatus();
   next.settled?.then(quantitiesReady);
   if(config.file&&config.format==='STEP'&&!settings.cache&&Number(next.elapsed)>=4) $('cacheHint').hidden=false;else $('cacheHint').hidden=true;
   if(next.skipped)notify((next.hit?'本机快开 '+next.elapsed+' s · ':'')+'已打开 '+next.parts.length+' 件，跳过 '+next.skipped+' 个空网格');
   else if(config.scope)notify(scopeLabel(config.scope)+' · 仅计已载入项');
   else if(next.hit)notify('使用本机快开 · '+next.elapsed+' s');
   else if(config.file&&config.format==='GLB')notify('GLB 按 '+config.scale+' mm / 单位打开，点图纸名可更改');
 }catch(error){
   if(job.signal.aborted)return;
   job.abort();console.error(error);
   dialog('图纸未能打开','<p>'+esc(error.message||'请检查文件是否完整。')+'</p><p class="muted">'+(model?'原图仍在，可以继续查看。':'可以另选本机图纸。')+'</p><button class="primary" id="retryFile">重新选择</button>');$('retryFile').onclick=()=>{$('dialog').close();$('input').click()};
 }finally{wire?.end();clearInterval(timer);if(loadJob===job){$('switchBranch').onclick=null;$('busy').hidden=true;loadJob=null;
 }}
}
const demo=()=>load({url:'./assets/drive.step',name:'DM-86 驱动模组',format:'STEP',demo:true,scale:1});
$('cancel').onclick=()=>{loadJob?.abort();$('busy').hidden=true;notify('已取消打开')};
function browseBranch(direction){
 const c=model?.config,s=c?.scope;
 if(!s?.stepBranch||!c.wholeFile)return;
 const prior={schema:1,model:model.hash,branch:{version:1,picks:s.picks,source:s.source}};
 chooseBranch(c.wholeFile,prior,direction);
}
async function chooseBranch(file,prior=null,direction=''){
 if(!file||blocked())return;
 if(!/\.st(?:e)?p$/i.test(file.name))return notify('按需打开支持 .stp 或 .step 文件。');
 try{
   const {openBranch}=await import('./step-branch.js');
   if(!blocked())await openBranch({file,load,onWhole:f=>local(f,true),prior,low:settings.light,direction});
 }catch(e){notify('选读目录未能打开。'+e.message)}
}
$('brInput').onchange=e=>{const file=e.target.files[0];e.target.value='';chooseBranch(file)};
function local(file,whole=false){
 const glb=/\.glb$/i.test(file.name);
 if(!glb&&(file.size>640*1048576||!whole&&settings.firstCatalogue&&file.size>=128*1048576))return chooseBranch(file);
 load({file,name:file.name,format:glb?'GLB':'STEP',scale:glb?settings.scale:1});
}
function stepDispute(owner,e){
 if(!owner||owner!==model)return [];
 const affected=holdAffected(owner,e);
 if(affected.length){
   cost.refreshNative(true);materials.refreshNative();quality.refreshNative();
 }
 return affected;
}
function checkProperties(){
 const owner=model,selection=chosen();
 if(!canMeasureStep(owner,selection)){notify('请在本机完整读取的 STEP 中选 1 到 32 件。单件限 10,000 个面，合计 20,000 个面。');return}
 if(selection.some(p=>p.cad?.pending)){notify('原图还在进行积分，请等所选件算完再复核。');return}
 openProperties({model:owner,selection,getBasis:cost.physicalBasis,notify,onDispute:stepDispute,
   showAffected:p=>{if(owner===model){focus([p]);tree.reveal(active)}},
   retryOthers:items=>{if(owner===model){choose(items,'only',true);checkProperties()}},
   record:payload=>{
   const now=chosen();
   if(owner===model&&now.length===selection.length&&selection.every((p,i)=>p===now[i]))review.capture(null,null,payload);
   else notify('选区已变更，请重新核对。');
 }});
}
function runAction(k){
 if(blocked()||!model)return;
 if(k==='near')return openNearby();
 if(k==='clearMeasures'){selectTool('measure');inspect.clearMeasurements();return}
 if(k==='resetSection'){selectTool('section');inspect.resetCurrentSection();return}
 if(k==='review')return selectTool('history');
 if(k.startsWith('m.')){
   selectTool('measure');document.querySelector('#panel-measure [data-mode="'+k.slice(2)+'"]')?.click();return;
 }
 if(k==='money'){selectTool('cost');return}
 if(['station','die','injection','sheet','cnc','stock'].includes(k)){
   selectTool('cost');
   const control=$('cost').querySelector('[data-key="process"]');
   if(!control){notify('请先完成当前所选件的几何测算');return}
   if(k==='stock')return cost.drillStock();
   const process=k==='station'?'profile':k;
   if(control.value!==process){
     control.value=process;control.dispatchEvent(new Event('change',{bubbles:true}));review.mark();
   }
   if(['station','die','injection'].includes(k)){
     const next=$('cost').querySelector(k==='station'?'[data-calc="sample"]':'[data-action="press"]');
     if(next){next.scrollIntoView({block:'center',behavior:'instant'});next.focus({preventScroll:true})}
     notify(k==='station'?'请核对材料和挤压方向，再点截面图复核毛坯':'请核对材料和开模方向，再比较机台与穴数');
   }
   return;
 }
 if(['share','supplier','internal','light'].includes(k))return review.deliver(k);
 if(['section','through','review','note'].includes(k))return selectTool(k);
 if(k==='search'){if(tree.mode==='selected')tree.switch('hier');toggleDock('tree',true);$('search').focus();$('search').select();return}
 if(k==='branch')return $('brInput').click();
 if(k==='creo')return openCreo();
 if(k==='origin'&&model.config?.originRef)return openCreo([],model.config.originRef);
 if(k==='contactCheck')return openHang();
 if(k==='frame')return frameParts(chosen());
 if(k==='gap')return openClearance();
 if(k==='properties')return checkProperties();
 if(k==='coating')return coating.open();
 if(k==='repricing')return openPriceCheck();
 if(k==='overlap')return overlapCheck.open();
 if(k==='cuts')return cost.drillCuts();
 if(k==='draft')return openDraft();
 if(k==='save')return review.save();
 $(k)?.click();
}
$('findTool').querySelector('kbd').textContent=/mac|iphone|ipad/i.test(navigator.platform)?'⌘ K':'Ctrl K';
$('findTool').onclick=()=>{
 if(!blocked()&&model)openActions({count:selected.size,origin:!!model.config?.originRef,execute:runAction});
};
async function openPriceCheck(){
 const owner=model,selection=chosen();
 if(!owner||!selection.length||blocked())return;
 try{
   const {openRepricing}=await import('./repricing.js');
   if(blocked()||model!==owner||selected.size!==selection.length||chosen().some((p,i)=>p!==selection[i]))return;
   await openRepricing({model,selection,cost,notify});
 }catch(e){notify('调价核对未能打开，'+(e.message||'请检查前端依赖'))}
}
function blocked(){return !!beforeDraft||!!loadJob||!!document.querySelector('dialog[open]')||document.body.classList.contains('presentation')}
async function openCreo(files=[],originRef){
 const openMeshes=({name,result,sourceKey,scope,originRef})=>load({name:name+' · 转入 '+scope.included+'/'+scope.selected,
   result,sourceKey,scope,originRef,format:'Creo',scale:1});
 try{await openCreoDialog(files,{openFile:local,openMeshes,notify,originRef})}
 catch(e){dialog('Creo 读取失败','<p>'+esc(e.message)+'</p>')}
}
async function openFiles(files){
 if(blocked())return;
 if(!files.length)return;
 if(files.some(isCreo)){
   await openCreo(files);return
 }
 if(files.length===1&&/\.json$/i.test(files[0].name)){review.open(files[0]);return}
 if(files.length!==1||!(/\.(step|stp|glb)$/i).test(files[0].name)){
   dialog('选择要查看的图纸','<p>每次打开一份 .stp、.step 或自包含的 .glb。Creo .prt、.asm（含数字保存序号）可与同名 STEP 或 GLB 一起选择。</p>');return
 }
 local(files[0]);
}
$('input').onchange=e=>{const files=[...e.target.files];e.target.value='';openFiles(files)};
$('open').onclick=()=>$('input').click();
$('files').onclick=()=>menu($('files'),[
 '本机图纸',['open','打开图纸',()=>$('input').click()],['layers','STEP 按需打开',()=>$('brInput').click()],
 ['folder','打开 Creo 目录或原件',()=>openCreo()],
 ...(model?.config?.originRef?[['back','返回原件装配和边线',()=>openCreo([],model.config.originRef)]]:[]),
 ['folder','载入评审底稿',()=>$('sessionInput').click()],['list','BOM 用量核对',bom.open],
 ['ruler','定尺排料',()=>cost.drillCuts()],['check','图纸核对',()=>quality.open()],
 ['layers','实体重叠抽查',()=>overlapCheck.open()],['revision','改版核对',revision.open],
 ['info','图纸单位与快开设置',modelDetails],'教学示例',['cube','DM-86 驱动模组',demo]
]);
let drag=0;
window.addEventListener('dragenter',e=>{if(!blocked()&&e.dataTransfer.types.includes('Files')){drag++;$('drop').hidden=false}});
window.addEventListener('dragleave',()=>{if(--drag<=0){drag=0;$('drop').hidden=true}});
window.addEventListener('dragover',e=>e.preventDefault());
window.addEventListener('drop',e=>{e.preventDefault();drag=0;$('drop').hidden=true;if(e.dataTransfer.files.length)openFiles([...e.dataTransfer.files])});
$('help').onclick=()=>dialog('看图与讲图','<p>拖入 STEP / STP / GLB，或在“更多图纸”打开 Creo 目录。点图纸名可校准 GLB 单位、开启精细解析和快开。</p><table>'+
 '<tr><td>左键拖动</td><td>绕可见产品中心旋转。放大到局部时绕画面里的细节旋转。按 0 回到等轴视角。</td></tr>'+
 [['⌘ / Ctrl K','按功能名搜索，支持“孔距”“正交”“挂点”'],['/','搜名称、#编号或路径。回车原位放大，Shift + 回车追加选择'],['D / W','原位放大并淡化周边 / 框选放大'],['[　]','返回上一视图 / 前往下一视图'],['J','选一件找相邻件，选两件量原装配表面距离'],['双击装配行','进入本组，点返回上级逐层退出'],['单击 / 双击','追加或取消选择 / 单独放大一件'],['Shift 点树行','连续选择区间'],['Q / Alt 点模型','穿透选取，悬停逐层高亮，点击选择内件'],['F / G','放大选中或返回 / 透视周边'],['H / Shift H','隐藏所选 / 显示全部'],['M / S','智能测量 / 剖切，X、Y、Z 快速剖切'],['Tab / Enter','切换吸附目标 / 保留当前尺寸并另起一条'],['剖面微调','沿箭头拖动或滚轮移动。Shift 微调，双击箭头居中'],['E / N / P','爆炸 / 添加批注 / 演示'],['B / K','批量赋材与混材重量清单 / 图纸核对'],['R / V','多家比价与回本区间 / 改版核对'],['L / I','采购 BOM 核对 / 实体重叠抽查'],['空格 / 0 / O','适配可见零件 / 等轴视角 / 正交投影'],['Esc','取消当前操作或退出局部查看'],['右键 / 滚轮','右键单击打开菜单，拖动平移，滚轮以光标为中心缩放']].map(([a,b])=>'<tr><td>'+a+'</td><td>'+b+'</td></tr>').join('')+'</table>'+
 '<p><a href="./view-guide.html" target="_blank" rel="noopener">看图与配合检查 ↗</a>　<a href="./section-guide.html" target="_blank" rel="noopener">测量与截面 ↗</a>　<a href="./revision-guide.html#stock" target="_blank" rel="noopener">三图核料 ↗</a></p><p><a href="./guide.html" target="_blank" rel="noopener">使用指南 ↗</a>　<a href="./step-guide.html" target="_blank" rel="noopener">大图选读 ↗</a>　<a href="./creo-guide.html" target="_blank" rel="noopener">Creo 原件 ↗</a>　　 <a href="./procurement-guide.html" target="_blank">测算依据 ↗</a>　　 <a href="./平台与图纸说明.html" target="_blank">平台与 Creo ↗</a></p>');
window.addEventListener('keydown',e=>{
 if(loadJob||document.querySelector('dialog[open]')||e.isComposing||e.repeat)return;
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!blocked()){
   e.preventDefault();$('findTool').click();return
 }
 if(e.target.matches('input,select,textarea,[contenteditable]')&&e.key!=='Escape')return;
 const k=e.key.toLowerCase();
 if(beforeDraft){if(k==='escape')exitDraft();else if(k===' ')$('fit').click();else if(k==='0')$('home').click();return}
 if(presenting&&(e.metaKey||e.ctrlKey||!['escape','p',' ','0','e','o'].includes(k)||(k==='e'&&app.plane)))return;
 if((e.ctrlKey||e.metaKey)&&k==='o'){e.preventDefault();$('input').click();return}
 if(!presenting&&model&&tool==='measure'&&inspect.handleKey?.(e)){e.preventDefault();return}
 if(e.metaKey||e.ctrlKey||!model)return;
 if(e.target.matches('.node')&&k===' ')return;
 if(k==='escape'){
   if(cutter.cancel()||zoomWindow.cancel())return;
   if(rack.active()){rack.reset();return}
   if(nearPanel.subject()){nearPanel.close();return}
   if(!$('popup').hidden||!$('hitList').hidden){closeMenu();$('hitList').hidden=true;clearHover();return}
   if(document.body.classList.contains('presentation')){presentation();return}
   if(inspect.cancel())return;
   if(tool!=='select'){selectTool('select');return}
   if(app.isolate||!selected.size&&branches.length)exitFocus();else choose([],'only');return;
 }
 if(k==='j'){e.preventDefault();if(selected.size===1)openNearby();else openClearance();return}
 if(k==='i'){e.preventDefault();overlapCheck.open();return}
 if(['x','y','z'].includes(k)){selectTool('section');inspect.setAxis(k);return}
 if(k==='/'){e.preventDefault();runAction('search');return}
 if(k==='d'){e.preventDefault();frameParts(chosen());return}
 const command={'[':'viewPrev',']':'viewNext',w:'zoomRect',o:'ortho',m:'measure',b:'materialList',r:'offers',k:'qualityBtn',l:'bomBtn',v:'revision',s:'section',e:'explode',n:'reviewBtn',p:'present',t:'treeBtn',q:'through',h:e.shiftKey?'show':'hide',g:'ghost',f:'focus','0':'home',' ':'fit','?':'help'}[k];
 if(command){e.preventDefault();$(command).click()}
});
demo();

// Each entry owns only the displayed pose, never measurement or review data.
const trail=new ViewTrail(),historyButtons=()=>{
 $('viewPrev').disabled=!trail.back;$('viewNext').disabled=!trail.next;
};
let poseTimer,poseStamp='',trailMuted=false;
function resetTrail(){
 branches=[];clearTimeout(poseTimer);poseStamp='';trail.reset();historyButtons();zoomWindow.stop();
}
function frameParts(items){
 if(!items.length)return notify('请先选中一个或多个零件');
 if(app.isolate)exitFocus();
 if(app.plane)inspect.clearSection();
 if(app.explode||app.expTween)explode(0);
 if(innerWidth<=760)toggleDock('tree',false);
 expandScope(items);
 choose(items,'only',true);app.ghost=true;sync();app.fit(items);
}
function savePose(){
 clearTimeout(poseTimer);poseTimer=0;
 if(!model||presenting||beforeDraft||overlapPin||trailMuted||app.tween||app.expTween||app.dragging)return;
 const v=getView();
 v.section={id:v.section.definitions[v.section.current]?.id,enabled:v.section.enabled};
 v.fitted=app.fitted;v.branchKeys=branches.map(x=>x.node.key);trail.record(v,branches);historyButtons();
}
function trailPaint(){
 if(!model||presenting||beforeDraft||overlapPin||app.dragging||app.tween||app.expTween||trailMuted)return;
 const stamp=[...app.camera.position.toArray(),...app.camera.quaternion.toArray(),app.camera.isOrthographicCamera?app.camera.halfHeight():0,
   app.expMode,app.explode,app.isolate,app.ghost,app.viewMode,app.palette,!!app.plane,showBox].join('/');
 if(stamp===poseStamp)return;
 poseStamp=stamp;clearTimeout(poseTimer);poseTimer=setTimeout(savePose,160);
}
function travel(step){
 if(!model||beforeDraft||presenting||overlapPin||app.dragging)return;
 if(poseTimer)savePose();
 cutter.finish();const v=trail.step(step);if(!v)return;
 branches=trail.context||[];const section=inspect.planeState();
 const at=section.definitions.findIndex(x=>x.id===v.section.id);
 section.enabled=!!v.section.enabled&&at>=0;
 if(at>=0)section.current=at;
 clearTimeout(poseTimer);poseTimer=0;trailMuted=true;
 try{
  clearHover();zoomWindow.stop();
  app.expTween=app.tween=null;
  restoreView({...v,section});app.fitted=v.fitted;
  app.paint(performance.now(),true);
 }finally{trailMuted=false;historyButtons()}
}
$('viewPrev').onclick=()=>travel(-1);$('viewNext').onclick=()=>travel(1);

const reading=readPanel($('readInfo'),{
 highlight(p){
  if(presenting||beforeDraft)return;
  app.hover(p);tree.mark(p);app.previewLayer(p&&p.mesh.visible?p:null);
 },
 act(key,items){
  if(!model||blocked())return;
  switch(key){
   case 'branch':enterBranch(items);return;
   case 'stepPrevious':browseBranch('previous');return;
   case 'stepNext':browseBranch('next');return;
   case 'stepChange':browseBranch('');return;
   case 'up':leaveBranch();return;
   case 'localAll':if(currentBranch())choose(currentBranch().items,'only',true);return;
   case 'isolate':focus(items);return;
   case 'toggle':toggleFocus();return;
   case 'here':frameParts(items);return;
   case 'reveal':visibility(items,true);return;
   case 'clear':choose([],'only');return;
   case 'tree':toggleDock('tree',true);tree.switch('hier');tree.reveal(items[0]);return;
   case 'selected':toggleDock('tree',true);tree.switch('selected');return;
   case 'original':openAssemblyList();return;
   case 'file':modelDetails();return;
   case 'box':showBox=!showBox;selectSummary();return;
   case 'refresh':updateRead();return;
   case 'mark':openHang();return;
  }
  if(/^cut[012]$/.test(key)){
   const k='xyz'[+key[3]];
   selectTool('section');inspect.setAxis(k);
   if(items?.length){
    const state=inspect.planeState();state.definitions[state.current].anchor=bounds(items).getCenter(new THREE.Vector3()).toArray();
    inspect.restorePlane(state);
   }
   return;
  }
  runAction(key);
 }
});
function updateRead(){
 if(panel!=='view'||!model||model!==tree.model)return;
 const list=chosen();
 reading.update({model,list,range:rangeParts(),active,app,branch:currentBranch(),boxOn:showBox,exact:!!list.length&&canMeasureStep(model,list)});
 updatePhysical();
}
function updatePhysical(){
 if(model&&panel==='view'&&selected.size)reading.physical(cost.readGeometry(),chosen());
}

function openHang(){
 const part=chosen()[0];
 if(selected.size!==1||!part?.mesh.visible)return notify('请选中一个可见零件');
 if(app.explode||app.expTween||app.plane)return notify('请先收拢爆炸视图并关闭剖切，按原位核对遮挡。');
 selectTool('view');
 rack.initialize(part);
 $('panels').scrollTop=0;
}

function enterBranch(node){
 if(!node?.items?.length||!model||node.items[0]?.node==null)return;
 if(node===currentBranch()){if(app.isolate)exitFocus();else choose([],'only');return}
 if(node.items.length===parts().length){
  if(app.isolate)exitFocus();
  if(branches.length)leaveBranch(true);
  else{choose([],'only');visibility(parts(),true)}
  return;
 }
 clearHover();
 if(app.isolate)exitFocus();
 const scope=new Set(node.items);
 if(branches.some(x=>x.node===node)){
  while(currentBranch()!==node)leaveBranch();
  return;
 }
 if(branches.length&&node.items.some(p=>!branches.at(-1).scope.has(p)))leaveBranch(true);
 const restore=getView();
 branches=[...branches.slice(-15),{node,scope,restore}];
 choose([],'only',false,true);app.isolate=false;app.ghost=false;
 for(const p of parts())p.visible=scope.has(p);
 if(app.plane)inspect.clearSection();
 if(app.explode||app.expTween)explode(0);
 showBox=false;
 tree.switch('hier');tree.reveal(node.items[0]);
 for(const child of node.children||[])if(!child.part)tree.open.delete(child.key);
 tree.open.add(node.key);tree.rebuild();
 const at=tree.rows.indexOf(node);if(at>=0)tree.list.scrollTop=Math.max(0,at*31-32);
 if(innerWidth<=760)toggleDock('tree',false);
 sync({selection:true});app.fit(node.items);selectTool('select');
}
function leaveBranch(all=false){
 if(!branches.length)return;
 if(app.isolate)exitFocus();
 const prior=(all?branches[0]:branches.at(-1)).restore;
 branches=all?[]:branches.slice(0,-1);
 const sections=inspect.planeState(),prev=prior.section;
 const i=sections.definitions.findIndex(d=>d.id===prev.definitions[prev.current]?.id);
 if(i>=0)sections.current=i;
 sections.enabled=i>=0&&prev.enabled;
 restoreView({...prior,section:sections});
 if(!branches.length)tree.list.scrollTop=0;
 selectTool('select');
}

function openAssemblyList(){
 showAssembly(model,frameParts,items=>{expandScope(items);focus(items)});
}

// Keep these checks tied to the active selection, including a partial import.
$('walks').onclick=()=>{
 if(!model||blocked())return;
 const n=selected.size;
 menu($('walks').offsetWidth?$('walks'):$('compactActions'),[
  '当前装配',
  ['list','装配清单与定位',openAssemblyList],
  ['check','图纸核对',()=>quality.open(),'K'],
  ['layers','实体重叠抽查',()=>overlapCheck.open(),'I'],
  ...(n===1?[['zoomRect','查找相邻件',()=>openNearby(),'J']]:[]),
  ...(n===2?[['ruler','两件最短距离',()=>openClearance(),'J']]:[]),
  ['section','剖切查看',()=>selectTool('section'),'S'],
  ['revision','改版核对与三图核料',revision.open,'V']
 ]);
};
