import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import * as T from '../vendor/three/build/three.module.js';
import {scanRims} from '../rim-scan.js';
import {rimGroup,rimIndex,rimCsv} from '../rim-panel.js';
import {createStepScene} from '../model-import.js';

const V=(...xyz)=>new T.Vector3(...xyz);
const lathe=pts=>new T.LatheGeometry(pts.map(r=>new T.Vector2(...r)),64);
const inspect=(g,m=new T.Matrix4())=>scanRims({mesh:new T.Mesh(g),matrix:m});
const through=[[4,0],[12,0],[12,10],[4,10],[4,0]];
const blind=[[0,0],[12,0],[12,10],[4,10],[4,3],[0,3]];
const boss=[[0,0],[12,0],[12,3],[4,3],[4,10],[0,10]];
const counter=[[4,0],[12,0],[12,10],[7,10],[7,5],[4,5],[4,0]];
const number=(d,k)=>d.walls.filter(w=>w.kind===k).length;
const near=(a,b)=>assert.ok(Math.abs(a-b)<.0001,a+' ≠ '+b);
function join(...geometry){
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(geometry.flatMap(x=>[...(x.index?x.toNonIndexed():x).attributes.position.array]),3));
  return g;
}

test('Both ends of a through bore share one cylinder and one axis across diameters; the surrounding outer wall is not a hole',async()=>{
  const data=await inspect(lathe(through));
  assert.equal(data.rings.length,4);assert.equal(data.walls.length,2);
  assert.equal(number(data,'through'),1);assert.equal(number(data,'outside'),1);
  const w=data.walls.find(w=>w.kind==='through');
  near(w.depth,10);near(data.rings[w.ends[0]].diameter,8);
  assert.equal(data.rings[w.ends[0]].wallIndex,data.rings[w.ends[1]].wallIndex);
  const index=rimIndex(data);
  assert.equal(index.axes.length,1);assert.equal(index.groups.length,2);
  const csv=rimCsv(data).split('\r\n');
  assert.equal(csv.length,5);
  assert.ok(csv.slice(1).every(line=>line.startsWith('A1,Y,')));
  assert.equal(csv.filter(line=>line.includes('通孔候选')).length,2);
});

test('Closed-shell orientation distinguishes opposing recess and boss, through translation, reflection and scale',async()=>{
  const m=new T.Matrix4().compose(V(1e6,-2e6,3e6),new T.Quaternion().setFromEuler(new T.Euler(.5,-.3,.8)),V(-2,1.5,2));
  const cavity=await inspect(lathe(blind).toNonIndexed(),m);
  const post=await inspect(lathe(boss),m);
  assert.equal(number(cavity,'blind'),1);assert.equal(number(post,'blind'),0);
  assert.equal(number(post,'outside'),2);
  const w=cavity.walls.find(w=>w.kind==='blind');
  near(w.depth,10.5);
  near(V(...cavity.rings[w.mouth].center).applyMatrix4(m.clone().invert()).y,10);
  assert.match(rimIndex(cavity).groups[0].direction.label,/斜向/);
  assert.equal((await inspect(lathe(blind).scale(1,1,.8))).rings.length,0);
});

test('A counterbore requires an unbroken annular shoulder and a verified smaller passage',async()=>{
  const part=await inspect(lathe(counter)),step=part.walls.find(w=>w.kind==='step');
  assert.ok(step);near(step.depth,5);
  const lower=part.walls[step.lower];
  assert.equal(lower.kind,'through');assert.equal(lower.upper,step.id);
  near(lower.length,5);
  assert.equal(rimIndex(part).axes.length,1);
  assert.match(rimIndex(part).proof(part.rings[step.mouth]),/沉孔候选 深 5 mm · 下段 Ø 8 × 5 mm/);
  const table=rimCsv(part).split('\r\n').map(line=>line.split(','));
  assert.ok(table.every(row=>row.length===table[0].length));
  const link=table[0].indexOf('关联段号');
  const upper=table.find(row=>row[3]==='W'+(step.id+1));
  assert.equal(upper[link],'W'+(lower.id+1));
  const blindStep=await inspect(lathe([[0,0],[12,0],[12,10],[7,10],[7,5],[4,5],[4,2],[0,2]]));
  assert.equal(number(blindStep,'step'),1);assert.equal(number(blindStep,'blind'),1);
  near(blindStep.walls.find(w=>w.kind==='blind').depth,3);
});

test('Never infer a through/flat-bottom/stepped hole from a taper, interrupted floor, open shell, hidden obstruction or separate disks',async()=>{
  const bad=[
    lathe([[0,0],[12,0],[12,10],[4,10],[4,3],[0,1]]),
    lathe([[0,0],[12,0],[12,10],[4,10],[4,3],[1,3],[1,10],[0,10]]),
    lathe([[4,0],[12,0],[12,10],[4,10],[4,2]]),
    join(lathe(through),new T.BoxGeometry(.05,.1,.15).translate(1,5,1)),
    join(lathe(through),new T.BoxGeometry(.02,.1,.15).translate(3.96,5,0)),
    join(lathe(through),new T.CylinderGeometry(3,3,.03,64).translate(0,6,0)),
    join(new T.CylinderGeometry(4,4,3,64),new T.CylinderGeometry(4,4,3,64).translate(0,10,0))
  ];
  for(const g of bad){
    const d=await inspect(g);
    assert.ok(d.rings.length>=2);
    assert.equal(d.walls.filter(w=>w.depth!=null).length,0);
    assert.ok(!/通孔候选|盲孔候选|沉孔候选/.test(rimCsv(d)));
  }
});

test('Oblique and cardinal axes of the same size have distinct groups; opposing normals remain one axis',()=>{
  const rings=[
    {normal:[0,0,1],center:[-3,0,2],diameter:4},
    {normal:[0,0,-1],center:[-3,0,0],diameter:4.00001},
    {normal:[1,0,0],center:[-3,0,0],diameter:4},
    {normal:[1,0,0],center:[-3,0,5],diameter:4},
    {normal:[Math.SQRT1_2,Math.SQRT1_2,0],center:[-3,0,0],diameter:4}
  ];
  const groups=rimGroup(rings);
  assert.equal(groups.length,3);
  assert.equal(groups.find(g=>g.direction.label==='Z').axes.length,1);
  assert.equal(groups.find(g=>g.direction.label==='X').axes.length,2);
  assert.equal(rimIndex({rings}).axes.length,4);
});

test('Dense grille edges remain inspectable in pairs even where wall proofs were deliberately withheld',()=>{
  const rings=Array.from({length:2200},(_,i)=>({
    normal:[0,0,i%2?1:-1],diameter:2,center:[(i>>1)%25*3,Math.floor(i/50)*3,i%2*5]
  }));
  const index=rimIndex({rings,walls:[],limited:true});
  assert.equal(index.axes.length,1100);
  assert.equal(index.groups.length,1);assert.equal(index.groups[0].axes.length,1100);
  for(let i=0;i<rings.length;i+=2){
    assert.equal(index.axisOf.get(rings[i]),index.axisOf.get(rings[i+1]));
  }
  assert.match(index.proof(rings[0]),/未核实完整圆柱壁/);
});

test('A chain of near-coaxial rims does not collapse two distinct offsets into the same diameter-group label',()=>{
  const rings=[0,.029,-.029].map((x,i)=>({normal:[0,0,1],center:[x,0,i],diameter:i===0?8:4}));
  const index=rimIndex({rings,walls:[]});
  assert.equal(index.axes.length,2);
  const small=index.groups.find(g=>g.dia==='4');
  assert.equal(small.axes.length,2);
  assert.notEqual(index.axisOf.get(rings[1]),index.axisOf.get(rings[2]));
});

test('Bundled drive STEP flange verifies twelve offset hole positions plus the center, across ordinary and high tessellation',async()=>{
  const occt=await createRequire(import.meta.url)('../vendor/occt/occt-import-js.js')();
  const bytes=readFileSync(new URL('../assets/drive.step',import.meta.url));
  for(const high of [false,true]){
    const step=occt.ReadStepFile(bytes,{linearUnit:'millimeter',linearDeflectionType:'bounding_box_ratio',
      linearDeflection:high ? .00025 : .001,angularDeflection:high ? .16 : .32});
    const root=createStepScene({root:step.root,meshes:step.meshes.map(m=>({name:m.name,
      positions:Float32Array.from(m.attributes.position.array),indices:Uint32Array.from(m.index.array)}))});
    root.updateMatrixWorld(true);
    const meshes=[];root.traverse(o=>{if(o.isMesh)meshes.push(o);});
    const part=meshes.find(m=>m.name.startsWith('H02'));
    const data=await scanRims({mesh:part,matrix:part.matrixWorld});
    const index=rimIndex(data);
    assert.equal(data.rings.length,38);assert.equal(data.walls.length,19);assert.equal(index.axes.length,13);
    assert.equal(number(data,'step'),4);assert.equal(number(data,'blind'),8);
    for(const w of data.walls.filter(w=>w.kind==='step')){
      near(w.depth,4.9);near(data.rings[w.mouth].diameter,11.4);
      const lower=data.walls[w.lower];
      near(lower.depth,8.1);near(data.rings[lower.ends[0]].diameter,6);
      assert.equal(index.axisOf.get(data.rings[w.mouth]),index.axisOf.get(data.rings[lower.ends[0]]));
    }
    for(const w of data.walls.filter(w=>w.kind==='blind')){
      near(w.depth,9.3);near(data.rings[w.mouth].diameter,3.6);
    }
  }
});
