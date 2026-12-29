import {defaults,describeModel,manualState,cloneManual,setManual,matchParts,describeRows,pairDetails,candidates,ask,normal,canKeepLinks} from './revision-core.js';
import {names,esc,num,signed,percent,coord,partText,pathText,counts,searchable,detailRows,evidenceRows,compareWarnings,revisionCSV,revisionHTML} from './revision-output.js';
import {measureParts} from './revision-measure.js';

const PAGE=48;
const button=(op,text,extra='')=>'<button type="button" data-rev-act="'+op+'" '+extra+'>'+text+'</button>';
const option=(value,label,chosen)=>'<option value="'+esc(value)+'"'+(String(value)===String(chosen)?' selected':'')+'>'+esc(label)+'</option>';
const nameOf=m=>String(m?.config?.name||'当前图纸');
const caption=p=>p?'<b>'+esc(p.name)+'</b><small>#'+p.id+(p.path.length?' · '+esc(p.path.join(' / ')):'')+'</small>':'<small>—</small>';
const by=(el,k)=>el.querySelector('[data-rev="'+k+'"]');
const on=(el,k)=>el.querySelector('[data-rev-act="'+k+'"]');
const basic=(part,kind)=>'<div><small>'+kind+'</small><b>'+esc(partText(part))+'</b><small>'+esc(pathText(part))+'</small></div>';
const flagList=r=>r.tags.map(t=>'<span>'+esc(t)+'</span>').join('');
const grid=(labels,rows)=>'<table class="rev-values"><thead><tr>'+labels.map(v=>'<th>'+esc(v)+'</th>').join('')+'</tr></thead><tbody>'+
 rows.map(row=>'<tr>'+row.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
function download(data,kind,el){
 const url=URL.createObjectURL(new Blob([data],{type:(kind==='csv'?'text/csv':'text/html')+';charset=utf-8'}));
 try{
  const a=document.createElement('a');a.href=url;
  a.download='内部改版核对_'+new Date().toLocaleDateString('sv-SE').replace(/[^0-9-]/g,'')+'.'+kind;
  el.append(a);a.click();a.remove();
 }finally{setTimeout(()=>URL.revokeObjectURL(url),8000)}
}
function frame(model){
 const slot=(k,title)=>`<div class="rv-slot" data-slot="${k}">
   <div class="rv-slot-top"><strong>${title}</strong><button data-source="${k}">用主视图</button></div>
   <input type="file" accept=".stp,.step,.glb" data-rev="${k}-file" hidden>
   <button class="rv-drop" data-pick="${k}" aria-label="选择${title}图纸">
    <svg width="41" height="41" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="m4 11 16-8 16 8v18l-16 8-16-8zM4 11l16 8 16-8M20 19v18"/><path d="M12 15l16-8m-16 8v8l4 2v-8"/></svg>
    <b data-rev="${k}-title"></b><span data-rev="${k}-info"></span></button>
   <label data-rev="${k}-unit" hidden>GLB 单位<select data-rev="${k}-scale" aria-label="${title} GLB 单位">${[[1,'毫米'],[1000,'米'],[10,'厘米'],[25.4,'英寸']].map(([v,t])=>option(v,t,model.config.scale||1)).join('')}</select></label>
  </div>`;
 return `<div class="rev-head"><div><h2>改版对比</h2><span class="rev-tag">本机计算</span></div>
  <div>${button('csv','导出 CSV','hidden title="导出全部筛选行"')}${button('html','打印版 HTML','hidden title="导出全部筛选行"')}<a href="./revision-guide.html" target="_blank" rel="noopener">使用指南 ↗</a>
   ${button('close','×','class="rev-close" aria-label="关闭改版核对"')}</div></div>
 <div data-rev="replacement" class="rev-confirm" hidden></div>
 <div data-rev="loading" class="rev-loading" hidden><progress data-rev="bar" aria-label="改版核对进度"></progress><span data-rev="phase" role="status"></span>${button('cancel','取消核对')}</div>
 <div data-rev="intro" class="rv-intake">
  <div class="rv-intake-inner"><h3>选择前后两版图纸</h3>
   <p>可拖入两份文件，也可沿用主视图。自动对齐后，查看改动位置和零件清单。</p>
   <div class="rv-slots">${slot('a','旧版')}${button('swap','⇄','aria-label="交换新旧版" title="交换新旧版"')}${slot('b','新版')}</div>
   <div class="rv-ready"><label>对齐方式<select data-rev="initial-mode"><option value="auto">自动旋转与平移</option><option value="world">保持图纸原位</option></select></label>
   <label>偏差阈值<input data-rev="initial-tol" type="number" min="0.0001" max="10000" step="any" value="0.1">mm</label>
   ${button('go','开始对比','class="primary"')}</div>
   <p>支持 STEP、STP、GLB。对齐单件后，点「三图核料」导入原毛坯 STEP。</p>
   <div class="rv-shortcuts">${button('resume','返回对比结果','hidden')}</div>
  </div>
 </div>
 <div data-rev="nav" class="rv-navigation" hidden>
  <div class="rv-pair"><b data-rev="a-name"></b> → <b data-rev="b-name"></b></div>
  ${button('change','重新选图')}${button('geometry','三维差异')}${button('stock','三图核料','disabled')}${button('inventory','零件清单')}
 </div>
 <div data-rev="stage" class="rv-stage" hidden></div>
 <div data-rev="stock" class="sm-work" hidden></div>
 <div data-rev="body" class="rev-body" hidden>
  <div class="rev-overview"><div data-rev="overview"></div>${button('threshold','核对条件','aria-expanded="false"')}${button('undo','撤销人工操作','disabled')}${button('release','释放对照')}</div>
  <div data-rev="warnings" class="rev-notice" hidden></div>
  <div data-rev="settings" class="rev-settings" hidden>
   <label>尺寸 / 中心阈值 mm <input type="number" data-rev="distance" min="0.0001" max="10000" step="any"></label>
   <label>网格量阈值 % <input data-rev="mesh" type="number" min="0.01" max="100" step="any"></label>
   ${button('apply','应用阈值')}${button('defaults','恢复默认')}
   <small>筛查阈值不等于产品公差。实体积分差按独立数值条件核对。</small>
  </div>
  <div data-rev="common" class="rev-common" hidden></div>
  <div class="rev-mobile">${button('list','对照清单')}${button('details','当前条目')}</div>
  <div class="rev-work">
   <div class="rev-left">
    <div class="rev-tools"><select data-rev="filter" aria-label="筛选核对状态"></select>
     <input data-rev="search" type="search" maxlength="100" placeholder="名称、路径、材料、#编号" aria-label="搜索对照清单">
     ${button('clear','清空筛选')}</div>
    <div class="rev-selectbar">
     <label><input type="checkbox" data-rev="all"> 勾选筛选内当前件 <span data-rev="n-current"></span></label>
     ${button('uncheck','取消勾选')}${button('locate','回选模型','class="rev-action"')}
    </div>
    <div data-rev="scroll" class="rev-scroll"><table class="rev-list">
     <thead><tr><th>参考件</th><th>当前件</th><th>核对信号</th><th>体积差</th><th>中心偏移 mm</th></tr></thead>
     <tbody data-rev="rows"></tbody></table>
    </div>
    <div class="rev-pages"><small data-rev="count"></small>${button('prev','上一页')}<span data-rev="pages"></span>${button('next','下一页')}</div>
   </div>
   <div class="rev-right" data-rev="right"></div>
  </div>
 </div>
 <div class="rev-foot"><span data-rev="status" role="status"></span><small>旧版为参考图 · 新版为当前图</small></div>`;
}
function localDetails(r){
 const notes=[];
 if(r.o?.issues.length)notes.push('参考件 · '+r.o.issues.join('、'));
 if(r.n?.issues.length)notes.push('当前件 · '+r.n.issues.join('、'));
 if(r.o&&r.n&&!r.canCompare)notes.push('暂不比较体积，原始读数仅供排查。');
 if(r.o&&r.n&&r.canCompare&&!r.bothCad)notes.push('两侧均按网格近似值比较。网格精度、拆分和导出方式都可能影响读数。');
 if(r.orientation||r.move)notes.push('中心取原位包络中心，几何改变也会造成偏移。矩阵差可能来自导出坐标。');
 return '<div class="rev-identity">'+basic(r.o,'参考件')+basic(r.n,'当前件')+'</div>'+
  (notes.length?'<div class="rev-note">'+notes.map(t=>'<p>'+esc(t)+'</p>').join('')+'</div>':'')+
  grid(['核对项','参考','当前','差异'],detailRows(r))+
  (r.o&&r.n?'<p class="rev-summary">中心偏移 '+num(r.centerDelta)+' mm　'+(r.reflected?'矩阵手性不同':'矩阵姿态差 '+num(r.turn)+'°')+
   (r.volDelta!=null?'　体积差 '+signed(r.volDelta)+' mm³':'')+'</p>':'')+
  '<details><summary>查看网格和实体原始读数</summary>'+grid(['项目','参考','当前'],evidenceRows(r))+
  '<p>偏差按前项减后项再除以后项。任一偏差绝对值超过 2% 时暂停体积比较。三角面数量仅辅助排查网格精度。</p></details>'+
  '<h3>采购追问</h3><ul>'+ask(r).map(v=>'<li>'+esc(v)+'</li>').join('')+'</ul>';
}
function pairLabel(p){
 return p.name.slice(0,80)+' · #'+p.id+(p.path.length?' / '+p.path.slice(-2).join(' / ').slice(0,80):'');
}
function fresh(reference,current,old){
 const safe=canKeepLinks(old?.reference,reference)&&canKeepLinks(old?.current,current);
 return {reference,current,settings:old?.settings||{...defaults},manual:safe?old.manual:manualState(),
  checked:safe?old.checked:new Set(),search:safe?old.search:'',filter:safe?old.filter:'all',active:safe?old.active:'',
  subtract:safe?old.subtract:false,image:safe?old.image:null};
}
function startSession(el,{model:base,initial,loadReference,disposeReference,choose,notify,close}){
 const get=k=>by(el,k),action=k=>on(el,k);
 let state=initial,oldModel=null,model=base,loading=null,disposed=false,stage=null,screen='intro';
 let matches=null,described=null,visible=[],page=0,active=null,staged=null,backup=null;
 let view=null,viewerToken=0,show3D=false,variant='split',shownOldId=null,stageToken=0;
 let stock=null,ready=null,stockToken=0;
 const released=new WeakSet();
 const fromBase=()=>({base:true,name:nameOf(base),scale:base.config.scale||1});
 let inputs={a:null,b:fromBase()};
 el.innerHTML=frame(base);
 function slots(){
  for(const k of ['a','b']){
   const x=inputs[k],side=k==='a'?'旧版':'新版';
   const title=get(k+'-title');
   title.textContent=x?.name||('选择'+side+'图纸');
   title.title=x?.name||'';
   get(k+'-info').textContent=x?.base?'主视图 · '+base.parts.length+' 件 · 点击另选':x?.file?(x.file.size/1048576).toFixed(2)+' MB · 点击更换':'点击选择或拖放文件';
   get(k+'-unit').hidden=!(x?.file&&/\.glb$/i.test(x.name));
   get(k+'-scale').value=x?.scale||1;
   el.querySelector('[data-slot='+k+']').classList.toggle('rv-ready-file',!!x);
  }
  action('go').disabled=!!loading||!inputs.a||!inputs.b;
 }
 function stopStock(){
  stockToken++;ready=null;stock?.dispose();stock=null;get('stock').replaceChildren();action('stock').disabled=true;
 }
 function stockReady(ctx){
  stopStock();
  if(!ctx)return;
  if(ctx.drawing.parts.length!==2||(!ctx.pair&&[state.reference,state.current].some(s=>s.skipped))){
   action('stock').title='请在零件清单中选一对完整单件，再点单件自动对齐。';return;
  }
  ready=ctx;action('stock').disabled=false;action('stock').title='与同一根直料比较外形、内腔与两端余量';
 }
 async function showStock(){
  if(!ready||disposed)return;
  screen='stock';display();
  if(stock){stock.resize();return}
  const id=++stockToken,host=get('stock');
  host.textContent='正在载入核料工具…';
  try{
   const {createStockMatch}=await import('./stock-match.js');
   if(id!==stockToken||disposed)return;
   stock=createStockMatch(host,ready);
  }catch(e){if(id===stockToken)host.textContent='无法打开三图核料。'+e.message}
 }
 function stageStop(){
  stopStock();
  stageToken++;stage?.dispose();stage=null;
  get('stage').replaceChildren();
 }
 function display(){
  get('intro').hidden=screen!=='intro';get('intro').inert=!!loading;
  get('stock').hidden=screen!=='stock';get('stage').hidden=screen!=='geometry';get('body').hidden=screen!=='inventory';
  get('nav').hidden=screen==='intro';get('loading').hidden=!loading;
  for(const k of ['csv','html'])action(k).hidden=screen!=='inventory';
  for(const k of ['geometry','inventory','stock'])action(k).setAttribute('aria-pressed',String(screen===k));
  action('geometry').disabled=!oldModel;
  action('resume').hidden=!state;
  action('resume').textContent=oldModel?'返回对比结果':'查看上次零件清单';
  for(const [side,s] of [['a',state?.reference],['b',state?.current]]){
   const b=get(side+'-name');b.textContent=(side==='a'?'旧　':'新　')+(s?.name||'');b.title=s?.name||'';
  }
  if(screen==='intro')slots();
  say(screen==='stock'?'单位 mm · 核对等截面直料，公差、夹持和加工可达性需按工艺图复核。':screen==='intro'?'对比不改变主视图、选区和测算参数。':screen==='inventory'?'清单按原始图纸坐标统计。局部表面差异请看三维差异页。':'拖动旋转 · 右键平移 · 滚轮缩放 · 双击复位');
 }
 async function showGeometry(pair=null){
  if(!oldModel||disposed)return;
  screen='geometry';display();
  if(stage){stage.resize();return}
  action('geometry').textContent=pair?'局部三维差异':'三维差异';
  const token=++stageToken,host=get('stage');
  host.textContent='正在准备三维对照…';
  try{
    const {createStage}=await import('./revision-stage.js');
    if(disposed||token!==stageToken)return;
    stage=createStage(host,{pair,onCheck:p=>{const prior=stock;showStock();prior?.focusPoint?.(p)},onReady:stockReady,showAll:()=>{stageStop();showGeometry()},old:oldModel,now:model,state,mode:state.alignMode,tolerance:state.distance,
     showList:()=>{screen='inventory';display()},showPart:z=>{
       const row=described.rows.find(r=>(z.side==='old'?r.o:r.n)?.id===z.id);
       if(!row)return;
       screen='inventory';display();
       if(!visible.includes(row)){
        get('filter').value=state.filter='all';get('search').value=state.search='';
       }
       filter(row.id);mobilePane('details');
       get('rows').querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest'});
       say('已定位峰值所在件。清单按原图坐标统计，三维差异已保留。');
     }});
  }catch(e){
    if(!disposed&&token===stageToken)host.textContent='无法准备三维对照。'+e.message+'。可继续查看零件清单。';
  }
 }
 function resetComparison(){
  stageStop();clearViewer();release(oldModel);release(model);oldModel=null;model=base;
  state=matches=described=active=staged=backup=null;visible=[];page=0;
  get('right').replaceChildren();get('rows').replaceChildren();get('search').value='';
  get('settings').hidden=true;action('threshold').setAttribute('aria-expanded','false');
  inputs={a:null,b:fromBase()};screen='intro';display();say('已释放本次对比。');
 }
 function popup(kind){
  const box=get('replacement');box.hidden=!kind;
  box.innerHTML=!kind?'':(kind==='release'?'释放后清空本次人工对应和数值记录。':'更换图纸会清除不匹配的人工对应。如需留存请先导出。')+
   button(kind==='release'?'release-yes':'replace-yes','确认继续')+button('no','返回');
 }
 function setFiles(files,side){
  if(!files.length||loading||disposed)return;
  if(files.length>2||files.some(f=>!f.size||!/[.](?:stp|step|glb)$/i.test(f.name))){
   say('请选择一至两份非空 STEP、STP 或 GLB 文件。',true);return;
  }
  popup('');screen='intro';
  for(const [j,file] of files.entries()){
   const key=files.length===2?(j?'b':'a'):side||(!inputs.a?'a':'b');
   inputs[key]={file,name:file.name,scale:[1,10,1000,25.4].includes(base.config.scale)?base.config.scale:1};
  }
  display();say(files.length===2?'已按拖入顺序放置。请核对新旧版，可点 ⇄ 交换。':'图纸已就绪。请选择另一版或开始对比。');
 }
 function requestLoad(){
  const m=state?.manual;
  if(m&&(m.links.size||m.soloNew.size||m.soloOld.size||m.blockedOld.size||m.blockedNew.size))popup('replace');
  else load();
 }
 function cancel(){
  const run=loading;
  if(!run)return;
  loading=null;run.controller.abort();
  for(const item of run.resources)release(item);
  if(!disposed){display();say('已取消，主视图保持原状。')}
 }
 async function load(){
  if(!inputs.a||!inputs.b||loading||disposed)return;
  const distance=get('initial-tol').valueAsNumber,alignMode=get('initial-mode').value;
  if(!(distance>=.0001&&distance<=10000)){say('请输入 0.0001 到 10,000 mm 之间的偏差阈值。',true);return}
  const run={controller:new AbortController(),resources:[]};loading=run;
  const signal=run.controller.signal;
  const current=()=>!disposed&&loading===run&&!signal.aborted;
  const progress=text=>{if(current())get('phase').textContent=String(text)};
  display();get('bar').removeAttribute('value');say('正在核对两版图纸。可取消并保留原对比。');
  async function read(slot,side){
   signal.throwIfAborted();if(slot.base)return base;
   progress('读取'+side+' · '+slot.name);
   const file=slot.file;
   const m=await loadReference(file,signal,t=>progress(side+' · '+t),/\.glb$/i.test(slot.name)?slot.scale:1);
   run.resources.push(m);
   if(!current()){release(m);signal.throwIfAborted()}
   if(!m?.parts?.length)throw Error(side+'未读取到可比较的几何。');
   return m;
  }
  try{
   const left=await read(inputs.a,'旧版');
   const right=inputs.a.file&&inputs.a.file===inputs.b.file&&inputs.a.scale===inputs.b.scale?left:await read(inputs.b,'新版');
   if(!current())return;
   const completed=m=>Promise.resolve(m.settled??true).then(v=>v!==false,()=>false);
   const [metrics,readyOld,readyNow]=await Promise.all([
    measureParts([...left.parts,...right.parts],signal,(n,total)=>{
     if(!current())return;
     get('bar').max=total;get('bar').value=n;
     progress(n===total?'正在核对实体积分…':'检查两版网格　'+n+' / '+total+' 件');
    }),completed(left),completed(right)]);
   if(!current())return;
   const previous=describeModel(left,metrics.slice(0,left.parts.length),readyOld);
   const now=describeModel(right,metrics.slice(left.parts.length),readyNow);
   const next=fresh(previous,now,state);
   next.distance=distance;next.alignMode=alignMode;
   next.settings={...next.settings,distance};
   next.fromMain=right===base;
   stageStop();clearViewer();release(oldModel);release(model);
   oldModel=left;model=right;state=next;run.resources=[];
   backup=null;page=0;loading=null;screen='inventory';display();startList();
   showGeometry();
  }catch(e){
   for(const item of run.resources)release(item);
   if(current()||(!loading&&!disposed&&!signal.aborted)){
    loading=null;display();say(e.name==='AbortError'?'已取消核对。':e.message||'读取失败，请检查图纸。',true);
   }
  }
 }
 function say(text='',bad=false){
  get('status').textContent=text||'仅核对当前图与本地参考图，不自动判定改版。';
  get('status').classList.toggle('rev-warning',bad);
 }
 function release(m){
  if(!m||m===base||released.has(m))return;
  released.add(m);disposeReference(m);
 }
 function saveImage(){
  if(!state||!view||shownOldId==null)return;
  const src=view.thumbnail();
  if(src)state.image={id:shownOldId,src};
 }
 function clearViewer(){
  viewerToken++;view?.dispose();view=null;shownOldId=null;show3D=false;
 }
 function startList(){
  get('distance').value=state.settings.distance;get('mesh').value=state.settings.meshPercent;
  get('search').value=state.search;
  const caution=compareWarnings(state.reference,state.current);
  if(!oldModel)caution.push('仅保留上次的清单与人工对应。请重新选择两版图纸计算三维差异。');
  get('warnings').hidden=!caution.length;get('warnings').textContent=caution.join('　');
  mobilePane('list');
  refresh(state.active);
 }
 function refresh(preferred){
  matches=matchParts(state.reference,state.current,state.manual);
  described=describeRows(matches,state.settings,state.subtract);state.subtract=described.subtract;
  const {rows,common}=described;
  const stats=counts(rows);
  const paired=rows.filter(r=>r.o&&r.n).length;
  get('overview').innerHTML='<b>'+paired+' 对</b><span>待对应 '+stats.uncertain+' 条</span><span>仅当前 '+stats.new+'</span><span>仅参考 '+stats.old+'</span><span>几何 / 材料 '+stats.change+'</span>';
  get('filter').innerHTML=Object.entries(names).map(([k,t])=>option(k,t+' '+stats[k],state.filter)).join('');
  action('undo').disabled=!backup;
  get('common').hidden=!common;
  get('common').innerHTML=common?'<span>'+common.supported+' / '+common.total+' 对量测相近件有共同平移（'+coord(common.move,true)+'）mm，可能更换了原点。</span>'+
   '<label><input type="checkbox" data-rev="subtract" '+(state.subtract?'checked':'')+'> 中心偏移扣除此平移</label>':'';
  filter(preferred);
 }
 function filter(preferred){
  const q=normal(state.search);
  visible=described.rows.filter(r=>(state.filter==='all'||state.filter===r.group)&&(!q||searchable(r).includes(q)));
  const index=preferred?visible.findIndex(r=>r.id===preferred):-1;
  page=index>=0?Math.floor(index/PAGE):0;
  active=visible[Math.max(index,0)]||null;staged=null;
  state.active=active?.id||'';
  get('scroll').scrollTop=0;
  drawRows();drawRight();
 }
 function checks(){
  const current=visible.filter(r=>r.n);
  const n=current.reduce((s,r)=>s+Number(state.checked.has(r.n.id)),0);
  get('n-current').textContent=current.length;
  get('all').checked=!!current.length&&n===current.length;
  get('all').indeterminate=n>0&&n<current.length;get('all').disabled=!current.length;
  action('locate').hidden=!state.fromMain;
  action('locate').textContent='回选模型 '+state.checked.size+' 件';
  action('locate').disabled=action('uncheck').disabled=!state.checked.size;
  action('uncheck').textContent='取消勾选'+(state.checked.size>n?'（含筛选外 '+(state.checked.size-n)+'）':'');
 }
 function drawRows(){
  const max=Math.ceil(visible.length/PAGE)||1,start=page*PAGE;
  get('count').textContent='筛选与导出 '+visible.length+' 条';
  get('pages').textContent=(page+1)+' / '+max;action('prev').disabled=page===0;action('next').disabled=page>=max-1;
  action('html').disabled=action('csv').disabled=!visible.length;
  get('rows').innerHTML=visible.slice(start,start+PAGE).map((r,k)=>
   '<tr data-index="'+(start+k)+'" data-group="'+r.group+'" aria-selected="'+(r===active)+'">'+
   '<td>'+button('row',caption(r.o),'title="'+esc(partText(r.o)+' / '+pathText(r.o))+'"')+'</td>'+
   '<td><div>'+(r.n?'<input type="checkbox" aria-label="勾选当前件 '+esc(r.n.name)+'" data-piece="'+r.n.id+'" '+(state.checked.has(r.n.id)?'checked':'')+'>':'')+
   button('row',caption(r.n),'title="'+esc(partText(r.n)+' / '+pathText(r.n))+'"')+'</div></td>'+
   '<td>'+esc(r.tags.join('、'))+'<small>对应 · '+esc(r.confidence)+'</small></td>'+
   '<td>'+percent(r.volRatio)+(r.canCompare?'<small>'+(r.bothCad?'实体':'网格')+'</small>':'')+'</td><td>'+num(r.centerDelta)+'</td></tr>'
  ).join('')||'<tr><td colspan="5" class="rev-nothing">当前条件下没有记录。可清空筛选，或继续核对其他类别。</td></tr>';
  checks();
 }
 function mobilePane(which){
  el.dataset.pane=which;
  for(const name of ['list','details'])action(name).setAttribute('aria-pressed',String(name===which));
 }
 function currentPair(){
  if(!active)return null;
  if(!staged)return active;
  const o=active.o||staged,n=active.n||staged;
  return pairDetails(o,n,state.settings,state.subtract?described.common?.move:null);
 }
 function candidateOptions(){
  const input=get('find');
  if(!input)return;
  const target=active.o||active.n;
  const list=active.o?matches.freeNew:matches.freeOld;
  const result=candidates(target,list,input.value,10);
  const host=get('options');
  host.innerHTML=result.list.map(v=>button('candidate','<b>'+esc(pairLabel(v.part))+'</b><small>'+esc(v.reasons.join(' · ')||'需核身份')+
   (v.distance==null?'':' · 原位相距 '+num(v.distance)+' mm')+'</small>','data-candidate="'+v.part.id+'" aria-pressed="'+(v.part===staged)+'"')).join('')+
   '<small>'+(result.count>10?'只列前 10 个，请按路径或 #编号继续筛选。':result.count?'仅为候选，请核对后确认。':'未找到可配对的单边件。已配对的零件需先解除对应。')+'</small>';
 }
 function drawRight(){
  const r=active,panel=get('right');staged=null;
  viewerToken++;shownOldId=null;
  if(!r){panel.innerHTML='<div class="rev-empty">选择一条记录查看依据与采购追问。</div>';return}
  panel.scrollTop=0;
  const paired=r.o&&r.n,opposite=r.n?'参考':'当前';
  panel.innerHTML='<div class="rev-detail-top"><div>'+flagList(r)+'</div>'+
   '<p>对应依据 · '+esc(r.basis)+'　'+esc(r.confidence)+'</p>'+
   '<div>'+(r.n&&state.fromMain?button('locate-one','回选当前件','class="rev-action"'):'')+
   (paired?button('split','解除对应'):r.manual?button('revoke','撤回单边确认'):button('solo',(r.limited?'核齐原图后':'')+(r.n?'确认新增':'确认移除')))+'</div></div>'+
   (!paired&&!r.manual?'<details data-rev="candidate-panel" '+(r.unresolved?'open':'')+'><summary>查找'+opposite+'件并人工对应</summary>'+
    '<input data-rev="find" type="search" maxlength="100" aria-label="搜索'+opposite+'件" placeholder="搜索'+opposite+'件名称、路径或 #编号">'+
    '<div class="rev-candidates" data-rev="options"></div></details>':'')+
   '<div data-rev="pair"></div>';
  candidateOptions();drawPair();
 }
 function drawPair(){
  const r=currentPair(),both=r.o&&r.n;
  const oldThumbnail=!oldModel&&r.o&&state.image?.id===r.o.id;
  get('pair').innerHTML=(staged?'<div class="rev-note"><b>候选预览 · 尚未配对</b><p>'+esc(r.tags.join('、'))+'</p>'+
   button('link','确认为同一件','class="primary"')+button('unstage','取消预览')+'</div>':'')+
   (oldModel?'<div class="rev-view-controls">'+(both?button('aligned-pair','单件自动对齐','class="primary"'):'')+button('viewer',show3D?'收起 3D':'查看局部 3D','class="rev-action"')+
    (show3D&&both?[['split','并排'],['world','同坐标'],['center','居中叠图']].map(([k,v])=>button('mode',v,'data-mode="'+k+'" aria-pressed="'+(variant===k)+'"')).join(''):'')+
    (show3D?button('home','复位'):'')+'</div>':'')+
   (show3D&&oldModel?'<div data-rev="viewport" class="rev-viewport"></div><p class="rev-legend">'+
    (r.o?'<span class="rev-old">参考件</span>':'')+(r.n?'<span>当前件</span>':'')+
    '拖动旋转 · 滚轮缩放</p><p>'+(both&&variant==='world'?'使用原装配坐标，未扣除共同平移。':both?'两件分别移至中心，以相同比例显示。仅比较外形。':'当前仅显示单边零件。')+'</p>':'')+
   (oldThumbnail?'<img class="rev-thumb" alt="上次查看的参考件" src="'+state.image.src+'"><p>上次查看的参考件缩略图</p>':'')+
   localDetails(r);
  showView(r);
 }
 async function showView(r){
  const token=++viewerToken,host=get('viewport');
  if(!host||!oldModel||!show3D)return;
  const old=r.o?oldModel.parts.find(p=>p.id===r.o.id):null;
  const now=r.n?model.parts.find(p=>p.id===r.n.id):null;
  try{
   const {createRevisionView}=await import('./revision-view.js');
   if(disposed||viewerToken!==token||!host.isConnected)return;
   if(!view)view=createRevisionView();
   view.show(host,old,now,variant);shownOldId=old?.id??null;
  }catch{
   if(!disposed&&viewerToken===token)host.textContent='无法启动局部 3D，可继续查看原始数值。';
  }
 }
 function manual(actionType){
  const r=actionType==='link'?currentPair():active;
  if(!r||actionType==='link'&&!staged)return;
  backup=cloneManual(state.manual);
  setManual(state.manual,actionType,r.o?.id,r.n?.id);
  refresh(r.n?'n'+r.n.id:'o'+r.o.id);
  say('已更新本次人工对应。可撤销上一步，需留存时请导出内部表。');
 }
 function exportRows(kind){
  if(!state||!visible.length)return;
  const ctx={...state,rows:visible,common:described.common,warnings:compareWarnings(state.reference,state.current)};
  try{
   download(kind==='csv'?revisionCSV(ctx):revisionHTML(ctx),kind,el);
   say('已生成筛选范围内 '+visible.length+' 条内部记录。请核对后使用。');
  }catch{say('无法生成内部文件，请缩小筛选范围或检查下载权限。',true)}
 }
 function thresholds(reset=false){
  const distance=reset?defaults.distance:get('distance').valueAsNumber;
  const meshPercent=reset?defaults.meshPercent:get('mesh').valueAsNumber;
  if(!(distance>=.0001&&distance<=10000&&meshPercent>=.01&&meshPercent<=100)){
    say('尺寸阈值应在 0.0001 至 10,000 mm，网格百分比应在 0.01 至 100。',true);return;
  }
  get('distance').value=distance;get('mesh').value=meshPercent;
  state.settings={distance,meshPercent};refresh(state.active);say('筛查阈值已经更新，身份对应保持不变。');
 }
 el.addEventListener('dragover',e=>{e.preventDefault();e.stopPropagation()});
 el.addEventListener('drop',e=>{
  e.preventDefault();e.stopPropagation();
  if(screen==='intro')setFiles([...(e.dataTransfer?.files||[])],e.target.closest('[data-slot]')?.dataset.slot);
 });
 el.addEventListener('keydown',e=>e.stopPropagation());
 el.addEventListener('cancel',e=>{e.preventDefault();if(loading)cancel();else close()});
 el.addEventListener('input',e=>{
  if(!state||loading)return;
  const k=e.target.dataset.rev;
  if(k==='search'){state.search=e.target.value;filter()}
  if(k==='find'){if(staged){staged=null;drawPair()}candidateOptions()}
 });
 el.addEventListener('change',e=>{
  const t=e.target,k=t.dataset.rev;
  if(k==='a-file'||k==='b-file'){
   const files=[...t.files];t.value='';setFiles(files,k[0]);return;
  }
  if(k==='a-scale'||k==='b-scale'){if(inputs[k[0]])inputs[k[0]].scale=Number(t.value);return}
  if(!state||loading)return;
  if(k==='filter'){state.filter=t.value;filter()}
  if(k==='subtract'){state.subtract=t.checked;refresh(state.active)}
  if(k==='all'){
   for(const r of visible)if(r.n){
    if(t.checked)state.checked.add(r.n.id);else state.checked.delete(r.n.id);
   }
   drawRows();
  }
  if(t.dataset.piece!==undefined){
   const id=Number(t.dataset.piece);
   if(t.checked)state.checked.add(id);else state.checked.delete(id);
   checks();
  }
 });
 el.addEventListener('click',e=>{
  const b=e.target.closest('[data-rev-act]'),op=b?.dataset.revAct;
  if(op==='close'){close();return}
  if(op==='cancel'){cancel();return}
  if(loading)return;
  const slot=e.target.closest('[data-pick]')?.dataset.pick;
  if(slot){get(slot+'-file').click();return}
  const use=e.target.closest('[data-source]')?.dataset.source;
  if(use){inputs[use]=fromBase();slots();return}
  if(op==='swap'){[inputs.a,inputs.b]=[inputs.b,inputs.a];slots();return}
  if(op==='change'){
   if(state){get('initial-tol').value=state.distance;get('initial-mode').value=state.alignMode}
   screen='intro';display();return;
  }
  if(op==='resume'){if(oldModel)showGeometry();else{screen='inventory';display()}return}
  if(op==='inventory'){screen='inventory';display();return}
  if(op==='stock'){showStock();return}
  if(op==='geometry'){showGeometry();return}
  if(op==='aligned-pair'&&oldModel){
   const r=currentPair(),old=oldModel.parts.find(p=>p.id===r?.o?.id),now=model.parts.find(p=>p.id===r?.n?.id);
   if(old&&now){stageStop();state.alignMode='auto';showGeometry({old,now})}
   return;
  }
  if(op==='go'){requestLoad();return}
  if(op==='replace-yes'){popup('');load();return}
  if(op==='no'){popup('');return}
  if(!state)return;
  if(e.target.closest('tr[data-index]')&&!e.target.closest('input')){
   const row=visible[Number(e.target.closest('tr').dataset.index)];if(!row)return;
   active=row;state.active=row.id;drawRows();drawRight();mobilePane('details');return;
  }
  if(op==='list'||op==='details')mobilePane(op);
  else if(op==='clear'){state.filter='all';state.search='';get('filter').value='all';get('search').value='';filter()}
  else if(op==='prev'||op==='next'){
   page+=op==='prev'?-1:1;get('scroll').scrollTop=0;
   active=visible[page*PAGE]||null;state.active=active?.id||'';drawRows();drawRight();
  }else if(op==='uncheck'){state.checked.clear();drawRows()}
  else if((op==='locate'||op==='locate-one')&&state.fromMain){
   const wanted=op==='locate'?state.checked:new Set([active?.n?.id]);
   const selected=model.parts.filter(p=>wanted.has(p.id));
   if(selected.length){close();choose(selected,'only',true);notify('已回选 '+selected.length+' 件。按 F 单独放大。')}
  }else if(op==='threshold'){
   const settings=get('settings');settings.hidden=!settings.hidden;b.setAttribute('aria-expanded',String(!settings.hidden));
  }else if(op==='apply'||op==='defaults')thresholds(op==='defaults');
  else if(op==='release')popup('release');
  else if(op==='release-yes'){popup('');resetComparison()}
  else if(op==='html'||op==='csv')exportRows(op);
  else if(op==='undo'&&backup){
   state.manual=backup;backup=null;refresh(state.active);say('已撤销上次人工对应。');
  }else if(['link','split','solo','revoke'].includes(op))manual(op);
  else if(op==='candidate'){
   const id=Number(b.dataset.candidate);
   staged=(active.o?matches.nById:matches.oById).get(id);
   for(const btn of get('options').querySelectorAll('button'))btn.setAttribute('aria-pressed',String(btn===b));
   drawPair();action('link').scrollIntoView({block:'nearest'});
  }else if(op==='unstage'){staged=null;candidateOptions();drawPair()}
  else if(op==='viewer'){show3D=!show3D;if(!show3D){saveImage();clearViewer()}drawPair()}
  else if(op==='mode'){variant=b.dataset.mode;drawPair()}
  else if(op==='home')view?.reset();
 });
 display();
 if(state)startList();
 return ()=>{
  disposed=true;
  if(loading)cancel();
  stageStop();saveImage();clearViewer();release(oldModel);release(model);oldModel=null;
  return state;
 };
}

export function createRevision({getModel,loadReference,disposeReference,choose,notify=()=>{}}){
 let dialog=null,finish=null,snapshot=null,owner=null;
 function close(){
  if(!dialog)return;
  const current=dialog;dialog=null;
  try{snapshot=finish?.()||null}
  finally{finish=null;if(current.open)current.close();current.remove()}
 }
 function reset(){close();snapshot=null;owner=null}
 function open(){
  const model=getModel();
  if(!model?.parts?.length){notify('请先打开一份主视图。');return}
  if(owner!==model)reset();
  if(dialog?.open)return;
  owner=model;
  const el=document.createElement('dialog');
  dialog=el;el.className='rev-dialog';el.setAttribute('aria-label','内部改版核对');
  el.addEventListener('close',()=>{if(dialog===el)close()},{once:true});
  document.body.append(el);
  try{
   finish=startSession(el,{model,initial:snapshot,loadReference,disposeReference,choose,notify,close});
   el.showModal();
  }catch(e){close();throw e}
 }
 return {open,reset};
}
