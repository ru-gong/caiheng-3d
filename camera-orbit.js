import {Box3,EventDispatcher,Matrix4,Quaternion,Raycaster,Vector2,Vector3 as V} from './vendor/three/build/three.module.js';

// Aiming the camera at an off-centre part would immediately undo a pan.
// Keep the point on the optical axis (target) separate from the orbit pivot.
const valid=a=>Array.isArray(a)&&a.length===3&&a.every(x=>Number.isFinite(x)&&Math.abs(x)<1e12);
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const X=new V(1,0,0),Y=new V(0,1,0),Z=new V(0,0,1),origin=new V();
export function viewRotation(back,up=Y){
  // A canonical top/bottom view uses the Z axis on screen, with no tiny tilt.
  if(new V().crossVectors(up,back).lengthSq()<1e-18)up=Math.abs(back.y)>.99?new V(0,0,back.y>0?-1:1):Y;
  return new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(back,origin,up));
}
function clipped(out,p,plane){
  out.copy(p.current);
  if(!plane)return out;
  const n=plane.normal,a=out.min,b=out.max;
  const d=plane.constant+n.x*(n.x<0?a.x:b.x)+n.y*(n.y<0?a.y:b.y)+n.z*(n.z<0?a.z:b.z);
  if(d<0)return out.makeEmpty();
  for(const k of ['x','y','z']){
    if(n[k]>0)a[k]=Math.max(a[k],b[k]-d/n[k]);
    if(n[k]<0)b[k]=Math.min(b[k],a[k]-d/n[k]);
  }
  return out;
}
function frame(camera){
  const q=camera.quaternion;
  const right=X.clone().applyQuaternion(q),up=Y.clone().applyQuaternion(q),back=Z.clone().applyQuaternion(q);
  const depth=p=>new V().subVectors(camera.position,p).dot(back);
  function at(x,y,d){
    const h=camera.halfHeight(d);
    return camera.position.clone().addScaledVector(back,-d).addScaledVector(right,x*h*camera.aspect).addScaledVector(up,y*h);
  }
  return {right,up,back,depth,at};
}

// Called once on the first zoom increment of a burst, or on the first drag
// after a crop. Ray tests never run for each frame or for an ordinary click.
function probe(stage,x,y){
  const {camera,plane}=stage;
  const cast=new Raycaster(),box=new Box3(),v=new V(),hits=[];
  cast.setFromCamera(new Vector2(x,y),camera);
  const ray=cast.ray;
  let best=null;
  if(plane)for(const hit of stage.capHits?.(ray,false)||[]){
    if(!best||hit.distance<best.distance)best=hit;
  }
  for(const p of stage.parts){
    if(!p.mesh.visible||p.faded||clipped(box,p,plane).isEmpty()||!ray.intersectBox(box,v))continue;
    const d=box.containsPoint(ray.origin)?0:ray.origin.distanceTo(v);
    if(d<(best?.distance??Infinity))hits.push({p,d});
  }
  hits.sort((a,b)=>a.d-b.d);
  // Bound synchronous work on high-detail assemblies. A box depth is only
  // a navigation aid and is never returned to measurement or picking tools.
  let budget=145000;
  for(const {p,d} of hits){
    if(best&&d>=best.distance)break;
    budget-=stage.picker?.cache?.has(p.mesh.geometry)?1200:Math.max(500,p.tris||0);
    if(budget<0){
      const t=d||p.current.getCenter(v).sub(ray.origin).dot(ray.direction);
      if(t>0&&(!best||t<best.distance))return {point:ray.at(t,new V()),part:p};
      break;
    }
    const hit=(stage.picker?stage.picker.pick(cast,p.mesh):cast.intersectObject(p.mesh,false)).find(h=>!plane||plane.distanceToPoint(h.point)>=-1e-6);
    if(hit&&(!best||hit.distance<best.distance))best={point:hit.point,distance:hit.distance,part:p};
  }
  return best;
}
const projectedHalf=(h,a)=>h.x*Math.abs(a.x)+h.y*Math.abs(a.y)+h.z*Math.abs(a.z);
function footprint(){
  return {left:Infinity,right:-Infinity,bottom:Infinity,top:-Infinity,box:new Box3()};
}
function extend(f,l,r,b,t,box,p){
  f.part=f.part===undefined?p:null;
  f.left=Math.min(f.left,l);f.right=Math.max(f.right,r);
  f.bottom=Math.min(f.bottom,b);f.top=Math.max(f.top,t);f.box.union(box);
}
function crop(f){
  const l=Math.max(-1,f.left),r=Math.min(1,f.right),b=Math.max(-1,f.bottom),t=Math.min(1,f.top);
  const ratio=Math.min((r-l)/Math.max(1e-15,f.right-f.left),(t-b)/Math.max(1e-15,f.top-f.bottom));
  return {x:(l+r)/2,y:(b+t)/2,span:Math.max(r-l,t-b),ratio};
}
// A long extrusion can fill the height of the screen while its entire
// cross-section is still visible. Anchoring its front surface then makes the
// tube swing sideways by up to a projected radius. Clip the longitudinal
// centreline to the viewport and keep its visible midpoint fixed instead.
function profileCenter(stage,axes,focus){
  const {camera}=stage;
  const mesh=focus.part?.mesh;
  // Preserve local axes for oblique, mirrored and exploded instances. When
  // the crop spans a group or a cut, only its displayed world box is known.
  const local=!stage.plane&&mesh?.geometry?.boundingBox;
  const box=local||focus.box,center=box.getCenter(new V()),size=box.getSize(new V());
  if(local)center.applyMatrix4(mesh.matrixWorld);
  const sides=[X,Y,Z].map((v,i)=>{
    const axis=local?new V().setFromMatrixColumn(mesh.matrixWorld,i):v.clone();
    return axis.multiplyScalar(size.getComponent(i)*.5);
  });
  const [long,u,v]=sides.slice().sort((a,b)=>b.lengthSq()-a.lengthSq());
  const length=long.length();
  if(!(length>0&&length>=2*u.length())||Math.abs(long.dot(axes.back))>length*.93)return null;
  const a=center.clone().sub(long),b=center.clone().add(long);
  const p=a.clone().sub(camera.position),q=b.clone().sub(camera.position);
  const da=-p.dot(axes.back),db=-q.dot(axes.back);
  const ha=camera.halfHeight(da),hb=camera.halfHeight(db);
  let low=0,high=1;
  function keep(x,y){
    if(x<0&&y<0)return false;
    if(x<0)low=Math.max(low,x/(x-y));
    if(y<0)high=Math.min(high,x/(x-y));
    return low<high;
  }
  // The gesture may follow a zoom before the next draw recomputes near/far.
  // Clip against the eye rather than a near plane from the previous pose.
  const near=Math.max(1e-12,(stage.model?.radius||0)*.0000005);
  if(!keep(da-near,db-near))return null;
  for(const sign of [-1,1]){
    if(!keep(ha+sign*p.dot(axes.up),hb+sign*q.dot(axes.up)))return null;
    if(!keep(ha*camera.aspect+sign*p.dot(axes.right),hb*camera.aspect+sign*q.dot(axes.right)))return null;
  }
  // The midpoint of a projected line is not generally its 3D midpoint.
  const d0=da+(db-da)*low,d1=da+(db-da)*high;
  const fraction=camera.isOrthographicCamera ? .5 : d0/(d0+d1);
  const t=low===0&&high===1 ? .5 : low+(high-low)*fraction;
  const point=a.lerp(b,t);
  // Once a side is cropped, the active detail is on the surface. Do not
  // pivot deep inside a wall, or at the axis when looking into the end.
  function inside(c){
    const depth=-c.dot(axes.back),h=camera.halfHeight(depth);
    return depth>=near&&Math.abs(c.dot(axes.up))<=h&&Math.abs(c.dot(axes.right))<=h*camera.aspect;
  }
  let fits=true;
  for(const i of [-1,1])for(const j of [-1,1]){
    if(!inside(point.clone().addScaledVector(u,i).addScaledVector(v,j).sub(camera.position)))fits=false;
  }
  if(!fits){
    // The corners of a round tube's box may be offscreen even when its
    // silhouette fits. For a bounded mesh check the transverse projection
    // of all vertices at this station, without building a section mesh.
    const attr=local&&mesh.geometry.attributes.position;
    if(!attr?.count||attr.count>64000)return null;
    const k=sides.indexOf(long),mid=box.getCenter(new V()).getComponent(k);
    const shift=point.clone().sub(center).sub(camera.position),c=new V();
    for(let i=0;i<attr.count;i++){
      c.fromBufferAttribute(attr,i).setComponent(k,mid).applyMatrix4(mesh.matrixWorld).add(shift);
      if(!inside(c))return null;
    }
  }
  return point;
}
export function orbitPoint(stage,target,zoomPart=null){
  const {camera,plane}=stage;
  const axes=frame(camera),all=footprint(),hint=footprint();
  const c=new V(),h=new V(),box=new Box3();
  const ortho=camera.isOrthographicCamera,aspect=camera.aspect;
  for(const p of stage.parts){
    if(!p.mesh.visible||p.faded||clipped(box,p,plane).isEmpty())continue;
    box.getSize(h).multiplyScalar(.5);box.getCenter(c).sub(camera.position);
    const d=-c.dot(axes.back),dz=projectedHalf(h,axes.back);
    if(d+dz<=0)continue;
    const near=camera.halfHeight(Math.max(1e-12,d-dz)),far=ortho?near:camera.halfHeight(d+dz);
    const x=c.dot(axes.right),y=c.dot(axes.up);
    const dx=projectedHalf(h,axes.right),dy=projectedHalf(h,axes.up);
    if(x-dx>far*aspect||x+dx<-far*aspect||y-dy>far||y+dy<-far)continue;
    const l=(x-dx)/((x-dx<0?near:far)*aspect),r=(x+dx)/((x+dx>0?near:far)*aspect);
    const b=(y-dy)/(y-dy<0?near:far),t=(y+dy)/(y+dy>0?near:far);
    extend(all,l,r,b,t,box,p);
    if(p===zoomPart)extend(hint,l,r,b,t,box,p);
  }
  if(all.box.isEmpty())return target.clone();
  // Whole products stay on their own centre even when panned. Once most
  // of the model is outside the frame, prefer the enlarged component or
  // the surface around the midpoint of the visible crop.
  let focus=all,area=crop(all);
  if(area.ratio<.72&&!hint.box.isEmpty()&&crop(hint).span>=.28){
    focus=hint;area=crop(hint);
  }
  const center=focus.box.getCenter(new V());
  const depth=axes.depth(center);
  if(area.ratio<1){
    const axisCenter=profileCenter(stage,axes,focus);
    if(axisCenter)return axisCenter;
  }
  if(area.ratio>=.72&&depth>0)return center;
  const hit=probe(stage,area.x,area.y);
  if(hit&&axes.depth(hit.point)>0)return hit.point;
  // A central hole or a gap between components must not pull the pivot
  // to the rim or to the bottom of the viewport.
  return axes.at(area.x,area.y,depth>0?depth:axes.depth(target));
}

export class ProductOrbit extends EventDispatcher {
  constructor(stage){
    super();
    this.stage=stage;this.object=stage.camera;this.domElement=stage.canvas;
    this.enabled=true;this.target=new V();this.pivot=new V();this.dirty=true;
    this.minDistance=1e-6;this.maxDistance=1e10;
    this.pointers=new Map();this.lastDrag=null;
    this.domElement.style.touchAction='none';
    this.events={pointerdown:e=>this.down(e),pointermove:e=>this.move(e),
      pointerup:e=>this.up(e),pointercancel:e=>this.up(e),lostpointercapture:e=>this.up(e),
      wheel:e=>this.wheel(e),contextmenu:e=>e.preventDefault()};
    for(const [type,listener] of Object.entries(this.events))this.domElement.addEventListener(type,listener,{passive:false});
    this.update();
  }
  getDistance(){return this.object.position.distanceTo(this.target)}
  invalidate(){this.dirty=true;this.zoomPart=null;this.zoomDepth=null}
  currentPivot(){
    return this.dirty&&!this.rotating?orbitPoint(this.stage,this.target,this.zoomPart):this.pivot;
  }
  // Update the matrix immediately. Picking and the next pointer event can
  // both precede the next animation frame.
  sync(q){
    const cam=this.object;
    cam.quaternion.copy(q);cam.up.copy(Y).applyQuaternion(q);
    cam.updateMatrixWorld();
    this.lastEye=cam.position.clone();this.lastTarget=this.target.clone();
  }
  update(){
    const cam=this.object;
    if(this.lastEye?.equals(cam.position)&&this.lastTarget.equals(this.target))return false;
    this.invalidate();
    const back=cam.position.clone().sub(this.target).normalize();
    // A new pose assigned by the STEP wire preview uses world Y as up.
    this.sync(viewRotation(back));return true;
  }
  align(q,point=this.target){
    this.sync(q);this.pivot.copy(point);this.dirty=false;
    this.zoomPart=null;this.zoomDepth=null;
  }
  project(parallel,storedHalf){
    this.stop();
    if(storedHalf===undefined){
      // Preserve apparent scale at the actual pivot, even if the old aim
      // point is behind a detail that was zoomed in orthographic mode.
      const pivot=this.currentPivot(),cam=this.object,f=frame(cam),d=f.depth(pivot);
      if(d>this.minDistance*.1)this.target.copy(cam.position).addScaledVector(f.back,-d);
      this.pivot.copy(pivot);this.dirty=false;
    }else this.invalidate();
    this.object.projectAs(parallel,this.target,storedHalf);
    this.sync(this.object.quaternion);
  }
  retreat(back,distance){
    // An orthographic eye can move back without changing the image.
    // This keeps rays in front of the workpiece after a very close orbit.
    this.object.position.addScaledVector(back,distance);
    if(this.zoomDepth)this.zoomDepth+=distance;
    this.sync(this.object.quaternion);
  }
  restore(view){
    const back=this.object.position.clone().sub(this.target).normalize();
    const up=valid(view.up)?new V().fromArray(view.up).normalize():Y;
    this.sync(viewRotation(back,up));this.invalidate();
    if(valid(view.pivot)){
      const p=new V().fromArray(view.pivot),s=p.clone().project(this.object);
      const eps=Math.max(1e-8,(this.stage.model?.radius||0)*1e-7);
      if(Math.max(Math.abs(s.x),Math.abs(s.y))<=1.01&&frame(this.object).depth(p)>0&&
         this.stage.worldBounds?.distanceToPoint(p)<=eps){
        this.pivot.copy(p);this.dirty=false;
      }
    }
  }
  start(){
    if(this.active)return;
    this.active=true;
    this.dispatchEvent({type:'start'});
  }
  finish(){
    clearTimeout(this.timer);this.timer=null;this.zoomDepth=null;
    this.rotating=false;
    if(!this.active)return;
    this.active=false;this.dispatchEvent({type:'end'});
  }
  stop(){
    this.pointers.clear();this.finish();
  }
  changed(){this.dispatchEvent({type:'change'})}
  dragRotate(dx,dy){
    const cam=this.object;
    const length=Math.hypot(dx,dy);
    if(!length)return;
    if(!this.rotating){
      this.pivot.copy(this.currentPivot());this.dirty=false;this.rotating=true;
      const f=frame(cam),d=f.depth(this.pivot);
      if(d>this.minDistance*.1)this.target.copy(cam.position).addScaledVector(f.back,-d);
    }
    // Rotate the eye and the aim point by exactly the same rigid transform.
    // No look-at reset, world-up singularity or leftover velocity at release.
    const axis=new V(-dy,-dx,0).normalize().applyQuaternion(cam.quaternion);
    const q=new Quaternion().setFromAxisAngle(axis,length*3.9/Math.max(1,this.domElement.clientHeight));
    for(const p of [cam.position,this.target])p.sub(this.pivot).applyQuaternion(q).add(this.pivot);
    this.sync(q.multiply(cam.quaternion).normalize());this.changed();
  }
  pan(dx,dy,pinching=false){
    if(!dx&&!dy)return;
    const cam=this.object,f=frame(cam),scale=2*cam.halfHeight(this.getDistance())/Math.max(1,this.domElement.clientHeight);
    const delta=f.right.multiplyScalar(-dx*scale).addScaledVector(f.up,dy*scale);
    cam.position.add(delta);this.target.add(delta);
    this.rotating=false;
    if(pinching)this.dirty=true;else this.invalidate();
    this.sync(cam.quaternion);this.changed();
  }
  zoom(clientX,clientY,factor){
    const rect=this.domElement.getBoundingClientRect();
    if(!(rect.width>0&&rect.height>0&&factor>0&&Number.isFinite(factor)))return;
    const x=(clientX-rect.left)*2/rect.width-1,y=1-(clientY-rect.top)*2/rect.height;
    const cam=this.object,f=frame(cam);
    this.rotating=false;
    if(!this.zoomDepth){
      const hit=probe(this.stage,x,y);
      this.zoomDepth=hit?f.depth(hit.point):this.getDistance();
      if(this.zoomDepth<this.minDistance)this.zoomDepth=this.getDistance();
      this.zoomPart=hit?.part||null;
    }
    const d=this.zoomDepth;
    const hit=f.at(x,y,d);
    if(cam.isOrthographicCamera){
      const half=clamp(cam.halfHeight()*factor,this.minDistance*cam.slope,this.maxDistance*cam.slope);
      cam.setHalfHeight(half);
      const delta=hit.sub(f.at(x,y,d));
      cam.position.add(delta);this.target.copy(cam.position).addScaledVector(f.back,-d);
    }else{
      const next=clamp(d*factor,this.minDistance,this.maxDistance);
      cam.position.sub(hit).multiplyScalar(next/d).add(hit);
      this.target.copy(cam.position).addScaledVector(f.back,-next);
      this.zoomDepth=next;
    }
    if(factor>1)this.zoomPart=null;
    this.dirty=true;this.sync(cam.quaternion);this.changed();
  }
  wheel(e){
    if(!this.enabled||!this.stage.model||this.pointers.size||!e.deltaY)return;
    e.preventDefault();
    this.start();
    const step=e.deltaMode===1?16:e.deltaMode===2?this.domElement.clientHeight:1;
    if(!this.zoomDepth||Math.hypot(e.clientX-this.wheelX,e.clientY-this.wheelY)>20){
      this.zoomDepth=null;this.wheelX=e.clientX;this.wheelY=e.clientY;
    }
    const speed=e.ctrlKey ? .009 : .0015;
    this.zoom(e.clientX,e.clientY,Math.exp(clamp(e.deltaY*step*speed,-.68,.68)));
    clearTimeout(this.timer);this.timer=setTimeout(()=>this.finish(),100);
  }
  down(e){
    if(!this.enabled||!this.stage.model||e.button>2||this.pointers.has(e.pointerId))return;
    if(this.timer)this.finish();
    this.lastDrag=null;
    const modified=e.ctrlKey||e.metaKey||e.shiftKey;
    const mode=e.pointerType==='touch'?'rotate':e.button===1?'zoom':(e.button===2)!==!!modified?'pan':'rotate';
    this.pointers.set(e.pointerId,{x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,mode});
    this.domElement.setPointerCapture?.(e.pointerId);
    if(this.pointers.size===2){
      this.start();this.zoomDepth=null;
      for(const p of this.pointers.values())p.multi=true;
    }
  }
  move(e){
    const point=this.pointers.get(e.pointerId);
    if(!this.enabled||!point)return;
    let dx=e.clientX-point.x,dy=e.clientY-point.y;
    const length=Math.hypot(dx,dy);
    if(!length)return;
    if(!this.active){
      if(length<=4)return;
      this.start();
    }
    if(this.pointers.size===2){
      const b=Array.from(this.pointers.values()).find(p=>p!==point);
      const before=Math.hypot(point.x-b.x,point.y-b.y),after=Math.hypot(e.clientX-b.x,e.clientY-b.y);
      if(before>4&&after>4)this.zoom((point.x+b.x)/2,(point.y+b.y)/2,before/after);
      this.pan(dx/2,dy/2,true);
    }else if(this.pointers.size===1){
      // Apply the click threshold to the displacement, not only the first
      // increment. A straight drag back to its origin then cancels exactly.
      if(!point.multi){
        const x=e.clientX-point.startX,y=e.clientY-point.startY;
        const f=Math.max(0,1-4/Math.max(4,Math.hypot(x,y)));
        dx=x*f-(point.dx||0);dy=y*f-(point.dy||0);
        point.dx=x*f;point.dy=y*f;
      }
      if(point.mode==='rotate')this.dragRotate(dx,dy);
      if(point.mode==='pan')this.pan(dx,dy);
      if(point.mode==='zoom')this.zoom(point.x,point.y,Math.exp(clamp(dy*.006,-.68,.68)));
    }
    point.x=e.clientX;point.y=e.clientY;
  }
  up(e){
    if(!this.pointers.delete(e.pointerId))return;
    if(this.active)this.lastDrag=e.pointerId;
    if(!this.pointers.size)this.finish();
    else this.zoomDepth=null;
  }
  dispose(){
    this.stop();
    for(const [type,listener] of Object.entries(this.events))this.domElement.removeEventListener(type,listener);
  }
}
