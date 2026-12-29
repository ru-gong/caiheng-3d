import {readRfq,samePublicScope,scopeMatches,sourceOfReply,vendorKey} from './rfq-codec.js';
// Isolated purchasing worksheet. All prices are CNY. Inputs remain text in the
// draft so an incomplete value cannot turn into zero after saving and loading.
export const limits=Object.freeze({books:256,ids:300000,offers:12,tiers:10,qty:100000000,scan:1000000});
export const feeModes={'':'请选择',none:'无此费用',extra:'另付总额',included:'单价已含',cap:'含摊销，到量降价'};
export const taxes={'':'税价待核',net:'未税报价',gross:'含税报价'};
export const quality={'':'结算待核',accepted:'按合格量付',delivered:'按交货量付'};
export const scopeModes={'':'待核对',match:'范围一致',deviation:'有偏差'};
export const shippingTax={'':'待核',same:'同货物',custom:'另填税率'};
export const D=['A','B','C','D','E','F','G','H','I','J','K','L'];
export const moneyNames=['货款','包装','运输','模具','检具','打样'];
const own=(obj,k)=>Object.hasOwn(obj,k);
export function today(now=new Date()){
 return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
}
export function newQuote(){
 return {
  supplier:'',code:'',process:'',scope:'',source:'',quoted:'',valid:'',terms:'',risk:'',
  taxMode:'',tax:'',moq:'',multiple:'',quality:'',pass:'',
  tiers:[{from:'',unit:''}],pack:'',freight:'',freightTax:'',freightRate:'',
  mold:'',moldMoney:'',moldEnd:'',gauge:'',gaugeMoney:'',gaugeEnd:'',
  sample:'',sampleDays:'',leadDays:''
 };
}
export function newBook(parts){
 const ids=Array.from(new Set(parts.map(p=>p.id))).sort((a,b)=>a-b);
 const first=String(parts.find(p=>p.id===ids[0])?.name||'选中零件').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,64);
 return {ids,title:first+(ids.length>1?' 等 '+ids.length+' 件':''),spec:'',date:today(),
   qty:'',qty2:'',qty3:'',sampleTarget:'',leadTarget:'',rawShock:'',ref:null,base:0,offers:[newQuote()]};
}
export function example(){
 const book=newBook([]);
 Object.assign(book,{title:'虚构示例 · 端盖加工路线',spec:'示例 R01 · 每组一个端盖，含去毛刺、本色处理和到厂包装。',date:'2026-06-15',
   qty:'2000',qty2:'500',qty3:'6000',sampleTarget:'15',leadTarget:'38',rawShock:'3',
   ref:{process:'CNC 加工',material:'铝合金 · 演示假设',mass:'86 g',stock:'145 g',subtotal:'¥14.6',price:'25 元/kg',date:'2026-06-15'}});
 const shared={scope:'match',quoted:'2026-06-01',valid:'2026-07-01',terms:'示例条件 · 到货验收后 30 天',
   taxMode:'net',tax:'13',moq:'100',multiple:'20',quality:'accepted',pack:'0.6',freight:'250',freightTax:'same',
   mold:'none',gauge:'extra',gaugeMoney:'800',sample:'600',sampleDays:'7',leadDays:'28'};
 book.offers=[
  {...newQuote(),...shared,supplier:'虚构甲厂',process:'CNC 加工',source:'示例单 A-01',risk:'试样复核薄壁松夹后的平面度。',
    tiers:[{from:'100',unit:'21.5'},{from:'1000',unit:'19.8'},{from:'5000',unit:'17.5'}]},
  {...newQuote(),...shared,supplier:'虚构乙厂',process:'压铸 + 精加工',source:'示例单 B-02',taxMode:'gross',
    moq:'1000',multiple:'100',pack:'0',freight:'500',freightTax:'custom',freightRate:'9',
    mold:'extra',moldMoney:'22600',gauge:'cap',gaugeMoney:'0.8',gaugeEnd:'3000',
    sample:'1130',sampleDays:'14',leadDays:'40',risk:'需核实密封区气孔判据与检具摊完后的降价条款。',
    tiers:[{from:'1000',unit:'13.56'},{from:'3000',unit:'12.43'}]},
  {...newQuote(),...shared,supplier:'虚构丙厂',process:'型材 + 机加工',source:'口头待核',scope:'deviation',valid:'',
    quality:'delivered',pass:'97',moq:'500',multiple:'50',mold:'included',gauge:'none',gaugeMoney:'',freight:'',
    tiers:[{from:'500',unit:'15.4'}],risk:'运费未报，需验证替代方案的封闭端面。'}
 ];
 return book;
}
export function captureReference(report){
 if(!report||report.pending||!Array.isArray(report.rows))return null;
 const data=new Map(report.rows);
 if(!data.has('工艺')||!data.has('材料假设'))return null;
 const value=(...labels)=>{
   const text=labels.map(k=>data.get(k)).find(v=>typeof v==='string');
   return text?.slice(0,150)||'—';
 };
 return {process:value('工艺'),material:value('材料假设'),mass:value('净重估算'),stock:value('计价用量'),
   subtotal:value('单件试算小计','每组试算小计'),price:value('原料单价'),date:today()};
}
export function materialScenario(book){
 const text=book.ref?.stock||'';
 const m=/^((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:e[+-]?\d+)?)\s*(g|kg)$/i.exec(text.trim());
 if(!m)return null;
 const kg=Number(m[1].replaceAll(',',''))/(m[2].toLowerCase()==='g'?1000:1);
 const shock=decimal(book.rawShock,4,1e7),qty=quantity(book.qty);
 if(!Number.isFinite(kg)||kg<=0||shock===null)return null;
 const unit=kg*shock/10000;
 if(!Number.isFinite(unit)||unit>1e12)return null;
 return {kg,shock:shock/10000,unit,total:qty?unit*qty:null};
}

// State records contain inputs only. Never trust cached totals or object keys
// from an imported review. All labels are text and are escaped at render time.
const badChars=/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const textOk=(v,n=32)=>typeof v==='string'&&v.length<=n&&!badChars.test(v);
const exact=(obj,keys)=>!!obj&&typeof obj==='object'&&!Array.isArray(obj)&&
 Object.keys(obj).length===keys.length&&keys.every(k=>own(obj,k));
const enumKeys={taxMode:taxes,quality,scope:scopeModes,mold:feeModes,gauge:feeModes,freightTax:shippingTax};
const quoteKeys=Object.keys(newQuote()),bookKeys=Object.keys(newBook([]));
const lengths={title:100,spec:500,supplier:100,code:60,process:100,source:240,terms:240,risk:600};
function receiptTrace(book,q){
 const rounds=book.rfq?.rounds;
 if(!rounds?.length||!own(q,'receipt'))return null;
 for(const [i,r] of rounds.entries()){
  const d=r.replies.find(v=>v.id===q.receipt);
  if(!d)continue;
  const req=r.request,raw=d.quote;
  const same=samePublicScope(req,rounds.at(-1).request);
  const edited=q.source!==sourceOfReply(d)||Object.keys(raw).some(k=>{
   if(['scope','risk','source'].includes(k))return false;
   if(k==='tiers')return q.tiers.length!==raw.tiers.length||
    q.tiers.some((t,j)=>t.unit!==raw.tiers[j].unit||t.from!==raw.tiers[j].from);
   return q[k]!==raw[k];
  });
  const changedScope=!scopeMatches(book,r);
  const identity=['supplier','code'].find(k=>vendorKey(q[k])!==vendorKey(raw[k]));
  const deviation=raw.scope==='deviation';
  const original=' · 回执自报 '+raw.supplier+' / '+raw.code+(q.source!==sourceOfReply(d)?' · 原凭证 '+sourceOfReply(d):'');
  return {id:d.id,same,changedScope,identity,edited,deviation,historical:i!==rounds.length-1,
   label:'第 '+(i+1)+' 轮 · '+req.version+' · 每组 '+req.unit+original+(deviation?' · 供方原报有偏差':'')+(edited?' · 采购改值':'')+(!same||changedScope||identity?' · 仅存查':'')};
 }
 return null;
}
// v1 originally used a visible suffix instead of an immutable receipt ID.
// Only infer a link during migration, never during ordinary price comparison.
// An explicit receipt always wins over a second quote with copied source text.
const sourceSuffix=q=>!own(q,'receipt')&&/ · 回执 [0-9a-f]{12}$/u.test(q.source.trim());
function upgradeV1(book,linked){
 const candidates=book.offers.filter(sourceSuffix);
 for(const round of book.rfq.rounds)for(const d of round.replies){
   if(linked.has(d.id))continue;
   const matches=candidates.filter(q=>!own(q,'receipt')&&q.source===sourceOfReply(d)&&
     q.supplier===d.quote.supplier&&q.code===d.quote.code);
   if(matches.length!==1)continue;
   const q=matches[0];
   const count=book.rfq.rounds.flatMap(r=>r.replies).filter(x=>sourceOfReply(x)===q.source&&
     x.quote.supplier===q.supplier&&x.quote.code===q.code).length;
   if(count===1){q.receipt=d.id;linked.add(d.id)}
 }
 // Old drafts did not invalidate the confirmation after financial edits.
 for(const q of book.offers)if(q.scope==='match'&&receiptTrace(book,q)?.edited)q.scope='';
}
export function readOffers(input,parts){
 if(input===undefined)return new Map();
 const invalid=()=>{throw Error('方案比价底稿的范围、条目或字段格式有误。')};
 if(!exact(input,['version','books'])||![1,2].includes(input.version)||!Array.isArray(input.books)||input.books.length>limits.books)invalid();
 const allowed=new Set(parts.map(p=>p.id)), books=new Map(),usedRfq=new Set();
 let count=0;
 for(const b of input.books){
  const withRfq=!!b&&own(b,'rfq');
  if(!exact(b,withRfq?[...bookKeys,'rfq']:bookKeys)||!Array.isArray(b.ids)||!b.ids.length||(count+=b.ids.length)>limits.ids)invalid();
  let prev=-1;
  for(const id of b.ids){
   if(!Number.isSafeInteger(id)||id<=prev||!allowed.has(id))invalid();
   prev=id;
  }
  const key=b.ids.join(',');
  if(books.has(key)||!Array.isArray(b.offers)||!b.offers.length||b.offers.length>limits.offers||
     !Number.isInteger(b.base)||b.base<0||b.base>=b.offers.length)invalid();
  if(b.ref!==null&&(!exact(b.ref,['process','material','mass','stock','subtotal','price','date'])||
     Object.values(b.ref).some(v=>!textOk(v,150))||!dateOk(b.ref.date)))invalid();
  for(const k of bookKeys)if(!['ids','base','offers','ref'].includes(k)&&!textOk(b[k],lengths[k]))invalid();
  if(withRfq)readRfq(b.rfq,usedRfq);
  const copy=structuredClone(b),linked=new Set();
  for(const q of copy.offers){
   if(q&&typeof q==='object'&&!Array.isArray(q)&&!own(q,'code'))q.code='';
   if(!exact(q,q&&own(q,'receipt')?[...quoteKeys,'receipt']:quoteKeys)||!Array.isArray(q.tiers)||!q.tiers.length||q.tiers.length>limits.tiers)invalid();
   for(const t of q.tiers)if(!exact(t,['from','unit'])||!textOk(t.from)||!textOk(t.unit))invalid();
   for(const k of quoteKeys)if(k!=='tiers'&&(!textOk(q[k],lengths[k])||(own(enumKeys,k)&&!own(enumKeys[k],q[k]))))invalid();
   for(const k of ['mold','gauge']){
    if(q[k]!=='cap'&&q[k+'End']!=='')invalid();
    if(!['cap','extra'].includes(q[k])&&q[k+'Money']!=='')invalid();
   }
   if(q.quality!=='delivered'&&q.pass!==''||q.freightTax!=='custom'&&q.freightRate!=='')invalid();
   const trace=receiptTrace(copy,q);
   if(own(q,'receipt')&&!trace||trace&&linked.has(trace.id))invalid();
   if(trace){q.receipt=trace.id;linked.add(trace.id)}
  }
  if(withRfq&&input.version===1)upgradeV1(copy,linked);
  books.set(key,copy);
 }
 return books;
}
export function saveOffers(books){
 const list=[...books.values()];
 // Preserve v1 compatibility unless a manual source or a newly reconfirmed
 // adjustment would be mistaken for a legacy source-only link on reload.
 const explicit=list.some(b=>b.rfq&&b.offers.some(q=>sourceSuffix(q)||receiptTrace(b,q)?.edited));
 return {version:explicit?2:1,books:structuredClone(list)};
}

export function dateOk(v){
 return typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&!v.startsWith('0000')&&
  Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
}
function clean(s){
 return typeof s==='string'?s.trim().replace(/[０-９]/g,c=>String.fromCharCode(c.charCodeAt(0)-65248))
 .replaceAll('，',',').replaceAll('．','.'):'';
}
// Exact decimal parsing. A valid zero is distinct from missing data.
export function decimal(value,digits,max){
 const s=clean(value);
 if(!s||s.length>32||!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s))return null;
 const [whole,fraction='']=s.replaceAll(',','').split('.');
 if(fraction.length>digits)return null;
 const n=Number(whole+fraction.padEnd(digits,'0'));
 return Number.isSafeInteger(n)&&n<=max*10**digits?n:null;
}
export function quantity(v){
 const n=decimal(v,0,limits.qty);
 return n>0?n:null;
}
const rounded=(n,d)=>(n+d/2n)/d;
const cents=(n,d)=>Number(rounded(n,d));
function taxLine(micro,rate,mode){
 const factor=BigInt(10000+rate),source=cents(micro,10000n);
 return mode==='gross'?{gross:source,net:cents(micro,factor)}:
   {net:source,gross:cents(micro*factor,100000000n)};
}
const quoteAmount=v=>decimal(v,6,1e7);
const absolute=v=>decimal(v,2,1e10);
const taxRate=v=>decimal(v,2,100);
const title=q=>q.supplier.trim()||'未填供应商';
export const label=(q,i)=>D[i]+' · '+title(q)+(q.code?.trim()?' · '+q.code.trim():'');
export function memberIds(ids,limit=3){
 if(!ids.length)return '虚构示例';
 return ids.slice(0,limit).map(n=>'#'+n).join('、')+(ids.length>limit?'…（共 '+ids.length+' 件）':'');
}
export const demands=b=>[b.qty,b.qty2,b.qty3].filter((v,i)=>i===0||v.trim()!=='');

export function audit(book,q){
 const gaps=[],holds=[],alerts=[];
 const gap=(key,text)=>gaps.push({key,text});
 const hold=(key,text)=>holds.push({key,text});
 const alert=(key,text)=>alerts.push({key,text});
 const trace=receiptTrace(book,q);
 const blocked=trace&&!trace.same?'旧轮回执仅存查':trace?.changedScope?'登记范围已变，仅存查':trace?.identity?'回执身份不符，仅存查':'';
 if(trace?.identity)hold(trace.identity,'供方或方案编号不同于原回执，请恢复原文。另一份报价需独立凭证，单独新增');
 if(trace&&(!trace.same||trace.changedScope))hold('scope',trace.same?'内部采购范围已变，请还原登记范围或按新要求重新询价':'原询价与当前版次、单位或交付要求不同，请取得本轮报价');
 else if(trace?.historical)alert('source','原报价来自历史轮次，请确认仍适用');
 if(trace?.edited)alert('source','采购改值，金额或条款已编辑。请在询价记录中对照供方原始回执');
 if(trace?.deviation&&q.scope==='match')alert('source','供方原报有偏差，请保留接受变更的书面依据');
 if(sourceSuffix(q))hold('source','手填方案不能借用回执标识，请核对并改填独立凭证');
 function read(k,name,parse,positive=false){
  const v=parse(q[k]);
  if(v===null||positive&&v<=0)gap(k,name+(q[k].trim()?'格式或范围有误':'待填'));
  return v;
 }
 const moq=read('moq','起订量',quantity),step=read('multiple','整包倍数',quantity);
 let ppm=q.quality==='accepted'?1000000:null;
 if(!q.quality)gap('quality','确认按合格量还是交货量付费');
 if(q.quality==='delivered'){
  ppm=read('pass','预计合格率',v=>decimal(v,4,100),true);
  if(ppm)alert('pass','按预期合格率备料，短损与补货责任需另核');
  if(ppm&&ppm<=10000)alert('pass','预计合格率不高于 1%，若表示 98% 请填 98');
 }
 if(!q.taxMode)gap('taxMode','确认含税或未税');
 const tax=read('tax','货物税率',taxRate),pack=read('pack','每组包装费',quoteAmount),freight=read('freight','整批运费',absolute);
 let fTax=tax;
 if(freight){
  if(!q.freightTax)gap('freightTax','明确运费对应税率');
  if(q.freightTax==='custom')fTax=read('freightRate','运费税率',taxRate);
 }
 if(tax&&tax<100)alert('tax','货物税率不足 1%，若表示 13% 请填 13');
 if(freight&&q.freightTax==='custom'&&fTax&&fTax<100)alert('freightRate','运费税率不足 1%，请核对百分数');
 const sample=read('sample','打样总额',absolute);
 const fees=[],caps=[];
 for(const [k,name] of [['mold','模具'],['gauge','检具']]){
  let fee=0;
  if(!q[k])gap(k,'确认'+name+'费用口径');
  if(q[k]==='extra')fee=read(k+'Money',name+'单列总额',absolute,true);
  if(q[k]==='included')alert(k,name+'已含单价，确认摊销终点及降价条款');
  if(q[k]==='cap'){
   const unit=read(k+'Money',name+'每组已含摊额',quoteAmount,true);
   const end=read(k+'End',name+'停止摊销数量',quantity);
   if(unit&&end)caps.push({unit:BigInt(unit),end,key:k});
  }
  fees.push(fee);
 }
 const tiers=[];
 let prev=0;
 const included=caps.reduce((sum,c)=>sum+c.unit,0n);
 q.tiers.forEach((tier,i)=>{
  const from=quantity(tier.from),unit=quoteAmount(tier.unit),descriptor='第 '+(i+1)+' 阶';
  if(!from||from<=prev)gap('from-'+i,descriptor+'起量须为正整数并递增');
  if(!unit)gap('unit-'+i,descriptor+'单价须大于 0 且最多 6 位小数');
  else if(BigInt(unit)<=included)gap('unit-'+i,descriptor+'单价须高于内含摊额之和');
  else if(unit<5000)alert('unit-'+i,descriptor+'单价不足半分，小批金额可能舍入为零，请按整批核价');
  if(i&&unit>tiers[i-1]?.unit)alert('unit-'+i,descriptor+'单价上升，核实范围和费率');
  tiers.push({from,unit});
  if(from)prev=from;
 });
 if(!book.title.trim())hold('title','补充比价组名称');
 if(!book.spec.trim())hold('spec','补充图纸版次、交付地和计价范围');
 if(!dateOk(book.date))hold('date','核对比价日期');
 if(!q.supplier.trim())hold('supplier','补充供应商或方案名');
 if(!q.process.trim())hold('process','补充制造路线和表面处理');
 if(q.scope!=='match')hold('scope',q.scope==='deviation'?'范围有偏差，先确认替代边界':'核对同图同版、供货范围和结算条件');
 if(!q.source.trim())hold('source','补充报价单号或书面凭证');
 if(!q.terms.trim())hold('terms','补充付款、交货条件');
 if(!dateOk(q.quoted))hold('quoted','补充有效报价日期');
 if(!dateOk(q.valid))hold('valid','补充报价有效期');
 if(dateOk(q.quoted)&&dateOk(q.valid)&&q.valid<q.quoted)hold('valid','有效期早于报价日期');
 else if(dateOk(book.date)){
  if(dateOk(q.quoted)&&q.quoted>book.date)hold('quoted','报价晚于比价日期');
  if(dateOk(q.valid)&&q.valid<book.date)hold('valid','报价已过期，需更新');
 }
 const lead={};
 for(const [field,target,name] of [['sampleDays','sampleTarget','样件'],['leadDays','leadTarget','量产']]){
  const days=decimal(q[field],0,36500);
  const max=book[target].trim()?decimal(book[target],0,36500):null;
  if(days===null)hold(field,'补充'+name+'交付天数');
  if(book[target].trim()&&max===null)hold(target,name+'目标须填自然日天数');
  const late=max===null||days===null?null:days-max;
  if(late>0)alert(field,name+'比目标晚 '+late+' 天，需确认加急费用');
  lead[field]={days,late};
 }
 if(!q.risk.trim())alert('risk','记录验收、返修及未结事项的证据');
 if(gaps.length||blocked)return {q,gaps,holds,alerts,lead,trace,blocked,ready:false,config:null};
 const flat=[freight,...fees,sample].map((v,i)=>taxLine(BigInt(v)*10000n,i===0?fTax:tax,q.taxMode));
 const config={moq,step,ppm,tiers:tiers.map(t=>({...t,unit:BigInt(t.unit)})),caps,pack:BigInt(pack),
   flat,tax,mode:q.taxMode,flatNet:flat.reduce((n,r)=>n+r.net,0)};
 return {q,gaps,holds,alerts,lead,trace,config,ready:!holds.length};
}

// Gross up once for buyer-borne defects, then apply MOQ and the packing
// multiple. A tier applies to the whole billed order, not just excess units.
function bill(config,n){
 const base=Math.ceil(n*1000000/config.ppm);
 return Math.ceil(Math.max(base,config.moq)/config.step)*config.step;
}
function tariff(config,purchased){
 for(let i=config.tiers.length-1;i>=0;i--)if(purchased>=config.tiers[i].from)return config.tiers[i];
 return null;
}
function credits(config,purchased){
 let credit=0n;
 for(const c of config.caps)if(purchased>c.end)credit+=BigInt(purchased-c.end)*c.unit;
 return credit;
}
export function calculate(a,need){
 const c=a.config;
 if(a.blocked)return {error:a.blocked,key:'scope'};
 if(!Number.isInteger(need)||need<1||need>limits.qty)return {error:'请填 1 至 1 亿组的整数需求',key:'qty'};
 if(!c)return {error:'待补 '+a.gaps.length+' 项费用或数量',key:a.gaps[0]?.key};
 return priceOrder(c,need,bill(c,need));
}
function priceOrder(c,need,paid){
 if(!Number.isSafeInteger(paid)||paid>1e9)return {error:'计费量超过 10 亿组，请核对良率与包装倍数',key:'pass'};
 const tier=tariff(c,paid);
 if(!tier)return {error:'未报 '+paid+' 组适用价格',key:'from-0',paid};
 const count=BigInt(paid),deduct=credits(c,paid);
 const amount=count*tier.unit-deduct;
 const lines=[taxLine(amount,c.tax,c.mode),taxLine(count*c.pack,c.tax,c.mode),...c.flat];
 const net=lines.reduce((s,v)=>s+v.net,0),gross=lines.reduce((s,v)=>s+v.gross,0);
 if(!Number.isSafeInteger(net)||!Number.isSafeInteger(gross))return {error:'合计金额超出精度范围，请缩小数量或核对单价',key:'unit-0'};
 const good=Math.floor(paid*c.ppm/1000000);
 const base=Math.ceil(need*1000000/c.ppm);
 const oneTime=lines.slice(3).reduce((s,v)=>s+v.net,0);
 const included=c.caps.reduce((s,item)=>s+BigInt(Math.min(paid,item.end))*item.unit,0n);
 const den=BigInt(c.mode==='gross'?10000+c.tax:10000);
 const raised=cents(amount*100n+(amount-included)*5n,den*100n);
 // Tooling is embedded in the goods line. The cash effect must be the
 // difference of the two rounded line amounts, not a second rounded fee.
 const reduction=rounded(amount+deduct,den)-BigInt(lines[0].net);
 const retained=lines[0].net-cents(amount-included,den);
 return {need,paid,base,good,over:good-need,tier:Number(tier.unit)/1e6,from:tier.from,net,gross,
   unit:net/100/need,oneTime,lines,
   subcent:lines[0].net===0,retained,reduction:reduction>BigInt(Number.MAX_SAFE_INTEGER)?null:Number(reduction),
   shock:Number.isSafeInteger(raised)?raised-lines[0].net:null};
}

// Compare only quoted thresholds, rounded to the required packing multiple.
// This is an alternate order at the original demand, never a silent change
// to the requested baseline. Pricing excludes holding and expiry costs.
export function tierOpportunity(a,r){
 if(!r||r.error||r.subcent||!a.config)return null;
 const c=a.config;
 let best=null;
 for(const tier of c.tiers){
  if(tier.from<=r.paid)continue;
  const alt=priceOrder(c,r.need,Math.ceil(tier.from/c.step)*c.step);
  if(!alt.error&&!alt.subcent&&alt.net<r.net&&(!best||alt.net<best.net))best=alt;
 }
 return best?{paid:best.paid,from:best.from,extra:best.paid-r.paid,over:best.over,net:best.net,gross:best.gross,difference:r.net-best.net}:null;
}
export function compare(book){
 const audits=book.offers.map(q=>audit(book,q)),qty=quantity(book.qty);
 const columns=demands(book).map(value=>{
   const need=quantity(value);
   const results=audits.map(a=>calculate(a,need));
   const baseline=results[book.base];
   for(const [index,r] of results.entries()){
    r.diff=audits[book.base].ready&&audits[index].ready&&!baseline.error&&!r.error&&!baseline.subcent&&!r.subcent?r.net-baseline.net:null;
    r.opportunity=tierOpportunity(audits[index],r);
   }
   return {need,value,results};
 });
 return {audits,columns,primary:columns[0].results,qty};
}

// Skip only proven constant-cost intervals. At each point, each supplier's
// current billable quantity covers every demand up to floor(paid * pass).
// Compute the next actual transition for either supplier. This accounts for
// ties at cent precision, MOQ plateaus, tier cliffs and repeated reversals.
function stepAt(c,n){
 const paid=bill(c,n);
 if(paid>1e9)throw Error('计费量超出范围，无法扫描。');
 const t=tariff(c,paid);
 if(!t){
   const below=(Math.ceil(c.tiers[0].from/c.step)-1)*c.step;
   return {net:null,end:Math.floor(below*c.ppm/1000000)};
 }
 const count=BigInt(paid);
 const product=count*t.unit-credits(c,paid);
 const den=BigInt(c.mode==='gross'?10000+c.tax:10000);
 const goods=cents(product,den);
 if(goods===0)return {net:null,end:Math.floor(paid*c.ppm/1000000)};
 const net=goods+cents(count*c.pack,den)+c.flatNet;
 if(!Number.isSafeInteger(net)||c.mode==='net'&&net*(1+c.tax/10000)>Number.MAX_SAFE_INTEGER)
  throw Error('金额超过可比较范围，请核对单价或数量。');
 return {net,end:Math.floor(paid*c.ppm/1000000)};
}
export function crossover(base,other,end){
 if(!base.ready||!other.ready)throw Error('请先补全基础口径和报价证据。');
 if(!Number.isSafeInteger(end)||end<1||end>limits.scan)throw Error('扫描上限须为 1 至 100 万之间的整数。');
 const out={end,start:null,first:null,lower:null,sustained:null,turns:0,spans:[],spanCount:0,last:null};
 let a,b,prior=0;
 for(let n=1;n<=end;){
  if(!a||n>a.end)a=stepAt(base.config,n);
  if(!b||n>b.end)b=stepAt(other.config,n);
  const hi=Math.min(a.end,b.end,end);
  if(hi<n)throw Error('无法确定下一阶梯，请核对数量。');
  const sign=a.net===null||b.net===null?null:Math.sign(b.net-a.net);
  if(!out.last||out.last.sign!==sign){
   out.last={from:n,to:hi,sign};
   out.spanCount++;
   if(out.spans.length<8)out.spans.push(out.last);
  }else out.last.to=hi;
  if(sign!==null){
   if(out.start===null)out.start=n;
   if(sign<=0){
    if(out.first===null)out.first=n;
    if(out.sustained===null)out.sustained=n;
   }else out.sustained=null;
   if(sign<0&&out.lower===null)out.lower=n;
   if(sign&&prior&&sign!==prior)out.turns++;
   if(sign)prior=sign;
  }else{
   out.sustained=null;
   prior=0;
  }
  n=hi+1;
 }
 return out;
}

export function feeText(q,k){
 if(q[k]==='extra')return '另付 '+q[k+'Money']+' 元';
 if(q[k]==='cap')return '单价内含 '+q[k+'Money']+' 元/组，前 '+q[k+'End']+' 组收取';
 return feeModes[q[k]]||'待核';
}
export function deliveryText(a,k){
 const lead=a.lead[k];
 if(lead.days===null)return '待核';
 const diff=lead.late;
 return lead.days+' 天'+(diff===null?'':diff>0?' · 晚 '+diff+' 天':diff===0?' · 如期':' · 早 '+(-diff)+' 天');
}
