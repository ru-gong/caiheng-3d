import {options,panelSource,processNames,seedChanged} from './press-data.js';
import {evaluate} from './press-engine.js';

export const esc=v=>String(v??'').replace(/[&<>"']/gu,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function fmt(v,digits=2,fixed=false){
  if(!Number.isFinite(v))return '—';
  if(v!==0&&Math.abs(v)<10**-digits)return Number(v.toPrecision(3)).toString();
  return v.toLocaleString('zh-CN',{maximumFractionDigits:digits,minimumFractionDigits:fixed?digits:0});
}
export const signed=(v,d=2,fixed=false)=>v==null?'—':(v>0?'+':'')+fmt(v,d,fixed);
export const describeArea=s=>!s.area?'未取得投影':(s.manualProjected?'手填单穴':'模型投影')+' '+s.area+' cm²';
export const describeMass=s=>!s.mass?'净重待补':(s.manualMass?'手填体积 × 密度':'模型体积 × 密度')+' · '+s.mass+' g';
export const fieldInfo=(process)=>({
  qty:['首批合格需求','件'],mass:['单件净重','g'],stress:['压力上浮','%'],
  vendor:['供方 / 方案',''],machine:['机台型号',''],evidence:['证据与差异',''],
  area:['单穴投影','cm²'],cavities:['模穴数','穴'],runner:['附加投影','%'],
  pressure:[process==='die'?'金属比压':'型腔压力','MPa'],safety:['安全系数','×'],
  clamp:['申报锁模力',''],extra:['附加料重','g/模'],capacity:['单次容量',''],basis:['容量依据',''],
  cycle:['每模周期','s'],yield:['合格率','%'],hours:['可用净机时','h'],
  hourly:['机时费','元/h'],fee:['工装收费',''],tool:['工装总额','元'],lot:['止摊量','件']
});
export const activeField=(p,k)=>k==='tool'?['spread','extra'].includes(p.fee):k==='lot'?p.fee==='spread':true;
export function sourceLabel(book,i,k){
  if(!panelSource(i,k))return '';
  return book.plans[i][k]!==''&&book.plans[i][k]===book.seed[k]?'同侧栏':'';
}
// [key, caption, unit, decimals, emphasis]
export const metricGroups=[
 {title:'分型面与锁模',rows:[
  ['totalArea','总投影','cm²',4],
  ['requiredKN','锁模试算','kN',2],
  ['requiredTF','锁模试算','tf',2,'key'],
  ['declaredTF','申报锁模力','tf',2],
  ['balanceTF','申报 − 试算','tf',2,'balance'],
  ['pressureLimit','锁模相等时压力','MPa',3],
  ['stressTF','压力上浮后','tf',2],
  ['stressBalanceTF','上浮后锁模差','tf',2,'balance']
 ]},
 {title:'每模用料',rows:[
  ['netShot','净件合重','g',3],
  ['shot','每模用料','g',3,'key'],
  ['validCapacity','同料可用量','g',3],
  ['massBalance','可用 − 用料','g',3,'balance'],
  ['extraLimit','可用 − 净件合重','g',3]
 ]},
 {title:'排产与节拍',rows:[
  ['throughput','稳态合格量','件/h',2],
  ['shots','首批整模数','模',0],
  ['good','预期合格量','件',0],
  ['productive','首批净机时','h',3,'key'],
  ['windowGood','窗口合格量','件',0],
  ['windowBalance','窗口量 − 需求','件',0,'balance'],
  ['cycleLimit','窗口临界周期','s',3],
  ['secondImpact','周期加 1 s 多用','h',3]
 ]},
 {title:'未税机时与工装',rows:[
  ['unitMachine','稳态机时费','元/件',4],
  ['feeUnit','止摊前另付','元/件',4],
  ['machineCents','首批机时费','元',2],
  ['feeCents','首批工装另付','元',2],
  ['unbilled','未摊工装余额','元',2],
  ['firstCents','首批小计','元',2,'key'],
  ['firstUnit','每需求件','元/件',4],
  ['extraSecondCost','周期加 1 s 多付','元',2]
 ]}
];
export const metricValue=(p,k)=>p[k]==null?null:k.endsWith('Cents')?p[k]/100:p[k];
export function metricText(p,row){
  const [k,,,d,kind]=row;
  const v=metricValue(p,k);
  return kind==='balance'?signed(v,d):fmt(v,d,k.endsWith('Cents')||k==='extraSecondCost'||k==='unbilled');
}
export function breakText(crossings){
  if(!crossings)return '补齐两份机时费、周期、良率、穴数与工装收费后，可核对金额交点。';
  const names=[...crossings.points.map(q=>'约 '+fmt(q,2)+' 件'),...crossings.intervals.map(([l,h])=>fmt(l,0)+' 至 '+fmt(h,0)+' 件同额')];
  return names.length?'连续估算交点　'+names.join('，'):'1 至 1 亿件内未见连续金额交点。';
}
export function missing(book,i,tab){
  const p=book.plans[i];
  const keys=tab===0?['area','cavities','runner','pressure','safety','clamp','mass','extra','capacity']:
    ['qty','cavities','cycle','yield','hours','hourly','fee','tool','lot'];
  const fields=fieldInfo(book.seed.process);
  const list=keys.filter(k=>activeField(p,k)&&!(Object.hasOwn(p,k)?p[k]:book[k]).trim()).map(k=>fields[k][0]);
  if(tab===0&&p.capacity.trim()&&p.basis!=='actual')list.push('同料可用量依据');
  return list;
}
export function errorList(book,res){
  const fields=fieldInfo(book.seed.process);
  return [{errors:res.errors},...res.plans].flatMap((p,i)=>Object.entries(p.errors).map(([k,msg])=>({
    i:i-1,k,text:(i?['A ','B '][i-1]:'')+fields[k][0]+'需填'+msg
  })));
}
export const isRough=s=>s.area&&!s.manualProjected&&s.spread!==''&&+s.spread>0.015;
const csv=v=>{
  if(v==null||v==='')return '';
  if(typeof v==='number')return Number.isFinite(v)?String(v):'';
  let t=String(v).replace(/[\x00-\x1f\x7f-\x9f\u00ad\u200b-\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff]/gu,' ').trim();
  if(/^[=+@\-＝＋＠－]/u.test(t)||/^0\d+$/u.test(t)||/^\d{15,}$/u.test(t))t="'"+t;
  return '"'+t.replaceAll('"','""')+'"';
};
export function internalCSV(book,{demo=false,current=null}={}){
  const res=evaluate(book);
  const errors=errorList(book,res);
  if(errors.length)throw Error('导出前请先修正'+errors[0].text);
  const lines=[['用途','类别','项目','单位','方案 A','方案 B','口径与提醒']];
  const purpose=demo?'虚构演练 · 内部试算':'内部试算 · 待复核';
  const add=(tag,label,unit,a,b,note='')=>lines.push([purpose,tag,label,unit,a??'—',b??'—',note]);
  const shared=(label,unit,value,note='')=>add('共用',label,unit,value||'待补',value||'待补',note);
  const seed=book.seed,fields=fieldInfo(seed.process);
  shared('工艺','',processNames[seed.process],'仅供采购核问，不能据此决定机台、工艺安全或定点。');
  shared('零件','',seed.name,demo?'虚构演练':'实例 ID '+seed.id+'（从 0 起）');
  if(!demo&&current&&seedChanged(seed,current))shared('来源差异','','沿用底稿','当前侧栏已有变化，请核对后再引用。');
  shared('侧栏材料','',seed.material);
  shared('侧栏密度','g/cm³',seed.density);
  shared('侧栏开模方向','',seed.axis);
  shared('侧栏单穴投影','cm²',seed.area,describeArea(seed)+(isRough(seed)?'。两档采样差异超过 1.5%，需用 CAD 复测。':''));
  shared('侧栏单件重','g',seed.mass,describeMass(seed));
  for(const k of ['mass','qty','stress'])shared(...fields[k],book[k],k==='mass'?(book[k]===seed.mass?'沿用侧栏':'本表手填'):k==='stress'?'情景假设，独立于安全系数':'按需求合格件摊算，超产不抵款');
  for(const k of ['vendor','machine','area','cavities','runner','pressure','safety','clamp','extra','capacity','basis','cycle','yield','hours','hourly','fee','tool','lot','evidence']){
    const source=[];
    const inputs=book.plans.map((p,i)=>{
      if(!activeField(p,k))return '不另计';
      if(sourceLabel(book,i,k))source.push(i?'B':'A');
      if(Object.hasOwn(options,k))return options[k][p[k]];
      if(!p[k].trim())return '待补';
      return p[k]+(k==='capacity'?' '+p.massUnit:k==='clamp'?' '+p.forceUnit:'');
    });
    add('参数',...fields[k],...inputs,source.length?source.join('、')+' 与侧栏快照相同':'');
  }
  for(const group of metricGroups)for(const [k,label,unit,d] of group.rows){
    const values=res.plans.map(p=>{
      const v=metricValue(p,k);
      if(v==null)return null;
      return k.endsWith('Cents')?v.toFixed(2):Number(v.toPrecision(13));
    });
    add(group.title,label,unit,...values);
  }
  add('对照','首批小计 B 减 A','元','',res.deltaCents==null?null:(res.deltaCents/100).toFixed(2),'只含机时与工装。材料、税、运输、后加工等另核。');
  add('对照','金额交点','件','','',breakText(res.crossings)+' 连续模型不计整模与分币取整，请按实际需求复算。');
  add('核问','尚缺','','','', '空白或破折号代表未算或不适用，不能按零引用。');
  add('核问','参数待补','',...book.plans.map((_,i)=>[...missing(book,i,0),...missing(book,i,1)].join('、')));
  add('核问','风险待核','',...res.plans.map(p=>p.warnings.join(' ')),'正差不代表可生产，负差需复核。');
  add('说明','锁模与料量','','','','投影按单穴 × 穴数 ×（1 + 附加投影率）。料量按单件克重 × 穴数 + 每模附加克重。仅比较同料同配置可用容量。');
  add('说明','产能与费用','','','','按需求和良率向上取整至整模，工时窗口按整模向下取整。按件工装费按需求量收取，达到止摊量封顶。');
  return '\uFEFF'+lines.map(row=>row.map(csv).join(',')).join('\r\n')+'\r\n';
}


// Deliberately accepts only the public process enum. No interpolation of a
// part, note, book, amount, date, supplier name, proposal or app state.
export function supplierQuestions(process){
  if(process!=='die'&&process!=='injection')throw Error('请先明确注塑或压铸。');
  const die=process==='die';
  return [
    ['图纸依据与排模','请标明所依据的图号、版本、材料牌号和成型状态。请附开模方向、分型面、穴数与排布图。实际连续生产时有无封穴或混合排模？'],
    ['投影面积',die?'请分别列出每穴铸件、浇道、料饼和溢流槽在分型面上的有效投影，注明重叠处理和总面积（cm²）。':'请列明单穴投影、各穴排布、冷热流道的有效附加投影与分型面总面积（cm²）。孔位、滑块和重叠部分如何处理？'],
    ['压力与锁模力',die?'请说明峰值金属比压（MPa）、增压条件、压射冲头规格、测算依据与波动。请提供锁模力核算、余量依据和试模验证记录。':'请说明等效型腔压力（MPa）的取值位置、压力分布与峰值来源。请区分机台注射压力，提供锁模力核算、余量依据及试模记录。'],
    ['机台与模具适配','请提供实际机台型号、锁模力（kN 或公吨力）、拉杆间距、模厚范围和开模行程。模具外形、侧向机构、取件与顶出空间是否逐项核过？'],
    ['单次容量与用料',die?'请按本次合金、压室、冲头直径与充满度，说明单次可用金属量（g）。请分列净件、加工余量、料饼、浇口浇道和溢流实测重量。':'请按本次树脂、螺杆和实际工艺提供单次可用料量（g），注明依据。请分列净件和水口等每模附加料重，避免仅列 PS 标称克重。'],
    ['稳定产能','请提供完整周期（秒/模）和分步记录、实际合格率及其样本量。合格率含哪些检验与工序？可用净机时如何扣除换模、保养和停机？'],
    ['验证与异常处理',die?'请列出缩孔、气孔、飞边、变形与关键部位的验证方法和证据。哪些项目需要双方确认验收界限、抽样及批次追溯方式？':'请列出缩水、熔接线、短射、飞边与变形的验证方法和证据。哪些项目需要双方确认限度样、尺寸验收界限与抽样方案？'],
    ['量产前待确认','若换机、换料、调穴或更改流道，哪些项目需重新验证？请标出尚未验证的假设、偏差、补证责任人与预计完成时间。']
  ];
}
export function supplierHTML(process){
  const rows=supplierQuestions(process);
  const title=processNames[process]+'机台与模穴 · 技术核对单';
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\';base-uri \'none\';form-action \'none\'">'+
    '<title>'+title+'</title><style>*{box-sizing:border-box}body{max-width:900px;margin:auto;padding:4vw;color:#1b3141;font:15px/1.65 system-ui,sans-serif}h1{font-size:25px;color:#066f67;line-height:1.35}article{break-inside:avoid;border-top:1px solid #b8c9d1;padding:11px 0}h2{font-size:16px;margin:0}p{margin:.35em 0 .7em}small{color:#4f666e}div{padding-top:5px;color:#657884;height:70px;border-bottom:1px dotted #b7c4c9}@media print{body{font-size:11pt;padding:0}div{height:24mm}article{padding:7px 0}h1{font-size:18pt}h2{font-size:12pt}@page{margin:16mm}}</style>'+
    '<h1>'+title+'</h1><p>请按实际配置逐项说明，注明证据编号与适用条件。若暂无数据，请写明待核事项。可打印手填或另附答复。</p>'+
    '<p><small>回复单位 __________________　经办人 __________　日期 ______________</small></p>'+
    rows.map(([label,body],i)=>'<article><h2>'+(i+1)+'　'+esc(label)+'</h2><p>'+esc(body)+'</p><div>回复及依据</div></article>').join('')+
    '<small>本单用于技术澄清，最终机台适配与生产条件由模具及工艺责任方核准。</small></html>';
}

