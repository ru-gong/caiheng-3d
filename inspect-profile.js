import {measureMesh} from './procurement-geometry.js';
import {materials} from './procurement-cost.js';
import {profileIssue,meterMass} from './inspect-contours.js';

const fmt=(n,d=3)=>String(+n.toFixed(d));
const failure='无法核对网格闭合性，请用原始实体或简化后的单件重试。';

// Only called on explicit request. A cut through an uncapped tube also
// produces closed loops, so require the solid check used in procurement.
async function solidIssue(part,signal) {
  const g=part.mesh.geometry,attr=g.getAttribute('position');
  if(!attr||attr.itemSize!==3||attr.normalized||attr.isInterleavedBufferAttribute||
    attr.count>1500000||g.index?.count>4500000)return failure;
  const item={p:attr.array,i:g.index?.array,m:(part.matrix||part.mesh.matrixWorld).elements};
  if((item.i?.length??item.p.length/3)<=45000&&attr.count<=45000) {
    try{return measureMesh(item).problem;}catch{return failure;}
  }
  if(typeof Worker!=='function')return failure;
  return new Promise(resolve=>{
    let worker,timer;
    const finish=issue=>{
      clearTimeout(timer);
      worker?.terminate();signal?.removeEventListener('abort',abort);
      resolve(issue);
    };
    const abort=()=>finish(failure);
    try {
      worker=new Worker(new URL('./procurement-worker.js',import.meta.url),{type:'module'});
      worker.onmessage=({data})=>finish(data?.results?.[0]?.problem??failure);
      worker.onerror=e=>{e.preventDefault();finish(failure);};
      worker.onmessageerror=abort;
      signal?.addEventListener('abort',abort,{once:true});
      timer=setTimeout(abort,30000);
      // A part may be a subarray of the whole assembly. Transfer copies of
      // exactly this part without detaching the viewer's drawing buffers.
      const p=item.p.slice(),i=item.i?.slice();
      worker.postMessage({task:'measure',items:[{...item,p,i}]},i?[p.buffer,i.buffer]:[p.buffer]);
    }catch{finish(failure);}
  });
}

export async function checkProfile(data,exploded=false,signal) {
  if(signal?.aborted)return null;
  const error=profileIssue(data,exploded);
  if(error)return {error};
  const {part,area}=data.paths[0];
  const issue=await solidIssue(part,signal);
  if(signal?.aborted)return null;
  if(issue)return {error:issue+'。请用闭合的单件实体核对米重。'};
  return {part,area,normal:data.section.frame.n.toArray()};
}

export function profileBar(el,{name,exploded,transfer}) {
  el.innerHTML=`<div data-ip="status" role="status"></div>
    <div class="iq-profile" data-ip="form" hidden>
      <select aria-label="材料参考密度" data-ip="material"><option value="">选材料或手填密度</option></select>
      <label>密度 <input type="number" aria-label="密度，克每立方厘米" step="any" min="0.000001" max="100" data-ip="density"> g/cm³</label>
      <label class="iq-checkbox"><input type="checkbox" data-ip="check">已确认垂直型材轴线、位于未加工等截面段</label>
      <strong data-ip="mass" aria-live="polite"></strong>
      <button data-ip="transfer" class="iq-primary">带入核价</button>
    </div>`;
  const $=key=>el.querySelector('[data-ip="'+key+'"]');
  const material=$('material'),density=$('density'),check=$('check');
  for(const [key,[label]] of Object.entries(materials))material.add(new Option(label,key));
  $('transfer').hidden=!transfer;
  let ready=null,pending;
  function update() {
    const kg=ready&&meterMass(ready.area,density.valueAsNumber);
    $('mass').textContent=!density.value?'待填密度':!kg?'密度超出范围':!check.checked?'待确认正截面':
      '约 '+(kg<.000001?kg.toPrecision(3):fmt(kg,6))+' kg/m';
    $('transfer').disabled=!kg||!check.checked;
  }
  material.onchange=()=>{
    density.value=materials[material.value]?.[1]??'';
    if(material.value==='custom')density.focus();
    update();
  };
  density.oninput=()=>{material.value='custom';update();};
  check.onchange=update;
  $('transfer').onclick=()=>{
    if(transfer&&ready&&check.checked&&meterMass(ready.area,density.valueAsNumber))
      transfer({...ready,name,density:density.valueAsNumber});
  };
  function clear() {
    pending?.abort();ready=null;pending=null;
    el.hidden=true;$('form').hidden=true;
    material.value='';density.value='';check.checked=false;$('transfer').disabled=true;
  }
  async function show(data) {
    clear();el.hidden=false;
    const task=new AbortController();pending=task;
    $('status').textContent='正在核对网格和截面方向…';
    const result=await checkProfile(data,exploded,task.signal);
    if(!result||pending!==task)return;
    if(result.error){$('status').textContent=result.error;return;}
    ready=result;
    $('status').textContent='截面积 '+fmt(ready.area,5)+' mm² · 法向 XYZ ('+
      ready.normal.map(v=>fmt(v,4)).join(', ')+') · 截面积 × 密度 ÷ 1,000。请按实际牌号复核密度，未计锯缝和损耗。';
    $('form').hidden=false;update();
  }
  return {show,clear};
}
