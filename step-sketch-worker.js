import {quickOutline} from './step-sketch.js';

self.onmessage=async({data:file})=>{
 try{
   if(!(file instanceof Blob)||file.size>640*1024*1024)throw Error();
   const {vertices,info}=quickOutline(new Uint8Array(await file.arrayBuffer()));
   self.postMessage({vertices,info},[vertices.buffer]);
 }catch{self.postMessage(null)}
};
