import {NATIVE,fold,isNative,readNative,savedProperties,confirmEscapedModel,savedEnvelope} from './creo-native.js';
import {readCreoJob} from './creo-reader.js';
import {createCreoPool} from './creo-pool.js';

const NEUTRAL=/^(.+)\.(stp|step|glb)$/i;
const PRODUCT=/^(.+)\.(ol)$/i;
const supportedFile=file=>isCreo(file)||NEUTRAL.test(file.name);
const cmp=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'}).compare;
export function isCreo(file){
  return isNative(file) || PRODUCT.test(typeof file==='string'?file:file?.name||'');
}
const iteration=x=>x?x.replace(/^0+(?=\d)/,''):null;
function highFirst(a,b){
  const x=iteration(a.version),y=iteration(b.version);
  if(x===y)return 0;
  if(!x)return 1;
  if(!y)return -1;
  return y.length-x.length || (y>x?1:-1);
}
export function relativePath(file){
  // Retain relative directories only for matching and interactive display.
  // Never rely on absolute paths, file modification date or user locale.
  const name=file.name||'',path=(file.webkitRelativePath||file.relativePath||'').replaceAll('\\','/');
  if(!path.endsWith('/'+name) || path.startsWith('/') || /(^|\/)(?:\.\.?|[a-z]:|)(?=\/)/i.test(path))return name;
  return path;
}
const folderOf=file=>relativePath(file).split('/').slice(0,-1).join('/').normalize('NFC');
const inFolder=(key,folder)=>folder+'\0'+key;

// File names only rank candidates. Check the actual carrier before leaving
// the current review. This is a type check, not a released-version claim.
export async function checkCompanion(file){
  if(!NEUTRAL.test(file?.name||''))throw Error('请选择 STEP 或 GLB 配套图纸。');
  const bytes=new Uint8Array(await file.slice(0,4096).arrayBuffer());
  if(/\.glb$/i.test(file.name)){
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    if(bytes.length<20 || view.getUint32(0,true)!==0x46546c67 || view.getUint32(4,true)!==2 ||
      view.getUint32(8,true)!==file.size || view.getUint32(16,true)!==0x4e4f534a ||
      view.getUint32(12,true)+20>file.size)
      throw Error('这份 GLB 的文件头或长度不符。请重新导出或另选。');
    return 'GLB';
  }
  const header=new TextDecoder().decode(bytes).replace(/^(?:\s|\/\*[\s\S]*?\*\/)*/u,'');
  if(!/^ISO-10303-21\s*;/i.test(header))throw Error('未识别为 STEP 交换文件。请检查扩展名或另选配套文件。');
  return 'STEP';
}

// When adding a selected directory to loose files, equal dates and sizes
// are not proof of identity. Verify matching bytes in bounded local chunks.
export async function mergeCreoFiles(previous,added,{signal}={}){
  const incoming=[...new Set(added)],bySignature=new Map(),result=[];
  const signature=f=>[f.name,f.size,f.lastModified].join('\0');
  for(const file of incoming){
    if(!folderOf(file))continue;
    const key=signature(file);
    if(!bySignature.has(key))bySignature.set(key,[]);
    bySignature.get(key).push(file);
  }
  const objects=new Set(incoming);
  for(const old of previous){
    signal?.throwIfAborted();
    if(objects.has(old))continue;
    const candidates=!folderOf(old) && bySignature.get(signature(old));
    if(candidates?.length===1 && old.size>0){
      const current=candidates[0];
      let same=true;
      try{
        for(let i=0;i<old.size && same;i+=1048576){
          signal?.throwIfAborted();
          const [a,b]=await Promise.all([old,current].map(async f=>
            new Uint8Array(await f.slice(i,i+1048576).arrayBuffer())));
          same=a.length===Math.min(1048576,old.size-i) && a.length===b.length;
          for(let k=0;k<a.length && same;k++)if(a[k]!==b[k])same=false;
        }
      }catch{signal?.throwIfAborted();same=false}
      if(same)continue;
    }
    result.push(old);
  }
  return [...result,...incoming];
}


function collection(files){
  const byName=new Map(),byPath=new Map(),neutral=new Map(),groups=[];
  function add(map,key,file){
    if(!map.has(key))map.set(key,[]);
    map.get(key).push(file);
  }
  for(const file of files){
    const folder=folderOf(file);
    const m=file.name.match(NATIVE)||file.name.match(PRODUCT);
    if(!m){
      const base=file.name.match(NEUTRAL)?.[1];
      if(base)add(neutral,fold(base),file);
      continue;
    }
    const [,stem,extension,version='']=m,type=fold(extension),key=fold(stem+'.'+type);
    const fileKey=inFolder(key,folder);
    let group=byPath.get(fileKey);
    if(!group){
      group={id:groups.length,folder,key,stem,type,
        options:[],choice:-1,
        get file(){return this.options[Math.max(0,this.choice)].file},
        get version(){return this.options[Math.max(0,this.choice)].version},
        get duplicate(){return this.choice<0 && this.options.length>1 && !highFirst(this.options[0],this.options[1])}
      };
      byPath.set(fileKey,group);add(byName,key,group);groups.push(group);
    }
    group.options.push({file,version});
  }
  for(const g of groups)g.options.sort(highFirst);
  return {groups,byName,byPath,neutral};
}

const matrixId=()=>[1,0,0,0,1,0,0,0,1,0,0,0];
// Column-major 3×4 affine placement. Directions are unitless. Only the
// translation of this link uses its owning assembly's physical unit.
export function composePlacement(base,link,mm){
  if(!base || !link || !(mm>0))return null;
  const v=[];
  for(let c=0;c<12;c+=3)for(let j=0;j<3;j++){
    const x=base[j]*link[c]+base[3+j]*link[c+1]+base[6+j]*link[c+2];
    v.push(c===9?base[9+j]+mm*x:x);
  }
  return v.every(n=>Number.isFinite(n) && Math.abs(n)<1e8)?v:null;
}
async function pacedMap(list,concurrency,fn,{signal,progress}={}){
  let next=0,done=0,last=performance.now();
  progress?.(0,list.length);
  const runners=Array.from({length:Math.min(concurrency,list.length)},async()=>{
    while(next<list.length){
      signal?.throwIfAborted();
      const i=next++;
      await fn(list[i],i);
      if(++done===list.length || performance.now()-last>=55){
        progress?.(done,list.length);
        last=performance.now();
        await new Promise(r=>setTimeout(r,0));
      }
    }
  });
  await Promise.all(runners);
}
const catalogState=new WeakMap();
// The only public handle is an empty, non-serializable capability for this
// module instance. File handles and user choices expire with the last handle.
// Neither the catalog, graph nor a decoded mesh is retained.
const origins=new WeakMap();
export function rememberCreoOrigin(catalog,graph,{selection,hidden,active}={}){
  const key=Object.freeze(Object.create(null)),mapped=catalogState.get(catalog)?.mapped;
  const files=catalog.files.slice(),choices=catalog.groups.filter(g=>g.choice>=0).map(g=>g.file);
  const links=[];
  for(const f of files){
    const map=mapped?.get(f);
    if(map?.size)links.push([f,[...map]]);
  }
  // Keep only the ancestors of picked, hidden and focused occurrences.
  // Two placements of the same file must not substitute for one another.
  const members=new Map();
  function remember(node){
    for(let p=node;p&&!members.has(p.id);p=p.parent){
      members.set(p.id,[p.parent?.id,p.ref?.id,p.group?.file]);
    }
  }
  for(const set of [selection,hidden])if(set)for(const id of set)remember(graph.nodes[id]);
  remember(active);
  origins.set(key,{files,choices,links,rootFile:graph.nodes[0].group.file,
    members,selection:[...selection||[]],hidden:[...hidden||[]],active:active?.id});
  return key;
}
export async function reopenCreoOrigin(token,{signal,progress}={}){
  const saved=origins.get(token);
  if(!saved)throw Error('原件入口已失效，请在本机重新选择文件或目录。');
  const prior={groups:saved.choices.map(file=>({file,choice:0}))};
  catalogState.set(prior,{mapped:new WeakMap(saved.links.map(([f,entries])=>[f,new Map(entries)]))});
  const catalog=await createCreoCatalog(saved.files,{prior,signal,progress});
  signal?.throwIfAborted();
  const root=catalog.groups.find(g=>g.file===saved.rootFile);
  if(!root)throw Error('未找到原装配和保存序号，请重新选择原件。');
  return {catalog,root};
}
export function restoreCreoSelection(token,graph,drawable){
  const saved=origins.get(token);
  const matches=new Map(),root=graph.nodes[0];
  function valid(id){
    if(matches.has(id))return matches.get(id);
    const old=saved?.members.get(id),node=graph.nodes[id];
    const ok=!!old && !!node && old[0]===node.parent?.id && old[1]===node.ref?.id && old[2]===node.group?.file &&
      (node.parent?valid(node.parent.id):node===root && root.group?.file===saved.rootFile);
    matches.set(id,ok);return ok;
  }
  const usable=id=>drawable.has(id)&&valid(id);
  const selection=new Set(saved?.selection.filter(usable));
  const hidden=new Set(saved?.hidden.filter(id=>!selection.has(id) && usable(id)));
  const active=valid(saved?.active)?graph.nodes[saved.active]:graph.nodes[selection.values().next().value]||root;
  return {selection,hidden,active,missed:(saved?.selection.length||0)-selection.size};
}
// Recover the same member after switching a referenced directory or a save
// iteration. Several unrelated occurrences can point to the same part file.
export function sameOccurrence(root,old){
  const path=[];
  for(let p=old;p?.parent;p=p.parent)path.push(p.ref);
  let found=root;
  for(const ref of path.reverse()){
    if(ref?.id==null)return null;
    const matches=found.children.filter(n=>n.ref?.id===ref.id && fold(n.ref.name)===fold(ref.name));
    if(matches.length!==1)return null;
    found=matches[0];
  }
  return found;
}
export async function createCreoCatalog(input,{signal,progress,prior=null}={}){
  const files=Array.from(input||[]).filter(supportedFile);
  if(files.length>30000)throw Error('目录超过 30,000 份相关文件，请单选目标子目录。');
  const {groups,byPath,byName,neutral}=collection(files);
  const asm=groups.filter(n=>n.type==='asm');
  const retained=catalogState.get(prior);
  const memory=retained?.memory||new WeakMap(),mapped=retained?.mapped||new WeakMap(),aliases=new Map(),matchesByFile=retained?.matchesByFile||new WeakMap();
  if(retained){
    const picked=new Set(prior.groups.filter(g=>g.choice>=0).map(g=>g.file));
    for(const g of groups){
      const i=g.options.findIndex(v=>picked.has(v.file));
      if(i>=0)g.choice=i;
    }
  }
  const escaped=groups.filter(n=>/_[uU][0-9a-f]{4}_/i.test(n.key) && n.type!=='ol');
  const reach=new Map();
  async function confirmAlias(n,f){
    const decoded=n.key.replace(/_u([a-f0-9]{4})_/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
    const key=fold(decoded);
    if(/[\\/\x00-\x1f]/.test(key) || !key.slice(0,-4))return;
    if(matchesByFile.get(f)===key || await confirmEscapedModel(f,await readFile(n,f),key.slice(0,-4)).catch(()=>false)){
      if(!aliases.has(key))aliases.set(key,[]);
      if(!aliases.get(key).includes(n))aliases.get(key).push(n);
      matchesByFile.set(f,key);
    }
  }
  async function choose(n,i,{signal:abort}={}){
    if(!groups.includes(n) || !Number.isInteger(i) || i< -1 || i>=n.options.length)throw Error('请选择有效的保存序号。');
    abort?.throwIfAborted();
    const duplicate=i<0 && n.options.length>1 && !highFirst(n.options[0],n.options[1]);
    if(!duplicate && escaped.includes(n))await confirmAlias(n,n.options[Math.max(i,0)].file);
    abort?.throwIfAborted();
    if(n.choice!==i)reach.clear();
    n.choice=i;
  }
  let headerPool=null;
  function read(n,pool=headerPool){
    if(n.duplicate)return Promise.resolve({verified:false,duplicate:true,index:new Map(),rows:[],units:{}});
    return readFile(n,n.file,pool);
  }
  function readFile(n,f,pool=headerPool){
    if(!memory.has(f))memory.set(f,(async()=>{
      if(n.type==='ol')return {verified:true,isOL:true,index:new Map(),rows:[],units:{length:'m',mm:1000},complete:true};
      return pool?await pool.run({kind:'header',file:f}):await readNative(f);
    })().catch(e=>{
      memory.delete(f);
      if(e?.name==='AbortError')throw e;
      return {verified:false,error:true,index:new Map(),rows:[],units:{}};
    }));
    return memory.get(f);
  }
  const referenceKey=row=>String(row.id??'')+'\0'+fold(row.name);
  function resolve(parent,row){
    const key=fold(row.name);
    const exact=byName.get(key)||[],escaped=(aliases.get(key)||[]).filter(g=>!g.duplicate && matchesByFile.get(g.file)===key);
    const matches=escaped.length?[...new Set([...exact,...escaped])]:exact;
    const requested=row.id==null || row.duplicateId?null:mapped.get(parent.file)?.get(referenceKey(row));
    const linked=requested && matches.find(g=>g.options.some(v=>v.file===requested));
    const here=matches.filter(n=>n.folder===parent.folder);
    // A confirmed escaped name can collide with a literal model name. Do not
    // silently prefer one if both live beside the parent assembly.
    const group=linked || (here.length===1?here[0]:matches.length===1?matches[0]:null);
    const status=row.family?'family':!matches.length?'missing':!group?'ambiguous':group.duplicate?'duplicate':'matched';
    return {group,status,matches,linked:!!linked,alias:!!group && group.key!==key,otherFolder:!!group && group.folder!==parent.folder};
  }
  function mapReference(parent,row,n){
    if(row.id==null || row.duplicateId)throw Error('缺少唯一的装配成员号，无法手动关联。');
    const key=referenceKey(row);
    if(!n)mapped.get(parent.file)?.delete(key);
    else if(resolve(parent,row).matches.includes(n)){
      if(!mapped.has(parent.file))mapped.set(parent.file,new Map());
      mapped.get(parent.file).set(key,n.file);
    }else throw Error('请选择名称与类型一致的成员。');
    reach.clear();
  }

  const initial=async ()=>{
    const referenced=new Set(),score=new Map();
    const direct=new Map(),uncertain=new Set();
    const total=asm.length+escaped.length;
    if(escaped.length)await pacedMap(escaped,5,n=>n.duplicate?null:confirmAlias(n,n.file),{signal,progress:done=>progress?.(done,total)});
    await pacedMap(asm,5,async n=>{
      const info=await read(n);
      const children=new Set();
      for(const row of info.rows){
        const {group,status,otherFolder}=resolve(n,row);
        if(status!=='matched' || otherFolder)uncertain.add(n);
        if(status==='matched' && group!==n){
          referenced.add(group);children.add(group);
        }
      }
      direct.set(n,children);
    },{signal,progress:done=>progress?.(done+escaped.length,total)});
    const roots=asm.filter(n=>!referenced.has(n));
    // Rank using the reach of verified file links. It is a browsing hint,
    // never a claim that a particular model is the released top assembly.
    const candidate=roots.length?roots:asm.length?asm:groups;
    let remaining=500000;
    if(asm.length){
      for(const n of candidate){
        const seen=new Set([n]),todo=[n];let conflicts=0;
        while(todo.length && remaining>0){
          const current=todo.pop();if(uncertain.has(current))conflicts++;
          for(const child of direct.get(current)||[]){
            if(!seen.has(child)){seen.add(child);todo.push(child)}
            if(--remaining<=0)break;
          }
        }
        if(remaining>0)reach.set(n,seen.size-1);
        score.set(n,(seen.size-1)/(1+conflicts*.12));
      }
    }
    const ranked=new Set(candidate);
    const rank=(a,b)=>Number(ranked.has(b))-Number(ranked.has(a)) ||
      (score.get(b)||0)-(score.get(a)||0) || Number(b.type==='asm')-Number(a.type==='asm') ||
      cmp(a.stem,b.stem) || cmp(a.folder,b.folder);
    return {choices:[...groups].sort(rank),roots:[...candidate].sort(rank),score,reach};
  };
  let ranked;
  headerPool=createCreoPool(asm.length+escaped.length,signal);
  try{ranked=await initial()}
  finally{headerPool?.close();headerPool=null}
  signal?.throwIfAborted();
  const neutralVersions=new Map();
  function rememberVersion(f){
    const base=f.name.match(NEUTRAL)?.[1],m=base?.match(NATIVE);
    if(!m?.[3])return;
    const id=fold(m[1]+'.'+m[2])+'\0'+iteration(m[3]);
    if(!neutralVersions.has(id))neutralVersions.set(id,[]);
    neutralVersions.get(id).push(f);
  }
  for(const entries of neutral.values())for(const f of entries)rememberVersion(f);
  function addCompanions(added){
    const current=new Set(files);
    for(const f of added){
      const base=f.name.match(NEUTRAL)?.[1];
      if(!base || current.has(f))continue;
      const id=fold(base);
      if(!neutral.has(id))neutral.set(id,[]);
      neutral.get(id).push(f);rememberVersion(f);files.push(f);current.add(f);
    }
  }
  function companions(n){
    if(n.duplicate)return [];
    const verifiedAlias=matchesByFile.get(n.file),keys=verifiedAlias?[n.key,verifiedAlias]:[n.key];
    const sameIteration=n.options.filter(v=>iteration(v.version)===iteration(n.version)).length>1;
    const occupied=key=>{
      const direct=byPath.get(inFolder(key,n.folder));
      return !!(direct && direct!==n) || (aliases.get(key)||[]).some(g=>
        g!==n && g.folder===n.folder && !g.duplicate && matchesByFile.get(g.file)===key);
    };
    const out=[],seen=new Set();
    function add(list,level,key){
      if(!list)return;
      const stem=key.slice(0,-n.type.length-1);
      const sharedType=['prt','asm','ol'].some(type=>type!==n.type && occupied(stem+'.'+type));
      const sharedAlias=occupied(key);
      for(const f of list){
        if(seen.has(f))continue;
        seen.add(f);
        const sameFolder=folderOf(f)===n.folder,glb=/\.glb$/i.test(f.name),alias=key!==n.key;
        const exact=level===0 && !!n.version;
        const warnings=[];
        if(!sameFolder)warnings.push('跨目录或未带目录');
        if(sameIteration)warnings.push('同一保存序号有多份原件');
        if(sharedAlias)warnings.push('同名或转义名称冲突');
        if(level===2 && sharedType)warnings.push('同名模型类型不止一种');
        if(!exact && n.options.length>1)warnings.push('有多次保存，导出件未标序号');
        out.push({file:f,rank:level*2+Number(glb)+(sameFolder?0:8),sameFolder,exact,alias,glb,
          ambiguous:!!warnings.length,warnings});
      }
    }
    for(const key of keys)if(n.version)add(neutralVersions.get(key+'\0'+iteration(n.version)),0,key);
    for(const key of keys)add(neutral.get(key),1,key);
    for(const key of keys)add(neutral.get(key.slice(0,-n.type.length-1)),2,key);
    out.sort((a,b)=>a.rank-b.rank || cmp(relativePath(a.file),relativePath(b.file)));
    for(let i=0;i<out.length;i++){
      const row=out[i];
      if(out[i-1]?.rank===row.rank || out[i+1]?.rank===row.rank){
        row.ambiguous=true;row.warnings.push('同级候选不止一份');
      }
      row.note=[row.exact?'名称与保存序号一致':'仅按名称关联',...(row.alias?['原件内部名称已核对']:[]),
        ...row.warnings,row.glb?'请核对显示比例。':'请核对实际导出版本。'].join('，');
    }
    return out;
  }
  function best(n){
    const candidate=companions(n)[0];
    return candidate && !candidate.ambiguous?candidate.file:null;
  }

  async function properties(n){
    if(n.duplicate || n.type==='ol')return {};
    return await savedProperties(n.file,await read(n));
  }
  async function geometry(n,options={}){
    options.signal?.throwIfAborted();
    if(n.duplicate)throw Error('同名同序号，请明确选择原件。');
    const info=n.type==='ol'?null:await read(n,options.pool);
    if(info && !info.verified)throw Error('原件文件头或类型不符。');
    if(n.type==='asm' && !info.index.has('CGFPersistTable'))return null;
    options.signal?.throwIfAborted();
    const job={kind:'geometry',file:n.file,type:n.type,info:info && {
      units:info.units,index:info.index,validation:info.validation,build:info.build
    },coarse:options.coarse,compact:options.compact,revolution:options.revolution===true,faces:options.faces,maxSegments:options.maxSegments};
    if(options.pool)return await options.pool.run(job);
    return await readCreoJob(job,options.signal);
  }
  async function graph(root,{signal:abort,limit=24000}={}){
    if(!groups.includes(root))throw Error('请从目录选择原件。');
    const nodes=[],active=new Set(),unique=new Set(),issues=new Map(),crossFolder=new Set();
    let truncated=false,last=performance.now();
    const flag=(node,reason)=>{
      node.issues.push(reason);
      const key=reason+'\0'+fold(node.name)+'\0'+(node.parent?.group?.folder||'');
      if(!issues.has(key))issues.set(key,{reason,name:node.name,count:0,first:node});
      issues.get(key).count++;
    };
    async function visit(group,parent,ref,matrix,match){
      abort?.throwIfAborted();
      if(nodes.length>=limit){truncated=true;return}
      const depth=parent?parent.depth+1:0;
      const node={id:nodes.length,name:ref?.name||group.file.name,group,parent,ref,depth,
        matrix,match,children:[],issues:[],last:nodes.length};
      nodes.push(node);parent?.children.push(node);
      if(match?.otherFolder)crossFolder.add(group);
      if(match && match.status!=='matched'){flag(node,match.status);return}
      if(group.duplicate){flag(node,'duplicate');return}
      if(!matrix){flag(node,'placement');return}
      if(depth>48 || active.has(group)){flag(node,'cycle');return}
      if(performance.now()-last>34){last=performance.now();await new Promise(r=>setTimeout(r,0))}
      unique.add(group);
      if(group.type!=='asm')return;
      const info=await read(group);
      if(!info.verified){flag(node,'invalid');return}
      if(!info.complete)flag(node,'incomplete');
      if(!info.units.mm && info.rows.length)flag(node,'units');
      active.add(group);
      for(const row of info.rows){
        const link=resolve(group,row);
        await visit(link.group,node,row,composePlacement(matrix,row.frame,info.units.mm),link);
        if(truncated)break;
      }
      active.delete(group);
      node.last=nodes.length-1;
    }
    await visit(root,null,null,matrixId(),null);
    return {nodes,unique:[...unique],issues:[...issues.values()],crossFolder,truncated};
  }
  const api={files,groups,asm,read,properties,geometry,resolve,choose,mapReference,companions,addCompanions,best,graph,...ranked};
  catalogState.set(api,{memory,mapped,matchesByFile});
  return api;
}

// Retain the non-UI API for integrations needing only a saved thumbnail,
// direct members and a conservative neutral-file suggestion.
export async function inspectCreo(input) {
  const catalog=await createCreoCatalog(input);
  const members=[],details=[];
  const empty={name:'Creo 文件',companion:null,thumbnail:null,members,verified:false,details};
  let targets=catalog.roots;
  if(!targets.length)return {...empty,message:'请选择 .prt 或 .asm 原件，也可选择带数字保存序号的文件。'};
  if(targets.length>1){
    const paired=targets.filter(n=>catalog.best(n));
    if(paired.length===1)targets=paired;
  }
  if(targets.length!==1 || targets[0].duplicate)return {...empty,message:'存在多份可选原件，尚未自动切换图纸。'};
  const n=targets[0],name=n.file.name,info=await catalog.read(n);
  let companion=catalog.best(n);
  if(companion)try{await checkCompanion(companion)}catch{companion=null}
  if(!info.verified){
    return {...empty,name,companion,message:companion?'原件文件头未识别。已找到同名导出件，请核对版本后手动打开。':'未识别出与扩展名一致的 Creo 文件头。'};
  }
  const {thumbnail,material,mass}=await catalog.properties(n);
  const counts=new Map();
  for(const row of info.rows){
    const key=fold(row.name);
    if(!counts.has(key))counts.set(key,{name:row.name,count:0,provided:catalog.resolve(n,row).status==='matched'});
    counts.get(key).count++;
  }
  members.push(...counts.values());
  details.push([n.type==='asm'?'装配':n.type==='prt'?'零件':'OL 显示件',n.version?'保存序号 '+n.version:'',
    info.build?'Creo '+info.build:'',info.units.length||'',(n.file.size/1048576).toFixed(2)+' MB'].filter(Boolean).join(' · '));
  if(n.options.length>1)details.push('同名原件共 '+n.options.length+' 份，按最高数字保存序号选择，请核对发布版本。');
  if(material)details.push('保存的材料字段为 '+material+'，请按受控规格复核。');
  if(info.rows.length)details.push('识别出 '+info.rows.length+' 个直接成员，共 '+members.length+' 种。请另核实际装机 BOM。');
  if(n.type==='asm' && !info.complete)details.push('成员记录不全，无法判断是否齐套。');
  if(companion)details.push('配套几何按文件名匹配，请核对原件和导出件的实际版本。');
  else details.push('如需实体测量，请在 Creo 中另存为包含实体的单一 STEP 文件。');
  return {name,companion,thumbnail,members,details,verified:true,material,mass,units:info.units,
    message:companion?'已匹配同名导出件 '+companion.name+'，请确认版本。':'已读取保存记录，原件预览以可用的三维显示信息为准。'};
}
export async function openCreoDialog(files,options={}) {
  const mod=await import('./creo-panel.js');
  return mod.showCreo(files,options);
}


export const faceRejection={
  'mixed-empty':'未读到可见实体的起始曲面，不能由参考面推断实体',
  'mixed-family':'实体与参考曲面共存，实体含尚未核对的曲面类型',
  'mixed-chain':'混合记录中的实体面链不完整',
  'mixed-remainder':'混合记录中的实体归属清单与面链不一致',
  'body-chain':'实体包含未读出的曲面或重复引用',
  'edge-refs':'边线关联的原生曲面未全部读出',
  'face-limit':'可见曲面记录超过 1 MiB 预览上限',
  'family-40':'样条曲面的边界与面积尚未核对',
  'family-41':'自由圆角曲面尚未通过核对',
  'family-45':'控制点曲面尚未通过核对',
  'profile-field':'原生扫掠或回转轮廓暂不完整',
  'thin-face':'狭长区域在显示精度下退化',
  'trim-coverage':'曲面裁剪边界与覆盖面积不一致',
  'multiple-bodies':'多实体尚未逐体核对','body-rest':'实体与曲面清单不一致',
  touching:'原件网格有重合顶点',open:'曲面有开口',winding:'曲面方向或邻接关系异常',
  'zero-area':'曲面离散后有退化区域','float-collapse':'显示精度下三角形退化',
  'float-metrics':'显示精度下体积或面积异常','area-mismatch':'裁剪轮廓与三角面覆盖不符',
  'no-witness':'缺少有效的独立核对数据',historical:'与历史校验属性不符',
  'section-integrity':'原生曲面未通过长度或校验核对','sphere-preview':'完整球面缺少独立基准，仅限预览',
  endpoint:'独立边线端点未通过核对',midpoint:'独立边线中点未通过核对',
  split:'独立边线分段未通过核对',unsupported:'当前记录或曲面类型未通过完整核对'
};
export const issueText={
  missing:'未随选',ambiguous:'目录重名',duplicate:'同序号重名',family:'族表实例待核',
  placement:'无有效位置',units:'单位未确认',cycle:'循环或超出层级',
  incomplete:'成员表不全',invalid:'原件未识别',empty:'未存三维边线',
  unreadable:'显示数据未读出',capacity:'达到预览上限',partial:'有未读边线',
  unconfirmed:'原件单位缺少独立核对',section:'原生曲面记录完整性待核',sphere:'球体仅供预览',
  envelope:'超出保存包络',unitChange:'单位属性有冲突',parentUnits:'上级平移单位待核',
  overlap:'同位重复',touching:'独立顶点重合',validation:'校验体积待核'
};
const emptyBox=()=>[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
function addPoint(b,x,y,z){
  if(x<b[0])b[0]=x;if(y<b[1])b[1]=y;if(z<b[2])b[2]=z;
  if(x>b[3])b[3]=x;if(y>b[4])b[4]=y;if(z>b[5])b[5]=z;
}
export function boxOf(g,matrix=null){
  const b=emptyBox(),m=matrix;
  for(const data of [g.positions,g.faces]){
    for(let i=0;i<data.length;i+=3){
      const x=data[i],y=data[i+1],z=data[i+2];
      if(!m)addPoint(b,x,y,z);
      else addPoint(b,m[0]*x+m[3]*y+m[6]*z+m[9],m[1]*x+m[4]*y+m[7]*z+m[10],m[2]*x+m[5]*y+m[8]*z+m[11]);
    }
  }
  return b;
}
function worldBox(b,m){
  const box=emptyBox();
  for(let i=0;i<8;i++){
    const x=b[i&1?3:0],y=b[i&2?4:1],z=b[i&4?5:2];
    addPoint(box,m[0]*x+m[3]*y+m[6]*z+m[9],m[1]*x+m[4]*y+m[7]*z+m[10],m[2]*x+m[5]*y+m[8]*z+m[11]);
  }
  return box;
}
function outside(box,envelope){
  if(!envelope)return false;
  for(let i=0;i<3;i++)if(box[i]<envelope[i]-.02 || box[i+3]>envelope[i+3]+.02)return true;
  return false;
}

export const unitPathNote={
  envelope:'上级装配的长度单位与属性不一致。按当前单位换算的平移通过了两级包络和可见实体核对，请复查位置。',
  zero:'上级装配的长度单位与属性不一致。该级平移为零，单位差异不改变位置。',
  mass:'上级装配的质量单位与属性不一致。请按零件的实际材质和密度核重。',
  attribute:'上级装配只有长度属性。请按已知基准复核放置位置。',
  unresolved:'上级装配的长度属性与当前单位不一致，不能独立确认平移。请单独打开该零件复核。'
};
// A saved, numeric unit definition and an attribute can disagree after a
// conversion. If this affects a translation, compare the bounds in the local
// parent frame, without the influence of any ancestors. The alternative must
// fail on the very side where the saved child AND visible solid match the
// parent. A loose box containing both alternatives cannot settle the scale.
export function placementEvidence(node,item,owner){
  const prior=node.parent?.unitPath,u=owner?.info?.units;
  if(prior==='unresolved' || !u)return prior;
  if(!u.conflictingLength)return prior || (u.conflictingMass?'mass':u.source==='attribute'?'attribute':undefined);
  const frame=node.ref?.frame;
  if(!frame || u.source!=='active' || !(u.mm>0))return 'unresolved';
  if(frame[9]===0 && frame[10]===0 && frame[11]===0)return prior||'zero';
  const outer=owner.envelope,child=item?.envelope,faces=item?.data?.faces;
  if(!(u.conflictingMm>0) || u.conflictingMm===u.mm || !owner.info.complete ||
     item?.info.units?.source!=='active' || item.info.units.conflictingLength ||
     !item.data?.solid || !faces?.length || !outer || !child ||
     !outer.every(Number.isFinite) || !child.every(Number.isFinite))return 'unresolved';
  const active=composePlacement(matrixId(),frame,u.mm),other=composePlacement(matrixId(),frame,u.conflictingMm);
  if(!active || !other)return 'unresolved';
  const saved=worldBox(child,active),shown=boxOf({positions:[],faces},active);
  if(!shown.every(Number.isFinite) || outside(saved,outer) || outside(shown,outer))return 'unresolved';
  for(let i=0;i<6;i++){
    const j=i%3,sign=i<3?-1:1,delta=other[9+j]-active[9+j];
    if(Math.abs(saved[i]-outer[i])<=.02 && Math.abs(shown[i]-outer[i])<=.02 &&
       (saved[i]+delta-outer[i])*sign>.02 && (shown[i]+delta-outer[i])*sign>.02)return 'envelope';
  }
  return 'unresolved';
}

// Reading geometry never switches the main drawing. The catalog keeps only
// metadata. Unique shapes are shared between instances within this preview.
export async function loadCreoGeometry(catalog,graph,{signal,progress}={}){
  const coarse=graph.nodes.length>1300 || graph.unique.length>450;
  // The dedicated turn mesh is significantly denser than the preview.
  // Never change eligibility or density for the large-assembly path.
  const revolution=graph.nodes.length<=128 && graph.unique.length<=64;
  const repeats=new Map();
  if(coarse)for(const {group} of graph.nodes)
    if(group?.type==='prt')repeats.set(group,(repeats.get(group)||0)+1);
  const records=new Map(),visible=[],issues=graph.issues.slice(),flags=new Map();
  let bytes=0,totalSegments=0,totalEdges=0;
  const pool=createCreoPool(graph.unique.length,signal);
  // Keep decisions deterministic even when modules finish out of order.
  // While one part is slow, allow later reads to finish in a bounded queue.
  const queue=new Map();
  let head=0,waiting=0;
  function commit({item,group,data,n}){
    const {info}=item;
    records.set(group,item);
    if(!info.verified){item.issues.push('invalid');return}
    if(info.units.conflictingLength||info.units.conflictingMass)item.issues.push('unitChange');
    if(group.type!=='ol' && (!info.units.mm || info.units.source!=='active' && info.validation?.caution))
      item.issues.push('unconfirmed');
    if(bytes>=144*1048576 || bytes+n>160*1048576){
      item.issues.push('capacity');delete item.envelope;return;
    }
    if(data){
      bytes+=n;item.data=data;
      item.local=boxOf(data);
      if(data.skipped)item.issues.push('partial');
      if(data.rejected==='historical')item.issues.push('validation');
      if(data.rejected==='touching')item.issues.push('touching');
      if(data.rejected==='section-integrity')item.issues.push('section');
      if(data.rejected==='sphere-preview')item.issues.push('sphere');
      if(outside(item.local,item.envelope))item.issues.push('envelope');
    }else if(!item.message && (group.type!=='asm' || !info.rows.length))item.issues.push('empty');
    const v=info.validation;
    if(v?.mm3 && item.envelope){
      const outer=item.envelope.slice(3).reduce((x,value,i)=>x*(value-item.envelope[i]),1);
      if(v.mm3>outer*1.001)item.issues.push('validation');
    }
  }
  try{
    await pacedMap(graph.unique,pool?pool.width*3:4,async (group,index)=>{
      const info=await catalog.read(group,pool);
      const item={info,issues:[]};
      let data=null,n=0;
      if(info.verified && bytes<144*1048576){
        try{
          data=await catalog.geometry(group,{signal,coarse,pool,revolution,compact:repeats.get(group)>=24});
          if(data)n=data.positions.byteLength+data.faces.byteLength+data.circles.byteLength+data.kinds.byteLength+data.ranges.byteLength;
        }catch(e){
          signal?.throwIfAborted();
          item.issues.push(e.message?.includes('容量')?'capacity':'unreadable');
          item.message=e.message;
        }
        if(group.type!=='ol' && (data || group===graph.nodes[0].group || group.type==='asm' && info.units.conflictingLength))
          item.envelope=await savedEnvelope(group.file,info).catch(()=>null);
      }
      signal?.throwIfAborted();
      const entry={item,group,data,n};
      waiting+=n;queue.set(index,entry);
      while(queue.has(head)){
        const ready=queue.get(head);
        commit(ready);
        waiting-=ready.n;queue.delete(head++);ready.release?.();
      }
      if(queue.has(index) && (queue.size>=24 || waiting>=12*1048576))
        await new Promise(resolve=>{entry.release=resolve});
    },{signal,progress});
  }finally{
    for(const entry of queue.values())entry.release?.();
    pool?.close();
  }
  signal?.throwIfAborted();
  const root=records.get(graph.nodes[0].group),placed=new Map();
  let qualified=0;
  let last=performance.now();
  function flag(node,reason){
    if(node.issues.includes(reason))return;
    node.issues.push(reason);
    const key=reason+':'+node.group?.id;
    if(!flags.has(key))flags.set(key,{reason,name:node.name,count:0,first:node});
    flags.get(key).count++;
  }
  for(const node of graph.nodes){
    signal?.throwIfAborted();
    const item=records.get(node.group);
    if(!node.matrix || !item || (node.match && node.match.status!=='matched') || node.issues.includes('cycle'))continue;
    for(const issue of item.issues)flag(node,issue);
    if(node.parent){
      node.unitPath=placementEvidence(node,item,records.get(node.parent.group));
      if(item.data?.solid && node.unitPath==='unresolved')flag(node,'parentUnits');
    }
    if(!item.data)continue;
    const box=worldBox(item.local,node.matrix);
    // A transformed local AABB can overestimate extent. Verify an apparent
    // overrun using actual vertices before displaying a saved-envelope alert.
    if(outside(box,root?.envelope) && !graph.nodes[0].issues.includes('envelope')){
      if(outside(boxOf(item.data,node.matrix),root.envelope))flag(graph.nodes[0],'envelope');
    }
    const location=node.group.id+'|'+node.matrix.map(v=>Math.round(v*1e8)).join(',');
    const same=placed.get(location);
    if(same){
      flag(same,'overlap');flag(node,'overlap');
      node.samePlace=same;same.samePlace??=node;
    }else placed.set(location,node);
    visible.push({node,box,data:item.data});
    if(item.data.solid)qualified++;
    totalEdges+=item.data.edges;totalSegments+=item.data.segments;
    if(performance.now()-last>35){last=performance.now();await new Promise(r=>setTimeout(r,0))}
  }
  issues.push(...flags.values());
  return {records,visible,issues,totalSegments,totalEdges,coarse,bytes,qualified};
}

