import {samePlace} from './model-quality.js';
import {loadedScope} from './bom-range.js';
import {readTable,mapTable,norm,limits,csvCell} from './bom-data.js';

export const modes={each:'按件计数',kit:'按套组合',noModel:'无图物料',summary:'层级汇总'};
export const statuses={all:'全部清单',pending:'待关联',gap:'数量有差',check:'证据待核',equal:'数量相符',noModel:'无图物料',summary:'层级汇总'};
export const partStatuses={all:'全部图件',free:'尚未关联',linked:'已关联',overlap:'疑似同位',excluded:'人工排除',selected:'模型选中',picked:'当前勾选',match:'标识相同'};
const own=(o,k)=>Object.hasOwn(o,k);
const plain=o=>o&&typeof o==='object'&&!Array.isArray(o)&&[Object.prototype,null].includes(Object.getPrototypeOf(o));
function keys(o,names){
 return plain(o)&&Object.keys(o).length===names.length&&names.every(k=>own(o,k));
}
const generic=s=>!s||/^(?:(?:零件|未命名|组件|实体|曲面|形状|装配|模型|无名称|part|shape|mesh|body|solid|shell|surface|geometry|object|component|default|unnamed|item|product|assembly|compound|node|group|brep|none|manifold_solid_brep)[\s_.#-]*\d*|\d{1,4})$/i.test(s);
const stem=s=>norm(s).replace(/\s*#\s*\d+$/,'').replace(/\.(?:asm|prt)(?:\.\d+)?$/,'').trim();
function identity(name){
 const title=stem(name);
 if(generic(title)||/\/\s*(实体|曲面)\s*\d+$/.test(title))return {title:'',name:'',code:''};
 const match=/^([a-z0-9][a-z0-9._-]{1,})(?=$|[\s([\u3400-\u9fff])/.exec(title);
 const raw=match?.[1]||'';
 const code=/\d/.test(raw)&&!generic(raw)&&!/^m\d+(?:x\d+)?$/.test(raw)?raw:'';
 return {title,code,name:code?title.slice(code.length).trim():title};
}
function side(s){
 const t=norm(s);
 const l=/左|(?:^|[\s_.\-([])(?:l|lh|lhs|left)(?=$|[\s_.\-)\]\u3400-\u9fff])/.test(t);
 const r=/右|(?:^|[\s_.\-([])(?:r|rh|rhs|right)(?=$|[\s_.\-)\]\u3400-\u9fff])/.test(t);
 return l&&r?'左右':l?'左':r?'右':'';
}
function add(map,k,item){
 if(k==null||k==='')return;
 const a=map.get(k);
 if(a)a.push(item);else map.set(k,[item]);
}
function sizes(part){
 const v=part.size;
 const size=Array.isArray(v)?v.slice(0,3):[v?.x,v?.y,v?.z];
 return size.length===3&&size.every(Number.isFinite)?size.sort((a,b)=>a-b):null;
}
export const pathOf=p=>Array.isArray(p.path)?p.path.join(' / '):'';
export function catalog(parts,model){
 const overlaps=samePlace(parts),items=[],byId=new Map(),paths=new Map();
 for(const p of parts){
  if(!Number.isSafeInteger(p.id)||p.id<0||byId.has(p.id))throw Error('当前模型实例编号重复或无效。');
  const path=Array.isArray(p.path)?p.path:[],branch=pathOf(p);
  let trail=[];
  for(const seg of path){
   trail.push(seg);
   const key=JSON.stringify(trail);
   let entry=paths.get(key);
   if(!entry){entry={key,label:trail.join(' / '),count:0};paths.set(key,entry)}
   entry.count++;
  }
  const type=p.type||p.name||p.raw||'';
  const item={id:p.id,p,type,branch,path,alias:p.alias||'',identity:identity(type),size:sizes(p),
   side:side(type),overlap:overlaps.get(p)||null,
   surface:p.cad?.kind==='surface',split:/\/\s*(?:实体|曲面)\s*\d+/.test(p.raw||type),
   search:norm([p.name,p.raw,type,p.alias,p.buy,'#'+p.id,branch].join(' '))};
  items.push(item);byId.set(item.id,item);
 }
 return {items,byId,paths:[...paths.values()],range:loadedScope(model)};
}
export function inBranch(item,key){
 if(!key)return true;
 const branch=Array.isArray(key)?key:JSON.parse(key);
 return branch.every((s,i)=>s===item.path[i]);
}
const warn=(msg='底稿中的 BOM 数据无效。')=>{throw Error(msg)};
function idSet(ids,byId,seen=new Set()){
 if(!Array.isArray(ids)||!ids.length||ids.length>byId.size)warn('图纸范围或关联件数无效。');
 for(const id of ids){
  if(!Number.isSafeInteger(id)||!byId.has(id)||seen.has(id))warn('关联的图纸实例重复、越界或不在当前核对范围。');
  seen.add(id);
 }
 return seen;
}
function validNote(note){
 return typeof note==='string'&&note.length<=limits.note&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(note);
}
function checkLinks(mapped,allowed,links,excluded){
 if(!Array.isArray(links)||links.length>mapped.rows.length||!Array.isArray(excluded)||excluded.length>allowed.size)warn();
 const seen=new Set(),lines=new Set();
 for(const item of links){
  if(!keys(item,['index','mode','groups','note'])||!Number.isSafeInteger(item.index)||!mapped.rows[item.index]||lines.has(item.index)||
   !own(modes,item.mode)||typeof item.mode!=='string'||!validNote(item.note)||!Array.isArray(item.groups)||item.groups.length>allowed.size)warn();
  lines.add(item.index);
  const {mode,groups,note}=item;
  if(mode==='each'&&groups.length!==1||mode==='kit'&&!groups.length)warn('请至少选择一件，组合计数需逐套加入。');
  if((mode==='noModel'||mode==='summary')&&(groups.length||!note.trim()))warn('请填写无图或层级汇总的依据。');
  for(const ids of groups)idSet(ids,allowed,seen);
 }
 for(const item of excluded){
  if(!keys(item,['ids','note'])||!validNote(item.note)||!item.note.trim())warn('请填写图纸件排除原因。');
  idSet(item.ids,allowed,seen);
 }
}
export function createBook(mapped,all,scope=null,sample=false){
 const allowed=scope===null?new Set(all.byId.keys()):idSet(scope,all.byId);
 return {mapped,allowed,scope:scope?.slice()||null,sample:sample||/(?:^|[\t,;"])虚构示例，/.test(mapped.table.source),links:[],excluded:[]};
}
export function writeBook(book){
 if(!book)return undefined;
 const {source,sep}=book.mapped.table;
 return {version:1,source,sep,map:book.mapped.map.slice(),scope:book.scope?.slice()||null,sample:book.sample,
  links:book.links.map(link=>({...link,groups:link.groups.map(ids=>ids.slice())})),
  excluded:book.excluded.map(x=>({ids:x.ids.slice(),note:x.note}))};
}
export function readBook(data,all){
 if(data===undefined)return null;
 if(!keys(data,['version','source','sep','map','scope','sample','links','excluded'])||
  data.version!==1||typeof data.sample!=='boolean'||(data.scope!==null&&!Array.isArray(data.scope))||!['\t',',',';'].includes(data.sep))warn();
 const table=readTable(data.source,data.sep),mapped=mapTable(table,data.map);
 const book=createBook(mapped,all,data.scope,data.sample);
 checkLinks(mapped,book.allowed,data.links,data.excluded);
 return {...book,links:data.links.map(x=>({...x,groups:x.groups.map(ids=>ids.slice())})),
  excluded:data.excluded.map(x=>({note:x.note,ids:x.ids.slice()}))};
}
// Editing functions return new arrays so an undo can restore a prior worksheet
// without copying the source text, imported rows or the geometry catalog.
export function changeLink(book,index,mode,groups=[],note=''){
 const links=book.links.filter(x=>x.index!==index);
 if(mode!==null)links.push({index,mode,groups:groups.map(g=>g.slice()),note});
 checkLinks(book.mapped,book.allowed,links,book.excluded);
 return {...book,links};
}
export function exclude(book,ids,note){
 const excluded=[...book.excluded,{ids:ids.slice(),note}];
 checkLinks(book.mapped,book.allowed,book.links,excluded);
 return {...book,excluded};
}
export function include(book,ids){
 const wanted=idSet(ids,book.allowed);
 const excluded=book.excluded.map(g=>({...g,ids:g.ids.filter(id=>!wanted.has(id))})).filter(g=>g.ids.length);
 return {...book,excluded};
}
const countable=s=>!s.trim()||/^(件|个|颗|只|根|支|枚|台|张|套|副|组|对|片|段|条|块|把|pcs?|ea|sets?|units?)$/.test(norm(s));
const equalName=(name,ident)=>!!name&&(name===ident.name||name===ident.title);
function groupSignature(group){
 return JSON.stringify(group.map(v=>stem(v.type)).sort());
}
function differentSize(items){
 let base=null;
 for(const it of items){
  if(!it.size)continue;
  if(base&&it.size.some((v,k)=>Math.abs(v-base[k])>Math.max(.1,.01*base[k])))return true;
  base??=it.size;
 }
 return false;
}
const compare=(q,count,unit)=>!q||q%1e6!==0||count==null||!countable(unit)?null:count-q/1e6;
const unique=v=>[...new Set(v)];
function indexCandidates(items){
 const codeIndex=new Map(),nameIndex=new Map();
 for(const item of items){
  const {code,title,name}=item.identity;
  add(codeIndex,code,item);
  add(nameIndex,title,item);
  if(name!==title)add(nameIndex,name,item);
 }
 return {codeIndex,nameIndex};
}
function proposal(row,by,duplicates,assigned,excluded){
 const code=norm(row.code),name=norm(row.name);
 const exact=code&&by.codeIndex.get(code);
 const pool=exact||by.nameIndex.get(name)||[];
 const basis=exact?'料号完全相同':'名称完全相同';
 const none={pool,basis,suggestion:null};
 if(pool.length!==1||duplicates||row.quantity!==1e6||!countable(row.countUnit)||row.problems.includes('数量与单价单位不一致'))return none;
 const x=pool[0],k=x.identity;
 if(assigned.has(x.id)||excluded.has(x.id)||x.overlap||x.surface||x.split)return none;
 if(code&&k.code&&k.code!==code)return none;
 if(name&&k.name&&!equalName(name,k))return none;
 if(!exact&&(!name||generic(name)))return none;
 const hand=side(row.code+' '+row.name);
 if(hand==='左右'||x.side==='左右'||hand&&x.side&&hand!==x.side)return none;
 const assembly=norm(row.assembly);
 if(assembly&&assembly!==norm(x.branch)&&!x.path.some(n=>norm(n)===assembly))return none;
 return {pool,basis,suggestion:x};
}
function issues(row,link,groups,dup,dupName){
 const items=groups.flat(),list=row.problems.slice();
 if(link?.mode==='summary')return [];
 if(dup)list.push('料号重复');
 if(dupName)list.push('同名多行');
 if(!items.length)return list;
 const hand=side(row.code+' '+row.name),directions=new Set(items.map(p=>p.side).filter(Boolean));
 if(hand&&hand!=='左右'&&items.some(x=>x.side&&x.side!==hand))list.push('左右标记不一致');
 if(link.mode==='each'&&directions.size>1)list.push('混有左右件');
 if(items.some(p=>p.overlap))list.push('疑似同位');
 if(items.some(p=>p.surface||p.split))list.push('曲面或拆分实体');
 if(!countable(row.countUnit)||row.quantity&&row.quantity%1e6)list.push('用量单位需换算');
 if(link.mode==='each'){
  if(new Set(items.map(x=>stem(x.type))).size>1)list.push('逐件关联了不同名称');
  if(differentSize(items))list.push('同组包络不同');
  const code=norm(row.code),name=norm(row.name);
  if(code&&items.some(p=>p.identity.code&&code!==p.identity.code))list.push('图上料号不同');
  if(name&&items.some(p=>p.identity.name&&!equalName(name,p.identity)))list.push('图上名称不同');
  if(items.some(p=>!p.identity.title))list.push('图件名缺少标识');
  if(/^(?:套|副|组|对|sets?)$/.test(norm(row.countUnit)))list.push('请核每套构成');
 }else{
  if(new Set(groups.map(groupSignature)).size>1)list.push('各套构成不同');
  if(groups.some(g=>g.length===1))list.push('有单件成套');
  const types=new Map();
  for(const item of items)add(types,stem(item.type),item);
  if([...types.values()].some(differentSize))list.push('同名成员包络不同');
 }
 const path=norm(row.assembly);
 if(path&&items.some(p=>norm(p.branch)!==path&&!p.path.some(seg=>norm(seg)===path)))list.push('分总成路径待核');
 return unique(list);
}
const partialFlag='仅核已载入实例，请复核完整用量';
export function inspect(book,all){
 const {allowed,links,excluded,mapped}=book;
 const items=all.items.filter(item=>allowed.has(item.id)),by=indexCandidates(items);
 const owner=new Map(),removed=new Map(),linked=new Map(),codes=new Map(),names=new Map();
 for(const link of links){
  linked.set(link.index,link);
  link.groups.forEach((group,j)=>group.forEach(id=>owner.set(id,{index:link.index,set:link.mode==='kit'?j+1:null})));
 }
 for(const entry of excluded)for(const id of entry.ids)removed.set(id,entry.note);
 for(const row of mapped.rows){
  add(codes,norm(row.code),row.index);
  add(names,norm(row.name),row.index);
 }
 const counts=Object.fromEntries(Object.keys(statuses).map(k=>[k,0]));
 let overlaps=0,suggested=0,alerts=0,unpriced=0;
 for(const x of items)if(x.overlap)overlaps++;
 // Reuse counts for many BOM rows naming the same drawing family.
 // Unassigned twins still need reconciliation even if a subset happens
 // to match the requested quantity exactly.
 const freeCounts=new Map();
 function unclaimed(pool){
  if(!pool.length)return 0;
  if(!freeCounts.has(pool))freeCounts.set(pool,pool.reduce((sum,x)=>sum+Number(!owner.has(x.id)&&!removed.has(x.id)),0));
  return freeCounts.get(pool);
 }
 const entries=mapped.rows.map(row=>{
  const link=linked.get(row.index)||null,groups=link?.groups.map(ids=>ids.map(id=>all.byId.get(id)))||[];
  const dup=codes.get(norm(row.code))?.length>1,dupName=names.get(norm(row.name))?.length>1;
  const candidates=proposal(row,by,dup||(dupName&&!by.codeIndex.has(norm(row.code))),owner,removed);
  const flags=issues(row,link,groups,dup,dupName);
  const available=unclaimed(candidates.pool);
  if(link?.mode==='each'&&available)flags.push('还有 '+available+' 件同标识未关联');
  const physical=link?.mode==='kit'||link?.mode==='each';
  if(all.range&&physical)flags.push(partialFlag);
  const instances=physical?groups.reduce((sum,group)=>sum+group.length,0):null;
  const count=physical?(link.mode==='kit'?groups.length:instances):null;
  const delta=compare(row.quantity,count,row.countUnit);
  const status=!link?'pending':!physical?link.mode:delta!=null&&delta!==0?'gap':delta==null||flags.length?'check':'equal';
  if(link?.mode==='noModel'&&candidates.pool.length)flags.push('图上有相同标识');
  if(status!=='summary'&&row.unitPrice==null)unpriced++;
  counts[status]++;counts.all++;
  if(flags.length)alerts++;
  return {row,link,groups,instances,count,delta,status,flags,available,...candidates,
   search:norm([row.code,row.name,row.assembly,row.note,row.displayUnit,link?.note,'#'+row.line,statuses[status],...flags].join(' '))};
 });
 // Evidence must be unique in *both* directions. A drawing identifier
 // matched by code on one row and by name on another is still ambiguous.
 const claims=new Map();
 for(const e of entries)if(e.pool.length===1)add(claims,e.pool[0].id,e);
 const batch=[];
 for(const e of entries){
  if(e.link||!e.suggestion)continue;
  const x=e.suggestion,r=e.row;
  if(claims.get(x.id).length>1){
   e.suggestion=null;
   if(!e.flags.length)alerts++;
   e.flags.push('多行指向同一实例');e.search+=' 多行指向同一实例';
   continue;
  }
  suggested++;
  if(!all.range&&!e.flags.length&&norm(r.code)&&norm(r.code)===x.identity.code&&x.identity.name&&
    equalName(norm(r.name),x.identity)&&/^(件|个|颗|只|根|支|枚|台|张|片|段|条|块|把|pcs?|ea|units?)$/.test(norm(r.unit)))batch.push(e);
 }
 const graph={all:items.length,free:items.length-owner.size-removed.size,linked:owner.size,excluded:removed.size,overlap:overlaps};
 return {book,items,owner,removed,entries,counts,graph,alerts,suggested,unpriced,batch,range:all.range};
}
export function confirmBatch(audit,indices){
 if(!Array.isArray(indices)||!indices.length||indices.length>audit.batch.length)warn('请选择可集中核对的行。');
 const book=audit.book;
 const eligible=new Map(audit.batch.map(e=>[e.row.index,e.suggestion.id]));
 const links=book.links.slice();
 for(const index of indices){
  if(!eligible.has(index))warn('候选不唯一、已关联或缺少可靠标识。');
  links.push({index,mode:'each',groups:[[eligible.get(index)]],note:'逐行核对后集中确认'});
  eligible.delete(index);
 }
 checkLinks(book.mapped,book.allowed,links,book.excluded);
 return {...book,links};
}
function partIssues(x){
 return [x.overlap?'疑似同位':'',x.surface?'曲面':'',x.split?'拆分实体':''].filter(Boolean).join('、');
}
export function differenceCSV(audit,model){
 const {book,entries,owner,removed,items}=audit;
 const header=['用途','图纸','范围','记录类型','BOM 原表行','料号','物料名称','分总成','单套数量原文','单位','单价字段原文','未税单价（元）','单套未税金额（元）','原备注',
  '核对状态','计数方式','图内实例数','图纸对照量','差额（图纸对照量减 BOM）','核对提示','人工说明','实例 ID（从 0 起）','图件原名','图件路径','组合序号','同位组首 ID','同位组已载入实例数','图件检索依据','同标识图件数','同标识未关联数'];
 const lines=[header.map(csvCell).join(',')];
 const range=loadedScope(model)||audit.range;
 const subset=(book.scope?'已载入中指定 ':'本图已载入 ')+items.length+' 实例';
 const common=[book.sample?'虚构示例 · 内部演练':'内部 BOM 核对 · 待复核',model?.config?.name||'未命名图纸',range?range+' · '+subset+' · 完整性待核':subset];
 function addRow(values){
  if(values.length+common.length!==header.length)throw Error('导出列数不一致。');
  lines.push([...common,...values].map(csvCell).join(','));
 }
 for(const entry of entries){
  const {row,link,flags,status,instances,count,delta}=entry;
  const summary=status==='summary';
  const cautions=range&&instances!=null&&!flags.includes(partialFlag)?[...flags,partialFlag]:flags;
  addRow(['BOM 行',row.line,row.code,row.name,row.assembly,row.qty,row.displayUnit,row.price,summary||row.unitPrice==null?'':row.unitPrice/1e6,
   summary?'':row.amount,row.note,statuses[range&&status==='equal'?'check':status],link?modes[link.mode]:'',instances,count,delta,cautions.join('、'),link?.note,'','','','','','',entry.pool.length?entry.basis:'',entry.pool.length,entry.available]);
 }
 for(const x of items){
  const o=owner.get(x.id),skip=removed.get(x.id),entry=o&&entries[o.index];
  addRow(['图纸实例',entry?.row.line,entry?.row.code,entry?.row.name,entry?.row.assembly,'','','','','','',
   o?'已关联':skip?'人工排除':'尚未关联',entry?modes[entry.link.mode]:'','','','',partIssues(x),skip||'',x.id,x.p.name,x.branch,o?.set,x.overlap?.[0].id,x.overlap?.length,'','','']);
 }
 return '\ufeff'+lines.join('\r\n')+'\r\n';
}
