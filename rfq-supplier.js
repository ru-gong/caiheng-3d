import {createRfqCodec,rfqCodec as codec} from './rfq-codec.js';
import {esc} from './offer-output.js';

// No imports, host callbacks, browser storage or remote requests in this function.
// It runs in the single-file offline page with the approved public packet only.
function fillQuote(c,packet){
 const get=k=>document.getElementById(k),one=(s,parent=document)=>parent.querySelector(s);
 const input=k=>one('[data-field="'+k+'"]');
 const value=k=>input(k).value.trim();
 const status=get('status'),rows=get('levels'),preview=get('preview');
 let prepared=null,dirty=false;
 // Warn on an accidental close only in the standalone page. The sandboxed
 // buyer preview must never hold up the surrounding viewer.
 if(window.self===window.top)window.addEventListener('beforeunload',event=>{
  if(dirty){event.preventDefault();event.returnValue=''}
 });
 function message(text,bad=false){
  status.textContent=text;status.classList.toggle('error',bad);
 }
 function invalidate(){
  prepared=null;preview.hidden=true;get('approved').checked=false;get('save').disabled=true;
  document.body.classList.remove('verified');
  for(const field of document.querySelectorAll('[aria-invalid=true]'))field.removeAttribute('aria-invalid');
  message('在本机填写。关闭前请完成核对并下载回执。');
 }
 function show(k,visible){
  const box=document.querySelector('[data-show="'+k+'"]');
  box.hidden=!visible;
  for(const el of box.querySelectorAll('input,textarea,select'))el.disabled=!visible;
 }
 function update(){
  show('deviation',value('scope')==='deviation');
  show('pass',value('quality')==='delivered');
  const transport=+value('freight')>0;
  show('freightTax',transport);show('freightRate',transport&&value('freightTax')==='custom');
  for(const k of ['mold','gauge']){
   const mode=value(k);
   show(k+'Money',mode==='extra'||mode==='cap');show(k+'End',mode==='cap');
   get(k+'Price').textContent=mode==='extra'?'单列总额 · 元':'每单位已含摊额 · 元';
  }
  const tax=c.options.taxMode[value('taxMode')];
  get('money-basis').textContent=tax?'金额统一按人民币'+tax+'填写':'请先确认含税或未税';
 }
 function renumber(){
  Array.from(rows.children).forEach((tr,i)=>{
   one('th',tr).textContent=i+1;
   for(const k of ['from','unit']){
    const el=one('[data-tier="'+k+'"]',tr);
    el.setAttribute('aria-label','第 '+(i+1)+' 阶'+(k==='from'?'起订数量':'单价'));
    el.dataset.field=k+'-'+i;
   }
   one('button',tr).disabled=rows.children.length===1;
  });
  get('more').disabled=rows.children.length>=10;
 }
 function add(from=''){
  const row=get('level').content.cloneNode(true);
  one('[data-tier="from"]',row).value=from;
  rows.append(row);renumber();
 }
 function collect(id){
  const quote={},detail={};
  for(const k of c.quoteKeys)if(k!=='tiers')quote[k]=input(k).disabled?'':value(k);
  quote.tiers=Array.from(rows.children,(_,i)=>({from:value('from-'+i),unit:value('unit-'+i)}));
  for(const k of ['deviation','evidence','answer'])detail[k]=input(k).disabled?'':value(k);
  return {schema:c.schema,id,token:packet.token,request:packet.request,quote,detail};
 }
 function summarise(data){
  const box=get('checks'),q=data.quote,d=data.detail;
  const form=(k)=>c.options[k]?.[q[k]]||q[k];
  box.replaceChildren();
  function pair(label,detail){
   const t=document.createElement('dt'),v=document.createElement('dd');t.textContent=label;v.textContent=detail;
   box.append(t,v);
  }
  pair('供方与方案',q.supplier+'　'+q.code+'　凭证 '+q.source);
  pair('报价日期与有效期',q.quoted+'　至　'+q.valid);
  pair('工艺路线',q.process);pair('供货范围',form('scope')+(d.deviation?'　'+d.deviation:''));
  pair('交付和付款',q.terms);
  pair('计价',packet.request.unit+'　人民币'+form('taxMode')+'　货物税率 '+q.tax+'%');
  pair('起订与整包','起订 '+q.moq+'　整包倍数 '+q.multiple);
  pair('阶梯报价',q.tiers.map(t=>t.from+' 起　'+t.unit+' 元').join('\n'));
  pair('包装与运费','包装 '+q.pack+' 元 / 计价单位，运费 '+q.freight+' 元 / 批'+(+q.freight?'，运费税率 '+(q.freightTax==='same'?q.tax:q.freightRate)+'%':''));
  for(const k of ['mold','gauge']){
   const mode=q[k];
   pair(c.labels[k],form(k)+(mode==='extra'?'　'+q[k+'Money']+' 元':mode==='cap'?'　每单位 '+q[k+'Money']+' 元，累计 '+q[k+'End']+' 后止摊':''));
  }
  pair('打样与量产','打样费 '+q.sample+' 元，样件 '+q.sampleDays+' 天，量产 '+q.leadDays+' 天');
  pair('质量结算',form('quality')+(q.pass?'　预计合格率 '+q.pass+'%':''));
  pair('验证证据',d.evidence);pair('风险与对策',q.risk);if(d.answer)pair('问题回复',d.answer);
  const flags=c.alerts(data);
  get('caution').hidden=!flags.length;get('caution').textContent=flags.join('\n');
 }
 function review(){
  invalidate();update();
  try{
   const data=c.check(collect(c.randomId()));
   summarise(data);prepared=data;preview.hidden=false;document.body.classList.add('verified');
   message('请核对全部回执内容。确认后可下载 JSON，另行交给采购。');
   preview.scrollIntoView({block:'start'});
  }catch(e){
   const field=e.field&&input(e.field);
   if(field){field.setAttribute('aria-invalid','true');field.focus();field.scrollIntoView({block:'center'})}
   message(e.message||'请核对填写内容。',true);
  }
 }
 function save(){
  if(!prepared||!get('approved').checked)return;
  update();
  if(JSON.stringify(collect(prepared.id))!==JSON.stringify(prepared)){
   invalidate();message('内容已变更，请重新核对后再下载。',true);return;
  }
  try{
   c.check(prepared);
   const blob=new Blob([JSON.stringify(prepared,null,2)],{type:'application/json;charset=utf-8'});
   const url=URL.createObjectURL(blob);
   try{
    const a=document.createElement('a');a.href=url;
    a.download='报价回执_'+packet.token.slice(0,8)+'_'+prepared.id.slice(0,8)+'.json';
    document.body.append(a);a.click();a.remove();
   }finally{setTimeout(()=>URL.revokeObjectURL(url),8000)}
   dirty=false;
   message('已请求下载报价回执。请核对下载目录，把原始 JSON 文件单独交给采购。');
  }catch(e){message('未能生成文件，请检查本机下载权限。',true)}
 }
 get('inputs').addEventListener('input',()=>{dirty=true;invalidate();update()});
 get('inputs').addEventListener('change',e=>{
  dirty=true;
  const key=e.target.dataset.field;
  if(key==='mold'||key==='gauge'){
   input(key+'Money').value='';input(key+'End').value='';
  }
  invalidate();update();
 });
 get('more').onclick=()=>{if(rows.children.length<10){dirty=true;invalidate();add();input('from-'+(rows.children.length-1)).focus()}};
 get('first').onclick=()=>{
  if(!value('moq')){input('moq').focus();message('请先填写起订量。',true);return}
  dirty=true;invalidate();input('from-0').value=value('moq');
 };
 rows.onclick=e=>{
  const b=e.target.closest('button');if(!b||rows.children.length<=1)return;
  dirty=true;b.closest('tr').remove();renumber();invalidate();
 };
 get('review').onclick=review;
 get('approved').onchange=e=>{get('save').disabled=!(prepared&&e.target.checked)};
 get('save').onclick=save;
 get('print').onclick=()=>window.print();
 get('edit').onclick=()=>get('inputs').scrollIntoView({block:'start'});
 for(const size of packet.request.quantities)add(size);
 update();invalidate();
}

const publicCss=`
:root{color-scheme:light;--green:#08796e;--ink:#182e3b;--line:#dae5e9;--sub:#536c7b}
*{box-sizing:border-box}
body{margin:0;background:#f3f7f8;color:var(--ink);font:15px/1.62 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
main{margin:24px auto 0;padding:0 20px;max-width:1000px}
header,section{background:white;border:1px solid var(--line);border-radius:12px;margin:12px 0;padding:24px 30px}
header{border-top:4px solid var(--green)}
.top,.row,.bottom,footer{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.top{justify-content:space-between;color:var(--green);font-size:13px;font-weight:630}
h1,h2,p,dl{margin:0}
h1{font-size:27px;line-height:1.35;margin:9px 0}
h2{font-size:19px;display:flex;align-items:center;gap:9px;margin-bottom:13px}
h2 span{color:var(--green);font-size:15px}
b,strong{font-weight:620}
h1,p,dd,dt,small,label,span{overflow-wrap:anywhere}
p,small{color:var(--sub);font-size:13px;line-height:1.65}
p{margin:7px 0}
dl{display:grid;grid-template-columns:minmax(130px,22%) 1fr;font-size:14px;margin-top:14px}
dd,dt{margin:0;padding:8px 10px;border-top:1px solid #e4ebed;white-space:pre-wrap}
dt{font-weight:540;color:#48616e;background:#f7f9fa}
dl b{color:#17675e}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:13px 15px}
.wide{grid-column:1/-1}
label{display:flex;flex-direction:column;gap:5px;font-size:13px;color:#385361}
label>span{font-weight:570}
input,select,textarea,button{font:inherit;line-height:1.5;min-width:0}
input:not([type=checkbox]),select,textarea{background:#fff;color:var(--ink);border:1px solid #cad9df;border-radius:6px;padding:8px 9px;width:100%;font-size:14px}
textarea{resize:vertical;min-height:66px}
input:focus-visible,textarea:focus-visible,button:focus-visible,select:focus-visible{outline:2px solid #119580;outline-offset:1px}
[aria-invalid=true]{border-color:#b7512b!important;background:#fff8f1!important}
button{cursor:pointer;border-radius:6px;border:1px solid #cddce1;color:#24515c;background:#fff;padding:7px 13px;font-size:13px;font-weight:550}
button:hover{background:#eaf6f2}
button.primary{background:#08796e;color:white;border-color:#08796e;padding:9px 20px;font-size:14px}
button.primary:hover{background:#066e64}
button:disabled{cursor:default;opacity:.46}
.row{margin:10px 0;justify-content:space-between}
.row strong{font-size:14px;color:var(--green)}
table{table-layout:fixed;width:100%;border-collapse:collapse;margin:10px 0}
th,td{padding:6px 7px;text-align:left;border-bottom:1px solid #e3ebed;font-size:13px}
th{color:var(--sub);font-weight:560}
thead th{background:#f3f7f9}
th:first-child{width:10%}
th:last-child{width:74px}
td button{border:none;padding:5px}
sub{font-size:11px;color:var(--sub)}
footer{padding:14px 0 22px;justify-content:space-between}
.warn,.error{color:#90511d}
.warn{background:#fff7e9;border-left:3px solid #cd8d3f;padding:9px 13px;white-space:pre-line;font-size:14px;margin:14px 0}
.checkbox{display:flex;gap:8px;align-items:flex-start;flex-direction:row;margin:16px 0}
input[type=checkbox]{width:16px;height:16px;flex:none;accent-color:var(--green)}
.bottom{position:sticky;bottom:0;background:white;border-top:1px solid var(--line);padding:11px 16px;margin:0 auto;justify-content:space-between;font-size:13px;max-width:1000px;box-shadow:0 -4px 15px #28425409}
.bottom span{flex:1;min-width:160px}
[hidden]{display:none!important}
#preview{scroll-margin:15px}
@media(max-width:700px){
 main{margin-top:10px;padding:0 10px}
 section,header{padding:16px;border-radius:8px}
 h1{font-size:22px}h2{font-size:16px}
 .grid{grid-template-columns:1fr 1fr;gap:10px}
 dl{grid-template-columns:32% 1fr;font-size:13px}
 dd,dt{padding:7px}
 .bottom{padding:9px 10px}
 .bottom span{font-size:12px}
 th,td{padding:5px 3px}
 th:first-child{width:11%}th:last-child{width:48px}
 td input{padding-inline:5px!important}
}
@media(max-width:430px){.grid{grid-template-columns:1fr}.row button{padding:6px 9px}}
@media print{
 @page{size:A4;margin:13mm}
 body,main{margin:0;padding:0;background:white;color:#172b3b}
 section,header{padding:10px 0;margin:0;border:0}
 h1{font-size:18pt}h2{font-size:14pt}
 .verified #inputs,.bottom,.checkbox,button,footer{display:none!important}
 dl{grid-template-columns:24% 1fr;font-size:10pt}
 dt,dd{border-top:1px solid #ccd8dd;padding:5px;break-inside:avoid}
 .warn,p{font-size:9pt}
}
`;

const json=v=>JSON.stringify(v).replace(/[<>&\u2028\u2029]/g,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
function control(key,{title,wide=false,area=false,example='',conditional=false,date=false,labelId=''}={}){
 const prompt=title||codec.labels[key];
 const chars=codec.lengths[key]||32;
 const attr='data-field="'+key+'" autocomplete="off" maxlength="'+chars+'" placeholder="'+esc(example)+'"';
 const options=codec.options[key];
 const widget=options?'<select '+attr+'><option value="">请选择</option>'+
  Object.entries(options).map(([v,t])=>'<option value="'+v+'">'+esc(t)+'</option>').join('')+'</select>':
  area?'<textarea rows="2" '+attr+'></textarea>':'<input type="'+(date?'date':'text')+'" '+attr+(!date&&chars===32?' inputmode="decimal"':'')+'>';
 return '<label'+(wide?' class="wide"':'')+(conditional?' data-show="'+key+'" hidden':'')+'><span'+(labelId?' id="'+labelId+'"':'')+'>'+esc(prompt)+'</span>'+widget+'</label>';
}
const fee=k=>control(k)+control(k+'Money',{title:'金额 · 元',conditional:true,labelId:k+'Price'})+
 control(k+'End',{title:'累计止摊数量',conditional:true});
export function supplierHTML(packet,preview=false){
 const c=codec;
 c.packet(packet);
 const {token,request:r}=packet;
 const nonce=c.randomId();
 const detail=[['采购规格',r.spec],['公开版次',r.version],['计价单位',r.unit],['合格需求量',r.quantities.join('　/　')],
  ['交付范围',r.delivery],...(r.questions?[['采购问题',r.questions]]:[]),['截止 · 北京时间',r.deadline.replace('T',' ')]];
 const validation=control('evidence',{wide:true,area:true,example:'关键尺寸、验收标准、首件验证、材质报告或待补证据及日期'})+
  control('risk',{wide:true,area:true,example:'外观、装配、耐久或交期风险，以及验证计划和处理责任'})+
  control('answer',{wide:true,area:true,title:'采购问题回复'+(r.questions?'':'（可选）'),example:'逐条说明依据、偏差、费用影响和建议'});
 const script='('+fillQuote.toString()+')(('+createRfqCodec.toString()+')(),'+json(packet)+');';
 return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'">
<title>采购询价单 · 离线报价</title><style>${publicCss}</style></head>
<body><main><header>
 <div class="top"><span>采购询价单　/　供方填写</span><span>询价标识　${token.slice(0,12)}</span></div>
 <h1>请按本轮交付范围报价</h1>
 <p>本页可在本机离线填写。每个方案单独下载一份报价回执，按约定方式交给采购。页面不会自动保存或上传。</p>
 <dl>${detail.map(([k,v])=>'<dt>'+k+'</dt><dd>'+esc(v)+'</dd>').join('')}</dl>
 <p>所有数量以本页的计价单位为准，每档为独立整批需求。请说明可交付范围及偏差。询价用于方案评估，不构成下单承诺。</p>
 ${preview?'<p class="warn">采购预览 · 请在下载后的独立文件中填写和保存。</p>':''}
</header><noscript><p class="warn">请在支持 JavaScript 的浏览器中打开此文件，才能核对并生成回执。</p></noscript>
<div id="inputs" spellcheck="false">
<section><h2><span>01</span> 报价身份和范围</h2><div class="grid">
 ${control('supplier')}${control('code',{example:'每份方案使用独立编号'})}${control('source')}
 ${control('quoted',{date:true})}${control('valid',{date:true})}${control('scope')}
 ${control('deviation',{wide:true,area:true,conditional:true,example:'请列出版本、材料、交付或验收偏差及替代方案'})}
 ${control('process',{wide:true})}
 ${control('terms',{wide:true,example:'交货地、结算和账期、交期起算点、样品数量及费用边界'})}
</div></section>
<section><h2><span>02</span> 税价和阶梯</h2>
 <p>金额用人民币填写。货款、包装、运费、打样及工装均采用同一含税或未税口径。税率填写百分数的数值。不使用千位分隔符。</p>
 <div class="grid">${control('taxMode')}${control('tax',{title:'货物税率 · %'})}${control('moq',{title:'起订量 · MOQ'})}
 ${control('multiple',{title:'整包倍数',example:'无整包限制请填 1'})}${control('quality')}${control('pass',{title:'预计合格率 · %',conditional:true})}</div>
 <div class="row"><strong id="money-basis"></strong><button id="first" type="button">首阶起量采用 MOQ</button></div>
 <p>起量已列出采购所需数量，请按实际报价分档修改。首阶应覆盖起订量，后续依次递增。整批采用该批数量所达到的最高一档单价。</p>
 <table><thead><tr><th>阶</th><th>本档起量</th><th>单价 · 元</th><th>操作</th></tr></thead><tbody id="levels"></tbody></table>
 <template id="level"><tr><th></th><td><input data-tier="from" inputmode="numeric" maxlength="32" autocomplete="off"></td><td><input data-tier="unit" inputmode="decimal" maxlength="32" autocomplete="off"></td><td><button type="button">移除</button></td></tr></template>
 <div class="row"><button id="more" type="button">增加一档</button><small>最多 10 档，单价最多 6 位小数</small></div>
</section>
<section><h2><span>03</span> 包装、运输和一次性费用</h2>
 <p>未另收的包装、运输或打样费请明确填 0。包装费按计价单位填写。整批和单列金额保留至分。</p>
 <div class="grid">${control('pack',{title:'每单位包装费 · 元'})}${control('freight',{title:'整批运费 · 元'})}
 ${control('freightTax',{conditional:true})}${control('freightRate',{title:'运费税率 · %',conditional:true})}</div>
 <p>模具和检具分别说明。单价已含且约定到量降价时，填每单位含在阶梯单价里的摊额和停止摊销的累计数量。单列费用不能重复计入单价。</p>
 <div class="grid">${fee('mold')}</div><p></p><div class="grid">${fee('gauge')}</div>
</section>
<section><h2><span>04</span> 交期、质量与问题回复</h2>
 <div class="grid">${control('sample',{title:'打样总额 · 元'})}${control('sampleDays',{title:'样件周期 · 自然日'})}${control('leadDays',{title:'量产交期 · 自然日'})}
 ${validation}</div>
 <p>无打样要求或无额外周期时请填 0，并在交付条件中说明。计价或交期随批量变化且本表无法完整表达时，请分方案提交。</p>
</section></div>
<section id="preview" hidden><h2>核对本次回执</h2><dl id="checks"></dl><div id="caution" class="warn" hidden></div>
 <label class="checkbox"><input id="approved" type="checkbox">已核对版次、计价单位、税费、交期及风险提示，确认本次填写内容。</label>
 <div class="row"><button id="edit" type="button">返回修改</button><button id="print" type="button">打印核对页</button>
 <button type="button" class="primary" id="save" disabled>下载报价回执 JSON</button></div>
</section>
<footer><small>回执包含本次询价内容和贵方填写的报价。请妥善保管文件，按双方约定交付。</small></footer>
</main><div class="bottom"><span id="status" role="status">正在准备离线表格…</span><button id="review" class="primary" type="button">核对填写内容</button></div>
<script nonce="${nonce}">${script}</script></body></html>`;
}
