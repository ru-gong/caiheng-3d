import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/build/three.module.js';
import {prepareStockPair,prepareSupplier,runStockFit,suggestStock} from '../stock-fit.js';
import {sliceAll} from '../stock-sheet.js';

const dims=(x,y,z)=>new T.BoxGeometry(x,y,z);
const input=(g,m=new T.Matrix4())=>({p:g.attributes.position.array,i:g.index?.array,m:m.elements});
function supplier(g){
 const {p,i}=input(g);
 return prepareSupplier({meshes:[{positions:p,indices:i||Uint32Array.from({length:p.length/3},(_,j)=>j)}]});
}
const opts={axisStock:'same',source:'trial',datum:'center',turn:0,u:0,v:0,w:0,fill:false,skin:0,core:0,front:0,back:0,req:{outer:.2,inner:.2,a:1,b:1}};
const close=(a,b,t=.0001)=>assert.ok(Math.abs(a-b)<t,a+' vs '+b);
const together=(old,now=old)=>prepareStockPair({old,now},'Z');
const sample=input(dims(80,60,30));
const mark=(r,id)=>r.marks.find(m=>m.id===id);
function prism(d){
 const shape=new T.Shape();shape.moveTo(-40,-30);shape.lineTo(40,-30);shape.lineTo(40,30);shape.lineTo(-40,30);shape.closePath();
 const h=new T.Path();h.moveTo(-d,-d);h.lineTo(-d,d);h.lineTo(d,d);h.lineTo(d,-d);h.closePath();shape.holes.push(h);
 return new T.ExtrudeGeometry(shape,{depth:30,bevelEnabled:false}).translate(0,0,-15);
}
test('Stock uses one old datum. A moved new part is not silently re-centred',()=>{
 const shifted=input(dims(80,60,30),new T.Matrix4().makeTranslation(1.5,0,0));
 const r=runStockFit(together(sample,shifted),opts);
 close(r.now.deficit,90);close(r.old.deficit,0);
 assert.equal(r.old.status,'warn');assert.equal(r.now.status,'bad');
 close(mark(r.now,'outer').d,-1.5);close(r.now.regions[0].d,-1.5);
 close(r.change[0],90);close(r.change[1],90);
});
test('Insufficient allowance is distinct from missing metal. Ends retain their signs',()=>{
 const pair=together(sample);
 const good=runStockFit(pair,{...opts,skin:.2,front:1,back:2});
 assert.equal(good.now.status,'good');close(mark(good.now,'outer').d,.2);
 const short=runStockFit(pair,{...opts,skin:.1,front:1,back:2});
 assert.equal(short.now.status,'warn');close(short.now.deficit,0);assert.ok(short.now.short>20);
 const offset=runStockFit(pair,{...opts,skin:.5,front:1,back:2,w:1.75});
 close(mark(offset.now,'lo').d,-.75);close(mark(offset.now,'hi').d,3.75);
 assert.equal(offset.now.status,'bad');close(offset.now.deficit,0);
});
test('Independent bore allowance and subsequent drilling',()=>{
 const pair=together(input(prism(6)));
 const r=runStockFit(pair,{...opts,skin:.3,core:.1,front:1,back:1});
 close(mark(r.now,'inner').d,.1);assert.equal(mark(r.now,'inner').tone,'warn');
 close(mark(r.now,'outer').d,.3);assert.equal(mark(r.now,'outer').tone,'good');
 const filled=runStockFit(pair,{...opts,fill:true,skin:.3,front:1,back:1});
 assert.equal(filled.now.status,'good');assert.equal(filled.blank.loops.length,1);
});
test('A stock bore completely inside a filled part is still reported and located',()=>{
 const r=runStockFit(together(input(prism(6)),sample),{...opts,source:'file'},supplier(prism(6)));
 close(r.old.deficit,0);close(r.now.deficit,144);
 assert.equal(r.now.status,'bad');close(r.now.regions[0].d,-6);
 close(r.now.regions[0].p[0],0);close(r.now.regions[0].p[1],0);
});
test('Stock orientation is chosen from old alone, can be overridden and preserves millimetres',()=>{
 const s=supplier(dims(63,84,35)),a=together(sample),b=together(sample,input(dims(62,83,31)));
 const best=suggestStock(a,s,opts.req);
 assert.deepEqual(best,suggestStock(b,s,opts.req));assert.equal(best.turn,90);
 const r=runStockFit(b,{...opts,source:'file',axisStock:best.axisStock,turn:best.turn},s);
 assert.equal(r.old.status,'good');assert.equal(r.now.status,'bad');
 const wrong=runStockFit(a,{...opts,source:'file'},s);
 assert.equal(wrong.now.status,'bad');close(mark(wrong.now,'outer').d,-8.5);
 assert.throws(()=>runStockFit(a,{...opts,source:'file',turn:90,datum:'world'},s),/同坐标/);
 assert.throws(()=>runStockFit(a,{...opts,source:'file'}),/导入/);
});
test('Real sections distinguish local changes even if both axial footprints are the same',async()=>{
 const g=new T.BoxGeometry(40,40,10);
 const up=new T.BoxGeometry(20,20,10).translate(0,0,10.5);
 function merge(g,h){
  const a=g.toNonIndexed().attributes.position.array,b=h.toNonIndexed().attributes.position.array;
  return {...sample,p:new Float32Array([...a,...b]),i:null};
 }
 const pair=together(merge(g,up),merge(g,new T.BoxGeometry(28,20,10).translate(0,0,10.5)));
 const r=runStockFit(pair,opts);close(r.now.deficit,0);
 const cut=await sliceAll({...r,old:{mesh:pair.old},now:{mesh:pair.now}},10);
 close(cut.oldArea,400);close(cut.newArea,560);close(cut.span,4);close(cut.lack,0);
});
test('Reject non-physical inputs and protect against incomplete surfaces',()=>{
 const pair=together(sample);
 assert.throws(()=>runStockFit(pair,{...opts,turn:NaN}),/检查/);
 assert.throws(()=>runStockFit(pair,{...opts,req:{...opts.req,inner:-1}}),/检查/);
 assert.throws(()=>together({...sample,i:sample.i.slice(3)}),/开口/);
});
