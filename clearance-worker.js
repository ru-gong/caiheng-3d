import {computeClearance} from './clearance-geometry.js';

self.onmessage=({data})=>{
  try {
    const result=computeClearance(data.left,data.right,{
      ...data.options,progress:state=>self.postMessage({type:'progress',state})
    });
    self.postMessage({type:'result',result});
  }catch(e){
    self.postMessage({type:'error',message:e.message||'未能计算网格表面距离。'});
  }
};
