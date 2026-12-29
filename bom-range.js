// Range comes from the loaded model, never the spreadsheet or an old draft.
// Counts of source items are different from rendered instances. Do not add
// omitted items to a model's part count or expose source paths and branch IDs.
export function displayScope(model){
 if(!Array.isArray(model?.parts))return '';
 const n=model.parts.reduce((total,p)=>total+Number(p?.cad?.origin==='display'),0);
 return n?'含 '+n+' 项合成展示件，装机数量待核':'';
}
export function loadedScope(model){
 const s=model?.config?.scope,parts=[];
 const count=n=>Number.isSafeInteger(n)&&n>=0;
 if(s){
  const pair=count(s.included)&&count(s.selected)?' '+s.included+' / '+s.selected+' 项':'';
  parts.push((s.stepBranch?'STEP 选读':'Creo 选取范围内载入')+pair);
  if(count(s.omitted)&&s.omitted)parts.push('略过 '+s.omitted+' 项');
  if(count(s.filled)&&s.filled)parts.push('含 STEP 补面 '+s.filled+' 处');
  if(s.moduleSummary?.some(row=>row.unknown))parts.push('含未知分支');
 }
 if(count(model?.skipped)&&model.skipped)parts.push('跳过 '+model.skipped+' 个空网格');
 const display=displayScope(model);
 if(display)parts.push(display);
 return parts.join(' · ');
}
