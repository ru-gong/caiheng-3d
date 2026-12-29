import {solveStock} from './stock-geometry.js';

self.onmessage=async({data})=>{
  try {
    const result=await solveStock(data.input,{
      axis:data.axis,onlyAxis:data.onlyAxis,
      progress:(done,total,label)=>self.postMessage({type:'progress',done,total,label}),
      yieldControl:()=>Promise.resolve()
    });
    self.postMessage({type:'complete',result});
  } catch(error) {
    self.postMessage({type:'error',message:error.message||'当前零件无法计算毛坯。'});
  }
};
