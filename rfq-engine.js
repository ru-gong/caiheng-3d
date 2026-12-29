import {rfqCodec as c,rfqLimits,readRfq,vendorKey,samePublicScope,scopeMatches,sourceOfReply} from './rfq-codec.js';
import {audit,calculate,limits,quantity} from './offer-engine.js';
import {pasteStart} from './offer-paste.js';

export function requestFrom(fields){
 // Only the seven public fields can cross the boundary. No spread of book,
 // source file, hidden inputs or internal cost information.
 const raw=(k)=>typeof fields?.[k]==='string'?fields[k].trim():'';
 if(/[,，]/.test(raw('quantities'))){
  const error=Error('询价数量请去掉千分位逗号，多档请用空格或顿号分开。例如 1500、3000。');
  error.field='quantities';throw error;
 }
 const quantities=raw('quantities').replace(/[０-９]/g,v=>String.fromCharCode(v.charCodeAt(0)-65248))
  .split(/[\s、;；]+/).filter(Boolean);
 return c.request({spec:raw('spec'),version:raw('version'),unit:raw('unit'),quantities,
  delivery:raw('delivery'),questions:raw('questions'),deadline:raw('deadline')});
}
export function scopeDraft(book,packet){
 const r=packet.request;
 if(book.spec.trim()||pasteStart(book)!==0)return null;
 const spec=[r.version,r.spec,'每组 '+r.unit,r.delivery].join(' · ').replaceAll('\n',' ');
 if(spec.length>500)return null;
 if([book.qty,book.qty2,book.qty3].some(v=>v.trim()))return {spec};
 return {spec,qty:r.quantities[0],qty2:r.quantities[1]||'',qty3:r.quantities[2]||''};
}
export const latest=book=>book.rfq?.rounds.at(-1)||null;
export function activePacket(book){
 const round=latest(book);
 if(!round)throw Error('本组尚未登记询价单。请打开对应组合和原始底稿。');
 if(!scopeMatches(book,round))throw Error('登记后内部采购范围已改。请核实原版或重新生成一轮，避免旧回执跨版本使用。');
 return {token:round.token,request:structuredClone(round.request)};
}
export function issuePlan(book,packet,adopt=false,now=Date.now()){
 c.packet(packet);
 if(c.cutoff(packet.request.deadline)<=now)throw Error('报价截止时间已过，请按北京时间重新填写。');
 const rounds=book.rfq?.rounds||[];
 if(rounds.length>=rfqLimits.rounds)throw Error('本组询价已达 24 轮。请先另存内部底稿，再整理比价组。');
 const scope=adopt?scopeDraft(book,packet):{};
 if(!scope)throw Error('当前组合已有记录或范围文字过长，不会自动修改。请取消同步后重试。');
 const next={...structuredClone(packet),scope:scope.spec??book.spec,replies:[]};
 const rfq=readRfq({version:1,rounds:[...rounds,next]});
 if(!samePublicScope(latest(book)?.request,packet.request)&&book.offers.some(q=>q.scope==='match')){
  // The RFQ form is deliberately independent from the internal book. A
  // change to the public unit must invalidate prior scope confirmations
  // even when the internal free-text description was never touched.
  const offers=book.offers.map(q=>q.scope==='match'?{...q,scope:''}:q);
  return {...scope,offers,rfq};
 }
 return {...scope,rfq};
}
// Reject duplicate JSON member names before interpreting the reply. The
// writer produces ordinary JSON. Spaces, CRLF and an optional BOM are fine.
export function readReply(text){
 if(typeof text!=='string'||text.length>rfqLimits.bytes)throw Error('回执过大。请选用供方页面下载的回执 JSON。');
 let data;
 const s=text.replace(/^\ufeff/,'');
 try{data=JSON.parse(s)}catch{throw Error('回执 JSON 读取失败，请使用原文件。')}
 c.check(data);
 let compact='',quoted=false;
 for(let i=0;i<s.length;i++){
  const char=s[i];
  if(quoted&&char==='\\'){compact+=char+s[++i];continue}
  if(char==='"')quoted=!quoted;
  if(quoted||!/[\r\n\t ]/.test(char))compact+=char;
 }
 if(compact!==JSON.stringify(data))throw Error('回执含重复键或非原始编码，请重新下载原件。');
 return data;
}
export function quoteFromReply(data){
 const q=structuredClone(data.quote);
 // Supplier self-attestation is never a purchasing review.
 q.scope=q.scope==='deviation'?'deviation':'';
 q.source=sourceOfReply(data);
 q.risk+='\n'+(q.scope==='deviation'?'供货有偏差':'供方自报一致')+'。质量证据与问题回复见本组询价记录。';
 return q;
}
function sameCommercialData(a,b){
 const keys=['process','scope','taxMode','tax','moq','multiple','quality','pass','pack','freight','freightTax','freightRate',
  'mold','moldMoney','moldEnd','gauge','gaugeMoney','gaugeEnd','sample','sampleDays','leadDays','terms','risk','quoted','valid'];
 const amounts=new Set(['tax','pack','freight','freightRate','pass','moldMoney','gaugeMoney','sample']);
 return keys.every(k=>amounts.has(k)&&a[k]&&b[k]?Number(a[k])===Number(b[k]):vendorKey(a[k])===vendorKey(b[k]))&&
  a.tiers.length===b.tiers.length&&a.tiers.every((v,i)=>v.from===b.tiers[i].from&&Number(v.unit)===Number(b.tiers[i].unit));
}
export function reviewReply(book,data,now=Date.now(),otherIds=null){
 c.check(data);
 const packet=activePacket(book);
 if(data.token!==packet.token||!c.equal(data.request,packet.request))
  throw Error('回执与本组当前轮次、版次、单位或询价内容不一致。请确认原底稿和最新询价单。');
 const rounds=book.rfq.rounds,records=rounds.flatMap(r=>r.replies);
 if(otherIds?.has(data.id)||records.some(r=>r.id===data.id)||rounds.some(r=>r.token===data.id))
  throw Error('这份回执已登记或与既有标识重复，不会再次导入。');
 if(records.length>=rfqLimits.replies)throw Error('本组已登记 48 份回执。请先保存内部底稿，再整理比价组。');
 const q=data.quote,firm=vendorKey(q.supplier),code=vendorKey(q.code);
 const sameFirm=p=>vendorKey(p.supplier)===firm;
 const sameCode=p=>vendorKey(p.code)===code;
 for(const r of rounds.at(-1).replies)if(sameFirm(r.quote)){
  if(sameCode(r.quote))throw Error('同一轮已有该供应商与方案编号。修订报价请另编方案号。');
  if(sameCommercialData(r.quote,q)&&r.detail.deviation===data.detail.deviation&&r.detail.evidence===data.detail.evidence&&r.detail.answer===data.detail.answer)
   throw Error('与本轮该供方已有报价内容重复，仅编号或凭证号不同。请先核实原报价。');
 }
 const reused=book.offers.filter(p=>sameFirm(p)&&sameCode(p));
 // A supplier may restart its quote sequence for the new drawing revision.
 // Permit that only if every collision is an archived, non-comparable
 // receipt from a demonstrably different public scope. Never overwrite it.
 const superseded=new Set(rounds.slice(0,-1).filter(r=>!samePublicScope(r.request,packet.request))
  .flatMap(r=>r.replies.filter(v=>sameFirm(v.quote)&&sameCode(v.quote)).map(v=>v.id)));
 if(reused.some(p=>!superseded.has(p.receipt)))throw Error('报价列表已有相同供方及方案编号。请核实版本并使用独立编号。');
 const start=pasteStart(book);
 if(start>=limits.offers)throw Error('本组最多保留 12 个报价方案，请先保存底稿并整理旧方案。');
 const incoming=quoteFromReply(data);
 // The preview is a checked candidate with a real reply ID. It must not
 // be mistaken for a hand-typed quote using a copied source label.
 const checked=audit(book,{...incoming,receipt:data.id});
 if(checked.gaps.length)throw Error('报价不完整。'+checked.gaps.map(i=>i.text).join('、'));
 const totals=data.request.quantities.map(n=>calculate(checked,Number(n)));
 const error=totals.find(r=>r.error);
 if(error)throw Error('报价无法按询价数量核算。'+error.error);
 const warnings=c.alerts(data,now);
 if(totals.some(r=>r.subcent))warnings.push('有整批未税货款舍入为零。请核实供应商实际结算金额，不按免费比较。');
 if(reused.length)warnings.push('供方沿用了不同版次或范围的历史方案编号。原回执继续存查，本轮将另列报价。');
 const same=[...book.offers,...records.map(r=>r.quote)];
 if(same.some(sameFirm))warnings.push('已有同名供方。请区分替代方案与报价修订，避免重复比较。');
 if(same.some(sameCode))warnings.push('其他记录使用了相同方案编号，请核对报价归属。');
 const needs=[book.qty,book.qty2,book.qty3].filter(v=>v.trim()).map(quantity);
 if(!needs.length||needs.some(n=>!data.request.quantities.includes(String(n))))warnings.push('当前比价需求为空或超出本次询价数量，请分别核实适用价格。');
 for(const item of checked.holds)if(item.key!=='scope')warnings.push(item.text+'。');
 for(const item of checked.alerts)if(item.key==='sampleDays'||item.key==='leadDays')warnings.push(item.text+'。');
 return {start,warnings:[...new Set(warnings)],totals,incoming};
}
export function appendReply(book,data,verified,acknowledged,now=Date.now(),otherIds=null){
 const preview=reviewReply(book,data,now,otherIds);
 if(verified!==true||preview.warnings.length&&acknowledged!==true)throw Error('请核对回执内容、单位和风险提示后再确认追加。');
 const {start,incoming}=preview;
 const current=latest(book);
 const rfq=readRfq({version:1,rounds:[...book.rfq.rounds.slice(0,-1),
  {...current,replies:[...current.replies,structuredClone(data)]}]});
 return {start,offers:[...book.offers.slice(0,start),{...incoming,receipt:data.id}],rfq};
}

// Recover only an immutable previously registered response from this exact
// current round. It is never a second import, nor a caller-supplied quote.
function missingOffer(book,id){
 const packet=activePacket(book),rounds=book.rfq.rounds,round=latest(book);
 const data=round.replies.find(d=>d.id===id);
 if(!data||data.token!==packet.token||!c.equal(data.request,packet.request))
  throw Error('只可恢复当前轮次中已有原始回执的报价。');
 if(book.offers.some(q=>q.receipt===id))throw Error('原始回执仍有关联报价，不会重复恢复。');
 const filtered={...round,replies:round.replies.filter(d=>d.id!==id)};
 const view={...book,rfq:{version:1,rounds:[...rounds.slice(0,-1),filtered]}};
 return {view,data};
}
export function reviewRemoved(book,id,now=Date.now()){
 const {view,data}=missingOffer(book,id);
 return reviewReply(view,data,now);
}
export function recoverReply(book,id,verified,acknowledged,now=Date.now()){
 const {view,data}=missingOffer(book,id);
 const {start,offers}=appendReply(view,data,verified,acknowledged,now);
 return {start,offers,rfq:book.rfq,recovered:true};
}
