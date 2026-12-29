import {frames,regions,renderMap} from './revision-map.js';
import {summarizeDiff,comparisonLimits} from './revision-diff.js';
import {packageGeometry} from './material-list.js';
import {esc,num,signed} from './revision-output.js';

const modes=[['overlay','叠合'],['split','并排'],['wipe','滑动'],['old','旧版'],['now','新版']];
const label=k=>k==='old'?'旧版':'新版';
const n=x=>Number.isFinite(x)?x.toLocaleString('zh-CN',{maximumFractionDigits:3}):'待核';
const distanceText=x=>Number.isFinite(x)?n(x)+' mm':'待核';
const btn=(action,title,attrs='')=>'<button data-rv-action="'+action+'" '+attrs+'>'+title+'</button>';
const coord=p=>p.toArray().map(x=>n(x)).join('，');
function html(){
 return `<div class="rv-picture"><div class="rv-views">${modes.map(([key,title])=>btn(key,title)).join('')}
 <label><input type="checkbox" data-rv="xray" checked>透视差异</label><label><input type="checkbox" data-rv="only">只看差异</label>${btn('fit','复位')}</div>
 <div class="rv-main" data-rv="surface">
   <div class="rv-mid" hidden></div><div class="rv-cross" hidden></div>
   <div class="rv-panes" hidden><span>旧版</span><span>新版</span></div>
   <div class="rv-work" data-rv="work"><b data-rv="process" role="status">准备对齐图纸…</b><progress max="1"></progress>
   <div>${btn('stop','停止计算')}${btn('retry','重新计算','hidden')}${btn('list','查看零件清单')}</div></div>
 </div><input data-rv="cut" type="range" min="0" max="100" value="50" aria-label="滑动对比分界" hidden>
 <div data-rv="sample" class="rv-probe-card" hidden></div>
 <div class="rv-key"><span>旧版差异</span><span>新版差异</span><span>其余表面</span><small data-rv="inspect">点表面看偏差 · 透视时优先取差异面</small></div></div>
 <div class="rv-info">
  <div class="rv-align"><strong>对齐方式</strong><select data-rv="align" aria-label="对齐方式"><option value="auto">自动旋转与平移</option><option value="world">图纸原位</option></select></div>
  <div data-rv="fit"></div>
  <div class="rv-limit"><label>偏差阈值<input data-rv="limit" type="number" min="0.0001" max="10000" step="any">mm</label>${btn('apply','更新')}</div>
  <div data-rv="summary"></div>
  <div data-rv="hotspots"></div>
  <div class="rv-meta" data-rv="meta"></div>
 </div>`;
}
export function comparisonInput(sets){
 const transfers=[],seen=new Map(),body={};
 const all=sets.old.concat(sets.now);
 const sum=k=>all.reduce((acc,p)=>acc+k(p.mesh.geometry),0);
 if(all.length>comparisonLimits.parts||sum(g=>g.attributes.position.count)>comparisonLimits.vertices||
  sum(g=>(g.index||g.attributes.position).count/3)>comparisonLimits.triangles)
  throw Error('两图合计超过 100 万三角面、300 万顶点或 3,000 件。请从零件清单选择一对图件局部对齐。');
 for(const side of ['old','now'])body[side]=sets[side].map(p=>({
   ...packageGeometry(p,transfers,seen),m:Array.from(p.matrix.elements)
 }));
 return {transfers,body};
}
function volumeInfo(state){
 const parts=[state.reference,state.current];
 if(parts.some(s=>s.skipped||s.range||s.parts.some(p=>!p.volume)))return '两版有缺件、范围限制或体积待核，请在清单逐项核对。';
 const sums=parts.map(s=>s.parts.reduce((v,p)=>v+p.mesh,0)/1000);
 if(parts.some(s=>s.parts.some(p=>!p.mesh)))return '体积依据待核，请查看零件清单。';
 return '网格体积合计 '+n(sums[0])+' → '+n(sums[1])+' cm³，差 '+signed(sums[1]-sums[0])+' cm³。多件重合未扣除。';
}
export function createStage(host,{old,now,state,mode,tolerance,showList,showPart,pair,showAll,onCheck,onReady=()=>{}}){
 const sets={old:pair?[pair.old]:old.parts,now:pair?[pair.now]:now.parts};
 host.innerHTML=html();
 const field=k=>host.querySelector('[data-rv="'+k+'"]'),op=k=>host.querySelector('[data-rv-action="'+k+'"]');
 let task=null,view=null,result=null,drawing=null,zones=[],selected=-1,layout='overlay',closed=false,stats;
 field('align').value=mode;field('limit').value=tolerance;
 const limit=field('limit'),surface=field('surface'),only=field('only'),xray=field('xray'),cut=field('cut');
 const progress=host.querySelector('progress');
 let picked=null;
 function inspect(hit){
  picked=hit;
  const q=hit?.pair,el=field('sample');
  el.hidden=!q;
  if(q){
   const geo=esc(hit.name)+' → '+esc(q.target.p.name);
   const delta=q.delta.toArray().map((x,i)=>'XYZ'[i]+' '+(Math.abs(x)<.00005?'0':(x>0?'+':'')+x.toFixed(4))).join('　');
   const d=q.distance>1e-8&&q.distance<.0001?'＜0.0001':Number(q.distance.toFixed(4));
   el.innerHTML='<div><b>'+label(hit.side)+'选点到'+label(q.target.side)+'最近面　'+d+' mm</b><small>新减旧　'+delta+' mm</small>'+
    '<small title="'+geo+'">'+geo+'</small></div><div>'+btn('approach','放大')+
    (drawing?.parts.length===2&&onCheck&&(pair||![state.reference,state.current].some(s=>s.skipped))?btn('trace','查毛坯'):'')+btn('unpin','×','aria-label="清除选点"')+'</div>';
  }
  field('inspect').textContent=hit?label(hit.side)+' · '+hit.name+'　面片最大 '+distanceText(hit.value):xray.checked&&!only.checked?'点表面看偏差 · 透视时优先取差异面':'点击表面查看面片最大偏差';
 }
 function setLayout(m){
  layout=m;
  for(const [k] of modes)op(k).setAttribute('aria-pressed',String(m===k));
  surface.querySelector('.rv-panes').hidden=surface.querySelector('.rv-mid').hidden=!['split','wipe'].includes(m);
  surface.style.setProperty('--mid',(m==='split'?50:+cut.value)+'%');cut.hidden=m!=='wipe';
  xray.disabled=only.checked;
  view?.setLayout(m,only.checked,+cut.value/100,xray.checked&&!only.checked);if(!picked)inspect(null);
 }
 function warning(msg){
  field('work').hidden=false;progress.hidden=true;field('process').textContent=msg;op('stop').hidden=true;op('retry').hidden=false;
 }
 function stop(){
  task?.terminate();task=null;
 }
 function clear(){
  onReady(null);stop();view?.dispose();view=drawing=result=null;zones=[];selected=-1;
  for(const k of ['summary','fit','hotspots'])field(k).replaceChildren();
  surface.querySelector('.rv-cross').hidden=true;
 }
 function run(){
  clear();inspect(null);setLayout(layout);
  field('meta').innerHTML=(pair?'<b>局部对齐</b><p>'+esc(pair.old.name)+' → '+esc(pair.now.name)+'</p>'+btn('all','返回整体对齐'):'<b>装配范围</b><p>'+old.parts.length+' 件 → '+now.parts.length+' 件　·　含隐藏零件</p><p>'+esc(volumeInfo(state))+'</p>')+
    '<p>以顶点和三角面重心到对侧表面的距离筛查。彩色标出有采样点超过阈值的面片，不能直接作为增减料体积或公差验收结果。</p>';
  op('retry').hidden=true;op('stop').hidden=false;field('work').hidden=false;
  progress.hidden=false;progress.value=0;field('process').textContent='准备网格…';
  try{
   const {body,transfers}=comparisonInput(sets);
   const w=new Worker(new URL('./revision-diff-worker.js',import.meta.url),{type:'module'});task=w;
   w.onerror=e=>{e.preventDefault();if(task===w){stop();warning('三维对齐中断，请检查离线文件，或改用较小的单件。')}};
   w.onmessage=({data})=>{
    if(closed||task!==w)return;
    if(data.type==='progress'){progress.value=data.value;field('process').textContent=data.message+'　'+Math.round(100*data.value)+'%';return}
    stop();
    if(data.type==='error'){warning(data.message);return}
    try{
     result=data.result;drawing=frames(sets,result);view=renderMap(surface,drawing,inspect);
     present();field('work').hidden=true;setLayout(layout);onReady({drawing,alignment:result.alignment,mode,pair,sources:[state.reference,state.current].map(({name,hash,skipped,range})=>({name,hash,skipped,range})),activePeak:()=>picked?.point?.toArray()??zones[selected]?.peak?.toArray()});
    }catch(e){clear();warning('差异图未能显示。'+e.message)}
   };
   w.postMessage({...body,mode,tolerance},transfers);
  }catch(e){stop();warning(e.message)}
 }
 function present(){
  const fit=result.alignment,m=fit.matrix;
  const identity=mode==='world';
  const incomplete=!pair&&[state.reference,state.current].some(s=>s.skipped||s.range);
  const low=fit.confidence==='low';
  field('fit').innerHTML='<div class="rv-confidence '+(low||fit.ambiguous?'warn':'')+'"><b>'+
     (identity?'保持原坐标':low?'需核对套合方向':fit.ambiguous?'有多个相近方向':fit.confidence==='high'?'套合可信度较高':'建议复核套合')+'</b> · 旋转 '+n(fit.angle)+'°</div>'+
    '<details><summary>对齐依据与范围</summary><p>旧版映射到新版。刚体变换平移分量（mm） '+m.slice(12,15).map(v=>n(v)).join('，')+
    '。两侧抽样 '+fit.samples+' 点，均方根距离 '+n(fit.initialRms)+' → '+n(fit.rms)+' mm。'+n(100*fit.overlap)+'% 的样点落在 '+num(fit.tolerance)+' mm 内。</p></details>'+
    (incomplete?'<p class="rv-warn">有选读或跳过的内容。差异只覆盖已载入范围，请核实装配完整性。</p>':'')+
    fit.warnings.map(v=>'<p class="rv-warn">'+esc(v)+'</p>').join('');
  stats=summarizeDiff(result,tolerance);
  zones=regions(drawing,tolerance);view.update(tolerance,zones);selected=-1;
  const total=Math.max(stats.old.max,stats.now.max);
  field('summary').innerHTML='<div class="rv-topvalue"><small>双向最大采样偏差</small><strong>'+distanceText(total)+'</strong></div>'+
    '<table><thead><tr><th>方向</th><th>最大 mm</th><th>面积约 mm²</th></tr></thead><tbody>'+
   ['old','now'].map(k=>'<tr><td>'+label(k)+'</td><td>'+n(stats[k].max)+'</td><td>'+n(stats[k].changedArea)+'</td></tr>').join('')+
   '</tbody></table><small>仅统计重心超阈面片的面积。</small>';
  hotspots();
 }
 function hotspots(){
  const count=zones.length;
  const start=selected>=0?Math.floor(selected/24)*24:0;
  field('hotspots').innerHTML='<div class="rv-spothead"><strong>变化区域 · '+count+'</strong>'+
   (count?btn('prev','‹','aria-label="上一处差异"')+btn('next','›','aria-label="下一处差异"'):'')+'</div>'+
    (selected>=0?btn('locate','在零件清单定位第 '+(selected+1)+' 处峰值件 →','class="rv-locate"'):'')+
    (count?'<small>按相邻位置归组，点击放大。颜色对应所在版本。</small>':'<p>本次采样未发现超阈点。微小改动可降低阈值或选择精细网格复核。</p>')+
    zones.slice(start,start+24).map((z,k)=>'<button class="rv-region" aria-pressed="'+(selected===start+k)+'" data-area="'+(start+k)+'" title="'+esc(z.name)+'"><i>'+String(start+k+1).padStart(2,'0')+'</i><span>'+esc(z.name)+'<small>'+[z.old?'旧版':'',z.now?'新版':''].filter(Boolean).join(' / ')+' · '+z.count+' 个面片</small></span><b>'+distanceText(z.max)+'</b></button>').join('')+
    (count>24?'<small>第 '+(start+1)+'–'+Math.min(count,start+24)+' 处，共 '+count+' 处。用箭头逐处切换。</small>':'')+
    btn('export','导出差异明细 CSV','class="outlined rv-savetab"');
 }
 function select(j){
  if(!zones.length)return;
  selected=(j+zones.length)%zones.length;
  const z=zones[selected];
  if(layout==='old'&&!z.old||layout==='now'&&!z.now)setLayout('overlay');
  view.select(z);hotspots();
  const card=field('hotspots').querySelector('[data-area="'+selected+'"]');
  card.scrollIntoView({block:'nearest'});
  field('inspect').textContent='区域 '+(selected+1)+' · '+label(z.side)+'峰值（mm） '+coord(z.peak);
 }
 function writeCsv(){
  const rows=[['旧图',old.config.name],['新图',now.config.name],['范围',pair?pair.old.name+' → '+pair.now.name:'全图'],
   ['旧图载入',state.reference.range||'按文件载入','跳过',state.reference.skipped],['新图载入',state.current.range||'按文件载入','跳过',state.current.skipped],
   ['方式',mode==='auto'?'刚体套合':'原位'],['阈值 mm',tolerance],['套合可信度',result.alignment.confidence],
   ['核对提示',result.alignment.warnings.join(' ')],['旧到新矩阵 · 列主序',...result.alignment.matrix],
   ['版本','面片最大采样距离 mm','有超阈样点的面片数','重心面积约 mm²','总面片数'],
   ...['old','now'].map(k=>[label(k),stats[k].max,stats[k].changed,stats[k].changedArea,stats[k].total]),
   ['区域','峰值所在版本','峰值所在件','实例 ID','峰值 mm','X mm','Y mm','Z mm','旧面片','新面片'],
   ...zones.map((z,j)=>[j+1,label(z.side),z.name,z.id,z.max,...z.peak.toArray(),z.old,z.now])];
  const quote=x=>{let s=String(x).replace(/[\r\n\t]/g,' ');if(typeof x!=='number'&&/^\s*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
  const link=document.createElement('a');
  const url=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  link.href=url;link.download='内部三维差异.csv';host.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
 }
 function apply(){
  if(!(limit.valueAsNumber>=.0001&&limit.valueAsNumber<=10000)){
   limit.setCustomValidity('请输入 0.0001 到 10,000 mm。');limit.reportValidity();return;
  }
  tolerance=limit.valueAsNumber;state.distance=tolerance;inspect(null);
  if(result){view.reset();present()}
  else run();
 }
 surface.addEventListener('dblclick',e=>{if(e.target.tagName==='CANVAS'&&view){selected=-1;hotspots();inspect(null)}});
 const listeners=new AbortController(),opt={signal:listeners.signal};
 host.addEventListener('click',e=>{
  const button=e.target.closest('button');if(!button)return;
  if(button.dataset.area!=null){select(+button.dataset.area);return}
  const a=button.dataset.rvAction;
  if(a==='list')return showList();
  if(a==='locate'&&zones[selected])return showPart(zones[selected]);
  if(a==='all')return showAll();
  if(a==='stop'){stop();warning('已停止计算。图纸仍可查看。');return}
  if(a==='retry'){run();return}
  if(a==='apply'){apply();return}
  if(modes.some(([k])=>k===a)){setLayout(a);return}
  if(!view)return;
  if(a==='approach')return view.approach();
  if(a==='trace'&&picked?.point)return onCheck?.(picked.point.toArray());
  if(a==='unpin')return view.clearProbe();
  if(a==='fit'){view.reset();selected=-1;hotspots();inspect(null)}
  if(a==='prev'||a==='next')select(a==='prev'?(selected<0?-1:selected-1):selected+1);
  if(a==='export')writeCsv();
 },opt);
 xray.onchange=only.onchange=cut.oninput=()=>setLayout(layout);
 field('align').onchange=e=>{mode=e.target.value;state.alignMode=mode;run()};
 limit.oninput=()=>limit.setCustomValidity('');
 limit.onkeydown=e=>{if(e.key==='Enter')apply()};
 run();
 return {resize:()=>view?.request(),dispose(){closed=true;listeners.abort();clear()}};
}
