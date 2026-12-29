// Offline tests. All STEP content below is synthetic, contains no production
// drawing, and exercises the partition graph without asking OCCT to render it.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {MIN_BYTES,looksLikeFlatStep,planParallelStep,stepLanes} from '../step-parallel-split.js';
import {packStepChunk,createStepMerger,buffersOf} from '../step-parallel-merge.js';
import {stepWorkerCount,tryParallelStep} from '../step-parallel.js';

const encode=s=>new TextEncoder().encode(s).buffer;
const decode=b=>new TextDecoder().decode(b);
const header="ISO-10303-21;\nHEADER;\nFILE_NAME('','','','','ST-DEVELOPER v19.2','Rhino 8.30','');\n"+
  "FILE_SCHEMA (('CONFIG_CONTROL_DESIGN'));\nENDSEC;\nDATA;\n";
const footer='ENDSEC;\nEND-ISO-10303-21;\n';
const padded=s=>encode(s+' '.repeat(MIN_BYTES+1));
const ids=values=>values.map(n=>'#'+n).join(',');
function graph() {
  const list=[];
  const put=s=>{list.push(s);return list.length;};
  const point=put("CARTESIAN_POINT('',(0.,0.,0.))"),z=put("DIRECTION('',(0.,0.,1.))"),x=put("DIRECTION('',(1.,0.,0.))");
  const position=()=>put('AXIS2_PLACEMENT_3D($,'+ids([point,z,x])+')');
  const unit=put('(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))');
  const uncertainty=put("UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(0.001),#"+unit+",'','')");
  const context=put("(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#"+uncertainty+")) GLOBAL_UNIT_ASSIGNED_CONTEXT((#"+unit+")) REPRESENTATION_CONTEXT('',''))");
  const origin=position(),ba=position(),sa=position();
  const rep=put("SHAPE_REPRESENTATION('Doc',("+ids([origin,ba,sa])+'),#'+context+')');
  const product=put("PRODUCT('Doc','Doc','',())");
  const formation=put("PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE('D','',#"+product+',.MADE.)');
  const dc=put("PRODUCT_DEFINITION_CONTEXT('design',$,'design')");
  const pd=put("PRODUCT_DEFINITION('D','',"+ids([formation,dc])+')');
  const pds=put("PRODUCT_DEFINITION_SHAPE('','',#"+pd+')');
  put('SHAPE_DEFINITION_REPRESENTATION('+ids([pds,rep])+')');
  const body=(open,faces)=>{
    const shell=put((open?'OPEN_SHELL':'CLOSED_SHELL')+"('',("+ids(faces)+'))');
    return put(open?"SHELL_BASED_SURFACE_MODEL('Body',(#"+shell+'))':"MANIFOLD_SOLID_BREP('Solid',#"+shell+')');
  };
  const face=(bounds,surface)=>put("ADVANCED_FACE('',("+ids(bounds)+'),#'+surface+',.T.)');
  const edge=()=>put("EDGE_CURVE('')");
  const bound=(es,outer=true)=>{
    const items=es.map(e=>put("ORIENTED_EDGE('',*,*,#"+e+',.T.)'));
    const loop=put("EDGE_LOOP('',("+ids(items)+'))');
    return put((outer?'FACE_OUTER_BOUND':'FACE_BOUND')+"('',#"+loop+',.T.)');
  };
  const solidFaces=[];
  for(let i=0;i<2;i++){
    const pt=put("CARTESIAN_POINT('',("+(i+1)+',2.,3.))');
    const v=put("VERTEX_POINT('',#"+pt+')');
    solidFaces.push(body(false,[face([bound([put("EDGE_CURVE('',#"+v+')')])],put("PLANE('')"))]));
  }
  const solidRep=put("ADVANCED_BREP_SHAPE_REPRESENTATION('solids',("+ids([...solidFaces,ba])+'),#'+context+')');
  const mainFaces=[],shared=[];
  for(let pair=0;pair<2;pair++){
    const lower=[],upper=[];
    for(let i=0;i<151;i++){
      const a=edge(),b=edge(),c=edge(),d=edge(),e=edge(),f=edge(),seam=edge();
      lower.push(bound([a,b],false));upper.push(bound([c,d,e,f],false));
      mainFaces.push(face([bound([a,c,d,seam])],put("CYLINDRICAL_SURFACE('')")));
      mainFaces.push(face([bound([b,e,f,seam])],put("CYLINDRICAL_SURFACE('')")));
    }
    for(const holes of [lower,upper]){
      const common=edge();shared.push(common);
      mainFaces.push(face([bound([common]),...holes],put("B_SPLINE_SURFACE_WITH_KNOTS('')")));
    }
  }
  mainFaces.push(face([bound(shared)],put("PLANE('')")));
  const shells=[body(true,mainFaces)];
  for(let i=0;i<102;i++){
    const pt=put("CARTESIAN_POINT('',(1.5,2.,3.))"),v=put("VERTEX_POINT('',#"+pt+')');
    const curve=put("EDGE_CURVE('trim',#"+v+')');
    shells.push(body(true,[face([bound([curve])],put("B_SPLINE_SURFACE_WITH_KNOTS('')"))]));
  }
  shells.push(body(true,[face([bound([edge()])],put("PLANE('')")),face([bound([edge()])],put("PLANE('')"))]));
  const surface=put("MANIFOLD_SURFACE_SHAPE_REPRESENTATION('shells',("+ids([...shells,sa])+'),#'+context+')');
  for(const child of [solidRep,surface])put("SHAPE_REPRESENTATION_RELATIONSHIP('','',"+ids([rep,child])+')');
  return header+list.map((text,i)=>'#'+(i+1)+'='+text+';\n').join('')+footer;
}

test('Bounded worker choices and opt-out on low-memory or non-worker platforms',async()=>{
  for(const hw of [{},{hardwareConcurrency:4},{hardwareConcurrency:18,deviceMemory:4}])
    assert.equal(stepWorkerCount({},hw),0);
  const large={hardwareConcurrency:18,deviceMemory:8};
  assert.equal(stepWorkerCount({},large),4);
  assert.equal(stepWorkerCount({maxWorkers:7},large),7);
  assert.equal(stepWorkerCount({maxWorkers:7},{hardwareConcurrency:18}),4);
  assert.equal(stepWorkerCount({detail:true},{hardwareConcurrency:18}),0);
  assert.equal(stepWorkerCount({detail:true},{hardwareConcurrency:8,deviceMemory:6}),0);
  assert.equal(stepWorkerCount({detail:true},large),4);
  assert.equal(stepWorkerCount({maxWorkers:3},large),3);
  assert.equal(stepWorkerCount({maxWorkers:1},large),0);
  assert.equal(stepWorkerCount({lowMemory:true},large),0);
  assert.equal(stepWorkerCount({detail:true},{hardwareConcurrency:6}),0);
  const sample=readFileSync(new URL('../assets/drive.step',import.meta.url));
  const input=sample.buffer.slice(sample.byteOffset,sample.byteOffset+sample.byteLength);
  assert.equal(planParallelStep(input),null);
  assert.equal(await tryParallelStep(input),null);
  assert.equal(input.byteLength,sample.byteLength);
  const cancel=new AbortController();cancel.abort();
  await assert.rejects(tryParallelStep(input,{signal:cancel.signal}),{name:'AbortError'});
});

test('Single-product typed dependency graph has full source coverage and retains only defined references',()=>{
  const source=padded(graph());
  assert.ok(looksLikeFlatStep(source));
  for(const workers of [2,3,4,5,6,7]){
    const plan=planParallelStep(source,{workers});assert.ok(plan);
    assert.equal(plan.originalCount,106);
    assert.deepEqual([...plan.panelLoops.values()],[152,152,152,152]);
    assert.equal(plan.jobs.length,workers);
    const ordinals=new Set(),patches=new Set();
    for(const job of plan.jobs){
      if(job.kind==='plate')for(const id of job.ordinals||Array.from({length:609},(_,i)=>i))if(id>=0)ordinals.add(id);
      for(const id of job.patches){assert.ok(!patches.has(id));patches.add(id);}
      const step=decode(plan.build(job));
      const definitions=new Set([...step.matchAll(/^#(\d+)=/gm)].map(m=>m[1]));
      for(const [_,v] of step.matchAll(/#(\d+)/g))assert.ok(definitions.has(v),'missing #'+v);
      assert.ok(step.startsWith(header)&&step.includes(footer));
    }
    assert.equal(ordinals.size,609);assert.equal(patches.size,102);
    const first=[...patches][0];
    assert.deepEqual(plan.endpoints(first),[[1.5,2,3]]);
    const retry=plan.retry([first],1);
    assert.equal(retry.params.linearDeflectionType,'bounding_box_ratio');
    assert.equal(retry.params.linearDeflection,.00025);
    assert.equal(retry.params.angularDeflection,.16);
    const tighter=plan.retry([first],2);
    assert.equal(tighter.params.linearDeflectionType,'absolute_value');
    assert.ok(tighter.params.linearDeflection<1/1000);
    assert.throws(()=>plan.retry([plan.plate],1));
    assert.throws(()=>plan.retry([...retry.patches,...retry.patches],1));
    assert.equal(plan.jobs[0].params.linearDeflectionType,'bounding_box_ratio');
  }
  for(const workers of [2,4,7]){
    const plan=planParallelStep(source,{workers,detail:true}),lanes=stepLanes(plan);
    assert.equal(plan.mode,'face');
    assert.deepEqual(lanes.flat().sort(),plan.jobs.map((_,i)=>i));
    assert.ok(lanes.length<=workers);
    assert.equal(lanes.filter(l=>l.some(i=>plan.jobs[i].kind==='plate')).length,2);
  }
  assert.ok(source.byteLength>MIN_BYTES);
});

test('Quoted semicolons and escaped names survive extraction without changing real identifiers',()=>{
  const source=padded(graph().replace("PRODUCT('Doc'", "PRODUCT('Doc''s ''#123;'''")
    .replace("'shells',(","'shells (#123,#98)',( "));
  const plan=planParallelStep(source);
  assert.ok(plan);
  for(const job of plan.jobs){
    const text=decode(plan.build(job));
    assert.ok(text.includes("Doc''s ''#123;''"));
    assert.ok(text.includes("'shells (#123,#98)'"));
  }
});

test('Unexpected units, transforms, hierarchy, colors, exporter, references or records never use split import',()=>{
  const fixture=graph();
  for(const mutate of [
    s=>s.replace('Rhino 8.30','other CAD'),
    s=>s.replace('CONFIG_CONTROL_DESIGN','AUTOMOTIVE_DESIGN'),
    s=>s.replace('SI_UNIT(.MILLI.,.METRE.)','SI_UNIT($,.METRE.)'),
    s=>s.replace('NAMED_UNIT(*)','NAMED_UNIT(*) STYLED_ITEM()'),
    s=>s.replace("PRODUCT_DEFINITION_CONTEXT('design',$,'design')","PRODUCT_DEFINITION_CONTEXT('design',$,'design')STYLED_ITEM()"),
    s=>s.replace(/PRODUCT_DEFINITION_SHAPE\('','',#\d+\)/,"PRODUCT_DEFINITION_SHAPE('','',#1)"),
    s=>s.replace('(1.,0.,0.)','(0.,1.,0.)'),
    s=>s.replace("DIRECTION('',(1.,0.,0.))","DIRECTION('note,(1.,0.,0.)',(0.,1.,0.))"),
    s=>s.replace("PRODUCT_DEFINITION_SHAPE(","NEXT_ASSEMBLY_USAGE_OCCURRENCE("),
    s=>s.replace("PRODUCT_DEFINITION_SHAPE(","STYLED_ITEM("),
    s=>s.replace("SHAPE_REPRESENTATION_RELATIONSHIP(","REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION("),
    s=>s.replace('#3=', '#2='),s=>s.replace('#1,#2,#3','#999999,#2,#3'),
    s=>s.replace("PRODUCT('Doc','Doc','',())","PRODUCT('Doc','Doc','',(#88))"),
    s=>s.replace(/#(\d+)=EDGE_CURVE\(''\)/,"#$1=EDGE_CURVE('',#$1)"),
    s=>s.replace("FACE_BOUND('',","FACE_OUTER_BOUND('',"),
    s=>s.replace("CARTESIAN_POINT('',(1.5,2.,3.))","CARTESIAN_POINT('',(3000.,2.,3.))"),
    s=>s.replace(/OPEN_SHELL\('',\(#(\d+),#\d+,/,"OPEN_SHELL('',(#$1,#$1,"),
    s=>s.replace(/#(\d+)=SHELL_BASED_SURFACE_MODEL\('Body',\(#\d+\)\)/,"#$1=SHELL_BASED_SURFACE_MODEL('Body',(#1))"),
    s=>s.replace("CYLINDRICAL_SURFACE(","UNKNOWN_BODY("),
    s=>s.replace('ENDSEC;\nEND-ISO-10303-21;','')
  ]) {
    const changed=mutate(fixture);assert.notEqual(changed,fixture);
    assert.equal(planParallelStep(padded(changed)),null);
  }
});

const triangle=offset=>[[offset,0,0],[offset+1,0,0],[offset,1,0]];
function rawMesh(codes) {
  const p=[],n=[],t=[],faces=[];
  for(const code of codes){
    const start=t.length/3;
    if(code!==null)for(const point of triangle(code)){t.push(p.length/3);p.push(...point);n.push(0,0,1);}
    faces.push({first:start,last:t.length/3-1,color:null});
  }
  return {name:'',attributes:{position:{array:p},normal:{array:n}},index:{array:t},brep_faces:faces};
}
function raw(list) {
  const group=(start,count)=>({name:'COMPOUND',meshes:Array.from({length:count},(_,i)=>start+i),children:[]});
  return {success:true,root:{name:'',meshes:[],children:[{name:'Doc',meshes:[],children:[group(0,2),group(2,list.length-2)]}]},
    meshes:list.map(rawMesh)};
}
function mergeData() {
  const common={items:[0,1,2,5],solids:[0,1],kind:'plate'};
  const jobs=[{...common,ordinals:[0,1,-1]},{...common,ordinals:[0,-1,2]},
    {...common,items:[0,1,2,3,4,5],ordinals:[-1,-1,-1],kind:'patch'}];
  const plan={jobs,plate:2,patchIds:new Set([3,4]),originalCount:6,faceCounts:[1,1,3,1,1,1],solids:2,endpoints:()=>[[0,0,0]]};
  const merge=createStepMerger(plan);
  const run=(i,mutate=()=>{})=>{
    const list=[[[1],[2],[10,20,2000],[6]],[[1],[2],[10,3000,30],[6]],[[1],[2],[1000,2000,3000],[4],[null],[6]]][i];
    const result=raw(list);mutate(result);
    return merge.accept(jobs[i],packStepChunk(result,2,list.length));
  };
  const retry={kind:'retry',items:[0,1,4,5],solids:[0,1]};
  return {merge,run,retry};
}
test('Out-of-order workers preserve original face order, shell indices and missing-slot remapping',()=>{
  const {merge,run}=mergeData();
  assert.deepEqual(run(2),[4]);run(1);run(0);
  const out=merge.finish();
  assert.equal(out.originalCount,6);assert.equal(out.skipped,1);assert.equal(out.recovered,0);
  assert.equal(out.meshes[3].positions[0],4);assert.equal(out.meshes[4].positions[0],6);
  assert.deepEqual([...out.meshes[2].positions],[10,20,30].flatMap(x=>triangle(x).flat()));
  assert.deepEqual([...out.meshes[2].indices],Array.from({length:9},(_,i)=>i));
  assert.deepEqual(out.root.children[0].children[1].meshes,[2,3,4]);
  assert.equal(new Set(buffersOf(out)).size,15);
});
test('Only failed patches can be recovered, retaining every existing mesh',()=>{
  const {merge,run,retry}=mergeData();run(0);run(1);run(2);
  const candidate=raw([[1],[2],[null],[6]]);
  assert.deepEqual(merge.accept(retry,packStepChunk(candidate,2,4)),[4]);
  const m=rawMesh(Array.from({length:12},(_,i)=>i));
  m.brep_faces=[{first:0,last:11,color:null}];candidate.meshes[2]=m;
  assert.deepEqual(merge.accept({...retry},packStepChunk(candidate,2,4)),[4]); // disconnected
  const p=[0,0,0],n=[0,0,1],t=[];
  for(let j=0;j<12;j++){
    const angle=j*Math.PI/6;
    p.push(Math.cos(angle)-1,Math.sin(angle),0);n.push(0,0,1);t.push(0,j+1,1+(j+1)%12);
  }
  p[0]=-1;
  m.index.array=t;m.attributes.position.array=p;m.attributes.normal.array=n;
  m.name='wrong';
  const mismatch=mergeData();mismatch.run(0);mismatch.run(1);mismatch.run(2);
  assert.throws(()=>mismatch.merge.accept({...retry},packStepChunk(candidate,2,4)));
  assert.throws(()=>mismatch.merge.finish());
  m.name='';
  assert.deepEqual(merge.accept({...retry},packStepChunk(candidate,2,4)),[]);
  const out=merge.finish();
  assert.equal(out.recovered,1);assert.equal(out.skipped,0);
  assert.equal(out.meshes[4].indices.length,36);
});
test('Reject inconsistent overlap, dangling triangles, changed anchors, colors or assembly references',()=>{
  for(const mutate of [
    o=>o.meshes[2].attributes.position.array[0]++,
    o=>o.meshes[2].attributes.normal.array[0]++,
    o=>o.meshes[2].index.array[0]=1,
    o=>o.meshes[2].index.array[0]=NaN,
    o=>o.meshes[0].name='different',
    o=>o.meshes[2].brep_faces[0].color=[1,0,0],
    o=>o.meshes[3].attributes.position.array[0]=Infinity,
    o=>o.root.children[0].children[1].meshes.reverse()
  ]){
    const {merge,run}=mergeData();run(0);
    assert.throws(()=>run(1,mutate));assert.throws(()=>merge.finish());
  }
});

test('Missing support faces and incomplete work cannot yield a parallel result',()=>{
  const a=mergeData();
  a.run(0);a.run(1);assert.throws(()=>a.merge.finish());
  const b=mergeData();b.run(0);b.run(2);
  assert.throws(()=>b.run(1,o=>o.meshes[2]=rawMesh([10,null,30])));
  assert.throws(()=>b.merge.finish());
  const c=mergeData();c.run(0);c.run(2);
  assert.throws(()=>c.run(1,o=>o.meshes[3].name='bad anchor'));
  assert.throws(()=>c.merge.finish());
});

test('Perforated panels require the source boundary count, orientation and connected surface',()=>{
  function panel(mode){
    const job={items:[0,1,2],solids:[0,1],kind:'plate',ordinals:mode==='whole'?null:[0]};
    const plan={jobs:[job],plate:2,patchIds:new Set(),originalCount:3,faceCounts:[1,1,1],solids:2,panelLoops:new Map([[0,2]])};
    const merge=createStepMerger(plan);
    const data=raw([[1],[2],[3]]),panel=data.meshes[2],p=[],n=[],t=[];
    for(const r of [2,1])for(const [x,y] of [[r,0],[0,r],[-r,0],[0,-r]]){
      p.push(x,y,0);n.push(0,0,mode==='inverted'?-1:1);
    }
    for(let a=0;a<4;a++){
      const b=(a+1)%4;
      t.push(a,b,4+b,a,4+b,4+a);
    }
    if(mode==='filled')t.push(4,5,6,4,6,7);
    if(mode==='doubled')t.push(0,1,5);
    if(mode==='broken')t.splice(0,3);
    panel.attributes.position.array=p;panel.attributes.normal.array=n;panel.index.array=t;
    panel.brep_faces=[{first:0,last:t.length/3-1,color:null}];
    merge.accept(job,packStepChunk(data,2,3));
    return merge.finish();
  }
  for(const mode of ['split','whole'])assert.equal(panel(mode).meshes[2].indices.length,24);
  for(const mode of ['inverted','filled','doubled','broken'])assert.throws(()=>panel(mode));
});
