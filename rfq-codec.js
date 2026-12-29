// This self-contained validator is shared by the purchasing app and the
// downloadable page. It must never close over a book, scene or review state.
export function createRfqCodec(){
 const schema='caiheng.rfq.reply.v1';
 const reqKeys=['spec','version','unit','quantities','delivery','questions','deadline'];
 const quoteKeys=['supplier','code','process','scope','source','quoted','valid','terms','risk','taxMode','tax','moq','multiple',
  'quality','pass','tiers','pack','freight','freightTax','freightRate','mold','moldMoney','moldEnd','gauge','gaugeMoney','gaugeEnd',
  'sample','sampleDays','leadDays'];
 const labels={
  spec:'采购规格',version:'公开版次',unit:'计价单位',delivery:'交付范围',questions:'采购问题',deadline:'报价截止时间',
  supplier:'供应商全称',code:'方案编号',process:'工艺路线及表面处理',source:'报价单号或凭证号',
  quoted:'报价日期',valid:'有效期至',terms:'交付和付款条件',risk:'质量风险与后续措施',
  scope:'供货范围',deviation:'偏差或替代方案',evidence:'质量验证与证据',answer:'采购问题回复',
  taxMode:'税价口径',tax:'货物税率',moq:'起订量',multiple:'整包倍数',quality:'结算方式',pass:'预计合格率',
  pack:'单单位包装费',freight:'整批运费',freightTax:'运费税率口径',freightRate:'运费税率',
  mold:'模具费用',gauge:'检具费用',sample:'打样总额',sampleDays:'样件周期',leadDays:'量产交期'
 };
 const lengths={spec:500,version:80,unit:48,delivery:600,questions:1200,deadline:16,supplier:100,code:60,process:100,
  source:180,terms:240,risk:500,deviation:1000,evidence:1000,answer:1600};
 const fees={none:'无此费用',included:'单价已含，未约定到量降价',extra:'另付总额',cap:'单价已含，到量降价'};
 const options={scope:{match:'按询价范围提供',deviation:'有偏差或替代方案'},taxMode:{net:'未税',gross:'含税'},
  quality:{accepted:'按合格量付费',delivered:'按交货量付费'},freightTax:{same:'同货物税率',custom:'另填税率'},
  mold:fees,gauge:fees};
 const isId=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
 function randomId(){
  if(!globalThis.crypto?.getRandomValues)fail('当前环境无法生成询价标识，请使用支持本机随机数的浏览器。');
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
 }
 function fail(message,key=''){
  const e=Error(message);e.field=key;throw e;
 }
 function exact(o,keys){
  return !!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
 }
 function txt(value,k,required=true,multiline=false){
  const max=lengths[k]||32,label=labels[k]||k;
  if(typeof value!=='string'||value.length>max||value!==value.trim()||
    /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\ufffd]/.test(value)||
    /<\s*(?:[!?/]|[a-z][\w:-]*(?:\s[^<>]*)?\/?>)/i.test(value)||!multiline&&/[\n\u2028\u2029]/.test(value))
   fail(label+'请使用 '+max+' 字以内的纯文本，不含标记、控制字符或首尾空格。',k);
  if(required&&!value)fail('请填写'+label+'。',k);
 }
 function date(v){
  return typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&!v.startsWith('0000')&&
   Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
 }
 function cutoff(v){
  if(typeof v!=='string'||!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)||!date(v.slice(0,10)))fail('请按北京时间填写完整的报价截止日期和时分。','deadline');
  return Date.parse(v+':00+08:00');
 }
 function number(v,k,digits,max,positive=false,label=labels[k]){
  if(typeof v!=='string'||v.length>32||!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v)||
   (v.split('.')[1]?.length||0)>digits||Number(v)>max||positive&&Number(v)<=0)
   fail((label||k)+'须为'+(positive?'正':'非负')+(digits?'数，最多 '+digits+' 位小数':'整数')+'，上限 '+max+'。',k);
  return Number(v);
 }
 function request(r){
  if(!exact(r,reqKeys))fail('询价项目不完整或含未授权字段。');
  for(const k of ['spec','version','unit','delivery','questions'])txt(r[k],k,k!=='questions',['spec','delivery','questions'].includes(k));
  if(!Array.isArray(r.quantities)||!r.quantities.length||r.quantities.length>10)fail('请提供 1 至 10 个递增的询价数量。','quantities');
  let prev=0;
  for(const v of r.quantities){
   const n=number(v,'quantities',0,1e8,true,'询价数量');
   if(n<=prev)fail('询价数量需从小到大排列，不能重复。','quantities');
   prev=n;
  }
  cutoff(r.deadline);
  return r;
 }
 function packet(p){
  if(!exact(p,['token','request'])||!isId(p.token))fail('询价标识或公开字段格式有误。');
  request(p.request);return p;
 }
 function equal(a,b){
  return reqKeys.every(k=>k==='quantities'?a[k].length===b[k].length&&a[k].every((v,i)=>v===b[k][i]):a[k]===b[k]);
 }
 // Keep the downloadable page inside the buyer's calculation envelope.
 // Evaluate each requested whole order, including tiers and caps. All
 // rates are non-negative, so the rounded gross amount bounds the net.
 function checkTotals(q,quantities){
  const digits=(text,places)=>{
   const [a,b='']=text.split('.');
   return a+b.padEnd(places,'0');
  };
  const micro=text=>BigInt(digits(text,6));
  const ppm=q.quality==='delivered'?Number(digits(q.pass,4)):1000000;
  const step=Number(q.multiple),minimum=Number(q.moq);
  const gross=(value,tax=q.tax)=>{
   const factor=10000n+(q.taxMode==='net'?BigInt(digits(tax,2)):0n);
   return (value*factor+50000000n)/100000000n;
  };
  let fixed=gross(micro(q.sample))+gross(micro(q.freight),q.freightTax==='custom'?q.freightRate:q.tax);
  for(const k of ['mold','gauge'])if(q[k]==='extra')fixed+=gross(micro(q[k+'Money']));
  for(const qty of quantities){
   const paid=Math.ceil(Math.max(minimum,Math.ceil(Number(qty)*1000000/ppm))/step)*step;
   if(paid>1e9)fail('需求 '+qty+' 按合格率和整包折算后超过 10 亿计费单位，请复核百分数或分批询价。','pass');
   let i=0;
   while(i+1<q.tiers.length&&Number(q.tiers[i+1].from)<=paid)i++;
   let product=micro(q.tiers[i].unit)*BigInt(paid);
   for(const k of ['mold','gauge'])if(q[k]==='cap'&&paid>Number(q[k+'End']))
    product-=micro(q[k+'Money'])*BigInt(paid-Number(q[k+'End']));
   const total=gross(product)+gross(micro(q.pack)*BigInt(paid))+fixed;
   if(total>BigInt(Number.MAX_SAFE_INTEGER))
    fail('需求 '+qty+' 按起订、整包和税费计算后总额超出精度范围，请核实单价与批量。','unit-'+i);
  }
 }
 function check(data){
  if(!exact(data,['schema','id','token','request','quote','detail'])||data.schema!==schema||!isId(data.id)||!isId(data.token))
   fail('回执类型或标识有误。请使用询价页下载的原始 JSON。');
  const r=request(data.request),q=data.quote,d=data.detail;
  if(!exact(q,quoteKeys)||!exact(d,['deviation','evidence','answer']))fail('回执字段缺失或包含额外内容。');
  for(const k of ['supplier','code','process','source','terms','risk'])txt(q[k],k,true,k==='risk');
  if(!date(q.quoted))fail('请提供有效的报价日期。','quoted');
  if(!date(q.valid)||q.valid<q.quoted)fail('报价有效期须晚于或等于报价日期。','valid');
  for(const k of ['scope','quality','taxMode','mold','gauge','freightTax']){
   if(k==='freightTax'&&q.freightTax===''&&typeof q.freight==='string'&&Number(q.freight)===0)continue;
   if(typeof q[k]!=='string'||!Object.hasOwn(options[k],q[k]))fail('请选择'+labels[k]+'。',k);
  }
  txt(d.deviation,'deviation',q.scope==='deviation',true);
  if(q.scope==='match'&&d.deviation)fail('如存在偏差，请选择有偏差或替代方案。','scope');
  txt(d.evidence,'evidence',true,true);txt(d.answer,'answer',!!r.questions,true);
  const blank=k=>{if(q[k]!=='')fail('回执中存在与所选口径不符的费用或参数。',k)};
  const moq=number(q.moq,'moq',0,1e8,true);
  number(q.multiple,'multiple',0,1e8,true);
  for(const k of ['sampleDays','leadDays'])number(q[k],k,0,36500);
  for(const k of ['sample','freight'])number(q[k],k,2,1e10);
  number(q.pack,'pack',6,1e7);number(q.tax,'tax',2,100);
  if(q.quality==='delivered')number(q.pass,'pass',4,100,true);else blank('pass');
  if(q.freightTax==='custom')number(q.freightRate,'freightRate',2,100);else blank('freightRate');
  let included=0;
  const micro=v=>Number(v.split('.')[0]+(v.split('.')[1]||'').padEnd(6,'0'));
  for(const k of ['mold','gauge']){
   const money=k+'Money',end=k+'End';
   if(q[k]==='extra')number(q[money],money,2,1e10,true,labels[k]+'总额');
   else if(q[k]==='cap'){
    number(q[money],money,6,1e7,true,labels[k]+'内含摊额');included+=micro(q[money]);
   }else blank(money);
   if(q[k]==='cap')number(q[end],end,0,1e8,true,labels[k]+'止摊数量');else blank(end);
  }
  if(!Array.isArray(q.tiers)||!q.tiers.length||q.tiers.length>10)fail('报价阶梯需有 1 至 10 档。');
  let prev=0;
  for(let i=0;i<q.tiers.length;i++){
   const tier=q.tiers[i],prefix='第 '+(i+1)+' 阶';
   if(!exact(tier,['from','unit']))fail(prefix+'字段有误。');
   const min=number(tier.from,'from-'+i,0,1e8,true,prefix+'起量');
   number(tier.unit,'unit-'+i,6,1e7,true,prefix+'单价');
   if(min<=prev)fail('各阶起量须由小到大，不得重复。','from-'+i);
   if(!i&&min>moq)fail('首阶起量高于起订量，存在未报价区间。请核对首阶或 MOQ。','from-0');
   if(micro(tier.unit)<=included)fail(prefix+'单价须高于内含摊额之和。','unit-'+i);
   prev=min;
  }
  checkTotals(q,r.quantities);
  return data;
 }
 function alerts(data,now=Date.now()){
  const q=data.quote,r=data.request,items=[];
  const today=new Date(now+8*3600000).toISOString().slice(0,10);
  if(cutoff(r.deadline)<now)items.push('当前已过本轮截止时间，请核对实际收件时间。');
  if(q.valid<today)items.push('报价有效期已过。');
  if(q.quoted>today)items.push('报价日期晚于今天。');
  if(q.quoted>r.deadline.slice(0,10))items.push('报价日期晚于截止日。');
  if(q.scope==='deviation')items.push('供货范围有偏差，请核对替代方案和费用。');
  if(+q.moq>+r.quantities[0])items.push('起订量超过最小询价数量。');
  if(r.quantities.some(v=>+v%+q.multiple!==0))items.push('部分需求量需按包装倍数向上取整。');
  if(q.quality==='delivered')items.push('按交货量结算，请核实不良品补货和成本归属。');
  if(q.quality==='delivered'&&+q.pass<=1)items.push('预计合格率不高于 1%。若表示 98%，请填 98。');
  if([q.tax,q.freightRate].some(v=>+v>0&&+v<1))items.push('税率不足 1%，请确认按百分数填写。');
  if(q.tiers.some((t,i)=>i&&+t.unit>+q.tiers[i-1].unit))items.push('高档单价上升，请复核。');
  if(q.tiers.some(t=>+t.unit<.005))items.push('有单价不足半分，请复核计价单位、起量和整批金额。');
  if(q.mold==='included'||q.gauge==='included')items.push('单价已含一次性费用，未约定止摊降价。');
  return items;
 }
 return {schema,reqKeys,quoteKeys,labels,lengths,options,isId,randomId,exact,cutoff,request,packet,equal,check,alerts};
}
export const rfqCodec=createRfqCodec();

export const rfqLimits={rounds:24,replies:48,bytes:120000};
export const vendorKey=v=>v.normalize('NFKC').replace(/[\s\u200b-\u200f\u2060]/g,'').toLowerCase();
// Deadlines and quantity scenarios can move without changing the part,
// commercial boundary or unit that was actually quoted.
export function samePublicScope(a,b){
 return !!a&&!!b&&['spec','version','unit','delivery','questions'].every(k=>a[k]===b[k]);
}
// A blank internal scope is not a wildcard. A buyer may explicitly
// reproduce the issued scope without altering the original RFQ record.
export function requestScope(round){
 const r=round.request;
 const value=[r.version,r.spec,'每组 '+r.unit,r.delivery].join(' · ').replaceAll('\n',' ');
 return value.length<=500?value:r.version+' · 每组 '+r.unit+' · 完整规格和交付范围见询价记录 '+round.token;
}
export function scopeMatches(book,round){
 return book.spec===round.scope||!round.scope.trim()&&(!book.spec.trim()||book.spec===requestScope(round));
}
export const sourceOfReply=d=>d.quote.source+' · 回执 '+d.id.slice(0,12);
export function readRfq(value,used=new Set()){
 const c=rfqCodec,invalid=()=>{throw Error('内部询价记录不完整、超出容量或存在重复标识。')};
 if(!c.exact(value,['version','rounds'])||value.version!==1||!Array.isArray(value.rounds)||!value.rounds.length||value.rounds.length>rfqLimits.rounds)invalid();
 let total=0;
 for(const item of value.rounds){
  if(!c.exact(item,['token','request','scope','replies'])||!c.isId(item.token)||used.has(item.token)||
   typeof item.scope!=='string'||item.scope.length>500||/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(item.scope)||
   !Array.isArray(item.replies)||(total+=item.replies.length)>rfqLimits.replies)invalid();
  used.add(item.token);c.request(item.request);
  const vendors=new Set();
  for(const data of item.replies){
   c.check(data);
   const pair=JSON.stringify([vendorKey(data.quote.supplier),vendorKey(data.quote.code)]);
   if(used.has(data.id)||vendors.has(pair)||data.token!==item.token||!c.equal(data.request,item.request))invalid();
   used.add(data.id);vendors.add(pair);
  }
 }
 return value;
}
