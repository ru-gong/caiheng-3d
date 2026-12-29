import {D,label,compare,calculate,deliveryText,moneyNames,feeText,taxes,scopeModes,quality,materialScenario} from './offer-engine.js';

export const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:6});
const currency=new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const perGood=new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:5});
export const num=n=>Number.isFinite(n)?number.format(n):'—';
export const yuan=cent=>!Number.isSafeInteger(cent)?'—':Math.abs(cent)<2**52?'¥'+currency.format(cent/100):
 '¥'+(cent<0?'-':'')+number.format(BigInt(Math.abs(cent))/100n)+'.'+String(BigInt(Math.abs(cent))%100n).padStart(2,'0');
export const unit=n=>!Number.isFinite(n)?'—':n>0&&n<.00001?'< ¥0.00001':'¥'+perGood.format(n);
export const delta=n=>!Number.isFinite(n)?'—':n<0?'−'+yuan(-n):n>0?'+'+yuan(n):'持平';
const filled=v=>String(v??'').trim()||'待核';
const issueText=issues=>issues.map(i=>i.text).join('。');
const tiers=q=>q.tiers.map(t=>filled(t.from)+' 组起，'+filled(t.unit)+' 元/组').join('　');
const freightRate=q=>q.freight.trim()&&Number(q.freight)===0?'未另收':q.freightTax==='custom'?filled(q.freightRate)+'%':q.freightTax==='same'?'同货物':'待核';
const intro='内部比价试算 · 仅用于核价及澄清，未作供应商选择或采购承诺。';
export function status(a,r){
 if(r.error)return r.error;
 return (a.trace?.edited?'采购改值 · ':'')+(r.subcent?'未税货款舍入为零，待核':a.holds.length?'待核 '+a.holds.length+' 项':a.alerts.some(v=>v.key.endsWith('Days'))?'交付晚于目标':'金额口径已齐');
}
export function relative(b,col,i){
 if(i===b.base)return col[i].diff===null?'基准待核':'比较基准';
 return delta(col[i].diff);
}
export function tierText(q){return tiers(q)}
export function opportunityText(r){
 const o=r.opportunity;
 return o?'跨档核对 · 加订 '+num(o.extra)+' 组，按 '+num(o.from)+' 组起的阶梯计 '+num(o.paid)+' 组，未税降至 '+yuan(o.net)+'，少 '+yuan(o.difference)+'，预计余量 '+num(o.over)+' 组。请核实整批运费、库存及保质期。原需求与比较结果保持不变。':'';
}
export function scanText(scan,base){
 if(!scan?.result)return '';
 const {first,lower,sustained,turns,end,start}=scan.result, name=D[scan.index], ref=D[base];
 if(!start)return '在 1 至 '+num(end)+' 组内没有可比较的共同报价。请核对阶梯起量与未税货款是否舍入为零。';
 const out=[name+' 相对 '+ref+'，按未税首单总额逐组比较 '+num(start)+' 至 '+num(end)+' 组'];
 if(first===null)out.push('扫描范围内尚未追平');
 else{
  out.push(num(first)+' 组首次不高于基准');
  if(lower!==first)out.push(lower===null?'本范围仅能持平':num(lower)+' 组首次严格低于基准');
  out.push(sustained===null?scan.result.last?.sign===null?'扫描上限处暂无可比金额':'至上限已再次高于基准':'从 '+num(sustained)+' 组至扫描上限均不高于基准');
 }
 if(turns>1)out.push('价差方向改变 '+turns+' 次，需关注包装倍数与阶梯切换');
 return out.join('。')+'。';
}
export function scanSegments(scan,base){
 const s=scan.result;
 const segments=s.spanCount>8?[...s.spans.slice(0,7),null,s.last]:s.spans;
 return segments.map(span=>{
  if(!span)return '<span>省略 '+(s.spanCount-8)+' 段</span>';
  const result=span.sign===null?'暂无可比金额':span.sign===0?'两者持平':
   (span.sign>0?D[base]:D[scan.index])+' 金额较低';
  return '<span><b>'+num(span.from)+(span.from!==span.to?'–'+num(span.to):'')+' 组</b>　'+result+'</span>';
 }).join('');
}
export function scenarioText(b){
 const result=materialScenario(b);
 if(!result)return '';
 return '按试算面板的显示用量 '+num(result.kg)+' kg/组，原料每千克上涨 '+num(result.shock)+' 元时，投料增加 '+unit(result.unit)+'/组'+
  (result.total!==null?'，主需求增加 '+unit(result.total):'')+'。不含良率修正，不推定供方会按此调价。';
}
export function sensitivity(a,qty){
 if(!qty)return null;
 const lo=Math.max(1,Math.round(qty*.8)),hi=Math.round(qty*1.2);
 const base=calculate(a,qty),low=calculate(a,lo),high=calculate(a,hi);
 return {lo,hi,base,low,high};
}
export const method=[
 '单位为人民币。所选全部实例合为一组，每个数量场景均按全新的一次下单、一批运输测算。各场景独立，起订量、运费与一次费用不跨批累加。',
 '按合格量付费时不再扣良率。按交货量付费时，用需求除以预计合格率并向上取整。再满足起订量，向上取整至整包倍数。预计合格数向下取整，余量不抵成本。',
 '以实付组数选择满足起量的最高阶，整单用该单价。单价应含约定的每组摊额，超过止摊量的部分才扣减。列为单付的模具与检具全额计一次。打样总额也只计一次。',
 '包装按计费组数，运输按整批。运费可另填税率，其他各项采用货物税率及同一种含税或未税口径。按各行原始金额乘或除以 1 加税率，分别四舍五入到分再合计。实际结算按双方确认的票据复核。',
 '已含摊额和到量扣减的影响按同档货款在调整前后各自取分再相减。未税货款舍入为零的批量不作价差和回本判断。',
 '每组未税成本以首单未税总额除以合格需求。价差按本方案减基准，正值为本方案较高。缺报价数据不计算总额。范围、凭证、报价有效期或交期未核齐时，只列可算金额，不给出价差。',
 '交期均从同一约定起算日计自然日，样件和量产分别看，不相加。金额未替交付风险、库存占用、资金成本及停线损失定价。报价以书面范围及有效期为准。'
];

const amountCell=Symbol('amount');
function csvCell(v){
 if(v===undefined||v===null)return '';
 if(typeof v==='object'&&Number.isSafeInteger(v[amountCell])){
  const c=BigInt(v[amountCell]),abs=c<0n?-c:c;
  return (c<0n?'-':'')+String(abs/100n)+'.'+String(abs%100n).padStart(2,'0');
 }
 if(typeof v==='number')return Number.isFinite(v)?String(v):'';
 let s=String(v).replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff]/g,' ').trim();
 if(/^[=+@\-＝＋＠－]/.test(s)||/^0\d+$/.test(s)||/^\d{15,}$/.test(s))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
}
const cash=value=>Number.isSafeInteger(value)?{[amountCell]:value}:null;
function memberRanges(ids){
 // Instance IDs are ordered and unique. Compress long consecutive runs
 // and signal omission before a spreadsheet can truncate a large cell.
 let out='';
 for(let i=0;i<ids.length;i++){
  const start=ids[i];
  while(i+1<ids.length&&ids[i+1]===ids[i]+1)i++;
  if(out.length>32000)return out+' … 部分省略，完整成员见打印版 HTML';
  out+=(out?'、':'')+'#'+start+(ids[i]===start?'':' 至 #'+ids[i]);
 }
 return out;
}
export function offerCSV(book,{demo=false,scan=null}={}){
 const {columns,audits}=compare(book);
 const lines=[];
 const text=demo?'虚构示例 · 内部比价':'内部比价 · 待评审';
 const members=demo?'':memberRanges(book.ids);
 const header=['用途','比价组','实例数','计价范围和版次','比价日期','基准','代号','方案编号','供应商','工艺','需求组','计费组','预计合格组','预计余量组','适用阶梯起量','原报单价 元',
  '未税总额 元','含税总额 元','每需求组未税 元','较基准未税差额 元','单付及打样未税 元','单价内已知摊额未税 元','到量后扣减未税 元',
  ...moneyNames.map(k=>k+'未税 元'),...moneyNames.map(k=>k+'含税 元'),'结算依据','预计合格率 %','MOQ','整包倍数','税价','税率 %','包装单费 元','运费总额 元','运费税率',
  '模具','检具','打样总额 元','全部单价阶梯','范围核对','凭证','报价日','有效至','付款和交货','样件目标 天','样件交期 天','量产目标 天','量产交期 天',
  '当前状态','费用缺项','口径待核','履约提醒','待办与证据','货价加5%未税增量 元','内部试算工艺','材料假设','用量','试算小计','原料情景','回本扫描','跨档核对','询价轮次及计价单位','本组实例 ID（从 0 起，仅当前图内有效）'];
 lines.push(header);
 for(const col of columns)book.offers.forEach((q,i)=>{
  const a=audits[i],r=col.results[i];
  const cells=[text,book.title,book.ids.length,book.spec,book.date,D[book.base],D[i],q.code,q.supplier,q.process,col.value,r.paid,r.good,r.over,r.from,r.tier,
   cash(r.net),cash(r.gross),r.unit?.toFixed(r.unit>0&&r.unit<.000001?12:6),cash(r.diff),cash(r.oneTime),cash(r.retained),cash(r.reduction),
   ...moneyNames.map((_,j)=>cash(r.lines?.[j].net)),...moneyNames.map((_,j)=>cash(r.lines?.[j].gross)),
   quality[q.quality],q.quality==='delivered'?q.pass:q.quality==='accepted'?'按合格量付':'',q.moq,q.multiple,taxes[q.taxMode],q.tax,q.pack,q.freight,freightRate(q),
   feeText(q,'mold'),feeText(q,'gauge'),q.sample,tiers(q),a.blocked||scopeModes[q.scope],q.source,q.quoted,q.valid,q.terms,
   book.sampleTarget,q.sampleDays,book.leadTarget,q.leadDays,status(a,r),issueText(a.gaps),issueText(a.holds),issueText(a.alerts),q.risk,cash(r.shock),
   book.ref?.process,book.ref?.material,book.ref?.stock,book.ref?.subtotal,scenarioText(book),i===scan?.index?scanText(scan,book.base):'',opportunityText(r),a.trace?.label,members];
  lines.push(cells);
 });
 return '\ufeff'+lines.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}

const paperStyle=`
*{box-sizing:border-box}body{margin:0;background:#f3f6f8;color:#172b3b;font:14px/1.65 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}main{max-width:1120px;background:white;padding:4%;margin:auto;border-top:5px solid #087c72}h1{font-size:25px;margin:8px 0}h2{font-size:18px;margin:24px 0 8px}h3{font-size:15px;margin:14px 0 6px}p{margin:6px 0;white-space:pre-wrap}header,footer{font-size:12px;color:#586d7a}header{font-weight:600;color:#8d4719}aside{background:#eef6f4;padding:9px 13px;border-left:3px solid #087c72;margin:12px 0}table{border-collapse:collapse;width:100%;font-size:13px}th,td{border-bottom:1px solid #dde5eb;text-align:left;vertical-align:top;padding:6px 7px}thead th{background:#eff4f6;font-size:12px}tbody th{font-weight:500;color:#536978;width:23%}td{white-space:pre-wrap}.segments span{display:inline-block;padding:3px 8px;border:1px solid #dbe8e8;margin:2px;border-radius:4px}.scroll{overflow-x:auto}.wide{min-width:760px}.wide td:not(:first-child){white-space:nowrap}.warn{color:#8d4719}section{border-top:2px solid #94b9b6;margin-top:25px}ul{padding-left:20px}li{margin-bottom:4px}footer{margin-top:20px;border-top:1px solid #d9e5e9;padding-top:8px}
@media print{@page{size:A4;margin:13mm}body{background:white;font-size:10pt}main{padding:0}table,thead th{font-size:8.5pt}th,td{padding:4px}.wide{min-width:0}.wide td:not(:first-child){white-space:normal}.scroll{overflow:visible}h1,h2,h3{break-after:avoid}tr,aside,li{break-inside:avoid}section{break-before:page}thead{display:table-header-group}}
`;
const cells=(pairs)=>'<table><tbody>'+pairs.map(([k,v])=>'<tr><th>'+esc(k)+'</th><td>'+esc(filled(v))+'</td></tr>').join('')+'</tbody></table>';
const wide=(head,rows)=>'<div class="scroll"><table class="wide"><thead><tr>'+head.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+
 rows.map(row=>'<tr>'+row.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
export function offerHTML(book,{demo=false,scan=null,names=[]}={}){
 const {columns,audits,primary,qty}=compare(book),base=label(book.offers[book.base],book.base);
 const banner=demo?'虚构示例 · 无真实供应商或报价':'内部资料 · 采购与工程评审';
 const out=['<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">',
  '<title>'+banner+' · 方案比价</title><style>'+paperStyle+'</style></head><body><main><header>'+banner+'　/　'+intro+'</header>',
  '<h1>'+esc(filled(book.title))+'</h1><p>'+esc(filled(book.spec))+'</p>',
  '<p>比价日　'+esc(filled(book.date))+'　　比较基准　'+esc(base)+'　　合格需求　'+num(qty)+' 组</p>',
  '<p>交付目标　样件 '+esc(book.sampleTarget.trim()||'未设')+' 天　·　量产 '+esc(book.leadTarget.trim()||'未设')+' 天</p>'];
 if(!demo&&book.ids.length){
  const members=book.ids.map((id,j)=>'#'+id+' '+(names[j]||''));
  out.push('<p>每组 '+members.length+' 个实例　'+esc(members.slice(0,12).join('、'))+(members.length>12?' 等':'')+'</p>');
  if(members.length>12)out.push('<details><summary>展开其余 '+(members.length-12)+' 个实例</summary><p>'+esc(members.slice(12).join('、'))+'</p></details>');
 }
 if(book.ref){
  const r=book.ref;
  out.push('<aside>内部工艺参考 · '+esc(r.date)+'　'+esc([r.process,r.material,'估算净重 '+r.mass,'计价用量 '+r.stock,'材料价 '+r.price,'试算 '+r.subtotal].join('　'))+
   '<br>仅保留测算时的显示值，费用范围与到厂报价可能不同。'+esc(scenarioText(book))+'</aside>');
 }
 for(const col of columns){
  out.push('<h2>合格需求 '+esc(col.value||'待填')+' 组</h2>',
   wide(['方案','计费组','未税总额','含税总额','未税/需求组','未税差额','当前状态'],col.results.map((r,i)=>[
    label(book.offers[i],i),num(r.paid),yuan(r.net),yuan(r.gross),unit(r.unit),relative(book,col.results,i),status(audits[i],r)
   ])));
  col.results.forEach((r,i)=>{if(r.opportunity)out.push('<aside>'+D[i]+'　'+esc(opportunityText(r))+'</aside>')});
 }
 if(qty)out.push('<h2>敏感度试算</h2><p>分别改变一个条件。数量按组取整，货价变动保留已知的限量摊额。金额均为未税人民币。</p>',
  wide(['方案','需求少 20%','主需求','需求多 20%','货价涨 5% 的增量'],audits.map((a,i)=>{
   const s=sensitivity(a,qty);return [label(a.q,i),yuan(s.low.net),yuan(s.base.net),yuan(s.high.net),yuan(s.base.shock)];
  })));
 if(scan?.result)out.push('<h2>首单投入的回本区间</h2><p>'+esc(scanText(scan,book.base))+'</p><div class="segments">'+scanSegments(scan,book.base)+'</div>');
 out.push('<h2>计算口径</h2><ul>'+method.map(t=>'<li>'+t+'</li>').join('')+'</ul>');
 book.offers.forEach((q,i)=>{
  const a=audits[i],r=primary[i];
  out.push('<section><header>'+banner+'　/　'+esc(filled(book.title))+'</header><h2>'+esc(label(q,i))+'　·　'+esc(filled(q.process))+'</h2>',
   '<p class="warn">'+esc(status(a,r))+'</p>',cells([
    ...(a.trace?[['询价轮次与计价单位',a.trace.label]]:[]),
    ['范围确认',a.blocked||scopeModes[q.scope]],['报价依据',q.source],['报价日期与期限',filled(q.quoted)+' 至 '+filled(q.valid)],['付款与交付',q.terms],
    ['样件与量产交期','样件 '+deliveryText(a,'sampleDays')+'　量产 '+deliveryText(a,'leadDays')],
    ['原报价',taxes[q.taxMode]+'　货物税率 '+filled(q.tax)+'%　运费税率 '+freightRate(q)],
    ['结算与起订',quality[q.quality]+(q.quality==='delivered'?'　预计合格率 '+filled(q.pass)+'%':'')+'　起订 '+filled(q.moq)+' 组　整包 '+filled(q.multiple)+' 组'],
    ['整单阶梯',tiers(q)],['包装与运输',filled(q.pack)+' 元/组　'+filled(q.freight)+' 元/批'],
    ['模具与检具','模具 '+feeText(q,'mold')+'　检具 '+feeText(q,'gauge')],['样件试制',filled(q.sample)+' 元'],
    ['验收、风险与下一步',q.risk]
   ]));
  if(!r.error){
   out.push('<h3>主需求分项</h3><p>需求 '+num(r.need)+' 组　质量折算 '+num(r.base)+' 组　实付 '+num(r.paid)+' 组　适用 '+num(r.from)+' 组起阶梯　预计余量 '+num(r.over)+' 组</p>',
    wide(['项目','未税金额','含税金额'],[...r.lines.map((v,j)=>[moneyNames[j],yuan(v.net),yuan(v.gross)]),['合计',yuan(r.net),yuan(r.gross)]]),
    '<p>单列及打样 '+yuan(r.oneTime)+'　货款内已知摊额 '+yuan(r.retained)+'　到量后已扣 '+yuan(r.reduction)+'。以上均为未税金额，不再另加。</p>');
  }
  const issues=[...a.gaps,...a.holds,...a.alerts];
  if(issues.length)out.push('<h3>需要核实</h3><ul>'+issues.map(v=>'<li>'+esc(v.text)+'</li>').join('')+'</ul>');
  out.push('</section>');
 });
 out.push('<footer>'+banner+'　/　'+intro+'</footer></main></body></html>');
 return out.join('');
}
