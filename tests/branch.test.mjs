import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {indexBranches} from '../step-branch-core.js';
import {quickOutline} from '../step-sketch.js';
const enc=s=>new TextEncoder().encode(s),dec=b=>new TextDecoder().decode(b);
const raw=readFileSync(new URL('../assets/drive.step',import.meta.url),'utf8');
const bytes=enc(raw);
const hash=b=>createHash('sha256').update(b).digest('hex');
const digest=hash(bytes);
const db=indexBranches(bytes);
const choose=(ids,preview=false,d=digest)=>db.subset(ids,d,preview);
test('complete assembly reports occurrences separately from unique bodies',()=>{
 const {rows,solid,total,unique}=db.catalog;
 assert.equal(total,32);assert.equal(solid,32);assert.equal(unique,21);
 const leaves=rows.filter(r=>r.solid);
 assert.equal(leaves.length,total);
 for(let i=0;i<leaves.length;++i){
   const l=leaves[i];assert.deepEqual([l.lo,l.hi],[i,i+1]);
   for(let a=l;a.parent!==-1;){
     const p=rows[a.parent];assert.ok(p.lo<=l.lo&&l.hi<=p.hi);
     assert.equal(p.depth+1,a.depth);a=p;
   }
 }
});
test('repeated product uses one definition and retains different assembly placements',()=>{
 const body=choose([28,31]);
 assert.equal(body.branch.included,2);assert.equal(body.branch.instancesSolid,2);
 assert.equal(body.branch.solids,1);assert.equal(body.branch.links,3);
 let i=indexBranches(body.out);assert.equal(i.catalog.total,2);assert.equal(i.catalog.unique,1);
 const a=quickOutline(choose([28]).out).vertices,b=quickOutline(choose([31]).out).vertices;
 assert.notDeepEqual(a,b);assert.ok(a.length>10);assert.equal(a.length,b.length);
 assert.deepEqual(quickOutline(body.out).vertices,new Float32Array([...a,...b]));
});
test('a subassembly never includes siblings in another occurrence',()=>{
 const r=db.catalog.rows[1];
 const {out,branch}=choose(Array.from({length:r.hi-r.lo},(_,i)=>r.lo+i));
 const flat=indexBranches(out).catalog;
 assert.equal(flat.total,16);assert.equal(flat.solid,16);
 assert.equal(flat.rows[1].name,r.name);
 assert.doesNotMatch(dec(out),/F02 Rear screw/);
 assert.equal(branch.faces,dec(out).match(/=\s*ADVANCED_FACE\(/g).length);
 assert.equal(hash(bytes),digest);
});
test('stable source identity, source order, preview and confirmed read agree',()=>{
 const a=choose([14,2,7],true),b=choose([2,7,14]);
 assert.deepEqual(hash(a.out),hash(b.out));assert.deepEqual(a.branch,b.branch);
 assert.equal(a.branch.faces,33);assert.equal(a.branch.links,4);
 assert.ok(a.out.length<bytes.length/2);
 const c=choose([2,7,14],false,'f'.repeat(64));
 assert.notEqual(hash(c.out),hash(a.out));assert.ok(dec(a.out).includes(digest));
 assert.deepEqual(quickOutline(c.out).vertices,quickOutline(a.out).vertices);
});
test('bounds, duplicate indices, invalid source identifiers and empty sets rejected',()=>{
 for(const p of [[],[0,0],[-1],[32],[.001],[NaN],[Infinity],['1'],[1,null]])assert.throws(()=>choose(p));
 for(const d of ['',digest.slice(0,63),'z'.repeat(64)])assert.throws(()=>choose([0],false,d));
});
test('STEP strings containing quotes, semicolons and # references remain text',()=>{
 const t=raw.replace("PRODUCT('drive'",String.raw`PRODUCT('A''s ; #999999 \X2\8F6E8F74\X0\'`);
 const ix=indexBranches(enc(t));
 assert.equal(ix.catalog.rows[0].name,"A's ; #999999 轮轴");
 assert.equal(indexBranches(ix.subset([0],digest).out).catalog.rows[0].name,"A's ; #999999 轮轴");
});
test('do not produce a plausible partial document when inputs are incomplete',()=>{
 const withEntity=s=>raw.replace('DATA;','DATA;\n'+s+'\n');
 for(const s of [raw.slice(0,60000),withEntity('#41=PRODUCT(\'dup\',\'\',\'\',(#42));'),withEntity('#80000=DOCUMENT_FILE(\'external\');'),withEntity('#80000=MANIFOLD_SOLID_BREP(\'orphan\',#41);'),raw.replace('NEXT_ASSEMBLY_USAGE_OCCURRENCE','UNSUPPORTED_USAGE')]){
   assert.notEqual(s,raw);
   assert.throws(()=>indexBranches(enc(s)));
 }
});

import {safeBoundary,indexInPages,StepPages} from '../step-pages.js';
import {stepIndexer} from '../step-sketch.js';
test('record boundary retains literals, comments, doubled quotes and unfinished identifiers',()=>{
 const prefix='DATA;#12=NAME(\'a;\'\'a\');';
 for(const tail of ["#13=NAME('unclosed;","/* ; */#","/*;"," #125=TY(","#67=X(\";","'data'"," 'one''more;"," "])assert.equal(safeBoundary(enc(prefix+tail)),prefix.length);
 assert.equal(safeBoundary(enc('/*text;*/')),0);
});
test('file-based bytes and RAM produce identical geometry and tags across tiny slab boundaries',async()=>{
 const memory=new StepPages(bytes.length,(a,b)=>bytes.slice(a,b)),parser=stepIndexer(memory);
 let p=0;
 while(p<bytes.length){
   let b,q=0,end=p;
   while(!q){
     end=Math.min(end+2048,bytes.length);
     b=bytes.subarray(p,end);q=end===bytes.length?b.length:safeBoundary(b);
   }
   assert.ok(q);parser.consume(b.subarray(0,q),p);p+=q;
 }
 const other=indexBranches(memory,parser.finish());
 assert.deepEqual(other.catalog,db.catalog);
 for(const keys of [[0],[1,31],[5,9,12,27],Array.from({length:31},(_,i)=>i+1)]){
   const ref=choose(keys);
   const part=other.subset(keys,digest);
   assert.deepEqual(part.branch,ref.branch);
   assert.equal(hash(ref.out),hash(part.out));
 }
});
test('paged intake binds all 8 MiB blocks, carries long literals and reselects without re-numbering',async()=>{
 const B=8388608;
 const text=raw.replace('DATA;','DATA;\n/*'+' '.repeat(B-1024)+'*/\n');
 const source=enc(text), read=(a,b)=>source.slice(a,b);
 let progress=0;
 const index=await indexInPages(source.length,read,x=>progress=x);
 assert.equal(progress,source.length);assert.equal(index.catalog.paged,true);
 const expected=hash(enc(['Caiheng STEP pages v1',String(B),String(source.length),hash(read(0,B)),hash(read(B,source.length))].join('\n')));
 assert.equal(index.hash,expected);
 const reference=indexBranches(source);
 assert.deepEqual(index.catalog.rows,reference.catalog.rows);
 assert.equal(hash(index.subset([17],expected).out),hash(reference.subset([17],expected).out));
 const changed=source.slice();changed[10000]=65;
 assert.notEqual(index.hash,(await indexInPages(source.length,(a,b)=>changed.slice(a,b))).hash);
 await assert.rejects(indexInPages(source.length,(a,b)=>source.slice(a,b-1)));
 assert.throws(()=>new StepPages(2*1024**3+1,read));
});
test('non-contiguous slabs and extreme record IDs are rejected, repeated entity declarations never overwrite',()=>{
 const memory=new StepPages(bytes.length,(a,b)=>bytes.subarray(a,b));
 assert.throws(()=>stepIndexer(memory).consume(bytes,1));
 assert.throws(()=>stepIndexer(memory).consume(enc('ISO-10303-21;DATA;#36000000=FOO();'),0));
 const duplicated=enc('ISO-10303-21;DATA;#1=FOO();#1=BAR();');
 assert.throws(()=>stepIndexer(memory).consume(duplicated,0));
});
