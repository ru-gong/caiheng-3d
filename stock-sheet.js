import {sectionMeshes} from './inspect-geometry.js';
import {Vector3,Plane,Matrix4,BufferGeometry,BufferAttribute} from './vendor/three/build/three.module.js';
import {areaPaths,difference,union,FillRule} from './vendor/clipper2/clipper2.mjs';
import {directions} from './stock-probe.js';

const round=x=>+x.toFixed(5);
export const n=(x,d=3)=>Number.isFinite(x)?String(+x.toFixed(d)):'—';
const colors={bad:'#c2393c',warn:'#b76507',good:'#08786d',neutral:'#475f78'};
export async function sliceModel(mesh,w,cancelled=()=>false){
 const g=new BufferGeometry().setAttribute('position',new BufferAttribute(mesh.v,3));
 if(mesh.i)g.setIndex(new BufferAttribute(mesh.i,1));
 const part={mesh:{visible:true,matrixWorld:new Matrix4(),geometry:g}};
 let s;
 try{s=await sectionMeshes([part],new Plane(new Vector3(0,0,1),-w),{cancelled})}
 finally{g.dispose()}
 if(!s)return null;
 if(s.openParts||s.complexParts||s.truncated)throw Error('此处剖线未闭合，试试将剖面移动 0.1 mm。');
 const {x,y}=s.frame.origin;
 return s.ranges.flatMap(r=>(r.contours||[]).map(({xy})=>Array.from({length:xy.length/2},(_,k)=>[xy[2*k]+x,xy[2*k+1]+y])));
}
export async function sliceAll(data,z,uv=null,cancelled=()=>false){
 const w=z-data.origin[2],N=data.scale;
 const to=ls=>union(ls.map(l=>l.map(([x,y])=>({x:Math.round(x*N),y:Math.round(y*N)}))),FillRule.EvenOdd);
 const from=ls=>ls.map(l=>l.map(p=>[p.x/N,p.y/N]));
 const diff=(a,b)=>difference(a,b,FillRule.NonZero);
 const a=await sliceModel(data.old.mesh,w,cancelled);
 if(!a||cancelled())return null;
 const b=await sliceModel(data.now.mesh,w,cancelled);
 if(!b||cancelled())return null;
 const old=to(a),now=to(b);
 const blank=w>=data.blank.lo&&w<=data.blank.hi?to(data.blank.loops):[];
 const plus=diff(now,old),minus=diff(old,now),gaps=diff(now,blank),prior=diff(old,blank);
 const more=from(plus),less=from(minus),line=uv?.[1]??-data.origin[1];
 let span=0,at=null,kind=null;
 for(const [name,loops] of [['more',more],['less',less]]){
  const crosses=[];
  for(const l of loops){
   let [a,b]=l.at(-1);
   for(const [x,y] of l){
    if((b>line)!==(y>line))crosses.push(a+(x-a)*(line-b)/(y-b));
    a=x;b=y;
   }
  }
  crosses.sort((a,b)=>a-b);
  for(let j=1;j<crosses.length;j+=2){
   const a=crosses[j-1],b=crosses[j];
   if(uv&&(uv[0]<a-1/N||uv[0]>b+1/N))continue;
   if(b-a>span){span=b-a;at=[a,line,b];kind=name}
  }
  if(at)break;
 }
 const mm=p=>Math.max(0,areaPaths(p)/N**2);
 return {old:from(old),now:from(now),blank:from(blank),more,less,
  missing:mm(gaps)<.0001?[]:from(gaps),priorMissing:mm(prior)<.0001?[]:from(prior),
  oldArea:mm(old),newArea:mm(now),moreArea:mm(plus),lessArea:mm(minus),
  lack:mm(gaps),priorLack:mm(prior),span,at,kind,z};
}
export function sheetView(host,onPick,onReset,onProbe){
 let camera,base,drag,scene,focus=null,layers,keys,probe=null,region=null,paused=false;
 const ctrl=new AbortController(),events={signal:ctrl.signal};
 const path=ls=>ls.map(l=>'M'+l.map(([x,y])=>round(x)+' '+round(-y)).join('L')+'Z').join('');
 const group=(ls,fill,stroke='none',w=1,dash='')=>'<path d="'+path(ls)+'" fill-rule="evenodd" fill="'+fill+'" stroke="'+stroke+'" vector-effect="non-scaling-stroke" stroke-width="'+w+'" stroke-dasharray="'+dash+'"/>';
 const line=(x,y,a,b,c)=>'<path d="M'+x+' '+y+'L'+a+' '+b+'" fill="none" stroke="'+c+'" stroke-width="1.6" vector-effect="non-scaling-stroke"/>';
 function draw(){
  if(!scene||host.hidden||paused)return;
  const {x,y,s}=camera,W=host.clientWidth||600,H=host.clientHeight||420,R=W/H;
  const h=s/R;
  const {a,b,c,cut,m,part,side,axes}=scene;
  const unit=s/W;
  let content=(layers.blank?group(c,'#ddd5f56e','#7855b6',2):'')+
   (layers.now?group(b,'#8bc4e67e','#146ea8',1.65):'')+
   (layers.old?group(a,layers.now?'none':'#e6974545','#da762a',1.6,'6 4'):'');
  if(cut&&layers.now&&layers.old){
   content+=group(cut.more,'#1386c9','#166ea6',.8)+group(cut.less,'#ef9548','#ad5e17',.8);
  }
  if(!cut&&layers[side]&&layers.blank&&part.short>=.0001)content+=group(part.unmet,'#fabe47b3','#d59220',1);
  if(layers[side]&&layers.blank&&(cut||part.deficit>=.0001||part.count))
   content+=group(cut?(side==='old'?cut.priorMissing:cut.missing):part.missing,'#e44553bd','#ca2633',1.75);
  const badge=(px,py,title,color,dy=-38)=>{
   const u=unit,L=Math.max(76,12*title.length+18)*u;
   const bx=Math.min(x+s/2-L/2-3*u,Math.max(x-s/2+L/2+3*u,px));
   const by=Math.max(y-h/2+17*u,Math.min(y+h/2-17*u,py+dy*u));
   return line(px,py,bx,by,color)+'<rect x="'+(bx-L/2)+'" y="'+(by-12*u)+'" width="'+L+'" height="'+24*u+'" rx="'+5*u+'" fill="'+color+'"/><text x="'+bx+'" y="'+(by+4*u)+'" text-anchor="middle" font-size="'+12*u+'" fill="white" font-weight="600">'+title+'</text>';
  };
  if(cut?.at&&cut.span>.001&&layers.now&&layers.old){
   const [u,v,r]=cut.at;
   content+=line(u,-v,r,-v,'#113860')+[u,r].map(p=>line(p,-v-4*unit,p,-v+4*unit,'#113860')).join('')+
      badge((u+r)/2,-v,axes[0].name+' 向'+(cut.kind==='less'?'移除 ':'新增 ')+n(cut.span,2)+' mm','#113860',-47);
  }
  if(!cut&&region&&layers.blank&&layers[side]){
   const {loops,at,title}=region;
   content+=group(loops,'#962a7044','#94235e',2.4);
   if(at)content+=badge(at[0],-at[1],title,'#94235e',-47);
  }
  if(!cut&&!region&&!probe&&layers[side]&&layers.blank){
   for(const a of m){
    if(a.id==='lo'||a.id==='hi')continue;
    const [u,v]=a.p,[r,t]=a.q,color=colors[a.tone],f=focus===a.id;
    content+='<g data-point="'+a.id+'" style="cursor:pointer">'+line(u,-v,r,-t,color)+
      '<circle cx="'+u+'" cy="'+(-v)+'" r="'+(f?6:4)*unit+'" fill="'+color+'" stroke="white" stroke-width="'+1.5*unit+'"/>'+
      (f||!focus&&['outer','inner'].includes(a.id)?badge(u,-v,a.label,color,a.id==='outer'?39:-36):'')+'</g>';
   }
  }
  if(probe){
   const [a,b]=probe.uv,r=11*unit;
   content+='<circle cx="'+a+'" cy="'+(-b)+'" r="'+(r*.65)+'" stroke="#fff" stroke-width="'+3*unit+'" fill="none"/>'+
    '<circle cx="'+a+'" cy="'+(-b)+'" r="'+(r*.65)+'" stroke="#092e49" stroke-width="'+1.5*unit+'" fill="none"/>'+
    line(a-r,-b,a+r,-b,'#092e49')+line(a,-b-r,a,-b+r,'#092e49');
  }
  const l=x-s/2+23*unit,t=y+h/2-19*unit;
  const axis=(j,dx,dy)=>{
   const {name,sign}=axes[j],a=l+dx*22*unit,b=t+dy*22*unit;
   return line(l,t,a,b,'#385973')+
    '<text x="'+(a+(dx*12-dy*3)*unit)+'" y="'+(b+(dy*5+dx*4)*unit)+'" fill="#385973" font-size="'+11*unit+'" text-anchor="middle">'+(sign===1?'+':'−')+name+'</text>';
  };
  content+=axis(0,1,0)+axis(1,0,-1);
  host.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="'+[x-s/2,y-h/2,s,h].join(' ')+'">'+content+'</svg>';
 }
 function framing(){
  let x=Infinity,y=Infinity,u=-Infinity,v=-Infinity;
  for(const loops of keys)for(const l of loops)for(const [a,b] of l){
   x=Math.min(x,a);u=Math.max(u,a);y=Math.min(y,b);v=Math.max(v,b);
  }
  const R=(host.clientWidth||600)/(host.clientHeight||420);
  const s=Math.max(u-x,(v-y)*R,1);
  return {x:(x+u)/2,y:-(y+v)/2,s:s*1.25};
 }
 function reset(){
  if(!scene)return;
  base=framing();camera={...base};focus=null;region=null;draw();
 }
 function resize(){
  if(!scene||host.hidden||paused)return;
  const full=camera?.s===base?.s&&camera.x===base.x&&camera.y===base.y;
  base=framing();
  if(region)return highlight(region);
  if(full)camera={...base};
  draw();
 }
 function highlight(item){
  if(!scene||scene.cut)return;
  region=item;focus=null;
  if(item?.box){
   const [x,y,u,v]=item.box,R=host.clientWidth/host.clientHeight||1;
   camera={x:(u+x)/2,y:-(v+y)/2,s:Math.min(base.s,Math.max(base.s/12,Math.max(u-x,(v-y)*R)*1.4))};
  }
  draw();
 }
 function select(mark){
  if(!mark||!scene||scene.cut)return reset();
  if(['lo','hi'].includes(mark.id))return;
  focus=mark.id;region=null;
  const [x,y]=mark.p,[u,v]=mark.q;
  camera={x:(x+u)/2,y:-(y+v)/2,s:Math.min(base.s,Math.max(base.s/6,Math.hypot(u-x,v-y)*4))};draw();
 }
 host.addEventListener('wheel',e=>{
  if(!scene||paused)return;e.preventDefault();const b=host.getBoundingClientRect();
  const s=Math.max(base.s*.002,Math.min(base.s*4,camera.s*Math.exp(e.deltaY*.0018)));
  camera.x+=(camera.s-s)*(e.clientX-b.left-b.width/2)/b.width;camera.y+=(camera.s-s)*(e.clientY-b.top-b.height/2)/b.width;
  camera.s=s;draw();
 },{...events,passive:false});
 host.addEventListener('pointerdown',e=>{
  const id=e.target.closest('[data-point]')?.dataset.point;
  if(id){onPick(id);return}
  if(!camera||paused||e.button!==0)return;
  host.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,c:{...camera}};
 },events);
 host.addEventListener('pointermove',e=>{
  if(!drag)return;
  if(!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4)return;
  drag.moved=true;
  camera.x=drag.c.x-(e.clientX-drag.x)*drag.c.s/host.clientWidth;
  camera.y=drag.c.y-(e.clientY-drag.y)*drag.c.s/host.clientWidth;draw();
 },events);
 host.addEventListener('pointerup',e=>{
  if(!drag||drag.moved||Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>=4)return;
  drag=null;
  const b=host.getBoundingClientRect(),unit=camera.s/b.width;
  onProbe?.([camera.x+(e.clientX-b.left-b.width/2)*unit,-camera.y-(e.clientY-b.top-b.height/2)*unit]);
 },events);
 host.addEventListener('lostpointercapture',()=>drag=null,events);
 host.addEventListener('dblclick',()=>{reset();onReset?.()},events);
 const observer=new ResizeObserver(resize);observer.observe(host);
 return {show(data,part,m,visible,cut,preserve=false){
   layers=visible;paused=false;
   const keep=preserve&&scene?.data===data&&!!cut===!!scene.cut;
   focus=null;region=null;
   scene={a:cut?.old||data.old.loops,b:cut?.now||data.now.loops,c:cut?.blank||data.blank.loops,cut,m,part,
    data,side:part===data.old?'old':'now',axes:directions(data)};
   keys=[data.old.loops,data.now.loops,data.blank.loops];
   if(keep)resize();else reset();
  },layers:l=>{layers=l;draw()},probe:q=>{probe=q;draw()},highlight,reset,select,resize,
  pause(){paused=true;drag=null;host.replaceChildren()},
  dispose(){ctrl.abort();observer.disconnect();host.replaceChildren()}};
}
