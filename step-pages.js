// Large catalogues stream from the local File. No OPFS or disk copy.
// The small LRU backs random reference lookups during branch extraction.
import {stepIndexer} from './step-sketch.js';
import {indexBranches} from './step-branch-core.js';
import {hashFile} from './step-cache.js';

const MiB=1048576;
export const maxPagedSize=2048*MiB;
export const usePageIndex=size=>size>=128*MiB;
export async function pageFile(file,progress,Reader=globalThis.FileReaderSync){
 ensure(file.size<=maxPagedSize,'按需打开限 2 GiB 以内的独立 STEP。');
 if(typeof Reader==='function'){
   const reader=new Reader();
   return indexInPages(file.size,(lo,hi)=>new Uint8Array(reader.readAsArrayBuffer(file.slice(lo,hi))),progress);
 }
 // Fallback for desktop workers without sync slices. Keep identical file
 // bindings so that one machine can reopen another machine's review.
 ensure(file.size<=640*MiB,'此浏览器缺少分段读取功能，请用新版桌面浏览器打开。');
 const data=new Uint8Array(await file.arrayBuffer());
 ensure(data.length===file.size);
 return indexInPages(file.size,(lo,hi)=>data.subarray(lo,hi),progress);
}
const PAGE=65536, OVERLAP=1536, CAP=640;
const BLOCK=8*MiB;
function ensure(ok,msg='未能完整分段读取原图，请确认本机文件未改变。'){if(!ok)throw Error(msg)}
const bank=()=>({saved:new Map(),slabs:[],endOfPart:0,used:0});

export class StepPages{
 constructor(size,read){
   ensure(Number.isSafeInteger(size)&&size>64&&size<=maxPagedSize,'按需打开限 2 GiB 以内的独立 STEP。');
   this.length=size;this.read=read;this.recent=new Map();
   this.lastPage=-1;this.lastChunk=null;
   this.reads=0;this.amount=0;
   Object.assign(this,bank());
   this.frames=bank();
 }
 get hot(){return this.saved.size+(this.frames?.saved.size||0)}
 get hotBytes(){return this.used+(this.frames?.used||0)}
 // Retain only assembly metadata and nearby coordinate records. Compact
 // copies share slabs and never pin the original input buffers.
 keep(at,b,s,e,extra=false){
   const n=e-s;
   if(n>65536)return;
   // Priority belongs to the original metadata set. Extra placement records
   // may use spare capacity only; abandon them if the main set needs it.
   if(this.hotBytes+n>48*MiB||this.hot>=560000){
     if(extra)return;
     this.frames=null;
     if(this.used+n>48*MiB||this.saved.size>=560000)return;
   }
   const target=extra?this.frames:this;
   if(!target)return;
   if(!target.block||target.endOfPart+n>target.block.length){
     target.block=new Uint8Array(MiB);target.slabs.push(target.block);target.endOfPart=0;
   }
   const start=target.endOfPart;target.endOfPart+=n;target.used+=n;
   target.block.set(b.subarray(s,e),start);
   target.saved.set(at,((target.slabs.length-1)*MiB+start)*65537+n);
 }
 fetch(lo,hi){
   const bytes=this.read(lo,hi);
   ensure(bytes instanceof Uint8Array&&bytes.length===hi-lo);
   this.reads++;this.amount+=bytes.length;
   // Abort rather than repeatedly reading arbitrary scattered data forever.
   ensure(this.amount<=this.length*14+256*MiB&&this.reads<=220000,'图纸关联过于分散，请改用分装配文件。');
   return bytes;
 }
 subarray(lo,hi){
   ensure(Number.isSafeInteger(lo)&&Number.isSafeInteger(hi)&&hi>lo&&lo>=0&&hi<=this.length);
   // Consecutive records frequently share the most recent page. Re-reading
   // that page leaves its LRU position unchanged and needs no map update.
   const base=Math.floor(lo/PAGE)*PAGE;
   if(base===this.lastPage&&hi-base<=this.lastChunk.length)
     return this.lastChunk.subarray(lo-base,hi-base);
   const main=this.saved.get(lo);
   const hit=main||this.frames?.saved.get(lo);
   if(hit&&hi-lo<=hit%65537){
     const address=Math.floor(hit/65537),start=address%MiB;
     const slabs=main?this.slabs:this.frames.slabs;
     return slabs[Math.floor(address/MiB)].subarray(start,start+hi-lo);
   }
   if(hi>base+PAGE+OVERLAP)return this.fetch(lo,hi);
   let chunk=this.recent.get(base);
   if(chunk)this.recent.delete(base);
   else{
     chunk=this.fetch(base,Math.min(this.length,base+PAGE+OVERLAP));
     if(this.recent.size>=CAP)this.recent.delete(this.recent.keys().next().value);
   }
   this.recent.set(base,chunk);
   this.lastPage=base;this.lastChunk=chunk;
   return chunk.subarray(lo-base,hi-base);
 }
 reset(){this.amount=0;this.reads=0}
}
// Return only a complete lexical record. A split quote or comment stays in the
// carry buffer and is parsed again along with the next block.
export function safeBoundary(b){
 let end=0;
 for(let i=0;i<b.length;i++){
   const c=b[i];
   if(c===59)end=i+1;
   else if(c===34||c===39){
     let j=b.indexOf(c,i+1);
     while(j>=0&&b[j+1]===c)j=b.indexOf(c,j+2);
     if(j<0)return end;
     i=j;
   }else if(c===47&&b[i+1]===42){
     let j=i+2;
     for(;j<b.length-1&&!(b[j]===42&&b[j+1]===47);j++);
     if(j>=b.length-1)return end;
     i=j+1;
   }
 }
 return end;
}
export async function indexInPages(size,read,progress=()=>{}){
 const memory=new StepPages(size,read);
 const parser=stepIndexer(memory);
 // Versioned file binding. For paged sources only, bind size, fixed 8 MiB
 // block size and ordered SHA-256 digests. This is not the flat file hash.
 const hashes=['Caiheng STEP pages v1',String(BLOCK),String(size)];
 let tail=null,scratch=null,consumed=0;
 for(let pos=0;pos<size;pos+=BLOCK){
   const stop=Math.min(pos+BLOCK,size);
   const block=memory.fetch(pos,stop);
   const digest=hashFile(block).catch(()=>null);
   let chunk=block;
   if(tail){
     // Consume is synchronous and stores only offsets or compact copies.
     // Reuse the join buffer; the block being hashed is never modified.
     const needed=tail.length+block.length;
     if(!scratch||scratch.length<needed)scratch=new Uint8Array(Math.max(BLOCK+PAGE,needed));
     chunk=scratch.subarray(0,needed);
     chunk.set(tail);chunk.set(block,tail.length);tail=null;
   }
   const split=parser.consume(chunk,consumed,stop!==size);
   consumed+=split;
   if(split<chunk.length){
     ensure(chunk.length-split<=BLOCK,'图纸存在超长记录，建议按子装配导出 STEP。');
     // A custom read callback may reuse its output on the next fetch.
     tail=new Uint8Array(chunk.subarray(split));
   }
   const value=await digest;
   ensure(value,'无法核对版本，请从离线启动程序打开。');
   hashes.push(value);
   progress(stop,size);
 }
 ensure(!tail&&consumed===size);
 const hash=await hashFile(new TextEncoder().encode(hashes.join('\n')));
 const db=parser.finish();
 const result=indexBranches(memory,db);
 const {reads,amount}=memory;
 return {catalog:{...result.catalog,paged:true,declarations:db.count},hash,reads,amount,hot:memory.hot,hotBytes:memory.hotBytes,
   subset(...args){memory.reset();return result.subset(...args)}};
}
