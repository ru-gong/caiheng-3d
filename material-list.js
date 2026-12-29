import {samePlace} from './model-quality.js';
import {qualify} from './volume-control.js';
import {materials} from './procurement-cost.js';

const blank=Object.freeze({material:'',density:null,process:'',note:'',volume:null,weight:null});
const keys=Object.keys(blank);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const tidy=v=>String(v).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
const validString=(s,n)=>typeof s==='string'&&s.length<=n&&tidy(s)===s;
const positive=(n,max=1e15)=>Number.isFinite(n)&&n>0&&n<=max;
const validEntry=v=>validString(v.material,60)&&validString(v.process,60)&&validString(v.note,200)&&
 (v.material?positive(v.density,100):v.density===null)&&
 (v.volume===null||positive(v.volume))&&(v.weight===null||positive(v.weight))&&
 !(v.volume&&v.weight);
const same=(a,b)=>keys.every(k=>a[k]===b[k]);
const exact=(o,names)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===names.length&&
 names.every(k=>Object.hasOwn(o,k));
const typeOf=p=>p.type||p.name;
const pathOf=p=>(p.path||[]).join(' / ');
const format=n=>!Number.isFinite(n)?'—':n>0&&n<.001?Number(n.toPrecision(3)).toString():n.toLocaleString('zh-CN',{maximumFractionDigits:3});
const weightLabel=g=>g>=1000?format(g/1000)+' kg':format(g)+' g';
const pageSize=60;

// Entries store only explicit inputs. Mesh values and totals are always recomputed.
export function savedEntries(entries){
 return {version:1,items:Array.from(entries,([id,v])=>({id,...v}))};
}
export function readEntries(input,parts){
 const output=new Map();
 if(input===undefined)return output;
 if(!exact(input,['version','items'])||input.version!==1||!Array.isArray(input.items)||input.items.length>parts.length)
  throw Error('材料清单格式或件数无效');
 const ids=new Set(parts.map(p=>p.id)), seen=new Set();
 for(const value of input.items){
  if(!exact(value,['id',...keys])||!Number.isSafeInteger(value.id)||value.id<0||!ids.has(value.id)||
     seen.has(value.id)||!validEntry(value)) throw Error('材料清单含异常编号、材料、密度或手填值');
  const {id,...entry}=value;
  seen.add(id);
  if(!same(blank,entry))output.set(id,entry);
 }
 return output;
}

// A measured mass replaces a calculated mass. Neither counts without an explicit material.
export function materialRow(part,entry=blank,geo) {
 const {material,density,volume,weight}=entry;
 const checked=qualify(geo,part.cad,1000);
 const validMesh=!checked.problem&&positive(checked.volume,Number.MAX_VALUE);
 const usedVolume=volume??(validMesh?checked.volume:null);
 const manual=!!(weight||volume);
 const issues=[];
 if(!material||!positive(density,100))issues.push('未赋材');
 if(geo&&checked.problem)issues.push(checked.problem);
 else if(!geo&&!manual)issues.push('待算体积');
 else if(geo&&!validMesh)issues.push('体积异常');
 if(geo?.degenerate)issues.push('退化面 '+geo.degenerate);
 if(manual&&!entry.note)issues.push('待补手填依据');
 let mass=null;
 if(material&&positive(density,100)&&(weight||usedVolume)){
  const n=weight??(usedVolume*density);
  if(positive(n,Number.MAX_VALUE))mass=n;else issues.push('重量异常');
 }
 const source=weight?'手填重量':volume?'手填体积':validMesh?checked.basis:'';
 return {part,entry,geo,abnormal:!!(geo&&checked.problem),verified:checked.evidence,usedVolume,mass,source,issues,manual};
}
export function materialTotals(rows){
 const groups=new Map();
 let total=0, counted=0, review=0, missing=0, abnormal=0, manual=0;
 for(const r of rows){
  const {material,density}=r.entry, key=JSON.stringify([material,density]);
  let g=groups.get(key);
  if(!g){g={key,material,density,parts:0,total:0,counted:0};groups.set(key,g)}
  g.parts++;
  if(r.mass!==null){total+=r.mass;counted++;g.total+=r.mass;g.counted++}
  if(r.issues.length)review++;
  if(!material)missing++;
  if(r.geo?.problem||r.geo?.degenerate||r.abnormal)abnormal++;
  if(r.manual)manual++;
 }
 return {total,counted,review,missing,abnormal,manual,
  groups:[...groups.values()].sort((a,b)=>b.total-a.total||b.parts-a.parts)};
}
function csvCell(value){
 if(value==null)return '';
 if(typeof value==='number')return Number.isFinite(value)?Number(value.toPrecision(12)).toString():'';
 let t=tidy(value);
 // A quoted CSV cell alone does not neutralize spreadsheet formulas.
 if(/^[=+@\-＝＋＠－]/.test(t))t="'"+t;
 return '"'+t.replace(/"/g,'""')+'"';
}
const csvLine=row=>row.map(csvCell).join(',');
export function materialCSV(rows,scope=''){
 const header=['实例 ID（从 0 起）','零件','同名组','装配路径','材料','密度 g/cm³','工艺','网格体积 cm³','手填体积 cm³','手填单重 g','计入重量 g','重量依据','计重状态','待核项','备注','实体积分 cm³','原图校验体积 cm³','逐对最大偏差 %','原图材料标记（未套用）'];
 if(scope)header.push('本次范围（另受筛选限制）');
 const lines=[csvLine(header)];
 for(const {part,entry,geo,mass,source,issues,verified:v} of rows)lines.push(csvLine([
  part.id,part.name,typeOf(part),pathOf(part),entry.material,entry.density,entry.process,part.cad?.origin==='display'?null:geo?.volume,entry.volume,entry.weight,mass,source,
  mass===null?'未计入':'已计入',issues.join('、'),entry.note,
  v?.integral?v.integral/1000:null,v?.recorded?v.recorded/1000:null,v?.worst!=null?v.worst*100:null,v?.material,...(scope?[scope]:[])
 ]));
 return '\ufeff'+lines.join('\r\n')+'\r\n';
}

// Typed-array views may be tiny slices of the same model-sized backing buffer.
// Never clone or transfer the GLB/STEP loader's original buffers.
export function packageGeometry(part,transfers,seen){
 const g=part.mesh.geometry;
 let copy=seen.get(g);
 if(!copy){
  const attr=g.attributes.position;
  let p;
  if(attr.isInterleavedBufferAttribute||attr.normalized||attr.isFloat16BufferAttribute||attr.itemSize!==3){
   p=new Float64Array(attr.count*3);
   for(let j=0;j<attr.count;j++){
    p[3*j]=attr.getX(j);p[3*j+1]=attr.getY(j);p[3*j+2]=attr.getZ(j);
   }
  }else p=attr.array.slice();
  const i=g.index?.array.slice()||null;
  transfers.push(p.buffer);
  if(i)transfers.push(i.buffer);
  copy={p,i};
  seen.set(g,copy);
 }
 // Translation cannot change volume. Keep the full linear transform including scale and reflection.
 const m=Array.from(part.matrix.elements);
 m[12]=m[13]=m[14]=0;
 return {...copy,m};
}
export function createVolumeQueue(){
 const slots=new WeakMap(), shared=new WeakMap();
 let worker=null, run=null;
 function slot(part){
  if(slots.has(part))return slots.get(part);
  const g=part.mesh.geometry;
  if(!shared.has(g))shared.set(g,new Map());
  const byMatrix=shared.get(g);
  const key=Array.from(part.matrix.elements).slice(0,12).join(',');
  if(!byMatrix.has(key))byMatrix.set(key,{part});
  const s=byMatrix.get(key);slots.set(part,s);return s;
 }
 function cancel(){
  run=null;worker?.terminate();worker=null;
 }
 function start(parts,progress){
  cancel();
  const queue=[], repeated=new Map();
  let done=0, pointer=0;
  for(const p of parts){
   const s=slot(p);
   if(s.result){done++;continue}
   if(!repeated.has(s))queue.push(s);
   repeated.set(s,(repeated.get(s)||0)+1);
  }
  const token={};
  run=token;
  function finish(error=''){
   if(run!==token)return;
   cancel();progress(done,parts.length,error);
  }
  if(!queue.length){finish();return}
  progress(done,parts.length,'');
  try{worker=new Worker(new URL('./material-list-worker.js',import.meta.url),{type:'module'})}
  catch{finish('本地计算线程未能启动，可重试或手填数据');return}
  worker.onerror=e=>{e.preventDefault?.();finish('计算中断，可重试或缩小范围')};
  worker.onmessageerror=()=>finish('未能读取体积，可重新计算');
  function send(){
   if(run!==token)return;
   if(pointer===queue.length){finish();return}
   const batch=[],items=[],transfers=[],seen=new Map();
   let faces=0,bytes=0;
   while(pointer<queue.length&&batch.length<80&&faces<50000&&bytes<4*1024*1024){
    const s=queue[pointer++];
    try{
     const input=packageGeometry(s.part,transfers,seen);
     faces+=(input.i?.length||input.p.length/3)/3;
     bytes+=input.p.byteLength+(input.i?.byteLength||0);
     items.push(input);batch.push(s);
    }catch{
     s.result={volume:null,problem:'网格读取失败',degenerate:0};
     done+=repeated.get(s);
    }
   }
   if(!batch.length){setTimeout(send,0);return}
   worker.onmessage=({data})=>{
    if(run!==token)return;
    if(!Array.isArray(data)||data.length!==batch.length){finish('体积返回不完整，可重试');return}
    for(let i=0;i<data.length;i++){
     batch[i].result=data[i];
     done+=repeated.get(batch[i]);
    }
    if(pointer<queue.length)progress(done,parts.length,'');
    send();
   };
   try{worker.postMessage(items,transfers)}
   catch{finish('体积计算无法继续，请缩小范围')}
  }
  send();
 }
 return {start,cancel,result:p=>slots.get(p)?.result};
}

const presets=Object.entries(materials).filter(([,v])=>v[1]).map(([key,[name,d]])=>
 '<option value="'+key+'">'+esc(name)+' · '+d+'</option>').join('');
function layout(){
 return `
 <div class="ml-head">
  <div><h2 id="ml-dialog-title">材料清单</h2><p>逐项独立计重。请确认材料、密度及是否重复，同位项不会自动扣除。<span data-ref="scopeInfo"></span></p></div>
  <button data-act="csv" class="ml-export" title="含内部路径、材料标记和备注">内部 CSV</button><button data-act="close" class="ml-close" aria-label="关闭材料清单">×</button>
 </div>
 <div class="ml-summary">
  <div><span>范围内已计重量</span><strong data-ref="mass">—</strong></div>
  <div><span>已计 / 范围件数</span><b data-ref="coverage"></b></div>
  <div><span>未赋材</span><b data-ref="missing"></b></div>
  <div><span>几何异常</span><b data-ref="bad"></b></div>
  <div><span>手填覆盖</span><b data-ref="manual"></b></div>
  <button data-act="groups" aria-expanded="false" data-ref="groupsButton">分材料汇总 ▾</button>
 </div>
 <div data-ref="groups" class="ml-groups" hidden></div>
 <div class="ml-work">
  <div class="ml-main">
   <div class="ml-filters">
    <div class="ml-tabs"><button data-ref="selected" data-act="selected">模型所选</button><button data-ref="all" data-act="all">全部</button></div>
    <input data-ref="search" type="search" placeholder="查名称、路径、材料或备注" aria-label="查名称、装配路径、材料、工艺、备注或异常" maxlength="100">
    <label><input type="checkbox" data-ref="review"> 只看待核 <span data-ref="issues"></span></label>
   </div>
   <div class="ml-info">
    <label><input type="checkbox" data-ref="bulk"> 勾选全部筛选 <span data-ref="matches"></span></label>
    <button data-act="unfilter" data-ref="unfilter" hidden></button>
    <button data-act="clear" data-ref="clear">取消勾选</button>
   </div>
   <div class="ml-scroll" data-ref="scroll">
    <table><thead><tr><th>零件 / 装配位置</th><th>材料 / 工艺</th><th>体积 cm³</th><th>已计 g</th><th>状态 / 待核</th><th>操作</th></tr></thead>
    <tbody data-ref="rows"></tbody></table>
   </div>
   <div class="ml-pagination">
    <span data-ref="range"></span><span class="ml-gap"></span>
    <button data-act="prev" data-ref="prev">上一页</button><span data-ref="pages"></span><button data-act="next" data-ref="next">下一页</button>
   </div>
  </div>
  <aside class="ml-editor">
   <div class="ml-edit-title"><h3 data-ref="editing"></h3><button data-act="undo" data-ref="undo" disabled>撤销上次</button></div>
   <p data-ref="instructions"></p>
   <form data-ref="form" autocomplete="off">
    <fieldset data-ref="fields">
     <label>材料预设<select data-ref="preset"><option value="">选择材料或手填</option>${presets}<option value="custom">自定义材料</option><option value="none">取消赋材</option></select></label>
     <div class="ml-two">
      <label>牌号 / 材料名称<input data-ref="material" type="text" maxlength="60" placeholder="手填名称"></label>
      <label>密度 g/cm³<input data-ref="density" type="number" step="any" min="0" max="100" placeholder="待填"></label>
     </div>
     <label>工艺<input type="text" data-ref="process" maxlength="60" list="ml-process-list" placeholder="可选填"></label>
     <datalist id="ml-process-list"><option>挤压型材</option><option>压铸</option><option>注塑</option><option>CNC 加工</option><option>钣金冲压</option><option>冲压</option><option>标准外购</option></datalist>
     <div class="ml-two" data-ref="source">
      <label>单件重量依据<select data-ref="override"><option value="">根据图纸核对</option><option value="volume">手填体积</option><option value="weight">手填重量</option></select></label>
      <label><span data-ref="unit">体积 cm³</span><input data-ref="value" type="number" step="any" min="0" max="1000000000000000" disabled placeholder="自动"></label>
     </div>
     <label>备注 / 手填数据来源<textarea data-ref="note" rows="2" maxlength="200" placeholder="材质单、称重记录或图纸版本"></textarea></label>
     <div data-ref="changes" class="ml-changes"></div>
     <div class="ml-actions"><button type="submit" class="primary" data-ref="apply" disabled>应用</button><button type="button" data-act="discard" data-ref="discard" disabled>放弃修改</button></div>
    </fieldset>
   </form>
   <p class="ml-limits">重量 g = 体积 cm³ × 密度 g/cm³。未赋材的实例不计重。网格异常时可单独手填体积或重量，备注记录依据。多件赋材保留各件手填值。</p>
  </aside>
 </div>
 <div class="ml-status">
  <div><progress data-ref="progress" aria-label="体积测算进度"></progress><span data-ref="status"></span><button data-ref="run" data-act="run">暂停</button></div>
  <span role="status" data-ref="feedback"></span>
 </div>`;
}

function makeSession(dialog,{parts,selection,entries,queue,choose,mark,close,scopeInfo}){
 const overlap=samePlace(parts);
 const ui=Object.fromEntries([...dialog.querySelectorAll('[data-ref]')].map(el=>[el.dataset.ref,el]));
 ui.scopeInfo.textContent=scopeInfo||'';
 const byId=new Map(parts.map(p=>[p.id,p]));
 const selectedIds=new Set(selection.map(p=>p.id));
 const ordered=selection.concat(parts.filter(p=>!selectedIds.has(p.id)));
 const searchIndex=new Map(), checked=new Set(selectedIds), changes=new Set();
 const scopeTotal=()=>scope==='selected'?selection:ordered;
 let scope=selection.length?'selected':'all', page=0, group='', visible=[], rows=[], members=new Map();
 let running=false,stopped=false,undo=null,alive=true,refreshTime=0;
 const record=p=>entries.get(p.id)||blank;
 const feedback=(s,bad=false)=>{
  ui.feedback.textContent=s;
  ui.feedback.classList.toggle('ml-warn',bad);
 };
 function blocked(){
  if(!changes.size)return false;
  feedback('编辑尚未应用，请先应用或放弃修改。',true);
  return true;
 }
 function fillEditor(){
  changes.clear();
  const n=checked.size,p=n===1?byId.get(checked.values().next().value):null;
  const e=p?record(p):blank;
  ui.editing.textContent=n>1?'批量编辑 '+n+' 件':n===1?'编辑单件':'批量赋材';
  ui.instructions.textContent=p?p.name+(e.volume||e.weight?' · 已手填':''):n?
   '只更新改过的字段，原有手填值保留。':'勾选零件，或点“同名”勾选筛选内的同名件。';
  ui.fields.disabled=!n;
  ui.preset.value='';
  ui.preset.options[0].textContent=n>1?'保留各件原材料':'选择材料或手填';
  ui.material.value=e.material;
  ui.density.value=e.density??'';
  ui.process.value=e.process;
  ui.process.placeholder=n>1?'保留各件原工艺':'可选填';
  ui.note.value=e.note;
  ui.note.placeholder=n>1?'保留各件原备注':'材质单、称重记录或图纸版本';
  ui.source.hidden=!p;
  ui.override.value=e.volume?'volume':e.weight?'weight':'';
  ui.value.value=e.volume??e.weight??'';
  ui.value.disabled=!ui.override.value;
  ui.unit.textContent=e.weight?'单重 g':'体积 cm³';
  ui.apply.textContent='应用到 '+n+' 件';
  ui.undo.disabled=!undo;
  pending();
 }
 function pending(){
  ui.discard.disabled=ui.apply.disabled=!changes.size||!checked.size;
  ui.search.disabled=ui.review.disabled=changes.size>0;
  const fields=[];
  if(changes.has('material'))fields.push(ui.preset.value==='none'?'取消赋材':'材料与密度');
  if(changes.has('process'))fields.push(ui.process.value.trim()?'工艺':'清空工艺');
  if(changes.has('note'))fields.push(ui.note.value.trim()?'备注':'清空备注');
  if(changes.has('override'))fields.push(ui.override.value?'手填值':'恢复网格估算');
  ui.changes.textContent=fields.length?'将更新　'+fields.join('、'):'';
 }
 function replace(id,entry){
  if(same(entry,blank))entries.delete(id);
  else entries.set(id,entry);
 }
 function apply(){
  if(!checked.size||!changes.size)return;
  const patch={};
  if(changes.has('material')){
   const clear=ui.preset.value==='none';
   patch.material=clear?'':tidy(ui.material.value);
   patch.density=clear?null:ui.density.valueAsNumber;
   if(!clear&&(!patch.material||!positive(patch.density,100))){
    feedback('请填写材料名称及大于 0 且不超过 100 的密度，或选择“取消赋材”。',true);
    (patch.material?ui.density:ui.material).focus();return;
   }
  }
  if(changes.has('process'))patch.process=tidy(ui.process.value);
  if(changes.has('note'))patch.note=tidy(ui.note.value);
  if(changes.has('override')&&checked.size===1){
   const mode=ui.override.value;
   if(mode&&!positive(ui.value.valueAsNumber)){feedback('手填值必须大于 0，请确认单位。',true);ui.value.focus();return}
   patch.volume=mode==='volume'?ui.value.valueAsNumber:null;
   patch.weight=mode==='weight'?ui.value.valueAsNumber:null;
  }
  const prev=new Map();
  for(const id of checked){
   const orig=entries.get(id)||blank;
   if(!same(orig,{...orig,...patch}))prev.set(id,orig);
  }
  if(prev.size){
   for(const [id,orig] of prev)replace(id,{...orig,...patch});
   undo=prev;mark();
  }
  feedback(prev.size?'已更新 '+prev.size+' 件，可撤销上次编辑。':'与原数据一致。');
  fillEditor();render();
 }
 function summary(t){
  ui.mass.textContent=t.counted?weightLabel(t.total):'—';
  ui.coverage.textContent=t.counted+' / '+rows.length;
  ui.missing.textContent=t.missing;
  ui.bad.textContent=t.abnormal;
  ui.manual.textContent=t.manual;
  ui.issues.textContent=t.review;
  ui.groupsButton.textContent='分材料汇总 '+t.groups.length+(ui.groups.hidden?' ▾':' ▴');
  if(group&&!t.groups.some(g=>g.key===group))group='';
  ui.unfilter.hidden=!group;
  const chosen=t.groups.find(g=>g.key===group);
  ui.unfilter.textContent=(chosen?.material?chosen.material+' · '+chosen.density:'未赋材')+' ×';
  ui.unfilter.title=ui.unfilter.textContent;
  if(!ui.groups.hidden){
   ui.groups.innerHTML=t.groups.map(g=>'<button data-act="filter" data-key="'+esc(g.key)+'" aria-pressed="'+(group===g.key)+'"><b>'+esc(g.material||'未赋材')+
    (g.density?' · '+g.density+' g/cm³':'')+'</b><span>已计 '+g.counted+' / '+g.parts+' 件　'+(g.counted?weightLabel(g.total):'—')+'</span></button>').join('');
  }
 }
 function render(){
  refreshTime=performance.now();
  rows=scopeTotal().map(p=>{
    const r=materialRow(p,record(p),queue.result(p));
    if(overlap.has(p))r.issues.push('疑似同位 '+overlap.get(p).length+' 项');
    return r;
  });
  summary(materialTotals(rows));
  const query=tidy(ui.search.value).toLowerCase();
  visible=rows.filter(r=>{
   if(ui.review.checked&&!r.issues.length)return false;
   if(group&&group!==JSON.stringify([r.entry.material,r.entry.density]))return false;
   if(!query)return true;
   const p=r.part;
   if(!searchIndex.has(p))searchIndex.set(p,[p.name,typeOf(p),pathOf(p),'#'+p.id].join(' ').toLowerCase());
   return searchIndex.get(p).includes(query)||[r.entry.material,r.entry.process,r.entry.note,...r.issues].join(' ').toLowerCase().includes(query);
  });
  members=new Map();
  for(const {part:p} of visible){
   const key=typeOf(p);
   if(!members.has(key))members.set(key,[]);
   members.get(key).push(p.id);
  }
  drawRows();
 }
 function drawRows(){
  const m=visible.length,nPages=Math.ceil(m/pageSize)||1;
  page=Math.min(page,nPages-1);
  const start=page*pageSize,end=Math.min(m,start+pageSize);
  const n=visible.reduce((s,r)=>s+Number(checked.has(r.part.id)),0);
  ui.bulk.checked=!!m&&n===m;ui.bulk.indeterminate=n>0&&n<m;
  ui.bulk.disabled=!m;
  ui.matches.textContent=m+' 件';
  ui.clear.textContent='取消勾选 '+checked.size+(checked.size>n?'（含筛选外 '+(checked.size-n)+'）':'');
  ui.clear.disabled=!checked.size;
  ui.prev.disabled=!page;ui.next.disabled=page===nPages-1;
  ui.pages.textContent=(page+1)+' / '+nPages;
  let subtotal='';
  if(m&&m<rows.length){
   const counted=visible.filter(r=>r.mass!==null);
   subtotal=' · 已计 '+counted.length+' 件'+(counted.length?' / '+weightLabel(counted.reduce((a,r)=>a+r.mass,0)):'');
  }
  ui.range.textContent=m?'第 '+(start+1)+'–'+end+' 件 · CSV 含 '+m+' 件'+subtotal:'无匹配零件';
  if(!m){ui.rows.innerHTML='<tr><td colspan="6" class="ml-empty">当前条件下没有零件，请尝试更换范围或筛选条件。</td></tr>';return}
  const active=dialog.ownerDocument.activeElement;
  const focusId=ui.rows.contains(active)?active.dataset.id:null;
  const focusAction=active?.dataset?.act;
  ui.rows.innerHTML=visible.slice(start,end).map(r=>{
   const p=r.part,id=p.id,sameCount=members.get(typeOf(p)).length;
   const selected=checked.has(id), path=pathOf(p);
   const name=esc(p.name), mat=esc(r.entry.material||'未赋材'), process=esc(r.entry.process);
   const note=esc(r.entry.note),status=esc(r.issues.join('、'));
   const sub=[r.entry.density?r.entry.density+' g/cm³':'',process].filter(Boolean).join(' · ');
   return '<tr data-row="'+id+'"'+(selected?' class="ml-selected"':'')+'>'+
    '<td><label><input type="checkbox" data-id="'+id+'" '+(selected?'checked':'')+'><span><b title="'+name+'">'+name+'</b><small title="'+esc(path)+'">#'+id+(path?' · '+esc(path):'')+'</small></span></label></td>'+
    '<td><span title="'+mat+'">'+mat+'</span><small title="'+sub+'">'+sub+'</small>'+(note?'<small title="'+note+'">注　'+note+'</small>':'')+'</td>'+
    '<td title="'+(r.entry.volume?'手填体积':r.source||'体积待核')+'">'+format(r.usedVolume)+'</td>'+
    '<td><b>'+format(r.mass)+'</b></td>'+
    '<td>'+(status?'<span class="ml-warn" title="'+status+'">'+status+'</span>':'')+
    (r.source?'<small class="'+(r.manual?'ml-manual':'')+'">'+r.source+'</small>':'')+'</td>'+
    '<td><button data-act="locate" data-id="'+id+'" title="关闭清单并在模型中选中">定位</button>'+
    (sameCount>1?'<button data-act="same" data-id="'+id+'" title="只勾选本次筛选内的同名件">同名 '+sameCount+'</button>':'')+'</td></tr>';
  }).join('');
  if(focusId)ui.rows.querySelector((focusAction?'button[data-act="'+focusAction+'"]':'input')+'[data-id="'+focusId+'"]')?.focus({preventScroll:true});
 }
 function start(){
  stopped=false;
  const chosen=scopeTotal();
  ui.selected.disabled=!selection.length;
  ui.selected.textContent='模型所选 '+selection.length;
  ui.all.textContent='全部 '+parts.length;
  ui.selected.setAttribute('aria-pressed',String(scope==='selected'));
  ui.all.setAttribute('aria-pressed',String(scope==='all'));
  render();
  queue.start(chosen,(done,size,error)=>{
   if(!alive)return;
   running=done<size&&!error;
   stopped=!!error;
   ui.progress.max=size||1;ui.progress.value=done;
   ui.status.textContent=(running?'计算体积 ':stopped?'已暂停 ':'已处理 ')+done+' / '+size;
   ui.run.textContent=running?'暂停':'继续';
   ui.run.hidden=!(running||stopped);
   if(error)feedback(error,true);
   if(!running||performance.now()-refreshTime>=220)render();
  });
 }
 function changeSelection(ids){
  checked.clear();
  for(const id of ids)checked.add(id);
  fillEditor();drawRows();
 }
 function csv(){
  if(!visible.length){feedback('当前筛选没有可导出的零件。',true);return}
  const url=URL.createObjectURL(new Blob([materialCSV(visible,scopeInfo)],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');
  a.download='内部材料清单_'+(scope==='selected'?'所选':scopeInfo?'已载入范围':'筛选范围')+'_'+visible.length+'件.csv';
  a.href=url;dialog.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);
  const t=materialTotals(visible);
  feedback('已生成 '+visible.length+' 件 CSV，'+t.counted+' 件计重，'+t.review+' 件待核。',!!t.review);
 }
 function filter(){
  page=0;ui.scroll.scrollTop=0;
  if(!changes.size){checked.clear();fillEditor()}
  render();
 }
 dialog.addEventListener('keydown',e=>e.stopPropagation());
 dialog.addEventListener('cancel',e=>{e.preventDefault();if(!blocked())close()});
 ui.form.addEventListener('submit',e=>{e.preventDefault();apply()});
 ui.form.addEventListener('input',e=>{
  const key=e.target.dataset.ref;
  if(key==='preset'){
   const option=ui.preset.value;
   if(option===''){
    const original=checked.size===1?record(byId.get(checked.values().next().value)):blank;
    ui.material.value=original.material;ui.density.value=original.density??'';
    changes.delete('material');pending();return;
   }
   const [name,density]=materials[option]||['',null];
   ui.material.value=option==='custom'?'':name;ui.density.value=density??'';
   changes.add('material');
   if(option==='custom')ui.material.focus();
  }else if(key==='density'||key==='material'){
   ui.preset.value='custom';changes.add('material');
  }else if(key==='override'||key==='value'){
   if(key==='override'){
    ui.value.disabled=!ui.override.value;
    ui.unit.textContent=ui.override.value==='weight'?'单重 g':'体积 cm³';
    ui.value.value='';
   }
   changes.add('override');
  }else if(key==='note'||key==='process')changes.add(key);
  pending();
 });
 ui.search.addEventListener('input',filter);
 ui.review.addEventListener('change',filter);
 ui.bulk.addEventListener('change',()=>{
  if(blocked()){drawRows();return}
  changeSelection(ui.bulk.checked?visible.map(r=>r.part.id):[]);
 });
 ui.rows.addEventListener('change',e=>{
  if(e.target.type!=='checkbox')return;
  if(blocked()){e.target.checked=!e.target.checked;return}
  const id=Number(e.target.dataset.id);
  if(e.target.checked)checked.add(id);else checked.delete(id);
  fillEditor();drawRows();
 });
 dialog.addEventListener('click',e=>{
  const btn=e.target.closest('button[data-act]');
  if(!btn){
   const row=e.target.closest('tr[data-row]');
   if(row&&!e.target.closest('input,label,button')&&!blocked())changeSelection([Number(row.dataset.row)]);
   return;
  }
  const {act,id,key}=btn.dataset;
  if(act==='discard'){fillEditor();feedback('已放弃尚未应用的修改。');return}
  if(act==='groups'){
   ui.groups.hidden=!ui.groups.hidden;
   ui.groupsButton.setAttribute('aria-expanded',String(!ui.groups.hidden));
   summary(materialTotals(rows));return;
  }
  if(act==='run'){
   if(running){
    queue.cancel();running=false;stopped=true;
    ui.status.textContent='已暂停 '+ui.progress.value+' / '+ui.progress.max;
    ui.run.textContent='继续';render();
   }else start();
   return;
  }
  if(blocked())return;
  feedback('');
  if(act==='close')close();
  else if(act==='csv')csv();
  else if(act==='undo'&&undo){
   for(const [i,entry] of undo)replace(i,entry);
   feedback('已撤销 '+undo.size+' 件修改。');undo=null;mark();fillEditor();render();
  }else if(act==='clear')changeSelection([]);
  else if(act==='selected'||act==='all'){
   if(scope===act)return;
   scope=act;page=0;group='';ui.scroll.scrollTop=0;
   ui.search.value='';ui.review.checked=false;
   checked.clear();if(scope==='selected')for(const i of selectedIds)checked.add(i);
   dialog.addEventListener('cad-ready',()=>{if(alive)render()});
 fillEditor();start();
  }else if(act==='prev'||act==='next'){
   page+=act==='prev'?-1:1;ui.scroll.scrollTop=0;drawRows();
  }else if(act==='locate'){
   const p=byId.get(Number(id));
   close();choose([p],'only',true);
  }else if(act==='same'){
   const p=byId.get(Number(id));
   changeSelection(members.get(typeOf(p)));
   feedback('已勾选筛选内同名件，请核对材料和规格。');
  }else if(act==='filter'||act==='unfilter'){
   group=act==='unfilter'||group===key?'':key;filter();
  }
 });
 dialog.addEventListener('cad-ready',()=>{if(alive)render()});
 fillEditor();start();
 return ()=>{alive=false;queue.cancel()};
}

export function createMaterialList({getParts,getSelected,choose,notify=()=>{},mark=()=>{},getScope=()=>'',sharedQueue}){
 let entries=new Map(), queue=sharedQueue||createVolumeQueue(), dialog=null, stop=null;
 function close(){
  if(!dialog)return;
  const el=dialog;
  dialog=null;
  stop?.();stop=null;
  if(el.open)el.close();
  el.remove();
 }
 function open(){
  if(dialog?.open)return;
  close();
  const parts=Array.from(getParts()||[]);
  if(!parts.length){notify('请先打开一份图纸');return}
  const byId=new Map(parts.map(p=>[p.id,p]));
  const ids=new Set(Array.from(getSelected()||[],p=>p.id));
  const selection=Array.from(ids,id=>byId.get(id)).filter(Boolean);
  const el=document.createElement('dialog');
  dialog=el;
  el.className='ml-dialog';el.setAttribute('aria-labelledby','ml-dialog-title');
  el.innerHTML=layout();
  el.addEventListener('close',()=>{if(dialog===el)close()},{once:true});
  document.body.append(el);
  el.showModal();
  stop=makeSession(el,{parts,selection,entries,queue,choose,mark,close,scopeInfo:getScope()});
 }
 function reset(){
  close();entries=new Map();queue=sharedQueue||createVolumeQueue();
 }
 function restoreState(input){
  const saved=readEntries(input,getParts()||[]);
  close();entries=saved;
 }
 return {open,reset,refreshNative(){dialog?.dispatchEvent(new Event('cad-ready'))},saveState:()=>savedEntries(entries),restoreState};
}
