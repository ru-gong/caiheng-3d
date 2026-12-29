import {Box3,Vector3 as V} from './vendor/three/build/three.module.js';
import {contactBoundary,coverageCheck,contactCircle} from './coverage.js';
import {createSnap} from './inspect-snap.js';
import {esc,fmt,icon,notify} from './ui.js';

const units=v=>Math.abs(v)<.0005&&Math.abs(v)>1e-9?'＜0.0005 mm':fmt(Math.abs(v),4)+' mm';
const position=p=>p.toArray().map(x=>fmt(x,4)).join(' / ');
export function contactCheck(stage,el,svg){
 let owner=null,step=0,a,edge,b,live,pointer,snapper;
 const field=k=>el.querySelector('[data-rack='+k+']');
 function reset(){
  if(!owner)return;
  owner=pointer=a=b=edge=live=null;step=0;
  svg.setAttribute('hidden','');svg.replaceChildren();el.hidden=true;el.replaceChildren();
  snapper?.reset();snapper=null;
  stage.canvas.style.cursor='grab';stage.request();
 }
 function initialize(part){
  reset();owner=part;
  snapper=createSnap({camera:stage.camera,canvas:stage.canvas,getParts:()=>stage.parts,
    pickAt:(x,y)=>stage.pick({clientX:x,clientY:y})[0]||null,scene:stage.scene},
    ()=>{if(pointer)hover(stage.pick(pointer)[0],pointer)});
  el.hidden=false;el.innerHTML=`<div class="rd-block"><div class="rd-meta">${icon('pin')}<span>表面处理 · 图上检查</span><button class="rd-more" data-rack="close">关闭并清除</button></div>
    <h2>挂痕会露出来吗</h2><div class="rack-owner">${esc(part.name)}</div>
    <div class="rd-grid"><button data-rack="first" class="outlined">① 挂点中心</button><button class="outlined" data-rack="last">② 遮挡边界</button></div>
    <div data-rack="prompt" role="status"></div>
    <div class="rack-params"><label>边界取法<select data-rack="mode"><option value="edge">直边投影</option><option value="plane">相交平面</option></select></label>
    <label>挂痕直径（mm）<input type="number" data-rack="diameter" min="0" step="any" placeholder="实测或上限"></label>
    <label>偏移上限（mm）<input type="number" data-rack="travel" min="0" step="any" placeholder="朝向外露侧"></label></div>
    <label class="rack-side"><input type="checkbox" data-rack="inside">确认中心在遮挡侧，边界选取正确</label>
    <div data-rack="result" aria-live="polite"></div>
    <div class="rd-grid"><button class="outlined" data-rack="zoom">正对放大</button><button class="outlined" data-rack="copy">复制检查结果</button></div>
    <p class="rd-help">以接触面为局部平面，按圆形挂痕和单侧偏移检查。请确认实际装配遮挡、多方向偏差及转角。曲面、弧边和有限遮挡范围需另做实物验证。</p>
    <p class="rd-help">临时标记仅在本页显示，切换工具或选件时清除。</p></div>`;
  field('close').onclick=reset;
  field('first').onclick=()=>start(1);
  field('last').onclick=()=>start(2);
  field('mode').onchange=()=>start(a?2:1);
  for(const k of ['diameter','travel','inside'])field(k).oninput=output;
  field('zoom').onclick=()=>{
   if(!a)return;
   const c=b?a.point.clone().lerp(b.foot,.5):a.point;
   const length=Math.max(.3,Number.isFinite(b?.distance)?b.distance:0,result().radius*2||0);
   const box=new Box3().setFromCenterAndSize(c,new V(1,1,1).multiplyScalar(length*1.6));
   const dir=a.normal.clone();if(dir.dot(stage.camera.position.clone().sub(a.point))<0)dir.negate();
   stage.fit([{current:box}],dir);
  };
  field('copy').onclick=async()=>{
   const r=result();
   const lines=[owner.name+' · 挂点检查（网格）','中心 XYZ（mm） '+position(a.point),'边界件 '+edge.name+' · '+b.kind,'垂足 XYZ（mm） '+position(b.foot),
      '挂痕直径 '+units(r.radius*2)+' · 向外偏移 '+units(r.travel),field('result').innerText,
      '圆形挂痕，用户确认中心位于遮挡侧。请按装配和样件验证。'];
   try{await navigator.clipboard.writeText(lines.join('\n'));notify('已复制挂点检查结果')}catch{notify('无法写入剪贴板，请直接选取文字复制')}
  };
  start(1);
 }
 function start(id){
  if(id===1)a=null;
  edge=b=pointer=live=null;step=id;
  field('inside').checked=false;stage.canvas.style.cursor='crosshair';
  snapper?.show(null,null,a);output();
 }
 const result=()=>coverageCheck(b?.distance,field('diameter').value,field('travel').value,field('inside').checked);
 function output(){
  if(!owner)return;
  const prompt=!step?'图上实线为挂痕，虚线为偏移包络。可旋转或重新取点。':step===1?'点击所选零件的平整表面，放置挂点中心。':
    field('mode').value==='edge'?'靠近遮挡轮廓的直边，确认高亮后点选。':'点选与接触面相交的挡面，以两面的延伸交线为界。';
  field('prompt').textContent=prompt;
  field('first').classList.toggle('active',step===1);
  field('last').disabled=!a;field('last').classList.toggle('active',step===2);
  const r=result(),status=r.status;
  field('copy').disabled=!status;field('zoom').disabled=!a;
  const row=(label,value)=>`<div class="rd-stat"><span>${label}</span><b>${value}</b></div>`;
  const msg=status==='risk'?'可能外露 '+units(r.exposure):status==='limit'?'临界 · 无剩余遮挡':status==='margin'?'剩余遮挡 '+units(r.residual):'补齐参数并确认遮挡侧后试算';
  field('result').innerHTML=!a?'':(!b?'已标出挂点中心':esc(edge.name)+' · '+b.kind+row('中心到边界',units(b.distance))+
    (r.nominal!=null?row('挂痕边缘至边界',(r.nominal<0?'−':'')+units(r.nominal)):'')+`<b class="rack-out ${status||''}">${msg}</b>`);
  stage.request();
 }
 function candidate(hit,e,commit){
  if(step===1||field('mode').value==='plane'){
   if(!hit||!hit.face||hit.cap||step===1&&hit.part!==owner)return null;
   const pick=snapper.face(hit,'plane');
   if(pick?.normal&&pick.patch){
    if(step===1)return pick;
    return {...pick,measure:contactBoundary(a,{plane:pick})};
   }
  }else{
   const data=snapper.pick(hit,e,null,'smart',null,false,commit);
   const pick=data?.candidates?.find(x=>x.line);
   if(pick)return {...pick,measure:contactBoundary(a,pick)};
  }
  return null;
 }
 function hover(hit,e){
  if(!step)return false;
  pointer=e;
  live=e?candidate(hit,e,false):null;
  snapper.show(live,null,a);stage.request();return true;
 }
 function click(hit,e){
  if(!step)return false;
  const p=candidate(hit,e,true);
  if(!p)return notify(step===1?'请点选高亮零件的一块平面':field('mode').value==='plane'?'请点选遮挡平面':'此处未匹配连续直边，请放大或切换为相交平面'),true;
  if(p.measure?.reason)return notify(p.measure.reason),true;
  if(p.patch?.local)return notify('该处为单个网格面，请改选明确的平面区域'),true;
  if(step===1){a=p;start(2)}
  else{
   b=p.measure;edge=stage.parts[p.mesh.userData.partID];step=0;live=pointer=null;
   snapper.show(null,null,null);stage.canvas.style.cursor='grab';output();
  }
  return true;
 }
 function draw(){
  if(!owner)return;
  const rect=stage.canvas.getBoundingClientRect(),w=rect.width,h=rect.height;
  const point=v=>{const p=v.clone().project(stage.camera);return [w*(p.x+1)/2,h*(1-p.y)/2,p.z]};
  function path(arr,color,width=2,fill='none',dash=false){
   if(!arr?.length)return '';
   const xy=arr.map(point);if(xy.some(([x,y,z])=>!Number.isFinite(x+y+z)||Math.abs(z)>1))return '';
   return `<polyline points="${xy.map(([x,y])=>x+','+y).join(' ')}" fill="${fill}" stroke="${color}" stroke-width="${width}" ${dash?'stroke-dasharray="4 3"':''}/>`;
  }
  const pin=(p,color,label)=>{
   const [x,y,z]=point(p);
   if(Math.abs(z)>1)return '';
   const lx=Math.max(4,Math.min(x+12,w-151)),ly=Math.max(5,Math.min(y-48,h-38));
   return `<line x1="${x}" y1="${y}" x2="${lx+8}" y2="${ly+13}" stroke="${color}"/><circle cx="${x}" cy="${y}" r="4" fill="${color}" stroke="white" stroke-width="2"/><g transform="translate(${lx} ${ly})"><rect width="146" height="26" rx="6" fill="${color}"/><text x="73" y="17" font-size="12" fill="white" text-anchor="middle">${esc(label)}</text></g>`;
  };
  let s=path(live?.line,'#f29420',4);
  const r=result(),color=r.status==='risk'||r.status==='limit'?'#b84925':'#00756c';
  if(a){
    const loop=(radius,dashed)=>{const c=contactCircle(a,radius);if(!c.length)return '';return path([...c,c[0]],color,1.5,dashed?'none':color+'36',dashed)};
    if(r.radius){s+=loop(r.radius,false);if(r.travel)s+=loop(r.radius+r.travel,true)}
    const to=b||live?.measure;
    if(to?.foot){
     const d=Math.max(to.distance*.6,r.radius*1.1,.1);
     s+=path(to.ends||[-d,d].map(x=>to.foot.clone().addScaledVector(to.line,x)),'#d9891c',2.6);
     s+=path([a.point,to.foot],color,2);
     const [x,y]=point(to.foot);s+=`<circle cx="${x}" cy="${y}" r="3.4" stroke="white" fill="#d9891c"/>`;
    }
    const label=r.status==='risk'?'外露风险 '+units(r.exposure):r.status==='margin'?'余量 '+units(r.residual):r.status==='limit'?'遮挡临界':to?.foot?'距边 '+units(to.distance):'挂点中心';
    s+=pin(a.point,color,label);
  }else if(live)s+=pin(live.point,'#86500a','放置挂点中心');
  svg.innerHTML=s;svg.toggleAttribute('hidden',!s);
 }
 return {reset,initialize,draw,hover,click,active:()=>owner,picking:()=>!!step};
}
