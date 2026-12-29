import {D,quantity,memberIds} from './offer-engine.js';
import {esc,yuan} from './offer-output.js';
import {rfqCodec as codec,rfqLimits,scopeMatches} from './rfq-codec.js';
import {latest,activePacket,scopeDraft,requestFrom,issuePlan,readReply,reviewReply,appendReply,reviewRemoved,recoverReply} from './rfq-engine.js';
import {supplierHTML} from './rfq-supplier.js';

const button=(key,label,attr='')=>'<button type="button" data-rfa="'+key+'" '+attr+'>'+label+'</button>';
const primary=(key,label,extra='')=>button(key,label,'class="primary" '+extra);
const check=(key,label)=>'<label class="rfq-check"><input type="checkbox" data-rf="'+key+'"><span>'+esc(label)+'</span></label>';
const box=(name,body='')=>'<div data-rf="'+name+'">'+body+'</div>';
const choice=(v,t,selected)=>'<option value="'+v+'" '+(v===selected?'selected':'')+'>'+esc(t)+'</option>';
const records=rounds=>rounds.reduce((sum,r)=>sum+r.replies.length,0);
const pairs=rows=>'<dl>'+rows.map(([label,v])=>'<dt>'+esc(label)+'</dt><dd>'+esc(v||'—')+'</dd>').join('')+'</dl>';
const short=v=>v.slice(0,12);
const brief=r=>pairs([['公开版次',r.version],['采购规格',r.spec],['计价单位',r.unit],['询价数量',r.quantities.join('、')],
 ['交付范围',r.delivery],['采购问题',r.questions],['截止 · 北京时间',r.deadline.replace('T',' ')]]);
const roundTitle=r=>'版次 '+r.request.version+' · '+short(r.token);
function original(data){
 const q=data.quote,d=data.detail;
 const name=k=>codec.options[k]?.[q[k]]||q[k];
 const fee=k=>name(k)+(q[k]==='extra'?' · '+q[k+'Money']+' 元':q[k]==='cap'?' · 每单位 '+q[k+'Money']+' 元，累计 '+q[k+'End']+' 后止摊':'');
 return '<h4>供方原始回执 · '+short(data.id)+'</h4>'+pairs([
  ['供应商',q.supplier],['方案编号',q.code],['报价凭证',q.source],['报价与有效期',q.quoted+' 至 '+q.valid],
  ['供方自报范围',name('scope')],...(d.deviation?[['偏差或替代',d.deviation]]:[]),['工艺路线',q.process],['交付与付款',q.terms],
  ['税价',name('taxMode')+'人民币，货物税率 '+q.tax+'%'],['起订与整包','起订 '+q.moq+'，整包倍数 '+q.multiple],
  ['各档起量与单价',q.tiers.map(t=>t.from+' 起　'+t.unit+' 元').join('\n')],
  ['包装与运费','包装 '+q.pack+' 元 / 计价单位，运费 '+q.freight+' 元 / 批'+(+q.freight?'，运费税率 '+(q.freightTax==='same'?q.tax:q.freightRate)+'%':'')],
  ['模具费用',fee('mold')],['检具费用',fee('gauge')],['打样总额',q.sample+' 元'],['交期','样件 '+q.sampleDays+' 天，量产 '+q.leadDays+' 天'],
  ['质量结算',name('quality')+(q.pass?' · 预计合格率 '+q.pass+'%':'')],['验证与证据',d.evidence],['质量风险',q.risk],['问题回复',d.answer]
 ]);
}
function formField(k,title,placeholder='',wide=false,multi=false){
 const attr='data-public="'+k+'" maxlength="'+(codec.lengths[k]||160)+'" placeholder="'+esc(placeholder)+'" autocomplete="off" spellcheck="false"';
 return '<label'+(wide?' class="rfq-wide"':'')+'><span>'+esc(title)+'</span>'+
  (multi?'<textarea rows="3" '+attr+'></textarea>':'<input type="'+(k==='deadline'?'datetime-local':'text')+'" '+attr+'>')+'</label>';
}
const form=()=>'<div class="rfq-form">'+
 formField('spec','公开采购规格','手写需要供方核价的品类、材料与验收要求',true,true)+
 formField('version','公开版次','填写可对外的版本号')+formField('unit','每组对应的计价单位','例如 1 套，含规定成员')+
 formField('quantities','询价数量 · 递增整数','用空格或顿号分隔，最多 10 档',true)+
 '<div class="rfq-wide rfq-opt">'+button('propose','查看本组需求数量','class="rfq-link"')+box('numbers')+'</div>'+
 formField('delivery','交付范围','交货地、打样数量、包装、付款与交期起算条件',true,true)+
 formField('questions','请供方逐项回答 · 可留空','质量证据、工装归属、关键风险和替代方案等',true,true)+
 formField('deadline','报价截止时间 · 北京时间','',true)+'</div>';

export function openRfq({el,book,record,finish,saveFile,usedIds=()=>new Set(),memberHint}){
 const root=document.createElement('div');root.className='rfq';el.replaceChildren(root);
 const get=k=>root.querySelector('[data-rf="'+k+'"]'),act=k=>root.querySelector('[data-rfa="'+k+'"]');
 const rounds=()=>book.rfq?.rounds||[];
 const fields=Object.fromEntries(codec.reqKeys.map(k=>[k,'']));
 let mode=latest(book)?'receive':'create',activeRound=rounds().length-1,replyIndex=-1;
 let preview=null,loaded=null,recovering=false,proposal=[],fileTask=0,disposed=false,pendingClose=false;
 root.innerHTML='<div class="rfq-header"><div><h3>供应商询价</h3><p data-rf="name"></p></div><div class="rfq-nav">'+
  button('create','生成询价单')+button('receive','回收报价')+button('history','询价记录')+'</div>'+
  '<div class="rfq-row"><a href="./rfq-guide.html" target="_blank" rel="noopener">操作指南 ↗</a>'+button('return','返回比价')+'</div></div>'+
  '<div class="rfq-close" data-rf="discard" hidden>还有未登记的询价或未追加的回执，离开后需重新填写或选择文件。'+
  button('leave','放弃并返回')+button('stay','继续核对')+'</div><div class="rfq-main" data-rf="main"></div>'+
  '<div class="rfq-status" data-rf="message" role="status"></div>';
 const main=get('main');
 function say(text='',bad=false){
  get('message').textContent=text||'本机生成和读取，需自行交付文件。请在主界面保存内部评审底稿，保留询价轮次和原始回执。';
  get('message').classList.toggle('rfq-warning',bad);
 }
 function refreshName(){
  get('name').textContent='内部组　'+(book.title.trim()||'未命名')+' · '+(memberHint||memberIds(book.ids))+' · '+rounds().length+' 轮 · 已收 '+records(rounds())+' 份';
 }
 function confirmLeave(){
  if(pendingClose){stay();return}
  if(!loaded&&!preview&&!Object.values(fields).some(v=>v.trim())){finish(null);return}
  pendingClose=true;get('discard').hidden=false;
  main.inert=true;root.querySelector('.rfq-nav').inert=true;act('stay').focus();
 }
 function stay(){pendingClose=false;get('discard').hidden=true;main.inert=false;root.querySelector('.rfq-nav').inert=false}
 function openTab(next){
  fileTask++;mode=next;preview=null;proposal=[];stay();refreshName();
  for(const k of ['create','receive','history'])act(k).setAttribute('aria-pressed',String(k===mode));
  say();
  if(mode==='create')drawCreate();
  if(mode==='receive')drawReceive();
  if(mode==='history')drawHistory();
  main.scrollTop=0;
 }
 function previewBox(text){
  return '<div class="rfq-placeholder"><h4>外发预览</h4><p>'+text+'</p>'+
   '<p>文件不自动读取模型、图名、供应商、报价、内部评审、联系人、目标价或工艺测算。请逐字检查手填内容，尤其是从其他表格复制的文字。</p>'+
   '<p>公开版次、计价单位和交付条件会随回执原样返回。登记新一轮后，旧轮将停止接收回执。</p></div>';
 }
 function drawCreate(){
  main.innerHTML='<div class="rfq-grid"><div class="rfq-col"><h4>只填写允许给供方的信息</h4>'+
   '<p>表格默认空白。公开内容仅含下方字段和一个随机标识。每一计价单位对应比价中的一组。</p>'+
   (latest(book)?'<div class="rfq-notice">已有 '+esc(roundTitle(latest(book)))+'。给其他供方询相同内容时可重下同版。'+button('receive','查看当前轮','class="rfq-link"')+'</div>':'')+
   form()+'<div class="rfq-row">'+primary('preview','生成外发预览')+button('reset','清空本次输入')+'</div></div>'+
   '<div class="rfq-col rfq-side" data-rf="preview">'+previewBox('请填写左侧公开内容。预览和下载使用同一份 HTML。')+'</div></div>';
  for(const input of root.querySelectorAll('[data-public]'))input.value=fields[input.dataset.public];
 }
 function invalidatePreview(){
  if(!preview)return;
  preview=null;get('preview').innerHTML=previewBox('内容已更改，请重新生成预览并核对。');
  say('内容已变更，原预览失效。',true);
 }
 function propose(){
  const values=[book.qty,book.qty2,book.qty3].filter(s=>s.trim()).map(quantity);
  if(!values.length||values.some(v=>v===null)){say('组内没有完整的有效需求数量，请手动填写公开数量。',true);return}
  proposal=[...new Set(values)].sort((a,b)=>a-b).map(String);
  get('numbers').innerHTML='<p>仅带入这些数量，替换上方输入　<b>'+proposal.join('、')+'</b></p>'+
   button('adopt-qty','确认仅带入这些数量','class="rfq-link"')+button('skip-qty','取消');
 }
 function createPreview(){
  const packet={token:codec.randomId(),request:requestFrom(fields)};
  const proposed=issuePlan(book,packet);
  const html=supplierHTML(packet);
  const side=get('preview'),sync=scopeDraft(book,packet);
  preview={packet,html};
  side.innerHTML='<h4>供方实际页面预览</h4><p>可滚动查看，预览内不允许下载。请单独核实公开内容和版次。</p>'+
   '<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="供应商将收到的离线询价页"></iframe>'+
   '<details><summary>逐项核对本轮公开内容</summary>'+brief(packet.request)+'</details>'+
   (proposed.offers?'<div class="rfq-notice">登记这份询价会将已有的“范围一致”改为待核。旧回执若对应不同版次、单位或条件，将仅留存查。</div>':'')+
   (sync?check('sync',sync.qty?'同时将版次、范围和前 3 个数量写入空白比价组，仅限内部':'将版次和交付范围写入内部空白范围，保留原有需求数量'):'')+
   (!book.spec.trim()?'<p class="rfq-notice">内部计价范围仍为空。'+(sync?'可勾选上方同步，或先在比价组补齐。':'可先回比价组补齐。')+'登记后可在「范围与工艺」带入本轮范围，改填其他范围会暂停收件和对应报价。</p>':'')+
   check('public','我已核对预览中的全部公开信息，确认可供本轮询价使用。')+
   (latest(book)?check('replace','确认启用新轮次，旧轮回执将停止接收。已回收的内容仍保留。'+(loaded?'当前未确认的回收预览将清空。':'')):'')+
   '<div class="rfq-row">'+primary('issue','登记并下载询价单 HTML','disabled')+'</div>';
  side.querySelector('iframe').srcdoc=html;
  side.scrollIntoView({block:'nearest'});say('请核对完整外发预览。登记后务必保存内部底稿，供以后匹配回执。');
 }
 function savePage(packet,html){
  saveFile('采购询价单_'+short(packet.token)+'.html',html,'text/html;charset=utf-8',root);
 }
 function issue(){
  if(!preview||!get('public')?.checked||latest(book)&&!get('replace')?.checked)return;
  const current=Object.fromEntries([...root.querySelectorAll('[data-public]')].map(el=>[el.dataset.public,el.value]));
  if(!codec.equal(requestFrom(current),preview.packet.request))throw Error('公开信息已变更。请重新预览核对。');
  const {packet,html}=preview;
  if(usedIds().has(packet.token))throw Error('询价标识重复，请重新生成预览。');
  const next=issuePlan(book,packet,get('sync')?.checked===true);
  savePage(packet,html);
  Object.assign(book,next);record();
  for(const key of codec.reqKeys)fields[key]='';
  loaded=null;recovering=false;activeRound=rounds().length-1;replyIndex=-1;openTab('receive');
  say('已登记并请求下载。请核对下载文件并保存内部底稿。发给多家时重用同一份 HTML。');
 }
 function drawReceive(){
  const current=latest(book);
  if(!current){
   main.innerHTML='<div class="rfq-blank"><h4>此组尚未登记询价单</h4><p>先生成并登记询价单。已有回执时，请打开原图和发出时保存的内部底稿，选择对应比价组。</p>'+
    primary('create','填写公开询价信息')+'</div>';return;
  }
  const stale=!scopeMatches(book,current);
  main.innerHTML='<div class="rfq-grid rfq-receive"><div class="rfq-col"><h4>本组当前询价</h4><b>'+esc(roundTitle(current))+'</b>'+
   brief(current.request)+(stale?'<div class="rfq-notice">登记后内部范围已更改，暂停接收。请核实原版或重新登记本轮。</div>':
    '<div class="rfq-row">'+button('view','重下同版询价单','class="rfq-link"')+button('history','查看记录 '+current.replies.length)+'</div>')+
   box('reprint')+'<hr><h4>选择原始报价回执</h4><p>每次选择一份供方询价页下载的 JSON。只接受本组当前轮次。请另行核对对方身份及正式凭证。</p>'+
   '<input data-rf="file" type="file" hidden accept=".json">'+primary('browse','选择回执 JSON',stale?'disabled':'')+
   (loaded?button('clear','清除预览'):'')+'</div><div class="rfq-col rfq-side" data-rf="reply"></div></div>';
  if(loaded&&!stale)showReply();
  else get('reply').innerHTML='<div class="rfq-placeholder"><h4>报价回收预览</h4><p>可将文件拖入本页。识别后核对供方原话、数量、税价、费用与交期。只有明确确认才会追加到本组，不覆盖已有报价。</p><p>询价标识用来对应轮次，不能验证回复者身份。请通过已有业务渠道核实。</p></div>';
 }
 function showReply(){
  const side=get('reply');
  const checked=recovering?reviewRemoved(book,loaded.id):reviewReply(book,loaded,Date.now(),usedIds());
  const {warnings,totals,start}=checked;
  if(Object.values(fields).some(v=>v.trim()))warnings.push('另有尚未登记的新询价草稿，完成本次追加后将丢弃草稿。可先回到“生成询价单”复制留存。');
  side.innerHTML='<h4>'+(recovering?'从原回执恢复为方案 ':'待追加为方案 ')+D[start]+'</h4><p>'+(start?'保留此组已有的 '+start+' 份报价。':'当前仅有空白首位，确认后用它记录第一份报价。')+
   '供方自报一致时仍保留为待核。请在报价页亲自确认范围。</p>'+
   original(loaded)+'<h4>按询价数量试算首单</h4><p>每批单独下单。下单量含起订、整包及约定的良率影响。</p>'+
   '<div class="rfq-table"><table><thead><tr><th>需求</th><th>下单</th><th>首单未税</th><th>首单含税</th></tr></thead><tbody>'+
   totals.map(r=>'<tr><td>'+r.need+'</td><td>'+r.paid+'</td><td>'+esc(yuan(r.net))+'</td><td>'+esc(yuan(r.gross))+'</td></tr>').join('')+
   '</tbody></table></div>'+
   (warnings.length?'<div class="rfq-notice"><b>复核提醒</b><ul>'+warnings.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul></div>'+
   check('warn','已核实以上提示及重名、重复或时效风险，仍需单列此方案。'):'')+
   check('verified','已核对供方、版次、计价单位和报价条款，确认只追加为待核方案。')+
   '<div class="rfq-row">'+primary('append',(recovering?'确认恢复方案 ':'确认追加方案 ')+D[start],'disabled')+button('clear','放弃本次回收')+'</div>';
  side.scrollIntoView({block:'nearest'});
  say(recovering?'本次只按本轮原始回执恢复报价。此前手动改动不恢复，回执不会重复登记。':'当前只预览。采购确认追加后，原始回执会随内部底稿保留。');
 }
 async function loadFile(file){
  if(!file)return;
  const task=++fileTask;
  loaded=null;recovering=false;drawReceive();
  try{
   activePacket(book);
   if(!/\.json$/i.test(file.name)||file.size>rfqLimits.bytes)throw Error('请选择询价页下载的原始 JSON，文件不超过 120 KB。');
   let text;
   try{
    text=typeof file.arrayBuffer==='function'?new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()):await file.text();
   }catch{throw Error('回执文件读取或 UTF-8 解码失败，请使用供方下载的原始 JSON。')}
   if(disposed||task!==fileTask||mode!=='receive')return;
   const data=readReply(text);
   reviewReply(book,data,Date.now(),usedIds());
   loaded=data;drawReceive();
  }catch(e){
   if(disposed||task!==fileTask)return;
   loaded=null;drawReceive();say(e.message||'无法读取回执。',true);
  }
 }
 function drawHistory(){
  const all=rounds();
  if(!all.length){main.innerHTML='<div class="rfq-blank"><h4>尚无登记记录</h4>'+button('create','填写公开信息')+'</div>';return}
  activeRound=Math.max(0,Math.min(activeRound,all.length-1));
  const round=all[activeRound];
  if(replyIndex<0||replyIndex>=round.replies.length)replyIndex=round.replies.length-1;
  const current=round===latest(book),entry=round.replies[replyIndex];
  const canRestore=current&&entry&&scopeMatches(book,round)&&!book.offers.some(q=>q.receipt===entry.id);
  main.innerHTML='<div class="rfq-grid rfq-receive"><div class="rfq-col"><h4>按登记轮次查看</h4>'+
   '<select data-rf="round" aria-label="询价轮次">'+all.map((r,i)=>choice(i,'第 '+(i+1)+' 轮 · '+r.request.version+' · '+r.replies.length+' 份',activeRound)).reverse().join('')+'</select>'+
   '<p>'+esc(short(round.token))+'　'+(current?'当前轮次':'历史轮次，已停收')+'</p>'+brief(round.request)+
   '<p>名称和方案号由供方自报，回执标识仅匹配轮次。请另行核实身份及凭证。本机记录不会自动发送或审批，后续编辑不会更改原始回执。</p></div>'+
   '<div class="rfq-col rfq-side"><h4>回收记录</h4>'+
   (round.replies.length?'<select data-rf="history" aria-label="回收记录">'+round.replies.map(({quote:q},i)=>choice(i,q.supplier+' · '+q.code,replyIndex)).join('')+'</select>'+
    (canRestore?'<div class="rfq-notice">此回执对应的报价已移除。'+button('recover','预览恢复报价','class="rfq-link"')+'</div>':'')+
    original(entry):'<p>本轮尚未追加原始回执。</p>')+'</div></div>';
 }
 root.addEventListener('input',e=>{
  const k=e.target.dataset.public;
  if(!k)return;
  fields[k]=e.target.value;invalidatePreview();
 });
 root.addEventListener('change',e=>{
  const t=e.target,k=t.dataset.rf;
  if(k==='file'){const f=t.files?.[0];t.value='';if(f)loadFile(f)}
  if(k==='public'||k==='replace')act('issue').disabled=!get('public').checked||!!get('replace')&&!get('replace').checked;
  if(k==='reprint-ok')act('again').disabled=!t.checked;
  if(k==='verified'||k==='warn')act('append').disabled=!get('verified').checked||!!get('warn')&&!get('warn').checked;
  if(k==='round'){activeRound=Number(t.value);replyIndex=-1;drawHistory()}
  if(k==='history'){replyIndex=Number(t.value);drawHistory()}
 });
 root.addEventListener('dragover',e=>{e.preventDefault();e.stopPropagation()});
 root.addEventListener('drop',e=>{
  e.preventDefault();e.stopPropagation();
  if(mode!=='receive'||pendingClose)return;
  const files=e.dataTransfer?.files;
  if(files?.length===1)loadFile(files[0]);
  else{
   // A failed drop is another attempted import. Invalidate the previous
   // preview and any outstanding read before presenting the warning.
   fileTask++;loaded=null;recovering=false;drawReceive();
   say('每次只读取一份报价回执，原预览已清除。',true);
  }
 });
 root.addEventListener('click',e=>{
  const b=e.target.closest('[data-rfa]'),op=b?.dataset.rfa;
  if(!op||b.disabled||disposed)return;
  try{
   if(op==='return'){confirmLeave();return}
   if(op==='leave'){finish(null);return}
   if(op==='stay'){stay();return}
   if(pendingClose)return;
   if(['create','receive','history'].includes(op)){if(op!==mode)openTab(op);return}
   if(op==='propose')propose();
   else if(op==='adopt-qty'||op==='skip-qty'){
    if(op==='adopt-qty'){
     fields.quantities=proposal.join('、');root.querySelector('[data-public=quantities]').value=fields.quantities;invalidatePreview();
    }
    get('numbers').replaceChildren();proposal=[];
   }else if(op==='reset'){
    for(const k of codec.reqKeys)fields[k]='';preview=null;drawCreate();say();
   }else if(op==='preview')createPreview();
   else if(op==='issue')issue();
   else if(op==='view'){
    activePacket(book);
    get('reprint').innerHTML='<div class="rfq-notice">确认上方登记的全部公开内容仍可对外使用。截止日不会更新。</div>'+
     check('reprint-ok','已核对公开字段与版本，重下同一轮次。')+primary('again','下载同版 HTML','disabled');
   }else if(op==='again'&&get('reprint-ok')?.checked){
    const packet=activePacket(book);savePage(packet,supplierHTML(packet));say('已请求下载同一轮询价单，不会创建新轮次。');
   }else if(op==='browse')get('file').click();
   else if(op==='clear'){loaded=null;recovering=false;fileTask++;drawReceive();say()}
   else if(op==='recover'&&mode==='history'){
    const entry=rounds()[activeRound]?.replies[replyIndex];
    reviewRemoved(book,entry?.id);
    loaded=entry;recovering=true;openTab('receive');
   }
   else if(op==='append'&&loaded){
    const ok=get('verified')?.checked,warn=get('warn')?.checked;
    if(!ok||get('warn')&&!warn)return;
    const next=recovering?recoverReply(book,loaded.id,ok,warn):appendReply(book,loaded,ok,warn,Date.now(),usedIds());
    finish(next);
   }
  }catch(e){
   say(e.message||'操作未完成，请检查本机文件。',true);
   if(e.field)root.querySelector('[data-public="'+e.field+'"]')?.focus();
  }
 });
 openTab(mode);
 const dispose=()=>{disposed=true;fileTask++;root.remove()};
 dispose.kind='rfq';dispose.requestClose=confirmLeave;
 return dispose;
}
