// Scope and provenance for the main viewer. A display-only wire, an OL
// tessellation, a failed chart or a repeated placement can never be silently
// counted as a second solid. Source files stay local to this module.
import {savedProperties,rigid} from './creo-native.js';
import {rememberStandardOutline} from './creo-outline.js';
import {unitPathNote} from './creo.js';
import {createCreoPool} from './creo-pool.js';
import {transferBudget,backupQuality} from './creo-budget.js';

const MAX_TRIANGLES=16000000,MAX_UNIQUE=2500000;
const reject=message=>{throw Error(message)};
const omit=new Map([
  ['touching','原件网格有重合顶点'],['envelope','超出保存包络'],['unitChange','单位属性冲突'],['validation','校验属性不符'],
  ['parentUnits','上级平移单位未能独立核对'],
  ['cycle','循环引用'],['invalid','原件未识别'],['units','未确认单位'],
  ['missing','缺少原件'],['ambiguous','引用重名'],['duplicate','保存序号重名'],
  ['family','族表实例待核'],['placement','无有效位置'],['empty','无可用显示数据'],
  ['capacity','预览容量限制'],['unreadable','显示数据未读出'],
  ['unconfirmed','原件缺少独立单位核对'],['section','原生曲面记录完整性待核'],
  ['sphere','球体缺少独立校验，仅预览']
]);
const digest=async bytes=>{
  if(!globalThis.crypto?.subtle)reject('浏览器不能在本机生成原件标识，请使用离线启动器打开。');
  const sha=await globalThis.crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(sha),b=>b.toString(16).padStart(2,'0')).join('');
};
const sourceMemory=new WeakMap();
async function sourceHash(file){
  if(file.size>160*1048576)reject('单个原件过大，无法安全生成图纸标识。');
  if(sourceMemory.has(file))return sourceMemory.get(file);
  const value=await digest(await file.arrayBuffer());
  sourceMemory.set(file,value);
  return value;
}
function clean(name){
  return String(name||'零件').replace(/[\x00-\x1f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,512);
}
function matrixFor(node,records){
  if(!node.parent)return undefined;
  const m=node.ref.frame,k=records.get(node.parent.group)?.info.units.mm;
  if(!(k>0) || !m)reject('上级装配位置或长度单位不完整。');
  const matrix=[m[0],m[1],m[2],0,m[3],m[4],m[5],0,m[6],m[7],m[8],0,
    m[9]*k,m[10]*k,m[11]*k,1];
  if(!matrix.every(Number.isFinite))reject('装配变换含无效坐标。');
  return matrix;
}
function reasonFor(node){
  return node.issues.map(i=>omit.get(i)).find(Boolean) ||
    (node.group?.type==='ol'?'独立显示文件，未核对实体':
      node.group?.type==='asm' && node.issues.includes('incomplete')?'装配无完整成员表，下级数量未知':
      node.group?.type==='asm'?'装配记录本身不单独计量':'仅边线或曲面未通过核对');
}
// Count requested occurrences before filtering. An assembly reference with
// no readable children is one unresolved reference, never "one missing part".
// Split a top-level assembly container into its own immediate modules so a
// populated sibling cannot mask an empty one. Never infer a module by name.
function moduleCoverage(graph,selected){
  const root=graph.nodes[0],buckets=new Map(),byNode=new Map();
  const isAsm=n=>n?.group?.type==='asm' || (!n?.group && /\.asm(?:\.\d+)?$/i.test(n?.name)) || !!n?.children.length;
  if(!isAsm(root))return {byNode,rows:[]};
  let base=root;
  while(base.children.length===1 && base.children[0].children.length)base=base.children[0];
  const split=new Set(base.children.filter(n=>n.children.length>1 && n.children.every(isAsm)));
  for(const node of selected){
    let key=node,unknown=false;
    for(let p=node;p;p=p.parent){
      if(p===base)break;
      if(p.parent===base || split.has(p.parent))key=p;
      if(split.has(p.parent))break;
    }
    for(let p=node;p;p=p.parent){
      if(isAsm(p) && (p.issues.includes('incomplete') || !p.children.length && p.issues.length)){
        unknown=true;break;
      }
    }
    if(!isAsm(key))key=null;
    if(!buckets.has(key)){
      const row={
        label:key?clean(key.group?.file?.name||key.name):'直属零件',
        selected:0,included:0,omitted:0,filled:0,duplicateSkipped:0
      };
      // A tree cursor is only meaningful while this preview is open.
      // Never keep a node, file or geometry reachable from a summary row.
      Object.defineProperty(row,'focusId',{value:(key||node).id});
      buckets.set(key,row);
    }
    const row=buckets.get(key);
    row.selected++;if(unknown)row.unknown=true;
    byNode.set(node,row);
  }
  const labels=new Map();
  for(const row of buckets.values())labels.set(row.label,(labels.get(row.label)||0)+1);
  for(const [key,row] of buckets){
    if(key && labels.get(row.label)>1)row.label+=' · 节点 '+(key.id+1);
  }
  return {byNode,rows:[...buckets.values()]};
}
function scopeNodes(graph,selection,hidden){
  // An explicit pick consists of drawable occurrences. For an unfiltered
  // root also count unresolved terminal references in the omission summary.
  return graph.nodes.filter(node=>{
    if(selection?.size)return selection.has(node.id);
    if(hidden?.has(node.id))return false;
    return !node.children.length || node.group?.type==='prt';
  });
}
function eligible(node,records){
  const record=records.get(node.group);
  return node.group?.type==='prt' && node.matrix && record?.data?.solid &&
    node.unitPath!=='unresolved' && !node.issues.some(i=>omit.has(i)) && record.info.units.mm>0;
}
// Only the validation area of this very part is eligible. The original
// import area, a saved mass record and an assembly total have other scopes.
// Recheck both metrics on the standard AND the actual outgoing density.
const agrees=(a,b)=>a>0 && b>0 && Number.isFinite(a) && Number.isFinite(b) && Math.abs(a/b-1)<=.005;
function sameShape(s,mm3,mm2){
  return s && !s.mixed && (s.agreement==='ok' || s.agreement==='split-ok') &&
    s.surfaceCount>0 && s.curveCount>0 && agrees(s.mm3,mm3) && agrees(s.mm2,mm2);
}
function areaFor(record,standard,output,nodes){
  const {info}=record,u=info.units,v=info.validation;
  if(!info.verified || !info.index?.has('NeuPrtSld') || !info.index.has('VisibGeom') ||
     u.source!=='active' || !(u.mm>0) || !Number.isFinite(u.mm) || u.conflictingLength || u.conflictingMass ||
     v?.score!=='PASS' || v.caution || record.data.skipped || standard.coarse ||
     nodes.some(n=>n.unitPath && !['envelope','zero'].includes(n.unitPath)) ||
     (v.originalVolume!=null && !agrees(v.originalVolume,v.mm3)) ||
     (v.originalArea!=null && !agrees(v.originalArea,v.mm2)) ||
     !sameShape(standard,v.mm3,v.mm2) || !sameShape(output,v.mm3,v.mm2))return null;
  return v.mm2;
}
// Supplement an existing, positioned model only. A matching basename alone
// cannot create a member, supply a missing location or override a native
// solid. The caller must independently verify STEP geometry and its digest.
export function fillCandidates(graph,preview,selection,hidden){
  const groups=new Map(),positions=new Map();
  function positioned(node){
    if(positions.has(node))return positions.get(node);
    const {group,parent}=node,record=preview.records.get(group),info=record?.info;
    const ok=!!group && !group.duplicate && !!info?.verified && info.units?.mm>0 &&
      Number.isFinite(info.units.mm) && !info.units.conflictingLength && !info.units.conflictingMass &&
      !node.issues.some(reason=>omit.has(reason) || reason==='incomplete') &&
      !record.issues?.some(reason=>omit.has(reason)) && rigid(node.matrix) &&
      (!parent || (parent.group?.type==='asm' && node.match?.status==='matched' &&
       node.ref?.id!=null && !node.ref.family && rigid(node.ref.frame) && positioned(parent)));
    positions.set(node,ok);return ok;
  }
  for(const node of scopeNodes(graph,selection,hidden)){
    const group=node.group,record=preview.records.get(group),data=record?.data;
    if(group?.type!=='prt' || data?.solid || !data?.segments || data.skipped ||
       data.rejected==='touching' || data.rejected==='historical' ||
       record.local?.length!==6 || !record.local.every(Number.isFinite) ||
       !positioned(node))continue;
    if(!groups.has(group))groups.set(group,{nodes:[],record});
    groups.get(group).nodes.push(node);
  }
  return groups;
}
function verifiedFills(catalog,graph,preview,selection,hidden,fills){
  const assignments=new Map();
  if(!fills?.size)return assignments;
  const candidates=fillCandidates(graph,preview,selection,hidden);
  for(const [group,entry] of fills){
    const candidate=candidates.get(group);
    if(!candidate)continue;
    const {data,cad,file,hash}=entry||{};
    const match=catalog.companions(group).find(item=>item.file===file &&
      item.sameFolder && !item.glb && !item.ambiguous);
    if(!match || !/\.st(?:e)?p$/i.test(file?.name) || typeof hash!=='string' || !/^[0-9a-f]{64}$/i.test(hash) ||
       cad?.kind!=='solid' || data?.solid?.coarse!==false || !(data.faces instanceof Float32Array) ||
       !Number.isSafeInteger(data.triangles) || data.triangles<4 || data.triangles>MAX_UNIQUE ||
       data.faces.length!==data.triangles*9 || !data.faces.every(Number.isFinite))
      reject('同名 STEP 的来源或几何未通过复核，请重新选择配套文件。');
    for(const node of candidate.nodes)assignments.set(node,entry);
  }
  return assignments;
}
const place=node=>node.group.id+'|'+node.matrix.map(x=>Math.round(x*1e8)).join(',');
export function countTransferable(graph,preview,selection,hidden){
  const ids=new Set();
  for(const node of scopeNodes(graph,selection,hidden))
    if(eligible(node,preview.records))ids.add(place(node));
  return ids.size;
}
// Only a few dense meshes may be staged in memory at once. Consume them
// in tree order so changes in worker timing cannot alter the accepted IDs,
// duplicate decisions, output tree, or the review's source binding.
async function* standardGeometry(catalog,candidates,records,signal){
  const groups=[...candidates.keys()];
  const count=groups.reduce((n,g)=>n+Number(!candidates.get(g).fill && !!records.get(g).data.solid?.coarse),0);
  const pool=createCreoPool(count,signal);
  const width=pool?pool.width*2:1,pending=[];
  async function item(index){
    const group=groups[index],record=records.get(group);
    const entry={record,group,...candidates.get(group)};
    if(entry.fill)return {...entry,data:entry.fill.data};
    try{
      const data=record.data.solid.coarse?await catalog.geometry(group,{coarse:false,signal,pool}):record.data;
      return {...entry,data};
    }catch{
      // Failure to re-read one part invalidates every instance of this
      // part. Never substitute its preview. Abort is handled by the
      // consumer below; actual source digest errors still stop transfer.
      return {...entry,failed:true};
    }
  }
  try{
    let next=0;
    while(next<groups.length || pending.length){
      signal?.throwIfAborted();
      while(next<groups.length && pending.length<width)pending.push(item(next++));
      const result=await pending.shift();
      signal?.throwIfAborted();
      yield result;
    }
  }finally{pool?.close()}
}


// One selection, one set of rules. The coverage sheet consumes the very same
// decisions as a transfer but never creates a mesh package or file digest.
async function plan(catalog,graph,preview,{selection,hidden,signal,progress,fills}={},report=false){
  const {records}=preview;
  const selected=scopeNodes(graph,selection,hidden);
  const modules=moduleCoverage(graph,selected);
  const limits=new Map(),blocked=new Map(),candidates=new Map(),accepted=new Map();
  const decisions=report?new Map():null;
  function skip(node,reason,kept=null){
    blocked.set(reason,(blocked.get(reason)||0)+1);
    decisions?.set(node,{included:false,reason,kept});
  }
  const placed=new Map(),bindings=[],unitWarnings=new Map();
  signal?.throwIfAborted();
  const supplements=verifiedFills(catalog,graph,preview,selection,hidden,report?null:fills);
  for(const node of selected){
    const fill=supplements.get(node);
    if(!fill && !eligible(node,records)){skip(node,reasonFor(node));continue}
    if(!candidates.has(node.group))candidates.set(node.group,{nodes:[],copies:[],fill});
    const {nodes,copies}=candidates.get(node.group),position=place(node);
    if(placed.has(position))copies.push([node,placed.get(position)]);
    else{placed.set(position,node);nodes.push(node)}
  }
  signal?.throwIfAborted();
  const meshes=[];
  const large=[...candidates].reduce((sum,[g,c])=>sum+(c.fill?.data||records.get(g).data).triangles*c.nodes.length,0)>3000000;
  let compactCount=0,duplicateSkipped=0,overCapacity=false,filled=0,mixedCount=0;
  let occurrences=0,deferred=0,revolved=0,done=0,last=performance.now();
  const budget=transferBudget(MAX_UNIQUE,MAX_TRIANGLES);
  const gapNotice='部分原生面接缝偏差在 1 微米以内，已核对历史体积和表面积，请复核关键尺寸。';
  function indicesFor(geometry){
    const indices=new Uint32Array(geometry.faces.length/3);
    for(let i=0;i<indices.length;i++)indices[i]=i;
    return indices;
  }
  const stage=(text,n,count)=>progress?.(text,n,count);
  for await(const entry of standardGeometry(catalog,candidates,records,signal)){
    const {group,nodes,copies,record:rec}=entry;
    let data=entry.data;
    if(!data?.solid || data.solid.coarse || !Number.isSafeInteger(data.triangles) || data.triangles<4 ||
       !(data.faces instanceof Float32Array) || data.faces.length!==data.triangles*9){
      const why=entry.failed?'原件复读失败，请重新选择原件':
        data?.rejected==='touching'?'原件网格有重合顶点':'标准精度复核未通过';
      for(const node of nodes)skip(node,why);
      for(const [node] of copies)skip(node,why);
    }else{
      // A copy is only omitted as a duplicate if its matching occurrence
      // really is eligible for transfer at standard density.
      for(const [node,kept] of copies){
        skip(node,'同一原件重复放在同一位置',kept);
        const row=modules.byNode.get(node);
        if(row)row.duplicateSkipped++;
      }
      duplicateSkipped+=copies.length;
      if(!entry.fill)rememberStandardOutline(rec,data);
      const small=rec.data;
      const repeated=nodes.length>1 && data.triangles*nodes.length>800000;
      if(!entry.fill && (large || repeated) && small.solid.coarse && data.triangles*nodes.length>60000 &&
         small.triangles<data.triangles &&
         (small.solid.volumeError??0)<=.01 && (small.solid.areaError??0)<=.01 &&
         Math.abs(small.solid.mm3/data.solid.mm3-1)<.005 &&
         Math.abs(small.solid.mm2/data.solid.mm2-1)<.005){
        data=small;compactCount+=nodes.length;
      }
      // A newly supported group must not force a large assembly to drop
      // a member silently. Offer a previously verified repeat only when
      // both measurements agree within 0.1% and keep each single at full
      // density. Switching one group never changes placement or membership.
      const standby=!entry.fill && large && nodes.length>1 && data!==small &&
        backupQuality(data,small)?{nodes,small,index:meshes.length}:null;
      const swaps=budget.stage(data.triangles,nodes.length,standby?data.triangles-small.triangles:0,standby);
      if(!swaps){
        overCapacity=true;
        if(!report)reject('所选曲面超出主视图测算容量，请先按部件或子装配缩小范围。');
      }else for(const item of swaps){
        if(item===standby)data=small;
        else if(report){
          const update={included:true,reason:'',triangles:item.small.triangles,compact:true,solid:item.small.solid};
          for(const node of item.nodes)decisions.set(node,update);
        }else{
          const mesh=meshes[item.index];
          mesh.positions=item.small.faces;mesh.indices=indicesFor(item.small);
          mesh.cad.detail='compact';
          if(mesh.cad.recordedArea && !sameShape(item.small.solid,mesh.cad.recorded,mesh.cad.recordedArea))
            delete mesh.cad.recordedArea;
        }
        if(item.small.solid.gap>=.0001)limits.set(gapNotice,true);
        compactCount+=item.nodes.length;deferred+=item.nodes.length;
      }
      if(data.solid.mixed)mixedCount+=nodes.length;
      if(!entry.fill && data.solid.revolved)revolved+=nodes.length;
      if(data.solid.gap>=.0001)limits.set(gapNotice,true);
      const v=rec.info.validation;
      if(rec.info.units.source!=='active')limits.set('部分原件仅有单位属性，请核对已知尺寸。',true);
      if(v?.caution)limits.set('部分历史导入记录需要复核，未将这些记录作为受控体积。',true);
      if(report){
        const result={included:true,reason:'',triangles:data.triangles,compact:data.solid.coarse,solid:data.solid};
        for(const node of nodes)decisions.set(node,result);
      }else{
        const indices=indicesFor(data);
        const cad=entry.fill?{...entry.fill.cad}:{kind:'solid',origin:'creo',faces:data.solid.surfaceCount,
          original:data.solid.surfaceCount,missing:0};
        const index=meshes.length;
        if(entry.fill){
          delete cad.recordedArea;
          filled+=nodes.length;
          bindings.push([index,entry.fill.file.name,entry.fill.hash]);
        }else{
          if(data.solid.coarse)cad.detail='compact';
          if(data.solid.revolved)cad.revolved=true;
          if(v?.mm3 && !v.caution)cad.recorded=v.mm3;
          const area=areaFor(rec,entry.data.solid,data.solid,nodes);
          if(area)cad.recordedArea=area;
          const {material}=await savedProperties(group.file,rec.info,{light:true});
          if(material)cad.material=material;
        }
        meshes.push({positions:data.faces,indices,name:clean(group.file.name),cad});
        for(const node of nodes)accepted.set(node,index);
      }
      for(const node of nodes){
        if(node.unitPath)unitWarnings.set(node.unitPath,(unitWarnings.get(node.unitPath)||0)+1);
        const row=modules.byNode.get(node);
        if(row){row.included++;if(entry.fill)row.filled++}
      }
      occurrences+=nodes.length;
    }
    stage('正在复核原件曲面',++done,candidates.size);
    if(performance.now()-last>38){await new Promise(r=>setTimeout(r,0));last=performance.now()}
  }
  if(overCapacity){
    blocked.delete('同一原件重复放在同一位置');
    for(const [node,entry] of decisions){
      if(entry.included || entry.kept)skip(node,'当前范围超出容量，请先按子装配或选件缩小范围');
    }
    duplicateSkipped=compactCount=occurrences=mixedCount=deferred=revolved=0;
  }
  const moduleSummary=modules.rows;
  for(const row of moduleSummary){
    if(overCapacity)row.included=row.duplicateSkipped=row.filled=0;
    row.omitted=row.selected-row.included;
  }
  const scope={selected:selected.length,included:occurrences,omitted:selected.length-occurrences,duplicateSkipped,moduleSummary,
    issues:[...blocked].map(([key,n])=>key+' '+n+' 处')};
  const absent=moduleSummary.filter(row=>!row.included).length;
  if(absent)scope.issues.unshift('有 '+absent+' 个模块或直属零件组未转入。数量、体积和重量仅含已纳入部分。');
  if(!report && fills?.size)scope.filled=filled;
  if(filled)scope.issues.push('其中 '+filled+' 处采用经核对的同名 STEP，沿用原件装配位置。请复核导出版本、坐标和材料。');
  if(revolved)scope.issues.unshift('其中 '+revolved+' 处按原始锥面与回转曲线重建。仅为网格估算，未读到可核对的历史物性，请用受控实体复核。');
  if(mixedCount)scope.issues.push('其中 '+mixedCount+' 处同时含可见实体和独立参考曲面。只计已核对的实体，请核对原件用途。');
  if(graph.truncated)scope.issues.push('装配层级已截断，统计仅含已读出的节点。');
  if(graph.issues.some(x=>x.reason==='incomplete'))scope.issues.push('部分上级成员表不全，不能据此确认齐套。');
  if(graph.crossFolder.size)scope.issues.push('存在跨目录引用，请核对版本。');
  if(!overCapacity)for(const [code,n] of unitWarnings)scope.issues.push('其中 '+n+' 处的'+unitPathNote[code]);
  if(compactCount)scope.issues.push('其中 '+compactCount+' 处采用轻量网格。已与标准密度复核体积和面积，局部尺寸仍有离散误差。请单独选一件转入，按标准精度复核。');
  if(deferred)scope.issues.push('为控制大装配内存，轻量网格中有 '+deferred+' 处重复件另外复核过体积和面积，两项与标准密度偏差均低于 0.1%。');
  scope.issues.push(...limits.keys());
  signal?.throwIfAborted();
  return report?{scope,decisions}:{scope,accepted,meshes,bindings};
}
export const assessCreoTransfer=(catalog,graph,preview,options)=>plan(catalog,graph,preview,options,true);
export async function prepareCreoTransfer(catalog,graph,preview,options={}){
  const {signal,progress}=options,{records}=preview;
  const {scope,accepted,meshes,bindings}=await plan(catalog,graph,preview,options);
  if(!scope.included)return {scope};
  const stage=(text,n,count)=>progress?.(text,n,count);
  let done=0;

  const retained=new Set();
  for(const node of accepted.keys()){
    for(let p=node;p&&!retained.has(p);p=p.parent)retained.add(p);
  }
  const usedFiles=new Set([...retained].map(n=>n.group.file)),hashes=new Map();
  done=0;
  for(const file of usedFiles){
    signal?.throwIfAborted();
    hashes.set(file,await sourceHash(file));
    stage('正在生成本机图纸标识',++done,usedFiles.size);
  }
  const witness=[];
  function branch(node){
    const name=clean(node.group.file.name);
    const matrix=matrixFor(node,records);
    const index=accepted.get(node);
    witness.push([name,hashes.get(node.group.file),node.ref?.id??null,matrix??null,index??null]);
    return {name,children:node.children.filter(n=>retained.has(n)).map(branch),
      meshes:index===undefined?[]:[index],...(matrix?{matrix}:{})};
  }
  const root=branch(graph.nodes[0]);
  // Include geometry and the exact retained hierarchy in the binding. A changed
  // source, iteration, placement or tessellation cannot reopen unrelated notes.
  const checks=[];
  done=0;
  for(const mesh of meshes){
    signal?.throwIfAborted();checks.push(await digest(mesh.positions));
    stage('正在校对网格标识',++done,meshes.length);
  }
  const identity=bindings.length?['native-fill-1',witness,checks,bindings]:['native-1',witness,checks];
  const sourceKey=await digest(new TextEncoder().encode(JSON.stringify(identity)));
  signal?.throwIfAborted();
  return {name:root.name,sourceKey,result:{root,meshes},scope};
}

