import test from 'node:test';
import assert from 'node:assert/strict';
import {compareVolumes,qualify,evidenceRows} from '../volume-control.js';
import {samePlace,partCheck,qualitySummary,qualityCsv} from '../model-quality.js';
import {issueLine,overlapCsv} from '../interference.js';
import {hashFile} from '../step-cache.js';
import {backgroundMetadata} from '../step-metadata.js';

test('Volume gates compare all available pairs in consistent units',()=>{
 const almost=compareVolumes(1020,1000,1000);
 assert.equal(almost.conflict,false);
 const chained=compareVolumes(1030,1015,1000);
 assert.equal(chained.conflict,true);
 assert.deepEqual(chained.pairs.map(p=>p.label),['网格 / 积分','积分 / 原图','网格 / 原图']);
 const valid=qualify({volume:1.0001,area:0.9},{kind:'solid',volume:1000,recorded:1001,error:0.000001,material:'TEST-AL'},1000);
 assert.equal(valid.volume,1);
 assert.equal(valid.area,.9);
 assert.ok(valid.evidence.mesh>1000);
 assert.equal(valid.basis,'实体积分');
 assert.ok(evidenceRows([valid]).some(([key,value])=>key==='原图材料标记'&&value.includes('未自动套用')));
 assert.equal(qualify({volume:1000.1},{kind:'solid',volume:1000,recorded:1001}).volume,1000);
 const bad=qualify({volume:.9},{kind:'solid',volume:800,recorded:500},1000);
 assert.equal(bad.volume,null);assert.match(bad.problem,/2%/);
 assert.ok(bad.evidence.worst>.3);
 assert.equal(qualify({volume:1},null,1000).volume,1);
});
test('Invalid, unhealed, partially validated and surface records are blocked',()=>{
 for(const c of [{missing:1},{original:7,faces:6},{pending:true},{volume:NaN},{error:1.2},{kind:'surface'},{volume:null}]){
   const q=qualify({volume:1},{kind:'solid',volume:1000,...c},1000);
   assert.ok(q.problem);assert.equal(q.volume,null)
 }
 const original={kind:'solid',origin:'creo',recorded:1001};
 assert.equal(qualify({volume:1},original,1000).basis,'原件网格估算');
 assert.equal(qualify({volume:1.08},original,1000).volume,null);
 assert.equal(qualify({volume:1,problem:'边未闭合'},original,1000).volume,null);
 assert.equal(qualify({volume:-1},null).volume,null);
});
test('Same-place hints only flag candidates. Report retains editable evidence and no formula cells',()=>{
 const part=(id,g={},x=0,type='固件')=>({id,name:'=ACME,"x"',type,path:['-title'],tris:12,box:{min:{x,y:0,z:0},max:{x:x+1,y:1,z:1}},mesh:{geometry:g},matrix:{elements:[]}});
 const a=part(1),b=part(2),c=part(3,{},5),d=part(4,{},0,'实体 1'),e=part(5,{},0,'实体 1'),f=part(6,e.mesh.geometry,0,'实体 1');
 a.cad={kind:'solid',volume:1000};b.cad={kind:'surface'};c.cad={kind:'solid',pending:true};
 const groups=samePlace([a,b,c,d,e,f]);
 assert.deepEqual(groups.get(a),[a,b]);assert.ok(!groups.has(c)&&!groups.has(d));assert.deepEqual(groups.get(e),[e,f]);
 const rows=[a,b,c,d].map(p=>partCheck(p,p===d?{problem:'缺口'}:{volume:1},groups.get(p)));
 assert.deepEqual(qualitySummary(rows),{all:4,pass:1,fail:1,pending:1,overlap:2,surface:1});
 assert.equal(rows[0].volume,1);assert.equal(rows[1].volume,null);
 const csv=qualityCsv(rows,'\n＝source','@all');
 assert.ok(csv.startsWith('\ufeff'));assert.ok(csv.includes("'=ACME,"));assert.ok(csv.includes("'＝source"));assert.ok(csv.includes("'-title"));
 assert.ok(csv.includes("'@all"));assert.equal(csv.trim().split('\r\n').length,5);
 const pair={a,b,point:[.125,-1,1],axis:'Z',depth:.75};
 assert.match(issueLine(pair),/0\.75 mm/);
 assert.ok(overlapCsv([pair],'-source','all').includes("'-source"));
});
test('Original file statistics ignore comments and quoted strings and retain the exact draft identity',async()=>{
 const source=new Blob(["ISO-10303-21;\n#1=OPEN_SHELL('''=CLOSED_SHELL',());/*#1=MANIFOLD_SOLID_BREP*/\nEND-ISO-10303-21;"]);
 const ctl=new AbortController();
 const {inventory,hash}=await backgroundMetadata(source,ctl.signal);
 assert.equal(inventory.open,1);assert.equal(inventory.solid,0);assert.equal(inventory.closed,0);
 assert.equal(hash,await hashFile(await source.arrayBuffer()));
 ctl.abort();
 assert.throws(()=>backgroundMetadata(source,ctl.signal),{name:'AbortError'});
});

