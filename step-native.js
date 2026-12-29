// Binary stream from the adjacent, loopback-only launcher. Never send a drawing
// to a different origin, even when a copy of the page is hosted elsewhere.
const path='/.caiheng-step';
const header={'X-Caiheng-Step':'1'};
const phases={read:'读取 STEP 文件结构',transfer:'还原装配关系',wire:'绘制三维边线',repair:'计算曲面和边界',mesh:'生成着色网格',retry:'补算缺失曲面',pack:'整理零件和装配坐标'};
const errorCodes={
  EXTERNAL:'图纸引用外部文件。请从原 CAD 导出一个包含全部子件的 STEP，离线查看器不会访问外部路径。',
  NO_FACES:'没有可着色的面，请检查文件是否只含草图或曲线。',
  LIMIT:'图纸超过本机解析限额，请拆分成子装配后分别打开。',
  FORMAT:'未识别到完整 STEP 文件。',
  EMPTY:'图纸没有有效数据。'
};
const bad=()=>new Error('本地解析数据不完整');
const safe=(v,hi)=>Number.isSafeInteger(v)&&v>=0&&v<=hi;
export function nativeHost(location=globalThis.location) {
  return location?.protocol==='http:'&&location.hostname==='127.0.0.1'&&!!location.port;
}
let capability;
export function hasNative() {
  if(!nativeHost())return Promise.resolve(false);
  return capability??=(async()=>{
    try{
      const r=await fetch(path,{headers:header,method:'HEAD',mode:'same-origin',cache:'no-store',redirect:'error'});
      return r.status===204&&r.headers.get('X-Caiheng-Step')==='1';
    }catch{return false}
  })();
}
function assertMesh(data,bytes) {
  const meshes=data?.meshes;
  if(!Array.isArray(meshes)||!meshes.length||!data.native||meshes.length>80000||
      data.engine!=='occt79.2'||data.originalCount!==meshes.length+data.skipped||!safe(data.skipped,80000))throw bad();
  const used=new Set();let count=0,unique=0;
  function tree(node,depth) {
    if(!node||depth>98||++count>120001||typeof node.name!=='string'||
       !Array.isArray(node.meshes)||!Array.isArray(node.children))throw bad();
    if(node.matrix&&(!Array.isArray(node.matrix)||node.matrix.length!==16||!node.matrix.every(Number.isFinite)))throw bad();
    for(const i of node.meshes){if(!safe(i,meshes.length-1)||++unique>120000)throw bad();used.add(i)}
    for(const c of node.children)tree(c,depth+1);
  }
  tree(data.root,0);if(used.size!==meshes.length)throw bad();
  let at=0;
  for(const part of meshes){
    const {xyz,index,cad}=part;
    if(!safe(xyz,130e6)||!safe(index,130e6)||xyz<9||index<3||xyz%3||index%3||
       !['solid','surface'].includes(cad?.kind)||!safe(cad.faces,750000)||!safe(cad.missing,cad.faces)||
       at+(xyz+index)*4>bytes.byteLength)throw bad();
    // No integral is usable until it is present in a validated quantity frame.
    delete cad.volume;delete cad.error;
    cad.pending=cad.kind==='solid';
    part.positions=new Float32Array(bytes,at,xyz);at+=xyz*4;
    part.indices=new Uint32Array(bytes,at,index);at+=index*4;
    for(let k=0;k<xyz;k++)if(!Number.isFinite(part.positions[k]))throw bad();
    for(let k=0;k<index;k++)if(part.indices[k]>=xyz/3)throw bad();
    delete part.xyz;delete part.index;
  }
  if(at!==bytes.byteLength)throw bad();
}
const limits=[0,65536,48<<20,32<<20,512<<20,128,16<<20,16<<20];
async function frames(input){
  const reader=input.getReader();
  let buf=new Uint8Array(0),offset=0;
  async function read(n){
    const result=new Uint8Array(n);let at=0;
    while(at<n){
      if(offset>=buf.length){
        const chunk=await reader.read();
        if(chunk.done)throw bad();
        buf=chunk.value;offset=0;
      }
      const take=Math.min(n-at,buf.length-offset);
      result.set(buf.subarray(offset,offset+take),at);
      offset+=take;at+=take;
    }
    return result;
  }
  return {
    async next(){
      const h=new DataView((await read(12)).buffer);
      const k=h.getUint32(4,true),n=h.getUint32(8,true);
      if(h.getUint32(0,true)!==0x32534843||!limits[k]||n<1||n>limits[k])throw bad();
      return [k,await read(n)];
    },
    async close(){
      buf=new Uint8Array(0);
      try{await reader.cancel()}catch{}finally{reader.releaseLock()}
    }
  };
}
const text=bytes=>new TextDecoder().decode(bytes);
const json=bytes=>JSON.parse(text(bytes));
export async function decodeNative(input,{signal,onProgress=()=>{},onPreview=()=>{},onChecked=()=>{}}={}) {
  const stream=await frames(input);
  const times={};let meta,preview=null;
  try{
    for(let i=0;i<32;i++){
      signal?.throwIfAborted();
      const [kind,b]=await stream.next();
      if(kind===5){
        const code=text(b);
        if(Object.hasOwn(errorCodes,code))throw Object.assign(Error(errorCodes[code]),{terminal:true});
        throw bad();
      }
      if(kind===1){
        const e=json(b);
        if(!Object.hasOwn(phases,e.phase)||!Number.isFinite(e.ms))throw bad();
        times[e.phase]=e.ms;
        if(e.phase==='wire')preview=e;
        onProgress(phases[e.phase]+(e.bodies?' · '+e.bodies.toLocaleString('zh-CN')+' 个几何体':''));
      }else if(kind===2&&preview&&!meta){
        if(b.byteLength%24)throw bad();
        const vertices=new Float32Array(b.buffer);
        for(let k=0;k<vertices.length;k++)if(!Number.isFinite(vertices[k]))throw bad();
        onPreview(vertices,preview);
      }else if(kind===3&&!meta)meta=json(b);
      else if(kind===4&&meta){
        assertMesh(meta,b.buffer);
        meta.native.times=times;meta.type='result';
        const result=meta;
        result.settled=(async()=>{
          let ok=false;
          try{
            let earlier=null;
            for(let seq=0;seq<2;++seq){
              const [type,payload]=await stream.next();
              signal?.throwIfAborted();
              if(type!==6&&(type!==7||seq!==0))throw bad();
              const {items,ms}=json(payload);
              if(!Array.isArray(items)||!Number.isFinite(ms)||ms<0||items.length>result.meshes.length)throw bad();
              const seen=new Map();
              for(const [idx,v,err] of items){
                const c=result.meshes[idx]?.cad;
                if(!safe(idx,result.meshes.length-1)||seen.has(idx)||c?.kind!=='solid'||c.missing||
                   !Number.isFinite(v)||v<=0||!Number.isFinite(err)||err<0)throw bad();
                seen.set(idx,[v,err]);
              }
              // Frame 7 is an optional subset. Frame 6 repeats those exact
              // values as well as any subsequently completed solids.
              if(earlier)for(const [idx,[v,err]] of earlier){
                const pair=seen.get(idx);
                if(!pair||pair[0]!==v||pair[1]!==err)throw bad();
              }
              for(const [idx,v,err] of items)Object.assign(result.meshes[idx].cad,{volume:v,error:err,pending:false});
              result.native.integrated=items.length;
              if(type===6){result.native.total=ms;ok=true;break}
              earlier=seen;
              result.native.early={count:items.length,ms};
              try{onChecked(result.native.early)}catch{}
            }
          }catch{
            result.native.incomplete=true;
            // A conflict or truncated final frame invalidates provisional values.
            for(const {cad} of result.meshes){delete cad.volume;delete cad.error}
            result.native.integrated=0;
          }
          finally{for(const mesh of result.meshes)mesh.cad.pending=false;result.native.pending=false;await stream.close()}
          return ok;
        })();
        return result;
      }else throw bad();
    }
    throw bad();
  }catch(error){await stream.close();throw error}
}
export async function readNative(buffer,{signal,onProgress=()=>{},detail,full=false,onPreview,onChecked,light=false,allEdges=false}={}){
  const size=buffer.byteLength??buffer.size;
  if(!safe(size,640*1024*1024)){
    if(full)throw new Error('本机完整解析限 640 MiB，可拆分为子装配后重试。');
    return null;
  }
  if(!nativeHost()||!await hasNative()){
    if(full)throw new Error('未能连接本机内核，请从离线启动程序重新打开。');
    return null;
  }
  signal?.throwIfAborted();
  for(const mode of (full?['full']:['normal','robust'])){
    try{
      const profile=detail?(mode==='normal'?'fine':mode+'-fine'):mode;
      const r=await fetch(path,{method:'POST',headers:{...header,'Content-Type':'application/octet-stream',
        'X-Caiheng-Early':'1','X-Caiheng-Detail':profile,'X-Caiheng-Preview':onPreview&&(allEdges||size>=1_500_000)?'1':'0',
        'X-Caiheng-Light':light?'1':'0'},mode:'same-origin',redirect:'error',cache:'no-store',
        credentials:'omit',body:buffer,signal});
      if(r.status===413)throw Object.assign(new Error('图纸超出当前内核的大小限制，请拆分装配或重新启动新版查看器。'),{terminal:true});
      if(r.status===503||r.status===404){
        if(full||size>384*1024*1024)throw Object.assign(new Error(r.status===503?'本机内核正忙，请稍后重试完整解析。':'本机内核不可用，请确认使用了完整模式并检查本机引擎。'),{terminal:true});
        onProgress('本机内核暂不可用，正在改用浏览器解析');
        return null;
      }
      if(!r.ok||r.headers.get('X-Caiheng-Step')!=='1')throw bad();
      const result=await decodeNative(r.body,{onProgress,onPreview,onChecked,signal});
      const digest=r.headers.get('X-Caiheng-Source');
      if(/^[0-9a-f]{64}$/.test(digest))result.sourceHash=digest;
      result.native.fallback=mode==='robust';
      return result;
    }catch(e){
      signal?.throwIfAborted();if(e.terminal)throw e;
      if(mode==='normal')onProgress('本机快速解析未完成，正在改用兼容算法');
    }
  }
  if(size>384*1024*1024)throw new Error('本机解析未完成，建议先将超大装配分为几个子装配再打开。');
  if(full)throw new Error('本机完整解析未完成，可改用浏览器模式打开。');
  onProgress('本机内核未能生成完整结果，正在改用浏览器解析');
  return null;
}
