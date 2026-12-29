import test from 'node:test';
import assert from 'node:assert/strict';
import {ViewCamera} from '../projection.js';
import {Vector3,Raycaster} from '../vendor/three/build/three.module.js';
const goal=new Vector3(41,-82,64);
const eps=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,JSON.stringify({a,b}));
function setup(){
 const c=new ViewCamera(27,1.48,.2,2600);
 c.position.copy(goal).add(new Vector3(15,99,257));
 c.lookAt(goal);c.updateMatrixWorld();return c;
}
test('Ortho preserves size at target plane and distances on multiple depths',()=>{
 const c=setup(), pt=goal.clone().add(new Vector3(28,0,0).applyQuaternion(c.quaternion)),view=pt.clone().project(c);
 c.projectAs(true,goal);
 const after=pt.clone().project(c);
 eps(view.x,after.x);eps(view.y,after.y);
 const deep=pt.clone().addScaledVector(c.getWorldDirection(new Vector3()),40).project(c);
 eps(deep.x,after.x);eps(deep.y,after.y);
 assert.ok(deep.z>after.z);
});
test('Parallel rays after zoom meet off-axis points and survive aspect changes',()=>{
 const c=setup();c.projectAs(true,goal);
 for(const a of [.4,1,2.75]){
   c.aspect=a;c.zoom=3.7;c.updateProjectionMatrix();
   const p=goal.clone().add(new Vector3(2,5,0).applyQuaternion(c.quaternion));
   const r=new Raycaster();r.setFromCamera(p.clone().project(c),c);
   eps(r.ray.distanceToPoint(p),0);
   eps(r.ray.direction.dot(c.getWorldDirection(new Vector3())),1);
 }
});
test('Returning to perspective preserves target scale and review can restore projection',()=>{
 const c=setup(),original=c.position.distanceTo(goal);
 c.projectAs(true,goal);c.zoom=4;c.updateProjectionMatrix();
 const h=c.halfHeight(),expect=new Vector3(44,-72,63).project(c);
 c.projectAs(false,goal);eps(c.position.distanceTo(goal),original/4);
 c.projectAs(true,goal,h);eps(new Vector3(44,-72,63).project(c).x,expect.x);
 c.position.copy(setup().position);c.projectAs(false,goal,-1);
 eps(c.position.distanceTo(goal),original);assert.equal(c.isPerspectiveCamera,true);
});
