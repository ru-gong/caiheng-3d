import {findNearby} from './adjacent.js';
import {esc,icon,fmt,download} from './ui.js';

export function proximityPanel(el,{getModel,highlight,go}){
 let subject=null,result=null,job=null,limit=3,visible=false,over=null;
 const q=s=>el.querySelector(s);
 function clear(){
   if(over)highlight(null);
   over=null;
 }
 function close(){
   if(!subject)return;
   clear();job?.abort();job=null;
   el.hidden=true;el.replaceChildren();subject=null;result=null;
 }
 function open(a,resume,preset){
   close();subject=a;
   if(resume){limit=resume.limit;visible=resume.visible}
   else {visible=false;if(preset)limit=3}
   el.hidden=false;
   el.innerHTML=`<section class="nb-header">
     <div><b>找相邻件</b><button title="返回看图" data-near="close">${icon('close')}</button></div>
     <h3 title="${esc(a.name)}">#${a.id}　${esc(a.name)}</h3>
     <form><label>距离 ≤ <input type="number" min="0" max="10000" required step="any" value="${limit}" aria-label="距离上限（毫米）"> mm</label>
      <button class="primary" type="submit">查找</button></form>
     <label><input type="checkbox" ${visible?'checked':''}>仅查当前可见件</label>
     <p>按原装配位置量网格表面。默认含隐藏件，排除已知占位、开口或局部网格。</p>
   </section>
   <div role="status" class="nb-message"></div><div class="nb-list"></div>`;
   q('form').onsubmit=e=>{e.preventDefault();run()};
   q('input[type=checkbox]').onchange=()=>{if(q('form').reportValidity())run();else invalidate()};
   q('input[type=number]').oninput=invalidate;
   if(resume){result=resume;render()}else run(preset);
 }
 function invalidate(){
   job?.abort();job=null;result=null;clear();q('.nb-list').replaceChildren();
   q('.nb-message').textContent='输入距离后按回车查找';
 }
 async function run(preset){
   invalidate();
   const a=subject,model=getModel(),controller=job=new AbortController();
   limit=q('input[type=number]').valueAsNumber;visible=q('input[type=checkbox]').checked;
   const status=q('.nb-message');
   status.innerHTML='正在查找 <span></span><button data-near="stop">停止</button>';
   const progress=(n,total)=>{if(job===controller)q('.nb-message span').textContent=n+' / '+total};
   try{
    const res=await findNearby(a,model.parts,limit,{visible,signal:controller.signal,progress});
    if(job!==controller||a!==subject||getModel()!==model)return;
    result=res;render();
    const index=preset?.id!=null?res.rows.findIndex(r=>r.b.id===preset.id):-1;
    if(index>=0){
      q('[data-pair="'+index+'"]').scrollIntoView({block:'center'});
      go(res.rows[index],true,res);
    }
   }catch(e){
    if(job===controller)status.textContent=e.message||'查找未完成';
   }finally{if(job===controller)job=null}
 }
 function render(){
   const {rows,limit,hidden,excluded,visible,unknown,pending,total}=result;
   const notDone=unknown.length+pending,done=total-notDone;
   q('.nb-message').innerHTML=`<strong>${fmt(limit,4)} mm 内 · ${rows.length} 件</strong>
    <details><summary>${visible?'仅可见':'全图'} · 实测 ${done} 对 · 排除 ${excluded} 件</summary>
    另跳过隐藏件 ${hidden}。包络相距过远 ${result.pruned} 件，实测超过上限 ${result.outside} 件。${getModel().config.scope||getModel().skipped?'当前只核对已载入部分。':''}
    ${unknown.length?'未算完 '+unknown.slice(0,12).map(p=>'#'+p.id).join('、')+'，可选择两件按 J 重测。':''}</details>
    ${notDone?'<div class="rd-alert">'+notDone+' 对待核，列表不完整。'+(pending?'本次最多检查 512 对，试试缩小范围。':'')+'</div>':''}
    <p>${rows.length?'点名称看两件，点剖切看最近处。零距可能接触或相交。':'当前已完成的测量中没有符合条件的邻件。'}</p>`;
   const list=q('.nb-list');
   if(rows.length>0){
    const controls=document.createElement('div');
    controls.className='nb-filter';
    controls.innerHTML='<input type="search" placeholder="找名称或 #编号" aria-label="搜索相邻件"><select aria-label="按间距筛选"><option value="all">全部</option><option value="apart">有间距</option><option value="touch">近零</option></select><button data-near="csv" title="导出本次已核对的邻件及最近点坐标">CSV</button>';
    q('.nb-message').append(controls);
    const search=controls.querySelector('input'),kind=controls.querySelector('select');
    const feedback=document.createElement('small');feedback.role='status';q('.nb-message').append(feedback);
    search.value=result.filterText||'';kind.value=result.filterKind||'all';
    function filter(){
     const term=search.value.trim().toLowerCase(),id=/^#\d+$/.test(term)?Number(term.slice(1)):null;
     result.filterText=search.value;result.filterKind=kind.value;
     let count=0;
     rows.forEach(({b,gap,precision},i)=>{
       const touch=gap<=Math.max(.001,precision||0);
       const ok=(kind.value==='all'||(kind.value==='touch')===touch)&&
         (id!=null?b.id===id:[b.name,b.raw,b.alias,b.original?.source,...b.path].join(' ').toLowerCase().includes(term));
       list.children[i].hidden=!ok;
       if(ok)count++;
     });
     feedback.textContent=(count===rows.length?'':'筛选后 '+count+' 件　')+(kind.value==='all'?'':'近零按 0.001 mm 或数值精度取较大值');
    }
    search.oninput=kind.onchange=filter;
   }
   list.innerHTML=rows.map(({b,gap},i)=>{
    const label=gap===0?'约 0':gap<.001?'＜0.001':fmt(gap,3);
    return `<div data-pair="${i}">
     <button data-near="pair" title="${esc([...b.path,b.name].join(' / '))}"><span><i style="background:#${b.displayColor.getHexString()}"></i>${esc(b.name)}</span>
     <small>#${b.id}${b.mesh.visible?'':' · 已隐藏'}</small><b>${label} mm</b></button>
     <button data-near="cut" title="剖切到最近处">剖切</button></div>`;
   }).join('');
   q('.nb-filter input')?.oninput();
 }
 function exportList(){
   if(!result?.rows?.length)return;
   const quote=x=>{
    if(typeof x==='number')return String(x);
    const t=String(x??'').replace(/[\r\n\t\u0000]/g,' ');
    return '"'+(/^[\s]*[=+@＝＋＠－-]/.test(t)?"'":'')+t.replaceAll('"','""')+'"';
   };
   const rows=[['原位网格表面距离 · 零距可能接触或相交','范围','上限 mm','排除件数','未完成对数','A 编号','A 名称','B 编号','B 名称','B 装配路径','B 在查找时可见','距离 mm','A X mm','A Y mm','A Z mm','B X mm','B Y mm','B Z mm']];
   for(const {a,b,gap,pointA,pointB} of result.rows){
    rows.push([getModel().config.name,result.visible?'可见件':'含隐藏件',result.limit,result.excluded,result.pending+result.unknown.length,a.id,a.name,b.id,b.name,b.path.join(' / '),b.mesh.visible?'是':'否',gap,...pointA,...pointB]);
   }
   download(new Blob(['\ufeff',rows.map(r=>r.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),'原位相邻件-'+subject.id+'.csv');
 }
 el.onclick=e=>{
   const k=e.target.closest('[data-near]')?.dataset.near;
   if(!k)return;
   if(k==='close')return close();
   if(k==='csv')return exportList();
   if(k==='stop'){invalidate();q('.nb-message').textContent='已停止。点击查找可重试。';return}
   const b=e.target.closest('[data-pair]'),r=result?.rows[Number(b?.dataset.pair)];
   if(!r)return;
   clear();
   go(r,k==='cut',result);
 };
 el.onpointerover=e=>{
   const p=result?.rows[Number(e.target.closest('[data-pair]')?.dataset.pair)]?.b;
   if(over!==p){clear();if(p){over=p;highlight(p)}}
 };
 el.onpointerleave=clear;
 return {open,close,subject:()=>subject};
}
