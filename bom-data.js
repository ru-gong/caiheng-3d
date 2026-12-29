// Keep the source text intact in the internal worksheet. Derived values are
// deliberately recomputed when restoring a draft, never trusted from JSON.
export const limits=Object.freeze({chars:4_000_000,bytes:8_000_000,columns:48,cells:400_000,rows:20_000,cell:4096,note:500});
export const norm=v=>String(v??'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
const heading=v=>norm(v).replace(/[\s.·_()（）【】\[\]：:\-]/g,'');
const labels=[
 ['code','料号','物料编码|物料编号|物料号|物料代码|编码|零件号|零件编号|零部件编号|件号|图号|图纸编号|采购料号|料品号|料件编号|物料ID|part number|part no|PN|material no|item code|SKU'],
 ['name','名称','物料名称|物料描述|零件名称|零部件名称|物料名|零件名|物品名称|品名|物品名|产品名称|采购名称|name|part name|description|material description'],
 ['qty','单套数量','数量|用量|单套用量|单位用量|单机用量|单机数量|单台数量|单台用量|每套用量|每套数量|每台用量|单件用量|BOM用量|BOM数量|单耗|用量/套|件/套|数量/套|quantity|qty|qty per assembly|quantity per set'],
 ['unit','单位','计量单位|用量单位|采购单位|基本单位|数量单位|UOM|unit'],
 ['price','未税单价（元）','不含税单价|未税单价|不含税单价元|未税价|未税价格|未税单价人民币|未税单价CNY|单价未税|单价不含税|未税单价元/件|未税单价元/套|单价未税元|price excl tax|net unit price'],
 ['assembly','分总成','上级名称|组件名称|父项名称|所属组件|父项|所属分总成|子总成|上级总成|装配位置|装配路径|所属装配|装配层级|装配体|assembly|subassembly'],
 ['note','备注','说明|备注信息|采购备注|备注说明|note|remarks|remark'],
 ['currency','币种','货币|货币单位|currency|ccy|报价币种|结算币种'],
 ['tax','税价口径','是否含税|价格口径|含税标记|税价|计价口径|含税']
];
export const fields=Object.fromEntries([['','仅留原文'],...labels.map(([k,text])=>[k,text])]);
const mapping=new Map();
for(const [k,label,alts] of labels)for(const title of [label,...alts.split('|')])mapping.set(heading(title),k);
const invalidChars=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
const sampleHeader=['料号','名称','单套数量','单位','未税单价（元）','分总成','备注'];
const sampleData=[
 ['A-100-L','左支架','1','件','12.50','侧框','虚构示例，核对左右手'],
 ['A-100-R','右支架','1','件','12.50','侧框','虚构示例，核对左右手'],
 ['B-102','内六角螺钉','4','颗','0.25','侧框','虚构示例，核对同名多实例'],
 ['SET-01','传动组件','2','套','','执行组件','虚构示例，每套含轴及两只轴套'],
 ['PK-01','包装袋','1','只','0.45','包装','虚构示例，图纸未建模']
];
export const textExample=(include=true,sep='\t')=>[sampleHeader,...(include?sampleData:[])].map(row=>row.join(sep)).join('\r\n');
export const csvExample=(include=false)=>'\ufeff'+textExample(include,',')+'\r\n';
export function decodeBytes(bytes,encoding='auto'){
 if(bytes.byteLength>limits.bytes)throw Error('请分批导入，每份文件不超过 8 MB。');
 const view=new Uint8Array(bytes);
 if(encoding==='auto'){
  encoding=view[0]===0xff&&view[1]===0xfe?'utf-16le':view[0]===0xfe&&view[1]===0xff?'utf-16be':'utf-8';
 }
 if(!['utf-8','utf-16le','utf-16be','gb18030'].includes(encoding))throw Error('不支持此编码。');
 try{return new TextDecoder(encoding,{fatal:true}).decode(view)}
 catch{throw Error('无法解码文件。可选 GB18030 后重读，或从 Excel 另存 UTF-8 CSV。')}
}
function detectSeparator(s){
 let quote=false,commas=0,semi=0;
 for(let i=0;i<s.length;i++){
  const c=s[i];
  if(c==='"')quote=!quote;
  else if(!quote){
   if(c==='\t')return '\t';
   if(c===',')commas++;
   if(c===';')semi++;
   if(c==='\n'&&(commas||semi))break;
  }
 }
 return semi>commas?';':',';
}
export function readTable(source,separator='auto'){
 if(typeof source!=='string'||source.length>limits.chars)throw Error('表格过大，请拆分为不超过 400 万字的文件。');
 if(invalidChars.test(source))throw Error('表格含控制字符，请检查编码或另存 UTF-8 CSV。');
 const s=source.replace(/^\ufeff/,'').replace(/\r\n?/g,'\n');
 const sep=separator==='auto'?detectSeparator(s):separator;
 if(!['\t',',',';'].includes(sep))throw Error('请选择制表符、逗号或分号作为分隔符。');
 const data=[];
 let value='',row=[],quoted=false,after=false,number=1,start=1,total=0;
 function cell(){
  if(value.length>limits.cell)throw Error('第 '+start+' 行有超长单元格，最多 '+limits.cell+' 字。');
  if(row.length>=limits.columns||++total>limits.cells)throw Error('请缩小表格范围，每份最多 48 列、40 万个单元格。');
  row.push(value);value='';after=false;
 }
 function record(){
  cell();
  if(row.some(v=>v.trim()))data.push({line:start,cells:row});
  if(data.length>limits.rows+1)throw Error('单次最多导入 20,000 行，请按分总成拆开。');
  row=[];start=++number;
 }
 for(let i=0;i<s.length;i++){
  const c=s[i];
  if(quoted){
   if(c==='"'){
    if(s[i+1]==='"'){value+='"';i++}
    else{quoted=false;after=true}
   }else{value+=c;if(c==='\n')number++}
  }else if(c===sep)cell();
  else if(c==='\n')record();
  else if(after){
   if(c.trim())throw Error('第 '+number+' 行引号后多出字符，请核对分隔符。');
  }else if(c==='"'&&!value)quoted=true;
  else value+=c;
 }
 if(quoted)throw Error('第 '+start+' 行引号没有闭合，请复制完整单元格。');
 record();
 if(data.length<2)throw Error('请同时复制第一行表头和至少一行 BOM。');
 const header=data.shift().cells;
 if(header.length<2||header.some(v=>v.length>120||v.includes('\n')))throw Error('请检查首行表头和分隔符，每个列名不超过 120 字。');
 if(header.length*data.length>limits.cells)throw Error('表格列数过多，请只保留本次所需列。');
 for(const row of data){
  if(row.cells.slice(header.length).some(v=>v.trim()))throw Error('第 '+row.line+' 行超出表头列数，请核对分隔符和单元格内逗号。');
  row.cells.length=Math.min(row.cells.length,header.length);
  while(row.cells.length<header.length)row.cells.push('');
 }
 return {source,header,rows:data,sep,map:header.map(v=>mapping.get(heading(v))||'')};
}
// Exact millionths retain small consumable quantities and fastener prices.
// Never parse formatted identifiers as money or read an empty value as zero.
export function millionths(value){
 const s=norm(value);
 if(!s||s.length>32||!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,6})?$/.test(s))return null;
 const [whole,frac='']=s.replaceAll(',','').split('.');
 const n=Number(whole+frac.padEnd(6,'0'));
 return Number.isSafeInteger(n)&&n<=1e14?n:null;
}
export function extension(qty,price){
 if(!Number.isSafeInteger(qty)||qty<=0||!Number.isSafeInteger(price)||price<0)return null;
 const n=BigInt(qty)*BigInt(price),s=n.toString().padStart(13,'0');
 const fraction=s.slice(-12).replace(/0+$/,'').padEnd(2,'0');
 return s.slice(0,-12)+'.'+fraction;
}
function unitKey(raw){
 const u=norm(raw).replace(/^(?:人民币|rmb|cny|元)?(?:元)?[/∕⁄]/,'');
 if(/^(?:件|个|颗|枚|只|pcs?|ea|units?)$/.test(u))return '件';
 if(/^(?:套|sets?)$/.test(u))return '套';
 if(/^(?:千克|公斤|kg)$/.test(u))return 'kg';
 if(/^(?:米|公尺|m)$/.test(u))return 'm';
 if(/^(?:克|g)$/.test(u))return 'g';
 if(/^(?:毫米|公厘|mm)$/.test(u))return 'mm';
 if(/^(?:厘米|公分|cm)$/.test(u))return 'cm';
 if(/^(?:平方米|平米|m2)$/.test(u))return 'm2';
 if(/^(?:平方毫米|mm2)$/.test(u))return 'mm2';
 if(/^(?:立方米|m3)$/.test(u))return 'm3';
 if(/^(?:吨|t)$/.test(u))return 't';
 return u;
}
function quantityUnit(label){
 // 件/套 counts parts. 单套数量 alone does not specify the quantity unit.
 const h=heading(label).replace(/[/∕⁄](?:套|台|组|机|件|set|assembly|assy)$/,'');
 return unitKey(h.match(/(?:^|数量|用量|单耗|qty|quantity)(件|个|套|枚|颗|只|组|根|支|副|对|片|张|pcs?|ea|units?|sets?|千克|公斤|克|kg|g|吨|t|盒|箱|包|卷|瓶|袋|米|毫米|厘米|公分|公尺|公厘|平方米|平米|平方毫米|立方米|(?:m|mm|cm)[23]?)$/)?.[1]||'');
}
function rateUnit(label){
 const h=heading(label);
 return unitKey(h.match(/(?:元|rmb|cny|单价|未税价)(?:[/∕⁄]|每)([^/∕⁄]+)$/)?.[1]||
  h.match(/每(件|套|个|包|盒|份|kg|千克|公斤|吨|米|m)(?:未税|不含税)?(?:单)?价/)?.[1]||'');
}
export function mapTable(table,map){
 if(!Array.isArray(map)||map.length!==table.header.length)throw Error('请核对列映射。');
 const seen=new Set();
 for(let j=0;j<map.length;j++){
  const k=map[j];
  if(typeof k!=='string'||!Object.hasOwn(fields,k))throw Error('列映射有误。');
  if(!k)continue;
  if(seen.has(k))throw Error('「'+fields[k]+'」对应多个列，请只选一列。');
  seen.add(k);
  if(k==='price'&&/(含税|价税合计|税后|gross|incl\.?\s*tax|美元|美金|港[币元]|欧元|日元|台币|英镑|韩元|加元|澳元|usd|hkd|eur|jpy|twd|krw|gbp|cad\b|aud\b|[$€£₩]|总价|金额|小计|万元|千元|百元|[/∕⁄每](?:\d|百件|千件|万件|千只|百只))/i.test(heading(table.header[j]).replaceAll('不含税','')))
   throw Error('第 '+(j+1)+' 列疑似含税、外币、非单单位计价或合计金额，不能作为未税人民币单价。');
 }
 if(!seen.has('qty')||!seen.has('code')&&!seen.has('name'))throw Error('请指定单套数量，以及料号或名称中的至少一项。');
 // Preserve currency and tax safeguards even when the user hides a known column.
 const currencies=table.header.map((header,j)=>table.map[j]==='currency'||map[j]==='currency'?j:-1).filter(j=>j>=0);
 const taxes=table.header.map((header,j)=>table.map[j]==='tax'||map[j]==='tax'?j:-1).filter(j=>j>=0);
 const quantities=table.header.map((_,j)=>table.map[j]==='unit'||map[j]==='unit'?j:-1).filter(j=>j>=0);
 const pricing=table.header.map((h,j)=>/^(?:计价单位|单价单位|报价单位|价格单位|pricingunit)$/.test(heading(h))?j:-1).filter(j=>j>=0);
 const label=table.header[map.indexOf('price')],rate=rateUnit(label);
 const multiPrice=/(?:\d+|十|百|千|万)(?:件|个|只|套|组|颗|支|根|片|副|pcs?|sets?)(?:单?价|费用|金额|报价|元|$)/.test(heading(label));
 const measure=quantityUnit(table.header[map.indexOf('qty')]);
 const skipped=table.header.filter((_,j)=>!map[j]);
 const rows=table.rows.map(({line,cells},index)=>{
  const row={line,index,code:'',name:'',qty:'',unit:'',price:'',assembly:'',note:'',currency:'',tax:''};
  for(let j=0;j<map.length;j++)if(map[j])row[map[j]]=cells[j];
  if(!row.name.trim()&&!row.code.trim())throw Error('第 '+line+' 行缺少料号和名称，请补全或移除表尾合计。');
  for(const k of ['name','code','assembly','unit'])if(row[k].length>300)throw Error('第 '+line+' 行「'+fields[k]+'」超过 300 字，请核对列。');
  const q=millionths(row.qty),price=millionths(row.price),problems=[];
  const qty=q>0?q:null;
  if(!qty)problems.push('用量待核');
  const currencyOK=currencies.every(j=>/^(?:人民币|cny|rmb|元|¥|人民币元)$/.test(norm(cells[j])));
  const taxOK=taxes.every(j=>/^(?:未税|不含税|否|未含税|不含|税前|net|no)$/.test(norm(cells[j])));
  const supplied=!!row.price.trim();
  // A price in CNY per set cannot be multiplied by the number of items.
  // Keep original units as evidence even if a known unit column is hidden.
  const units=new Set([measure,...quantities.map(j=>unitKey(cells[j]))].filter(Boolean));
  const rates=new Set([rate,...pricing.map(j=>unitKey(cells[j]))].filter(Boolean));
  const unitOK=!multiPrice&&units.size<=1&&rates.size<=1&&(!units.size||!rates.size||units.has(rates.values().next().value));
  const countUnit=units.size>1?'待换算':units.values().next().value||rates.values().next().value||'';
  if(units.size>1)problems.push('数量单位冲突');
  if(supplied&&multiPrice)problems.push('批量价请先换成单位价');
  if(supplied&&!unitOK)problems.push('数量与单价单位不一致');
  if(supplied&&price===null)problems.push('单价待核');
  if(supplied&&!currencyOK)problems.push('币种待核');
  if(supplied&&!taxOK)problems.push('税价待核');
  const unitPrice=currencyOK&&taxOK&&unitOK?price:null;
  return {...row,displayUnit:row.unit.trim()||measure||units.values().next().value||'',countUnit,amount:extension(qty,unitPrice),quantity:qty,unitPrice,problems};
 });
 return {table,map:map.slice(),rows,skipped,priced:seen.has('price'),issues:rows.filter(r=>r.problems.length).length};
}
export function csvCell(v){
 if(v==null)return '';
 if(typeof v==='number')return Number.isFinite(v)?String(v):'';
 let text=String(v).replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff]/g,' ').trim();
 if(/^[=+@\-＝＋＠－]/.test(text)||/^0\d+$/.test(text)||/^\d{15,}$/.test(text))text="'"+text;
 return '"'+text.replaceAll('"','""')+'"';
}
