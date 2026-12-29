import {totalSpan} from './stock-probe.js';

// Numerical display thresholds match the clipping/mark diagnostics. Distances
// and areas describe different quantities and must never be summed together.
export const areaFloor=.0001,distFloor=.00005;
const n=(x,d=3)=>String(+x.toFixed(d));
const measured=(x,d=3)=>x>0&&x<.5*10**(-d)?'＜'+10**(-d):n(x,d);
const mark=(part,id)=>part.marks.find(a=>a.id===id);
export function endChanges(data){
 return ['lo','hi'].map(id=>{
  const old=mark(data.old,id),now=mark(data.now,id);
  const missing=m=>Math.max(0,-m.d);
  // The unprovided part of an allowance is capped at the requirement:
  // negative stock has already been counted as missing finished material.
  const unmet=m=>Math.max(0,m.req-Math.max(0,m.d));
  const diff=(fn)=>fn(now)-fn(old);
  return {id,name:now.name,old:old.d,now:now.d,missing:diff(missing),unmet:diff(unmet)};
 });
}
export function locationStory(data){
 const {missing,unmet,sample}=data.delta;
 const ends=endChanges(data);
 const addition=type=>ends.find(e=>e[type]>distFloor),relief=type=>ends.find(e=>e[type]<-distFloor);
 const change=(a,caption)=>{
  if(a.added.size>=areaFloor){
   if(a.gone.size>=areaFloor&&Math.abs(a.added.size-a.gone.size)<areaFloor)return caption+'面积相同，位置有变';
   return '新增'+caption+' '+measured(a.added.size,4)+' mm²';
  }
 };
 const end=(e,type,label)=>e?e.name+(e[type]>0?'增加':'减少')+label+' '+measured(Math.abs(e[type]))+' mm':'';
 const same=['outer','inner','lo','hi'].map(id=>{
  const a=mark(data.old,id),b=mark(data.now,id);
  if(!a||a.filled||a.tone==='good'||a.tone!==b?.tone||Math.abs(a.d-b.d)>distFloor)return '';
  return '两版'+a.name+(a.d<0?'均缺料 '+measured(-a.d):'余量均差 '+measured(a.req-a.d))+' mm';
 }).find(Boolean);
 if(data.old.status==='neutral'||data.now.status==='neutral')return '局部临界，按受控图复核';
 if(smallAreaUncertainty(data))return '投影异常区过小，请核对原图与网格';
 const axial=sample&&!sample.uncertain&&totalSpan(sample.added)>distFloor;
 return change(missing,'缺料')||end(addition('missing'),'missing','缺料')||
  (axial?'重合区样点 · 新增未覆盖段沿轴共 '+measured(totalSpan(sample.added))+' mm':'')||
  change(unmet,'余量不足区')||end(addition('unmet'),'unmet','余量差额')||
  (missing.gone.size>=areaFloor?'旧版缺料区减少 '+measured(missing.gone.size,4)+' mm²':'')||
  end(relief('missing'),'missing','缺料')||
  (unmet.gone.size>=areaFloor?'旧版余量不足区减少 '+measured(unmet.gone.size,4)+' mm²':'')||
  end(relief('unmet'),'unmet','余量差额')||
  (missing.held.size>=areaFloor?'两版缺料投影有重合，先核原坯与基准':'')||
  same||(Math.max(...data.change)<areaFloor?'两版未见新增不足':'投影有变化，未见新增不足');
}
export function smallAreaUncertainty(data){
 const {old,now,delta}=data;
 if(endChanges(data).some(m=>m.missing>distFloor||m.unmet>distFloor))return false;
 if(now.status==='bad'&&old.status!=='bad'&&now.deficit>0&&delta.missing.added.size<areaFloor)return true;
 return now.status==='warn'&&old.status==='good'&&now.short>0&&delta.unmet.added.size<areaFloor;
}
export function historyCheck(data,record,key){
 if(!record||record.axis!==key||![record.mass,record.density].every(x=>Number.isFinite(x)&&x>0))return null;
 const lower=data.old.length*data.old.section*record.density/1000;
 const revised=data.now.length*data.now.section*record.density/1000;
 const nominal=(data.blank.hi-data.blank.lo)*data.blank.section*record.density/1000;
 if(![lower,revised,nominal].every(Number.isFinite))return null;
 return {...record,lower,revised,nominal,difference:lower-record.mass};
}
export const riskInputs=[
 ['profile','轮廓内退'],['bow','弯曲偏移'],['u','U 定位'],['v','V 定位'],
 ['twist','扭拧 °'],['w','轴向定位'],['head','首端短切'],['tail','尾端短切']
];
// For a section rotating about the nominal blank centre by at most theta,
// every material point moves <= 2R sin(theta/2). Translation, bow and
// profile loss are bounded independently. This is a conservative screen,
// not one achievable worst setup or a measurement of missing material.
export function marginBound(data,side,input={}){
 const values={};
 for(const [k,title] of riskInputs){
  const x=input[k]??0;
  if(!Number.isFinite(x)||x<0||x>(k==='twist'?180:10000))throw Error('请检查'+title+'的上限。');
  values[k]=x;
 }
 const {profile,u,v,bow,twist,w,head,tail}=values;
 const offset=Math.hypot(u,v),rotation=2*data.blank.radius*Math.sin(twist*Math.PI/360);
 const section=profile+offset+bow+rotation,lo=w+head,hi=w+tail;
 const part=data[side];
 const rows=part.marks.filter(m=>!m.filled).map(m=>{
  const axial=['lo','hi'].includes(m.id);
  const loss=axial?(m.id==='lo'?lo:hi):section;
  // Missing regions may contain an unsampled extremum. Never turn a
  // most-negative sample into a lower bound on the whole section.
  const unknown=!axial&&(part.deficit>0||part.count>0||part.status==='neutral'||m.d<0);
  const lower=unknown?null:m.d-loss;
  return {id:m.id,name:m.name,req:m.req,d:m.d,loss,lower,
   tone:unknown?'unknown':lower< -distFloor?'risk':lower<m.req-distFloor?'short':Math.abs(lower-m.req)<=distFloor?'edge':'clear'};
 });
 return {values,section,offset,rotation,lo,hi,rows,active:!!(section||lo||hi)};
}
// A document reference is user-supplied provenance. Geometric agreement,
// drift tests and auto-alignment never establish provenance or approval.
export function evidenceLevel({source,record={},mode,alignment}){
 const trial=source!=='file';
 const has=k=>typeof record[k]==='string'&&!!record[k].trim();
 const registered=!trial&&has('drawing')&&has('datum');
 const weak=mode!=='world'&&(alignment?.ambiguous||alignment?.confidence==='low');
 const missing=[];
 if(trial)missing.push('供方原坯图');
 else if(!has('drawing'))missing.push('图号与版次');
 if(weak)missing.push('两版套合方向');
 if(!has('datum'))missing.push('装夹基准');
 if(!has('requirement'))missing.push('余量依据');
 if(!has('tolerance'))missing.push('偏差依据');
 return {trial,registered,weak,missing,
  level:trial?'反推试坯':registered?'来图与基准已记录':'导入原坯图',
  scope:trial?'试算':registered?'按录入依据核对':'来图初筛'};
}
