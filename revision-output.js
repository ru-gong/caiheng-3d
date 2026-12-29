import {ask,normal} from './revision-core.js';
export const names={all:'全部',uncertain:'待对应',new:'仅当前',old:'仅参考',change:'几何 / 材料待核',place:'位置 / 路径待核',lack:'证据不足',quiet:'未见显著差异'};
export const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:4});
export const num=v=>!Number.isFinite(v)?'—':v&&Math.abs(v)<.0001?Number(v.toPrecision(3)).toString():number.format(v);
export const signed=v=>Number.isFinite(v)?(v>0?'+':'')+num(v):'—';
export const percent=v=>Number.isFinite(v)?signed(v)+'%':'—';
export const vec=(v,sign=false)=>v?v.map(n=>sign?signed(n):num(n)).join(' × '):'—';
export const coord=(v,sign=false)=>v?v.map(n=>sign?signed(n):num(n)).join('，'):'—';
export const source=p=>!p?'—':p.source==='CAD'?(p.supplement?'配套 STEP 积分 + 网格':'实体 + 网格'):p.source==='mesh'?(p.creo?'原件网格估算':'网格估算'):'不可计量';
export const partText=p=>p?p.name+' · #'+p.id:'—';
export const pathText=p=>p?.path.join(' / ')||'—';
export function counts(rows){
 const result=Object.fromEntries(Object.keys(names).map(k=>[k,0]));
 result.all=rows.length;
 for(const row of rows)result[row.group]++;
 return result;
}
export function searchable(row){
 return normal([row.o,row.n].filter(Boolean).map(p=>[p.name,p.path.join(' '),'#'+p.id,p.material,p.code].join(' ')).join(' ')+
  ' '+row.tags.join(' ')+' '+row.basis);
}
export const summaryRow=r=>r.o&&r.n?
 [r.canCompare?(r.bothCad?'实体量':'网格量')+' '+percent(r.volRatio):'体积待核',
  '包络最大差 '+num(r.outer)+' mm','中心偏移 '+num(r.centerDelta)+' mm'].join(' · '):r.tags.join('、');
function material(p){return p?p.material||'未提供':'—'}
function solid(p){return p?.kind==='solid'?'实体':p?.kind==='surface'?'曲面':'未声明'}
export function detailRows(r){
 const {o,n}=r;
 const vol=p=>p?.volume?num(p.volume/1000):'—';
 const box=p=>p?.envelope!=null?num(p.envelope/1000):'—';
 const raw=v=>v!=null?num(v/1000):'—';
 const dims=(coordIndex)=>['XYZ'[coordIndex]+' 外尺寸 mm',num(o?.dims?.[coordIndex]),num(n?.dims?.[coordIndex]),signed(r.boxDiff?.[coordIndex])];
 const sourceText=p=>p?source(p):'—';
 return [
  ['材料标注',material(o),material(n),r.material?'标注不同':'—'],
  ['实体类型',o?solid(o):'—',n?solid(n):'—',r.kindChange?'类型不同':'—'],
  ['体积依据',sourceText(o),sourceText(n),r.canCompare?r.bothCad?'按实体':'按网格':'—'],
  ['对照量 cm³',r.canCompare?raw(r.left):!n?vol(o):'—',r.canCompare?raw(r.right):!o?vol(n):'—',percent(r.volRatio)],
  ['包络 cm³',box(o),box(n),o?.envelope!=null&&n?.envelope!=null?signed((n.envelope-o.envelope)/1000):'—'],
  ...[0,1,2].map(dims),
  ['表面积 mm²',num(o?.area),num(n?.area),percent(r.areaRatio)],
  ['原位中心 mm',coord(o?.center),coord(n?.center),r.shift?coord(r.shift,true):'—']
 ];
}
export function evidenceRows({o,n}){
 return [
  ['实体积分 mm³',num(o?.cad),num(n?.cad)],
  ['网格体积 mm³',num(o?.mesh),num(n?.mesh)],
  ['原图校验值 mm³',num(o?.recorded),num(n?.recorded)],
  ...['网格 / 积分','积分 / 原图','网格 / 原图'].map(label=>
   [label,...[o,n].map(p=>percent(100*p?.check?.pairs.find(v=>v.label===label)?.delta))]),
  ['表面均方根半径 mm',num(o?.radius),num(n?.radius)],
  ['表面中心相对包络 mm',coord(o?.offset),coord(n?.offset)],
  ['网格三角面',num(o?.triangles),num(n?.triangles)],
  ['图号前缀',o?.code||'—',n?.code||'—']
 ];
}
export function compareWarnings(reference,current){
 const lines=[];
 for(const [side,model] of [['参考图',reference],['当前图',current]]){
  if(model.range||model.skipped)lines.push(side+' · '+(model.range||'跳过 '+model.skipped+' 个对象')+'。');
 }
 if(lines.length)lines.push('只对照已载入实例。单边件可能未载入，须查两版完整图纸后再确认。');
 const conflicts=[reference,current].map(m=>m.parts.filter(p=>p.check?.conflict).length);
 if(conflicts[0]||conflicts[1])lines.push('体积读数偏差超过 2%（参考 '+conflicts[0]+' 件，当前 '+conflicts[1]+' 件），已暂停相关体积比较。');
 if(reference.format!==current.format)lines.push('文件格式不同，请确认单位、装配拆分和原点一致。');
 if(reference.detail!==current.detail)lines.push('两版网格精度设置不同。请用相同精度复测可疑差异。');
 if(reference.engine&&current.engine&&reference.engine!==current.engine)
  lines.push('两版采用不同导入引擎，请核对拆分和装配层级。本轮不按实例序号直接配对。');
 const extent=parts=>{
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(const p of parts)if(p.center&&p.dims)for(let k=0;k<3;k++){
   lo[k]=Math.min(lo[k],p.center[k]-p.dims[k]/2);
   hi[k]=Math.max(hi[k],p.center[k]+p.dims[k]/2);
  }
  return Math.hypot(...hi.map((v,k)=>v-lo[k]));
 };
 const a=extent(reference.parts),b=extent(current.parts),scale=Math.max(a/b,b/a);
 if([10,25.4,100,1000,1000/25.4].some(n=>Math.abs(scale/n-1)<.015))
  lines.push('已载入几何跨度相差约 '+num(scale)+' 倍，可能有单位差。先核对范围和已知尺寸，再判断改版。');
 return lines;
}
const fileLine=m=>m.name+(m.format==='GLB'&&Number.isFinite(m.scale)?' · GLB × '+m.scale+' mm':'')+' · 已载入 '+m.parts.length+' 实例'+(m.range?' · '+m.range:'');
export function scopeLine(ctx){
 const {settings,subtract,common,filter,search}=ctx;
 return '筛选　'+names[filter]+(search?' · '+search:'')+'　尺寸 / 中心阈值 '+num(settings.distance)+' mm，网格量阈值 '+num(settings.meshPercent)+'%。'+
  '网格、积分、原图校验值任一相对偏差超过 2% 时暂停体积比较。'+
  (common?'共同平移 '+coord(common.move,true)+' mm，中心偏移'+(subtract?'已扣除':'未扣除')+'。':'中心按原装配坐标核对。');
}
function csv(v){
 if(v==null)return '';
 if(typeof v==='number')return Number.isFinite(v)?Number(v.toPrecision(12)).toString():'';
 let s=String(v).replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff]/g,' ').trim();
 if(/^[=+@\-＝＋＠－]/.test(s)||/^0\d+$/.test(s)||/^\d{15,}$/.test(s))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
}
export function revisionCSV(ctx){
 const sideTitles=['实例 ID','名称','原始路径','图号前缀','材质标注','实体类型','体积依据','实体积分 mm³','网格体积 mm³','原图校验值 mm³','最大相对偏差 %','校验提示','表面积 mm²','包络体积 mm³','X mm','Y mm','Z mm','原位中心 X mm','原位中心 Y mm','原位中心 Z mm'];
 const side=p=>!p?sideTitles.map(()=>''):[p.id,p.name,pathText(p),p.code,p.material,solid(p),source(p),p.cad,p.mesh,p.recorded,p.check?.worst!=null?100*p.check.worst:null,p.issues.join('、'),p.area,p.envelope,
   ...(p.dims||[null,null,null]),...(p.center||[null,null,null])];
 const head=['用途','参考图','当前图','核对范围','分类','核对信号','对应依据','身份把握',
  ...sideTitles.map(k=>'参考 '+k),...sideTitles.map(k=>'当前 '+k),
  '对照依据','对照体积差 mm³','体积差 %','表面积差 %','包络最大差 mm','原位中心偏移 X mm','原位中心偏移 Y mm','原位中心偏移 Z mm',
  '按所选口径的中心偏移量 mm','矩阵姿态角差 °','采购追问','范围与核对提醒'];
 const lines=[head.map(csv).join(',')],scope=scopeLine(ctx);
 for(const r of ctx.rows){
  const cells=['内部改版核对 · 待复核',fileLine(ctx.reference),fileLine(ctx.current),scope,names[r.group],r.tags.join('、'),r.basis,r.confidence,
   ...side(r.o),...side(r.n),r.canCompare?(r.bothCad?'实体积分':'闭合网格估算'):'',r.volDelta,r.volRatio,r.areaRatio,r.outer,
   ...(r.shift||[null,null,null]),r.centerDelta,r.turn,ask(r).join(' '),ctx.warnings.join(' ')];
  lines.push(cells.map(csv).join(','));
 }
 return '\ufeff'+lines.join('\r\n')+'\r\n';
}
const paper=`
body{max-width:1300px;margin:26px auto;padding:0 30px;color:#172b3b;font:14px/1.6 system-ui,"Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
h1{font-size:24px;margin:8px 0}header{border-top:4px solid #087c72;padding-top:14px;color:#087c72;font-weight:600}
aside{background:#f0f7f6;padding:10px 14px;border-left:3px solid #087c72;margin:12px 0}p{margin:5px 0}small{display:block;color:#576e7b;margin-top:3px}
div{overflow:auto}table{width:100%;border-collapse:collapse;table-layout:fixed;min-width:920px;font-size:12px}
th{background:#f1f5f7;color:#38525f}td,th{padding:8px;text-align:left;vertical-align:top;border-bottom:1px solid #d9e4e6}
th:last-child{width:25%}th:nth-child(3){width:15%}th:nth-child(4){width:16%}th:nth-child(5){width:13%}
footer{margin-top:15px;color:#5a707c;font-size:12px}
@media print{@page{size:A4 landscape;margin:12mm}body{font-size:10pt;padding:0;margin:0}div{overflow:visible}table{min-width:0;font-size:8.5pt}th,td{padding:4px}thead{display:table-header-group}tr{break-inside:avoid}}
`;
function sideCell(p){
 if(!p)return '—';
 return '<b>'+esc(partText(p))+'</b><small>'+esc(pathText(p))+'</small><small>'+esc(material(p))+' · '+source(p)+'</small>'+
 '<small>'+vec(p.dims)+' mm</small><small>'+esc(p.issues.join('、'))+'</small>'+
 (p.check?.conflict?'<small>网格 / 积分 / 原图 mm³<br>'+[p.mesh,p.cad,p.recorded].map(num).join(' / ')+'</small>':'');
}
export function revisionHTML(ctx){
 const lines=['<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>内部改版核对</title><style>'+paper+'</style></head><body>',
  '<header>采衡 3D　/　内部采购评审　·　'+new Date().toLocaleDateString('zh-CN')+'</header><h1>改版核对　'+ctx.rows.length+' 条</h1>',
  '<p>参考图　'+esc(fileLine(ctx.reference))+'</p><p>当前图　'+esc(fileLine(ctx.current))+'</p>',
  '<p>'+esc(scopeLine(ctx))+'</p><aside>差值为当前减参考。对应依据只说明身份匹配。包络和中心均与放置方向有关，网格变化也可能来自精度或导出方式。请按受控图纸、版本记录及报价凭证复核。'+esc(ctx.warnings.join(' '))+'</aside>',
  '<div><table><thead><tr><th>参考件</th><th>当前件</th><th>身份对应</th><th>核对信号</th><th>体积与位置</th><th>采购追问</th></tr></thead><tbody>'];
 for(const r of ctx.rows){
  const volume=r.canCompare?(r.bothCad?'实体':'网格')+' cm³<br>'+num(r.left/1000)+' → '+num(r.right/1000)+'<br>'+percent(r.volRatio):'体积待核';
  lines.push('<tr><td>'+sideCell(r.o)+'</td><td>'+sideCell(r.n)+'</td><td>'+esc(r.confidence)+'<small>'+esc(r.basis)+'</small></td><td>'+
    esc(r.tags.join('、'))+(r.o&&r.n?'<small>包络最大差 '+num(r.outer)+' mm</small>':'')+'</td><td>'+
    (r.o&&r.n?volume+'<small>中心偏移 '+num(r.centerDelta)+' mm</small>':'—')+'</td><td>'+ask(r).map(esc).join('<br>')+'</td></tr>');
 }
 lines.push('</tbody></table></div><footer>仅比较导入的零件实例。重名、拆并件、材料变化及缺失项需逐条确认。暂未核验全部局部孔位、公差、表面要求或价格影响。请勿作为定价或放行依据。</footer></body></html>');
 return lines.join('');
}
