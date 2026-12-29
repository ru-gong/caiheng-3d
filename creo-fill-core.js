import {checkCompanion} from './creo.js';
import {readNative} from './step-native.js';
import {hashFile} from './step-cache.js';
const maxBytes=32*1024*1024;
export function pairRows(groups,catalog){
 const refs=new Map();
 const rows=[];
 for(const [group,{nodes,record}] of groups){
   const best=catalog.companions(group).find(m=>!m.glb);
   const file=best?.file;
   let problem=!file?'请补选同名 STEP':
      !best.sameFolder?'请放在原件同目录并一起导入':
      best.ambiguous?best.warnings.join('，')||'有重名，请核对保存序号':
      file.size>maxBytes?'补面限单件 32 MiB':
      !record.data.positions?.length?'原件边线不完整':'';
   const row={group,nodes,record,file,exact:!!best?.exact,problem};
   if(file){
     const other=refs.get(file);
     if(other){other.problem=row.problem='同一份 STEP 对应多个原件，请核对'}
     refs.set(file,row);
   }
   rows.push(row);
 }
 return rows.sort((a,b)=>Number(!!a.problem)-Number(!!b.problem)||b.nodes.length-a.nodes.length);
}
export function fillMesh(raw){
 const n=raw?.native,inv=n?.inventory;
 if(!inv||inv.assembly||inv.solid!==1||inv.open||inv.surfaces||n.solids!==1||raw.meshes.length!==1||
    raw.skipped||n.emptyNodes||n.missing||n.pending||n.incomplete||n.integrated!==1)
   throw Error('仅可补单一闭合零件，不能含装配、缺面或独立曲面');
 let count=0;
 function visit(node){
   if(node.matrix?.some((v,k)=>Math.abs(v-Number(k%5===0))>1e-9))throw Error('STEP 自带装配变换，需重新导出局部坐标');
   count+=node.meshes.length;
   node.children.forEach(visit);
 }
 visit(raw.root);
 if(count!==1)throw Error('零件包含多个装配位置');
 const {positions,indices,cad}=raw.meshes[0];
 if(!indices||indices.length<36||indices.length>4500000||indices.length%3)throw Error('单个零件限 50 万三角面');
 const faces=new Float32Array(indices.length*3);
 for(let i=0;i<indices.length;i++){
   const k=indices[i]*3;
   faces[3*i]=positions[k];faces[3*i+1]=positions[k+1];faces[3*i+2]=positions[k+2];
 }
 return {faces,cad};
}
function compare(data,signal){
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
   const w=new Worker(new URL('./creo-fill-worker.js',import.meta.url),{type:'module'});
   const abort=()=>end(signal.reason||Error('已停止'));
   const timer=setTimeout(()=>end(Error('核对时间过长，请手动核对原图')),45000);
   function end(error,result){
     clearTimeout(timer);w.terminate();signal.removeEventListener('abort',abort);
     if(error)reject(error);else resolve(result);
   }
   signal.addEventListener('abort',abort,{once:true});
   w.onmessage=e=>end(e.data.error?Error(e.data.error):null,e.data);
   w.onerror=()=>end(Error('未完成边线比对，请重试'));
   try{w.postMessage(data,[data.reference.buffer,data.edges.buffer,data.faces.buffer])}
   catch(err){end(err)}
 });
}
export async function checkRow(row,{signal,onProgress}){
 if(row.problem)throw Error(row.problem);
 const {file,record}=row;
 if(await checkCompanion(file)!=='STEP')throw Error('需要 STEP 零件');
 let edges;
 const raw=await readNative(file,{signal,detail:true,full:true,allEdges:true,onProgress,
     onPreview:(v,info)=>{edges=!info.light&&!info.omitted?v:null}});
 await raw.settled;
 signal.throwIfAborted();
 const hash=raw.sourceHash||await hashFile(await file.arrayBuffer());
 const part=fillMesh(raw);
 if(!edges?.length)throw Error('缺少完整 STEP 边线，无法核对');
 onProgress('双向抽查边线和局部坐标');
 const {check,faces}=await compare({...part,edges,reference:new Float32Array(record.data.positions),
   local:Array.from(record.local),validation:record.info?.validation},signal);
 const cad={...part.cad,origin:'step-supplement',fillName:file.name,fillGap:check.maxWire};
 // A historical Creo value can add corroboration. Do not replace an
 // independently supplied STEP validation value with a more convenient one.
 if(!cad.recorded&&!record.info?.validation?.caution&&record.info?.validation?.mm3>0)
   cad.recorded=record.info.validation.mm3;
 return {check,entry:{file,hash,cad,data:{faces,triangles:faces.length/9,
    solid:{mm3:check.mm3,mm2:check.mm2,coarse:false,surfaceCount:cad.faces}}}};
}
