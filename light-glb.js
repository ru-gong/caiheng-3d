import {buildLightGlb,lightScope,lightName,lightColor} from './light-glb-core.js';

const num=n=>n.toLocaleString('zh-CN');
const bytes=n=>n<1048576?num(Math.ceil(n/1024))+' KiB':(n/1048576).toFixed(2)+' MiB';
const fmt=(n,d=3)=>String(+n.toFixed(d));
const pageSize=8;
const changed='模型或显示范围有变化，请关闭后重新核对选件。';
const noop=()=>{};
const template=`
<header class="lgl-head">
  <h2>轻量 GLB 交接</h2><span>离线生成 · 标准米制</span>
  <a href="./light-glb-guide.html" target="_blank" rel="noopener">方法与边界</a>
  <button class="lgl-x" data-lgl="close" aria-label="关闭轻量交接">×</button>
</header>
<div class="lgl-body">
  <section class="lgl-plan">
    <div class="lgl-kpis">
      <div>本次范围<b data-lgl="count"></b></div>
      <div>三角片总数<b data-lgl="triangles"></b></div>
    </div>
    <fieldset data-lgl="settings">
      <legend>导出范围</legend>
      <p data-lgl="summary"></p>
      <label data-lgl="hiddenRow" hidden><input type="checkbox" data-lgl="includeHidden"><span data-lgl="hiddenText"></span></label>
      <label><input type="checkbox" data-lgl="allVisible"><span data-lgl="visibleText"></span></label>
      <div data-lgl="rangeNote" class="lgl-issue" hidden></div>
      <h3>文件内容</h3>
      <label class="lgl-colors">零件配色
        <select data-lgl="colors"><option value="file">优先原文件色</option><option value="display">当前基础配色</option></select>
      </label>
      <label><input type="checkbox" data-lgl="names"><span>带入零件原名</span></label>
      <p data-lgl="naming"></p>
    </fieldset>
    <div class="lgl-privacy">
      <strong>收件人可以提取完整选件网格</strong>
      <p>剖切、爆炸位移、画面遮挡和透明效果不会裁掉几何。输出按原装配相对位置居中，不附装配树、别名、报价或评审记录。</p>
      <p>重新导入只有网格，原 STEP 精确曲面、原件体积记录和底稿关联不会保留。外发前请自行审查披露范围。</p>
    </div>
    <label class="lgl-consent"><input type="checkbox" data-lgl="agree"><span data-lgl="consent"></span></label>
  </section>
  <section class="lgl-review">
    <div class="lgl-title"><h3>逐件核对</h3><span data-lgl="listCount"></span></div>
    <input type="search" data-lgl="search" placeholder="查找零件或导出名，仅筛选此表" aria-label="查找零件或导出名">
    <p class="lgl-labels"><span>本机显示名</span><span>GLB 内名称</span></p>
    <div class="lgl-list" data-lgl="list"></div>
    <div class="lgl-pages">
      <button data-lgl="prev">上一页</button><span data-lgl="page"></span><button data-lgl="next">下一页</button>
    </div>
    <p data-lgl="listNote">搜索或翻页不改变导出范围。</p>
  </section>
</div>
<footer class="lgl-foot">
  <div class="lgl-progress" data-lgl="progress" hidden>
    <div class="lgl-title"><strong data-lgl="phase"></strong><span data-lgl="done"></span></div>
    <progress data-lgl="bar" aria-label="生成进度"></progress>
  </div>
  <div class="lgl-ready" data-lgl="ready" hidden>
    <strong data-lgl="result"></strong><p data-lgl="dimensions"></p>
  </div>
  <div class="lgl-actions">
    <p data-lgl="status" role="status"></p>
    <button data-lgl="cancel">取消</button>
    <button data-lgl="back" hidden>放弃并修改</button>
    <button data-lgl="build" class="lgl-action" disabled>生成 GLB</button>
    <button data-lgl="save" class="lgl-action" hidden>保存 GLB</button>
  </div>
</footer>`;
function element(name,text){const e=document.createElement(name);e.textContent=text;return e;}
function swatch(rgb) {
  const srgb=x=>x<=.0031308?x*12.92:1.055*x**(1/2.4)-.055;
  return 'rgb('+rgb.map(x=>Math.round(255*srgb(x))).join(',')+')';
}
function unique(parts,model){
  if(!Array.isArray(parts)||parts.some(p=>!p||!model.has(p)))throw Error(changed);
  return Array.from(new Set(parts));
}
export function lightRanges(model,selection,visible) {
  const owner=new Set(model?.parts||[]);
  if(!owner.size)throw Error('请先打开模型。');
  // app.visible() is authoritative for isolation. A hidden mesh can never
  // enter the full-display scope merely because its part.visible flag was set.
  const chosen=unique(selection,owner),shown=unique(visible,owner).filter(p=>p.mesh?.visible!==false);
  const showSet=new Set(shown),chosenVisible=chosen.filter(p=>showSet.has(p));
  const hiddenCount=chosen.length-chosenVisible.length;
  const resolve=({allVisible=false,includeHidden=false}={})=>
    allVisible===true?shown:includeHidden===true?chosen:chosenVisible;
  return {chosen,shown,chosenVisible,showSet,hiddenCount,resolve};
}

function snapshot(parts) {
  return parts.map(p=>{
    const mesh=p.mesh,g=mesh?.geometry,pos=g?.attributes?.position,index=g?.index;
    return {p,mesh,g,pos,index,version:pos?.version,seq:index?.version,visible:mesh?.visible,
      first:g?.drawRange?.start,count:g?.drawRange?.count,mat:Array.from(p.matrix?.elements??p.matrix??[])};
  });
}
function current(model,entries) {
  const owner=new Set(model?.parts||[]);
  return entries.every(({p,mesh,g,pos,index,version,seq,visible,first,count,mat})=>
    owner.has(p)&&mesh===p.mesh&&mesh.visible===visible&&g===mesh.geometry&&pos===g.attributes.position&&
    index===g.index&&version===pos.version&&seq===index?.version&&first===g.drawRange?.start&&
    count===g.drawRange?.count&&mat.every((x,i)=>x===(p.matrix?.elements??p.matrix)?.[i]));
}

export function openLightGlb({model,selection=[],visible=[],notify=()=>{}}) {
  let ranges;
  try{ranges=lightRanges(model,selection,visible);}
  catch(error){notify(error.message);return null;}
  const {chosen,shown,chosenVisible,showSet,hiddenCount}=ranges;
  if(!chosen.length&&!shown.length){notify('请先显示或选择要交接的零件。');return null;}
  const dialog=document.createElement('dialog');
  dialog.className='light-glb-dialog';dialog.setAttribute('aria-label','轻量 GLB 交接');
  dialog.innerHTML=template;
  const $=key=>dialog.querySelector('[data-lgl="'+key+'"]');
  const set=(key,text)=>{$(key).textContent=text;};
  const status=(message,issue=false)=>{set('status',message);$('status').classList.toggle('lgl-problem',issue);};
  let closed=false,phase='settings',scope=[],info=null,matches=null,page=0,searchTimer;
  let result=null,controller=null,record=null,options=null;
  let names=null;
  const handle={close};
  const fileName=i=>names?names[i]:lightName(scope[i],i,false);
  const namesCurrent=()=>!names||names.every((name,i)=>name===lightName(scope[i],i,true));
  function close(){
    if(closed)return;
    closed=true;controller?.abort();clearTimeout(searchTimer);
    // The main application may keep a handle until its next model swap.
    // Drop the closure so a dismissed dialog cannot retain that entire model.
    handle.close=noop;result=record=controller=names=null;
    if(dialog.open)dialog.close();dialog.remove();
  }
  $('close').onclick=close;
  dialog.addEventListener('close',close,{once:true});
  dialog.addEventListener('keydown',e=>e.stopPropagation());
  $('cancel').onclick=()=>{if(phase==='building')controller?.abort();else close();};
  const reveal=()=>phase==='settings'&&scope.length>0&&!info.errors&&$('agree').checked;
  function setPhase(name){
    phase=name;
    const busy=name==='building',ready=name==='ready';
    $('settings').disabled=busy||ready;$('agree').disabled=busy||ready||!scope.length||!!info?.errors;
    $('progress').hidden=!busy;$('ready').hidden=!ready;$('build').hidden=busy||ready;
    $('build').disabled=!reveal();$('save').hidden=$('back').hidden=!ready;
    set('cancel',busy?'停止生成':ready?'关闭':'取消');
    if(!ready){set('back','放弃并修改');set('save','保存 GLB');}
  }
  function review(){
    const list=$('list');list.replaceChildren();
    const n=matches?matches.length:scope.length,pages=Math.max(1,Math.ceil(n/pageSize));
    page=Math.min(Math.max(0,page),pages-1);
    const start=page*pageSize;
    set('listCount',matches?num(n)+' / '+num(scope.length)+' 件':num(n)+' 件');
    set('page',(n?page+1:0)+' / '+(n?pages:0));
    $('prev').disabled=page<=0;$('next').disabled=page>=pages-1;
    if(!n){
      const hint=scope.length?'没有匹配项，导出范围未变。':'请先选择交接范围。';
      list.append(element('p',hint));return;
    }
    for(let j=start;j<Math.min(n,start+pageSize);j++){
      const i=matches?matches[j]:j,p=scope[i];
      const row=element('div',''),left=element('div',''),tag=element('i','');
      tag.style.backgroundColor=swatch(lightColor(p,options.colorMode));
      const name=element('span',p.name||p.mesh?.name||'未命名零件');
      name.title=name.textContent;
      left.append(tag,name);
      if(!showSet.has(p))left.append(element('em','隐藏'));
      const right=element('span',fileName(i));right.title=right.textContent;
      row.append(left,right);list.append(row);
    }
  }
  function search(){
    const q=$('search').value.trim().toLocaleLowerCase();
    matches=null;page=0;
    if(q){
      matches=[];
      for(let j=0;j<scope.length;j++){
        const p=scope[j];
        if(String(p.name||p.mesh?.name||'').toLocaleLowerCase().includes(q)||
          fileName(j).toLocaleLowerCase().includes(q))matches.push(j);
      }
    }
    review();
  }
  $('search').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(search,120);};
  $('prev').onclick=()=>{page--;review();};$('next').onclick=()=>{page++;review();};
  function update(){
    if(phase!=='settings'||closed)return;
    clearTimeout(searchTimer);$('search').value='';matches=null;page=0;
    const allVisible=$('allVisible').checked;
    if(allVisible)$('includeHidden').checked=false;
    $('hiddenRow').hidden=allVisible||!hiddenCount;
    const includeHidden=$('includeHidden').checked&&!allVisible;
    options={includeNames:$('names').checked,colorMode:$('colors').value};
    scope=ranges.resolve({allVisible,includeHidden});
    info=lightScope(scope);
    names=options.includeNames?scope.map((p,i)=>lightName(p,i,true)):null;
    if(names)info.rawNames=names.reduce((n,name,i)=>n+(name!==lightName(scope[i],i)),0);
    set('count',num(scope.length)+' 件');set('triangles',num(info.triangles));
    set('summary',allVisible?'当前已切换为所有显示件，包含屏幕外及被遮挡的零件。':
      '已选 '+num(chosen.length)+' 件，其中显示 '+num(chosenVisible.length)+' 件。'+
      (hiddenCount&&!includeHidden?'隐藏的选件暂不导出。':''));
    const warnings=[];
    if(allVisible)warnings.push('范围已扩至所有显示件。');
    if(includeHidden)warnings.push('包含 '+num(hiddenCount)+' 件当前隐藏的选件。');
    if(model.config?.scope||model.skipped)warnings.push('本图存在选读或省略项，仅导出已载入网格。');
    if(info.missing||info.partial)warnings.push('选件有缺面或局部网格，请核对完整性。');
    if(info.surface)warnings.push(num(info.surface)+' 件为曲面。');
    $('rangeNote').hidden=!warnings.length;set('rangeNote',warnings.join(''));
    set('naming',options.includeNames?'将写入 '+num(info.rawNames)+' 个可用原名。请逐件检查可能含有的项目或客户信息。':
      '默认按本文件顺序匿名编号，不写源文件路径。尺寸与外形仍可识别产品。');
    set('consent','已核对以上 '+num(scope.length)+' 件'+(includeHidden?'（含 '+num(hiddenCount)+' 件隐藏件）':'')+
      (options.includeNames?'及导出原名':'')+'，确认可生成完整网格。');
    $('agree').checked=false;setPhase('settings');review();
    if(info.errors)status('有 '+num(info.errors)+' 件无法导出，请调整范围。',true);
    else if(!scope.length)status(hiddenCount?'未含隐藏件，请核对范围。':'尚未选择可见零件。',true);
    else status('先在本机生成，核对后再保存。');
  }
  set('visibleText','改为导出当前显示的全部 '+num(shown.length)+' 件');
  set('hiddenText','另外包含 '+num(hiddenCount)+' 件已选的隐藏件');
  $('allVisible').disabled=!shown.length;
  for(const key of ['includeHidden','allVisible','names','colors'])$(key).onchange=update;
  $('agree').onchange=()=>{$('build').disabled=!reveal();};
  function progress({phase:label,done,total,bytes:n}){
    if(closed)return;
    set('phase',label);set('done',num(done)+' / '+num(total)+' 件　'+bytes(n));
    $('bar').max=total;$('bar').value=done;
  }
  $('build').onclick=async()=>{
    if(!reveal()||closed)return;
    controller=new AbortController();const token=controller;
    setPhase('building');status('仅在本机处理，尚未保存。');
    try{
      if(!namesCurrent()||scope.some(p=>showSet.has(p)&&p.mesh?.visible===false))throw Error(changed);
      record=snapshot(scope);
      if(!current(model,record))throw Error(changed);
      progress({phase:'准备选件',done:0,total:scope.length,bytes:0});
      await new Promise(r=>setTimeout(r,0));
      const output=await buildLightGlb(scope,{...options,signal:token.signal,progress});
      if(closed)return;
      if(token.signal.aborted)throw new DOMException('已取消导出','AbortError');
      if(!current(model,record)||!namesCurrent())throw Error(changed);
      result=output;
      const s=result.stats;
      set('result',num(s.parts)+' 件 · '+num(s.unique)+' 组几何 · '+bytes(s.bytes)+' · '+
        (s.named?num(s.named)+' 个原名':'匿名编号'));
      const precision=s.maxError>=.0001?'局部坐标最大舍入变化约 '+fmt(s.maxError,6)+' mm。':'';
      set('dimensions','居中后尺寸 '+s.span.map(x=>fmt(x)).join(' × ')+' mm。'+precision+
        '重新导入请选择「米（标准）」和「图纸原色」。');
      setPhase('ready');status('尚未保存，可放弃生成结果。');
    }catch(error){
      if(closed)return;
      result=record=null;$('agree').checked=false;setPhase('settings');
      const stopped=token.signal.aborted||error.name==='AbortError';
      status(stopped?'已停止，未保存文件。':error.message||'生成失败，请缩小范围重试。',!stopped);
    }finally{if(controller===token)controller=null;}
  };
  $('back').onclick=()=>{
    if(phase!=='ready'||closed)return;
    result=record=null;setPhase('settings');update();
  };
  $('save').onclick=()=>{
    if(phase!=='ready'||!result||closed)return;
    if(!current(model,record)||!namesCurrent()){status(changed,true);return;}
    let url;
    const link=element('a','');
    try{
      url=URL.createObjectURL(result.blob);link.href=url;
      link.download='装配网格-'+result.stats.parts+'件.glb';
      link.style.display='none';dialog.append(link);link.click();
      status('已请求下载，请查看浏览器的保存记录。');
      set('back','修改范围');set('save','再次保存');
    }catch{status('未能请求保存，请检查浏览器的本地下载设置。',true);}
    finally{
      link.remove();
      if(url)setTimeout(()=>URL.revokeObjectURL(url),30000)?.unref?.();
    }
  };
  dialog.addEventListener('cancel',e=>{if(phase==='building'){e.preventDefault();controller?.abort();}});
  document.body.append(dialog);
  try{update();dialog.showModal();}
  catch(error){close();notify(error.message||'无法打开轻量交接窗口。');return null;}
  return handle;
}
