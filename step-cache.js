// The UI opts in per browser. No input STEP file, directory, or network request
// is stored. The cached mesh still contains model geometry and component names.
const NAME = 'caiheng.step-mesh.public.v1';
const SCHEMA = 'occt-0.0.23/mm/v3';
const MAX_COUNT = 3, MAX_BYTES = 300_000_000;
const tooLarge = () => new Error('本图网格超过 300 MB，未加入快开缓存。');
const unsupported = () => new Error('当前浏览器无法使用本机快开缓存，可继续直接打开图纸。');
const invalid = () => new Error('本机快开数据不完整，请按原图重新解析。');
const arrays = new Map([Float32Array, Uint32Array, Uint16Array, Uint8Array, Float64Array, Int32Array].map(T=>[T.name,T]));

export async function hashFile(buffer) {
  if (!globalThis.crypto?.subtle) throw new Error('浏览器不支持本地图纸指纹，请使用本机启动器打开。');
  const bytes = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',buffer));
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
function validKey(hash) {
  if (typeof hash !== 'string' || !/^(?:(?:std|fine)\.\d+\.)?[0-9a-f]{64}$/.test(hash)) throw new Error('图纸指纹无效，已跳过快开。');
}
function translate(e) {
  switch(e?.name) {
    case 'QuotaExceededError': return new Error('浏览器本地空间不足，未写入快开。可清空缓存后重试。');
    case 'SecurityError': case 'InvalidStateError': case 'NotAllowedError': case 'NotSupportedError': return unsupported();
    case 'Error': return e;
    default: return new Error('本机快开缓存操作失败，仍可直接使用原文件。');
  }
}

function connect() {
  return new Promise((resolve,reject)=>{
    let request;
    try {
      if (!globalThis.indexedDB) return reject(unsupported());
      request=globalThis.indexedDB.open(NAME,1);
    } catch (e) { reject(translate(e)); return; }
    let done=false;
    const fail=e=>{ if(!done){done=true;clearTimeout(timer);reject(e);} };
    const timer=setTimeout(()=>fail(new Error('本机缓存响应超时，已跳过快开。')),5000);
    request.onupgradeneeded=()=>{
      const db=request.result;
      db.createObjectStore('index',{keyPath:'hash'});
      db.createObjectStore('mesh');
    };
    request.onerror=()=>fail(translate(request.error));
    request.onblocked=()=>fail(new Error('其他窗口正在使用旧版快开缓存，请关闭后重试。'));
    request.onsuccess=()=>{
      const db=request.result;
      if(done){db.close();return;}
      done=true;clearTimeout(timer);
      db.onversionchange=()=>db.close();
      resolve(db);
    };
  });
}

// Index and payload mutations commit or roll back together. Only three tiny
// index records are read to update recency or plan eviction across tabs.
async function run(mode,action) {
  const db=await connect();
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(['index','mesh'],mode);
      const index=tx.objectStore('index'), mesh=tx.objectStore('mesh');
      let answer, error;
      tx.oncomplete=()=>resolve(answer);
      tx.onerror=e=>{error??=e.target.error;};
      tx.onabort=()=>reject(translate(error||tx.error));
      const query=index.getAll();
      query.onsuccess=()=>{
        try {
          const entries=query.result;
          const drop=key=>{index.delete(key);mesh.delete(key);};
          const tick=entries.reduce((last,x)=>Math.max(last,x.last||0),0)+1;
          action({index,mesh,entries,drop,tick,reply:v=>{answer=v;}});
        } catch(e) {
          error=e;
          tx.abort();
        }
      };
    });
  } catch(e) { throw translate(e); }
  finally { db.close(); }
}

function meshCounts({meshes, skipped=0, originalCount=meshes.length+skipped}) {
  if (!Number.isSafeInteger(skipped) || skipped < 0 || !Number.isSafeInteger(originalCount) ||
      originalCount - skipped !== meshes.length) throw invalid();
  return {skipped, originalCount};
}

// Blob-backed binary data avoids IndexedDB's per-record structured-clone
// limits on large arrays. The JSON footer holds the hierarchy and offsets,
// never a list of millions of decimal vertex coordinates.
function encode(result) {
  if(!Array.isArray(result?.meshes)||!result.meshes.length) throw invalid();
  const counts=meshCounts(result);
  let size=0;
  const chunks=[], meshes=[];
  for(const source of result.meshes) {
    const fields=[], properties={};
    for(const [name,value] of Object.entries(source)) {
      if(!ArrayBuffer.isView(value)) { properties[name]=value; continue; }
      const T=arrays.get(value.constructor.name);
      if(!T) throw invalid();
      const padding=(T.BYTES_PER_ELEMENT-size%T.BYTES_PER_ELEMENT)%T.BYTES_PER_ELEMENT;
      if(padding){chunks.push(new Uint8Array(padding));size+=padding;}
      fields.push([name,T.name,size,value.length]);
      chunks.push(value);
      size+=value.byteLength;
      if(size>MAX_BYTES) throw tooLarge();
    }
    meshes.push({fields,properties});
  }
  const metadata=new TextEncoder().encode(JSON.stringify({root:result.root,meshes,inventory:result.inventory,engine:result.engine,native:result.native,parallel:result.parallel,...counts}));
  if(size+metadata.byteLength+4>MAX_BYTES) throw tooLarge();
  const footer=new DataView(new ArrayBuffer(4));
  footer.setUint32(0,metadata.byteLength,true);
  chunks.push(metadata,footer);
  return new Blob(chunks,{type:'application/octet-stream'});
}
async function decode(blob) {
  if(!blob || blob.size<4 || blob.size>MAX_BYTES) throw invalid();
  const buffer=await blob.arrayBuffer(), n=buffer.byteLength;
  const metaLength=new DataView(buffer).getUint32(n-4,true);
  const payloadLength=n-4-metaLength;
  if(payloadLength<1 || metaLength<2) throw invalid();
  const data=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,payloadLength,metaLength)));
  if(!Array.isArray(data.meshes)||!data.meshes.length) throw invalid();
  const counts=meshCounts(data);
  const meshes=data.meshes.map(({fields,properties})=>{
    const m={...properties};
    for (const [key,type,offset,count] of fields) {
      const T=arrays.get(type);
      if(!T || !Number.isSafeInteger(offset) || !Number.isSafeInteger(count) || count<0 || offset<0 ||
          offset+T.BYTES_PER_ELEMENT*count>payloadLength || key==='__proto__') throw invalid();
      m[key]=new T(buffer,offset,count);
    }
    if(!(m.positions instanceof Float32Array) || !m.positions.length || m.positions.length%3 ||
        !(m.indices instanceof Uint32Array || m.indices instanceof Uint16Array || m.indices instanceof Uint8Array) ||
        !m.indices.length || m.indices.length%3 || (m.normals &&
          (!(m.normals instanceof Float32Array) || m.normals.length!==m.positions.length))) throw invalid();
    // Reject malformed cached data here so the caller can still parse the STEP.
    const {positions,indices,normals}=m, vertices=positions.length/3;
    for(let i=0;i<positions.length;i++) if(!Number.isFinite(positions[i])) throw invalid();
    for(let i=0;i<indices.length;i++) if(indices[i]>=vertices) throw invalid();
    if(normals)for(let i=0;i<normals.length;i++) if(!Number.isFinite(normals[i])) throw invalid();
    return m;
  });
  const inventory=data.inventory;
  if(inventory&&!['solid','open','closed','surfaces','assembly'].every(k=>Number.isSafeInteger(inventory[k])&&inventory[k]>=0))throw invalid();
  return {type:'result',root:data.root,meshes,inventory,...counts,...(data.engine?{engine:data.engine}:{}),...(data.native?{native:data.native}:{}),...(data.parallel?{parallel:data.parallel}:{})};
}
export async function readCache(hash) {
  validKey(hash);
  const saved=await run('readwrite',({index,mesh,entries,drop,tick,reply})=>{
    const record=entries.find(x=>x.hash===hash);
    if(!record) return;
    if(record.schema!==SCHEMA){drop(hash);return;}
    index.put({...record,last:tick});
    const query=mesh.get(hash);
    query.onsuccess=()=>reply({blob:query.result,bytes:record.bytes,tick});
  });
  if(!saved) return null;
  try {
    if(saved.blob?.size!==saved.bytes) throw invalid();
    return await decode(saved.blob);
  } catch {
    // Do not remove a newer copy written while decoding the previous record.
    await run('readwrite',({entries,drop})=>{
      if(entries.find(x=>x.hash===hash)?.last===saved.tick) drop(hash);
    }).catch(()=>{});
    throw invalid();
  }
}
let generation=0;
export const cacheGeneration=()=>generation;
export async function writeCache(hash,name,result,ticket=generation) {
  validKey(hash);
  // Avoid building a large Blob when the browser has disabled storage.
  try{if(!globalThis.indexedDB)throw unsupported()}catch(e){throw translate(e)}
  const blob=encode(result);
  return run('readwrite',({index,mesh,entries,drop,tick,reply})=>{
    if(ticket!==generation){reply(false);return;}
    const keep=entries.filter(e=>e.hash!==hash && e.schema===SCHEMA).sort((a,b)=>b.last-a.last);
    for(const old of entries) if(old.schema!==SCHEMA) drop(old.hash);
    let bytes=keep.reduce((n,entry)=>n+entry.bytes,blob.size);
    while(keep.length>=MAX_COUNT || bytes>MAX_BYTES){
      const oldest=keep.pop();
      drop(oldest.hash);
      bytes-=oldest.bytes;
    }
    mesh.put(blob,hash);
    index.put({hash,name:String(name||'').slice(0,512),bytes:blob.size,schema:SCHEMA,last:tick});
    reply(true);
  });
}
export async function cacheInfo() {
  return run('readonly',({entries,reply})=>reply({count:entries.length,bytes:entries.reduce((n,x)=>n+x.bytes,0)}));
}
export async function clearCache() {
  generation++;
  return run('readwrite',({index,mesh,reply})=>{index.clear();mesh.clear();reply(true);});
}
