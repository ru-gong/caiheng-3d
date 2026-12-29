// Screen for likely repeated components in their *assembled* positions.
// Identity and counts are hints only. Never drop/merge a row automatically.
import {qualify} from './volume-control.js';
const snap=n=>Math.round(n*1e4);
export function samePlace(parts){
 const groups=new Map(),res=new Map(),geometryIds=new WeakMap();
 let seq=0;
 for(const p of parts){
   const geom=p.mesh?.geometry, mat=p.matrix?.elements;
   const lo=p.box?.min,hi=p.box?.max;
   if(!geom||!mat||!lo||!hi||p.tris==null)continue;
   if(!geometryIds.has(geom))geometryIds.set(geom,++seq);
   // Two common representations: shared prototype with the same transformation,
   // and flattened geometry in separate buffers. Name alone is unreliable:
   // CAD exports often rename a second copy of the same physical part.
   const name=(p.type||p.raw||p.name||'').toLowerCase().trim();
   const anonymous=/^(?:solid|shell|compound|实体|曲面|零件|mesh|part)(?:[\s#_-]*\d*)$/i.test(name);
   const located=geom.attributes?.position?.count>0&&mat.length===16&&p.tris>0;
   const key=(located?'bounds':anonymous||!name?'g'+geometryIds.get(geom):'n'+name)+'|'+p.tris+'|'+[lo.x,lo.y,lo.z,hi.x,hi.y,hi.z].map(snap).join(',');
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push(p);
 }
 for(const list of groups.values())if(list.length>1)for(const p of list)res.set(p,list);
 return res;
}
export const qualityLabels={
 all:'全部',pass:'可估重',fail:'体积待核',surface:'曲面',overlap:'疑似重叠',pending:'核对中'
};
export function partCheck(p,geo,group){
 const c=p.cad,kind=c?.kind,updated=qualify(geo,c,1000);
 const surface=kind==='surface';
 const pending=!surface&&(!geo||!!c?.pending&&!geo.problem);
 const status=surface?'surface':pending?'pending':updated.problem?'fail':'pass';
 const why=[];
 if(surface)why.push('请补闭合实体或单重');
 else if(!geo)why.push('待核对网格');
 else if(updated.problem)why.push(updated.problem);
 else why.push(updated.basis);
 if(surface&&c?.missing)why.push('缺面 '+c.missing);
 if(geo?.degenerate)why.push('退化面 '+geo.degenerate);
 if(group)why.push('疑似同位 '+group.length+' 项'+(group[0].name!==p.name||group.at(-1).name!==p.name?'，含异名件':''));
 const e=updated.evidence;
 if(e.fillName)why.push('补面 '+e.fillName+' · 抽样差 '+Number(e.fillGap.toFixed(5))+' mm');
 return {p,group,status,why:why.join(' · '),basis:updated.basis,mesh:e.mesh,integral:e.integral,recorded:e.recorded,delta:e.worst,
   volume:status==='pass'?updated.volume:null,material:e.material};
}
export function qualitySummary(rows){
 const counts={all:rows.length,pass:0,fail:0,surface:0,overlap:0,pending:0};
 for(const r of rows){counts[r.status]++;if(r.group)counts.overlap++}
 return counts;
}
function csv(v){
 if(v==null)return '';
 if(typeof v==='number')return Number.isFinite(v)?Number(v.toPrecision(12)).toString():'';
 let s=String(v).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ufeff]/g,' ').trim();
 if(/^[=+@\-＝＋＠－]/.test(s))s="'"+s;
 return '"'+s.replace(/"/g,'""')+'"';
}
export function qualityCsv(rows,source,scope){
 const h=['图纸','范围','实例 ID（从 0 起）','名称','路径','状态','依据或待确认事项','网格 mm³','积分 mm³','原图校验 mm³','最大相对偏差 %','建议试算体积 cm³','原图材料标记（未套用）','疑似同位组首 ID','同位项数（含自身）'];
 return '\ufeff'+[h,...rows.map(r=>[source,scope,r.p.id,r.p.name,r.p.path?.join(' / '),
   qualityLabels[r.status],r.why,r.mesh,r.integral,r.recorded,r.delta==null?null:r.delta*100,r.volume,r.material,r.group?.[0]?.id,r.group?.length])]
   .map(cols=>cols.map(csv).join(',')).join('\r\n')+'\r\n';
}
