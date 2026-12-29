import {clearanceInfo,measureClearance} from './clearance-task.js';

const fmt=(n,d=5)=>String(+n.toFixed(d));
const coord=x=>Math.abs(x)>0&&Math.abs(x)<.000001?x.toExponential(3):fmt(x,6);
const count=x=>x.toLocaleString('zh-CN');
const distance=d=>d===0?'约 0':d<.000001?'< 0.000001':fmt(d,6);
const bound=(value,high)=>fmt((high?Math.ceil:Math.floor)(value*1e6)/1e6,6);
const millis=value=>value<1000?Math.round(value)+' ms':fmt(value/1000,2)+' s';
const stale='模型、零件或选择已变化，请重新选择两件测量。';
const template=display=>`
<header class="clr-head"><h2>两件最短距离</h2><span>${display?'合成展示':'原装配'} · 网格表面</span>
  <a href="./clearance-guide.html" target="_blank" rel="noopener">方法与边界</a>
  <button data-clr="close" class="clr-close" aria-label="关闭距离测量">×</button>
</header>
<div class="clr-content">
  <div class="clr-parts" data-clr="parts"></div>
  <p data-clr="scope" class="clr-issue" hidden></p>
  <div class="clr-loading" data-clr="loading" role="status">
    <strong data-clr="progress">准备两件网格</strong>
    <progress aria-label="距离测量进行中"></progress>
    <p data-clr="work">只在本机计算</p>
  </div>
  <div data-clr="error" role="alert" class="clr-failed" hidden></div>
  <div data-clr="partial" hidden>
    <section class="clr-result clr-warn">
      <div><span>搜索未完成 · 当前范围</span><b data-clr="range"></b></div>
    </section>
    <p data-clr="limit" class="clr-issue"></p>
  </div>
  <div data-clr="complete" hidden>
    <section data-clr="hero" class="clr-result">
      <div><span>已载入网格的表面最短距离</span>
      <div class="clr-number"><b data-clr="value"></b> mm</div></div>
      <strong data-clr="status"></strong>
    </section>
    <div class="clr-sub"><h3>最近点坐标</h3><span>${display?'展示':'原装配'}位置 · mm</span></div>
    <div class="clr-scroll"><table aria-label="世界坐标与位移，单位毫米">
      <thead><tr><th scope="col">点位</th><th scope="col">X</th><th scope="col">Y</th><th scope="col">Z</th></tr></thead>
      <tbody data-clr="points"></tbody>
    </table></div>
    <p data-clr="advice" class="clr-issue"></p>
  </div>
  <div class="clr-stat" data-clr="stats" hidden></div>
  <p class="clr-note">仅比较两件已载入的三角面，忽略爆炸、显隐和剖切。曲面离散和缺面会影响小间隙，结果不能作为公差或无干涉结论。</p>
</div>
<footer class="clr-foot">
  <button data-clr="cancel">取消</button>
  <button class="clr-action" data-clr="retry" hidden>延长至 30 秒重算</button>
  <button data-clr="verify" hidden>按 STEP 曲面复核</button>
  <button class="clr-action" data-clr="locate" hidden>在主图定位最近点</button>
</footer>`;

function chip(p){
  const color=p.displayColor||p.auto||p.color;
  const value=color?.getHexString?.();
  return /^[0-9a-f]{6}$/i.test(value)?'#'+value:'#93b3be';
}
function entry(tag,text,className) {
  const node=document.createElement(tag);
  if(className)node.className=className;
  node.textContent=text;return node;
}
function partCard(p,tag) {
  const div=entry('section','','clr-part');
  const head=entry('div','','clr-part-row'),swatch=entry('i','');
  swatch.style.backgroundColor=chip(p);
  const name=entry('strong',String(p.name||p.mesh?.name||'未命名零件'));
  name.title=name.textContent;
  head.append(swatch,entry('b',tag),name);div.append(head);
  const path=Array.isArray(p.path)?p.path.filter(x=>typeof x==='string').join(' / '):'';
  const pathRow=entry('div',(p.id!=null?'#'+p.id+'　':'')+(path||(p.cad?.origin==='display'?'展示位置':'装配原位')),'clr-path');
  pathRow.title=pathRow.textContent;div.append(pathRow);
  const notes=[];
  let partial=false;
  try{
    const info=clearanceInfo(p);
    notes.push(count(info.triangles)+' 片');partial=info.partial;
  }catch{notes.push('待核网格');}
  if(p.scopeLabel)notes.push(p.scopeLabel);
  else if(p.cad?.kind==='surface')notes.push('曲面 / 开壳');
  else if(p.cad?.kind==='solid')notes.push('实体网格');
  else notes.push('网格');
  if(p.visible===false||p.mesh?.visible===false)notes.push('已隐藏');
  if(p.cad?.missing>0)notes.push('缺 '+p.cad.missing+' 面');
  if(partial)notes.push('局部范围');
  div.append(entry('small',notes.join(' · ')));
  return {div,partial};
}
function scopeHint(model,parts,partial){
  const scope=model.config?.scope;
  const notes=[];
  if(parts.some(p=>p.cad?.origin==='display'))notes.push('含合成展示件。距离按展示位置计算，实际装配间隙与接触状态需另行核对。');
  if(scope?.stepBranch)notes.push('当前为选读的 STEP 分支。');
  else if(scope)notes.push('只含本次载入的几何。');
  if(parts.some(p=>p.original?.quality==='placeholder'))notes.push('含占位件，请用装机件复核。');
  if(parts.some(p=>p.original?.quality==='open'))notes.push('开口网格只量现有表面，不判定实体干涉。');
  if(model.skipped||parts.some(p=>p.cad?.missing>0||p.original?.quality==='partial')||partial)
    notes.push('当前数据存在省略或缺面，请打开完整模型核对。');
  if(parts.some(p=>p.visible===false||p.mesh?.visible===false))notes.push('隐藏件也参与本次测量。');
  if(parts.some(p=>p.delta?.lengthSq?.()>1e-12))notes.push('按爆炸前位置测量。');
  return notes.join('');
}
function unchanged(part){
  const g=part.mesh?.geometry,attr=g?.attributes?.position,index=g?.index;
  const version=attr?.version,indices=index?.version;
  const m=Array.from(part.matrix?.elements??part.matrix??[]);
  const start=g?.drawRange?.start,length=g?.drawRange?.count;
  return ()=>part.mesh?.geometry===g&&g?.attributes?.position===attr&&g?.index===index&&
    attr?.version===version&&index?.version===indices&&
    g?.drawRange?.start===start&&g?.drawRange?.count===length&&
    m.every((x,i)=>x===(part.matrix?.elements??part.matrix)?.[i]);
}

export function createClearance({getModel,getSelected,locate,notify=()=>{},verifyStep,canVerifyStep}) {
  let active=null;
  function close(){active?.();}
  function open(){
    close();
    const model=getModel(),pair=getSelected()||[];
    const [a,b]=pair;
    if(!model||pair.length!==2||!a||!b||a===b||a.id!=null&&a.id===b.id){
      notify('请从零件树或主图选择两个不同的零件。');return false;
    }
    const recorded=[unchanged(a),unchanged(b)];
    const valid=()=>{
      if(getModel()!==model)return false;
      const selected=getSelected()||[];
      return selected.length===2&&selected.includes(a)&&selected.includes(b)&&
        (!model.parts||model.parts.includes(a)&&model.parts.includes(b))&&recorded.every(test=>test());
    };
    if(!valid()){notify(stale);return false;}
    const dialog=document.createElement('dialog');
    dialog.className='clearance-dialog';dialog.setAttribute('aria-label','两件最短距离');
    dialog.innerHTML=template(pair.some(p=>p.cad?.origin==='display'));
    const $=key=>dialog.querySelector('[data-clr="'+key+'"]');
    const set=(key,text)=>{$(key).textContent=text;};
    const pa=partCard(a,'A'),pb=partCard(b,'B');
    $('parts').append(pa.div,pb.div);
    const scope=scopeHint(model,[a,b],pa.partial||pb.partial);
    set('scope',scope);$('scope').hidden=!scope;
    const controller=new AbortController();
    let closed=false,timer,started=false,result=null;
    function dispose(){
      if(closed)return;
      closed=true;clearTimeout(timer);controller.abort();result=null;
      if(active===dispose)active=null;
      if(dialog.open)dialog.close();
      dialog.remove();
    }
    active=dispose;
    $('cancel').onclick=$('close').onclick=dispose;
    dialog.addEventListener('close',dispose,{once:true});
    dialog.addEventListener('keydown',event=>event.stopPropagation());
    function verifyAvailable(){
      try{return typeof verifyStep==='function'&&canVerifyStep?.(model,a,b)===true;}
      catch{return false;}
    }
    function handoff(verify){
      if(closed||!result?.complete)return;
      if(!valid()){dispose();notify(stale);return;}
      if(verify&&!verifyAvailable()){
        $('verify').hidden=true;notify('当前两件已无法关联原 STEP 曲面。');return;
      }
      const fn=verify?verifyStep:locate;
      if(typeof fn!=='function')return;
      const payload={a,b,pointA:result.pointA.slice(),pointB:result.pointB.slice(),distance:result.distance};
      dispose();fn(payload);
    }
    $('locate').onclick=()=>handoff(false);
    $('verify').onclick=()=>handoff(true);
    function progress(state){
      if(closed)return;
      set('progress',state.phase);
      set('work',millis(state.elapsed)+' · 已比较 '+count(state.tested)+' 对三角片');
    }
    function showComplete(data){
      const {pointA,pointB,distance:d,precision}=data;
      $('complete').hidden=false;
      const contact=d===0,near=d>0&&d<=precision;
      $('hero').classList.toggle('clr-warn',contact||near);
      set('value',distance(d));
      set('status',contact?'接触或相交待核':near?'接近数值分辨率':'网格搜索完成');
      const tbody=$('points');tbody.replaceChildren();
      const rows=[['A',pointA],['B',pointB],['B − A',pointB.map((v,i)=>v-pointA[i])]];
      for(const [name,xyz] of rows){
        const tr=document.createElement('tr'),th=entry('th',name);th.scope='row';tr.append(th);
        for(const n of xyz){
          const td=entry('td',coord(n));td.title=String(n);tr.append(td);
        }
        tbody.append(tr);
      }
      let advice=contact?'零距可能来自接触、相交或重合，不能读取压入量。请结合剖切和原图核对。':
        near?'两点过近，可能受浮点坐标精度影响。请在原 CAD 核实。':
        '正距离也可能出现在一个实体完全包住另一个实体时。请核对配合面、尺寸公差和表面处理厚度。';
      if(a.cad?.kind==='surface'||b.cad?.kind==='surface')advice+=' 开壳未计壁厚。';
      set('advice',advice);
      $('locate').hidden=typeof locate!=='function';
      $('verify').hidden=!verifyAvailable();
    }
    function showPartial(data,extended){
      $('partial').hidden=false;
      set('range',bound(data.lower,false)+' ≤ 距离 ≤ '+bound(data.upper,true)+' mm');
      set('limit','已达'+data.reason+'。区间只约束当前网格，尚未确定最近点。'+
        (data.fallback?'后台线程不可用，请检查前端依赖后重启服务。':
          extended?'请简化几何或在原 CAD 里复核。':'可延长计算时间重试。'));
      $('retry').hidden=extended||!!data.fallback;
    }
    async function run(extended=false){
      if(closed||started)return;
      if(!valid()){dispose();notify(stale);return;}
      started=true;
      for(const key of ['stats','partial','error','complete','retry','locate','verify'])$(key).hidden=true;
      $('loading').hidden=false;set('cancel','取消');
      set('progress','准备两件网格');set('work',extended?'延长计算时间至 30 秒':'只在本机计算');
      try{
        const data=await measureClearance(a,b,{signal:controller.signal,progress,extended});
        if(closed)return;
        if(!valid()){dispose();notify(stale);return;}
        if(data.complete)showComplete(data);
        else showPartial(data,extended);
        result=data;
        set('stats',(data.fallback?'小件兼容计算 · ':'')+'直接比较 '+count(data.tested)+' 对三角片 · 计算 '+millis(data.elapsed));
        $('stats').hidden=false;
      }catch(error){
        if(closed)return;
        set('error',error.message||'此件无法完成网格距离计算。');$('error').hidden=false;
      }finally{
        started=false;
        if(!closed){$('loading').hidden=true;set('cancel','关闭');}
      }
    }
    $('retry').onclick=()=>{if(!$('retry').hidden)run(true);};
    document.body.append(dialog);
    try{dialog.showModal();}catch{dispose();notify('无法打开距离测量窗口。');return false;}
    timer=setTimeout(()=>run(),0);
    return true;
  }
  return {open,close};
}
