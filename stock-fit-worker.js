import {prepareStockPair,prepareSupplier,runStockFit,suggestStock} from './stock-fit.js';
let input,pair,supplier;
self.onmessage=({data})=>{
 const {key,opt,id}=data;
 try{
  if(data.input){input=data.input;pair=null}
  if(data.file){supplier=null;supplier=prepareSupplier(data.file)}
  if(!pair||pair.key!==key)pair=prepareStockPair(input,key);
  const pose=data.auto?suggestStock(pair,supplier,opt.req):null;
  if(pose)Object.assign(opt,{axisStock:pose.axisStock,turn:pose.turn,datum:'center',u:0,v:0,w:0});
  const result=runStockFit(pair,opt,supplier);result.pose=pose;
  if(data.geometry)for(const side of ['old','now']){
   const {v,i,changed}=pair[side];result[side].mesh={v,i,changed};
  }
  self.postMessage({id,result});
 }catch(e){self.postMessage({id,error:e.message||'请检查文件、坐标与轴向。'})}
};
