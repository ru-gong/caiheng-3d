import {packageGeometry} from './material-list.js';

// One bounded queue for both models. Only geometry views are copied and
// transferred. Translation does not change any of these mesh metrics.
export function measureParts(parts,signal,progress=()=>{}){
 return new Promise((resolve,reject)=>{
  const shared=new WeakMap(),tasks=[],results=new Array(parts.length);
  let worker=null,disposed=false,done=0,cursor=0;
  const stop=()=>{
   disposed=true;signal.removeEventListener('abort',abort);
   worker?.terminate();worker=null;
  };
  const abort=()=>{stop();reject(new DOMException('已取消核对','AbortError'))};
  const fail=msg=>{stop();reject(Error(msg))};
  if(signal.aborted){abort();return}
  signal.addEventListener('abort',abort,{once:true});
  function assign(task,value){
   for(const j of task.positions)results[j]=value;
   done+=task.positions.length;
  }
  for(let j=0;j<parts.length;j++){
   const p=parts[j],g=p.mesh?.geometry;
   if(!g||!p.matrix?.elements){results[j]={problem:'无有效网格'};done++;continue}
   let rotations=shared.get(g);
   if(!rotations){rotations=new Map();shared.set(g,rotations)}
   const k=Array.from(p.matrix.elements).slice(0,12).join(',');
   let task=rotations.get(k);
   if(!task){task={part:p,positions:[]};rotations.set(k,task);tasks.push(task)}
   task.positions.push(j);
  }
  let latest=-Infinity;
  function next(){
   if(disposed)return;
   if(performance.now()-latest>120||done===parts.length){
    latest=performance.now();progress(done,parts.length);
   }
   if(cursor>=tasks.length){stop();resolve(results);return}
   let count=0,faces=0,bytes=0;
   const transfers=[],seen=new Map(),batch=[],items=[];
   while(cursor<tasks.length&&count++<64&&faces<90000&&bytes<5*1024*1024){
    const task=tasks[cursor++],g=task.part.mesh.geometry;
    try{
     const pos=g.attributes.position;
     const n=(g.index||pos).count/3;
     if(n>2250000||pos.count>5200000){assign(task,{problem:'网格过大，仅核包络'});continue}
     const data=packageGeometry(task.part,transfers,seen);
     batch.push(task);items.push(data);
     faces+=n;bytes+=data.p.byteLength+(data.i?.byteLength||0);
    }catch{assign(task,{problem:'网格读取失败'})}
   }
   if(!batch.length){setTimeout(next,0);return}
   try{
    if(!worker){
     worker=new Worker(new URL('./revision-worker.js',import.meta.url),{type:'module'});
     worker.onerror=e=>{e.preventDefault?.();if(!disposed)fail('局部网格计算中断，请降低网格精度后重试。')};
     worker.onmessageerror=()=>{if(!disposed)fail('无法读取网格核对结果。')};
    }
    worker.onmessage=({data})=>{
     if(disposed)return;
     if(!Array.isArray(data)||data.length!==batch.length){fail('网格核对返回不完整。');return}
     batch.forEach((task,j)=>assign(task,data[j]));next();
    };
    worker.postMessage(items,transfers);
   }catch{fail('无法启动改版核对计算，请检查本机程序文件。')}
  }
  next();
 });
}
