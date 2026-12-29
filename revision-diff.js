// Unsigned, directional distances to the other assembly's triangle surface.
// These are discrete observations, not a signed Boolean solid subtraction.
import {prepareSurface,checkPair,nearest,hitRecord} from './revision-spatial.js';
import {alignSurfaces,inversePose} from './revision-align.js';
export {comparisonLimits} from './revision-spatial.js';

function threshold(t){
 if(!Number.isFinite(t)||t<0)throw Error('请输入大于或等于 0 的毫米容差。');
 return t;
}
function summary(items,tolerance){
 // Use the same representable threshold as the transferred distance maps.
 const limit=Math.fround(tolerance);
 let max=0,changed=0,total=0,area=0,changedArea=0,omitted=0;
 for(const item of items){
  max=Math.max(max,item.max);
  for(let k=0;k<item.face.length;k++){
   const w=item.faceArea[k];
   if(!w){omitted++;continue}
   total++;area+=w;
   if(item.face[k]>limit)changed++;
   if(item.center[k]>limit)changedArea+=w;
  }
 }
 return {max,changed,total,area,changedArea,omitted};
}
// Recolouring needs no re-registration, search or worker round trip.
export function summarizeDiff({old,now},tolerance=.1){
 threshold(tolerance);
 return {old:summary(old,tolerance),now:summary(now,tolerance),tolerance};
}
function diff(source,target,{r,t},progress){
 const {xyz,tri,nv,nf,parts}=source,hit=hitRecord();
 const zero=Math.max(source.radius,target.radius)*2e-12;
 const total=nv+nf;
 let processed=0;
 function distance(x,y,z){
  if((++processed&8191)===0)progress(processed/total);
  const a=r[0]*x+r[1]*y+r[2]*z+t[0],b=r[3]*x+r[4]*y+r[5]*z+t[1],c=r[6]*x+r[7]*y+r[8]*z+t[2];
  const d=Math.sqrt(nearest(target,a,b,c,hit));
  if(!Number.isFinite(d))throw Error('有坐标超出浮点计算范围，无法比较。');
  return d<=zero?0:d;
 }
 return parts.map(({v,f,vertices,faces})=>{
  const vertex=new Float32Array(vertices),face=new Float32Array(faces),center=new Float32Array(faces);
  const faceArea=source.area.slice(f,f+faces);
  for(let j=0;j<vertices;j++){
   const k=3*(j+v);
   vertex[j]=distance(xyz[k],xyz[k+1],xyz[k+2]);
  }
  let area=0,max=0,peak=-1;
  for(let j=0;j<faces;j++){
   if(!faceArea[j])continue;
   const k=3*(f+j),a=tri[k],b=tri[k+1],c=tri[k+2];
   center[j]=distance((xyz[a]+xyz[b]+xyz[c])/3,(xyz[a+1]+xyz[b+1]+xyz[c+1])/3,(xyz[a+2]+xyz[b+2]+xyz[c+2])/3);
   face[j]=Math.max(center[j],vertex[a/3-v],vertex[b/3-v],vertex[c/3-v]);
   if(face[j]>max){max=face[j];peak=j}
   area+=faceArea[j];
  }
  return {vertex,face,center,faceArea,max,area,peak};
 });
}
export function compareGeometry({old,now,tolerance=.1,mode='auto'},progress=()=>{}){
 threshold(tolerance);checkPair(old,now);
 progress(.01,'检查参考图与安装坐标');
 const a=prepareSurface(old);
 progress(.07,'检查当前图与安装坐标');
 const b=prepareSurface(now);
 progress(.13,mode==='auto'?'搜索刚体套合方向':'检查原始坐标');
 const {pose,alignment}=alignSurfaces(a,b,{mode,tolerance,initialOld:old[0],initialNow:now[0]},progress);
 const split=.44+.55*(a.nf+a.nv)/(a.nf+a.nv+b.nf+b.nv);
 const report=(i,j,title)=>p=>progress(i+(j-i)*p,title);
 const left=report(.44,split,'参考图到当前图的表面偏差');
 const right=report(split,.99,'当前图到参考图的表面偏差');
 left(0);const oldResult=diff(a,b,pose,left);
 right(0);const nowResult=diff(b,a,inversePose(pose),right);
 const result={alignment,old:oldResult,now:nowResult};
 result.stats=summarizeDiff(result,tolerance);
 progress(1,'已完成双向表面比较');
 return result;
}
