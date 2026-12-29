// Weld position seams before classifying creases. Work is bounded to one geometry at a time.
function edges({xyz,idx,angle}){
 const count=xyz.length/3, n=idx?idx.length:count;
 let minX=Infinity,minY=Infinity,minZ=Infinity,extent=0;
 for(let k=0;k<xyz.length;k+=3){minX=Math.min(minX,xyz[k]);minY=Math.min(minY,xyz[k+1]);minZ=Math.min(minZ,xyz[k+2])}
 for(let k=0;k<xyz.length;k+=3)extent=Math.max(extent,xyz[k]-minX,xyz[k+1]-minY,xyz[k+2]-minZ);
 const map=new Map(),welded=new Uint32Array(count),step=131069/(extent||1),base=131072;
 for(let i=0;i<count;i++){
   const k=i*3,key=(Math.round((xyz[k]-minX)*step)*base+Math.round((xyz[k+1]-minY)*step))*base+Math.round((xyz[k+2]-minZ)*step);
   let rep=map.get(key); if(rep===undefined)map.set(key,rep=i);welded[i]=rep;
 }
 map.clear();
 const threshold=Math.cos(angle*Math.PI/180),result=[],normal=new Float32Array(n);
 function connect(a,b,f){
   if(a>b){const t=a;a=b;b=t}
   const key=a*count+b,adj=map.get(key);
   if(adj===undefined){map.set(key,f);return}
   if(normal[f]*normal[adj]+normal[f+1]*normal[adj+1]+normal[f+2]*normal[adj+2]<threshold)result.push(a,b);
   map.delete(key);
 }
 for(let i=0;i<n;i+=3){
   const a=welded[idx?idx[i]:i],b=welded[idx?idx[i+1]:i+1],c=welded[idx?idx[i+2]:i+2];
   if(a===b||b===c||c===a)continue;
   const x=3*a,y=3*b,z=3*c;
   const u=xyz[y]-xyz[x],v=xyz[y+1]-xyz[x+1],w=xyz[y+2]-xyz[x+2],p=xyz[z]-xyz[x],q=xyz[z+1]-xyz[x+1],r=xyz[z+2]-xyz[x+2];
   const nx=v*r-w*q,ny=w*p-u*r,nz=u*q-v*p,l=Math.sqrt(nx*nx+ny*ny+nz*nz);if(l===0)continue;
   normal[i]=nx/l;normal[i+1]=ny/l;normal[i+2]=nz/l;
   connect(a,b,i);connect(b,c,i);connect(c,a,i);
 }
 for(const key of map.keys())result.push(Math.floor(key/count),key%count);
 return count<=65535?new Uint16Array(result):new Uint32Array(result);
}
self.onmessage=({data})=>{
 const out=data.map(job=>{try{return {id:job.id,index:edges(job)}}catch{return {id:job.id,index:new Uint16Array(),error:true}}});
 self.postMessage(out,out.map(o=>o.index.buffer));
};
