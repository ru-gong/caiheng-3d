// The drawing binding and part order live in review.js. Keep drafts as typed,
// including partial numbers. Areas and totals are always re-read/recalculated.
export const processes={anodize:'阳极氧化',paint:'喷涂',plate:'电镀'};
export const choices={
  unit:{sqm:'元 / m²',dm:'元 / dm²',piece:'元 / 件'},
  areaBasis:{net:'按实做面积',full:'按全表面'},
  bill:{goods:'按合格交付件',starts:'按首次投入件'},
  taxMode:{net:'均为未税',gross:'均为含税'},
  rackMode:{pending:'装挂待核',included:'已含或不另计',pool:'各款可混挂',separate:'各行独立装挂'},
  mask:{all:'全表面',excluded:'扣除 cm²',percent:'扣除 %',net:'实做 cm²'}
};
export const unitField={sqm:'rateSqm',dm:'rateDm',piece:'ratePiece'};
export const maxRows=2048;
const maxDrafts=256,maxEntries=8192;
const limits={source:380,material:80,finish:120,shade:120,film:120,acceptance:380,
  evidence:140,code:48,note:180};
export const lengthOf=k=>Object.hasOwn(limits,k)?limits[k]:22;
export const clean=(k,v)=>String(v??'').replace(/\r\n?/gu,'\n')
  .replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu,
    ch=>ch==='\n'&&(k==='source'||k==='acceptance')?'\n':' ').slice(0,lengthOf(k));
export const rowCode=i=>'P'+String(i+1).padStart(3,'0');
export const setKey=rows=>rows.map(r=>r.id).join(',');
export const draftKey=d=>d.process+'|'+setKey(d.rows);
export function blankDraft(parts,process='anodize'){
  return {
    process,qty:'',unit:'sqm',areaBasis:'net',rateSqm:'',rateDm:'',ratePiece:'',bill:'goods',floor:'',extra:'',
    taxMode:'net',tax:'',sample:'',fixture:'',yield:'100',redo:'0',redoPrice:'',
    rackMode:'pending',capacity:'',racks:'',rackFee:'',batchFee:'',source:'',
    material:'',finish:'',shade:'',film:'',acceptance:'',refs:[],
    rows:Array.from(parts,p=>({id:p.id,count:'',full:'',evidence:'',mask:'all',excluded:'',percent:'',net:'',code:'',note:''}))
  };
}
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const sample=blankDraft([{id:0}]),draftKeys=Object.keys(sample),rowKeys=Object.keys(sample.rows[0]);
const validValue=(k,v)=>typeof v==='string'&&clean(k,v)===v&&(!Object.hasOwn(choices,k)||Object.hasOwn(choices[k],v));
const fail=()=>{throw Error('表面处理底稿含无效字段、重复行、未知零件或超出容量，原方案已保留。');};
const validID=n=>Number.isSafeInteger(n)&&n>=0;
export function orderedParts(model,selected){
  if(!model?.parts?.length||!selected?.length)throw Error('请在零件树或主图选中一件或多件，再打开表面处理询价。');
  if(!Array.isArray(selected)||selected.length>maxRows)throw Error('每组最多 '+maxRows+' 件，请按同工艺、同色的零件分组。');
  const parts=selected.slice().sort((a,b)=>a?.id-b?.id);
  if(parts.some((p,i)=>!validID(p?.id)||model.parts[p.id]!==p||p===parts[i-1]))
    throw Error('选件有重复或已不在当前图纸中，请重新选择。');
  return parts;
}
export function fits(drafts,d){
  if(drafts.has(draftKey(d)))return true;
  if(drafts.size>=maxDrafts)return false;
  let n=d.rows.length;
  for(const b of drafts.values())n+=b.rows.length;
  return n<=maxEntries;
}
export const storeDrafts=drafts=>drafts.size?structuredClone({version:1,drafts:[...drafts.values()]}):undefined;
// Change detection only. The stored reading is never a fallback for pricing.
export const areaRefs=facts=>facts.map(f=>{
  if(f.conflict)return ['conflict',null];
  const cm6=Math.round(f.mm2/100*1e6);
  return f.mm2>=.0001&&f.mm2<=1e10&&Number.isSafeInteger(cm6)?[f.source,cm6]:['hold',null];
});
export const needsIntegral=(d,facts,i)=>['integral','conflict'].includes(d.refs?.[i]?.[0])&&facts?.[i]?.source!=='integral';
function validRefs(refs,count){
  if(!Array.isArray(refs)||refs.length&&refs.length!==count)return false;
  for(const r of refs){
    if(!Array.isArray(r)||r.length!==2)return false;
    if(r[0]==='hold'||r[0]==='conflict'){if(r[1]!==null)return false;}
    else if(!['integral','recorded','mesh'].includes(r[0])||!Number.isSafeInteger(r[1])||r[1]<=0||r[1]>1e14)return false;
  }
  return true;
}
export function loadDrafts(data,parts){
  const drafts=new Map();
  if(data==null)return drafts;
  if(!exact(data,['version','drafts'])||data.version!==1||!Array.isArray(data.drafts)||
    data.drafts.length>maxDrafts||!Array.isArray(parts))fail();
  let entries=0;
  for(const record of data.drafts){
    const d=record&&typeof record==='object'&&!Array.isArray(record)?{areaBasis:'net',refs:[],...record}:null;
    if(!exact(d,draftKeys)||typeof d.process!=='string'||!Object.hasOwn(processes,d.process)||
      !draftKeys.every(k=>k==='rows'||k==='refs'||validValue(k,d[k]))||
      !Array.isArray(d.rows)||!d.rows.length||d.rows.length>maxRows||(entries+=d.rows.length)>maxEntries||
      !validRefs(d.refs,d.rows.length))fail();
    let last=-1;
    for(const r of d.rows){
      if(!exact(r,rowKeys)||!validID(r.id)||r.id<=last||parts[r.id]?.id!==r.id||
        !rowKeys.every(k=>k==='id'||validValue(k,r[k])))fail();
      last=r.id;
    }
    if(drafts.has(draftKey(d)))fail();
    drafts.set(draftKey(d),structuredClone(d));
  }
  return drafts;
}
