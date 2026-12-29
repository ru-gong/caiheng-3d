import {stockSection,stockKinds} from './extrusion-shape.js';
export const profileDefaults={stockKind:0,stockOD:'',stockID:'',endA:0,endB:0,outerSkin:0,innerSkin:0,fillMask:0,supplierMeter:'',extrudeFee:'',chipMass:'',chipPrice:''};
export const profileLimits={stockKind:[0,2,true],stockOD:[1e-6,1e6],stockID:[1e-6,1e6],endA:[0,1e6],endB:[0,1e6],outerSkin:[0,100],innerSkin:[0,100],fillMask:[0,2**30-1,true],supplierMeter:[1e-8,1e6],extrudeFee:[0,1e9],chipMass:[0,1e12],chipPrice:[0,1e9]};
export const profileLabels={stockKind:'毛坯料型',stockOD:'毛坯外径',stockID:'毛坯内径',endA:'首端加长',endB:'尾端加长',outerSkin:'外形余量',innerSkin:'内腔余量',fillMask:'补实孔位',supplierMeter:'供应商米重',extrudeFee:'挤压加工费',chipMass:'可抵扣屑重',chipPrice:'屑料回收价'};
const set=x=>x!==''&&x!=null;
const valid=x=>set(x)&&Number.isFinite(+x)&&+x>=0;
export function profileAmounts(g,p,proj,r,count){
 const warn=s=>r.risks.push(s), stop=s=>{r.issues.push(s);r.section=null;r.source='覆盖核对未通过 · 暂不采用';r.rawMass=null;r.stock=null;r.meterMass=null};
 r.rawMass=null;r.stock=null;r.meterMass=null;
 if(count!==1)return stop('请单选一件。多件需要分别确定挤压方向和截面，再合并排料。');
 const axial='XYZ'.indexOf(p.axis);
 const length=axial>=0?g.dims[axial]:proj?.dims?.[2];
 if(!(length>0))return;
 r.length=length;
 r.avgSection=r.volume>0?r.volume/length:null;
 r.samples=!g.invalid?proj?.areas:null;
 if(r.mass>0&&valid(p.utilization)&&+p.utilization>0&&+p.utilization<100)r.backcast=r.mass*100/p.utilization;
 if(!proj)return;
 if(p.axis==='auto')warn('自动按正交轴粗算用料排序。请确认挤压方向，斜放件选自定向量。');
 if(proj.reason)return stop(proj.reason);
 const shape=proj.shape;
 if(shape){
   r.minimum=shape.section;
   if(!valid(p.stockKind)||+p.stockKind>2||!Number.isInteger(+p.stockKind))return stop('请重选料型。');
   try{r.design=stockSection(shape,p)}catch(e){return stop(e.message||'请重选料型或核对截面。')}
   if(!r.design||!valid(p.fillMask))return stop('截面余量或补孔方案失效，请重置后复核。');
   r.designArea=r.design.section;
   r.stockName=stockKinds[+p.stockKind];
   if(+p.stockKind)warn('圆料中心按投影外框中点。实际装夹、采购规格、偏心、公差和车铣可达性需另核。');
   if(!+p.stockKind&&shape.pockets.length)warn('轴向贯穿孔默认保留。请将后钻孔补实，核对芯头、纵槽、焊合线和模具可行性。');
   if(!+p.stockKind&&(+p.outerSkin||+p.innerSkin)&&r.design.holes!==shape.pockets.length-r.design.filled)warn('加余量后有孔腔闭合或轮廓变化，请核对截面图。');
   if(+p.innerSkin>0&&(+p.stockKind===2||!+p.stockKind&&r.design.filled===shape.pockets.length))warn('当前方案没有保留内腔，所填内腔余量未计入用料。');
 }
 if(![p.endA,p.endB,p.saw].every(valid))return stop('两端加长和分切锯缝均须填写非负数。');
 r.blankLength=length+(+p.endA)+(+p.endB);
 if(r.designArea&&r.density)r.geoMass=r.designArea*r.density/1000*r.blankLength;
 const weigh=set(p.supplierMeter),print=set(p.manualSection);
 if(weigh&&print)return stop('供应商米重与图纸截面只能选一种，请清空另一项。');
 if(!r.density)return;
 r.source=weigh?'供应商米重 · 手填':print?'截面覆盖 · 手填':'几何试坯 · 待核模口';
 r.section=weigh?+p.supplierMeter*1000/r.density:print?+p.manualSection:r.designArea;
 if(!Number.isFinite(r.section)||!(r.section>0))return stop('请提供有效毛坯截面或米重。');
 if(!r.mass||!r.avgSection)return stop('成品净重待复核。暂只看几何候选，核对原始 CAD 净体积后再计价。');
 const floor=Math.max(r.minimum||0,r.avgSection,...(r.samples||[]));
 if(r.section<floor*.999999){
   return stop(weigh||print?'输入折算截面小于覆盖下限，请核对米重、密度、方向与图纸。':'实切或净体积超过试坯。请核对网格精度或输入值，已暂停计重。');
 }
 if((weigh||print)&&r.section<r.designArea*.999999)return stop('外部数据小于所选料型含余量的试坯。请核对方案或清除补孔与余量。');
 if(weigh||print)warn('覆盖值仅供重量试算。截面总面积不证明局部包得住，须叠图核对。');
 r.meterMass=weigh?+p.supplierMeter:r.section*r.density/1000;
 r.blankVolume=r.section*r.blankLength;
 r.rawMass=r.meterMass*r.blankLength;
 r.sawMass=r.meterMass*+p.saw;
 r.stock=r.rawMass+r.sawMass;
 r.trimMass=r.meterMass*(+p.endA + +p.endB);
 r.removed=Math.max(0,r.rawMass-r.mass);
 r.recovery=r.mass/r.stock*100;
 if(r.recovery<60)warn('净重占投料不足 60%，请比对圆棒、厚壁管、异形挤压及机加工费用。');
 if(r.backcast)warn('倒算只与投料对照，未重复除以预算收得率。');
 warn('按直线等截面、纯去料估算。弯折、焊接或多件拼合请用原料图。定尺头尾料另在排料中核对。');
}
export function profileMoney(p,r){
 if(!r.stock)return;
 const block=s=>{r.issues.push(s);r.materialCost=null;r.chipCredit=null};
 if(set(p.extrudeFee)&&!valid(p.extrudeFee))return block('挤压费须为非负数。');
 r.extrusionCost=r.stock/1000*(+p.extrudeFee||0);
 r.chipCredit=0;
 if(set(p.chipMass)||set(p.chipPrice)){
  if(!valid(p.chipMass)||!valid(p.chipPrice))return block('回收克重和未税回收价须同时提供。');
  if(+p.chipMass>r.removed+1e-7)return block('可抵扣量超过毛坯减净重。锯屑、头尾料不得计作加工屑。');
  r.chipCredit=+p.chipMass/1000*+p.chipPrice;
 }
 if(r.materialCost!=null){
  r.purchaseCost=r.materialCost;
  if(r.chipCredit>r.purchaseCost)return block('回收抵扣超过原料金额，请核对。');
  r.materialCost+=r.extrusionCost-r.chipCredit;
 }
}
