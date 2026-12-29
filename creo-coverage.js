// Internal, user-requested CSV only. This data never enters a mesh payload,
// review document, saved view or supplier report.
import {issueText,faceRejection as rejected,unitPathNote} from './creo.js';
import {outlineMode,outlineVolume,outlineFor} from './creo-outline.js';
import {assessCreoTransfer} from './creo-transfer.js';

const header=['节点序号','上级节点','实例路径','节点路径','原件文件名','保存序号','装配引用号','是否勾选',
  '当前显示','几何来源','原生面数','预览三角面数','原件显示边数','显示线段数',
  '本次范围','可转主视图','不转原因','同位关联节点','因同位跳过','保留节点',
  '转入精度','转入三角面数','接缝差上限 µm','历史体积偏差 %','待核事项','内部核对说明',
  '实体保存外形 / 零件局部 X mm','零件局部 Y mm','零件局部 Z mm','记录外框参考体积 cm³（不可估重或下料）',
  '相符轴边线单侧最大差 mm','标准网格单侧最大差 mm','原件外形核对范围'];
function csv(value){
  // Neutralize formulas even after whitespace trimming by spreadsheet apps.
  let text=String(value??'').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu,' ');
  if(/^[\s\u200b-\u200f]*[=+\-@＝＋－＠]/u.test(text))text="'"+text;
  return '"'+text.replaceAll('"','""')+'"';
}
const line=row=>row.map(csv).join(',')+'\r\n';
function pathFor(node){
  const path=[],ids=[];
  for(let p=node;p;p=p.parent){
    ids.push(p.id+1);
    path.push((p.name||p.group?.file?.name||'待核成员')+' ['+(p.id+1)+']');
  }
  let text=path.reverse().join(' / ');
  // Preserve the full numeric path even if an unusually long set of file
  // names must be shortened. Node and parent IDs make every path recoverable.
  if(text.length>1100)text=text.slice(0,330)+' … 中段见节点路径 … '+text.slice(-730);
  return [text,ids.reverse().join(' > ')];
}
function modeFor(data,hide,shaded){
  if(!data)return '无可定位图形';
  if(hide)return '已隐藏';
  if(data.triangles && (!data.segments || shaded))return data.segments?'带边着色':'面片';
  return data.segments?'线框':'无可定位图形';
}
function kindFor(node,data){
  if(data?.solid)return '原生闭合网格';
  if(data?.rejected==='sphere-preview')return '球面预览，未独立验证';
  if(data?.rejected==='touching')return '重合面片，仅预览';
  if(data?.triangles)return '显示面片';
  if(data?.segments)return '显示边线';
  return node.children.length?'装配层级':'无可用三维数据';
}
function reasonFor(node,data,entry,selection,hide){
  if(entry?.included)return '';
  if(!entry){
    if(node.children.length)return '装配层级由下级成员分别计入';
    if(hide)return '当前已隐藏';
    if(selection?.size)return '不在本次勾选范围';
    return '不在本次测算范围';
  }
  if(entry.reason==='仅边线或曲面未通过核对' && rejected[data?.rejected])return rejected[data.rejected];
  return entry.reason;
}
export async function creoCoverage(catalog,graph,preview,options={}){
  const {selection,hidden,shaded=true,signal,progress}=options;
  const {scope,decisions}=await assessCreoTransfer(catalog,graph,preview,options);
  const visible=new Map(preview.visible.map(v=>[v.node,v.data]));
  const parts=['\ufeff',line(header)],rows=[];
  const summary='仅供内部核对，非装机数量。'+(scope.selected?'本次范围 '+scope.selected+' 处，拟转 '+scope.included+
    ' 处，跳过 '+scope.omitted+' 处，其中同位跳过 '+scope.duplicateSkipped+' 处。':'本次无选件。')+
    (graph.truncated?'层级已截断。':'')+(graph.issues.some(x=>x.reason==='incomplete')?'部分成员表不完整。':'');
  let count=0;
  for(const node of graph.nodes){
    signal?.throwIfAborted();
    const entry=decisions.get(node),data=visible.get(node),hide=hidden?.has(node.id);
    const group=(!node.match || node.match.status==='matched') && !node.group?.duplicate?node.group:null;
    const solid=entry?.solid||data?.solid;
    const notes=node.issues.map(i=>issueText[i]).filter(Boolean);
    if(node.unitPath)notes.push(unitPathNote[node.unitPath]);
    if(node.match?.otherFolder)notes.push('跨目录引用');
    if(node.match?.linked)notes.push('手动指定关联');
    if(solid?.revolved)notes.push('按原始回转曲线重建，仅作网格估算，未读到可核对的历史物性');
    if(solid?.mixed)notes.push('按可见实体计量，已双向核对 '+solid.mixed.verifiedEdges+' 条边，排除独立参考面或无主记录 '+solid.mixed.references+' 条');
    if(solid?.islandFaces)notes.push('含多个独立材料区域的平面 '+solid.islandFaces+' 个');
    if(solid?.rebalanced)notes.push('保留原边界重排平面三角形 '+solid.rebalanced+' 面');
    if(solid?.aligned)notes.push('多孔平面边界逐段核对 '+solid.aligned+' 面');
    if(solid?.adaptive)notes.push('圆角加密并复核历史体积与面积 '+solid.adaptive+' 面');
    if(data?.rejected && rejected[data.rejected])notes.push(rejected[data.rejected]);
    const outline=data?outlineFor(preview.records.get(group)):null,volume=outlineVolume(outline);
    const recorded=x=>x==null?'':Number(x.toPrecision(10));
    const row=[node.id+1,node.parent?node.parent.id+1:'',...pathFor(node),
      group?.file?.name||'',group?.version?'序号 '+group.version:group?'无序号':'未确认',node.ref?.id??'',
      selection?.has(node.id)?'是':'否',modeFor(data,hide,shaded),kindFor(node,data),
      data?.solid?.surfaceCount??'',data?.triangles??0,data?.edges??0,data?.segments??0,
      entry?'是':'否',entry?.included?'是':entry?'否':'未纳入',reasonFor(node,data,entry,selection,hide),
      node.samePlace?node.samePlace.id+1:'',entry?.kept?1:0,entry?.kept?entry.kept.id+1:'',
      entry?.included?(entry.compact?'轻量复核':'标准'):'',entry?.triangles??'',
      solid?.gap!=null?(solid.gap*1000).toFixed(6):'',
      solid?.volumeError!=null?(solid.volumeError*100).toFixed(6):'',
      [...new Set(notes)].join('、'),count?'':summary,
      ...(outline?.dimensions||[null,null,null]).map(recorded),recorded(volume),recorded(outline?.gap),recorded(outline?.meshGap),
      outline?outline.axes+' 轴相符。'+outlineMode[outline.mode]+'。'+(outline.meshGap==null?'只核边线。':'已复核标准网格。')+'未核全部曲面极值，空白轴未确认。':''];
    rows.push(line(row));count++;
    if(count%256===0){
      parts.push(rows.join(''));rows.length=0;
      progress?.('正在整理内部明细',count,graph.nodes.length);
      await new Promise(resolve=>setTimeout(resolve,0));
    }
  }
  signal?.throwIfAborted();
  parts.push(rows.join(''));
  return {scope,count,blob:new Blob(parts,{type:'text/csv;charset=utf-8'})};
}


export {line as internalCsvLine};
