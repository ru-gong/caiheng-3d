import {audit,crossover} from './offer-engine.js';

self.onmessage=({data:{book,index,end}})=>{
 try{
  const result=crossover(audit(book,book.offers[book.base]),audit(book,book.offers[index]),end);
  self.postMessage({result});
 }catch(error){self.postMessage({error:error.message||'无法完成回本扫描。'})}
};
