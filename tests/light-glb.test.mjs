import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {native,nativePath} from './native-helpers.mjs';
import * as T from '../vendor/three/build/three.module.js';
import {lightScope,lightName,buildLightGlb,lightColor} from '../light-glb-core.js';
import {lightRanges} from '../light-glb.js';
import {validateGlb,createStepScene} from '../model-import.js';
import {decodeNative} from '../step-native.js';

// Reproduce the application's bundled import map. No external loader, package
// or network fetch is required in order to round-trip a generated file.
const hook=registerHooks({resolve(spec,ctx,next) {
  if(spec==='three')return {url:new URL('../vendor/three/build/three.module.js',import.meta.url).href,shortCircuit:true};
  if(spec.startsWith('three/addons/'))return {url:new URL('../vendor/three/examples/jsm/'+spec.slice(13),import.meta.url).href,shortCircuit:true};
  return next(spec,ctx);
}});
const {loadSource}=await import('../model.js');
hook.deregister();
async function reopen(result){
  const file=new File([result.blob],'test.glb',{type:'model/gltf-binary'});
  return loadSource({format:'GLB',name:file.name,file,scale:1000,cache:false},new AbortController().signal,()=>{});
}
const near=(a,b,eps=3e-6)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=eps,`${a} vs ${b} ± ${eps}`);
const vec=a=>new T.Vector3(...a);
function part(g,id,t=[0,0,0],rot=[0,0,0],s=[1,1,1]) {
  const mesh=new T.Mesh(g);mesh.name='SCENE_SECRET';mesh.material.color.setHex(0xefaa45);
  mesh.matrixWorld.makeTranslation(10000,22000,35000);
  const matrix=new T.Matrix4().makeRotationFromEuler(new T.Euler(...rot)).scale(vec(s)).setPosition(...t);
  return {id,name:'Alias '+id,raw:'Internal '+id,mesh,matrix,box:new T.Box3(vec([-1e6,-1e6,-1e6]),vec([1e5,1e5,1e5])),
    path:['PRJ_SECRET','Quote_Top'],alias:'MY_ALIAS',price:1234567.89,cad:{volume:987654.32,kind:'solid'},
    color:new T.Color(0xaa2233),displayColor:new T.Color(0x336699)};
}
function vertices(p) {
  const g=p.mesh.geometry,pos=g.attributes.position,index=g.index;
  const start=g.drawRange.start,length=Math.min(g.drawRange.count,(index?.count??pos.count)-start);
  return Array.from({length},(_,k)=>{
    const i=index?index.getX(start+k):start+k;
    return new T.Vector3().fromBufferAttribute(pos,i).applyMatrix4(p.matrix);
  });
}
function compare(src,dst,tol=4e-6) {
  const box=new T.Box3();
  for(const p of src)for(const v of vertices(p))box.expandByPoint(v);
  const middle=box.getCenter(new T.Vector3());
  assert.equal(dst.length,src.length);
  const out=new T.Box3();
  for(let i=0;i<src.length;i++){
    const a=vertices(src[i]),b=vertices(dst[i]);
    assert.equal(a.length,b.length);
    for(let j=0;j<a.length;j++){
      near(a[j].sub(middle).distanceTo(b[j]),0,tol);out.expandByPoint(b[j]);
    }
    assert.equal(Math.sign(src[i].matrix.determinant()),Math.sign(dst[i].matrix.determinant()));
  }
  near(out.getCenter(new T.Vector3()).length(),0,tol);
}

// Independently verify GLB framing, float bounds, alignment, no unreferenced
// data, index width, normal vectors and a strict metadata allowlist.
async function inspect(result){
  const buffer=await result.blob.arrayBuffer();
  const b=Buffer.from(buffer);
  validateGlb(buffer);
  assert.equal(result.blob.type,'model/gltf-binary');
  assert.equal(b.readUInt32LE(0),0x46546c67);assert.equal(b.readUInt32LE(4),2);
  assert.equal(b.readUInt32LE(8),b.length);
  const j=b.readUInt32LE(12);
  assert.equal(j%4,0);assert.equal(b.readUInt32LE(16),0x4e4f534a);
  const text=b.subarray(20,20+j).toString('utf8'),doc=JSON.parse(text);
  const binary=20+j+8,data=b.subarray(binary);
  assert.equal(b.readUInt32LE(binary-8),data.length);assert.equal(b.readUInt32LE(binary-4),0x004e4942);
  assert.deepEqual(doc.buffers,[{byteLength:data.length}]);
  assert.equal(data.length%4,0);assert.deepEqual(doc.asset,{version:'2.0'});
  assert.deepEqual(Object.keys(doc).sort(),['accessors','asset','bufferViews','buffers','materials','meshes','nodes','scene','scenes']);
  assert.doesNotMatch(text,/SCENE_SECRET|PRJ_SECRET|Quote_Top|MY_ALIAS|1234567\.89|987654\.32|userData|extras|uri|textures/);
  assert.equal(doc.scene,0);assert.deepEqual(doc.scenes,[{nodes:doc.nodes.map((_,i)=>i)}]);
  assert.equal(doc.nodes.length,result.stats.parts);
  for(const n of doc.nodes){
    assert.ok(Object.keys(n).every(k=>['name','mesh','matrix','translation'].includes(k)));
    assert.ok(doc.meshes[n.mesh]);
    if(n.matrix){
      const m=new T.Matrix4().fromArray(n.matrix),t=new T.Vector3(),r=new T.Quaternion(),s=new T.Vector3();
      m.decompose(t,r,s);
      const rebuilt=new T.Matrix4().compose(t,r,s);
      for(let k=0;k<16;k++)near(rebuilt.elements[k],m.elements[k],1e-10);
    }
  }
  let end=0;
  const arrays=doc.accessors.map((a,id)=>{
    const view=doc.bufferViews[a.bufferView];
    assert.equal(a.bufferView,id);assert.equal(view.buffer,0);
    assert.equal(view.byteOffset%4,0);assert.ok(view.byteOffset>=end);
    assert.ok(view.byteOffset-end<4);
    for(let k=end;k<view.byteOffset;k++)assert.equal(data[k],0);
    const offset=binary+view.byteOffset;
    const Type={5123:Uint16Array,5125:Uint32Array,5126:Float32Array}[a.componentType];
    assert.ok(Type);assert.equal(view.target,Type===Float32Array?34962:34963);
    assert.equal(a.type,Type===Float32Array?'VEC3':'SCALAR');
    const n=a.count*(a.type==='VEC3'?3:1);
    assert.equal(view.byteLength,n*Type.BYTES_PER_ELEMENT);
    end=view.byteOffset+view.byteLength;
    const arr=new Type(buffer,offset,n);
    if(a.min){
      const lo=[Infinity,Infinity,Infinity],hi=lo.map(x=>-x);
      for(let k=0;k<arr.length;k++){
        assert.ok(Number.isFinite(arr[k]));lo[k%3]=Math.min(lo[k%3],arr[k]);hi[k%3]=Math.max(hi[k%3],arr[k]);
      }
      assert.deepEqual(a.min,lo);assert.deepEqual(a.max,hi);
    }else if(a.type==='VEC3'){
      for(let k=0;k<n;k+=3)near(Math.hypot(arr[k],arr[k+1],arr[k+2]),1,1e-6);
    }
    return arr;
  });
  assert.equal(doc.bufferViews.length,arrays.length);assert.ok(data.length-end<4);
  for(let j=end;j<data.length;j++)assert.equal(data[j],0);
  for(const m of doc.meshes) {
    assert.equal(m.primitives.length,1);
    const p=m.primitives[0];
    assert.ok(doc.materials[p.material]);assert.equal(p.mode,4);
    assert.ok(Object.keys(p.attributes).every(x=>x==='POSITION'||x==='NORMAL'));
    const xyz=arrays[p.attributes.POSITION];
    if(p.attributes.NORMAL!=null)assert.equal(arrays[p.attributes.NORMAL].length,xyz.length);
    if(p.indices!=null){
      const idx=arrays[p.indices];
      assert.equal(idx.length%3,0);
      for(const id of idx){
        assert.ok(id<xyz.length/3);
        assert.notEqual(id,idx instanceof Uint16Array?65535:0xffffffff);
      }
      assert.equal(new Set(idx).size,xyz.length/3);
    }else assert.equal(xyz.length%9,0);
  }
  for(const m of doc.materials){
    assert.deepEqual(Object.keys(m),['doubleSided','pbrMetallicRoughness']);
    assert.ok(m.pbrMetallicRoughness.baseColorFactor.every(n=>Number.isFinite(n)&&n>=0&&n<=1));
  }
  return {arrays,doc,b,text};
}

test('Default file is anonymous, centered in metres and shared across distinct poses, cloned geometries and colors',async()=>{
  const g=new T.BoxGeometry(80,100,20);
  const parts=[part(g,0,[50.0001,70,10]),part(g,1,[150,70,10],[.42,.17,.31]),
    part(g,2,[250,70,10],[0,0,0],[-1,1,1]),part(g.clone(),3,[350,70,10])];
  parts[2].color=new T.Color(0xabe463);
  const matrix=parts.map(x=>x.matrix.clone());
  const result=await buildLightGlb(parts),{doc,text}=await inspect(result);
  assert.equal(result.stats.unique,1);assert.equal(result.stats.topologies,1);
  assert.equal(result.stats.mirrored,1);assert.equal(result.stats.triangles,48);
  assert.equal(doc.meshes.length,2);assert.equal(doc.nodes[0].mesh,doc.nodes[1].mesh);
  assert.equal(doc.nodes[0].mesh,doc.nodes[3].mesh);assert.equal(doc.materials.length,2);
  assert.equal(doc.nodes[2].name,'Part_0003');assert.doesNotMatch(text,/Alias|Internal/);
  near(doc.nodes[0].translation[0],-.14999995,1e-10);
  near(doc.accessors[doc.meshes[0].primitives[0].attributes.POSITION].max[0],.04,1e-8);
  const model=await reopen(result);
  assert.equal(model.triangles,48);assert.equal(new Set(model.parts.map(p=>p.mesh.geometry)).size,1);
  compare(parts,model.parts);near(model.center.length(),0);
  for(let i=0;i<parts.length;i++){
    assert.deepEqual(parts[i].matrix,matrix[i]);
    assert.equal(model.parts[i].color.getHex(),parts[i].color.getHex());
    assert.equal(model.parts[i].cad,null);
  }
  const second=await reopen(await buildLightGlb(model.parts));
  compare(parts,second.parts,1e-5);
  near(second.parts[0].matrix.getMaxScaleOnAxis(),1000);
});

test('Active indices only, private shared-buffer canaries, ignored stale box, sparse vertices and draw ranges',async()=>{
  const buffer=new ArrayBuffer(4*3*200020);
  const pos=new Float32Array(buffer,12,3*200000);pos.fill(NaN);
  const ids=[199999,4,85000];
  ids.forEach((id,i)=>pos.set([[60000,0,0],[60002,0,0],[60000,10,0]][i],3*id));
  const marker='PRIVATE_VERTEX_PAYLOAD';
  new Uint8Array(buffer,600).set(new TextEncoder().encode(marker));
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.BufferAttribute(pos,3));
  g.setIndex(new T.BufferAttribute(new Uint32Array([9999999,...ids,2400000,1800000]),1));
  g.setDrawRange(1,3);
  g.userData.quote=marker;g.boundingBox=new T.Box3(vec([-9e8,-8e8,-7e8]),vec([9e7,6e7,5e7]));
  const p=part(g,980,[800000000,500000000,0],[0,0,.43]);
  Object.defineProperty(p,'box',{get(){throw Error('p.box read');}});
  Object.defineProperty(p,'raw',{get(){throw Error('private name read');}});
  assert.equal(lightScope([p]).partial,1);
  const before=Buffer.from(buffer).slice(590,650).toString('hex');
  const result=await buildLightGlb([p]),{doc,b,text}=await inspect(result);
  assert.equal(result.stats.triangles,1);assert.equal(result.stats.vertices,3);
  assert.equal(b.includes(Buffer.from(marker)),false);assert.doesNotMatch(text,/800000000|500000000|60000/);
  assert.equal(doc.accessors.length,2);assert.equal(result.stats.withoutNormals,1);
  const model=await reopen(result);compare([p],model.parts);near(model.center.length(),0);
  assert.equal(Buffer.from(buffer).slice(590,650).toString('hex'),before);
  assert.equal(buffer.byteLength,4*3*200020);
});

test('Explicit source names use raw leaf only, no alias fallback, name-like controls, quote data or transient highlight',async()=>{
  const g=new T.BoxGeometry(8,9,10);
  const names=['C:\\ProjectSecret\\供应架.prt','/private/module/盖板','',null,'报价 123.45 元',
    'quote: 20','A\u202eB','<img src=bad>','../../receiver.stp','124 USD 100'];
  const parts=names.map((name,i)=>({...part(g,i,[i*12,0,0]),raw:name}));
  const result=await buildLightGlb(parts,{includeNames:true,colorMode:'display'}),{doc,text}=await inspect(result);
  assert.equal(result.stats.named,3);
  assert.deepEqual(doc.nodes.map(n=>n.name),['供应架.prt','盖板','Part_0003','Part_0004','Part_0005',
    'Part_0006','Part_0007','Part_0008','receiver.stp','Part_0010']);
  assert.doesNotMatch(text,/ProjectSecret|private|Alias|报价|quote:|img src|USD/);
  assert.equal(lightName(parts[0],0),'Part_0001');
  const model=await reopen(result);compare(parts,model.parts);
  assert.equal(model.parts[0].raw,'供应架.prt');assert.equal(model.parts[0].color.getHex(),0x336699);
  assert.deepEqual(lightColor({color:[-.1,.3,1.2]}),[0,.3,1]);
});

test('Interleaved non-indexed draw range, mirrored anisotropic shear and inverse-transposed normals',async()=>{
  const source=new Float32Array([99,1e6,1e6,1e6, 99,1,2,3, 99,1,12,3, 99,11,2,5, 99,NaN,NaN,NaN]);
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.InterleavedBufferAttribute(new T.InterleavedBuffer(source,4),3,1));
  g.setDrawRange(1,3);
  const a=part(g,0),b=part(new T.BoxGeometry(20,12,6),1,[15,25,10],[.13,.61,-.52],[-2,1.4,.6]);
  b.matrix.elements[1]+=.27;
  const r=await buildLightGlb([a,b]),{doc}=await inspect(r),model=await reopen(r);
  assert.equal(doc.meshes[0].primitives[0].indices,undefined);assert.equal(r.stats.sheared,1);
  assert.equal(r.stats.mirrored,1);assert.equal(r.stats.triangles,13);
  compare([a,b],model.parts);
  const original=b.mesh.geometry,loaded=model.parts[1].mesh.geometry;
  const n1=new T.Matrix3().getNormalMatrix(b.matrix),n2=new T.Matrix3().getNormalMatrix(model.parts[1].matrix);
  for(let i=0;i<original.index.count;i++){
    const x=new T.Vector3().fromBufferAttribute(original.attributes.normal,original.index.getX(i)).applyNormalMatrix(n1);
    const y=new T.Vector3().fromBufferAttribute(loaded.attributes.normal,loaded.index.getX(i)).applyNormalMatrix(n2);
    near(x.distanceTo(y),0,1e-6);
  }
});

test('16-bit indices reserve 65535, 32-bit automatically used for over 65535 referenced vertices',async()=>{
  for(const n of [65535,65536]){
    const points=new Float32Array(3*n),ids=new Uint32Array(3*Math.ceil(n/3));
    for(let i=0;i<n;i++){points[3*i]=i%256;points[3*i+1]=i>>8;points[3*i+2]=i%3;ids[i]=i;}
    const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(points,3));g.setIndex(new T.BufferAttribute(ids,1));
    const out=await buildLightGlb([part(g,0)]),{doc}=await inspect(out);
    assert.equal(doc.accessors[doc.meshes[0].primitives[0].indices].componentType,n===65535?5123:5125);
  }
});

test('Selections are intersected with actual display list, hidden-only scope and full scope require distinct opt-ins',()=>{
  const parts=[0,1,2,3,4].map(i=>part(new T.BoxGeometry(),i));parts[1].mesh.visible=false;
  const r=lightRanges({parts},[parts[1],parts[0],parts[2],parts[0]],[parts[0],parts[1],parts[3]]);
  assert.deepEqual(r.resolve(),[parts[0]]);
  assert.deepEqual(r.resolve({includeHidden:true}),[parts[1],parts[0],parts[2]]);
  assert.deepEqual(r.resolve({allVisible:true,includeHidden:true}),[parts[0],parts[3]]);
  assert.equal(r.hiddenCount,2);
  assert.equal(lightRanges({parts},[],parts).resolve().length,0);
  assert.throws(()=>lightRanges({parts},[{}],parts),/变化/);
});

test('Cancellation, malformed inputs, memory budget, repeated object and float collapse all fail safely',async()=>{
  const p=part(new T.BoxGeometry(),0);
  const ctrl=new AbortController();ctrl.abort();
  await assert.rejects(buildLightGlb([p],{signal:ctrl.signal}),{name:'AbortError'});
  const next=new AbortController();
  await assert.rejects(buildLightGlb([p],{signal:next.signal,progress:s=>{if(s.phase.includes('整理'))next.abort();}}),
    {name:'AbortError'});
  await assert.rejects(buildLightGlb([],{}),/选择/);
  await assert.rejects(buildLightGlb([p,p]),/重复/);
  await assert.rejects(buildLightGlb([p],{maxBytes:160}),/文件大小/);
  await assert.rejects(buildLightGlb([p],{maxBytes:700}),/内存/);
  await assert.rejects(buildLightGlb(new Array(90000)),/太多/);
  const bad=part(new T.BoxGeometry(),1);
  bad.mesh.geometry.index.array[0]=60000;
  await assert.rejects(buildLightGlb([bad]),/无效/);
  p.matrix.makeScale(0,1,1);await assert.rejects(buildLightGlb([p]),/无效/);
  const thin=new T.BufferGeometry();
  thin.setAttribute('position',new T.BufferAttribute(new Float64Array([0,0,0, 1e-9,0,0, 10000,10,0]),3));
  await assert.rejects(buildLightGlb([part(thin,3)]),/分辨率/);
});

test('Teaching assembly through native STEP, GLB and the application importer',
  {skip:!native,timeout:60000},async t=>{
    const input=fs.readFileSync(new URL('../assets/drive.step',import.meta.url));
    const bytes=execFileSync(nativePath('chstep'),['--light'],{input,maxBuffer:48*1048576,timeout:48000});
    const data=await decodeNative(new Blob([bytes]).stream());await data.settled;
    const root=createStepScene(data);root.updateMatrixWorld(true);
    const parts=[];
    root.traverse(mesh=>{if(mesh.isMesh)parts.push({mesh,id:parts.length,raw:mesh.name,name:mesh.name,
      matrix:mesh.matrixWorld.clone(),color:mesh.userData.sourceColor?.length?
        new T.Color().fromArray(mesh.userData.sourceColor):mesh.material.color.clone()});});
    const out=await buildLightGlb(parts),before=performance.now();
    const model=await reopen(out),elapsed=performance.now()-before;
    assert.equal(parts.length,32);assert.equal(model.parts.length,parts.length);
    assert.equal(model.triangles,out.stats.triangles);assert.ok(out.stats.triangles>0);
    assert.ok(out.stats.unique<parts.length);
    assert.equal(new Set(model.parts.map(p=>p.mesh.geometry)).size,out.stats.unique);
    near(model.center.length(),0);
    const source=new T.Box3().setFromObject(root,true).getSize(new T.Vector3());
    for(const axis of ['x','y','z'])near(model.size[axis],source[axis],1e-4);
    t.diagnostic(`${out.stats.parts} placements · ${out.stats.unique} unique geometries · ${out.stats.bytes} B · encode ${out.stats.elapsed.toFixed(0)} ms · viewer import ${elapsed.toFixed(0)} ms`);
  });

test('Anonymous file is byte-identical after unused data, private strings and absolute origin change',async()=>{
  function item(scale) {
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.BufferAttribute(new Float32Array([
      11,2,3, scale,scale,-scale, 11,10,3, 21,10,3, scale,-scale,scale
    ]),3));
    g.setIndex([0,2,3]);
    g.setAttribute('private_cost',new T.BufferAttribute(new Float32Array([scale,1,1,1,1]),1));
    g.userData.secret='interior'+scale;
    const p=part(g,scale,[scale,scale+3,scale*2]);
    p.alias='Alias '+scale;p.raw='secret '+scale;p.movements=[0,scale];p.name='n'+scale;
    return p;
  }
  const a=await buildLightGlb([item(500)]),b=await buildLightGlb([item(900000)],{includeNames:'false'});
  assert.deepEqual(new Uint8Array(await a.blob.arrayBuffer()),new Uint8Array(await b.blob.arrayBuffer()));
  const p=item(2),q=item(3),range=lightRanges({parts:[p,q]},[p],[p,q]);
  assert.deepEqual(range.resolve({allVisible:'false'}),[p]);
});

test('Float conversion may not flatten a formerly non-degenerate triangle',async()=>{
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.BufferAttribute(new Float64Array([
    0,0,0,1,1.000000001,0,10000,10000,0
  ]),3));
  await assert.rejects(buildLightGlb([part(g,0)]),/分辨率/);
});
