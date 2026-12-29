// Lengths are stored as integer micrometres throughout packing and balance
// checks. Mass and currency use decimal integer arithmetic at the final step.
export const cutLimits=Object.freeze({plans:128,rows:120,pieces:1_000_000,bars:1_000_000,length:1_000_000,refs:150000});
export const minimumUnits={bars:'支',meters:'米',kg:'kg'};
export const categories=[
 ['net','成品净长'],['allowance','加工加长'],['kerf','全部锯缝'],['ends','端部实废'],
 ['short','短尾废料'],['reuse','可复用尾料'],['unknown','尾料待判'],['sealed','未开封整支']
];
export const trimText=v=>typeof v==='string'?v.trim():'';
export function scaled(v,precision=3,max=cutLimits.length){
 const s=trimText(v).replace(/[０-９]/g,ch=>String.fromCharCode(ch.charCodeAt(0)-65248)).replaceAll('，',',').replaceAll('．','.');
 if(!s||s.length>32||!/^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\.\d+)$/.test(s))return null;
 const [whole,frac='']=s.replaceAll(',','').split('.');
 if(frac.length>precision)return null;
 const n=Number(whole+frac.padEnd(precision,'0'));
 return Number.isSafeInteger(n)&&n<=max*10**precision?n:null;
}
export function exactDigits(n,digits,trim=true){
 if(n==null)return '';
 const s=String(n).padStart(digits+1,'0');
 if(!digits)return s;
 const frac=trim?s.slice(-digits).replace(/0+$/,''):s.slice(-digits);
 return s.slice(0,-digits)+(frac?'.'+frac:'');
}
export const millimetres=n=>exactDigits(n,3);
export const metres=n=>exactDigits(n,6);
export function kilograms(result,length){
 if(length==null||result.meterMass==null)return null;
 return exactDigits(BigInt(length)*BigInt(result.meterMass),12);
}
export function valueCents(result,length){
 if(length==null||result.meterMass==null||result.price==null)return null;
 const product=BigInt(length)*BigInt(result.meterMass)*BigInt(result.price);
 return (product+5000000000000000n)/10000000000000000n;
}
export function unitValue(result,length){
 const value=valueCents(result,length);
 return value===null?null:exactDigits(value,2,false);
}

function compile(sheet){
 const errors=[],warnings=[];
 const error=(field,text)=>errors.push({field,text});
 function read(field,name,value,options={}){
  const {precision=3,max=cutLimits.length,positive=false,optional=false}=options;
  if(optional&&typeof value==='string'&&!value.trim())return null;
  const parsed=scaled(value,precision,max);
  if(parsed===null||positive&&parsed<=0)error(field,name+'须为'+(positive?'正':'非负')+
    (precision?'数，最多 '+precision+' 位小数':'整数')+'，上限 '+max+'。');
  return parsed;
 }
 const stock=read('stock','整支定尺',sheet.stock,{positive:true});
 const kerf=read('kerf','单刀锯缝',sheet.kerf);
 const front=read('front','头端总切除',sheet.front);
 const back=read('back','尾端总切除',sheet.back);
 const extra=read('extra','每件统一加长',sheet.extra);
 const threshold=read('reuse','尾料复用门槛',sheet.reuse,{optional:true});
 const meterMass=read('kgm','原坯米重',sheet.kgm,{positive:true,precision:6,max:1e6,optional:true});
 const price=read('price','原料未税单价',sheet.price,{precision:6,max:1e8,optional:true});
 const unit=sheet.unit,flush=sheet.flush;
 if(!Object.hasOwn(minimumUnits,unit))error('unit','请选择起订单位。');
 const moq=read('moq','起订量',sheet.moq,unit==='bars'?{precision:0,max:cutLimits.bars}:{precision:6,max:1e8});
 const multiple=read('multiple','整包倍数',sheet.multiple,{precision:0,max:cutLimits.bars,positive:true});
 if(front>0&&front<kerf)error('front','头端总切除须含一刀锯缝，无头端切除请填 0。');
 if(back>0&&back<kerf)error('back','尾端总切除须含一刀锯缝，无尾端切除请填 0。');
 const usable=stock-front-back,trimCuts=Number(front>0)+Number(back>0);
 if(stock>0&&usable<=0)error('stock','两端总切除须小于整支定尺。');
 const capacity=usable+(flush?kerf:0);
 const rows=[];
 let pieces=0;
 if(!Array.isArray(sheet.rows)||!sheet.rows.length||sheet.rows.length>cutLimits.rows)error('rows','每个方案需有 1 至 '+cutLimits.rows+' 种长度。');
 else for(const [index,row] of sheet.rows.entries()){
  const n=index+1,pre='第 '+n+' 行';
  const length=read('length-'+index,pre+'净长',row.length,{positive:true});
  const count=read('qty-'+index,pre+'件数',row.qty,{positive:true,precision:0,max:cutLimits.pieces});
  const added=typeof row.extra==='string'&&!row.extra.trim()?extra:read('extra-'+index,pre+'加长',row.extra);
  const blank=length+added,weight=blank+kerf;
  if(length>0&&added!=null&&kerf!=null&&front!=null&&back!=null&&stock&&usable>0&&weight>usable&&!(flush&&blank===usable)){
   const reason=blank>usable?'毛坯长超过可用定尺。':!flush&&blank===usable?'毛坯恰好占满可用长。请核实端面能否直接使用，或换长料。':'切完不足一刀锯缝，请换长料或调整加长。';
   error('length-'+index,pre+reason);
  }
  pieces+=count||0;
  rows.push({index,name:trimText(row.name)||'规格 '+n,length,count,extra:added,blank,weight});
 }
 if(pieces>cutLimits.pieces)error('rows','单方案最多试排 '+cutLimits.pieces+' 件，请拆分订单。');
 if(!sheet.confirmed)warnings.push('请核实同牌号、状态、截面和表面要求，异料不可合排。');
 if(!meterMass)warnings.push('缺原坯米重，暂不估重或计价。');
 else if(!trimText(sheet.price))warnings.push('未填未税单价，金额保留空白。');
 if(price===0)warnings.push('已按零元计算，请核实是否确为免费来料。');
 if(threshold===null)warnings.push('未定复用门槛，如有尾料将单列待判。');
 if(kerf===0)warnings.push('按零锯缝理想试排，量产前确认实际刀宽。');
 if(flush)warnings.push('已允许末件恰好用尽齐端时少切一刀，需核实端面、夹持与公差。');
 return {errors,warnings,stock,usable,capacity,kerf,front,back,trimCuts,flush,threshold,meterMass,price,unit,moq,multiple,rows,pieces};
}

// With exact-end use, each piece reserves its own kerf and the bar gains
// one kerf of virtual capacity. A positive final gap smaller than this
// virtual allowance is impossible. At zero gap only, no last cut is needed.
function fits(left,w,virtual){
 let n=Math.floor(left/w);
 const gap=left-n*w;
 if(n&&gap>0&&gap<virtual)n--;
 return n;
}
function add(group,copies,item,count){
 return {copies,left:group.left-item.weight*count,sequence:[...group.sequence,{index:item.index,count}]};
}
// Pack runs of identical cuts and bars in bulk. Work scales with the number
// of row types and distinct patterns rather than the number of ordered pieces.
function pack(order,c,preferTight){
 const virtual=c.flush?c.kerf:0;
 const fresh={left:c.capacity,sequence:[]};
 let groups=[];
 for(const item of order){
  let remaining=item.count;
  if(preferTight)groups.sort((a,b)=>a.left-b.left);
  const next=[];
  for(const group of groups){
   const n=remaining?fits(group.left,item.weight,virtual):0;
   if(!n){next.push(group);continue}
   const full=Math.min(group.copies,Math.floor(remaining/n));
   if(full){next.push(add(group,full,item,n));remaining-=full*n}
   let untouched=group.copies-full;
   if(untouched&&remaining){
    next.push(add(group,1,item,remaining));remaining=0;untouched--;
   }
   if(untouched)next.push({...group,copies:untouched});
  }
  if(remaining){
   const n=fits(c.capacity,item.weight,virtual);
   if(!n)throw Error('试排容量校验失败，请核对净长、端切及锯缝。');
   const count=Math.floor(remaining/n);
   if(count)next.push(add(fresh,count,item,n));
   if(remaining%n)next.push(add(fresh,1,item,remaining%n));
  }
  groups=next;
 }
 let bars=0,discard=0,retained=0,saved=0;
 for(const g of groups){
  const direct=c.flush&&g.left===0;
  const tail=direct?0:g.left-virtual;
  if(tail<0||!g.sequence.length||!(g.copies>0))throw Error('出现无法实现的余料，请复核端面和锯缝设置。');
  const kind=!tail?'none':c.threshold==null?'unknown':tail>=c.threshold?'reuse':'short';
  Object.assign(g,{direct,tail,kind});
  bars+=g.copies;
  if(kind==='short')discard+=tail*g.copies;
  if(kind==='reuse')retained+=g.copies;
  if(direct)saved+=g.copies;
 }
 const cuts=c.pieces-saved+bars*c.trimCuts;
 // Fewer opened bars first. At equal bar count, reduce cutting waste and
 // unusable tails, then avoid fragmenting salvage across many pieces.
 return {groups,bars,cuts,saved,score:[bars,discard+cuts*c.kerf,retained,groups.length,cuts]};
}
function better(a,b){
 if(!b)return true;
 for(let j=0;j<a.score.length;j++)if(a.score[j]!==b.score[j])return a.score[j]<b.score[j];
 return false;
}
function choose(c){
 const descending=[...c.rows].sort((a,b)=>b.weight-a.weight||a.index-b.index);
 const total=descending.reduce((s,x)=>s+x.weight*x.count,0);
 const sumBound=Math.ceil(total/c.capacity);
 let prefix=0,countBound=0;
 for(const item of descending){
  prefix+=item.count;
  // For this prefix every piece consumes at least item.weight.
  countBound=Math.max(countBound,Math.ceil(prefix/Math.floor(c.capacity/item.weight)));
 }
 const lower=Math.max(sumBound,countBound);
 let best=null,trials=0;
 const seen=new Set();
 function attempt(order,tight,title){
  const key=(tight?'B':'F')+order.map(item=>item.index).join(',');
  if(seen.has(key))return;
  seen.add(key);trials++;
  const candidate=pack(order,c,tight);
  if(better(candidate,best))best={...candidate,algorithm:title};
 }
 attempt(descending,true,'长件优先 · 最紧余量');
 if(descending.length>1){
  attempt(descending,false,'长件优先 · 首个可用');
  attempt(c.rows,true,'订单顺序 · 最紧余量');
  attempt(descending.slice().sort((a,b)=>b.weight*b.count-a.weight*a.count),true,'总用量优先');
  attempt(descending.slice().sort((a,b)=>b.count-a.count),true,'数量优先');
  const alternating=[];
  for(let j=0,k=descending.length-1;j<=k;j++,k--){
   alternating.push(descending[j]);if(j<k)alternating.push(descending[k]);
  }
  attempt(alternating,true,'长短交替');
  const max=Math.min(18,descending.length-1);
  for(let i=0;i<max;i++){
   const j=Math.floor(i*(descending.length-1)/max);
   const order=descending.slice();
   [order[j],order[j+1]]=[order[j+1],order[j]];
   attempt(order,true,'相邻长度换序');
  }
 }
 if(!best||best.bars<lower)throw Error('试排低于理论下界，请核对输入。');
 return {...best,trials,lower,sumBound,countBound,gap:best.bars-lower};
}
function ceilDiv(n,d){return (n+d-1n)/d}
function minimum(c){
 if(!c.moq)return 0;
 if(c.unit==='bars')return c.moq;
 const kg=c.unit==='kg';
 if(kg&&!c.meterMass)return null;
 const min=kg?ceilDiv(BigInt(c.moq)*1000000n,BigInt(c.stock)*BigInt(c.meterMass)):ceilDiv(BigInt(c.moq),BigInt(c.stock));
 return min>BigInt(cutLimits.bars)?Infinity:Number(min);
}
export function arrange(sheet){
 const c=compile(sheet);
 if(c.errors.length)return {...c,valid:false};
 const best=choose(c);
 const minBars=minimum(c);
 if(minBars===null)c.warnings.push('按重量起订，需有原坯米重才能判断采购支数和未开封余量。');
 const purchased=minBars===null?null:Math.ceil(Math.max(minBars,best.bars)/c.multiple)*c.multiple;
 if(purchased>cutLimits.bars){
  c.errors.push({field:'moq',text:'起订或整包折算超过 '+cutLimits.bars+' 支，请核实单位或按批拆分。'});
  return {...c,valid:false};
 }
 const unopened=purchased===null?null:purchased-best.bars;
 const gross=purchased===null?null:purchased*c.stock;
 const opened=best.bars*c.stock;
 const ledger={
  net:c.rows.reduce((s,r)=>s+r.length*r.count,0),
  allowance:c.rows.reduce((s,r)=>s+r.extra*r.count,0),
  kerf:c.kerf*best.cuts,
  ends:(c.front+c.back-c.trimCuts*c.kerf)*best.bars,
  short:0,reuse:0,unknown:0,sealed:unopened===null?null:unopened*c.stock
 };
 const demands=c.rows.map(r=>({...r,net:r.length*r.count,totalBlank:r.blank*r.count,actual:0,cuts:0}));
 let bars=0,sawCuts=0,tailCount=0;
 best.groups.forEach((g,index)=>{
  let used=c.front+c.back,pieces=0,cuts=0;
  g.sequence.forEach((step,j)=>{
   const demand=demands[step.index];
   step.cuts=step.count-Number(g.direct&&j===g.sequence.length-1);
   step.span=demand.blank*step.count+c.kerf*step.cuts;
   demand.actual+=step.count*g.copies;demand.cuts+=step.cuts*g.copies;
   pieces+=step.count;cuts+=step.cuts;used+=step.span;
  });
  if(g.kind!=='none'){ledger[g.kind]+=g.tail*g.copies;tailCount+=g.copies}
  g.pieces=pieces;g.cuts=cuts;g.totalCuts=cuts+c.trimCuts;g.index=index;
  bars+=g.copies;sawCuts+=g.totalCuts*g.copies;
  if(used+g.tail!==c.stock)throw Error('单支定尺长度不平衡，暂停输出。');
 });
 const blank=ledger.net+ledger.allowance;
 const knownWaste=ledger.kerf+ledger.ends+ledger.short;
 const balance=blank+knownWaste+ledger.reuse+ledger.unknown;
 if(bars!==best.bars||sawCuts!==best.cuts||demands.some(r=>r.actual!==r.count)||balance!==opened||
  gross!==null&&balance+ledger.sealed!==gross)throw Error('件数、裁切刀数或物料总长校验未通过，暂停输出。');
 const occupied=ledger.unknown?null:opened-ledger.reuse;
 const scrap=ledger.unknown?null:knownWaste;
 if(unopened>0)c.warnings.push('起订或整包限制产生 '+unopened+' 支未开封库存，不计端切与锯耗。');
 // Different net lengths may lead to the same saw setting. Keep original
 // demand rows intact and add a separate tally of cuts per blank length.
 const lengths=new Map();
 for(const d of demands){
  if(!lengths.has(d.blank))lengths.set(d.blank,{blank:d.blank,rows:[],count:0,cuts:0,totalBlank:0});
  const bucket=lengths.get(d.blank);
  bucket.rows.push(d.index+1);bucket.count+=d.count;bucket.cuts+=d.cuts;bucket.totalBlank+=d.totalBlank;
 }
 const byBlank=Array.from(lengths.values()).sort((a,b)=>b.blank-a.blank);
 return {...c,...best,valid:true,demands,byBlank,ledger,blank,opened,gross,minBars,purchased,unopened,tailCount,occupied,scrap,
  cutPieces:c.pieces-best.saved,cutTrims:best.bars*c.trimCuts,balanced:true};
}
