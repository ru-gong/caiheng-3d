import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/build/three.module.js';
import {treeMatch} from '../tree.js';
import {arrangeModules,splitGroups} from '../group-spread.js';
import {nearestVersionPoint} from '../revision-probe.js';
import {boxSeparation,planNearby,findNearby} from '../adjacent.js';
import {matchRecords} from '../assembly-file.js';
const V=(...xs)=>new T.Vector3(...xs);
const geometry=new T.BoxGeometry(2,2,2);geometry.computeBoundingBox();
function part(id,x,y=0,z=0,g=geometry){
 const matrix=new T.Matrix4().makeTranslation(x,y,z),mesh=new T.Mesh(g),box=g.boundingBox.clone().applyMatrix4(matrix);
 return {id,raw:'part'+id,name:'part'+id,path:['Root'],tris:g.index.count/3,matrix,mesh,box,center:box.getCenter(V()),radius:2};
}
test('tree searches exact occurrence and path together',()=>{
 const p={id:5,searchText:'part53 module pin.asm.2'};
 assert.ok(treeMatch(p,['#5','module']));
 assert.ok(treeMatch(p,['pin.asm.2']));
 assert.ok(!treeMatch(p,['#53']));
 assert.ok(!treeMatch(p,['#5','housing']));
 assert.ok(treeMatch({...p,id:0},['#0']));
});
test('assembly record identity includes the occurrence transform',()=>{
 const p=part(0,13),record={id:0,raw:p.raw,path:p.path,triangles:12,matrix:p.matrix.toArray()};
 assert.ok(matchRecords([p],[record]));
 assert.ok(!matchRecords([p],[{...record,raw:'wrong'}]));
 assert.ok(!matchRecords([p],[{...record,path:['other']}]));
 record.matrix[12]+=.1;
 assert.ok(!matchRecords([p],[record]));
});
test('nearby prefilter uses separation along every axis and original placement',()=>{
 const a=part(0,0),b=part(1,5,6);b.mesh.position.x=-4;
 assert.equal(boxSeparation(a.box,b.box),5);
 assert.equal(planNearby(a,[a,b],4).pairs.length,0);
 assert.equal(planNearby(a,[a,b],5).pairs.length,1);
 for(const n of [Infinity,NaN,null,'0',-.1,10001])assert.throws(()=>planNearby(a,[a,b],n));
});
test('mesh separation returns both actual assembly witnesses, including a hidden occurrence',async()=>{
 const a=part(0,12),b=part(1,16),c=part(2,14),d=part(3,28);
 b.mesh.visible=false;
 const q=await findNearby(a,[a,b,c,d],2);
 assert.equal(q.pruned,1);assert.equal(q.rows.length,2);
 assert.deepEqual(q.rows.map(r=>r.b.id),[2,1]);
 assert.equal(q.rows[0].gap,0);
 const gap=q.rows[1];
 assert.equal(gap.gap,2);assert.equal(gap.pointA[0],13);assert.equal(gap.pointB[0],15);
 assert.equal(V(...gap.pointB).distanceTo(V(...gap.pointA)),2);
 const only=await findNearby(a,[a,b,c,d],2,{visible:true});
 assert.equal(only.hidden,1);assert.equal(only.rows.length,1);
});
test('nearby excludes placeholder and unavailable geometry',async()=>{
 const a=part(0,0),b=part(1,2),c=part(2,2),d=part(3,2),e=part(4,1);
 b.original={quality:'partial'};c.original={quality:'placeholder'};d.cad={kind:'surface'};e.cad={kind:'solid',missing:1};
 assert.equal(planNearby(a,[a,b,c,d,e],1).excluded,4);
 assert.throws(()=>planNearby(b,[a,b],1));
});
test('unresolved neighbours and capped batches never supply distances',async()=>{
 const parts=Array.from({length:515},(_,i)=>part(i,0));
 const res=await findNearby(parts[0],parts,2,{check:async pending=>pending.map(p=>({...p,gap:null}))});
 assert.equal(res.pending,2);assert.equal(res.unknown.length,512);assert.deepEqual(res.rows,[]);
 const cancel=new AbortController();
 await assert.rejects(()=>findNearby(parts[0],parts,2,{signal:cancel.signal,check:async pairs=>{cancel.abort();return pairs}}),{name:'AbortError'});
});

test('linked revision probe reverses the click side without reversing the delta',()=>{
 const p=(side,x)=>{const {box,matrix}=part(0,x);return {side,box,g:geometry,src:geometry.attributes.position,m:matrix}};
 const parts=[p('old',0),p('now',5),p('now',12)];
 const A=nearestVersionPoint(parts,'old',V(1,0,0)),B=nearestVersionPoint(parts,'now',V(4,0,0));
 assert.equal(A.distance,3);assert.equal(B.distance,3);
 assert.deepEqual(A.delta.toArray(),[3,0,0]);assert.deepEqual(A.delta.toArray(),B.delta.toArray());
 assert.equal(A.target,parts[1]);assert.equal(B.target,parts[0]);
 assert.equal(nearestVersionPoint([parts[0]],'old',V()),null);
 assert.equal(nearestVersionPoint(parts,'old',V(NaN,0,0)),null);
});
test('two identically named instances of an assembly explode as separate rigid groups',()=>{
 const root={},g1={name:'repeated',parent:root},g2={name:'repeated',parent:root};
 const items=[part(0,-2),part(1,-4),part(2,2),part(3,4)];
 for(const p of items)p.node={parent:p.id<2?g1:g2,part:p};
 const split=splitGroups(items);
 assert.equal(split.length,2);assert.equal(split[0].parts.length,2);assert.equal(split[1].parts[1],items[3]);
 const groups=arrangeModules(items);
 assert.equal(groups.length,2);assert.ok(groups[0].shift.distanceTo(groups[1].shift)>0);
 assert.equal(splitGroups(items.slice(0,2)).length,2);
});
