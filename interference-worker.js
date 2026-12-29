import {sampleInterferences} from './interference-geometry.js';
self.onmessage=async({data})=>{
  try{
    const result=await sampleInterferences(data,done=>self.postMessage({type:'progress',done}));
    self.postMessage({type:'result',result});
  }catch{self.postMessage({type:'error'});}
};
