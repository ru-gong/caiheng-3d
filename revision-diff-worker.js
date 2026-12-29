import {compareGeometry} from './revision-diff.js';

if(typeof self!=='undefined'&&typeof document==='undefined'){
 self.onmessage=({data})=>{
  try{
   let last=-1;
   const result=compareGeometry(data,(value,message)=>{
    if(value<1&&value-last<.012)return;
    last=value;self.postMessage({type:'progress',value,message});
   });
   const transfers=[];
   for(const side of [result.old,result.now])for(const item of side){
    for(const key of ['vertex','face','center','faceArea'])transfers.push(item[key].buffer);
   }
   self.postMessage({type:'result',result},transfers);
  }catch(e){self.postMessage({type:'error',message:e?.message||'比较未完成，请缩小范围后重试。'})}
 };
}
