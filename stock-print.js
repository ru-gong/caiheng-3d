// A drawing for a review meeting. Keep the export independent of the sidebar,
// user-entered references, histories and file names. Freeze the WebGL frame,
// overlays and their numerical evidence together, before any asynchronous work.
import {encodePng} from './png.js';
import {n} from './stock-sheet.js';
import {toWorld,directions} from './stock-probe.js';
import {locationStory} from './stock-proof.js';
import {dim,partName,text,boundSummary,spansText,probeImpact,sliceAnnotation} from './stock-evidence.js';

const ink='#163249',teal='#00786c',sub='#4d697a';
const names={solid:'三图叠合',plan:'全长投影',slice:'联动剖切'};
const keys=[['old','旧版','#c56517'],['now','新版','#126eac'],['blank','毛坯','#7552b1']];
const type='-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif';
const style=(ctx,size,bold)=>ctx.font=(bold?'600 ':'400 ')+size+'px '+type;
const tone={warn:'#955100',bad:'#b42939',good:teal,neutral:sub};
function captureOverlay(svg,w,h,ratio,solid){
 const clone=svg.cloneNode(true);
 if(solid){
  // The 3D leaders are styled by the viewer's CSS. The 2D drawing is self contained.
  clone.setAttribute('viewBox','0 0 '+w+' '+h);
  const el=clone.querySelectorAll('*');
  svg.querySelectorAll('*').forEach((a,i)=>{
   const css=getComputedStyle(a);
   for(const k of ['fill','stroke','stroke-width','stroke-dasharray','stroke-linecap','stroke-linejoin','opacity','display'])
    el[i].setAttribute(k,css.getPropertyValue(k));
  });
 }else{
  // Scale vector-effect strokes with the export resolution.
  for(const el of clone.querySelectorAll('[vector-effect]')){
   el.setAttribute('stroke-width',(+el.getAttribute('stroke-width')||1)*ratio);
   const dash=el.getAttribute('stroke-dasharray');
   if(dash)el.setAttribute('stroke-dasharray',dash.split(' ').map(d=>+d*ratio).join(' '));
  }
 }
 clone.setAttribute('font-family',type);
 clone.setAttribute('width',Math.round(w*ratio));clone.setAttribute('height',Math.round(h*ratio));
 const src=new XMLSerializer().serializeToString(clone);
 if(src.length>30000000)throw Error('轮廓过多，请改用三图叠合导出。');
 return new Blob([src],{type:'image/svg+xml;charset=utf-8'});
}
async function drawOverlay(ctx,blob,w,h){
 const url=URL.createObjectURL(blob),img=new Image();
 try{
  img.src=url;
  await img.decode();
  ctx.drawImage(img,0,0,w,h);
 }finally{URL.revokeObjectURL(url)}
}
function wrap(ctx,s,width){
 const out=[];let row='';
 for(const ch of s){
  if(row&&ctx.measureText(row+ch).width>width){out.push(row);row=''}
  row+=ch;
 }
 if(row)out.push(row);
 return out;
}
function rowsFor({data,side,view,cut,q,proof,bound,note,axis,coords,requirements}){
 const part=data[side],list=[];
 const add=(label,value,color=ink)=>list.push({label,value,color});
 add('全长核对',partName(side)+' · '+text[part.status]+'    '+locationStory(data),tone[part.status]);
 add(view==='slice'?'该截面':'投影变化',note);
 if(view==='slice'){
  const detail=sliceAnnotation(data,cut);
  add('形状变化','蓝色新增 '+n(cut.moreArea)+' mm²    橙色移除 '+n(cut.lessArea)+' mm²'+(detail?'    '+detail:''));
 }
 if(q){
  const world=toWorld(data,[...q.uv,0]);
  const pos=directions(data).slice(0,2).map(a=>a.name+'='+n(world[a.index],5)).join('  ');
  add('沿 '+axis+' 取值',(q.nearFrom?'相邻点  ':'')+pos+'    '+probeImpact(q,proof.trial).join(' · '),teal);
  for(const [key,title] of keys){
   const value=spansText(data,q[key]);
   add((key==='blank'&&proof.trial?'试坯':title)+'区间',value.length>150?value.slice(0,value.lastIndexOf(' / ',150))+' …（详见核对记录）':value);
  }
 }else if(coords)add('核对位置',coords);
 add('名义余量',part.marks.map(m=>m.name+' '+(m.filled?'实料':(m.d<0?'缺料约 ':'')+dim(Math.abs(m.d))+' mm')).join('    '));
 add('要求余量',requirements+'    '+(bound.active?'偏差试算 · '+boundSummary(bound):'未计偏差'));
 if(bound.active)add('下界试算',bound.rows.map(m=>m.name+' '+(m.lower==null?'待核':dim(m.lower)+' mm')).join('    ')+'    极值未必同时出现');
 add('依据',proof.missing.length?'待核 '+proof.missing.join('、'):'已录入依据，待实测确认',sub);
 return list;
}
export async function renderStockPrint(args){
 const {root,view,side,proof,visible,axis,cut,scene}=args,solid=view==='solid';
 const bounds=root.getBoundingClientRect(),w=Math.round(bounds.width),h=Math.round(bounds.height);
 if(w<80||h<60)throw Error('请展开视图后重试。');
 if(!Object.values(visible).some(Boolean))throw Error('请至少显示一层图形。');
 const raw=document.createElement('canvas');
 const width=Math.max(742,w+48),ctx=raw.getContext('2d'),rows=rowsFor(args);
 if(!ctx)throw Error('没有可用的绘图资源。');
 style(ctx,14,false);
 for(const row of rows)row.lines=wrap(ctx,row.value,width-143);
 const height=167+h+rows.reduce((a,row)=>a+row.lines.length*22+10,0);
 const ratio=Math.min(2.5,4096/Math.max(width,height),Math.sqrt(12500000/(width*height)));
 raw.width=Math.round(width*ratio);raw.height=Math.round(height*ratio);
 ctx.scale(ratio,ratio);ctx.textBaseline='middle';
 const rect=(x,y,r,b,color)=>{ctx.fillStyle=color;ctx.fillRect(x,y,r,b)};
 const txt=(s,x,y,f=14,c=ink,b=false,W=width-x-18)=>{style(ctx,f,b);ctx.fillStyle=c;ctx.fillText(s,x,y,W)};
 rect(0,0,width,height,'#fff');rect(0,0,width,5,teal);
 txt(names[view]+'   /   '+axis+(view==='slice'?' = '+n(cut.z)+' mm':' 轴')+'    ·    核对'+partName(side),23,33,20,ink,true,width-335);
 ctx.textAlign='right';
 txt(proof.trial?'旧版反推试坯 · 未使用供方原坯图':'导入原坯 · 图号和实物须复核',width-24,33,15,'#975304',true,294);
 ctx.textAlign='left';
 let x=24;
 for(const [k,t,c] of keys){
  rect(x,58,12,12,visible[k]?c:'#dfe8ed');txt((k==='blank'&&proof.trial?'试坯':t)+(visible[k]?'':' 已隐藏'),x+18,64,13,visible[k]?c:sub,true);
  x+=visible[k]?70:109;
 }
 txt(view==='slice'?'蓝增橙减 · 红色缺料':'红色缺料 · 黄色余量不足',x+15,64,13,sub);
 txt('单位 mm  /  mm²',width-140,64,13,sub);
 const left=(width-w)/2,top=87;
 rect(0,top,width,h,'#f3f7fa');
 ctx.save();ctx.translate(left,top);
 ctx.beginPath();ctx.rect(0,0,w,h);ctx.clip();
 if(solid)ctx.drawImage(scene.capture(),0,0,w,h);
 const blobs=[...root.querySelectorAll('svg')].filter(svg=>svg.childElementCount).map(svg=>captureOverlay(svg,w,h,ratio,solid));
 const labels=[...root.querySelectorAll('.ss-label:not([hidden])')].map(el=>{
  const b=el.getBoundingClientRect(),css=getComputedStyle(el);
  return {x:b.left-bounds.left,y:b.top-bounds.top,a:b.width,h:b.height,line:css.getPropertyValue('--ss-line'),
   color:css.color,text:el.textContent,back:el.dataset.back==='true'};
 });
 if(!solid&&!blobs.length)throw Error('截面尚未绘制完成。');
 for(const blob of blobs)await drawOverlay(ctx,blob,w,h);
 for(const l of labels){
  ctx.beginPath();ctx.roundRect(l.x,l.y,l.a,l.h,6);
  ctx.fillStyle='#fff';ctx.fill();ctx.lineWidth=1;ctx.strokeStyle=l.line;ctx.stroke();
  ctx.beginPath();ctx.arc(l.x+13,l.y+l.h/2,3.5,0,Math.PI*2);ctx.fillStyle=l.line;
  if(l.back)ctx.stroke();else ctx.fill();
  txt(l.text,l.x+23,l.y+l.h/2,12,l.color,true,l.a-29);
 }
 ctx.restore();
 let y=top+h+15;
 for(const row of rows){
  txt(row.label,24,y+11,13,sub,true);
  for(const line of row.lines){txt(line,112,y+11,14,row.color,row===rows[0]);y+=22}
  y+=5;rect(24,y,width-48,1,'#e1eaf0');y+=5;
 }
 txt('采衡 3D    /    网格几何初筛，按图纸与实测复核。隐藏图层仍参与计算。',24,height-27,13,sub);
 ctx.textAlign='right';txt('内部核对    ·    非放行依据',width-24,height-27,13,teal,true,220);
 const blob=await encodePng(raw);
 return {blob,name:'核对图-'+names[view]+'-'+axis+(view==='slice'?'_'+n(cut.z):'')+'-'+partName(side)+'.png'};
}

// A real user click on the download link also works in browsers which
// suppress delayed programmatic downloads from within a modal dialog.
export function previewStockPrint({blob,name},signal){
 const el=document.createElement('dialog');
 el.className='stock-preview';
 el.setAttribute('aria-label','核对图预览');
 el.innerHTML=`<div class="sp-tools">
   <div><strong>核对图</strong><span>仅供内部复核</span></div>
   <button type="button" data-zoom aria-pressed="false">原始大小</button>
   <button type="button" data-copy class="outlined">复制图片</button>
   <a class="primary">保存 PNG</a>
   <button type="button" data-close aria-label="关闭预览" title="关闭预览 · Esc">×</button>
  </div>
  <div class="sp-paper"><img alt="核对图，点按放大或适应窗口"></div>
  <div class="sp-status" role="status">点图放大。含结构和尺寸，已省略文件名、历史估重和手填依据原文。</div>`;
 const $=s=>el.querySelector(s),link=$('a'),img=$('img'),paper=$('.sp-paper'),status=$('.sp-status');
 const url=URL.createObjectURL(blob);
 link.href=img.src=url;link.download=name;
 const close=()=>{
  if(el.open)el.close();
  el.remove();
  signal.removeEventListener('abort',close);
  URL.revokeObjectURL(url);
 };
 const zoom=$('[data-zoom]');
 function toggle(event){
  const r=img.getBoundingClientRect(),full=paper.classList.toggle('sp-full');
  zoom.setAttribute('aria-pressed',String(full));
  zoom.textContent=full?'适应窗口':'原始大小';
  if(full){
   const click=event.target===img;
   const u=click?(event.clientX-r.left)/r.width:.5,v=click?(event.clientY-r.top)/r.height:.5;
   paper.scrollLeft=img.clientWidth*u-paper.clientWidth/2;
   paper.scrollTop=img.clientHeight*v-paper.clientHeight/2;
  }else paper.scrollTo(0,0);
 }
 link.onclick=()=>{status.textContent='若浏览器拦截下载，可右击图片另存，或使用「复制图片」。'};
 img.onerror=()=>{status.textContent='浏览器未能预览图片，请直接保存 PNG。'};
 img.onclick=zoom.onclick=toggle;
 $('[data-copy]').onclick=async()=>{
  try{
   await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
   status.textContent='已复制图片。请在内部沟通时粘贴。';
  }catch{status.textContent='浏览器不支持复制或未授权，请右击图片复制或保存 PNG。'}
 };
 $('[data-close]').onclick=()=>el.close();
 el.addEventListener('keydown',e=>e.stopPropagation());
 el.addEventListener('close',close,{once:true});
 signal.addEventListener('abort',close,{once:true});
 document.body.append(el);
 try{el.showModal()}catch(e){close();throw e}
}
