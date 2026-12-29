// Node-only synthetic tests. No file under test comes from an engineering project.
import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {readOL,edgeAt} from '../creo-geometry.js';
import {readNative,savedProperties,savedEnvelope} from '../creo-native.js';
import {composePlacement,createCreoCatalog,inspectCreo,isCreo,loadCreoGeometry} from '../creo.js';

const B=(...parts)=>Buffer.concat(parts.map(s=>typeof s==='number'?Buffer.from([s]):typeof s==='string'?Buffer.from(s,'latin1'):s));
const u=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b};
const f=(...values)=>Buffer.concat(values.map(v=>{const b=Buffer.alloc(4);b.writeFloatLE(v);return b}));
const d=v=>{const b=Buffer.alloc(8);b.writeDoubleBE(v);return B(237,b)};
const tag=(key,body=Buffer.alloc(0))=>B(u(key),u(body.length),body);
function ol(records=[],mesh=[],generation=7){
  const entries=[[],mesh,[],records].map((r,i)=>gzipSync(B(tag(0x1000002,u(i)),...r,tag(0))));
  const n=entries.length+1;let offset=22+8*n;
  const dir=entries.map((s,i)=>{const entry=B(u(0x1000000+i),u(offset));offset+=s.length;return entry});
  return B('DIV-OL0'+generation+'BL',u(1),u(4+n*8),u(n),...dir,u(0xffffff),u(offset),...entries);
}
const line=(xyz=[0,0,0],delta=[.001,0,0])=>tag(20,B(5,0,f(...xyz,...delta),0));
const arc=()=>tag(20,B(1,8,f(.001,.002,.003,.005,0,0,0,.005,0,0,Math.PI/2),0));
const triBlock=tag(0x1000016,B(0,u(4),f(0,0,0,.001,0,0,0,.001,0,.001,.001,0)));
const patch=tag(0x100000d,Buffer.alloc(13));
const crc=s=>{
  let a=0,b=0;
  for(const byte of s){a=(a+byte)&65535;b=(b+a)&65535}
  return [a,b].map(v=>v.toString(16).padStart(4,'0')).join(' ');
};
function native(name,chunks={},folder='',type=null){
  const kind=type||(/\.asm/i.test(name)?'ASSEMBLY':'PART');
  const header='#UGC:2 '+kind+' 0\n#Creo Parametric 12.4.0.0\n#UGC_TOC 2 32 81 17###\n';
  let dir='',offset=2048-header.indexOf('#Creo ');
  const sections=Object.entries(chunks).map(([tag,contents])=>{
    const buf=B('#'+tag+'\n',contents);
    dir+=tag+' '+offset.toString(16)+' '+buf.length.toString(16)+' '+contents.length.toString(16)+
      ' 2552 9 -1 '+crc(contents)+'###\n';
    offset+=buf.length;
    return buf;
  });
  const f=new File([B((header+dir+'#END_OF_TOC_HEADER\n').padEnd(2048,' '),...sections)],name);
  if(folder)Object.defineProperty(f,'webkitRelativePath',{value:folder+'/'+name});
  return f;
}
const axis=[1,0,0,0,1,0,0,0,1,0,0,0];
const units='PTC_UNITS_LENGTH\0\xe23mm\0PTC_UNITS_MASS\0\xe23g\0';
function asm(...rows){
  return B(units,'\xe0\0members\0\xf1\xf8',rows.length,'\xf7\x21\xfb\xe3',...rows.map(([name,frame=axis],i)=>{
    const label=(type,s)=>i?'':B(224,type,s,0);
    const stem=name.slice(0,-4);
    const value=Buffer.from(stem,'utf8');
    return B(label(1,'id'),i+1,label(1,'type'),name.endsWith('.asm')?1:2,
      label(10,'name'),value,0,label(10,'family_name'),value,0,label(0,'tha_ref'),225,
      ...['e1','e2','e3','origin'].map((labelName,j)=>B(label(2,labelName),i?'':'\xf8\x03',
        ...frame.slice(j*3,j*3+3).map(x=>x===0?24:x===1?15:x===-1?16:d(x)))),
      i===rows.length-1?244:227);
  }));
}
const simple={NeuPrtSld:B(units),CGFPersistTable:ol([line(),arc()])};

test('OL keeps analytical radii, endpoint coordinates and polyline ownership in millimetres',async()=>{
  const polyline=tag(20,B(7,0,u(3),f(.001,0,0,.002,.001,0,.004,0,0),0));
  const g=await readOL(ol([line(),arc(),polyline]));
  assert.deepEqual([...g.kinds],[5,1,7]);
  assert.deepEqual([...edgeAt(g,0).end],[1,0,0]);
  const circle=edgeAt(g,1);
  assert.equal(circle.radius,5);
  assert.deepEqual([...circle.center],[1,2,3]);
  assert.ok(Math.abs(circle.start[0]-6)<1e-6);
  assert.ok(Math.abs(circle.end[0]-1)<1e-6);
  assert.equal(edgeAt(g,g.segments-1).index,2);
  assert.equal(edgeAt(g,g.segments),null);
  assert.equal(g.triangles,0);
});

test('OL handles planar tessellations, TRISTRIP winding and rational curves',async()=>{
  const strip=tag(0x1a,B(u(0),u(1),u(2),u(3)));
  const spline=tag(20,B(6,2,1,u(2),u(4),f(0,0,1,1),u(2),f(0,0,0,1,.002,0,0,2),0));
  const g=await readOL(ol([spline],[patch,triBlock,strip],9));
  assert.equal(g.triangles,2);
  assert.deepEqual([...g.faces.slice(9)],[0,1,0,1,0,0,1,1,0]);
  assert.deepEqual([...edgeAt(g,0).end],[1,0,0]);
});

test('OL refuses out-of-range indexes, nonfinite points, invalid directories and budget overruns',async()=>{
  await assert.rejects(readOL(ol([],[patch,triBlock,tag(27,B(u(0),u(1),u(4)))])));
  await assert.rejects(readOL(ol([line([NaN,1,2])])));
  await assert.rejects(readOL(ol([arc()]),{maxSegments:1}),/容量/);
  const bad=ol([line()]);bad.writeUInt32LE(10,26);
  await assert.rejects(readOL(bad));
  const badSize=ol([line()]);badSize.writeUInt32LE(0x7fffffff,badSize.length-4);
  await assert.rejects(readOL(badSize));
  const c=new AbortController();c.abort();
  await assert.rejects(readOL(ol([line()]),{signal:c.signal}),{name:'AbortError'});
});

test('Native iteration numbers are numeric. Assembly transforms compose in column-major order',async()=>{
  const rot=[0,1,0,-1,0,0,0,0,1,4,5,6];
  const move=axis.slice();move[9]=12;
  assert.deepEqual(composePlacement(rot,move,1),[0,1,0,-1,0,0,0,0,1,4,17,6]);
  const top=native('top.asm.2',{NeuAsmSld:asm(['sub.asm',rot],['pin.prt'])});
  const sub=native('sub.asm',{NeuAsmSld:asm(['pin.prt',move])});
  const latest=native('PIN.PRT.10',simple),earlier=native('pin.prt.2',simple);
  const catalog=await createCreoCatalog([earlier,latest,top,sub]);
  assert.equal(catalog.groups.length,3);
  assert.equal(catalog.roots.length,1);
  assert.equal(catalog.roots[0].file,top);
  const g=await catalog.graph(catalog.roots[0]);
  assert.equal(g.nodes.length,4);
  assert.equal(g.nodes[2].group.file,latest);
  assert.deepEqual(g.nodes[2].matrix.slice(9),[4,17,6]);
  assert.equal(g.issues.length,0);
  const preview=await loadCreoGeometry(catalog,g);
  assert.equal(preview.visible.length,2);
  assert.strictEqual(preview.visible[0].data,preview.visible[1].data);
  await catalog.choose(g.nodes[2].group,1);
  assert.equal(g.nodes[2].group.file,earlier);
});

test('Uncertain links keep the previous drawing safe and cannot contribute geometry',async()=>{
  const shear=axis.slice();shear[1]=.5;
  const root=native('root.asm.4',{NeuAsmSld:asm(['same.prt'],['lost.prt'],['bad.prt',shear],['root.asm'])},'d');
  const one=native('same.prt.9',simple,'d/left'),two=native('same.prt.12',simple,'d/right');
  const bad=native('bad.prt',simple,'d');
  const c=await createCreoCatalog([one,two,bad,root]);
  const g=await c.graph(c.roots[0]);
  assert.deepEqual(g.issues.map(i=>i.reason),['ambiguous','missing','placement','cycle']);
  assert.equal((await loadCreoGeometry(c,g)).visible.length,0);
  c.mapReference(c.roots[0],g.nodes[1].ref,c.groups.find(n=>n.file===two));
  const chosen=await c.graph(c.roots[0]);
  assert.equal(chosen.nodes[1].group.file,two);
  assert.equal((await loadCreoGeometry(c,chosen)).visible.length,1);
});

test('An escaped filename is accepted only when its internal name also agrees',async()=>{
  const top=native('holder.asm',{NeuAsmSld:asm(['叶.prt'])});
  const filename='_u53F6_.prt.1';
  const wrong=native(filename,simple);
  const correct=native(filename,{...simple,LargeText:B('\xe0\0Sld_LargeText\0\xe3\xe0\0names_table\0\xf8\x01\xf7\x02\xfb\xe3\xe0\x0aname\0\xe8',Buffer.from('叶'),0)});
  for(const [file,expected] of [[wrong,'missing'],[correct,'matched']]){
    const c=await createCreoCatalog([top,file]);
    const g=await c.graph(c.roots[0]);
    assert.equal(g.nodes[1].match.status,expected);
  }
});

test('Saved unit scales beat stale attributes and an independently stored envelope is readable',async()=>{
  const definition=B('\xe0\x02double_xar\0\xf8\x0a\x07\x18\x0f\x18\x07\x18\x0f\x18\x0f\x18',
    '\xe0\x03string_xar\0\xf8\x05Offset\0mm\0Expression\0Unit_Mass\0mass\0g\0');
  const envelope=B('\xe0\x02double_xar\0\xf8\x09\x10\x07\x23\x11\x2e\x0b\xe8\x26\xd6\x95',
    ...[-1,-2,-3,1,2,3].map(d),'\xe0\x03string_xar\0');
  const f=native('scale.prt',{NeuPrtSld:B(units.replace('mm','in')),'ND:0:UnitSystemDef_L03:1':definition,'ND:0:Model_L05_PX:1':envelope});
  const info=await readNative(f);
  assert.equal(info.units.length,'mm');
  assert.equal(info.units.conflictingLength,'in');
  assert.deepEqual(await savedEnvelope(f,info),[-1,-2,-3,1,2,3]);
});

test('Saved mass must be nonzero, active and consistent with density',async()=>{
  const make=m=>native('sample.prt',{NeuPrtSld:B(units),
    BasicText:B('\xe0\0mass\0\xf1\xe2\xe0\x01attr\0\x01\xe0\x02value\0',d(m),
      '\xe0\0volume\0\xf1\xe2\xf7\x01\x01',d(1000),'\xe0\0aver_density\0\xe2\xf7\x01\x01',d(.0027),
      '\xe0\0surfarea\0\xe2\xf7\x01\x01',d(600),'\xe0\0cg\0')});
  for(const mass of [0,2.7,3]){
    const file=make(mass),props=await savedProperties(file,await readNative(file));
    if(mass===2.7)assert.deepEqual(props.mass,{grams:2.7,mm3:1000,mm2:600});
    else assert.equal(props.mass,null);
  }
});

test('Paired imports prefer a precise iteration, detect same-rank ambiguity and reject wrong headers',async()=>{
  assert.ok(isCreo('ball.prt.102'));
  assert.ok(isCreo('sample.ol'));
  assert.ok(!isCreo('sample.asm.2.stp'));
  const f=native('p.prt.10',simple);
  const generic=new File(['ISO-10303-21;'],'p.step'),precise=new File(['ISO-10303-21;'],'P.PRT.10.stp');
  assert.equal((await inspectCreo([f,generic,precise])).companion,precise);
  assert.equal((await inspectCreo([f,precise,new File([''],'p.prt.10.step')])).companion,null);
  const other=native('p.prt.10',simple);
  assert.equal((await inspectCreo([f,other])).verified,false);
  assert.equal((await inspectCreo([new File(['invalid'],'fake.prt')])).verified,false);
  const damaged=new Uint8Array(await f.arrayBuffer());damaged[damaged.length-2]^=1;
  const c=await createCreoCatalog([new File([damaged],'p.prt')]);
  await assert.rejects(c.geometry(c.groups[0]),/完整性/);
});


test('A manual same-name choice stays with its parent file and member ID when files are added',async()=>{
  const a=native('left.asm.2',{NeuAsmSld:asm(['unit.prt'],['unit.prt'])},'set');
  const b=native('right.asm',{NeuAsmSld:asm(['unit.prt'])},'set');
  const x=native('unit.prt.4',simple,'set/Group');
  const y=native('unit.prt.11',simple,'set/group');
  const z=native('unit.prt.2',simple,'set/Group');
  const c=await createCreoCatalog([a,b,x,y,z]);
  const root=c.groups.find(g=>g.file===a),target=c.groups.find(g=>g.file===x);
  const initial=await c.graph(root);
  assert.equal(initial.nodes[1].match.status,'ambiguous');
  assert.equal(initial.nodes[1].match.matches.length,2);
  c.mapReference(root,initial.nodes[1].ref,target);
  const chosen=await c.graph(root);
  assert.equal(chosen.nodes[1].match.status,'matched');
  assert.equal(chosen.nodes[2].match.status,'ambiguous');
  assert.equal((await c.graph(c.groups.find(g=>g.file===b))).nodes[1].match.status,'ambiguous');
  await c.choose(target,1);
  const extra=native('unit.prt.12',simple,'set/Group');
  const next=await createCreoCatalog([a,b,x,y,z,extra],{prior:c});
  const updated=await next.graph(next.groups.find(g=>g.file===a));
  assert.equal(updated.nodes[1].group.file,z);
  assert.equal(updated.nodes[2].match.status,'ambiguous');
});
test('Literal and confirmed escaped names cannot silently resolve to different models in the same folder',async()=>{
  const top=native('holder.asm',{NeuAsmSld:asm(['叶.prt'])});
  const escaped=native('_u53F6_.prt.1',{...simple,LargeText:B('\xe0\0Sld_LargeText\0\xe3\xe0\0names_table\0\xf8\x01\xf7\x02\xfb\xe3\xe0\x0aname\0\xe8',Buffer.from('叶'),0)});
  const literal=native('叶.prt.1',simple);
  const file=new File(['ISO-10303-21;'],'叶.prt.1.step');
  const c=await createCreoCatalog([top,escaped,literal,file]);
  assert.equal((await c.graph(c.roots[0])).nodes[1].match.status,'ambiguous');
  assert.equal(c.best(c.groups.find(g=>g.file===escaped)),null);
  assert.equal(c.best(c.groups.find(g=>g.file===literal)),null);
});
test('Iteration-aware neutral matching never preselects a generic file over ambiguous names or versions',async()=>{
  const latest=native('unit.prt.12',simple),old=native('unit.prt.5',simple);
  const generic=new File(['ISO-10303-21;'],'unit.stp');
  const earlier=new File(['ISO-10303-21;'],'unit.prt.5.step');
  const exact=new File(['ISO-10303-21;'],'UNIT.PRT.0012.stp');
  const c=await createCreoCatalog([old,latest,generic,earlier]);
  const group=c.groups[0];
  assert.equal(c.best(group),null);
  assert.equal(c.companions(group).length,1);
  c.addCompanions([exact]);
  assert.equal(c.best(group),exact);
  await c.choose(group,1);
  assert.equal(c.best(group),earlier);
  const assembly=native('unit.asm.3',{NeuAsmSld:asm(['unit.prt'])});
  const multiple=await createCreoCatalog([latest,assembly,generic]);
  for(const g of multiple.groups)assert.equal(multiple.best(g),null);
});
test('A companion must pass its own carrier check when native data is unavailable',async()=>{
  const {checkCompanion}=await import('../creo.js');
  const raw=new File(['unsupported'],'box.prt.1');
  const wrong=new File(['not STEP'],'box.prt.1.step');
  const good=new File(['\ufeff /* model */ \n ISO-10303-21;\n'],'box.prt.1.step');
  await assert.rejects(checkCompanion(wrong),/STEP/);
  assert.equal(await checkCompanion(good),'STEP');
  assert.equal((await inspectCreo([raw,wrong])).companion,null);
  assert.equal((await inspectCreo([raw,good])).companion,good);
  const glb=new Uint8Array(24),v=new DataView(glb.buffer);
  [0x46546c67,2,24,4,0x4e4f534a].forEach((x,i)=>v.setUint32(4*i,x,true));
  glb.set([123,125,32,32],20);
  assert.equal(await checkCompanion(new File([glb],'box.glb')),'GLB');
  glb[8]=22;
  await assert.rejects(checkCompanion(new File([glb],'box.glb')),/GLB/);
});
test('Equal modification dates and byte counts do not establish file identity when supplementing folders',async()=>{
  const {mergeCreoFiles}=await import('../creo.js');
  const file=(s,dir)=>{
    const f=new File([s],'same.prt.7',{lastModified:42});
    if(dir)Object.defineProperty(f,'webkitRelativePath',{value:dir+'/'+f.name});
    return f;
  };
  const old=file('AAA'),identical=file('AAA','data'),other=file('BBB','data');
  assert.equal((await mergeCreoFiles([old],[other])).length,2);
  assert.deepEqual(await mergeCreoFiles([old],[identical]),[identical]);
  assert.equal((await mergeCreoFiles([old],[identical,other])).length,3);
});


test('Equal saves in different directories stay independent; manual links preserve the actual member path',async()=>{
 const {sameOccurrence}=await import('../creo.js');
 const first=native('common.prt.17',simple,'unit/A'),second=native('common.prt.17',simple,'unit/B');
 const top=native('container.asm',{NeuAsmSld:asm(['common.prt'],['common.prt'])},'unit/A');
 const off=native('external.asm',{NeuAsmSld:asm(['common.prt'])},'unit/C');
 const step=new File(['ISO-10303-21;'],'common.prt.17.stp');
 Object.defineProperty(step,'webkitRelativePath',{value:'unit/B/'+step.name});
 const catalog=await createCreoCatalog([second,top,first,off,step]);
 const group=f=>catalog.groups.find(g=>g.file===f);
 assert.equal(catalog.best(group(first)),null);
 assert.equal(catalog.best(group(second)),step);
 assert.equal((await catalog.graph(group(off))).nodes[1].match.status,'ambiguous');
 const old=await catalog.graph(group(top));
 assert.equal(old.nodes[2].group.file,first);
 catalog.mapReference(group(top),old.nodes[1].ref,group(second));
 catalog.mapReference(group(top),old.nodes[2].ref,group(second));
 const current=await catalog.graph(group(top));
 assert.equal(current.nodes[2].group.file,second);
 assert.equal(sameOccurrence(current.nodes[0],old.nodes[2]),current.nodes[2]);
 const entries=current.nodes[0].children;
 entries[0].ref.id=entries[1].ref.id;
 assert.equal(sameOccurrence(current.nodes[0],old.nodes[2]),null);
});
test('Duplicate saves require a source choice and never establish unique STEP ownership',async()=>{
 const one=native('u.prt.007',simple),two=native('u.prt.7',simple);
 const f=new File(['ISO-10303-21;'],'u.prt.7.step');
 const c=await createCreoCatalog([one,two,f]);
 assert.equal(c.groups[0].duplicate,true);
 assert.equal(c.best(c.groups[0]),null);
 await c.choose(c.groups[0],0);
 assert.equal(c.best(c.groups[0]),null);
 assert.ok(c.companions(c.groups[0])[0].warnings.some(reason=>reason.includes('同一保存序号')));
 const ctl=new AbortController();ctl.abort();
 await assert.rejects(c.choose(c.groups[0],1,{signal:ctl.signal}),e=>e.name==='AbortError');
 assert.equal(c.groups[0].choice,0);
});
test('A malformed v2 TOC checksum cannot downgrade to an unchecked read',async()=>{
 const ok=native('fixture.prt.1',simple);
 const broken=Buffer.from(await ok.arrayBuffer());
 const i=broken.indexOf('###\nCGFPersistTable');
 assert.ok(i>0);broken[i-1]=122;
 const info=await readNative(new File([broken],ok.name));
 assert.equal(info.index.size,0);assert.equal(info.units.mm,null);
 const legacy=new File(['#UGC:2 PART\n#Creo  TM  3.0  (c) PTC. M070\n'],'carrier.prt');
 assert.equal((await readNative(legacy)).build,'3.0 M070');
 assert.equal((await inspectCreo([ok,new File(['invalid'],'fixture.prt.1.stp')])).companion,null);
});
test('Repeated member IDs cannot place two occurrences or share manual links',async()=>{
 const s=asm(['box.prt'],['box.prt']);
 const marker=s.lastIndexOf(B(227,2,2,'box\0'));
 assert.ok(marker>=0);s[marker+1]=1;
 const parent=native('case.asm',{NeuAsmSld:s}),part=native('box.prt',simple);
 const c=await createCreoCatalog([part,parent]),root=c.roots[0];
 const i=await c.read(root);
 assert.equal(i.complete,false);assert.equal(i.rows.length,2);
 assert.ok(i.rows.every(r=>!r.frame&&r.duplicateId));
 const g=await c.graph(root);
 assert.equal((await loadCreoGeometry(c,g)).visible.length,0);
 assert.throws(()=>c.mapReference(root,i.rows[0],c.groups[0]),/成员号/);
});


test('Returning to original assembly restores saved choices and exact occurrences, without a serializable file handle',async()=>{
 const {rememberCreoOrigin,reopenCreoOrigin,restoreCreoSelection}=await import('../creo.js');
 const top=native('main.asm.1',{NeuAsmSld:asm(['unit.prt'],['unit.prt'])},'top');
 const newer=native('main.asm.12',{NeuAsmSld:asm(['other.prt'])},'top');
 const a=native('unit.prt.1',simple,'a'),b=native('unit.prt.1',simple,'b');
 const high=native('unit.prt.9',simple,'a');
 const catalog=await createCreoCatalog([top,newer,a,b,high]);
 const root=catalog.asm[0],unit=catalog.groups.find(g=>g.file===high);
 await catalog.choose(root,1);await catalog.choose(unit,1);
 const refs=await catalog.graph(root);
 catalog.mapReference(root,refs.nodes[1].ref,unit);catalog.mapReference(root,refs.nodes[2].ref,unit);
 const graph=await catalog.graph(root);
 const selection=new Set([2]),hidden=new Set([1]),active=graph.nodes[2];
 const token=rememberCreoOrigin(catalog,graph,{selection,hidden,active});
 assert.ok(Object.isFrozen(token));assert.equal(JSON.stringify(token),'{}');assert.deepEqual(Object.keys(token),[]);
 selection.clear();hidden.clear();catalog.mapReference(root,refs.nodes[1].ref,null);
 await catalog.choose(root,0);await catalog.choose(unit,0);
 const restored=await reopenCreoOrigin(token),again=await restored.catalog.graph(restored.root);
 assert.equal(restored.root.file,top);assert.equal(again.nodes[1].group.file,a);assert.equal(again.nodes[2].group.file,a);
 assert.notEqual(restored.catalog,catalog);assert.notEqual(again.nodes[1].group,unit);
 const returned=restoreCreoSelection(token,again,new Set([1,2]));
 assert.deepEqual([...returned.selection],[2]);assert.deepEqual([...returned.hidden],[1]);
 assert.equal(returned.active,again.nodes[2]);assert.equal(returned.missed,0);
 again.nodes[2].ref.id=99;
 const changed=restoreCreoSelection(token,again,new Set([1,2]));
 assert.equal(changed.active,again.nodes[0]);assert.equal(changed.missed,1);
 const repeat=await reopenCreoOrigin(token);
 assert.equal((await repeat.catalog.graph(repeat.root)).nodes[2].ref.id,2);
 await assert.rejects(reopenCreoOrigin(structuredClone(token)),/失效/);
 const controller=new AbortController();controller.abort();
 await assert.rejects(reopenCreoOrigin(token,{signal:controller.signal}),e=>e.name==='AbortError');
});


test('Candidate reach counts distinct resolved descendants, avoids fabricated assembly links and expires on corrections',async()=>{
 const main=native('main.asm.2',{NeuAsmSld:asm(['gap.asm'],['unit.prt'],['unit.prt'])});
 const older=native('main.asm.1',{NeuAsmSld:asm(['unit.prt'])});
 const gap=native('gap.asm.1',{NeuAsmSld:B(units)});
 const alt=native('gap_assembly.asm.1',{NeuAsmSld:asm(['unit.prt'])});
 const unit=native('unit.prt.1',simple);
 const c=await createCreoCatalog([main,older,gap,alt,unit]);
 assert.deepEqual(c.roots.map(g=>g.file),[main,alt]);assert.deepEqual(c.roots.map(g=>c.reach.get(g)),[2,1]);
 const g=await c.graph(c.roots[0]);assert.deepEqual(g.nodes[1].issues,['incomplete']);
 assert.equal(g.nodes[1].children.length,0);assert.equal(g.nodes[1].group.file,gap);
 await c.choose(c.roots[0],1);assert.equal(c.reach.size,0);
});


test('A validation AREA belongs to one part, is squared in mm and cannot be filled from IMP_AREA',async()=>{
 const attribute=(name,value,kind=2)=>B(0,name,0,226,typeof value==='number'?B('2',d(value)):B('3',value,0),
   246,kind,225,225,0);
 const area=attribute('PTC_MP_VAL_IMP_AREA',6);
 const read=async extra=>{
   const neu=B(units.replace('mm','in'),attribute('PTC_VAL_IMP_SCORE','PASS'),
      attribute('PTC_MP_VAL_IMP_VOLUME',1),attribute('PTC_MP_IMP_AREA',9),extra);
   return (await readNative(native('area.prt.3',{NeuPrtSld:neu}))).validation;
 };
 const v=await read(area);
 assert.equal(v.score,'PASS');assert.equal(v.mm2,6*25.4**2);assert.equal(v.mm3,25.4**3);
 assert.equal(v.originalArea,9*25.4**2);assert.equal(v.caution,true);
 assert.equal((await read(B(area,area))).mm2,undefined);
 assert.equal((await read(attribute('PTC_MP_VAL_IMP_AREA',6,1))).mm2,undefined);
 assert.equal((await read(B())).mm2,undefined);
});

