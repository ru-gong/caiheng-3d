// Pure data path shared by worker execution and offline regression tests.
// A mismatch anywhere discards the complete result, never a partial model.
function check(value) {if(!value)throw Error('STEP 分组与原始结构不一致');}
const emptyNode=n=>typeof n?.name==='string'&&Array.isArray(n.meshes)&&!n.meshes.length;
function validateTree(root,solids,total) {
  check(emptyNode(root)&&root.children?.length===1);
  const doc=root.children[0];
  check(emptyNode(doc)&&doc.children?.length===2);
  let offset=0;
  for(const [i,node] of doc.children.entries()){
    check(node.name==='COMPOUND'&&node.children?.length===0&&node.meshes?.length===(i?total-solids:solids));
    for(const m of node.meshes)check(m===offset++);
  }
}
export function packStepChunk(raw,solids,total) {
  check(raw?.success&&raw.meshes?.length===total);
  validateTree(raw.root,solids,total);
  const meshes=raw.meshes.map(m=>{
    const p=m.attributes?.position?.array,n=m.attributes?.normal?.array,t=m.index?.array;
    check(typeof m.name==='string'&&m.color==null&&p&&t&&p.length%3===0&&t.length%3===0&&
      (!p.length===!t.length)&&(!n||n.length===p.length)&&Array.isArray(m.brep_faces));
    check(p.every(Number.isFinite)&&(!n||n.every(Number.isFinite)));
    const vertices=p.length/3;
    for(const i of t)check(Number.isInteger(i)&&i>=0&&i<vertices);
    const positions=Float32Array.from(p),indices=Uint32Array.from(t),normals=n?Float32Array.from(n):null;
    check(positions.every(Number.isFinite)&&(!normals||normals.every(Number.isFinite)));
    let last=0;
    const ends=new Uint32Array(m.brep_faces.length);
    for(const [i,f] of m.brep_faces.entries()){
      check(f.color==null&&f.first===last&&Number.isInteger(f.last)&&f.last>=last-1&&f.last<t.length/3);
      last=f.last+1;ends[i]=3*last;
    }
    check(last*3===indices.length);
    return {name:m.name,color:m.color,positions,indices,normals,ends};
  });
  return {root:raw.root,meshes};
}
export function buffersOf(result){
  const out=[];
  for(const m of result.meshes){
    out.push(m.positions.buffer,m.indices.buffer);
    if(m.normals)out.push(m.normals.buffer);
    if(m.ends)out.push(m.ends.buffer);
  }
  return out;
}

function equalArray(a,b) {
  if(!a||!b)return a===b;
  if(a.length!==b.length)return false;
  const x=new Uint32Array(a.buffer,a.byteOffset,a.length),y=new Uint32Array(b.buffer,b.byteOffset,b.length);
  for(let i=0;i<x.length;i++)if(x[i]!==y[i])return false;
  return true;
}
function sameMesh(a,b) {
  return a.name===b.name&&a.color===b.color&&equalArray(a.indices,b.indices)&&
    equalArray(a.positions,b.positions)&&equalArray(a.normals,b.normals);
}
function splitFaces(mesh,ordinals,faces){
  check(mesh.ends.length===ordinals.length);
  let t=0,v=0;
  for(let j=0;j<ordinals.length;j++){
    const end=mesh.ends[j],id=ordinals[j];
    check(end>t&&end<=mesh.indices.length);
    const indices=mesh.indices.subarray(t,end);
    let lo=Infinity,hi=0;
    for(let i=0;i<indices.length;i++){
      const k=indices[i];lo=Math.min(lo,k);hi=Math.max(hi,k);
      indices[i]=k-v;
    }
    check(lo===v&&hi<mesh.positions.length/3);
    if(id>=0) {
      check(id<faces.length);
      const positions=mesh.positions.subarray(3*v,3*(hi+1));
      const normals=mesh.normals?.subarray(3*v,3*(hi+1))||null;
      const face={positions,normals,indices};
      if(faces[id])check(sameMesh(faces[id],face));
      else faces[id]=face;
    }
    v=hi+1;t=end;
  }
  check(t===mesh.indices.length&&v*3===mesh.positions.length);
}
function joinFaces(source,faces) {
  let v=0,t=0;
  for(const f of faces){
    check(f&&!!f.normals===!!source.normals);
    v+=f.positions.length;t+=f.indices.length;
  }
  const positions=new Float32Array(v),indices=new Uint32Array(t),normals=source.normals?new Float32Array(v):null;
  v=0;t=0;
  for(const f of faces){
    positions.set(f.positions,v);if(normals)normals.set(f.normals,v);
    for(const index of f.indices)indices[t++]=v/3+index;
    v+=f.positions.length;
  }
  return {name:source.name,color:source.color,positions,normals,indices};
}

// The supported perforated B-spline faces have genus zero. Confirm each
// source trim survived tessellation: one connected oriented surface, its
// Euler characteristic and exactly the declared number of boundary loops.
// Also used on previously empty single-face patches, each with one loop.
function validTrim(mesh,loops,points=null,guard=.02) {
  const {positions:p,indices:t,normals:n}=mesh;
  if(!p.length||!t.length||p.length>1200000||t.length>1200000)return false;
  if(points&&(t.length<30||t.length>300000||p.length<36||p.length>300000||!points.length||points.length>512))return false;
  const parent=new Int32Array(p.length/3).fill(-1),edges=new Map();
  let area=0,vertices=0,components=0;
  function root(v){
    if(parent[v]===-1){parent[v]=v;vertices++;components++;}
    while(v!==parent[v]){parent[v]=parent[parent[v]];v=parent[v];}
    return v;
  }
  for(let j=0;j<t.length;j+=3){
    for(let i=0;i<3;i++){
      const a=t[j+i],b=t[j+(i+1)%3];
      if(a===b)return false;
      const x=root(a),y=root(b);
      if(x!==y){parent[x]=y;components--;}
      const key=Math.min(a,b)*p.length+Math.max(a,b);
      if(!edges.has(key))edges.set(key,a);
      else if(edges.get(key)===b)edges.set(key,-1);
      else return false;
    }
    const a=3*t[j],b=3*t[j+1],c=3*t[j+2];
    const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2];
    const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2];
    const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u;
    if(!points&&n&&nx*n[a]+ny*n[a+1]+nz*n[a+2]<0)return false;
    const twiceArea=Math.hypot(nx,ny,nz);
    if(!(twiceArea>0))return false;
    area+=twiceArea;
  }
  if(!(area>1e-10&&Number.isFinite(area))||components!==1||vertices-edges.size+t.length/3!==2-loops)return false;
  const boundary=new Map();
  for(const [key,a] of edges){
    if(a<0)continue;
    if(boundary.has(a))return false;
    const lo=Math.floor(key/p.length),hi=key%p.length;
    boundary.set(a,a===lo?hi:lo);
  }
  let count=0;
  for(const first of boundary.keys()){
    let i=first;
    do{
      const next=boundary.get(i);
      if(next===undefined)return false;
      boundary.delete(i);i=next;
    }while(i!==first);
    count++;
  }
  if(count!==loops)return false;
  if(!points)return true;
  // Narrow trims may retain unused OCCT points. Verify original endpoints
  // against the point set and require a nearby triangle vertex as well.
  for(const [x,y,z] of points) {
    if(![x,y,z].every(Number.isFinite))return false;
    let best=Infinity,used=Infinity;
    for(let k=0;k<p.length;k+=3){
      const d=(p[k]-x)**2+(p[k+1]-y)**2+(p[k+2]-z)**2;
      best=Math.min(best,d);if(parent[k/3]!==-1)used=Math.min(used,d);
    }
    if(best>.02**2||used>guard**2)return false;
  }
  return true;
}
function withoutEnds(m) {
  return {name:m.name,color:m.color,positions:m.positions,normals:m.normals,indices:m.indices};
}

export function createStepMerger(plan){
  const {originalCount,plate,faceCounts}=plan;
  const meshes=new Array(originalCount),faces=new Array(faceCounts[plate]);
  const seen=new Set(),failed=new Map(),completed=new Set();
  let root=null,template=null,recovered=0,invalid=false;
  function accept(job,result) {
    check(!invalid);
    // A failed comparison may have occurred late in the final job. Never
    // permit a caller to finish a partially accepted or inconsistent set.
    invalid=true;
    const {items,kind,ordinals}=job;
    check(result.meshes.length===items.length&&!completed.has(job));
    completed.add(job);
    validateTree(result.root,job.solids.length,items.length);
    if(!root)root=result.root;
    else check(result.root.name===root.name&&result.root.children[0].name===root.children[0].name);
    const pending=[];
    for(let j=0;j<items.length;j++) {
      const id=items[j],m=result.meshes[j];
      check(m.name!==undefined&&m.color==null&&m.ends.length===(id===plate&&ordinals?ordinals.length:faceCounts[id]));
      if(kind==='retry'){
        if(!plan.patchIds.has(id))continue;
        check(failed.has(id)&&failed.get(id)===m.name&&!meshes[id]);
        if(validTrim(m,1,plan.endpoints(id),plan.retryGuard)){
          meshes[id]=withoutEnds(m);failed.delete(id);recovered++;
        }else pending.push(id);
        continue;
      }
      if(id===plate) {
        if(kind==='patch')continue; // placement context only
        if(template)check(template.name===m.name&&!!template.normals===!!m.normals&&template.color===m.color);
        else template=m;
        splitFaces(m,ordinals||Array.from({length:faces.length},(_,i)=>i),faces);
        continue;
      }
      if(plan.patchIds.has(id)){
        check(kind==='patch'&&!seen.has(id));seen.add(id);
        if(!m.indices.length){failed.set(id,m.name);pending.push(id);continue;}
      }else check(m.indices.length>0&&m.ends.every((e,k)=>e>(m.ends[k-1]||0)));
      if(meshes[id])check(sameMesh(meshes[id],m));
      else meshes[id]=withoutEnds(m);
    }
    invalid=false;
    return pending;
  }
  function finish(){
    check(!invalid&&root&&template&&seen.size===plan.patchIds.size&&plan.jobs.every(j=>completed.has(j)));
    for(const [id,loops] of plan.panelLoops||[])check(faces[id]&&validTrim(faces[id],loops));
    if(!meshes[plate])meshes[plate]=joinFaces(template,faces);
    const output=[],doc=root.children[0];
    const groups=doc.children.map(g=>({...g,meshes:[]}));
    for(let id=0;id<originalCount;id++){
      const mesh=meshes[id];
      if(!mesh){check(failed.has(id));continue;}
      groups[id<plan.solids?0:1].meshes.push(output.length);
      output.push(mesh);
    }
    return {type:'result',originalCount,skipped:failed.size,recovered,meshes:output,
      root:{...root,children:[{...doc,children:groups}]},
      parallel:{groups:plan.jobs.length,mode:plan.mode,recovered,skipped:failed.size}};
  }
  return {accept,finish};
}
