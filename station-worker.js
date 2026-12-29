import {scanStations} from './station-geometry.js';

let result=null;
self.onmessage=async({data})=>{
  try {
    if(data.type==='section'){
      const lines=result?.section(data.index)??null;
      self.postMessage({type:'section',seq:data.seq,lines},lines?[lines.buffer]:[]);
      return;
    }
    result=await scanStations(data.input,data.normal,{
      count:data.count,progress:(fraction,label)=>self.postMessage({type:'progress',fraction,label}),
      yieldControl:()=>Promise.resolve()
    });
    self.postMessage({type:'ready',report:result.report});
  }catch(error){
    self.postMessage({type:'error',message:error.message||'截面抽查未完成。'});
  }
};
