import {compareVolumes} from './volume-control.js';
import {loadedScope} from './bom-range.js';

// Descriptors contain scalar values, names and assembly transforms only.
// No renderer, materials, file buffers or scene objects survive in a snapshot.
export const defaults={distance:.1,meshPercent:1};
const good=n=>Number.isFinite(n)&&n>0;
const triple=v=>Array.isArray(v)?v.slice(0,3):[v?.x,v?.y,v?.z];
export const normal=v=>String(v??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const partName=v=>normal(v).replace(/\s*#\s*\d+$/,'').replace(/\s*\/\s*(?:实体|曲面)\s*\d+$/,'').replace(/\.(?:asm|prt)(?:\.\d+)?$/,'').trim();
const generic=s=>!s||/^(?:(?:零件|未命名|组件|实体|曲面|图形|装配|模型|无名称|part|shape|mesh|body|solid|shell|surface|geometry|object|component|default|unnamed|item|product|assembly|compound|node|group|brep|none|manifold_solid_brep|实体组|曲面组)[\s_.#-]*\d*|\d{1,4})$/i.test(s);
function drawing(s){
 const m=/^([a-z0-9][a-z0-9._-]{2,})(?=$|[ (\[\u3400-\u9fff])/.exec(s);
 if(!m)return '';
 const code=m[1].replace(/[-_.]rev[-_.]?[a-z0-9]+$/,'');
 if(generic(code)||/^m\d+(?:x\d+)?$/i.test(code))return '';
 return /[a-z]/.test(code)&&/\d/.test(code)||/^\d{5,}$/.test(code)?code:'';
}
function handOf(s){
 const t=normal(s).replace(/(?:^|[\s_.-])rev[\s_.-]?[a-z0-9]+/g,' ');
 const left=/左|(?:^|[\s_.\-([])(?:l|lh|lhs|left)(?=$|[\s_.\-)\]\u3400-\u9fff])/.test(t);
 const right=/右|(?:^|[\s_.\-([])(?:r|rh|rhs|right)(?=$|[\s_.\-)\]\u3400-\u9fff])/.test(t);
 return left===right?'':left?'左':'右';
}
function mismatch(o,n){
 if(o.code&&n.code&&o.code!==n.code)return '图号不同';
 if(o.side&&n.side&&o.side!==n.side)return '左右标记相反';
 if(o.branchSide&&n.branchSide&&o.branchSide!==n.branchSide)return '分总成左右相反';
 return '';
}
const len=v=>Math.hypot(...v);
export const difference=(x,y)=>x&&y?x.map((v,i)=>v-y[i]):null;
const dist=(x,y)=>x&&y?len(difference(x,y)):null;
const ratio=(a,b)=>good(a)&&good(b)?(b-a)/a*100:null;
const valid3=v=>v?.length===3&&v.every(Number.isFinite);
const positive3=v=>valid3(v)&&v.every(k=>k>=0);
const maxDelta=v=>valid3(v)?Math.max(...v.map(Math.abs)):null;
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
function pose(matrix){
 const e=matrix?.elements;
 if(!e||e.length!==16)return null;
 const axes=[0,4,8].map(i=>[e[i],e[i+1],e[i+2]]).map(v=>v.map(n=>n/len(v)));
 const [x,y,z]=axes;
 if(!axes.every(valid3)||Math.max(Math.abs(dot(x,y)),Math.abs(dot(x,z)),Math.abs(dot(y,z)))>1e-6)return null;
 const hand=Math.sign(dot(z,[x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0]]));
 return {axes,hand};
}
function angle(a,b){
 if(!a||!b||a.hand!==b.hand)return null;
 const trace=a.axes.reduce((s,x,i)=>s+dot(x,b.axes[i]),0);
 return Math.acos(Math.min(1,Math.max(-1,(trace-1)/2)))*180/Math.PI;
}

export function describePart(p,mesh={},complete=true){
 const name=String(p.name||'未命名'),path=Array.isArray(p.path)?p.path.map(String):[];
 const label=partName(p.type||name);
 const nameKey=generic(label)?'':label;
 const raw=partName(p.raw),code=drawing(nameKey)||drawing(raw);
 const rawKey=generic(raw)?'':raw;
 const pathKey=path.length?JSON.stringify(path.map(normal)):'';
 // Generated assembly names and per-import enumeration do not identify a station.
 const segments=path.map(partName).filter(s=>!generic(s));
 const anchorPath=segments.length?JSON.stringify(segments):'';
 const dims=triple(p.size),center=triple(p.center);
 const size=positive3(dims)?dims:null,place=valid3(center)?center:null;
 const display=p.cad?.origin==='display';
 const cad=display?{}:(p.cad||{}),issues=[];
 const volumeCAD=good(cad.volume)?cad.volume:null,volumeMesh=!display&&good(mesh.volume)?mesh.volume:null;
 const creo=cad.origin==='creo',supplement=cad.origin==='step-supplement',recorded=good(cad.recorded)?cad.recorded:null;
 const check=compareVolumes(volumeMesh,volumeCAD,recorded);
 const material=typeof cad.material==='string'?cad.material.trim():'';
 const kind=cad.kind==='surface'?'surface':cad.kind==='solid'?'solid':'';
 if(!size||!place)issues.push('缺原位包络或中心');
 if(kind==='surface')issues.push('原图为曲面');
 if(cad.missing>0)issues.push('导入缺面 '+cad.missing);
 if(cad.original!=null&&cad.original!==cad.faces)issues.push('导入前后面数不一致');
 if(display)issues.push('合成展示件，仅对照外形与位置');
 else if(mesh.problem)issues.push(mesh.problem);
 else if(!volumeMesh)issues.push('网格体积不可用');
 if(mesh.degenerate)issues.push('网格有退化面 '+mesh.degenerate);
 if(cad.error!=null&&(!Number.isFinite(cad.error)||cad.error<0||cad.error>.01))issues.push('实体积分误差需复核');
 if(cad.pending)issues.push('等待实体积分');
 else if(kind==='solid'&&!creo&&(!complete||!volumeCAD))issues.push('未取得完整实体积分');
 if(check.conflict){
  const failed=check.pairs.filter(p=>Math.abs(p.delta)>.02+1e-12);
  issues.push(failed.map(v=>v.label).join('、')+' 体积偏差超过 2%');
 }
 const envelope=size?size[0]*size[1]*size[2]:null;
 if(volumeCAD&&envelope!=null&&volumeCAD>envelope*1.02+.01)issues.push('实体体积超过包络');
 if(volumeMesh&&envelope!=null&&volumeMesh>envelope*1.02+.01)issues.push('网格体积超过包络');
 const blocked=issues.length>0;
 let source='',volume=null;
 if(!blocked){
   if(kind==='solid'&&volumeCAD&&complete){source='CAD';volume=volumeCAD}
   else{source='mesh';volume=volumeMesh}
 }
 return {id:p.id,name,path,pathKey,anchorPath,nameKey,rawKey,code,kind,material,center:place,dims:size,
  side:handOf(name+' '+rawKey),branchSide:handOf(path.join(' ')),
  pose:pose(p.matrix),triangles:Number.isFinite(p.tris)?p.tris:null,envelope,
  mesh:volumeMesh,cad:volumeCAD,recorded,check,creo,supplement,source,volume,error:good(cad.error)?cad.error:0,
  area:good(mesh.area)?mesh.area:null,radius:good(mesh.radius)?mesh.radius:null,
  offset:valid3(mesh.offset)?mesh.offset:null,issues};
}
export function describeModel(model,metrics,complete=true){
 return {name:String(model.config?.name||'未命名图纸'),format:model.config?.format||'',scale:model.config?.scale,
  engine:model.engine||'legacy',binding:model.binding||null,
  hash:model.hash||'',detail:!!model.config?.detail,skipped:Number(model.skipped||0),range:loadedScope(model),
  parts:model.parts.map((p,i)=>describePart(p,metrics[i],complete))};
}
// The exact same STEP file may be enumerated differently by different
// importers. Never transfer manual row IDs by file name/hash alone.
function sameImport(a,b){
 return !!a?.hash&&a.hash===b?.hash&&a.format===b.format&&a.scale===b.scale&&a.detail===b.detail&&
  (a.engine||'legacy')===(b.engine||'legacy')&&(a.binding||null)===(b.binding||null)&&
  (a.range||'')===(b.range||'')&&(a.skipped||0)===(b.skipped||0);
}
export function canKeepLinks(a,b){
 return sameImport(a,b)&&a.parts.length===b.parts.length&&a.parts.every((p,i)=>{
  const q=b.parts[i];
  return p.id===q.id&&p.name===q.name&&p.rawKey===q.rawKey&&p.pathKey===q.pathKey&&
   !!p.center&&!!q.center&&dist(p.center,q.center)<1e-5&&!!p.dims&&!!q.dims&&dist(p.dims,q.dims)<1e-5;
 });
}
function similar(a,b){
 if(!a||!b)return false;
 return good(a.volume)&&good(b.volume)&&good(a.area)&&good(b.area)&&
   Math.abs(ratio(a.volume,b.volume))<=1&&Math.abs(ratio(a.area,b.area))<=1&&
   (!a.radius||!b.radius||Math.abs(ratio(a.radius,b.radius))<=1);
}
const sectionKey=(name,path)=>name&&path?JSON.stringify([name,path]):'';
const locationKey=p=>p.nameKey&&p.center?JSON.stringify([p.nameKey,...p.center.map(n=>Math.round(n*100))]):'';
const shapeKey=p=>p.volume&&p.area?p.volume.toPrecision(2)+'|'+p.area.toPrecision(2):'';
const indexBy=(list,fn)=>{
 const index=new Map();
 for(const p of list){
  const key=fn(p);if(!key)continue;
  const arr=index.get(key);
  if(arr)arr.push(p);else index.set(key,[p]);
 }
 return index;
};
export function manualState(){
 return {links:new Map(),blockedOld:new Set(),blockedNew:new Set(),soloOld:new Set(),soloNew:new Set()};
}
export function cloneManual(m){
 return {links:new Map(m.links),blockedOld:new Set(m.blockedOld),blockedNew:new Set(m.blockedNew),
  soloOld:new Set(m.soloOld),soloNew:new Set(m.soloNew)};
}
export function setManual(m,action,oldId,newId){
 const hasO=Number.isSafeInteger(oldId),hasN=Number.isSafeInteger(newId);
 if(hasO)m.links.delete(oldId);
 if(hasN)for(const [id,other] of m.links)if(other===newId)m.links.delete(id);
 if(hasO){m.soloOld.delete(oldId);m.blockedOld.add(oldId)}
 if(hasN){m.soloNew.delete(newId);m.blockedNew.add(newId)}
 if(action==='link'&&hasO&&hasN)m.links.set(oldId,newId);
 if(action==='solo'){
  if(hasO)m.soloOld.add(oldId);
  if(hasN)m.soloNew.add(newId);
 }
}
const median=arr=>arr.sort((a,b)=>a-b)[Math.floor(arr.length/2)];
function translation(rows,tol){
 const anchors=rows.filter(r=>r.o&&r.n&&r.o.center&&r.n.center&&similar(r.o,r.n));
 if(anchors.length<3)return null;
 const deltas=anchors.map(r=>difference(r.n.center,r.o.center));
 const move=[0,1,2].map(j=>median(deltas.map(v=>v[j])));
 const supported=deltas.filter(v=>dist(v,move)<=tol).length;
 return len(move)>tol&&supported>=Math.max(3,anchors.length*.8)?{move,supported,total:anchors.length}:null;
}

// Only reciprocal unique keys can create a pair. A repeated name with a
// different placement is not resolved by order, nearest distance or volume.
export function matchParts(old,current,manual=manualState()){
 const oById=new Map(old.parts.map(p=>[p.id,p])),nById=new Map(current.parts.map(p=>[p.id,p]));
 const claimedO=new Set(),claimedN=new Set(),rows=[];
 function link(o,n,basis,confidence,manualPair=false){
  if(!o||!n||claimedO.has(o.id)||claimedN.has(n.id))return;
  claimedO.add(o.id);claimedN.add(n.id);
  rows.push({o,n,basis,confidence,manual:manualPair});
 }
 for(const [i,j] of manual.links)link(oById.get(i),nById.get(j),'人工确认对应','人工',true);
 const openOld=p=>!claimedO.has(p.id)&&!manual.blockedOld.has(p.id)&&!manual.soloOld.has(p.id);
 const openNew=p=>!claimedN.has(p.id)&&!manual.blockedNew.has(p.id)&&!manual.soloNew.has(p.id);
 function unique(key,why,guard=()=>true,strong=false){
  // Count all instances, including manual pairs. Removing one ambiguous
  // instance must not silently approve its remaining sibling.
  const a=indexBy(old.parts,key),b=indexBy(current.parts,key);
  for(const [k,items] of a){
   if(items.length!==1||b.get(k)?.length!==1)continue;
   const o=items[0],n=b.get(k)[0];
   if(openOld(o)&&openNew(n)&&!mismatch(o,n)&&guard(o,n))link(o,n,why,strong||similar(o,n)?'较强':'一般');
  }
 }
 const sameBytes=!!old.hash&&old.hash===current.hash&&old.format===current.format&&old.scale===current.scale;
 if(sameImport(old,current)&&old.parts.length===current.parts.length){
  for(const o of old.parts){
   const n=nById.get(o.id);
   if(n&&openOld(o)&&openNew(n)&&((o.name===n.name&&o.pathKey===n.pathKey)||(o.rawKey&&o.rawKey===n.rawKey))&&o.center&&n.center&&
     dist(o.center,n.center)<1e-5&&o.dims&&n.dims&&dist(o.dims,n.dims)<1e-5)
     link(o,n,'同一文件指纹、实例及原位','较强');
  }
 }
 unique(p=>sectionKey(p.nameKey,p.anchorPath),'路径与名称组合两侧唯一',()=>true,true);
 unique(p=>p.nameKey,'标准化名称两侧唯一');
 unique(p=>sectionKey(p.code,p.anchorPath),'同路径、图号前缀唯一',(o,n)=>similar(o,n)||o.nameKey===n.nameKey);
 unique(p=>p.code,'图号前缀唯一且量测接近',similar);
 unique(p=>p.rawKey,'原始名称唯一且量测接近',(o,n)=>
  !(o.code&&n.code&&o.code!==n.code)&&similar(o,n));
 unique(locationKey,'同名重件按唯一原位及几何对应',similar);
 const freeOld=old.parts.filter(p=>!claimedO.has(p.id)&&!manual.soloOld.has(p.id));
 const freeNew=current.parts.filter(p=>!claimedN.has(p.id)&&!manual.soloNew.has(p.id));
 const limited=!!(old.range||current.range||old.skipped||current.skipped);
 function unresolved(list,others,oldSide){
  const otherLabels=new Set(others.map(p=>p.nameKey).filter(Boolean));
  const otherCodes=new Set(others.map(p=>p.code).filter(Boolean));
  const otherShapes=new Set(others.map(shapeKey).filter(Boolean));
  const solo=oldSide?manual.soloOld:manual.soloNew,blocked=oldSide?manual.blockedOld:manual.blockedNew;
  for(const p of list){
   if((oldSide?claimedO:claimedN).has(p.id))continue;
   const explicit=solo.has(p.id);
   const likely=others.length&&(otherLabels.has(p.nameKey)||otherCodes.has(p.code)||otherShapes.has(shapeKey(p))||
    (old.parts.length===1&&current.parts.length===1)||!p.nameKey||blocked.has(p.id));
   rows.push({o:oldSide?p:null,n:oldSide?null:p,basis:explicit?'人工确认单边记录':limited?'载入范围受限，请先核齐两版':likely?'有重名、相近量测或标识不足':'未找到可靠对应',
    confidence:explicit?'人工':'待核',manual:explicit,limited,unresolved:!!((limited||likely)&&!explicit)});
  }
 }
 unresolved(old.parts,freeNew,true);unresolved(current.parts,freeOld,false);
 return {rows,freeOld,freeNew,oById,nById,sameBytes};
}
export function candidates(p,others,query='',max=12){
 const filter=normal(query),found=[];
 for(const t of others){
  if(filter&&!normal(t.name+' '+t.path.join(' ')+' #'+t.id+' '+t.material).includes(filter))continue;
  const reasons=[];
  let score=0;
  if(p.nameKey&&p.nameKey===t.nameKey){score+=32;reasons.push('同名')}
  else if(p.code&&p.code===t.code){score+=20;reasons.push('图号前缀')}
  if(p.pathKey&&p.pathKey===t.pathKey){score+=12;reasons.push('同路径')}
  if(similar(p,t)){score+=16;reasons.push('量测接近')}
  if(p.material&&normal(p.material)===normal(t.material))score+=2;
  const d=dist(p.center,t.center);
  if(d!==null&&d<.05){score+=6;reasons.push('中心接近')}
  const conflict=mismatch(p,t);
  if(conflict){reasons.unshift(conflict+'，需人工核实');score-=50}
  found.push({part:t,reasons,score,distance:d});
 }
 found.sort((a,b)=>b.score-a.score||(a.distance??Infinity)-(b.distance??Infinity)||a.part.id-b.part.id);
 return {count:found.length,list:found.slice(0,max)};
}

export function pairDetails(o,n,settings=defaults,offset=null){
 const tol=settings.distance,pct=settings.meshPercent;
 const shift=difference(n.center,o.center),delta=offset?difference(shift,offset):shift;
 const centerDelta=delta?len(delta):null;
 const turn=angle(o.pose,n.pose);
 const reflected=!!(o.pose&&n.pose&&o.pose.hand!==n.pose.hand);
 const orientation=turn>.1||reflected;
 const boxDiff=difference(n.dims,o.dims),outer=maxDelta(boxDiff),outerChanged=outer>tol;
 const move=centerDelta>tol;
 const areaRatio=ratio(o.area,n.area),radRatio=ratio(o.radius,n.radius);
 const surfaceShift=dist(o.offset,n.offset);
 const bothCad=o.source==='CAD'&&n.source==='CAD';
 // Mixed formats compare like-for-like mesh estimates, never a CAD integral
 // on one side against an approximation on the other.
 const canCompare=!!(o.volume&&n.volume);
 const left=canCompare?(bothCad?o.cad:o.mesh):null,right=canCompare?(bothCad?n.cad:n.mesh):null;
 const volRatio=ratio(left,right),volDelta=canCompare?right-left:null;
 const cadThreshold=bothCad?Math.max(.01,left*.0001,left*o.error+right*n.error):null;
 const solidChanged=bothCad&&Math.abs(volDelta)>cadThreshold;
 const meshChanged=canCompare&&!bothCad&&Math.abs(volRatio)>pct&&Math.abs(volDelta)>.01;
 const morphology=Math.abs(areaRatio)>pct||Math.abs(radRatio)>pct;
 const surfaceCue=!orientation&&surfaceShift>tol;
 const shape=solidChanged||meshChanged||morphology||surfaceCue||(outerChanged&&!orientation);
 const material=!!o.material&&!!n.material&&normal(o.material)!==normal(n.material);
 const kindChange=!!o.kind&&!!n.kind&&o.kind!==n.kind;
 const conflict=mismatch(o,n);
 const metadata=!!conflict||o.nameKey!==n.nameKey||o.pathKey!==n.pathKey;
 const missing=!!(o.issues.length||n.issues.length||!canCompare||!!o.material!==!!n.material||kindChange);
 const tags=[];
 if(material)tags.push('材料标注');
 if(kindChange)tags.push('实体类型');
 if(solidChanged)tags.push('实体量差');
 if(meshChanged)tags.push('网格量待核');
 if(outerChanged)tags.push(orientation?'姿态与包络':'包络差');
 if(morphology||surfaceCue)tags.push('轮廓待核');
 if(move)tags.push('中心偏移');
 if(orientation&&!outerChanged)tags.push(reflected?'镜像姿态':'姿态差');
 if(metadata)tags.push(conflict||'名称 / 路径');
 if(missing)tags.push('证据不足');
 const stable=!tags.length;
 if(stable)tags.push('未见显著差异');
 return {o,n,shift,delta,centerDelta,turn,reflected,orientation,boxDiff,outer,outerChanged,move,areaRatio,radRatio,surfaceShift,
  bothCad,canCompare,left,right,volRatio,volDelta,cadThreshold,solidChanged,meshChanged,morphology,surfaceCue,
  shape,material,kindChange,metadata,missing,stable,tags};
}

export function describeRows(matches,settings=defaults,subtract=false){
 const common=translation(matches.rows,settings.distance),offset=subtract?common?.move:null;
 const rows=matches.rows.map(r=>{
  if(r.o&&r.n){
   const d=pairDetails(r.o,r.n,settings,offset);
   return {...r,...d,id:'n'+r.n.id,group:d.material||d.shape||d.kindChange?'change':d.move||d.orientation||d.metadata?'place':d.missing?'lack':'quiet'};
  }
  const group=r.unresolved?'uncertain':r.n?'new':'old';
  const tags=[r.unresolved?'对应待核':r.n?(r.manual?'确认新增':'仅当前 · 疑新增'):(r.manual?'确认移除':'仅参考 · 疑移除')];
  if(r.limited)tags.push(r.manual?'载入范围受限':'可能未载入');
  return {...r,id:r.n?'n'+r.n.id:'o'+r.o.id,group,tags,
    missing:!!(r.o||r.n).issues.length};
 });
 const order={uncertain:0,change:1,new:2,old:3,place:4,lack:5,quiet:6};
 rows.sort((a,b)=>order[a.group]-order[b.group]||(a.n||a.o).id-(b.n||b.o).id);
 return {rows,common,subtract:!!offset};
}
export function ask(r){
 const out=[];
 if(!r.o||!r.n){
  if(r.limited&&r.unresolved)out.push('请核对两版完整装配、选读范围和缺件记录。按图号、位号查证此件是否载入，再对照变更单。');
  else if(r.unresolved)out.push('请按图号、装配位号和版本对应表确认是不是同一件。先核对一件拆多件、合并件与重命名。');
  else if(r.n)out.push('请核对是新增采购件、规格替代还是拆分。补齐单机数量、阶梯价、首件交期及新增工装费用。');
  else out.push('请确认是否取消供货或并入其他件，核对在途、余料、未摊模费和切换日期。');
 }else{
  if(r.material)out.push('材料标注变化。请核对完整牌号、状态、替代审批及材质证明，把材料差价与加工费变化分别列明。');
  if(r.solidChanged||r.meshChanged)out.push((r.volDelta>0?'净体积读数增加。':'净体积读数减少。')+'请对照受控实体量、毛坯规格、实际投料和回收抵扣，说明哪些变化会传导到单价。');
  if(r.outerChanged||r.morphology||r.surfaceCue)out.push('请指出具体变化面和尺寸。核对排料、模具镶件、夹具、刀具可达性及表面处理范围是否随之调整。');
  if(r.move||r.orientation||r.metadata)out.push('请先复核装配坐标和基准版本，再核对配合间隙、定位孔、装夹与检具是否需要变更。');
  if(!r.o.material||!r.n.material)out.push('原图材料信息不全。请用材料规范或受控图纸确认牌号和表面要求。');
  if(r.stable)out.push('本轮只比较整体属性。请核对公差、螺纹、孔位、表面等级及关键检验要求是否另有修改。');
 }
 if(r.missing)out.push('当前证据不足。请提供完整实体、修订说明及关键部位截面，单独确认未能比较的项目。');
 return out;
}
