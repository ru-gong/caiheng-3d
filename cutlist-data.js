import {cutLimits,scaled,exactDigits,millimetres,metres,kilograms,unitValue,minimumUnits,categories} from './cutlist-engine.js';

const controls=/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/g;
export const cleanLabel=(v,n)=>String(v??'').replace(controls,' ').slice(0,n);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const textOk=(v,n)=>typeof v==='string'&&v.length<=n&&cleanLabel(v,n)===v;
const schemeKeys=['key','title','profile','stock','kerf','front','back','extra','reuse','kgm','price','unit','moq','multiple','flush','confirmed','note','rows'];
const rowKeys=['key','name','length','qty','extra'];
export const numberFields=['stock','kerf','front','back','extra','reuse','kgm','price','moq','multiple'];
function idsFrom(key){
 if(typeof key!=='string'||key.length>160000||key!==''&&!/^(?:0|[1-9]\d{0,8})(?:,(?:0|[1-9]\d{0,8}))*$/.test(key))
  throw Error('定尺方案的图件编号格式无效。');
 return key?key.split(',').map(Number):[];
}
function normalizeKey(key){return [...new Set(idsFrom(key))].sort((a,b)=>a-b).join(',')}
function seedNumber(value,up=false){
 if(!Number.isFinite(value)||value<0||up&&value===0)return '';
 const scale=up?1000:1e6;
 const n=value*scale;
 const rounded=up?Math.ceil(n-Number.EPSILON*n*4):Math.round(n);
 if(value>0&&rounded===0||!Number.isSafeInteger(rounded))return '';
 return exactDigits(rounded,up?3:6);
}
export function sourceSeed({key='',name='',length=null,coreLength=null,kgm=null,price=null}={}){
 const out={key:normalizeKey(key),name:cleanLabel(name,100).trim(),length:seedNumber(length,true),
  kgm:kgm>0?seedNumber(kgm):'',price:seedNumber(price)};
 // A stock-fit bar already includes both face allowances. Round its combined
 // blank once, then split off the rounded core. A row-level zero is explicit
 // so the book-wide allowance cannot be applied a second time on import.
 if(coreLength!=null){
  const blank=scaled(out.length),core=scaled(seedNumber(coreLength,true));
  if(!core||!blank||core>blank){out.length='';return out}
  out.length=millimetres(core);
  out.extra=millimetres(blank-core);
 }
 return out;
}
export const newRow=(seed={})=>({key:seed.key||'',name:seed.name||'',length:seed.length||'',qty:'',extra:seed.extra??''});
export function newPlan(seed=sourceSeed()){
 return {key:seed.key,title:seed.name||'自定义定尺',profile:'',stock:'',kerf:'',front:'0',back:'0',extra:'0',reuse:'',
  kgm:seed.kgm,price:seed.price,unit:'bars',moq:'0',multiple:'1',flush:false,confirmed:false,note:'',rows:[newRow(seed)]};
}
export function demoPlan(){
 return {...newPlan(),title:'虚构演练 · 同截面框料',profile:'演练截面 A，同牌号及表面处理',
  stock:'6000',kerf:'3',front:'5',back:'5',extra:'2',reuse:'250',moq:'8',multiple:'2',kgm:'1.2',price:'25',
  note:'演练数值仅供操作练习。',rows:[
   {...newRow(),name:'长边',length:'1980',qty:'8'},
   {...newRow(),name:'横梁',length:'1250',qty:'6',extra:'4'},
   {...newRow(),name:'短边',length:'780',qty:'6'}
  ]};
}
function validate(data,parts){
 const fail=()=>{throw Error('定尺排料底稿的方案、字段或实例范围无效。')};
 if(!exact(data,['version','active','plans'])||data.version!==1||!Array.isArray(data.plans)||!data.plans.length||data.plans.length>cutLimits.plans)fail();
 const allowed=parts?new Set(Array.from(parts,p=>p.id)):null;
 const keys=new Set();
 let refs=0;
 function checkKey(key){
  const ids=idsFrom(key);
  if(normalizeKey(key)!==key||(refs+=ids.length)>cutLimits.refs||allowed&&ids.some(id=>!allowed.has(id)))fail();
 }
 for(const p of data.plans){
  if(!exact(p,schemeKeys)||keys.has(p.key)||!textOk(p.title,100)||!textOk(p.profile,200)||!textOk(p.note,500)||
    typeof p.unit!=='string'||!Object.hasOwn(minimumUnits,p.unit)||typeof p.confirmed!=='boolean'||typeof p.flush!=='boolean'||
    !numberFields.every(k=>textOk(p[k],32))||!Array.isArray(p.rows)||!p.rows.length||p.rows.length>cutLimits.rows)fail();
  checkKey(p.key);keys.add(p.key);
  const seen=new Set();
  for(const r of p.rows){
   if(!exact(r,rowKeys)||!textOk(r.name,100)||!['length','qty','extra'].every(k=>textOk(r[k],32))||r.key&&seen.has(r.key))fail();
   checkKey(r.key);
   seen.add(r.key);
  }
 }
 if(!keys.has(data.active))fail();
}
export function writePlans(plans,active){
 if(!plans.size)return undefined;
 const data={version:1,active:plans.has(active)?active:plans.keys().next().value,plans:Array.from(plans.values())};
 validate(data);
 return structuredClone(data);
}
export function readPlans(data,parts){
 if(data===undefined)return {plans:new Map(),active:''};
 validate(data,parts);
 const plans=new Map(data.plans.map(p=>[p.key,structuredClone(p)]));
 return {plans,active:data.active};
}
export function references(plan){
 return plan.rows.reduce((sum,row)=>sum+(row.key?row.key.split(',').length:0),plan.key?plan.key.split(',').length:0);
}
export function readCuts(text){
 if(typeof text!=='string'||text.length>60000)throw Error('选区过长，请只复制所需的下料行。');
 const lines=text.replace(/^\ufeff/,'').replace(/\r\n?/g,'\n').split('\n');
 const rows=[];
 let first=true,total=0;
 for(const [index,line] of lines.entries()){
  if(!line.trim())continue;
  const fields=line.split('\t').map(s=>s.trim());
  if(first&&/^(名称|零件名|件名|标识)$/.test(fields[0])&&/长/.test(fields[1]||'')){
   const headings=fields.map(s=>s.toLowerCase().replace(/[\s()（）·/]/g,''));
   if(fields.length<3||fields.length>4||!/^(?:成品)?净长(?:mm|毫米)?$/.test(headings[1])||
    !/^(?:件数|数量|数量件)$/.test(headings[2])||fields.length===4&&!/^(?:(?:单件|每件|工艺)?(?:总)?加长)(?:mm|毫米)?$/.test(headings[3]))
     throw Error('表头不匹配。请使用名称、净长 mm、件数、加长 mm。只接受毫米，加长列可省。');
   first=false;continue;
  }
  first=false;
  const [name,length,qty,extra='']=fields;
  const count=scaled(qty,0,cutLimits.pieces);
  if(fields.length<3||fields.length>4||!textOk(name,100)||!length||!(scaled(length)>0)||!count||extra&&scaled(extra)===null)
   throw Error('粘贴第 '+(index+1)+' 行无法识别。按名称、净长 mm、件数、加长 mm 排列，最后一列可空。');
  rows.push({key:'',name,length,qty,extra});total+=count;
 }
 if(!rows.length||rows.length>cutLimits.rows||total>cutLimits.pieces)throw Error('请粘贴 1 至 '+cutLimits.rows+' 行，合计不超过 '+cutLimits.pieces+' 件。');
 return rows;
}
export const tailLabel={none:'无尾料',short:'短尾废料',reuse:'可复用尾料',unknown:'尾料待判'};
export function cutOrder(group){
 return group.sequence.map(s=>'第 '+(s.index+1)+' 行 × '+s.count).join(' → ')+(group.direct?'（末件用齐端）':'');
}
function csv(v){
 if(v==null)return '';
 if(typeof v==='number')return Number.isFinite(v)?String(v):'';
 let s=String(v).replace(controls,' ').replace(/[\u00ad\u200b-\u200f\u2028\u2029\u2060]/g,' ').trim();
 if(/^[=+@\-＝＋＠－]/.test(s)||/^0\d+$/.test(s))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
}
export function cutCsv(sheet,result,demo=false){
 if(!result.valid||!result.balanced)throw Error('请先核对完整排料结果。');
 const r=result;
 const head=['用途','方案','材料及截面','记录类别','行序或项目','零件名或说明','来源实例 ID（从 0 起）','件数','单件净长 mm','单件总加长 mm',
  '单件毛坯长 mm','支数','分切刀数','端切刀数','合计长度 m','估重 kg','整支采购未税金额 元','参考料值 元','单支尾料 mm','尾料处理','参数或补充依据'];
 const lines=[head.map(csv).join(',')];
 const purpose=demo?'虚构演练 · 内部试排':'内部定尺试排 · 待复核';
 function add(type,label,{note='',ids='',count='',length='',extra='',blank='',bars='',pieces='',ends='',total=null,money=null,value=null,tail='',kind='',details=''}={}){
  const idList=ids?ids.split(','):[];
  const idCell=idList.length>2500?'见来源分段，共 '+idList.length+' 个实例':idList.join('、');
  lines.push([purpose,sheet.title,sheet.profile,type,label,note,idCell,count,length,extra,blank,bars,pieces,ends,metres(total),
   kilograms(r,total),money,value,tail,kind,details].map(csv).join(','));
  if(idList.length>2500)for(let i=0;i<idList.length;i+=2500)
   add('来源分段',label,{note:'第 '+(i/2500+1)+' 段',ids:idList.slice(i,i+2500).join(',')});
 }
 add('采购','整支采购',{bars:r.purchased,total:r.gross,money:unitValue(r,r.gross),details:'含未开封整支，不扣尾料或废料残值。'});
 add('用量','实际开料',{bars:r.bars,count:r.pieces,pieces:r.cutPieces,ends:r.cutTrims,total:r.opened});
 add('用量','毛坯总长',{total:r.blank,details:'成品净长加加工加长。'});
 add('折算','本单耗料',{total:r.occupied,value:unitValue(r,r.occupied),details:'开料总长扣可复用尾料。待判尾料存在时不算。'});
 add('折算','成品净长',{total:r.ledger.net,value:unitValue(r,r.ledger.net),details:'按原坯米重折算，非机加工后的成品净重。'});
 add('核对','支数下界',{bars:r.lower,details:'试排与下界相差 '+r.gap+' 支。采用'+r.algorithm+'，试排 '+r.trials+' 种次序。'});
 for(const [label,val] of [
  ['定尺 mm',sheet.stock],['单刀锯缝 mm',sheet.kerf],['头端切除总长 mm',sheet.front],
  ['尾端切除总长 mm',sheet.back],['统一加长 mm',sheet.extra],['可复用门槛 mm',sheet.reuse||'待核'],
  ['末件可用齐端',sheet.flush?'允许恰好用尽时少切一刀':'每件预留一刀'],['起订量',sheet.moq+' '+minimumUnits[sheet.unit]],
  ['包装倍数 支',sheet.multiple],['原坯米重 kg/m',sheet.kgm||'未填'],['未税材料价 元/kg',sheet.price||'未填'],
  ['同材同截面',sheet.confirmed?'用户已勾选核实':'尚待核对'],['备注',sheet.note]
 ])add('参数',label,{details:val});
 add('参数','来源组',{ids:sheet.key});
 for(const [k,v] of categories)add('长度平衡',v,{total:r.ledger[k],bars:k==='sealed'?r.unopened:'',details:k==='ends'?'端切总长已扣掉端切锯缝，锯缝在上行。':''});
 for(const x of r.demands)add('下料需求',x.index+1,{note:x.name,ids:sheet.rows[x.index].key,count:x.count,
  length:millimetres(x.length),extra:millimetres(x.extra),blank:millimetres(x.blank),pieces:x.cuts,total:x.totalBlank,
  details:'本行成品净长 '+metres(x.net)+' m'});
 if(r.byBlank.length<r.demands.length)for(const x of r.byBlank)add('按毛坯长度汇总','需求行 '+x.rows.join('、'),{
  blank:millimetres(x.blank),count:x.count,pieces:x.cuts,total:x.totalBlank,details:'与下料需求为同一批用量，勿重复相加。'});
 for(const g of r.groups)add('排料方式',g.index+1,{note:cutOrder(g),count:g.pieces*g.copies,bars:g.copies,
   pieces:g.cuts*g.copies,ends:r.trimCuts*g.copies,total:r.stock*g.copies,tail:millimetres(g.tail),kind:tailLabel[g.kind],
   details:'每支分切 '+g.cuts+' 刀，端切 '+r.trimCuts+' 刀。'});
 add('口径','总长平衡',{details:'只汇总“长度平衡”各项。头尾切除输入各含一刀锯缝，未开封整支不计锯耗。'});
 add('口径','付款范围',{details:'参考料值不能与整支采购额相加。未计加工、夹持约束、良率、运费、税费和回收抵扣。'});
 for(const text of r.warnings)add('待核','工艺及采购条件',{details:text});
 return '\ufeff'+lines.join('\r\n')+'\r\n';
}
