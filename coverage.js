import {Vector3 as V} from './vendor/three/build/three.module.js';
const vec=v=>v?.isVector3&&v.toArray().every(Number.isFinite);
const planeNormal=v=>vec(v)&&v.lengthSq()>1e-14?v.clone().normalize():null;

// Distance is measured in the contact plane. Only the user can tell which
// side is covered and whether this is the controlling edge on the assembly.
export function contactBoundary(contact,boundary){
 const invalid=reason=>({reason});
 const a=contact?.point,n=planeNormal(contact?.normal);
 if(!vec(a)||!n)return invalid('请在平整的挂点区域取中心');
 const projected=p=>p.clone().addScaledVector(n,-p.clone().sub(a).dot(n));
 if(boundary?.plane){
  const m=planeNormal(boundary.plane.normal),o=boundary.plane.point;
  if(!m||!vec(o))return invalid('未识别到有效平面');
  const across=m.clone().addScaledVector(n,-n.dot(m));
  if(across.lengthSq()<1e-4)return invalid('边界面与接触面近似平行，请选横向挡面或直边');
  const depth=o.clone().sub(a).dot(m)/across.lengthSq();
  const foot=a.clone().addScaledVector(across,depth);
  return {foot,distance:a.distanceTo(foot),line:new V().crossVectors(n,m).normalize(),kind:'两面延伸交线'};
 }
 const ends=boundary?.line;
 if(ends?.length!==2||!ends.every(vec))return invalid('请取一条连续直边');
 const [p,q]=ends.map(projected);
 const d=q.clone().sub(p);
 if(d.lengthSq()<1e-12)return invalid('直边垂直接触面，请换一条边');
 const t=a.clone().sub(p).dot(d)/d.lengthSq();
 if(t< -1e-5||t>1.00001)return invalid('垂足超出直边，请在转角另一侧另选边界');
 const foot=p.clone().addScaledVector(d,Math.min(1,Math.max(0,t)));
 return {foot,distance:a.distanceTo(foot),line:d.normalize(),ends:[p,q],kind:'直边在接触面上的投影'};
}
const number=value=>(typeof value==='number'||typeof value==='string'&&value.trim())&&Number.isFinite(+value)&&+value>=0&&+value<=1e5?+value:null;
export function coverageCheck(distance,diameter,tolerance,covered){
 const r=number(diameter),t=number(tolerance);
 const out={distance,radius:r>0?r/2:null,travel:t};
 if(!Number.isFinite(distance)||distance<0||!(r>0)||t===null||!covered)return out;
 const nominal=distance-r/2;
 const residual=nominal-t,eps=1e-9;
 return {...out,nominal,residual,exposure:Math.min(r,Math.max(0,-residual)),status:residual< -eps?'risk':residual>eps?'margin':'limit'};
}
export function contactCircle(contact,r){
 const n=planeNormal(contact?.normal);
 if(!n||!vec(contact.point)||!Number.isFinite(r)||r<=0)return [];
 const a=new V().crossVectors(n,Math.abs(n.x)>.88?new V(0,1,0):new V(1,0,0)).normalize();
 const b=new V().crossVectors(n,a);
 return Array.from({length:80},(_,k)=>{
  const angle=k*Math.PI/40;
  return contact.point.clone().addScaledVector(a,r*Math.cos(angle)).addScaledVector(b,r*Math.sin(angle));
 });
}
