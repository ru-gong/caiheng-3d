import {verifyStock,stockVolume} from './stock-geometry.js';

// Quantities never trust a proposed volume or price. Validate all vertices
// against the basis and dimensions from the same selected instance.
export function stockSnapshot(part,proposal){
 if(!verifyStock(part,proposal)||proposal.size.some(v=>v>1e9))throw Error('毛坯方向或尺寸不能覆盖原件，请重新选择摆向。');
 const {kind,size,core,axis,basis,center,allowance}=proposal;
 return {kind,size:[...size],core:[...core],axis:[...axis],basis:basis.map(v=>[...v]),
    center:[...center],allowance:[...allowance],crossStep:proposal.crossStep??.001,lengthStep:proposal.lengthStep??.001};
}
export function restoreStocks(data,parts,choices){
 const stock=new Map();
 if(data===undefined)return stock;
 if(!Array.isArray(data)||data.length>choices.size)throw Error('毛坯方案与当前零件不符。');
 for(const row of data){
   if(!Array.isArray(row)||row.length!==2||!Number.isSafeInteger(row[0]))throw Error('毛坯来源记录异常。');
   const [id,q]=row,part=parts[id],s=choices.get(String(id))?.scenarios.get('cnc');
   if(!part||part.id!==id||!s||stock.has(String(id)))throw Error('底稿的毛坯与 CNC 方案未对应。');
   stock.set(String(id),stockSnapshot(part,q));
 }
 return stock;
}
export function stockNote(stock){
 const rounded=(v,k=3)=>Number(v.toFixed(k)).toString();
 const round=stock.kind==='round';
 const dims=size=>round?'Ø '+rounded(size[0])+' × '+rounded(size[2]):size.map(n=>rounded(n)).join(' × ');
 return [[round?'定向圆棒 · 直径 × 长':'定向矩形坯 · U × V × W',dims(stock.size)+' mm'],
    ['单边最小余量'+(round?' · 径向 / 端面':''),(round?[stock.allowance[0],stock.allowance[2]]:stock.allowance).map(n=>rounded(n,5)).join(' / ')+' mm'],
    ['向上进位 · 横向 / 长度',(stock.crossStep??.001)+' / '+(stock.lengthStep??.001)+' mm'],
    [round?'棒料轴向':'毛坯 W 方向',stock.axis.map(n=>rounded(n,5)).join(', ')],
    ...(!round?[['毛坯 U 方向',stock.basis[0].map(n=>rounded(n,5)).join(', ')]]:[])];
}
export function barSeed(fit,density){
 if(!fit||fit.kind!=='round')return null;
 const {size,core}=fit;
 const section=stockVolume('round',[size[0],size[0],1]);
 return {length:size[2],kgm:section&&density>0?section*density/1000:null,
   diameter:size[0],coreLength:core[2]};
}
