import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {DRACOLoader} from 'three/addons/loaders/DRACOLoader.js';
import {readStep,createStepScene,validateGlb,referencedGeometry,disposeModel} from './model-import.js';
import {readCache,writeCache,hashFile,cacheGeneration} from './step-cache.js';
import {notify} from './ui.js';
import {inventoryStep} from './step-summary.js';
import {beginOutline} from './step-preview.js';
import {backgroundMetadata} from './step-metadata.js';
import {hasNative,readNative} from './step-native.js';
import {tryParallelStep,stepWorkerCount} from './step-parallel.js';
import {looksLikeFlatStep} from './step-parallel-split.js';
const draco=new DRACOLoader().setDecoderPath('./vendor/three/examples/jsm/libs/draco/gltf/').setWorkerLimit(Math.max(1,Math.min(5,(navigator.hardwareConcurrency||4)-1)));
const loader=new GLTFLoader().setDRACOLoader(draco);
const groups={Enclosure:'机壳与密封',Transmission:'芯轴与传动',Mounting:'安装导轨',Fasteners:'紧固件'};
const names={H01:'散热型材壳体',H02:'前端法兰',H03:'后端盖',S01:'前密封垫',S02:'后密封垫',S03:'轴端油封',S04:'定位环',B01:'轴承外圈',B02:'轴承内圈',B03:'后轴承',C01:'接插件底座',C02:'接插件护套',C03:'接触针',M01:'安装导轨',F01:'前端螺钉',F02:'后端螺钉',R01:'输出轴',R02:'平键',R03:'转子',R04:'定子',R05:'绕组'};
export function groupName(n){return n.replace(/#\d+$/,'').replace(/\.prt(?:\.\d+)?$/i,'').replace(/\.asm(?:\.\d+)?$/i,'').trim()||n}
function autoColor(i){return new T.Color().setHSL(((i*137.507+191)%360)/360,.37+(i%3)*.065,.6+(i%4)*.038,T.SRGBColorSpace)}

// Keep the original hierarchy and the same typed arrays adopted by Three.js.
// No second mesh copy, input buffer, view changes or internal review fields.
// A replaced model releases this entry once the model itself is collected.
const stepSources=new WeakMap();
export async function cacheCurrent(model){
 const source=stepSources.get(model);
 if(!source)return false;
 if(!source.pending){
  const ticket=cacheGeneration();
  source.pending=(async()=>{
   if(model.settled&&!await model.settled)return false;
   if(ticket!==cacheGeneration())return false;
   return writeCache(source.key,source.name,source.result,ticket);
  })().finally(()=>{source.pending=null});
 }
 return source.pending;
}

export async function loadSource(config,signal,progress,onPreview,onChecked){
 const {url,file,format,scale,cache,detail}=config;
 let buffer,hash;
 const direct=format==='Creo';
 const strategy=config.demo?'legacy':config.strategy||'auto';
 const native=format==='STEP'&&(strategy==='auto'||strategy==='full')&&await hasNative();
 if(native&&file?.size>640*1024*1024)throw Error('本机解析单档限 640 MiB。请先按子装配拆分。');
 const stream=native&&!url&&!cache&&file instanceof Blob;
 signal.throwIfAborted();
 if(direct){
   if(!config.result?.meshes?.length||!/^[0-9a-f]{64}$/i.test(config.sourceKey))throw Error('原件预览几何或图纸标识不完整，请重新打开 Creo。');
   hash=config.sourceKey;
 }else if(stream){
   if(!file.size)throw Error('文件为空，请检查原图。');
   buffer=await file.slice(0,2048).arrayBuffer();
 }else{
 if(url){const response=await fetch(url,{signal});if(!response.ok)throw Error('找不到教学模型，请检查 assets/drive.step。');buffer=await response.arrayBuffer()}
 else buffer=await file.arrayBuffer();
 if(!buffer.byteLength)throw Error('文件为空，请检查原图。');
 signal.throwIfAborted();
 hash=await hashFile(buffer).catch(()=>null);
 }
 signal.throwIfAborted();
 let metrics=null,parallel=null,settled=null,engine="legacy";
 let root,inventory=null,hit=false,skipped=0,originalCount=0,source=null,autoWrite=false;
 if(direct){
   progress('正在建立原件装配与零件树');
   const {result,...info}=config;
   root=createStepScene(result);
   engine='creo.1';config={...info,detail:false,cache:false};
 }else if(format==='GLB'){
   validateGlb(buffer);progress('正在解码三维模型');
   const gltf=await loader.parseAsync(buffer,'');root=gltf.scene;
   root.traverse(m=>{
     if(!m.isMesh)return;
     // GLTFLoader can share an association object between several clones.
     // The unsanitized node name belongs to this occurrence, not the last one.
     const a=gltf.parser.associations.get(m);
     const n=typeof m.userData?.name==='string'?m.userData.name:gltf.parser.json.nodes?.[a?.nodes]?.name;
     if(typeof n==='string'&&n)m.name=n;
     // Extras in a user GLB are not trusted CAD evidence or source materials.
     m.userData={};
   });
   if(scale!==1){const group=new T.Group();group.scale.setScalar(scale);group.add(root);root=group}
 }else{
   if(!new TextDecoder().decode(new Uint8Array(buffer,0,Math.min(buffer.byteLength,2048))).includes('ISO-10303-21'))throw Error('未识别到 STEP 文件头，请检查图纸是否完整或已经解压。');
   // Freeze the key at parse time, even when caching is not yet enabled.
   // Old browser-only drafts require the old traversal and index order.
   if(strategy==='full'&&!native)throw Error('当前启动方式没有本机内核。请按构建说明启动本机引擎，或改用自动模式。');
   const canParallel=()=>strategy!=='legacy'&&stepWorkerCount({detail})>=2&&looksLikeFlatStep(buffer);
   const mode=native?(strategy==='full'?36:35):(canParallel()?33:2);
   const makeKey=rev=>hash&&file&&!url&&!config.demo&&format==='STEP'?(detail?'fine.':'std.')+rev+'.'+hash:null;
   let key=makeKey(mode);
   let result=null;
   if(cache&&key)try{
     result=await readCache(key);
     if(result&&!signal.aborted){root=createStepScene(result);hit=true}
   }catch(e){result=null;notify(e.message)}
   signal.throwIfAborted();
   autoWrite=!!(cache&&key&&!result?.inventory);
   inventory=result?.inventory||null;
   if(!inventory&&!native)inventory=inventoryStep(new Uint8Array(buffer));
   if(!result){
     const options={signal,detail,onProgress:progress};
     if(native){
       progress('本机读取 STEP 文件结构');
       const stop=beginOutline(file,signal,config.light&&file?.size>80*1048576?null:onPreview);
       const onWire=onPreview?((v,info)=>{stop();onPreview(v,info)}):undefined;
       const job=readNative(stream?file:buffer,{...options,full:strategy==='full',onPreview:onWire,onChecked,
         light:!!config.light||!!(navigator.deviceMemory&&navigator.deviceMemory<=4)}).finally(stop);
       if(stream){
         // The launcher calculates the SHA-256 of precisely the bytes seen
         // by the reader. Keep only the header on the UI thread until needed.
         result=await job;
         signal.throwIfAborted();
         if(result?.sourceHash&&result.native?.inventory){
           hash=result.sourceHash;inventory=result.native.inventory;
         }else if(result){
           const meta=await backgroundMetadata(file,signal);
           hash=meta.hash;inventory=meta.inventory;
         }else{
           buffer=await file.arrayBuffer();
           hash=await hashFile(buffer).catch(()=>null);
           inventory=inventoryStep(new Uint8Array(buffer));
         }
         key=makeKey(mode);
       }else{
         if(!inventory)inventory=inventoryStep(new Uint8Array(buffer));
         result=await job;
         if(result?.sourceHash&&hash&&hash!==result.sourceHash)throw Error('图纸内容已改变，请重新选择该文件。');
       }
       signal.throwIfAborted();
     }
     if(!result&&canParallel()){
       result=await tryParallelStep(buffer,options);
       if(result){result.engine='js.p1';key=makeKey(33)}
     }
     if(!result){if(native)key=makeKey(2);result=await readStep(buffer,options)}
     signal.throwIfAborted();
     progress('正在生成装配层级');root=createStepScene(result);
   }
   if(!inventory)inventory=inventoryStep(new Uint8Array(buffer));
   engine=result.engine||"legacy";
   metrics=result.native||null;parallel=result.parallel||null;settled=result.settled||null;
   skipped=result.skipped||0;originalCount=result.originalCount||0;
   if(key)source={key,name:config.name||file.name,result:{...result,inventory},pending:null};
 }
 if(signal.aborted){disposeModel(root);signal.throwIfAborted()}
 try{
  root.updateMatrixWorld(true);
  const parts=[],box=new T.Box3(),meshes=[],used=new Set(),geoms=new Set();
  let triangles=0;
  root.traverse(m=>{if(m.isMesh&&m.geometry?.attributes.position?.count)meshes.push(m)});
  const holder=new T.Group(),types=new Map(),oriented=new WeakMap();
  const primitives=new WeakMap();
  for(const [id,m] of meshes.entries()){
   if(m.isSkinnedMesh||m.isInstancedMesh||m.morphTargetInfluences?.length)throw Error('此 GLB 含动画骨骼、变形或 GPU 实例。请导出为展开实例的静态装配。');
   if(format==='GLB'){
     if(!primitives.has(m.geometry))primitives.set(m.geometry,referencedGeometry(m.geometry));
     m.geometry=primitives.get(m.geometry);
   }
   const g=m.geometry;if(!g.attributes.normal)g.computeVertexNormals();
   if(!g.boundingBox)g.computeBoundingBox();
   if(!g.boundingSphere)g.computeBoundingSphere();
   let chain=[],occurrencePath=[],parent=m.parent;
   while(parent&&parent!==root){
    if(parent.name){chain.unshift(parent.name);occurrencePath.unshift(parent.id)}
    parent=parent.parent;
   }
   let raw=(m.name||chain.at(-1)||'零件 '+(id+1)).trim();
   const matrix=m.matrixWorld.clone(),bounds=g.boundingBox.clone().applyMatrix4(matrix);
   if(config.demo){
     // STEP exports share a product name between identical instances.
     const code=raw.startsWith('F0')?(bounds.max.z>0?'F01':'F02'):raw.split(' ')[0],label=names[code];
     if(label)raw=code+'  '+label+(/ \d+$/.test(raw)?' #'+((types.get(code+'  '+label)?.length||0)+1):'');
     occurrencePath=occurrencePath.filter((_,i)=>groups[chain[i]]);
     chain=chain.filter(n=>groups[n]).map(n=>groups[n]);
   }else if(chain.at(-1)===raw){chain.pop();occurrencePath.pop()}
   if(!config.demo&&chain[0]==='Document'){chain.shift();occurrencePath.shift()}
   if(m.userData.cad&&/^COMPOUND$/i.test(chain.at(-1)||'')&&/^COMPOUND \/ (实体|曲面) /.test(raw)){
     const isSurface=m.userData.cad.kind==='surface';
     chain[chain.length-1]=isSurface?'曲面组':'实体组';
     if(isSurface)occurrencePath[occurrencePath.length-1]=-1-occurrencePath.at(-1);
     raw=raw.replace(/^COMPOUND \/ /,'');
   }
   let type=groupName(raw);
   if(used.has(raw)){let k=(types.get(type)?.length||1)+1;while(used.has(type+' #'+k))k++;raw=type+' #'+k}
   used.add(raw);
   if(!types.has(type))types.set(type,[]);
   const e=matrix.elements;
   if([0,1,2].some(i=>[e[i],e[i+4],e[i+8]].filter(x=>Math.abs(x)>1e-10).length>1)){
     const key=e.slice(0,12).join(',');
     let cache=oriented.get(g);
     if(!cache){cache=new Map();oriented.set(g,cache)}
     const shift=new T.Vector3().setFromMatrixPosition(matrix);
     if(!cache.has(key)){
       const local=matrix.clone().setPosition(0,0,0);
       const v=new T.Vector3(),a=g.attributes.position;bounds.makeEmpty();
       for(let j=0;j<a.count;j++)bounds.expandByPoint(v.fromBufferAttribute(a,j).applyMatrix4(local));
       cache.set(key,bounds.clone());
     }
     bounds.copy(cache.get(key)).translate(shift);
   }
   if(bounds.isEmpty()||![...bounds.min.toArray(),...bounds.max.toArray()].every(Number.isFinite))throw Error('模型含无效坐标。');
   const size=bounds.getSize(new T.Vector3()),center=bounds.getCenter(new T.Vector3());
   const original=Array.isArray(m.material)?m.material[0]:m.material;
   const color=m.userData.sourceColor?new T.Color().fromArray(m.userData.sourceColor):original?.color?.clone();
   const mesh=new T.Mesh(g,null);mesh.name=raw;mesh.matrixAutoUpdate=false;mesh.matrix.copy(matrix);mesh.matrixWorld.copy(matrix);mesh.userData.partID=id;
   const tris=(g.index?.count||g.attributes.position.count)/3;
   const p={id,stepPrototype:m.userData.prototypeNumber,name:raw,raw:m.name,type,path:chain,occurrencePath,cad:m.userData.cad||null,mesh,matrix,box:bounds,current:bounds.clone(),center,size,radius:size.length()/2,tris,
    auto:autoColor(id),color,visible:true,selected:false,faded:false,delta:new T.Vector3(),siblings:types.get(type)};
   // Keep only scalar shading parameters. Original materials and textures
   // are released below and never used as engineering or cost information.
   if(format==='GLB'&&original?.isMeshStandardMaterial){
     const {roughness,metalness}=original;
     if(Number.isFinite(roughness)&&Number.isFinite(metalness)){
       p.finish={roughness:T.MathUtils.clamp(roughness,0,1),metalness:T.MathUtils.clamp(metalness,0,1)};
     }
   }
   parts.push(p);types.get(type).push(p);box.union(bounds);triangles+=tris;geoms.add(g);
  }
  const br=config.scope?.stepBranch?config.scope:null;
  if(br&&(!metrics||metrics.inventory?.assembly!==br.links||metrics.inventory?.solid!==br.solids||
     metrics.inventory?.surfaces!==br.surfaces||metrics.declaredFaces!==br.faces||metrics.missing||
     metrics.inputFaces!==br.faces||metrics.faces!==br.faces||skipped||parts.length!==br.included||
     parts.filter(p=>p.cad?.kind==='solid').length!==br.instancesSolid))
     throw Error('选读的装配数量、实体类型或面数未通过复核。请打开整图确认该区域。');
  if(!parts.length||box.min.distanceTo(box.max)<1e-8)throw Error('没有可显示的有效几何。');
  // Adopt just the static meshes. Keep an independent world transform for quantities and review anchors.
  root.traverse(m=>{if(geoms.has(m.geometry))m.geometry=null});
  disposeModel(root);
  for(const p of parts)holder.add(p.mesh);
  const size=box.getSize(new T.Vector3()),center=box.getCenter(new T.Vector3());
  const model={config,hash,hit,engine,native:metrics,parallel,settled,inventory,skipped,originalCount,parts,types,triangles,root:holder,box,size,center,radius:size.length()/2};
  if(engine!=='legacy'&&hash){
    const identities=parts.map(p=>[p.raw,p.path,p.matrix.elements.map(x=>Math.round(x*1e7))]);
    model.binding=await hashFile(new TextEncoder().encode(JSON.stringify(identities))).catch(()=>null);
  }
  if(source)stepSources.set(model,source);
  if(autoWrite)cacheCurrent(model).catch(e=>notify(e.message));
  return model;
 }catch(e){disposeModel(root);throw e}
}
export function bounds(parts,original=false){
 const box=new T.Box3();for(const p of parts)box.union(original?p.box:p.current);return box
}

