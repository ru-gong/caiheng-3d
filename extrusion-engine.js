import {profileBasis,projectionWitness,profileSections} from './procurement-geometry.js';
import {unionSection} from './extrusion-shape.js';
const axis=j=>[0,1,2].map(i=>+(i===j));
export function extrusion(items,normal,volume){
 if(items.length!==1)return {reason:'请逐件核对模口和下料长度，多件的组装跨度不能用于挤压核价。'};
 let ranking;
 if(!normal){
  // Rank by projected swept stock volume, NOT by longest extent or
  // three net sections. A short slice may be wider than its cut length.
  ranking=[0,1,2].map(j=>{
   const basis=profileBasis(items,axis(j)),length=basis.dims[2];
   const approx=projectionWitness(basis,640);
   return {j,label:'XYZ'[j],length,approx,volume:approx*length};
  });
  ranking.sort((a,b)=>Math.abs(a.volume-b.volume)<.003*Math.max(a.volume,b.volume)?b.length-a.length:a.volume-b.volume);
  normal=axis(ranking[0].j);
 }
 const basis=profileBasis(items,normal);
 const out={...profileSections(items,normal),axes:basis.axes,axis:ranking?.[0].label,ranking};
 try{
  const witness=projectionWitness(basis);
  const shape=unionSection(basis);
  out.shape=shape;
  out.checkArea=witness;
  out.drift=Math.abs(witness-shape.section)/shape.section;
  if(shape.bodies!==1)out.reason='投影含多个分离轮廓，须先确认连接筋或拆分采购件。';
  else if(out.drift>.015)out.reason='多边形与独立投影差异超过 1.5%，请核准图纸精度。';
  else if(volume>0&&Math.max(volume/basis.dims[2],...out.areas)>shape.section*1.001)out.reason='净截面超过几何覆盖范围，需复核网格和轴向。';
 }catch(e){out.reason=e.message||'无法计算覆盖轮廓。'}
 return out;
}
