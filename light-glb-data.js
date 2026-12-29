// Minimal self-contained GLB 2.0 writer. Only explicitly constructed accessors,
// mesh primitives, PBR color factors and nodes are ever serialized.
const MiB=1048576;
const limited='超出轻量图导出的内存或文件大小预算，请只选必要的零件或分批导出。';
const fail=message=>{throw Error(message);};
const nextFrame=()=>globalThis.scheduler?.yield?.()??new Promise(resolve=>setTimeout(resolve,0));
export function lightJob(size,{signal,progress=()=>{},lowMemory=(globalThis.navigator?.deviceMemory||8)<=4,
  maxBytes=Infinity,yieldControl=nextFrame}={}){
  if(!size)fail('请至少选择一个零件。');
  if(size>(lowMemory?25000:85000))fail('本次零件太多，请分批导出。');
  const allowance=(lowMemory?148:384)*MiB;
  const limit=Math.min(maxBytes,(lowMemory?60:160)*MiB);
  const meta=(lowMemory?18:48)*MiB;
  const memory=size*1600;
  const start=performance.now();
  let resume=start+8,stamp=-Infinity,phase='',done=0;
  const job={
    size,signal,limit,allowance,meta,start,memory,bytes:0,transformed:0,vertices:0,triangles:0,maxError:0,
    check(){
      if(signal?.aborted)throw new DOMException('已取消导出','AbortError');
    },
    changed(name,value=done){
      job.check();
      const now=performance.now();
      if(name!==phase||now-stamp>=100||value===size){
        phase=name;stamp=now;
        progress({phase,done:value,total:size,bytes:job.bytes,elapsed:now-start});
        job.check();
      }
      done=value;
    },
    due(){job.check();return performance.now()>=resume;},
    async pause(){
      job.changed(phase);await yieldControl();job.check();resume=performance.now()+8;
    },
    guard(extra){
      if(!Number.isSafeInteger(extra)||extra<0||job.bytes+extra+memory>allowance)fail(limited);
    },
    add(n){
      if(job.bytes+n>limit)fail(limited);
      job.guard(n);job.bytes+=n;
    },
    work(n){
      job.transformed+=n;
      if(job.transformed>(lowMemory?60000000:240000000))
        fail('需分别换算的零件方向较多，请按子组件分批导出。');
    }
  };
  job.check();
  if(new Uint8Array(new Uint16Array([1]).buffer)[0]!==1)fail('当前设备无法直接生成小端序 GLB。');
  return job;
}

const aligned=n=>(4-n%4)%4;
function header(...fields) {
  const data=new Uint8Array(4*fields.length),dv=new DataView(data.buffer);
  fields.forEach((v,i)=>dv.setUint32(4*i,v,true));
  return data;
}
async function byteKey(view,job) {
  // Bucketing only. Equality always requires a subsequent full byte comparison.
  const words=new Uint32Array(view.buffer,view.byteOffset,Math.floor(view.byteLength/4));
  let h=0x811c9dc5;
  for(let i=0;i<words.length;i++){
    h=Math.imul(h^words[i],16777619);
    if(!(i&65535)&&job.due())await job.pause();
  }
  const bytes=new Uint8Array(view.buffer,view.byteOffset,view.byteLength);
  for(let i=words.length*4;i<bytes.length;i++)h=Math.imul(h^bytes[i],16777619);
  return view.byteLength+'.'+(h>>>0);
}
async function identical(a,b,job) {
  if(a.length!==b.length||a.constructor!==b.constructor)return false;
  for(let j=0;j<a.length;j++) {
    if(!Object.is(a[j],b[j]))return false;
    if(!(j&65535)&&job.due())await job.pause();
  }
  return true;
}

// Incremental JSON avoids a large assembly blocking the UI in a single
// JSON.stringify call. No object belonging to the user's scene enters here.
async function jsonChunks(doc,job) {
  const encoder=new TextEncoder(),chunks=[];
  let bytes=0,text='{';
  function flush(){
    const block=encoder.encode(text);
    bytes+=block.byteLength;
    if(bytes>job.meta||bytes+job.bytes>job.limit)fail(limited);
    job.guard(2*bytes);chunks.push(block);text='';
  }
  let comma='';
  for(const [name,value] of Object.entries(doc)){
    text+=comma+JSON.stringify(name)+':';comma=',';
    if(!Array.isArray(value)){text+=JSON.stringify(value);continue;}
    text+='[';
    for(let j=0;j<value.length;j++){
      text+=(j?',':'')+JSON.stringify(value[j]);
      if(text.length>128*1024)flush();
      if(!(j&511)&&job.due())await job.pause();
    }
    text+=']';
  }
  text+='}';flush();
  const pad=aligned(bytes);
  if(pad)chunks.push(new Uint8Array(pad).fill(32));
  return {chunks,bytes:bytes+pad};
}
export function lightWriter(job) {
  const nodes=new Array(job.size),meshes=[],materials=[],bufferViews=[],accessors=[],views=[];
  const lookup=new Map(),meshLookup=new Map(),materialLookup=new Map(),shapes=new Set();
  async function accessor(data,role,min,max) {
    const isIndex=role==='indices';
    const componentType=isIndex?(data instanceof Uint16Array?5123:5125):5126;
    const key=role+'.'+componentType+'.'+await byteKey(data,job);
    let group=lookup.get(key);
    if(!group){group=[];lookup.set(key,group);}
    for(const candidate of group)if(await identical(views[candidate],data,job))return candidate;
    const id=views.length;
    const info={bufferView:id,componentType,count:data.length/(isIndex?1:3),type:isIndex?'SCALAR':'VEC3'};
    if(min){info.min=min;info.max=max;}
    const byteLength=data.byteLength,byteOffset=job.bytes;
    job.add(byteLength+aligned(byteLength));
    bufferViews.push({buffer:0,byteOffset,byteLength,target:isIndex?34963:34962});
    accessors.push(info);views.push(data);group.push(id);
    return id;
  }
  function mesh(position,normal,index,color) {
    const tint=color.join(',');
    let material=materialLookup.get(tint);
    if(material===undefined){
      material=materials.length;
      materials.push({doubleSided:true,pbrMetallicRoughness:{
        baseColorFactor:[color[0],color[1],color[2],1],metallicFactor:0,roughnessFactor:.68
      }});
      materialLookup.set(tint,material);
    }
    const shape=position+'/'+index;
    shapes.add(shape);
    const key=shape+'/'+normal+'/'+material;
    let id=meshLookup.get(key);
    if(id===undefined){
      const attributes={POSITION:position};
      if(normal!=null)attributes.NORMAL=normal;
      const primitive={attributes,material,mode:4};
      if(index!=null)primitive.indices=index;
      id=meshes.length;
      meshes.push({primitives:[primitive]});
      meshLookup.set(key,id);
    }
    return id;
  }
  async function finish(){
    if(!views.length||!meshes.length||nodes.includes(undefined))fail('没有完整的可导出几何。');
    const sceneNodes=Array.from({length:nodes.length},(_,i)=>i);
    const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:sceneNodes}],nodes,meshes,materials,
      accessors,bufferViews,buffers:[{byteLength:job.bytes}]};
    job.changed('写入装配位置与配色',nodes.length);
    const json=await jsonChunks(doc,job);
    const length=28+json.bytes+job.bytes;
    if(length>job.limit||length>=4294967296)fail(limited);
    job.guard(json.bytes*2+job.bytes);
    const chunks=[header(0x46546c67,2,length,json.bytes,0x4e4f534a),
      ...json.chunks,header(job.bytes,0x004e4942)];
    job.changed('封装本地 GLB');
    // Make short, owned snapshots. The provided views were constructed
    // specifically for output. Never pass a source geometry buffer to Blob.
    let page=[],size=0;
    function flush(){
      if(!size)return;
      chunks.push(new Blob(page));page=[];size=0;
    }
    for(let i=0;i<views.length;i++){
      const view=views[i],bytes=new Uint8Array(view.buffer,view.byteOffset,view.byteLength);
      for(let k=0;k<bytes.byteLength;k+=4*MiB) {
        const block=bytes.subarray(k,Math.min(k+4*MiB,bytes.byteLength));
        if(page.length>=512||size+block.byteLength>4*MiB)flush();
        page.push(block);size+=block.byteLength;
        if(job.due())await job.pause();
      }
      const pad=aligned(bytes.byteLength);
      if(pad){page.push(new Uint8Array(pad));size+=pad;}
      views[i]=null;
    }
    flush();
    job.check();
    const blob=new Blob(chunks,{type:'model/gltf-binary'});
    if(blob.size!==length)fail('GLB 长度检查未通过，已取消导出。');
    return {blob,stats:{parts:nodes.length,unique:shapes.size,meshes:meshes.length,materials:materials.length,
      topologies:accessors.filter(x=>x.type==='SCALAR').length,vertices:accessors.reduce((s,a,i)=>
        s+(bufferViews[i].target===34962&&a.min?a.count:0),0),triangles:job.triangles,bytes:length,
      maxError:job.maxError,elapsed:performance.now()-job.start}};
  }
  return {nodes,accessor,mesh,finish};
}
