// No model or procurement data enters a reply. The same validator runs in the
// exported HTML and on import. Keep these two functions self-contained.
export const feedbackSchema='caiheng.reply.v1';

function replyCodec(schema){
 const limits={supplier:100,contact:64,deviation:1500,impact:1000,evidence:1200,next:1000};
 const labels={supplier:'供应商',contact:'回复人',date:'回复日期',decision:'可行性',
   deviation:'偏差或替代方案',impact:'费用与交期影响',evidence:'证据或附件编号',next:'下一步及责任人'};
 const decisions=['可满足','有条件满足','无法满足','待核实'];
 const fields=['deviation','impact','evidence','next'];
 const tokenOk=s=>typeof s==='string'&&s.length===32&&/^[0-9a-fA-F]{32}$/.test(s);
 const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
   Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
 function fail(message,key,index){
   const error=Error(message);error.field=key;error.item=index;throw error;
 }
 function text(v,key,index,required=false){
   const limit=limits[key],where=index===undefined?'':'第 '+(index+1)+' 项 · ';
   if(typeof v!=='string'||v.length>limit||v!==v.trim()||
      /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2066-\u2069\ufeff]/.test(v)||
      /<\s*[!?/]?\s*[a-z][^>]*>/i.test(v)||
      ((key==='supplier'||key==='contact')&&/[\n\u2028\u2029]/.test(v))){
     fail(where+labels[key]+'请用 '+limit+' 字以内的纯文本，不含标记或控制字符。',key,index);
   }
   if(required&&!v)fail(where+'请填写'+labels[key]+'。',key,index);
 }
 function check(data){
   if(!exact(data,['schema','supplier','contact','date','items'])||data.schema!==schema||
      !Array.isArray(data.items)||data.items.length>300)fail('回复格式或版本有误，请使用澄清单下载的原始 JSON。');
   text(data.supplier,'supplier',undefined,true);
   text(data.contact,'contact',undefined,true);
   const d=data.date;
   if(typeof d!=='string'||!/^\d{4}-\d\d-\d\d$/.test(d)||d.startsWith('0000')||
      !Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d)fail('请核对回复日期。','date');
   if(!data.items.length)fail('请至少回复一项，先选择可行性。','decision',0);
   const seen=new Set();
   for(let i=0;i<data.items.length;i++){
     const row=data.items[i];
     if(!exact(row,['token','decision',...fields])||!tokenOk(row.token)||seen.has(row.token))
       fail('回复条目标识缺失、错误或重复。');
     seen.add(row.token);
     if(!decisions.includes(row.decision))fail('第 '+(i+1)+' 项 · 请选择可行性。','decision',i);
     for(const key of fields)text(row[key],key,i,
       (key==='deviation'&&['有条件满足','无法满足'].includes(row.decision))||
       (key==='next'&&row.decision==='待核实'));
   }
 }
 return {schema,fields,labels,limits,decisions,tokenOk,check};
}

const codec=replyCodec(feedbackSchema);
export function matchFeedback(data,notes){
 codec.check(data);
 if(!Array.isArray(notes))throw Error('请先载入原始评审底稿。');
 const lookup=new Map();
 notes.forEach((n,i)=>{
   if(!codec.tokenOk(n?.token))return;
   lookup.set(n.token,lookup.has(n.token)?-1:i);
 });
 const matches=[];
 for(const item of data.items){
   const index=lookup.get(item.token), note=notes[index];
   if(index===undefined||index===-1||note?.share!==true)
     throw Error('回复与当前对外条目不匹配。请核对原始底稿、图纸版本、问题及分享范围。');
   const answer=['供应商　'+data.supplier,'回复人　'+data.contact+'　　回复日期　'+data.date,
     '可行性　'+item.decision,
     ...codec.fields.filter(k=>item[k]).map(k=>codec.labels[k]+'　'+item[k])].join('\n');
   if(answer.length>6000)throw Error('单项回复超过 6000 字。');
   if(note.feedback!=null&&!Array.isArray(note.feedback))throw Error('原始回复记录格式有误。');
   if(!note.feedback?.includes(answer))matches.push({index,answer});
 }
 return matches;
}

function offlineReply(codec,savePreview){
 const root=document.documentElement;
 const info=document.querySelector('.fb-info');
 const cards=Array.from(document.querySelectorAll('.fb-card'));
 const status=document.getElementById('fb-status'),download=document.getElementById('fb-download');
 const field=(scope,k)=>scope.querySelector('[data-fb="'+k+'"]');
 const read=(scope,key)=>field(scope,key).value.trim();
 const now=new Date();
 field(info,'date').value=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
 function echo(el){
   el.nextElementSibling.textContent=el.value.trim()||'　';
   el.removeAttribute('aria-invalid');
 }
 function count(){
   const n=cards.reduce((total,card)=>total+Number(!!read(card,'decision')),0);
   status.textContent='已选择可行性 '+n+' / '+cards.length+' 项';
   status.classList.remove('fb-error');
 }
 const inputs=Array.from(document.querySelectorAll('[data-fb]'));
 for(const el of inputs){
   echo(el);
   const update=()=>{echo(el);count()};
   el.addEventListener('input',update);
   el.addEventListener('change',update);
 }
 window.addEventListener('beforeprint',()=>inputs.forEach(echo));
 download.addEventListener('click',()=>{
   const data={schema:codec.schema,supplier:read(info,'supplier'),contact:read(info,'contact'),date:read(info,'date'),items:[]};
   const filled=[];
   for(const card of cards){
     const item={token:card.dataset.token,decision:read(card,'decision')};
     for(const k of codec.fields)item[k]=read(card,k);
     if(!item.decision&&!codec.fields.some(k=>item[k]))continue;
     filled.push(card);data.items.push(item);
   }
   try{
     codec.check(data);
   }catch(error){
     const card=error.item===undefined?info:filled[error.item]||cards[0];
     const input=error.field&&field(card,error.field);
     if(input){input.setAttribute('aria-invalid','true');input.focus();input.scrollIntoView({block:'center'})}
     status.classList.add('fb-error');
     status.textContent=error.message.replace(/^第 \d+ 项/,'第 '+(cards.indexOf(card)+1)+' 项');
     return;
   }
   try{
     if(savePreview){
       savePreview(data);
       status.classList.remove('fb-error');
       status.textContent='已请求下载本机试填答复，请检查下载文件。';
       return;
     }
     const blob=new Blob([JSON.stringify(data)],{type:'application/json'});
     const url=URL.createObjectURL(blob),a=document.createElement('a');
     a.href=url;a.download='技术澄清回复-'+data.date+'.json';
     document.body.append(a);a.click();a.remove();
     setTimeout(()=>URL.revokeObjectURL(url),10000);
     status.classList.remove('fb-error');
     status.textContent='已生成 '+data.items.length+' 项回复，请检查下载并将 JSON 和相应凭证分别交回采购方。';
   }catch{
     status.classList.add('fb-error');
     status.textContent='未能下载。请单独用浏览器打开本文件，或打印为 PDF 留存。';
   }
 });
 count();
 root.classList.add('fb-active');
}

const style=`
.fb-info,.fb-card,.fb-end{display:none}
.fb-active .fb-paper{display:none}
.fb-active .fb-info,.fb-active .fb-card{display:block}
.fb-info,.fb-card{border-top:1px solid #d8e5e6;padding:14px 0 2px;margin-top:16px;font-size:14px}
.fb-info>strong,.fb-card>strong{font-weight:650;color:#075f59}
.fb-info p,.fb-end p{margin:4px 0;color:#536977;font-size:13px}
.fb-grid,.fb-contact{display:grid;gap:10px 14px;margin-top:9px;grid-template-columns:repeat(2,minmax(0,1fr))}
.fb-contact{grid-template-columns:1.3fr 1fr 1fr}
.fb-info label,.fb-card label{display:block;min-width:0;color:#324c59;font-weight:530;font-size:13px}
.fb-card input,.fb-info input,.fb-card select,.fb-card textarea{display:block;margin-top:4px;padding:8px 10px;width:100%;font:400 14px/1.55 system-ui,"Microsoft YaHei",sans-serif;color:#172b3b;border:1px solid #becfd5;background:#fff;box-sizing:border-box;border-radius:6px}
.fb-card textarea{resize:vertical;min-height:66px}
.fb-card select{width:auto;min-width:190px}
.fb-card .fb-decision{display:inline-flex;align-items:center;gap:10px;margin-left:18px}
.fb-card .fb-decision select{margin:0}
.fb-card [aria-invalid=true],.fb-info [aria-invalid=true]{border-color:#ac4625}
.fb-card :focus,.fb-info :focus,.fb-end button:focus-visible{outline:2px solid #087c72;outline-offset:2px}
.fb-active .fb-end{display:flex;position:sticky;bottom:0;align-items:center;justify-content:space-between;gap:12px;background:#fff;padding:13px 0;border-top:1px solid #b8cdcf;margin-top:22px}
.fb-end button{font:600 14px/1.5 system-ui,"Microsoft YaHei",sans-serif;border:0;background:#087c72;color:white;cursor:pointer;border-radius:6px;padding:10px 17px;white-space:nowrap}
.fb-end button:hover{background:#05635b}
.fb-end .fb-error{color:#a03b1e}
.fb-paper{line-height:2;color:#526578;font-size:13px}
.fb-mirror{display:none}
@media(max-width:640px){.fb-grid,.fb-contact{grid-template-columns:1fr}.fb-card .fb-decision{display:flex;margin:8px 0 0}.fb-active .fb-end{align-items:stretch;flex-direction:column;gap:5px;padding:8px 0}}
@media print{
.fb-info,.fb-card{font-size:12px}.fb-info p,.fb-card [data-fb],.fb-info [data-fb],.fb-active .fb-end{display:none}
.fb-card label,.fb-info label{font-size:11px;break-inside:avoid}
.fb-grid,.fb-contact{gap:6px 12px}
.fb-contact{grid-template-columns:1.3fr 1fr 1fr}
.fb-grid{grid-template-columns:1fr 1fr}
.fb-card .fb-decision{display:block;margin:5px 0}
.fb-mirror{display:block;min-height:1.5em;border-bottom:1px solid #b6c6ca;color:#172b3b;white-space:pre-wrap;overflow-wrap:anywhere;font-weight:400}
.fb-card .fb-grid .fb-mirror{min-height:3em}
.fb-card>strong,.fb-info>strong{break-after:avoid}
}`;
function nonceHex(){
 try{
   const bytes=globalThis.crypto.getRandomValues(new Uint8Array(16));
   return Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
 }catch{return ''}
}
function box(key,element){
 return '<label>'+codec.labels[key]+element+'<span class="fb-mirror"></span></label>';
}
function contact(key){
 return box(key,'<input type="'+(key==='date'?'date':'text')+'" data-fb="'+key+'" autocomplete="off" spellcheck="false"'+
   (key==='date'?'':' maxlength="'+codec.limits[key]+'"')+'>');
}
const hints={deviation:'如有条件或无法满足，请写明差异和建议改法',impact:'费用变化、计价单位、交期变化及前提',evidence:'请填报告、试样或附件编号，附件另交',next:'待核实时必填，建议写明负责人及回复日期'};
const questions=codec.fields.map(k=>box(k,'<textarea data-fb="'+k+'" rows="2" maxlength="'+codec.limits[k]+
  '" placeholder="'+hints[k]+'" autocomplete="off" spellcheck="false"></textarea>')).join('');
const select='<label class="fb-decision">可行性<select data-fb="decision" autocomplete="off"><option value="">选择结论</option>'+
  codec.decisions.map(s=>'<option>'+s+'</option>').join('')+'</select><span class="fb-mirror"></span></label>';
const paper='<p class="fb-paper">回复人及日期　________________　　证据编号　________________<br>可行性与偏差　____________________________________________<br>费用、交期与下一步　______________________________________</p>';
export function feedbackBlocks(entries,meta,previewOrigin){
 // Never serialize the notes, metadata or their contents. Token and share
 // are the only properties that this adapter is allowed to read.
 const slots=entries.map(n=>n?.share===true?{token:n.token}:null);
 const shared=slots.filter(Boolean).map(n=>n.token);
 const capable=shared.length>0&&shared.every(codec.tokenOk)&&new Set(shared).size===shared.length;
 const nonce=capable?nonceHex():'';
 const sections=slots.map(n=>{
   if(!n)return '';
   if(!nonce)return paper;
   return paper+'<div class="fb-card" data-token="'+n.token+'"><strong>供应商回复</strong>'+select+
    '<div class="fb-grid">'+questions+'</div></div>';
 });
 if(!nonce)return {style:'',header:'',sections,tail:'',nonce:''};
 const header='<p class="fb-paper">可打印后手写回复。请用浏览器单独打开下载的 HTML 填写并生成回复文件。</p>'+
  '<div class="fb-info"><strong>离线回填</strong><p>可分批回复，未填写的条目会跳过。填写后请在页尾下载 JSON，关闭或刷新前先留存。回复只含下方填写的信息与条目标识，不附模型、截图或凭证，不会自动发送。</p>'+
  '<div class="fb-contact">'+['supplier','contact','date'].map(contact).join('')+'</div></div>';
 // Only the viewer's sandbox preview sends a download request, to its
 // specific loopback parent. Exported files contain only the Blob path.
 const relay=/^http:\/\/127\.0\.0\.1:\d+$/.test(previewOrigin)?',function(data){window.parent.postMessage(data,'+JSON.stringify(previewOrigin)+')}':'';
 const tail='<div class="fb-end"><p id="fb-status" role="status" aria-live="polite"></p>'+
   '<button type="button" id="fb-download">下载回复 JSON</button></div>'+
   '<script nonce="'+nonce+'">('+offlineReply.toString()+')(('+replyCodec.toString()+')("'+feedbackSchema+'")'+relay+');</script>';
 return {style,header,sections,tail,nonce};
}
