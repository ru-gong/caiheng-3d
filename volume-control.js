// One provisional purchasing rule for all views. Data outside the mesh
// are always in mm³. factor is 1000 when the queue reports cm³.
export const tolerance=.02;
const usable=v=>Number.isFinite(v)&&v>0;
export function compareVolumes(mesh,integral,recorded){
 const pairs=[];
 for(const [a,b,label] of [[mesh,integral,'网格 / 积分'],[integral,recorded,'积分 / 原图'],[mesh,recorded,'网格 / 原图']]){
   if(usable(a)&&usable(b))pairs.push({label,delta:(a-b)/b});
 }
 const worst=pairs.length?Math.max(...pairs.map(p=>Math.abs(p.delta))):null;
 return {pairs,worst,conflict:worst!==null&&worst>tolerance+1e-12};
}
export function qualify(geo,cad,factor=1){
 // A display component may have a closed shell for rendering, but its
 // assembled volume is not a source quantity, including in evidence CSVs.
 if(cad?.origin==='display')return {
  ...geo,volume:null,problem:cad.scopeProblem||'合成展示件 · 暂停计重',basis:'',
  evidence:{mesh:null,integral:null,recorded:null,material:'',...compareVolumes(null,null,null)}
 };
 const mesh=usable(geo?.volume)?geo.volume*factor:null;
 const integral=usable(cad?.volume)?cad.volume:null,recorded=usable(cad?.recorded)?cad.recorded:null;
 const check=compareVolumes(mesh,integral,recorded);
 const creo=cad?.origin==='creo';
 const problem=
  cad?.scopeProblem||
  (cad?.reviewVolume?'两次实体积分不一致':
  cad?.missing?'导入缺面':
  cad?.original!=null&&cad.original!==cad.faces?'导入面数有变化':
  cad?.kind==='surface'?'原图为曲面':
  geo?.problem||(!mesh?(geo?'网格体积无效':'待算体积'):
  cad?.pending?'等待实体积分':
  cad&&cad.kind==='solid'&&!integral&&!creo?'实体积分未通过':
  cad?.error!=null&&(!Number.isFinite(cad.error)||cad.error<0||cad.error>.01)?'积分误差待核':
  check.conflict?'体积偏差超过 2%':''));
 const basis=problem?'':integral?(cad?.origin==='step-supplement'?'配套 STEP 积分':'实体积分'):creo?'原件网格估算':'网格估算';
 return {...geo,volume:problem?null:(integral||mesh)/factor,problem,basis,
   evidence:{mesh,integral,recorded,...(cad?.reviewVolume?{reviewVolume:cad.reviewVolume}:{}),...(cad?.origin==='step-supplement'?{fillName:cad.fillName,fillGap:cad.fillGap}:{}),material:typeof cad?.material==='string'?cad.material:'',...check}};
}
export function evidenceRows(results){
 const rows=[];
 if(!results.length)return rows;
 const basis=new Map();
 for(const r of results){
   const k=r.basis||'待核';
   basis.set(k,(basis.get(k)||0)+1);
 }
 rows.push(['体积依据',[...basis].map(([b,n])=>b+' '+n+' 件').join(' · ')]);
 if(results.length===1){
   const e=results[0].evidence;
   if(e.fillName)rows.push(['同名补面',String(e.fillName).slice(0,140)+' · 双向边线最大抽样差 '+Number(e.fillGap.toFixed(5))+' mm']);
   if(e.material)rows.push(['原图材料标记',e.material.slice(0,128)+'（未自动套用）']);
   const cm=v=>Number((v/1000).toPrecision(7)).toLocaleString('zh-CN',{maximumSignificantDigits:7})+' cm³';
   for(const [k,v] of [['网格体积',e.mesh],['实体积分',e.integral],['原图校验值',e.recorded]])if(v)rows.push([k,cm(v)]);
   if(e.reviewVolume)rows.push(['体积待核',cm(e.reviewVolume)+' · 两次积分相差 '+(100*Math.abs(e.integral/e.reviewVolume-1)).toFixed(4)+'%，暂停自动计重']);
   for(const {label,delta} of e.pairs)rows.push([label,(delta>0?'+':'')+(100*delta).toFixed(3)+'%']);
 }else{
   const values=results.filter(r=>r.evidence.worst!==null);
   if(values.length)rows.push(['逐件核对',values.length+' 件有对照值 · 最大偏差 '+(Math.max(...values.map(r=>r.evidence.worst))*100).toFixed(2)+'%']);
 }
 if(results.some(r=>r.evidence.reviewVolume))rows.push(['复核提醒','两次积分相差超过 0.2% 时暂停计重，以复核值为分母，非验收标准']);
 else if(results.some(r=>r.evidence.worst!==null))rows.push(['试算规则','网格、积分、原图校验值间的偏差超过 2% 时暂停自动计重，非验收标准']);
 return rows;
}
