import {esc,download} from './ui.js';
import {scanBatches,incidence,checkSurfaces,relationship} from './interference-batches.js';
import {scan} from './interference-scan.js';

const num=v=>Number(v.toFixed(4)).toString();
const label=p=>'#'+p.id+'　'+p.name;
const path=p=>[p.buy,...p.path].filter(Boolean).join(' / ');
const coord=pair=>pair.point.map(num).join('，');
export function issueLine(pair){
 const extra=Number.isFinite(pair.gap)?'两网格表面最短距离约 '+num(pair.gap)+' mm，'+relationship(pair)+'。':'';
 return extra+'原装配坐标 ('+coord(pair)+') mm 附近，沿 '+pair.axis+' 方向有约 '+num(pair.depth)+' mm 的重叠段。请在受控三维图复核两件装配位置、配合、用量及报价范围，说明是否涉及压配、胶层或重复建模。';
}
export function overlapCsv(pairs,source,scope){
 const cell=s=>{
   if(typeof s==='number')return Number.isFinite(s)?num(s):'';
   let v=String(s||'').replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ufeff]/g,' ').trim();
   if(/^[=+@\-＝＋＠－]/.test(v))v="'"+v;
   return '"'+v.replace(/"/g,'""')+'"';
 };
 return '\ufeff'+[['图纸','抽查范围','A 实例','A 名称','A 路径','B 实例','B 名称','B 路径','抽查方向','采样重叠段 mm','同向命中数','原位 X mm','原位 Y mm','原位 Z mm','网格表面最短距离 mm','表面关系提示','复核说明'],
 ...pairs.map(p=>[source,scope,p.a.id,p.a.name,path(p.a),p.b.id,p.b.name,path(p.b),p.axis,p.depth,p.hits,...p.point,p.gap,relationship(p),'网格抽查疑似，需在原始实体确认。不能据此扣减用量。'])]
 .map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}
export function createInterference({getModel,getSelected,inspectPair,choose}){
 let dialog=null,job=null,cache=null,extendedCache=null;
 function close(){
  job?.abort();job=null;
  const d=dialog;dialog=null;
  if(d?.open)d.close();d?.remove();
 }
 function open(useSelection=getSelected().length>1){
  const m=getModel();if(!m||dialog)return;
  const selection=getSelected();
  const d=document.createElement('dialog');dialog=d;
  d.className='qaDialog hitDialog';d.setAttribute('aria-labelledby','hitTitle');
  d.innerHTML='<div class="qaHead"><div><h2 id="hitTitle">实体重叠抽查</h2><p>'+esc(m.config.name)+'</p></div><div class="space"></div><button class="outlined" data-cmd="export" disabled>导出疑似项 CSV</button><button data-cmd="close" aria-label="关闭重叠抽查">✕</button></div>'+
   '<div class="qaControls"><button data-cmd="all">全部 '+m.parts.length+' 项</button><button data-cmd="selected">所选 '+selection.length+' 项</button><span class="ifSep"></span><button data-cmd="quick" title="在本轮内存与时间预算内抽取">快速</button><button data-cmd="batches" title="先检查所有原位包络，再分批抽查相交候选">分批抽查</button><div class="space"></div><input type="search" aria-label="查找重叠零件" placeholder="名称、路径或 #编号" data-cmd="find"><span data-cmd="progress" role="status"></span></div>'+
   '<div class="ifReport" data-cmd="report"></div>'+
   '<div class="ifRelations" data-cmd="tools" hidden><select aria-label="按关联对数找零件" data-cmd="rank"></select><button data-cmd="classify" class="outlined" title="对本轮所有疑似项再计算网格表面最短距离">复核表面关系</button><select aria-label="按表面关系筛选" data-cmd="kind" hidden></select><span data-cmd="sum"></span></div>'+
   '<div class="qaTable"><table><thead><tr><th>零件 A</th><th>零件 B</th><th>重叠段</th><th>命中线</th><th>证据点 X / Y / Z（mm）</th><th>核对</th></tr></thead><tbody></tbody></table></div>'+
   '<div class="qaPage"><span data-cmd="page"></span><button data-cmd="prev" aria-label="上一页">‹</button><button data-cmd="next" aria-label="下一页">›</button><div class="space"></div><button data-cmd="choose" disabled class="primary">选中全部涉及零件</button></div>'+
   '<p class="qaFoot"><a href="./interference-guide.html" target="_blank" rel="noopener">范围与方法 ↗</a>　在原装配位置，用多条射线抽查闭合网格内部区间是否重叠，忽略隐藏和爆炸效果。重叠段为证据点所在采样线的共同长度，不能用作干涉量公差或扣重依据。接触、局部薄片和微小干涉可能漏检。压配、密封预压、胶层及重复建模须分别确认。</p>';
  document.body.append(d);
  const at=k=>d.querySelector('[data-cmd="'+k+'"]');
  at('selected').disabled=selection.length<2;
  const tbody=d.querySelector('tbody'),perPage=36;
  const prior=useSelection&&typeof useSelection==='object'?useSelection:null;
  let page=0,pairs=[],list=[],scope='',original=!!(prior?prior.original:useSelection)&&selection.length>=2;
  let batches=!!prior?.batches;
  const search=at('find');
  search.value=prior?.search||'';
  const rank=at('rank'),kind=at('kind'),button=at('classify');
  let lastRun=null,initial=prior;
  function summary(restore){
    const grouped=incidence(list);
    at('tools').hidden=!list.length;
    rank.replaceChildren(new Option('涉及 '+grouped.length+' 件 · 按关联对数查看',''));
    for(const [p,n] of grouped.slice(0,120))rank.add(new Option(n+' 对 · '+label(p),String(p.id)));
    rank.value=restore?.rank||'';
    button.hidden=!!list[0]?.checked;button.disabled=false;
    kind.hidden=!button.hidden;
    kind.replaceChildren(new Option('全部 '+list.length+' 对',''));
    if(button.hidden){
      const counts=new Map();
      for(const p of list)counts.set(relationship(p),(counts.get(relationship(p))||0)+1);
      for(const [k,n] of counts)kind.add(new Option(k+' '+n+' 对',k));
      kind.value=restore?.kind||'';
    }
    at('sum').textContent=button.hidden?'包入待核表示网格表面有距离，内部采样却重叠。':'可复核全部疑似项，区分表面接触、相交与可能包入。';
  }
  async function classify(){
    if(!list.length||!lastRun||button.disabled)return;
    const {signal}=job;
    button.disabled=true;
    try{
      const reviewed=await checkSurfaces(list,{signal,progress:(done,total)=>{
        if(!signal.aborted)at('sum').textContent='复核网格表面 '+done+' / '+total+' 对。关闭面板可停止。';
      }});
      if(signal.aborted||m!==getModel())return;
      lastRun.pairs=list=reviewed;summary({rank:rank.value});filtered();
    }catch(e){if(!signal.aborted){button.disabled=false;at('sum').textContent='表面复核未完成。请缩小选择范围，已保留原抽查结果。'}}
  }
  rank.onchange=kind.onchange=()=>{page=0;filtered()};
  function filtered(){
    const keys=search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    pairs=keys.length||rank.value||kind.value?list.filter(r=>{
      const {a,b}=r;
      if(rank.value&&a.id!==+rank.value&&b.id!==+rank.value)return false;
      if(!kind.hidden&&kind.value&&relationship(r)!==kind.value)return false;
      const text=(label(a)+' '+path(a)+' '+label(b)+' '+path(b)).toLowerCase();
      return keys.every(k=>/^#\d+$/.test(k)?[a.id,b.id].includes(Number(k.slice(1))):text.includes(k));
    }):list;
    render();
  }
  search.oninput=()=>{page=0;filtered()};
  const name=p=>'<b>'+esc(label(p))+'</b><small title="'+esc(path(p))+'">'+esc(path(p))+'</small>';
  function render(){
    const pages=Math.max(1,Math.ceil(pairs.length/perPage));
    page=Math.max(0,Math.min(page,pages-1));
    const first=page*perPage;
    tbody.innerHTML=pairs.slice(first,first+perPage).map((v,i)=>
     '<tr><td>'+name(v.a)+'</td><td>'+name(v.b)+'</td><td><b>'+v.axis+' · '+num(v.depth)+' mm</b>'+(v.checked?'<small>'+relationship(v)+(Number.isFinite(v.gap)?' · '+num(v.gap)+' mm':'')+'</small>':'')+'</td><td>'+v.hits+'</td><td>'+esc(coord(v))+'</td><td><button data-pair="'+(i+first)+'">定位</button><button data-section="'+(i+first)+'">剖开</button></td></tr>').join('');
    if(!pairs.length&&list.length)tbody.innerHTML='<tr><td colspan="6">当前筛选无匹配项，请清空名称或切换关联件。</td></tr>';
    at('page').textContent=(pairs.length===list.length?'':pairs.length+' / '+list.length+' 对 · ')+(page+1)+' / '+pages+' 页';
    at('next').disabled=page===pages-1;at('prev').disabled=!page;
    at('choose').disabled=at('export').disabled=!pairs.length;
    d.querySelector('.qaTable').scrollTop=0;
  }
  async function run(){
    job?.abort();job=new AbortController();
    const {signal}=job;
    const base=original?selection:m.parts;
    const parts=base.filter(p=>p.original?.quality!=='placeholder'&&p.original?.quality!=='partial');
    const skip=base.length-parts.length,key=original?parts.map(p=>p.id).sort((a,b)=>a-b).join(','):'all';
    list=pairs=[];lastRun=null;page=0;render();at('tools').hidden=true;
    rank.replaceChildren();kind.replaceChildren();
    at('quick').setAttribute('aria-pressed',String(!batches));
    at('batches').setAttribute('aria-pressed',String(batches));
    at('all').setAttribute('aria-pressed',String(!original));
    at('selected').setAttribute('aria-pressed',String(original));
    at('report').textContent='正在核对网格和原位包络…';
    at('progress').textContent='正在开始';
    try{
      if(skip&&parts.length<2)throw Error('排除占位或局部网格 '+skip+' 项后，不足两件。请选择实体零件。');
      const progress=(n,t,meta)=>{
        if(signal.aborted)return;
        at('progress').textContent='抽查 '+Math.floor(100*n/t)+'%';
        if(meta?.stage==='batch')at('report').textContent='第 '+meta.round+' 批　·　包络候选 '+meta.count+' 对　·　已处理 '+meta.done+' 对　·　已发现 '+meta.hits+' 个疑似项。关闭面板可停止。';
      };
      const stored=batches?extendedCache:cache;
      const r=stored?.model===m&&stored.key===key?stored.data:await (batches?scanBatches:scan)(parts,{progress,signal,chord:m.native?.chord});
      if(signal.aborted||m!==getModel())return;
      if(batches)extendedCache={model:m,key,data:r};
      else cache={model:m,key,data:r};
      list=r.pairs;
      scope=(original?'所选':'全部')+parts.length+' 项 · 纳入 '+r.eligible+' 项 · 排除 '+r.excluded+' 项 · 已查 '+r.tested+' 对 · 略过 '+r.skipped+' 对'+(r.truncated?'，达到抽查上限':'');
      if(r.batch)scope=(original?'所选':'全部')+parts.length+' 项 · 参与包络初筛 '+r.screened+' 项 · 候选 '+r.candidates+' 对 · '+r.batches+' 批有效抽查 '+r.tested+' 对 · 非闭合或数据无效 '+r.invalid+' 对 · 其余未完成 '+(r.skipped-r.invalid)+' 对'+(r.truncated?'，达到上限':'');
      if(skip)scope+=' · 已排除占位或局部网格 '+skip+' 项';
      const source=m.config.scope;
      if(source)scope+=(source.stepBranch?' · STEP 选读 ':' · Creo 仅载入 ')+source.included+' / '+source.selected+' 项';
      at('progress').textContent=list.length?'疑似重叠 '+list.length+' 对':r.tested?'本轮无疑似项':r.candidates?'无有效抽查':'无相交候选';
      at('report').textContent=scope+(r.budgetExcluded?'。其中 '+r.budgetExcluded+' 项超出本轮预算，可选择分批抽查。':'');
      lastRun=r;page=initial?.page||0;summary(initial);initial=null;filtered();
      if(!list.length)tbody.innerHTML='<tr><td colspan="6">'+(r.eligible<2||r.candidates&&!r.tested?'有效抽查不足，请选择实体或核对导入范围。':'本轮抽样没有发现重叠段。关键配合仍需在原始实体上检查。')+'</td></tr>';
    }catch(e){
      if(signal.aborted)return;
      at('progress').textContent='未完成';
      at('report').textContent=e.message||'无法完成，请缩小选择范围';
    }
  }
  d.addEventListener('close',()=>{if(dialog===d)close()});
  d.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    const {cmd,pair,section}=b.dataset;
    if(cmd==='close')close();
    else if(cmd==='classify')classify();
    else if(cmd==='quick'||cmd==='batches'){batches=cmd==='batches';run()}
    else if(cmd==='selected'||cmd==='all'){original=cmd==='selected';run()}
    else if(cmd==='prev'||cmd==='next'){page+=cmd==='prev'?-1:1;render()}
    else if(cmd==='choose'){
      const members=[...new Set(pairs.flatMap(p=>[p.a,p.b]))];close();choose(members,'only',true);
    }else if(cmd==='export'){
      download(new Blob([overlapCsv(pairs,m.config.name,scope+(pairs.length!==list.length?' · 筛选后 '+pairs.length+' / '+list.length+' 对':''))],{type:'text/csv;charset=utf-8'}),(batches?'内部分批重叠抽查_':'内部重叠抽查_')+pairs.length+'对.csv');
    }else if(section!=null||pair!=null){
      const hit=pairs[+(section??pair)];close();inspectPair(hit,section!=null,{original,batches,search:search.value,page,kind:kind.value,rank:rank.value});
    }
  });
  d.showModal();run();
 }
 return {open,reset(){cache=extendedCache=null;close()}};
}
