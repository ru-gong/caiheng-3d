// A deliberately narrow AP203 profile: one Rhino product with independent
// BREP and open-shell representations, one heavily perforated shell and
// many single trimmed B-spline patches. No guessing for other exporters,
// transformed assemblies, style references, external links or shared topology.
const MiB=1024*1024;
export const MIN_BYTES=8*MiB,MAX_BYTES=64*MiB;
const MAX_IDS=1100000,MAX_REFS=3500000,MAX_DEPENDENCIES=25000;
const fail=()=>{throw new Error('不属于可验证的平铺曲面结构');};
const check=value=>{if(!value)fail();};
const types=`SHAPE_REPRESENTATION_RELATIONSHIP SHAPE_REPRESENTATION MANIFOLD_SURFACE_SHAPE_REPRESENTATION ADVANCED_BREP_SHAPE_REPRESENTATION
SHELL_BASED_SURFACE_MODEL MANIFOLD_SOLID_BREP OPEN_SHELL CLOSED_SHELL ADVANCED_FACE FACE_OUTER_BOUND FACE_BOUND EDGE_LOOP ORIENTED_EDGE EDGE_CURVE VERTEX_POINT
CARTESIAN_POINT DIRECTION AXIS2_PLACEMENT_3D TRIMMED_CURVE CIRCLE B_SPLINE_CURVE_WITH_KNOTS CYLINDRICAL_SURFACE PLANE B_SPLINE_SURFACE_WITH_KNOTS
BOUNDED_SURFACE BOUNDED_CURVE NAMED_UNIT LENGTH_UNIT CONVERSION_BASED_UNIT GEOMETRIC_REPRESENTATION_CONTEXT
SHAPE_DEFINITION_REPRESENTATION PRODUCT_DEFINITION_SHAPE PRODUCT_DEFINITION_CONTEXT PRODUCT_DEFINITION DATE_TIME_ROLE APPLIED_DATE_AND_TIME_ASSIGNMENT
SECURITY_CLASSIFICATION_LEVEL SECURITY_CLASSIFICATION APPLIED_SECURITY_CLASSIFICATION_ASSIGNMENT APPROVAL_ROLE APPROVAL_PERSON_ORGANIZATION
COORDINATED_UNIVERSAL_TIME_OFFSET LOCAL_TIME CALENDAR_DATE DATE_AND_TIME APPROVAL_DATE_TIME APPROVAL_STATUS APPROVAL APPLIED_APPROVAL_ASSIGNMENT
PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE PERSON_AND_ORGANIZATION_ROLE ORGANIZATION PERSON PERSON_AND_ORGANIZATION
APPLIED_PERSON_AND_ORGANIZATION_ASSIGNMENT PRODUCT_RELATED_PRODUCT_CATEGORY APPLICATION_PROTOCOL_DEFINITION APPLICATION_CONTEXT PRODUCT_CONTEXT PRODUCT
DIMENSIONAL_EXPONENTS PLANE_ANGLE_MEASURE_WITH_UNIT UNCERTAINTY_MEASURE_WITH_UNIT`.split(/\s+/);
const kind=Object.fromEntries(types.map((v,i)=>[v,i+1]));
const complexTypes=new Set([
  'BOUNDED_CURVE B_SPLINE_CURVE B_SPLINE_CURVE_WITH_KNOTS CURVE GEOMETRIC_REPRESENTATION_ITEM RATIONAL_B_SPLINE_CURVE REPRESENTATION_ITEM',
  'BOUNDED_SURFACE B_SPLINE_SURFACE B_SPLINE_SURFACE_WITH_KNOTS GEOMETRIC_REPRESENTATION_ITEM RATIONAL_B_SPLINE_SURFACE REPRESENTATION_ITEM SURFACE',
  'LENGTH_UNIT NAMED_UNIT SI_UNIT','NAMED_UNIT PLANE_ANGLE_UNIT SI_UNIT','NAMED_UNIT SI_UNIT SOLID_ANGLE_UNIT',
  'CONVERSION_BASED_UNIT NAMED_UNIT PLANE_ANGLE_UNIT',
  'GEOMETRIC_REPRESENTATION_CONTEXT GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT GLOBAL_UNIT_ASSIGNED_CONTEXT REPRESENTATION_CONTEXT'
]);
// Each permitted geometric edge goes to a lower level of the STEP topology
// graph. Unexpected back-references, cycles or metadata links are rejected
// before an import worker sees a subset of the document.
const allowedReferences=Object.fromEntries(Object.entries({
  SHELL_BASED_SURFACE_MODEL:'OPEN_SHELL',MANIFOLD_SOLID_BREP:'CLOSED_SHELL',
  OPEN_SHELL:'ADVANCED_FACE',CLOSED_SHELL:'ADVANCED_FACE',
  ADVANCED_FACE:'FACE_OUTER_BOUND FACE_BOUND CYLINDRICAL_SURFACE PLANE B_SPLINE_SURFACE_WITH_KNOTS BOUNDED_SURFACE',
  FACE_OUTER_BOUND:'EDGE_LOOP',FACE_BOUND:'EDGE_LOOP',EDGE_LOOP:'ORIENTED_EDGE',ORIENTED_EDGE:'EDGE_CURVE',
  EDGE_CURVE:'VERTEX_POINT B_SPLINE_CURVE_WITH_KNOTS BOUNDED_CURVE TRIMMED_CURVE',VERTEX_POINT:'CARTESIAN_POINT',
  AXIS2_PLACEMENT_3D:'CARTESIAN_POINT DIRECTION',TRIMMED_CURVE:'CIRCLE CARTESIAN_POINT',
  CIRCLE:'AXIS2_PLACEMENT_3D',CYLINDRICAL_SURFACE:'AXIS2_PLACEMENT_3D',PLANE:'AXIS2_PLACEMENT_3D',
  B_SPLINE_CURVE_WITH_KNOTS:'CARTESIAN_POINT',B_SPLINE_SURFACE_WITH_KNOTS:'CARTESIAN_POINT',
  BOUNDED_CURVE:'CARTESIAN_POINT',BOUNDED_SURFACE:'CARTESIAN_POINT'
}).map(([from,to])=>[kind[from],to.split(' ').map(v=>kind[v])]));
const code=c=>c>=48&&c<=57;
const space=c=>c===32||c===10||c===13||c===9;
const ascii=new TextDecoder('utf-8',{fatal:true});
const encoder=new TextEncoder();

export function looksLikeFlatStep(buffer) {
  if(!(buffer instanceof ArrayBuffer)||buffer.byteLength<MIN_BYTES||buffer.byteLength>MAX_BYTES)return false;
  const head=new TextDecoder().decode(new Uint8Array(buffer,0,Math.min(buffer.byteLength,4096)));
  return /^ISO-10303-21;\s*HEADER;/.test(head)&&/ST-DEVELOPER v19\./.test(head)&&
    /'Rhino 8\.[\d.]+'/.test(head)&&/FILE_SCHEMA\s*\(\('CONFIG_CONTROL_DESIGN'\)\);\s*ENDSEC;\s*DATA;/.test(head);
}

// Dense source offsets and reference lists avoid an object or substring for
// every point. Only ASCII P21 records are accepted, allowing raw byte copies
// (including the exporter's original precision and escaped Unicode names).
function indexRecords(buffer) {
  const src=new Uint8Array(buffer),s=ascii.decode(src);
  check(s.length===src.length);
  const data=s.indexOf('DATA;');
  check(data>0&&data<4096&&s.indexOf('DATA;',data+5)<0);
  let i=data+5;
  const skip=()=>{while(space(src[i]))i++;};
  const readId=()=>{
    check(src[i++]===35&&code(src[i]));let value=0;
    while(code(src[i])) {value=10*value+src[i++]-48;check(value<=MAX_IDS);}
    check(value>0);return value;
  };
  skip();
  const first=i,low=readId();i=first;
  check(low<=100);
  const limit=Math.min(MAX_IDS+2,Math.ceil(src.length/22)+128);
  const begin=new Uint32Array(limit),refStart=new Uint32Array(limit),type=new Uint8Array(limit);
  const refs=new Uint32Array(Math.min(MAX_REFS,Math.ceil(src.length/12)));
  let count=0,id=low;
  while(src[i]===35) {
    begin[id]=i;refStart[id]=count;
    check(id<limit-1&&readId()===id&&src[i++]===61);
    const complex=src[i]===40;
    if(complex){i++;skip();}
    const start=i;
    while((src[i]>=65&&src[i]<=90)||src[i]===95||code(src[i]))i++;
    const name=s.slice(start,i);
    check(src[i]===40&&kind[name]>0);
    const k=kind[name];
    check(complex===(k>=kind.BOUNDED_SURFACE&&k<=kind.GEOMETRIC_REPRESENTATION_CONTEXT));
    type[id]=k;
    let depth=complex?1:0;
    for(;;){
      if(i>=src.length)fail();
      const c=src[i++];
      if(c===39) {
        // STEP strings escape a single quote as two consecutive quotes.
        for(;;){
          i=s.indexOf("'",i);
          if(i<0)fail();
          if(src[++i]!==39)break;
          i++;
        }
      } else if(c===35){
        i--;check(count<refs.length);refs[count++]=readId();
      } else if(c===40) { if(++depth>100)fail(); }
      else if(c===41) {
        if(--depth<0)fail();
        if(!depth){skip();check(src[i]===59);}
      }
      else if(c===59) {check(depth===0);break;}
      else if(c===47||c===34||c===61||c===0)fail();
    }
    if(complex){
      const text=s.slice(start,i).replace(/'(?:[^']|'')*'/g,"''");
      const parts=Array.from(text.matchAll(/([A-Z_][A-Z_0-9]*)\s*\(/g),m=>m[1]);
      check(complexTypes.has(parts.join(' ')));
    }
    skip();id++;
  }
  check(/^ENDSEC;\s*END-ISO-10303-21;\s*$/.test(s.slice(i)));
  const end=id;begin[end]=i;refStart[end]=count;
  for(let k=0;k<count;k++)if(refs[k]<low||refs[k]>=end)fail();
  const line=id=>s.slice(begin[id],begin[id+1]);
  const deps=id=>Array.from(refs.subarray(refStart[id],refStart[id+1]));
  const is=(id,name)=>type[id]===kind[name];
  const all=name=>{
    const out=[];for(let j=low;j<end;j++)if(type[j]===kind[name])out.push(j);
    return out;
  };
  const one=name=>{const a=all(name);check(a.length===1);return a[0];};
  return {src,begin,refs,refStart,low,end,type,line,deps,is,all,one};
}
const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
function vector(g,id) {
  const match=g.line(id).match(/,\s*\(([-+0-9.E,\s]+)\)\s*\)\s*;\s*$/);
  check(match);
  const xyz=match[1].split(',').map(v=>v.trim()?Number(v):NaN);
  check(xyz.length===3&&xyz.every(Number.isFinite));
  return xyz;
}
function placement(g,id) {
  check(g.is(id,'AXIS2_PLACEMENT_3D'));
  const v=g.deps(id);
  check(v.length===3);
  for(const [i,p] of v.entries()){
    check(g.is(p,i?'DIRECTION':'CARTESIAN_POINT'));
    check(same(vector(g,p),[[0,0,0],[0,0,1],[1,0,0]][i]));
  }
}

function graphProfile(g) {
  const {is,one,all,deps,line,refs,refStart,low,end,type}=g;
  const product=one('PRODUCT'),definition=one('PRODUCT_DEFINITION'),shape=one('PRODUCT_DEFINITION_SHAPE');
  const formation=one('PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE');
  check(same(deps(formation),[product])&&same(deps(definition),[formation,one('PRODUCT_DEFINITION_CONTEXT')]));
  check(same(deps(shape),[definition]));
  const root=one('SHAPE_REPRESENTATION'),brep=one('ADVANCED_BREP_SHAPE_REPRESENTATION'),
    surface=one('MANIFOLD_SURFACE_SHAPE_REPRESENTATION'),context=one('GEOMETRIC_REPRESENTATION_CONTEXT');
  const relations=all('SHAPE_REPRESENTATION_RELATIONSHIP');
  check(relations.length===2&&same(deps(relations[0]),[root,brep])&&same(deps(relations[1]),[root,surface]));
  check(same(deps(one('SHAPE_DEFINITION_REPRESENTATION')),[shape,root]));
  const unit=one('LENGTH_UNIT');
  check(/SI_UNIT\s*\(\s*\.MILLI\.\s*,\s*\.METRE\.\s*\)\s*\)\s*;\s*$/.test(line(unit))&&deps(context).includes(unit));
  const solids=deps(brep),shells=deps(surface);
  check(solids.pop()===context&&shells.pop()===context);
  const ba=solids.pop(),sa=shells.pop(),origin=deps(root);
  check(origin.length===4&&same(origin.slice(1),[ba,sa,context]));
  for(const a of origin.slice(0,3))placement(g,a);
  check(solids.length>=2&&solids.length<=80&&shells.length>=100&&shells.length<=10000);
  check(same(solids,all('MANIFOLD_SOLID_BREP'))&&same(shells,all('SHELL_BASED_SURFACE_MODEL')));
  const roots=[...solids,...shells],owner=new Uint16Array(end),models=[],consumed=new Uint8Array(end);
  for(const [ordinal,id] of roots.entries()){
    const open=ordinal>=solids.length,ref=deps(id);
    check(ref.length===1&&is(ref[0],open?'OPEN_SHELL':'CLOSED_SHELL'));
    const faces=deps(ref[0]);
    check(faces.length>0&&faces.length<=MAX_DEPENDENCIES&&faces.every(f=>is(f,'ADVANCED_FACE'))&&new Set(faces).size===faces.length);
    for(const face of faces){
      const r=deps(face),surface=r.pop();
      check(r.length&&r.length<=5000&&r.every((v,i)=>is(v,i?'FACE_BOUND':'FACE_OUTER_BOUND')));
      check(is(surface,'CYLINDRICAL_SURFACE')||is(surface,'PLANE')||is(surface,'B_SPLINE_SURFACE_WITH_KNOTS')||is(surface,'BOUNDED_SURFACE'));
    }
    const stack=[id];let bytes=0;
    while(stack.length){
      const p=stack.pop();
      if(owner[p]) {check(owner[p]===ordinal+1);continue;}
      check(type[p]>=kind.SHELL_BASED_SURFACE_MODEL&&type[p]<=kind.BOUNDED_CURVE);
      owner[p]=ordinal+1;bytes+=g.begin[p+1]-g.begin[p];
      for(let i=refStart[p];i<refStart[p+1];i++){
        const q=refs[i];
        if(type[q]>=kind.FACE_OUTER_BOUND&&type[q]<=kind.ORIENTED_EDGE){
          check(!consumed[q]);consumed[q]=1;
        }
        check(allowedReferences[type[p]]?.includes(type[q]));stack.push(q);
      }
    }
    models.push({id,shell:ref[0],faces,bytes});
  }
  const anchors=[],single=[],plates=[];
  for(let i=solids.length;i<models.length;i++){
    const item=models[i];
    if(item.faces.length>=500)plates.push(i);
    else if(item.faces.length===1){
      const [f]=item.faces,rr=deps(f);
      check(rr.length===2&&is(rr[0],'FACE_OUTER_BOUND')&&is(rr[1],'B_SPLINE_SURFACE_WITH_KNOTS'));
      single.push(i);
    } else anchors.push(i);
  }
  check(plates.length===1&&single.length>=100&&anchors.length>=1&&anchors.length<=12);
  const plate=plates[0];
  // Validate both directions across each representation boundary. This
  // rejects unrecognised inverse associations instead of silently losing them.
  for(let i=low;i<end;i++){
    if(owner[i])continue;
    if(type[i]>=kind.SHELL_BASED_SURFACE_MODEL&&type[i]<=kind.BOUNDED_CURVE)
      check(is(i,'CARTESIAN_POINT')||is(i,'AXIS2_PLACEMENT_3D')||is(i,'DIRECTION'));
    if(i===surface||i===brep)continue;
    for(let j=refStart[i];j<refStart[i+1];j++)check(!owner[refs[j]]);
  }
  check(models.reduce((n,m)=>n+m.faces.length,0)===all('ADVANCED_FACE').length);
  return {owner,models,brep,surface,solids:solids.map((_,i)=>i),ba,sa,anchors,single,plate};
}

// Walk the giant shell's actual edge graph. Four highly perforated faces
// form two complementary pairs. The regular holes are bounded by two
// cylindrical half-walls. Retain the common perimeter and every unusual or
// intersecting hole in all contexts. Anything less regular falls back.
function cluster(g,model) {
  const {deps,is}=g,faces=model.faces,major=[],walls=new Set(),wireLists=new Map();
  const edgeFaces=new Map(),links=new Map(faces.map(f=>[f,new Set()]));
  for(const f of faces) {
    const refs=deps(f),surface=refs.pop();
    if(refs.length>150) {check(is(surface,'B_SPLINE_SURFACE_WITH_KNOTS'));major.push(f);}
    if(is(surface,'CYLINDRICAL_SURFACE'))walls.add(f);
    check(refs.length&&refs.length<=5000);
    const wires=refs.map((bound,i)=>{
      check(is(bound,i?'FACE_BOUND':'FACE_OUTER_BOUND'));
      const loop=deps(bound);check(loop.length===1&&is(loop[0],'EDGE_LOOP'));
      const edges=deps(loop[0]).map(v=>{
        check(is(v,'ORIENTED_EDGE'));
        const item=deps(v);check(item.length===1&&is(item[0],'EDGE_CURVE'));
        const e=item[0];
        if(!edgeFaces.has(e))edgeFaces.set(e,[]);
        const a=edgeFaces.get(e);a.push(f);check(a.length<=2);
        return e;
      });
      check(edges.length);return {bound,edges};
    });
    wireLists.set(f,wires);
  }
  check(major.length===4);
  for(const [a,b] of edgeFaces.values())if(b&&b!==a) {links.get(a).add(b);links.get(b).add(a);}
  const components=[],seen=new Set(major);
  for(const first of faces) {
    if(seen.has(first))continue;
    const component=[],stack=[first],touch=new Set();
    while(stack.length) {
      const f=stack.pop();if(seen.has(f))continue;
      component.push(f);seen.add(f);
      for(const v of links.get(f))if(major.includes(v))touch.add(v);else stack.push(v);
    }
    check(touch.size>0);
    components.push({component,touch:[...touch].sort((a,b)=>a-b)});
  }
  const groups=new Map(),simple=new Set();
  for(const {component,touch} of components) {
    if(component.length!==2||!component.every(f=>walls.has(f)))continue;
    for(const f of component)simple.add(f);
    if(touch.length!==2)continue;
    const key=touch.join(',');
    if(!groups.has(key))groups.set(key,{touch,pairs:[]});
    groups.get(key).pairs.push(component);
  }
  const sorted=[...groups.values()].sort((a,b)=>b.pairs.length-a.pairs.length);
  check(sorted.length>=2&&sorted[1].pairs.length>100&&(!sorted[2]||sorted[2].pairs.length<sorted[1].pairs.length/4));
  const core=sorted.slice(0,2);
  check(new Set(core.flatMap(p=>p.touch)).size===4);
  const ordinary=new Set(),sideOf=new Map(),pairOf=new Map();
  for(const {touch,pairs} of core) {
    const score=f=>wireLists.get(f).reduce((s,r)=>s+r.edges.length,0);
    const [first,last]=touch.sort((a,b)=>score(a)-score(b));
    check(score(last)>score(first)*1.25);
    for(const pair of pairs)for(const f of pair){ordinary.add(f);sideOf.set(f,first);pairOf.set(f,pair);}
    // A core cylinder pair must meet each of the two caps at exactly one
    // inner wire. Original free edges may occur on an OPEN_SHELL, but no
    // retained wire may be interleaved with a neighbouring cylinder pair.
    for(const cap of touch){
      const covered=new Set();
      for(const [i,{edges}] of wireLists.get(cap).entries()){
        const walls=new Set(edges.flatMap(e=>edgeFaces.get(e)).filter(v=>v!==cap));
        const pair=pairOf.get([...walls].find(f=>ordinary.has(f)));
        if(!pair)continue;
        check(i&&walls.size===2&&pair.every(f=>walls.has(f))&&!covered.has(pair));
        covered.add(pair);
      }
      check(covered.size===pairs.length);
    }
  }
  const special=faces.filter(f=>!major.includes(f)&&!ordinary.has(f));
  check(special.length>0&&special.length<faces.length*.2);
  function variant(targets) {
    const full=new Set(targets);
    const retained=new Set(faces.filter(f=>!major.includes(f)&&
      (targets.length?(!ordinary.has(f)||full.has(sideOf.get(f))):!simple.has(f))));
    const edits=new Map();
    for(const f of major)if(!full.has(f)){
      const keep=[];
      for(const [i,{bound,edges}] of wireLists.get(f).entries()){
        const neighbours=edges.flatMap(e=>edgeFaces.get(e)).filter(v=>v!==f&&!major.includes(v));
        const needed=neighbours.some(v=>retained.has(v)&&!ordinary.has(v));
        if(!i||needed)keep.push(bound);
      }
      edits.set(f,keep);
    }
    const list=[],ordinals=[];
    for(const [ordinal,f] of faces.entries()){
      if(!major.includes(f)&&!retained.has(f))continue;
      list.push(f);
      ordinals.push(major.includes(f)&&!full.has(f)?-1:ordinal);
    }
    edits.set(model.shell,list);
    return {edits,ordinals};
  }
  const panelLoops=new Map(major.map(f=>[faces.indexOf(f),wireLists.get(f).length]));
  return {core,variant,panelLoops};
}

function replacement(g,id,list) {
  const previous=g.line(id);
  const items=list.map((k,i)=>(i&&i%10===0?'\n':'')+'#'+k).join(',');
  const tokens=previous.matchAll(/'(?:[^']|'')*'|\(\s*#[\d#,\s]+\)/g);
  const matches=Array.from(tokens).filter(m=>m[0][0]==='(');
  check(matches.length===1);
  const {0:span,index}=matches[0];
  const before=g.deps(id);
  if(!g.is(id,'OPEN_SHELL'))before.pop(); // context or supporting surface
  check(same(before,Array.from(span.matchAll(/#(\d+)/g),m=>Number(m[1]))));
  return encoder.encode(previous.slice(0,index)+'('+items+')'+previous.slice(index+span.length));
}

// Follow the *edited* lists at the shell and face nodes. Every other source
// record recursively includes every original dependency without exception.
function closure(g,root,edits){
  const include=new Uint8Array(g.end),stack=[root];
  while(stack.length){
    const id=stack.pop();if(include[id])continue;
    include[id]=1;
    const change=edits.get(id);
    if(change){
      for(const child of change)stack.push(child);
      // ADVANCED_FACE retains its supporting surface after the wire list.
      if(id!==root)stack.push(g.refs[g.refStart[id+1]-1]);
    }
    else for(let k=g.refStart[id];k<g.refStart[id+1];k++)stack.push(g.refs[k]);
  }
  for(const id of edits.keys())check(include[id]);
  return include;
}

// All original vertex extremes must be present in the shared context, not
// just somewhere in the final union. The ratio-based OCCT parameter depends
// on scale. The resulting meshes of the common anchors are also compared
// bit for bit across readers. Only absolute retries use the size estimate.
function contextScale(g,profile,common){
  const {plate,models,owner}=profile;
  const full=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity],fixed=full.slice();
  const keep=closure(g,models[plate].id,common.edits);
  const anchors=new Set([...profile.solids,...profile.anchors]);
  for(const p of g.all('VERTEX_POINT')){
    const xyz=vector(g,g.refs[g.refStart[p]]);
    for(let k=0;k<3;k++){
      full[k]=Math.min(full[k],xyz[k]);full[k+3]=Math.max(full[k+3],xyz[k]);
      if(keep[p]||anchors.has(owner[p]-1)){
        fixed[k]=Math.min(fixed[k],xyz[k]);fixed[k+3]=Math.max(fixed[k+3],xyz[k]);
      }
    }
  }
  check(same(fixed,full));
  const average=(full[3]-full[0]+full[4]-full[1]+full[5]-full[2])/3;
  check(average>0&&Number.isFinite(average));
  return average;
}

function build(g,profile,job){
  const {begin,src,low,end}=g;
  const {owner,models,brep,surface,ba,sa,plate}=profile;
  const active=new Uint8Array(models.length+1);
  active[0]=1;
  for(const id of job.items)active[id+1]=1;
  const changes=new Map();
  if(job.retry)changes.set(brep,replacement(g,brep,[...job.solids.map(i=>models[i].id),ba]));
  changes.set(surface,replacement(g,surface,[...job.shells.map(i=>models[i].id),sa]));
  let include=null;
  if(job.variant){
    const {edits}=job.variant;
    for(const [id,list] of edits)changes.set(id,replacement(g,id,list));
    include=closure(g,models[plate].id,edits);
  }
  // Copy runs of original records directly, never convert control points,
  // transforms, knot vectors or units to text a second time.
  const chunks=[];let from=0,total=0;
  const flush=pos=>{if(pos>from){chunks.push(src.subarray(from,pos));total+=pos-from;}};
  for(let id=low;id<end;id++){
    const number=owner[id];
    if(!active[number]||(include&&number===plate+1&&!include[id])){
      flush(begin[id]);from=begin[id+1];
    } else if(changes.has(id)){
      const bytes=changes.get(id);flush(begin[id]);from=begin[id+1];chunks.push(bytes);total+=bytes.length;
    }
  }
  flush(src.length);
  // Bounding source and subset sizes independently avoids one very large
  // payload being copied into several simultaneous 32-bit OCCT instances.
  check(total>0&&total<=src.length+50000&&total<=32*MiB);
  const output=new Uint8Array(total);let k=0;
  for(const bytes of chunks){output.set(bytes,k);k+=bytes.length;}
  return output.buffer;
}

function makePlan(buffer,{workers=4,detail=false}={}){
  check(looksLikeFlatStep(buffer)&&Number.isInteger(workers)&&workers>=2&&workers<=7);
  const g=indexRecords(buffer),profile=graphProfile(g);
  const {solids,single,anchors,plate,models}=profile;
  const shared=[...solids,...anchors].reduce((n,id)=>n+models[id].bytes,0);
  check(shared<=5*MiB&&models[plate].bytes<=26*MiB);
  const {core,variant,panelLoops}=cluster(g,models[plate]);
  const common=variant([]),average=contextScale(g,profile,common);
  const ratio=detail ? .00025 : .001;
  const params={linearUnit:'millimeter',linearDeflectionType:'bounding_box_ratio',linearDeflection:ratio,angularDeflection:detail ? .16 : .32};
  // A fine two-face job can exceed the 32-bit OCCT heap. Split into four
  // smaller jobs and execute in two passes even when CPU count is high.
  const full=!detail&&workers<=2,paired=!detail&&workers>=3&&workers<6;
  const jobs=[];
  function job(items,targets,patches=[],retry=0) {
    const fineContext=retry===1&&!detail;
    const s=retry&&!fineContext?[...solids].sort((a,b)=>models[a].bytes-models[b].bytes).slice(0,2).sort((a,b)=>a-b):solids;
    const shells=[...items].sort((a,b)=>a-b);
    const kind=retry?'retry':patches.length?'patch':'plate';
    const selection=targets?(targets.length?variant(targets):common):null;
    // First recover empty standard patches with the same context and
    // settings as a normal high-detail import. Reserve progressively tighter
    // absolute limits for patches that even the high-detail pass missed.
    const options=fineContext?{...params,linearDeflection:.00025,angularDeflection:.16}:
      retry?{...params,linearDeflectionType:'absolute_value',angularDeflection:.16,
        linearDeflection:Math.min(average*.000125,.08)/2**(retry-1)}:params;
    return {kind,solids:s,shells,items:[...s,...shells],patches,retry,
      params:options,variant:selection,ordinals:selection?.ordinals||null};
  }
  const fixed=[plate,...anchors];
  if(full)jobs.push(job(fixed,null));
  else if(paired)for(const group of core)jobs.push(job(fixed,group.touch));
  else {
    // The two faces of each perforated panel share the same cylinder walls.
    // The less expensive side supplies those walls to keep the jobs balanced.
    for(const i of [1,0])for(const group of core)jobs.push(job(fixed,[group.touch[i]]));
  }
  const patchCount=detail?(workers>=5?3:2):workers-jobs.length;
  const patchJobs=Array.from({length:patchCount},()=>[]);
  for(const [i,index] of single.entries())patchJobs[i%patchCount].push(index);
  for(const patches of patchJobs)jobs.push(job([...fixed,...patches],[],patches));
  const coverage=new Uint8Array(models[plate].faces.length);
  for(const j of jobs)if(j.kind==='plate') {
    if(j.ordinals)for(const i of j.ordinals){if(i>=0)coverage[i]++;}
    else coverage.fill(1);
  }
  check(coverage.every(n=>n>0));
  const patchIds=new Set(single);
  return {jobs,plate,panelLoops,detail,workers,solids:solids.length,faceCounts:models.map(m=>m.faces.length),
    retryGuard:Math.max(.02,average*.0005),
    originalCount:models.length,patchIds,mode:full?'shell':paired?'pair':'face',
    build:j=>build(g,profile,j),
    endpoints(i){
      check(patchIds.has(i));
      const face=models[i].faces[0],bound=g.deps(face)[0],loop=g.deps(bound)[0];
      const vertices=new Set();
      for(const edge of g.deps(loop)){
        const ref=g.deps(edge)[0];
        check(g.is(ref,'EDGE_CURVE'));
        for(const v of g.deps(ref).slice(0,2))vertices.add(v);
      }
      return Array.from(vertices,id=>{
        check(g.is(id,'VERTEX_POINT'));
        return vector(g,g.deps(id)[0]);
      });
    },
    retry(ids,pass){
      check(Number.isInteger(pass)&&pass>=1&&pass<=3&&ids.length&&ids.every(i=>patchIds.has(i))&&new Set(ids).size===ids.length);
      if(pass===1&&!detail)return job([...fixed,...ids],[],ids,pass);
      return job([...ids,...anchors],null,ids,pass);
    }
  };
}

// The job buffers are valid STEP documents in their own right. The caller
// retains the original buffer for an unmodified fallback. All shape IDs and
// face ordinals below are source order, never completion order.
export function planParallelStep(buffer,options) {
  try {return makePlan(buffer,options);}
  catch {return null;}
}

export function stepLanes(plan){
  if(!plan.detail)return plan.jobs.map((_,id)=>[id]);
  // Each lane alternates heavy and lighter panels. Dedicated short-lived
  // workers release WASM memory before the next item starts.
  const lanes=[[0,3],[2,1]];
  for(let i=4;i<plan.jobs.length;i++) {
    if(lanes.length<plan.workers)lanes.push([i]);
    else lanes[lanes.length===2?(i-4)%2:2].push(i);
  }
  return lanes;
}

