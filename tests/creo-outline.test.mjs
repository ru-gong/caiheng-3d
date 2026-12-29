// Synthetic PSB metadata and independently generated visible curve samples.
import test from 'node:test';
import assert from 'node:assert/strict';
import {BODY_LIMIT,readBodyOutline,curveExtrema,compareBodyOutline,outlineVolume} from '../creo-outline.js';
const B=(...parts)=>Buffer.concat(parts.map(s=>typeof s==='number'?Buffer.from([s]):typeof s==='string'?Buffer.from(s,'latin1'):s));
const D=v=>{const b=Buffer.alloc(8);b.writeDoubleBE(v);return B(237,b)};
const name=(kind,key)=>B(224,kind,key,0);
const array=(key,n)=>B(name(0,key),248,n,247,3,251,227);
const N=k=>name(1,k);
const expected=[0,0,0,2,3,4];
const info={build:'12.4.0.0',units:{source:'active',mm:1}};
function sample({n=1,first=1,hybrid=0,consumed=246,type=98,box=expected,head=1,fields=true,feature=5}={}){
 const anchor=B(N('geom_id'),head,N('geom_type'),34,N('feat_id'),3,N('orient'),1,
  N('boundary_type'),0,N('next_geom_ptr'),0);
 const body=B(array('body_array',n),N('body_id'),245,150,146,N('type'),type,N('attrs'),248,5,1,0,230,
   N('roll_back_attrs'),248,5,0,231,4,N('cr_type'),147,149,N('feat_id'),feature,
   N('consumed_by_feat_id'),consumed,N('first_geom_ptr'),first,N('first_hybrid_body_ptr'),hybrid,
   name(2,'outline'),249,2,3,...box.map(D),name(0,'topol_ref_data'),fields?227:225);
 return B(name(0,'Sld_VisGeom'),227,name(0,'active_geom'),226,array('srf_array',1),anchor,
   array('crv_array',1),body);
}
test('A saved body dimension comes only from one active visible record in a verified unit system',()=>{
 const raw=sample();
 assert.deepEqual(readBodyOutline(raw,info),expected);
 assert.deepEqual(readBodyOutline(sample({feature:246}),info),expected);
 assert.deepEqual(readBodyOutline(raw,{...info,units:{source:'active',mm:25.4}}),expected.map(n=>n*25.4));
 for(const row of [{n:0},{n:2},{first:0},{first:2},{head:4},{type:57},{hybrid:1},{consumed:0},{fields:false},
    {box:[1,0,0,1,2,3]},{box:[3,2,1,1,2,3]},{box:[0,0,0,1,1,Infinity]}])
  assert.equal(readBodyOutline(sample(row),info),null,JSON.stringify(row));
 for(const invalid of [{...info,build:'11.0.1.0'},{...info,units:{source:'attribute',mm:1}},
  {...info,units:{source:'active',mm:1,conflictingLength:'in'}},{...info,validation:{mm3:25}},
  {...info,validation:{caution:true}}])assert.equal(readBodyOutline(raw,invalid),null);
 for(const bytes of [B(raw,raw),B(raw,array('body_array',1)),B(raw,name(0,'inactive_geom')),raw.subarray(0,-5),
    Buffer.alloc(BODY_LIMIT+1)])assert.equal(readBodyOutline(bytes,info),null);
});
function wire(points,kinds=[5]){
 return {positions:new Float32Array(points),faces:new Float32Array(),edges:kinds.length,kinds:new Uint8Array(kinds)};
}
test('Every reported axis needs both supported extrema, and no reference volume with a missing axis',()=>{
 const trace=curveExtrema();
 const full=compareBodyOutline(expected,wire(expected),trace);
 assert.deepEqual(full.dimensions,[2,3,4]);assert.equal(outlineVolume(full),.024);
 const prt=compareBodyOutline(expected,wire([0,0,.1,2,3,4],[7]),trace);
 assert.deepEqual(prt.dimensions,[2,3,null]);assert.equal(prt.mode,'polyline');assert.equal(outlineVolume(prt),null);
 const relative=compareBodyOutline(expected,wire([.011,0,0,2,3,4]),trace);
 assert.deepEqual(relative.dimensions,[null,3,4]);
 for(const g of [wire([-1,0,0,2,3,4]),wire([0,0,0,1,1,1]),wire(expected,[6]),wire(expected,[1]),
  wire([0,0,0,2,3,NaN]),{...wire(expected),skipped:1},
  {...wire(expected),faces:new Float32Array([0,0,0,1,1,1,2.02,2,2])}])
    assert.equal(compareBodyOutline(expected,g,trace),null);
});
test('A reversed half arc checks only the swept side and retains the stationary point missing from the chord',()=>{
 const t=curveExtrema();
 t.arc([0,0,0],[3,0,0],[0,2,0],Math.PI,0);
 const g=wire([-3,0,0,3,0,0, 0,0,0,0,0,1],[4,5]);
 const box=compareBodyOutline([-3,0,0,3,2,1],g,t);
 assert.deepEqual(box.dimensions,[6,2,1]);
 assert.deepEqual(compareBodyOutline([-3,-2,0,3,2,1],g,t).dimensions,[6,null,1]);
 assert.equal(compareBodyOutline([-3,0,0,3,1,1],g,t),null);
});
test('Conic extrema agree with an independent 3D sample of partial and full ellipses',()=>{
 const c=[-18,34,-520],x=[4,3,0],y=[-1.8,2.4,4];
 for(const [lo,hi] of [[-2.5,3],[2,-3.2],[0,2*Math.PI],[6.15,6.38],[-9,-11.16],[0,.0001]]){
   const t=curveExtrema();t.arc(c,x,y,lo,hi);
   const b=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
   for(let j=0;j<=65536;j++){
    const angle=lo+(hi-lo)*j/65536;
    for(let k=0;k<3;k++){
     const v=c[k]+x[k]*Math.cos(angle)+y[k]*Math.sin(angle);
     b[k]=Math.min(v,b[k]);b[k+3]=Math.max(v,b[k+3]);
    }
   }
   assert(b.every((v,k)=>Math.abs(v-t.box[k])<1e-8));
 }
});


import {rememberStandardOutline,outlineFor} from '../creo-outline.js';
test('A closed standard mesh can narrow an earlier wire-only reference without changing the original geometry',()=>{
 const trace=curveExtrema(),g=wire(expected);
 g.solid={coarse:true};
 g.outline=compareBodyOutline(expected,g,trace);
 const record={data:g},original=JSON.stringify(g);
 const dense={...g,solid:{coarse:false},faces:new Float32Array([0,0,.5,2,0,.5,2,3,4])};
 dense.outline=compareBodyOutline(expected,dense,trace);
 assert.deepEqual(dense.outline.dimensions,[2,3,null]);
 assert.equal(dense.outline.meshGap,0);
 assert.equal(outlineVolume(outlineFor(record)),.024);
 rememberStandardOutline(record,dense);
 assert.equal(outlineVolume(outlineFor(record)),null);
 assert.equal(outlineFor(record).axes,2);
 assert.equal(JSON.stringify(g),original);
 const unrelated={data:g};assert.equal(outlineFor(unrelated),g.outline);
 dense.faces[0]=-.05;dense.outline=compareBodyOutline(expected,dense,trace);
 rememberStandardOutline(record,dense);assert.equal(outlineFor(record),null);
 assert.equal(JSON.stringify(g),original);
});

