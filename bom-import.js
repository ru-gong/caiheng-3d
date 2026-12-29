import {fields,csvExample,textExample,readTable,mapTable,limits,norm,decodeBytes} from './bom-data.js';
import {inBranch,createBook} from './bom-core.js';

export const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const option=(id,text,selected)=>'<option value="'+esc(id)+'"'+(id===selected?' selected':'')+'>'+esc(text)+'</option>';
export function saveFile(host,body,name){
 const url=URL.createObjectURL(new Blob([body],{type:'text/csv;charset=utf-8'}));
 try{
  const a=document.createElement('a');a.href=url;a.download=name+'.csv';host.append(a);a.click();a.remove();
 }finally{setTimeout(()=>URL.revokeObjectURL(url),8000)}
}
const btn=(op,label,attr='')=>'<button type="button" data-bia="'+op+'" '+attr+'>'+label+'</button>';
const cell=v=>'<td title="'+esc(v)+'">'+esc(v||'—')+'</td>';
const sep={'auto':'自动识别',tab:'制表符',comma:'逗号',semi:'分号'};
const separator={auto:'auto',tab:'\t',comma:',',semi:';'};

export function importPane({host,all,existing,selection,say,commit,back}){
 const root=document.createElement('div');root.className='bom-import';host.replaceChildren(root);
 const ids=selection.filter(p=>all.byId.has(p.id)).map(p=>p.id);
 root.innerHTML=`
 <div class="bom-paper"><div class="bom-input-side"><h3><i>1</i> 粘贴采购 BOM</h3>
 <p>从 Excel 复制表头和数据，或选择本地 CSV / TSV。可选未税人民币单价。请只保留本次核对所需的列。</p>
 <div class="bom-actions">${btn('browse','读取本地 CSV','class="bom-accent"')}${btn('template','下载空模板')}${btn('example','试用虚构示例')}${btn('sample-csv','示例 CSV')}</div>
 <input type="file" data-bf="file" accept=".csv,.tsv,.txt" hidden>
 <textarea data-bf="source" wrap="off" spellcheck="false" aria-label="采购 BOM 原始表格" placeholder="料号　名称　单套数量　单位　未税单价（元）　分总成　备注"></textarea>
 <div class="bom-actions"><label>分隔符<select data-bf="separator">${Object.entries(sep).map(([key,t])=>option(key,t,'auto')).join('')}</select></label>
 <label>文件编码<select data-bf="encoding"><option value="auto">UTF-8 / BOM</option><option value="gb18030">GB18030</option></select></label>
 ${btn('erase','清空输入')}${btn('preview','识别表头','class="primary"')}</div>
 <small data-bf="origin">原始表格随内部底稿保留，包含未映射列。文件只在本机读取。</small>
 <div data-bf="map"></div></div>
 <div class="bom-output-side"><h3><i>2</i> 确认单套图纸范围</h3>
 <label class="bom-inline">拿这份清单核对<select data-bf="scope"><option value="all">本图已载入 · ${all.items.length} 件</option>
 <option value="selected" ${!ids.length?'disabled':''}>主窗口选中 · ${ids.length} 件</option>
 <option value="path" ${!all.paths.length?'disabled':''}>指定分总成</option></select></label>
 <div data-bf="branch" hidden><input type="search" data-bf="path" placeholder="按树路径找分总成" aria-label="按树路径找分总成" maxlength="180">
 <div data-bf="paths" class="bom-branches"></div><small data-bf="chosen"></small></div>
 <p>范围包含隐藏件。清单按一套整机或一套分总成填写。图纸若含多套，请限定到一套。父项和子件同时列价时，关联前先确认计价层级。</p>
 <h3><i>3</i> 预览用量与口径</h3>
 <div data-bf="preview" class="bom-preview"></div>
 <div data-bf="agreements">
 <label data-bf="net-label" hidden><input type="checkbox" data-bf="net"> 单价列为人民币未税单价，且与用量单位一致</label>
 ${existing?'<label><input type="checkbox" data-bf="replace"> 确认用新表替换现有清单、关联及排除记录</label>':''}</div>
 <div class="bom-actions">${btn('commit','开始核对','class="primary" disabled')}${existing?btn('back','返回原清单'):''}</div>
 </div></div>`;
 const get=k=>root.querySelector('[data-bf="'+k+'"]'),action=k=>root.querySelector('[data-bia="'+k+'"]');
 let file=null,source='',sample=false,table=null,mapped=null,chosen=null,disposed=false,token=0,reading=false,prior=null;
 const currentScope=()=>get('scope').value;
 const resetReplacement=()=>{if(existing)get('replace').checked=false};
 function clearPreview(){
  table=mapped=null;get('map').replaceChildren();get('net-label').hidden=true;get('net').checked=false;
  if(existing)get('replace').checked=false;
  get('preview').innerHTML='<p>粘贴后点「识别表头」。料号与名称至少保留一项，并指定单套数量。每一行保留原表行号，不会自动关联合并。</p>';
  action('commit').disabled=true;
 }
 function ready(){
  const valid=!reading&&!!mapped&&(currentScope()!=='path'||chosen!==null)&&(!mapped.priced||get('net').checked)&&(!existing||get('replace').checked);
  action('commit').disabled=!valid;
 }
 function showPaths(){
  const query=norm(get('path').value),list=[];
  for(const [index,branch] of all.paths.entries()){
   if(query&&!norm(branch.label).includes(query))continue;
   list.push(btn('path',esc(branch.label)+' · '+branch.count+' 件','data-index="'+index+'" aria-pressed="'+(index===chosen)+'"'));
   if(list.length>=36)break;
  }
  get('paths').innerHTML=list.join('')+(list.length===36?'<small>只列前 36 条，请继续筛选。</small>':!list.length?'<small>没有匹配路径。</small>':'');
  const entry=chosen==null?null:all.paths[chosen];
  get('chosen').textContent=entry?'已选 '+entry.label+' · '+entry.count+' 件。同名路径会合并，请核对数量。':'请选择一条完整分支。';
 }
 function showPreview(){
  mapped=null;get('net').checked=false;get('net-label').hidden=true;
  if(existing)get('replace').checked=false;
  try{
   mapped=mapTable(table,[...get('map').querySelectorAll('select')].map(s=>s.value));
   const {rows,skipped,issues,priced}=mapped;
   const example=issues?[...rows.filter(r=>r.problems.length),...rows.filter(r=>!r.problems.length)]:rows;
   get('net-label').hidden=!priced;
   get('preview').innerHTML='<strong>'+(sample?'虚构示例 · ':'')+rows.length+' 行，'+issues+' 行待核'+(!priced?' · 未选单价列':'')+'</strong>'+
    '<div class="bom-tablebox"><table><thead><tr><th>行</th><th>料号 / 名称</th><th>单套</th><th>未税单价</th></tr></thead><tbody>'+
    example.slice(0,6).map(row=>'<tr>'+cell(row.line)+'<td>'+esc(row.code)+'<small>'+esc(row.name)+'</small>'+
    (row.problems.length?'<small class="bom-warn">'+esc(row.problems.join('、'))+'</small>':'')+'</td>'+cell(row.qty+' '+row.displayUnit)+cell(row.unitPrice===null?'—':row.price)+'</tr>').join('')+
    '</tbody></table></div><small>仅显示前 6 行，待核项优先。无效用量或单价保留原文，暂不计算相关金额。</small>'+
    (skipped.length?'<small>仅留原文的列　'+esc(skipped.map(s=>s||'空列名').join('、'))+'</small>':'');
   say('已识别 '+rows.length+' 行。请核对表头、用量与整机或分总成范围。');
  }catch(e){
   get('preview').innerHTML='<p class="bom-warn">'+esc(e.message)+'</p>';say(e.message,true);
  }
  ready();
 }
 function preview(){
  if(reading){say('正在读取新文件，请稍候再核对。',true);return}
  clearPreview();
  try{
   table=readTable(source,separator[get('separator').value]);
   if(/(?:^|[\t,;"])虚构示例，/.test(source))sample=true;
   get('map').innerHTML='<h4>列对应</h4><div class="bom-map">'+table.header.map((v,j)=>
    '<label><span title="'+esc(v)+'">'+esc(v||'第 '+(j+1)+' 列')+'</span><select aria-label="第 '+(j+1)+' 列对应">'+Object.entries(fields).map(([k,text])=>option(k,text,table.map[j])).join('')+'</select></label>').join('')+'</div>';
   showPreview();
  }catch(e){say(e.message,true);get('preview').innerHTML='<p class="bom-warn">'+esc(e.message)+'</p>'}
 }
 function offerText(text,isSample,name=''){
  source=text;sample=isSample;get('source').value=text;
  action('example').textContent=prior?'返回我的表格':'试用虚构示例';
  get('origin').textContent=(name?name+' · ':'')+(sample?'虚构示例，仅供演练。清空输入后可改用真实数据。':'原始表格随内部底稿保留，包含未映射列。');
  if(text)preview();else{clearPreview();say()}
 }
 async function load(picked){
  if(!picked)return;
  const task=++token;
  // A rejected or unreadable replacement must revoke approval without
  // discarding the user's copied cells.
  file=null;reading=false;clearPreview();
  if(!/\.(csv|txt|tsv)$/i.test(picked.name)){say('请选择本地 CSV、TSV 或 TXT。Excel 工作簿可打开后复制对应单元格。',true);return}
  if(picked.size>limits.bytes){say('文件超过 8 MB，请按分总成拆分。',true);return}
  file=picked;reading=true;say('正在读取 '+picked.name);
  try{
   const bytes=await picked.arrayBuffer();
   if(task!==token||disposed)return;
   const text=decodeBytes(bytes,get('encoding').value);
   reading=false;prior=null;offerText(text,false,picked.name);
  }catch(e){
   if(task!==token||disposed)return;
   reading=false;clearPreview();say(e.message+(source?' 输入框仍为原表，核对后可重新识别。':''),true);
  }
 }
 root.addEventListener('input',e=>{
  if(e.target===get('source')){
   token++;reading=false;file=null;source=e.target.value;clearPreview();
   get('origin').textContent=sample?'虚构示例演练中。请清空后再粘贴真实数据。':'原始表格随内部底稿保留，包含未映射列。';
  }else if(e.target===get('path')){chosen=null;resetReplacement();showPaths();ready()}
 });
 root.addEventListener('change',e=>{
  const t=e.target;
  if(t===get('file')){const f=t.files?.[0];t.value='';if(f)load(f)}
  else if(t===get('encoding')&&file)load(file);
  else if(t===get('separator')&&source)preview();
  else if(t===get('scope')){resetReplacement();get('branch').hidden=currentScope()!=='path';if(currentScope()==='path')showPaths();ready()}
  else if(get('map').contains(t))showPreview();
  else ready();
 });
 root.addEventListener('click',e=>{
  const b=e.target.closest('[data-bia]');if(!b)return;
  const op=b.dataset.bia;
  if(op==='browse')get('file').click();
  else if(op==='back')back();
  else if(op==='preview')preview();
  else if(op==='erase'||op==='example'){
   token++;reading=false;
   if(op==='example'&&prior){
    const before=prior;prior=null;file=before.file;
    get('separator').value=before.separator;get('encoding').value=before.encoding;
    offerText(before.source,false);
    get('origin').textContent=before.origin;
    const options=[...get('map').querySelectorAll('select')];
    if(table&&options.length&&options.length===before.map.length){
     options.forEach((s,i)=>s.value=before.map[i]);showPreview();
    }
    return;
   }
   prior=op==='example'&&!sample&&source?{file,source,origin:get('origin').textContent,
    separator:get('separator').value,encoding:get('encoding').value,map:[...get('map').querySelectorAll('select')].map(s=>s.value)}:null;
   file=null;get('separator').value='auto';
   offerText(op==='example'?textExample():'',op==='example');
  }else if(op==='template'||op==='sample-csv'){
   try{saveFile(root,csvExample(op==='sample-csv'),op==='template'?'采购BOM空模板':'虚构示例_采购BOM')}
   catch{say('无法下载模板，请检查浏览器下载权限。',true)}
  }else if(op==='path'){chosen=Number(b.dataset.index);resetReplacement();showPaths();ready()}
  else if(op==='commit'&&!b.disabled&&mapped){
   const branch=currentScope()==='path'?JSON.parse(all.paths[chosen].key):null;
   const scope=branch?all.items.filter(x=>inBranch(x,branch)).map(x=>x.id):currentScope()==='selected'?ids:null;
   try{commit(createBook(mapped,all,scope,sample))}
   catch(err){say(err.message,true)}
  }
 });
 root.addEventListener('dragover',e=>{e.stopPropagation();e.preventDefault()});
 root.addEventListener('drop',e=>{
  const files=e.dataTransfer?.files;if(!files?.length)return;
  e.stopPropagation();e.preventDefault();
  if(files.length===1)load(files[0]);
  else{token++;reading=false;file=null;clearPreview();say('请一次导入一份本地 BOM，原确认已清空。',true)}
 });
 clearPreview();say('先核对每套用量和图纸范围。原始数据仅保留在内部底稿。');
 return {dispose:()=>{disposed=true;token++;prior=null},dirty:()=>!!prior||!!source&&!sample};
}
