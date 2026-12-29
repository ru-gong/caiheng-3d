import {packageGeometry} from './material-list.js';
import {readStep} from './model-import.js';
import {verifyStep} from './extrusion-compare.js';
import {renderStockPrint,previewStockPrint} from './stock-print.js';
import {stockScene} from './stock-scene.js';
import {sheetView,sliceAll,n} from './stock-sheet.js';
import {toLocal,toWorld,directions,columnMaterial,nearbyColumn,columnPlane} from './stock-probe.js';
import {locationStory,evidenceLevel,historyCheck,marginBound,riskInputs} from './stock-proof.js';
import {dim,vec,axisName,partName,text,markLabel,areaText,changeSummary,changeTable,deltaName,massProof,massTitle,
 boundTable,boundSummary,probeTable,sliceAnnotation,stockRecord} from './stock-evidence.js';

const status={good:'达到',bad:'缺料',warn:'不足',neutral:'待核'};
const layer=(key,title,color)=>`<label style="--sw:${color}"><input type="checkbox" data-layer="${key}" checked>${title}</label>`;
const tab=(id,name)=>`<button data-sm="${id}">${name}</button>`;
const num=(id,title,x,min=0,max=100,group='in')=>`<label>${title}<input type="number" min="${min}" max="${max}" step="any" value="${x}" data-${group}="${id}"></label>`;
const evidence=(id,name,placeholder)=>`<label class="sm-proof">${name}<input type="text" maxlength="160" data-ref="${id}" placeholder="${placeholder}"></label>`;
const axes=['X','Y','Z'];
function html(){
 return `<div class="sm-visual">
  <div class="sm-toolbar"><div class="sm-tabs">${tab('solid','三图叠合')}${tab('plan','全长投影')}${tab('slice','联动剖切')}</div>
   <div class="sm-layers">${layer('old','旧版','#d47828')}${layer('now','新版','#1977b0')}${layer('blank','毛坯','#8862cc')}</div>${tab('reset','复位')}</div>
  <div class="sm-main">
   <div data-sm="scene"></div><div data-sm="sheet" hidden></div>
   <div data-sm="loading" role="status">计算全长投影与两端余量…</div>
  </div>
  <div data-sm="cut" hidden><label><b data-sm="axis"></b><input aria-label="剖面位置" type="range" step="0.001" data-sm="slider"></label>
   <input type="number" aria-label="切面坐标" step="any" data-sm="position">mm ${tab('home-cut','推荐截面')}</div>
  <div data-sm="probe" hidden>
   <div class="sm-locator"><strong data-sm="probe-title"></strong>
    <label><b data-sm="u-name"></b><input type="number" step="any" data-uv="0"></label>
    <label><b data-sm="v-name"></b><input type="number" step="any" data-uv="1"></label>
    ${tab('read','取值')}${tab('focus','三维定位')}${tab('cross','剖切此处')}${tab('close-probe','收起')}
   </div>
   <div data-sm="ranges" aria-live="polite"></div>
  </div>
  <div class="sm-footer">
   <div><div data-sm="note"></div><div data-sm="hint"></div></div>
   <div>${tab('peak','查三维选点')}${tab('check-point','沿轴查材料')}</div>
  </div>
 </div>
 <aside class="sm-pane">
  <div class="sm-scroll">
   <div class="sm-source"><div><strong data-sm="kind">旧版反推试坯</strong><small data-sm="filename">尚未导入原毛坯</small></div>
    <input hidden type="file" accept=".stp,.step" data-sm="file"><button data-sm="open" class="primary">导入原坯 STEP</button></div>
   <div data-sm="message" role="status" hidden></div>
   <div data-sm="out">
    <div data-sm="verdict" aria-live="polite"></div>
    <details data-sm="delta"><summary data-sm="delta-title"></summary><div data-sm="zones"></div></details>
    <details data-sm="mass">
     <summary data-sm="mass-title">核对旧版毛坯估重</summary>
     <div data-sm="mass-note"></div>
     <div class="sm-grid">${num('mass','旧估 g','',.0001,1e9,'history')}${num('density','密度 g/cm³','',.0001,100,'history')}</div>
     <label class="sm-proof">旧估来源<input data-history="source" maxlength="160" placeholder="图号、日期、称重口径"></label>
     <p>请填旧版单件毛坯估重与材料密度。${tab('clear-mass','清空')}</p>
    </details>
    <div class="sm-sub"><strong>单边余量 · mm</strong><div class="sm-tabs">${tab('old','核旧版')}${tab('now','核新版')}</div></div>
    <div data-sm="rows"></div><div data-sm="coords" hidden></div>
   </div>
   <div class="sm-controls">
    <details data-sm="params"><summary>要求余量 <span data-sm="requirements">试设 · 可修改</span></summary>
     <div class="sm-grid">${num('outer','外形',.2)}${num('inner','内腔',.2)}${num('a','首端',1)}${num('b','尾端',1)}</div>
     ${evidence('requirement','工艺依据','图号、版本或工艺条款')}
     <p>未填工艺依据时按试设值核对。修改要求后须重新核料。</p>
    </details>
    <details data-sm="material"><summary>毛坯尺寸与定位 <span data-sm="brief"></span></summary>
     <div class="sm-choices"><label>挤压轴<select data-in="key"><option>X</option><option selected>Y</option><option>Z</option></select></label>
     <label>毛坯<select data-in="source"><option value="trial">旧版反推</option><option value="file" disabled>导入图纸</option></select></label></div>
     <div data-sm="trial">
      <div class="sm-tabs">${tab('min','投影下限')}${tab('allow','按要求预留')}</div>
      <p>沿旧版全长投影生成等截面试坯。下列尺寸只增加试坯材料，不改变上方要求。</p>
      <div class="sm-grid">${num('skin','外扩',0)}${num('core','内收',0)}${num('front','首加长',0)}${num('back','尾加长',0)}</div>
      <label><input data-in="fill" type="checkbox">贯孔全部补实，改为后钻</label>
     </div>
     <div data-sm="actual" hidden>
      ${evidence('drawing','来图依据','供方、图号与版次')}
      <button data-sm="auto" class="outlined">自动试排原坯方向</button>
      <label>原坯挤压方向<select data-in="axisStock"><option value="same">同成品</option>${[...axes,'-X','-Y','-Z'].map(x=>'<option>'+x+'</option>').join('')}</select></label>
      <label>初始定位<select data-in="datum"><option value="center">旧件与毛坯外框居中</option><option value="world">图纸同坐标原位</option></select></label>
      <p>居中只作初筛。请按实际装夹复核角度和偏移，长料须另核下料定尺。</p>
     </div>
     <p data-sm="basis"></p>
     <div class="sm-grid">${['u','v','w','turn'].map((id,i)=>num(id,['U 偏移','V 偏移','轴向移','转角 °'][i],0,-10000,10000)).join('')}</div>
     <button data-sm="zero" class="sm-text">清零定位偏移</button>
     ${evidence('datum','装夹基准','基准面、定位孔或工装图号')}
    </details>
    <details data-sm="risk"><summary>公差与弯扭 <span data-sm="risk-title"></span></summary>
     <p>取最不利单侧偏差上限。轮廓内退取外缘内缩、腔孔外扩两者中较大值。除角度外单位为 mm，0 表示未计。</p>
     <div class="sm-grid">${riskInputs.map(([k,t])=>num(k,t,0,0,k==='twist'?180:10000,'risk')).join('')}</div>
     ${evidence('tolerance','偏差依据','图纸、实测或工艺能力')}
     <p>扭拧取该段相对定位截面的最大偏角，弯曲取最大横向位移。${tab('zero-risk','清零')}</p>
     <div data-sm="bounds" aria-live="polite"></div>
    </details>
   </div>
   <details data-sm="both"><summary>两版数据与核对依据 <span data-sm="proof-title"></span></summary>
    <div data-sm="compare"></div><div data-sm="proof"></div>
   </details>
   <div class="sm-detail"><a href="./revision-guide.html#stock" target="_blank" rel="noopener">核料方法与边界 ↗</a></div>
  </div>
  <div class="sm-run"><button data-sm="toggle" class="outlined">调整毛坯</button>${tab('copy','复制核对')}<button data-sm="print" disabled>核对图</button><button data-sm="run" class="primary">重新核料</button></div>
 </aside>`;
}
const row=m=>`<button data-mark="${m.id}" data-tone="${m.tone}"><b>${m.name}</b><span>${n(m.req)}</span><span>${m.filled?'实料':dim(m.d)}</span><strong>${m.filled?'核后加工':m.tone==='bad'?'缺料 '+dim(-m.d):m.tone==='warn'?'差 '+dim(m.req-m.d):'达到'}</strong></button>`;
const paragraphs=(el,lines)=>el.replaceChildren(...lines.map(line=>{const p=document.createElement('p');p.textContent=line;return p}));
const attrs=(host,key)=>Object.fromEntries([...host.querySelectorAll('[data-'+key+']')].map(el=>[el.dataset[key],el]));
const clean=x=>x.value.replace(/[\r\n\t]/g,' ').trim();
const validPoint=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
async function fileHash(buffer){
 try{
  const digest=await crypto.subtle.digest('SHA-256',buffer);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
 }catch{return ''}
}
export function createStockMatch(host,{drawing,mode,alignment,activePeak,sources}){
 host.innerHTML=html();
 const $=k=>host.querySelector('[data-sm="'+k+'"]'),field=k=>host.querySelector('[data-in="'+k+'"]');
 const refs=attrs(host,'ref'),history=attrs(host,'history'),risk=attrs(host,'risk'),uv=attrs(host,'uv');
 const pane=host.querySelector('.sm-scroll');
 const ctrl=new AbortController(),events={signal:ctrl.signal},sheet=sheetView($('sheet'),inspectMark,reset,probePoint);
 const worker=new Worker(new URL('./stock-fit-worker.js',import.meta.url),{type:'module'});
 let scene=null,data=null,geometry={},geoKey=null,opt=null,lastKey=null,side='now',view='solid',pickId=null,requested=false;
 let seq=0,cutSeq=0,cutTimer,dirty=true,fileName='',fingerprint='',reading=null,loadId=0,dead=false;
 let q=null,cut=null,region=null,peakKey='',pendingFile=null,historyAxis='',bound=null,proof=null,mass=null,probeDirty=false;
 const pressed=(k,b)=>$(k).setAttribute('aria-pressed',String(!!b));
 const visibles=()=>Object.fromEntries([...host.querySelectorAll('input[data-layer]')].map(x=>[x.dataset.layer,x.checked]));
 const record=()=>Object.fromEntries(Object.entries(refs).map(([k,el])=>[k,clean(el)]));
 const notice=(s='',bad=false)=>{const m=$('message');m.hidden=!s;m.textContent=s;m.classList.toggle('error',bad)};
 const number=k=>field(k).valueAsNumber;
 const summary=()=>['outer','inner','a','b'].map(k=>field(k).value||'—').join(' / ');
 let printing=false;
 function syncPrint(){
  const b=$('print'),noLayer=!Object.values(visibles()).some(Boolean);
  b.disabled=printing||$('copy').disabled||noLayer||!data||dirty;
  b.title=printing?'正在保存视图':noLayer?'请至少显示一层图形':b.disabled?$('copy').title:
   '预览、复制或保存标注与参数为 PNG · 无文件名与历史估重，仅供内部核对';
 }
 function syncCopy(){
  const waiting=view==='slice'&&!cut;
  $('copy').disabled=dirty||!bound||probeDirty||waiting;
  $('copy').title=dirty?'请先重新核料':!bound?'请检查偏差输入':probeDirty?'请先更新取点坐标':
   waiting?'请等待有效剖面，或切回三图叠合':'复制两版核对结果与依据';
  syncPrint();
 }
 function barrier(s=''){
  $('loading').textContent=s;$('loading').hidden=!s;
  $('out').hidden=$('both').hidden=!!s;
  $('risk').hidden=!!s;$('copy').disabled=!!s;syncPrint();
  if(s){
   $('probe').hidden=$('cut').hidden=$('peak').hidden=$('check-point').hidden=true;
   $('note').textContent=$('hint').textContent='';
   $('brief').textContent='';$('requirements').textContent=summary();
  }
 }
 function layout(){
  const trial=field('source').value==='trial';
  $('trial').hidden=!trial;$('actual').hidden=trial;
  $('kind').textContent=trial?'旧版反推试坯':'导入原坯 · 依据待核';
  $('filename').textContent=trial?'未使用供方原坯图':fileName;
  $('filename').title=$('filename').textContent;
  $('open').textContent=fileName?'更换原坯 STEP':'导入原坯 STEP';
  field('core').disabled=field('fill').checked;
 }
 function invalidate(){
  seq++;cutSeq++;dirty=true;layout();notice();
  barrier('参数已修改，点「重新核料」更新结果。');
 }
 function fail(msg){
  dirty=true;barrier('请检查右侧参数或重新选择毛坯。');notice(msg,true);
  $('material').open=true;$('run').disabled=false;pane.scrollTop=0;
 }
 function compute(file=null,auto=false){
  if(reading||dead)return;
  if(file)pendingFile=file;
  const num={};
  for(const el of host.querySelectorAll('[data-in][type=number]')){
   if(el.disabled||el.closest('[hidden]'))continue;
   if(!el.value||!el.checkValidity()){
    invalidate();el.closest('details').open=true;el.reportValidity();notice('请填写有效的余量、尺寸与偏移。',true);return;
   }
  }
  for(const k of ['skin','core','front','back','turn','u','v','w'])num[k]=number(k)||0;
  const key=field('key').value;
  opt={...num,req:{outer:number('outer'),inner:number('inner'),a:number('a'),b:number('b')},source:field('source').value,
   fill:field('fill').checked,datum:field('datum').value,axisStock:field('axisStock').value};
  const transfers=[],input={},seen=new Map();
  if(!requested)for(const {p,side,m,info} of drawing.parts){
   input[side]={...packageGeometry(p,transfers,seen),m:m.toArray(),changed:info.face.slice()};
   transfers.push(input[side].changed.buffer);
  }
  dirty=true;cutSeq++;notice();barrier('正在核对两版全长投影、孔腔与端面…');
  const imported=opt.source==='file'?pendingFile:null;
  worker.postMessage({id:++seq,key,opt,file:imported,auto:auto||!!imported,input:requested?null:input,geometry:geoKey!==key},transfers);
  if(imported)pendingFile=null;
  requested=true;lastKey=key;
 }
 worker.onerror=e=>{e.preventDefault();fail('本地核料模块中断，请重新打开对比。')};
 worker.onmessage=({data:response})=>{
  if(dead||response.id!==seq)return;
  if(response.error)return fail(response.error);
  const continueView=geoKey===lastKey;
  const prev=continueView?$('position').valueAsNumber:null;
  const point=continueView&&!probeDirty?q:null;
  data=response.result;
  if(data.pose){
   const {axisStock,turn}=data.pose;
   zero();field('turn').value=turn;field('axisStock').value=axisStock;field('datum').value='center';
   Object.assign(opt,{axisStock,turn,datum:'center',u:0,v:0,w:0});
  }
  for(const s of ['old','now'])if(data[s].mesh)geometry[s]=data[s].mesh;else data[s].mesh=geometry[s];
  geoKey=lastKey;dirty=false;barrier();layout();
  const extremes=(id,fn)=>fn(...[data.old,data.now].map(p=>p.marks.find(m=>m.id===id).p[2]+data.origin[2]));
  const low=extremes('lo',Math.min),high=extremes('hi',Math.max);
  $('axis').textContent=lastKey+' =';
  $('slider').min=n(low+.001,5);$('slider').max=n(high-.001,5);
  const start=(low+high)/2;
  $('home-cut').dataset.z=n(start,4);
  position(prev!=null&&prev>low&&prev<high?prev:start);
  const [a,b,c]=data.axes.map(axisName);
  $('basis').textContent='U 对应 '+a+'，V 对应 '+b+'，沿 '+c+' 挤压。绕轴正转从 U 向 V。';
  $('brief').textContent=lastKey+' 轴 · 长 '+n(data.blank.hi-data.blank.lo)+' mm';
  if(data.pose)notice('自动居中 · 来图 '+opt.axisStock+' 轴 · '+opt.turn+'°'+(data.pose.ties>1?' · 有 '+data.pose.ties+' 个等效方向':'')+'。请按装夹基准复核。');
  else if(opt.source==='file')notice(opt.datum==='world'?'按图纸原位和输入偏移核对，请确认共同基准。':'按旧件与毛坯外框居中，请复核方向及装夹位置。');
  q=cut=region=null;probeDirty=false;
  if(point)q={...columnMaterial(data,point.uv),station:point.station,nearFrom:point.nearFrom};
  showSide(side,false);
  refreshPeak();
 };
 async function openFile(f){
  if(!f||dead)return;
  reading?.abort();const id=++loadId;reading=new AbortController();
  const signal=reading.signal;
  invalidate();barrier('正在读取本机毛坯图…');
  try{
   if(!/\.ste?p$/i.test(f.name)||f.size>24*1024*1024)throw Error('请导入 24 MB 以内的单实体等截面 STEP / STP。');
   const buf=await f.arrayBuffer();signal.throwIfAborted();verifyStep(buf);
   const digest=await fileHash(buf);signal.throwIfAborted();
   const r=await readStep(buf,{detail:true,signal,timeoutMs:60000,onProgress:t=>{if(!signal.aborted)barrier('正在读取原坯 · '+t)}});
   if(dead||id!==loadId)return;
   if(r.meshes?.length!==1||r.skipped)throw Error('毛坯须为一根完整等截面直料。');
   const {positions,indices,cad}=r.meshes[0];
   field('source').options[1].disabled=false;field('source').value='file';fileName=f.name;fingerprint=digest;
   field('datum').value='center';field('axisStock').value='same';zero();refs.drawing.value='';resetRisk();
   layout();reading=null;$('material').open=true;
   compute({root:r.root,originalCount:r.originalCount,skipped:r.skipped,meshes:[{positions,indices,cad}]},true);
  }catch(e){if(!dead&&loadId===id){
   reading=null;fail('未载入 '+f.name+'。'+e.message+(fileName&&field('source').value==='file'?' 当前选择仍为 '+fileName+'。':''));
  }}
 }
 function marks(){
  const part=data[side],all=[...part.marks,...part.regions];
  if(part.regions.length&&part.regions[0].d<Math.min(...part.marks.map(m=>m.d))-.0001)all.unshift(...all.splice(part.marks.length,1));
  return all.map(m=>({...m,label:markLabel(m)}));
 }
 function showMass(){
  const info={mass:history.mass.valueAsNumber,density:history.density.valueAsNumber,axis:historyAxis,source:clean(history.source)};
  mass=history.mass.checkValidity()&&history.density.checkValidity()?historyCheck(data,info,lastKey):null;
  const mismatch=historyAxis&&historyAxis!==lastKey;
  const pending=!!(history.mass.value||history.density.value);
  $('mass-title').textContent=massTitle(mass,lastKey);
  $('mass').classList.toggle('sm-clash',mass?.difference>.00001);
  paragraphs($('mass-note'),mass?massProof(data,mass,proof.trial):pending?[mismatch?
   '旧估仅与 '+historyAxis+' 向下限对照。当前为 '+lastKey+' 向，请切回或另填参考值。':'请同时填写正数估重与密度，信息不全时不作判断。']:[]);
 }
 function updateBound(){
  const values=Object.fromEntries(Object.entries(risk).map(([k,el])=>[k,el.valueAsNumber]));
  try{
   const old=marginBound(data,'old',values),now=marginBound(data,'now',values);
   bound={old,now,...(side==='old'?old:now)};
   $('bounds').innerHTML=boundTable(data,bound);
   $('risk-title').textContent=bound.active?partName(side)+' · '+boundSummary(bound):'未计偏差 · 试算下界';
  }catch(e){
   bound=null;$('risk-title').textContent='请检查输入';$('bounds').textContent=e.message;
  }
 }
 function updateReadout(){
  if(dirty||!data)return;
  const p=data[side],ref=record(),trial=opt.source==='trial';
  proof=evidenceLevel({source:opt.source,record:ref,mode,alignment});
  if(!trial)$('kind').textContent=proof.level;
  $('proof-title').textContent=proof.missing.length?'有 '+proof.missing.length+' 项待核':'已录入 · 待实测';
  $('requirements').textContent=(ref.requirement?'已录依据':'试设')+' · '+summary();
  $('col-req').textContent=ref.requirement?'要求':'试设';
  showMass();updateBound();
  syncCopy();
  const worst=Math.min(...p.marks.map(m=>m.d),...p.regions.map(m=>m.d));
  const extra=[proof.weak?'两版套合方向待核':'',bound?.active?'偏差试算 · '+boundSummary(bound):''].filter(Boolean).join(' · ');
  const risk=bound?.active&&bound.rows.some(m=>m.tone!=='clear');
  $('verdict').dataset.tone=p.status==='good'&&(proof.weak||risk)?'warn':p.status;
  $('verdict').innerHTML=`<strong>${proof.scope} · ${text[p.status]}</strong>
    <p>${locationStory(data)}</p>
    ${worst<0?'<p>最大采样缺料约 '+dim(-worst)+' mm</p>':''}
    ${extra?'<p>'+extra+'</p>':''}`;
  $('delta-title').innerHTML=partName(side)+'截面缺料 '+areaText(p.deficit)+' mm²<span>'+changeSummary(data)+' ›</span>';
  const pose=mode==='world'?'新旧成品保留图纸原位。':
   '旧版套合至新版，旋转 '+n(alignment.angle)+'°，平移 '+vec(alignment.matrix.slice(12,15))+' mm。'+(proof.weak?'套合方向存疑，请先核安装基准。':'');
  const lines=[pose+'对齐方式可在「三维差异」中修改。'];
  if(sources?.some(s=>s.range||s.skipped))lines.push('有局部读取或跳过的内容，结论只适用于当前两件。');
  if(trial)lines.push('依据旧件全长投影建立试坯。试算结果无法确认实际原坯是否可沿用。');
  else lines.push('已核对等截面，来图截面与体积折算的最大相对偏差 '+n(data.blank.drift*100,5)+'%。图号、版次和装夹依据须人工核实。');
  if(proof.missing.length)lines.push('待核 '+proof.missing.join('、')+'。');
  if(ref.drawing&&!trial)lines.push('来图依据 '+ref.drawing);
  for(const [k,t] of [['datum','装夹基准'],['requirement','余量依据'],['tolerance','偏差依据']])if(ref[k])lines.push(t+' '+ref[k]);
  lines.push('网格用于几何筛查。等截面覆盖不能确认装夹可行或工序变化，须另核供方实测与加工要求。');
  paragraphs($('proof'),lines);
 }
 function showSide(k,keep=true){
  side=k;region=pickId=null;$('coords').hidden=true;
  for(const name of ['old','now'])pressed(name,side===name);
  const a=data[k],blank=data.blank,trial=opt.source==='trial';
  if(trial)$('brief').textContent=lastKey+' 轴 · 外 '+n(opt.skin)+' / 内 '+(opt.fill?'补实':n(opt.core))+' · 长 '+n(blank.hi-blank.lo);
  $('rows').innerHTML='<div><span>位置</span><span data-sm="col-req"></span><span>测得</span><span>核对结果</span></div>'+
   a.marks.map(row).join('')+(a.count?`<details><summary>截面缺料 · ${a.count} 处${a.count>40?'，列出前 40 处':''}</summary>${a.regions.map(row).join('')}</details>`:'');
  $('zones').innerHTML=changeTable(data);
  const compare=(name,key,unit=1)=>{
   const x=data.old[key]/unit,y=data.now[key]/unit,diff=y-x;
   return [name,n(x),n(y),diff===0?'0':Math.abs(diff)<.0005?'≈0':(diff>0?'+':'')+n(diff)];
  };
  const body=[['核对项','旧版','新版','新减旧'],compare('投影 mm²','section'),compare('长度 mm','length'),
   compare('净体积 cm³','volume',1000),compare('投影通腔数','pockets'),
   ['覆盖与余量',status[data.old.status],status[data.now.status],'—']];
  $('compare').innerHTML='<table>'+body.map(r=>'<tr>'+r.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</table>'+
   '<p>毛坯截面积 '+n(blank.section)+' mm²，长度 '+n(blank.hi-blank.lo)+' mm，投影通腔 '+blank.pockets+' 个。'+(trial&&opt.fill?'投影通腔全部补实。':'')+'</p>';
  updateReadout();
  const pose=keep?scene?.snapshot():null;
  scene?.dispose();scene=null;
  try{
   scene=stockScene($('scene'),{old:geometry.old,now:geometry.now,blank,marks:marks(),onPick:inspectMark,footprint:a,
    side,onReset:reset,onProbe:probePoint,pose});
   scene.layers(visibles());
  }catch(e){notice('三维显示失败，已切到投影。'+e.message,true);view='plan'}
  switchView(view,keep);pane.scrollTop=0;
 }
 function restoreLayers(keys){
  for(const check of host.querySelectorAll('[data-layer]'))if(keys.includes(check.dataset.layer))check.checked=true;
  scene?.layers(visibles());sheet.layers(visibles());
 }
 function inspectMark(id){
  if(!data||dirty)return;
  const mark=marks().find(x=>x.id===id);
  if(!mark)return;
  clearFocus();
  restoreLayers([side,'blank']);
  if(view==='slice'||view==='plan'&&['lo','hi'].includes(id))switchView(scene?'solid':'plan');
  pickId=id;
  for(const b of host.querySelectorAll('.sm-pane [data-mark]'))b.setAttribute('aria-pressed',String(b.dataset.mark===id));
  $('coords').hidden=false;
  $('coords').textContent=mark.label+' · 成品位置 XYZ（mm） '+vec(toWorld(data,mark.p))+
   (mark.filled?'。无毛坯孔壁可测，请核后加工。':'，对应'+(mark.edge||'料边')+' '+vec(toWorld(data,mark.q))+'。');
  if(view==='solid')scene?.select(id,true);else sheet.select(mark);
  footer();
  if($('coords').getBoundingClientRect().bottom>pane.getBoundingClientRect().bottom)$('coords').scrollIntoView({block:'nearest'});
 }
 function inspectArea(type,period){
  const dst=period==='gone'?'old':period==='added'?'now':side;
  if(side!==dst)showSide(dst);
  clearFocus();restoreLayers([side,'blank']);
  region={...data.delta[type][period],title:deltaName(type,period),type,period};
  switchView('plan');
  for(const b of $('zones').querySelectorAll('[data-zone]'))b.setAttribute('aria-pressed',String(b.dataset.zone===type&&b.dataset.period===period));
 }
 function clearFocus(){
  q=region=pickId=null;probeDirty=false;
  for(const b of host.querySelectorAll('.sm-pane [data-mark],[data-zone]'))b.removeAttribute('aria-pressed');
  $('coords').hidden=$('probe').hidden=true;syncCopy();
  sheet.probe(null);sheet.highlight(null);scene?.probe(null);scene?.select(null);
 }
 function reset(){
  if(dirty)return;
  clearFocus();scene?.reset();sheet.reset();
  if(view==='slice')drawSlice(false);else footer();
 }
 function position(z){
  $('position').value=n(z,5);$('slider').value=z;
  $('slice').textContent='联动剖切 · '+lastKey+'='+n(z);
 }
 function footer(){
  if(dirty)return;
  const isCut=view==='slice';
  $('peak').hidden=!validPoint(activePeak?.());
  $('check-point').hidden=!!q;
  $('check-point').textContent=region?.type==='missing'&&region.at?'查缺料区样点':
   '沿 '+lastKey+' 查材料';
  if(isCut){
   if(!cut)return;
   const delta=cut.newArea-cut.oldArea;
   $('note').textContent='截面积 '+n(cut.oldArea)+' → '+n(cut.newArea)+' mm² · '+(delta>=0?'净增 ':'净减 ')+dim(Math.abs(delta))+' mm² · '+partName(side)+'缺料 '+areaText(side==='old'?cut.priorLack:cut.lack)+' mm²';
   const span=sliceAnnotation(data,cut);
   $('hint').textContent='蓝色新增 '+n(cut.moreArea)+' / 橙色移除 '+n(cut.lessArea)+' mm²'+(span?' · '+span:' · 点剖面查沿轴区间');
  }else if(region){
   $('note').textContent=region.title+' '+areaText(region.size)+' mm² · 紫红线标出同类区域';
   $('hint').textContent='按两版投影位置归因 · 成品缺料与余量不足分开核对';
  }else{
   const diff=Math.max(...data.change);
   $('note').textContent=diff<.0001?lastKey+' 向全长投影重合 · 两向差集均小于 0.0001 mm²':
    '新版投影多 '+areaText(data.change[1])+' mm²，少 '+areaText(data.change[0])+' mm²';
   $('hint').textContent=view==='solid'?(q?'圆点 '+lastKey+'='+n(q.station+data.origin[2])+' · 沿轴区间错开显示，橙旧蓝新，紫虚线为毛坯':
    '点表面查沿轴材料 · 点标注放大 · 端面红线为缺料，黄线为余量不足'):'点图查沿轴材料 · 滚轮缩放 · 红色缺料，黄色余量不足';
  }
 }
 function switchView(k,preserve=false){
  if(!data||dirty||!scene&&k==='solid')return;
  view=k;++cutSeq;clearTimeout(cutTimer);cut=null;
  for(const name of ['solid','plan','slice'])pressed(name,k===name);
  $('scene').hidden=k!=='solid';$('sheet').hidden=k==='solid';$('cut').hidden=k!=='slice';
  if(k!=='plan'&&region)clearFocus();
  if(k==='slice'&&pickId)clearFocus();
  if(k==='solid')scene.resize();
  if(k==='plan'){
   sheet.show(data,data[side],marks(),visibles(),null,preserve);
   if(region)sheet.highlight(region);
  }
  if(pickId){
   if(k==='solid')scene.select(pickId,false);else sheet.select(marks().find(m=>m.id===pickId));
  }
  displayProbe();
  if(k==='slice')drawSlice(preserve);
  footer();
 }
 async function drawSlice(preserve=true){
  if(dirty||view!=='slice')return;
  const id=++cutSeq,z=$('position').valueAsNumber;
  cut=null;syncCopy();sheet.pause();$('hint').textContent='';
  if(!(z>=+$('slider').min&&z<=+$('slider').max)){$('note').textContent='请输入新旧件轴向范围内的剖面坐标。';return}
  $('slice').textContent='联动剖切 · '+lastKey+'='+n(z);
  $('note').textContent='正在剖切三张图…';
  try{
   const result=await sliceAll(data,z,q?.uv,()=>dead||id!==cutSeq||dirty);
   if(dead||id!==cutSeq||dirty)return;
   cut=result;
   if(q)q.station=z-data.origin[2];
   sheet.show(data,data[side],marks(),visibles(),cut,preserve);
   footer();syncCopy();
  }catch(e){if(id===cutSeq)$('note').textContent=e.message}
 }
 function displayProbe(focus=false){
  $('probe').hidden=!q;
  $('focus').hidden=!scene;
  $('focus').disabled=!!q&&!q.uncertain&&!q.old.length&&!q.now.length&&!q.blank.length;
  probeDirty=false;
  syncCopy();
  if(q){
   const world=toWorld(data,[...q.uv,0]),axes=directions(data);
   $('probe-title').textContent=(q.nearFrom?'相邻点 · ':'')+'沿 '+lastKey+' 查材料 · mm';
   for(const [i,name] of ['u-name','v-name'].entries()){
    $(name).textContent=axes[i].name;
    uv[i].value=n(world[axes[i].index],5);
   }
   $('ranges').innerHTML=probeTable(data,q,proof.trial);
   $('cross').disabled=columnPlane(q)==null;
   $('cross').textContent=q.add?.length||q.remove?.length?'剖切变化段':'剖切材料段';
   $('cross').title='取最长新增段中点，无新增时优先取移除段';
  }
  sheet.probe(q);scene?.probe(q,focus&&!$('focus').disabled);
 }
 function probePoint(point,focus=false,nearFrom=null){
  if(!data||dirty)return;
  clearFocus();
  q=columnMaterial(data,point);q.nearFrom=nearFrom;
  const fromCut=view==='slice'&&cut?cut.z-data.origin[2]:null;
  q.station=point[2]??fromCut??columnPlane(q)??0;
  displayProbe(focus);footer();
  if(view==='slice')drawSlice();
 }
 function readCoordinates(){
  if(!q||dirty)return;
  const xyz=[0,0,0],a=directions(data);
  for(const i of [0,1]){
   const x=uv[i].valueAsNumber;
   if(!Number.isFinite(x)||Math.abs(x)>1e8){uv[i].focus();$('ranges').textContent='请填写有效的图纸坐标。';return}
   xyz[a[i].index]=x;
  }
  probePoint(toLocal(data,xyz).slice(0,2),view==='solid');
 }
 function focusWorld(xyz,asCut,restore=true){
  if(!validPoint(xyz)||dirty)return;
  if(restore)restoreLayers(['old','now','blank']);
  clearFocus();
  const local=toLocal(data,xyz);
  q={...columnMaterial(data,local),station:local[2]};
  if(asCut){position(local[2]+data.origin[2]);switchView('slice')}
  else{switchView(scene?'solid':'plan');displayProbe(true)}
 }
 function refreshPeak(point){
  if(!data||dirty||dead||host.hidden)return;
  const peak=validPoint(point)?point:activePeak?.(),signature=validPoint(peak)?peak.join('/'):'';
  $('peak').hidden=!signature;
  if(signature&&(validPoint(point)||signature!==peakKey))focusWorld(peak,false);
  peakKey=signature;
 }
 function cutAt(w){
  if(w==null||!q)return;
  q.station=w;position(w+data.origin[2]);switchView('slice');
 }
 function zero(){
  for(const k of ['u','v','w','turn'])field(k).value=0;
  refs.datum.value='';
 }
 function resetRisk(){
  for(const f of Object.values(risk))f.value=0;
  refs.tolerance.value='';
 }
 function setMass(value){
  historyAxis=value?.axis||'';
  for(const k of Object.keys(history))history[k].value=value?.[k]??'';
 }
 async function saveDiagram(){
  if($('print').disabled)return;
  const id=seq;
  printing=true;syncPrint();$('print').textContent='生成中';
  try{
   const result=await renderStockPrint({data,scene,root:view==='solid'?$('scene'):$('sheet'),view,side,
    axis:lastKey,proof,visible:visibles(),bound,cut,q,note:$('note').textContent,
    coords:$('coords').hidden?'':$('coords').textContent,
    requirements:($('col-req').textContent==='试设'?'试设':'已录依据')+' · 外形 / 内腔 / 首端 / 尾端    '+summary()+' mm'});
   if(dead||id!==seq)return;
   previewStockPrint(result,ctrl.signal);
  }catch(e){
   if(!dead&&id===seq){notice('未能保存核对图。'+e.message,true);pane.scrollTop=0}
  }finally{
   if(!dead){printing=false;$('print').textContent='核对图';syncPrint()}
  }
 }
 async function copy(){
  if(!data||$('copy').disabled)return;
  const id=seq;
  const output=stockRecord({data,opt,key:lastKey,proof,record:record(),alignment,mode,sources,drawing,fileName,fingerprint,bound,mass,q,cut});
  try{await navigator.clipboard.writeText(output);if(dead||id!==seq)return;notice('已复制两版核对结果与依据。')}
  catch{notice('浏览器无法写入剪贴板。',true)}
  pane.scrollTop=0;
 }
 host.addEventListener('click',e=>{
  const button=e.target.closest('button');
  if(!button)return;
  const {sm:k,mark,zone,period,end,span,index}=button.dataset;
  if(mark||end)return inspectMark(mark||end);
  if(dirty&&(zone||span||['read','near','peak','cross','focus','check-point','close-probe','home-cut'].includes(k)))return;
  if(zone)return inspectArea(zone,period);
  if(span&&q){const [a,b]=q[span][index];return cutAt((a+b)/2)}
  if(['slice','plan','solid'].includes(k))return switchView(k);
  if(['old','now'].includes(k)&&data&&!dirty)return showSide(k);
  if(k==='peak')return focusWorld(activePeak?.(),false);
  if(k==='check-point'){
   if(region?.type==='missing'&&region.at)return probePoint(region.at);
   if(pickId)return probePoint(marks().find(m=>m.id===pickId).p);
   return probePoint(region?.at||[0,0]);
  }
  if(k==='near'&&q){
   const next=nearbyColumn(data,q.uv);
   if(next)probePoint(next.uv,false,q.uv);
   else $('ranges').textContent='相邻点仍无法判定，请在实体范围内另选位置。';
  }
  if(k==='close-probe'){clearFocus();if(view==='slice')drawSlice();footer()}
  if(k==='read')readCoordinates();
  if(k==='cross'&&q)cutAt(columnPlane(q));
  if(k==='focus'&&q){switchView('solid');displayProbe(true)}
  if(k==='open')$('file').click();
  if(k==='reset')reset();
  if(k==='copy')copy();
  if(k==='print')saveDiagram();
  if(k==='run')compute();
  if(k==='auto'){zero();compute(null,true)}
  if(k==='toggle'){
   const m=$('material'),b=m.getBoundingClientRect(),p=pane.getBoundingClientRect();
   m.open=!m.open||b.top<p.top||b.top>p.bottom-35;
   if(m.open)m.scrollIntoView({block:'nearest'});
  }
  if(k==='zero'){zero();invalidate();compute()}
  if(k==='zero-risk'){resetRisk();updateReadout()}
  if(k==='clear-mass'){setMass(null);updateReadout()}
  if(k==='allow'||k==='min'){
   for(const [dest,src] of [['skin','outer'],['core','inner'],['front','a'],['back','b']])field(dest).value=k==='min'?0:field(src).value;
   if(k==='min')field('fill').checked=false;
   zero();layout();compute();
  }
  if(k==='home-cut'){
   position(+$('home-cut').dataset.z);drawSlice(false)
  }
 },events);
 host.addEventListener('input',e=>{
  const t=e.target;
  if(t.dataset.in){
   const key=t.dataset.in;
   if(reading){loadId++;reading.abort();reading=null}
   if(key==='source'){zero();field('datum').value='center'}
   if(['source','key','axisStock','datum','turn'].includes(key))resetRisk();
   if(['source','key','axisStock','datum'].includes(key))refs.datum.value='';
   invalidate();return;
  }
  if(t.dataset.risk||t.dataset.ref||t.dataset.history){
   if(t.dataset.history==='mass'||t.dataset.history==='density'&&!historyAxis){
    historyAxis=lastKey;
   }
   updateReadout();return;
  }
  if(t.dataset.uv){
   probeDirty=true;syncCopy();$('ranges').textContent='坐标已改，按回车或点「取值」更新。';
   $('focus').disabled=$('cross').disabled=true;return;
  }
  if(t.dataset.layer){scene?.layers(visibles());sheet.layers(visibles());syncPrint()}
  if(t===$('slider')||t===$('position')){
   if(t===$('slider'))$('position').value=t.value;else $('slider').value=t.value;
   ++cutSeq;cut=null;syncCopy();clearTimeout(cutTimer);cutTimer=setTimeout(drawSlice,75);
  }
 },events);
 $('file').onchange=e=>{const f=e.target.files[0];e.target.value='';openFile(f)};
 host.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();openFile(e.dataTransfer?.files[0])},events);
 host.addEventListener('keydown',e=>{
  if(e.key!=='Enter')return;
  if(e.target.dataset.in){e.preventDefault();compute()}
  if(e.target.dataset.uv){e.preventDefault();readCoordinates()}
 },events);
 const resize=()=>{scene?.resize();sheet.resize();refreshPeak()};
 const observer=new ResizeObserver(resize);observer.observe(host);
 layout();compute();
 return {resize,focusPoint:refreshPeak,dispose(){
  dead=true;++loadId;ctrl.abort();reading?.abort();worker.terminate();observer.disconnect();
  scene?.dispose();sheet.dispose();clearTimeout(cutTimer);
 }};
}
