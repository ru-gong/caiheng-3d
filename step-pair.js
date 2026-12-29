import {nativeHost} from './step-native.js';
import {esc} from './ui.js';
const fail=m=>{throw new Error(m)};
const finite=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(v=>Number.isFinite(v)&&Math.abs(v)<1e11);
const f=(n,d=5)=>Number(n.toFixed(d)).toString();
const mm=n=>n>0&&n<1e-5?'小于 0.00001 mm':f(n)+' mm';
const problems={
 MEMBER:'无法匹配所选实例。',LIMIT:'曲面复核超过了零件面数、计算量或文件大小限制。',
 READ:'原图未读完。',INVALID:'完整修复后的边界未通过曲面有效性检查。',TRANSFER:'未能完整恢复装配。',
 SECTION:'无法可靠判断两件的交线。',SOLVE:'曲面求解未收敛。',EXTERNAL:'复核仅适用于不含外链的 STEP。',KERNEL:'曲面求解中断。'
};
export function canMeasureStep(m,parts,location){
 if(!nativeHost(location)||m?.config?.format!=='STEP'||!m.hash||m.skipped||!Array.isArray(parts)||
   !parts.length||parts.length>32||new Set(parts).size!==parts.length||!parts.every(p=>p&&m.parts[p.id]===p))return false;
 if(m.config.demo)return m.parts.length===32&&m.config.url==='./assets/drive.step';
 return !!(m.config.file&&m.engine==='occt79.2'&&m.native&&!m.native.missing&&
   parts.every(p=>p.cad?.faces>0&&Number.isInteger(p.cad.faces)&&p.cad.faces<=10000&&!p.cad.missing&&Number.isInteger(p.stepPrototype))&&
   parts.reduce((n,p)=>n+p.cad.faces,0)<=20000);
}
export function availableStepPair(m,a,b,location){
 return canMeasureStep(m,[a,b],location)&&(m.config.demo||
   (a.cad.faces<=5000&&b.cad.faces<=5000&&a.cad.faces*b.cad.faces<=2500000));
}
 const mismatch='曲面与当前装配的实例、位置或外形未对应。请用本机完整修复重新打开，核对原件后再试。';
 const invalid='未获得完整且一致的几何结果。';
function checkSummary(m,s){
 if(!s||s.version!==1||s.count!==m.parts.length||s.unique!==(m.config.demo?21:m.originalCount)||
   !Number.isSafeInteger(s.declared)||s.declared!==(m.config.demo?570:m.native.declaredFaces))fail(mismatch);
}
export class StepVolumeMismatch extends Error {
 constructor(p,v){
   const original=p.cad.volume, verified=v.volume;
   const name=String(p.name||p.raw||'未命名').slice(0,88);
   const delta=100*Math.abs(original/verified-1);
   super('#'+p.id+' '+name+' 两次实体积分相差 '+delta.toFixed(4)+'%（复核提醒值 0.2%）。本次复核已暂停。请用受控原图确认实体体积和版本。');
   this.part=p;this.original=original;this.verified=verified;this.delta=delta;
 }
}
function checkMember(m,p,v,s,point=null){
   if(!v||p.id!==v.id||m.parts[v.id]!==p||!finite(v.matrix,16)||!finite(v.box,6)||
      !Number.isSafeInteger(v.faces)||v.faces<=0||!Number.isSafeInteger(v.prototype)||v.prototype<0||v.prototype>=s.unique||
      typeof v.name!=='string'||typeof v.solid!=='boolean'||![v.area,v.tolerance,v.volume].every(k=>Number.isFinite(k)&&k>=0))fail(mismatch);
   if(m.config.demo){
     if(!v.solid||v.name.trim()!==p.raw.trim())fail(mismatch);
   }else{
     if(p.stepPrototype!==v.prototype||p.cad.original!==v.faces||p.cad.faces!==v.faces||p.cad.kind!==(v.solid?'solid':'surface')||
       v.matrix.some((x,i)=>Math.abs(x-p.matrix.elements[i])>1e-6))fail(mismatch);
     if(v.name.trim()&&p.raw.trim()!==v.name.trim()&&!/^(?:SOLID|SHELL|COMPOUND|MANIFOLD_SOLID_BREP|NONE|BODY|PART)(?:[\s_#-]*\d+)?$/i.test(v.name.trim()))fail(mismatch);
   }
   const bb=[...p.box.min.toArray(),...p.box.max.toArray()];
   const slack=(m.config.demo?.4:Math.min(.45,Math.max(.012,3*m.native.chord)))+Math.max(...bb.map(Math.abs))*3e-7;
   if(!Number.isFinite(slack)||v.box.some((x,i)=>Math.abs(x-bb[i])>slack))fail(mismatch);
   if(point&&point.some((x,i)=>x<v.box[i]-.001-v.tolerance||x>v.box[i+3]+.001+v.tolerance))fail(invalid);
   // Attribute a numerical disagreement only after identity and position were verified.
   if(p.cad?.volume>0&&v.volume>0&&Math.abs(v.volume-p.cad.volume)>Math.max(.00001,.002*v.volume))throw new StepVolumeMismatch(p,v);
}
export function matchStepPair(m,{a,b},s){
 checkSummary(m,s);
 if(!finite(s.pointA,3)||!finite(s.pointB,3)||!Number.isFinite(s.distance)||s.distance<0||
    typeof s.intersection!=='boolean'||(s.intersection&&s.distance!==0)||
    Math.abs(Math.hypot(...s.pointA.map((v,i)=>v-s.pointB[i]))-s.distance)>1e-5)fail(invalid);
 checkMember(m,a,s.a,s,s.pointA);
 checkMember(m,b,s.b,s,s.pointB);
 return s;
}
export function matchStepProperties(m,parts,s){
 checkSummary(m,s);
 if(!parts.length||parts.length>32||new Set(parts).size!==parts.length||!Array.isArray(s.items)||s.items.length!==parts.length)fail(invalid);
 for(const [i,p] of parts.entries()){
   const row=s.items[i];checkMember(m,p,row,s);
   if(!(row.area>0)||row.solid&&!(row.volume>0)||!row.solid&&row.volume!==0)fail(invalid);
 }
 return s.items;
}
async function requestCheck(m,parts,header,signal){
 const body=m.config.demo?await (await fetch('./assets/drive.step',{mode:'same-origin',redirect:'error',cache:'no-store',signal})).blob():m.config.file;
 const response=await fetch('/.caiheng-step',{mode:'same-origin',redirect:'error',cache:'no-store',credentials:'omit',signal,
   method:'POST',body,headers:{'Content-Type':'application/octet-stream',[header]:parts.map(p=>p.id).join(','),'X-Caiheng-Step':'1','X-Caiheng-Detail':'normal'}});
 if(response.status===503)fail('本机内核正在读图或积分，完成后请重试。');
 if(!response.ok||response.headers.get(header)!=='1')fail('请用新版离线启动器打开查看器，再核对所选零件。');
 if(response.headers.get('X-Caiheng-Source')!==m.hash)fail('原始 STEP 文件已变动或无法核验同一版本。请重新打开。');
 const data=await response.json();
 if(data?.error)fail(problems[data.error]||problems.KERNEL);
 return data;
}
export async function verifyPair(m,input,signal){
 const {a,b}=input;
 if(!availableStepPair(m,a,b))fail('此图不支持 STEP 曲面复核。');
 return matchStepPair(m,input,await requestCheck(m,[a,b],'X-Caiheng-Pair',signal));
}
export async function verifyProperties(m,parts,signal){
 if(!canMeasureStep(m,parts))fail('无法核对当前选择，请按组选择 1 到 32 件已完整读取的 STEP 零件。');
 return matchStepProperties(m,parts,await requestCheck(m,parts,'X-Caiheng-Properties',signal));
}
// Co-directional budget for discussion. No assumptions for unentered values.
export function budget(distance,raw){
 if(!Number.isFinite(distance)||distance<=0||!Array.isArray(raw)||raw.length!==5||
    !raw.every(s=>typeof s==='string'&&/^(?:\d{1,6}(?:\.\d{1,6})?|\.\d{1,6})$/.test(s)))return null;
 const [a,b,coatA,coatB,want]=raw.map(Number);
 const loss=a+b+(coatA+coatB)/1000;
 const remaining=distance-loss;
 const margin=remaining-want;
 return {loss,remaining,margin,uncertain:Math.abs(margin)<1e-7};
}
const fields=['A 侧不利偏差 · mm','B 侧不利偏差 · mm','A 净增厚 · μm','B 净增厚 · μm','要求最小间隙 · mm'];
export function openStepPair(model,input,{locate,reopen,notify,onDispute}){
 const {a,b}=input;
 const d=document.createElement('dialog');
 d.className='verifyPair';d.setAttribute('aria-labelledby','vpTitle');
 d.innerHTML='<header><div><h2 id="vpTitle">STEP 曲面复核</h2><small></small></div><button data-stop aria-label="关闭曲面复核">×</button></header>'+
  '<section><div role="status">用本机内核按原装配重新读取 STEP，核对实例、位置和曲面…</div></section>'+
  '<footer><button class="outlined" data-back>返回网格测量</button><button class="primary" data-go disabled>剖开看最近处</button></footer>';
 const $=s=>d.querySelector(s);
 $('small').textContent=a.name+'　/　'+b.name;
 const token=new AbortController(),start=performance.now();
 const timeout=setTimeout(()=>token.abort(),235000);
 const stop=()=>{clearTimeout(timeout);token.abort();d.remove()};
 d.onclose=stop;d.oncancel=stop;$('[data-stop]').onclick=stop;
 $('[data-back]').onclick=()=>{stop();reopen()};
 document.body.append(d);d.showModal();
 const s=$('section');
 function render(result){
   const t=result,diff=t.distance-input.distance;
   const tol=t.a.tolerance+t.b.tolerance;
   const gap=t.distance<=tol||input.distance===0||Math.abs(diff)>.02;
   const dims=(p)=>p.map(v=>f(v,4)).join('，');
   const prop=(part,side)=>'<tr><th>'+side+' · '+(part.solid?'实体':'曲面')+'</th><td>'+part.faces+'</td><td>'+(part.area?f(part.area/100,4):'—')+'</td><td>'+(part.volume?f(part.volume/1000,5):'—')+'</td></tr>';
   s.innerHTML='<div class="vpResults">'+[['曲面最短距离',mm(t.distance)],['网格读数',mm(input.distance)],['曲面减网格',(diff>0?'+':'')+f(diff,6)+' mm']].map(([k,v])=>'<div><span>'+k+'</span><strong>'+v+'</strong></div>').join('')+'</div>'+
    '<p class="vpNote'+(gap?' attention':'')+'">'+(t.intersection?'曲面有公共点，接触和实际穿透需另查。':t.distance<=tol?'读数处于两件几何容差和以内，需按原件复核。':input.distance===0?'网格与曲面判读不同，请在设计软件中核对加工余量和离散误差。':Math.abs(diff)>.02?'两种读数相差超过 0.02 mm，标注时会同时保留两者。':'原装配位置，已匹配文件指纹、件数、实例和外形。')+
     ' 正距离仍可能存在包含。几何容差不是制造公差。</p>'+
    '<table><thead><tr><th>几何复核</th><th>面数</th><th>全表面积 cm²</th><th>实体体积 cm³</th></tr></thead><tbody>'+prop(t.a,'A')+prop(t.b,'B')+'</tbody></table>'+
    '<details><summary>最近点与原件信息</summary><p>A · '+dims(t.pointA)+' mm<br>B · '+dims(t.pointB)+' mm<br>边、面和顶点的最大几何容差　A '+f(t.a.tolerance,8)+' mm　B '+f(t.b.tolerance,8)+' mm</p><p>独立读取 STEP，按完整拓扑修复和曲面边界计算。未自动改动重量或价格。全表面积包含内腔，不等同于实际处理面积。'+(model.config.scope?'此次只复核选读片段，需回完整装配核对。':'')+'</p></details>'+
    (t.distance>tol?'<details class="vpBudget"><summary>间隙余量试算 · 加上偏差和处理增厚</summary><p>只适用于这两处表面沿同一法向相向移动。按单侧填净变化，已含在模型或公差内的厚度不要重复扣减，不适用时填 0。</p><div>'+fields.map(k=>'<label>'+k+'<input maxlength="14" inputmode="decimal" autocomplete="off"></label>').join('')+'</div><output>五项填写完整后计算。输入仅在当前窗口使用。</output></details>':'')+
    '<small>本机 OCCT 7.9.3　·　'+f((performance.now()-start)/1000,2)+' 秒　·　供询价讨论，关键配合以受控尺寸图及检测为准</small>';
   const rawInputs=[...s.querySelectorAll('input')];
   let note='';
   s.oninput=()=>{
     const raw=rawInputs.map(el=>el.value.trim());
     const r=budget(t.distance,raw);
     note='';
     const out=$('output');out.className='';
     if(!r){out.textContent='请逐项填写非负数字，最多六位小数。';return}
     const flag=r.uncertain?'临界，需复核':r.margin<0?'余量不足':'有剩余余量';
     out.textContent=flag+'　·　合计减小 '+f(r.loss,6)+' mm　·　剩余 '+f(r.remaining,6)+' mm　·　距最低要求 '+f(r.margin,6)+' mm';
     if(r.margin<tol)out.className='attention';
     note='单向试算。A / B 不利偏差 '+raw[0]+' / '+raw[1]+' mm，另增厚 '+raw[2]+' / '+raw[3]+' μm，要求 ≥ '+raw[4]+' mm，试算剩余 '+f(r.remaining,6)+' mm，距最低要求 '+f(r.margin,6)+' mm（'+flag+'）。';
   };
   $('[data-go]').disabled=false;
   $('[data-go]').onclick=()=>{
     stop();
     locate({a,b,pointA:t.pointA,pointB:t.pointB,distance:t.distance,stepEvidence:{mesh:input.distance,note,intersection:t.intersection,tol}});
     if(note)notify('点“记入评审”可保留间隙试算假设');
   };
 }
 verifyPair(model,input,token.signal).then(data=>{
   if(d.isConnected)render(data);
 }).catch(e=>{
   if(!d.isConnected)return;
   if(!token.signal.aborted&&e instanceof StepVolumeMismatch)onDispute?.(model,e);
   s.innerHTML='<h3>暂未得到可核对的曲面距离</h3><p>'+esc(token.signal.aborted?'复核超过时限，请按需打开两个零件后重试。':e?.message||'曲面复核失败。')+'</p><p>已保留原网格测量。不能将其作为实体公差结论。</p>';
 }).finally(()=>clearTimeout(timeout));
}

