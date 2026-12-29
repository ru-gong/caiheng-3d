import {lightJob,lightWriter} from './light-glb-data.js';

const fail=message=>{throw Error(message);};
const invalid='选件存在无效坐标、三角片或装配变换。未导出，请核对原图。';
const unsupported='仅支持静态三角网格，请先展开变形或动画实例。';
const tooFine='有细节低于当前 GLB 浮点分辨率，请按更小的单件导出或提供原始图纸。';
const finite=x=>Number.isFinite(x)&&Math.abs(x)<=1e12;
const identity=[1,0,0,0,1,0,0,0,1];
const min3=()=>[Infinity,Infinity,Infinity];
const max3=()=>[-Infinity,-Infinity,-Infinity];
const clean=x=>x===0?0:x;
const midpoint=(a,b)=>a.map((x,k)=>x+(b[k]-x)*.5);
function include(min,max,x,y,z) {
  if(x<min[0])min[0]=x;if(y<min[1])min[1]=y;if(z<min[2])min[2]=z;
  if(x>max[0])max[0]=x;if(y>max[1])max[1]=y;if(z>max[2])max[2]=z;
}
function multiply(m,x,y,z){
  return [m[0]*x+m[3]*y+m[6]*z,m[1]*x+m[4]*y+m[7]*z,m[2]*x+m[5]*y+m[8]*z];
}
function cofactor(m){
  const c=[];
  for(let i=0;i<3;i++){
    const a=3*((i+1)%3),b=3*((i+2)%3);
    c.push(m[a+1]*m[b+2]-m[a+2]*m[b+1],m[a+2]*m[b]-m[a]*m[b+2],m[a]*m[b+1]-m[a+1]*m[b]);
  }
  return c;
}
const dot=(m,i,j)=>m[i]*m[j]+m[i+1]*m[j+1]+m[i+2]*m[j+2];

export function lightName(part,ordinal,includeNames=false) {
  const fallback='Part_'+String(ordinal+1).padStart(4,'0');
  // This is the sole opt-in text source. Never substitute an alias, assembly
  // branch, imported path, model filename, part ID or any procurement field.
  if(includeNames!==true||typeof part.raw!=='string')return fallback;
  const text=part.raw.trim().normalize('NFC');
  if(!text||text.length>4096||/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u.test(text))return fallback;
  const leaf=text.split(/[\\/／＼]/u).at(-1).trim();
  if(!leaf||leaf==='.'||leaf==='..'||leaf.length>120||
    /[<>:;|?*#%&@"'`￥¥$€£]|单价|报价|含税|未税|价格|成本|采购|供应商|元\s*[/／]|price|quote|cost|(?:rmb|cny|usd|eur|hkd)\s*\d|\d\s*(?:元|rmb|cny|usd|eur|hkd)/i.test(leaf))
    return fallback;
  return leaf;
}
export function lightColor(part,mode='file') {
  const list=mode==='file'?[part.color,part.displayColor,part.auto]:[part.displayColor,part.auto,part.color];
  for(const c of list) {
    const rgb=Array.isArray(c)?c.slice(0,3):[c?.r,c?.g,c?.b];
    if(rgb.length===3&&rgb.every(Number.isFinite))return rgb.map(v=>Math.max(0,Math.min(1,v)));
  }
  return [.48,.56,.63];
}
function readGeometry(mesh) {
  const g=mesh?.geometry,p=g?.attributes?.position,index=g?.index;
  if(!g||!p||p.itemSize!==3||!Number.isSafeInteger(p.count)||p.count<3||p.count>0xffffffff||
    index&&(!Number.isSafeInteger(index.count)||index.itemSize!==1||index.normalized))fail(invalid);
  if(mesh.isSkinnedMesh||mesh.isInstancedMesh||mesh.isLine||mesh.isPoints||g.morphAttributes?.position?.length)fail(unsupported);
  const total=index?.count??p.count,first=g.drawRange?.start??0,count=Math.min(g.drawRange?.count??Infinity,total-first);
  if(!Number.isInteger(first)||first<0||!Number.isInteger(count)||count%3||count<3)fail(invalid);
  const normals=g.attributes.normal;
  const normal=normals?.count===p.count&&normals.itemSize===3?normals:null;
  return {g,p,index,normal,first,count,partial:first!==0||count!==total};
}
export function lightScope(parts,includeNames=false) {
  const shapes=new Set();
  let hidden=0,surface=0,missing=0,partial=0,triangles=0,rawNames=0,unknown=0,errors=0;
  for(let i=0;i<parts.length;i++){
    const p=parts[i];
    if(p.mesh?.visible===false)hidden++;
    if(p.cad?.kind==='surface')surface++;
    else if(p.cad?.kind!=='solid')unknown++;
    if(p.cad?.missing>0)missing++;
    try{
      const g=readGeometry(p.mesh);
      shapes.add(g.g);triangles+=g.count/3;if(g.partial)partial++;
    }catch{errors++;}
    if(includeNames&&lightName(p,i,true)!==lightName(p,i,false))rawNames++;
  }
  return {parts:parts.length,hidden,surface,unknown,missing,partial,triangles,rawNames,errors,geometries:shapes.size};
}

function transform(part) {
  const src=part.matrix?.elements??part.matrix;
  if(src?.length!==16||!src.every(finite)||src[3]||src[7]||src[11]||src[15]!==1)fail(invalid);
  const m=[src[0],src[1],src[2],src[4],src[5],src[6],src[8],src[9],src[10]];
  const t=[src[12],src[13],src[14]];
  const length=[0,3,6].map(k=>Math.hypot(m[k],m[k+1],m[k+2]));
  if(length.some(n=>!(n>1e-16)))fail(invalid);
  let basis=m.map((v,k)=>clean(v/length[Math.floor(k/3)]));
  const c=cofactor(basis),det=basis[0]*c[0]+basis[1]*c[1]+basis[2]*c[2];
  if(!Number.isFinite(det)||Math.abs(det)<1e-12)fail(invalid);
  const shear=Math.max(Math.abs(dot(basis,0,3)),Math.abs(dot(basis,0,6)),Math.abs(dot(basis,3,6)))>1e-12;
  let linear;
  if(shear){
    // glTF matrices must decompose into translation, rotation and scale.
    // Bake a non-orthogonal linear component into the positions instead.
    const parity=det<0?-1:1;
    basis=[parity,0,0,0,1,0,0,0,1];
    linear=m.map((x,j)=>j%3===0?x*parity:x);
  }else{
    // Keep signed orthogonal transforms at the nodes, including reflections.
    // Bake column scales just once, so reopening an exported GLB does not
    // multiply the node scale by another 1000 on each round trip.
    linear=[length[0],0,0,0,length[1],0,0,0,length[2]];
  }
  return {m,t,basis,linear,shear,mirrored:det<0};
}
function indexAt(a,j){
  return a.isInterleavedBufferAttribute?a.getX(j):a.array[j];
}
function read3(a,j,v) {
  if(a.isInterleavedBufferAttribute||a.normalized||a.isFloat16BufferAttribute) {
    v[0]=a.getX(j);v[1]=a.getY(j);v[2]=a.getZ(j);
  }else {
    const p=a.array;
    v[0]=p[3*j];v[1]=p[3*j+1];v[2]=p[3*j+2];
  }
}
// Build a dense map exclusively from the active indices. Never read the
// source bounding box, shared vertex range, auxiliary attributes or groups.
async function referenced(geo,job) {
  const {p,index,first,count}=geo;
  if(count*(index?2:12)>job.limit)fail('单个网格已超过文件大小预算，请按更小的零件交接。');
  if(!index){
    job.guard(count*12);
    return {used:count,indices:null,ids:null};
  }
  const max=Math.min(count,p.count),short=max<65536;
  const sparse=p.count>Math.max(65536,max*5)&&max<=600000;
  const extra=(sparse?max*64:p.count*4)+max*4+count*(short?2:4);
  job.guard(extra);
  const ids=new Uint32Array(max);
  const map=sparse?new Map():new Uint32Array(p.count);
  let used=0,indices=short?new Uint16Array(count):new Uint32Array(count);
  for(let j=0;j<count;j++){
    const src=indexAt(index,first+j);
    if(!Number.isInteger(src)||src<0||src>=p.count)fail(invalid);
    let ref=sparse?map.get(src):map[src];
    if(!ref){
      ids[used]=src;ref=++used;
      if(sparse)map.set(src,ref);else map[src]=ref;
    }
    indices[j]=ref-1;
    if(!(j&32767)&&job.due())await job.pause();
  }
  // The all-ones index is reserved by glTF for primitive restart.
  if(used<65536&&!short){job.guard(extra+count*2);indices=new Uint16Array(indices);}
  return {ids,used,indices};
}
async function localCenter(geo,refs,job) {
  const {ids,used}=refs,min=min3(),max=max3(),v=[0,0,0];
  for(let j=0;j<used;j++){
    read3(geo.p,ids?ids[j]:geo.first+j,v);
    if(!finite(v[0])||!finite(v[1])||!finite(v[2]))fail(invalid);
    include(min,max,v[0],v[1],v[2]);
    if(!(j&16383)&&job.due())await job.pause();
  }
  return midpoint(min,max);
}
async function packed(geo,refs,center,linear,writer,job) {
  const {ids,used,indices}=refs;
  const bytes=12*used;
  if(bytes>job.limit)fail('单个网格已超过文件大小预算，请按更小的零件交接。');
  const temporary=(ids?.byteLength??0)+(indices?.byteLength??0);
  job.guard(temporary+bytes*(geo.normal?2:1));
  const positions=new Float32Array(3*used),n=cofactor(linear),v=[0,0,0];
  let normals=geo.normal?new Float32Array(3*used):null;
  const min=min3(),max=max3();
  for(let j=0;j<used;j++){
    const k=3*j,id=ids?ids[j]:geo.first+j;
    read3(geo.p,id,v);
    const x=v[0]-center[0],y=v[1]-center[1],z=v[2]-center[2];
    const a=(linear[0]*x+linear[3]*y+linear[6]*z)*.001;
    const b=(linear[1]*x+linear[4]*y+linear[7]*z)*.001;
    const c=(linear[2]*x+linear[5]*y+linear[8]*z)*.001;
    if(!finite(a)||!finite(b)||!finite(c))fail(invalid);
    positions[k]=clean(a);positions[k+1]=clean(b);positions[k+2]=clean(c);
    job.maxError=Math.max(job.maxError,Math.abs(a-positions[k])*1000,Math.abs(b-positions[k+1])*1000,Math.abs(c-positions[k+2])*1000);
    include(min,max,positions[k],positions[k+1],positions[k+2]);
    if(normals){
      read3(geo.normal,id,v);
      const u=n[0]*v[0]+n[3]*v[1]+n[6]*v[2],w=n[1]*v[0]+n[4]*v[1]+n[7]*v[2],q=n[2]*v[0]+n[5]*v[1]+n[8]*v[2];
      const d=Math.sqrt(u*u+w*w+q*q);
      if(!(d>0)||!Number.isFinite(d))normals=null;
      else{normals[k]=clean(u/d);normals[k+1]=clean(w/d);normals[k+2]=clean(q/d);}
    }
    if(!(j&8191)&&job.due())await job.pause();
  }
  if(!min.every(finite)||!max.every(finite))fail(invalid);
  // Round-to-float must not silently merge previously distinct endpoints.
  const one=[0,0,0],two=[0,0,0],three=[0,0,0];
  for(let j=0;j<geo.count;j+=3){
    const ia=indices?indices[j]:j,ib=indices?indices[j+1]:j+1,ic=indices?indices[j+2]:j+2;
    const a0=3*ia,b0=3*ib,c0=3*ic;
    const ax=positions[b0]-positions[a0],ay=positions[b0+1]-positions[a0+1],az=positions[b0+2]-positions[a0+2];
    const bx=positions[c0]-positions[a0],by=positions[c0+1]-positions[a0+1],bz=positions[c0+2]-positions[a0+2];
    if(!(j&16383)&&job.due())await job.pause();
    if(ay*bz!==az*by||az*bx!==ax*bz||ax*by!==ay*bx)continue;
    // Three distinct endpoints can also become collinear after float
    // conversion. Keep pre-existing degenerate triangles as they were.
    read3(geo.p,ids?ids[ia]:geo.first+ia,one);
    read3(geo.p,ids?ids[ib]:geo.first+ib,two);
    read3(geo.p,ids?ids[ic]:geo.first+ic,three);
    const u=two[0]-one[0],v=two[1]-one[1],w=two[2]-one[2];
    const r=three[0]-one[0],s=three[1]-one[1],t=three[2]-one[2];
    if(v*t!==w*s||w*r!==u*t||u*s!==v*r)fail(tooFine);
    for(let k=0;k<3;k++){
      const u=j+k,w=j+(k+1)%3;
      const a=indices?indices[u]:u,b=indices?indices[w]:w;
      if(a===b||positions[a*3]!==positions[b*3]||positions[a*3+1]!==positions[b*3+1]||
        positions[a*3+2]!==positions[b*3+2])continue;
      read3(geo.p,ids?ids[a]:geo.first+a,one);read3(geo.p,ids?ids[b]:geo.first+b,two);
      if(one.some((x,i)=>x!==two[i]))fail(tooFine);
    }
  }
  const position=await writer.accessor(positions,'position',min,max);
  const normal=normals?await writer.accessor(normals,'normal'):null;
  return {positions,min,max,position,normal};
}
async function oriented(data,basis,job) {
  const {positions:p}=data;
  const min=min3(),max=max3();
  if(basis.every((x,j)=>x===identity[j]))return {min:data.min,max:data.max};
  job.work(p.length/3);
  for(let k=0;k<p.length;k+=3) {
    const a=p[k],b=p[k+1],c=p[k+2];
    include(min,max,basis[0]*a+basis[3]*b+basis[6]*c,basis[1]*a+basis[4]*b+basis[7]*c,basis[2]*a+basis[5]*b+basis[8]*c);
    if(!(k&16383)&&job.due())await job.pause();
  }
  return {min,max};
}

function makeNode(name,mesh,basis,t){
  const node={name,mesh};
  if(basis.every((x,i)=>x===identity[i])){
    if(t.some(Boolean))node.translation=t;
  }else node.matrix=[basis[0],basis[1],basis[2],0,basis[3],basis[4],basis[5],0,basis[6],basis[7],basis[8],0,
    t[0],t[1],t[2],1];
  return node;
}
export async function buildLightGlb(parts,options={}) {
  const {includeNames=false,colorMode='file'}=options;
  const job=lightJob(parts.length,options),writer=lightWriter(job);
  const groups=new Map(),seen=new Set(),staged=new Array(parts.length);
  const min=min3(),max=max3();
  let offset=null,done=0,named=0,mirrored=0,sheared=0,withoutNormals=0;
  job.changed('检查选件与原装配位置',0);
  for(let k=0;k<parts.length;k++) {
    const part=parts[k];
    if(!part||seen.has(part))fail('选件重复或已失效，请重新选择。');
    seen.add(part);
    const geo=readGeometry(part.mesh),tr=transform(part);
    let group=groups.get(geo.g);
    if(!group){group={geo,variants:new Map()};groups.set(geo.g,group);}
    const key=tr.linear.join(',');
    const set=group.variants.get(key)||[];set.push({ordinal:k,tr});group.variants.set(key,set);
    if(tr.mirrored)mirrored++;
    if(tr.shear)sheared++;
    job.triangles+=geo.count/3;
    if(job.triangles>180000000)fail('实例展开后的三角片较多，请按子组件交接。');
    if(!(k&255)&&job.due())await job.pause();
  }
  job.changed('整理索引与几何',0);
  for(const {geo,variants} of groups.values()){
    const refs=await referenced(geo,job);
    const center=await localCenter(geo,refs,job);
    const index=refs.indices?await writer.accessor(refs.indices,'indices'):null;
    for(const list of variants.values()){
      const data=await packed(geo,refs,center,list[0].tr.linear,writer,job);
      const poses=new Map();
      if(data.normal==null)withoutNormals+=list.length;
      for(const {ordinal,tr} of list){
        const part=parts[ordinal],{basis,t,m}=tr;
        const key=basis.join(',');
        let extent=poses.get(key);
        if(!extent){extent=await oriented(data,basis,job);poses.set(key,extent);}
        const c=multiply(m,...center);
        if(!offset)offset={t,c};
        const relative=t.map((x,k)=>((x-offset.t[k])+(c[k]-offset.c[k]))*.001);
        if(!relative.every(finite))fail(invalid);
        for(let j=0;j<3;j++){
          min[j]=Math.min(min[j],relative[j]+extent.min[j]);
          max[j]=Math.max(max[j],relative[j]+extent.max[j]);
        }
        const name=lightName(part,ordinal,includeNames);
        if(includeNames&&name!==lightName(part,ordinal))named++;
        const mesh=writer.mesh(data.position,data.normal,index,lightColor(part,colorMode));
        staged[ordinal]={name,mesh,basis,relative};
        done++;
        if(!(done&255)||job.due()){
          job.changed('整理索引与几何',done);
          if(job.due())await job.pause();
        }
      }
    }
  }
  const centre=midpoint(min,max);
  const span=max.map((x,i)=>(x-min[i])*1000);
  if(!span.every(finite)||Math.max(...span)<1e-8)fail('选件缺少可显示的空间范围，未导出。');
  job.changed('按选件实际边界居中',parts.length);
  for(let k=0;k<staged.length;k++){
    const {name,mesh,basis,relative}=staged[k];
    const translation=relative.map((v,j)=>clean(v-centre[j]));
    writer.nodes[k]=makeNode(name,mesh,basis,translation);
    if(!(k&511)&&job.due())await job.pause();
  }
  const {blob,stats}=await writer.finish();
  return {blob,stats:{...stats,named,mirrored,sheared,withoutNormals,span}};
}
