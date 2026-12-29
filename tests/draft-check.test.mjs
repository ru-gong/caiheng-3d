// Run offline with node --test tests/draft-check.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import * as T from '../vendor/three/build/three.module.js';
import {createStepScene} from '../model-import.js';
import {createDraftCheck,prepareDraft,classifyDraft,DRAFT_LIMIT} from '../draft-check.js';

const V=(...a)=>new T.Vector3(...a),axis=V(0,0,1);
const part=(geometry=new T.BoxGeometry(10,8,6),matrix=new T.Matrix4())=>({mesh:new T.Mesh(geometry),matrix});
const near=(a,b,tol=1e-6)=>assert.ok(Math.abs(a-b)<=tol,a+' ≠ '+b+' ± '+tol);
function surface(angles) {
  const p=[];
  for(const angle of angles) {
    const t=angle*Math.PI/180;
    p.push(0,0,0,0,1,0,-Math.sin(t),0,Math.cos(t));
  }
  return new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(Float64Array.from(p),3));
}
test('Box and assembly areas are summed per instance, use original placement and support indexing',()=>{
  const a=part(),b=part(a.mesh.geometry.toNonIndexed(),new T.Matrix4().makeTranslation(7,2,1));
  a.mesh.position.set(200,0,0);a.mesh.rotation.x=1.234;a.mesh.updateMatrixWorld();
  const data=prepareDraft(T,[a,b]);
  assert.equal(data.totalArea,752);assert.equal(data.count,24);
  const original=data.vertices.slice();
  const z=classifyDraft(data,V(0,0,4),1);
  assert.deepEqual(z.values,[432,0,160,160]);
  assert.equal(z.review,432);
  assert.deepEqual(classifyDraft(data,V(1,0,0)).values,[560,0,96,96]);
  assert.deepEqual(classifyDraft(data,V(0,1,0)).values,[512,0,120,120]);
  assert.deepEqual(original,data.vertices);
  assert.ok(data.anchor.length()<10);
});
test('Signed angular boundaries, opposite sides and non-parallel pull direction',()=>{
  const d=prepareDraft(T,[part(surface([0,.05,-.05,.06,-.5,1,-1,20,-70]))]);
  const stats=classifyDraft(d,axis,1);
  assert.deepEqual(stats.counts,[3,2,2,2]);
  near(stats.review,2.5);
  const sample=i=>d.colors.slice(9*i,9*i+3).join(',');
  assert.equal(new Set([0,3,5,6].map(sample)).size,4);
  for(let i=0;i<d.count;i++) {
    assert.deepEqual(d.colors.slice(9*i,9*i+3),d.colors.slice(9*i+3,9*i+6));
    assert.deepEqual(d.colors.slice(9*i,9*i+3),d.colors.slice(9*i+6,9*i+9));
  }
  assert.deepEqual(classifyDraft(d,axis,2).counts,[3,4,1,1]);
  assert.deepEqual(classifyDraft(d,axis,.5).counts,[3,1,2,3]);
  assert.deepEqual(classifyDraft(d,V(0,0,-1),.5).counts,[3,1,3,2]);
  assert.deepEqual(classifyDraft(d,V(1,0,0),1).counts,[0,0,9,0]);
  const cube=prepareDraft(T,[part(new T.BoxGeometry(1,1,1))]);
  assert.deepEqual(classifyDraft(cube,V(1,1,1),2).values,[0,0,3,3]);
});
test('Mirrored parts, nonuniform scale, rigid rotation and distant world coordinates',()=>{
  const g=new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));
  const matrix=new T.Matrix4().makeScale(-2,3,5).setPosition(1e10,-2e10,4e10);
  const data=prepareDraft(T,[part(g,matrix)]);
  assert.deepEqual(classifyDraft(data,axis).values,[0,0,3,0]);
  assert.deepEqual([...data.vertices],[0,0,0,-2,0,0,0,3,0]);
  matrix.premultiply(new T.Matrix4().makeRotationX(Math.PI/2));
  const turned=prepareDraft(T,[part(g,matrix)]);
  near(classifyDraft(turned,V(0,-1,0)).values[2],3);
  near(classifyDraft(turned,axis).values[0],3);
  assert.equal(g.getAttribute('normal'),undefined);assert.equal(g.boundingBox,null);
});
test('Degenerate triangles, invalid inputs and oversized selection fail safely',()=>{
  const g=surface([0,1,2]);g.getAttribute('position').array.fill(0,0,9);
  const data=prepareDraft(T,[part(g)]);
  assert.equal(data.skipped,1);assert.equal(data.count,2);assert.equal(data.vertices.length,18);near(data.totalArea,1);
  for(const t of [0,.099,90,Infinity,NaN,'1'])assert.throws(()=>classifyDraft(data,axis,t));
  for(const d of [null,V(),V(NaN,1,2),V(2,Infinity,0)])assert.throws(()=>classifyDraft(data,d));
  assert.throws(()=>prepareDraft(T,[]),/先在零件树/);
  const huge=surface([0]);huge.getAttribute('position').count=(DRAFT_LIMIT+1)*3;
  assert.throws(()=>prepareDraft(T,[part(huge)]),/60 万/);
  const invalid=surface([0]);invalid.getAttribute('position').array[6]=NaN;
  assert.throws(()=>prepareDraft(T,[part(invalid)]),/坐标/);
  const singular=part(surface([1]),new T.Matrix4().makeScale(0,1,1));
  assert.throws(()=>prepareDraft(T,[singular]),/退化/);
  const zero=surface([1]);zero.getAttribute('position').array.fill(0);
  assert.throws(()=>prepareDraft(T,[part(zero)]),/有效面积/);
});

// A tiny adapter for event wiring. No browser or network dependencies.
function panel() {
  const fields=new Map();
  const input=k=>({dataset:k,style:{},setAttribute(k,v){this[k]=v;}});
  const groups={
    '[data-dc-axis]':['x','y','z','view'].map(dcAxis=>input({dcAxis})),
    '[data-dc-angle]':['.5','1','2','3'].map(dcAngle=>input({dcAngle}))
  };
  return {
    classList:{add(){},remove(){}},fields,groups,
    replaceChildren(){fields.clear();this.innerHTML='';},
    querySelectorAll:k=>groups[k],
    querySelector(k){
      const key=k.match(/data-dc="([^"]+)"/)[1];
      assert.ok(this.innerHTML.includes('data-dc="'+key+'"'));
      if(!fields.has(key))fields.set(key,input({dc:key}));
      return fields.get(key);
    }
  };
}
test('Controller keeps a separate non-pickable mesh, locks view direction, exports text and releases resources',()=>{
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(40,1,.1,500),el=panel(),notes=[];
  camera.position.set(30,0,0);camera.lookAt(0,0,0);
  const p=part(),g=p.mesh.geometry,m=p.mesh.material;
  const xyz=g.attributes.position.array.slice(),idx=g.index.array.slice();
  let selected=[p],frames=0;
  const a=createDraftCheck({THREE:T,scene,camera,el,getSelected:()=>selected,render:()=>frames++,notify:x=>notes.push(x)});
  scene.add(p.mesh);
  assert.equal(a.active(),false);assert.deepEqual(a.report(),{rows:[]});
  assert.equal(a.open(V(0,0,3)),true);assert.ok(a.active());
  const layer=scene.children.find(o=>o.userData.draftCheck);
  assert.ok(layer&&layer.geometry!==g&&layer.material!==m);
  assert.equal(layer.geometry.attributes.color.normalized,true);
  assert.equal(new T.Raycaster(V(10,0,0),V(-1,0,0)).intersectObject(layer).length,0);
  assert.match(a.report().rows[3][1],/^216 mm²/);
  const view=el.groups['[data-dc-axis]'][3];view.onclick();
  assert.match(a.report().rows[3][1],/^280 mm²/);
  camera.position.set(0,0,50);camera.lookAt(0,0,0);a.refresh();
  assert.match(a.report().rows[3][1],/^280 mm²/);
  view.onclick();el.fields.get('flip').onclick();assert.match(a.report().rows[1][1],/^0 \/ 0 \/ -1 /);
  const threshold=el.fields.get('threshold');
  threshold.valueAsNumber=1.7;threshold.onchange();assert.match(a.report().rows[2][1],/^1.7°/);
  threshold.valueAsNumber=NaN;threshold.onchange();assert.equal(threshold.value,'1.7');
  assert.equal(notes.length,1);
  assert.ok(a.report().rows.every(row=>row.length===2&&row.every(v=>typeof v==='string')));
  let disposed=0;
  for(const obj of [layer.geometry,layer.material])obj.addEventListener('dispose',()=>disposed++);
  a.close();a.close();assert.equal(disposed,2);assert.equal(a.active(),false);
  assert.equal(scene.children.length,1);assert.equal(el.innerHTML,'');
  assert.equal(p.mesh.geometry,g);assert.equal(p.mesh.material,m);
  assert.deepEqual(xyz,g.attributes.position.array);assert.deepEqual(idx,g.index.array);
  assert.deepEqual(a.report(),{rows:[]});
  assert.equal(a.open(V()),false);selected=[];assert.equal(a.open('z'),false);assert.equal(scene.children.length,1);
  assert.ok(frames>1);
});
test('Bundled STEP housing has unchanged source triangles and consistent surface area at all directions',async()=>{
  const require=createRequire(import.meta.url),occt=await require('../vendor/occt/occt-import-js.js')();
  const input=readFileSync(new URL('../assets/drive.step',import.meta.url));
  const step=occt.ReadStepFile(input,{linearUnit:'millimeter',linearDeflectionType:'bounding_box_ratio',linearDeflection:.001,angularDeflection:.5});
  const root=createStepScene({root:step.root,meshes:step.meshes.map(m=>({name:m.name,positions:Float32Array.from(m.attributes.position.array),indices:Uint32Array.from(m.index.array)}))});
  root.updateMatrixWorld(true);
  let mesh;root.traverse(o=>{if(o.isMesh&&o.name.startsWith('H01'))mesh=o;});
  assert.ok(mesh);
  const index=mesh.geometry.index.array,pos=mesh.geometry.attributes.position;
  const before=index.slice(),p=prepareDraft(T,[{mesh,matrix:mesh.matrixWorld}]);
  let area=0;
  for(let i=0;i<index.length;i+=3) {
    const [a,b,c]=[0,1,2].map(k=>V().fromBufferAttribute(pos,index[i+k]).applyMatrix4(mesh.matrixWorld));
    area+=new T.Triangle(a,b,c).getArea();
  }
  near(area,p.totalArea,.0001);
  for(const n of [V(1,0,0),V(0,1,0),axis,V(1,2,-1)]) {
    const stats=classifyDraft(p,n,1);
    near(stats.values.reduce((a,b)=>a+b),area,.0001);
    assert.ok(stats.values[2]>0&&stats.values[3]>0);
    assert.equal(stats.counts.reduce((a,b)=>a+b),index.length/3-p.skipped);
  }
  assert.deepEqual(index,before);
});
