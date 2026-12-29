import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/build/three.module.js';
import {buildFeatures,traceEdge,worldLoops} from '../inspect-features.js';
import {circumcircle} from '../inspect-geometry.js';
import {smartDimension,decodeSmart,measurePatch,inspectionBox,sameEntity} from '../inspect-smart.js';
import {createSnap} from '../inspect-snap.js';

const V=(...xyz)=>new T.Vector3(...xyz);
const I=new T.Matrix4();
const near=(x,y,tol=1e-5)=>assert.ok(Math.abs(x-y)<tol,[x,y].join(' ≠ '));
function features(g){
  const task=buildFeatures(g);
  for(;;){const step=task.next();if(step.done)return step.value;}
}
function entity(type,points,other={}){
  const [e]=decodeSmart(points,[{type,...other}]);
  return e;
}
const line=(a,b)=>entity('line',[V(...a),V(...b)]);
const point=(...p)=>entity('point',[V(...p)]);
const plane=(anchor,n)=>entity('plane',[V(...anchor),V(...n),V(-20,-20,-20),V(20,20,20)],{count:2,area:1600});
const circle=(x,y,z,r)=>entity('circle',[V(x+r,y,z),V(x,y+r,z),V(x-r,y,z)],{count:64});
const pair=(p,q)=>smartDimension([p,q]);

test('Subdivided straight creases merge to true endpoints in world units without crossing a corner',()=>{
  for(const indexed of [true,false]){
    const g=new T.BoxGeometry(16,9,5,8,3,2),data=features(indexed?g:g.toNonIndexed());
    const transform=I.clone().makeScale(-2,1,3).setPosition(100,7,9);
    const lengths=new Set();
    for(let i=0;i<data.edges.length/2;i++){
      const trace=traceEdge(data,transform,i);
      assert.ok(trace.line&&!trace.arc&&!trace.chord);
      lengths.add(trace.line[0].distanceTo(trace.line[1]));
    }
    assert.deepEqual([...lengths].sort((a,b)=>a-b),[9,15,32]);
    assert.equal(worldLoops(data,transform).rings.length,0);
  }
});

test('A quarter-circle fillet permits an arc radius, with ellipse and short-arc guards',()=>{
  const arcData=angle=>{
    const shape=new T.Shape();
    shape.moveTo(0,0);shape.lineTo(8,0);shape.absarc(8,2,2,-Math.PI/2,angle-Math.PI/2,false);
    shape.lineTo(0,6);shape.closePath();
    return features(new T.ExtrudeGeometry(shape,{depth:3,bevelEnabled:false,curveSegments:16}));
  };
  const arcs=(data,matrix)=>Array.from({length:data.edges.length/2},(_,i)=>traceEdge(data,matrix,i)?.arc).filter(Boolean);
  const data=arcData(Math.PI/2);
  const found=arcs(data,I);
  assert.ok(found.length>=12);
  for(const arc of found){
    near(arc.radius,2);near(arc.sweep,Math.PI/2);
    const e=entity('arc',arc.samples,{count:arc.count});
    const r=smartDimension([e]);assert.equal(r.label,'R 2 mm');
    assert.match(r.details.join('|'),/弧长 3.142 mm · 圆心角 90°/);
    const again=smartDimension(decodeSmart(r.points,r.spec));
    assert.equal(again.label,r.label);
  }
  assert.equal(arcs(data,I.clone().makeScale(1,1.4,1)).length,0);
  assert.equal(arcs(arcData(Math.PI/5),I).length,0);
  const cylinder=features(new T.CylinderGeometry(5,5,4,64));
  assert.equal(arcs(cylinder,I.clone().makeScale(1,1,1.2)).length,0);
});

test('Face area sums the connected patch in world space, including reflection, and never promotes a local mesh sample',()=>{
  const patch={values:new Float32Array([0,0,0, 4,0,0, 4,3,0, 0,0,0, 4,3,0, 0,3,0])};
  const m=I.clone().makeScale(-2,3,4).setPosition(5,-2,4);
  const stats=measurePatch(patch,m);
  assert.equal(stats.area,72);assert.equal(stats.count,2);
  assert.deepEqual(stats.bounds.min.toArray(),[-3,-2,4]);assert.deepEqual(stats.bounds.max.toArray(),[5,7,4]);
  assert.equal(measurePatch(patch,m),stats);
  assert.equal(measurePatch(patch,I).area,12);
  assert.equal(measurePatch({...patch,world:true},m).area,12);
  assert.equal(measurePatch({...patch,local:true},m),null);
});

test('Mixed feature pairs distinguish segment nearest distance, extended line spacing and angular dimensions',()=>{
  const x=line([0,0,0],[8,0,0]),parallel=line([20,3,4],[30,3,4]),z=line([1,3,0],[1,3,10]);
  const result=pair(x,parallel);
  assert.equal(result.label,'5 mm');assert.equal(result.title,'平行线距');
  assert.match(result.details[0],/线段最近距 13 mm/);
  const cross=pair(x,z);
  assert.equal(cross.label,'90°');assert.equal(cross.title,'两线夹角');assert.match(cross.details[0],/3 mm/);
  assert.equal(pair(x,line([1,1,1],[-3,-3,1])).label,'45°');
  const corner=pair(x,line([8,0,0],[12,4,0]));
  assert.equal(corner.label,'45°');assert.equal(corner.extension,true);
  assert.deepEqual(corner.rays[1].toArray(),[8,0,0]);
  const interior=pair(x,line([4,-4,0],[4,4,0]));
  assert.deepEqual(interior.rays[1].toArray(),[4,0,0]);
  assert.ok(interior.rays[0].distanceTo(interior.rays[1])>1);
  assert.equal(interior.extension,false);
  const outside=pair(point(-4,3,0),x);
  assert.equal(outside.label,'5 mm');assert.match(outside.details[1],/3 mm/);
  assert.equal(pair(z,point(5,3,1)).label,'4 mm');
  assert.deepEqual(pair(z,point(5,3,1)).span.map(v=>v.toArray()),[[1,3,1],[5,3,1]]);
  assert.equal(pair(circle(8,3,0,2),x).title,'圆心到线段');
  assert.equal(pair(point(0,0,0),circle(0,3,4,2)).label,'5 mm');
  assert.ok(sameEntity(x,line([8,0,0],[0,0,0])));
  assert.ok(!sameEntity(x,z));
});

test('Plane pairs, normals and line / plane picks use projected distances with angular fallback',()=>{
  const a=plane([0,0,-4],[0,0,1]),b=plane([9,3,2],[0,0,-1]),c=plane([6,1,0],[1,0,0]);
  assert.equal(pair(a,b).label,'6 mm');assert.equal(pair(a,b).title,'平行面距');
  assert.deepEqual(pair(a,b).span[1].toArray(),[0,0,2]);
  assert.equal(pair(b,c).title,'两面夹角');assert.equal(pair(c,b).label,'90°');
  assert.equal(pair(point(7,3,7),a).label,'11 mm');
  assert.deepEqual(pair(a,point(7,3,7)).span.map(v=>v.toArray()),[[7,3,-4],[7,3,7]]);
  assert.deepEqual(pair(a,line([0,0,0],[4,0,0])).span.map(v=>v.toArray()),[[2,0,-4],[2,0,0]]);
  assert.equal(pair(c,circle(-6,0,2,3)).label,'12 mm');
  assert.equal(pair(a,line([0,0,0],[4,0,0])).label,'4 mm');
  assert.equal(pair(a,line([0,0,0],[4,0,4])).label,'45°');
  assert.equal(pair(line([0,0,1],[0,0,5]),a).label,'90°');
});

test('Circle pair reports spatial center distance separately from axis pitch and offset, including coaxial rings',()=>{
  const left=circle(-32,32,55,5.7),right=circle(32,32,50.1,3);
  const r=pair(left,right);
  assert.equal(r.label,'圆心距 64.187 mm');
  assert.match(r.details.join('|'),/轴线距 64 mm · 轴向差 4.9 mm/);
  assert.doesNotMatch(r.details.join('|'),/圆周净距/);
  const otherEnd=pair(left,circle(-32,32,50.1,3));
  assert.equal(otherEnd.label,'圆心距 4.9 mm');
  assert.match(otherEnd.details.join('|'),/轴线距 0 mm · 轴向差 4.9 mm/);
  const samePlane=pair(left,circle(32,32,55,5.7));
  assert.match(samePlane.details.join('|'),/同面拟合圆周净距 52.6 mm/);
  const skew=entity('circle',[V(0,2,0),V(0,0,2),V(0,-2,0)],{count:32});
  assert.match(pair(left,skew).details.join('|'),/圆轴夹角 90°/);
  assert.doesNotMatch(pair(left,skew).details.join('|'),/轴线距/);
});

test('Record framing follows displaced world points, includes unsampled circular extrema and rejects invalid descriptors',()=>{
  const r=smartDimension([circle(10,10,3,2)]);
  const box=inspectionBox({...r,shift:V(4,0,10)});
  assert.ok(box.containsPoint(V(14,8,13)));assert.ok(!box.containsPoint(V(14,8,3)));
  const points=[V(),V(1,0,0),V(0,1,0)];
  for(const bad of [null,[],[{type:'constructor'}],[{type:'point'}],[{type:'arc',count:4}],[{type:'circle',count:Infinity}]]){
    assert.equal(decodeSmart(points,bad),null);
  }
  assert.equal(decodeSmart([V(),V()],[{type:'line'}]),null);
  assert.equal(decodeSmart([V(),V(1,0,0),V(),V(1,1,0)],[{type:'plane',count:2,area:300}]),null);
  assert.equal(decodeSmart([V(),V(2,0,0),V(),V(1,1,0)],[{type:'plane',count:2,area:1}]),null);
  assert.equal(circumcircle(V(),V(),V()),null);
});

test('Projected edge neighbourhoods retain exact picks when the cursor, viewport, perspective and mesh transform change',async()=>{
  const mesh=new T.Mesh(new T.PlaneGeometry(40,24,1300,3));
  const camera=new T.PerspectiveCamera(48,1,.1,1000);
  const rect={left:40,top:24,width:900,height:900};
  const canvas={getBoundingClientRect:()=>rect};
  const snap=createSnap({camera,canvas,getParts:()=>[{mesh}],pickAt:()=>null});
  for(const move of [0,1]){
    camera.position.set(move*12,5,75);camera.lookAt(0,0,0);camera.updateMatrixWorld();
    rect.width=900-move*200;camera.aspect=rect.width/rect.height;camera.updateProjectionMatrix();
    mesh.rotation.y=.23+move*.18;mesh.position.x=move*4;mesh.updateMatrixWorld();
    for(const x of [-17,-16.5,-11,-9,-2,1,9,14,16.1,17]){
      const expected=V(x,12,0).applyMatrix4(mesh.matrixWorld),p=expected.clone().project(camera);
      const event={clientX:rect.left+(p.x+1)*rect.width/2,clientY:rect.top+(1-p.y)*rect.height/2};
      let picked;
      for(let i=0;i<40;i++){
        picked=snap.pick(null,event,null,'edge',null,false,true);
        if(!snap.pending())break;
        await new Promise(resolve=>setTimeout(resolve,6));
      }
      assert.equal(picked?.kind,'edge');
      near(picked.point.distanceTo(expected),0);
      const mid=snap.pick(null,event,null,'middle');
      assert.equal(mid.kind,'middle');
      near(mid.point.distanceTo(V(0,12,0).applyMatrix4(mesh.matrixWorld)),0);
    }
  }
  snap.reset();
});
