import {axialPath,stockKinds} from './extrusion-shape.js';
const number=(v,d=3)=>Number.isFinite(v)?v.toLocaleString('zh-CN',{maximumFractionDigits:d}):'—';
export function sketch(q,d,labels=false){
 if(!q?.shape)return '';
 const w=d?.od||q.dims[0]+2*(d?.outerSkin||0),h=d?.od||q.dims[1]+2*(d?.outerSkin||0);
 const m=Math.max(w,h)*.065,b=[-w/2-m,-h/2-m,w+2*m,h+2*m];
 const dots=labels&&!d?.kind?q.shape.pockets.slice(0,30).map((hole,k)=>{
   const size=Math.max(m*.45,Math.min(m*.58,Math.sqrt(hole.area)*.48));
   return '<g data-hole="'+k+'" style="cursor:pointer"><title>孔 '+(k+1)+' · '+number(hole.area,2)+' mm²</title><circle cx="'+hole.x+'" cy="'+(-hole.y)+'" r="'+size+'" fill="'+(d?.mask&(1<<k)?'#ffcf72':'#fff')+'" stroke="#aa580b" stroke-width="'+m*.022+'"/><text x="'+hole.x+'" y="'+(-hole.y)+'" dy=".34em" text-anchor="middle" fill="#924907" font-size="'+size*1.35+'">'+(k+1)+'</text></g>';
 }).join(''):'';
 return '<svg viewBox="'+b.join(' ')+'" role="img" aria-label="轴向覆盖与拟制毛坯截面" fill-rule="nonzero">'+
  '<path fill="#e6a545" d="'+axialPath(d)+'"/><path fill="#107f74" d="'+axialPath(q.shape)+'"/>'+dots+'</svg>';
}
export function profileInput({p,dir,field,pair,block,details,count}){
 if(count!==1)return '<div data-calc="sample"></div><div data-calc="craft"></div>';
 return dir+'<div data-calc="sample"></div>'+
 '<div class="xp-label">下料尺寸 <a href="./extrusion-guide.html" target="_blank" rel="noopener">口径与依据 ↗</a></div>'+
 pair(field('outerSkin','外形余量 · 单边','mm','','min="0" max="100"'),field('innerSkin','内腔余量 · 单边','mm','','min="0" max="100"'))+
 '<p class="xp-allowance" data-calc="allowance"></p>'+
 pair(field('endA','首端加长','mm'),field('endB','尾端加长','mm'))+
 field('saw','单刀锯缝 · 仅计投料','mm')+
 '<div data-calc="craft"></div>'+
 block('actual','供应商米重或截面图',field('supplierMeter','实测或供方米重','kg/m','二选一')+field('manualSection','原坯截面','mm²','二选一')+
 '<p>手填值覆盖重量试算，图形保留几何方案。米重按当前密度反算面积。改换挤压方向会清除截面覆盖和余量。</p>',details.actual||!!p.manualSection||!!p.supplierMeter)+
 block('chip','挤压费与铝屑抵扣',field('extrudeFee','未税挤压费','元/kg','若已含在料价则留空')+
 pair(field('chipMass','可抵扣铝屑','g'),field('chipPrice','未税回收价','元/kg'))+
 '<p>按含一刀投料收挤压费。回款归己方且能称重时才计抵扣，锯屑另核。净料包干价请留空。</p><div data-calc="chip"></div>',details.chip||!!p.extrudeFee||!!p.chipMass);
}
export function profileRows(r,p,u,mass,vol){
 const mm=(x,max=100)=>x!==''&&Number.isFinite(+x)&&+x>=0&&+x<=max?u(+x,'mm',4):'待核';
 const allowances=[['外形余量 · 单边',mm(p.outerSkin)],['内腔余量 · 单边',+p.stockKind===2?'实心棒不计':mm(p.innerSkin)+(r.design?.innerApplied===false?' · 无保留孔，未计':'')],
   ['首端加长',mm(p.endA,1e6)],['尾端加长',mm(p.endB,1e6)]];
 if(r.stock==null)return [['毛坯核对','用料未确认，暂停采用截面和重量'],['成品轴长',u(r.length,'mm',3)],['几何覆盖下限',u(r.minimum,'mm²',3)],...allowances];
 return [['毛坯料型',r.stockName||'待确认'],...(r.design?.kind?[['同心外径 / 内径',u(r.design.od,'mm',4)+' / '+u(r.design.id,'mm',4)],['圆心依据','全长投影外框中心，待核装夹']]:[]),['成品轴长',u(r.length,'mm',3)],['平均净截面 · 对照',u(r.avgSection,'mm²',3)],['覆盖下限',u(r.minimum,'mm²',3)],
  ['补实孔号 · 按面积降序',Array.from({length:30},(_,j)=>p.fillMask&(1<<j)?j+1:null).filter(Boolean).join('、')||'无'],
  ...allowances,['试坯截面',u(r.designArea,'mm²',3)],
  ['重量依据',r.source||'待核'],['计量截面',u(r.section,'mm²',3)],['原坯米重',u(r.meterMass,'kg/m',5)],
  ['锯切坯长',u(r.blankLength,'mm',3)],
  ['毛坯体积',vol(r.blankVolume)],['锯切毛坯重',mass(r.rawMass)],['加工去料',mass(r.removed)],
  ['单刀锯缝',u(+p.saw,'mm',3)],['单刀锯损',mass(r.sawMass)],['含一刀投料',mass(r.stock)],['净重占投料',u(r.recovery,'%',2)]];
}
export function profileFinancial(r,p,price,mass){
 return [['收得率倒算 · 仅对照',r.backcast?number(+p.utilization)+'% → '+mass(r.backcast):'未计'],
  ['成品良率',p.yield+'%'],['原料金额',Number.isFinite(r.purchaseCost)?price(r.purchaseCost):p.price===''?'未填原料价':'参数待核'],['挤压费率',p.extrudeFee!==''?p.extrudeFee+' 元/kg':'未计'],
  ['挤压费',feeText(p,r,price)],['可抵扣屑重 / 单价',p.chipMass!==''&&p.chipPrice!==''?p.chipMass+' g / '+p.chipPrice+' 元/kg':creditText(p,r,price)],['回收抵扣',creditText(p,r,price)]];
}
const feeText=(p,r,price)=>p.extrudeFee===''?'未计':Number.isFinite(r.extrusionCost)?price(r.extrusionCost):'待核投料';
function creditText(p,r,price){
 if(p.chipMass===''&&p.chipPrice==='')return '未计';
 if(p.chipMass===''||p.chipPrice==='')return '待补齐';
 return Number.isFinite(r.chipCredit)?price(r.chipCredit):'待核对';
}
export function renderExtrusion({by,r,p,projection:q,section,count,projStatus,u,mass,price,rows,warning,esc,vol}){
 if(count!==1){by('sample').innerHTML=warning('多件保留净重合计。请选择同一根型材的单个成品，再核对挤压坯。');return}
 by('allowance').textContent=+p.stockKind===2?'实心棒只计外形余量。':+p.stockKind===1?'外径下限加两倍外形余量，内径上限减两倍内腔余量。':r.design?.innerApplied===false?'没有保留的贯孔，本次不计内腔余量。':'外形向外扩，保留内腔向内收。补实孔不再加内腔余量。';
 const name=q?.axis?'推荐 '+q.axis+' 轴 · 请复核':'成品轴长';
 const side=q?.shape?'<button data-action="extrusion" class="xp-card" type="button" aria-label="查看三维试坯与截面">'+sketch(q,r.design)+
  '<span><small>'+name+'　'+u(r.length,'mm',3)+'</small><b>'+(r.geoMass?'试坯 '+mass(r.geoMass):u(r.minimum,'mm²',2))+'</b><small>'+u(r.designArea??r.minimum,'mm²',2)+' · '+(stockKinds[+p.stockKind]||'待核')+'</small><em>三维对照与换料　↗</em></span></button>':'<p>'+esc(projStatus||q?.reason||'等待有效方向')+'</p>';
 by('sample').innerHTML=side+(q?.shape&&!q.reason?'<button type="button" class="pc-expand" data-action="supplierCheck">用供应商毛坯 STEP 核对缺料 →</button>':'')+warning(q?.reason||(!r.stock&&q?.shape?r.issues[0]:'')||'');
 by('craft').innerHTML=(r.design?.kind?rows([['用料方案',r.stockName],['外径 / 内径',u(r.design.od,'mm',4)+' / '+u(r.design.id,'mm',4)]])+ '<p>按投影外框中心同轴核算，直径需复核。</p>':'')+(q?.shape?rows([['平均净截面',u(r.avgSection,'mm²',2)],['全长覆盖下限',u(r.minimum,'mm²',2)],['试坯截面',u(r.designArea,'mm²',2)]])+
 (r.samples?'<p>实切 25 / 50 / 75 %　'+r.samples.map(a=>number(a,2)).join(' · ')+' mm²</p>':''):'')+(section?'<p>取自 '+esc(section)+' · 正截面假设，移动剖面后请重新带入。</p>':'')+
 '<div class="pc-sum"><span>毛坯米重</span><b>'+u(r.meterMass,'kg/m',5)+'</b></div>'+
 (r.source?'<p>'+r.source+'。'+(p.supplierMeter||p.manualSection?'几何试坯重 '+mass(r.geoMass)+'，覆盖值仅改重量。':'需核对通长槽与后钻孔。')+'</p>':'')+
 rows([['锯切坯长',u(r.blankLength,'mm',3)],['坯体积',vol(r.blankVolume)],['锯切毛坯重',mass(r.rawMass)],['加工去料',mass(r.removed)],['一刀锯损',mass(r.sawMass)],['投料合计',mass(r.stock)],['净重占投料',u(r.recovery,'%',2)]])+
 (r.backcast?'<p>预算倒算 '+mass(r.backcast)+'，仅对照，未叠加。</p>':'')+warning(r.issues.join('。'));
 by('chip').innerHTML=rows([['挤压费',feeText(p,r,price)],['回收抵扣',creditText(p,r,price)]]);
}
