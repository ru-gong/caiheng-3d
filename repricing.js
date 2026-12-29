import {snapshot,newCase,exercise,evaluate,partSummary,priceUnits,ownership,
  claimUnits,weightModes,taxModes,titles,textLimits,priceRecovery,cash,decimalText} from './repricing-core.js';
import {esc,resultPanel,internalHTML,massSource,rule} from './repricing-output.js';

const button=(action,label,cls='',extra='')=>'<button type="button" class="'+cls+'" data-rp-action="'+action+'" '+extra+'>'+esc(label)+'</button>';
const role=k=>'data-rp-role="'+k+'"';
const spec={
 net:'实称或估算',feed:'净领用量',scrap:'可出售净量',share:'0–100',good:'合格产出',qty:'合格组',
 request:'如 +0.80 或 -0.30',caseName:'供方简称 · 版次',grade:'牌号 / 状态',process:'如挤压后机加',
 oldTime:'如上次议价月',newTime:'如本次询价月',source:'两期指数来源、区间、升贴水与回收价依据',
 record:'生产批次、称重与退库、废料结算、分成条款及待补凭证'
};
const selects={basis:weightModes,owner:ownership,rawUnit:priceUnits,saleUnit:priceUnits,
 rawMode:taxModes,saleMode:taxModes,requestMode:taxModes,requestUnit:claimUnits};
function control(f,k){
 const value=f[k],attrs='data-rp-field="'+k+'" aria-label="'+titles[k]+'"';
 const opts=selects[k];
 if(opts)return '<select '+attrs+'>'+Object.entries(opts).map(([key,label])=>
  '<option value="'+key+'"'+(key===value?' selected':'')+'>'+esc(label)+'</option>').join('')+'</select>';
 const text=Object.hasOwn(textLimits,k);
 const placeholder=spec[k]||(k.endsWith('Rate')?'%':'待填');
 const ext=text?' maxlength="'+textLimits[k]+'"':k==='request'?'':' inputmode="'+(['qty','good'].includes(k)?'numeric':'decimal')+'"';
 const common=attrs+' placeholder="'+esc(placeholder)+'" autocomplete="off" spellcheck="false"'+ext;
 if(k==='source'||k==='record')
  return '<textarea '+common+' rows="'+(k==='source'?2:3)+'">'+esc(value)+'</textarea>';
 return '<input type="text" '+common+(text?'':' class="rp-num"')+' value="'+esc(value)+'">';
}
const field=(f,k,label=titles[k],cls='',extra='')=>'<label class="rp-field '+cls+'" '+extra+'><span>'+esc(label)+'</span>'+control(f,k)+'</label>';
const section=(num,label,more='')=>'<div class="rp-section"><b><i>'+num+'</i>'+label+'</b>'+more+'</div>';
function priceLine(f,k){
 const name=k==='raw'?'原料':'废料';
 return '<div class="rp-index" '+role(k+'Line')+'><div class="rp-pair"><strong>'+name+'</strong>'+
  control(f,k+'Old')+control(f,k+'New')+control(f,k+'Unit')+control(f,k+'Mode')+'</div>'+
  '<div class="rp-pair rp-tax" '+role(k+'Tax')+'><span>税率 %</span>'+control(f,k+'OldRate')+control(f,k+'NewRate')+
  button('same-'+k,'新税率同前','rp-link')+'</div></div>';
}
function editor(f){
 return '<section>'+section('01','每组合格品用量','<span>投料已含生产损耗</span>')+
  '<div class="rp-fields rp-weigh" '+role('weigh')+'>'+field(f,'net','净重 · g / 组')+field(f,'feed','实际投料')+
   field(f,'basis','投料与回收单位')+field(f,'good','实绩合格组数','',role('good'))+'</div>'+
  '<div class="rp-origin"><span '+role('mass-note')+'></span>'+button('mass','取侧栏净重','rp-link')+'</div>'+
  '<div class="rp-fields rp-recycle" '+role('recycle')+'>'+field(f,'owner','废料归属与抵扣方式')+
   field(f,'scrap','可回收量','',role('scrap'))+field(f,'share','冲减比例 %','',role('share'))+'</div>'+
  '<p class="rp-note">按领料减退库，内部回用不重复计入。<span '+role('rule')+'></span></p></section>'+
  '<section>'+section('02','原料与回收价','<span>两期同牌号、同口径</span>')+
  '<div class="rp-pair rp-labels" aria-hidden="true"><span>品项</span><span>旧价</span><span>新价</span><span>单位</span><span>税价</span></div>'+
  priceLine(f,'raw')+priceLine(f,'sale')+
  '<p class="rp-note" '+role('normalized')+'></p></section>'+
  '<section>'+section('03','供方要求','<span>涨填正、降填负，不调填 0</span>')+
  '<div class="rp-fields rp-claim">'+field(f,'request','要求变动额')+field(f,'requestUnit','单位')+
   field(f,'requestMode','税价')+field(f,'qty','本次调价组数')+'</div>'+
  '<div class="rp-vat" '+role('requestTax')+'>'+field(f,'requestRate','成品税率 %')+
   '<p class="rp-note">仅限新旧成品同税率。若不同，请先分别除税，再填未税差额。</p></div></section>'+
  '<details class="rp-evidence" '+role('evidence')+'><summary>采价区间与凭证 <span '+role('proof')+'></span></summary>'+
  '<div class="rp-fields rp-parts">'+field(f,'caseName')+field(f,'grade')+field(f,'process')+'</div>'+
  '<div class="rp-fields rp-terms">'+field(f,'oldTime')+field(f,'newTime')+'</div>'+
  field(f,'source')+field(f,'record')+'</details>';
}
function shell(base,f){
 const source=partSummary(base);
 const detail=base.demo?'可修改体验，退出示例后恢复实际录入。':
  [base.process,base.material||'材料待核',base.range||'只看已选实例'].filter(Boolean).join(' · ');
 return '<div class="rp-shell"><div class="rp-top"><div class="rp-title"><h2>原料调价核对</h2>'+
  '<span class="rp-tag">'+(base.demo?'虚构演练':'仅内部')+'</span></div><div class="rp-actions">'+
  button('demo',base.demo?'返回实际核对':'试用示例','rp-link')+'<a href="./repricing-guide.html" target="_blank" rel="noopener noreferrer">指南 ↗</a>'+
  button('html','存内部 HTML','rp-primary')+button('close','×','rp-close','aria-label="关闭调价核对"')+'</div></div>'+
  '<div class="rp-scope'+(base.demo?' rp-sample':'')+'"><b title="'+esc(source)+'">'+esc(source)+'</b>'+
   '<span title="'+esc(detail)+'">'+esc(detail)+'</span></div>'+
  '<div class="rp-work" '+role('work')+'><div class="rp-editor" '+role('editor')+' tabindex="-1">'+
   (base.warnings.length?'<div class="rp-caution">'+base.warnings.map(esc).join(' ')+'</div>':'')+
   editor(f)+'<div class="rp-local">仅供核价。录入不会写入主评审底稿，关闭前请存内部 HTML。</div></div>'+
   '<div class="rp-result" '+role('result')+' tabindex="-1"></div></div>'+
  '<div class="rp-footer"><div class="rp-status" aria-live="polite"><strong '+role('status')+'></strong><span '+role('message')+'></span></div>'+
  button('locate','定位','rp-link')+button('jump','看结果 ↓','rp-jump')+'</div>'+
  '<div class="rp-confirm" '+role('confirm')+' hidden><span>关闭将清空未留存的实际录入。可先存内部 HTML。</span>'+
   button('back','继续核对','rp-link')+button('leave','放弃并关闭','rp-danger')+'</div></div>';
}
function download(el,content,name){
 const blob=new Blob([content],{type:'text/html;charset=utf-8'});
 const a=document.createElement('a');
 const url=URL.createObjectURL(blob);
 try{
  a.href=url;a.download=name;a.hidden=true;el.append(a);a.click();
 }finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500)}
}

export function openRepricing({model,selection,cost,notify=()=>{}}={}){
 const other=document.querySelector('dialog.rp-dialog[open]');
 if(other){other.focus();return}
 const options={model,selection:Array.from(selection||[]),cost};
 let base;
 try{base=snapshot(options)}catch(e){notify(e.message);return}
 const actual={base,data:newCase(base)};
 let active=actual,dirty=false,ask=false,next=null,waiting=null;
 const touched=new Set();
 const el=document.createElement('dialog');
 el.className='rp-dialog';el.setAttribute('aria-label','原料调价核对');
 const find=key=>el.querySelector('[data-rp-role="'+key+'"]');
 const action=key=>el.querySelector('[data-rp-action="'+key+'"]');
 const input=key=>el.querySelector('[data-rp-field="'+key+'"]');
 const show=(key,ok)=>{find(key).hidden=!ok};
 function close(){clearTimeout(waiting);el.close();el.remove()}
 function confirm(on){
  ask=on;show('confirm',on);
  if(on)action('back').focus();
 }
 function exit(){
  if(ask){confirm(false);return}
  if(dirty){
   if(active!==actual){active=actual;layout()}
   confirm(true);return
  }
  close();
 }
 function message(text,bad=false){
  find('message').textContent=text;
  find('message').title=text;
  find('status').parentElement.classList.toggle('rp-bad',bad);
 }
 function sync(){
  const {base:b,data:f}=active;
  const r=evaluate(f,b);
  show('good',f.basis==='lot');
  find('weigh').classList.toggle('rp-batch',f.basis==='lot');
  const withScrap=!!f.owner&&f.owner!=='none';
  show('scrap',withScrap);show('share',f.owner==='split');
  find('recycle').classList.toggle('rp-only',!withScrap);
  find('recycle').classList.toggle('rp-split',f.owner==='split');
  find('rule').textContent=rule(f.owner);
  show('saleLine',priceRecovery(f.owner));
  for(const kind of ['raw','sale'])show(kind+'Tax',f[kind+'Mode']==='gross');
  const converted=[];
  for(const [label,prices] of [['原料',r.raw],['废料',r.sale]]){
   if(prices?.delta)converted.push(label+' '+decimalText(prices.old)+' → '+decimalText(prices.current));
  }
  find('normalized').textContent=converted.length?'折未税元/kg　'+converted.join('　·　'):'含税时分别填两期税率。回收价按可结算净重计。';
  show('requestTax',f.requestMode==='gross');
  action('mass').hidden=b.demo||!!(b.mass&&f.netSource==='side'&&f.net===b.mass);
  action('mass').textContent=b.mass?'取侧栏 '+b.mass+' g':'刷新侧栏净重';
  find('mass-note').textContent=!f.net&&b.issue?b.issue:massSource(b,f);
  find('proof').textContent=r.proof.length?'待补 '+r.proof.length+' 项':'已填 · 待核实';
  find('result').innerHTML=resultPanel(f,r);
  const incorrect=new Set(r.issues.map(i=>i.key));
  for(const node of el.querySelectorAll('[data-rp-field]'))node.setAttribute('aria-invalid',String(incorrect.has(node.dataset.rpField)));
  const first=[...r.issues,...r.missing];
  const todo=first.length?first:r.proof;next=todo[0];
  find('status').textContent=r.status;
  action('locate').hidden=!next;
  const done=r.totals.gap?'本批差额 '+cash(r.totals.gap,true)+' 元 · 仅内部留存':'按未税口径核对';
  message(next?next.msg+(todo.length>1?' · 另有 '+(todo.length-1)+' 项':''):done,!!r.issues.length);
 }
 function layout(){
  ask=false;el.innerHTML=shell(active.base,active.data);sync();
 }
 function update(e){
  const node=e.target,k=node?.dataset?.rpField;
  if(!k||!Object.hasOwn(titles,k))return;
  const f=active.data;
  if(e.type==='change'&&f[k]===node.value)return;
  f[k]=node.value;
  if(k==='net')f.netSource='manual';
  if(active===actual){dirty=true;touched.add(k)}
  if(ask)confirm(false);
  sync();
  if(k==='basis'||k.endsWith('Unit'))message('按新单位解释原数字，未自动换算。请复核录入值。');
 }
 function scrollTo(node){
  node?.scrollIntoView?.({block:'nearest'});
  node?.focus?.({preventScroll:true});
 }
 function refresh(){
  const b=snapshot(options),f=actual.data,prior=actual.base;
  if(!b.mass){message(b.issue||'净重尚不可用，请手填。',true);return}
  if(f.grade===prior.material)f.grade=b.material;
  if(f.process===prior.process)f.process=b.process;
  actual.base=b;f.net=b.mass;f.netSource='side';dirty=true;
  layout();message('已取当前侧栏净重，请核对材料与密度。');
 }
 // The selection may be opened before its geometry worker has returned.
 // Never destroy a partially edited form, active IME composition or export.
 function awaitWeight(remaining=30){
  if(!el.open||!remaining||active!==actual||touched.size||actual.base.mass)return;
  if(el.contains(document.activeElement)&&document.activeElement.matches('input,select,textarea'))return;
  try{
   if(cost.report()?.pending){waiting=setTimeout(()=>awaitWeight(remaining-1),300);return}
   const b=snapshot(options);
   actual.base=b;actual.data=newCase(b);layout();
  }catch{message('侧栏核对未完成，可手填实称净重。',true)}
 }
 function exportReport(){
  const {data,base:b}=active;
  clearTimeout(waiting);
  const stamp=new Date();
  download(el,internalHTML(data,b,stamp),(b.demo?'虚构演练-':'')+'原料调价核对-仅内部-'+
    stamp.toISOString().replace(/[-:]/g,'').slice(0,15)+'Z.html');
  if(active===actual)dirty=false;
  confirm(false);message('已请求下载内部 HTML，请检查文件后再关闭。');
 }
 el.addEventListener('input',update);
 el.addEventListener('change',update);
 el.addEventListener('keydown',e=>e.stopPropagation());
 el.addEventListener('click',e=>{
  const a=e.target.closest?.('[data-rp-action]');
  if(!a)return;
  const act=a.dataset.rpAction;
  try{
   if(act==='close')exit();
   else if(act==='leave')close();
   else if(act==='back')confirm(false);
   else if(act==='html')exportReport();
   else if(act==='mass'&&active===actual)refresh();
   else if(act==='demo'){
    active=active===actual?exercise():actual;layout();
   }else if(act==='locate'&&next){
    const node=input(next.key);
    if(node?.closest('details'))find('evidence').open=true;
    scrollTo(node);
   }else if(act==='jump'){
    const up=find('result').getBoundingClientRect().top<=find('work').getBoundingClientRect().top+18;
    const node=find(up?'editor':'result');
    node.scrollIntoView?.({block:'start'});node.focus({preventScroll:true});
    a.textContent=up?'看结果 ↓':'回录入 ↑';
   }else if(act==='same-raw'||act==='same-sale'){
    const kind=act.slice(5),src=input(kind+'OldRate'),dest=input(kind+'NewRate');
    if(!src.value.trim()||src.getAttribute('aria-invalid')==='true'){scrollTo(src);message('请先填写旧税率。',true);return}
    dest.value=src.value;update({target:dest});
   }
  }catch(err){message('操作未完成。'+err.message,true)}
 });
 el.addEventListener('cancel',e=>{e.preventDefault();exit()});
 el.addEventListener('close',()=>{clearTimeout(waiting);el.remove()},{once:true});
 try{
  layout();document.body.append(el);el.showModal();
  if(base.pending&&!base.mass)waiting=setTimeout(awaitWeight,180);
 }
 catch(e){el.remove();notify('无法打开调价核对。'+e.message)}
}
