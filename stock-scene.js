import * as T from './vendor/three/build/three.module.js';
import {OrbitControls} from './vendor/three/examples/jsm/controls/OrbitControls.js';

const V=T.Vector3, clamp=T.MathUtils.clamp;
const colors={now:0x167bc0,old:0xd98227,blank:0x8661ce};
const home=new V(.245,-.573,1).normalize();
const up=new V(0,0,1);
const line=(geometry,color,opacity,hidden=false)=>new T.LineSegments(geometry,new T.LineBasicMaterial({
 color,transparent:true,opacity,depthWrite:false,depthFunc:hidden?T.GreaterDepth:T.LessEqualDepth
}));

// Reorder only the display index. A shared vertex may belong to both classes.
// The threshold has to be rounded to the same precision as the face values.
function partGeometry({v,i,changed},origin){
 const xyz=new Float32Array(v.length);
 for(let j=0;j<v.length;j+=3){
  xyz[j]=v[j]-origin.x;xyz[j+1]=v[j+1]-origin.y;xyz[j+2]=v[j+2]-origin.z;
 }
 const g=new T.BufferGeometry(),n=i?.length??xyz.length/3;
 g.setAttribute('position',new T.BufferAttribute(xyz,3));
 if(changed?.length===n/3){
  const threshold=Math.fround(.1),indices=new Uint32Array(n);
  let start=0,end=n;
  for(let t=0;t<n;t+=3){
   let j;
   if(changed[t/3]>threshold){end-=3;j=end}
   else{j=start;start+=3}
   for(let k=0;k<3;k++)indices[j+k]=i?i[t+k]:t+k;
  }
  g.setIndex(new T.BufferAttribute(indices,1));
  if(end)g.addGroup(0,end,0);
  if(end<n)g.addGroup(end,n-end,1);
 }else{
  if(i)g.setIndex(new T.BufferAttribute(i,1));
  g.addGroup(0,n,1);
 }
 return g;
}

function contains(loop,p){
 let inside=false;
 for(let i=0,j=loop.length-1;i<loop.length;j=i++){
  const a=loop[j],b=loop[i];
  if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)inside=!inside;
 }
 return inside;
}

function blankGeometry({loops,lo,hi},origin){
 const outers=[],holes=[];
 for(const loop of loops){
  const pts=loop.map(([x,y])=>new T.Vector2(x-origin.x,y-origin.y));
  if(pts.length&&pts[0].equals(pts.at(-1)))pts.pop();
  const area=T.ShapeUtils.area(pts);
  if(area>0)outers.push({area,pts,shape:new T.Shape(pts)});
  if(area<0)holes.push(pts);
 }
 // A positive island inside a hole is a separate extrusion. Assign each
 // negative loop only to the smallest outer that contains it.
 outers.sort((a,b)=>a.area-b.area);
 for(const pts of holes){
  const parent=outers.find(o=>contains(o.pts,pts[0]));
  if(!parent)throw Error('挤压料内轮廓未落在外轮廓内。');
  parent.shape.holes.push(new T.Path(pts));
 }
 if(!outers.length||!(hi>lo))throw Error('请核对挤压料轮廓方向和料长。');
 const body=new T.ExtrudeGeometry(outers.map(o=>o.shape),{depth:hi-lo,steps:1,bevelEnabled:false,curveSegments:1});
 body.translate(0,0,lo-origin.z);
 return body;
}

// Test the ray from a witness towards the viewer. The coarse boxes avoid
// visiting every triangle in large CAD meshes on each orbit event.
function occlusion(g,size){
 const pos=g.attributes.position,idx=g.index?.array,n=idx?.length??pos.count;
 const blocks=[],a=new V(),b=new V(),c=new V(),ray=new T.Ray(),hit=new V();
 const point=(v,j)=>v.fromBufferAttribute(pos,idx?idx[j]:j);
 for(let start=0;start<n;start+=3*128){
  const end=Math.min(start+3*128,n),box=new T.Box3();
  for(let j=start;j<end;j++)box.expandByPoint(point(a,j));
  blocks.push({box,start,end});
 }
 return (p,dir)=>{
  ray.origin.copy(p).addScaledVector(dir,size*1e-5);ray.direction.copy(dir);
  for(const {box,start,end} of blocks){
   if(!ray.intersectsBox(box))continue;
   for(let j=start;j<end;j+=3)
    if(ray.intersectTriangle(point(a,j),point(b,j+1),point(c,j+2),false,hit))return true;
  }
  return false;
 };
}

// Fit the projected geometry itself, so oblique or round parts do not
// inherit the empty corners of their axis-aligned bounding box.
function framing(bodies){
 const right=new V().crossVectors(up,home).normalize(),top=new V().crossVectors(home,right);
 const box=new T.Box3(),p=new V();
 for(const g of bodies){
  const pos=g.attributes.position;
  for(let j=0;j<pos.count;j++){
   p.fromBufferAttribute(pos,j);
   box.expandByPoint(p.set(p.dot(right),p.dot(top),p.dot(home)));
  }
 }
 const c=box.getCenter(new V());
 return {center:right.multiplyScalar(c.x).addScaledVector(top,c.y).addScaledVector(home,c.z),extent:box.getSize(new V())};
}

function solid(name,g){
 const old=name==='old',offset=old?13:2;
 const materials=[0,1].map(changed=>new T.MeshPhongMaterial({
  color:colors[name],flatShading:true,side:T.DoubleSide,specular:0x203040,shininess:30,
  emissive:changed?colors[name]:old?0xffca95:0x96c9ec,emissiveIntensity:changed ? .065 : .25,
  polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:offset
 }));
 const body=new T.Mesh(g,materials);
 // Resolve the nearest old surface once, then tint only that surface.
 // Coplanar triangles belong to the current drawing.
 const depth=old?new T.Mesh(g,new T.MeshBasicMaterial({
  colorWrite:false,side:T.DoubleSide,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:offset
 })):null;
 if(depth)depth.renderOrder=1;
 return {body,depth,materials};
}

function displayEdges(scene,part,g,old){
 part.edge=line(g,old?colors.old:0x103f67,old ? .87 : .72);
 part.edge.renderOrder=old?3:4;
 scene.add(part.edge);
 if(old){
  part.hidden=line(g,colors.old,.18,true);
  part.hidden.renderOrder=2;scene.add(part.hidden);
 }
}

// Top/bottom loops and creases are static. Rounded flanks also need the
// two moving silhouette generators, without every tessellation segment.
function envelope(scene,g,{loops,lo,hi},origin){
 const body=new T.Mesh(g,new T.MeshBasicMaterial({
  color:colors.blank,transparent:true,depthWrite:false,side:T.DoubleSide,opacity:.115
 }));
 body.material.forceSinglePass=true;body.renderOrder=5;
 const depth=new T.Mesh(g,new T.MeshBasicMaterial({
  colorWrite:false,transparent:true,side:T.DoubleSide,depthWrite:true,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:3
 }));
 depth.material.forceSinglePass=true;depth.renderOrder=6;
 const edges=[],curves=[],low=lo-origin.z,high=hi-origin.z;
 for(const loop of loops){
  const n=loop.length;
  for(let k=0;k<n;k++){
   const [x,y]=loop[k],[a,b]=loop[(k+n-1)%n],[c,d]=loop[(k+1)%n];
   const u=x-origin.x,v=y-origin.y;
   for(const w of [low,high])edges.push(u,v,w,c-origin.x,d-origin.y,w);
   const dx=x-a,dy=y-b,ex=c-x,ey=d-y;
   if(dx*ex+dy*ey<=.94*Math.hypot(dx,dy)*Math.hypot(ex,ey))edges.push(u,v,low,u,v,high);
   else curves.push({u,v,dx,dy,ex,ey});
  }
 }
 const data=new Float32Array(edges.length+curves.length*6);
 data.set(edges);
 const wire=new T.BufferGeometry(),pos=new T.BufferAttribute(data,3);
 wire.setAttribute('position',pos.setUsage(T.DynamicDrawUsage));
 const back=line(wire,colors.blank,.24,true),front=line(wire,colors.blank,.94);
 back.renderOrder=7;front.renderOrder=8;
 back.frustumCulled=front.frustumCulled=false;
 scene.add(body,depth,back,front);
 return {body,depth,front,back,update(dir){
  let j=edges.length;
  for(const {u,v,dx,dy,ex,ey} of curves){
   if((dx*dir.y>dy*dir.x)===(ex*dir.y>ey*dir.x))continue;
   data[j++]=u;data[j++]=v;data[j++]=low;data[j++]=u;data[j++]=v;data[j++]=high;
  }
  wire.setDrawRange(0,j/3);
  if(j>edges.length){pos.clearUpdateRanges();pos.addUpdateRange(edges.length,j-edges.length);pos.needsUpdate=true}
 }};
}

function placeLabel(anchor,w,h,bw,bh,taken,points,center){
 const margin=10,sx=anchor.x>=center.x?1:-1,sy=anchor.y>=center.y?1:-1;
 const maxX=w-margin-bw,maxY=h-margin-bh;
 if(maxX<margin||maxY<margin)return null;
 let best=null;
 function tryBox(x,y,dx,dy,penalty){
  x=clamp(x,margin,maxX);y=clamp(y,margin,maxY);
  const endX=x+(1-dx)*bw/2,endY=y+(1-dy)*bh/2;
  const gap=(endX-anchor.x)*dx+(endY-anchor.y)*dy;
  if(gap<16)return;
  if(taken.some(b=>x+bw+8>b.x&&x<b.x+b.bw+8&&y+bh+8>b.y&&y<b.y+b.bh+8))return;
  const elbowX=endX-dx*Math.min(17,gap/3),elbowY=endY-dy*Math.min(13,gap/3);
  const blocks=points.some(p=>p.x>=x-7&&p.x<=x+bw+7&&p.y>=y-7&&p.y<=y+bh+7);
  const spread=Math.hypot(x+bw/2-center.x,y+bh/2-center.y);
  const length=Math.hypot(elbowX-anchor.x,elbowY-anchor.y);
  const cost=penalty+(blocks?240:0)+Math.abs(length-65)-spread*.12;
  if(!best||cost<best.cost)best={x,y,bw,bh,endX,endY,elbowX,elbowY,cost};
 }
 for(const side of [sx,-sx]){
  for(const offset of [45,-45,74,-74,18,-18,108,-108,145,-145]){
   tryBox(anchor.x+side*65-(side<0?bw:0),anchor.y+sy*offset-bh/2,side,0,
    (side===sx?0:55)+Math.abs(Math.abs(offset)-45)*.4);
  }
 }
 // A vertical leader leaves space for the full label on narrow screens,
 // and lets a witness at the extreme left or right keep the model clear.
 for(const side of [sy,-sy])for(const dx of [35,-35,0,75,-75]){
  tryBox(anchor.x+dx-bw/2,anchor.y+side*68-(side<0?bh:0),0,side,side===sy?19:56);
 }
 return best;
}

function labelLayer(root,marks,onPick){
 const svg=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag);
 const sheet=svg('svg');sheet.setAttribute('aria-hidden','true');
 root.append(sheet);
 const slots=marks.slice(0,4).map(()=>{
  const group=svg('g'),halo=svg('path'),stroke=svg('path'),ring=svg('circle'),pin=svg('circle');
  group.append(halo,stroke,ring,pin);sheet.append(group);
  const label=document.createElement('button'),text=document.createElement('span');
  label.type='button';label.className='ss-label';label.append(text);root.append(label);
  const pick=e=>{e.stopPropagation();onPick?.(label.dataset.mark)};
  label.onclick=ring.onclick=pin.onclick=pick;
  return {label,text,group,stroke,halo,ring,pin};
 });
 const hide=slot=>{slot.group.style.display='none';slot.label.hidden=true};
 function render(camera,width,height,active,blocked,dir,enabled){
  const project=p=>{
   const v=p.clone().project(camera);
   return {x:(v.x+1)*width/2,y:(1-v.y)*height/2};
  };
  const selected=marks.find(m=>m.id===active),points=[];
  if(enabled)for(const mark of selected?[selected,...marks]:marks){
   if(selected===mark&&points.length)continue;
   const p=project(mark.p);
   if(p.x<5||p.x>width-5||p.y<5||p.y>height-5)continue;
   points.push({...p,mark});
   if(points.length===slots.length)break;
  }
  slots.forEach((slot,j)=>{
   const {label,text,group}=slot,m=points[j]?.mark;
   if(!m){hide(slot);return}
   label.hidden=false;group.style.display='';
   if(slot.mark!==m){
    slot.mark=m;label.dataset.mark=m.id;text.textContent=m.label;
    label.dataset.tone=group.dataset.tone=m.tone||'neutral';
   }
   const current=String(m===selected);
   label.setAttribute('aria-pressed',current);group.dataset.selected=current;
  });
  // Read all sizes before changing transforms, avoiding layout per label.
  const dims=points.map((_,j)=>[slots[j].label.offsetWidth,slots[j].label.offsetHeight]);
  const center=project(new V()),taken=[];
  points.forEach((p,j)=>{
   const {mark:m,x,y}=p,slot=slots[j],{label,stroke,halo,group,ring,pin}=slot;
   const layout=placeLabel(p,width,height,...dims[j],taken,points,center);
   if(!layout){hide(slot);return}
   taken.push(layout);
   const back=!!blocked?.(m.p,dir);
   group.dataset.back=label.dataset.back=String(back);
   label.title=m.label+(back?' · 见证点被遮挡，点击转到该处':' · 点击聚焦');
   label.style.transform='translate('+Math.round(layout.x)+'px,'+Math.round(layout.y)+'px)';
   let path='M'+x+','+y+' L'+layout.elbowX+','+layout.elbowY+' L'+layout.endX+','+layout.endY;
   if(m.q){
    const q=project(m.q),dx=q.x-x,dy=q.y-y,length=Math.hypot(dx,dy);
    // Draw actual projected dimensions only. Subpixel gaps stay as a
    // single witness, with the exact value given by the supplied label.
    if(length>=3){
     const side=dx*(layout.elbowY-y)-dy*(layout.elbowX-x)>0?-1:1;
     const u=-dy/length*side,v=dx/length*side;
     // Parallel extension lines keep short measurements outside the pin.
     path+=' M'+x+','+y+' l'+(u*15)+','+(v*15)+' M'+q.x+','+q.y+' l'+(u*15)+','+(v*15);
     path+=' M'+(x+u*11)+','+(y+v*11)+' l'+dx+','+dy;
    }
   }
   halo.setAttribute('d',path);stroke.setAttribute('d',path);
   for(const c of [ring,pin]){c.setAttribute('cx',x);c.setAttribute('cy',y)}
   ring.setAttribute('r',m===selected?9:6.5);pin.setAttribute('r',m===selected?5:4);
  });
 }
 return render;
}

function focusDirection(mark,current,blocked){
 const {p,q}=mark;
 const axis=new V(0,0,p.z<0?-1:1);
 const outward=new V(p.x,p.y,0).normalize();
 const candidates=[
  current,home.clone().multiply(new V(1,1,axis.z)),axis.clone().addScaledVector(outward,.43).normalize(),
  outward.clone().addScaledVector(axis,.35).normalize(),
  axis.clone().addScaledVector(home,.025).normalize(),axis.negate().addScaledVector(home,.025).normalize()
 ];
 if(q){
  const offset=q.clone().sub(p).normalize();
  for(const sign of [-1,1])candidates.push(offset.clone().multiplyScalar(sign).addScaledVector(home,.2).normalize());
 }
 const gap=q?.clone().sub(p).normalize();
 let fallback;
 for(const dir of candidates){
  if(!dir.lengthSq()||blocked?.(p,dir))continue;
  if(!gap||Math.abs(gap.dot(dir))<.92)return dir;
  fallback??=dir;
 }
 return fallback||current;
}

// These lines are the boundary of the boolean result projected on the
// viewer-facing stock end. Do not colour an entire axial wall as missing.
function capRims(scene,part,origin){
 const rims=[];
 if(!part)return rims;
 const add=(loops,color,order)=>{
  const xyz=[];
  for(const loop of loops){
   let [u,v]=loop.at(-1);
   for(const [x,y] of loop){
    xyz.push(u-origin.x,v-origin.y,0,x-origin.x,y-origin.y,0);u=x;v=y;
   }
  }
  if(!xyz.length)return;
  const g=new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  const mesh=line(g,color,.94);mesh.material.depthTest=false;mesh.renderOrder=order;
  scene.add(mesh);rims.push(mesh);
 };
 if(part.short>=.0001)add(part.unmet,0xe49a17,10);
 if(part.count||part.deficit>=.0001)add(part.missing,0xd52e3e,11);
 return rims;
}
// The parallel strokes share the same geometric axis. Their small screen
// offsets keep coincident occupancies legible, even inside a solid.
function columnLayer(root,origin){
 const sheet=document.createElementNS('http://www.w3.org/2000/svg','svg');
 sheet.setAttribute('aria-hidden','true');sheet.classList.add('ss-column');root.append(sheet);
 const project=(x,y,w,camera,W,H)=>{
  const p=new V(x,y,w).sub(origin).project(camera);
  return [(p.x+1)*W/2,(1-p.y)*H/2];
 };
 return (q,camera,W,H,visible)=>{
  if(!q){if(sheet.childNodes.length)sheet.replaceChildren();return}
  const [x,y]=q.uv,at=w=>project(x,y,w,camera,W,H);
  const [u,v]=at(0),[r,s]=at(1),d=Math.hypot(r-u,s-v)||1;
  const dx=(v-s)/d,dy=(r-u)/d;
  let body='';
  function segment(list,offset,color,width,dash=false){
   if(!list)return;
   for(const [lo,hi] of list){
    const a=at(lo),b=at(hi);
    const coords='x1="'+(a[0]+dx*offset)+'" y1="'+(a[1]+dy*offset)+'" x2="'+(b[0]+dx*offset)+'" y2="'+(b[1]+dy*offset)+'"';
    body+='<line '+coords+' stroke="#fff" stroke-width="'+(width+2.5)+'"/>'+
     '<line '+coords+' stroke="'+color+'" stroke-width="'+width+'" '+(dash?'stroke-dasharray="4 3"':'')+'/>';
   }
  }
  if(visible.blank)segment(q.blank,0,'#7043b1',2,true);
  if(visible.old)segment(q.old,-4,'#ca6716',3.5);
  if(visible.now)segment(q.now,4,'#005d9b',3.5);
  if(visible.blank&&visible.now)segment(q.after,4,'#ce233a',4.5);
  const [a,b]=at(q.station??0);
  body+='<g transform="translate('+a+' '+b+')"><ellipse rx="7" ry="7" stroke="white" stroke-width="4"/>'+
   '<ellipse rx="7" ry="7" stroke="#102f49" stroke-width="1.8"/><ellipse rx="2.5" ry="2.5" fill="#102f49"/></g>';
  sheet.innerHTML=body;
 };
}
export function stockScene(host,{old,now,blank,marks=[],onPick,footprint,side='now',onReset,onProbe,pose}){
 const bounds=new T.Box3();
 for(const part of [now,old])if(part?.v)bounds.union(new T.Box3().setFromArray(part.v));
 if(blank)for(const loop of blank.loops)for(const [u,v] of loop){
  bounds.expandByPoint(new V(u,v,blank.lo));bounds.expandByPoint(new V(u,v,blank.hi));
 }
 const origin=bounds.getCenter(new V()),size=bounds.getSize(new V()).length();
 if(!size||!Number.isFinite(size))throw Error('没有有效的三维范围。');
 const geometries={
  now:now&&partGeometry(now,origin),old:old&&partGeometry(old,origin),blank:blank&&blankGeometry(blank,origin)
 };
 const witnesses=marks.filter(m=>m.p?.length===3&&m.p.every(Number.isFinite)).map(m=>({
  ...m,p:new V().fromArray(m.p).sub(origin),q:m.q?.length===3&&m.q.every(Number.isFinite)?new V().fromArray(m.q).sub(origin):null
 }));
 const {center,extent}=framing(Object.values(geometries).filter(Boolean));
 const renderer=new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'});
 const root=document.createElement('div'),canvas=renderer.domElement;
 root.className='ss-canvas';
 canvas.setAttribute('aria-label','新旧图与挤压料三维叠合。点击表面查沿轴材料，拖动旋转，滚轮缩放，右键平移，双击复位。');
 root.append(canvas);host.append(root);
 const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,size*.01,size*6);
 camera.up.copy(up);
 const controls=new OrbitControls(camera,canvas);
 controls.enableDamping=false;controls.zoomToCursor=true;controls.rotateSpeed=.73;
 controls.minZoom=.28;controls.maxZoom=220;controls.maxTargetRadius=size*1.9;
 const key=new T.DirectionalLight(0xfff9ed,2.1),fill=new T.DirectionalLight(0xcfe5ff,1.35);
 key.position.set(-4,5,6);fill.position.set(4,2,-3);
 camera.add(key,key.target,fill,fill.target);
 scene.add(camera,new T.HemisphereLight(0xf9fdff,0xd3deef,1.75));
 const parts={},visible={old:true,now:true,blank:true};
 const ghost=blank?envelope(scene,geometries.blank,blank,origin):null;
 const labels=labelLayer(root,witnesses,onPick);
 const column=columnLayer(root,origin);
 const rims=capRims(scene,footprint,origin);
 let width=0,height=0,frame=0,active=null,move=null,dead=false,worker=null,probe=null,click=null;
 function request(){if(!dead&&!frame)frame=requestAnimationFrame(paint)}
 function occluder(){return visible.now&&parts.now?.blocked||visible.old&&parts.old?.blocked||null}
 function layers(next={}){
  if(dead)return;
  for(const id of Object.keys(visible))if(typeof next[id]==='boolean')visible[id]=next[id];
  const both=!!(visible.now&&visible.old&&parts.now&&parts.old);
  for(const [id,part] of Object.entries(parts)){
   const show=visible[id];
   part.body.visible=show;
   if(part.edge)part.edge.visible=show;
   if(id!=='old')continue;
   part.depth.visible=both;
   if(part.hidden)part.hidden.visible=both;
   if(part.edge)part.edge.material.opacity=both ? .62 : .87;
   part.materials.forEach((mat,k)=>{
    if(mat.transparent!==both){
     mat.transparent=both;mat.depthWrite=!both;mat.forceSinglePass=true;mat.needsUpdate=true;
    }
    mat.opacity=both ? (k ? .87 : .41) : 1;
   });
  }
  if(ghost){
   for(const item of [ghost.body,ghost.depth,ghost.front,ghost.back])item.visible=visible.blank;
   ghost.body.material.opacity=(visible.now&&parts.now||visible.old&&parts.old) ? .115 : .29;
  }
  request();
 }
 // Keep the existing project worker off the interaction thread for large
 // STEP parts. Small drawings are ready with their edges on the first frame.
 const jobs=[];
 for(const id of ['now','old']){
  const g=geometries[id];if(!g)continue;
  const part=parts[id]=solid(id,g);
  scene.add(part.body);if(part.depth)scene.add(part.depth);
  if(witnesses.length)part.blocked=occlusion(g,size);
  if((g.index||g.attributes.position).count<42000||typeof Worker==='undefined')
   displayEdges(scene,part,new T.EdgesGeometry(g,24),id==='old');
  else jobs.push({id,xyz:g.attributes.position.array.slice(),idx:g.index?.array.slice(),angle:24});
 }
 if(jobs.length){
  const finish=(rows=[])=>{
   worker?.terminate();worker=null;
   if(dead)return;
   for(const {id} of jobs){
    const row=rows.find(r=>r.id===id),g=geometries[id];
    const edges=row&&!row.error?new T.BufferGeometry().setAttribute('position',g.attributes.position).setIndex(new T.BufferAttribute(row.index,1)):new T.EdgesGeometry(g,24);
    displayEdges(scene,parts[id],edges,id==='old');
   }
   layers();
  };
  try{
   worker=new Worker(new URL('./edge-worker.js',import.meta.url));
   worker.onmessage=e=>finish(e.data);
   worker.onerror=e=>{e.preventDefault();finish()};
   worker.postMessage(jobs,jobs.flatMap(j=>j.idx?[j.xyz.buffer,j.idx.buffer]:[j.xyz.buffer]));
  }catch{finish()}
 }
 function aim(target,dir,zoom){
  controls.target.copy(target);camera.position.copy(target).addScaledVector(dir,size*3);
  camera.zoom=zoom;camera.updateProjectionMatrix();controls.update();
 }
 function paint(time){
  if(dead)return;
  if(move){
   const t=clamp((time-move.time)/330,0,1),s=t*t*(3-2*t);
   const dir=new V().setFromSphericalCoords(1,T.MathUtils.lerp(move.phi,move.end,s),move.theta+move.arc*s);
   dir.set(dir.x,-dir.z,dir.y);
   aim(move.from.clone().lerp(move.to,s),dir,move.zoom*(move.goal/move.zoom)**s);
   if(t===1)move=null;
  }
  frame=0;
  if(!width||!height)return;
  const direction=camera.position.clone().sub(controls.target).normalize(),blocked=occluder();
  if(visible.blank)ghost?.update(direction);
  for(const rim of rims){
   rim.visible=visible.blank&&visible[side];
   if(rim.visible)rim.position.z=(direction.z>0?blank.hi:blank.lo)-origin.z;
  }
  renderer.render(scene,camera);
  labels(camera,width,height,active,blocked,direction,!!(!probe&&visible[side]&&visible.blank&&ghost));
  column(probe,camera,width,height,visible);
  if(move)request();
 }
 function resize(){
  if(dead)return;
  width=root.clientWidth;height=root.clientHeight;
  if(!(width&&height))return;
  const dpr=Math.min(2,window.devicePixelRatio||1);
  if(renderer.getPixelRatio()!==dpr)renderer.setPixelRatio(dpr);
  renderer.setSize(width,height,false);
  const unit=Math.max(extent.x/(width*.79),extent.y/(height*.8),size*1e-6);
  camera.left=-width*unit/2;camera.right=-camera.left;
  camera.top=height*unit/2;camera.bottom=-camera.top;
  camera.updateProjectionMatrix();request();
 }
 function reset(){
  if(dead)return;
  move=null;active=null;aim(center,home,1);request();
 }
 function approach(to,dir,goal){
  if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){aim(to,dir,goal);return}
  const here=camera.position.clone().sub(controls.target).normalize();
  const theta=Math.atan2(here.x,-here.y),delta=Math.atan2(dir.x,-dir.y)-theta;
  move={time:performance.now(),from:controls.target.clone(),to,zoom:camera.zoom,goal,theta,
   arc:Math.atan2(Math.sin(delta),Math.cos(delta)),phi:Math.acos(clamp(here.z,-1,1)),end:Math.acos(clamp(dir.z,-1,1))};
 }
 function select(id,focus=false){
  if(dead)return;
  const mark=witnesses.find(m=>m.id===id);
  active=mark?.id??null;move=null;
  if(mark&&focus){
   const here=camera.position.clone().sub(controls.target).normalize();
   const dir=focusDirection(mark,here,occluder());
   const to=mark.p.clone();
   if(mark.q)to.lerp(mark.q,.5);
   const gap=mark.q?mark.q.distanceTo(mark.p):0;
   const projected=gap?mark.q.clone().sub(mark.p).cross(dir).length():0;
   const detail=projected&&height?clamp(18*camera.top/(height*projected),4,12):4;
   const goal=gap?clamp(Math.min(camera.right,camera.top)*.9/gap,.4,detail):3.5;
   approach(to,dir,goal);
  }
  request();
 }
 function stop(){move=null}
 function sample(q,focus=false){
  if(dead)return;
  probe=q;
  if(q){
   active=null;move=null;
   if(focus){
    resize();
    const dir=camera.position.clone().sub(controls.target).normalize();
    if(Math.abs(dir.z)>.88)dir.copy(home).setZ(.45).normalize();
    // Frame the occupied column, not just the picked end point. Keeping
    // some context towards the part centre avoids an empty half-screen
    // when a point is picked near the outermost rim.
    const stations=[...(q.old||[]),...(q.now||[])].flat();
    if(!stations.length)stations.push(...(q.blank||[]).flat());
    if(Number.isFinite(q.station))stations.push(q.station);
    const lo=stations.reduce((a,b)=>Math.min(a,b),Infinity),hi=stations.reduce((a,b)=>Math.max(a,b),-Infinity);
    const target=new V(...q.uv,(lo+hi)/2).sub(origin).lerp(center,.24);
    const right=new V().crossVectors(up,dir).normalize(),vertical=new V().crossVectors(dir,right);
    let zoom=4;
    for(const w of [lo,hi]){
     const p=new V(...q.uv,w).sub(origin).sub(target);
     zoom=Math.min(zoom,camera.right*.74/(Math.abs(p.dot(right))||1e-6),camera.top*.74/(Math.abs(p.dot(vertical))||1e-6));
    }
    approach(target,dir,clamp(zoom,.8,4));
   }
  }
  request();
 }
 function down(e){click=e.button===0&&e.isPrimary?{x:e.clientX,y:e.clientY,id:e.pointerId}:null}
 function pickColumn(e){
  const start=click;click=null;
  if(!onProbe||!start||start.id!==e.pointerId||Math.hypot(e.clientX-start.x,e.clientY-start.y)>4)return;
  const box=canvas.getBoundingClientRect(),ray=new T.Raycaster();
  const point=new T.Vector2((e.clientX-box.left)*2/box.width-1,1-(e.clientY-box.top)*2/box.height);
  ray.setFromCamera(point,camera);
  const targets=['now','old'].filter(k=>visible[k]&&parts[k]).map(k=>parts[k].body);
  const hit=ray.intersectObjects(targets,false)[0];
  if(hit)onProbe(hit.point.clone().add(origin).toArray());
 }
 canvas.addEventListener('pointerdown',down);
 canvas.addEventListener('pointerup',pickColumn);
 controls.addEventListener('start',stop);
 controls.addEventListener('change',request);
 canvas.ondblclick=()=>{reset();onReset?.()};
 const observer=new ResizeObserver(resize);
 observer.observe(root);layers();resize();reset();
 if(pose)aim(pose.target,pose.dir,pose.zoom);
 function snapshot(){return {target:controls.target.clone(),dir:camera.position.clone().sub(controls.target).normalize(),zoom:camera.zoom}}
 function capture(){
  // read back immediately, no persistent drawing buffer during navigation
  if(dead||renderer.getContext().isContextLost())throw Error('三维视图已失效，请重开核对。');
  if(frame){cancelAnimationFrame(frame);paint(performance.now())}
  else renderer.render(scene,camera);
  return canvas;
 }
 return {layers,select,reset,resize,probe:sample,snapshot,capture,dispose(){
  if(dead)return;
  dead=true;cancelAnimationFrame(frame);observer.disconnect();worker?.terminate();
  controls.removeEventListener('change',request);controls.removeEventListener('start',stop);
  controls.dispose();canvas.ondblclick=null;
  canvas.removeEventListener('pointerdown',down);
  canvas.removeEventListener('pointerup',pickColumn);
  const resources=new Set();
  scene.traverse(o=>{
   if(o.geometry)resources.add(o.geometry);
   if(o.material)for(const m of [o.material].flat())resources.add(m);
  });
  for(const resource of resources)resource.dispose();
  renderer.dispose();renderer.forceContextLoss();root.remove();
 }};
}
