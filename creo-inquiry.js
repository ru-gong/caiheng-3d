// A local-only pre-inquiry checklist. Neither commercial material defaults
// nor mesh quantities are inferred here. It never adds data to a transfer.
import {block,binary,readMaterial} from './creo-native.js';
import {issueText,faceRejection} from './creo.js';
import {outlineMode,outlineFor} from './creo-outline.js';
import {assessCreoTransfer} from './creo-transfer.js';
import {internalCsvLine as line} from './creo-coverage.js';

const columns=[
 '核对分组','原件或待核引用（仅内部）','保存序号','首个节点序号',
 '单件保存外形 · 局部 X mm','局部 Y mm','局部 Z mm',
 '原件材料字段（待确认）','询价前请核实','未转主视图原因','材料依据',
 '成对圆轮廓（非孔数）','外形核对依据','相符轴边线单侧最大差 mm','标准网格单侧最大差 mm',
 '范围内引用处数（非用量）','原件可转处数','同位已剔除处数','其余未转处数',
 '引用与版本风险','使用限制','本次范围'
];
const fieldKey='PTC_MATERIAL_NAME\0',assignedKey='PTC_ASSIGNED_MATERIAL\0';
function single(s,key){
 const i=s.indexOf(key);
 return i>=0 && s.indexOf(key,i+1)<0;
}
// Report a saved model-level name only for the recognized direct field and
// a unique master assignment. Never substitute a library name or density.
async function materialFor(row,signal){
 const {file,record}=row;
 const info=record.info,ref=info.index?.get('LargeText');
 if(!ref?.check || !(ref.decoded>0 && ref.decoded<=1048576))return {note:'无可核对的材料记录'};
 try{
   const raw=await block(file,info.index,'LargeText');
   signal?.throwIfAborted();
   if(!raw)return {note:'材料记录校验未通过'};
   const s=binary(raw);
   if(!single(s,fieldKey) || !single(s,assignedKey))return {note:'材料记录不唯一或缺失'};
   const field=/\xf6\0\0\xe3PTC_MATERIAL_NAME\0\x53\x88\0\xe33[^\0]{1,110}\0/.exec(s);
   if(!field ||
       !/\xfb\xe3\xf7\x17PTC_ASSIGNED_MATERIAL\0j\xc8\x88\0\xe33(?:\xf7\x1c)?PTC_MASTER_MATERIAL\0/.test(s))
     return {note:'未确认模型材料字段与指派范围'};
   const value=readMaterial(raw.subarray(field.index,field.index+field[0].length));
   if(!value || /^(?:PTC_|N\/A$|UNKNOWN$|0$|无$|未设置$|未指定$)/i.test(value))
     return {note:'材料字段为空或默认值'};
   return {value,note:'当前原件 PTC_MATERIAL_NAME，仅为保存字段，需确认实际牌号和状态'};
 }catch{signal?.throwIfAborted();return {note:'材料记录不可读，请复核原件'}}
}

const unavailable=new Set(['missing','ambiguous','duplicate','family','cycle','placement','invalid']);
function resolved(node,record){
 return node.group?.type==='prt' && node.group.file && !node.group.duplicate && node.matrix &&
    !node.ref?.family && (!node.match || node.match.status==='matched') &&
    !node.issues.some(i=>unavailable.has(i)) && record?.info?.verified;
}
function gather(graph,preview,decisions){
 const grouped=new Map();
 for(const node of graph.nodes){
   const decision=decisions.get(node);
   if(!decision)continue;
   const record=preview.records.get(node.group);
   // Unresolved references have no trustworthy group identity. Keep them
   // separate even when two requested names happen to be identical.
   const group=resolved(node,record)?node.group:null,key=group||node;
   let row=grouped.get(key);
   if(!row){
     row={node,group,file:group?.file,record:group?record:null,
       count:0,included:0,duplicates:0,reasons:new Map(),warnings:new Set()};
     grouped.set(key,row);
   }
   row.count++;
   if(decision.included)row.included++;
   else if(decision.kept)row.duplicates++;
   else{
     const rejection=faceRejection[record?.data?.rejected];
     const reason=group && decision.reason==='仅边线或曲面未通过核对' && rejection?rejection:decision.reason||'需复核';
     row.reasons.set(reason,(row.reasons.get(reason)||0)+1);
   }
   for(const issue of node.issues)if(issueText[issue])row.warnings.add(issueText[issue]);
   if(node.samePlace || decision.kept)row.warnings.add('同位引用不能重复计价');
   if(node.match?.otherFolder)row.warnings.add('跨目录引用');
   if(node.match?.linked)row.warnings.add('手动关联目录');
   if(node.unitPath)row.warnings.add('需核对上级平移单位');
   if(group?.choice>=0)row.warnings.add('手动选择保存记录');
 }
 const rows=[...grouped.values()],byName=new Map();
 for(const row of rows)if(row.file){
   const key=row.file.name.normalize('NFC').toLowerCase(),old=byName.get(key);
   if(old){
     for(const r of [row,old])r.warnings.add('同名原件已分列，请按节点核对目录');
   }else byName.set(key,row);
 }
 return rows;
}
function dimensionsOf(row){
 const {record}=row;
 if(!record?.data || record.data.skipped || record.data.solid?.coarse && !row.included ||
   record.issues?.some(i=>['unitChange','unconfirmed','validation','section','envelope'].includes(i)))return null;
 const u=record.info.units;
 if(u?.source!=='active' || u.conflictingLength || u.conflictingMass || !(u.mm>0))return null;
 const o=outlineFor(record);
 if(!o || !Object.hasOwn(outlineMode,o.mode) || !Number.isInteger(o.axes) || o.axes<1 ||
   !Number.isFinite(o.gap) || o.gap<0 || o.gap>.02 ||
   o.meshGap!=null && !(o.meshGap>=0 && o.meshGap<=.02) ||
   !Array.isArray(o.dimensions) || o.dimensions.length!==3 ||
   o.dimensions.filter(v=>v!=null).length!==o.axes ||
   !o.dimensions.every(v=>v==null || Number.isFinite(v) && v>0))return null;
 return o;
}
const fixed=v=>v==null?'':Number(v.toPrecision(9));
function metric(v){
 return v>0 && v<.0005?'小于 0.001':v.toFixed(3);
}
async function reviewCircles(row,signal){
 if(row.included || row.outline?.axes!==3 || row.record.data.solid)return '';
 let seen=0;
 for(const k of row.record.data.kinds||[])if(k===1 && ++seen>=2)break;
 if(seen<2)return '可解析圆弧不足，未核对';
 try{
   const {inspectCircles}=await import('./creo-circles.js');
   signal?.throwIfAborted();
   const s=await inspectCircles(row.group,row.record.info,{signal});
   if(!s.paired)return '未核对到成对轮廓，不能据此判断实际结构';
   row.pairs=s.paired;
   const details=s.groups.slice(0,4).map(g=>g.axis+' 向 '+g.count+' 对，直径约 '+metric(g.diameter)+
     ' mm，平面间距约 '+metric(g.distance)+' mm'+(g.pitch==null?'':'，最近中心距约 '+metric(g.pitch)+' mm'));
   return '共 '+s.paired+' 对。'+details.join('。')+(s.groups.length>4?'。仅列前 4 组':'')+
     (s.matched?'。其中 '+s.matched+' 对另有相符的局部圆柱面记录':'');
 }catch{signal?.throwIfAborted();return '圆弧未完成核对，详见原件'}
}
function questions(row){
 const list=[];
 if(row.container)return '装配层级不作单件计价，请核对所选下级和未读引用';
 if(!row.group)return row.assembly?'补齐或展开装配，核对下级清单及版本':'先补齐或确认原件、保存版本与放置关系';
 if(row.included&&row.record?.data?.solid?.revolved)list.push('回转重建估算，无原件历史物性，需复核受控体积与面积');
 if(!row.included)list.push('补同版受控实体，复核未读几何');
 if(row.outline?.axes!==3)list.push('补齐局部尺寸与基准');
 else list.push('复核曲面极值、方向及加工余量');
 if(row.pairs)list.push('核实凸台、盲底、圆角连接或贯通结构，不按轮廓数算孔');
 list.push(row.material?.value?'核对材料字段与牌号、状态':'补材料牌号及状态');
 if(row.duplicates || row.node.samePlace)list.push('复核同位与实际数量');
 return list.join('。');
}
function describe(row,range){
 const {node,group,file,outline:o,material}=row;
 const explanation=o?o.axes+' 轴相符。'+outlineMode[o.mode]+'。'+
   (o.meshGap==null?'仅核边线，未复核标准网格':'另经标准网格复核'):'无可确认的保存外形';
 const reasons=[...row.reasons].map(([s,n])=>s+' '+n+' 处');
 if(row.duplicates)reasons.push('同位跳过 '+row.duplicates+' 处');
 const classification=row.container?'装配层级':row.assembly?'装配待展开':!group?'原件待核':
   row.included?'可转主视图'+(row.count>row.included+row.duplicates?' · 部分位置待核':''):
   o?.axes===3?'未转 · 三轴参考':o?'未转 · 部分轴参考':'未转 · 缺外形';
 const warning=(group?'单件局部坐标。空白轴未确认。记录外形未证实包住成品，不能下料或估重。':
     row.container?'上级装配不另计。':row.assembly?'仅计装配引用，下级数量未知。':'未确认原件，不套用同名文件。')+
     '同位不重复计价。仅供内部核对，不能直接报价。';
 const name=String(file?.name||node.name||'').split(/[\\/]/).at(-1)||'待核成员';
 return [classification,name,group?(group.version?'序号 '+group.version:'无序号'):'未确认',
    node.id+1,...(o?.dimensions||[null,null,null]).map(fixed),material?.value||'',
    questions(row),reasons.join('。'),material?.note||'',row.circles||'',explanation,fixed(o?.gap),fixed(o?.meshGap),
    row.count,row.included,row.duplicates,row.count-row.included-row.duplicates,[...row.warnings].join('。'),warning,range];
}


function scopeNote(scope,graph,selection,hidden){
 return (selection?.size?'仅勾选的可定位成员，无图引用请另查待核项。':
    hidden?.size?'未隐藏的原件及未解析末级引用。':'当前原件树及未解析末级引用。')+
    '共 '+scope.selected+' 处，原件可转 '+scope.included+' 处，未转 '+scope.omitted+
    ' 处（含同位剔除 '+scope.duplicateSkipped+' 处）。不含 STEP 补面。'+
    (graph.truncated?'层级截断。':'')+
    (graph.issues.some(x=>x.reason==='incomplete')?'部分成员表不完整。':'')+
    '保存序号不代表发布版本。引用次数不能当作装机数量。';
}
function rank(row){
 return !row.group?3:row.included?4:row.outline?.axes===3?0:row.outline?1:2;
}
export async function creoInquiry(catalog,graph,preview,options={}){
 const {signal,progress}=options;
 signal?.throwIfAborted();
 const selection=new Set(options.selection),hidden=new Set(options.hidden);
 if([...selection].some(id=>hidden.has(id)))throw Error('部分选件已隐藏，请重新勾选需要核对的原件。');
 const files=new Map();
 for(const n of graph.nodes)if(n.group?.type==='prt' && !files.has(n.group))files.set(n.group,n.group.file);
 const {scope,decisions}=await assessCreoTransfer(catalog,graph,preview,{selection,hidden,signal,progress});
 signal?.throwIfAborted();
 if(!scope.selected)throw Error('当前范围没有可核对的原件或引用。请先恢复显示或勾选原件。');
 const rows=gather(graph,preview,decisions);
 const stats={parts:0,unresolved:0,assemblies:0,threeAxes:0,partial:0,missing:0,
   wireFull:0,material:0,withPairs:0,possible:0};
 let selected=0,included=0,duplicates=0;
 for(const row of rows){
   selected+=row.count;included+=row.included;duplicates+=row.duplicates;
   if(!row.group){
     stats.unresolved++;
     row.container=row.node.children.length>0;
     row.assembly=row.node.group?.type==='asm' || /\.asm(?:\.\d+)?$/i.test(row.node.name||'');
     if(row.assembly && !row.container)stats.assemblies++;
     continue;
   }
   stats.parts++;
   row.outline=dimensionsOf(row);
   if(row.included)stats.possible++;
   else if(row.outline?.axes===3){
     stats.threeAxes++;
     if(!row.record.data.solid)stats.wireFull++;
   }else if(row.outline)stats.partial++;
   else stats.missing++;
 }
 if(selected!==scope.selected || included!==scope.included || duplicates!==scope.duplicateSkipped)
   throw Error('核对范围已变化，请重新选择。');
 rows.sort((a,b)=>rank(a)-rank(b) || a.node.id-b.node.id);
 const range=scopeNote(scope,graph,selection,hidden);
 const items=options.ledger?[]:null;
 const parts=['\ufeff',line(columns)],batch=[];
 let last=performance.now(),done=0;
 for(const row of rows){
   signal?.throwIfAborted();
   if(row.group){
     if(row.group.file!==files.get(row.group) ||
        catalog.read && row.record.info!==await catalog.read(row.group))throw Error('原件保存记录已变更，请重新打开。');
     row.material=await materialFor(row,signal);
     if(row.material.value)stats.material++;
     row.circles=await reviewCircles(row,signal);
     if(row.pairs)stats.withPairs++;
   }
   const entry=describe(row,done?'':range);
   if(items)items.push(entry);else batch.push(line(entry));
   done++;
   if(done%128===0){parts.push(batch.join(''));batch.length=0}
   if(done===1 || done===rows.length || performance.now()-last>55){
     progress?.('正在核对单件尺寸与材料字段',done,rows.length);
     await new Promise(resolve=>setTimeout(resolve,0));
     last=performance.now();
   }
 }
 signal?.throwIfAborted();
 for(const row of rows)if(row.group && (row.group.duplicate || row.group.file!==row.file))
   throw Error('保存版本已更改，请重新核对。');
 if(items){
   const {ledgerHtml}=await import('./creo-ledger.js');
   signal?.throwIfAborted();
   return {scope,count:done,stats,blob:new Blob([ledgerHtml({rows:items,range,source:options.source||''})],{type:'text/html;charset=utf-8'})};
 }
 parts.push(batch.join(''));
 return {scope,count:done,stats,blob:new Blob(parts,{type:'text/csv;charset=utf-8'})};
}

