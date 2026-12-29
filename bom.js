import {norm,limits} from './bom-data.js';
import {loadedScope} from './bom-range.js';
import {catalog,inBranch,inspect,modes,statuses,partStatuses,changeLink,confirmBatch,exclude,include,writeBook,readBook,differenceCSV} from './bom-core.js';
import {esc,option,importPane,saveFile} from './bom-import.js';

const PAGE=48,SETS_PAGE=12;
const btn=(op,text,attr='')=>'<button type="button" data-bact="'+op+'" '+attr+'>'+text+'</button>';
const act=(op,text,yes)=>btn(op,text,yes?'':'disabled');
const iconLabel=(name,count)=>esc(name)+' <b>'+count+'</b>';
const mainLabel=r=>r.name.trim()||r.code;
const signed=n=>n==null?'—':(n>0?'+':'')+n;
const badge=(label,kind)=>'<span class="bom-pill" data-kind="'+kind+'">'+esc(label)+'</span>';
const partName=x=>'#'+x.id+' '+x.p.name;
const scopeTitle=b=>b.scope?'已载入中指定':'本图已载入';
const manualNote=(entry)=>entry.link?.note||'';
const message='只对核准的图纸范围和单套用量进行比较。确认后的操作可随内部底稿保存。';
function header(range){
 return '<div class="bom-head"><div><h2>采购 BOM 核对</h2><span>仅内部</span></div><div data-b="tasks" hidden>'+
  btn('undo','撤销上一步')+btn('new','重新导入')+btn('export','导出差异 CSV','class="bom-accent"')+'</div><div>'+
  '<a href="./bom-guide.html" target="_blank" rel="noopener">指南 ↗</a>'+btn('close','×','class="bom-close" aria-label="关闭 BOM 核对"')+'</div></div>'+
  (range?'<div class="bom-warning" data-b="coverage">'+esc(range)+'。仅核已载入实例，请逐行关联并查完整图纸，暂不集中核对。</div>':'')+
  '<div data-b="confirm" class="bom-confirm" hidden></div><div data-b="pane" class="bom-pane"></div>'+
  '<div data-b="say" role="status" class="bom-say"></div>';
}
function work(){
 return '<div class="bom-stats" data-b="stats"></div><div class="bom-mobile">'+btn('list','清单与图件')+btn('editor','核对这行')+'</div>'+
 '<div class="bom-work"><div class="bom-left">'+
 '<div class="bom-tabs">'+btn('rows','按清单')+btn('pieces','按图纸')+btn('batch','集中核对','class="bom-accent" hidden')+'<span data-b="caption"></span></div>'+
 '<div class="bom-filters"><select data-b="filter" aria-label="筛选核对状态"></select>'+
 '<input data-b="search" type="search" placeholder="料号、名称、分总成、#行号" maxlength="150" aria-label="搜索当前列表">'+
 btn('clear','清空条件')+'</div>'+
 '<div data-b="graph" class="bom-graph" hidden><div data-b="facet" class="bom-facet" hidden></div>'+
 '<div class="bom-actions"><label><input data-b="all" type="checkbox"> <span data-b="available"></span></label>'+
 btn('unpick','清空勾选')+btn('locate-picked','回选模型')+btn('exclude','排除勾选')+'</div></div>'+
 '<div class="bom-scroll" data-b="scroll"><table class="bom-list"><thead data-b="head"></thead><tbody data-b="lines"></tbody></table></div>'+
 '<div class="bom-pages"><span data-b="range"></span>'+btn('prev','上一页')+'<span data-b="pages"></span>'+btn('next','下一页')+'</div>'+
 '</div><div class="bom-right" data-b="side"></div></div>';
}
function editorFrom(entry){
 return {mode:entry.link?.mode||'each',note:manualNote(entry),dirty:false,setPage:0,
  pick:new Set(entry.link?.mode==='each'?entry.link.groups[0]:[]),
  groups:entry.link?.mode==='kit'?entry.link.groups.map(ids=>ids.slice()):[]};
}
function partPreview(ids,all){
 const seen=ids.slice(0,5).map(id=>partName(all.byId.get(id))).join('、');
 return seen+(ids.length>5?' 等 '+ids.length+' 件':'');
}
const groupCount=(edit)=>edit.groups.reduce((n,g)=>n+g.length,0);
function rawRow(entry,book){
 const {row}=entry,t=book.mapped.table;
 return '<details class="bom-source"><summary>原表第 '+row.line+' 行 · 含未映射列</summary><dl>'+t.header.map((v,j)=>
  '<dt>'+esc(v||'第 '+(j+1)+' 列')+'</dt><dd>'+esc(t.rows[row.index].cells[j]||'—')+'</dd>').join('')+'</dl></details>';
}

export function createBom({getModel,getSelected=()=>[],choose,mark=()=>{},notify=()=>{}}){
 let book=null,dialog=null,finish=null,owner=null,index=0,hist=[],resume=null;
 function syncOwner(model){
  if(owner&&owner!==model)reset();
  owner=model;
 }
 function close(){
  if(!dialog)return;
  const node=dialog;dialog=null;
  try{finish?.()}finally{finish=null;if(node.open)node.close();node.remove()}
 }
 function reset(){close();book=null;index=0;owner=null;hist=[];resume=null}
 function restoreState(data){
  const model=getModel();
  const next=data===undefined?null:readBook(data,catalog(model?.parts||[],model));
  if(next&&!model?.parts?.length)throw Error('请先打开对应的图纸。');
  reset();owner=model;book=next;return true;
 }
 function saveState(){
  syncOwner(getModel());
  return writeBook(book);
 }
 function open(){
  const model=getModel();
  if(!model?.parts?.length){notify('请先打开一份图纸，再核对采购 BOM。');return}
  syncOwner(model);if(dialog?.open)return;
  const root=document.createElement('dialog');dialog=root;
  root.className='bom-dialog';root.setAttribute('aria-label','内部采购 BOM 核对');
  root.addEventListener('close',()=>{if(dialog===root)close()},{once:true});
  document.body.append(root);root.innerHTML=header(loadedScope(model));
  try{finish=session(root,model);root.showModal()}
  catch(e){close();notify(e.message||'无法打开采购 BOM。')}
 }
 function session(root,model){
  const all=catalog(model.parts,model),selected=getSelected(),chosen=new Set(selected.map(p=>p.id));
  const get=k=>root.querySelector('[data-b="'+k+'"]'),action=k=>root.querySelector('[data-bact="'+k+'"]');
  const pane=get('pane'),countsByName=new Map();
  let importing=null,bulk=null,decide=null,audit=null,edit=null,active=null,filter='all',search='',page=0,graph=false,shown=[],facet=null;
  let savedList={filter:'all',search:'',page:0},matches=new Set(),grouped=new Set(),canSelect=[],disposed=false;
  function say(text=message,bad=false){
   get('say').textContent=text;get('say').classList.toggle('bom-warn',bad);
  }
  function clearQuestion(){
   get('confirm').hidden=true;get('confirm').replaceChildren();decide=null;
   get('pane').inert=false;get('tasks').inert=false;
  }
  function ask(text,callback,explain=false,confirm='确认'){
   const host=get('confirm');host.hidden=false;decide=callback;
   host.innerHTML='<span>'+esc(text)+'</span>'+(explain?'<input data-b="reason" maxlength="'+limits.note+'" placeholder="请填写核实依据" aria-label="排除原因">':'')+
    btn('yes',confirm,'class="primary"')+btn('no','取消');
   get('pane').inert=true;get('tasks').inert=true;
   (get('reason')||action('no')).focus();
  }
  function guard(next){
   if(edit?.dirty||importing?.dirty()||bulk?.selected.size)ask('有尚未确认的输入。放弃这些输入并继续？',next,false,'放弃并继续');
   else next();
  }
  function mobile(which){
   root.dataset.pane=which;
   for(const name of ['list','editor'])action(name).setAttribute('aria-pressed',String(name===which));
  }
  function setBook(next,at=0,remember=true){
   if(remember&&book){
    if(next.mapped!==book.mapped)hist=[];
    hist.push({book,index});
    if(hist.length>16)hist.shift();
   }
   resume=null;book=next;index=at;mark();
  }
  function startImport(){
   importing?.dispose();get('tasks').hidden=true;edit=null;
   importing=importPane({host:pane,all,selection:selected,existing:!!book,say,
    commit:newBook=>{
     if(disposed)return;
     setBook(newBook);
     mount();say('已导入 '+book.mapped.rows.length+' 行。建议只供预览，请逐行确认对应关系。');
    },back:()=>guard(mount)});
  }
  function mount(){
   importing?.dispose();importing=null;pane.innerHTML=work();get('tasks').hidden=false;
   graph=false;search='';filter='all';page=0;facet=null;
   savedList={filter:'all',search:'',page:0};
   countsByName.clear();
   for(const item of all.items)if(book.allowed.has(item.id)){
    const name=norm(item.type);countsByName.set(name,(countsByName.get(name)||0)+1);
   }
   refresh();mobile('list');say();
   if(resume){
    if(resume.index===index&&resume.edit){edit=resume.edit;updateView();renderEditor();say('回选前的勾选仍在。请核对本次主窗口选件，再确认关联。')}
    resume=null;
   }
  }
  function refresh(){
   audit=inspect(book,all);
   action('undo').disabled=!hist.length;
   action('batch').hidden=!audit.batch.length;
   action('batch').textContent='集中核对 '+audit.batch.length;
   const {graph:g,counts}=audit;
   action('export').title='内部 CSV 含全部 '+counts.all+' 行、核对范围内 '+g.all+' 个实例（含隐藏件）及已映射的费用和备注，不随筛选缩小';
   const quick=(op,text,count)=>btn(op,iconLabel(text,count));
   get('stats').innerHTML='<div><b>'+esc(model.config?.name||'当前图纸')+'</b><small>'+
    (book.sample?'<strong class="bom-warn">虚构示例 · </strong>':'')+scopeTitle(book)+' '+g.all+' 实例 · BOM '+counts.all+' 行</small></div>'+
    quick('pending','待关联',counts.pending)+quick('gap','数量有差',counts.gap)+quick('alerts','需复核',audit.alerts)+
    quick('free','图未关联',g.free)+quick('overlap','疑似同位',g.overlap)+btn('erase','清除清单','class="bom-dim"');
   index=Math.min(index,audit.entries.length-1);active=audit.entries[index];edit=editorFrom(active);
   matches=new Set(active.pool.map(x=>x.id));
   updateView();renderEditor();
  }
  const physical=()=>edit.mode==='each'||edit.mode==='kit';
  const canPick=x=>physical()&&!audit.removed.has(x.id)&&!grouped.has(x.id)&&(!audit.owner.has(x.id)||audit.owner.get(x.id).index===index);
  function updateView(){
   const options=graph?partStatuses:{...statuses,alerts:'需复核',suggested:'有唯一建议'};
   const counts=graph?{...audit.graph,selected:audit.items.filter(x=>chosen.has(x.id)).length,picked:edit.pick.size,match:matches.size}:
    {...audit.counts,alerts:audit.alerts,suggested:audit.suggested};
   get('filter').innerHTML=Object.entries(options).map(([k,v])=>option(k,v+' '+counts[k],filter)).join('');
   get('search').value=search;get('search').placeholder=graph?'图件、树路径、分组、别名、#实例':'料号、名称、分总成、#行号';
   action('rows').setAttribute('aria-pressed',String(!graph));action('pieces').setAttribute('aria-pressed',String(graph));
   get('caption').textContent=graph?'第 '+active.row.line+' 行 · 已勾 '+edit.pick.size+' 件':'已关联 '+audit.graph.linked+' 实例 · 无图 '+audit.counts.noModel+' 行';
   get('scroll').classList.toggle('bom-by-piece',graph);get('graph').hidden=!graph;
   const headers=graph?['选','图纸件 / 树路径','核对状态','操作']:['原行','料号 / 名称','单套数量','实例 / 对照量','差额','状态'];
   get('head').innerHTML='<tr>'+headers.map(t=>'<th>'+t+'</th>').join('')+'</tr>';
   runFilter();
  }
  function showGraph(mode='all',extra=null){
   if(!graph)savedList={filter,search,page};
   graph=true;facet=extra;filter=mode;search='';page=0;
   updateView();mobile('list');
  }
  function showList(mode){
   if(!mode&&!graph){mobile('list');return}
   graph=false;facet=null;
   filter=mode||savedList.filter;search=mode?'':savedList.search;page=mode?0:savedList.page;
   updateView();mobile('list');
  }
  function runFilter(){
   grouped=new Set(edit.groups.flat());
   const q=norm(search);
   if(graph){
    get('facet').hidden=!facet;
    get('facet').innerHTML=facet?'<span>'+esc(facet.label)+'</span>'+btn('unfacet','取消限定'):'';
    shown=audit.items.filter(x=>{
     if(q&&!x.search.includes(q)||facet&&!facet.match(x))return false;
     switch(filter){
      case 'free':return !audit.owner.has(x.id)&&!audit.removed.has(x.id);
      case 'linked':return audit.owner.has(x.id);
      case 'excluded':return audit.removed.has(x.id);
      case 'overlap':return !!x.overlap;
      case 'selected':return chosen.has(x.id);
      case 'picked':return edit.pick.has(x.id);
      case 'match':return matches.has(x.id);
      default:return true;
     }
    });
    canSelect=shown.filter(canPick);
   }else{
    shown=audit.entries.filter(x=>(!q||x.search.includes(q))&&
     (filter==='all'||filter===x.status||filter==='alerts'&&x.flags.length||filter==='suggested'&&!x.link&&x.suggestion));
   }
   page=Math.max(0,Math.min(page,Math.ceil(shown.length/PAGE)-1));
   get('scroll').scrollTop=0;drawRows();
  }
  function drawRows(){
   const slice=shown.slice(page*PAGE,(page+1)*PAGE);
   const outside=!graph&&!slice.includes(active);
   get('side').classList.toggle('bom-outside',outside);
   if(!graph)get('caption').textContent=outside?'当前第 '+active.row.line+' 行不在本页':'已关联 '+audit.graph.linked+' 实例 · 无图 '+audit.counts.noModel+' 行';
   get('lines').innerHTML=slice.map(graph?pieceRow:bomRow).join('')||'<tr><td colspan="'+(graph?4:6)+'" class="bom-empty">此范围内没有记录。可清空条件或切换筛选。</td></tr>';
   const pages=Math.ceil(shown.length/PAGE)||1;
   get('range').textContent='筛出 '+shown.length+(graph?' 件':' 行');
   get('pages').textContent=(page+1)+' / '+pages;
   action('prev').disabled=!page;action('next').disabled=page>=pages-1;
   if(graph){
    const n=canSelect.reduce((sum,x)=>sum+Number(edit.pick.has(x.id)),0);
    const allInput=get('all');
    allInput.checked=!!canSelect.length&&n===canSelect.length;allInput.indeterminate=!!n&&n<canSelect.length;allInput.disabled=!canSelect.length;
    get('available').textContent='跨页勾选可用 '+canSelect.length+' 件';
    for(const k of ['unpick','locate-picked','exclude'])action(k).disabled=!physical()||!edit.pick.size;
    action('unpick').textContent='清空勾选 '+edit.pick.size;
    get('caption').textContent='第 '+active.row.line+' 行 · 已勾 '+edit.pick.size+' 件';
   }
  }
  function bomRow(entry){
   const r=entry.row;
   const note=entry.flags[0]||(entry.status==='pending'?(entry.suggestion?'有唯一建议':entry.pool.length?'同标识 '+entry.pool.length+' 件':''):'');
   return '<tr data-line="'+r.index+'" aria-selected="'+(entry===active)+'"><td>'+r.line+'</td><td>'+btn('row','<b>'+esc(mainLabel(r))+'</b>'+
    '<small>'+esc([r.code,r.assembly].filter(Boolean).join(' · ')||'—')+'</small>','title="'+esc([r.code,r.name,r.assembly].join(' '))+'"')+
    '</td><td>'+esc(r.qty||'—')+' '+esc(r.displayUnit)+'</td><td>'+(entry.instances==null?'—':entry.instances+' / '+entry.count)+(entry.link?.mode==='kit'?'<small>组合计套</small>':'')+
    '</td><td>'+signed(entry.delta)+'</td><td>'+badge(statuses[entry.status],entry.status)+(note?'<small>'+esc(note)+'</small>':'')+'</td></tr>';
  }
  function pieceRow(x){
   const id=x.id,owner=audit.owner.get(id),excluded=audit.removed.get(id),selected=edit.pick.has(id);
   const partButton=(op,label,extra='')=>btn(op,label,'data-id="'+id+'" '+extra);
   const sibling=countsByName.get(norm(x.type));
   return '<tr data-part="'+id+'" aria-selected="'+selected+'"><td><input type="checkbox" data-pick="'+id+'" aria-label="选择实例 '+id+'" '+
    (selected?'checked ':'')+(canPick(x)?'':'disabled')+'></td><td><b title="'+esc(x.p.name)+'">'+esc(x.p.name)+'</b><small>#'+id+' '+esc(x.alias)+'</small>'+
    (x.branch?partButton('branch',esc(x.branch),'title="限定到此分总成 · '+esc(x.branch)+'" class="bom-path"'):'')+'</td><td>'+
    (owner?partButton('linked','第 '+audit.entries[owner.index].row.line+' 行'+(owner.set?' · 套 '+owner.set:'')):
     excluded?'<span title="'+esc(excluded)+'">已排除</span>':grouped.has(id)?'待存组合':'未关联')+
    (x.overlap?partButton('same','同位 '+x.overlap.length,'class="bom-warn"'):'')+
    (x.surface||x.split?'<small>'+(x.surface?'曲面':'拆分实体')+'</small>':'')+
    '</td><td>'+partButton('locate-piece','定位')+(excluded?partButton('include','撤回排除'):sibling>1?partButton('type','同名 '+sibling):'')+(!owner&&!excluded?partButton('exclude-piece','排除'):'')+'</td></tr>';
  }
  function focusRow(next,onChanged){
   if(index===next){mobile('editor');return}
   guard(()=>{
    index=next;active=audit.entries[index];edit=editorFrom(active);
    matches=new Set(active.pool.map(x=>x.id));
    if(graph){showList('all');const pos=shown.indexOf(active);if(pos>=0)page=Math.floor(pos/PAGE)}
    drawRows();renderEditor();get('side').scrollTop=0;mobile('editor');say();onChanged?.();
   });
  }
  function nextPending(){
   const entries=audit.entries;
   for(let k=1;k<entries.length;k++){
    const j=(index+k)%entries.length;
    if(entries[j].status==='pending'){
     focusRow(j,()=>{
      if(graph||!shown.includes(active))showList('all');
      page=Math.floor(shown.indexOf(active)/PAGE);drawRows();
      get('lines').querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'});
     });return;
    }
   }
   say('没有其他待关联行。可查看数量有差、需复核和图未关联。');
  }
  function renderEditor(){
   const {row:r,flags,status,link,suggestion,pool,basis}=active;
   const price=r.unitPrice===null?'未确认':esc(r.price)+' 元';
   const note=flags.length?'<p class="bom-warning">'+esc(flags.join(' · '))+'</p>':'';
   const raw='<div class="bom-identity"><small>原表第 '+r.line+' 行　'+esc(r.code)+'　'+esc(r.assembly)+'</small><h3>'+esc(mainLabel(r))+'</h3>'+
    '<p><b>单套用量　'+esc(r.qty||'—')+' '+esc(r.displayUnit)+'</b>　'+badge(statuses[status],status)+'</p>'+
    (book.mapped.priced&&status!=='summary'?'<p>未税单价　'+price+'　单套金额　'+(r.amount===null?'—':r.amount+' 元')+'</p>':'')+
    (pool.length?'<p>'+esc(basis)+' · '+pool.length+' 个图件，其中 '+active.available+' 个尚未关联</p>':'')+
    (active.count==null?'':'<p>已确认 '+active.instances+' 个实例，图纸对照量 '+active.count+'　差额 '+signed(active.delta)+'</p>')+
    (r.note?'<p>'+esc(r.note)+'</p>':'')+note+rawRow(active,book)+'</div>';
   const controls='<div class="bom-modes">'+Object.entries(modes).map(([key,t])=>btn('mode',t,'data-mode="'+key+'" aria-pressed="'+(edit.mode===key)+'"')).join('')+'</div>';
   const ids=[...edit.pick],count=ids.length,kit=edit.mode==='kit';
   const proposal=!link&&suggestion?
    '<div class="bom-suggest"><b>范围内唯一建议 · '+esc(basis)+'</b><p>'+esc(partName(suggestion))+'</p><small>'+esc(suggestion.branch)+'</small>'+
    act('suggest',edit.pick.has(suggestion.id)?'已在勾选中':'加入勾选',canPick(suggestion)&&!edit.pick.has(suggestion.id))+'</div>':'';
   const setPages=Math.max(1,Math.ceil(edit.groups.length/SETS_PAGE));
   edit.setPage=Math.min(edit.setPage,setPages-1);
   const start=edit.setPage*SETS_PAGE;
   const groupBox=kit?'<p>每组只计 1 套。逐套勾选完整成员，再加入组合。</p>'+
    (edit.groups.length?'<div class="bom-actions">'+btn('locate-kit','回选所有套件 '+groupCount(edit)+' 件')+
    (setPages>1?act('set-prev','上页',edit.setPage>0)+'<small>'+(edit.setPage+1)+' / '+setPages+'</small>'+act('set-next','下页',edit.setPage+1<setPages):'')+'</div>':'')+
    '<div class="bom-groups">'+edit.groups.slice(start,start+SETS_PAGE).map((g,j)=>'<div><span><b>第 '+(start+j+1)+' 套 · '+g.length+' 件</b><small>'+esc(partPreview(g,all))+'</small></span>'+
     btn('locate-group','定位','data-index="'+(start+j)+'"')+btn('group','拆回勾选','data-index="'+(start+j)+'"')+'</div>').join('')+'</div>':'';
   const tags=ids.slice(0,12).map(id=>btn('remove',esc(partName(all.byId.get(id)))+' ×','data-id="'+id+'" title="从本次勾选移除"')).join('');
   const pick='<div class="bom-picker">'+proposal+'<div class="bom-actions">'+btn('pick-parts','从图纸选择','class="bom-accent"')+
    (pool.length?btn('pick-match','同标识 '+pool.length+' 件'):'')+act('adopt','采用模型选件 '+chosen.size,chosen.size>0)+'</div>'+
    groupBox+'<div class="bom-choices">'+tags+(count>12?btn('picked','查看全部 '+count+' 件'):'')+'</div>'+
    (count?'<div class="bom-actions">'+btn('unpick','清空勾选')+btn('locate-picked','回选 '+count+' 件')+(kit?btn('group-add','加入为 1 套','class="bom-accent"'):'')+'</div>':
     '<p>可跨页勾选，已归其他行的实例不可重复计入。</p>')+'</div>';
   const explainer=edit.mode==='summary'?'用于结构标题或已拆到子项计价的汇总行。保留原文，导出不计该行金额。':'用于胶水、标签、运输包装等未建模物料。保留清单用量，图纸对照量留空。';
   const noModel='<div class="bom-warning">'+explainer+(link?.groups.length?' 确认后会释放原有关联。':'')+'</div>';
   const needReason=!physical();
   const total=kit?edit.groups.length:count;
   get('side').innerHTML=raw+controls+(physical()?pick:noModel)+
    '<label class="bom-reason">'+(needReason?'核对依据 · 必填':'人工说明 · 可选')+'<textarea data-b="note" maxlength="'+limits.note+'" rows="2" placeholder="例如，位号、版本、排除或计数依据"></textarea></label>'+
    '<div class="bom-save"><small>'+(edit.dirty?'未确认 · ':'')+(physical()?(kit?groupCount(edit)+' 实例，'+total+' 套'+(count?'，另有 '+count+' 件待加入':''):count+' 实例，逐件计数'):modes[edit.mode])+'</small>'+
    '<div class="bom-actions">'+btn('save',physical()?'确认关联':'确认分类','class="primary"')+
    btn('next-pending','下一待关联')+(edit.dirty?btn('discard','还原本行'):'')+(link?btn('unlink','解除本行'):'')+'</div></div>';
   get('note').value=edit.note;
  }
  function mutated(text){
   edit.dirty=true;
   const scroll=get('scroll').scrollTop,top=get('side').scrollTop;
   grouped=new Set(edit.groups.flat());
   if(graph){updateView();get('scroll').scrollTop=scroll}
   renderEditor();get('side').scrollTop=top;say(text||'当前操作尚未确认。请在本行核对选择后确认。');
  }
  function apply(next,text){
   const before=get('scroll').scrollTop;
   setBook(next,index);refresh();get('scroll').scrollTop=before;say(text);
  }
  function saveLine(){
   if(edit.mode==='kit'&&edit.pick.size){say('还有 '+edit.pick.size+' 件未入套。请先点「加入为 1 套」，或清空多余勾选。',true);return}
   if(edit.mode==='each'&&!edit.pick.size){say('请先勾选图纸件。无图物料请另选分类。',true);return}
   if(!physical()&&!edit.note.trim()){get('note').focus();say('请填写分类依据。',true);return}
   const groups=edit.mode==='each'?[[...edit.pick]]:edit.mode==='kit'?edit.groups:[];
   const next=changeLink(book,index,edit.mode,groups,edit.note);
   if(!edit.dirty&&active.link){say('本行已确认，没有新的改动。');return}
   apply(next,'已确认第 '+active.row.line+' 行。底稿保留原文和关联，导出前请复核差异。');
   mobile('editor');
  }
  function chooseMode(mode){
   if(mode===edit.mode)return;
   const turn=()=>{
    if(mode==='each'&&edit.groups.length){
     for(const ids of edit.groups)for(const id of ids)edit.pick.add(id);
     edit.groups=[];
    }
    edit.mode=mode;mutated();
   };
   if(mode==='each'&&edit.groups.length)ask('逐件计数会拆开当前组合，全部成员放回勾选。',turn);
   else turn();
  }
  function addIds(list){
   let count=0;
   for(const id of list)if(book.allowed.has(id)&&canPick(all.byId.get(id))&&!edit.pick.has(id)){
    edit.pick.add(id);count++;
   }
   if(count)mutated('已加入勾选 '+count+' 件。请核对成员后确认。');
   else say('没有可加入的图纸件。请查核对范围、已占用或已勾选的实例。',true);
  }
  function locate(ids){
   const wanted=new Set(ids),parts=model.parts.filter(p=>wanted.has(p.id));
   if(!parts.length)return;
   resume=edit.dirty?{index,edit}:null;
   close();choose(parts,'only',true);notify('已回选 '+parts.length+' 件。按 L 返回核对。'+(resume?'待确认内容尚未写入底稿。':''));
  }
  function removePicked(){
   const ids=[...edit.pick];
   if(!ids.length)return;
   if(ids.some(id=>audit.owner.has(id))){
    say('勾选中含已关联件。请先解除相关行，或先确认移除这些成员。',true);return;
   }
   if(edit.mode!=='each'||active.link||edit.note){
    say('请从尚未关联的清单行操作，或在图纸实例上逐件排除。',true);return;
   }
   ask('人工排除所勾 '+ids.length+' 件。请核实它们是参考几何、重复实例或另有依据。',reason=>{
    apply(exclude(book,ids,reason),'已排除 '+ids.length+' 个实例，记录仍在图纸清单及导出中。');
   },true,'确认排除');
  }
  function undo(){
   if(!hist.length)return;
   guard(()=>{
    const prev=hist.pop();book=prev.book;index=prev.index;resume=null;mark();mount();
    say('已撤销上一步，恢复至操作前的清单记录。');
   });
  }
  function enterBatch(){
   bulk={page:0,selected:new Set()};
   for(const child of pane.children)child.hidden=true;
   get('tasks').hidden=true;
   const host=document.createElement('div');host.className='bom-batch';host.dataset.b='bulk';pane.append(host);
   drawBatch();
   say('仅列出双方唯一、料号与名称都一致、单位按件且单套数量为 1 的建议。请逐行核对路径和规格。');
  }
  function leaveBatch(){
   get('bulk').remove();bulk=null;get('tasks').hidden=false;
   for(const child of pane.children)child.hidden=false;
   say();
  }
  function drawBatch(){
   const count=audit.batch.length,offset=bulk.page*PAGE;
   const list=audit.batch.slice(offset,offset+PAGE),pages=Math.ceil(count/PAGE);
   const tableRows=list.map(({row:r,suggestion:x})=>
    '<tr><td><input type="checkbox" data-bulk-id="'+r.index+'" aria-label="确认原表第 '+r.line+' 行" '+(bulk.selected.has(r.index)?'checked':'')+'></td>'+
    '<td><b>'+esc(r.code)+'</b><small>原表第 '+r.line+' 行</small></td>'+
    '<td>'+esc(r.name)+'<small>'+esc(r.assembly)+'</small></td><td>1 '+esc(r.displayUnit)+'</td>'+
    '<td>'+esc(partName(x))+'<small>'+esc(x.branch)+'</small></td><td>'+esc(r.note)+'</td></tr>').join('');
   const host=get('bulk');
   host.innerHTML='<div class="bom-actions"><h3>'+(book.sample?'虚构示例 · ':'')+'集中核对 '+count+' 行</h3>'+
    btn('bulk-back','返回逐行核对')+btn('bulk-save','确认勾选','class="primary"')+'</div>'+
    '<p>仅按一件关联。核对装配路径、左右件和备注后再勾选。切页保留勾选，确认前不会修改清单。</p>'+
    '<div class="bom-scroll"><table><thead><tr><th><input type="checkbox" data-b="bulk-all" aria-label="勾选本页"></th>'+
    '<th>料号</th><th>清单名称 / 分总成</th><th>单套</th><th>图件 / 树路径</th><th>原备注</th></tr></thead><tbody>'+tableRows+'</tbody></table></div>'+
    '<div class="bom-pages"><span>表头勾选仅本页</span>'+btn('bulk-clear','取消所有勾选')+act('bulk-prev','上一页',bulk.page>0)+
    '<span>'+(bulk.page+1)+' / '+pages+'</span>'+act('bulk-next','下一页',bulk.page+1<pages)+'</div>';
   updateBatchSelection();
  }
  function updateBatchSelection(){
   const inputs=[...get('bulk').querySelectorAll('[data-bulk-id]')];
   const n=inputs.filter(t=>t.checked).length;
   get('bulk-all').checked=n===inputs.length;
   get('bulk-all').indeterminate=!!n&&n<inputs.length;
   action('bulk-save').textContent='确认勾选 '+bulk.selected.size+' 行';
   action('bulk-save').disabled=action('bulk-clear').disabled=!bulk.selected.size;
  }
  function batchClick(op){
   if(op==='bulk-back')guard(leaveBatch);
   else if(op==='bulk-clear'){bulk.selected.clear();drawBatch()}
   else if(op==='bulk-prev'||op==='bulk-next'){bulk.page+=op==='bulk-prev'?-1:1;drawBatch()}
   else if(op==='bulk-save'&&bulk.selected.size){
    const ids=[...bulk.selected];
    ask('确认把已勾选的 '+ids.length+' 行逐件关联？包含其他页已勾选的记录。',()=>{
     const next=confirmBatch(audit,ids);leaveBatch();apply(next,'已集中确认 '+ids.length+' 行。可用「撤销上一步」整体回退。');
    },false,'确认关联');
   }
  }
  function requestClose(){
   if(decide)clearQuestion();
   else guard(close);
  }
  function exportAll(){
   if(edit.dirty){say('本行还有未确认操作。请先确认或还原本行，再导出。',true);return}
   const csv=differenceCSV(audit,model);
   saveFile(root,csv,(book.sample?'虚构示例_':'')+'内部BOM差异_'+new Date().toLocaleDateString('sv-SE').replace(/[^\d-]/g,''));
   say('已导出全部 '+audit.entries.length+' 行 BOM，'+scopeTitle(book)+' '+audit.items.length+' 个实例（含隐藏件），不随筛选缩小。含内部价格与备注，请勿外发。');
  }
  root.addEventListener('keydown',e=>e.stopPropagation());
  root.addEventListener('cancel',e=>{e.preventDefault();requestClose()});
  root.addEventListener('input',e=>{
   const t=e.target;
   if(t.dataset.b==='search'){search=t.value;page=0;runFilter()}
   if(t.dataset.b==='note'){
    edit.note=t.value;
    if(!edit.dirty){
     edit.dirty=true;
     const label=get('side').querySelector('.bom-save small');
     label.textContent='未确认 · '+label.textContent;
     const wrap=get('side').querySelector('.bom-save .bom-actions');
     wrap.insertAdjacentHTML('beforeend',btn('discard','还原本行'));
    }
   }
  });
  root.addEventListener('change',e=>{
   if(importing||decide)return;
   const t=e.target;
   if(bulk){
    const inputs=t===get('bulk-all')?get('bulk').querySelectorAll('[data-bulk-id]'):[t];
    for(const input of inputs){
     const id=Number(input.dataset.bulkId);input.checked=t.checked;
     if(t.checked)bulk.selected.add(id);else bulk.selected.delete(id);
    }
    updateBatchSelection();return;
   }
   if(t.dataset.b==='filter'){filter=t.value;page=0;runFilter()}
   else if(t.dataset.b==='all'){
    for(const x of canSelect)if(t.checked)edit.pick.add(x.id);else edit.pick.delete(x.id);
    mutated();
   }else if(t.hasAttribute('data-pick')){
    const id=Number(t.dataset.pick);
    if(!canPick(all.byId.get(id)))return;
    if(t.checked)edit.pick.add(id);else edit.pick.delete(id);
    mutated();
   }
  });
  root.addEventListener('click',e=>{
   const b=e.target.closest('[data-bact]'),op=b?.dataset.bact;
   try{
    if(op==='close'){requestClose();return}
    if(op==='no'){clearQuestion();return}
    if(op==='yes'&&decide){
     const fn=decide,field=get('reason');
     if(field&&!field.value.trim()){field.focus();say('请填写排除原因。',true);return}
     clearQuestion();fn(field?.value||'');return;
    }
    if(importing||decide)return;
    if(bulk){batchClick(op);return}
    if(op==='batch'){
     guard(()=>{if(edit.dirty){edit=editorFrom(active);updateView();renderEditor()}enterBatch()});return;
    }
    const r=e.target.closest('tr[data-line]'),p=e.target.closest('tr[data-part]');
    if(r){focusRow(Number(r.dataset.line));return}
    if(p&&!b&&!e.target.closest('input')){
     const tick=p.querySelector('[data-pick]');
     if(!tick.disabled)tick.click();
     else say('此件当前不可勾选。若已占用，请点原表行号查看关联。');
     return;
    }
    if(!op)return;
    const id=Number(b.dataset.id),x=all.byId.get(id);
    if(op==='new')guard(startImport);
    else if(op==='undo')undo();
    else if(op==='export')exportAll();
    else if(op==='erase')ask('清除本次 BOM 原文、关联和排除记录？需要保留请先保存内部底稿。',()=>{
     book=null;index=0;resume=null;hist=[];mark();startImport();
    },false,'确认清除');
    else if(op==='list'||op==='editor')mobile(op);
    else if(op==='rows')showList();
    else if(op==='pieces'||op==='pick-parts')showGraph();
    else if(op==='pick-match')showGraph('match');
    else if(op==='picked')showGraph('picked');
    else if(op==='pending'||op==='gap'||op==='alerts')showList(op);
    else if(op==='free'||op==='overlap')showGraph(op);
    else if(op==='unfacet'){facet=null;page=0;runFilter()}
    else if(op==='clear'){search='';facet=null;filter='all';page=0;updateView()}
    else if(op==='prev'||op==='next'){
     page+=op==='prev'?-1:1;get('scroll').scrollTop=0;drawRows();
    }else if(op==='type')showGraph('all',{label:'同名 · '+x.type,match:y=>norm(y.type)===norm(x.type)});
    else if(op==='branch')showGraph('all',{label:'分总成 · '+x.branch,match:y=>inBranch(y,x.path)});
    else if(op==='same'){
     const overlap=new Set(x.overlap.map(p=>p.id));showGraph('all',{label:'同位组 · #'+x.overlap[0].id+'，已载入共 '+x.overlap.length+' 件',match:y=>overlap.has(y.id)});
    }else if(op==='linked')focusRow(audit.owner.get(id).index);
    else if(op==='suggest'&&active.suggestion)addIds([active.suggestion.id]);
    else if(op==='adopt')addIds(chosen);
    else if(op==='mode')chooseMode(b.dataset.mode);
    else if(op==='unpick'){edit.pick.clear();mutated()}
    else if(op==='remove'){edit.pick.delete(id);mutated()}
    else if(op==='group-add'){
     if(!edit.pick.size)return;
     edit.groups.push([...edit.pick]);edit.setPage=Math.floor((edit.groups.length-1)/SETS_PAGE);edit.pick.clear();mutated('已组成第 '+edit.groups.length+' 套。可继续选下一套，全部完成后确认关联。');
    }else if(op==='group'){
     const [ids]=edit.groups.splice(Number(b.dataset.index),1);
     for(const v of ids)edit.pick.add(v);mutated();
    }else if(op==='save')saveLine();
    else if(op==='next-pending')nextPending();
    else if(op==='discard'){edit=editorFrom(active);updateView();renderEditor();say('已恢复至本行上一次确认的状态。')}
    else if(op==='unlink')ask('解除第 '+active.row.line+' 行的分类或关联？已关联的实例将回到未关联清单。',()=>{
     apply(changeLink(book,index,null),'本行已解除。');
    });
    else if(op==='locate-piece')locate([id]);
    else if(op==='locate-group')locate(edit.groups[Number(b.dataset.index)]);
    else if(op==='locate-kit')locate(edit.groups.flat());
    else if(op==='set-prev'||op==='set-next'){edit.setPage+=op==='set-prev'?-1:1;renderEditor()}
    else if(op==='locate-picked')locate([...edit.pick]);
    else if(op==='exclude')removePicked();
    else if(op==='include')guard(()=>apply(include(book,[id]),'该实例已恢复为未关联。'));
    else if(op==='exclude-piece'){
     if(audit.owner.has(id)||audit.removed.has(id))return;
     guard(()=>ask('排除 '+partName(x)+'，保留在图纸和差异表中。',reason=>apply(exclude(book,[id],reason),'已排除该实例。'),true,'确认排除'));
    }
   }catch(err){say(err.message||'操作未完成，请核对表格。',true)}
  });
  if(book)mount();else startImport();
  return ()=>{disposed=true;importing?.dispose()};
 }
 return {open,reset,saveState,restoreState};
}
