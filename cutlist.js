import {arrange,cutLimits,minimumUnits,scaled,millimetres,metres} from './cutlist-engine.js';
import {cleanLabel,sourceSeed,newPlan,newRow,demoPlan,readPlans,writePlans,references,readCuts,cutCsv} from './cutlist-data.js';
import {esc,fmt,money,button,pages,summary,resultBody,caveats,errorsBlock} from './cutlist-view.js';

const $=(root,query)=>root.querySelector(query);
const all=(root,query)=>Array.from(root.querySelectorAll(query));
const sourceHint='带入的长度向上取到 0.001 mm。请核对轴向与加工公差。从圆棒或型材试算带入时，两端余量已计在行内加长。米重、料价和锯缝须按原坯规格复核。';
const useHint='按一种材料、状态、截面与表面要求试排。每行按本批总件数填，不自动乘装配数量。';
const tabs=[['graphics','试排图'],['demands','按长度'],['balance','用料平衡']];
function input(p,k,label,placeholder='',limit=32,numeric=true,cls=''){
 return '<label class="cl-field '+cls+'"><span>'+esc(label)+'</span><input type="text" maxlength="'+limit+'" data-cl-field="'+k+
 '" data-invalid-key="'+k+'" '+(numeric?'inputmode="decimal" ':'')+'value="'+esc(p[k])+'" placeholder="'+esc(placeholder)+'"></label>';
}
function rowHtml(row,i){
 function cell(field,title,example='',n=32){
  return '<input type="text" data-cl-row="'+i+'" data-cl-field="'+field+'" data-invalid-key="'+field+'-'+i+'" maxlength="'+n+'" '+
  (field==='name'?'':'inputmode="'+(field==='qty'?'numeric':'decimal')+'" ')+'aria-label="第 '+(i+1)+' 行'+title+'" value="'+esc(row[field])+'" placeholder="'+esc(example)+'">';
 }
 return '<div class="cl-entry"><span class="cl-id '+(row.key?'cl-linked':'')+'" title="'+(row.key?'关联实例 '+esc(row.key):'手填长度')+'">'+(i+1)+'</span>'+
  cell('name','名称','可留空',100)+cell('length','净长 mm','mm')+cell('qty','件数','件数')+cell('extra','单件总加长 mm','统一')+
  button('remove','×','cl-remove','data-i="'+i+'" title="删除第 '+(i+1)+' 行" aria-label="删除第 '+(i+1)+' 行"')+'</div>';
}
function form(p){
 return '<section><div class="cl-flex"><h3>方案与原料</h3><span>长度单位 mm</span></div>'+
 '<div class="cl-grid cl-double">'+input(p,'title','方案名称','区分底稿中的方案',100,false)+input(p,'profile','材料与截面','牌号 / 状态 / 截面代号',200,false)+'</div>'+
 '<div class="cl-grid">'+input(p,'stock','整支定尺','必填')+input(p,'kerf','单刀锯缝','必填')+input(p,'reuse','复用门槛 ≥','留空待判')+
 input(p,'front','头端总切除')+input(p,'back','尾端总切除')+input(p,'extra','每件统一加长')+'</div>'+
 '<p>端切总长含该端一刀锯缝，无端切填 0。统一加长为每件两端合计。</p>'+
 '<label class="cl-check"><input data-cl-field="flush" type="checkbox" '+(p.flush?'checked':'')+'>允许末件恰好用尽可用长时直接用齐端，少切一刀</label></section>'+
 '<section><div class="cl-flex"><h3>本批下料</h3>'+button('append','＋ 添加长度','cl-text')+button('paste','粘贴表格','cl-text')+'</div>'+
 '<div class="cl-entry cl-columns"><span>#</span><span>名称</span><span>净长</span><span>件数</span><span>加长</span><span></span></div>'+
 '<div data-cl="entries">'+p.rows.map(rowHtml).join('')+'</div><div data-cl="extraRows" hidden></div>'+
 '<p>行内加长留空沿用统一值，填 0 表示该行不加长。绿色行号代表关联图件。</p>'+
 '<label class="cl-check"><input data-cl-field="confirmed" type="checkbox" '+(p.confirmed?'checked':'')+'>已核实各行同材、同状态、同截面及表面要求</label></section>'+
 '<section><div class="cl-flex"><h3>采购条件</h3><span>单价与米重可后补</span></div>'+
 '<div class="cl-grid">'+input(p,'moq','起订量 MOQ')+
 '<label class="cl-field"><span>起订单位</span><select data-cl-field="unit" data-invalid-key="unit">'+Object.entries(minimumUnits).map(([value,name])=>'<option value="'+value+'" '+(p.unit===value?'selected':'')+'>'+name+'</option>').join('')+'</select></label>'+
 input(p,'multiple','整包倍数 · 支')+'</div><div class="cl-grid cl-double">'+input(p,'kgm','原坯米重 · kg/m','待核')+input(p,'price','未税原料价 · 元/kg','待核')+'</div>'+
 '<p>无起订限制填 0，整包无限制填 1。重量起订需核实原坯米重。</p>'+
 input(p,'note','口径与依据','如供应商版本、料价日期、余料归属',500,false,'cl-note')+'</section>';
}
function altView(p,raw){
 const values=raw.trim().split(/[\s;；、]+/).filter(Boolean);
 if(!values.length||values.length>6)throw Error('请输入 1 至 6 种定尺，用空格隔开，单位 mm。');
 const lengths=[...new Set(values.map(s=>scaled(s)))];
 if(lengths.some(x=>!(x>0)))throw Error('定尺需为正数，最多 3 位小数，用空格隔开。');
 let rows='';
 for(const n of [scaled(p.stock),...lengths.filter(n=>n!==scaled(p.stock))]){
  const stock=millimetres(n),r=arrange({...p,stock});
  rows+='<tr><td>'+stock+'</td>';
  if(!r.valid)rows+='<td colspan="4" class="cl-bad">'+esc(r.errors[0].text)+'</td>';
  else rows+='<td>'+fmt(r.bars)+' / '+fmt(r.purchased)+'</td><td>'+(r.ledger.unknown?'待判':fmt(metres(r.ledger.reuse)))+'</td><td>'+money(r,r.gross)+'</td><td>'+
  (n===scaled(p.stock)?'当前':button('use-alt','代入','cl-text','data-stock="'+stock+'"'))+'</td>';
  rows+='</tr>';
 }
 return '<p>仅变更整支长度，沿用本方案的米重、单价、起订和锯切条件。代入前需向供应商核实规格和价格。</p>'+
 '<div class="cl-scroll"><table><thead><tr><th>定尺 mm</th><th>开 / 购支数</th><th>可复用 m</th><th>整支采购额</th><th></th></tr></thead><tbody>'+rows+'</tbody></table></div>';
}
function saveCsv(sheet,result,demo){
 const blob=new Blob([cutCsv(sheet,result,demo)],{type:'text/csv;charset=utf-8'});
 const url=URL.createObjectURL(blob);
 const anchor=document.createElement('a');anchor.href=url;
 anchor.download=(demo?'虚构演练-':'')+'内部定尺排料.csv';
 document.body.appendChild(anchor);
 try{anchor.click()}finally{anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)}
}

export function createCutList({notify=()=>{},mark=()=>{}}={}){
 let plans=new Map(),active='',dispose=null;
 function close(){if(dispose)dispose()}
 function reset(){close();plans=new Map();active=''}
 function serialize(){return writePlans(plans,active)}
 function restore(data,parts){
  const next=readPlans(data,parts);
  close();plans=next.plans;active=next.active;
  return true;
 }
 function open(options={}){
  const seed=sourceSeed(options);
  close();
  let sheet=plans.get(seed.key)||(!seed.key&&plans.get(active))||newPlan(seed);
  let demo=false,tab='graphics',page=1,lastSheet=null,frame=null,result=null,pending=null;
  const dialog=document.createElement('dialog');
  dialog.className='cl-dialog';dialog.setAttribute('aria-label','定尺排料采购试算');
  dialog.innerHTML='<div class="cl-layout"><div class="cl-head"><h2>定尺排料</h2><span>内部试算</span>'+
   '<div class="cl-spacer"></div>'+button('demo','虚构示例','cl-border')+
   '<a href="./cutlist-guide.html" target="_blank" rel="noreferrer noopener">口径说明</a>'+
   button('csv','导出 CSV','cl-primary','disabled')+button('close','×','cl-close','aria-label="关闭" title="关闭"')+'</div>'+
   '<div class="cl-plans"><label>方案 <select data-cl="plans" aria-label="切换排料方案"></select></label>'+
   '<span data-cl="status"></span><div class="cl-spacer"></div>'+button('source','追加当前选件','cl-border')+button('delete','删除方案','cl-text')+'</div>'+
   '<div data-cl="prompt" class="cl-prompt" hidden></div><div class="cl-mobile">'+button('input','填写条件')+button('output','查看结果')+'</div>'+
   '<div class="cl-main"><div class="cl-form"></div><div class="cl-results">'+
   '<div data-cl="summary" aria-live="polite"></div><div data-cl="rest" hidden>'+
   '<div class="cl-tabs">'+tabs.map(([value,title])=>button('tab',title,'','data-tab="'+value+'"')).join('')+'</div>'+
   '<div class="cl-display" data-cl="body"></div>'+
   '<details class="cl-alt"><summary>换一种整支定尺，试算采购差异</summary>'+
   '<div class="cl-flex"><input type="text" maxlength="150" data-cl="alt" placeholder="例如 5000 5500 6500，用空格分隔" aria-label="其它整支定尺 mm">'+button('compare','试算','cl-border')+'</div><div data-cl="alternate"></div></details>'+
   '<div data-cl="warnings"></div><div data-cl="math"></div></div></div></div>'+
   '<div class="cl-foot"><span data-cl="foot"></span>'+button('switch','查看结果','cl-primary cl-mobile-only')+'</div></div>';
  const get=k=>$(dialog,'[data-cl="'+k+'"]'),action=k=>$(dialog,'[data-cl-action="'+k+'"]');
  const pane=$(dialog,'.cl-form'),output=$(dialog,'.cl-results'),prompt=get('prompt');
  function field(k){return $(dialog,'[data-cl-field="'+k+'"]')}
  function settle(){
   clearTimeout(frame);frame=null;
   if(dispose===settle)dispose=null;
   if(dialog.open)dialog.close();
   dialog.remove();
  }
  dispose=settle;
  dialog.addEventListener('close',settle,{once:true});
  dialog.addEventListener('cancel',e=>{e.preventDefault();settle()});
  dialog.addEventListener('keydown',e=>{e.stopPropagation();if(e.key==='Enter'&&e.target===get('alt'))action('compare').click()});
  dialog.addEventListener('keyup',e=>e.stopPropagation());
  function mobile(which){
   dialog.dataset.pane=which;
   action('input').setAttribute('aria-pressed',which==='input');
   action('output').setAttribute('aria-pressed',which==='output');
   action('switch').textContent=which==='input'?'查看结果':'修改条件';
  }
  function unprompt(){pending=null;prompt.hidden=true;prompt.replaceChildren()}
  function ask(text,title,fn){
   pending=fn;prompt.hidden=false;
   prompt.innerHTML='<span>'+esc(text)+'</span>'+button('cancel','取消','cl-border')+button('ok',title,'cl-primary');
   action('ok').focus();
  }
  function hint(text){
   ask(text,'知道了',()=>{});
   action('cancel').hidden=true;
  }
  function room(candidate){
   if(demo)return true;
   if(!plans.has(candidate.key)&&plans.size>=cutLimits.plans){
    hint('已达 '+cutLimits.plans+' 个方案。请先保留底稿备份，移除不需要的方案后再试。');return false;
   }
   let n=references(candidate);
   for(const p of plans.values())if(p.key!==candidate.key)n+=references(p);
   if(n>cutLimits.refs){hint('方案引用的图件过多，请拆分选件或删除不用的方案。');return false}
   return true;
  }
  function listed(){
   const list=new Map(plans);
   if(!demo&&!list.has(sheet.key))list.set(sheet.key,sheet);
   if(!list.has(seed.key))list.set(seed.key,newPlan(seed));
   if(!list.has(''))list.set('',newPlan());
   return list;
  }
  function heading(){
   dialog.classList.toggle('cl-demo',demo);
   action('demo').textContent=demo?'返回我的方案':'虚构示例';
   get('plans').disabled=demo;
   get('plans').innerHTML=demo?'<option>虚构演练 · 不写入底稿</option>':[...listed().values()].map((p,i)=>
    '<option value="'+esc(p.key)+'" '+(sheet.key===p.key?'selected':'')+'>'+(i+1)+' · '+esc(p.title||'未命名')+
    (p.key&&p.key===seed.key?'（当前选件）':!p.key?'（手填）':'')+'</option>').join('');
   const exists=plans.has(sheet.key);
   get('status').textContent=demo?'演练数据独立，关闭即清空':exists?'将随评审底稿保存':'编辑后随评审底稿保存';
   action('delete').hidden=demo||!exists;
   action('source').hidden=demo||!seed.key;
   const match=sheet.rows.find(row=>row.key===seed.key);
   const changed=!!(!demo&&seed.key&&match&&(
    (seed.length&&seed.length!==match.length)||(seed.extra!=null&&seed.extra!==match.extra)||
    (sheet.key===seed.key&&['kgm','price'].some(k=>seed[k]&&seed[k]!==sheet[k]))));
   if(changed)get('status').textContent='侧栏与排料值有差异，保留原方案。请核对带入值。';
   get('status').classList.toggle('cl-changed',changed);
   action('source').textContent=match?'核对带入值':'追加当前选件';
   get('foot').textContent=demo?'虚构示例，可修改演练。导出文件含演练标记。':'不叠加侧栏切损、利用率或良率。试排结果须核实夹持、公差和工艺。';
  }
  function touch(recheck=false){
   if(recheck&&sheet.confirmed){
    sheet.confirmed=false;
    if(field('confirmed'))field('confirmed').checked=false;
   }
   if(!demo){
    plans.set(sheet.key,sheet);active=sheet.key;
    mark();
   }
  }
  function focusAt(key){
   mobile('input');
   const target=key==='rows'?action('append'):$(dialog,'[data-invalid-key="'+key+'"]');
   if(target){target.focus();target.select?.();target.scrollIntoView?.({block:'nearest'})}
  }
  function drawBody(){
   page=Math.max(1,Math.min(page,pages(result)));
   for(const b of all(dialog,'[data-tab]'))b.setAttribute('aria-pressed',b.dataset.tab===tab);
   get('body').innerHTML=resultBody(result,tab,page);
  }
  function calculate(){
   clearTimeout(frame);frame=null;
   try{result=arrange(sheet)}
   catch{result={valid:false,errors:[{text:'计算未通过长度校验，请核对下料和锯切条件。',field:'stock'}]}}
   const keys=new Set(result.errors.map(e=>e.field));
   for(const node of all(pane,'[data-invalid-key]'))node.setAttribute('aria-invalid',keys.has(node.dataset.invalidKey));
   const valid=result.valid&&result.balanced;
   action('csv').disabled=!valid;get('rest').hidden=!valid;
   if(!valid){
    get('summary').innerHTML=errorsBlock(result.errors);
    return;
   }
   get('summary').innerHTML=summary(result);
   drawBody();
   const math=get('math'),wasOpen=$(math,'details')?.open;
   math.innerHTML=caveats(sheet,result);
   if(wasOpen)$(math,'details').open=true;
   get('warnings').innerHTML=result.warnings.length?'<div class="cl-warn">'+result.warnings.map(text=>'<p>'+esc(text)+'</p>').join('')+'</div>':'';
  }
  function update(){
   unprompt();
   clearTimeout(frame);frame=setTimeout(calculate,80);
   action('csv').disabled=true;
   get('alternate').replaceChildren();
   page=1;
  }
  function paint(resetScroll=false){
   unprompt();heading();
   pane.innerHTML='<div class="cl-context"><span>'+esc(useHint)+'</span>'+
    (sheet.rows.some(r=>r.key)?'<p>'+esc(sourceHint)+'</p>':'')+'</div>'+form(sheet);
   if(resetScroll){
    pane.scrollTop=0;output.scrollTop=0;tab='graphics';page=1;mobile('input');
    get('alt').value='';$(dialog,'.cl-alt').open=false;
   }
   get('alternate').replaceChildren();
   calculate();
  }
  function edit(e){
   const target=e.target,k=target.dataset.clField;
   if(!k)return;
   const row=target.dataset.clRow;
   const model=row===undefined?sheet:sheet.rows[Number(row)];
   const value=target.type==='checkbox'?target.checked:cleanLabel(target.value,target.maxLength>0?target.maxLength:32);
   if(model[k]===value)return;
   if(!demo&&!plans.has(sheet.key)&&!room(sheet)){
    if(target.type==='checkbox')target.checked=model[k];else target.value=model[k];
    return;
   }
   if(target.type!=='checkbox'&&target.value!==value)target.value=value;
   const fresh=!plans.has(sheet.key);
   model[k]=value;
   touch(k==='profile'||row!==undefined);
   if(fresh||k==='title')heading();
   update();
  }
  dialog.addEventListener('input',edit);
  dialog.addEventListener('change',e=>{
   if(e.target===get('plans')){
    const key=e.target.value;
    sheet=plans.get(key)||newPlan(key===seed.key?seed:sourceSeed());
    paint(true);
   }else edit(e);
  });


  function appendRows(items,fromSheet=false){
   const rows=sheet.rows;
   const replace=rows.length===1&&!Object.values(rows[0]).some(Boolean)&&fromSheet;
   const next=replace?items:[...rows,...items];
   if(next.length>cutLimits.rows){hint('超过每个方案 '+cutLimits.rows+' 行上限，请分批操作。');return}
   if(!room({...sheet,rows:next}))return;
   sheet.rows=next;
   touch(true);paint();
   focusAt((items[0]?.length?'qty-':'length-')+(next.length-items.length));
  }
  function bringIn(){
   const idx=sheet.rows.findIndex(r=>r.key===seed.key);
   const start='选件“'+(seed.name||'未命名')+'”，带入净长 '+(seed.length?seed.length+' mm':'待手填')+
    (seed.extra!=null?'，两端加长合计 '+seed.extra+' mm':'')+'。';
   if(idx<0){
    const ids=new Set(seed.key.split(','));
    const duplicate=sheet.rows.some(r=>r.key&&r.key.split(',').some(x=>ids.has(x)));
    ask(start+'请核实同牌号、状态、截面及表面要求。只追加名称和长度条件，沿用本方案的米重与单价。'+(duplicate?'有图件与现有行重叠，务必核对是否重复计量。':''),
     '确认追加',()=>appendRows([newRow(seed)],true));
    return;
   }
   const row=sheet.rows[idx],updates=[];
   if(seed.length&&seed.length!==row.length)updates.push([row,'length',seed.length,'第 '+(idx+1)+' 行净长 mm']);
   if(seed.extra!=null&&seed.extra!==row.extra)updates.push([row,'extra',seed.extra,'第 '+(idx+1)+' 行两端加长 mm']);
   if(sheet.key===seed.key)for(const [k,v] of [['kgm','米重 kg/m'],['price','未税价 元/kg']]){
    if(seed[k]&&seed[k]!==sheet[k])updates.push([sheet,k,seed[k],v]);
   }
   if(!updates.length){hint(start+'已关联第 '+(idx+1)+' 行，无新的非空带入值。请独立复核原坯米重与料价。');return}
   ask(start+updates.map(([p,k,value,title])=>title+' 从 '+(p[k]||'留空')+' 改为 '+value).join('，')+'。替换前请复核，空缺的侧栏数据不会覆盖原值。',
   '确认替换',()=>{
    if(!room(sheet))return;
    for(const [p,k,value] of updates)p[k]=value;
    touch(true);paint();
   });
  }
  function paste(){
   const box=get('extraRows');
   if(!box.hidden){box.hidden=true;return}
   box.hidden=false;
   box.innerHTML='<div class="cl-paste"><b>从表格追加</b><p>复制三列或四列，列间用制表符。名称、净长 mm、件数、加长 mm，最后一列可省。保留已有行，重复行也会计入订单。</p>'+
    '<textarea rows="4" maxlength="60000" aria-label="粘贴下料行" placeholder="名称&#9;净长&#9;件数&#9;加长&#10;长边&#9;1980&#9;8&#9;2"></textarea>'+
    '<div data-cl="pasteInfo" aria-live="polite"></div><div class="cl-flex">'+button('paste-cancel','取消','cl-border')+
    button('paste-add','确认追加','cl-primary','disabled')+'</div></div>';
   const text=$(box,'textarea');
   text.addEventListener('input',()=>{
    const info=get('pasteInfo');
    try{
     const items=readCuts(text.value);
     const count=items.reduce((n,row)=>n+Number(scaled(row.qty,0)),0);
     info.textContent='待追加 '+items.length+' 行，合计 '+fmt(count)+' 件。首行 '+(items[0].name||'无名称')+' · '+items[0].length+' mm。';
     action('paste-add').disabled=false;
    }catch(e){info.textContent=e.message;action('paste-add').disabled=true}
   });
   text.focus();box.scrollIntoView?.({block:'nearest'});
  }
  dialog.addEventListener('click',e=>{
   const b=e.target.closest('button[data-cl-action]');
   if(!b||b.disabled)return;
   const id=b.dataset.clAction;
   try{
    if(id==='ok'){const fn=pending;unprompt();fn?.();return}
    unprompt();
    if(id==='cancel')return;
    if(frame!==null)calculate();
    switch(id){
     case 'close':settle();break;
     case 'input':case 'output':mobile(id);break;
     case 'switch':mobile(dialog.dataset.pane==='input'?'output':'input');break;
     case 'demo':
      if(!demo){lastSheet=sheet;sheet=demoPlan();demo=true}
      else{sheet=lastSheet;lastSheet=null;demo=false}
      paint(true);break;
     case 'delete':
      if(demo||!plans.has(sheet.key))break;
      ask('删除“'+(sheet.title||'未命名')+'”及其 '+sheet.rows.length+' 行需求？其他方案和模型保持不变。','确认删除',()=>{
       plans.delete(sheet.key);
       active=plans.keys().next().value??'';
       sheet=plans.get(seed.key)||plans.get(active)||newPlan(seed);
       mark();paint(true);
      });break;
     case 'source':if(!demo&&seed.key)bringIn();break;
     case 'fix':focusAt(b.dataset.target);break;
     case 'append':appendRows([newRow()]);break;
     case 'remove':{
      const i=Number(b.dataset.i),row=sheet.rows[i];
      const remove=()=>{
       if(!room(sheet))return;
       if(sheet.rows.length===1)sheet.rows=[newRow()];
       else sheet.rows.splice(i,1);
       page=1;touch(true);paint();
      };
      if(Object.values(row).some(Boolean))ask('移除第 '+(i+1)+' 行“'+(row.name||'未命名')+'”？该行不再计入下料。','确认移除',remove);
      else remove();
      break;
     }
     case 'paste':paste();break;
     case 'paste-cancel':get('extraRows').hidden=true;break;
     case 'paste-add':appendRows(readCuts($(get('extraRows'),'textarea').value),true);break;
     case 'tab':
      if(result?.valid){tab=b.dataset.tab;drawBody()}
      break;
     case 'prev':case 'next':
      if(result?.valid){
       page+=id==='prev'?-1:1;drawBody();
       $(dialog,'.cl-tabs').scrollIntoView?.({block:'nearest'});
      }
      break;
     case 'compare':
      get('alternate').replaceChildren();
      if(result?.valid)get('alternate').innerHTML=altView(sheet,get('alt').value);
      break;
     case 'use-alt':{
      const stock=b.dataset.stock;
      ask('将本方案整支长度改为 '+stock+' mm？将按当前米重、料价及起订条件重新试排。','确认代入',()=>{
       if(!room(sheet))return;
       sheet.stock=stock;page=1;touch();paint();output.scrollTop=0;
      });break;
     }
     case 'csv':
      calculate();
      if(result?.valid){
       saveCsv(sheet,result,demo);
       notify(demo?'已生成虚构演练 CSV':'已生成内部定尺试排 CSV');
      }
      break;
    }
   }catch(error){hint(error?.message||'操作未完成，请重新核对输入。')}
  });
  get('alt').addEventListener('input',()=>get('alternate').replaceChildren());
  paint(true);
  document.body.appendChild(dialog);
  try{dialog.showModal()}catch(error){settle();throw error}
 }
 return {open,reset,serialize,restore};
}

