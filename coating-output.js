import {processes,choices,rowCode,unitField,areaRefs} from './coating-data.js';
import {areaSources} from './coating-geometry.js';
export const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nf=new Map();
export const fmt=(n,d=4,empty='待补')=>{
  if(!Number.isFinite(n))return empty;
  if(n&&Math.abs(n)<10**-d)return Number(n.toPrecision(5)).toString();
  if(!nf.has(d))nf.set(d,new Intl.NumberFormat('zh-CN',{maximumFractionDigits:d}));
  return nf.get(d).format(n);
};
const currency=new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
export const money=cents=>Number.isFinite(cents)?'¥'+currency.format(cents/100):'待核';
export const m2=cm=>Number.isFinite(cm)?fmt(cm/10000,7)+' m²':'待补';
const val=(s,fallback='待确认')=>esc(String(s??'').trim()||fallback).replaceAll('\n','<br>');
export const specFields=[
  ['material','基材与状态','牌号、热处理、来料状态'],
  ['finish','前处理与工艺','预处理、纹向、工艺顺序'],
  ['shade','颜色与外观','色板版本、分区、光泽、色差判据'],
  ['film','膜层要求','层系、局部厚度、测点与方法'],
  ['acceptance','验收与交付','首件、抽检、测试、包装、交付约定']
];
const care={
  anodize:'标出挂点、孔内与导电接触面，复核配合尺寸和纹向。',
  paint:'标出禁喷区、螺纹和接地面，核对棱边及凹角覆盖。',
  plate:'标出配合孔、螺纹及接点，复核深孔与边缘的厚度差。'
};
export const processQuestions={
  anodize:[
    ['前处理与色泽','确认合金与状态、喷砂或拉丝纹向。相邻件能否同批配色？焊缝、热影响区和挤压纹以哪些整件限度样判定？'],
    ['氧化膜与封孔','约定膜种、染色、封孔要求及验证方法。孔内、夹持点和需导电区域如何保护？请说明氧化前后尺寸变化与复检方法。']
  ],
  paint:[
    ['涂层与外观','确认粉末或液体、底面漆层次、光泽和纹理。焊缝、内角、棱边如何检查漏喷、积粉、起泡、颗粒和橘皮？'],
    ['遮蔽与验证','标出禁喷边界、接地面、螺纹孔和装配面。明确固化记录、附着验证、膜厚分布和必要的接地测点。']
  ],
  plate:[
    ['镀层体系','请说明挂镀或滚镀、底层与面层、后处理。分别列出各层局部最小厚度与总厚度，说明孔内及尖角覆盖如何取样。'],
    ['尺寸与来料','说明配合面、螺纹和接触点的保护方式与镀后复检方法。请按基材及强度核对去氢等特殊要求与工序记录。']
  ]
};
export function questions(process){
  return [...processQuestions[process],
    ['颜色与限度样','请逐件确认外观面、封样编号与限度样。若按色差验收，请约定光源、测点、仪器条件、色差公式及限值、目视争议处理。'],
    ['膜厚与验收','请附测点图、测量方法和单点判据。对齐首件、批次追溯、抽样与复验规则。耐蚀等试验另定方法、时长和判据。'],
    ['面积与费用','请注明按实做面、全表面、其他计价面或按件，核对内腔、遮蔽、端面及孔壁。列明良品或投料计费、每挂容量、每批挂数、起收条件和所有另费。'],
    ['打样与返工','注明样件数量、打样及专用挂具费用、能否抵扣和挂具归属。说明可返工次数、费用承担及不合格件、报废来料的责任边界。']
  ];
}
const paperCSS=String.raw`
*{box-sizing:border-box}body{margin:0;background:#f1f5f6;color:#172b3b;font:14px/1.6 -apple-system,"PingFang SC","Microsoft Yahei",sans-serif}
article{margin:26px auto;width:min(1040px,100%);background:white;padding:32px 40px;overflow-wrap:anywhere}
h1,h2,h3,p{margin:0 0 8px}h1{font-size:24px}h2{font-size:17px;border-top:2px solid #087c72;padding-top:8px;margin-top:22px}
h3{font-size:14px}p,small{color:#4c6374}small{font-size:12px}b,strong{font-weight:650}
.eyebrow{color:#087c72;letter-spacing:1px;font-weight:bold}.cue{background:#e6f5f1;padding:10px 14px}
.alert{padding:9px 12px;border-left:3px solid #bf7c2a;background:#fff4df;color:#764316}
table{border-collapse:collapse;width:100%;font-size:13px;margin:12px 0 16px;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
thead{background:#f0f5f6;text-align:left;color:#204c58}th,td{padding:7px;border:1px solid #cbd9df;vertical-align:top}
td:last-child{min-width:70px}.answer{min-height:36px;border:1px dashed #9fb4be;border-radius:4px;color:#153a46;padding:6px;white-space:pre-wrap}
.answer:empty:before{content:attr(data-tip);font-size:12px;color:#6b7c86}.answer:focus{outline:2px solid #31857f}
section{margin:12px 0}li{margin-bottom:6px}
@media(max-width:700px){article{padding:15px;margin:0}table{font-size:12px}th,td{padding:4px}}
@page{size:A4;margin:14mm}
@media print{body,article{background:#fff;margin:0;padding:0;width:100%;font-size:10pt}h1{font-size:17pt}h2{font-size:13pt}
  h1,h2,h3{break-after:avoid}table{font-size:9pt}thead{display:table-header-group}
  th,td{padding:4px 5px}tr,section,li{break-inside:avoid}.answer{border:1px solid #abbcc5;min-height:8mm}.screen{display:none}}
`;
const wrap=(title,body)=>'<!doctype html><html lang="zh-CN"><meta charset="utf-8">'+
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; form-action \'none\'; base-uri \'none\'">'+
  '<meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<title>'+esc(title)+'</title><style>'+paperCSS+'</style><body><article>'+body+'</article></body></html>';
function table(head,rows){
  return '<table><thead><tr>'+head.map(v=>'<th>'+esc(v)+'</th>').join('')+'</tr></thead><tbody>'+
    rows.map(cells=>'<tr>'+cells.map(text=>'<td>'+text+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
}
const specifications=d=>table(['对齐项','需求或待确认项'],specFields.map(([key,label])=>[label,val(d[key])]));
export function publicCare(process,row,r){
  const parts=[];
  if(r.net===null)parts.push('面积待补，请按受控图纸核对。');
  else if(r.source==='manual')parts.push('请核对手填面积。');
  if(row.mask!=='all')parts.push('请圈出扣除区域。');
  if(row.note.trim())parts.push(row.note.trim());
  parts.push(care[process]);return parts.join(' ');
}
// Explicit public projection. This function has no access to the model, part
// names, file paths or the internal geometry checks. Never append draft JSON.
export function supplierSheet(d,res){
  const s=res.totals;
  const needs=d.rows.some((row,i)=>res.rows[i].net===null||res.rows[i].goods===null);
  const blank=(hint,label=hint)=>'<div class="answer" role="textbox" contenteditable="plaintext-only" spellcheck="false" aria-label="'+esc(label)+'" data-tip="'+esc(hint)+'"></div>';
  const title=processes[d.process]+' · 表面处理询价';
  let body='<p class="eyebrow">工艺与商务澄清</p><h1>'+title+'</h1>'+
    '<p class="screen">可在虚线框中填写答复后打印为 PDF，或打印手填。关闭页面后填写内容不会保留。</p>'+
    '<p class="cue">'+d.rows.length+' 行　·　合格需求 '+fmt(s.goods)+' 件　·　合格件实做面积 '+m2(s.goodsArea)+'</p>'+
    '<p>每行对应一个选件。面积包括可达性待核的内外表面，按所列范围扣除。请用受控图纸复核处理面和数量，差异请逐项写明。</p>'+
    (needs?'<p class="alert">有数量或面积待补，暂不能据此确认总价。</p>':'')+
    '<h2>一　工艺条件</h2>'+specifications(d)+'<h2>二　逐件核对与报价</h2>'+
    '<p>面积单位为 cm² / 件。请注明单价单位、税费口径与处理范围偏差。另费请在下方单列。</p>'+
    table(['代号 / 对外标识','合格件','全表面','扣除','实做','面积依据与核对事项','供方单价与说明'],d.rows.map((row,i)=>{
      const r=res.rows[i],code=rowCode(i);
      return ['<b>'+code+'</b>'+(row.code.trim()?'<br>'+val(row.code):''),fmt(r.goods),fmt(r.full,6),fmt(r.excluded,6),fmt(r.net,6),
        '<small>'+areaSources[r.source]+'</small><br>'+esc(publicCare(d.process,row,r)),blank('单价、单位、偏差',code+' 单价与说明')];
    }))+
    '<h2>三　双方确认</h2>'+
    questions(d.process).map(([label,q])=>'<section><h3>'+esc(label)+'</h3><p>'+esc(q)+'</p>'+blank('供方说明、附件或证据编号',label+' 供方说明')+'</section>').join('')+
    '<h2>四　供方回复</h2>'+table(['报价口径','请供方填写'],[
      ['币种、税率及最低费规则',blank('计价单位、起收范围、费率、是否合并订单')],
      ['另费与量产价格',blank('逐件另费、装挂或批次费、单次费用、未税与含税合计')],
      ['交付条件',blank('首样与量产交期、包装运输范围、付款方式、报价有效期')],
      ['责任人',blank('供方名称、联系人、日期及版本')]
    ])+'<p>仅作询价澄清。最终规格、验收、费用和交付条件以双方确认的文件为准。</p>';
  return wrap(title,body);
}

export function evidenceText(f){
  const a=[['网格',f.mesh],['面积积分',f.integral],['原图记录',f.recorded]].filter(([,v])=>v!=null)
    .map(([k,v])=>k+' '+fmt(v/100,6)+' cm²');
  for(const check of f.checks)a.push(check.tag+' 差 '+fmt(check.delta*100,4)+'%');
  if(f.issue)a.push(f.issue);
  return [...a,...f.warnings].join(' · ');
}
export function changedEvidence(d,facts){
  if(!d.refs?.length)return [];
  const text=([source,area])=>areaSources[source]+(area===null?'':' '+fmt(area/1e6,6)+' cm²');
  const out=[];
  for(const [i,current] of areaRefs(facts).entries()){
    const prior=d.refs[i];
    if(!d.rows[i].full.trim()&&(current[0]!==prior[0]||current[1]!==prior[1]))
      out.push(rowCode(i)+' '+text(prior)+' → '+text(current));
  }
  return out;
}
export const maskText=row=>row.mask==='all'?'全表面':choices.mask[row.mask]+' · '+(row[row.mask].trim()||'待填');
export const errorText=error=>(error.index>=0?rowCode(error.index)+'　':'')+error.text;
export function rackText(r){
  return r?r.racks+' 挂 / '+r.batches+' 批（含返工 '+r.repeat.racks+' 挂 / '+r.repeat.batches+' 批）':'待核';
}
export function areaComparison(d,comparison){
  if(!comparison)return '';
  const c=comparison,basis=d.taxMode==='net'?'未税':'含税';
  const intro='同单价比较，'+basis+'基础费按实做 '+money(c.net)+'，按全表面 '+money(c.full)+'。';
  if(!c.raw)return intro+'按分舍入后金额相同。';
  if(c.after===null)return intro+'起收前差 '+money(c.raw)+'，最低费待核。';
  if(!c.after)return intro+'两种口径都按最低费收取，本单加工费相同。';
  return intro+'考虑起收后，按实做面积少 '+money(c.after)+'。';
}
export function costNote(d){
  return '人民币，'+choices.taxMode[d.taxMode]+'输入。每行合格需求除以最终良率，向上取整投入。返工按各行投量另算一轮，向上取整，良率已含返工回收。'+
    '装挂按首次与返工分批进位。最低费按整单基础加工费补差，逐件附加乘计价件数，返工、装挂及首批另费另计。'+
    '复购按同量同条件，不重复计打样和专用挂具。未含未列的毛坯报废损失、运输及其他费用。';
}
const centsLabel=amount=>amount?.partial?'已填小计':'试算';
export function internalSheet(d,res,context){
  const {parts,facts,warnings}=context;
  const title='内部 · '+processes[d.process]+' 表面处理试算';
  const t=res.totals,r=res.price;
  const changes=changedEvidence(d,facts);
  const activeRacks=['pool','separate'].includes(d.rackMode);
  const input=(key,suffix='')=>String(d[key]).trim()?esc(d[key])+' '+suffix:'未填';
  const parameters=[
    ['默认合格件数 / 行',input('qty'),'首道计价',choices.bill[d.bill]+' · '+(d.unit==='piece'?'按件':choices.areaBasis[d.areaBasis])],
    ['加工单价',input(unitField[d.unit],choices.unit[d.unit]),'金额口径',choices.taxMode[d.taxMode]+' · 税率 '+input('tax','%')],
    ['整单最低加工费',input('floor','元'),'逐件附加',input('extra','元 / 计价件')],
    ['首批打样',input('sample','元'),'首批专用挂具',input('fixture','元')],
    ['最终良率',input('yield','%'),'返工比例',input('redo','%')],
    ['每件返工另费',+d.redo>0?input('redoPrice','元'):'未启用','装挂方式',choices.rackMode[d.rackMode]]
  ];
  if(activeRacks)parameters.push(['每挂容量',input('capacity','件'),'每批容量',input('racks','挂')],
    ['每挂另费',input('rackFee','元'),'每批另费',input('batchFee','元')]);
  let body='<p class="eyebrow">仅限内部　·　含价格或内部来源</p><h1>'+title+'</h1>'+
    '<p class="alert">请勿外发。试算仅覆盖当前选件，处理范围和批次仍须按受控图纸及供方书面报价确认。</p>'+
    warnings.map(w=>'<p>'+esc(w)+'</p>').join('')+
    (changes.length?'<p class="alert">下列面积或来源与存稿不同，请复核。上次采用 STEP 曲面积分或有面积冲突的选件，需在本次原图中重新复核或填写受控面积与依据。</p><ul>'+
      changes.map(text=>'<li>'+esc(text)+'</li>').join('')+'</ul>':'')+
    '<p class="cue">需求 '+fmt(t.goods)+' 件　·　投入 '+fmt(t.starts)+' 件　·　损耗 '+fmt(t.scrap)+' 件　·　返工 '+fmt(t.repeat)+' 件　·　计价件数 '+fmt(t.billed)+' 件</p>'+
    '<p>合格件实做面积 '+m2(t.goodsArea)+'　·　投入面积 '+m2(t.startsArea)+'　·　返工另计面积 '+m2(t.repeatArea)+
    '　·　首道计价件对应面积 '+m2(t.billedArea)+'</p>'+
    (activeRacks?'<p>装挂测算　'+rackText(res.racks)+'</p>':'');
  if(r){
    const total=(label,p)=>[label+' · '+centsLabel(p),money(p.net),money(p.tax),money(p.gross),
      p.net===null?'待核':fmt(p.net/(100*t.goods),6),!t.sets?'不等量':p.net===null?'待核':fmt(p.net/(100*t.sets),6)];
    body+=table(['同量订单','未税','税额','含税','未税元 / 合格件均值','未税元 / 套'],[total('首批',r.first),total('复购',r.again)])+
      '<p>套按各行各一件。混款均值不可作为逐件报价。</p>'+
      table(['项目','依据','按输入口径'],r.lines.map(l=>[esc(l.name),l.cents===null?'暂未计入':esc(l.basis),money(l.cents)]))+
      (r.comparison?'<p class="cue">'+esc(areaComparison(d,r.comparison))+'</p>':'');
  }
  if(res.errors.length)body+='<p class="alert">金额合计暂停　'+res.errors.map(e=>esc(errorText(e))).join('，')+'</p>';
  if(res.pending.length)body+='<p>暂未计入　'+res.pending.join('、')+'。确认无另费时请填 0，或选已含。</p>';
  if(!d.tax.trim())body+='<p>税率未填，未换算另一口径。</p>';
  body+='<h2>内部条件与来源</h2>'+table(['条件','输入','条件','输入'],parameters)+
    '<p>内部依据　'+val(d.source)+'</p><p>'+esc(costNote(d))+'</p>'+
    '<h2>逐件计算</h2><p>面积单位为 cm² / 件。未经确认的缺项暂停合计。网格为离散估算，内腔、重合面和不可达区域需另核。</p>'+
    table(['代号 / 内部名称','全表面','扣除','实做','范围','合格','投入','返工','计价','核对'],d.rows.map((row,i)=>{
      const item=res.rows[i],p=parts[i],f=facts[i];
      return ['<b>'+rowCode(i)+'</b> · ID '+p.id+'<br>'+esc(p.name),fmt(item.full,6),fmt(item.excluded,6),fmt(item.net,6),
        esc(maskText(row)),fmt(item.goods),fmt(item.starts),fmt(item.repeat),fmt(item.billed),areaSources[item.source]+'<br>'+esc(evidenceText(f))+
        (row.full.trim()?'<br>手填 '+val(row.full)+' cm² · '+val(row.evidence):'')+
        (row.count.trim()?'<br>单行件数 '+val(row.count):'')];
    }))+'<h2>拟询工艺与逐件注意事项</h2>'+specifications(d)+
    table(['代号','对外标识','核对事项'],d.rows.map((row,i)=>[rowCode(i),val(row.code,'未填'),esc(publicCare(d.process,row,res.rows[i]))]))+
    '<ul>'+questions(d.process).map(([q,t])=>'<li><b>'+esc(q)+'</b>　'+esc(t)+'</li>').join('')+'</ul>';
  return wrap(title,body);
}

