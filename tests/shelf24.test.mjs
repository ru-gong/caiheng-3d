import {catalogueLease,quickGroupKey} from '../step-shelf.js';
import test from 'node:test';
import assert from 'node:assert/strict';

function fake(){
 let count=0;
 return {terminate(){count++},calls:()=>count,onmessage(){},onerror(){}};
}
test('same-name or identical file metadata never reuses a previous catalogue by accident',()=>{
 const file={name:'assembly.step',size:120,mtime:42},a=fake(),lease=catalogueLease();
 lease.keep(file,a,{rows:[]});
 assert.equal(a.onmessage,null);
 assert.equal(lease.take({...file}),undefined);
 assert.equal(a.calls(),1);
 assert.equal(lease.take(file),undefined);
});
test('catalogue handles detach on take and release on document change',()=>{
 const file={},a=fake(),b=fake(),lease=catalogueLease();
 lease.keep(file,a,{});lease.change(file);
 assert.equal(lease.take(file).worker,a);
 assert.equal(a.onerror,null);
 lease.keep(file,a,{});
 lease.keep(file,b,{});
 assert.equal(a.calls(),1);
 lease.change(undefined);
 assert.equal(b.calls(),1);
 lease.drop();assert.equal(b.calls(),1);
});
test('unused worker expires even without further imports',async()=>{
 const file={},a=fake(),lease=catalogueLease(10);
 lease.keep(file,a,{});
 await new Promise(done=>setTimeout(done,30));
 assert.equal(a.calls(),1);
 assert.equal(lease.take(file),undefined);
});
test('only a complete occurrence gets previous and next peer navigation',()=>{
 const rows=[{parent:-1,lo:0,hi:6},{parent:0,lo:0,hi:2},{parent:1,lo:0,hi:1},{parent:1,lo:1,hi:2},
   {parent:0,lo:2,hi:2},{parent:0,lo:2,hi:4},{parent:0,lo:4,hi:6}];
 const nav=quickGroupKey(rows,[2,3]);
 assert.equal(nav.previous,rows[1]);assert.equal(nav.next,rows[6]);
 assert.equal(nav.length,3);assert.equal(nav.index,1);
 for(const a of [[0,2],[1,2],[0,1,2,3],[],[0,1,2,3,4,5]])assert.equal(quickGroupKey(rows,a),null);
 assert.equal(quickGroupKey(rows,[0]).next,rows[3]);
});
