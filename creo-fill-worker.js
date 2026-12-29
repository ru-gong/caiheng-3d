import {validateFill} from './creo-fill-geometry.js';
self.onmessage=({data})=>{
 try{
   const check=validateFill(data);
   self.postMessage({check,faces:data.faces},[data.faces.buffer]);
 }catch(e){self.postMessage({error:e.message||'边线检查未完成'})}
};
