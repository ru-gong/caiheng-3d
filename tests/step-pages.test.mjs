import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {indexBranches} from '../step-branch-core.js';
import {K,indexOfStep,stepIndexer} from '../step-sketch.js';
import {indexInPages,StepPages,safeBoundary} from '../step-pages.js';
const encode=s=>new TextEncoder().encode(s);
const decode=b=>new TextDecoder().decode(b);
const prefix=`ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('header; #9 " /**/','sa''mple;'), '2;1');
FILE_NAME('模型; A''B','2026-01-01',(),(),'','','');
ENDSEC;
DATA    ;
#1=SHAPE_DEFINITION_REPRESENTATION(#2,#3);
#2=EDGE_CURVE('',#4,#3,#4,.T.);
#3=PRODUCT('id;01','a''s #5; /* stub */','',(#4));
#4 = ( REPRESENTATION_RELATIONSHIP('','',#2,#3) );
`;
const rest=`
/* top-level ;;;#7=foo(); /// ' */ 
#12 = AXIS2_PLACEMENT_3D ('#4', #1, #4, #3);
#13=DIRECTION('a;'';b''cc''d', (0.,0.,1.)); 
#14=UNKNOWN_99("01;""010;11",#12,'#9;',#13);
#15 = PRODUCT_DEFINITION ('#14','''','','乙;甲',#4);
#3105=LINE('',#14,#15);
/*ignore "#91 ; ; #1 ;" */ 
ENDSEC    ;
END-ISO-10303-21;
`;
const fixture=encode(prefix+rest);

function readStream(bytes,ends,reference=false){
  const store=new StepPages(bytes.length,(a,b)=>bytes.subarray(a,b));
  const parser=stepIndexer(store);
  let lo=0;
  for(const hi of ends){
    const slab=bytes.subarray(lo,hi);
    const partial=hi!==bytes.length;
    const expected=partial?safeBoundary(slab):slab.length;
    if(reference){
      if(expected)parser.consume(slab.subarray(0,expected),lo);
    }else{
      const actual=parser.consume(slab,lo,partial);
      if(actual!==expected)throw new Error('split '+lo+'…'+hi+' = '+actual+' vs '+expected);
    }
    lo+=expected;
  }
  assert.equal(lo,bytes.length);
  const db=parser.finish(),items=[];
  for(let id=0;id<db.offsets.length;id++){
    const start=db.offsets[id];
    if(!start)continue;
    const end=db.last(id);
    const value=store.subarray(start,end);
    assert.equal(value.length,end-start);
    assert.equal(value[value.length-1],59);
    items.push([id,start,end,db.kinds[id],db.refs(id),decode(value)]);
  }
  return {items,header:db.header,meta:db.meta,definitions:db.definitions,count:db.count,
    relations:db.relations,instances:db.instances,edges:db.edges,saved:Array.from(store.saved)};
}
function regular(bytes,n){
  const result=[];
  for(let k=n;k<bytes.length;k+=n)result.push(k);
  result.push(bytes.length);return result;
}

test('Each byte boundary, including comments, DATA, ENDSEC, UTF-8, doubled quotes, integer and type tokens',()=>{
  const ref=readStream(fixture,[fixture.length],true);
  assert.equal(ref.count,9);
  for(let p=1;p<fixture.length;p++)assert.deepEqual(readStream(fixture,[p,fixture.length]),ref);
  for(const width of [1,2,3,5,7,13,29,83,97,128,257,501]){
    assert.deepEqual(readStream(fixture,regular(fixture,width)),ref);
  }
});

test('No part of an unfinished ID may appear in the tables or the hot-record cache',()=>{
  const bytes=encode(prefix+"#77=PRODUCT('new ; still '' quoted;','',#1);ENDSEC;");
  const store=new StepPages(bytes.length,(a,b)=>bytes.subarray(a,b)),p=stepIndexer(store);
  const split=bytes.indexOf(59,encode(prefix).length)+1;
  const cut=p.consume(bytes.subarray(0,split),0,true);
  assert.equal(cut,safeBoundary(bytes.subarray(0,split)));
  assert.ok([...store.saved.keys()].every(at=>at<cut));
  assert.throws(()=>p.consume(bytes.subarray(cut+1),cut+1,false));
  assert.throws(()=>p.finish());
  assert.equal(p.consume(bytes.subarray(cut),cut,false),bytes.length-cut);
  const db=p.finish();
  assert.equal(db.count,5);assert.deepEqual(db.refs(77),[1]);
});

test('Every declared type and an extended unknown name remain distinct',()=>{
  const names=Object.keys(K).filter(k=>k!=='UNKNOWN');
  const body=names.map((name,i)=>'#'+(100+i)+'='+name+"('');\n#"+(200+i)+'='+name+'_EXT9 ();').join('\n');
  const bytes=encode(prefix+body+rest);
  const db=indexOfStep(bytes,true);
  const actual=readStream(bytes,regular(bytes,23));
  for(const [i,name] of names.entries()){
    assert.equal(db.kinds[100+i],K[name]);assert.equal(db.kinds[200+i],0);
    assert.equal(actual.items.find(([n])=>n===100+i)[3],K[name]);
    assert.equal(actual.items.find(([n])=>n===200+i)[3],0);
  }
});

test('Truncated final input, comments in declarations, duplicates, section misuse and bad type names still fail',()=>{
  const snippets=[
    "#2=OTHER(';');","#0=X();","#36000000=LINE(#1);","#5=BAD-CHAR();",'#5=BAD/CHAR();',
    '#5=BADæ();','#5=BAD   CHAR();','#5=();/* no close ;',
    '#5=X(/* no inline comments */#1);',"#5=X(''';'';",'#5=X("01;""00;','#5=BAD(#1)',
    'DATA;','ENDSEC;#99=X();',"/*/ #100=X(); */"
  ];
  for(const body of snippets){
    const bytes=encode(prefix+body+(body.endsWith(')')?'':'ENDSEC;'));
    for(const width of [1,9,41,178,bytes.length]){
      const ends=regular(bytes,width);
      assert.throws(()=>readStream(bytes,ends,true));
      assert.throws(()=>readStream(bytes,ends),/不支持速览|无法/);
    }
  }
});

test('A long unfinished record cannot grow the retained suffix beyond one block',async()=>{
  const bytes=encode(prefix+"#78=PRODUCT('"+'x'.repeat(8388608)+';'.repeat(8388608)+"','',#1);ENDSEC;");
  await assert.rejects(indexInPages(bytes.length,(a,b)=>bytes.subarray(a,b)),/超长记录/);
});

test('Raw records beyond the 16-bit length table survive quotes at boundaries',()=>{
  const bytes=encode(prefix+"#135=UNKNOWN_99('"+'z'.repeat(65528)+";'';','#33;',#3);"+rest);
  const expected=readStream(bytes,[bytes.length],true);
  const long=expected.items.find(([n])=>n===135);
  assert.ok(long[2]-long[1]>65535);
  assert.deepEqual(long[4],[3]);
  for(let k=long[2]-32;k<=long[2]+2;k++)assert.deepEqual(readStream(bytes,[k,bytes.length]),expected);
});

test('Cross-block escaped apostrophes, comments, doubled double quotes and reusable nonzero-offset read storage',async()=>{
  const sample=new Uint8Array(readFileSync(new URL('../assets/drive.step',import.meta.url)));
  const p=decode(sample.subarray(0,2048)).indexOf('DATA;')+5;
  assert.ok(p>5&&decode(sample.subarray(p-5,p))==='DATA;');
  const B=8388608,size=3*B+sample.length+256;
  const source=new Uint8Array(size).fill(32);
  let cursor=0;
  function put(bytes){source.set(bytes,cursor);cursor+=bytes.length;}
  function text(s){put(encode(s));}
  function pad(until){assert.ok(until>=cursor);source.fill(97,cursor,until);cursor=until;}
  put(sample.subarray(0,p));text("\n#60000=APPLICATION_CONTEXT('cache ;");pad(B-1);
  text("'';#66=FALSE();');\n/* DATA; ; #1=BAD();");pad(2*B-1);
  text('*/\n#60002=UNKNOWN_99(1);\n#60001=UNKNOWN_99("01;');pad(3*B-1);
  text('"";#71=FALSE();");\n');put(sample.subarray(p));
  const baseline=indexBranches(sample).catalog;
  const staging=new Uint8Array(B+12),points=[];
  const hash=b=>createHash('sha256').update(b).digest('hex');
  const hashes=['Caiheng STEP pages v1',String(B),String(size)];
  let frontier=0;
  const read=(a,b)=>{
    if(a===frontier&&b===Math.min(a+B,size)){
      frontier=b;
      const next=staging.subarray(7,7+b-a);
      next.set(source.subarray(a,b));hashes.push(hash(next));
      return next;
    }
    return source.slice(a,b);
  };
  const paged=await indexInPages(size,read,n=>points.push(n));
  assert.deepEqual(points,[B,2*B,3*B,size]);
  assert.equal(paged.hash,hash(encode(hashes.join('\n'))));
  assert.deepEqual(paged.catalog.rows,baseline.rows);
  assert.equal(paged.catalog.declarations,indexOfStep(sample,true).count+3);
  const expected=indexBranches(sample).subset([1,7,19,28],paged.hash);
  const branch=paged.subset([1,7,19,28],paged.hash);
  assert.equal(hash(branch.out),hash(expected.out));assert.deepEqual(branch.branch,expected.branch);
});

test('Optional pose cache yields to the primary metadata budget and disk fallback remains complete',()=>{
  const bytes=encode('X;'.repeat(100)),reads=[];
  const store=new StepPages(bytes.length,(a,b)=>{reads.push([a,b]);return bytes.slice(a,b)});
  store.keep(0,bytes,0,2);store.keep(2,bytes,2,4,true);
  assert.equal(decode(store.subarray(0,2)),'X;');assert.equal(decode(store.subarray(2,4)),'X;');
  assert.equal(reads.length,0);assert.equal(store.hot,2);
  // Reach the original capacity limit without allocating a 48 MiB fixture.
  store.used=48*1048576-2;
  store.keep(4,bytes,4,6);
  assert.equal(store.frames,null);assert.equal(store.hot,2);assert.equal(store.hotBytes,48*1048576);
  assert.equal(decode(store.subarray(4,6)),'X;');assert.equal(reads.length,0);
  assert.equal(decode(store.subarray(2,4)),'X;');assert.equal(reads.length,1);
});

test('A partial header checks the committed prefix, never an ISO marker in uncommitted bytes',()=>{
  const bytes=encode('bad; /* ISO-10303-21 ;'+('x'.repeat(3000))+'*/ '+prefix+rest);
  const s=new StepPages(bytes.length,(a,b)=>bytes.subarray(a,b));
  assert.throws(()=>stepIndexer(s).consume(bytes.subarray(0,2500),0,true));
});

test('A slash and asterisk inside a declaration are forbidden at each pair alignment',()=>{
  for(let i=0;i<16;i++){
    const text=prefix+"#22=NAME('',"+"0".repeat(i)+'/* hi; */1);\nENDSEC;';
    const bytes=encode(text);
    assert.throws(()=>indexOfStep(bytes));
    assert.throws(()=>readStream(bytes,regular(bytes,3)));
  }
});

test('Repeated same-page reads preserve LRU eviction, overlap and the final short page',()=>{
  const page=65536,overlap=1536,total=641*page+17;
  // Repeat a synthetic sequence every 17 pages, including the extra bytes
  // visible across each boundary. Keep the fixture below 2 MiB.
  const ring=new Uint8Array(18*page+7);
  for(let j=0;j<ring.length;j++)ring[j]=Math.floor(j/page)%17+(j%page)%179;
  const read=(lo,hi)=>{
    const offset=lo%(17*page);
    return ring.subarray(offset,offset+hi-lo);
  };
  const store=new StepPages(total,read);
  function get(lo,n=4){
    const actual=store.subarray(lo,lo+n),expected=read(lo,lo+n);
    assert.equal(actual.length,n);
    assert.deepEqual(actual,expected);
  }
  for(let i=0;i<640;i++)get(i*page+1);
  assert.equal(store.reads,640);
  get(0);get(page-4,4+overlap);
  assert.equal(store.reads,640);
  get(page-4,5+overlap); // Outside overlap, direct read does not change LRU.
  get(141);
  assert.equal(store.reads,641);
  get(640*page); // Page 1 rather than page 0 is oldest.
  get(640*page+29);get(0);
  assert.equal(store.reads,642);
  get(page);
  assert.equal(store.reads,643);
  get(641*page,17);get(total-1,1);
  assert.equal(store.reads,644);assert.equal(store.recent.size,640);
  assert.throws(()=>store.subarray(total-1,total+1));
});


import {pageFile,usePageIndex} from '../step-pages.js';
test('large selection indexes use fixed blocks and retain identical review references on fallback',async()=>{
 const m=1048576;
 assert.equal(usePageIndex(128*m-1),false);
 for(const size of [128*m,160*m,640*m,640*m+1,2048*m])assert.ok(usePageIndex(size));
 const source=new Uint8Array(readFileSync(new URL('../assets/drive.step',import.meta.url)));
 const file={size:source.length,slice:(a,b)=>source.slice(a,b),
    arrayBuffer:async()=>source.slice().buffer};
 let reads=0;
 class SliceReader{readAsArrayBuffer(chunk){reads++;return chunk.buffer}}
 const primary=await pageFile(file,nullProgress,SliceReader);
 const fallback=await pageFile(file,nullProgress,null);
 assert.ok(reads>0);assert.equal(primary.catalog.total,32);
 assert.deepEqual(primary.catalog,fallback.catalog);
 assert.equal(primary.hash,fallback.hash);
 for(const picks of [[0,2,20],[1,2],[28,29,30,31]]){
   const a=primary.subset(picks,primary.hash),b=fallback.subset(picks,fallback.hash);
   assert.deepEqual(a,b);
 }
 await assert.rejects(pageFile({size:640*m+1},nullProgress,null),/浏览器/);
 await assert.rejects(pageFile({size:2048*m+1},nullProgress,SliceReader),/2 GiB/);
 await assert.rejects(pageFile({...file,size:source.length+1},nullProgress,null),/未能完整/);
 function nullProgress(){}
});
