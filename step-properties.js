import {verifyProperties,StepVolumeMismatch} from './step-pair.js';
import {qualify,tolerance} from './volume-control.js';
import {samePlace} from './model-quality.js';
import {esc} from './ui.js';
const f=(n,d=6)=>Number.isFinite(n)?(n!==0&&Math.abs(n)<10**-d?n.toExponential(3):Number(n.toFixed(d)).toString()):'—';
const positive=n=>Number.isFinite(n)&&n>0;
const sum=(a,key)=>a.reduce((s,x)=>s+x[key],0);

export function reconcileProperties(parts,properties,{meshes,density,material,manual}){
 const repeats=parts.length>1?samePlace(parts):null;
 if(!parts.length||parts.length!==properties.length||parts.length!==meshes.length)throw new Error('原件与网格数量不一致。');
 const rows=properties.map((v,i)=>{
   const p=parts[i],m=meshes[i];
   if(v.id!==p.id||!positive(v.area)||v.solid&&!positive(v.volume))throw new Error('没有取得完整的积分数据。');
   const areaError=positive(m?.area)?m.area/v.area-1:null;
   const volumeError=positive(m?.volume)&&v.solid?m.volume/v.volume-1:null;
   const check=qualify(m,p.cad);
   const blocked=!v.solid?'曲面，无实体体积':
     !m?'待核网格':check.problem||(!Number.isFinite(volumeError)||Math.abs(volumeError)>tolerance+1e-12?'体积偏差超过 2%':
     !Number.isFinite(areaError)||Math.abs(areaError)>tolerance+1e-12?'面积偏差超过 2%':'');
   return {part:p,id:p.id,name:p.name,volume:v.volume,area:v.area,solid:v.solid,faces:v.faces,
     meshVolume:m?.volume,meshArea:m?.area,volumeError,areaError,blocked};
 });
 const solids=rows.filter(v=>v.solid);
 const volume=solids.length===rows.length?sum(solids,'volume'):null;
 const area=sum(rows,'area');
 const hold=rows.filter(v=>v.blocked);
 const reason=hold.length?hold.length+' 件待核':manual?'存在手填净体积':repeats?.size?'疑似同位，核对数量':!positive(density)?'请核对材料密度':'';
 return {rows,area,volume,reason,mass:!reason&&positive(volume)?volume*density/1000:null,material,density,
   records:solids.length,hidden:parts.filter(p=>p.visible===false).length};
}

export function propertyEvidence(r){
 const rows=[
   ['原件复核','本机重新读取 STEP，核对实例和装配位置后逐件积分。按选件累加，不合并相交区域。'],
   ['积分范围',r.rows.length+' 件，实体 '+r.records+' 件'+(r.hidden?'，含隐藏 '+r.hidden+' 件':'')],
   ['几何总表面积',f(r.area/100)+' cm²，含孔壁、内腔和接触面，需确认实际处理范围'],
   ['原件积分体积',r.volume==null?'含曲面，不合计':f(r.volume/1000)+' cm³'],
   ['积分试重',r.mass==null?'暂停 · '+r.reason:f(r.mass,5)+' g，统一按 '+r.material+' · '+f(r.density)+' g/cm³']
 ];
 for(const x of r.rows)rows.push(['#'+x.id+' '+x.name.slice(0,88),x.faces+' 面 · '+f(x.area/100)+' cm² · '+(x.solid?f(x.volume/1000)+' cm³':'曲面')+(x.blocked?' · '+x.blocked:'')]);
 return {question:'请核对本组的数量、材质与重量。若按面积计费，请说明孔壁、内腔、接触面及遮蔽面如何计费，并列明每件实际计费面积和依据。',rows};
}
export function publishAreas(r){
 // Do not change the standard mass calculation or turn a failed mesh into a valid solid.
 for(const x of r.rows)if(x.solid){
   const hold=Number.isFinite(x.areaError)&&Math.abs(x.areaError)>tolerance+1e-12;
   if(hold){
     const cad={...x.part.cad,areaHold:true};
     delete cad.area;
     x.part.cad=cad;
   }else if(!x.blocked)x.part.cad={...x.part.cad,area:x.area,areaHold:false};
 }
}
// Holds live only for this drawing session. Do not overwrite the imported cache,
// silently replace the initial reading or carry over a decision to another file.
export function holdAffected(model,e){
 if(!(e instanceof StepVolumeMismatch)||model.parts[e.part.id]!==e.part)return [];
 const p=e.part;
 const affected=model.parts.filter(part=>part===p||
   Number.isInteger(p.stepPrototype)&&p.stepPrototype===part.stepPrototype&&part.cad?.volume===e.original);
 for(const part of affected){
   part.cad={...part.cad,reviewVolume:e.verified};
 }
 return affected;
}
export function disputeEvidence(e,n){
 const name='#'+e.part.id+' '+String(e.part.name||e.part.raw||'未命名').slice(0,88);
 const cm=x=>f(x/1000,8)+' cm³';
 return {question:'请核对 '+name+' 的图纸版本、实体体积和称重依据。请附受控原件质量属性，说明是否含涂层、嵌件及其他附件。',rows:[
   ['体积待核',name+' · 当前装配中涉及 '+n+' 个实例'],
   ['初读体积',cm(e.original)],['复核体积',cm(e.verified)],
   ['两次相差',e.delta.toFixed(4)+'% · 以复核值为分母。两项均待核，暂不用于自动计重。']
 ]};
}
export function openProperties({model,selection,getBasis,record,notify,onDispute,showAffected,retryOthers}){
 const d=document.createElement('dialog');
 d.className='verifyPair propCheck';d.setAttribute('aria-label','原件面积与体积');
 d.innerHTML='<header><div><h2>原件面积与体积</h2><small></small></div><div class="space"></div><button class="outlined" aria-label="关闭原件复核" data-stop>×</button></header>'+
   '<section><div class="vpStatus" role="status">正在本机重新打开 STEP，复核边界和曲面…</div></section>'+
   '<footer><a href="./properties-guide.html" target="_blank">方法与边界 ↗</a><div class="space"></div><button class="outlined" data-back>关闭</button><button class="primary" data-record disabled>记入评审</button></footer>';
 const $=s=>d.querySelector(s),body=$('section');
 const token=new AbortController();
 const timeout=setTimeout(()=>token.abort(),235000);
 const stop=()=>{clearInterval(ticker);clearTimeout(timeout);token.abort();d.remove()};
 d.onclose=stop;d.oncancel=stop;$('[data-stop]').onclick=$('[data-back]').onclick=stop;
 $('small').textContent='STEP 曲面复核 · 已选 '+selection.length+' 件'+(model.config.scope?' · 局部图纸':'')+' · '+model.config.name;
 document.body.append(d);d.showModal();
 const begin=performance.now(),status=$('.vpStatus');
 const faces=selection.reduce((s,p)=>s+(p.cad?.faces||0),0);
 const ticker=setInterval(()=>{
   const sec=Math.floor((performance.now()-begin)/1000);
   if(!status.isConnected)return;
   status.textContent='正在复核原件'+(faces?' · '+faces.toLocaleString()+' 个面':'')+' · 已用 '+sec+' 秒。'+
    (sec>=10?'完整修复会重读源图，密集孔、窄面和复杂曲线需要更久。可关闭停止，或按需打开局部后再试。':'可关闭停止。');
 },1000);
 function render(values){
   if(token.signal.aborted)return;
   const result=reconcileProperties(selection,values,getBasis(selection));
   publishAreas(result);
   const {rows,area,volume,density,mass,material,reason,records,hidden}=result;
   const pct=e=>e==null?'—':(e>0?'+':'')+f(e*100,4)+'%';
   body.innerHTML='<div class="vpResults"><div>全表面积 · cm²<strong>'+f(area/100,5)+'</strong></div>'+
     '<div>实体体积 · cm³<strong>'+(volume==null?'含曲面':f(volume/1000,5))+'</strong></div>'+
     '<div>同材料试重 · g<strong>'+f(mass,4)+'</strong></div></div>'+
     '<p class="'+(reason?'attention':'')+'">'+esc(reason?'暂停试重 · '+reason:'密度采用当前测算假设 · '+material+' '+f(density)+' g/cm³')+
      '。'+records+' 件实体'+(hidden?'，含 '+hidden+' 件隐藏选件':'')+'。各件分别相加，接触面和共同空间可能重复计算。</p>'+
     '<div class="propTable"><table><thead><tr><th>选择顺序 / 面数</th><th>面积 cm²</th><th>体积 cm³</th><th>网格比积分<br>面积 / 体积</th></tr></thead><tbody>'+
     rows.map(x=>'<tr><th>#'+x.id+' '+esc(x.name)+'<small>'+x.faces+' 面'+(x.blocked?' · '+esc(x.blocked):'')+'</small></th><td>'+f(x.area/100,5)+'</td><td>'+(x.solid?f(x.volume/1000,5):'曲面')+'</td><td>'+pct(x.areaError)+'<br>'+pct(x.volumeError)+'</td></tr>').join('')+'</tbody></table></div>'+
     '<p>全表面积包含孔壁和内腔。复核通过的面积可用于本次表处询价，仍需扣除不处理面。原来的测算体积、用量及价格保持不变。</p>'+
     '<small>文件、实例、位置和外形已核对。独立积分与网格的偏差超过 2% 时暂停试重。这个门槛仅作核价提醒。<br>OCCT 7.9.3 · '+f((performance.now()-begin)/1000,2)+' 秒</small>';
   $('[data-record]').disabled=false;
   $('[data-record]').onclick=()=>{stop();record(propertyEvidence(result))};
 }
 verifyProperties(model,selection,token.signal).then(render).catch(e=>{
   if(!d.isConnected)return;
   if(!token.signal.aborted&&e instanceof StepVolumeMismatch){
     const affected=onDispute?.(model,e);
     if(affected?.length){
       const others=selection.filter(p=>!p.cad?.reviewVolume);
       const evidence=disputeEvidence(e,affected.length);
       body.innerHTML='<h3>体积待核 · 已暂停本组复核</h3><p class="attention" role="alert">'+esc(e.message)+'</p>'+
         '<table>'+evidence.rows.map(([k,v])=>'<tr><th>'+esc(k)+'</th><td>'+esc(v)+'</td></tr>').join('')+'</table>'+
         '<p>本次打开期间，暂缓同一原型的自动计重和表处面积引用。可记入评审向供应商索取证据。已保存的报价和手填数据保持原样。</p>'+
         '<div class="vpNext"><button class="outlined" data-locate>定位待核件</button>'+
         (others.length?'<button class="outlined" data-rest>单独复核其余 '+others.length+' 件</button>':'')+'</div>';
       $('[data-locate]').onclick=()=>{stop();showAffected(e.part)};
       if(others.length)$('[data-rest]').onclick=()=>{stop();retryOthers(others)};
       $('[data-record]').disabled=false;
       $('[data-record]').onclick=()=>{stop();record(evidence)};
       return;
     }
   }
   body.textContent=token.signal.aborted?'复核超时。请缩小范围，或按需打开 STEP 的目标分支。':e.message||'不能可靠核对这组选件，请按单件重试。';
 }).finally(()=>{clearInterval(ticker);clearTimeout(timeout)});
 return {close:stop};
}
