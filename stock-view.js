import * as T from './vendor/three/build/three.module.js';

// The local viewer has its own camera, scene, transform, renderer and controls.
// Attribute arrays are read-only. No change to the assembly or its appearance.
const V=(...a)=>new T.Vector3(...a);
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const fmt=x=>String(+x.toFixed(3));
const xyz=['U','V','W'];

function silhouette(points) {
  const pts=points.slice().sort((a,b)=>a.x-b.x||a.y-b.y);
  function chain(list) {
    const stack=[];
    for(const c of list){
      while(stack.length>1){
        const a=stack.at(-2),b=stack.at(-1);
        if((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)>0)break;
        stack.pop();
      }
      stack.push(c);
    }
    stack.pop();return stack;
  }
  return chain(pts).concat(chain(pts.reverse()));
}
export function createStockView(container,part,{onAxis=()=>{},onStatus=()=>{}}={}) {
  const g=part.mesh.geometry,sourceMatrix=(part.matrix||part.mesh.matrixWorld).clone();
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',g.getAttribute('position'));
  if(g.index)geometry.setIndex(g.index);
  if(g.getAttribute('normal'))geometry.setAttribute('normal',g.getAttribute('normal'));
  const triangles=(g.index?.count??g.getAttribute('position').count)/3;
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.01,1e5);
  const material=new T.MeshPhongMaterial({color:0x5f99ad,side:T.DoubleSide,
    specular:0x324f5e,shininess:24,flatShading:!geometry.getAttribute('normal'),
    polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1});
  const model=new T.Mesh(geometry,material);
  model.frustumCulled=false;model.matrixAutoUpdate=false;
  const sun=new T.DirectionalLight(0xfffaf0,2.2),rim=new T.DirectionalLight(0xd9f4ff,1.1);
  scene.add(model,sun,rim,new T.HemisphereLight(0xf7fcff,0xc5d2dd,1.65));
  const chart=document.createElement('canvas');
  chart.setAttribute('aria-label','毛坯和零件叠加。拖动旋转，滚轮缩放。');
  const ctx=chart.getContext('2d');
  if(!ctx)throw Error('无法建立局部预览。毛坯计算仍可使用。');
  const controller=new AbortController(),opts={signal:controller.signal};
  let renderer=null,edges=null,frame=0,disposed=false;
  let w=0,h=0,dpr=1,scale=1,zoom=1,radius=1,panX=0,panY=0;
  let stock=null,axes=null,size=null,drag=null,show=true,picking=false;
  let eye=V(.91,.62,1.19).normalize(),up=V(0,1,0),right=V(1,0,0);
  const limited=triangles>3500;
  function fallback() {
    if(renderer){renderer.domElement.remove();renderer.dispose();renderer=null;}
    onStatus(limited?'轻量预览 · 显示抽样三角面，计算覆盖全部顶点':'轻量预览 · 全部三角面');
    request();
  }
  if(typeof WebGL2RenderingContext!=='undefined'&&
      !(g.getAttribute('position').array instanceof Float64Array)&&triangles<=1500000) {
    try {
      renderer=new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'});
      renderer.setClearColor(0xffffff,0);
      renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();fallback();},opts);
      if(triangles<15000){
        edges=new T.LineSegments(new T.EdgesGeometry(geometry,28),
          new T.LineBasicMaterial({color:0x263f4e,transparent:true,opacity:.57}));
        edges.frustumCulled=false;model.add(edges);
      }
      container.append(renderer.domElement);
    }catch{fallback();}
  }else fallback();
  container.append(chart);

  function request(){
    if(!disposed&&!frame)frame=requestAnimationFrame(draw);
  }
  function basis() {
    right.crossVectors(up,eye);
    if(right.lengthSq()<1e-12)right.crossVectors(Math.abs(eye.x)<.85?V(1,0,0):V(0,1,0),eye);
    right.normalize();up.crossVectors(eye,right).normalize();
  }
  function project(p) {
    return {x:w/2+panX+p.dot(right)*scale,y:h/2+panY-p.dot(up)*scale,z:p.dot(eye)};
  }
  function path(pts,close=false) {
    ctx.beginPath();ctx.moveTo(pts[0].x,pts[0].y);
    for(let i=1;i<pts.length;i++)ctx.lineTo(pts[i].x,pts[i].y);
    if(close)ctx.closePath();
  }
  function wire(pts,solid=true,close=false,color) {
    path(pts,close);
    ctx.strokeStyle=color||(solid?'#b86516':'#b46e2690');
    ctx.lineWidth=solid?1.65:1.05;ctx.setLineDash(solid?[]:[5,4]);ctx.stroke();ctx.setLineDash([]);
  }
  function wash(points) {
    const boundary=silhouette(points);
    if(boundary.length<3)return;
    path(boundary,true);ctx.fillStyle='rgba(239,166,56,.13)';ctx.fill();
  }
  const used=[];
  function annotation(a,b,text,color='#8a4909') {
    const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
    if(len<24)return;
    ctx.font='600 12px system-ui, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
    const width=ctx.measureText(text).width+13;
    const x=(a.x+b.x)*.5,y=(a.y+b.y)*.5;
    const n=(x-w/2-panX)*dy-(y-h/2-panY)*dx>=0?1:-1;
    for(const step of [18,36,-18]){
      const tx=clamp(x+n*dy/len*step,width*.5+4,w-width*.5-4),ty=clamp(y-n*dx/len*step,15,h-15);
      if(Math.abs(tx-x)>48||Math.abs(ty-y)>48)continue;
      if(used.some(u=>Math.abs(u.x-tx)<(u.width+width)/2+3&&Math.abs(u.y-ty)<24))continue;
      used.push({x:tx,y:ty,width});
      ctx.fillStyle='rgba(255,255,255,.94)';ctx.beginPath();
      if(ctx.roundRect)ctx.roundRect(tx-width/2,ty-10,width,20,4);
      else ctx.rect(tx-width/2,ty-10,width,20);
      ctx.fill();ctx.fillStyle=color;ctx.fillText(text,tx,ty);
      break;
    }
  }
  function boxShell() {
    const points=[];
    for(let i=0;i<8;i++){
      const p=V();
      for(let j=0;j<3;j++)p.addScaledVector(axes[j],(i&(1<<j)?.5:-.5)*size[j]);
      points.push(project(p));
    }
    wash(points);
    const labels=[];
    for(let j=0;j<3;j++){
      let best=-Infinity,pair=null;
      for(let i=0;i<8;i++)if(!(i&(1<<j))){
        const a=points[i],b=points[i|(1<<j)];
        let visible=false;
        for(let k=0;k<3;k++)if(k!==j&&axes[k].dot(eye)*(i&(1<<k)?1:-1)>1e-8)visible=true;
        wire([a,b],visible);
        if(!visible)continue;
        const q=Math.abs((a.x-w/2-panX)*(b.y-a.y)-(a.y-h/2-panY)*(b.x-a.x));
        if(q>best){pair=[a,b];best=q;}
      }
      if(pair)labels.push([...pair,xyz[j]+' '+fmt(size[j])]);
    }
    for(const row of labels)annotation(...row);
  }
  function roundShell() {
    const [u,v,n]=axes,r=size[0]/2,L=size[2]/2;
    const P=(t,s)=>project(V().addScaledVector(n,s*L).addScaledVector(u,r*Math.cos(t)).addScaledVector(v,r*Math.sin(t)));
    const ring=s=>Array.from({length:128},(_,i)=>P(i*Math.PI/64,s));
    const sign=eye.dot(n)>=0?1:-1;
    const near=ring(sign),far=ring(-sign);
    wash(near.concat(far));wire(far,false,true);wire(near,true,true);
    const t=Math.atan2(v.dot(eye),u.dot(eye))+Math.PI/2;
    for(const a of [t,t+Math.PI])wire([P(a,1),P(a,-1)]);
    const start=project(times(n,-1.12*L)),stop=project(times(n,1.12*L));
    wire([start,stop],false,false,'#366780b0');
    annotation(P(t,1),P(t,-1),'L '+fmt(size[2]));
    const x=P(t,sign),y=P(t+Math.PI,sign);wire([x,y],false);
    annotation(x,y,'Ø '+fmt(size[0]));
  }
  function times(n,k){return n.clone().multiplyScalar(k);}
  function compass() {
    const origin={x:42,y:h-39};
    ctx.font='bold 11px system-ui, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
    for(const [i,n] of axes.entries()){
      const dx=n.dot(right),dy=-n.dot(up);
      const c=['#b14e45','#087b67','#396bab'][i];
      wire([origin,{x:origin.x+dx*23,y:origin.y+dy*23}],true,false,c);
      ctx.fillStyle=c;ctx.fillText(xyz[i],origin.x+dx*32,origin.y+dy*32);
    }
  }
  // Canvas painter for low-memory devices or a refused second WebGL context.
  // It is labelled as a preview. Numerical fitting never uses these samples.
  function software() {
    const p=geometry.getAttribute('position'),idx=geometry.index;
    const projectOne=i=>project(V().fromBufferAttribute(p,idx?idx.getX(i):i).applyMatrix4(model.matrix));
    const facets=[],count=Math.min(3500,triangles);
    for(let j=0;j<count;j++){
      const i=3*Math.floor(j*triangles/count);
      const a=projectOne(i),b=projectOne(i+1),c=projectOne(i+2);
      const area=(b.x-a.x)*(c.y-a.y)-(c.x-a.x)*(b.y-a.y);
      if(Math.abs(area)<.01)continue;
      const z=(a.z+b.z+c.z)/3;
      const s=clamp(.6+z/radius*.35,.14,.98);
      facets.push({a,b,c,z,s});
    }
    facets.sort((a,b)=>a.z-b.z);
    for(const {a,b,c,s} of facets) {
      path([a,b,c],true);
      ctx.fillStyle='rgb('+Math.round(36+100*s)+','+Math.round(76+111*s)+','+Math.round(93+110*s)+')';
      ctx.fill();ctx.strokeStyle='rgba(45,78,89,.4)';ctx.lineWidth=.55;ctx.stroke();
    }
  }
  function draw() {
    frame=0;
    if(!stock||!w||!h||disposed)return;
    used.length=0;basis();
    scale=zoom*Math.min(w*.81,h*.76)/(2*radius);
    const dist=radius*3;
    camera.position.copy(eye).multiplyScalar(dist);
    camera.up.copy(up);camera.lookAt(0,0,0);
    camera.left=(-w/2-panX)/scale;camera.right=(w/2-panX)/scale;
    camera.top=(h/2+panY)/scale;camera.bottom=(-h/2+panY)/scale;
    camera.near=radius*.01;camera.far=radius*8;
    camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
    sun.position.copy(eye).addScaledVector(up,1).addScaledVector(right,-.65);
    rim.position.copy(eye).negate().addScaledVector(right,1);
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
    if(renderer)try{renderer.render(scene,camera);}catch{fallback();}
    if(!renderer)software();
    if(show){if(stock.kind==='round')roundShell();else boxShell();}
    compass();
  }
  function resize(){
    w=container.clientWidth;h=container.clientHeight;
    if(!w||!h)return;
    dpr=Math.min(2,window.devicePixelRatio||1);
    chart.width=Math.round(w*dpr);chart.height=Math.round(h*dpr);
    if(renderer){renderer.setPixelRatio(dpr);renderer.setSize(w,h,false);}
    request();
  }
  function orient(direction) {
    if(!stock)return;
    const [u,v,n]=axes;
    if(direction==='axis'){eye.copy(n);up.copy(v);}
    else if(direction==='side'){eye.copy(u);up.copy(v);}
    else if(direction==='world'){eye.set(.91,.62,1.19).normalize();up.set(0,1,0);}
    else if(direction==='iso') {
      const order=stock.kind==='round'?[2,0,1]:[0,1,2].sort((a,b)=>size[b]-size[a]);
      const [long,deep,vertical]=order.map(i=>axes[i]);
      eye.copy(deep).addScaledVector(vertical,.7).addScaledVector(long,.48).normalize();
      up.copy(vertical);
    }
    basis();panX=panY=0;
    // Fit using projected half-spans. Keep the scale fixed as the user orbits.
    function span(dir) {
      const a=Math.abs(dir.dot(u))*size[0],b=Math.abs(dir.dot(v))*size[1];
      return (stock.kind==='round'?Math.hypot(a,b):a+b)+Math.abs(dir.dot(n))*size[2];
    }
    zoom=clamp(Math.min(w*.78/Math.max(span(right),1e-10),h*.73/Math.max(span(up),1e-10))*
      (2*radius)/Math.max(1,Math.min(w*.81,h*.76)),.5,1000);
    request();
  }
  function set(candidate,dims,retain=false) {
    const first=!stock;
    stock=candidate;size=dims;axes=stock.basis.map(row=>V(...row));
    radius=Math.max(1e-7,(stock.kind==='round'?Math.hypot(size[0],size[2]):Math.hypot(...size))*.5);
    model.matrix.copy(sourceMatrix);
    const a=model.matrix.elements;
    for(let i=0;i<3;i++)a[12+i]-=stock.center[i];
    model.matrixWorldNeedsUpdate=true;model.updateMatrixWorld(true);
    if(first||!retain)orient('iso');else request();
  }
  function togglePick(on) {
    picking=on;chart.style.cursor=picking?'crosshair':'grab';
  }
  function pick(e) {
    if(!renderer&&limited){onStatus('抽样预览无法拾取原面，请用视线或输入轴向。');return;}
    const rect=chart.getBoundingClientRect(),ray=new T.Raycaster();
    ray.setFromCamera(new T.Vector2((e.clientX-rect.left)/w*2-1,1-(e.clientY-rect.top)/h*2),camera);
    const hit=ray.intersectObject(model,false)[0];
    if(!hit?.face){onStatus('请靠近零件表面取向。');return;}
    const n=hit.face.normal.clone().applyNormalMatrix(new T.Matrix3().getNormalMatrix(model.matrixWorld));
    if(n.dot(eye)<0)n.negate();
    if(n.lengthSq()>.99)onAxis(n.toArray());
  }
  chart.addEventListener('pointerdown',e=>{
    if(!stock||![0,1,2].includes(e.button))return;
    chart.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,id:e.pointerId,moved:false,pan:e.button!==0||e.shiftKey};
  },opts);
  chart.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!drag.moved&&Math.hypot(dx,dy)<3)return;
    drag.moved=true;drag.x=e.clientX;drag.y=e.clientY;
    if(drag.pan){panX+=dx;panY+=dy;}
    else{
      const k=Math.PI/Math.max(180,Math.min(w,h));
      eye.applyAxisAngle(up,-dx*k);basis();
      eye.applyAxisAngle(right,-dy*k).normalize();up.applyAxisAngle(right,-dy*k).normalize();
      basis();
    }
    request();
  },opts);
  chart.addEventListener('pointerup',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    if(!drag.moved&&picking&&!drag.pan)pick(e);
    drag=null;
  },opts);
  chart.addEventListener('pointercancel',()=>{drag=null;},opts);
  chart.addEventListener('contextmenu',e=>e.preventDefault(),opts);
  chart.addEventListener('wheel',e=>{
    e.preventDefault();
    const rect=chart.getBoundingClientRect(),x=e.clientX-rect.left-w/2,y=e.clientY-rect.top-h/2;
    const next=clamp(zoom*Math.exp(-e.deltaY*.002),.15,1500);
    panX=x-(x-panX)*next/zoom;panY=y-(y-panY)*next/zoom;zoom=next;request();
  },{signal:controller.signal,passive:false});
  const observer=new ResizeObserver(resize);
  observer.observe(container);resize();togglePick(false);
  function dispose(){
    disposed=true;controller.abort();observer.disconnect();cancelAnimationFrame(frame);
    geometry.dispose();material.dispose();edges?.geometry.dispose();edges?.material.dispose();
    if(renderer){renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();}
    chart.remove();
  }
  return {set,orient,togglePick,show:value=>{show=value;request();},axis:()=>eye.toArray(),dispose};
}
