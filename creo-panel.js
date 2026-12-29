import {createCreoCatalog,loadCreoGeometry,issueText,relativePath,isCreo,checkCompanion,mergeCreoFiles,sameOccurrence} from './creo.js';
import {rememberCreoOrigin,reopenCreoOrigin,restoreCreoSelection,faceRejection,unitPathNote} from './creo.js';
import {outlineMode,outlineVolume,outlineFor} from './creo-outline.js';
import {fold} from './creo-native.js';
import {createCreoView} from './creo-view.js';
import {countTransferable,prepareCreoTransfer} from './creo-transfer.js';
import {esc,decorate} from './ui.js';

const qty=n=>n.toLocaleString('zh-CN');
const numeric=n=>Number.isFinite(n)?n.toLocaleString('zh-CN',{maximumSignificantDigits:6}):'—';
const size=n=>n<1048576?Math.ceil(n/1024)+' KB':(n/1048576).toFixed(2)+' MB';
const sourceLabel=g=>g?.type==='asm'?'装配':g?.type==='ol'?'OL':'零件';
const include=f=>isCreo(f)||/\.(?:step|stp|glb)$/i.test(f.name);
const flat=s=>String(s).replace(/[\x00-\x1f\u007f\u202a-\u202e\u2066-\u2069]/g,' ');
const safe=s=>esc(flat(s));
const label=(k,s)=>'<div><dt>'+esc(k)+'</dt><dd>'+safe(s)+'</dd></div>';
const codeName=(n,parent)=>n.name+(parent?'  /  '+parent.name:'');
const match=(query,value)=>!query || fold(value).includes(query);
const height=34;
const hasMissing=entry=>['missing','ambiguous','duplicate','family'].includes(entry.reason);

const template=String.raw`
<div class="cp-top">
  <strong>Creo 原件</strong><span class="cp-local">仅本机</span>
  <button class="cp-focus" data-act="files" data-icon="folder" title="切换顶层装配或零件"><b data-ref="name">选择图纸</b> ▾</button>
  <button data-act="transfer" class="primary" hidden>主视图测算</button>
  <button data-act="add" class="outlined">补选文件</button>
  <button data-act="folder" class="primary" data-icon="folder">打开目录</button>
  <a href="./creo-guide.html" target="_blank" rel="noopener">说明 ↗</a>
  <button data-act="close" class="cp-close" data-icon="close" aria-label="关闭原件预览"></button>
  <input hidden type="file" multiple data-ref="input">
  <input hidden type="file" multiple webkitdirectory data-ref="folderInput">
</div>
<div class="cp-body">
  <section class="cp-left">
    <div class="cp-tabs">
      <button data-tab="tree" class="on">装配树</button>
      <button data-tab="issues">待核 <span data-ref="issuesCount"></span></button>
      <button data-tab="files">目录 <span data-ref="fileCount"></span></button>
    </div>
    <div class="cp-filters">
      <input data-ref="filter" type="search" placeholder="搜索成员或保存序号" aria-label="搜索目录或成员" autocomplete="off" spellcheck="false">
      <div class="cp-labels">
        <span data-ref="result"></span><button data-act="bulk" hidden>勾选结果</button>
        <button data-act="roots" hidden title="按导入时的引用关系筛选顶层装配">仅顶层候选</button>
        <button data-act="unfold" title="展开全部层级">展开</button>
        <button data-act="export" hidden>保存待核单</button>
      </div>
    </div>
    <div class="cp-tree" data-ref="list" role="list" aria-label="原件与装配成员"><div data-ref="inner"></div></div>
    <div class="cp-selection">
      <span data-ref="selection">未选零件</span><button data-act="clear">清选</button>
      <button data-act="fit">聚焦</button>
      <button data-act="isolate" class="primary">只看所选</button>
      <button data-act="hide">隐藏</button>
      <button data-act="all">显示全部</button>
    </div>
  </section>
  <section class="cp-middle">
    <div class="cp-tools">
      <button data-mode="select" class="on" title="点零件联动装配树，点直边读长度，点圆弧读直径">选取 · 量边</button>
      <button data-mode="distance" title="吸附一条边的端点或显示线上的最近点">两点距</button>
      <button data-mode="center" title="依次点两条圆弧">圆心距</button>
      <button data-act="erase">清量测</button>
      <span></span>
      <button data-act="section">裁剪</button><button data-act="shading" hidden>切线框</button>
      <button data-act="detail" title="显示全部已解析边线，大装配可能较慢" hidden>完整边线</button>
    </div>
    <div class="cp-clip" data-ref="clip" hidden>
      <select data-ref="axis" aria-label="裁剪方向"><option value="x">X</option><option value="y">Y</option><option value="z">Z</option></select>
      <input type="range" min="0" max="100" value="50" data-ref="depth" aria-label="裁剪位置">
      <span data-ref="percent">50%</span><button data-act="reverse">反向</button>
      <small>仅裁剪显示，不生成剖面。</small>
    </div>
    <div class="cp-stage" data-ref="stage">
      <canvas aria-label="可旋转的三维显示记录" data-ref="canvas"></canvas>
      <svg data-ref="overlay" aria-hidden="true"></svg>
      <div class="cp-orient">
        <button title="适配当前可见零件" data-act="viewfit" data-icon="fit">适配</button>
        <button data-orient="iso">等轴</button><button data-orient="front">前</button><button data-orient="top">上</button><button data-orient="right">右</button>
      </div>
      <div class="cp-measure" data-ref="measure" hidden></div>
      <div class="cp-empty" data-ref="empty">
        <strong data-ref="emptyTitle">选择 Creo 原件或装配目录</strong>
        <span data-ref="emptyText">可选择 .prt、.asm 及带数字保存序号的文件。查看总装时请带齐子件。</span>
        <button data-act="add" class="primary">选择原件</button>
      </div>
      <div class="cp-busy" data-ref="busy" hidden>
        <strong data-ref="task"></strong><progress data-ref="bar"></progress>
        <button data-act="cancel">停止本次读取</button>
      </div>
      <span data-ref="lod" class="cp-lod" hidden>总览已简化，聚焦查看细节</span>
    </div>
    <div class="cp-tip" data-ref="tip"></div>
  </section>
  <section class="cp-right" data-ref="details" aria-label="原件信息与配套图纸">
    <h3>文件保存信息</h3>
    <p>可查看原件边线、装配位置、单位与材料。部分零件可生成带边着色的闭合网格，勾选后转到主视图测算。</p>
  </section>
</div>
<div class="cp-confirm" data-ref="confirm" hidden role="alertdialog" aria-label="核对原件测算范围">
  <div>
    <h3 tabindex="-1" data-ref="confirmHeading">核对主视图范围</h3>
    <p data-ref="transferScope"></p>
    <section data-ref="moduleSummary" class="cp-modules" hidden aria-label="按模块核对转入范围"></section>
    <ul data-ref="transferIssues"></ul>
    <p class="cp-muted">按原件曲面生成的闭合网格可用于初步测量和测算。请复核单位、材料与工程版本。未通过核对的几何不计入此次范围。</p>
    <div class="cp-actions"><button data-act="stay" class="outlined">返回预览</button><button data-act="continue" class="primary">在主视图打开</button></div>
  </div>
</div>
<div class="cp-status">
  <span data-ref="status" role="status">主图保持原状</span>
  <button data-act="issues" hidden></button>
  <button data-act="fill" title="核对同名 STEP。仅在此次转入主视图时补充闭合几何，原件预览和内部明细保持不变。" hidden>同名 STEP 补面</button>
  <button data-act="coverage" title="导出全部装配层级和当前测算范围，含原件名称与实例路径，仅供内部核对" hidden>内部明细 CSV</button>
  <button data-act="ledger" title="按缺件、材料、保存外形和同位项筛选，可打印单条核对明细。含内部名称。" hidden>询价核对 HTML</button>
  <button data-act="inquiry" title="按勾选范围逐件核对原件外形、材料字段与未转原因。含原件名称，仅供内部使用。" hidden>询价核对 CSV</button>
  <span data-ref="accuracy" class="cp-accuracy">只读预览 · 参考量测</span>
</div>
`;

export async function showCreo(input,{openFile,openMeshes,notify,originRef}={}){
  if(document.querySelector('dialog.cp-dialog[open]'))return;
  const modal=document.createElement('dialog');
  modal.className='cp-dialog';
  modal.setAttribute('aria-label','Creo 原件和装配预览');
  modal.innerHTML=template;document.body.append(modal);decorate(modal);
  const ref=k=>modal.querySelector('[data-ref="'+k+'"]');
  const action=k=>modal.querySelector('[data-act="'+k+'"]');
  const r=Object.fromEntries([...modal.querySelectorAll('[data-ref]')].map(el=>[el.dataset.ref,el]));
  const ui=new AbortController();
  const listen=(el,event,fn)=>el.addEventListener(event,fn,{signal:ui.signal});
  const note=message=>{r.status.textContent=message};
  let catalog,graph,preview,view,active,root,job=null,source=[],thumbnail,version=0,phase=0,renderError='';
  let transfer=null,picking=false,rootsOnly=false,circleTask=null;
  const circleCache=new WeakMap();
  let tab='tree',filtered=[],query='',collapsed=new Set(),hidden=new Set(),selection=new Set(),drawable=new Set();
  let checks=[],visible=[],ready=false,selectionCount=0,mode='select',reverse=false,detail=false,shaded=true,alternate=null;
  const listObserver=new ResizeObserver(()=>paintRows());
  listObserver.observe(r.list);
  const cleanup=()=>{
    circleTask?.abort();
    ++phase;++version;
    job?.abort();ui.abort();listObserver.disconnect();view?.dispose();
    if(thumbnail)URL.revokeObjectURL(thumbnail);
    modal.remove();
  };
  function close(){
    if(modal.open)modal.close();
    cleanup();
  }
  listen(modal,'close',cleanup);
  listen(modal,'cancel',e=>{
    e.preventDefault();
    if(job)stop();
    else if(!r.confirm.hidden)releaseTransfer();
    else if(!picking)close();
  });
  modal.showModal();
  function displayMode(next){
    mode=next;
    view?.setMode(next);
    for(const btn of modal.querySelectorAll('[data-mode]'))btn.classList.toggle('on',next===btn.dataset.mode);
    r.tip.textContent=next==='center'?'依次点两条圆弧，量两圆心的三维间距。':next==='distance'?
      '依次点两处。优先吸附端点，其他位置按显示线段取点。':
      '拖动旋转 · 滚轮缩放 · 右键平移 · 点边读数 · Alt 再点穿选 · 勾选多个成员后单看';
  }
  displayMode('select');
  function stop(){
    job?.abort();++phase;job=null;releaseTransfer();
    note('已停止读取，原图未切换。');
    if(!ready)empty('已停止读取','重新选择原件，或从目录中选取其他模型。');
  }
  function interlock(){
    const locked=!!job || !!transfer || picking;
    for(const el of modal.querySelectorAll('.cp-left,.cp-right,.cp-orient,.cp-tools,.cp-status,.cp-clip,.cp-empty,[data-ref="canvas"]'))el.inert=locked;
    for(const el of modal.querySelectorAll('.cp-top input,.cp-top button:not(.cp-close)'))el.disabled=locked;
    action('close').disabled=picking || !!transfer;
    r.busy.hidden=!job;
    modal.setAttribute('aria-busy',String(!!job));
  }
  function begin(){
    job?.abort();job=new AbortController();const signal=job.signal,id=++phase;
    interlock();r.bar.removeAttribute('value');
    return {signal,id};
  }
  function finish(id){
    if(id!==phase || !job)return;
    job=null;interlock();
    const card=r.details.querySelector('[data-outline]');
    if(card && active && preview)card.outerHTML=outlineCard(preview.records.get(active.group));
  }
  function progress(text,done,total){
    r.task.textContent=text+(total?'   '+qty(done)+' / '+qty(total):'');
    if(total){r.bar.max=total;r.bar.value=done}
    else r.bar.removeAttribute('value');
  }
  function empty(title,text){
    r.empty.hidden=false;r.emptyTitle.textContent=title;r.emptyText.textContent=text;
  }
  function reportError(err){
    if(ui.signal.aborted || err?.name==='AbortError')return;
    const msg=err?.message||'文件读取失败。';
    note(msg);
    if(!ready)empty('暂时无法预览',msg);
  }
  function clearImage(){
    circleTask?.abort();
    version++;if(thumbnail)URL.revokeObjectURL(thumbnail);thumbnail=null;
    alternate=null;
  }
  async function load(files,replace=true,preferred=null){
    if(job || transfer || picking || ui.signal.aborted)return;
    const {signal,id}=begin();
    try{
      note('正在核对目录和保存序号…');
      progress('正在核对目录和保存序号');
      let chosen=[];
      for(const file of files||[]){
        if(!include(file))continue;
        if(chosen.length>=30000)throw Error('目录超过 30,000 份相关文件，请单选目标子目录。');
        chosen.push(file);
      }
      if(!chosen.length){note('请选择 Creo 原件、OL 显示件或配套图纸。');return}
      if(!replace && catalog && ready && chosen.every(f=>!isCreo(f))){
        if(catalog.files.length+chosen.length>30000)throw Error('相关文件过多，请缩小范围。');
        catalog.addCompanions(chosen);source=catalog.files.slice();
        await showProperties(active||graph.nodes[0]);
        note('已补选配套图纸，保留当前版本、勾选和视角。请在右侧核对名称。');
        return;
      }
      if(!replace)chosen=await mergeCreoFiles(source,chosen,{signal});
      const next=await createCreoCatalog(chosen,{signal,prior:replace?null:catalog,progress:(i,n)=>progress('正在识别装配成员',i,n)});
      signal.throwIfAborted();
      if(!next.groups.length){
        note('此处适合打开 Creo 文件。可将 STEP 或 GLB 直接拖入主窗口。');return;
      }
      catalog=next;source=chosen;
      r.fileCount.textContent=qty(next.groups.length);
      const prior=preferred?next.groups.filter(g=>fold(g.file.name)===fold(preferred)):null;
      const previous=!replace && root && next.groups.find(g=>g.options.some(o=>o.file===root.file));
      await openRoot(previous || (prior?.length===1?prior[0]:next.roots[0]),{signal,id});
    }catch(e){if(!signal.aborted)reportError(e)}
    finally{finish(id)}
  }
  async function openRoot(n,existing=null,highlight=null,returnRef=null){
    if(!n)return;
    const {signal,id}=existing||begin();
    try{
      note('正在刷新原件树和显示范围…');
      progress('正在建立装配树');
      action('issues').hidden=true;action('issues').textContent='';
      r.issuesCount.textContent='';r.accuracy.textContent='只读预览';
      r.measure.hidden=true;r.lod.hidden=true;
      r.selection.textContent='';r.result.textContent='';
      checks=[];visible=[];selectionCount=0;
      action('transfer').hidden=true;action('coverage').hidden=true;action('inquiry').hidden=action('ledger').hidden=true;action('fill').hidden=true;
      root=n;ready=false;active=null;clearImage();view?.reset();preview=null;graph=null;
      selection.clear();hidden.clear();drawable.clear();r.list.scrollTop=0;filtered=[];r.inner.replaceChildren();
      r.empty.hidden=true;r.details.replaceChildren();r.name.textContent=flat(n.file.name);
      r.clip.hidden=true;action('section').classList.remove('on');
      action('reverse').classList.remove('on');reverse=false;
      r.depth.value='50';r.percent.textContent='50%';r.axis.value='x';
      displayMode('select');
      const next=await catalog.graph(n,{signal});
      signal.throwIfAborted();graph=next;
      collapsed=new Set(next.nodes.filter(node=>node.depth>0 && node.children.length && next.nodes.length>110).map(n=>n.id));
      active=sameOccurrence(next.nodes[0],highlight)||next.nodes[0];
      showProperties(active);
      chooseTab('tree');
      const data=await loadCreoGeometry(catalog,next,{signal,progress:(done,total)=>progress('正在读取三维显示记录',done,total)});
      signal.throwIfAborted();
      preview=data;ready=true;action('coverage').hidden=false;action('inquiry').hidden=action('ledger').hidden=false;action('fill').hidden=!openMeshes;
      action('shading').hidden=!data.visible.some(it=>it.data.triangles&&it.data.segments);
      r.accuracy.textContent=data.qualified?'已核对 '+qty(data.qualified)+' 处曲面 · 参考量测':'显示数据 · 参考量测';
      r.issuesCount.textContent=data.issues.length?qty(data.issues.length):'';
      action('issues').hidden=!data.issues.length;
      const omitted=data.issues.filter(hasMissing).reduce((t,i)=>t+i.count,0);
      action('issues').textContent=(omitted?'缺件或重名 '+qty(omitted)+' 处 · ':'')+qty(data.issues.length)+' 项待核';
      drawable=new Set(data.visible.map(r=>r.node.id));
      const restored=returnRef?restoreCreoSelection(returnRef,next,drawable):null;
      if(restored)({selection,hidden,active}=restored);
      if(data.visible.length && !renderError){
        try{
          if(!view)view=createCreoView({canvas:r.canvas,stage:r.stage,svg:r.overlay,
            onPick:pick,
            onMeasure:text=>{r.measure.hidden=!text;r.measure.textContent=text},
            onStats:stats=>{
              r.lod.hidden=!stats.reduced;
              action('detail').hidden=!stats.complex;
              if(preview)r.selection.textContent='已选 '+qty(selectionCount)+' · 可见 '+qty(stats.displayed);
            }
          });
          view.setData(data);view.setDetail(detail);view.setShading(shaded);
        }catch(e){renderError='三维显示未启动，请检查浏览器的 WebGL 2 图形加速。'}
      }
      if(data.visible.length && !renderError)r.empty.hidden=true;
      else{
        const item=data.records.get(root);
        const why=root.duplicate?'请选择明确的保存序号和文件。':renderError||item?.message||
          (root.type==='asm' && omitted?'请补选缺少的原件或打开包含所有子件的目录。':
           '可查看保存信息和缩略图。实体测量请打开相应 STEP。');
        empty('当前没有可显示的三维数据',why);
      }
      const types=next.unique.filter(g=>g.options.length>1).length;
      const title=(catalog.roots.length>1?'已列出 '+qty(catalog.roots.length)+' 个顶层候选 · ':'')+
        qty(next.nodes.length)+' 个节点 · '+qty(drawable.size)+' 处可显示'+
        (types?' · '+qty(types)+' 份有多次保存':'')+(next.truncated?' · 超出层级容量，已截断':'');
      note(restored?'已返回原件 · 恢复勾选 '+qty(selection.size)+' 处'+
        (restored.missed?' · '+qty(restored.missed)+' 处未恢复，请重新核对':'')+' · '+title:title);
      showProperties(active);
      sync();refresh();reveal(active);
      if(restored && data.visible.length && !renderError)view?.fit(selection.size?selection:null);
    }catch(e){if(!signal.aborted)reportError(e)}
    finally{finish(id)}
  }
  function companionTools(n){
    const companions=catalog.companions(n);
    if(!companions.length)return '<div class="cp-box cp-pair"><b>配套实体与显示模型</b>'+
      '<small>可一起选择同名 STEP 或 GLB。需要材料测算时，优先选择含实体的 STEP。</small>'+
      '<button data-act="add" class="outlined">补选配套图纸</button></div>';
    alternate=companions;
    const choose=companions[0].ambiguous;
    const select=companions.map((row,i)=>'<option value="'+i+'">'+safe(relativePath(row.file))+'</option>').join('');
    return '<div class="cp-box cp-pair"><b>配套实体与显示模型</b>'+
      '<select data-choice="companion" aria-label="选择配套图纸">'+
      (choose?'<option value="">需核对，请手动选择</option>':'')+select+'</select>'+
      '<small data-companion-note role="status">'+safe(choose?companions[0].warnings.join('、')+'。请核对名称和版本。':companions[0].note)+'</small>'+
      '<button data-act="pair" class="primary" '+(choose||!openFile?'disabled':'')+'>打开配套图纸</button></div>';
  }
  function selectedCompanion(){
    const value=r.details.querySelector('[data-choice="companion"]')?.value;
    return value?alternate?.[Number(value)]:null;
  }
  async function openCompanion(){
    const selected=selectedCompanion(),k=version;
    if(!selected || !openFile || job || transfer)return;
    const button=r.details.querySelector('[data-act="pair"]'),message=r.details.querySelector('[data-companion-note]');
    if(!button || !message)return;
    button.disabled=true;
    try{
      await checkCompanion(selected.file);
      if(ui.signal.aborted || k!==version || selectedCompanion()!==selected || job || transfer)return;
      close();
      Promise.resolve().then(()=>openFile(selected.file)).catch(e=>notify?.(e.message||'配套图纸无法打开。'));
    }catch(e){
      if(k===version && selectedCompanion()===selected){
        message.textContent=e.message||'无法核对配套图纸文件头，请另选。';
        message.classList.add('cp-warn');
      }
    }finally{
      if(k===version && selectedCompanion()===selected)button.disabled=false;
    }
  }

  function offerCircleReview(n,item){
    const g=item?.data,info=item?.info;
    if(n.type!=='prt' || !g || g.skipped || !info?.verified ||
       info.units?.source!=='active' || info.units.conflictingLength || info.units.conflictingMass ||
       !info.index?.get('CGFPersistTable')?.check)return '';
    let arcs=0;
    for(const kind of g.kinds||[])if(kind===1 && ++arcs===2)
      return '<details class="cp-bounds" data-review-circles><summary>成对圆轮廓 · 展开核对</summary><div aria-live="polite"></div></details>';
    return '';
  }
  function circleCard(result){
    const {seen,used,complete,paired,matched,groups}=result;
    const metric=n=>n>0 && n<.0005?'小于 0.001':n.toLocaleString('zh-CN',{minimumFractionDigits:3,maximumFractionDigits:3});
    let html='<div class="cp-box"><p>读取 '+qty(seen)+' 段圆弧。'+qty(used)+' 段组成 '+qty(complete)+' 个完整圆。'+
      (seen>used?'余下 '+qty(seen-used)+' 段不计。':'')+'</p>'+
      '<small>零件局部坐标，尺寸为近似值。多层、同轴多径、重复和未闭合轮廓不配对。</small>';
    for(const g of groups.slice(0,12)){
      html+='<dl>'+label('轮廓对',g.axis+' 方向 · '+qty(g.count)+' 对')+
        label('直径',metric(g.diameter)+' mm')+label('平面间距',metric(g.distance)+' mm')+
        (g.pitch!=null?label('中心距','最近 '+metric(g.pitch)+' mm'):'')+'</dl>';
    }
    if(groups.length>12)html+='<small>共 '+qty(groups.length)+' 组，按数量列前 12 组。</small>';
    if(matched)html+='<small>其中 '+qty(matched)+' 对的轴线、半径和轴向范围另有相符的可见圆柱面记录。</small>';
    if(!paired)html+='<small>未核对到符合条件的成对轮廓，实际结构仍需查图。</small>';
    html+='<small>轮廓可能分属不同实体。请核实是凸台、盲底、圆角连接还是贯通结构。配对数量不能当作孔数或直接报价。</small></div>';
    return html;
  }
  r.details.addEventListener('toggle',async e=>{
    const box=e.target;
    if(!box.matches?.('[data-review-circles]') || !box.isConnected || !box.open || box.dataset.read)return;
    const container=box.querySelector('div'),n=active?.group,item=preview?.records.get(n),k=version;
    if(!item || !container || !n)return;
    box.dataset.read='1';
    const controller=new AbortController();
    circleTask?.abort();circleTask=controller;
    const {signal}=controller;
    try{
      container.textContent='正在核对圆弧端点和所在平面…';
      let result=circleCache.get(item);
      if(!result){
        const {inspectCircles}=await import('./creo-circles.js');
        signal.throwIfAborted();
        result=await inspectCircles(n,item.info,{signal});
        signal.throwIfAborted();
        circleCache.set(item,result);
      }
      if(k===version && box.isConnected){
        box.querySelector('summary').textContent='成对圆轮廓 · '+qty(result.paired)+' 对';
        container.innerHTML=circleCard(result);
      }
    }catch(error){
      if(!signal.aborted && k===version){
        container.textContent=error?.message||'当前原件无法核对圆弧。';
        delete box.dataset.read;
      }
    }finally{if(circleTask===controller)circleTask=null}
  },{capture:true,signal:ui.signal});


  function outlineCard(item){
    const outline=outlineFor(item);
    if(!outline)return '';
    const volume=outlineVolume(outline);
    return '<div class="cp-box" data-outline><b>实体保存外形 · '+outline.axes+' 轴相符</b>'+
      '<small>零件局部坐标 · X、Y、Z 轴 · mm</small><dl>'+
      outline.dimensions.map((v,i)=>label('XYZ'[i]+' 方向',v==null?'未核对':numeric(v))).join('')+
      (volume?label('记录框',numeric(volume)+' cm³'):'')+'</dl>'+
      '<small>与可见边线核对。'+safe(outlineMode[outline.mode])+'。相符轴的单侧最大差 '+numeric(outline.gap)+' mm。</small>'+
      (outline.meshGap!=null?'<small>另经标准网格复核，单侧最大差 '+numeric(outline.meshGap)+' mm。</small>':'<small>仅按边线核对，未复核标准网格。</small>')+
      '<small>记录框与主视图实测分开列示。曲面可能超出边线，不能据此估重或下料。</small></div>';
  }

  async function showProperties(node){
    clearImage();
    const k=version;
    const n=node.group;
    const heading='<div class="cp-eyebrow">'+(node.parent?'选中成员':'当前图纸')+'</div><h3>'+safe(node.name)+'</h3>';
    const parent=node.parent;
    let tools='';
    if(node.match && node.ref.id!=null && !node.ref.duplicateId && (node.match.matches.length>1 || node.match.linked) && !node.ref.family){
      const options=node.match.matches.map(v=>'<option value="'+v.id+'" '+(v===n && node.match.linked?'selected':'')+'>'+safe(relativePath(v.file))+'</option>').join('');
      tools+='<div class="cp-box"><b>引用目录</b><select data-choice="reference" aria-label="选择成员引用目录"><option value="">按同目录优先</option>'+options+'</select><small>仅影响当前父装配中这条成员引用。</small></div>';
    }
    if(node.ref?.id!=null){
      const path=[];for(let part=node;part?.ref;part=part.parent)path.unshift(part.ref.id);
      tools+='<div class="cp-muted">成员路径　'+safe(path.join(' / '))+'</div>';
    }
    if(node.samePlace)tools+='<p class="cp-warn">不同引用落在相同位置。请核对装配表示，避免重复计数。</p>';
    if(parent)tools+='<div class="cp-muted cp-path">上级 · '+safe(parent.name)+'</div>';
    if(node.unitPath)tools+='<p class="cp-warn">'+safe(unitPathNote[node.unitPath])+'</p>';
    if(node.match?.otherFolder)tools+='<p class="cp-warn">引用另一个目录，请核对对应关系。</p>';
    if(node.match?.alias)tools+='<p class="cp-muted">已核对文件名转义与原件内部名称。</p>';
    if(node.ref?.family)tools+='<p class="cp-warn">族表基件 '+safe(node.ref.family)+' 不能直接代替该实例。</p>';
    const issues=node.issues.map(issue=>issueText[issue]).join(' · ');
    if(issues)tools+='<p class="cp-warn">'+safe(issues)+'</p>';
    if(n?.type==='asm' && node.issues.includes('incomplete') && !node.children.length){
      tools+='<p class="cp-warn">未读出成员和放置位置，下级件数未知。请核对原装配版本或补充受控 STEP。</p>';
    }
    if((!parent || node.issues.includes('incomplete')) && catalog.asm.length && catalog.roots.some(g=>g!==root)){
      tools+='<button class="outlined cp-block" data-act="browseRoots" title="在目录中单独打开，不自动替换当前装配成员">查看其他顶层候选</button>';
    }
    if(!n || node.match?.status==='ambiguous'){
      r.details.innerHTML=heading+tools+'<p>请选择正确的装配目录或补选原件。</p><button data-act="add" class="outlined">补选文件</button>';
      return;
    }
    const versions=n.options.map(({file,version},i)=>'<option value="'+i+'" '+(n.choice===i?'selected':'')+'>'+safe((version?'序号 '+version:'无序号')+' · '+size(file.size)+' · 第 '+(i+1)+' 份')+'</option>').join('');
    if(n.options.length>1){
      tools+='<div class="cp-box"><b>保存序号</b><select data-choice="iteration" aria-label="选择保存序号"><option value="-1">'+
        (n.duplicate?'同序号重名，请选择':'自动 · '+safe(n.options[0].version||'无序号'))+'</option>'+versions+
        '</select><small>自动按数字选择最新保存。手动选择会影响此原件的全部实例。</small></div>';
    }
    if(n!==root)tools+='<button class="outlined cp-block" data-act="asRoot">单独打开该原件</button>';
    const path=relativePath(n.file);
    tools+='<div class="cp-muted cp-path" title="'+safe(path)+'">'+safe(path)+'</div>';
    const item=preview?.records.get(n);
    const pair=n.duplicate?'':companionTools(n);
    const showFirst=!item?.data && !node.children.length;
    r.details.innerHTML=heading+tools+(showFirst?pair:'');
    if(n.duplicate)return;
    try{
      const info=await catalog.read(n);
      const props=info.verified?await catalog.properties(n).catch(()=>({})):{};
      if(k!==version)return;
      let html='';
      if(props.thumbnail){
        thumbnail=URL.createObjectURL(props.thumbnail);
        html+='<details class="cp-thumb" '+(!item?.data && !node.children.length?'open':'')+'><summary>保存时的缩略图</summary><img alt="原件缩略图" src="'+esc(thumbnail)+'"></details>';
      }
      if(!info.verified)html+='<p class="cp-warn">文件头或模型类型不符，无法读取原生数据。</p>';
      if(info.isOL)html+='<p>OL 显示数据以米记录，预览统一换算为毫米。</p>';
      if(item?.message)html+='<p class="cp-warn">'+safe(item.message)+'</p>';
      const u=info.units;
      html+='<dl>'+label('类型',sourceLabel(n)+' · '+size(n.file.size))+
        (n.version?label('保存序号',n.version):'')+
        (info.build?label('Creo',info.build):'')+
        (n.type==='asm'?label('直接成员',!info.complete && !info.rows.length?'未知':info.rows.length+' 个'+(!info.complete?' · 待核':'')):'')+
        (item?.data?label('三维显示',qty(item.data.edges)+' 条边'+(item.data.triangles?' · '+qty(item.data.triangles)+' 面片':'')):'')+
        (!info.isOL?label('原件单位',[u?.length,u?.mass].filter(Boolean).join(' / ')||'未确认'):'')+
        (n.type==='prt'?label('材料字段',props.material||'无可核对值'):'')+'</dl>';
      if(u?.conflictingLength || u?.conflictingMass)
        html+='<p class="cp-warn">属性值 '+safe([u.conflictingLength,u.conflictingMass].filter(Boolean).join(' / '))+
          ' 与模型单位定义冲突。预览采用已核对比例的模型定义。</p>';
      if(u?.source==='attribute')html+='<p class="cp-muted">仅取得单位属性，未读到独立换算定义。</p>';
      const solid=item?.data?.solid;
      if(solid){
        html+='<div class="cp-box cp-verified"><b>原生曲面 · 闭合网格</b><small>'+
          safe(solid.families.join('、'))+' · '+qty(solid.surfaceCount)+' 个原生面'+
          (solid.legacy3?' · 早期平面记录逐边核对':'')+'</small><dl>'+
          label('网格体积',numeric(solid.mm3)+' mm³')+label('表面积',numeric(solid.mm2)+' mm²')+
          (solid.mixed?label('双向校对',qty(solid.mixed.verifiedEdges)+' 条实体边'):'')+
          (solid.islandFaces?label('多区平面',qty(solid.islandFaces)+' 个'):'')+
          (solid.gap>=.0001?label('最大接缝差',(solid.gap*1000).toFixed(3)+' µm'):'')+
          (solid.polylineBound?label('双向边线复核','≤ '+numeric(solid.polylineBound*1000)+' µm'):'')+
          (solid.volumeError!==null?label('体积偏差',numeric(solid.volumeError*100)+'%'):'')+
          '</dl><small>按原件曲面离散估算。'+(solid.volumeError!==null?'偏差以历史导入校验值为基准。':'')+
          (solid.gap>=.0001?'相邻曲面的记录有微差，网格沿同一原生边连接。':'')+
          (solid.smoothSplits?'同圆柱面内部的分割线不算外部轮廓。':'')+
          (solid.mixed?'仅计可见实体，'+qty(solid.mixed.references)+' 个独立参考面或无主记录不计入。':'')+
          (solid.rebalanced?'保留原边界，已重排狭长平面内的三角面。':'')+
          (solid.aligned?'已按原始边界核对多孔平面。':'')+
          (solid.revolved?'单件或小装配按原始锥面与回转曲线重建，已核对边线与母线积分。没有原件历史物性，只作网格估算。':'')+
          (solid.adaptive?'圆角采用加密采样，并与历史体积和面积复核。':'')+
          (solid.optimized?'重复件按轻量密度预览，单件转入时重读标准密度。':'')+
          '请用受控图纸复核。</small></div>';
      }else if(item?.data?.rejected==='sphere-preview'){
        html+='<p class="cp-warn">已读取闭合球面，缺少独立边线和历史校验值。只作位置和形状预览，不转入测算。</p>';
      }else if(item?.data?.rejected==='section-integrity'){
        html+='<p class="cp-warn">原生曲面记录未通过长度或校验核对。只保留可读的三维显示记录，请使用受控图纸复核。</p>';
      }else if(item?.data?.rejected==='touching'){
        html+='<p class="cp-warn">不同顶点在显示网格中重合，可能存在共边接触。保留着色预览，不计入体积和重量，请在原图检查。</p>';
      }else if(n.type==='prt' && item?.data?.segments){
        const why=faceRejection[item.data.rejected]||'未取得通过核对的闭合曲面';
        html+='<p class="cp-muted">当前显示原件三维边线。'+safe(why)+'，不能按边线计体积。可在底栏查看「同名 STEP 补面」条件。</p>';
      }
      html+=outlineCard(item)+offerCircleReview(n,item);
      if(props.mass){
        html+='<div class="cp-box"><b>原件保存的物性</b><dl>'+label('质量',numeric(props.mass.grams)+' g')+
          label('体积',numeric(props.mass.mm3/1000)+' cm³')+label('表面积',numeric(props.mass.mm2/100)+' cm²')+
          '</dl><small>按原件计算时的单位换算。请核对保存日期、材料和版本。</small></div>';
      }else if(n.type==='prt' && !solid && !item?.data?.triangles)html+='<p class="cp-muted">未读到可核对的非零质量和体积。线框无法计算实体物性。</p>';
      const validation=info.validation;
      if(validation){
        const warn=validation.caution || node.issues.includes('validation') || node.issues.includes('envelope');
        html+='<div class="cp-box"><b>Creo 历史导入校验</b><dl>'+
          (validation.mm3?label('校验体积',numeric(validation.mm3)+' mm³'):'')+
          (validation.mm2?label('校验面积',numeric(validation.mm2)+' mm²'):'')+
          (validation.originalVolume?label('源体积',numeric(validation.originalVolume)+' mm³'):'')+
          (validation.originalArea?label('源面积',numeric(validation.originalArea)+' mm²'):'')+
          (validation.score?label('原记录',validation.score):'')+'</dl>'+
          (warn?'<p class="cp-warn">单位、包络或历史校验状态需复核。请勿直接据此计价。</p>':'')+
          '<small>按模型长度单位换算。导入时的记录可能早于当前修改，不参与自动测算。</small></div>';
      }
      if(item?.envelope){
        const e=item.envelope,sizes=e.slice(3).map((v,i)=>numeric(v-e[i])).join(' × ');
        html+='<details class="cp-bounds"><summary>整份原件的保存包络</summary><b>'+safe(sizes)+' mm</b><p>可能包含参照几何或隐藏项，不作为下料尺寸。'+
          (node.issues.includes('envelope')?'显示边线超出保存包络，请核对版本或打开 STEP。':'')+'</p></details>';
      }
      if(!showFirst)html+=pair;
      if(k!==version)return;
      r.details.insertAdjacentHTML('beforeend',html);
    }catch(e){if(k===version)reportError(e)}
  }


  function sync(){
    if(!graph)return;
    checks=new Uint32Array(graph.nodes.length+1);
    visible=new Uint32Array(graph.nodes.length+1);
    for(const node of graph.nodes){
      const i=node.id;
      checks[i+1]=checks[i]+Number(selection.has(i));
      visible[i+1]=visible[i]+Number(drawable.has(i));
    }
    selectionCount=selection.size;
    const canTransfer=preview && openMeshes && preview.qualified && countTransferable(graph,preview,selection,hidden);
    action('transfer').hidden=!canTransfer;
    action('transfer').textContent=selectionCount?'测算选件':'主视图测算';
    r.selection.textContent='已选 '+qty(selectionCount)+' · 可见 '+qty(drawable.size-hidden.size);
    for(const key of ['clear','isolate','hide','fit'])action(key).disabled=!selection.size;
    action('all').disabled=!drawable.size;
    view?.sync(selection,hidden);paintRows();
  }
  function status(node){
    const count=visible[node.last+1]-visible[node.id]||0;
    const chosen=checks[node.last+1]-checks[node.id]||0;
    return {count,chosen,all:!!count && chosen===count};
  }
  function chooseTab(next,candidates=false){
    rootsOnly=next==='files' && candidates;
    tab=next;query='';r.filter.value='';r.list.scrollTop=0;
    for(const btn of modal.querySelectorAll('[data-tab]'))btn.classList.toggle('on',btn.dataset.tab===next);
    r.filter.placeholder=next==='tree'?'搜索成员 · 批量勾选':next==='issues'?'筛选待核项目':'按文件名或目录筛选';
    refresh();
  }
  function refresh(){
    if(!catalog)return;
    const nodes=graph?.nodes||[];
    action('roots').hidden=tab!=='files' || !catalog.asm.length;
    action('roots').textContent=rootsOnly?'全部原件':'仅顶层候选';
    action('roots').setAttribute('aria-pressed',String(rootsOnly));
    if(tab==='files'){
      filtered=(rootsOnly?catalog.roots:catalog.choices).filter(n=>match(query,relativePath(n.file)) || (query && n.options.some(o=>match(query,o.file.name))));
      r.result.textContent=rootsOnly?qty(filtered.length)+' 个顶层候选':qty(filtered.length)+' 份原件';
    }else if(tab==='issues'){
      filtered=(preview?.issues||graph?.issues||[]).filter(e=>match(query,e.name+' '+issueText[e.reason]));
      r.result.textContent=qty(filtered.length)+' 项 · 按原因和名称归类';
    }else{
      filtered=[];
      for(let i=0;i<nodes.length;i++){
        const n=nodes[i];
        if(match(query,n.name+' '+(n.group?.file.name||'')))filtered.push(n);
        if(!query && collapsed.has(n.id))i=n.last;
      }
      r.result.textContent=query?'匹配 '+qty(filtered.length)+' 个节点':qty(nodes.length)+' 个节点';
    }
    action('export').hidden=tab!=='issues' || !filtered.length;
    action('unfold').hidden=tab!=='tree'||!!query;
    action('unfold').textContent=collapsed.size?'展开':'折叠';
    action('bulk').hidden=tab!=='tree' || !query || !filtered.length;
    r.inner.style.height=filtered.length*height+'px';
    paintRows();
  }
  function paintRows(){
    if(!filtered.length){
      r.inner.innerHTML='<div class="cp-none">'+(query?'没有匹配结果':tab==='issues'?'当前未识别到待核项':'请选择原件或目录')+'</div>';return;
    }
    const start=Math.max(0,Math.floor(r.list.scrollTop/height)-4);
    const end=Math.min(filtered.length,Math.ceil((r.list.scrollTop+r.list.clientHeight)/height)+4);
    const rows=[];
    for(let i=start;i<end;i++){
      const n=filtered[i];
      let content='',cl='';
      if(tab==='files'){
        cl=n===root?'active':'';
        const title=relativePath(n.file);
        const count=catalog.reach.get(n);
        const tag=rootsOnly && count!=null?'关联 '+qty(count):catalog.score.has(n)?'顶层候选':sourceLabel(n);
        const explanation=rootsOnly?'按已确认的目录关系，关联的不同下级原件数。单独打开，不自动并入其他装配。':'';
        const text=n.file.name+(n.folder?'  ·  '+n.folder:'');
        content='<button data-row="open" class="cp-row-name" title="'+safe(title)+'"><span>'+safe(text)+'</span></button><small title="'+explanation+'">'+esc(tag)+'</small>';
      }else if(tab==='issues'){
        content='<button data-row="locate" class="cp-row-name" title="'+safe(n.name)+'"><span>'+safe(n.name)+'</span></button>'+
          '<small class="cp-issue">'+esc(issueText[n.reason])+(n.count>1?' ×'+qty(n.count):'')+'</small>';
      }else{
        const {count,chosen,all}=status(n);
        const on=active===n;
        cl=(on?'active ':chosen?'chosen ':'')+(hidden.has(n.id)?'dimmed':'');
        const title=codeName(n,n.parent);
        const pad=query?0:Math.min(n.depth,5)*11;
        const label=safe(n.name);
        const warn=n.issues.length?'<small class="cp-issue" title="'+safe(n.issues.map(v=>issueText[v]).join(' · '))+'">!</small>':'';
        const icon=n.children.length?'<button data-row="fold" title="展开或折叠" aria-expanded="'+(!collapsed.has(n.id))+'">'+(collapsed.has(n.id)?'▸':'▾')+'</button>':'<i></i>';
        content='<span style="width:'+pad+'px"></span>'+icon+
          '<button data-row="check" class="cp-check" role="checkbox" aria-label="选择 '+label+'" aria-checked="'+(all?'true':chosen?'mixed':'false')+'" '+(!count?'disabled':'')+'>'+(all?'✓':chosen?'−':'')+'</button>'+
          '<button data-row="pick" class="cp-row-name" title="'+safe(title)+'"><span>'+label+'</span></button>'+warn+
          (n.children.length?'<small>'+qty(n.children.length)+'</small>':'');
      }
      rows.push('<div role="listitem" data-index="'+i+'" class="cp-row '+cl+'" style="top:'+(i*height)+'px">'+content+'</div>');
    }
    r.inner.innerHTML=rows.join('');
  }
  function reveal(node){
    if(!node || !graph)return;
    if(tab!=='tree' || (query && !filtered.includes(node)))chooseTab('tree');
    for(let p=node.parent;p;p=p.parent)collapsed.delete(p.id);
    refresh();
    const i=filtered.indexOf(node);
    if(i<0)return;
    const y=i*height;
    if(y<r.list.scrollTop || y+height>r.list.scrollTop+r.list.clientHeight)
      r.list.scrollTop=Math.max(0,y-r.list.clientHeight*.38);
    paintRows();
  }
  function applyRange(node,add){
    for(let id=node.id;id<=node.last;id++)if(drawable.has(id)){
      if(add){selection.add(id);hidden.delete(id)}else selection.delete(id);
    }
  }
  function pick(node,multi=false,focus=false){
    if(!ready)return;
    if(!multi)selection.clear();
    if(node){
      applyRange(node,!(multi && status(node).all));
      active=node;showProperties(active);
      if(!focus)reveal(active);
    }else{active=graph.nodes[0];showProperties(active)}
    sync();
    if(focus){
      view?.clearMeasure();
      if(selection.size && !multi)view?.fit(selection);
      if(!status(node).count)note('这条记录没有可定位的三维边线。可在右侧核对原因或选择配套图纸。');
    }
  }
  function handleRow(event){
    if(job || transfer || picking)return;
    const el=event.target.closest('[data-row]');
    if(!el)return;
    const n=filtered[Number(el.closest('[data-index]')?.dataset.index)];
    if(!n)return;
    switch(el.dataset.row){
      case 'open':openRoot(n);break;
      case 'locate':
        active=n.first;reveal(active);pick(active,false,true);break;
      case 'check':pick(n,true,true);break;
      case 'pick':pick(n,event.shiftKey||event.metaKey||event.ctrlKey,true);break;
      case 'fold':
        if(query){chooseTab('tree');reveal(n);collapsed.delete(n.id)}
        else if(collapsed.has(n.id))collapsed.delete(n.id);else collapsed.add(n.id);
        refresh();break;
    }
  }
  async function exportCoverage(inquiry=false,ledger=false){
    if(!ready || !preview || job || !r.confirm.hidden)return;
    const {signal,id}=begin();
    progress(inquiry?'正在核对原件与询价范围':'正在复核原件覆盖范围');
    try{
      const create=inquiry?(await import('./creo-inquiry.js')).creoInquiry:
        (await import('./creo-coverage.js')).creoCoverage;
      signal.throwIfAborted();
      const {scope,count,blob,stats}=await create(catalog,graph,preview,{
        signal,progress,selection:new Set(selection),hidden:new Set(hidden),shaded,ledger,source:flat(root?.file?.name||'')
      });
      signal.throwIfAborted();
      const url=URL.createObjectURL(blob),a=document.createElement('a');
      a.href=url;a.download=ledger?'Creo-内部询价核对.html':inquiry?'Creo-内部询价核对.csv':'Creo-内部覆盖明细.csv';
      modal.append(a);
      try{a.click()}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
      if(inquiry){
        note('仅供内部 · '+qty(stats.parts)+' 份原件，未转且有三轴参考 '+qty(stats.threeAxes)+
          ' 份，待核引用 '+qty(stats.unresolved)+' 处。');
      }else note('内部明细共 '+qty(count)+' 行，含原件名称。拟转 '+qty(scope.included)+' 处，同位跳过 '+qty(scope.duplicateSkipped)+' 处。');
    }catch(e){
      if(!signal.aborted)reportError(e);
    }finally{
      if(id===phase){finish(id);action(ledger?'ledger':inquiry?'inquiry':'coverage').focus()}
    }
  }

  function exportIssues(){
    if(!preview || tab!=='issues' || !filtered.length)return;
    const lines=['Creo 目录核对记录（含原件名称，仅供内部复核）',
      '目标图纸  '+flat(root.file.name),
      '按所选文件与保存序号核对，未评定发布版本、抑制状态或实际装机数量。',
      '待核事项\t成员名称\t出现次数\t首个上级'];
    for(const entry of filtered)
      lines.push([issueText[entry.reason],flat(entry.name),entry.count,flat(entry.first.parent?.name||'')].join('\t'));
    const url=URL.createObjectURL(new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/plain;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='Creo-内部待核单.txt';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),4000);
  }
  function updateClip(){
    r.percent.textContent=r.depth.value+'%';
    view?.section(r.clip.hidden?'':r.axis.value,r.depth.value,reverse);
  }
  function releaseTransfer(){
    transfer=null;r.confirm.hidden=true;interlock();
  }
  async function requestFills(){
    if(!ready || job || picking || transfer || !openMeshes)return;
    picking=true;interlock();
    let fills=null;
    try{
      const {chooseFills}=await import('./creo-fill.js');
      ui.signal.throwIfAborted();
      fills=await chooseFills({catalog,graph,preview,selection:new Set(selection),hidden:new Set(hidden),signal:ui.signal});
    }catch(e){reportError(e)}
    finally{picking=false;interlock()}
    if(ui.signal.aborted)return;
    if(fills?.size)await prepareTransfer(fills);
    else action('fill').focus();
  }
  function showModules(rows=[]){
    const box=r.moduleSummary;
    box.replaceChildren();box.hidden=!rows.length;
    if(!rows.length)return;
    const absent=rows.filter(row=>!row.included).length,unknown=rows.some(row=>row.unknown);
    const heading=document.createElement('strong');
    heading.textContent=absent?qty(absent)+' 个模块或直属零件组未转入，不能按整机估算':
      rows.some(row=>row.omitted || row.unknown)?'仅部分成员可用于测算':'本次请求的成员已全部纳入';
    heading.classList.toggle('warning',!!absent);
    const legend=document.createElement('div');
    legend.textContent='按模块核对 · 实际转入 / 本次请求。点名称返回原件树。';
    const list=document.createElement('div');list.className='cp-module-list';list.tabIndex=0;
    box.append(heading,legend,list);
    const sorted=rows.slice().sort((a,b)=>Number(!!a.included)-Number(!!b.included));
    const fragment=document.createDocumentFragment();
    for(const item of sorted){
      const row=document.createElement('div'),label=document.createElement('button'),count=document.createElement('b');
      label.type='button';label.className='cp-module-jump';label.dataset.act='moduleJump';
      label.dataset.moduleId=String(item.focusId);label.textContent=item.label;
      label.title=(item.label==='直属零件'?'定位第一处直属零件':'定位到原件树')+'，保留勾选和隐藏状态';
      label.setAttribute('aria-label',item.label+'，'+label.title);
      count.textContent=qty(item.included)+' / '+qty(item.selected);
      row.classList.toggle('absent',!item.included);row.append(label,count);
      const details=[];
      if(item.unknown)details.push('下级件数未知');
      if(item.duplicateSkipped)details.push('同位跳过 '+qty(item.duplicateSkipped));
      if(item.filled)details.push('STEP 补面 '+qty(item.filled));
      if(details.length){
        const detail=document.createElement('small');detail.textContent=details.join(' · ');row.append(detail);
      }
      fragment.append(row);
    }
    list.append(fragment);
    if(unknown){
      const tip=document.createElement('small');
      tip.textContent='未读出下级的装配按一处引用列示，不能视为仅缺一个零件。';
      box.append(tip);
    }
  }
  function jumpToModule(id){
    if(!transfer || job || picking || !Number.isSafeInteger(id))return;
    const row=transfer.scope.moduleSummary.find(x=>x.focusId===id),node=graph?.nodes[id];
    if(!row || node?.id!==id)return;
    releaseTransfer();
    active=node;
    collapsed.delete(node.id);
    if(tab!=='tree' || query)chooseTab('tree');
    reveal(node);
    showProperties(node);
    const ids=new Set();
    for(let i=id;i<=node.last;i++)if(drawable.has(i) && !hidden.has(i))ids.add(i);
    if(ids.size && !renderError)view?.fit(ids);
    const target=r.inner.querySelector('.cp-row.active [data-row="pick"]');
    (target||r.filter).focus({preventScroll:true});
    note((row.label==='直属零件'?'已定位第一处直属零件。':'已定位至原件树。')+
      (row.unknown?'下级件数未知，请核对装配版本和成员表。':ids.size?'':'当前没有可见图形。')+
      '勾选和隐藏状态保持不变。');
  }
  async function prepareTransfer(fills=null){
    if(!ready || job || transfer || picking || !openMeshes)return;
    const {signal,id}=begin();
    progress('正在复核所选范围');
    try{
      const output=await prepareCreoTransfer(catalog,graph,preview,{
        selection:new Set(selection),hidden:new Set(hidden),signal,progress,fills
      });
      signal.throwIfAborted();
      transfer=output;
      const scope=output.scope;
      r.transferScope.textContent=(selection.size?'所选成员':'当前预览')+'共 '+qty(scope.selected)+' 处，'+
        '将打开 '+qty(scope.included)+' 处闭合几何'+(fills?.size?'（同名 STEP 补面 '+qty(scope.filled||0)+' 处）':'')+
        '，跳过 '+qty(scope.omitted)+' 处，其中同件同位 '+qty(scope.duplicateSkipped)+' 处。';
      showModules(scope.moduleSummary);
      r.transferIssues.replaceChildren();
      if(selection.size && graph.issues.length){
        const li=document.createElement('li');
        li.textContent='勾选范围只含可定位的成员。没有图形和位置的装配引用请另查「待核」。';
        r.transferIssues.append(li);
      }
      for(const reason of scope.issues){
        const li=document.createElement('li');li.textContent=reason;r.transferIssues.append(li);
      }
      action('continue').hidden=!output.result;
      r.confirm.hidden=false;
      if(scope.moduleSummary.length){
        r.confirm.firstElementChild.scrollTop=0;
        r.confirmHeading.focus({preventScroll:true});
      }else action(output.result?'continue':'stay').focus();
    }catch(e){
      if(!signal.aborted){releaseTransfer();reportError(e)}
    }finally{finish(id)}
  }
  function command(act){
    switch(act){
      case 'close':close();return;
      case 'transfer':prepareTransfer();return;
      case 'fill':requestFills();return;
      case 'stay':releaseTransfer();return;
      case 'continue':{
        const output=transfer;if(!output?.result || !openMeshes)return;
        Object.defineProperty(output,'originRef',{value:rememberCreoOrigin(catalog,graph,{selection,hidden,active})});
        close();Promise.resolve().then(()=>openMeshes(output)).catch(e=>notify?.(e.message||'原件几何无法打开。'));return;
      }
      case 'cancel':stop();return;
      case 'add':r.input.click();return;
      case 'folder':r.folderInput.click();return;
      case 'files':chooseTab('files');r.filter.focus();return;
      case 'browseRoots':chooseTab('files',true);r.filter.focus();note('请选择要独立打开的原件。关联数仅统计能匹配的不同下级原件，不能作为用量。');return;
      case 'roots':rootsOnly=!rootsOnly;r.list.scrollTop=0;refresh();return;
      case 'issues':chooseTab('issues');return;
      case 'pair':openCompanion();return;
      case 'asRoot':openRoot(active?.group);return;
      case 'shading':shaded=!shaded;view?.setShading(shaded);action(act).textContent=shaded?'切线框':'带边着色';return;
      case 'section':r.clip.hidden=!r.clip.hidden;action(act).classList.toggle('on',!r.clip.hidden);updateClip();return;
      case 'reverse':reverse=!reverse;action(act).classList.toggle('on',reverse);updateClip();return;
      case 'erase':view?.clearMeasure();return;
      case 'detail':detail=!detail;action(act).classList.toggle('on',detail);view?.setDetail(detail);return;
      case 'export':exportIssues();return;
      case 'coverage':exportCoverage();return;
      case 'ledger':exportCoverage(true,true);return;
      case 'inquiry':exportCoverage(true);return;
    }
    if(!ready)return;
    switch(act){
      case 'clear':selection.clear();active=graph.nodes[0];showProperties(active);view?.clearMeasure();sync();break;
      case 'fit':view?.fit(selection);break;
      case 'viewfit':view?.fit(null);break;
      case 'hide':
        for(const id of selection)hidden.add(id);
        selection.clear();sync();break;
      case 'isolate':
        if(!selection.size)return;
        hidden=new Set([...drawable].filter(id=>!selection.has(id)));
        sync();view?.fit(selection);break;
      case 'all':hidden.clear();selection.clear();view?.clearMeasure();sync();view?.fit(null);break;
      case 'bulk':{
        if(tab!=='tree' || !query)return;
        selection.clear();
        let last=-1;
        for(const n of filtered)if(n.id>last){applyRange(n,true);last=n.last}
        sync();if(selection.size)view?.fit(selection);break;
      }
      case 'unfold':
        if(collapsed.size)collapsed.clear();
        else collapsed=new Set(graph.nodes.filter(n=>n.depth&&n.children.length).map(n=>n.id));
        refresh();break;
    }
  }
  listen(r.input,'change',()=>{
    if(r.input.files?.length)load(r.input.files,false,root?.file?.name);
    r.input.value='';
  });
  listen(r.folderInput,'change',()=>{
    if(r.folderInput.files?.length)load(r.folderInput.files,true,root?.file?.name);
    r.folderInput.value='';
  });
  listen(r.list,'scroll',paintRows);
  listen(r.list,'click',handleRow);
  listen(r.axis,'change',updateClip);
  listen(r.depth,'input',updateClip);
  listen(r.filter,'input',()=>{query=fold(r.filter.value.trim());r.list.scrollTop=0;refresh()});
  listen(r.details,'change',async event=>{
    if(job || transfer || picking)return;
    const el=event.target,choice=el.dataset.choice;
    if(choice==='companion'){
      const selected=selectedCompanion();
      const message=r.details.querySelector('[data-companion-note]');
      message.classList.remove('cp-warn');
      message.textContent=selected?.note||'请核对原件类型、目录和实际保存序号。';
      r.details.querySelector('[data-act="pair"]').disabled=!selected || !openFile;
      return;
    }
    if(!active || !['iteration','reference'].includes(choice))return;
    const ticket=begin();
    try{
      const node=active,old=catalog;
      progress('正在切换原件');
      if(choice==='iteration')await old.choose(node.group,Number(el.value),ticket);
      else{
        const target=el.value===''?null:old.groups[Number(el.value)];
        old.mapReference(node.parent.group,node.ref,target);
      }
      ticket.signal.throwIfAborted();
      if(!ui.signal.aborted && old===catalog)await openRoot(root,ticket,node);
    }catch(e){if(!ticket.signal.aborted)reportError(e)}
    finally{finish(ticket.id)}
  });
  listen(modal,'click',event=>{
    const el=event.target.closest('button');if(!el || el.disabled)return;
    if(picking || job && !['cancel','close'].includes(el.dataset.act) ||
      transfer && !['stay','continue','moduleJump'].includes(el.dataset.act))return;
    if(el.dataset.act==='moduleJump')jumpToModule(Number(el.dataset.moduleId));
    else if(el.dataset.tab)chooseTab(el.dataset.tab);
    else if(el.dataset.mode)displayMode(el.dataset.mode);
    else if(el.dataset.orient)view?.fit(selection,el.dataset.orient);
    else if(el.dataset.act)command(el.dataset.act);
  });
  listen(modal,'keydown',event=>{
    if(job || transfer || picking || event.target.matches('input,select,textarea') || event.metaKey || event.ctrlKey || event.altKey)return;
    if(event.key==='f' || event.key==='F'){event.preventDefault();command('fit')}
    if(event.key==='h' || event.key==='H'){event.preventDefault();command('hide')}
  });
  listen(modal,'dragover',e=>{e.preventDefault();e.stopPropagation()});
  listen(modal,'drop',e=>{
    e.preventDefault();e.stopPropagation();
    if(transfer || job || picking)return;
    if(e.dataTransfer?.files.length)load(e.dataTransfer.files,false,root?.file?.name);
  });
  if(input?.length)await load(input);
  else if(originRef){
    const ticket=begin();
    try{
      progress('正在重新读取本机原件');
      const back=await reopenCreoOrigin(originRef,{signal:ticket.signal,progress:(i,n)=>progress('正在恢复原装配和保存序号',i,n)});
      ticket.signal.throwIfAborted();
      catalog=back.catalog;source=catalog.files.slice();r.fileCount.textContent=qty(catalog.groups.length);
      await openRoot(back.root,ticket,null,originRef);
    }catch(e){if(!ticket.signal.aborted)reportError(e)}
    finally{finish(ticket.id)}
  }
}

