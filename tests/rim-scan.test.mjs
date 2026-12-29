// node --test tests/rim-scan.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import * as T from '../vendor/three/build/three.module.js';
import {scanRims} from '../rim-scan.js';
import {circumcircle} from '../inspect-geometry.js';
import {createStepScene} from '../model-import.js';

const V=(...xyz)=>new T.Vector3(...xyz);
const part=(geometry,matrix=new T.Matrix4())=>({mesh:new T.Mesh(geometry),matrix});
const near=(a,b,tol=1e-5)=>assert.ok(Math.abs(a-b)<tol,a+' ≠ '+b);
const distribution=rings=>{
  const out={};
  for(const {diameter} of rings) {
    const d=Number(diameter.toFixed(2));out[d]=(out[d]||0)+1;
  }
  return out;
};
const verifyRing=r=>{
  assert.equal(r.points.length,3);assert.ok(r.count>=16);
  const circle=circumcircle(...r.points.map(p=>V(...p)));
  near(circle.radius*2,r.diameter);
  near(circle.center.distanceTo(V(...r.center)),0);
  near(Math.abs(circle.normal.dot(V(...r.normal))),1);
  assert.ok(r.error<r.diameter*.001);
};

test('Both rims, seam welding, arbitrary original world transform and direct diameter annotations',async()=>{
  for(const indexed of [true,false]) {
    const cylinder=new T.CylinderGeometry(6,6,20,64);
    const g=indexed?cylinder:cylinder.toNonIndexed();
    const m=new T.Matrix4().compose(V(30,-20,100),new T.Quaternion().setFromEuler(new T.Euler(.7,.2,.8)),V(-2,1.5,2));
    const p=part(g,m);p.mesh.position.x=700;p.mesh.updateMatrixWorld();
    const pos=g.getAttribute('position').array.slice();
    const {rings}=await scanRims(p);
    assert.equal(rings.length,2);
    for(const r of rings) {
      verifyRing(r);near(r.diameter,24);
      const c=V(...r.center).applyMatrix4(m.clone().invert());
      near(Math.abs(c.y),10);near(c.x,0);near(c.z,0);
    }
    near(V(...rings[0].center).distanceTo(V(...rings[1].center)),30);
    assert.deepEqual(pos,g.getAttribute('position').array);
  }
});

test('Reject boxes, straight subdivisions, open arcs, flat disks, ellipses and obvious polygons',async()=>{
  for(const g of [
    new T.BoxGeometry(8,9,10),new T.BoxGeometry(10,10,10,32,32,32),
    new T.CircleGeometry(5,64),new T.CylinderGeometry(5,5,10,64,1,false,0,Math.PI*1.8),
    new T.CylinderGeometry(5,5,10,64,1,true),new T.CylinderGeometry(5,5,10,4),
    new T.CylinderGeometry(5,5,10,8),new T.CylinderGeometry(5,5,10,12),
    new T.CylinderGeometry(5,5,10,64).scale(1,1,1.2)
  ]) {
    assert.equal((await scanRims(part(g))).rings.length,0);
  }
});

test('Damaged rim does not affect a complete opposite rim',async()=>{
  const g=new T.CylinderGeometry(6,6,12,64).toNonIndexed();
  const a=g.getAttribute('position');
  let changed=false;
  for(let i=0;i<a.count&&!changed;i++)if(a.getY(i)>5&&a.getX(i)>4) {
    a.setY(i,7);changed=true;
  }
  assert.ok(changed);
  const {rings}=await scanRims(part(g));
  assert.equal(rings.length,1);near(rings[0].center[1],-6);
});

test('Cancellation discards partial results and invalid/oversized meshes fail explicitly',async()=>{
  const p=part(new T.CylinderGeometry(5,5,10,64));
  let calls=0;
  assert.deepEqual(await scanRims(p,{cancelled:()=>++calls>3}),{rings:[],cancelled:true});
  await assert.rejects(scanRims({}),/原位三角网格/);
  const g=new T.BoxGeometry();
  g.index.array[2]=16000;
  await assert.rejects(scanRims(part(g)),/索引/);
  const h=new T.BoxGeometry();h.index.count=1200003;
  await assert.rejects(scanRims(part(h)),/40 万/);
  const b=new T.BoxGeometry();b.attributes.position.array[0]=NaN;
  await assert.rejects(scanRims(part(b)),/无效顶点/);
});

test('Teaching STEP housing and front flange distributions at normal and high precision',async()=>{
  const require=createRequire(import.meta.url);
  const occt=await require('../vendor/occt/occt-import-js.js')();
  const input=readFileSync(new URL('../assets/drive.step',import.meta.url));
  for(const detail of [false,true]){
    const step=occt.ReadStepFile(input,{linearUnit:'millimeter',linearDeflectionType:'bounding_box_ratio',
      linearDeflection:detail ? .00025 : .001,angularDeflection:detail ? .16 : .32});
    const root=createStepScene({root:step.root,meshes:step.meshes.map(m=>({
      name:m.name,positions:Float32Array.from(m.attributes.position.array),indices:Uint32Array.from(m.index.array)
    }))});
    root.updateMatrixWorld(true);
    const meshes=[];root.traverse(o=>{if(o.isMesh)meshes.push(o);});
    for(const [k,expected] of Object.entries({
      H01:{5.3:8,68:2},
      H02:{3.6:16,6:8,11.4:8,49:2,61:2,66:2},
      B01:{33:2,49:2}
    })) {
      const mesh=meshes.find(o=>o.name.startsWith(k));
      const out=await scanRims({mesh,matrix:mesh.matrixWorld});
      assert.deepEqual(distribution(out.rings),expected);
      for(const r of out.rings)verifyRing(r);
    }
  }
});
