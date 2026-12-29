// Dedicated classic worker: the bundled OCCT glue uses importScripts and
// resolves its WebAssembly file relative to this worker. No CDN requests.
importScripts('./vendor/occt/occt-import-js.js');
let library;
self.onmessage=async({data})=>{
  try{
    if(!library)library=Promise.all([
      occtimportjs({locateFile:name=>new URL('./vendor/occt/'+name,self.location.href).href,
        print:()=>{},printErr:()=>{}}),
      import('./step-parallel-merge.js')
    ]);
    const [occt,{packStepChunk,buffersOf}]=await library;
    const raw=occt.ReadStepFile(new Uint8Array(data.buffer),data.params);
    const result=packStepChunk(raw,data.solids,data.total);
    self.postMessage({type:'chunk',result},buffersOf(result));
  } catch {
    self.postMessage({type:'fallback'});
  }
};
