import {scanStations,stationInput} from './station-geometry.js';

function startWorker(input,normal,{count,signal,progress}) {
  return new Promise((resolve,reject)=>{
    let worker,timer,seq=0,pending=null,ended=false,loaded=false;
    function dispose(){
      if(ended)return;
      ended=true;clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
      worker?.terminate();
      pending?.resolve(null);pending=null;
    }
    function abort(){dispose();resolve(null);}
    function fallback(){dispose();resolve(false);}
    function section(index) {
      if(ended)return Promise.resolve(null);
      pending?.resolve(null);
      return new Promise(resolve=>{
        pending={resolve,seq:++seq};
        try{worker.postMessage({type:'section',index,seq});}
        catch{dispose();}
      });
    }
    try {
      worker=new Worker(new URL('./station-worker.js',import.meta.url),{type:'module'});
      worker.onerror=e=>{e.preventDefault();fallback();};
      worker.onmessageerror=fallback;
      worker.onmessage=({data})=>{
        if(ended)return;
        if(data.type==='progress')progress(data.fraction,data.label);
        else if(data.type==='ready') {
          loaded=true;clearTimeout(timer);
          resolve({report:data.report,section,dispose});
        } else if(data.type==='section'){
          if(pending?.seq===data.seq){pending.resolve(data.lines);pending=null;}
        } else if(data.type==='error'){
          dispose();
          if(!loaded)reject(Error(data.message));
        }
      };
      signal?.addEventListener('abort',abort,{once:true});
      timer=setTimeout(fallback,45000);
      const p=input.p.slice(),i=input.i?.slice(),m=input.m;
      worker.postMessage({type:'load',input:{p,i,m},normal,count},i?[p.buffer,i.buffer]:[p.buffer]);
    }catch{fallback();}
  });
}

// Transfer one part only. The worker stays alive solely to supply the selected
// outline; storing every contour of a large series could exhaust browser memory.
export async function analyzeStations(part,normal,{count=81,signal,progress=()=>{}}={}) {
  if(signal?.aborted)return null;
  const input=stationInput(part);
  if(typeof Worker==='function') {
    const result=await startWorker(input,normal,{count,signal,progress});
    if(result!==false||signal?.aborted)return result||null;
  }
  if(input.p.length>195000||(input.i?.length??0)>270000)
    throw Error('浏览器无法启动后台计算。请使用普通精度的小件，或检查前端依赖后重启服务。');
  const result=await scanStations(input,normal,{count,progress,cancelled:()=>!!signal?.aborted});
  if(!result||signal?.aborted)return null;
  let disposed=false;
  return {report:{...result.report,fallback:true},section:index=>disposed||signal?.aborted?null:result.section(index),
    dispose:()=>{disposed=true;}};
}
