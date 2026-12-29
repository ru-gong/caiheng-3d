// node --test tests/revision-align.test.mjs tests/revision-diff.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/build/three.module.js';
import {compareGeometry} from '../revision-diff.js';

const I=new T.Matrix4(),transform=new T.Matrix4().makeRotationFromEuler(new T.Euler(.937,1.31,-1.713)).setPosition(-237,387,28);
function item(g,m=I){
 return {p:g.attributes.position.array,i:g.index?.array??null,m:m.toArray()};
}
const box=(x,y,z,a,b,c,n=1)=>new T.BoxGeometry(x,y,z,n,n,n).translate(a,b,c);
const group=(n=1)=>[box(25,34,7,0,0,0,n),box(8,8,16,-7.5,-12.5,9,n),box(7,4,18,8,0,12,n),box(3,8,5,6,13,6,n)];
const baked=(list,m=transform)=>list.map(g=>item(g.applyMatrix4(m)));
function matrix(result){
 const m=new T.Matrix4().fromArray(result.alignment.matrix),r=m.clone().setPosition(0,0,0);
 assert.ok(Math.abs(m.determinant()-1)<1e-9);
 assert.ok(r.clone().multiply(r.clone().transpose()).elements.every((x,i)=>Math.abs(x-I.elements[i])<1e-9));
 return m;
}
function transformed(result,m=transform,tolerance=1e-4){
 const back=matrix(result).multiply(m);
 assert.ok(back.elements.every((x,i)=>Math.abs(x-I.elements[i])<tolerance),back.toArray().join(','));
}

test('baked arbitrary transform, retessellation, changed order and added part',()=>{
 const old=baked(group()),now=[...baked(group(2).reverse(),I),item(box(3,3,3,7,2,20))];
 const r=compareGeometry({old,now,tolerance:.03});
 transformed(r);
 assert.equal(r.alignment.confidence,'high');
 assert.ok(r.alignment.initialRms>300&&r.alignment.rms<1);
 assert.ok(r.alignment.overlap>.95&&r.alignment.overlap<1);
 assert.equal(r.stats.old.changed,0);
 assert.ok(r.now[4].max>1);
 assert.ok(r.now.slice(0,4).every(x=>x.max<.001));
});

test('one global transform respects several original installation matrices',()=>{
 const parts=[[2,8,4],[-9,1,21],[10,10,0],[1,-8,-8]];
 const old=[],now=[];
 for(const [j,v] of parts.entries()){
  const m=new T.Matrix4().makeRotationY(.25*j).setPosition(...v);
  const shape=new T.BoxGeometry(4+j,2+2*j,1);
  old.push(item(shape,transform.clone().multiply(m)));now.push(item(shape,m));
 }
 const r=compareGeometry({old,now,tolerance:.0001});
 transformed(r,transform,1e-8);assert.equal(r.stats.old.changed+r.stats.now.changed,0);
 const original=compareGeometry({old,now,mode:'world',tolerance:.0001});
 assert.deepEqual(original.alignment.matrix,I.elements);
 assert.equal(original.alignment.confidence,'low');
 assert.ok(original.stats.old.max>300);
});

test('round assembly indexed by one small tab retains its orientation',()=>{
 function body(y){return [new T.CylinderGeometry(10,10,40,60,1),box(1,4,4,10,y,1)]}
 const r=compareGeometry({old:baked(body(3)),now:baked(body(2),I),tolerance:.05});
 transformed(r,transform,.001);
 assert.ok(r.old[0].max<.001);assert.ok(r.old[1].max>.5);
});

test('a distant extra instance cannot drag the common geometry or certify scale',()=>{
 const r=compareGeometry({old:baked(group()),now:baked([...group(),box(3,3,3,600,900,1200)],I)});
 transformed(r);
 assert.equal(r.stats.old.changed,0);
 assert.ok(r.now.at(-1).max>1500);
 assert.equal(r.alignment.confidence,'low');
});

test('a symmetric cube offers several registrations, a single plane is flagged',()=>{
 for(const g of [new T.BoxGeometry(20,20,20),new T.PlaneGeometry(24,67)]){
  const r=compareGeometry({old:baked([g.clone()]),now:[item(g)]});
  matrix(r);
  assert.ok(r.alignment.ambiguous&&r.alignment.warnings.length);
  assert.notEqual(r.alignment.confidence,'high');
  assert.equal(r.stats.old.changed+r.stats.now.changed,0);
 }
});

test('mirror and scale never enter the fitted matrix',()=>{
 for(const m of [new T.Matrix4().makeScale(-1,1,1),new T.Matrix4().makeScale(2.54,2.54,2.54)]){
  const r=compareGeometry({old:baked(group()),now:baked(group(),m),tolerance:.05});
  matrix(r);assert.ok(r.stats.old.max>2&&r.stats.now.max>2);
  assert.notEqual(r.alignment.confidence,'high');
 }
});


test('changed stock and a cut-out must not slightly tilt unchanged main planes',()=>{
 const outline=new T.Shape([[-40,-50],[40,-50],[40,50],[21,50],[21,32],[-21,32],[-21,50],[-40,50]].map(q=>new T.Vector2(...q)));
 const slotted=new T.ExtrudeGeometry(outline,{depth:48,bevelEnabled:false}).translate(0,0,-24).rotateX(Math.PI/2);
 const straight=new T.BoxGeometry(72,48,95);
 for(const [a,b] of [[straight,slotted],[slotted,straight]]){
  const original={old:[item(a)],now:[item(b)],tolerance:.1};
  const r=compareGeometry(original);
  const w=compareGeometry({...original,mode:'world'});
  assert.deepEqual(r.alignment.matrix,I.toArray());assert.equal(r.alignment.angle,0);
  assert.equal(r.alignment.retained,'world');
  assert.equal(r.alignment.confidence,'low');
  assert.deepEqual(r.stats,w.stats);
  const moved=compareGeometry({...original,old:[item(a,transform)]});
  transformed(moved,transform,1e-8);
  assert.equal(moved.stats.old.changed,r.stats.old.changed);
  assert.equal(moved.stats.now.changed,r.stats.now.changed);
 }
});
test('a genuine small rotation with a good fit must not be suppressed',()=>{
 const m=new T.Matrix4().makeRotationZ(.55*Math.PI/180);
 const r=compareGeometry({old:baked(group(),m),now:baked(group(),I),tolerance:.01});
 transformed(r,m,1e-5);
 assert.ok(Math.abs(r.alignment.angle-.55)<1e-5);
 assert.equal(r.stats.old.changed+r.stats.now.changed,0);
});
