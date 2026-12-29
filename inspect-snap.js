import {pickMeshSafe} from './inspect-ray.js';
import * as T from './vendor/three/build/three.module.js';
import {faceNormal} from './inspect-geometry.js';
import {buildFeatures,worldLoops,facePatch,traceEdge,wallSection} from './inspect-features.js';

const V=()=>new T.Vector3();
const limit=(v,a,b)=>Math.max(a,Math.min(b,v));
const creaseBudget=180000;
const cameraDepth=(world,m)=>-(m[2]*world.x+m[6]*world.y+m[10]*world.z+m[14]);
const diameter=ring=>'Ø '+(+((ring.radius*2).toFixed(3)))+' mm';

// Keep one small projected neighbourhood per recently used instance.
// Adjacent moves can then test only the creases inside this square. The
// actual hit score, occlusion and clipping are still recomputed every time.
function nearbyEdges(data,entry,screen,ortho,x,y,w,h,margin){
  const {edges,pos}=data;
  if(edges.length<4096)return null;
  const old=entry.band,pad=58;
  if(old&&old.w===w&&old.h===h&&old.ortho===ortho&&screen.equals(old.screen)&&
     Math.max(Math.abs(x-old.x),Math.abs(y-old.y))+margin<=pad)return old.slots;
  const a=V(),b=V(),slots=[];
  const loX=2*(x-pad)/w-1,hiX=2*(x+pad)/w-1;
  const loY=1-2*(y+pad)/h,hiY=1-2*(y-pad)/h;
  for(let i=0;i<edges.length;i+=2){
    a.fromBufferAttribute(pos,edges[i]).applyMatrix4(screen);
    b.fromBufferAttribute(pos,edges[i+1]).applyMatrix4(screen);
    // A segment crossing the perspective near plane must be clipped in
    // world space before making any screen-space rejection.
    if(ortho||Math.abs(a.z)<=1&&Math.abs(b.z)<=1){
      if(a.x<loX&&b.x<loX||a.x>hiX&&b.x>hiX||a.y<loY&&b.y<loY||a.y>hiY&&b.y>hiY)continue;
    }
    slots.push(i);
  }
  entry.band={x,y,w,h,ortho,screen:screen.clone(),slots:Uint32Array.from(slots)};
  return entry.band.slots;
}
export function completeRim(ring,plane){
  if(!plane)return true;
  const c=plane.normal.dot(ring.normal);
  return plane.distanceToPoint(ring.center)+1e-5>=ring.radius*Math.sqrt(Math.max(0,1-c*c));
}

// A single transient mesh gives an actual depth-tested highlight. It has its
// own buffers, never enters part picking and follows the current clip plane.
function planeLight(scene,color=0xffac27) {
  let active=null;
  function clear(){
    if(!active)return false;
    scene.remove(active.object);
    active.object.geometry.dispose();active.object.material.dispose();active=null;return true;
  }
  function show(p,plane) {
    const patch=p?.patch,mesh=p?.mesh;
    if(!patch||!mesh||!mesh.visible||!scene)return clear();
    if(active?.patch===patch&&active.plane===plane&&active.mesh===mesh)return false;
    clear();
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.BufferAttribute(patch.values,3));
    const m=new T.MeshBasicMaterial({color,opacity:color===0xffac27 ? .57 : .42,transparent:true,depthWrite:false,
      polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-3,side:T.DoubleSide,forceSinglePass:true,
      clippingPlanes:plane&&!patch.world?[plane]:[],toneMapped:false});
    const object=new T.Mesh(g,m);object.matrixAutoUpdate=false;
    if(!patch.world)object.matrix.copy(mesh.matrixWorld);
    object.raycast=()=>{};object.renderOrder=patch.world?72:68;object.userData.inspectHover=true;
    object.name='测量参考面';scene.add(object);active={object,patch,mesh,plane};return true;
  }
  return {show,clear};
}

// Build only geometry close to the cursor, in small cooperative slices.
// A shared instance gets one adjacency table but its own world-space rings.
function featureCache(ready){
  const cache=new Map(),instances=new Map(),jobs=new Map();
  let size=0,timer=null,priority=null;
  function invalidate(){
    clearTimeout(timer);timer=priority=null;cache.clear();jobs.clear();instances.clear();size=0;
  }
  function retire(key){
    size-=cache.get(key)?.weight||0;cache.delete(key);
    for(const mesh of instances.keys())if(mesh.geometry===key)instances.delete(mesh);
  }
  function pump(end){
    let completed=false;
    while(jobs.size&&performance.now()<end) {
      const key=priority||jobs.keys().next().value,job=jobs.get(key);
      let step;
      try{
        do{step=job.next();}while(!step.done&&performance.now()<end);
      }catch{step={done:true,value:null};}
      if(!step.done)break;
      jobs.delete(key);completed=true;priority=null;
      const data=step.value;
      size+=data?.weight||0;cache.set(key,data);
      while(cache.size>48||size>18*1024*1024)retire(cache.keys().next().value);
    }
    if(jobs.size&&!timer)timer=setTimeout(()=>{
      timer=null;
      if(pump(performance.now()+6)||!jobs.size)ready();
    },4);
    return completed;
  }
  function get(mesh,until,primary=false) {
    const g=mesh.geometry;
    if(cache.has(g)){
      const data=cache.get(g);
      if(!data||data.pos===g.getAttribute('position')&&data.idx===g.index&&data.start===(g.drawRange?.start||0)){
        cache.delete(g);cache.set(g,data);return data;
      }
      retire(g);
    }
    if(!jobs.has(g)&&jobs.size<4)jobs.set(g,buildFeatures(g));
    // A newly hovered part should not wait behind occluded meshes when
    // several independent adjacency builders are already in progress.
    if(primary&&jobs.has(g))priority=g;
    pump(until);
    return cache.get(g);
  }
  function loops(mesh,data) {
    let entry=instances.get(mesh);
    if(!entry||entry.data!==data||!entry.matrix.equals(mesh.matrixWorld)){
      entry={matrix:mesh.matrixWorld.clone(),data,...worldLoops(data,mesh.matrixWorld)};
      instances.set(mesh,entry);
      if(instances.size>16)instances.delete(instances.keys().next().value);
    }
    return entry;
  }
  return {get,loops,invalidate};
}

export function createSnap({camera,canvas,getParts,pickAt,scene},ready=()=>{},capAt=null){
  const light=planeLight(scene),base=planeLight(scene,0x05877c),cache=featureCache(ready),caster=new T.Raycaster();
  const memo=new T.Matrix4(),probe=new T.Raycaster(),view=new T.Matrix4();
  let island=null,waiting=false,large=false,mainPending=false;
  function reset(){
    light.clear();base.clear();cache.invalidate();island=null;waiting=large=mainPending=false;
  }
  function face(hit,request='face') {
    waiting=mainPending=false;
    if(!hit?.point||!hit.object)return null;
    const result={point:hit.point.clone(),mesh:hit.object,hit,normal:faceNormal(hit),tip:'面上点',kind:'face'};
    if(!result.normal||!hit.face)return result;
    const data=cache.get(hit.object,performance.now()+5,true);
    if(!island||island.g!==hit.object.geometry||island.data!==data||!island.ids.has(hit.faceIndex)||!Number.isInteger(hit.faceIndex)){
      const patch=facePatch(hit,data);
      island={data,g:hit.object.geometry,patch,ids:new Set(patch.faces)};
    }
    result.patch=island.patch;
    result.tip=(request==='plane'?(result.patch.local?'局部网格面':'平面区域'):'面上点');
    return result;
  }

  function wall(surface,plane){
    if(!surface?.patch?.local||!surface.hit?.face||!surface.normal)return null;
    const mesh=surface.mesh,data=island?.data;
    if(!data?.bridges||island.g!==mesh.geometry)return null;
    const ring=wallSection(data,cache.loops(mesh,data),surface.hit.faceIndex,surface.point,surface.normal);
    if(!ring||!completeRim(ring,plane))return null;
    return {kind:'wall',mesh,point:surface.point.clone(),tip:'圆柱壁',ring,outline:ring};
  }

  // Cull with visible, exploded world bounds expanded by a *screen* band.
  // A mesh need not be hit by the central ray (bore, outer corner or gap).
  function nearby(parts,hit,radius,units,ortho) {
    const box=new T.Box3(),q=V(),list=[],dir=caster.ray;
    for(const part of parts) {
      const mesh=part.mesh;
      if(!mesh?.visible||part.faded||!mesh.geometry||mesh.isInstancedMesh)continue;
      if(mesh===hit?.object){list.push({mesh,dist:-1});continue;}
      if(part.current)box.copy(part.current);
      else{
        const g=mesh.geometry;
        if(!g.boundingBox)g.computeBoundingBox();
        box.copy(g.boundingBox).applyMatrix4(mesh.matrixWorld);
      }
      if(box.isEmpty())continue;
      const far=ortho?1:box.getCenter(q).distanceTo(camera.position)+box.min.distanceTo(box.max)*.5;
      box.expandByScalar(radius*units*far);
      if(!dir.intersectBox(box,q))continue;
      list.push({mesh,dist:box.containsPoint(dir.origin)?0:q.distanceTo(dir.origin)});
    }
    list.sort((a,b)=>a.dist-b.dist);
    if(list.length>12)large=true;
    return list.slice(0,12);
  }

  function pick(hit,event,plane,request='auto',section=null,onlySection=false,commit=false,preferred=null) {
    waiting=large=mainPending=false;
    const {left,top,width:w,height:h}=canvas.getBoundingClientRect();
    const mx=event.clientX-left,my=event.clientY-top;
    if(!(w>0&&h>0)||!Number.isFinite(mx+my))return null;
    const ortho=camera.isOrthographicCamera,units=2/(h*camera.projectionMatrix.elements[5]);
    caster.setFromCamera({x:mx*2/w-1,y:1-my*2/h},camera);
    view.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    const worldView=camera.matrixWorldInverse.elements;
    const smart=request==='smart',middle=request==='middle';
    const wantsRing=request==='center'||request==='curve';
    const canCenter=wantsRing||request==='auto'||smart;
    const canVertex=smart||request==='vertex'||request==='auto'||request==='perimeter';
    const margin=event.pointerType==='touch'?15:10;
    const budget=performance.now()+(commit?16:6);
    const parts=getParts();
    const hitDepth=hit?.point?cameraDepth(hit.point,worldView):Infinity;
    const depthBand=units*(ortho?1:hitDepth)*margin*3;
    const candidates=[];
    function offer(point,mesh,kind,distance,{ring,segment,contact,section=false,trace}={}){
      const anchor=contact||point;
      const depth=cameraDepth(anchor,worldView);
      if(!(depth>=camera.near&&depth<=camera.far))return;
      if(plane&&plane.distanceToPoint(point)<-1e-5)return;
      const rank=kind==='vertex'?0:kind==='center'&&!contact?1:2;
      // Neighbouring components often share a projected seam. Preserve
      // sub-pixel ties for the first/selected part; still verify visibility
      // independently and leave adjacent objects available through Tab.
      const bias=smart?(mesh===preferred?-.8:mesh===hit?.object?-.2:0):0;
      const behind=smart&&depth>hitDepth+depthBand?margin:0;
      const score=distance+(rank===0?-7:rank===1?-3:0)+bias+behind;
      if(candidates.some(item=>item.mesh===mesh&&item.kind===kind&&!trace&&
          item.anchor.distanceToSquared(anchor)<1e-16&&item.ring===ring))return;
      if(ring&&smart){
        const other=candidates.findIndex(item=>item.mesh===mesh&&item.kind===kind&&item.ring===ring);
        if(other>=0){
          if(candidates[other].score<=score)return;
          candidates.splice(other,1);
        }
      }
      const item={point,mesh,kind,score,depth,ring,segment,anchor,section,trace};
      let i=0;
      while(i<candidates.length){
        const other=candidates[i];
        if(Math.abs(score-other.score)<.05?depth<other.depth-1e-6||
           Math.abs(depth-other.depth)<1e-6&&ring?.radius<other.ring?.radius:score<other.score)break;
        i++;
      }
      if(i<12){candidates.splice(i,0,item);if(candidates.length>12)candidates.pop();}
    }
    const check=V(),sight=V();
    function center(ring,mesh,section=false){
      if(!canCenter||!mesh.visible)return;
      if(!section&&!completeRim(ring,plane))return;
      if(!wantsRing) {
        if(ortho)sight.copy(caster.ray.direction);
        else sight.subVectors(ring.center,camera.position).normalize();
        if(Math.abs(sight.dot(ring.normal))<.12)return;
      }
      check.copy(ring.center).applyMatrix4(view);
      if(Math.abs(check.z)>1)return;
      const d=Math.hypot((check.x+1)*w*.5-mx,(1-check.y)*h*.5-my);
      const size=ring.radius/(units*(ortho?1:cameraDepth(ring.center,worldView)));
      if(d<=Math.min(margin,Math.max(3,size*(wantsRing ? .9 : .52))))offer(ring.center,mesh,'center',d,{ring,section});
    }
    if(section&&canCenter)for(const ring of section.circles||[]){
      if(!ring.part.faded)center(ring,ring.part.mesh,true);
    }
    let available=creaseBudget,faces=600000;
    const a=V(),b=V(),pa=V(),pb=V();
    const near=Math.max(1e-9,camera.near*1.00001);
    for(const {mesh} of onlySection?[]:nearby(parts,hit,margin+2,units,ortho)) {
      if(available<=0){large=true;break;}
      const g=mesh.geometry;
      const count=Math.min(g.index?.count??g.getAttribute('position').count,g.drawRange.count)/3;
      if(count<=400000){
        if(count>faces){large=true;continue;}
        faces-=count;
      }
      const data=cache.get(mesh,budget,mesh===hit?.object);
      if(data===undefined){waiting=true;if(mesh===hit?.object)mainPending=true;continue;}
      if(!data){
        large=true;
        if(canVertex&&mesh===hit?.object&&hit.face){
          for(const idx of [hit.face.a,hit.face.b,hit.face.c]){
            a.fromBufferAttribute(g.getAttribute('position'),idx).applyMatrix4(mesh.matrixWorld);
            pa.copy(a).applyMatrix4(view);
            const d=Math.hypot((pa.x+1)*w*.5-mx,(1-pa.y)*h*.5-my);
            if(d<=margin)offer(a.clone(),mesh,'sample',d);
          }
        }
        continue;
      }
      const {edges,corners,pos}=data;
      const loops=cache.loops(mesh,data),{rings,edgeRings}=loops;
      for(const ring of rings)center(ring,mesh);
      available-=edges.length/2;
      const screen=memo.multiplyMatrices(view,mesh.matrixWorld);
      if(wantsRing&&!rings.length)continue;
      const slots=nearbyEdges(data,loops,screen,ortho,mx,my,w,h,margin);
      const total=slots?.length??edges.length/2;
      for(let slot=0;slot<total;slot++) {
        const i=slots?slots[slot]:slot*2;
        const match=edgeRings.get(i>>1);
        if(middle&&match)continue;
        const ring=match&&completeRim(match,plane)?match:null;
        if(wantsRing&&!ring)continue;
        a.fromBufferAttribute(pos,edges[i]);b.fromBufferAttribute(pos,edges[i+1]);
        pa.copy(a).applyMatrix4(screen);pb.copy(b).applyMatrix4(screen);
        if(ortho||Math.abs(pa.z)<=1&&Math.abs(pb.z)<=1){
          const x1=(pa.x+1)*w*.5-mx,y1=(1-pa.y)*h*.5-my,x2=(pb.x+1)*w*.5-mx,y2=(1-pb.y)*h*.5-my;
          if(Math.min(x1,x2)>margin||Math.max(x1,x2)<-margin||Math.min(y1,y2)>margin||Math.max(y1,y2)<-margin)continue;
        }
        a.applyMatrix4(mesh.matrixWorld);b.applyMatrix4(mesh.matrixWorld);
        let va=true,vb=true;
        if(plane){
          const ca=plane.distanceToPoint(a),cb=plane.distanceToPoint(b);
          if(ca< -1e-6&&cb< -1e-6)continue;
          if(ca< -1e-6){a.lerp(b,ca/(ca-cb));va=false;}
          if(cb< -1e-6){b.lerp(a,cb/(cb-ca));vb=false;}
        }
        let da=cameraDepth(a,worldView),db=cameraDepth(b,worldView);
        if(da<near&&db<near)continue;
        if(da<near){a.lerp(b,(near-da)/(db-da));da=near;va=false;}
        if(db<near){b.lerp(a,(near-db)/(da-db));db=near;vb=false;}
        pa.copy(a).applyMatrix4(view);pb.copy(b).applyMatrix4(view);
        const sx=(pa.x+1)*w*.5-mx,sy=(1-pa.y)*h*.5-my,tx=(pb.x+1)*w*.5-mx,ty=(1-pb.y)*h*.5-my;
        const dx=tx-sx,dy=ty-sy,len=dx*dx+dy*dy;
        const t=len>1e-8?limit(-(sx*dx+sy*dy)/len,0,1):da<=db?0:1;
        const d=Math.hypot(sx+dx*t,sy+dy*t);
        if(d>margin)continue;
        if(canVertex){
          const ds=Math.hypot(sx,sy),dt=Math.hypot(tx,ty);
          if(va&&ds<margin&&corners[i]===1)offer(a.clone(),mesh,'vertex',ds);
          if(vb&&dt<margin&&corners[i+1]===1)offer(b.clone(),mesh,'vertex',dt);
          if(request==='vertex'){
            if(va&&ds<margin&&corners[i]===2)offer(a.clone(),mesh,'sample',ds);
            if(vb&&dt<margin&&corners[i+1]===2)offer(b.clone(),mesh,'sample',dt);
          }
        }
        if(request==='vertex'||len<1e-8)continue;
        // Screen interpolation is not affine in a perspective view.
        const blend=ortho?t:t*da/(db*(1-t)+t*da);
        const p=a.clone().lerp(b,blend);
        if(wantsRing)offer(ring.center,mesh,'center',d,{ring,contact:p});
        else offer(p,mesh,'edge',d,{ring,segment:[a.clone(),b.clone()],
          trace:(smart||middle)&&!match&&va&&vb?{edge:i>>1,data,loops}:null});
      }
    }
    const checks=[];
    function blocked(item) {
      const q=check.copy(item.anchor).applyMatrix4(view);
      const tol=Math.max(1e-6,units*(ortho?1:item.depth)*.035);
      function nearer(h){return h?.point&&cameraDepth(h.point,worldView)<item.depth-tol;}
      const x=left+(q.x+1)*w*.5,y=top+(1-q.y)*h*.5;
      if(plane&&capAt&&nearer(capAt({clientX:x,clientY:y})))return true;
      if(pickAt){
        if(hit&&Math.abs(x-event.clientX)+Math.abs(y-event.clientY)<1e-6)return nearer(hit);
        const previous=checks.find(r=>Math.abs(x-r.x)+Math.abs(y-r.y)<1e-6);
        if(previous)return nearer(previous.hit);
        const front=pickAt(x,y);
        checks.push({x,y,hit:front});
        return nearer(front);
      }
      probe.setFromCamera(q,camera);
      for(const part of parts){
        if(!part.mesh?.visible||part.faded)continue;
        const front=pickMeshSafe(probe,part.mesh).find(h=>!plane||plane.distanceToPoint(h.point)>=-1e-6);
        if(nearer(front))return true;
      }
      return false;
    }
    let checked=0;
    const results=[];
    for(const candidate of candidates) {
      if(++checked>(smart?8:4)){large=true;break;}
      if(!candidate.section&&blocked(candidate))continue;
      const {point,mesh,kind,ring,segment}=candidate;
      const tip=kind==='center'?(candidate.section?'截面圆心 ':'圆心 ')+diameter(ring):
        kind==='sample'?'网格顶点':kind==='vertex'?'线段顶点':ring?'圆边':'线段';
      const result={point:point.clone(),mesh,kind,tip,ring:kind==='center'?ring:null,outline:ring,segment};
      if(!smart&&!middle)return result;
      const trace=candidate.trace;
      if(trace){
        const {edge,data,loops}=trace,cache=loops.traces??=new Map();
        if(!cache.has(edge)){
          if(cache.size>=128)cache.delete(cache.keys().next().value);
          cache.set(edge,traceEdge(data,mesh.matrixWorld,edge));
        }
        const detail=cache.get(edge),kept=p=>!plane||plane.distanceToPoint(p)>=-1e-5;
        if(detail?.arc&&detail.chain.every(kept)){
          result.outline=detail.arc;result.tip='圆弧';
        }else if(detail?.line&&!detail.chord&&detail.line.every(kept)){
          result.line=result.segment=detail.line;
        }else result.tip='网格线段点';
      }
      if(results.some(other=>other.mesh===mesh&&(
          result.line&&other.line&&result.line.every(p=>other.line.some(q=>q.equals(p)))||
          result.outline&&other.outline&&result.outline.samples.every(p=>other.outline.samples.some(q=>q.distanceToSquared(p)<1e-14))
      )))continue;
      if(!middle)results.push(result);
      if(result.line){
        const point=result.line[0].clone().lerp(result.line[1],.5);
        const q=check.copy(point).applyMatrix4(view);
        if((middle||Math.hypot((q.x+1)*w*.5-mx,(1-q.y)*h*.5-my)<margin)&&Math.abs(q.z)<=1&&
          !blocked({anchor:point,depth:cameraDepth(point,worldView)})){
          const mid={point,kind:'middle',tip:'线段中点',mesh,segment:result.line};
          if(middle)return mid;
          results.push(mid);
        }
      }
      if(results.length>=4)break;
    }
    return results.length?{...results[0],candidates:results}:null;
  }
  return {pick,face,wall,reset,show:(p,plane,first)=>{const changed=base.show(first,plane);return light.show(p,plane)||changed;},clear:light.clear,pending:()=>waiting,mainPending:()=>mainPending,limited:()=>large};
}
