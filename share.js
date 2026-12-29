import * as T from './vendor/three/build/three.module.js';
import {$,dialog,download,esc,fmt} from './ui.js';

// Deliberately serialize only vertices referenced by the chosen triangle indices.
// A GLB may share one larger attribute buffer across several private primitives.
function encode(bytes){
 const a=new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 let s='';for(let k=0;k<a.length;k+=24576)s+=btoa(String.fromCharCode(...a.subarray(k,k+24576)));
 return s;
}
function triangleRange(g){
 const start=g.drawRange?.start??0,max=g.index?.count??g.attributes.position.count;
 const end=Math.min(max,start+(g.drawRange?.count??Infinity));
 if(!Number.isSafeInteger(start)||start<0||!Number.isSafeInteger(end)||end<=start||(end-start)%3)
   throw Error('所选零件缺少完整三角形，请检查显示网格。');
 return {start,end};
}
function vertex(g,k){
 const i=g.index?g.index.getX(k):k;
 if(i>=g.attributes.position.count||i<0||!Number.isInteger(i))throw Error('无效的三角网格引用');
 return i;
}
// An accessor bounding box may cover unused vertices from other primitives.
// Recenter using only the actual triangles, before converting to float32.
function selectedCenter(parts){
 const bounds=new T.Box3(),point=new T.Vector3();
 for(const p of parts){
   const g=p.mesh.geometry,{start,end}=triangleRange(g);
   for(let k=start;k<end;k++){
     point.fromBufferAttribute(g.attributes.position,vertex(g,k)).applyMatrix4(p.matrix);
     bounds.expandByPoint(point);
   }
 }
 const center=bounds.getCenter(point);
 if(!center.toArray().every(Number.isFinite))throw Error('所选网格坐标有误，请核对图纸。');
 return center;
}
export function transferPart(part,origin,name){
 const g=part.mesh.geometry,attr=g.attributes.position,n=g.attributes.normal;
 const {start,end}=triangleRange(g),total=end-start,capacity=Math.min(attr.count,total);
 const ids=new Int32Array(attr.count).fill(-1),pos=new Float32Array(capacity*3),norm=new Int16Array(capacity*3);
 const idx=new Uint32Array(total),vec=new T.Vector3(),normalMatrix=new T.Matrix3().getNormalMatrix(part.matrix);
 let count=0;
 for(let k=start;k<end;k++){
   const i=vertex(g,k);
   if(ids[i]===-1){
     vec.fromBufferAttribute(attr,i).applyMatrix4(part.matrix).sub(origin).toArray(pos,count*3);
     if(n)vec.fromBufferAttribute(n,i).applyNormalMatrix(normalMatrix).multiplyScalar(32767).round().toArray(norm,count*3);
     ids[i]=count++;
   }
   idx[k-start]=ids[i];
 }
 if(part.matrix.determinant()<0)for(let k=0;k<total;k+=3){const tmp=idx[k];idx[k]=idx[k+1];idx[k+1]=tmp}
 const lines=part.line?.geometry.index?.array;
 let edges=[];
 if(lines)for(let i=0;i<lines.length;i+=2){
   const a=ids[lines[i]],b=ids[lines[i+1]];if(a>=0&&b>=0)edges.push(a,b);
 }
 return {name,color:part.displayColor.getHex(),v:encode(pos.subarray(0,count*3)),n:n?encode(norm.subarray(0,count*3)):'',
   i:encode(idx),l:encode(new Uint32Array(edges))};
}
// This function runs in a new standalone document, without any reference to the authoring app.
function portableViewer(T,OrbitControls,items){
 const get=k=>document.getElementById(k),v=()=>new T.Vector3(),pane=get('pane');
 const renderer=new T.WebGLRenderer({antialias:true,alpha:true});
 renderer.setPixelRatio(Math.min(2,devicePixelRatio));renderer.localClippingEnabled=true;
 pane.prepend(renderer.domElement);get('waiting').hidden=true;
 const camera=new T.PerspectiveCamera(26,1,.1,1e5),scene=new T.Scene(),controls=new OrbitControls(camera,renderer.domElement);
 camera.position.set(1,.67,1.24);controls.zoomToCursor=true;
 const base=new T.HemisphereLight(0xffffff,0xc5d6e2,1.65),light=new T.DirectionalLight(0xfff9ed,1.93),rim=new T.DirectionalLight(0xe9f6ff,1.28);
 light.position.set(-2,4,3);rim.position.set(4,1,-2);scene.add(base,light,rim);
 const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer;
 const extent=new T.Box3(),parts=[];
 let solo=null,paint=0,active=null;
 function render(){
   if(!paint)paint=requestAnimationFrame(()=>{
     paint=0;
     const d=controls.getDistance();
     camera.near=Math.max(d/100,.000001);camera.far=Math.max(d*2,d+extent.getSize(v()).length()*4);camera.updateProjectionMatrix();
     renderer.render(scene,camera);
   });
 }
 for(const data of items){
   const g=new T.BufferGeometry();
   g.setAttribute('position',new T.BufferAttribute(new Float32Array(bytes(data.v)),3));
   g.setIndex(new T.BufferAttribute(new Uint32Array(bytes(data.i)),1));
   if(data.n)g.setAttribute('normal',new T.Int16BufferAttribute(new Int16Array(bytes(data.n)),3,true));else g.computeVertexNormals();
   g.computeBoundingBox();extent.union(g.boundingBox);
   const m=new T.Mesh(g,new T.MeshPhongMaterial({color:data.color,side:T.DoubleSide,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1,specular:0x23374a}));
   const edges=new T.BufferGeometry();
   edges.setAttribute('position',g.attributes.position);edges.setIndex(new T.BufferAttribute(new Uint32Array(bytes(data.l)),1));
   const line=new T.LineSegments(data.l?edges:new T.EdgesGeometry(g,26),new T.LineBasicMaterial({color:0x283a50,opacity:.68,transparent:true}));
   m.add(line);scene.add(m);
   const b=document.createElement('button'),dot=document.createElement('i');dot.style.background='#'+m.material.color.getHexString();
   b.append(dot,document.createTextNode(data.name));get('items').append(b);
   const p={m,b,line,color:data.color,center:g.boundingBox.getCenter(v()),name:data.name};
   parts.push(p);b.onclick=()=>select(p,true);b.ondblclick=()=>isolate(p);
 }
 const center=extent.getCenter(v()),r=extent.getSize(v()).length()/2;
 controls.minDistance=r*1e-5;controls.maxDistance=r*36;
 function select(p,fromList=false){
   if(solo&&p&&solo!==p)solo=p;
   active=p;
   for(const o of parts){o.b.classList.toggle('on',o===p);o.m.material.color.setHex(p===o&&!solo?0xefa43a:o.color);o.m.visible=!solo||o===solo}
   if(p&&!fromList)p.b.scrollIntoView({block:'nearest'});
   get('one').disabled=!p;get('one').textContent=solo?'显示全部':'单独放大';
   const size=(p?p.m.geometry.boundingBox:extent).getSize(v()).toArray().map(x=>+x.toFixed(3)).join(' × ');
   get('status').textContent=(p?p.name:'整体包络')+'　'+size+' mm';
   if(solo)fit();else render();
 }
 function fit(){
   const box=new T.Box3();
   for(const p of parts)if(p.m.visible)box.union(p.m.geometry.boundingBox.clone().translate(p.m.position));
   const dir=camera.position.clone().sub(controls.target).normalize();
   const tx=Math.tan(camera.fov*Math.PI/360),right=v().crossVectors(camera.up,dir).normalize(),up=v().crossVectors(dir,right),c=box.getCenter(v());
   let dist=0;
   for(let k=0;k<8;k++){
    const a=box.min,b=box.max,u=new T.Vector3(k&1?a.x:b.x,k&2?a.y:b.y,k&4?a.z:b.z).sub(c);
    dist=Math.max(dist,u.dot(dir)+Math.max(Math.abs(u.dot(right))/(tx*camera.aspect*.86),Math.abs(u.dot(up))/(tx*.84)));
   }
   box.getCenter(controls.target);camera.position.copy(controls.target).addScaledVector(dir,dist);controls.update();render();
 }
 function isolate(p){solo=p;select(p);fit()}
 function resize(){camera.aspect=pane.clientWidth/Math.max(1,pane.clientHeight);renderer.setSize(pane.clientWidth,pane.clientHeight);fit()}
 get('one').onclick=()=>isolate(solo?null:active);
 get('fit').onclick=fit;get('list').onclick=()=>{get('items').hidden=!get('items').hidden;resize()};
 get('edges').onclick=()=>{for(const p of parts)p.line.visible=!p.line.visible;get('edges').classList.toggle('on',parts[0].line.visible);render()};
 get('spread').onclick=()=>{
   const on=get('spread').classList.toggle('on');
   for(const p of parts)p.m.position.copy(p.center).sub(center).multiplyScalar(on?1.3:0);fit();
 };
 const plane=new T.Plane();
 function section(){
   const axis=get('axis').value,a=['x','y','z'].indexOf(axis);
   get('pos').hidden=a<0;
   if(a>=0){plane.normal.set(0,0,0).setComponent(a,-1);plane.constant=center[axis]+extent.getSize(v())[axis]*get('pos').value/200}
   renderer.clippingPlanes=a<0?[]:[plane];render();
 }
 get('axis').onchange=section;get('pos').oninput=section;
 const ray=new T.Raycaster();
 let down;
 renderer.domElement.onpointerdown=e=>down=[e.clientX,e.clientY];
 renderer.domElement.onpointerup=e=>{
   if(!down||Math.hypot(e.clientX-down[0],e.clientY-down[1])>4)return;
   const b=pane.getBoundingClientRect();
   ray.setFromCamera(new T.Vector2((e.clientX-b.left)/b.width*2-1,1-2*(e.clientY-b.top)/b.height),camera);
   const hit=ray.intersectObjects(parts.filter(o=>o.m.visible).map(o=>o.m),false).find(h=>!renderer.clippingPlanes.length||plane.distanceToPoint(h.point)>=0);
   if(hit)select(parts.find(o=>o.m===hit.object));else if(!solo)select(null);
 };
 renderer.domElement.ondblclick=()=>{if(active)isolate(solo?null:active)};
 controls.addEventListener('change',render);addEventListener('resize',resize);select(null);resize();
}
export async function shareDocument(parts,withNames,includeHidden=false){
 parts=parts.filter(p=>includeHidden===true||p.mesh.visible!==false);
 if(!parts.length)throw Error('没有可导出的可见选中件。请先显示目标零件，或明确勾选包含隐藏件。');
 const [three,orbit,licence,earcut]=await Promise.all(['build/three.module.js','examples/jsm/controls/OrbitControls.js','LICENSE','../licenses/earcut-2.2.4.txt'].map(async name=>{
   const r=await fetch('./vendor/three/'+name);if(!r.ok)throw Error('离线渲染库不完整，请重新校验前端依赖');return r.text();
 }));
 const origin=selectedCenter(parts);
 const items=parts.map((p,i)=>transferPart(p,origin,withNames?p.name:'零件 '+(i+1)));
 const modules={imports:{three:'data:text/javascript;base64,'+encode(new TextEncoder().encode(three)),orbit:'data:text/javascript;base64,'+encode(new TextEncoder().encode(orbit))}};
 const lines=JSON.stringify(items).replaceAll('<','\\u003c');
 return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>零件讲图 · 采衡 3D</title>'+
 '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' data:; style-src \'unsafe-inline\'; img-src data:">'+
 '<style>*{box-sizing:border-box}body{display:flex;flex-direction:column;margin:0;height:100dvh;color:#172b3b;font:14px/1.55 system-ui,sans-serif}header,footer{padding:10px 14px;display:flex;gap:8px;align-items:center;white-space:nowrap;overflow:auto}strong{margin-right:8px;color:#087c72}button,select{font:inherit;background:#eff3f6;border:0;border-radius:6px;color:inherit;padding:6px 10px;cursor:pointer}button:disabled{opacity:.45}button:hover,.on{background:#dbf2eb;color:#087c72}main{flex:1;display:flex;min-height:0;border-block:1px solid #d7e0e6}aside{width:min(30%,234px);overflow:auto;padding:10px}aside button{display:block;text-align:left;width:100%;overflow-wrap:anywhere;background:white;margin:2px 0}i{width:.8em;height:.8em;display:inline-block;margin-right:7px;border-radius:3px}section{flex:1;min-width:0;position:relative;background:radial-gradient(#fafcfe,#e7edf1)}section canvas{display:block}footer{font-size:12px;color:#576c7b}footer b{margin-right:auto}#pos{position:absolute;left:20%;bottom:10%;width:60%;accent-color:#087c72}#waiting{position:absolute;top:45%;text-align:center;width:100%}details{max-height:25vh;overflow:auto}pre{white-space:pre-wrap}#status{white-space:normal}</style>'+
 '<header><strong>采衡 3D</strong><button id="list">'+items.length+' 件</button><button id="one">单独放大</button><button id="fit">适配</button><button id="spread">爆炸</button><button class="on" id="edges">带边着色</button><select id="axis" aria-label="剖切"><option value="">不剖切</option><option value="x">X 轴剖切</option><option value="y">Y 轴剖切</option><option value="z">Z 轴剖切</option></select></header>'+
 '<main><aside id="items"></aside><section id="pane"><div id="waiting">正在加载，请使用支持 WebGL 2 的新版浏览器打开。</div><input id="pos" type="range" min="-100" max="100" value="0" hidden></section></main><footer><b id="status"></b>显示网格，仅供评审　·　拖动旋转　滚轮缩放　双击放大<details><summary>许可</summary><pre>'+esc(licence+'\n\n'+earcut)+'</pre></details></footer>'+
 '<script type="importmap">'+JSON.stringify(modules)+'</script><script type="module">import * as T from "three";import {OrbitControls} from "orbit";('+portableViewer.toString()+')(T,OrbitControls,'+lines+');</script></html>';
}
export function shareDialog(parts,notify){
 if(!parts.length)return notify('请先选中需要提供的零件');
 const shown=parts.filter(p=>p.mesh.visible!==false),hidden=parts.length-shown.length;
 const faces=list=>list.reduce((s,p)=>s+p.tris,0);
 const limit=list=>list.length>500||faces(list)>800000;
 const advice='单文件讲图页支持 500 件以内、合计不超过 80 万三角面。可缩小范围，或改用评审截图。';
 if(limit(shown))return dialog('请分批导出讲图页','<p>可见选中 '+shown.length+' 件、'+fmt(faces(shown),0)+' 三角面。'+advice+'</p>');
 dialog('导出所选零件 · 交互讲图页','<p><b id="shareSummary"></b></p>'+
 (hidden?'<div class="rvScope"><label><input type="checkbox" id="shareHidden"> 同时导出 '+hidden+' 件隐藏的选中件及其完整网格</label></div>':'')+
 '<p id="shareParts" style="max-height:22vh;overflow:auto"></p>'+
 '<p>单文件可离线旋转、剖切和爆炸。包含本次导出零件<b>完整的可提取三维网格</b>，包括截面背后或被遮挡的区域。自动移除装配路径、批注、测算和其它零件。</p>'+
 '<label><input type="checkbox" id="shareNames"> 使用图中原始零件名，可能含文件名或路径（默认改用序号）</label><p class="muted">无需提供三维数据时，请使用供应商版澄清单。生成文件只保存到本机。</p><button class="primary" id="shareOK">生成讲图预览</button>');
 const current=()=>$('shareHidden')?.checked?parts:shown;
 function refresh(){
   const list=current(),tooMany=limit(list);
   $('shareSummary').textContent='将导出 '+list.length+' / '+parts.length+' 件　·　'+fmt(faces(list),0)+' 三角面';
   $('shareParts').textContent=tooMany?advice:list.length?list.map(p=>p.name+(p.mesh.visible?'':'（隐藏中）')).join('、'):'选中件均已隐藏。请返回显示目标零件，或明确勾选包含隐藏件。';
   $('shareOK').disabled=tooMany||!list.length;
 }
 if(hidden)$('shareHidden').onchange=refresh;
 refresh();
 $('shareOK').onclick=async e=>{
   const list=current(),count=list.length,names=$('shareNames').checked,b=e.currentTarget;
   const includeHidden=$('shareHidden')?.checked===true;
   if(!count||limit(list))return;
   b.disabled=true;b.textContent='生成中…';
   $('shareNames').disabled=true;if(hidden)$('shareHidden').disabled=true;
   try{const html=await shareDocument(list,names,includeHidden);
     if(!$('dialog').open||!b.isConnected)return;
     const blob=new Blob([html],{type:'text/html;charset=utf-8'});
     dialog('交互讲图预览 · '+count+' 件','<div class="row"><button class="primary" id="shareDownload">下载离线 HTML</button><span class="muted">'+fmt(blob.size/1e6,1)+' MB · '+(names?'含原始名称':'已改用序号')+(includeHidden?' · 含 '+hidden+' 件隐藏件':'')+' · 含可提取的完整选件网格</span></div><iframe title="交互讲图预览" sandbox="allow-scripts" id="shareView"></iframe>');
     $('shareView').srcdoc=html;
     $('shareDownload').onclick=()=>download(blob,'零件讲图-'+count+'件.html');
     $('dialog').addEventListener('close',()=>$('shareView')?.remove(),{once:true})}
   catch(err){
     if(!b.isConnected)return;
     b.disabled=false;b.textContent='重试';
     $('shareNames').disabled=false;if(hidden)$('shareHidden').disabled=false;
     notify(err.message)
   }
 };
}
