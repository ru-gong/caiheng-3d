import * as T from './vendor/three/build/three.module.js';
import {area} from './vendor/clipper2/clipper2.mjs';
import {stockSection,stockKinds,roundBounds} from './extrusion-shape.js';
import {sketch} from './extrusion-panel.js';

const n=(x,d=3)=>Number.isFinite(x)?x.toLocaleString('zh-CN',{maximumFractionDigits:d}):'—';
const unit=(x,s)=>Number.isFinite(x)?n(x)+' '+s:'—';
const opt=(label,val)=>'<div><small>'+label+'</small><b>'+val+'</b></div>';
function makeBody(design,len){
 const outline=design.paths.filter(loop=>area(loop)>0);
 if(outline.length!==1||design.paths.reduce((s,p)=>s+p.length,0)>12000)return null;
 const loop=points=>points.map(({x,y})=>new T.Vector2(x/design.scale,y/design.scale));
 const s=new T.Shape(loop(outline[0]));
 for(const h of design.paths)if(h!==outline[0])s.holes.push(new T.Path(loop(h)));
 // Check the triangulation of the cap before showing it as a blank.
 const geometry=new T.ExtrudeGeometry(s,{depth:len,bevelEnabled:false,steps:1,curveSegments:1});
 const v=geometry.attributes.position;
 let areaSum=0;
 for(let i=0;i<v.count;i+=3){
   if(v.getZ(i)||v.getZ(i+1)||v.getZ(i+2))continue;
   areaSum+=Math.abs((v.getX(i+1)-v.getX(i))*(v.getY(i+2)-v.getY(i))-(v.getX(i+2)-v.getX(i))*(v.getY(i+1)-v.getY(i)))/2;
 }
 if(Math.abs(areaSum-design.section)>design.section*.001){geometry.dispose();return null}
 return geometry;
}
export function openExtrusion(item,q,p,r,apply){
 const dlg=document.createElement('dialog');
 dlg.className='xp-modal';dlg.setAttribute('aria-label','挤压毛坯复核');
 dlg.innerHTML='<div class="xp-top"><h2>挤压毛坯复核</h2><span></span><button data-do="close" aria-label="关闭毛坯复核">×</button></div>'+
 '<div class="xp-grid"><section><div class="xp-tabs"><button data-mode="split">对照</button><button data-mode="raw">挤压坯</button><button data-mode="net">成品</button><button data-mode="section">截面</button><button data-do="fit">复位</button></div>'+
 '<div class="xp-viewport"><canvas aria-label="三维毛坯和成品对比"></canvas><div class="xp-plate" hidden></div></div>'+
 '<div class="xp-slider"><label>成品</label><input type="range" min="0" max="100" value="52" aria-label="对照分界"><label>毛坯</label></div>'+
 '<div class="xp-tip"></div><div class="xp-metrics"></div></section>'+
 '<aside><div class="xp-kinds">'+stockKinds.map((label,j)=>'<button data-kind="'+j+'">'+label+'</button>').join('')+'</div><div class="xp-svg"></div>'+
 '<div class="xp-key">全长覆盖 <span>坯料增加区</span></div>'+
 '<div class="xp-round"><p class="xp-radii"></p><div class="xp-f"><label>采购外径<input type="number" min="0" step="any" data-dia="stockOD">mm</label>'+
 '<label>采购内径<input type="number" min="0" step="any" data-dia="stockID">mm</label></div><p>空白采用几何极限，圆心取投影外框中点。手填直径要包含余量，请核对公差与偏心。</p></div>'+
 '<div class="xp-custom"><h3>后加工孔补实</h3><p>点图中编号或下方孔号，补实后钻孔。贯通内腔默认保留，局部开窗按全长覆盖还原。</p>'+
 '<div class="xp-options"></div><div class="xp-fill"><button data-do="solid">全部补实</button><button data-do="main">仅留最大孔</button><button data-do="empty">恢复全部孔腔</button></div></div>'+
 '<div class="xp-f"><label>外形余量 · 单边<input data-field="outerSkin" type="number" min="0" max="100" step="any">mm</label>'+
 '<label>内腔余量 · 单边<input data-field="innerSkin" type="number" min="0" max="100" step="any">mm</label>'+
 '<label>首端加长<input data-field="endA" type="number" min="0" max="1000000" step="0.5">mm</label>'+
 '<label>尾端加长<input data-field="endB" type="number" min="0" max="1000000" step="0.5">mm</label></div>'+
 '<div class="xp-result"></div><p>外形向外扩，保留内腔向内收。已补实孔和实心棒不计内腔余量。两端加长只计入锯切长度。</p></aside></div>'+
 '<div class="xp-bottom"><a href="./extrusion-guide.html" target="_blank" rel="noopener">计算说明 ↗</a><button data-do="close">取消</button><button class="primary" data-do="apply">应用到当前零件</button></div>';
 const find=s=>dlg.querySelector(s),all=s=>[...dlg.querySelectorAll(s)];
 find('.xp-top span').textContent=item.name+'　·　'+(q.axis||p.axis==='custom'&&'自定'||p.axis)+' 向　'+n(r.length)+' mm';
 const vp=find('.xp-viewport'),canvas=find('canvas'),plate=find('.xp-plate'),slider=find('input[type=range]'),tip=find('.xp-tip');
 const options=find('.xp-options'),holes=q.shape.pockets.slice(0,30);
 options.innerHTML=holes.length?holes.map((h,i)=>'<button data-id="'+i+'">孔 '+(i+1)+'　'+n(h.area,2)+' mm²</button>').join('')+(q.shape.pockets.length>30?'<p>仅列面积最大的 30 个孔，其余按贯通保留。</p>':''):'<p>当前方向没有封闭孔腔。</p>';
 find('[data-do=empty]').hidden=!holes.length;
 find('[data-do=main]').hidden=holes.length<2||q.shape.pockets.length>30;
 find('[data-do=solid]').hidden=!holes.length||q.shape.pockets.length>30;
 for(const input of all('[data-field]'))input.value=p[input.dataset.field];
 document.body.append(dlg);
 for(const input of all('[data-dia]'))input.value=p[input.dataset.dia]??'';
 let kind=+p.stockKind||0,mask=+p.fillMask||0,mode='split',zoom=1,stock=null,draw=null,values,ro,renderer,notice='',boxSize=1;
 const finished=new T.Scene(),blank=new T.Scene(),cam=new T.OrthographicCamera(-1,1,1,-1,.01,10000);
 const spin=new T.Quaternion();
 const world=new T.Matrix4().set(...q.axes.flatMap((a,i)=>[...a,-q.shape.center[i]]),0,0,0,1);
 const net=item.mesh.geometry.clone().applyMatrix4(item.matrix).applyMatrix4(world);
 if(!net.attributes.normal)net.computeVertexNormals();
 const materials=[0x238e89,0xeca343].map(color=>new T.MeshStandardMaterial({color,roughness:.57,metalness:.12,side:T.DoubleSide}));
 const model=new T.Mesh(net,materials[0]);finished.add(model);
 for(const scene of [finished,blank]){
  const light=new T.DirectionalLight(0xfffaf2,2.1);light.position.set(4,7,3);
  const rim=new T.DirectionalLight(0xc8ddfa,1.5);rim.position.set(-4,1,-2);
  scene.add(new T.HemisphereLight(0xffffff,0xe7ecff,1.65),light,rim);
 }
 try{renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true});renderer.setPixelRatio(Math.min(2,window.devicePixelRatio||1))}
 catch{notice='三维显示不可用，请核对截面。'}
 function reset(){
  const long=q.dims[2]>Math.max(...q.dims.slice(0,2))*1.8;
  spin.setFromEuler(long?new T.Euler(-.26,1.04,-.09,'ZXY'):new T.Euler(-.5,.5,q.dims[1]>q.dims[0]?1.28:-.3,'ZXY'));
  zoom=long?Math.min(1.85,Math.max(1,vp.clientWidth/Math.max(1,vp.clientHeight)*.96)):1.05;
 }
 function render(){
  const w=vp.clientWidth,h=vp.clientHeight;
  if(!(w&&h))return;
  const only2d=mode==='section'||!renderer||!stock&&mode!=='net';
  const split=!only2d&&mode==='split';
  plate.hidden=!only2d;canvas.hidden=only2d;
  find('.xp-slider').style.visibility=split?'visible':'hidden';
  vp.classList.toggle('divide',split);
  vp.style.setProperty('--xp-line',slider.value+'%');
  tip.textContent=only2d?(notice||'正截面 · 绿色为轴向覆盖，金色为新增材料'):'拖动旋转 · 滚轮缩放 · 双击复位'+(split?' · 移动分界线对比加工前后':'');
  if(only2d)return;
  renderer.setSize(w,h,false);renderer.setScissorTest(false);renderer.clear();
  const d=boxSize*.55/zoom/Math.min(1,w/h);
  cam.left=-d*w/h;cam.right=-cam.left;cam.top=d;cam.bottom=-d;
  cam.position.z=boxSize*3;cam.near=boxSize*.0001;cam.far=boxSize*6;cam.updateProjectionMatrix();
  model.quaternion.copy(spin);if(stock)stock.quaternion.copy(spin);
  const edge=split?Math.floor(w*(+slider.value/100)):mode==='net'?w:0;
  renderer.setScissorTest(true);
  if(edge){renderer.setScissor(0,0,edge,h);renderer.render(finished,cam)}
  if(edge<w){renderer.setScissor(edge,0,w-edge,h);renderer.render(blank,cam)}
 }
 function rebuild(){
  const f=all('[data-field]');
  const valid=f.every(x=>x.value!==''&&Number.isFinite(x.valueAsNumber)&&x.valueAsNumber>=0&&x.valueAsNumber<=+x.max);
  const dia=k=>{const x=find('[data-dia='+k+']');return x.validity.badInput?NaN:x.value===''?'':x.valueAsNumber};
  values={stockKind:kind,stockOD:kind?dia('stockOD'):'',stockID:kind===1?dia('stockID'):'',fillMask:kind?0:mask,
    ...Object.fromEntries(f.map(x=>[x.dataset.field,x.valueAsNumber]))};
  let d,why;
  if(valid)try{d=stockSection(q.shape,values)}catch(e){why=e.message}
  for(const b of all('[data-kind]'))b.setAttribute('aria-pressed',String(kind===+b.dataset.kind));
  find('.xp-custom').hidden=!!kind;find('.xp-round').hidden=!kind;
  find('[data-dia=stockID]').parentElement.hidden=kind!==1;
  if(kind){
    const radial=roundBounds(q.shape),min=radial.outer+2*values.outerSkin,max=Math.max(0,radial.inner-2*values.innerSkin);
    find('[data-dia=stockOD]').placeholder=n(min,4);find('[data-dia=stockID]').placeholder=n(max,4);
    find('.xp-radii').textContent=why||('外径下限 '+unit(min,'mm')+(kind===1?' · 内径上限 '+unit(max,'mm')+' · 壁厚 '+unit(d?.wall,'mm'):''));
  }
  for(const b of all('[data-id]'))b.setAttribute('aria-pressed',String(Boolean(mask&(1<<+b.dataset.id))));
  const usable=d&&!q.reason;
  find('[data-do=apply]').disabled=!usable;
  const length=r.length+values.endA+values.endB;
  const meter=usable&&r.density?d.section*r.density/1000:null;
  const grams=meter?meter*length:null;
  const caption=q.reason||why||(!d?'请核对余量和补孔范围。':kind!==+p.stockKind?'换料型会清除旧截面、米重、挤压费和回收数据。请复核料价。':(p.manualSection||p.supplierMeter)?'侧栏仍有外部重量依据。这里仅比较几何试坯。':'几何估算，锯缝不计入坯重。');
  const closed=d&&!kind&&d.holes!==q.shape.pockets.length-d.filled;
  find('.xp-result').textContent=(closed?'加余量后孔腔数已变化，请复核截面。':'')+caption;
  find('.xp-metrics').innerHTML=opt('试坯截面',unit(d?.section,'mm²'))+opt('米重',unit(meter,'kg/m'))+opt('锯切毛坯',unit(grams,'g'))+opt('净重',unit(r.mass,'g'));
  plate.innerHTML=find('.xp-svg').innerHTML=sketch(q,d,!kind);
  if(stock){blank.remove(stock);stock.geometry.dispose();stock=null}
  if(renderer){
   let g;
   if(usable)try{g=makeBody(d,length)}catch{}
   if(g){
    g.translate(0,0,-r.length/2-values.endA);
    stock=new T.Mesh(g,materials[1]);blank.add(stock);notice='';
    boxSize=Math.hypot(d.od||q.dims[0]+2*d.outerSkin,d.od||q.dims[1]+2*d.outerSkin,r.length+2*Math.max(values.endA,values.endB));
   }else{
    boxSize=Math.hypot(...q.dims);notice=usable?'端面三角化未通过复核，仅显示截面。':caption;
   }
  }
  render();
 }
 function switchTo(m){
  mode=m;for(const b of all('[data-mode]'))b.setAttribute('aria-pressed',String(mode===b.dataset.mode));render();
 }
 dlg.onclick=e=>{
  const hole=e.target.closest('[data-hole]');
  if(hole){mask^=1<<+hole.dataset.hole;rebuild();return}
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.kind!=null){kind=+b.dataset.kind;rebuild();return}
  if(b.dataset.mode)switchTo(b.dataset.mode);
  if(b.dataset.id!=null){mask^=1<<+b.dataset.id;rebuild()}
  if(b.dataset.do==='solid'){mask=2**holes.length-1;rebuild()}
  if(b.dataset.do==='main'){mask=2**holes.length-2;rebuild()}
  if(b.dataset.do==='empty'){mask=0;rebuild()}
  if(b.dataset.do==='fit'){reset();render()}
  if(b.dataset.do==='close')dlg.close();
  if(b.dataset.do==='apply'&&!b.disabled){apply(values);dlg.close()}
 };
 let anchor;
 canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);anchor=[e.clientX,e.clientY]};
 canvas.onlostpointercapture=()=>anchor=null;
 canvas.onpointermove=e=>{
  if(!anchor)return;
  const dx=e.clientX-anchor[0],dy=e.clientY-anchor[1];
  spin.premultiply(new T.Quaternion().setFromEuler(new T.Euler(dy*.009,dx*.009,0))).normalize();anchor=[e.clientX,e.clientY];render();
 };
 canvas.ondblclick=()=>{reset();render()};
 canvas.onwheel=e=>{e.preventDefault();zoom=Math.max(.45,Math.min(20,zoom*Math.exp(-e.deltaY*.0016)));render()};
 slider.oninput=render;
 for(const x of all('[data-field],[data-dia]'))x.oninput=rebuild;
 dlg.onclose=()=>{ro?.disconnect();renderer?.dispose();renderer?.forceContextLoss();stock?.geometry.dispose();net.dispose();for(const m of materials)m.dispose();dlg.remove()};
 dlg.showModal();reset();rebuild();switchTo(mode);
 ro=new ResizeObserver(render);ro.observe(vp);
}
