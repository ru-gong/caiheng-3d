import {limits,feeText,quality,taxes} from './offer-engine.js';
import {esc,yuan,num,tierText} from './offer-output.js';
import {parsePaste,mapPaste,pastedExample,headingTSV,headingCSV,mappingNames,pasteStart,planAppend} from './offer-paste.js';

const key=(k,t,attrs='')=>'<button type="button" data-paste="'+k+'" '+attrs+'>'+t+'</button>';
const warnings=(xs,cls)=>xs.length?'<ul class="'+cls+'">'+xs.map(v=>'<li>'+esc(v)+'</li>').join('')+'</ul>':'';
function mappingView(parsed,mapping){
 const assigned=mapping.filter(Boolean).length;
 const rows=parsed.header.map((h,i)=>{
   const sample=parsed.rows.find(r=>r.cells[i])?.cells[i]||'—';
   return '<div class="of-map-row"><div><b>'+esc(h||'未命名列 '+(i+1))+'</b><small title="'+esc(sample.slice(0,180))+'">'+esc(sample.slice(0,64))+'</small></div>'+
    '<span>→</span><select data-map="'+i+'" aria-label="第 '+(i+1)+' 列对应字段">'+
     Object.entries(mappingNames).map(([k,text])=>'<option value="'+k+'" '+(mapping[i]===k?'selected':'')+'>'+esc(text)+'</option>').join('')+'</select></div>';
 }).join('');
 return '<details data-import="mapping"><summary>列名对应　'+assigned+' / '+mapping.length+' 列　<small>展开核对和修改</small></summary><div class="of-mapper">'+rows+'</div></details>';
}
function itemView(g,index,allow){
 const q=g.q,blocked=g.errors.length>0;
 const summary=[taxes[q.taxMode],q.tax?q.tax+'%':'税率待核',q.moq?'MOQ '+q.moq:'起订待核',q.multiple?'整包 '+q.multiple:'倍数待核'].join(' · ');
 const money=blocked?'存在冲突':g.trial.error?g.trial.error:'主需求未税 '+yuan(g.trial.net);
 const notes=[quality[q.quality]+(q.pass?' · '+q.pass+'%':''),
    '包装 '+(q.pack||'待填')+' 元/组，运费 '+(q.freight||'待填')+' 元/批'+(q.freightTax==='same'?'（同货物）':q.freightRate?'（'+q.freightRate+'%）':''),
    '模具 '+feeText(q,'mold')+'，检具 '+feeText(q,'gauge')+'，打样 '+(q.sample||'待填')+' 元',
    '样件 '+(q.sampleDays||'待填')+' 天，量产 '+(q.leadDays||'待填')+' 天',
    [q.quoted,q.valid].filter(Boolean).join(' 至 '),q.source,q.terms,q.risk].filter(Boolean);
 return '<div class="of-import-row'+(blocked?' of-conflict':'')+'">'+
   '<label><input type="checkbox" data-group="'+index+'" '+(blocked||!allow?'disabled':'')+'><span><b>'+esc(q.supplier||'供应商待核')+'</b>'+
   (q.code?' · '+esc(q.code):'')+'<small>第 '+g.lines.join('、')+' 行 · '+esc(q.process||'工艺待补')+'</small></span></label>'+
   '<div><b>'+esc(tierText(q))+'</b><small>'+esc(summary)+'</small></div>'+
   '<div class="of-import-state"><b>'+esc(money)+'</b><small>'+q.tiers.length+' 档 · 口径待核</small></div>'+
   '<div class="of-import-sub">'+warnings(g.errors,'of-errors')+warnings(g.warnings,'of-concerns')+
   '<details><summary>费用、证据与缺项　'+(g.gaps.length+g.holds.length)+' 项待核</summary><p>'+esc(notes.join('　/　'))+'</p>'+
   warnings([...g.gaps,...g.holds].map(v=>v.text),'of-concerns')+'</details></div></div>';
}
export function openImporter({el,book,demo,saveFile,finish}){
 const start=pasteStart(book),room=limits.offers-start;
 let parsed=null,mapping=[],report=null,sample=false,cached='',alive=true;
 el.innerHTML='<div class="of-import-main">'+
  '<div class="of-between"><h3>从 Excel 粘贴报价</h3>'+key('back','返回比价')+'</div>'+
  '<p><b>'+esc(book.title||'当前组合')+'</b>　每组 '+(book.ids.length||1)+' 个实例，主需求 '+esc(book.qty||'未填')+' 组。按人民币、元/组录入，包装按组，运费按批。最多再加 '+room+' 个方案。</p>'+
  '<div class="of-paste-tools">'+key('copy','复制中文表头')+key('template','下载空白模板')+key('example','查看虚构示例')+
  '<a href="./offer-guide.html" target="_blank" rel="noopener">列名与口径说明 ↗</a></div>'+
  '<p>连同第一行表头复制。至少需要供应商、阶梯起量和单价。同一供应商有多档时请填相同方案编号，通用数据只需填一次。税率请写 13% 这类明确数值。</p>'+
  '<div data-import="copy" hidden><label>复制下面一行到表格首行<textarea readonly rows="2"></textarea></label></div>'+
  '<div data-import="sample" class="of-note" hidden>这是虚构示例。'+(demo?'仅可在虚构演示内追加。':'只供预览，不能追加到真实报价。')+'</div>'+
  '<textarea data-import="input" rows="4" spellcheck="false" aria-label="粘贴含表头的报价表" placeholder="在这里粘贴 Excel 或 WPS 复制的表格。数据留在本机，未确认前不写入比价。"></textarea>'+
  '<div data-import="preview"></div></div>'+
  '<div class="of-paste-bottom"><div><label><input type="checkbox" data-import="approved"> 已核对映射、人民币口径、计价单位和税率，允许追加</label>'+
  '<label data-import="dup-label" hidden><input type="checkbox" data-import="dup"> 已核实重名或重复编号，保留为独立方案</label><p data-import="msg" role="status"></p></div>'+
  '<div>'+key('cancel','取消')+key('apply','确认追加','class="primary" disabled')+'</div></div>';
 const get=k=>el.querySelector('[data-import="'+k+'"]');
 const btn=k=>el.querySelector('[data-paste="'+k+'"]');
 const input=get('input');
 const selected=()=>[...el.querySelectorAll('[data-group]:checked')].map(f=>Number(f.dataset.group));
 const allowSample=()=>!sample||demo;
 function message(t,error=false){get('msg').textContent=t;get('msg').classList.toggle('of-warning',error)}
 function sync(){
  const indices=selected(),dup=indices.some(i=>report?.items[i]?.duplicate);
  get('dup-label').hidden=!dup;
  if(!dup)get('dup').checked=false;
  btn('apply').textContent='确认追加 '+indices.length+' 份';
  const allowed=report&&!report.errors.length&&indices.length>0&&indices.length<=room&&
     get('approved').checked&&(!dup||get('dup').checked)&&allowSample();
  btn('apply').disabled=!allowed;
  const all=get('all');
  if(all){
   const n=el.querySelectorAll('[data-group]:not(:disabled)').length;
   all.checked=!!n&&n===indices.length;all.indeterminate=indices.length>0&&indices.length<n;
  }
  if(!allowSample())message('示例只供预览。点“返回我的表格”继续。');
  else if(!room)message('本组已达 12 个方案上限，请整理后再导入。',true);
  else if(indices.length>room)message('最多再加 '+room+' 个方案，请减少勾选。',true);
  else if(!indices.length)message('勾选可用方案，再确认追加。导入后仍需核对交付范围。');
  else if(dup&&!get('dup').checked)message('所选方案有重名或编号重复，请再次核对。',true);
  else message((start?'已有 '+start+' 个方案保持原值。':'首份将用于初始空白栏。')+'追加后请在报价页核对交付范围。');
 }
 function resetConfirmation(){
  get('approved').checked=false;get('dup').checked=false;
 }
 function preview(keepOpen=false){
  const box=get('preview');
  report=null;resetConfirmation();
  if(!input.value.trim()){box.innerHTML='';sync();return}
  try{
   if(!keepOpen){parsed=parsePaste(input.value);mapping=parsed.mapping.slice()}
   report=mapPaste(parsed,mapping,book);
   const allow=allowSample()&&room>0&&!report.errors.length;
   const count=report.items.filter(g=>!g.errors.length).length;
   box.innerHTML=mappingView(parsed,mapping)+warnings(report.errors,'of-errors')+warnings(report.warnings,'of-concerns')+
    '<div class="of-between of-preview-head"><label><input type="checkbox" data-import="all" '+(!allow||!count?'disabled':'')+'> 勾选全部可用方案</label><small>'+
    parsed.rows.length+' 行 · '+report.items.length+' 个方案 · '+(report.errors.length?0:count)+' 个可核对</small></div>'+
    report.items.map((g,i)=>itemView(g,i,allow)).join('');
   get('mapping').open=keepOpen||!!report.errors.length||!!report.ignored.length;
  }catch(e){report=null;box.innerHTML=warnings([e.message],'of-errors')}
  sync();
 }
 el.oninput=e=>{if(e.target===input)preview()};
 el.onchange=e=>{
  const target=e.target;
  if(target.dataset.map!==undefined){
   const idx=Number(target.dataset.map);
   mapping[idx]=target.value;preview(true);
   el.querySelector('[data-map="'+idx+'"]')?.focus({preventScroll:true});
   return;
  }
  if(target===get('all')){
   for(const control of el.querySelectorAll('[data-group]:not(:disabled)'))control.checked=target.checked;
   resetConfirmation();
  }else if(target.dataset.group!==undefined)resetConfirmation();
  sync();
 };
 el.onclick=async e=>{
  const clicked=e.target.closest('[data-paste]');
  if(!clicked)return;
  const action=clicked.dataset.paste;
  if(action==='cancel'||action==='back'){finish(null);return}
  if(action==='copy'){
   try{
    await navigator.clipboard.writeText(headingTSV());
    if(alive)message('中文表头已复制，可直接粘贴到表格第一行。');
   }catch{
    if(!alive)return;
    const wrap=get('copy'),area=wrap.querySelector('textarea');wrap.hidden=false;
    area.value=headingTSV();area.focus();area.select();message('请按 ⌘C 或 Ctrl+C 复制选中的表头。');
   }
  }else if(action==='template'){
   try{saveFile('内部报价导入表头.csv',headingCSV(),'text/csv;charset=utf-8',el);message('空白模板已生成。在表格中填好后，连表头一起复制回来。')}
   catch{message('未能下载。可以使用“复制中文表头”。',true)}
  }else if(action==='example'){
   if(!sample)cached=input.value;
   sample=!sample;
   input.value=sample?pastedExample():cached;
   input.readOnly=sample;get('sample').hidden=!sample;
   clicked.textContent=sample?'返回我的表格':'查看虚构示例';
   preview();
  }else if(action==='apply'&&allowSample()){
   try{
    const plan=planAppend(book,report,selected(),get('approved').checked,get('dup').checked);
    finish(plan);
   }catch(e){message(e.message,true)}
  }
 };
 input.focus();sync();
 return ()=>{alive=false;el.onclick=el.oninput=el.onchange=null;el.innerHTML=''};
}
