import test from 'node:test';
import assert from 'node:assert/strict';
import {pickShortcuts} from '../quick-parts.js';
test('Distinct occurrence groups are represented once, sorted by count with stable size ties',()=>{
 const order=[];
 for(const n of [1,3,2,2,4,9,11,11,2,1]){
   const group=[];
   for(let i=0;i<n;i++){const part={id:order.length,name:'法兰',siblings:group};group.push(part);order.push(part)}
 }
 const ids=a=>a.map(p=>p.id);
 assert.deepEqual(ids(pickShortcuts(order)),[0,1,4,6,8]);
 assert.deepEqual(ids(pickShortcuts(order,true)),[21,32,12,8,1]);
 assert.deepEqual(pickShortcuts([]),[]);
 assert.equal(pickShortcuts(order),pickShortcuts(order));
 assert.equal(pickShortcuts(order.slice(0,1),true)[0],order[0]);
 assert.deepEqual(ids(order),Array.from({length:order.length},(_,i)=>i));
})
