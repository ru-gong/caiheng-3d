import {readCreoJob} from './creo-reader.js';

self.onmessage=async event=>{
  const {id,job}=event.data;
  try{
    // If a browser cannot clone an immutable File as a File, use its
    // original object on the main thread instead of guessing its type.
    if(job.file?.name!==job.name || typeof job.file?.slice!=='function'){
      self.postMessage({id,fallback:true});return;
    }
    const value=await readCreoJob(job);
    const buffers=value?.positions?
      [value.positions,value.ranges,value.kinds,value.circles,value.faces].map(a=>a.buffer):[];
    self.postMessage({id,value},buffers);
  }catch(e){
    self.postMessage({id,error:e?.message||'原件读取失败。'});
  }
};

