import {createVolumeQueue} from './material-list.js';
import {esc,download} from './ui.js';
import {samePlace,partCheck,qualityLabels,qualitySummary,qualityCsv} from './model-quality.js';
import {displayScope} from './bom-range.js';

const perPage=65;
const decimal=n=>Number.isFinite(n)?Number(n.toPrecision(7)).toLocaleString('zh-CN',{maximumSignificantDigits:7}):'—';
function layout(model){
 const s=model.config.scope;
 const coverage=displayScope(model)||(s?.stepBranch?'STEP 选读 '+s.included+' / '+s.selected+' 项':s?'Creo 原件仅含已还原的 '+s.included+' / '+s.selected+' 项':model.skipped?'导入时略过 '+model.skipped+' 个空网格':'按装配原位计算');
 return '<div class="qaHead"><div><h2 id="qaTitle">图纸核对</h2><p>'+esc(model.config.name)+'　·　'+esc(coverage)+'</p></div><div class="space"></div>'+
 '<button data-act="overlapCheck" class="primary">实体重叠抽查</button><button data-act="export" class="outlined">导出筛选 CSV</button><button aria-label="关闭图纸核对" data-act="close">✕</button></div>'+
 '<div class="qaStrip">'+Object.entries(qualityLabels).map(([key,name])=>'<button data-tab="'+key+'">'+name+'<strong>—</strong></button>').join('')+'</div>'+
 '<div class="qaControls"><input type="search" placeholder="查名称、路径、材料或待核事项" aria-label="筛选图纸核对"><label><input type="checkbox" data-act="selection">仅模型所选</label>'+
 '<div class="space"></div><span data-ref="progress" role="status"></span><button data-act="resume" class="outlined" hidden>继续核对</button></div>'+
 '<div class="qaTable"><table><thead><tr><th><label><input type="checkbox" data-act="all" aria-label="勾选筛选内全部零件">零件与路径</label></th><th>网格 mm³</th><th>积分 mm³</th><th>原图 mm³</th><th>最大偏差</th><th>依据与待核项</th><th></th></tr></thead><tbody></tbody></table></div>'+
 '<div class="qaPage"><span data-ref="page"></span><button data-act="back" aria-label="上一页">‹</button><button data-act="next" aria-label="下一页">›</button><div class="space"></div><button data-act="reset">清空勾选</button><span data-ref="amount"></span><button data-act="select" class="outlined">回到树中选择</button><button data-act="focus" class="primary">单独放大</button></div>'+
 '<p class="qaFoot"><a href="./quality-guide.html" target="_blank" rel="noopener">如何验图 ↗</a>　网格、实体积分与原图校验体积按可用值两两比较。以积分或原图为基准，任一偏差超过 2% 暂停自动估重。这是试算提醒，不能用于验收。同位按相同原位包络和三角面数初筛，含异名件，仍逐项计数，需核对数量及材料。</p>';
}
export function createQuality({getModel,getSelected,choose,focus,notify,overlapCheck,queue=createVolumeQueue()}){
 let el=null,refresh=null;
 function close(){
   if(!el)return;
   queue.cancel();
   const d=el;el=refresh=null;
   if(d.open)d.close();
   d.remove();
 }
 function open(initial='all'){
   const m=getModel();if(!m||el)return;
   const parts=m.parts,overlap=samePlace(parts),selected=new Set(getSelected());
   const s=m.config.scope;
   const scope=displayScope(m)||(s?'已纳入 '+s.included+' / '+s.selected+' 项':m.skipped?'已略过 '+m.skipped+' 个空网格':'已导入 '+parts.length+' 项');
   const d=document.createElement('dialog');el=d;
   d.className='qaDialog';d.setAttribute('aria-labelledby','qaTitle');d.innerHTML=layout(m);
   document.body.append(d);
   const find=k=>d.querySelector('[data-act="'+k+'"]');
   const at=k=>d.querySelector('[data-ref="'+k+'"]');
   const search=d.querySelector('[type="search"]'),body=d.querySelector('tbody');
   const tabs=[...d.querySelectorAll('[data-tab]')],marked=new Set();
   const text=parts.map(p=>[p.name,p.alias,p.buy,p.path.join(' / '),p.cad?.material].join(' ').toLowerCase());
   let page=0,tab=Object.hasOwn(qualityLabels,initial)?initial:'all',rows=[],visible=[],busy=false,stamp=0;
   const task=parts.filter(p=>p.cad?.kind!=='surface');
   function markStatus(){
    const total=marked.size;
    at('amount').textContent='已勾选 '+total+' 项';
    find('focus').disabled=find('select').disabled=find('reset').disabled=!total;
    const inView=visible.reduce((n,r)=>n+Number(marked.has(r.p)),0);
    find('all').disabled=find('export').disabled=!visible.length;
    find('all').indeterminate=inView>0&&inView<visible.length;
    find('all').checked=!!inView&&inView===visible.length;
   }
   function paint(scroll=false){
    const pages=Math.max(1,Math.ceil(visible.length/perPage));
    page=Math.max(0,Math.min(pages-1,page));
    const start=page*perPage;
    at('page').textContent=visible.length+' 项　'+(page+1)+' / '+pages+' 页';
    find('back').disabled=!page;find('next').disabled=page>=pages-1;
    body.innerHTML=visible.slice(start,start+perPage).map(r=>{
      const {p,delta}=r;
      const path=[p.buy,...p.path].filter(Boolean).join(' / '),name=(p.alias?p.alias+' · ':'')+p.name;
      return '<tr data-state="'+r.status+'"><td><label><input type="checkbox" data-id="'+p.id+'" '+(marked.has(p)?'checked':'')+'><span title="'+esc(path+' / '+name)+'"><b>'+esc(name)+'</b><small>#'+p.id+' '+esc(path)+'</small></span></label></td>'+
       '<td>'+decimal(r.mesh)+'</td><td>'+decimal(r.integral)+'</td><td>'+decimal(r.recorded)+'</td><td>'+(delta===null?'—':(delta*100).toFixed(3)+'%')+'</td>'+
       '<td><b>'+esc(r.why)+'</b>'+(r.material?'<small title="原图材料标记，尚未套用">'+esc(r.material.slice(0,60))+'</small>':'')+'</td><td><button data-go="'+p.id+'">定位</button></td></tr>';
    }).join('')||'<tr><td colspan="7">当前筛选无匹配项</td></tr>';
    if(scroll)d.querySelector('.qaTable').scrollTop=0;
    markStatus();
   }
   function filter(reset=false){
     if(reset)page=0;
     const query=search.value.trim().toLowerCase();
     const taken=find('selection').checked;
     const scope=rows.filter(r=>(!taken||selected.has(r.p))&&(!query||text[r.p.id].includes(query)||r.why.toLowerCase().includes(query)));
     const counts=qualitySummary(scope);
     for(const b of tabs){
       b.setAttribute('aria-pressed',String(tab===b.dataset.tab));b.lastElementChild.textContent=counts[b.dataset.tab].toLocaleString('zh-CN');
     }
     visible=tab==='all'?scope:scope.filter(r=>tab==='overlap'?r.group:r.status===tab);
     paint(reset);
   }
   refresh=()=>{
     if(d!==el||m!==getModel())return;
     rows=parts.map(p=>partCheck(p,queue.result(p),overlap.get(p)));
     if(!busy&&find('resume').hidden)at('progress').textContent=m.native?.pending?'等待实体积分…':'已完成几何核对';
     filter();
   };
   function run(){
     busy=true;find('resume').hidden=true;
     queue.start(task,(done,n,error)=>{
       if(d!==el)return;
       busy=!error&&done<n;
       at('progress').textContent=error||'网格核对 '+done+' / '+n;
       find('resume').hidden=!error;
       if(!busy||performance.now()-stamp>400){stamp=performance.now();refresh()}
     });
   }
   function take(items,zoom){
     if(!items.length||m!==getModel())return;
     close();
     if(zoom)focus(items);else choose(items,'only',true);
   }
   d.addEventListener('close',()=>{if(el===d)close()});
   d.addEventListener('keydown',e=>e.stopPropagation());
   search.addEventListener('input',()=>filter(true));
   find('selection').disabled=!selected.size;
   d.addEventListener('change',e=>{
     const target=e.target;
     if(target.dataset.id!=null){
       const p=parts[+target.dataset.id];if(target.checked)marked.add(p);else marked.delete(p);markStatus();
     }else if(target===find('all')){
       for(const r of visible)if(target.checked)marked.add(r.p);else marked.delete(r.p);
       paint();
     }else if(target===find('selection'))filter(true);
   });
   d.addEventListener('click',e=>{
     const b=e.target.closest('button');if(!b)return;
     const {act,tab:t,go}=b.dataset;
     if(go!=null)take([parts[+go]],false);
     else if(t){tab=t;filter(true)}
     else if(act==='close')close();
     else if(act==='overlapCheck'){close();overlapCheck()}
     else if(act==='select'||act==='focus')take(Array.from(marked),act==='focus');
     else if(act==='resume')run();
     else if(act==='back'||act==='next'){page+=act==='next'?1:-1;paint(true)}
     else if(act==='reset'){marked.clear();paint()}
     else if(act==='export'){
       download(new Blob([qualityCsv(visible,m.config.name,scope)],{type:'text/csv;charset=utf-8'}),'内部图纸核对_'+qualityLabels[tab]+'_'+visible.length+'项.csv');
       notify('已按当前筛选导出 '+visible.length+' 项');
     }
   });
   d.showModal();refresh();run();
 }
 return {open,reset:close,refreshNative:()=>refresh?.()};
}
