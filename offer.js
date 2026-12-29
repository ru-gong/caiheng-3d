import {limits,feeModes,taxes,quality,scopeModes,shippingTax,moneyNames,D,newQuote,newBook,example,readOffers,saveOffers,memberIds,
  compare,label,quantity,today,captureReference,deliveryText,feeText} from './offer-engine.js';
import {esc,num,yuan,unit,delta,status,relative,method,offerHTML,offerCSV,scanText,scanSegments,sensitivity,scenarioText,opportunityText} from './offer-output.js';
import {openImporter} from './offer-import.js';
import {openRfq} from './rfq.js';
import {requestScope} from './rfq-codec.js';

const bookFields=['title','spec','date','qty','qty2','qty3','sampleTarget','leadTarget','rawShock'];
const maxLen={title:100,spec:500,supplier:100,code:60,process:100,source:240,terms:240,risk:600};
const dayFields=['quoted','valid','date'];
const ref=(id,tag='div',cls='')=>'<'+tag+' data-of="'+id+'" class="'+cls+'"></'+tag+'>';
const find=(root,key)=>root.querySelector('[data-of="'+key+'"]');
const btn=(a,t,attrs='')=>'<button type="button" data-do="'+a+'" '+attrs+'>'+t+'</button>';
const options=(items,v)=>Object.entries(items).map(([key,text])=>'<option value="'+esc(key)+'"'+(String(v)===key?' selected':'')+'>'+esc(text)+'</option>').join('');
const select=(key,title,opts,v)=>'<label>'+esc(title)+'<select data-field="'+key+'">'+options(opts,v)+'</select></label>';
const optionList=(which,items,v)=>'<select data-of="'+which+'" aria-label="'+({books:'选择比价组合',base:'比较基准',challenger:'对照方案',current:'编辑方案'})[which]+'">'+options(items,v)+'</select>';
const field=(obj,key,title,placeholder='',val=obj[key])=>{
 const type=dayFields.includes(key)?'date':'text';
 const text=maxLen[key]||type==='date';
 const attrs=' data-field="'+key+'" maxlength="'+(maxLen[key]||32)+'" autocomplete="off" placeholder="'+esc(placeholder)+'"'+(text?'':' inputmode="decimal"');
 return '<label>'+esc(title)+(key==='risk'||key==='spec'?'<textarea rows="2" '+attrs+'>'+esc(val)+'</textarea>':
   '<input type="'+type+'" '+attrs+' value="'+esc(val)+'">')+'</label>';
};
const split=(...items)=>'<div class="of-split">'+items.join('')+'</div>';
const fold=(id,title,body,open=false)=>'<details data-fold="'+id+'"'+(open?' open':'')+'><summary>'+title+'</summary><div class="of-fold">'+body+'</div></details>';
const titleBar=(title,aside)=>'<div class="of-between"><b>'+title+'</b>'+aside+'</div>';
const table=(titles,rows,cls='')=>'<div class="of-hscroll"><table class="'+cls+'"><thead><tr>'+titles.map(t=>'<th>'+t+'</th>').join('')+'</tr></thead><tbody>'+rows.map(cells=>'<tr>'+cells.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
const headline=(q,i)=>esc(label(q,i));
const sep='<span class="of-sep"></span>';
function feeInput(q,k,title){
 const mode=q[k];
 return '<div class="of-fee">'+select(k,title,feeModes,mode)+(mode==='extra'?field(q,k+'Money','单列总额 · 元'):
   mode==='cap'?split(field(q,k+'Money','已含元/组'),field(q,k+'End','收取组数')):'')+'</div>';
}
function editor(q,index,opened,allowRemove){
 const rows=q.tiers.map((t,i)=>'<div class="of-tier">'+field(q,'from-'+i,'起量 · 组','整单适用',t.from)+
   field(q,'unit-'+i,'单价 · 元/组','不含另收项',t.unit)+
   btn('remove-tier','−','title="移除这一档" aria-label="删除第 '+(i+1)+' 档单价" data-i="'+i+'"'+(q.tiers.length===1?' disabled':''))+'</div>').join('');
 const make=(k,title,content)=>fold(k,title,content,opened.includes(k));
 return '<div class="of-edithead">'+titleBar('<span class="of-id">'+D[index]+'</span> 编辑报价',ref('progress','span'))+'</div>'+
 split(field(q,'supplier','供应商 / 方案名','按报价单填写'),field(q,'process','工艺路线','如压铸 + CNC'))+
 make('price','数量与价格',
  split(select('taxMode','原报价口径',taxes,q.taxMode),field(q,'tax','货物税率 · %','按报价填写'))+
  titleBar('计费批量',btn('unlimited','无起订或整包限制','class="of-link" title="仅把空白的起订量和整包倍数填为 1"'))+
  split(field(q,'moq','起订量 MOQ','组'),field(q,'multiple','整包倍数','组'))+
  split(select('quality','结算口径',quality,q.quality),q.quality==='delivered'?field(q,'pass','预计合格率 · %','按检验依据'):'')+
  (q.quality==='delivered'?'<p>按交货量付费时，采购方承担短损。只在这里折算一次预计合格率。</p>':'')+
  '<div class="of-tiers">'+rows+'</div>'+
  titleBar(btn('add-tier','＋ 增加阶梯','class="of-link"'+(q.tiers.length>=limits.tiers?' disabled':'')),'<small>起量递增 · 整单取价</small>'))+
 make('fees','包运、工装与打样',
  titleBar('到厂附加项',btn('packed','包运均已含价','class="of-link" title="仅把空白的包装和运费填为 0"'))+
  split(field(q,'pack','包装 · 元/组','已含填 0'),field(q,'freight','运输 · 元/批','已含填 0'))+
  split(select('freightTax','运费税率',shippingTax,q.freightTax),q.freightTax==='custom'?field(q,'freightRate','运费税率 · %'):'')+
  feeInput(q,'mold','模具费')+feeInput(q,'gauge','检具费')+
  (q.mold==='cap'||q.gauge==='cap'?'<p class="of-note">每档单价都应包含每组摊额。仅对超出收取组数的部分扣减。单价已经扣除的请改选“单价已含”。</p>':'')+
  field(q,'sample','打样总费 · 元','含样件运费，免费或已含填 0')+
  '<p>所有金额按同一含税或未税口径录入。运费可单列税率，其他各项沿用货物税率。</p>')+
 make('evidence','交付、凭证与风险',
  split(field(q,'sampleDays','样件交期 · 天','无需打样填 0'),field(q,'leadDays','量产交期 · 天','从同一日算起'))+
  '<p>从共同约定的日期分别计算到样、到货自然日，含备料和物流。</p>'+
  field(q,'code','方案编号','可选，同一报价的多档沿用')+
  field(q,'source','报价凭证','报价单号、文件版本或书面回复编号')+
  split(field(q,'quoted','报价日'),field(q,'valid','有效至'))+
  field(q,'terms','付款与交货条件','交货地点、账期、所有权等')+
  select('scope','图纸版次、供货和结算范围',scopeModes,q.scope)+
  field(q,'risk','风险和待办','事项目标、判定证据、责任人、截止日'))+
 '<div class="of-endform">'+btn('remove','移除本方案','class="of-danger"'+(allowRemove?'':' disabled'))+'</div>';
}
function refBody(b,isCurrent,demo){
 const r=b.ref;
 return (r?'<div class="of-ref"><b>'+esc(r.process)+'</b> · '+esc(r.material)+'　'+esc(r.date)+
  '<div class="of-split"><span>估算净重　'+esc(r.mass)+'</span><span>计价用量　'+esc(r.stock)+'</span><span>材料单价　'+esc(r.price)+'</span><span>试算小计　'+esc(r.subtotal)+'</span></div></div>':
  '<p>可带入当前选件的工艺、材料、用量与试算小计，作为核价参考。</p>')+
  '<p>只记录测算面板当时的显示值。更改工艺后需重新带入，内部试算与供方到厂价分别核实。</p>'+
  (!demo?'<div class="of-row">'+(isCurrent?btn('capture',r?'更新工艺参考':'带入当前工艺试算','class="of-link"'):
    btn('locate','回模型选中这组','class="of-link"'))+(r?btn('clear-ref','移除参考','class="of-link"'):'')+'</div>':'');
}
// A common subassembly can account for the first several hundred IDs of
// otherwise different combinations. Find distinguishing positions only
// when the set of choices changes, never while editing a supplier field.
function distinctIds(choices){
 const buckets=new Map(),hints=new Map();
 for(const b of choices.values()){
  const key=b.ids.length;
  if(!buckets.has(key))buckets.set(key,[]);
  buckets.get(key).push(b);
 }
 function split(group,start=0,path=[]){
  const ids=group[0].ids;
  let at=start;
  while(at<ids.length&&group.every(b=>b.ids[at]===ids[at]))at++;
  if(group.length===1||path.length===2||at===ids.length){
   group.forEach((b,i)=>hints.set(b,path.join('、')+(group.length>1?' · 序 '+(i+1):'')+'（共 '+ids.length+' 件）'));
   return;
  }
  const subsets=new Map();
  for(const b of group){
   const id=b.ids[at];
   if(!subsets.has(id))subsets.set(id,[]);
   subsets.get(id).push(b);
  }
  for(const [id,rows] of subsets)split(rows,at+1,[...path,'第 '+(at+1)+' 件 #'+id]);
 }
 for(const group of buckets.values()){
  if(group.length>1&&new Set(group.map(b=>memberIds(b.ids))).size<group.length)split(group);
 }
 return hints;
}
function groupBody(b,names,isCurrent,demo){
 const round=b.rfq?.rounds.at(-1);
 return field(b,'title','比价组名称','图号、组合或项目简称')+
  field(b,'spec','统一范围与版本','图号版次、材料、表面、交付地、检验与付款条件')+
  (round&&!round.scope.trim()?'<p data-of="scope-adopt" '+(b.spec.trim()?'hidden':'')+'>'+btn('adopt-scope','带入本轮询价范围','class="of-link"')+'　'+esc(requestScope(round))+'</p>':'')+
  '<p>一套选件算一组。同组每次下单的搭配与数量固定，改变范围后各方案要重新确认。</p>'+
  split(field(b,'sampleTarget','样件目标 · 自然日','可不设'),field(b,'leadTarget','量产目标 · 自然日','可不设'))+
  refBody(b,isCurrent,demo)+
  (!demo?'<details class="of-members"><summary>每组包含 '+b.ids.length+' 个实例</summary><p>'+names.map((n,j)=>'#'+b.ids[j]+' '+esc(n)).join('、')+'</p></details>'+
   btn('drop','移除整组比价','class="of-danger"'):'');
}
function priceTable(b,result,index){
 const cells=b.offers.map((q,i)=>{
  const a=result.audits[i],r=result.primary[i];
  const first=btn('pick','<strong>'+headline(q,i)+'</strong><small>'+esc(q.process||'待填工艺')+'</small>',
   'data-i="'+i+'" title="'+headline(q,i)+'" aria-pressed="'+(index===i)+'"');
  return [first,num(r.paid),unit(r.unit),'<b>'+yuan(r.net)+'</b><small>含税 '+yuan(r.gross)+'</small>',
    '<span class="'+(r.diff===null?'of-muted':'')+'">'+relative(b,result.primary,i)+'</span>'+(r.opportunity?'<small>可查跨档</small>':''),
    '<span class="'+(r.error||r.subcent||!a.ready||a.alerts.some(x=>x.key.endsWith('Days'))?'of-hold':'of-ready')+'">'+esc(status(a,r))+'</span>'];
 });
 return table(['方案 / 工艺','计费组','未税/需求组','未税首单','较基准 '+D[b.base],'核对状态'],cells,'of-comparison');
}
function focusView(b,result,index){
 const r=result.primary[index],a=result.audits[index];
 const list=[...a.gaps,...a.holds,...a.alerts];
 if(r.subcent)list.unshift({key:'unit-'+a.config.tiers.findIndex(t=>t.from===r.from),text:'未税货款舍入为零。请复核单位、起订和整批报价，不按免费比较。'});
 if(r.error&&!list.some(x=>x.key===r.key))list.unshift({key:r.key,text:r.error});
 const lines=r.lines||[];
 const chart=lines.length?'<div class="of-stack">'+lines.map((v,i)=>'<i class="of-c'+i+'" style="width:'+100*(v.net/(r.net||1))+'%"></i>').join('')+'</div>'+
  '<div class="of-components">'+lines.map((v,i)=>'<span><i class="of-c'+i+'"></i>'+moneyNames[i]+' <b>'+yuan(v.net)+'</b></span>').join('')+'</div>':'';
 let html='<div class="of-current">'+titleBar(headline(a.q,index)+' · 主需求',btn('risk','交付与凭证','class="of-link"'))+
  (a.trace?'<p>询价来源　'+esc(a.trace.label)+'</p>':'')+
  '<p>样件 '+esc(deliveryText(a,'sampleDays'))+'　　量产 '+esc(deliveryText(a,'leadDays'))+(a.q.risk?'　　'+esc(a.q.risk):'')+'</p>';
 if(!r.error){
  html+='<div class="of-flow">'+[['合格需求',r.need],['质量折算',r.base],['实际计费',r.paid],['预计余量',r.over]].map(([k,v])=>'<div><small>'+k+'</small><strong>'+num(v)+' <small>组</small></strong></div>').join('')+'</div>'+
   '<p>取 '+num(r.from)+' 组起单价 '+num(r.tier)+' 元。未税首单拆分如下。</p>'+chart+
   '<p>其中打样及单付 '+yuan(r.oneTime)+'。'+(r.retained||r.reduction?'单价内已知摊额 '+yuan(r.retained)+'，到量后扣减 '+yuan(r.reduction)+'，均已反映在货款中。':'')+'</p>';
  if(r.opportunity)html+='<div class="of-note">'+esc(opportunityText(r))+'</div>';
 }else if(a.blocked)html+='<div class="of-note">本轮的版次、单位或交付要求已变。旧回执仅作历史记录，请在“询价与回收”追加新报价，并选用当前版本作基准。</div>';
 else html+='<div class="of-note">计费金额暂缺。'+esc(r.error)+'，请点下方项目补充。明确免费或已含的包运、打样可填 0。</div>';
 if(list.length)html+='<div class="of-check"><b>逐项核对</b>　<small>点击定位字段</small><div>'+
   list.map(x=>btn('focus',esc(x.text)+' ↗','data-field-target="'+x.key+'" class="'+(a.alerts.includes(x)?'of-advice':'')+'"')).join('')+'</div></div>';
 html+='<p class="of-refline">'+(b.ref?'工艺参考　'+esc(b.ref.process)+' · '+esc(b.ref.material)+' · 用量 '+esc(b.ref.stock)+' · 试算 '+esc(b.ref.subtotal)+'，范围另核。':'需要对照原料用量时，可在“范围与工艺”带入当前试算。')+'</p>';
 return html+'</div>';
}
function matrixView(b,result){
 let html='<h3>不同合格需求下的未税首单</h3><p>各数量单独下单，运费、打样和单列费用每次重新计算。</p>'+
  table(['方案',...result.columns.map(c=>c.need?num(c.need)+' 组':'数量待核')],b.offers.map((q,i)=>[
   btn('pick',headline(q,i),'data-i="'+i+'" class="of-link"'),
   ...result.columns.map(col=>{
    const r=col.results[i];
    return r.error?'<span class="of-hold">'+esc(r.error)+'</span>':'<b>'+yuan(r.net)+'</b><small>计费 '+num(r.paid)+' 组 · '+relative(b,col.results,i)+'</small>'+
      (r.opportunity?'<small title="'+esc(opportunityText(r))+'">跨档多订 '+num(r.opportunity.extra)+' 组，少 '+yuan(r.opportunity.difference)+'</small>':'');
   })
  ]),'of-matrix');
 if(result.qty){
  const count=sensitivity(result.audits[0],result.qty);
  html+='<h3>改变一个条件</h3><p>下表只改变需求量或货价。货价上浮不调整已知的限量摊额、包运与单付项目。</p>'+
   table(['方案','减少 20%<small>'+num(count.lo)+' 组</small>','主需求','增加 20%<small>'+num(count.hi)+' 组</small>','货价涨 5%<small>未税增量</small>'],
    result.audits.map((a,i)=>{
     const s=sensitivity(a,result.qty);
     return [headline(a.q,i),yuan(s.low.net),yuan(s.base.net),yuan(s.high.net),delta(s.base.shock)];
    }),'of-matrix');
 }
 return html+'<div class="of-note">“—”表示缺项、数量超出范围或口径未核齐。价格差不含延期、质损追偿等风险。请同时核对交付和质量证据。</div>';
}
const optionNames=(b,except=-1)=>Object.fromEntries(b.offers.map((q,i)=>[i,label(q,i)]).filter(([i])=>i!==except));
function commonForm(b){
 return '<div class="of-quantities">'+field(b,'qty','合格需求 · 组','必填')+field(b,'qty2','第二档 · 组','选填')+field(b,'qty3','第三档 · 组','选填')+field(b,'date','比价日')+'</div>'+
  '<div class="of-between of-toolbar"><div class="of-tabs">'+btn('quotes','报价核对')+btn('cross','批量与回本')+'</div>'+
  '<label class="of-baseline">基准 '+optionList('base',optionNames(b),b.base)+'</label></div>';
}
function scanForm(b,other,end){
 return '<h3>首单投入的回本区间</h3><p>以 '+D[b.base]+' 为基准，按未税首单总额比较。整包、起订和跨阶会令价差多次反转。</p>'+
  (b.offers.length<2?'<p>请先增加第二份报价。</p>'+btn('quotes','返回录入','class="of-link"'):
   '<label>对照报价'+optionList('challenger',optionNames(b,b.base),other)+'</label>'+
   '<label>扫描上限 · 合格组数<input data-of="end" type="text" inputmode="numeric" maxlength="16" value="'+esc(end)+'"></label>'+
   '<p>从 1 组起逐段核算，最多 100 万组。</p>'+
   btn('scan','计算回本区间','class="primary"')+ref('scan'))+
  '<div class="of-raw"><b>内部用料敏感度</b>'+
   (b.ref?'<p>'+esc(b.ref.material)+' · '+esc(b.ref.stock)+'/组</p>'+field(b,'rawShock','原料上涨 · 元/kg','可选')+ref('raw'):
   '<p>在“范围与工艺”带入已完成的试算，查看原料上涨对投料的影响。</p>')+'</div>';
}
function saveFile(name,body,type,el){
 const url=URL.createObjectURL(new Blob([body],{type}));
 try{
  const a=document.createElement('a');a.download=name;a.href=url;el.append(a);a.click();a.remove();
 }finally{setTimeout(()=>URL.revokeObjectURL(url),8000)}
}

function worksheet(el,{books,parts,current,previous,choose,cost,mark,close,remember}){
 const ids=new Map(parts.map(p=>[p.id,p]));
 const currentKey=current.map(p=>p.id).join(',');
 const choices=new Map(books);
 const capacity=books.size>=limits.books||[...books.values()].reduce((s,b)=>s+b.ids.length,current.length)>limits.ids;
 if(currentKey&&!choices.has(currentKey)&&!capacity)choices.set(currentKey,newBook(current));
 let hints=distinctIds(choices);
 let book=choices.get(currentKey)||choices.get(previous)||choices.values().next().value||null;
 let demo=false,real=book,changed=false,active=0,tab='quotes',opponent=1,end='',scan=null,worker=null,confirm='',releaseImport=null;
 const get=k=>find(el,k);
 const action=k=>el.querySelector('[data-do="'+k+'"]');
 const keyOf=b=>b?.ids.join(',')||'';
 const isCurrent=()=>!demo&&!!currentKey&&currentKey===keyOf(book);
 const names=()=>demo?[]:book.ids.map(id=>ids.get(id)?.name||'');
 const q=()=>book.offers[active];
 const openFolds=()=>[...el.querySelectorAll('.of-editor details[open]')].map(d=>d.dataset.fold);
 function statusLine(s='',warn=false){
  const box=get('message');
  if(!box)return;
  box.textContent=s||(demo?'虚构示例与实际记录分开，退出后丢弃本次演示修改。':
    changed?'已记在本次会话。请从导出菜单保存内部底稿，供下次回读。':'按整单一次下单计算。比价材料只用于内部评审。');
  box.classList.toggle('of-warning',warn);
 }
 function stopScan(){
  worker?.terminate();worker=null;scan=null;
 }
 function record(){
  confirm='';get('confirm').innerHTML='';
  if(!demo){
   books.set(keyOf(book),book);changed=true;remember(keyOf(book));mark();
  }
  statusLine();
 }
 function resetScan(){
  stopScan();
  const levels=[book.qty,book.qty2,book.qty3].map(quantity).filter(Boolean);
  end=levels.length?String(Math.min(limits.scan,Math.max(...levels))):'';
  opponent=book.offers.findIndex((q,i)=>i!==book.base);
 }
 function showScan(){
  if(tab!=='cross'||book.offers.length<2)return;
  const box=get('scan');
  action('scan').textContent=worker?'停止扫描':'计算回本区间';
  if(worker){box.textContent='正在核对阶梯与整包变化…';return}
  if(!scan){box.textContent='';return}
  box.innerHTML=scan.error?'<p class="of-hold">'+esc(scan.error)+'</p>':
   '<div class="of-scan-result">'+esc(scanText(scan,book.base))+'</div><div class="of-segments">'+scanSegments(scan,book.base)+'</div>';
 }
 function runScan(){
  if(worker){stopScan();showScan();return}
  const size=quantity(end), index=opponent;
  const fail=error=>{stopScan();scan={index,error};showScan()};
  if(!size||size>limits.scan)return fail('请填 1 至 100 万之间的整数。');
  const {audits}=compare(book);
  const missing=[book.base,index].filter(i=>!audits[i]?.ready);
  if(missing.length)return fail('请先在报价核对页补齐 '+missing.map(i=>D[i]).join('、')+' 的费用、交期和凭证。');
  try{
   const w=new Worker(new URL('./offer-scan.js',import.meta.url),{type:'module'});
   worker=w;scan=null;showScan();
   w.onmessage=({data})=>{
    if(worker!==w)return;
    stopScan();scan={index,...data};showScan();
   };
   w.onerror=e=>{e.preventDefault?.();if(worker===w)fail('计算线程不可用，请检查本地程序文件。')};
   w.onmessageerror=()=>{if(worker===w)fail('无法读取扫描结果，请重试。')};
   w.postMessage({book,index,end:size});
  }catch{fail('未能启动本地扫描。')}
 }
 function switchBook(b){
  book=b;active=0;tab='quotes';confirm='';stopScan();
  if(book)resetScan();
  if(!demo&&book&&books.has(keyOf(book)))remember(keyOf(book));
  layout();
 }
 function renderForm(folds=['price']){
  if(tab==='quotes'){
   get('side').innerHTML='<div class="of-editnav">'+optionList('current',optionNames(book),active)+btn('paste','粘贴报价','class="of-paste-button"')+
     btn('add','＋ 方案','class="primary"'+(book.offers.length>=limits.offers?' disabled':''))+'</div>'+
    '<div class="of-editor">'+editor(q(),active,folds,book.offers.length>1)+'</div>';
  }else get('side').innerHTML='<div class="of-scanner">'+scanForm(book,opponent,end)+'</div>';
 }
 function renderValues(){
  const data=compare(book);
  if(tab==='quotes'){
   const a=data.audits[active];
   get('view').innerHTML=priceTable(book,data,active)+focusView(book,data,active);
   get('progress').textContent=(a.trace?.edited?'采购改值 · ':'')+(data.primary[active].subcent?'未税货款舍入待核':a.gaps.length?'价格缺 '+a.gaps.length+' 项':a.holds.length?'口径待核 '+a.holds.length+' 项':'金额口径已齐');
   const problem=new Set([...a.gaps,...a.holds].map(i=>i.key));
   for(const input of el.querySelectorAll('[data-field]')){
    const key=input.dataset.field;
    input.setAttribute('aria-invalid',String(!!input.value&&problem.has(key)));
   }
  }else{
   get('view').innerHTML=matrixView(book,data);
   if(get('raw'))get('raw').textContent=scenarioText(book)||(book.rawShock?'请核对原料涨幅与用量，需有有效质量单位。':'');
   showScan();
  }
  get('base').innerHTML=options(optionNames(book),book.base);
  if(get('current'))get('current').innerHTML=options(optionNames(book),active);
  if(get('books'))get('books').innerHTML=bookOptions();
  const pending=data.primary.filter((r,i)=>r.error||r.subcent||!data.audits[i].ready).length;
  get('headline').textContent=book.offers.length+' 个方案'+(pending?' · '+pending+' 份待核':' · 费用及报价口径已填');
 }
 function bookOptions(){
  const values=Array.from(choices.values());
  return options(values.map(b=>{
   const title=b.title.trim()||'未命名组合',hint=hints.get(b);
   return (!!currentKey&&choices.get(currentKey)===b?'当前所选 · ':'')+
    (hint?hint+' · '+title:title+' · '+memberIds(b.ids));
  }),values.indexOf(book));
 }
 function layout(){
  const head='<div class="of-head"><div class="of-heading"><h2>方案比价</h2><span class="of-tag">'+(demo?'虚构示例':'仅内部')+'</span>'+
    ref('headline','small')+'</div><div class="of-nav">'+btn('demo',demo?'返回我的比价':'试用示例','class="of-link"')+
    (book&&!demo?btn('rfq','询价与回收','class="rfq-trigger"'):'')+
    (book?btn('html','打印版 HTML','title="当前组全部方案和需求档，含内部资料"')+btn('csv','导出 CSV','title="当前组全部方案和需求档，含内部价格与备注"'):'')+
    btn('close','×','aria-label="关闭方案比价" class="of-close"')+'</div></div>';
  const foot='<div class="of-footer">'+ref('message','span')+ref('confirm')+'<a target="_blank" rel="noopener" href="./offer-guide.html">比价指南 ↗</a></div>';
  if(!book){
   el.innerHTML=head+'<div class="of-empty"><h3>先在模型中选出一组采购对象</h3><p>在图上或零件树里点选一个或多个零件。重新打开方案比价，即可按每组交付核对多家报价。</p>'+
    '<p>可在评审底稿中保留多组记录，之后无需重新选择。</p>'+btn('close','回模型选件','class="primary"')+'</div>'+foot;
   statusLine();return;
  }
  el.innerHTML=head+
   (demo?'<div class="of-sample">全部名称与价格均为虚构。试试“批量与回本”，查看整包限制如何改变价差。</div>':'')+
   '<div class="of-mobile">'+btn('results-pane','看结果')+btn('edit-pane','填报价')+'</div>'+
   '<div class="of-work"><div class="of-left">'+
   '<div class="of-group">'+
    (demo?'<strong>虚构示例 · 端盖加工路线</strong>':'<label>比价组 <select data-of="books">'+bookOptions()+'</select></label>'+btn('locate','回选模型','class="of-link"'))+
    sep+btn('scope','范围与工艺','class="of-link" aria-expanded="false"')+btn('method','计算口径','class="of-link" aria-expanded="false"')+'</div>'+
   '<div class="of-context" data-of="context" hidden></div>'+
   '<div class="of-method" data-of="method" hidden><ol>'+method.map(s=>'<li>'+s+'</li>').join('')+'</ol></div>'+
   commonForm(book)+ref('view','div','of-view')+'</div>'+
   '<div class="of-side" data-of="side"></div></div>'+ref('import','div','of-import')+foot;
  get('import').hidden=true;
  setTab('quotes');
  statusLine();
  if(!demo&&capacity&&currentKey&&!choices.has(currentKey))statusLine('本底稿已达组合或实例容量上限。请保存底稿，整理旧组后再新增。',true);
  else if(!demo&&!currentKey)statusLine('模型未选件，当前显示已存组合。点“回选模型”可查看。');
 }
 function pane(name){
  el.dataset.pane=name;
  action('results-pane').setAttribute('aria-pressed',String(name==='results'));
  action('edit-pane').setAttribute('aria-pressed',String(name==='edit'));
  if(el.clientWidth<760)el.querySelector('.of-work').scrollTop=0;
 }
 function exitImport(plan){
  const rfq=releaseImport?.kind==='rfq';
  releaseImport?.();releaseImport=null;
  get('import').hidden=true;
  el.classList.remove('of-importing');
  if(!plan){
   if(rfq){resetScan();layout();action('rfq')?.focus()}else action('paste')?.focus();
   return;
  }
  if(plan.rfq)book.rfq=plan.rfq;
  const newCount=plan.offers.length-plan.start;
  book.offers=plan.offers;active=plan.start;
  record();resetScan();if(rfq)layout();pick(active);
  if(rfq){statusLine((plan.recovered?'已从本轮原回执恢复为待核方案。':'已追加供方回执为待核方案。')+'请复核范围、税价及质量证据，并保存内部底稿。');return}
  statusLine('已追加 '+newCount+' 个新方案。请逐项核对范围、证据和未填费用，保存内部底稿。');
 }
 function beginRfq(){
  stopScan();
  el.classList.add('of-importing');get('import').hidden=false;
  const usedIds=()=>{
   const all=new Set();
   for(const b of books.values())for(const round of b.rfq?.rounds||[]){
    all.add(round.token);
    for(const reply of round.replies)all.add(reply.id);
   }
   return all;
  };
  releaseImport=openRfq({el:get('import'),book,record,finish:exitImport,saveFile,usedIds,memberHint:hints.get(book)});
 }
 function closePanel(){
  if(releaseImport?.requestClose)releaseImport.requestClose();
  else if(releaseImport)exitImport(null);
  else close();
 }
 function beginImport(){
  stopScan();
  el.classList.add('of-importing');
  get('import').hidden=false;
  releaseImport=openImporter({el:get('import'),book,demo,saveFile,finish:exitImport});
 }
 function setTab(name){
  tab=name;
  for(const k of ['quotes','cross'])action(k).setAttribute('aria-pressed',String(k===name));
  action('edit-pane').textContent=name==='quotes'?'填报价 / 粘贴报价':'计算回本区间';
  pane('results');
  get('side').scrollTop=0;renderForm();renderValues();
 }
 function toggleContext(force){
  const panel=get('context');
  const show=force??panel.hidden;
  if(show&&panel.hidden){
   panel.innerHTML=groupBody(book,names(),isCurrent(),demo);
   get('method').hidden=true;action('method').setAttribute('aria-expanded','false');
  }
  panel.hidden=!show;action('scope').setAttribute('aria-expanded',String(show));
  if(show)panel.scrollIntoView({block:'nearest'});
 }
 function refreshContext(){
  const panel=get('context');
  if(!panel.hidden)panel.innerHTML=groupBody(book,names(),isCurrent(),demo);
 }
 function focus(key){
  pane(bookFields.includes(key)?'results':'edit');
  if(bookFields.includes(key)&&!['qty','qty2','qty3','date'].includes(key))toggleContext(true);
  const target=el.querySelector('[data-field="'+key+'"]');
  if(!target)return;
  const detail=target.closest('details');
  if(detail)detail.open=true;
  target.focus({preventScroll:true});target.scrollIntoView({block:'center'});
 }
 function clearConfirmed(quote){
  if(quote.scope!=='match')return false;
  quote.scope='';
  if(quote===q()){
   const control=el.querySelector('[data-field="scope"]');
   if(control)control.value='';
  }
  return true;
 }
 const changedReceipt='已修改回收报价，原始回执仍保留。请重新核对范围和改值后再比较价差。';
 function updateField(input){
  const key=input.dataset.field;
  const value=input.value.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ');
  const item=q(),match=/^(from|unit)-(\d+)$/.exec(key);
  const subject=match?item.tiers[Number(match[2])]:bookFields.includes(key)?book:item;
  const prop=match?match[1]:key;
  if(!subject||!Object.hasOwn(subject,prop)||subject[prop]===value)return;
  subject[prop]=value;
  if(key==='spec'&&get('scope-adopt'))get('scope-adopt').hidden=!!value.trim();
  let cleared=false;
  const adjusted=!!item.receipt&&subject!==book&&key!=='scope'&&key!=='risk';
  if(adjusted||['spec','supplier','process','code','terms','quality','taxMode'].includes(key)){
    for(const quote of key==='spec'?book.offers:[item])if(clearConfirmed(quote))cleared=true;
  }
  if(key==='quality')item.pass='';
  if(key==='freightTax')item.freightRate='';
  if(key==='mold'||key==='gauge'){item[key+'Money']='';item[key+'End']=''}
  if(key!=='rawShock')stopScan();
  if(['qty','qty2','qty3'].includes(key)){
   const sizes=[book.qty,book.qty2,book.qty3].map(quantity).filter(Boolean);
   end=sizes.length?String(Math.min(limits.scan,Math.max(...sizes))):'';
   if(get('end'))get('end').value=end;
  }
  record();
  if(['mold','gauge','quality','freightTax'].includes(key)){
   const scroll=get('side').scrollTop;renderForm(openFolds());get('side').scrollTop=scroll;
   el.querySelector('[data-field="'+key+'"]')?.focus({preventScroll:true});
  }
  renderValues();
  if(cleared)statusLine(adjusted?changedReceipt:'范围、供方或结算条件已改。已取消相应的“范围一致”，请重新核对。',true);
 }
 function changeSelect(input){
  const key=input.dataset.of;
  if(key==='books'){
   switchBook(Array.from(choices.values())[Number(input.value)]);return;
  }
  if(key==='current'){pick(Number(input.value));return}
  if(key==='base'){
   book.base=Number(input.value);record();resetScan();
   if(tab==='cross')renderForm();
   renderValues();
  }else if(key==='challenger'){
   stopScan();opponent=Number(input.value);showScan();
  }
 }
 function pick(i){
  if(confirm){confirm='';get('confirm').innerHTML='';statusLine()}
  active=i;
  setTab('quotes');
  pane('edit');
 }
 function exportBook(type){
  if(worker){statusLine('回本扫描正在进行，请待其结束后再导出。',true);return}
  const file='内部方案比价_'+(demo?'虚构示例_':'')+today()+'.'+type;
  const context={demo,scan:scan?.result?scan:null,names:names()};
  try{
   if(type==='csv')saveFile(file,offerCSV(book,context),'text/csv;charset=utf-8',el);
   else saveFile(file,offerHTML(book,context),'text/html;charset=utf-8',el);
   statusLine('已生成当前组的内部'+(type==='csv'?' CSV。':' HTML，可单独打开后打印。')+'请勿转发给供应商。');
  }catch{statusLine('未能生成文件，请检查浏览器下载权限。',true)}
 }
 function confirmAction(what){
  confirm=what;
  const text=what==='drop'?'确认移除整组比价':'确认移除 '+D[active]+' 方案';
  get('confirm').innerHTML=btn('approve',text,'class="of-danger"')+btn('cancel','取消');
  if(what==='drop'&&book.rfq){
   const rounds=book.rfq.rounds;
   statusLine('将同时删除本组 '+rounds.length+' 轮询价和 '+rounds.reduce((n,r)=>n+r.replies.length,0)+' 份原始回执。请先保存底稿，删除不可撤销。',true);
  }else if(what==='remove'&&q().receipt)statusLine('原始回执继续保留，后续手改的内容将删除。仅当前轮次可从询价记录恢复报价。',true);
  else statusLine('仅影响比价记录，操作不可撤销。',true);
 }
 function remove(){
  const what=confirm;
  confirm='';
  if(what==='drop'&&!demo){
   if(books.delete(keyOf(book))){mark();changed=true}
   choices.delete(keyOf(book));
   if(isCurrent())choices.set(currentKey,newBook(current));
   hints=distinctIds(choices);
   switchBook(choices.get(currentKey)||choices.values().next().value||null);
  }else if(what==='remove'&&book.offers.length>1){
   book.offers.splice(active,1);
   if(book.base===active)book.base=0;else if(book.base>active)book.base--;
   active=Math.min(active,book.offers.length-1);
   record();resetScan();pick(active);
  }
 }
 function quick(what){
  const inputs=what==='packed'?['pack','freight']:['moq','multiple'];
  let altered=false;
  for(const k of inputs)if(q()[k].trim()===''){
   q()[k]=what==='packed'?'0':'1';altered=true;
   el.querySelector('[data-field="'+k+'"]').value=q()[k];
  }
  const cleared=altered&&q().receipt&&clearConfirmed(q());
  if(altered){record();stopScan();renderValues()}
  if(cleared){statusLine(changedReceipt,true);return}
  statusLine(altered?'已补空白项，已有数值保留。请核对供应商原单。':'两项均已填写，如需修改请直接编辑。');
 }
 function changeTiers(i){
  const item=q(),folds=openFolds();
  if(i===null&&item.tiers.length<limits.tiers)item.tiers.push({from:'',unit:''});
  else if(i!==null&&item.tiers.length>1)item.tiers.splice(i,1);
  else return;
  const cleared=item.receipt&&clearConfirmed(item);
  stopScan();record();renderForm(folds);renderValues();
  if(cleared)statusLine(changedReceipt,true);
  if(i===null)focus('from-'+(item.tiers.length-1));
 }
 el.addEventListener('keydown',e=>e.stopPropagation());
 el.addEventListener('cancel',e=>{e.preventDefault();closePanel()});
 el.addEventListener('input',e=>{
  const target=e.target;
  if(target.tagName==='SELECT')return;
  if(target.dataset.of==='end'){end=target.value;stopScan();showScan()}
  else if(target.dataset.field)updateField(target);
 });
 el.addEventListener('change',e=>{
  if(e.target.tagName!=='SELECT')return;
  if(e.target.dataset.field)updateField(e.target);
  else changeSelect(e.target);
 });
 el.addEventListener('click',e=>{
  const clicked=e.target.closest('button[data-do]');
  if(!clicked){
   const row=e.target.closest('.of-comparison tbody tr')?.querySelector('button[data-do="pick"]');
   if(row)pick(Number(row.dataset.i));
   return;
  }
  const {do:act,i,fieldTarget}=clicked.dataset;
  if(releaseImport){if(act==='close')closePanel();return}
  if(act==='close'){close();return}
  if(act==='demo'){
   if(!demo)real=book;
   demo=!demo;switchBook(demo?example():real);return;
  }
  if(!book)return;
  if(act!=='approve'&&confirm){confirm='';get('confirm').innerHTML='';statusLine()}
  if(act==='scope')toggleContext();
  else if(act==='adopt-scope'){
   const round=book.rfq?.rounds.at(-1),spec=el.querySelector('[data-field="spec"]');
   if(round&&!round.scope.trim()&&spec&&!book.spec.trim()&&!spec.value.trim()){
    spec.value=requestScope(round);updateField(spec);
    statusLine('已带入本轮计价范围。原始回执与需求数量保留，请逐项确认供货及结算边界。');
   }
  }
  else if(act==='paste')beginImport();
  else if(act==='rfq'&&!demo)beginRfq();
  else if(act==='results-pane')pane('results');
  else if(act==='edit-pane')pane('edit');
  else if(act==='method'){
   toggleContext(false);const panel=get('method');panel.hidden=!panel.hidden;
   clicked.setAttribute('aria-expanded',String(!panel.hidden));
  }else if(act==='locate'&&!demo){
   const members=book.ids.map(id=>ids.get(id)).filter(Boolean);
   close();choose(members,'only',true);
  }else if(act==='capture'&&isCurrent()){
   const r=captureReference(cost?.report?.());
   if(!r){statusLine('请先在采购测算面板完成当前选件的几何和工艺试算。',true);return}
   book.ref=r;record();refreshContext();
   if(tab==='cross')renderForm();
   renderValues();statusLine('已记录当前试算的显示值，供内部参考。');
  }else if(act==='clear-ref'){
   book.ref=null;book.rawShock='';record();refreshContext();
   if(tab==='cross')renderForm();
   renderValues();
  }else if(act==='html'||act==='csv')exportBook(act);
  else if(act==='scan')runScan();
  else if(act==='quotes'||act==='cross')setTab(act);
  else if(act==='focus')focus(fieldTarget);
  else if(act==='risk')focus('source');
  else if(act==='pick')pick(Number(i));
  else if(act==='packed'||act==='unlimited')quick(act);
  else if(act==='add-tier')changeTiers(null);
  else if(act==='remove-tier')changeTiers(Number(i));
  else if(act==='add'&&book.offers.length<limits.offers){
   book.offers.push(newQuote());record();resetScan();pick(book.offers.length-1);focus('supplier');
  }else if(act==='drop'||act==='remove')confirmAction(act);
  else if(act==='approve')remove();
 });
 if(book)resetScan();
 layout();
 return ()=>{releaseImport?.();stopScan();return changed};
}

export function createOffers({getParts,getSelected,choose,cost,notify=()=>{},mark=()=>{}}){
 let books=new Map(),last='',dialog=null,cleanup=null;
 function close(silent=false){
  if(!dialog)return;
  const el=dialog;dialog=null;
  const modified=cleanup?.();cleanup=null;
  if(el.open)el.close();
  el.remove();
  if(modified&&!silent)notify('比价已记在本次会话，请保存内部底稿以便回读。');
 }
 function open(){
  if(dialog?.open)return;
  close(true);
  const parts=Array.from(getParts()||[]);
  const selected=new Set(Array.from(getSelected()||[],p=>p.id));
  const current=parts.filter(p=>selected.has(p.id)).sort((a,b)=>a.id-b.id);
  const el=document.createElement('dialog');dialog=el;
  el.className='of-dialog';el.setAttribute('aria-label','内部方案比价');
  el.addEventListener('close',()=>{if(dialog===el)close()},{once:true});
  document.body.append(el);
  try{
   cleanup=worksheet(el,{books,parts,current,previous:last,choose,cost,mark,close,remember:k=>{last=k}});
   el.showModal();
  }catch(e){close(true);throw e}
 }
 function reset(){close(true);books=new Map();last=''}
 function restoreState(state){
  const next=readOffers(state,getParts()||[]);
  close(true);books=next;last='';
 }
 return {open,reset,saveState:()=>saveOffers(books),restoreState};
}
