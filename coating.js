import {blankDraft,clean,choices,draftKey,fits,loadDrafts,orderedParts,processes,rowCode,setKey,storeDrafts,areaRefs,needsIntegral} from './coating-data.js';
import {measureCoating,assess,areaSources} from './coating-geometry.js';
import {evaluateCoating} from './coating-engine.js';
import {fmt,m2,internalSheet,supplierSheet,changedEvidence} from './coating-output.js';
import {frame,mast,footer,preview,rowShell,rowView,quoteView,resultPane,perPage} from './coating-view.js';

const capacityMessage='表面处理方案已满。请保存内部底稿，清理不再使用的选组后重试。';
const stale='原图或选件已改变，请重新打开表面处理询价。';
// A modal normally prevents model edits. Still reject a late geometry swap,
// unit change or reindexing between asynchronous measurement and export.
function geometryStamp(p){
  const g=p.mesh?.geometry,v=g?.attributes?.position,i=g?.index;
  return [p.mesh,g,v,v?.version??v?.data?.version,i,i?.version,g?.drawRange?.start,g?.drawRange?.count,
    ...Array.from(p.matrix?.elements??[])];
}
function stillCurrent(p,before){
  const now=geometryStamp(p);
  return now.length===before.length&&now.every((v,i)=>Object.is(v,before[i]));
}
function download(dialog,html,name){
  const link=document.createElement('a'),url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));
  try{
    link.href=url;link.download=name;link.hidden=true;dialog.append(link);link.click();
  }finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),15000)?.unref?.();}
}
export function createCoating({getModel,getSelected,notify=()=>{},mark=()=>{}}){
  let drafts=new Map(),dispose;
  function close(){dispose?.();}
  function reset(){close();drafts.clear();}
  function saveState(){return storeDrafts(drafts);}
  function restoreState(state,parts=getModel()?.parts){
    const incoming=loadDrafts(state,parts);
    close();drafts=incoming;return true;
  }
  function open(){
    const model=getModel();
    let parts;
    try{parts=orderedParts(model,getSelected());}
    catch(error){notify(error.message);return false;}
    close();
    const stamps=parts.map(geometryStamp);
    const key=setKey(parts),newDraft=process=>drafts.get(process+'|'+key)??blankDraft(parts,process);
    let d=[...drafts.values()].reverse().find(b=>setKey(b.rows)===key)??newDraft('anodize');
    if(!fits(drafts,d)){notify(capacityMessage);return false;}
    const dialog=document.createElement('dialog'),token=new AbortController();
    dialog.className='coating-dialog';dialog.setAttribute('aria-label','表面处理询价');dialog.innerHTML=frame();
    const find=q=>dialog.querySelector(q),all=q=>dialog.querySelectorAll(q);
    const pane=k=>find('[data-co-pane="'+k+'"]'),action=k=>find('[data-co-action="'+k+'"]');
    const field=(k,i=-1)=>find('[data-co-key="'+k+'"][data-co-index="'+i+'"]');
    const put=(k,v)=>{const target=find('[data-co-value="'+k+'"]');if(target)target.textContent=v;};
    const current=()=>dispose===cleanup&&!token.signal.aborted;
    let measured=null,context=null,tab=0,res,mode='',page=0,filter='',html='',typing;
    let visible=[],opened=new Map();
    function cleanup(){
      if(dispose!==cleanup)return;
      dispose=null;token.abort();clearTimeout(typing);html='';
      if(dialog.open)dialog.close();
      dialog.remove();
    }
    dispose=cleanup;
    function setFooter(next='',message=''){
      mode=next;
      pane('foot').innerHTML=footer(mode,context);
      if(message)put('status',message);
    }
    function status(text){put('status',text);}
    function commit(message=''){
      if(!d.refs.length)d.refs=areaRefs(context.facts);
      else if(d.refs.some((r,i)=>r[0]!=='integral'&&(context.facts[i].source==='integral'||context.facts[i].conflict))){
        // A later edit using freshly verified CAD should also require CAD
        // verification on the next reload, even if the draft began on a mesh.
        const live=areaRefs(context.facts);
        d.refs=d.refs.map((r,i)=>['integral','conflict'].includes(live[i][0])?live[i]:r);
      }
      drafts.delete(draftKey(d));drafts.set(draftKey(d),d);mark();
      if(mode!=='review')setFooter('',message||'已写入本次试算，请随内部底稿保存。');
    }
    function list(){
      const target=pane('list');
      if(!target)return;
      const q=filter.trim().toLocaleLowerCase();
      visible=[];
      for(let i=0;i<parts.length;i++){
        if(!q||[parts[i].name,rowCode(i),d.rows[i].code].some(v=>String(v||'').toLocaleLowerCase().includes(q)))visible.push(i);
      }
      const n=visible.length,pages=Math.max(1,Math.ceil(n/perPage));
      page=Math.min(pages-1,Math.max(0,page));
      target.innerHTML=n?visible.slice(page*perPage,page*perPage+perPage).map(i=>rowView(d,i,tab,context,res,opened)).join(''):
        '<p class="ct-note">没有匹配项。筛选不会改变询价范围。</p>';
      if(parts.length>1){
        put('pages',(q?n+' 行 · ':'')+(n?page+1:0)+' / '+(n?pages:0));
        action('prev').disabled=!page;action('next').disabled=page>=pages-1;
      }
      updateRows();
    }
    function updateRows(){
      const errors=new Map();
      for(const issue of res.errors){
        if(issue.index>=0&&!errors.has(issue.index))errors.set(issue.index,issue);
      }
      for(const label of all('[data-co-source]')){
        const i=+label.dataset.coSource,item=res.rows[i];
        label.className='ct-tag'+(item.source==='hold'?' ct-caution':'');
        label.textContent=areaSources[item.source];
        const reading=find('[data-co-reading="'+i+'"]');
        if(!reading)continue;
        reading.textContent='全表面 '+fmt(item.full,6)+'　−　扣除 '+fmt(item.excluded,6)+'　→　实做 '+fmt(item.net,6)+' cm² / 件';
        const msg=find('[data-co-alert="'+i+'"]');
        msg.textContent=errors.get(i)?.text||'';msg.hidden=!msg.textContent;
      }
      const invalid=new Set(res.errors.filter(e=>!e.missing).map(e=>e.index+'|'+e.key));
      for(const el of all('[data-co-key]'))el.setAttribute('aria-invalid',String(invalid.has(el.dataset.coIndex+'|'+el.dataset.coKey)));
    }
    function totals(){
      const a=res.totals;
      const updates=changedEvidence(d,context.facts);
      const review=d.rows.filter((r,i)=>!r.full.trim()&&needsIntegral(d,context.facts,i)).length;
      pane('changes').hidden=!updates.length;
      action('acceptReadings').hidden=!!review;
      const reason=d.refs.some((r,i)=>r[0]==='conflict'&&needsIntegral(d,context.facts,i)&&!d.rows[i].full.trim())?
        ' 行需核对存稿中的面积冲突或积分依据':' 行上次采用 STEP 曲面积分';
      put('changes',review?review+reason+'，已暂停合计。请关闭此窗，在「测算 → 原件面积与体积」重新复核，或填写受控面积与依据。':
        updates.length?updates.length+' 行与存稿读数不同，已按本图核对。'+updates[0]+(updates.length>1?' 等。详见内部版。':'。'):'');
      put('full',a.full===null?'待复核':fmt(a.full,6)+' cm²');put('net',a.net===null?'待复核':fmt(a.net,6)+' cm²');
      put('lot',m2(a.goodsArea));
      const results=pane('results'),scroll=results.scrollTop;
      results.innerHTML=resultPane(d,res,tab,context);results.scrollTop=scroll;
      if(field('redoPrice'))field('redoPrice').disabled=!(+d.redo>0);
    }
    function drawTab(preserve=false){
      if(!preserve){page=0;filter='';}
      clearTimeout(typing);
      const editor=pane('editor'),scroll=preserve?editor.scrollTop:0;
      for(const el of all('.ct-tabs [data-ct-tab]'))el.setAttribute('aria-pressed',String(+el.dataset.ctTab===tab));
      editor.innerHTML=tab===1?quoteView(d):rowShell(d,tab);
      if(action('search'))action('search').value=filter;
      if(tab!==1)list();else updateRows();
      totals();editor.scrollTop=scroll;
      if(!preserve)pane('results').scrollTop=0;
    }
    function render(message=''){
      pane('app').hidden=false;pane('review').hidden=true;pane('review').replaceChildren();html='';
      pane('loading').hidden=true;pane('foot').hidden=false;
      pane('mast').innerHTML=mast(d);
      const alerts=pane('warnings');
      alerts.textContent=context.warnings.join('　');alerts.hidden=!context.warnings.length;
      put('scope',parts.length+' 个选件 · 同工艺同色为一单');
      res=evaluateCoating(d,context.facts);
      setFooter('',message);drawTab();
    }
    function showPreview(){
      clearTimeout(typing);
      html=supplierSheet(d,res);
      pane('app').hidden=true;pane('review').hidden=false;
      pane('review').innerHTML=preview(res,context);
      find('iframe').srcdoc=html;
      put('scope','供应商版核对 · 仅在本机生成');
      setFooter('review');
    }
    function refresh(){
      if(!current()||!measured)return false;
      if(getModel()!==model||parts.some((p,i)=>model.parts[p.id]!==p||!stillCurrent(p,stamps[i]))){
        cleanup();notify(stale);return false;
      }
      const now=assess(parts,measured,model);
      if(context&&Object.keys(now).some(k=>JSON.stringify(context[k])!==JSON.stringify(now[k]))){
        context={parts,...now};
        render('原件面积、状态或显隐已变化。请重新核对范围及测算。');return false;
      }
      return true;
    }
    function verify(){
      if(!refresh())return false;
      const selected=getSelected(),chosen=Array.isArray(selected)?new Set(selected):new Set();
      if(chosen.size!==parts.length||selected.length!==parts.length||parts.some(p=>!chosen.has(p))){
        cleanup();notify(stale);return false;
      }
      return true;
    }
    function jumpToIssue(){
      const issue=res.errors[0];if(!issue)return;
      tab=issue.index>=0||issue.key==='qty'?0:1;
      if(issue.index>=0)opened.set(issue.index,true);
      drawTab();
      if(issue.index>=0){
        page=Math.floor(issue.index/perPage);list();
        const details=find('[data-co-details="'+issue.index+'"]');if(details)details.open=true;
      }
      const el=field(issue.key,issue.index);
      if(el){el.focus();el.scrollIntoView?.({block:'nearest'});}
    }
    function selectProcess(value){
      if(!Object.hasOwn(processes,value))return;
      const next=newDraft(value);
      if(!fits(drafts,next)){action('process').value=d.process;setFooter('',capacityMessage);return;}
      d=next;opened=new Map();
      render(drafts.has(draftKey(d))?'已切换到该工艺的上次输入。':'新工艺独立记录，请重新核对各项输入。');
    }
    function edit(e){
      const el=e.target;
      if(!context)return;
      if(mode==='review'){
        if(el.dataset.coAction==='confirm')action('supplier').disabled=!el.checked;
        return;
      }
      if(el.dataset.coAction==='search'){
        filter=el.value;page=0;clearTimeout(typing);typing=setTimeout(list,100);return;
      }
      if(e.type==='input'&&el.tagName==='SELECT')return;
      if(el.dataset.coAction==='process'){selectProcess(el.value);return;}
      const k=el.dataset.coKey,i=+el.dataset.coIndex;
      if(!k||!Number.isInteger(i))return;
      const obj=i<0?d:d.rows[i];
      if(!obj||!Object.hasOwn(obj,k)||typeof obj[k]!=='string')return;
      const value=clean(k,el.value);
      if(Object.hasOwn(choices,k)&&!Object.hasOwn(choices[k],value))return;
      if(value!==el.value)el.value=value;
      if(value===obj[k])return;
      obj[k]=value;
      const special=k==='unit'?'已切换计价单位，分别记录单价。':
        k==='taxMode'?'仅切换输入口径，已填金额未换算。请确认各项口径一致。':'';
      commit(special);
      res=evaluateCoating(d,context.facts);
      if(['unit','rackMode','mask'].includes(k)){
        drawTab(true);
        field(k,i)?.focus({preventScroll:true});
      }else{totals();updateRows();}
    }
    function click(e){
      const el=e.target.closest('button[data-co-action]');if(!el||el.disabled)return;
      const k=el.dataset.coAction;
      if(k==='close'){cleanup();return;}
      if(!context)return;
      try{
        if(mode==='review'){
          if(k==='back')render();
          else if(k==='supplier'&&action('confirm').checked&&verify()){
            if(supplierSheet(d,res)!==html){render('内容有变化，请重新预览。');return;}
            download(dialog,html,processes[d.process]+'-询价澄清单.html');
            notify('已请求下载询价单，未外发。');
          }
          return;
        }
        if(k==='confirmEdit'){
          if(mode==='copy'){
            const first=d.rows[0];
            for(const row of d.rows.slice(1)){
              row.mask=first.mask;
              if(first.mask!=='all')row[first.mask]=first[first.mask];
            }
            commit();render('已同步第一行的处理范围和数值，请逐件复核。');
          }else if(mode==='clear'){
            drafts.delete(draftKey(d));mark();d=blankDraft(parts,d.process);opened=new Map();
            render('已清空当前方案，其他工艺与选组保留。');
          }
          return;
        }
        if(mode)setFooter();
        if(k==='cancel')return;
        if(k==='acceptReadings'&&!el.hidden&&verify()){
          d.refs=areaRefs(context.facts).map((r,i)=>needsIntegral(d,context.facts,i)?d.refs[i]:r);
          commit('已记录本次来源，下次打开仍将重新读取面积。');totals();return;
        }
        if(k==='tab'){tab=+el.dataset.ctTab;drawTab();return;}
        if(k==='clear'||k==='copy'){setFooter(k);return;}
        if(k==='prev'||k==='next'){
          page+=k==='prev'?-1:1;list();
          const editor=pane('editor');editor.scrollTop=tab===0?0:Math.max(0,pane('list').offsetTop-editor.offsetTop-48);
          return;
        }
        if(k==='summary'){pane('results').focus();pane('results').scrollIntoView?.({block:'start'});return;}
        if(k==='fix'){jumpToIssue();return;}
        if(k==='preview'&&verify())showPreview();
        if(k==='internal'&&verify()){
          download(dialog,internalSheet(d,res,context),'内部-'+processes[d.process]+'-表面处理试算.html');
          status('已请求下载内部明细，含名称与费用，请勿外发。');
        }
      }catch(error){
        if(mode==='review')render('未能保存，请核对浏览器的本地下载设置。');
        else setFooter('',error.message||'导出失败，请缩小范围后重试。');
      }
    }
    dialog.addEventListener('close',cleanup,{once:true});
    dialog.addEventListener('cancel',e=>{
      e.preventDefault();
      if(mode==='review')render();else if(mode)setFooter();else cleanup();
    });
    dialog.addEventListener('keydown',e=>e.stopPropagation());
    dialog.addEventListener('toggle',e=>{
      const i=e.target.dataset?.coDetails;
      if(i!=null)opened.set(+i,e.target.open);
    },true);
    dialog.addEventListener('click',click);dialog.addEventListener('input',edit);dialog.addEventListener('change',edit);
    document.body.append(dialog);
    try{dialog.showModal();}catch{cleanup();notify('无法打开表面处理询价窗口。');return false;}
    const progress=(done,count)=>{
      if(!current())return;
      pane('progress').max=count;pane('progress').value=done;put('scope','核对选件 '+done+' / '+count);
    };
    setTimeout(async()=>{
      if(!current())return;
      try{
        measured=await measureCoating(parts,{signal:token.signal,progress});
        if(!current())return;
        if(model!==getModel()||parts.some((p,i)=>!stillCurrent(p,stamps[i]))){cleanup();notify(stale);return;}
        context={parts,...assess(parts,measured,model)};
        render();
        if(model.settled?.then)Promise.resolve(model.settled).then(refresh,refresh);
      }catch(error){
        if(current()){cleanup();notify(error.message||'读取面积失败，请缩小范围后重试。');}
      }
    },0);
    return true;
  }
  return {open,close,reset,saveState,restoreState};
}

