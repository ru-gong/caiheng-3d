import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/build/three.module.js';
import {compareGeometry,summarizeDiff} from '../revision-diff.js';
import {checkPair,prepareSurface,nearest,hitRecord} from '../revision-spatial.js';
const I=new T.Matrix4().toArray();
const packed=(xyz,index=null,m=I)=>({p:new Float64Array(xyz),i:index&&new Uint32Array(index),m});
const base=packed([0,0,0,10,0,0,0,10,0]);
const near=(x,y,e=1e-6)=>assert.ok(Math.abs(x-y)<=e,x+' vs '+y);

test('nearest surface includes interior and edge projections, not just vertices',()=>{
 const t=prepareSurface([base]),h=hitRecord();
 for(const [v,expected] of [[[2,2,3],9],[[5,-4,0],16],[[7,7,0],8],[[-2,-2,1],9],[[1,2,0],0]]){
  const local=v.map((n,j)=>n-t.center[j]);near(nearest(t,...local,h),expected,1e-12);
 }
});

test('BVH checks against an exhaustive independent triangle search',()=>{
 let k=125;const rand=()=>((k=Math.imul(k,1664525)+1013904223>>>0)/2**32-.5)*30;
 const xyz=Array.from({length:9*157},rand),cloud=packed(xyz),m=prepareSurface([cloud]);
 const hit=hitRecord(),a=new T.Vector3(),b=new T.Vector3(),tri=new T.Triangle();
 for(let j=0;j<100;j++){
  a.set(rand()*1.5,rand()*1.5,rand()*1.5);
  let min=Infinity;
  for(let i=0;i<xyz.length;i+=9){
   tri.a.fromArray(xyz,i);tri.b.fromArray(xyz,i+3);tri.c.fromArray(xyz,i+6);
   min=Math.min(min,tri.closestPointToPoint(a,b).distanceToSquared(a));
  }
  near(nearest(m,...a.toArray().map((x,i)=>x-m.center[i]),hit),min,1e-9);
 }
});

test('same surface with different triangulation; original buffers stay untouched',()=>{
 const a=packed([0,0,0,10,0,0,0,10,0,10,10,0],[0,1,2,1,2,3]);
 const b=packed([0,0,0,10,0,0,10,10,0,10,10,0,0,10,0,0,0,0]);
 const copy=structuredClone(a);
 const r=compareGeometry({old:[a],now:[b],mode:'world',tolerance:0});
 assert.deepEqual(copy,a);assert.equal(r.stats.old.changed+r.stats.now.changed,0);
 near(r.stats.old.area,100);near(r.stats.now.area,100);
 assert.equal(r.now[0].vertex.length,6);assert.equal(r.old[0].vertex.length,4);
 assert.equal(r.old[0].face.length,2);assert.equal(r.old[0].center.length,2);
});

test('all corners coincide, new indentation changes old face centre',()=>{
 const b=packed([0,0,0,10,0,0,0,10,0,10/3,10/3,2],[0,1,3,1,2,3,2,0,3]);
 const updates=[];
 const r=compareGeometry({old:[base],now:[b],mode:'world',tolerance:.1},value=>updates.push(value));
 assert.ok(r.old[0].vertex.every(x=>x===0));
 assert.ok(r.old[0].center[0]>1);near(r.old[0].face[0],r.old[0].center[0]);
 assert.equal(r.stats.old.changed,1);assert.equal(r.stats.now.changed,3);
 near(r.stats.now.max,2);near(r.stats.old.changedArea,50);
 assert.equal(summarizeDiff(r,2).now.changed,0);
 assert.equal(r.stats.now.changed,3);
 assert.ok(updates.every((p,j)=>j===0||p>=updates[j-1]));assert.equal(updates.at(-1),1);
});

test('multiple occurrences, float32 threshold equality and zero-area exclusion',()=>{
 const b=packed(base.p,null,new T.Matrix4().makeTranslation(0,0,.1).toArray());
 const r=compareGeometry({old:[base],now:[b],mode:'world',tolerance:.1});
 assert.equal(r.stats.old.changed,0);assert.equal(r.stats.now.changed,0);
 const s=summarizeDiff(r,.099);
 near(s.old.changedArea,50);near(s.now.changedArea,50);
 const edge=packed(base.p,[0,1,2,0,0,2]);
 const q=compareGeometry({old:[edge,base],now:[base],mode:'world'});
 assert.equal(q.stats.old.total,2);assert.equal(q.stats.old.omitted,1);
 assert.ok(q.alignment.warnings.length>0);
});

test('input limits and bad indices fail before reporting a fit',()=>{
 for(const broken of [packed([0,0,0]),packed([0,0,0,1,0,0,2,0,0]),packed(base.p,[0,1,3]),
  packed([0,NaN,0,1,0,0,0,1,0]),packed(base.p,null,I.slice(0,12))])
  assert.throws(()=>compareGeometry({old:[base],now:[broken]}));
 assert.throws(()=>compareGeometry({old:[],now:[base]}));
 assert.throws(()=>compareGeometry({old:[base],now:[base],mode:'mirror'}));
 assert.throws(()=>compareGeometry({old:[base],now:[base],tolerance:-1}));
 assert.throws(()=>checkPair(new Array(3000).fill(base),[base]),/3000/);
 assert.throws(()=>checkPair([{...base,p:{length:9000000}}],[base]),/100 万/);
});

