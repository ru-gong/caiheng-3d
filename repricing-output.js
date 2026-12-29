import {ownership,weightModes,claimUnits,priceUnits,taxModes,titles,textLimits,
  partSummary,decimalText as number,cash,direction,evaluate,priceRecovery} from './repricing-core.js';

export const esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const unit=(x,u=' g')=>x?number(x)+u:'—';
const amount=(x,batch=false)=>x?cash(x,batch):'—';
const pct=x=>number(x,4)+'%';
const delta=x=>x?number(x,6,0,true)+' 元/kg':'';
export function massSource(base,f){
 if(f.netSource==='side'&&base.mass===f.net)return base.origin+' · '+base.density+' g/cm³';
 return f.net.trim()?'手填净重，请留称重依据':'重量待补，可填每组实称值';
}
export function rule(owner){
 return ({
  credit:'供方出售，回收收入的变化全额冲减零件材料项。',
  split:'按协议比例冲减，剩余收益归供方。只按本次约定分一次。',
  buyer:'零件价不扣回收收益。我方实际处置，单独核对总支出变化。',
  keep:'按协议不抵扣，废料变现归供方。请核对约定及旧价是否已扣。',
  none:'按无可回收量计算。确认无可出售的料头、屑料或残次品。',
 })[owner]||'先看废料归谁、收益是否冲减零件价。未约定时暂缓比较。';
}
export function processQuestion(process){
 if(/挤压|拉型|型材|棒料/.test(process))return '定尺、米重和排料按哪批记录？尾料已退库多少，锯屑和加工屑如何称重？';
 if(/压铸|铸造/.test(process))return '料饼、浇道和溢流料中有多少回炉？请分开列回炉量、熔损与外售量。';
 if(/注塑|塑胶/.test(process))return '水口、粉碎回用和清机料如何分开？能否提供新料净领用量与回料限用记录？';
 if(/机加|cnc|车削|铣削/i.test(process))return '毛坯、切屑和退库可用余料如何称量？切屑结算是否扣除了水分和含油率？';
 if(/钣金|冲压|冲裁/.test(process))return '卷料分条、排样和边角料按哪批核对？余卷退库和出售废料是否分开记录？';
 return '请提供同一实绩批的发料、退料、合格入库和废料称重记录，是否已剔除重复回用量？';
}
export function questions(f,r){
 const out=[];
 if(r.gap&&direction(r.gap)!==0)out.push('供方要求减材料试算为 '+cash(r.gap)+' 元/组。差额中哪些来自加工、合金附加费或运费？请逐项说明。');
 out.push('两期是否沿用同一牌号、指数、均价区间和交货地点？库存或锁价数量从哪批开始调？降价时是否对称执行？');
 out.push(processQuestion(f.process));
 if(r.owner==='buyer')out.push('废料何时按哪张磅单返还？我方实收重量、处置单价和运输费用由谁确认？');
 else if(r.owner==='none')out.push('能否提供无可出售废料的依据？其余重量分别是回用、损耗还是未结算在制品？');
 else if(r.owner==='keep')out.push('供方保留全部废料收益的约定在哪里？旧零件价中是否已经扣过废料？');
 else out.push('废料按何种品级、扣杂和结算口径抵扣？请列两期回收单价、磅单、回款及约定分成。');
 return out;
}
function barWidth(x,total){
 const y=Number(x.n*total.d)/Number(x.d*total.n);
 return (Math.min(1,Math.max(0,y))*100).toFixed(3)+'%';
}
function balance(r){
 if(!r.rest){
  const partial=r.feed?'已填投料折合 '+unit(r.feed)+' / 合格组':'每组合格品的重量构成';
  return '<div class="rp-wait">'+partial+' · 待核净重与回收量</div>';
 }
 const parts=[['净重',r.net],['可回收',r.scrap],['其余',r.rest]];
 return '<div class="rp-balance"><div class="rp-line"><b>投料 '+unit(r.feed)+' / 合格组</b><span>其余量请核对去向</span></div>'+
  '<div class="rp-track" aria-hidden="true">'+parts.map(([,v])=>'<i style="width:'+barWidth(v,r.feed)+'"></i>').join('')+'</div>'+
  '<div class="rp-balance-key">'+parts.map(([label,v])=>'<span>'+label+' '+unit(v)+'</span>').join('')+'</div></div>';
}
function row(r,label,key,detail='',tone=''){
 return '<tr class="'+tone+'"><td>'+esc(label)+(detail?'<small>'+esc(detail)+'</small>':'')+'</td>'+
  '<td>'+amount(r[key])+'</td><td>'+amount(r.totals[key],true)+'</td></tr>';
}
function explain(r){
 const gap=direction(r.gap);
 if(gap===null)return '待补全同口径数据后，再核对差额。';
 if(gap===0)return '本次材料项与要求的未税变动相同，仍需核验凭证。';
 return '供方要求的变动'+(gap>0?'高于':'低于')+'试算。请另核加工、运费与其他调整。';
}
function implied(r){
 if(!r.gap||direction(r.gap)===0)return '';
 const message=r.implied?
  (r.impliedLow?'反推投料低于净重与可回收量之和 '+unit(r.floor)+'，当前条件无法解释。':
   '若只改变投料，需 '+unit(r.implied)+' / 组。实际填入 '+unit(r.feed)+' / 组。'):
   '两期原料未税价相同，调整投料无法解释差额。';
 return '<div class="rp-infer"><b>反推供方口径</b>　'+message+
  '<small>仅倒算本次变动，保持回收重量及冲减规则不变。</small></div>';
}
export function resultPanel(f,r){
 const sale=r.sale,credit=r.owner==='split'&&r.share?pct(r.share):'';
 const note=sale&&sale.delta?delta(sale.delta)+(credit?' × '+credit:''):'';
 const ownerKnown=!!r.owner;
 const impact=amount(r.part),gap=amount(r.gap);
 const cap='未税 · 元 / 合格组';
 return '<div class="rp-line rp-cap"><b>调价核对</b><span>'+cap+'</span></div>'+
  '<div class="rp-hero"><div><span>零件价材料项变化</span><b>'+impact+'</b></div>'+
   '<div><span>供方要求 − 试算</span><b>'+gap+'</b></div></div>'+
  '<p class="rp-explain">'+explain(r)+'</p>'+
  (r.flags.length?'<div class="rp-caution rp-open">'+r.flags.map(esc).join(' ')+'</div>':'')+
  '<table class="rp-calc"><thead><tr><th>未税变化 · 元</th><th>每组</th><th>'+(r.qty?number(r.qty,0)+' 组':'调价批量待填')+'</th></tr></thead><tbody>'+
   row(r,'原料毛变动','rawImpact',delta(r.raw.delta))+
   (r.owner==='credit'||r.owner==='split'?row(r,'减 · 回收抵扣变化','discount',note):
    ownerKnown?'':row(r,'减 · 回收抵扣待核','discount'))+
   row(r,'零件价材料项','part','','rp-mark')+
   row(r,'供方要求','claim')+row(r,'要求 − 材料项','gap','','rp-mark')+
   (r.owner==='buyer'?row(r,'减 · 我方回收收入变化','direct',note)+
    row(r,'我方净支出变化','combined','按测算，不按供方要求','rp-mark'):'')+
  '</tbody></table>'+
  '<p class="rp-note">正数为增加，负数为减少。减项为负时，净支出增加。整批按未舍入金额计算至分。</p>'+
  balance(r)+implied(r)+
  '<div class="rp-asks"><b>向供方追问</b><ul>'+questions(f,r).map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul></div>';
}

function formRows(f,r,base){
 const val=(k,u='')=>f[k].trim()?f[k]+u:'未填';
 const rows=Object.keys(textLimits).map(k=>[titles[k],val(k)]);
 const w=weightModes[f.basis];
 rows.push(['合格净重',val('net',' g / 组')+' · '+massSource(base,f)],['实际投料',val('feed',' '+w)]);
 if(f.basis==='lot')rows.push(['实绩合格组数',val('good',' 组')]);
 rows.push(['废料归属',ownership[f.owner]||'未指定']);
 if(f.owner&&f.owner!=='none')rows.push(['可回收量',val('scrap',' '+w)]);
 if(f.owner==='split')rows.push(['约定冲减比例',val('share','%')]);
 for(const k of priceRecovery(f.owner)?['raw','sale']:['raw']){
  const a=k==='raw'?'原料':'废料',u=priceUnits[f[k+'Unit']],t=f[k+'Mode'];
  for(const j of ['Old','New']){
   const key=k+j;
   rows.push([titles[key],val(key,' '+u)+' · '+taxModes[t]+(t==='gross'?' · 税率 '+val(key+'Rate','%'):'')]);
  }
  const p=r[k];
  rows.push([a+'未税折算',unit(p.old,' 元/kg')+' → '+unit(p.current,' 元/kg')]);
 }
 rows.push(['本次调价组数',val('qty',' 组')],
   ['供方要求',val('request',' '+claimUnits[f.requestUnit])+' · '+taxModes[f.requestMode]+
      (f.requestMode==='gross'?' · 税率 '+val('requestRate','%'):'')]);
 return rows;
}
const style='*{box-sizing:border-box}body{max-width:920px;margin:24px auto;padding:15px 30px;color:#172b3b;font:14px/1.62 system-ui,sans-serif;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}header,.rp-line,.rp-balance-key{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap}header{border-bottom:2px solid #087c72;padding-bottom:10px;color:#087c72}h1{font-size:26px;margin:18px 0 7px}h2{font-size:18px;margin:22px 0 8px}p{margin:7px 0}small,.rp-note{display:block;color:#506674;font-size:12px}table{border-collapse:collapse;width:100%;font-size:13px}td,th{padding:6px 8px;border-bottom:1px solid #dfe6eb;text-align:left;white-space:pre-wrap;vertical-align:top}th,.rp-mark,.rp-hero{background:#f1f7f7;font-weight:600}.rp-hero{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:14px;margin-top:8px}.rp-hero b{display:block;color:#006d62;font-size:24px}.rp-calc td:not(:first-child),.rp-calc th:not(:first-child){text-align:right}.rp-params th{width:26%}.rp-params td{white-space:pre-wrap}.rp-balance,.rp-infer,.rp-asks,.rp-wait,.rp-cap{margin-top:13px}.rp-track{display:flex;height:6px;border-radius:5px;overflow:hidden;margin:6px 0}.rp-track i{background:#087c72}.rp-track i+i{background:#679aba}.rp-track i:last-child{background:#e4b878}.rp-infer,.rp-open{padding:10px 14px;background:#fff8ed;color:#754815}li{margin-bottom:4px}ul{margin:6px 0;padding-left:1.35em}footer{color:#506674;border-top:1px solid #dfe6eb;padding-top:13px;margin-top:22px}summary{cursor:pointer}details p{line-height:1.9} @media(max-width:560px){body{margin:5px;padding:9px;font-size:13px}.rp-hero b{font-size:18px}td,th{padding:5px 3px}}@media print{@page{margin:14mm}body{font-size:10pt;padding:0;margin:0}h1{font-size:18pt}h2{font-size:13pt;break-after:avoid}tr,.rp-infer,.rp-hero,.rp-balance{break-inside:avoid}.rp-params{font-size:9pt}}';
export function internalHTML(f,base,stamp=new Date()){
 const r=evaluate(f,base),demo=base.demo?'虚构演练 · ':'';
 const source=base.mass?'侧栏参考净重 '+base.mass+' g / 组 · '+base.origin+' · '+base.material+' · '+base.density+' g/cm³':base.issue;
 const alert=[...base.warnings,...r.issues.map(i=>i.msg),...r.missing.map(i=>i.msg),...r.proof.map(i=>i.msg)];
 return '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+demo+'原料调价核对 · 仅内部</title><style>'+style+'</style></head><body>'+
  '<header><strong>'+demo+'采衡 3D · 仅内部核价</strong><span>'+esc(stamp.toLocaleString('zh-CN'))+'</span></header>'+
  '<h1>'+demo+'原料调价核对</h1><p><b>'+esc(partSummary(base))+'</b>　'+esc(f.caseName)+'</p>'+
  (base.demo?'<p class="rp-open">所有名称、价格、税率和用量均为虚构，不作为采购依据。</p>':'')+
  (source?'<p>'+esc(source)+'</p>':'')+
  (base.parts.length?'<details><summary>核对选中范围 · '+base.parts.length+' 件，含已选隐藏件</summary><p>'+
    base.parts.map(p=>'#'+p.id+' '+esc(p.name)+(p.hidden?'（隐藏）':'')).join('　·　')+'</p></details>':'')+
  '<p class="rp-open"><b>'+esc(r.status)+'</b>'+(alert.length?'　'+alert.map(esc).join(' · '):'')+'</p>'+
  resultPanel(f,r)+'<h2>录入原文与核价依据</h2><table class="rp-params"><tbody>'+
  formRows(f,r,base).map(([label,value])=>'<tr><th>'+esc(label)+'</th><td>'+esc(value)+'</td></tr>').join('')+
  '</tbody></table><h2>计算边界</h2><p>'+esc(rule(f.owner))+'</p>'+
  '<p>仅变动同口径原料价和可抵扣废料价，用量、配方、交付条件及分成不变。按每组合格品实际净领用量乘以原料未税价差，再减可回收量乘以回收未税价差和约定冲减比例。含税价按各期实填税率分别除税，供方要求为变动额，含税时须为同一成品税率。</p>'+
  '<p>实绩批按合格产出折成每组，不重复追加良率损失。调价批量单独计算。批额以未舍入值相乘后四舍五入到分，差额亦按未舍入数计算。单组显示最多六位小数。原料、回收及成品价格范围请凭合同与票据核实。</p>'+
  '<footer>仅供内部询价复核，含敏感用量、价格与材料假设。未评估其他成本变化，不构成调价批准、订单或付款依据。请勿转发。</footer></body></html>';
}
