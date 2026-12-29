import {extrusion} from './extrusion-engine.js';
import {axialPath} from './extrusion-shape.js';
import {profileBasis,measureMesh} from './procurement-geometry.js';
import {area,areaPaths,difference,intersect,FillRule} from './vendor/clipper2/clipper2.mjs';

const fileLimit=24*1024*1024,faceLimit=120000,pointLimit=45000;
const I=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const finite=Number.isFinite,positive=x=>finite(x)&&x>0;
function requireThat(ok,text){if(!ok)throw Error(text)}
function vector(a){
 requireThat(Array.isArray(a)&&a.length===3&&a.every(finite)&&positive(Math.hypot(...a)),'挤压方向须为非零三维向量。');
 const len=Math.hypot(...a);
 return a.map(x=>x/len);
}

// The browser reader may emit a single closed mesh even for a surface model.
// Check for a declared STEP solid as well as checking the tessellated result.
// Mask quoted strings and comments in place in a temporary copy, never on the
// transferred original. Standalone ISO 10303-21 solids only, no assemblies.
export function verifyStep(buffer){
 requireThat(buffer instanceof ArrayBuffer&&buffer.byteLength>64&&buffer.byteLength<=fileLimit,'请选一份不超过 24 MB 的完整 STEP 文件。');
 const b=new Uint8Array(buffer.slice(0));
 for(let i=0;i<b.length;i++){
  if(b[i]===39||b[i]===34){
   const quote=b[i];b[i]=32;
   while(++i<b.length&&b[i]!==quote)b[i]=32;
   requireThat(i<b.length,'STEP 字段没有闭合。');
   b[i]=32;
  }else if(b[i]===47&&b[i+1]===42){
   b[i]=b[i+1]=32;i+=2;
   while(i<b.length-1&&!(b[i]===42&&b[i+1]===47))b[i++]=32;
   requireThat(i<b.length-1,'STEP 注释没有闭合。');
   b[i]=32;b[++i]=32;
  }
 }
 const text=new TextDecoder('ascii').decode(b);
 requireThat(/(?:^|\s)ISO-10303-21\s*;/i.test(text)&&/END-ISO-10303-21\s*;/i.test(text),'请打开标准的 .stp 或 .step 实体文件。');
 const kinds=/=\s*(MANIFOLD_SOLID_BREP|FACETED_BREP|BREP_WITH_VOIDS|EXTRUDED_AREA_SOLID|TESSELLATED_SOLID|BLOCK|NEXT_ASSEMBLY_USAGE_OCCURRENCE|SHELL_BASED_SURFACE_MODEL|OPEN_SHELL|CLOSED_SHELL)\s*\(/ig;
 let count=0,shells=0,m;
 while((m=kinds.exec(text))){
  const key=m[1].toUpperCase();
  if(key==='CLOSED_SHELL'){
   requireThat(++shells===1,'来图包含多个封闭壳或内部独立空腔，请导出单根等截面直料。');
   continue;
  }
  requireThat(key!=='NEXT_ASSEMBLY_USAGE_OCCURRENCE','来图包含装配，请单独导出一根毛坯实体。');
  requireThat(!['OPEN_SHELL','SHELL_BASED_SURFACE_MODEL'].includes(key),'来图含开壳或曲面，请提供封闭实体。');
  requireThat(++count===1,'来图有多个实体，请单独导出一根直料。');
 }
 requireThat(count===1,'未识别到单根实体。请导出标准实体 BREP，不能只用截面、草图或曲面。');
}

function compose(a,b){
 if(b==null)return a;
 requireThat(Array.isArray(b)&&b.length===16&&b.every(finite)&&!b[3]&&!b[7]&&!b[11]&&b[15]===1,'供方坐标变换无效。');
 for(let i=0;i<3;i++)for(let j=i;j<3;j++){
  const u=i*4,v=j*4;
  requireThat(Math.abs(b[u]*b[v]+b[u+1]*b[v+1]+b[u+2]*b[v+2]-Number(i===j))<1e-6,'不能用含缩放或剪切的装配变换核料。');
 }
 return b.map((_,k)=>{
  const r=k%4,c=k-r;
  return a[r]*b[c]+a[r+4]*b[c+1]+a[r+8]*b[c+2]+a[r+12]*b[c+3];
 });
}
export function stockItem(result){
 const meshes=result?.meshes;
 requireThat(meshes?.length===1&&!result.skipped&&(result.originalCount??1)===1,'请只导入一根直料，不可包含多件或跳过的几何。');
 const mesh=meshes[0],p=mesh?.positions,i=mesh?.indices,cad=mesh?.cad;
 requireThat(!cad||cad.kind==='solid'&&!cad.missing&&(cad.original==null||cad.original===cad.faces),'来图有曲面、缺面或不完整的实体。');
 requireThat(p?.length>=12&&i?.length>=12&&!(p.length%3)&&!(i.length%3),'需要完整封闭的三维实体，单个截面不能核料。');
 requireThat(i.length<=3*faceLimit&&p.length<=9*faceLimit,'来图超过 12 万三角面，请简化为单根直料后重试。');
 requireThat(p.every(finite)&&i.every(k=>Number.isInteger(k)&&k>=0&&k<p.length/3),'供方网格含无效坐标或索引。');
 let m=I,used=0,nodes=0;
 function visit(node,matrix,depth){
  requireThat(++nodes<=1000&&depth<=40,'来图结构过大，请单独导出直料。');
  const a=compose(matrix,node.matrix);
  for(const j of node.meshes||[]){
   requireThat(j===0&&++used===1,'同一几何被多次装配，请单独导出一根直料。');m=a;
  }
  for(const child of node.children||[])visit(child,a,depth+1);
 }
 if(result.root){visit(result.root,I,0);requireThat(used===1,'供方零件未在模型树内找到。')}
 const item={p,i,m};
 const measured=measureMesh(item);
 requireThat(!measured.problem,'来图'+measured.problem+'，须用单个封闭实体。');
 requireThat(!measured.degenerate,'网格存在退化三角面，请清理后重新导出。');
 return {item,volume:measured.volume,dims:measured.b.max.map((x,k)=>x-measured.b.min[k])};
}

// For a straight prism, every non-end triangle must collapse to a line
// in the transverse plane. Check every facet, then independently compare
// both end areas, three true cut areas, full material union and volume/L.
export function stockProfile(source,axis){
 const normal=vector(axis);
 const {item,volume}=source;
 const basis=profileBasis([item],normal),[w,h,L]=basis.dims;
 const {v,i}=basis.meshes[0],lo=basis.b.min[2],hi=basis.b.max[2];
 const coord=Math.max(...basis.b.min.map(Math.abs),...basis.b.max.map(Math.abs));
 const eps=Math.max(0.00001,coord*2**-22);
 requireThat(eps<=.005&&Math.min(w,h,L)>eps*100,'跨度太小或距原点过远，无法可靠核对全长。');
 let bottom=0,top=0,side=0,maxSide=0;
 for(let j=0;j<i.length;j+=3){
  const a=i[j]*3,b=i[j+1]*3,c=i[j+2]*3;
  const dx=v[b]-v[a],dy=v[b+1]-v[a+1],ex=v[c]-v[a],ey=v[c+1]-v[a+1];
  const twice=Math.abs(dx*ey-dy*ex),z=[v[a+2],v[b+2],v[c+2]];
  if(Math.max(...z)<=lo+eps)bottom+=twice*.5;
  else if(Math.min(...z)>=hi-eps)top+=twice*.5;
  else{
   const long=Math.sqrt(Math.max(dx*dx+dy*dy,ex*ex+ey*ey,(dx-ex)**2+(dy-ey)**2));
   if(long)maxSide=Math.max(maxSide,twice/long);
   side+=twice*.5;
  }
 }
 const mean=volume/L;
 requireThat(positive(mean)&&maxSide<=eps&&bottom>0&&top>0&&side<=mean*.001,
  '本轴未通过等截面核对。请换供方轴，或移除斜切、台阶、盲孔、局部倒角等后加工。');
 const q=extrusion([item],normal,volume);
 requireThat(q.shape&&!q.reason,q.reason||'无法计算来图的截面。');
 const witness=[bottom,top,q.shape.section,...q.areas];
 const drift=Math.max(...witness.map(x=>Math.abs(x-mean)/mean));
 requireThat(finite(drift)&&drift<=.001,'两端、实切、投影与体积折算相差超过 0.1%，不能按等截面核料。');
 return {shape:q.shape,dims:q.dims,axes:q.axes,drift,eps};
}

function validShape(shape){
 requireThat(positive(shape?.section)&&positive(shape.scale)&&shape.paths?.length>0&&
  shape.paths.reduce((n,p)=>n+p.length,0)<=pointLimit,'投影轮廓无效或超过 4.5 万顶点，请简化零件。');
}
function box(paths){
 let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
 for(const loop of paths)for(const p of loop){
  x0=Math.min(p.x,x0);x1=Math.max(p.x,x1);y0=Math.min(p.y,y0);y1=Math.max(p.y,y1);
 }
 return [x0,y0,x1,y1];
}
function checkTarget(q,design){
 requireThat(q?.shape&&!q.reason&&q.dims?.length===3&&q.dims.every(positive),q?.reason||'请先完成成品轴向覆盖计算。');
 validShape(q.shape);vector(q.axes?.[2]);
 if(design)validShape(design);
}
const nonzero=FillRule.NonZero;
const subtract=(a,b)=>difference(a,b,nonzero);
function sizeOnGrid(paths,scale){return areaPaths(paths)/(scale*scale)}
function areasMatch(a,b){
 return Math.abs(a-b)<=Math.max(1e-6,Math.max(a,b)*.0001);
}
export function compareSections({projection:q,design,length,density},stock,{u=0,v=0,degrees=0}={}){
 checkTarget(q,design);validShape(stock?.shape);
 requireThat([u,v,degrees].every(finite)&&Math.max(Math.abs(u),Math.abs(v))<=10000&&Math.abs(degrees)<=360,
  '偏移限 ±10,000 mm，旋转限 ±360°。');
 const s=stock.shape,d=design||q.shape;
 const rad=degrees*Math.PI/180,cos=Math.cos(rad),sin=Math.sin(rad);
 const rotated=s.paths.map(loop=>loop.map(p=>({x:(cos*p.x-sin*p.y)/s.scale,y:(sin*p.x+cos*p.y)/s.scale})));
 const [x0,y0,x1,y1]=box(rotated),dx=u-(x0+x1)/2,dy=v-(y0+y1)/2;
 const span=Math.max(q.dims[0]+2*(d.outerSkin||0),q.dims[1]+2*(d.outerSkin||0),x1-x0+Math.abs(u),y1-y0+Math.abs(v),d.od||0);
 const scale=Math.min(q.shape.scale,d.scale,s.scale,Math.floor(20000000/span));
 requireThat(scale>=1000,'图形相距过远或精度不足，请复核单位并移近供方来图。');
 const quantize=(paths,k,tx=0,ty=0)=>paths.map(loop=>loop.map(p=>({
  x:Math.round((p.x/k+tx)*scale),y:Math.round((p.y/k+ty)*scale)
 })));
 const need=quantize(q.shape.paths,q.shape.scale),plan=quantize(d.paths,d.scale),supply=quantize(rotated,1,dx,dy);
 const mm2=p=>sizeOnGrid(p,scale);
 // Red belongs to finished material. Orange never contains a red region,
 // even when the designer filled an opening as a later drilling operation.
 const missing=subtract(need,supply),provided=intersect(need,supply,nonzero);
 const extra=subtract(plan,need),unmet=extra.length?subtract(extra,supply):[];
 requireThat([missing,provided,unmet].reduce((n,p)=>n+p.reduce((t,l)=>t+l.length,0),0)<=120000,
  '差异轮廓超过 12 万顶点，请先简化图纸。');
 const gap=mm2(missing),allowance=mm2(unmet),covered=mm2(provided);
 requireThat(areasMatch(gap+covered,q.shape.section)&&areasMatch(mm2(supply),s.section)&&
  areasMatch(mm2(plan),d.section)&&areasMatch(mm2(extra)+q.shape.section,d.section)&&
  gap>=0&&allowance>=0&&covered>=0&&allowance<=mm2(extra)+Math.max(.00001,d.section*.0001),
  '叠图面积复核未通过，请缩小平移或核对图纸精度。');
 const cut=positive(length)&&length>=q.dims[2]&&length<=1e7?length:null;
 const kgm=positive(density)&&density<=100?s.section*density/1000:null;
 const cutVolume=cut?s.section*cut/1000:null,cutMass=kgm&&cut?kgm*cut:null;
 const actual=stock.dims[2];
 // Discard only machine-level roundoff in a rigid transform. This is
 // deliberately far smaller than a mesh step and is no manufacturing tolerance.
 const endGap=!cut?null:Math.abs(actual-cut)<=32*Number.EPSILON*Math.max(actual,cut)?0:actual-cut;
 const focus=[];
 for(const [kind,paths] of [['part',missing],['allowance',unmet]]){
  const list=[];
  for(const loop of paths){
   const a=area(loop);
   if(a>0)list.push({kind,extent:box([loop]).map(n=>n/scale),a:a/(scale*scale)});
  }
  list.sort((a,b)=>b.a-a.a);
  for(const region of list)focus.push(region);
 }
 const paths=p=>axialPath({scale,paths:p});
 return {
  gap,allowance,covered,kgm,cut,cutVolume,cutMass,actual,endGap,section:s.section,
  designArea:design?.section??null,scale,drift:stock.drift,eps:stock.eps,axes:stock.axes,
  bounds:box([...need,...plan,...supply]).map(n=>n/scale),focus,
  supply:paths(supply),provided:paths(provided),missing:paths(missing),unmet:paths(unmet),plan:paths(plan)
 };
}

// Keep validation, the working mesh and all clipping off the UI thread.
// STEP tessellation itself stays in the application's existing OCCT worker.
if(typeof WorkerGlobalScope!=='undefined'&&globalThis instanceof WorkerGlobalScope){
 let target,source,cached,axisKey;
 self.onmessage=({data})=>{
  const {type,id}=data;
  try{
   if(type==='verify'){
    verifyStep(data.buffer);
    self.postMessage({type:'verified',buffer:data.buffer},[data.buffer]);return;
   }
   if(type==='prepare'){
    target=data.target;source=stockItem(data.result);cached=axisKey=null;
    self.postMessage({type:'ready',dims:source.dims});return;
   }
   if(type==='align'){
    const key=vector(data.axis).join(',');
    if(key!==axisKey){
     const next=stockProfile(source,data.axis);
     cached=next;axisKey=key;
    }
    const overlay=compareSections(target,cached,data);
    self.postMessage({type:'overlay',id,overlay});
   }
  }catch(e){self.postMessage({type:'error',stage:type,id,message:e.message||'无法核对此来图。'})}
 };
}

const format=(n,p=3)=>{
 if(!finite(n))return '—';
 return n!==0&&Math.abs(n)<10**-p?n.toPrecision(3):n.toLocaleString('zh-CN',{maximumFractionDigits:p});
};
const unit=(n,u,p)=>finite(n)?format(n,p)+' '+u:'—';
function direction(a){
 const k=a.findIndex(x=>Math.abs(x)>.999999999999);
 if(k!==-1&&a.every((n,i)=>i===k||Math.abs(n)<1e-10))return (a[k]<0?'−':'+')+'XYZ'[k];
 return '('+a.map(n=>format(n,5)).join(', ')+')';
}
function readFile(file,signal){
 return new Promise((resolve,reject)=>{
  const reader=new FileReader(),stop=()=>reader.abort();
  signal.addEventListener('abort',stop,{once:true});
  reader.onloadend=()=>signal.removeEventListener('abort',stop);
  reader.onload=()=>resolve(reader.result);
  reader.onerror=reader.onabort=()=>reject(Error('无法读取本地文件，请重新选择。'));
  reader.readAsArrayBuffer(file);
 });
}
const template='<div class="xc-head"><div><h2>供方毛坯叠图核对</h2><p class="xc-name"></p></div>'+
 '<button type="button" class="outlined" data-action="close">关闭</button></div>'+
 '<div class="xc-load"><input type="file" accept=".step,.stp" hidden>'+
 '<button type="button" class="primary" data-action="load" autofocus>打开供方 STEP</button>'+
 '<div><b class="xc-file">也可拖入一个 .step 或 .stp</b><p>单根等截面直料实体 · ≤ 24 MB · 在本机核对</p></div>'+
 '<button type="button" class="outlined" data-action="cancel" hidden>取消计算</button></div>'+
 '<div class="xc-state" role="status" aria-live="polite"></div>'+
 '<div class="xc-main"><section class="xc-drawing">'+
 '<div class="xc-bar"><button data-action="next" disabled>定位缺口</button><span class="xc-focus"></span>'+
 '<span class="space"></span><button data-action="out" aria-label="缩小">−</button>'+
 '<button data-action="in" aria-label="放大">＋</button><button data-action="fit">适配</button></div>'+
 '<div class="xc-viewport">'+
 '<svg xmlns="http://www.w3.org/2000/svg" aria-label="轴向投影对照，右方为正 U，上方为正 V" role="img" fill-rule="nonzero">'+
 '<path class="xc-stock"/><path class="xc-covered"/><path class="xc-target"/><path class="xc-plan"/><path class="xc-extra"/><path class="xc-gap"/>'+
 '</svg><span class="xc-axis">↑ V　U →</span><small>滚轮缩放 · 拖动平移</small></div>'+
 '<div class="xc-legend"><span>成品投影</span><span>供方超出区</span><span>成品缺料</span><span>试坯另缺</span><span>试坯轮廓</span></div>'+
 '<div class="xc-metrics">'+
 '<div>成品缺料 · mm²<strong data-value="gap">—</strong></div>'+
 '<div>试坯另缺 · mm²<strong data-value="allowance">—</strong></div>'+
 '<div>折算米重 · kg/m<strong data-value="kgm">—</strong></div>'+
 '<div>按需坯重 · g<strong data-value="mass">—</strong></div></div></section>'+
 '<div class="xc-side">'+
 '<div class="xc-title"><h3>来图对齐</h3><button data-action="reset">恢复默认</button></div>'+
 '<label class="xc-normal">供方挤压轴<select name="axis"><option value="same">与成品同向</option>'+
 ['+X','+Y','+Z','−X','−Y','−Z'].map((v,k)=>'<option value="'+k+'">'+v+'</option>').join('')+
 '<option value="custom">自定义方向向量</option></select></label>'+
 '<div class="xc-vector" hidden>'+['X','Y','Z'].map(k=>'<label>'+k+'<input type="number" step="any" name="'+k+'"></label>').join('')+'</div>'+
 '<div class="xc-fields">'+[['u','U 偏移 mm'],['v','V 偏移 mm'],['degrees','逆时针 °']].map(([name,t])=>'<label>'+t+
 '<input type="number" name="'+name+'" step="'+(name==='degrees'?1:.1)+'" value="0"></label>').join('')+
 '</div><div class="xc-turn"><button data-action="cw">顺转 90°</button><button data-action="ccw">逆转 90°</button></div>'+
 '<p>先将供方投影旋转，再按两图外框中心对齐，最后偏移。请按实际装夹基准复核方向与位置。</p>'+
 '<p class="xc-axes"></p><h3>长度与用料</h3><dl class="xc-data"></dl>'+
 '<p class="xc-warning"></p><details><summary>核对依据与精度</summary><p class="xc-evidence"></p>'+
 '<p>来图须封闭且侧面沿轴。两端、三处实切、全长投影与体积折算截面逐一比对，最大相对偏差限 0.1%。这是网格筛查条件，不能代替图纸公差。</p>'+
 '<p>红色为成品轴向投影未被覆盖的区域。橙色只算试坯新增区域的缺口，含补实孔、外形与内腔余量。细缝可能来自曲面离散和对齐偏差，须核原图。</p>'+
 '<p>蓝色是供方截面超出成品投影的部分，可能包含必要的加工余量。米重按供方截面和带入密度折算，实际米重须称量。</p>'+
 '<p>按需坯重使用需锯长度，未计锯缝与整支损耗。若来图仅代表一小段，请另核实实供长度。</p>'+
 '</details></div></div>'+
 '<div class="xc-foot">仅作核料对照 · 不写入底稿、不套价、不上传 · 模口可行性与公差另核</div>';

// The view box is always in real millimetres. Keep the cursor stationary on
// zoom and use the same coordinates for the gap locator and pointer panning.
function createViewport(svg){
 let full,view,move;
 function set(v){view=v;svg.setAttribute('viewBox',v.join(' '))}
 function fit(bounds=full){
  const [l,b,r,t]=bounds,pad=Math.max(r-l,t-b,.01)*(bounds===full ? .08 : .3);
  set([l-pad,-t-pad,r-l+pad*2,t-b+pad*2]);
 }
 function point(e){
  const m=svg.getScreenCTM();
  return m&&{x:(e.clientX-m.e)/m.a,y:(e.clientY-m.f)/m.d};
 }
 function zoom(f,p){
  if(!view||!full)return;
  const [x,y,w,h]=view,u=p?.x??x+w/2,v=p?.y??y+h/2;
  const size=Math.max(full[2]-full[0],full[3]-full[1]),span=Math.max(w,h);
  f=Math.max(.001/span,Math.min(6*size/span,f));
  set([u+(x-u)*f,v+(y-v)*f,w*f,h*f]);
 }
 svg.addEventListener('wheel',e=>{
  e.preventDefault();e.stopPropagation();
  if(view&&e.deltaY)zoom(e.deltaY>0?1.18:1/1.18,point(e));
 },{passive:false});
 svg.onpointerdown=e=>{
  if(!view||e.button!==0||move)return;
  const m=svg.getScreenCTM();
  if(!m?.a||!m?.d)return;
  svg.setPointerCapture(e.pointerId);
  move={id:e.pointerId,view,x:e.clientX,y:e.clientY,s:m.a};svg.classList.add('xc-pan');
 };
 svg.onpointermove=e=>{
  if(move?.id!==e.pointerId)return;
  const [x,y,w,h]=move.view;
  set([x+(move.x-e.clientX)/move.s,y+(move.y-e.clientY)/move.s,w,h]);
 };
 svg.onlostpointercapture=()=>{move=null;svg.classList.remove('xc-pan')};
 svg.ondblclick=()=>{if(full)fit()};
 return {fit,zoom,show(bounds){full=bounds;fit()}};
}

export function compareSupplier({part,projection:q,design,length,density,endA,endB}){
 const dlg=document.createElement('dialog');
 dlg.className='xc-compare';dlg.setAttribute('aria-label','供方毛坯叠图核对');
 dlg.innerHTML=template;
 const find=s=>dlg.querySelector(s),named=n=>find('[name="'+n+'"]'),action=a=>find('[data-action="'+a+'"]');
 const fileInput=find('input[type=file]'),svg=find('svg'),vp=createViewport(svg),state=find('.xc-state');
 let base,job,overlay,index=-1,valid=false,imported=false;
 const text=(sel,t)=>{find(sel).textContent=t};
 const setPath=(id,path='')=>find('.xc-'+id).setAttribute('d',path);
 function status(t,kind=''){
  state.dataset.kind=kind;state.textContent=t;
  action('cancel').hidden=kind!=='busy'&&!job?.running;
 }
 const ref=q?.dims?.[2];
 const cut=positive(length)&&length>=ref&&length<=1e7?length:null;
 const rho=positive(density)&&density<=100?density:null;
 const splitEnds=cut&&[endA,endB].every(n=>finite(n)&&n>=0)&&Math.abs(cut-ref-endA-endB)<1e-7;
 const inner=design?.kind===2?'实心棒不计':design?.innerApplied===false?'无保留孔，未计':unit(design?.innerSkin,'mm');
 function rows(a){
  const values=[
   ['成品轴长',unit(ref,'mm')],
   ...(splitEnds?[['首端 / 尾端加长',unit(endA,'mm')+' / '+unit(endB,'mm')]]:[['两端加长合计',unit(cut?cut-ref:null,'mm')]]),
   ['需锯坯长',unit(cut,'mm')],
   ['供方图示轴长',unit(a?.actual,'mm')],
   [a?.endGap<0?'图示短缺':'图示余长',a?.endGap==null?'—':unit(Math.abs(a.endGap),'mm'),a?.endGap<0],
   ['成品全长投影',unit(q.shape.section,'mm²')],
   ...(design?[['外形余量 · 单边',unit(design.outerSkin,'mm')],['内腔余量 · 单边',inner]]:[]),
   ['试坯截面',unit(design?.section,'mm²')],
   ['供方截面',unit(a?.section,'mm²')],
   ['按需坯体积',unit(a?.cutVolume,'cm³')],
   ['带入密度',unit(rho,'g/cm³',5)]
  ];
  const dl=find('.xc-data');dl.replaceChildren();
  for(const [k,v,warn] of values){
   const dt=document.createElement('dt'),dd=document.createElement('dd');
   dt.textContent=k;dd.textContent=v;
   if(warn)dd.className='xc-alert';
   dl.append(dt,dd);
  }
  const note=[
   !cut&&'需锯长度无效，暂停长度和按需用料核对。',
   !rho&&'密度未确认，重量留空。',
   !design&&'未提供试坯，仅核成品投影。',
   a?.endGap<0&&'来图轴长不足，按需用料是假定能供足长度的折算值。',
   a&&a.gap>0&&'成品尚有缺料，不能据此确认用料。',
   a&&a.allowance>0&&!a.gap&&'请确认补孔与加工余量要求，未满足试坯方案。'
  ].filter(Boolean).join('');
  text('.xc-warning',note);find('.xc-warning').hidden=!note;
  let axes='成品投影　U '+direction(q.axes[0])+' 　V '+direction(q.axes[1]);
  if(a)axes+='\n供方转前　U '+direction(a.axes[0])+' 　V '+direction(a.axes[1])+' 　轴 '+direction(a.axes[2]);
  text('.xc-axes',axes);
  const witness=a?'来图截面最大相对偏差 '+unit(a.drift*100,'%',5)+'，侧面线性筛查阈值 '+unit(a.eps,'mm',6)+'，叠图网格步长 '+unit(1/a.scale,'mm',6)+'。':'';
  text('.xc-evidence',(design?'试坯已补 '+(design.filled||0)+' 个孔。外形、内腔和两端加长取自打开时的试坯方案。':'')+witness);
 }
 function draw(a){
  if(!valid)return;
  overlay=a;index=-1;text('.xc-focus','');
  action('next').disabled=!a?.focus.length;
  action('next').textContent=a?.focus.length?'定位缺口 · '+a.focus.length:'定位缺口';
  for(const [field,value,k] of [['gap',a?.gap,4],['allowance',design?a?.allowance:null,4],['kgm',a?.kgm,5],['mass',a?.cutMass,3]]){
   const m=find('[data-value="'+field+'"]');
   m.textContent=format(value,k);m.classList.toggle('xc-alert',(field==='gap'||field==='allowance')&&value>0);
  }
  setPath('stock',a?.supply);setPath('covered',a?.provided);
  setPath('gap',a?.missing);setPath('extra',a?.unmet);
  setPath('plan',design?(a?.plan||base.plan):'');
  svg.classList.toggle('xc-paired',!!a);
  vp.show(a?.bounds||base.bounds);rows(a);
 }
 function verdict(a){
  const flags=[];
  if(a.gap>0)flags.push('成品投影有缺口，核对红色筋槽');
  if(a.allowance>0)flags.push('橙色为另缺的试坯余量');
  if(a.endGap<0)flags.push('图示短 '+unit(-a.endGap,'mm'));
  if(!a.cut)flags.push('锯切长度待核');
  if(!a.gap&&flags.length)flags.unshift('当前对齐下，成品投影未见缺口');
  if(flags.length)status(flags.join(' · '),'warn');
  else status('当前对齐下，'+(design?'成品与试坯投影':'成品投影')+'未见缺口，图示长度足够。请核图纸公差与交付长度。','ok');
 }
 function stop(){
  const j=job;job=null;
  if(!j)return;
  clearTimeout(j.timer);clearTimeout(j.wait);j.controller.abort();j.worker?.terminate();
 }
 function fail(j,message){
  if(job!==j)return;
  stop();draw(null);status(message||'核对失败，请重新选择来图。','warn');
 }
 function watch(j,ms=20000){
  clearTimeout(j.timer);
  j.timer=setTimeout(()=>fail(j,'核对超时，已停止。请简化来图或减少轮廓细节。'),ms);
 }
 function read(name){
  const val=named(name).valueAsNumber;
  requireThat(finite(val),'请填完整方向、偏移和旋转数值，正负号后须有数字。');return val;
 }
 function controls(){
  const k=named('axis').value;
  const axis=k==='same'?q.axes[2]:k==='custom'?['X','Y','Z'].map(read):
   [0,1,2].map(i=>i===Number(k)%3?Number(k)<3?1:-1:0);
  vector(axis);
  return {axis,u:read('u'),v:read('v'),degrees:read('degrees')};
 }
 // One active clipping request, one replaceable pending alignment. Stale
 // completions can never overwrite an edited alignment or an invalid field.
 function run(j){
  if(j!==job||j.running||!j.pending)return;
  j.running=true;watch(j);
  try{j.worker.postMessage(j.pending);j.pending=null}
  catch(e){fail(j,e.message)}
 }
 function update(delay=110){
  find('.xc-vector').hidden=named('axis').value!=='custom';
  const j=job;if(!j?.ready)return;
  clearTimeout(j.wait);j.pending=null;j.id++;
  if(overlay)draw(null);
  let opts;
  try{opts=controls()}catch(e){status(e.message,'warn');return}
  status('正在检查全长截面与投影重合…','busy');
  j.wait=setTimeout(()=>{j.pending={type:'align',id:j.id,...opts};run(j)},delay);
 }
 function reset(){
  named('axis').value='same';
  ['u','v','degrees'].forEach(key=>named(key).value='0');
  ['X','Y','Z'].forEach((key,i)=>named(key).value=String(q.axes[2][i]));
  update(0);
 }
 function showAxisSpans(dims){
  for(let i=0;i<6;i++){
   const k=i%3;
   named('axis').options[i+1].textContent=(i<3?'+':'−')+'XYZ'[k]+(dims?'　'+unit(dims[k],'mm'):'');
  }
 }
 async function receive(j,data){
  if(j!==job)return;
  clearTimeout(j.timer);
  if(data.type==='error'&&data.stage!=='align')return fail(j,data.message);
  if(data.type==='verified'){
   status('正在读取本机 STEP…','busy');watch(j,65000);
   const {readStep}=await import('./model-import.js');
   if(job!==j)return;
   const r=await readStep(data.buffer,{detail:true,signal:j.controller.signal,timeoutMs:60000,
    onProgress:t=>{if(j===job)status(t,'busy')}});
   if(job!==j)return;
   requireThat(r.meshes?.length===1&&!r.skipped,'请单独导出一根直料，不可包含多件或跳过的几何。');
   const {positions,indices}=r.meshes[0];
   const result={root:r.root,originalCount:r.originalCount,skipped:r.skipped,meshes:[{positions,indices}]};
   status('正在核对封闭性与实体数量…','busy');watch(j);
   const target={projection:{shape:q.shape,axes:q.axes,dims:q.dims},design,length,density};
   j.worker.postMessage({type:'prepare',result,target},[...new Set([positions.buffer,indices.buffer])]);
  }else if(data.type==='ready'){
   showAxisSpans(data.dims);j.ready=true;update(0);
  }else{
   j.running=false;
   if(data.id===j.id){
    if(data.type==='error')status(data.message,'warn');
    else{draw(data.overlay);verdict(data.overlay)}
   }
   run(j);
   if(!j.running&&state.dataset.kind!=='busy')action('cancel').hidden=true;
  }
 }
 async function load(files){
  if(!valid||!files?.length)return;
  stop();draw(null);showAxisSpans(null);
  if(imported)reset();
  const file=files[0];
  text('.xc-file',files.length===1?file.name:'已选多个文件');
  if(files.length!==1||!/\.(stp|step)$/i.test(file.name)||file.size<=64||file.size>fileLimit){
   status('每次请选择一个完整的 .stp 或 .step 文件，大小不超过 24 MB。','warn');return;
  }
  imported=true;
  const j=job={controller:new AbortController(),id:0};
  status('正在本地检查供方文件…','busy');watch(j);
  try{
   const buffer=await readFile(file,j.controller.signal);
   if(j!==job)return;
   const worker=j.worker=new Worker(new URL('./extrusion-compare.js',import.meta.url),{type:'module'});
   worker.onmessage=e=>receive(j,e.data).catch(err=>fail(j,err.message));
   worker.onerror=e=>{e.preventDefault();fail(j,'本地核对模块启动或运行失败，请检查前端依赖。')};
   worker.onmessageerror=()=>fail(j,'读取几何结果失败，请重新选择供方来图。');
   worker.postMessage({type:'verify',buffer},[buffer]);
  }catch(e){fail(j,e.message)}
 }
 function locate(){
  if(!overlay?.focus.length)return;
  index=(index+1)%overlay.focus.length;
  const r=overlay.focus[index];
  vp.fit(r.extent);
  text('.xc-focus',(r.kind==='part'?'成品缺料':'试坯另缺')+' '+(index+1)+'/'+overlay.focus.length);
 }
 dlg.onclick=e=>{
  const k=e.target.closest('[data-action]')?.dataset.action;
  if(k==='close'){stop();dlg.close();return}
  if(!valid)return;
  if(k==='load')fileInput.click();
  if(k==='cancel'){stop();draw(null);showAxisSpans(null);text('.xc-file','供方文件已移除');status('已取消，请重新选择供方来图。')}
  if(k==='next')locate();
  if(k==='fit'){vp.fit();text('.xc-focus','')}
  if(k==='in'||k==='out')vp.zoom(k==='in'?1/1.5:1.5);
  if(k==='reset')reset();
  if(k==='cw'||k==='ccw'){
   const input=named('degrees'),start=input.valueAsNumber;
   if(!finite(start)||Math.abs(start)>360){input.focus();return}
   input.value=String((start+(k==='ccw'?90:-90))%360);update(0);
  }
 };
 dlg.oninput=e=>{if(e.target.name)update()};
 dlg.onkeydown=e=>e.stopPropagation();
 dlg.onclose=()=>{stop();dlg.remove()};
 fileInput.onchange=()=>{load(fileInput.files);fileInput.value=''};
 for(const type of ['dragover','dragenter','dragleave','drop'])dlg.addEventListener(type,e=>{
  e.preventDefault();e.stopPropagation();
  if(type==='drop')load(e.dataTransfer?.files);
 });
 text('.xc-name',part?.name||'当前零件');
 document.body.append(dlg);dlg.showModal();
 try{
  checkTarget(q,design);
  const d=design||q.shape;
  base={plan:axialPath(d),bounds:box(d.paths).map(n=>n/d.scale)};
  setPath('target',axialPath(q.shape));
  text('.xc-name',(part?.name||'当前零件')+'　·　成品挤压轴 '+direction(q.axes[2]));
  valid=true;reset();draw(null);
  status('下图为成品轴向投影。打开供方毛坯后，核对筋、槽、孔腔和锯切长度。');
 }catch(e){
  valid=false;
  for(const ctl of dlg.querySelectorAll('input,select,button:not([data-action="close"])'))ctl.disabled=true;
  status(e.message||'请先计算成品轴向投影。','warn');
 }
}
