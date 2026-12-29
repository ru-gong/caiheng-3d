// Part 21 single-file branch selection. This is a reader, never a writer
// of design documents. Preserve existing ids, numeric text and transforms.
// A temporary stream goes only to the regular reader and is not exported.
import {indexOfStep,placements,K} from './step-sketch.js';
function need(v,m='文件包含无法单独提取的装配关系，请打开完整图纸。'){
 if(!v)throw Error(m);
 return v;
}
const text=new TextDecoder('utf-8');
const enc=new TextEncoder();
const single=k=>k===K.MANIFOLD_SOLID_BREP||k===K.BREP_WITH_VOIDS||k===K.FACETED_BREP;
const repKinds=[K.SHAPE_REPRESENTATION,K.ADVANCED_BREP_SHAPE_REPRESENTATION,K.MANIFOLD_SURFACE_SHAPE_REPRESENTATION,K.FACETED_BREP_SHAPE_REPRESENTATION];
function title(raw){
 const strings=raw.match(/'(?:[^']|'')*'/g)||[];
 for(const item of strings.slice(0,2)){
   const name=item.slice(1,-1).replaceAll("''","'").replace(/\\X([24])\\([\da-f]+)\\X0\\/gi,(whole,k,hex)=>{
     const w=k==='2'?4:8;
     if(hex.length%w||hex.length>4096)return whole;
     let value='';
     for(let v=0;v<hex.length;v+=w){
       const n=parseInt(hex.slice(v,v+w),16);
       if(n>0x10ffff)return whole;
       value+=String.fromCodePoint(n);
     }
     return value;
   }).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
   if(name)return name.slice(0,180);
 }
 return '';
}
function recordEnd(b,at){
 while(at<b.length){
   const ch=b[at++];
   if(ch===59)return at;
   if(ch===39||ch===34){
     while(at<b.length){
       const next=b.indexOf(ch,at);
       need(next>=0);at=next+1;
       if(b[at]!==ch)break;
       ++at;
     }
   }
 }
 need(false);
}
export function indexBranches(bytes,db=indexOfStep(bytes,true)){
 const endAt=db.last||(id=>recordEnd(bytes,offsets[id]));
 need(db.header>0&&db.header<2097152);
 for(const id of db.meta){
   need(![K.DOCUMENT,K.DOCUMENT_FILE,K.EXTERNALLY_DEFINED_ITEM].includes(db.kinds[id]),'图纸可能包含外部文档，选读仅支持自包含 STEP。');
 }
 const {refs,kinds,offsets}=db;
 const raw=(id,limit=1000000)=>{
   const end=endAt(id);
   need(end-offsets[id]<=limit);
   return text.decode(bytes.subarray(offsets[id],end));
 };
 const {repByProduct,children,nested}=placements(db);
 const products=new Map(),parents=new Map();
 for(const d of db.definitions){
   const [shape,rep]=refs(d);
   if(kinds[shape]!==K.PRODUCT_DEFINITION_SHAPE)continue;
   const [p]=refs(shape);
   if(!repByProduct.has(p))continue;
   const [f]=refs(p);
   need(kinds[f]===K.PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE||kinds[f]===K.PRODUCT_DEFINITION_FORMATION);
   const [key]=refs(f);
   need(kinds[key]===K.PRODUCT);
   need(!parents.has(rep));parents.set(rep,p);
   products.set(p,{p,key,shape,d,rep,name:title(raw(key,65536))||'组件 #'+p,reps:[],bodies:[],child:children.get(p)||[]});
 }
 const extras=new Map();
 for(const id of db.relations){
   const [primary,other]=refs(id);
   need(parents.has(primary)&&!parents.has(other));
   if(!extras.has(primary))extras.set(primary,[]);
   extras.get(primary).push([other,id]);
 }
 let total=0,solid=0,occ=0;
 const unique=new Set(),leaves=[],rows=[],nodes=[];
 function group(p,parent,link=0,depth=0){
   need(depth<96&&++occ<=120000);
   const item=need(products.get(p));
   const i=rows.length,lo=total;
   const row={name:item.name,id:p,parent,lo,hi:lo,depth};
   if(link){
     const pds=refs(link)[1],use=refs(pds)[0];
     row.occ=title(raw(use,65536)).slice(0,64);
     row.link=link;
   }
   const node={item,link,row,subs:[]};
   rows.push(row);nodes.push(node);
   for(const [c,,instance] of item.child)node.subs.push(group(c,i,instance,depth+1));
   for(const body of item.bodies){
     need(++total<=120000);
     const id=leaves.length;
     if(body.solid)solid++;
     leaves.push({...body,parent:i});
     if(item.bodies.length>1){
       rows.push({...body,parent:i,lo:id,hi:id+1,depth:depth+1});
     }
   }
   // Empty or non-physical assembly members are shown but cannot be selected.
   row.hi=total;
   if(!item.child.length&&item.bodies.length===1)row.solid=item.bodies[0].solid;
   return node;
 }
 for(const item of products.values()){
   for(const [rep,rel] of [[item.rep,0],...(extras.get(item.rep)||[])]){
     need(repKinds.includes(kinds[rep]),'不支持该类型的几何表示，请打开整图。');
     const ids=refs(rep);need(ids.length>=2);
     const context=ids.pop();
     const bodies=[];
     for(const id of ids){
       const k=kinds[id];if(k===K.AXIS2_PLACEMENT_3D)continue;
       need(single(k)||k===K.SHELL_BASED_SURFACE_MODEL,'存在未识别的几何表示，请使用整图打开。');
       need(!unique.has(id));unique.add(id);
       const body={id,solid:single(k),name:title(raw(id))||((single(k)?'实体':'曲面')+' #'+id)};
       item.bodies.push(body);bodies.push(body);
     }
     item.reps.push({rep,rel,bodies,context,ids});
   }
   need(!item.bodies.length||!item.child.length,'同一层混有子装配与直接实体，请打开完整图纸。');
 }
 let inventory=0;
 for(let k=1;k<kinds.length;k++)if(single(kinds[k])||kinds[k]===K.SHELL_BASED_SURFACE_MODEL)inventory++;
 need(inventory===unique.size,'存在未关联到目录的实体或曲面，请打开完整图纸。');
 const roots=[];
 for(const p of products.keys())if(!nested.has(p))roots.push(group(p,-1));
 need(total>0,'没有可选几何。');
 const catalog={rows,total,solid,unique:unique.size};
 function subset(picks,sourceHash,preview=false){
   db.resetBudget();
   need(/^[a-f0-9]{64}$/.test(sourceHash),'图纸来源标识无效。');
   need(picks.length>0&&picks.length<=total,'请先选择要读取的内容。');
   const selected=new Set(picks);
   need(selected.size===picks.length&&picks.every(i=>Number.isSafeInteger(i)&&i>=0&&i<total),'选中范围无效。');
   const sequence=new Uint32Array(total+1);
   for(let i=0;i<total;i++)sequence[i+1]=sequence[i]+Number(selected.has(i));
   const wanted=row=>sequence[row.hi]>sequence[row.lo];
   const needed=new Set(),edits=new Map(),expectedBodies=new Set();
   const sig=new Map(),anchors=new Set(),protectedProducts=new Set();
   const expectedLinks=new Set();
   let countSolid=0;
   for(const node of nodes)if(wanted(node.row)){
     const {item,link,row}=node;
     if(link){needed.add(link);expectedLinks.add(link)}
     const indices=node.subs.filter(c=>wanted(c.row)).map(c=>c.link);
     const keep=new Set();
     item.bodies.forEach((b,j)=>{
       if(!selected.has(row.lo+j))return;
       keep.add(b.id);expectedBodies.add(b.id);if(b.solid)countSolid++;
     });
     // A STEP prototype controls every occurrence. If two selected instances
     // would need different edits, fail closed rather than including cousins.
     const key=indices.join(',')+'|'+[...keep].join(',');
     if(sig.has(item.p)){
       need(key===sig.get(item.p),'同一子装配的多个实例选了不同内容。请在各实例勾选相同成员，或每次只选一个实例。');
       continue;
     }
     sig.set(item.p,key);
     needed.add(item.d);protectedProducts.add(item.p);
     if(item.bodies.length===keep.size&&item.bodies.length){
       anchors.add(item.p);anchors.add(item.shape);anchors.add(item.key);
       for(const body of item.bodies)anchors.add(body.id);
     }
     for(const {rep,rel,bodies,context,ids} of item.reps){
       const wantedHere=bodies.filter(b=>keep.has(b.id)).length;
       if(rel&&bodies.length&&!wantedHere)continue;
       if(rel)needed.add(rel);
       if(bodies.length===wantedHere)continue;
       const original=raw(rep,16000000);
       const match=original.match(/^([A-Z0-9_]+\s*\(\s*(?:'(?:[^']|'')*'|\$)\s*,\s*\()\s*((?:#\d+\s*,\s*)*#\d+)\s*(\)\s*,\s*#\d+\s*\)\s*;)$/);
       need(match,'几何引用含扩展字段，请按完整组件或整图打开。');
       const retained=ids.filter(id=>kinds[id]===K.AXIS2_PLACEMENT_3D||keep.has(id));
       need(retained.length>0,'当前表示方式不能单独选读该组，请勾选整组。');
       const prefixEnd=enc.encode(match[1]).length;
       need(text.decode(bytes.subarray(offsets[rep],offsets[rep]+prefixEnd))===match[1]&&!match[1].includes('\ufffd'));
       edits.set(rep,{data:enc.encode(match[1]+retained.map(k=>'#'+k).join(',')+match[3]),refs:[...retained,context]});
     }
   }
   let retainedProps=0;
   for(const id of db.meta){
     if(kinds[id]===K.APPLICATION_PROTOCOL_DEFINITION){needed.add(id);continue}
     let ref=refs(id)[0];
     for(let j=0;j<4&&[K.PROPERTY_DEFINITION,K.SHAPE_ASPECT].includes(kinds[ref]);j++)ref=refs(ref).at(-1);
     if(anchors.has(ref)){needed.add(id);retainedProps++}
   }
   // Close the outgoing reference graph without following arbitrary reverse
   // links (annotations, presentation styles or unrelated product metadata).
   const state=new Uint8Array(kinds.length),seq=[];
   const stack=Array.from(needed);
   let solids=0,surfaces=0,nFaces=0,bodyCount=0;
   while(stack.length){
     const id=stack.pop();if(state[id])continue;
     state[id]=1;seq.push(id);
     const kind=kinds[id];
     if(single(kind)||kind===K.SHELL_BASED_SURFACE_MODEL){
       need(expectedBodies.has(id));bodyCount++;if(single(kind))solids++;else surfaces++;
     }
     if(kind===K.CONTEXT_DEPENDENT_SHAPE_REPRESENTATION)need(expectedLinks.has(id));
     if(kind===K.PRODUCT_DEFINITION)need(protectedProducts.has(id));
     if(kind===K.ADVANCED_FACE||kind===K.FACE_SURFACE)nFaces++;
     if(kind===K.PRODUCT_DEFINITION_SHAPE&&!refs(id)?.length)need(false);
     for(const v of edits.get(id)?.refs||refs(id))if(!state[v])stack.push(v);
     need(stack.length<=12500000);
   }
   need(bodyCount===expectedBodies.size&&bodyCount>0&&nFaces>0);
   if(preview)need(seq.length<=900000,'轮廓预览限 90 万条记录，请缩小选择或直接打开。');
   need(seq.length<=4000000,'选中内容超过 400 万条记录，建议进一步缩小范围或直接打开整图。');
   // Preserve the source order, never renumber internal STEP references.
   seq.sort((a,b)=>offsets[a]-offsets[b]);
   const prefix=enc.encode('\n/* BRANCH 1 '+sourceHash+' */\n'),end=enc.encode('ENDSEC;\nEND-ISO-10303-21;\n');
   const linear=enc.encode('#0123456789=\n');
   function digits(i){return i>=10000000?8:i>=1000000?7:i>=100000?6:i>=10000?5:i>=1000?4:i>=100?3:i>=10?2:1}
   let length=db.header+prefix.length+end.length;
   const ends=new Uint32Array(seq.length);
   for(let j=0;j<seq.length;j++){
     const id=seq[j];
     ends[j]=endAt(id);
     length+=(edits.get(id)?.data.length||ends[j]-offsets[id])+digits(id)+3;
   }
   if(preview)need(length<=64*1048576,'勾选片段超过 64 MiB，建议减少选择或直接打开。');
   need(length<=300*1048576,'选读片段超过 300 MiB，请减少选择或打开整图。');
   const out=new Uint8Array(length);
   out.set(bytes.subarray(0,db.header));let pos=db.header;
   out.set(prefix,pos);pos+=prefix.length;
   for(let j=0;j<seq.length;j++){
     const id=seq[j];out[pos++]=linear[0];
     let a=pos+digits(id)-1;pos=a+1;
     for(let x=id;x>0;x=Math.floor(x/10))out[a--]=linear[x%10+1];
     out[pos++]=61;
     const b=edits.get(id)?.data||bytes.subarray(offsets[id],ends[j]);
     out.set(b,pos);pos+=b.length;out[pos++]=10;
   }
   out.set(end,pos);need(pos+end.length===out.length);
   return {out,branch:{included:selected.size,selected:total,solids,surfaces,instancesSolid:countSolid,
     leafProducts:unique.size,properties:retainedProps,faces:nFaces,links:expectedLinks.size}};
 }
 return {catalog,subset};
}
