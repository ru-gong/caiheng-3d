import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,CylinderGeometry,Matrix4,Vector3,BufferGeometry,BufferAttribute} from '../vendor/three/build/three.module.js';
import {scan} from '../interference-scan.js';

const move=(x,y=0,z=0)=>new Matrix4().makeTranslation(x,y,z);
function part(geometry,matrix=move(0),cad){
  return {matrix,cad,mesh:{geometry,visible:false,matrixWorld:move(10000)}};
}
function sleeve(r,R,length,n){
  const p=[],t=[];
  for(let j=0;j<n;j++){
    const a=2*Math.PI*j/n,x=Math.cos(a),z=Math.sin(a);
    for(const [rad,y] of [[r,-length/2],[R,-length/2],[R,length/2],[r,length/2]])p.push(rad*x,y,rad*z);
    for(let i=0;i<4;i++){
      const a=4*j+i,b=4*((j+1)%n)+i,c=4*((j+1)%n)+(i+1)%4,d=4*j+(i+1)%4;
      t.push(a,b,c,a,c,d);
    }
  }
  return new BufferGeometry().setAttribute('position',new BufferAttribute(new Float32Array(p),3)).setIndex(t);
}
test('Exact plate overlap uses original transforms and returns supporting instances and midpoint',async()=>{
  const g=new BoxGeometry(50,20,1.8);
  const rotation=new Matrix4().makeRotationZ(.39);
  const a=part(g,move(23,31,-.9).multiply(rotation));
  const b=part(g,move(23,31,-.4).multiply(rotation).multiply(new Matrix4().makeScale(-1,1,1)));
  a.mesh.matrixWorld=move(-10000);
  const steps=[];
  const result=await scan([a,b],{chord:.1,progress:(d,total)=>steps.push([d,total])});
  assert.equal(result.pairs.length,1);
  assert.equal(result.tested,1);assert.equal(result.eligible,2);assert.equal(result.excluded,0);
  assert.equal(result.skipped,0);assert.equal(result.truncated,false);
  const [row]=result.pairs;
  assert.equal(row.a,a);assert.equal(row.b,b);assert.equal(row.axis,'Z');
  assert.ok(row.hits>=3);assert.ok(Math.abs(row.depth-1.3)<1e-5);
  assert.ok(Math.abs(row.point[2]+.65)<1e-5);
  for(const p of [a,b]){
    const q=new Vector3(...row.point).applyMatrix4(p.matrix.clone().invert());
    assert.ok(Math.abs(q.x)<25&&Math.abs(q.y)<10&&Math.abs(q.z)<.9);
  }
  assert.deepEqual(steps[0],[0,1000]);assert.deepEqual(steps.at(-1),[1000,1000]);
  assert.ok(steps.every(([d,t],k)=>t===1000&&(!k||d>steps[k-1][0])));
  assert.ok(g.index.array.byteLength&&g.attributes.position.array.byteLength);
});

test('Contact, tiny numerical penetration, separation and rotated envelope overlap are not collisions',async()=>{
  const box=new BoxGeometry(10,10,10);
  for(const dx of [10,9.998,10.1]){
    const r=await scan([part(box),part(box,move(dx))]);
    assert.equal(r.pairs.length,0);assert.equal(r.candidates,0);
  }
  const r=new Matrix4().makeRotationZ(Math.PI/4),beam=new BoxGeometry(100,2,3);
  for(const dy of [2,2.001,4]){
    const result=await scan([part(beam,r),part(beam,r.clone().multiply(move(0,dy)))]);
    assert.equal(result.tested,1);assert.equal(result.pairs.length,0);
  }
});

test('A bore stays empty even if pin and sleeve use different tessellation densities',async()=>{
  for(const segments of [12,24,48,96]){
    const sleeveGeo=sleeve(10,12,32,segments);
    const hole=part(segments===24?sleeveGeo.toNonIndexed():sleeveGeo);
    for(const r of [9.9,10]){
      const pin=part(new CylinderGeometry(r,r,20,128));
      const out=await scan([hole,pin]);
      assert.equal(out.eligible,2);assert.equal(out.candidates,1);assert.equal(out.pairs.length,0);
    }
    const penetrating=part(new CylinderGeometry(9.8,9.8,20,128),move(.9));
    const out=await scan([hole,penetrating],{chord:.1});
    assert.equal(out.pairs.length,1);assert.ok(out.pairs[0].hits>=3);
  }
});

test('True overlap of a thin film survives the adaptive chord margin while its contact does not',async()=>{
  const sheet=new BoxGeometry(45,70,.05);
  for(const [dz,expected] of [[.05,0],[.047,0],[.03,1],[0,1]]){
    const r=await scan([part(sheet),part(sheet,move(0,0,dz))],{chord:.1});
    assert.equal(r.pairs.length,expected);
    if(expected)assert.ok(Math.abs(r.pairs[0].depth-(.05-dz))<1e-6);
  }
  const plate=new BoxGeometry(40,20,10);
  const marginal=await scan([part(plate),part(plate,move(0,0,9.95))],{chord:.1});
  assert.equal(marginal.pairs.length,0);
});

test('Non-indexed, contained and shared geometry is accepted, missing or non-solid geometry excluded',async()=>{
  const box=new BoxGeometry(8,9,10),full=part(box),inner=part(new BoxGeometry(2,3,4).toNonIndexed());
  const open=box.clone();open.setIndex([...open.index.array].slice(3));
  const invalid=box.clone();invalid.index.array[0]=invalid.attributes.position.count;
  const source=[full,inner,part(open),part(box,move(0),{kind:'surface',missing:0}),
    part(box,move(0),{kind:'solid',missing:1}),part(invalid),part(box,new Matrix4().makeScale(1,0,1)),full];
  const result=await scan(source);
  assert.equal(result.eligible,2);assert.equal(result.excluded,6);
  assert.equal(result.pairs.length,1);assert.equal(result.pairs[0].a,full);assert.equal(result.pairs[0].b,inner);
  assert.equal(result.pairs[0].depth,2);
});

test('Large sparse assembly reuses prototype checks and reports occurrence, pair and mesh limits',async()=>{
  const g=new BoxGeometry();
  const sparse=Array.from({length:6001},(_,id)=>part(g,move(2*id)));
  const r=await scan(sparse);
  assert.equal(r.eligible,6000);assert.equal(r.tested,0);assert.equal(r.skipped,0);
  assert.equal(r.budgetExcluded,1);assert.equal(r.truncated,true);
  const n=100,crowded=Array.from({length:n},()=>part(g));
  const dense=await scan(crowded);
  assert.equal(dense.candidates,n*(n-1)/2);
  assert.equal(dense.tested+dense.skipped,dense.candidates);
  assert.equal(dense.pairs.length,200);assert.equal(dense.truncated,true);
  const oversized={attributes:{position:{count:4}},index:{count:3000000}};
  const rejected=await scan([part(oversized)]);
  assert.equal(rejected.budgetExcluded,1);assert.equal(rejected.eligible,0);assert.equal(rejected.truncated,true);
});

test('Cancellation propagates both before copying and during topology checks',async()=>{
  const g=new BoxGeometry();
  for(const stage of [0,420]){
    const controller=new AbortController();
    if(!stage)controller.abort();
    await assert.rejects(scan([part(g),part(g)],{
      signal:controller.signal,progress:done=>{if(done>=stage)controller.abort();}
    }),{name:'AbortError'});
    assert.ok(g.index.array.byteLength>0);
  }
});
