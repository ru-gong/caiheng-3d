import {normalizeAxis} from './stock-geometry.js';
import {stationFindings,stationMass} from './station-geometry.js';
import {analyzeStations} from './station-task.js';
import {stationChart,aroundStation,drawStationOutline,fmt,pct} from './station-chart.js';

const kinds={uniform:'均布',end:'端部加密',feature:'几何补查'};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const readings=(value,unit,d=3)=>value==null?'待复核':fmt(value,d)+' '+unit;
const offset=s=>fmt(s.offset,5)+' mm';
const template=`<header class="sta-top">
  <h2>沿轴查截面</h2><span data-station="name"></span>
  <a href="./station-guide.html" target="_blank" rel="noopener">方法与边界</a>
  <button class="sta-close" data-station="close" aria-label="关闭沿轴截面">×</button></header>
<div class="sta-loading" data-station="loading">
  <strong data-station="progressText" role="status">正在准备网格…</strong>
  <progress max="1" data-station="progress"></progress>
  <button data-station="stop">取消</button>
</div>
<div class="sta-body" data-station="body" hidden>
  <section class="sta-main">
    <div class="sta-stats">
      <div>轴向跨度<b data-station="length"></b></div>
      <div>等效净截面<b data-station="average"></b></div>
      <div>均布中位截面<b data-station="median"></b></div>
      <div>中位截面参考米重<b data-station="nominal"></b></div>
    </div>
    <p class="sta-variable" data-station="variable" hidden></p>
    <div class="sta-row">
      <div class="sta-switch" role="group" aria-label="图表指标">
        <button data-plot="area" aria-pressed="true">截面积</button>
        <button data-plot="perimeter">交线周长</button>
        <button data-plot="shift">形心偏移</button>
      </div>
      <label>关注阈值
        <select data-station="threshold" aria-label="截面变化关注阈值">
          <option value=".1">0.1%</option><option value=".5">0.5%</option>
          <option value="1" selected>1%</option><option value="3">3%</option><option value="5">5%</option>
        </select>
      </label>
    </div>
    <div class="sta-chart">
      <svg viewBox="0 0 760 278" data-station="chart" tabindex="0" role="slider" aria-label="按位置选择截面，左右键逐点移动"></svg>
      <div class="sta-legend"><span>均布参照</span><span>任一指标达阈值或待核</span><span>当前样点</span></div>
    </div>
    <div class="sta-row sta-zoom" role="group" aria-label="图表范围">
      <button data-zoom="all" aria-pressed="true">全长</button><button data-zoom="first">首端 10%</button>
      <button data-zoom="last">尾端 10%</button><button data-zoom="near">选点附近</button>
      <small data-station="hover">点击曲线定位，左右键逐点查看</small>
    </div>
    <div class="sta-row sta-focus"><h3>重点复核</h3><span data-station="flags"></span></div>
    <div data-station="bands" class="sta-bands"></div>
    <p class="sta-caption" data-station="sampleInfo"></p>
  </section>
  <section class="sta-aside">
    <div class="sta-side-title"><h3>样点截面</h3><span data-station="kind"></span></div>
    <strong class="sta-pos" data-station="position"></strong>
    <div class="sta-navigation"><button data-station="prev" aria-label="上一个样点">‹</button>
      <input type="range" min="0" step="1" data-station="range" aria-label="按样点顺序选择截面">
      <button data-station="next" aria-label="下一个样点">›</button></div>
    <div class="sta-outline">
      <canvas width="680" height="390" data-station="outline" aria-label="选定截面交线与形心"></canvas>
      <span data-station="outlineNote">生成交线…</span>
    </div>
    <div class="sta-switch sta-shortcuts">
      <button data-focus="minimum">面积最小</button><button data-focus="typical">接近中位</button>
      <button data-focus="maximum">面积最大</button></div>
    <div class="sta-values">
      <div>截面积<b data-station="area"></b></div>
      <div>交线周长<b data-station="perimeter"></b></div>
      <div>形心偏移<b data-station="shift"></b></div>
      <div>U × V 跨度<b data-station="span"></b></div>
    </div>
    <div class="sta-mass"><div>此处参考米重<b data-station="mass"></b></div><small data-station="density"></small></div>
    <button data-station="cut" class="sta-primary">在主图剖开</button>
    <p data-station="cutHint"></p>
  </section>
</div>
<div class="sta-foot" data-station="foot" hidden>
  <b>网格抽查</b><span>孔槽可能落在样点之间。沿轴稳定也不能证明可挤出或达到验收标准。请复核挤压方向和未加工段，选点不会自动填价。</span>
</div>`;

export function createStation({notify=()=>{},onCut}={}) {
  let active=null;
  function reset(){active?.();}
  function open({part,normal,density}={}) {
    reset();
    const axis=normalizeAxis(normal);
    if(!part?.mesh?.geometry||!axis){notify('请选择一件型材并指定有效的挤压方向。');return false;}
    const dialog=document.createElement('dialog');
    dialog.className='station-dialog';dialog.setAttribute('aria-label','沿轴查截面');dialog.innerHTML=template;
    const $=name=>dialog.querySelector('[data-station="'+name+'"]');
    const all=key=>dialog.querySelectorAll('[data-'+key+']');
    const text=(key,v)=>{$(key).textContent=v;};
    const pressed=(key,value)=>{for(const b of all(key))b.setAttribute('aria-pressed',String(b.dataset[key]===value));};
    const controller=new AbortController();
    let task=null,report=null,analysis=null,plot=null,disposed=false,sequence=0,timer,initial;
    let selected=-1,metric='area',domain=[0,1],zoom='all';
    const name=String(part.name||part.mesh.name||'选中零件');
    text('name',name);$('name').title=name;
    const weight=area=>{
      const value=stationMass(area,density);
      return value==null?'—':(value<1e-6?value.toPrecision(3):fmt(value,6))+' kg/m';
    };
    function dispose(){
      if(disposed)return;
      disposed=true;clearTimeout(timer);clearTimeout(initial);controller.abort();
      task?.dispose();task=null;
      if(active===dispose)active=null;
      if(dialog.open)dialog.close();dialog.remove();
    }
    active=dispose;
    $('stop').onclick=$('close').onclick=dispose;
    dialog.addEventListener('close',dispose,{once:true});
    dialog.addEventListener('keydown',e=>e.stopPropagation());
    function redraw(){
      plot=stationChart(report,analysis,metric,+$('threshold').value,domain,selected);
      const chart=$('chart');chart.innerHTML=plot.markup;
      chart.setAttribute('aria-valuenow',selected);
      chart.setAttribute('aria-valuetext','距起端 '+offset(report.samples[selected]));
      pressed('plot',metric);pressed('zoom',zoom);
    }
    function zoomTo(mode) {
      zoom=mode;
      const L=report.length;
      domain=mode==='near'?aroundStation(report,selected):
        mode==='first'?[0,L*.1]:mode==='last'?[L*.9,L]:[0,L];
      const current=report.samples[selected].offset;
      if(current<domain[0]||current>domain[1]){
        select(mode==='first'?0:report.samples.length-1);return;
      }
      redraw();
    }
    function nearest(e) {
      const rect=$('chart').getBoundingClientRect();
      if(!rect.width||!rect.height||!plot)return null;
      return plot.nearest((e.clientX-rect.left)*760/rect.width,(e.clientY-rect.top)*278/rect.height);
    }
    $('chart').addEventListener('click',e=>{const i=nearest(e);if(i!=null)select(i);});
    $('chart').addEventListener('pointermove',e=>{
      const i=nearest(e);if(i==null)return;
      const s=report.samples[i];
      const val=s.area==null?null:s[metric];
      text('hover',offset(s)+' · '+readings(val,metric==='area'?'mm²':'mm',4));
    });
    $('chart').addEventListener('pointerleave',()=>text('hover','点击曲线定位，左右键逐点查看'));
    $('chart').addEventListener('keydown',e=>{
      if(!report)return;
      if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
        e.preventDefault();
        select(e.key==='Home'?0:e.key==='End'?report.samples.length-1:selected+(e.key==='ArrowLeft'?-1:1));
      }
    });
    for(const b of all('plot'))b.onclick=()=>{metric=b.dataset.plot;redraw();};
    for(const b of all('zoom'))b.onclick=()=>zoomTo(b.dataset.zoom);
    for(const b of all('focus'))b.onclick=()=>{zoom='all';domain=[0,report.length];select(analysis[b.dataset.focus]);};
    $('prev').onclick=()=>select(selected-1);$('next').onclick=()=>select(selected+1);
    $('range').oninput=()=>select($('range').valueAsNumber);
    $('threshold').onchange=()=>{refreshBands();select(selected);};

    function refreshBands(){
      const threshold=+$('threshold').value;
      analysis=stationFindings(report,threshold);
      const list=$('bands');list.replaceChildren();
      const {regular,changed}=analysis;
      $('variable').hidden=changed<regular/3;
      if(!$('variable').hidden)
        text('variable',regular+' 个均布点中有 '+changed+' 个需复核。请确认方向与二次加工，勿直接按中位米重报价。');
      text('flags',analysis.flagged+' / '+report.samples.length+' 个样点 · '+analysis.bands.length+' 组待核');
      if(!analysis.bands.length) {
        list.textContent='当前样点未触发阈值。请结合端部、孔槽和尺寸公差复核。';
      }
      for(const band of analysis.bands) {
        const s=report.samples[band.first],last=report.samples[band.last];
        const b=document.createElement('button');
        b.dataset.from=band.first;b.dataset.to=band.last;
        b.title='点击查看此组中变化较大的一个样点';
        const range=s===last?offset(s):fmt(s.offset,4)+'–'+fmt(last.offset,4)+' mm';
        const title=document.createElement('b'),caption=document.createElement('span');
        title.textContent=range;caption.textContent=band.subject+(band.level?' · '+fmt(band.level,2)+'%':'');
        b.append(title,caption);b.onclick=()=>{zoom='near';domain=aroundStation(report,band.peak);select(band.peak);};
        list.append(b);
      }
    }
    function showOutline(i) {
      const request=++sequence;
      clearTimeout(timer);$('outline').hidden=true;$('outlineNote').hidden=false;
      const s=report.samples[i];
      if(!s.segments){text('outlineNote','该样点没有交线');return;}
      text('outlineNote','正在生成交线…');
      timer=setTimeout(async()=>{
        if(disposed||sequence!==request)return;
        try {
          const lines=await task.section(i);
          if(disposed||sequence!==request)return;
          if(drawStationOutline($('outline'),lines,s)) {
            $('outline').hidden=false;$('outlineNote').hidden=true;return;
          }
        }catch{/* The main section tool is still available. */}
        if(!disposed&&sequence===request)text('outlineNote','此处预览未生成，请在主图复核。');
      },35);
    }
    function select(index) {
      const samples=report.samples;
      selected=clamp(index,0,samples.length-1);
      const s=samples[selected],d=analysis.findings[selected];
      if(s.offset<domain[0]||s.offset>domain[1]){
        zoom='near';domain=aroundStation(report,selected);
      }
      redraw();showOutline(selected);
      $('range').value=String(selected);
      $('range').setAttribute('aria-valuetext',offset(s));
      $('prev').disabled=selected===0;$('next').disabled=selected===samples.length-1;
      text('kind',kinds[s.type]+' · '+(selected+1)+' / '+samples.length);
      text('position','距起端 '+offset(s)+' · '+fmt(100*s.offset/report.length,3)+'%');
      for(const b of $('bands').children)b.setAttribute('aria-pressed',String(+b.dataset.from<=selected&&selected<=+b.dataset.to));
      const value=(key,n,unit,delta)=>{
        text(key,readings(n,unit,4)+(delta==null?'':'　'+pct(delta)));
        $(key).classList.toggle('sta-exception',delta!=null&&Math.abs(delta)>=+$('threshold').value-1e-10);
      };
      value('area',s.area,'mm²',d.da);
      value('perimeter',s.area==null?null:s.perimeter,'mm',d.dp);
      value('shift',s.shift,'mm',d.dc);
      text('span',s.segments?fmt(s.width,4)+' × '+fmt(s.height,4)+' mm':'—');
      text('mass',weight(s.area));
      text('density',stationMass(1,density)==null?'请回采购面板补充密度。':
        '假定此处代表未加工正截面 · 密度 '+fmt(+density,6)+' g/cm³');
      const caution=s.near?'邻近网格顶点，主图交线可能不同。':s.area==null?'交线异常，请在主图复核。':'';
      text('cutHint',caution+'轴向坐标 '+fmt(-s.constant,6)+' mm · 主图可继续量厚和读圆弧。');
    }
    $('cut').hidden=!onCut;
    $('cut').onclick=()=>{
      if(!onCut||!report||disposed||selected<0)return;
      const payload={part,normal:report.normal.slice(),constant:report.samples[selected].constant};
      dispose();onCut(payload);
    };
    function progress(fraction,label){
      if(disposed)return;
      text('progressText',label);$('progress').value=fraction;
    }
    async function start(){
      try{
        task=await analyzeStations(part,axis,{signal:controller.signal,progress});
        if(disposed||!task){task?.dispose();return;}
        report=task.report;
        const {samples,reference}=report;
        const direction='方向 ('+report.normal.map(v=>fmt(v,5)).join(', ')+')';
        $('name').textContent=direction+'　·　'+name;
        $('name').title=$('name').textContent;
        text('length',readings(report.length,'mm',4));
        text('average',readings(report.average,'mm²',4));
        text('median',readings(reference.area,'mm²',4));
        text('nominal',weight(reference.area));
        const count=type=>samples.filter(s=>s.type===type).length;
        const extra=report.capped||report.reduced?'部分细节受采样上限限制。':'';
        text('sampleInfo','均布 '+count('uniform')+' 点，端部加密 '+count('end')+' 点，几何补查 '+count('feature')+' 点。'+
          '面积和周长对比均布中位数，形心偏移按典型截面对角线折算。标出的是样点范围。'+
          (report.invalid?report.invalid+' 处交线待复核。':'')+
          (report.degenerate?'网格含 '+report.degenerate+' 个退化三角形，需核原图。':'')+extra);
        $('range').max=String(samples.length-1);
        $('chart').setAttribute('aria-valuemin','0');$('chart').setAttribute('aria-valuemax',String(samples.length-1));
        domain=[0,report.length];
        refreshBands();select(analysis.peak);
        $('body').hidden=false;$('foot').hidden=false;$('loading').hidden=true;
      }catch(error){
        if(disposed)return;
        task?.dispose();
        text('progressText',error.message||'此件无法识别可靠的截面。请手动剖切复核。');
        $('progress').hidden=true;text('stop','返回');
      }
    }
    document.body.append(dialog);
    try{dialog.showModal();}catch{dispose();notify('无法打开轴向截面窗口。');return false;}
    initial=setTimeout(start,0);
    return true;
  }
  return {open,reset};
}
