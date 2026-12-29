import {qualify} from './volume-control.js';
import {samePlace} from './model-quality.js';
import {loadedScope} from './bom-range.js';

// A quantity ledger always describes one stable production recipe.
// The batch used as evidence and the quantity under negotiation are independent.
export const ownership={
 '':'选择废料归属',
 none:'无可回收废料',
 credit:'供方出售，全额冲减零件价',
 split:'供方出售，按约定比例冲减',
 buyer:'实物返我方，我方另行处置',
 keep:'供方保留，约定不冲减'
};
export const taxModes={'':'税价待选',net:'未税',gross:'含税'};
export const weightModes={g:'g / 组',kg:'kg / 组',lot:'kg / 实绩批'};
export const priceUnits={ton:'元 / 吨',kg:'元 / kg'};
export const claimUnits={group:'元 / 组',lot:'元 / 批'};
export const titles={
 net:'合格净重',feed:'实际投料',scrap:'可回收量',owner:'废料归属',share:'冲减比例',
 basis:'用量单位',good:'实绩合格组数',qty:'本次调价组数',request:'供方要求',requestUnit:'调价单位',
 requestMode:'要求税价',requestRate:'成品税率',
 rawOld:'原料旧价',rawNew:'原料新价',rawUnit:'原料价单位',rawMode:'原料税价',rawOldRate:'原料旧税率',rawNewRate:'原料新税率',
 saleOld:'废料旧价',saleNew:'废料新价',saleUnit:'废料价单位',saleMode:'废料税价',saleOldRate:'废料旧税率',saleNewRate:'废料新税率',
 caseName:'供应商 / 图号版次',process:'工艺',grade:'原料牌号',oldTime:'原采价期',newTime:'新采价期',source:'采价依据',record:'实绩与回收凭证'
};
export const textLimits={caseName:120,process:60,grade:80,oldTime:48,newTime:48,source:240,record:420};
export const priceRecovery=owner=>['credit','split','buyer'].includes(owner);
const pos=n=>Number.isFinite(n)&&n>0;
const text=s=>typeof s==='string'?s.trim():'';
const token=s=>text(s).normalize('NFKC').replace(/\s+/g,'').toLowerCase();
export function partSummary(base){
 if(base.demo)return '虚构铝支架 · 仅作演练';
 const head=base.parts[0];
 return head?'#'+head.id+' '+head.name+(base.parts.length>1?' 等 '+base.parts.length+' 件合为一组':' · 一件一组'):'未关联选件';
}

// Only the matching selection can supply a density. Net mass is derived from
// unrounded mm³, never a displayed rounded kg value or the cost stock field.
export function snapshot({model,selection,cost}){
 const parts=Array.from(selection||[]);
 if(!parts.length)throw Error('请先选择同材零件，再打开原料调价核对。');
 const ids=new Set();
 let members;
 for(const p of parts){
  if(!Number.isSafeInteger(p?.id)||p.id<0||ids.has(p.id))throw Error('选件编号异常或重复，请重新选择。');
  ids.add(p.id);
  if(model?.parts?.[p.id]!==p&&!(members??=new Set(model?.parts||[])).has(p))
   throw Error('图纸或选件已切换，请按当前图纸重新选择。');
 }
 const base={parts:parts.map(p=>({id:p.id,name:text(p.name).slice(0,180)||'未命名',hidden:p.mesh?.visible===false})),
   range:loadedScope(model),mass:'',origin:'',material:'',density:null,process:'',warnings:[],issue:'',pending:false,demo:false};
 const warn=s=>base.warnings.push(s);
 const stop=s=>{base.issue=s;return base};
 const hidden=base.parts.filter(p=>p.hidden).length;
 if(hidden)warn('本组含 '+hidden+' 件当前隐藏件，仍计入重量。');
 if(base.range)warn('局部载入 · '+base.range+'。仅核对这组选件。');
 const repetitions=parts.length>1?samePlace(parts).size:0;
 if(repetitions)warn('疑似同位 '+repetitions+' 项，先核对数量与重复装配。');
 const tags=new Map();
 for(const p of parts){
  const label=text(p.cad?.material);
  if(label)tags.set(token(label),label.slice(0,90));
 }
 if(tags.size>1)warn('所选件有不同原图材料标记，混材请分开核对。');
 let b,report;
 try{
  b=cost?.physicalBasis?.(parts);
  report=cost?.report?.();
 }catch{return stop('未取得当前选件的重量依据，可填入实称净重。')}
 base.pending=!!report?.pending;
 if(!b||!pos(b.density)||b.density>100)
  return stop(report?.pending?'侧栏仍在测算，稍后刷新或填实称净重。':'当前选件的密度或几何待核，可手填实称净重。');
 base.density=b.density;base.material=text(b.material).slice(0,textLimits.grade);
 const row=k=>report?.rows?.find?.(x=>x?.[0]===k)?.[1];
 base.process=text(row('工艺')).slice(0,textLimits.process);
 if(repetitions||tags.size>1)return stop('自动合计暂停。请重选同材零件，或核实数量与材质后填实称值。');
 if(tags.size===1&&!tags.has(token(base.material)))
  warn('原图材料标记“'+tags.values().next().value+'”，侧栏按“'+(base.material||'自定密度')+'”估算，请复核。');
 if(parts.length>1)warn('按同材相加，不扣交叠。每组数量和材料请核实。');
 // Also honor a blocked sidebar result, for example manual volume > envelope,
 // invalid density or a malformed manual volume retained from an old draft.
 const shown=row('净重估算');
 if(shown!=null&&(!text(shown)||/^(?:—|未填|待核|待确认)/.test(text(shown))))
  return stop('侧栏净重待核，请检查体积、密度或改用实称值。');
 let volume=0;
 if(b.manual){
  if(!pos(b.manualVolumeMm3))return stop('侧栏手填净体积无效，请按实称值录入。');
  volume=b.manualVolumeMm3;
  base.origin='侧栏手填净体积 × 假设密度';
  warn('侧栏采用手填体积，请核对 CAD 版次与单位。');
 }else{
  if(!Array.isArray(b.meshes)||b.meshes.length!==parts.length)return stop('网格未就绪，稍后刷新或填实称净重。');
  const origins=new Set();
  for(const [i,p] of parts.entries()){
   const r=qualify(b.meshes[i],p.cad);
   if(r.problem||!pos(r.volume))return stop('#'+p.id+' '+(r.problem||'净体积待核')+'，可补实称净重。');
   volume+=r.volume;origins.add(r.basis);
  }
  base.origin=[...origins].join('、')+' × 假设密度';
 }
 const g=volume*b.density/1000;
 if(!pos(g)||g<.000001||g>1e9)return stop('净重超出录入范围，请核查图纸单位。');
 base.mass=String(Number(g.toFixed(6)));
 return base;
}
export function newCase(base){
 return {net:base.mass,netSource:base.mass?'side':'manual',basis:'g',feed:'',scrap:'',owner:'',share:'',good:'',
  rawOld:'',rawNew:'',rawMode:'',rawUnit:'ton',rawOldRate:'',rawNewRate:'',
  saleOld:'',saleNew:'',saleMode:'',saleUnit:'kg',saleOldRate:'',saleNewRate:'',
  request:'',requestUnit:'group',requestMode:'',requestRate:'',qty:'',
  process:base.process,grade:base.material,caseName:'',oldTime:'',newTime:'',source:'',record:''};
}
export function exercise(){
 const base={parts:[],demo:true,mass:'',origin:'',density:null,range:'',material:'',process:'',issue:'',warnings:[]};
 const data={...newCase(base),net:'320',feed:'500',scrap:'150',owner:'credit',
   rawOld:'22600',rawNew:'24860',rawMode:'gross',rawOldRate:'13',rawNewRate:'13',
   saleOld:'12',saleNew:'13.2',saleMode:'net',request:'1.13',requestMode:'gross',requestRate:'13',qty:'5000',
   process:'型材锯切、铣削',grade:'虚构铝材 A',caseName:'演练厂 · 支架 R1',oldTime:'演练月甲',newTime:'演练月乙',
   source:'虚构原料月均价与洁净铝屑回收单。全部单价与税率仅作算例。',
   record:'模拟出入库与称重单。双方约定供方出售废料，回收价差全额冲减零件价。'};
 return {base,data};
}

// Decimal input and exact rational operations keep tax division, lot/part
// conversion and scrap allocation unrounded up to the final display.
const abs=n=>n<0n?-n:n;
function rat(n,d=1n){
 if(!d)throw Error('分母不能为零');
 if(d<0n){d=-d;n=-n}
 let a=abs(n),b=d;
 while(b)[a,b]=[b,a%b];
 return {n:n/a,d:d/a};
}
const plus=(x,y)=>rat(x.n*y.d+y.n*x.d,x.d*y.d);
const minus=(x,y)=>rat(x.n*y.d-y.n*x.d,x.d*y.d);
const times=(x,y)=>rat(x.n*y.n,x.d*y.d);
const div=(x,y)=>rat(x.n*y.d,x.d*y.n);
const zero=rat(0n),hundred=rat(100n),kilo=rat(1000n);
export const direction=x=>x==null?null:x.n>0n?1:x.n<0n?-1:0;
export function decimalText(x,places=6,min=0,signed=false){
 if(!x)return '—';
 const unit=10n**BigInt(places),m=(abs(x.n)*unit*2n+x.d)/(x.d*2n);
 const sign=x.n<0n?'−':signed&&x.n>0n?'+':'';
 if(x.n!==0n&&m===0n)return (x.n<0n?'微降':signed?'微增':'')+'不足 '+(places?'0.'+'0'.repeat(places-1)+'1':'1');
 const whole=(m/unit).toString().replace(/\B(?=(\d{3})+(?!\d))/g,',');
 const decimals=places?(m%unit).toString().padStart(places,'0').replace(/0+$/,'').padEnd(min,'0'):'';
 return sign+whole+(decimals?'.'+decimals:'');
}
export const cash=(x,batch=false)=>decimalText(x,batch?2:6,2,true);
export function readAmount(raw,{negative=false,positive=false,digits=6,max=1e9}={}){
 // Normalize the decimal keyboard's full-width forms only. Superscripts,
 // fractions, percentages and units must not turn into plain numbers.
 const value=text(raw).replace(/[０-９＋－．，]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0)).replace(/^−/,'-');
 if(!value||value.length>36||!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value))return null;
 const [str,frac='']=value.replaceAll(',','').split('.');
 if(frac.length>digits)return null;
 const amount=rat(BigInt(str+frac),10n**BigInt(frac.length));
 if(positive&&amount.n<=0n||!negative&&amount.n<0n||abs(amount.n)>BigInt(max)*amount.d)return null;
 return amount;
}
const okKey=(obj,k)=>typeof k==='string'&&!!k&&Object.hasOwn(obj,k);
export function evaluate(f,base){
 const issues=[],missing=[],proof=[],flags=[];
 const need=(key,msg)=>{(text(f[key])?issues:missing).push({key,msg});return null};
 const amount=(key,rule={},message='须填有效数值')=>{
  const v=readAmount(f[key],rule);
  if(!v)return need(key,titles[key]+(text(f[key])?message:'待填'));
  return v;
 };
 const opt=(key,values)=>okKey(values,f[key])?f[key]:need(key,'请选择'+titles[key]);
 const count=k=>amount(k,{digits:0,positive:true,max:1e8},'须为 1 至 1 亿的整数');
 const mass=k=>amount(k,{positive:true},'须为正数，最多 6 位小数');
 const rate=k=>amount(k,{digits:4,max:100},'须为 0 至 100，最多 4 位小数');
 const unTax=(v,mode,taxKey)=>{
  const tax=mode==='gross'?rate(taxKey):null;
  if(tax&&tax.n>0n&&tax.n<tax.d){
   const point=decimalText(times(tax,hundred),4);
   flags.push(titles[taxKey]+'按 '+decimalText(tax,4)+'% 处理。若指 '+point+'%，请填 '+point+'。');
  }
  if(!v||!mode)return null;
  return mode==='net'?v:tax?div(times(v,hundred),plus(hundred,tax)):null;
 };
 function prices(kind){
  const unit=opt(kind+'Unit',priceUnits),mode=opt(kind+'Mode',taxModes);
  const convert=k=>{
   const v=amount(k,{positive:kind==='raw'},kind==='raw'?'须大于 0，最多 6 位小数':'不能为负，最多 6 位小数');
   const n=unTax(v,mode,k+'Rate');
   return n&&unit?(unit==='ton'?div(n,kilo):n):null;
  };
  const old=convert(kind+'Old'),current=convert(kind+'New');
  if(old?.n&&current?.n&&(old.n*current.d>=current.n*old.d*100n||current.n*old.d>=old.n*current.d*100n))
   flags.push((kind==='raw'?'原料':'废料')+'两期未税价相差至少百倍，请核实吨与千克。');
  return {old,current,delta:old&&current?minus(current,old):null};
 }
 let net=mass('net');
 if(f.netSource==='side'&&net&&(base.mass!==f.net||token(f.grade)!==token(base.material))){
  net=need('net','材料或重量已改，请核实密度后重新填净重');
 }
 const basis=opt('basis',weightModes),good=basis==='lot'?count('good'):null;
 function grams(key){
  const v=mass(key);
  if(!v||!basis)return null;
  if(basis==='g')return v;
  return basis==='kg'?times(v,kilo):good?div(times(v,kilo),good):null;
 }
 const feed=grams('feed'),owner=opt('owner',ownership);
 const scrap=owner==='none'?zero:owner?grams('scrap'):null;
 const share=owner==='split'?amount('share',{positive:true,digits:4,max:100},'须大于 0 且不超过 100%'):owner==='credit'?hundred:zero;
 const loss=feed&&net?minus(feed,net):null;
 let rest=null;
 if(loss&&loss.n<0n)need('feed','实际投料小于净重，请检查单位和合格组数');
 else if(loss&&scrap){
  const d=minus(loss,scrap);
  if(d.n<0n)need('scrap','净重与回收量合计不能超过投料');
  else rest=d;
 }
 const raw=prices('raw'),sale=priceRecovery(owner)?prices('sale'):null;
 const rawImpact=feed&&raw.delta&&(!loss||loss.n>=0n)?div(times(feed,raw.delta),kilo):null;
 const recovery=sale?rest&&sale.delta?div(times(scrap,sale.delta),kilo):null:owner?zero:null;
 const discount=recovery&&share?div(times(recovery,share),hundred):null;
 const direct=owner==='buyer'?recovery:owner?zero:null;
 // Require the full material balance. A partial gross figure can never
 // stand in for the part-price component during negotiation.
 const part=rest&&rawImpact&&discount?minus(rawImpact,discount):null;
 const combined=part&&direct?minus(part,direct):null;
 const qty=count('qty');
 const requestUnit=opt('requestUnit',claimUnits),mode=opt('requestMode',taxModes);
 const claimValue=unTax(amount('request',{negative:true,max:1e12},'须为正、负或 0，最多 6 位小数'),mode,'requestRate');
 const claim=claimValue&&requestUnit?(requestUnit==='group'?claimValue:qty?div(claimValue,qty):null):null;
 const gap=claim&&part?minus(claim,part):null;
 const implied=gap&&raw.delta.n?div(times(plus(claim,discount),kilo),raw.delta):null;
 const floor=net&&scrap?plus(net,scrap):null;
 const impliedLow=!!(implied&&floor&&minus(implied,floor).n<0n);
 const totals={};
 for(const [key,v] of Object.entries({rawImpact,discount,direct,part,combined,claim,gap}))totals[key]=qty&&v?times(v,qty):null;
 if(claim?.n&&part?.n){
  if(direction(claim)!==direction(part))flags.push('供方要求与材料项的涨跌方向相反，请先核对符号及价格范围。');
  const factor=div(claim,part);
  if(abs(factor.n)===1000n*factor.d||abs(factor.n)*1000n===factor.d)
   flags.push('两项变动相差 1,000 倍，请核对每组与每批、克与千克、元/吨与元/kg。');
 }
 for(const key of Object.keys(textLimits)){
  if(!text(f[key]))proof.push({key,msg:titles[key]+'待补'});
  else if(f[key].length>textLimits[key]||/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(f[key]))
   issues.push({key,msg:titles[key]+'过长或含特殊控制字符'});
 }
 if(token(f.newTime)&&token(f.newTime)===token(f.oldTime))proof.push({key:'newTime',msg:'两期相同，请核对采价区间'});
 if(token(f.grade)==='自定义')proof.push({key:'grade',msg:'请写明实际原料牌号'});
 return {issues,missing,proof,flags,net,feed,scrap,rest,share,good,owner,qty,raw,sale,rawImpact,recovery,discount,direct,
  part,combined,claim,gap,implied,impliedLow,floor,totals,
  status:issues.length?'录入待修正':!part?'待补用量或价格':!gap?'供方口径待补':!qty?'调价批量待填':flags.length?'口径待复核':proof.length?'依据待补':'试算完成 · 待复核'};
}
