import {planParallelStep,stepLanes} from './step-parallel-split.js';
import {createStepMerger,buffersOf} from './step-parallel-merge.js';

// Own the graph and assembly in one worker so the viewer never runs a full
// file scan, triangulation or index remap on the interaction thread.
let plan,merge,slots,done=0,repairNotice=false,stop=false;
const next=new Map();
function fallback(){
  if(!stop){stop=true;self.postMessage({type:'fallback'});}
}
function send(id){
  if(stop)return;
  try {
    const job=slots[id],buffer=plan.build(job);
    self.postMessage({type:'run',id,buffer,params:job.params,solids:job.solids.length,
      total:job.items.length},[buffer]);
  } catch {fallback();}
}
function progress(message){self.postMessage({type:'progress',message});}
self.onmessage=({data})=>{
  if(stop)return;
  try{
    if(data.type==='start'){
      plan=planParallelStep(data.buffer,{workers:data.workers,detail:!!data.detail});
      if(!plan)return fallback();
      merge=createStepMerger(plan);
      slots=plan.jobs.slice();
      progress('正在并行解析 STEP · 0 / '+slots.length+' 组');
      // Avoid simultaneous cold initialization of all WASM heaps.
      const lanes=stepLanes(plan);
      lanes.forEach((lane,i)=>{
        for(let j=1;j<lane.length;j++)next.set(lane[j-1],lane[j]);
        setTimeout(()=>send(lane[0]),i*120);
      });
      return;
    }
    const id=data.id,job=slots[id];
    if(data.type!=='chunk'||!job)return fallback();
    const missing=merge.accept(job,data.result);
    if(missing.length&&job.retry<3){
      if(!repairNotice){progress('正在加细重试未生成网格的小曲面…');repairNotice=true;}
      slots[id]=plan.retry(missing,job.retry+1);send(id);return;
    }
    slots[id]=null;done++;
    self.postMessage({type:'release',id});
    if(next.has(id))setTimeout(()=>send(next.get(id)),140);
    if(done!==slots.length){
      progress('正在并行解析 STEP · '+done+' / '+slots.length+' 组');return;
    }
    progress('正在核对共用面和原始组件顺序…');
    const result=merge.finish();
    // A difficult isolated face may still be handled differently in the
    // source assembly. Keep the serial reader authoritative in this case.
    if(result.skipped||result.meshes.length!==plan.originalCount)return fallback();
    self.postMessage(result,buffersOf(result));
    stop=true;
  } catch {fallback();}
};
