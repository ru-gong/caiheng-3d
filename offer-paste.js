// Explicit mapping for copied worksheet values only. No clipboard reads,
// workbook macros, automatic scope approval or writes to existing offers.
import {D,newQuote,limits,decimal,quantity,dateOk,audit,calculate} from './offer-engine.js';

const columns=[
 ['code','方案编号',['方案号','方案ID','分组编号','分组号','报价组号','方案分组']],
 ['supplier','供应商',['供应商名称','供应商简称','厂商','供方','供方名称','厂家','公司名称','报价方']],
 ['process','工艺路线',['工艺','制造工艺','工艺方案','生产工艺','加工工艺','工艺名称']],
 ['from','阶梯起量（组）',['起量','起量组','阶梯起量','起始数量','起报数量','阶梯数量','数量下限','数量阶梯','起始组数']],
 ['unit','单价（元/组）',['单价','报价单价','组单价','价格','单价元','阶梯单价','每组单价','单价人民币']],
 ['taxMode','税价口径',['报价口径','报价含税','税价','是否含税','含税或未税','含税情况']],
 ['tax','货物税率（%）',['税率','税率%','货物税率','增值税率','增值税率%','税点']],
 ['moq','起订量（组）',['起订量','最小起订量','MOQ','MOQ组','最小订单量','最小订购量']],
 ['multiple','整包倍数（组）',['整包倍数','订货倍数','包装倍数','最小包装量','MPQ','订购倍数']],
 ['quality','结算口径',['结算方式','合格量口径','质量结算','付费依据']],
 ['pass','预计合格率（%）',['预计合格率','合格率','合格率%','良率','良率%','预计良率','预计良率%']],
 ['pack','包装费（元/组）',['包装费','包装单价','包装元/组','每组包装费']],
 ['freight','运费（元/批）',['运费','运输费','单批运费','运费元','整批运费','每批运费','运输元/批']],
 ['freightTax','运费税率',['运费税率%','运输税率','运输税率%']],
 ['mold','模具口径',['模具费口径','模具计费','模具收费方式']],
 ['moldFlat','模具总费（元）',['模具费','模具总价','模具费元','模具单列总额','模具单列总额元']],
 ['moldUnit','模具摊额（元/组）',['模具摊额','模具每组摊额','模具摊销单价']],
 ['moldEnd','模具止摊组数',['模具摊销数量','模具摊销量','模具止摊量']],
 ['gauge','检具口径',['检具费口径','检具计费','检具收费方式']],
 ['gaugeFlat','检具总费（元）',['检具费','检具总价','检具费元','检具单列总额','检具单列总额元']],
 ['gaugeUnit','检具摊额（元/组）',['检具摊额','检具每组摊额','检具摊销单价']],
 ['gaugeEnd','检具止摊组数',['检具摊销数量','检具摊销量','检具止摊量']],
 ['sample','打样总额（元）',['样件费','打样费','打样费用','打样费元','样品费','打样总额']],
 ['sampleDays','样件交期（自然日）',['样件交期','样品交期','样件天数','打样交期','打样天数','样件交期天']],
 ['leadDays','量产交期（自然日）',['量产交期','交期天','批量交期','量产天数','量产交期天','到货天数']],
 ['source','报价凭证',['凭证','报价单号','报价编号','报价依据','来源','依据']],
 ['quoted','报价日期',['报价日','出价日期']],
 ['valid','有效至',['失效日','截止日','有效期至','报价有效期至']],
 ['terms','付款与交货条件',['付款交货条件','商务条件','付款条件','付款及交货条件']],
 ['risk','风险与待办',['风险','风险说明','备注','待办','风险和待办']],
 ['grossUnit','含税单价（元/组）',['含税单价','含税价','含税单价元','含税价格','单价含税','单价含税元/组']],
 ['netUnit','未税单价（元/组）',['未税单价','未税价格','不含税单价','未税价','不含税价','未税单价元','单价未税','不含税单价元/组']],
 ['currency','币种',['货币','货币单位','结算币种','报价币种','currency','ccy']],
 ['measure','计价单位',['报价单位','单价单位','单位','计费单位','计量单位','uom','unit','unit of measure']]
];
export const mappingNames=Object.fromEntries([['','不导入'],...columns.map(([k,n])=>[k,n])]);
export const templateKeys=columns.slice(0,30).map(([k])=>k);
const textLimit={supplier:100,code:60,process:100,source:240,terms:240,risk:600};
const rateKeys=['tax','pass','freightTax'];
const integers=['from','moq','multiple','moldEnd','gaugeEnd'];
const norm=h=>h.normalize('NFKC').toLowerCase().trim().replace(/[\s·()【】\[\]\-_：:]/g,'');
const aliases=new Map();
for(const [key,name,words] of columns)for(const s of [name,...words])aliases.set(norm(s),key);
export const headingTSV=()=>templateKeys.map(key=>mappingNames[key]).join('\t');
export const headingCSV=()=>'\ufeff'+templateKeys.map(key=>'"'+mappingNames[key]+'"').join(',')+'\r\n';
export function pastedExample(){
 const common={code:'示例-甲',supplier:'虚构一厂',process:'CNC',from:'1',unit:'18',taxMode:'未税',tax:'13%',
  moq:'100',multiple:'10',quality:'按合格量付',pack:'0.4',freight:'120',freightTax:'同货物',
  mold:'无',gauge:'另付',gaugeFlat:'2600',sample:'600',sampleDays:'8',leadDays:'24',
  source:'虚构报价 01',quoted:'2026-06-01',valid:'2026-07-01',terms:'示例到厂月结',risk:'示例记录'};
 const third={...common,code:'示例-乙',supplier:'虚构二厂',process:'压铸',from:'500',unit:'13.56',
  taxMode:'含税',moq:'500',multiple:'20',quality:'按交货量付',pass:'98%',freightTax:'9%',
  mold:'到量降价',moldUnit:'2',moldEnd:'5000',gauge:'已含',gaugeFlat:'',source:'虚构报价 02'};
 return [headingTSV(),...[common,{code:'示例-甲',from:'1000',unit:'16.5'},third].map(row=>templateKeys.map(k=>row[k]??'').join('\t'))].join('\r\n');
}

const badChars=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;
export function parsePaste(input){
 if(typeof input!=='string'||input.length>150000)throw Error('一次最多粘贴 15 万字，请分批处理。');
 const body=input.replace(/^\ufeff/,'').replace(/\r\n?/g,'\n');
 if(badChars.test(body))throw Error('内容含隐藏控制字符，请检查原表。');
 const records=[];
 let row=[],value='',quoted=false,closed=false;
 function cell(){
  if(row.length>=48)throw Error('一次最多 48 列。');
  row.push(value.trim());value='';closed=false;
 }
 function line(){
  cell();if(row.some(Boolean))records.push(row);row=[];
  if(records.length>limits.offers*limits.tiers+1)throw Error('最多 120 行报价，请分批粘贴。');
 }
 for(let i=0;i<body.length;i++){
  const c=body[i];
  if(quoted){
   if(c==='"'){
    if(body[i+1]==='"'){value+='"';i++}
    else{quoted=false;closed=true}
   }else value+=c==='\t'?' ':c;
  }else if(c==='\t')cell();
  else if(c==='\n')line();
  else if(closed&&c.trim())throw Error('引号字段格式异常，请从表格重新复制。');
  else if(c==='"'&&!value&&!closed)quoted=true;
  else value+=c;
 }
 if(quoted)throw Error('引号未闭合，请重新复制完整行。');
 line();
 if(records.length<2)throw Error('请一起复制第一行表头和至少一行报价。');
 const header=records.shift();
 if(header.length<2)throw Error('未识别到表格列。请在 Excel 中选择多列后复制。');
 if(header.some(s=>s.length>100||s.includes('\n')))throw Error('表头过长或含换行，请改为单行列名。');
 const rows=records.map((values,i)=>{
  if(values.slice(header.length).some(Boolean))throw Error('第 '+(i+2)+' 行超出表头列数，请检查错位。');
  return {line:i+2,cells:header.map((_,j)=>values[j]??'')};
 });
 return {header,rows,mapping:header.map(h=>aliases.get(norm(h))||'')};
}

function equivalent(v,table,key){
 const value=norm(v);
 for(const [code,names] of Object.entries(table))if(names.includes(value))return code;
 throw Error(mappingNames[key]+'无法识别，请核对模板写法');
}
function decimalInput(v,key,digits,max,positive=false){
 const n=decimal(v,digits,max);
 if(n===null||positive&&n===0)throw Error(mappingNames[key]+'请填'+(positive?'正':'非负')+'数，最多 '+digits+' 位小数');
 return String(n/10**digits);
}
function normalizeCell(value,k,header,count){
 const raw=value.trim();
 if(!raw)return '';
 if(Object.hasOwn(textLimit,k)){
  if(raw.length>textLimit[k])throw Error(mappingNames[k]+'超过 '+textLimit[k]+' 字');
  return k==='risk'?raw:raw.replaceAll('\n',' ');
 }
 const v=raw.normalize('NFKC').trim();
 if(k==='currency'){
  if(!/^(?:人民币|CNY|RMB|元|¥)$/i.test(v))throw Error('仅支持人民币，请先换算币种并记录依据');
  return 'CNY';
 }
 if(k==='measure'){
  if(!/^(?:(?:元|CNY|RMB)\/)?(?:组|套|sets?)$/i.test(v)&&!(count===1&&/^(?:(?:元|CNY|RMB)\/)?(?:件|个|只|pcs?\.?|ea)$/i.test(v)))
    throw Error('单位不匹配，请使用每组人民币金额');
  return '组';
 }
 if(k==='taxMode'){
  if(norm(header)==='是否含税'&&(v==='是'||v==='否'))return v==='是'?'gross':'net';
  return equivalent(v,{gross:['含税','价税合计','含税报价'],net:['未税','不含税','未税报价','不含税报价']},k);
 }
 if(k==='quality')return equivalent(v,{accepted:['按合格量付','按合格量','合格量','合格品结算'],delivered:['按交货量付','按交货量','交货量','按到货量']},k);
 if(k==='mold'||k==='gauge')return equivalent(v,{
  none:['无','无此费用','免','免费','不收'],extra:['另付','单列','另收','另付总额','单独收取'],
  included:['含','已含','单价已含','含在单价'],cap:['到量降价','含摊销,到量降价','到量止摊']
 },k);
 if(k==='quoted'||k==='valid'){
  const m=/^(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})日?$/.exec(v);
  const date=m&&[m[1],m[2].padStart(2,'0'),m[3].padStart(2,'0')].join('-');
  if(!dateOk(date))throw Error(mappingNames[k]+'请用有效日期，如 2026-06-01');
  return date;
 }
 if(k==='sampleDays'||k==='leadDays'){
  const n=decimal(v.replace(/(?:自然日|天)$/,''),0,36500);
  if(n===null)throw Error(mappingNames[k]+'须为非负的自然日整数，不能代入工作日');
  return String(n);
 }
 if(rateKeys.includes(k)){
  if(k==='freightTax'&&['同货物','同税率','同货款'].includes(v))return 'same';
  const percent=v.endsWith('%'),cleaned=percent?v.slice(0,-1):v;
  const x=decimalInput(cleaned,k,k==='pass'?4:2,100,k==='pass');
  if(!percent&&Number(x)>0&&Number(x)<=1)throw Error(mappingNames[k]+'存在比例歧义。请明确写 13%、1% 或 0.13% 等');
  return x;
 }
 if(integers.includes(k)){
  const n=quantity(v);
  if(!n)throw Error(mappingNames[k]+'须为 1 至 1 亿的整数');
  return String(n);
 }
 const source=v.replace(/^(?:人民币|CNY|RMB|¥)\s*/i,'').replace(/元$/,'');
 if(['unit','netUnit','grossUnit','pack','moldUnit','gaugeUnit'].includes(k))
  return decimalInput(source,k,6,1e7,k!=='pack');
 return decimalInput(source,k,2,1e10);
}
const slot=k=>['grossUnit','netUnit'].includes(k)?'unit':k;
const perGroup=new Set(['unit','grossUnit','netUnit','pack','moldUnit','gaugeUnit']);
const perBatch=new Set(['sample','freight','moldFlat','gaugeFlat']);
const pieceUnit=/(?:每|[/∕⁄])(?:件|个|只|颗|枚|台|片|支|根|条|张|块|pcs?|ea\b)|元[件个只根条]$/i;
const otherUnit=/(?:每|[/∕⁄])(?:\d|[十百千万]|公?斤|公斤|克|吨|kg|g\b|t\b|[cm]?m[23]?\b|米|毫米|厘米|公分|平方|平米|立方|箱|袋|盒|包|卷|双|对|副|板|瓶|小时|工时|分钟|box|carton|pair|pack|bag|roll|dozen)|(?:每公斤|每千克|每米|米价|公斤价|重量单价|元每吨)/i;
const bulkUnit=/(?:\d+|[十百千万])(?:件|个|只|套|组|颗|枚|台|片|支|根|条|张|块|pcs?|ea|sets?)/i;
// A heading mapped by hand can still specify a physical unit or a pack.
// Inspect the original heading before treating a tier/MOQ as whole groups.
const pieceCount=/(?:件|个|只|颗|枚|台|片|支|根|条|张|块|pcs?|ea)$/i;
const foreignCount=/(?:包装箱|箱|盒|副|袋|卷|瓶|包|双|对|公斤|千克|克|吨|斤|米|公分|box(?:es)?|cartons?|pairs?|packs?|bags?|rolls?|dozens?|kg|[cm]m[23]?|m[23]|(?:^|[^a-z]|moq|mpq|qty)[gmt])$/i;
const foreign=/(?:usd|eur|hkd|jpy|gbp|twd|krw|cad\b|aud\b|美元|美金|欧元|日元|英镑|韩元|港[币元]|台币|加元|澳元|万元|千元|[$€£₩]|工作日)/i;
const warn=(group,text)=>{if(!group.warnings.includes(text))group.warnings.push(text)};
function merge(group,key,value,line){
 if(!value)return;
 const current=group.values[key];
 if(current&&current!==value)group.errors.push('第 '+line+' 行的'+mappingNames[key]+'与同编号的第 '+group.origins[key]+' 行冲突');
 else if(!current){group.values[key]=value;group.origins[key]=line}
}
function finish(group,book){
 const q=newQuote(),v=group.values;
 if(group.sourceTax.size>1||v.taxMode&&[...group.sourceTax].some(t=>v.taxMode!==t))
  group.errors.push('原表税价标记与所选价格列冲突。请先把单价、运费和一次性费用统一为含税或未税。');
 if(!v.supplier)group.errors.push('缺供应商名称');
 if(group.tiers.length>limits.tiers)group.errors.push('每家最多 10 档单价');
 if(group.lines.length>1)warn(group,'同编号合并为一份方案，通用字段沿用组内已填值');
 const starts=group.tiers.map(t=>t.from);
 if(new Set(starts).size!==starts.length)group.errors.push('同编号存在重复起量，请去重或更换方案编号');
 if(starts.some((n,i)=>i&&Number(n)<Number(starts[i-1])))warn(group,'阶梯已按起量升序排列');
 q.tiers=group.tiers.sort((a,b)=>Number(a.from)-Number(b.from));
 for(const key of Object.keys(q)){
  if(Object.hasOwn(v,key)&&!['scope','tiers','freightTax'].includes(key))q[key]=v[key];
 }
 if(v.freightTax){
  q.freightTax=v.freightTax==='same'?'same':'custom';
  if(q.freightTax==='custom')q.freightRate=v.freightTax;
 }
 if(q.pass&&q.quality!=='delivered')group.errors.push('填了合格率，请确认按交货量付。按合格量付时请移除此列，避免重复折损');
 for(const [key,name] of [['mold','模具'],['gauge','检具']]){
  const flat=v[key+'Flat'],unit=v[key+'Unit'],end=v[key+'End'];
  if(q[key]==='cap'){
   if(flat)group.errors.push(name+'同时出现单列总额与摊额，请仅保留一种');
   q[key+'Money']=unit||'';
  }else{
   if(unit||end)group.errors.push(name+'填有摊额或止摊量，计费口径应为“到量降价”');
   if(q[key]==='extra'){
    if(flat==='0')group.errors.push(name+'金额为 0 时请明确选“无”或“已含”');
    q[key+'Money']=flat||'';
   }else if(flat&&!(flat==='0'&&['included','none'].includes(q[key])))group.errors.push(name+'总费与费用口径不一致，请确认是否另付');
  }
 }
 const a=audit(book,q);
 for(const x of a.gaps)if(/须高于内含/.test(x.text))group.errors.push(x.text);
 group.q=q;
 group.trial=calculate(a,quantity(book.qty));
 group.gaps=a.gaps;
 group.holds=a.holds;
 group.duplicate=false;
 return group;
}
export function mapPaste(parsed,mapping,book){
 const {header,rows}=parsed,groups=new Map(),errors=[],warnings=[],used=new Map(),ignored=[];
 if(mapping.length!==header.length||mapping.some(k=>!Object.hasOwn(mappingNames,k)))throw Error('列对应关系无效。');
 const count=book.ids.length||1;
 mapping.forEach((k,i)=>{
  const name=header[i]||'第 '+(i+1)+' 列',h=norm(name).replace(/\.$/,'');
  if(!k){if(rows.some(r=>r.cells[i]))ignored.push(name);return}
  const field=slot(k);
  if(used.has(field))errors.push('“'+name+'”与“'+used.get(field)+'”重复对应'+mappingNames[field]+'，仅能选择一列');
  used.set(field,name);
  if(!Object.hasOwn(textLimit,k)&&(foreign.test(h)||otherUnit.test(h)||bulkUnit.test(h)||
   integers.includes(k)&&(foreignCount.test(h)||/(?:^|[^a-z])(?:g|m|t)[\s.)\]】]*$/i.test(name.normalize('NFKC')))||
   perGroup.has(k)&&/(?:总价|总额|合计|小计|整批|批价|每批|\/批|每单|\/单|整单|每票|\/票)/.test(h)||
   perBatch.has(k)&&(pieceUnit.test(h)||/(?:每组|\/组|每套|\/套|\/sets?\b|单价)/.test(h))))
    errors.push('“'+name+'”单位与模板不一致，请先换算后再粘贴');
  if(count>1&&!Object.hasOwn(textLimit,k)&&(pieceUnit.test(h)||integers.includes(k)&&pieceCount.test(h)))
    errors.push('“'+name+'”按件计量，当前每组有 '+count+' 个实例，请先换成每组报价');
  if(k==='unit'&&/(?:含税|未税)/.test(h))errors.push('请把“'+name+'”对应到含税或未税单价，避免漏掉原口径');
  if(k==='grossUnit'&&/(?:不含税|未税)/.test(h)||k==='netUnit'&&/(?:^|[^不])含税/.test(h))
    errors.push('“'+name+'”与选定的税价口径相反');
 });
 for(const k of ['supplier','from','unit'])if(!used.has(k))errors.push('请指定'+mappingNames[k]+'列');
 if(ignored.length)warnings.push('未导入 '+ignored.length+' 列　'+ignored.join('、'));
 if(!used.has('code'))warnings.push('没有方案编号，每行将单独新增。同一报价含多档时，请补相同编号。');
 for(const {line,cells} of rows){
  const codeIndex=mapping.indexOf('code'),code=cells[codeIndex]||'';
  const id=code?'code:'+code:'row:'+line;
  if(!groups.has(id))groups.set(id,{values:{},origins:{},lines:[],tiers:[],errors:[],warnings:[],sourceTax:new Set()});
  const g=groups.get(id);g.lines.push(line);
  const t={from:'',unit:''};
  for(let i=0;i<mapping.length;i++){
   const key=mapping[i],original=aliases.get(norm(header[i]));
   try{
    // A column can be excluded from import but still contradict the price
    // unit, currency or tax basis. Do not let hiding it bypass these checks.
    if(cells[i]&&original!==key&&['measure','currency','taxMode'].includes(original)){
     const prior=normalizeCell(cells[i],original,header[i],count);
     if(original==='taxMode')g.sourceTax.add(prior);
    }
    if(!key)continue;
    const value=normalizeCell(cells[i],key,header[i],count);
    if(value&&(perGroup.has(key)||perBatch.has(key))){
     const h=norm(header[i]);
     if(/未税|不含税|未含税/.test(h))g.sourceTax.add('net');
     else if(/含税/.test(h))g.sourceTax.add('gross');
    }
    if(key==='from'||slot(key)==='unit'){
     if(!value)g.errors.push('第 '+line+' 行缺'+mappingNames[key]);
     t[slot(key)]=value;
     if(key==='grossUnit'||key==='netUnit')merge(g,'taxMode',key==='grossUnit'?'gross':'net',line);
    }else merge(g,key,value,line);
   }catch(error){g.errors.push('第 '+line+' 行 · '+error.message)}
  }
  g.tiers.push(t);
 }
 const items=[...groups.values()].map(g=>finish(g,book));
 for(const g of items){
  const key=norm(g.q.supplier);
  const existing=book.offers.map((q,i)=>q.supplier.trim()&&norm(q.supplier)===key||q.code&&g.q.code&&norm(q.code)===norm(g.q.code)?D[i]:'').filter(Boolean);
  if(existing.length){
   g.duplicate=true;warn(g,'名称或编号与已有 '+existing.join('、')+' 重合，确认是否另一个版本');
  }
  if(key&&items.some(other=>other!==g&&norm(other.q.supplier)===key)){
   g.duplicate=true;warn(g,'本次有同名供应商，将分列方案。请核对是否应合并为多档');
  }
 }
 return {items,errors,warnings,ignored};
}

export function pasteStart(book){
 const q=book.offers[0];
 return book.offers.length===1&&Object.entries(q).every(([k,v])=>k==='tiers'?
   v.length===1&&v[0].unit===''&&v[0].from==='':v==='')?0:book.offers.length;
}
export function planAppend(book,report,indices,approved,duplicatesApproved){
 if(!report||report.errors.length)throw Error('先修正表头与列对应关系。');
 if(approved!==true)throw Error('请先确认单位、税价及追加范围。');
 const start=pasteStart(book);
 if(!indices.length||new Set(indices).size!==indices.length)throw Error('请勾选要追加的方案。');
 if(indices.length+start>limits.offers)throw Error('一组最多 12 份报价，请减少勾选数量。');
 const selected=[...indices].sort((a,b)=>a-b).map(i=>{
  const item=Number.isInteger(i)&&report.items[i];
  if(!item||item.errors.length)throw Error('勾选的方案存在冲突，请先修正原表。');
  if(item.duplicate&&duplicatesApproved!==true)throw Error('请核对重名或重复编号。');
  return structuredClone(item.q);
 });
 return {start,offers:[...book.offers.slice(0,start),...selected]};
}
