import {measureMesh} from './procurement-geometry.js';
import {samePlace} from './model-quality.js';
import {tolerance} from './volume-control.js';

export const areaSources={integral:'原件曲面积分',recorded:'原图记录',mesh:'网格估算',manual:'手填全表面',hold:'待复核',conflict:'面积冲突'};
const positive=v=>Number.isFinite(v)&&v>0;
const missing='未取得完整网格';
const tooLarge='网格超出本机核对容量，请按受控图纸补面积';
const abort=()=>new DOMException('停止核对面积','AbortError');
const wait=()=>new Promise(resolve=>setTimeout(resolve,0));
const check=signal=>{if(signal?.aborted)throw abort();};

// Only closed, coherent meshes may contribute automatically. The same 2%
// screening band as volume-control is a prompt for review, not a tolerance.
// CAD fields, when present, are already per occurrence and in assembled mm².
export function areaEvidence(cad,geo){
  const mesh=positive(geo?.area)?geo.area:null;
  const surface=cad?.kind==='surface';
  const integral=!surface&&positive(cad?.area)?cad.area:null;
  const recorded=!surface&&positive(cad?.recordedArea)?cad.recordedArea:null;
  const checks=[];
  for(const [a,b,tag] of [[mesh,integral,'网格 / 积分'],[mesh,recorded,'网格 / 原图'],[integral,recorded,'积分 / 原图']])
    if(a&&b)checks.push({tag,delta:(a-b)/b});
  const spread=checks.length?Math.max(...checks.map(c=>Math.abs(c.delta))):null;
  const issue=
    cad?.origin==='display'?'合成展示件，处理面积须按原图复核':
    cad?.missing?'导入缺面':
    cad?.original!=null&&cad.original!==cad.faces?'导入面数有变化':
    surface?'曲面仅供参考':
    cad?.reviewVolume?'两次实体积分不一致，原件几何待核':
    cad?.areaHold?'原件面积复核未通过，网格与积分偏差超过 2%':
    geo?.problem||(!mesh?missing:
    cad?.area!=null&&cad.area!==0&&!integral||cad?.recordedArea!=null&&cad.recordedArea!==0&&!recorded?'原件面积字段无效':
    integral&&cad?.areaError!=null&&(!Number.isFinite(cad.areaError)||cad.areaError<0||cad.areaError>.01)?'原件面积积分误差待核':
    spread>tolerance+1e-12?'面积偏差超过 2%':
    geo.degenerate>0&&(!geo.tris||geo.degenerate>geo.tris*.01)?'退化面较多':'');
  const warnings=[];
  if(geo?.degenerate)warnings.push('退化片 '+geo.degenerate);
  if(cad?.pending)warnings.push('原件核对中');
  if(cad?.detail==='compact')warnings.push('轻量网格');
  if(cad?.origin==='step-supplement')warnings.push('配套 STEP 补面');
  if(cad?.recordedArea===0||cad?.area===0)warnings.push('有原件面积未取得');
  const source=issue?'hold':integral?'integral':recorded?'recorded':'mesh';
  const conflict=!!cad?.reviewVolume||!!cad?.areaHold||spread>tolerance+1e-12;
  return {mesh,integral,recorded,checks,spread,issue,warnings,source,conflict,mm2:issue?null:integral||recorded||mesh};
}
export function assess(parts,measurements,model){
  const overlap=samePlace(parts);
  const facts=parts.map((p,i)=>{
    const f=areaEvidence(p.cad,measurements[i]);
    const hidden=p.mesh?.visible===false||p.visible===false,duplicate=overlap.has(p);
    if(hidden)f.warnings.push('隐藏选件');
    if(duplicate)f.warnings.push('疑似同位');
    return {...f,id:p.id,hidden,duplicate};
  });
  const warnings=[];
  const scope=model?.config?.scope;
  if(scope||model?.skipped||model?.native?.missing)
    warnings.push('当前模型有选读、缺面或省略项。只统计已选实例，请另核未载入件。');
  const hidden=facts.filter(f=>f.hidden).length,duplicates=facts.filter(f=>f.duplicate).length;
  if(hidden)warnings.push('选件含 '+hidden+' 个隐藏实例，仍逐件计入。');
  if(duplicates)warnings.push(duplicates+' 个实例疑似同位，按独立件保留，请排除重复计价。');
  if(new Set(parts.map(p=>p.cad?.material?.trim?.()).filter(Boolean)).size>1)
    warnings.push('原件材料标记不同，请确认能否同批同色处理。');
  const stepHint=model?.config?.format==='STEP'&&facts.some((f,i)=>!f.integral&&parts[i].cad?.kind!=='surface');
  return {facts,warnings,hidden,duplicates,stepHint};
}
function taskOf(part){
  const g=part.mesh?.geometry,a=g?.attributes?.position,index=g?.index;
  const m=Array.from(part.matrix?.elements??[]);
  if(!a?.count||a.itemSize!==3||!Number.isSafeInteger(a.count)||m.length!==16||!m.every(Number.isFinite)||
      m[3]!==0||m[7]!==0||m[11]!==0||m[15]!==1)throw Error(missing);
  const count=index?.count??a.count;
  if(!Number.isSafeInteger(count)||count<=0||count%3||index&&(index.itemSize!==1||index.normalized||
      !index.array||index.isInterleavedBufferAttribute||index.array.length!==count))throw Error(missing);
  if(g.drawRange&&(g.drawRange.start!==0||!(g.drawRange.count>=count)))throw Error('网格仅有局部绘制范围');
  // Translation (including explode displacement) cannot affect area. Remove
  // original translation before subtracting nearly coincident large positions.
  m[12]=m[13]=m[14]=0;
  const key=m.slice(0,12).join(',');
  const tris=count/3;
  const memory=(globalThis.navigator?.deviceMemory||8)<=4?64:135;
  if(95*a.count+15*count>memory*1048576)throw Error(tooLarge);
  return {g,key,a,index,m,tris};
}
function item(task,copy){
  const {a,index,m}=task;
  let p;
  if(!a.isInterleavedBufferAttribute&&!a.normalized&&!a.isFloat16BufferAttribute&&
      ArrayBuffer.isView(a.array)&&a.array.length===a.count*3){
    p=copy?a.array.slice():a.array;
  }else{
    p=new Float64Array(a.count*3);
    for(let k=0;k<a.count;k++){
      p[k*3]=a.getX(k);p[k*3+1]=a.getY(k);p[k*3+2]=a.getZ(k);
    }
  }
  const i=index?(copy?index.array.slice():index.array):null;
  if(i)for(let k=0;k<i.length;k++)if(!Number.isInteger(i[k])||i[k]<0||i[k]>=a.count)throw Error(missing);
  return {p,i,m};
}
function workerMeasure(worker,task,signal){
  return new Promise((resolve,reject)=>{
    check(signal);
    const failed=()=>finish(reject,Error('后台面积核算未完成'));
    const cancel=()=>finish(reject,abort());
    function finish(callback,value){
      clearTimeout(timer);signal?.removeEventListener('abort',cancel);
      worker.onerror=worker.onmessageerror=worker.onmessage=null;
      callback(value);
    }
    const timer=setTimeout(failed,20000);
    signal?.addEventListener('abort',cancel,{once:true});
    worker.onerror=e=>{e.preventDefault?.();failed();};
    worker.onmessageerror=failed;
    worker.onmessage=({data})=>data?.results?.length===1?finish(resolve,data.results[0]):failed();
    try{
      // Never transfer or clone the entire source assembly behind a subarray.
      const data=item(task,true),transfer=[data.p.buffer];
      if(data.i)transfer.push(data.i.buffer);
      worker.postMessage({task:'measure',items:[data]},transfer);
    }catch(e){finish(reject,e);}
  });
}
export async function measureCoating(parts,{signal,progress=()=>{}}={}){
  check(signal);
  const results=[],cache=new WeakMap();
  let worker,last=performance.now(),work=0;
  const offload=typeof Worker==='function';
  try{
    for(const p of parts){
      check(signal);
      let measurement;
      try{
        const task=taskOf(p);
        if(!cache.has(task.g))cache.set(task.g,new Map());
        const poses=cache.get(task.g);
        measurement=poses.get(task.key);
        if(!measurement){
          const big=task.tris>12000||task.a.count>36000;
          work+=task.tris+task.a.count/3;
          if(work>8000000)measurement={problem:'本组网格过大，请缩小范围'};
          else if(big&&offload){
            try{
              worker??=new Worker(new URL('./procurement-worker.js',import.meta.url),{type:'module'});
              measurement=await workerMeasure(worker,task,signal);
            }catch{
              worker?.terminate();worker=null;check(signal);
              measurement={problem:'后台面积核对未完成，请重试或手填依据'};
            }
          }else if(big)measurement={problem:'此网格需要后台核对，请启用本机工作线程或手填依据'};
          else measurement=measureMesh(item(task,false));
          measurement={...measurement,tris:task.tris};
          poses.set(task.key,measurement);
        }
      }catch(error){
        check(signal);
        measurement={problem:[tooLarge,missing,'网格仅有局部绘制范围'].includes(error.message)?error.message:missing};
      }
      results.push(measurement);
      if(performance.now()-last>=12){
        progress(results.length,parts.length);
        await wait();last=performance.now();
      }
    }
    check(signal);progress(parts.length,parts.length);check(signal);return results;
  }finally{worker?.terminate();}
}
