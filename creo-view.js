import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {edgeAt} from './creo-geometry.js';

const vertexShader=String.raw`
attribute vec4 rowX;
attribute vec4 rowY;
attribute vec4 rowZ;
attribute vec4 tone;
varying vec3 colorLine;
varying vec3 world;
void main(){
  vec4 p=vec4(position,1.);
  world=vec3(dot(rowX,p),dot(rowY,p),dot(rowZ,p));
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
  colorLine=tone.rgb*(1.-clamp(gl_Position.z*.58,-.18,.35));
  if(tone.w>.5)gl_Position.z=gl_Position.z*.25-.68;
}
`;
const fragmentShader=String.raw`
uniform vec4 cut;
uniform bool shaded;
varying vec3 colorLine;
varying vec3 world;
void main(){
  if(dot(cut.xyz,world)>cut.w)discard;
  vec3 c=colorLine;
  if(shaded){
    vec3 n=normalize(cross(dFdx(world),dFdy(world)));
    c*=.46+.54*abs(dot(n,normalize(vec3(.24,-.53,.8))));
  }
  gl_FragColor=vec4(c,1.);
  #include <colorspace_fragment>
}
`;
const mm=n=>Number.isFinite(n)?Number(n.toFixed(3)).toLocaleString('zh-CN',{maximumFractionDigits:3}):'—';
const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
const colorPicked=new T.Color('#ffca55'),colorMuted=new T.Color('#425664');
const ORIENTATIONS={iso:[1,-1.4,.86],front:[0,-1,0],right:[1,0,0],top:[0,-.00001,1]};
function toBox(b){return new T.Box3(V(...b.slice(0,3)),V(...b.slice(3)))}
function world(pt,m){
  const [x,y,z]=pt;
  return V(m[0]*x+m[3]*y+m[6]*z+m[9],m[1]*x+m[4]*y+m[7]*z+m[10],m[2]*x+m[5]*y+m[8]*z+m[11]);
}
function nodeColor(id){
  return new T.Color().setHSL(((id*137.5077+183)%360)/360,.52,.73,T.SRGBColorSpace);
}
// Retain actual segments of the longest complete edges for distant instances.
// No guessed surfaces, substituted envelopes or reshaped parts.
function distantEdges(g,budget){
  if(g.segments<=budget)return g.positions;
  const points=g.positions,score=new Float32Array(g.edges);
  for(let i=0;i<g.edges;i++){
    let length=0;
    for(let p=g.ranges[i]*6;p<g.ranges[i+1]*6;p+=6)
      length+=Math.hypot(points[p]-points[p+3],points[p+1]-points[p+4],points[p+2]-points[p+5]);
    score[i]=length;
  }
  const ids=Uint32Array.from({length:g.edges},(_,i)=>i);
  ids.sort((a,b)=>score[b]-score[a]);
  const take=[];
  let count=0;
  for(const i of ids){
    const n=g.ranges[i+1]-g.ranges[i];
    if(count && count+n>budget)continue;
    take.push(i);count+=n;
    if(count>=budget)break;
  }
  const data=new Float32Array(count*6);
  let p=0;
  for(const i of take){
    const edge=points.subarray(g.ranges[i]*6,g.ranges[i+1]*6);
    data.set(edge,p);p+=edge.length;
  }
  return data;
}
function batch(scene,material,count,positions,faces){
  const geom=new T.InstancedBufferGeometry();
  geom.setAttribute('position',new T.BufferAttribute(positions,3));
  for(const key of ['rowX','rowY','rowZ','tone']){
    geom.setAttribute(key,new T.InstancedBufferAttribute(new Float32Array(count*4),4).setUsage(T.DynamicDrawUsage));
  }
  const object=faces?new T.Mesh(geom,material):new T.LineSegments(geom,material);
  object.frustumCulled=false;
  object.visible=false;
  scene.add(object);
  return {geom,object,n:0,segments:faces?0:positions.length/6};
}
function place(layer,m,tone,selected){
  const {rowX,rowY,rowZ,tone:attribute}=layer.geom.attributes,i=layer.n++;
  rowX.setXYZW(i,m[0],m[3],m[6],m[9]);
  rowY.setXYZW(i,m[1],m[4],m[7],m[10]);
  rowZ.setXYZW(i,m[2],m[5],m[8],m[11]);
  attribute.setXYZW(i,tone.r,tone.g,tone.b,Number(selected));
}

// One instanced draw per distinct geometry and detail tier, including fasteners
// and electronics with thousands of occurrences. No continuous render loop.
export function createCreoView({canvas,stage,svg,onPick,onMeasure,onStats}){
  const controller=new AbortController(),listen=(el,type,fn)=>el.addEventListener(type,fn,{signal:controller.signal});
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(1.8,window.devicePixelRatio||1));
  renderer.setClearColor(0,0);
  const camera=new T.OrthographicCamera(-1,1,1,-1,.001,10000);
  camera.up.set(0,0,1);
  camera.position.set(...ORIENTATIONS.iso);
  const controls=new OrbitControls(camera,canvas);
  controls.enableDamping=false;controls.screenSpacePanning=true;
  controls.minZoom=.04;controls.maxZoom=750;controls.zoomToCursor=true;
  const scene=new T.Scene(),cut=new T.Vector4(0,0,0,1);
  const material=shaded=>new T.ShaderMaterial({vertexShader,fragmentShader,uniforms:{cut:{value:cut},shaded:{value:shaded}},
    side:T.DoubleSide,polygonOffset:shaded,polygonOffsetFactor:1,polygonOffsetUnits:1});
  const wire=material(false),solid=material(true);
  const shapes=new Map(),allBox=new T.Box3(),projection=new T.Matrix4();
  let items=[],width=1,height=1,span=1,diameter=1,mode='select',selected=new Set(),hidden=new Set();
  let raf=0,dead=false,drag=false,dragTimer=0,detail=false,shaded=true,complex=false,annotation=null,clickPoint=null;
  let lastPick=null;
  function request(){
    if(!dead && !raf)raf=requestAnimationFrame(()=>{raf=0;render()});
  }
  function resize(){
    width=Math.max(1,canvas.clientWidth);height=Math.max(1,canvas.clientHeight);
    renderer.setSize(width,height,false);frustum();request();
  }
  function frustum(){
    const x=span*width/height;
    camera.left=-x;camera.right=x;camera.top=span;camera.bottom=-span;
    camera.near=Math.max(1e-7,diameter*.00001);camera.far=diameter*6;
    camera.updateProjectionMatrix();
  }
  function drawLayers(){
    let reduced=0,total=0,displayed=0;
    const scale=height*camera.zoom/(2*span),point=V();
    for(const collection of shapes.values()){
      for(const layer of collection.layers.values())layer.n=0;
      const {data,rows,color}=collection;
      const layerFor=lod=>{
        if(!collection.layers.has(lod)){
          const faces=lod===-1;
          const dataArray=faces?data.faces:lod?distantEdges(data,lod):data.positions;
          collection.layers.set(lod,batch(scene,faces?solid:wire,rows.length,dataArray,faces));
        }
        return collection.layers.get(lod);
      };
      for(const item of rows){
        item.drawn=false;
        if(hidden.has(item.node.id))continue;
        displayed++;
        const isSelected=selected.has(item.node.id),m=item.node.matrix;
        const tone=isSelected?colorPicked:selected.size?colorMuted:color;
        const r=item.radius*scale;
        point.copy(item.center).applyMatrix4(projection);
        if((Math.abs(point.x)-1)*width>2*r || (Math.abs(point.y)-1)*height>2*r)continue;
        let lod=0;
        if(complex && !detail && (!isSelected || selected.size>120)){
          if(r<.55){reduced++;continue}
          const px=r*(drag?.4:1);
          lod=px<5?24:px<14?120:px<32?420:px<70?1800:0;
          if(lod>=data.segments)lod=0;
        }
        if(data.segments){
          const layer=layerFor(lod);
          place(layer,m,tone,isSelected);
          total+=layer.segments;
          if(layer.segments<data.segments)reduced++;
        }
        item.facesShown=!!data.triangles && (!data.segments || shaded) &&
          (!complex || isSelected || detail || !data.segments || r>(drag?20:4));
        if(item.facesShown)place(layerFor(-1),m,tone,isSelected);
        item.drawn=true;
      }
      for(const layer of collection.layers.values()){
        layer.object.visible=!!layer.n;
        if(!layer.n)continue;
        layer.geom.instanceCount=layer.n;
        const attrs=layer.geom.attributes;
        for(const key of ['rowX','rowY','rowZ','tone'])attrs[key].needsUpdate=true;
      }
    }
    onStats?.({reduced,total,displayed,complex});
  }
  function render(){
    if(dead)return;
    camera.updateMatrixWorld();
    projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    drawLayers();renderer.render(scene,camera);
    drawMeasurement();
  }
  function reset(){
    for(const shape of shapes.values())for(const layer of shape.layers.values()){
      layer.object.removeFromParent();
      layer.geom.dispose();
    }
    shapes.clear();items=[];allBox.makeEmpty();
    selected=new Set();hidden=new Set();annotation=null;lastPick=null;
    cut.set(0,0,0,1);svg.replaceChildren();
    renderer.renderLists.dispose();
    request();
  }
  function setData(data){
    reset();complex=data.totalSegments>750000 || data.visible.length>850;
    items=data.visible.map(record=>{
      const {data:g,node,box}=record;
      const b=toBox(box);allBox.union(b);
      const item={...record,b,center:b.getCenter(V()),radius:b.getSize(V()).length()*.5};
      let shape=shapes.get(g);
      if(!shape){
        shape={data:g,rows:[],layers:new Map(),color:nodeColor(node.group.id)};
        shapes.set(g,shape);
      }
      shape.rows.push(item);return item;
    });
    diameter=Math.max(1,allBox.getSize(V()).length());
    resize();fit(null,'iso');
  }
  function fit(filter,orientation){
    const box=new T.Box3();
    for(const item of items)if((!filter?.size || filter.has(item.node.id)) && !hidden.has(item.node.id))box.union(item.b);
    if(box.isEmpty())return false;
    const center=box.getCenter(V());
    const dir=orientation?V(...ORIENTATIONS[orientation]):camera.position.clone().sub(controls.target);
    camera.position.copy(center).addScaledVector(dir.normalize(),diameter*3);
    controls.target.copy(center);
    camera.zoom=1;
    controls.update();
    const inv=camera.quaternion.clone().invert();
    let u=0,v=0;
    for(let i=0;i<8;i++){
      const point=V(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z);
      point.sub(center).applyQuaternion(inv);
      u=Math.max(u,Math.abs(point.x));v=Math.max(v,Math.abs(point.y));
    }
    span=Math.max(.0001,v,u*height/width)*1.12;
    frustum();request();return true;
  }
  function sync(selection,hiddenIds){
    selected=selection;hidden=hiddenIds;
    if(annotation?.ids.some(i=>hidden.has(i)))clearMeasure();
    request();
  }
  function section(axis,pct=50,reverse=false){
    cut.set(0,0,0,1);
    clearMeasure();
    if(axis && !allBox.isEmpty()){
      const k=Number(pct)/100,sign=reverse?-1:1;
      cut[axis]=sign;
      cut.w=(allBox.min[axis]*(1-k)+allBox.max[axis]*k)*sign;
    }
    request();
  }
  function clipValue(v){return cut.x*v.x+cut.y*v.y+cut.z*v.z-cut.w}
  function screen(p){
    const q=p.clone().applyMatrix4(projection);
    return [(q.x+1)*width*.5,(1-q.y)*height*.5,q.z];
  }
  function hitTest(x,y){
    const hits=[],scale=height*camera.zoom/(2*span),threshold=8;
    const projectionRows=new Float64Array(16);
    for(const item of items){
      if(!item.drawn || hidden.has(item.node.id))continue;
      const [cx,cy]=screen(item.center);
      if(Math.hypot(x-cx,y-cy)>item.radius*scale+threshold)continue;
      const {node,data}=item,m=node.matrix;
      // Collapse the two affine transforms just once per candidate. The inner
      // loop works entirely on numbers, even for millions of visible edges.
      const j=projection.elements,u=projectionRows;
      for(let axis=0;axis<4;axis++){
        const p=axis*3,a=m[p],b=m[p+1],c=m[p+2],origin=axis===3;
        u[axis]=width*.5*(j[0]*a+j[4]*b+j[8]*c+(origin?j[12]+1:0))-(origin?x:0);
        u[4+axis]=height*.5*(-j[1]*a-j[5]*b-j[9]*c+(origin?1-j[13]:0))-(origin?y:0);
        u[8+axis]=j[2]*a+j[6]*b+j[10]*c+(origin?j[14]:0);
        u[12+axis]=cut.x*a+cut.y*b+cut.z*c-(origin?cut.w:0);
      }
      let best=Infinity,segment=-1,fraction=0;
      const a=data.positions;
      for(let i=0;i<a.length;i+=6){
        const x0=u[0]*a[i]+u[1]*a[i+1]+u[2]*a[i+2]+u[3];
        const x1=u[0]*a[i+3]+u[1]*a[i+4]+u[2]*a[i+5]+u[3];
        if(x0>threshold && x1>threshold || x0< -threshold && x1< -threshold)continue;
        const y0=u[4]*a[i]+u[5]*a[i+1]+u[6]*a[i+2]+u[7];
        const y1=u[4]*a[i+3]+u[5]*a[i+4]+u[6]*a[i+5]+u[7];
        if(y0>threshold && y1>threshold || y0< -threshold && y1< -threshold)continue;
        const c0=u[12]*a[i]+u[13]*a[i+1]+u[14]*a[i+2]+u[15];
        const c1=u[12]*a[i+3]+u[13]*a[i+4]+u[14]*a[i+5]+u[15];
        if(c0>0 && c1>0)continue;
        const dx=x1-x0,dy=y1-y0;
        const t=Math.max(c0>0?c0/(c0-c1):0,Math.min(c1>0?c0/(c0-c1):1,-(x0*dx+y0*dy)/(dx*dx+dy*dy||1)));
        const d=(x0+dx*t)**2+(y0+dy*t)**2;
        if(d>threshold**2)continue;
        const z0=u[8]*a[i]+u[9]*a[i+1]+u[10]*a[i+2]+u[11];
        const z1=u[8]*a[i+3]+u[9]*a[i+4]+u[10]*a[i+5]+u[11];
        const score=d+(z0+(z1-z0)*t)*6;
        if(score<best){best=score;segment=i/6;fraction=t}
      }
      if(segment!==-1){
        const i=segment*6;
        const point=world(a.subarray(i,i+3),m).lerp(world(a.subarray(i+3,i+6),m),fraction);
        hits.push({node,data,segment,point,score:best});
      }else if(item.facesShown && mode==='select'){
        const p=data.faces;
        let depth=Infinity;
        for(let i=0;i<p.length;i+=9){
          const x0=u[0]*p[i]+u[1]*p[i+1]+u[2]*p[i+2]+u[3];
          const x1=u[0]*p[i+3]+u[1]*p[i+4]+u[2]*p[i+5]+u[3];
          const x2=u[0]*p[i+6]+u[1]*p[i+7]+u[2]*p[i+8]+u[3];
          if(Math.min(x0,x1,x2)>0 || Math.max(x0,x1,x2)<0)continue;
          const y0=u[4]*p[i]+u[5]*p[i+1]+u[6]*p[i+2]+u[7];
          const y1=u[4]*p[i+3]+u[5]*p[i+4]+u[6]*p[i+5]+u[7];
          const y2=u[4]*p[i+6]+u[5]*p[i+7]+u[6]*p[i+8]+u[7];
          const area=(x1-x0)*(y2-y0)-(y1-y0)*(x2-x0);
          if(Math.abs(area)<1e-10)continue;
          const b=(x2*y0-y2*x0)/area,c=(x0*y1-y0*x1)/area,a=1-b-c;
          if(a<0 || b<0 || c<0)continue;
          const X=a*p[i]+b*p[i+3]+c*p[i+6],Y=a*p[i+1]+b*p[i+4]+c*p[i+7],Z=a*p[i+2]+b*p[i+5]+c*p[i+8];
          if(u[12]*X+u[13]*Y+u[14]*Z+u[15]>0)continue;
          depth=Math.min(depth,u[8]*X+u[9]*Y+u[10]*Z+u[11]);
        }
        if(depth<Infinity)hits.push({node,data,segment:-1,point:null,score:depth*6+5});
      }
    }
    return hits.sort((a,b)=>a.score-b.score);
  }

  function clearMeasure(){
    annotation=null;svg.replaceChildren();onMeasure?.('');request();
  }
  function setMode(next){
    mode=next;canvas.style.cursor=mode==='select'?'grab':'crosshair';clearMeasure();
  }
  function measure(hit,x,y){
    const {node,data,point}=hit,edge=edgeAt(data,hit.segment);
    if(!edge){clearMeasure();onMeasure?.('已选显示面片 · 点边可读尺寸');return}
    const a=world(edge.start,node.matrix),b=world(edge.end,node.matrix);
    const center=edge.center?world(edge.center,node.matrix):null;
    const ids=[node.id];
    if(mode==='select'){
      if(center){
        const label='Ø '+mm(edge.radius*2)+' mm · R '+mm(edge.radius)+' mm';
        annotation={a:center,b:point,label,ids};onMeasure?.('圆弧  '+label);
      }else if(edge.kind===5){
        const label=mm(a.distanceTo(b))+' mm';
        annotation={a,b,label,ids};onMeasure?.('直边  '+label);
      }else{
        annotation=null;onMeasure?.('已选曲线 · 可切换两点测量');
      }
    }else{
      if(mode==='center' && !center){onMeasure?.('请选择圆弧或圆边，按圆心计算间距');return}
      let snap=center,source='圆心';
      if(mode==='distance'){
        const distance=p=>{const [u,v]=screen(p);return Math.hypot(x-u,y-v)};
        const da=clipValue(a)>0?Infinity:distance(a),db=clipValue(b)>0?Infinity:distance(b);
        snap=point;source='显示边';
        if(Math.min(da,db)<12){snap=da<=db?a:b;source='端点'}
      }
      if(!annotation || annotation.b){
        annotation={a:snap,source,ids};
        onMeasure?.('已取第一个'+source+'，请点第二处');
      }else{
        const delta=snap.clone().sub(annotation.a);
        annotation.b=snap;annotation.ids.push(node.id);
        annotation.label=mm(delta.length())+' mm';
        const dims=delta.toArray().map((n,i)=>'Δ'+'XYZ'[i]+' '+mm(Math.abs(n))).join('  ');
        onMeasure?.(annotation.source+' → '+source+'   '+annotation.label+'    '+dims+' mm');
      }
    }
    request();
  }
  function drawMeasurement(){
    svg.replaceChildren();if(!annotation)return;
    const make=(kind,attrs)=>{
      const el=document.createElementNS('http://www.w3.org/2000/svg',kind);
      for(const [name,value] of Object.entries(attrs))el.setAttribute(name,String(value));
      svg.append(el);return el;
    };
    const {a,b,label}=annotation;
    const [x1,y1]=screen(a);make('circle',{cx:x1,cy:y1,r:4});
    if(!b)return;
    const [x2,y2]=screen(b);
    make('line',{x1,y1,x2,y2});
    make('circle',{cx:x2,cy:y2,r:4});
    const x=(x1+x2)/2,y=(y1+y2)/2-13;
    make('text',{x,y,'text-anchor':'middle'}).textContent=label;
  }
  function click(event){
    if(!clickPoint || Math.hypot(event.clientX-clickPoint.x,event.clientY-clickPoint.y)>4 || event.button!==0)return;
    clickPoint=null;
    const rect=canvas.getBoundingClientRect(),x=event.clientX-rect.left,y=event.clientY-rect.top;
    if(raf)render();
    const hits=hitTest(x,y);
    if(!hits.length){
      if(mode==='select'){onPick?.(null,false);clearMeasure()}
      return;
    }
    const same=lastPick && Math.hypot(lastPick.x-x,lastPick.y-y)<8;
    const index=event.altKey && same?(lastPick.index+1)%hits.length:0;
    const hit=hits[index];lastPick={x,y,index};
    if(mode==='select')onPick?.(hit.node,event.shiftKey||event.metaKey||event.ctrlKey);
    measure(hit,x,y);
  }
  function recentMotion(){
    if(dead)return;
    drag=true;clearTimeout(dragTimer);
    dragTimer=setTimeout(()=>{drag=false;request()},120);
    request();
  }
  const observer=new ResizeObserver(resize);
  observer.observe(stage);
  controls.addEventListener('change',recentMotion);
  listen(canvas,'pointerdown',event=>{clickPoint=event.isPrimary && !event.button?{x:event.clientX,y:event.clientY}:null});
  listen(canvas,'pointerup',click);
  listen(canvas,'pointercancel',()=>{clickPoint=null});
  listen(canvas,'contextmenu',e=>e.preventDefault());
  function dispose(){
    dead=true;controller.abort();observer.disconnect();cancelAnimationFrame(raf);
    clearTimeout(dragTimer);controls.removeEventListener('change',recentMotion);controls.dispose();
    reset();wire.dispose();solid.dispose();renderer.dispose();renderer.forceContextLoss();
  }
  return {setData,reset,fit,sync,section,setMode,clearMeasure,
    setDetail(on){detail=on;request()},setShading(on){shaded=on;request()},dispose};
}

