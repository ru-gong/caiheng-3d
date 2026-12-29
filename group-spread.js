import {Box3,Vector3} from './vendor/three/build/three.module.js';
const V=()=>new Vector3();
// Group at the first branching occurrence, not by file name. Repeated
// instances must be allowed to move independently.
export function splitGroups(items){
 if(items.length<2||!items.every(p=>p.node?.parent))return [];
 const ancestors=p=>{
  const path=[];
  for(let n=p.node;n;n=n.parent)path.unshift(n);
  return path;
 };
 const paths=items.map(ancestors);
 let i=0;
 while(paths[0][i]&&paths.every(a=>a[i]===paths[0][i]))i++;
 const groups=new Map();
 for(const [index,path] of paths.entries()){
  const node=path[i];if(!node)return [];
  if(!groups.has(node))groups.set(node,{node,parts:[],box:new Box3(),shift:V()});
  const group=groups.get(node);group.parts.push(items[index]);group.box.union(items[index].box);
 }
 return [...groups.values()];
}
export function arrangeModules(items){
 const groups=splitGroups(items);
 if(groups.length<2||groups.length>140)return [];
 const total=new Box3();
 for(const g of groups){
  total.union(g.box);g.center=g.box.getCenter(V());g.extent=g.box.getSize(V());
 }
 const origin=total.getCenter(V()),dims=total.getSize(V()),len=Math.max(1e-6,dims.length());
 if(groups.length<=8){
  // Place nested shells along the axis of greatest relative centre
  // separation. Use original widths to clear the bodies at the 65% stop.
  const dist=new Box3();
  for(const g of groups)dist.expandByPoint(g.center);
  const delta=dist.getSize(V());
  const axis=['y','z','x'].sort((a,b)=>delta[b]/Math.max(1e-8,dims[b])-delta[a]/Math.max(1e-8,dims[a]))[0];
  const order=groups.slice().sort((a,b)=>a.center[axis]-b.center[axis]||a.parts[0].id-b.parts[0].id);
  const margin=Math.min(.13*len,len/(groups.length+5));
  let end=order[0].box.min[axis];
  for(const [i,g] of order.entries()){
   // Separate even modules whose original clearances already exceed margin.
   const first=Math.max(end,g.box.min[axis]+margin*i);
   g.shift[axis]=first-g.box.min[axis];end=first+g.extent[axis]+margin;
  }
  const offset=(end-margin-total.max[axis])/2;
  for(const g of groups)g.shift[axis]=(g.shift[axis]-offset)/.65;
 }else{
  for(const [i,g] of groups.entries()){
    const d=g.center.clone().sub(origin);
    if(d.length()<len*.001)d.set(Math.cos(2.4*i),i%2?-.7:.7,Math.sin(2.4*i));
    g.shift.copy(d).normalize().multiplyScalar(len*.22).addScaledVector(d,1.05);
  }
 }
 for(const g of groups)for(const p of g.parts)p.expVec=g.shift.clone();
 return groups;
}
export function groupLabels(host,app,enter){
 let last;
 function draw(){
  const groups=app.grouping;
  if(!app.explode||app.expMode!=='assembly'||!groups?.length||groups.length>8||app.plane||app.isolate||app.expTween||app.dragging||app.w<390||app.h<350){
   host.hidden=true;return;
  }
  if(last!==groups){
   last=groups;host.replaceChildren();
   for(const g of groups){
    const b=document.createElement('button');
    b.textContent=g.node.name.split(' · ')[0]+(g.node.ordinal?' #'+g.node.ordinal:'');b.title=g.node.name+' · '+g.parts.length+' 件';
    b.onclick=()=>enter(g);
    host.append(b);
   }
  }
  host.hidden=false;
  const seen=[];
  for(const [i,g] of groups.entries()){
   const b=host.children[i];b.hidden=true;
   if(!g.parts.some(p=>p.mesh.visible))continue;
   const p=g.center.clone().addScaledVector(g.shift,app.explode).project(app.camera);
   const x=(1+p.x)*app.w/2,y=(1-p.y)*app.h/2;
   if(x<0||y<0||x>app.w||y>app.h-80)continue;
   const toLeft=x>app.w*.44;
   const by=Math.min(app.h-137,Math.max(toLeft?62:116,y));
   if(seen.some(pt=>pt.left===toLeft&&Math.abs(pt.y-by)<32))continue;
   seen.push({left:toLeft,y:by});
   b.hidden=false;b.style.top=by+'px';b.style.left=toLeft?'15px':'auto';b.style.right=toLeft?'auto':'15px';
   const dx=x-(toLeft?15+b.offsetWidth:app.w-15-b.offsetWidth);
   if((toLeft?dx:-dx)<12){b.hidden=true;continue}
   b.classList.toggle('lead-left',toLeft);
   b.style.setProperty('--join',Math.hypot(dx,y-by)+'px');b.style.setProperty('--turn',Math.atan2(y-by,dx)+'rad');
  }
 }
 return {draw,reset(){last=null;host.replaceChildren();host.hidden=true}};
}
