import {solveStock,stockInput,stockProposal,stockQuote,stockSteps,verifyStock,normalizeAxis} from './stock-geometry.js';
import {createStockView} from './stock-view.js';
export {verifyStock,stockVolume} from './stock-geometry.js';

const fmt=(v,k=3)=>String(+v.toFixed(k));
const amount=(v,d=3)=>v&&Math.abs(v)<.5*10**(-d)?v.toPrecision(3):fmt(v,d);
const labelKind=kind=>kind==='round'?'圆棒':'矩形坯';
const dims=(kind,size,k=3)=>kind==='round'?'Ø '+fmt(size[0],k)+' × '+fmt(size[2],k):size.map(n=>fmt(n,k)).join(' × ');
const vector=(v,k=5)=>v.map(x=>fmt(x,k)).join(', ');
const fields=['x','y','z'];

function runWorker(input,axis,onlyAxis,signal,progress) {
  return new Promise((resolve,reject)=>{
    let worker,timer,ended=false;
    function finish(result,error) {
      if(ended)return;
      ended=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);
      worker?.terminate();
      if(error)reject(Error(error));else resolve(result);
    }
    const cancel=()=>finish(null);
    const fallback=()=>finish(false);
    try {
      worker=new Worker(new URL('./stock-worker.js',import.meta.url),{type:'module'});
      worker.onmessage=({data})=>{
        if(data?.type==='progress')progress(data.done,data.total,data.label);
        else if(data?.type==='complete'&&data.result?.candidates?.length)finish(data.result);
        else if(data?.type==='error')finish(null,data.message||'无法核算毛坯。');
        else fallback();
      };
      worker.onerror=e=>{e.preventDefault();fallback();};
      worker.onmessageerror=fallback;
      signal?.addEventListener('abort',cancel,{once:true});
      timer=setTimeout(fallback,45000);
      const p=input.p.slice(),i=input.i?.slice(),m=input.m;
      worker.postMessage({input:{p,i,m},axis,onlyAxis},i?[p.buffer,i.buffer]:[p.buffer]);
    }catch{fallback();}
  });
}

export async function analyzeStock(part,{axis=null,onlyAxis=false,signal,progress=()=>{}}={}) {
  if(signal?.aborted)return null;
  const input=stockInput(part);
  if(typeof Worker==='function'){
    const result=await runWorker(input,axis,onlyAxis,signal,progress);
    if(result!==false||signal?.aborted)return result||null;
  }
  // Keep a useful, bounded calculation on browsers that cannot start module
  // workers. Omit secondary orientation searches first, never omit vertices.
  const lite=input.p.length>240000||(input.i?.length??0)>390000;
  const result=await solveStock(input,{axis,onlyAxis,lite,progress,cancelled:()=>!!signal?.aborted});
  if(result)result.stats.fallback=true;
  return result;
}

export function compareStocks(candidates,options={}) {
  const rows=[];
  for(const candidate of candidates) {
    const quote=stockQuote(candidate,options);
    if(quote)rows.push({candidate,quote});
  }
  rows.sort((a,b)=>a.quote.mm3-b.quote.mm3);
  const where=(s)=>rows.filter(r=>r.candidate.source===s);
  const box=rows.filter(r=>r.candidate.kind==='box'),round=rows.filter(r=>r.candidate.kind==='round');
  const base=where('world')[0],custom=where('custom');
  const brief=[...new Set([base,box[0],round[0],...custom].filter(Boolean))];
  if(base===box[0]&&box[1]&&!brief.includes(box[1]))brief.splice(1,0,box[1]);
  return {rows,base,custom,brief,box,round};
}

function contents() {
  const steps=stockSteps.map(n=>`<option value="${n}">${n} mm</option>`).join('');
  return `<header class="st-head">
    <h2>毛坯摆向</h2><span data-st="name"></span>
    <a href="./stock-guide.html" target="_blank" rel="noopener">方法与边界</a>
    <button class="st-cross" data-st="close" aria-label="关闭毛坯摆向">×</button></header>
    <div class="st-load" data-st="load">
      <strong role="status" data-st="loadText">准备单件网格…</strong><progress data-st="progress"></progress>
      <span>按装配原位计算，视图的隐藏、爆炸和剖切不会改变毛坯。</span>
      <button data-st="cancel">取消</button>
    </div>
    <main class="st-main" data-st="main" hidden>
      <section class="st-left">
        <div class="st-viewbar">
          <button data-view="iso">等轴</button><button data-view="axis" title="沿 W 轴正视截面">沿轴</button>
          <button data-view="side">侧视</button><button data-view="world" title="保持装配坐标的观察方向">装配视角</button>
          <button data-view="fit">适配</button>
          <label><input type="checkbox" checked data-st="shell">叠加毛坯</label>
        </div>
        <div class="st-picture">
          <div data-st="canvas" class="st-canvas"></div>
          <div class="st-key"><span>零件</span><span>毛坯</span><span>mm</span></div>
          <div class="st-view-status" data-st="status" role="status" hidden></div>
        </div>
        <div class="st-help" data-st="gesture">左键拖动旋转 · 右键平移 · 滚轮缩放</div>
        <div class="st-summary" data-st="summary">
          <div class="st-title"><span data-st="kind"></span><span data-st="method"></span></div>
          <strong class="st-size" data-st="size"></strong>
          <div class="st-detail" data-st="core"></div>
          <div class="st-detail" data-st="actual"></div>
          <div class="st-fields">
            <div>毛坯体积<strong data-st="volume"></strong></div>
            <div>单件投料<strong data-st="mass"></strong></div>
            <div>净材利用率<strong data-st="efficiency"></strong></div>
            <div>未税材料费<strong data-st="price"></strong></div>
          </div>
          <div class="st-delta" data-st="delta"></div>
        </div>
      </section>
      <section class="st-right">
        <div class="st-pad">
          <div class="st-subhead"><h3>加工余量</h3><small>单边下限 · mm</small>
            <button data-st="zero" class="st-link">归零</button></div>
          <div class="st-allow">
            <label>侧面每侧<input type="number" min="0" max="10000" step=".1" value="0" data-st="side"></label>
            <label>端面每端<input type="number" min="0" max="10000" step=".1" value="0" data-st="end"></label>
          </div>
          <div class="st-allow">
            <label>横向进位<select data-st="crossStep">${steps}</select></label>
            <label>长度进位<select data-st="lengthStep">${steps}</select></label>
          </div>
          <p>余量加在两侧或棒料半径上，再按尺寸向上进位。横向为 U、V 或棒径，长度沿 W。</p>
        </div>
        <div class="st-tabs" role="group" aria-label="比较毛坯方案">
          <button data-filter="brief" aria-pressed="true">方案对比</button>
          <button data-filter="box">矩形坯</button>
          <button data-filter="round">圆棒</button>
          <button data-filter="custom">指定轴</button>
        </div>
        <div class="st-columns"><span>方向来源</span><span>含余量尺寸 · mm</span><span>投料 cm³</span><span>较装配</span></div>
        <div data-st="rows" class="st-rows" aria-label="毛坯方案，点击预览"></div>
        <div class="st-pad st-axis">
          <div class="st-subhead"><h3>指定 W 方向</h3><small>装配坐标</small>
            <button data-st="face" aria-pressed="false" title="在左侧模型上点选一个平面">点面定轴</button>
            <button data-st="eye" title="以当前观察方向作为毛坯 W 轴">沿视线</button>
          </div>
          <div class="st-axis-fields">
            ${fields.map(key=>`<label>${key.toUpperCase()}<input type="number" step="any" data-st="${key}" aria-label="指定轴 ${key.toUpperCase()} 分量"></label>`).join('')}
            <button class="st-compute" data-st="compute">计算</button>
          </div>
          <div data-st="axisNote" class="st-detail" role="status"></div>
        </div>
      </section>
    </main>
    <footer class="st-foot" data-st="foot" hidden>
      <div><div data-st="notice" class="st-notice" role="status"></div><p data-st="audit"></p></div>
      <button data-st="fine" hidden>改用 0.001 mm</button>
      <button data-st="back">返回</button><button data-st="apply" class="st-primary">带入 CNC 试算</button>
    </footer>`;
}

export function createStock({notify=()=>{},onApply}={}) {
  let current=null;
  function reset() {
    if(!current)return;
    const previous=current;current=null;previous.destroy();
  }
  function open({part,density=null,price=null,volume=null,axis=null}={}) {
    reset();
    if(!part?.mesh?.geometry||typeof document==='undefined'){notify('请先选择一个零件。');return false;}
    const requested=normalizeAxis(axis);
    const dialog=document.createElement('dialog');
    dialog.className='stock-dialog';
    dialog.setAttribute('aria-label','毛坯摆向');
    dialog.innerHTML=contents();
    const $=key=>dialog.querySelector('[data-st="'+key+'"]');
    const all=s=>dialog.querySelectorAll(s);
    const setText=(key,text)=>{$(key).textContent=text;};
    const partName=part.name||part.mesh.name||'选中零件';
    setText('name',partName);$('name').title=partName;
    const model={density,price,volume};
    let stats=null,candidates=[],filter='brief',selectedId='',selection=null,view=null;
    let job=null,pending=false,picking=false,stale=false,gone=false,initialTimer;
    const id={destroy};current=id;
    function destroy(){
      if(gone)return;
      gone=true;clearTimeout(initialTimer);job?.abort();job=null;
      try{view?.dispose();}catch{/* The local GL context may already have been released. */}
      view=null;
      if(dialog.open)dialog.close();
      dialog.remove();if(current===id)current=null;
    }
    dialog.addEventListener('close',destroy,{once:true});
    $('close').onclick=$('cancel').onclick=$('back').onclick=destroy;
    dialog.addEventListener('keydown',e=>{
      e.stopPropagation();
      if(e.key==='Escape'&&picking){e.preventDefault();setPicking(false);}
      if(e.key==='Enter'&&fields.some(k=>$(k)===e.target)){e.preventDefault();custom();}
    });
    function setStatus(text) {setText('status',text);$('status').hidden=!text;}
    function setPicking(enabled){
      picking=!!view&&enabled;
      view?.togglePick(picking);
      $('face').setAttribute('aria-pressed',String(picking));
      setText('gesture',picking?'点击零件平面取法向，曲面只取局部三角面。Esc 取消。':'左键拖动旋转 · 右键平移 · 滚轮缩放');
    }
    function axisFields(n) {
      for(let j=0;j<3;j++)$(fields[j]).value=fmt(n[j],9);
    }
    function startView(){
      try {
        view=createStockView($('canvas'),part,{onStatus:setStatus,onAxis:n=>{
          setPicking(false);axisFields(n);custom(n);
        }});
      } catch {
        setStatus('本机无法建立局部预览。下列数值仍按全部网格顶点计算。');
        $('face').disabled=$('eye').disabled=$('shell').disabled=true;
        for(const b of all('[data-view]'))b.disabled=true;
        setText('gesture','可在右侧输入方向向量。');
      }
    }
    function setPending(value) {
      pending=value;
      $('compute').disabled=value;
      $('face').disabled=$('eye').disabled=value||!view;
      for(const key of fields)$(key).disabled=value;
      $('apply').disabled=value||!selection;
      setText('compute',value?'计算中…':'计算');
    }
    function progress(done,total,label) {
      if(gone)return;
      if(stats){setText('axisNote','正在复核指定轴…');return;}
      setText('loadText',label+(total>1?'　'+done+' / '+total:''));
      $('progress').max=total;$('progress').value=done;
    }
    function loadError(message){
      setText('loadText',message);$('progress').hidden=true;setText('cancel','返回');
    }
    async function solve(direction,onlyAxis) {
      job?.abort();job=new AbortController();const own=job;
      setPending(true);
      try {
        const result=await analyzeStock(part,{axis:direction,onlyAxis,signal:own.signal,progress});
        if(!result||gone||job!==own)return;
        if(onlyAxis) {
          const custom=result.candidates.filter(c=>c.source==='custom');
          if(!custom.length)throw Error('当前配置仅支持装配包络，请用普通精度重试。');
          candidates=candidates.filter(c=>c.source!=='custom').concat(custom);
          filter='custom';
          selectedId='';stale=false;
          setText('axisNote','已按指定 W 方向复算矩形坯和圆棒。');
        } else {
          stats=result.stats;candidates=result.candidates;
          $('load').hidden=true;$('main').hidden=false;$('foot').hidden=false;
          startView();
          setText('axisNote',requested?'已列入传入的截面法向。修改后请重新计算。':'可输入任意非零向量，计算时自动归一化。');
        }
        setPending(false);paint(true);
      }catch(error) {
        if(gone||job!==own)return;
        setPending(false);
        const text=error.message||'毛坯分析失败，请检查原图。';
        if(onlyAxis){stale=true;paint();setText('axisNote',text);}
        else loadError(text);
      }
    }
    function custom(n) {
      if(pending)return;
      setPicking(false);
      const direction=normalizeAxis(n||fields.map(key=>$(key).valueAsNumber));
      if(!direction){stale=true;paint();setText('axisNote','请为 X、Y、Z 填写有限数值，方向不能为零。');return;}
      solve(direction,true);
    }

    function inputs() {
      const side=$('side').valueAsNumber,end=$('end').valueAsNumber;
      if(![side,end].every(x=>Number.isFinite(x)&&x>=0&&x<=10000))return null;
      return {...model,side,end,crossStep:+$('crossStep').value,lengthStep:+$('lengthStep').value};
    }
    function method(c) {
      const list=candidates.filter(x=>x.kind===c.kind&&x.label===c.label);
      return c.label+(list.length>1?' '+(list.indexOf(c)+1):'');
    }
    function note(text,warn=false) {
      $('notice').classList.toggle('st-warn',warn);setText('notice',text);
    }
    function select(row,base,resetView=false){
      if(!row)return;
      const {candidate:c,quote:q}=row,round=c.kind==='round';
      const changed=selection?.candidate!==c;
      selectedId=c.id;selection=row;
      for(const b of all('[data-choice]'))b.setAttribute('aria-pressed',String(b.dataset.choice===selectedId));
      $('summary').hidden=false;$('canvas').style.visibility='';
      setText('kind',round?'圆棒 · 直径 × 长度':'矩形坯 · U × V × W');
      setText('method',method(c));
      setText('size',dims(c.kind,q.size)+' mm');
      setText('core','网格包络约 '+dims(c.kind,c.core,4)+' mm · W ('+vector(c.axis)+')');
      const actual=q.size.map((v,j)=>Math.max(0,v-c.core[j])/2);
      const extra=round&&q.kg!=null?' · '+amount(q.kg*1000/q.size[2],5)+' kg/m':'';
      setText('actual','进位后每侧约 '+(round?'径向 '+fmt(actual[0],5)+' / 端面 '+fmt(actual[2],5):
        'U、V、W '+actual.map(x=>fmt(x,5)).join(' / '))+' mm'+extra);
      $('core').title='U ('+vector(c.basis[0],8)+')　V ('+vector(c.basis[1],8)+')　W ('+vector(c.axis,8)+')';
      setText('volume',amount(q.cm3)+' cm³');
      setText('mass',q.kg==null?'待填密度':amount(q.kg,5)+' kg');
      setText('efficiency',q.utilization==null?'—':fmt(q.utilization,2)+'%');
      setText('price',q.cost==null?'—':'¥ '+amount(q.cost,4));
      const delta=$('delta');
      delta.classList.remove('st-more');
      if(row===base)setText('delta','装配 XYZ 基准 · 在世界 X、Y、Z 方向分别取最小与最大坐标。');
      else if(!base)setText('delta','装配基准存在零跨度，未计算相对差异。');
      else {
        const diff=base.quote.mm3-q.mm3;
        const percent=diff/base.quote.mm3*100;
        if(Math.abs(percent)<1e-6)setText('delta','与同余量的装配 XYZ 矩形坯投料相同。');
        else {
          const less=diff>0;
          const stock=q.kg!=null?amount(Math.abs(base.quote.kg-q.kg),5)+' kg':amount(Math.abs(diff)/1000,4)+' cm³';
          const money=q.cost!=null?' · 未税料费'+(less?'少':'多')+' ¥ '+amount(Math.abs(base.quote.cost-q.cost),4):'';
          setText('delta','较装配矩形坯'+(less?'少':'多')+'投 '+stock+'（'+amount(Math.abs(percent),2)+'%）'+money);
          delta.classList.toggle('st-more',!less);
        }
      }
      const superseded=c.source==='custom'&&stale;
      const degenerate=Math.min(...c.core)<=Math.max(...c.core)*1e-10;
      const oversized=q.size.some(n=>n>1e9);
      const jump=q.warnings[0];
      $('fine').hidden=!jump;
      $('apply').disabled=!onApply||pending||q.conflict||superseded||oversized||degenerate;
      if(superseded)note('指定方向已修改，当前仍显示上次结果。请先点「计算」。',true);
      else if(oversized)note('尺寸超出核价范围，请核对图纸单位。',true);
      else if(degenerate)note('该方向的网格存在零厚度，无法确认真实毛坯。请核对实体。',true);
      else if(q.conflict)note('净体积超过此方向的网格包络，请核对 CAD 输入、单位和网格精度。',true);
      else if(jump)note(jump.dimension+' 需 '+fmt(jump.required,12)+' mm，略超 '+jump.lower+
        ' mm，进位至 '+jump.next+' mm。请复核网格误差和供料规格。',true);
      else {
        const noNet=q.utilization==null?'净体积待核，当前只比较毛坯。':'';
        note(noNet+(q.allowance.some(n=>!n)?'存在零余量。请确认曲面、端面、锯缝与夹持余量。':'请核对标准规格及加工、锯缝和夹持余量。')+'候选按投料体积比较，未穷举全部摆向。',!!noNet);
      }
      const assumptions=[
        '已核 '+stats.vertices.toLocaleString('zh-CN')+' 个顶点',
        stats.baseOnly?'仅装配基准':stats.reduced?'简化选向':stats.sampled?'抽样选向':'网格选向',
        q.kg==null?'密度待填':fmt(+density,6)+' g/cm³',
        q.cost==null?'未计单价':'未税 '+fmt(+price,6)+' 元/kg',
        '不含加工与损耗'
      ];
      setText('audit',assumptions.join(' · '));
      view?.set(c,q.size,!changed&&!resetView);
    }
    function paint(resetView=false) {
      if(!stats||gone)return;
      const options=inputs(),table=$('rows');
      const comparison=options?compareStocks(candidates,options):null;
      if(filter==='custom'&&!comparison?.custom.length)filter='brief';
      for(const b of all('[data-filter]')){
        b.setAttribute('aria-pressed',String(b.dataset.filter===filter));
        b.disabled=!comparison?.[b.dataset.filter].length;
      }
      const rows=comparison?.[filter]||[];
      // Changing allowance can reorder the ranking. Retain the user's
      // explicit selection even if it moves out of the short list.
      if(filter==='brief'&&selectedId){
        const pin=comparison?.rows.find(row=>row.candidate.id===selectedId);
        if(pin&&!rows.includes(pin))rows.push(pin);
      }
      const scroll=resetView?0:table.scrollTop;
      table.replaceChildren();
      if(!rows.length) {
        selection=null;$('apply').disabled=true;$('fine').hidden=true;$('summary').hidden=true;$('canvas').style.visibility='hidden';
        note(options?'未取得有效三维毛坯，请核对模型厚度。':'侧面和端面余量均须填写，允许范围为 0 至 10,000 mm。',true);
        setText('audit','当前不应用任何毛坯尺寸。');
        return;
      }
      const {base}=comparison;
      for(const row of rows) {
        const {candidate:c,quote:q}=row;
        const button=document.createElement('button');
        button.className='st-choice';button.dataset.choice=c.id;
        button.title='W 方向 ('+vector(c.axis,8)+')　网格包络约 '+dims(c.kind,c.core,5)+' mm';
        const column=(value,cls='')=>{
          const span=document.createElement('span');span.className=cls;span.textContent=value;
          button.append(span);return span;
        };
        const first=column(method(c),'st-method'),tag=document.createElement('small');
        const best=row===comparison[c.kind][0];
        tag.textContent=labelKind(c.kind)+(base===row?' · 基准':best?' · 同类用料少':'');
        first.append(tag);
        column(dims(c.kind,q.size),'st-dim');
        column(amount(q.cm3,3));
        const pct=base?(q.mm3/base.quote.mm3-1)*100:null;
        column(base===row?'基准':pct==null?'—':(pct>1e-6?'+':'')+(Math.abs(pct)<1e-6?'0':amount(pct,2))+'%',
          !pct||Math.abs(pct)<1e-6?'':pct<0?'st-saving':'st-extra');
        button.onclick=()=>select(row,base);
        table.append(button);
      }
      table.scrollTop=scroll;
      select(rows.find(r=>r.candidate.id===selectedId)||rows.reduce((a,b)=>b.quote.mm3<a.quote.mm3?b:a),base,resetView);
    }
    for(const b of all('[data-view]'))b.onclick=()=>view?.orient(b.dataset.view);
    for(const b of all('[data-filter]'))b.onclick=()=>{filter=b.dataset.filter;paint(true);};
    $('shell').onchange=()=>view?.show($('shell').checked);
    $('fine').onclick=()=>{
      $('crossStep').selectedIndex=$('lengthStep').selectedIndex=0;paint();
    };
    $('zero').onclick=()=>{$('side').value='0';$('end').value='0';$('fine').onclick();};
    for(const key of ['side','end'])$(key).oninput=()=>paint();
    for(const key of ['crossStep','lengthStep'])$(key).onchange=()=>paint();
    for(const k of fields)$(k).oninput=()=>{
      stale=true;paint();setText('axisNote','输入有修改。点「计算」或按 Enter 更新指定轴。');
    };
    $('compute').onclick=()=>custom();
    $('face').onclick=()=>setPicking(!picking);
    $('eye').onclick=()=>{if(view){const n=view.axis();axisFields(n);custom(n);}};
    $('apply').hidden=!onApply;
    $('apply').onclick=()=>{
      if(!selection||$('apply').disabled||pending||gone||!onApply)return;
      const options=inputs(),c=selection.candidate;
      const q=options&&stockQuote(c,options);
      if(!q||q.conflict||q.size.some((n,i)=>n!==selection.quote.size[i])){paint();return;}
      const proposal=stockProposal(part,c,q);
      if(!verifyStock(part,proposal)){
        note('未通过全点复核，请关闭后重新打开该件。',true);$('apply').disabled=true;return;
      }
      destroy();onApply(proposal);
    };
    axisFields(requested||[0,0,1]);
    document.body.append(dialog);
    try{dialog.showModal();}catch{destroy();notify('无法显示毛坯窗口，请使用新版浏览器。');return false;}
    initialTimer=setTimeout(()=>solve(requested,false),0);
    return true;
  }
  return {open,reset};
}
