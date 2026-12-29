// Shared local decoder for both a dedicated worker and the in-page fallback.
// Jobs contain only a browser File chosen by the user and its checked table.
// There are no persistent caches or remote conversion services here.
import {readNative,block,savedProperties} from './creo-native.js';
import {BODY_LIMIT,curveExtrema,compareBodyOutline,readBodyOutline} from './creo-outline.js';
import {readOL} from './creo-geometry.js';

export async function readCreoJob(job,signal){
  const {file,type,info}=job;
  signal?.throwIfAborted();
  if(job.kind==='header')return await readNative(file);
  if(job.kind!=='geometry')throw Error('未识别原件读取任务。');
  const options={coarse:!!job.coarse,maxSegments:job.maxSegments,signal};
  const hasDisplay=type!=='ol' && info.index.has('CGFPersistTable');
  const hasFaces=type==='prt' && info.index.get('VisibGeom')?.decoded<=1048576 && job.faces!==false;
  const inspect=hasDisplay && type==='prt' && info.build==='12.4.0.0' &&
    info.index.get('VisibGeom')?.decoded<=BODY_LIMIT && info.index.get('VisibGeom')?.check &&
    info.index.get('CGFPersistTable')?.check && info.index.get('ND:0:UnitSystemDef_L03:1')?.check && job.faces!==false;
  const trace=inspect?curveExtrema():null;
  if(type==='ol' && file.size>48*1048576)throw Error('该 OL 文件超出当前预览容量。');
  const conics=hasFaces?new Map():null;
  const [bytes,raw,mod]=await Promise.all([
    type==='ol'?file.arrayBuffer().then(b=>new Uint8Array(b)):
      hasDisplay?block(file,info.index,'CGFPersistTable'):null,
    hasFaces?block(file,info.index,'VisibGeom'):inspect?block(file,info.index,'VisibGeom').catch(()=>null):null,
    hasFaces?import('./creo-faces.js'):null
  ]);
  if(hasDisplay && !bytes)throw Error('显示记录未通过完整性核对。');
  signal?.throwIfAborted();
  const g=bytes?await readOL(bytes,{...options,conics,trace}):{positions:new Float32Array(),ranges:new Uint32Array([0]),
    kinds:new Uint8Array(),circles:new Float32Array(),faces:new Float32Array(),edges:0,segments:0,triangles:0};
  if(hasFaces && !raw)g.rejected='section-integrity';
  if(type==='prt' && info.index.get('VisibGeom')?.decoded>1048576 && job.faces!==false)g.rejected='face-limit';
  if(raw && hasFaces){
    signal?.throwIfAborted();
    const compact=!!(job.compact && options.coarse);
    let built=mod.buildNativeFaces(raw,info,g,{...options,conics,compact});
    if(compact && !built.solid)
      built=mod.buildNativeFaces(raw,info,g,{...options,conics});
    else if(compact)built.solid.optimized=true;
    if(job.revolution && inspect && !options.coarse && !compact && !info.validation &&
       built.rejected==='mixed-family' && info.units?.mm===1 && !info.units.conflictingLength &&
       !info.units.conflictingMass && !g.triangles && !g.skipped && g.edges>0){
      try{
        const {reconstructTurn}=await import('./creo-revolved.js');
        signal?.throwIfAborted();
        const checked=reconstructTurn(raw,info,g,conics);
        if(checked && !(await savedProperties(file,info)).mass)built=checked;
        signal?.throwIfAborted();
      }catch{signal?.throwIfAborted()} // Leave the original wire and reason intact.
    }
    if(built.faces){
      g.faces=built.faces;g.solid=built.solid;g.triangles=g.faces.length/9;
    }
    if(built.rejected)g.rejected=built.rejected;
  }
  if(inspect && raw && g.segments){
    const outline=compareBodyOutline(readBodyOutline(raw,info),g,trace);
    if(outline)g.outline=outline;
  }
  return g.segments||g.triangles?g:null;
}

