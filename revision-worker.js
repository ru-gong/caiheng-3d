import {measureMesh} from './procurement-geometry.js';

// Integrate surface centroid and mean-square radius over triangles, rather
// than over vertices. A planar face subdivided by a different tessellator
// should not acquire a new centre just because it has more triangles.
function surfaceStats({p,i,m},bounds){
 const box=bounds.min.map((v,j)=>(v+bounds.max[j])/2);
 const [ox,oy,oz]=box, n=i?.length??p.length/3;
 let area=0,x=0,y=0,z=0,r2=0;
 const xyz=new Float64Array(9);
 for(let k=0;k<n;k+=3){
  for(let j=0;j<3;j++){
   const a=3*(i?i[k+j]:k+j),px=p[a],py=p[a+1],pz=p[a+2];
   xyz[j*3]=m[0]*px+m[4]*py+m[8]*pz+m[12]-ox;
   xyz[j*3+1]=m[1]*px+m[5]*py+m[9]*pz+m[13]-oy;
   xyz[j*3+2]=m[2]*px+m[6]*py+m[10]*pz+m[14]-oz;
  }
  const ax=xyz[0],ay=xyz[1],az=xyz[2],bx=xyz[3],by=xyz[4],bz=xyz[5],cx=xyz[6],cy=xyz[7],cz=xyz[8];
  const ux=bx-ax,uy=by-ay,uz=bz-az,vx=cx-ax,vy=cy-ay,vz=cz-az;
  const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
  const w=Math.sqrt(nx*nx+ny*ny+nz*nz)/2;
  const sx=ax+bx+cx,sy=ay+by+cy,sz=az+bz+cz;
  area+=w;x+=w*sx/3;y+=w*sy/3;z+=w*sz/3;
  r2+=w*(sx*sx+sy*sy+sz*sz+ax*ax+ay*ay+az*az+bx*bx+by*by+bz*bz+cx*cx+cy*cy+cz*cz)/12;
 }
 if(!(area>0)||!Number.isFinite(r2))return {radius:null,offset:null};
 x/=area;y/=area;z/=area;
 return {radius:Math.sqrt(Math.max(0,r2/area-x*x-y*y-z*z)),offset:[x,y,z]};
}
export function revisionMeasure(item){
 try{
  const {b,area,volume,problem,degenerate}=measureMesh(item);
  return {area,volume,problem,degenerate,...surfaceStats(item,b)};
 }catch{
  return {area:null,volume:null,problem:'网格读取失败',degenerate:0,radius:null,offset:null};
 }
}
if(typeof self!=='undefined'&&typeof document==='undefined'){
 self.onmessage=({data})=>self.postMessage(data.map(revisionMeasure));
}
