import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {createStepScene} from '../model-import.js';
import {measureCoating,assess} from '../coating-geometry.js';
import {blankDraft} from '../coating-data.js';
import {evaluateCoating} from '../coating-engine.js';

const reference=String.raw`
import json, OCP
from OCP.STEPControl import STEPControl_Reader
from OCP.TopExp import TopExp_Explorer
from OCP.TopAbs import TopAbs_SOLID
from OCP.GProp import GProp_GProps
from OCP.BRepGProp import BRepGProp
reader=STEPControl_Reader()
reader.ReadFile('assets/drive.step')
assert reader.TransferRoots()>0
exp=TopExp_Explorer(reader.OneShape(),TopAbs_SOLID)
areas=[]
while exp.More():
    shape=exp.Current()
    props=GProp_GProps()
    error=BRepGProp.SurfaceProperties_s(shape,props,1e-7,False)
    assert props.Mass()>0 and abs(error)<1e-5
    areas.append(props.Mass())
    exp.Next()
print(json.dumps(dict(version=OCP.__version__,areas=areas)))
`;
async function drive(detail){
  const occt=await createRequire(import.meta.url)('../vendor/occt/occt-import-js.js')();
  const result=occt.ReadStepFile(fs.readFileSync(new URL('../assets/drive.step',import.meta.url)),{
    linearUnit:'millimeter',linearDeflectionType:'bounding_box_ratio',
    linearDeflection:detail?.00025:.001,angularDeflection:detail?.16:.32
  });
  const root=createStepScene({root:result.root,meshes:result.meshes.map(m=>({
    name:m.name,positions:Float32Array.from(m.attributes.position.array),indices:Uint32Array.from(m.index.array)
  }))});
  root.updateMatrixWorld(true);
  const parts=[];
  root.traverse(mesh=>{if(mesh.isMesh)parts.push({id:parts.length,name:mesh.name,mesh,matrix:mesh.matrixWorld.clone()});});
  return {parts,geo:await measureCoating(parts)};
}

test('Teaching STEP yields individual quoted surfaces and retains all occurrences',async t=>{
  const {parts,geo}=await drive(false);
  assert.equal(parts.length,32);
  const scope=assess(parts,geo,{config:{format:'STEP'}});
  t.diagnostic('Individual area issues '+scope.facts.filter(f=>f.issue).map(f=>f.id+' '+f.issue).join(' / '));
  assert.equal(scope.facts.filter(f=>f.source==='mesh').length,32);
  const d=Object.assign(blankDraft(parts),{qty:'100',rateSqm:'35'});
  const r=evaluateCoating(d,scope.facts);assert.equal(r.errors.length,0);
  assert.equal(r.totals.goods,3200);assert.equal(r.price.first.partial,true);
  assert.equal(r.price.base,Math.round(r.totals.goodsArea/10000*35*100));
  t.diagnostic('32 surfaces · '+r.totals.full+' cm² · 100 sets · '+r.totals.goodsArea/10000+' m²');
});
const python=process.env.COATING_OCP_PYTHON||process.env.CLEARANCE_OCP_PYTHON;
test('Optional independent CAD surface integrals agree and replace nominal mesh values after validation',
  {skip:!python,timeout:90000},async t=>{
    const text=execFileSync(python,['-B','-c',reference],{
      cwd:fileURLToPath(new URL('..',import.meta.url)),encoding:'utf8',timeout:65000,
      env:{...process.env,OMP_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1'}});
    const ref=JSON.parse(text.trim().split('\n').at(-1));
    assert.equal(ref.areas.length,32);
    for(const detail of [false,true]){
      const {parts,geo}=await drive(detail);
      for(const p of parts)p.cad={area:ref.areas[p.id],kind:'solid'};
      const scope=assess(parts,geo);
      for(const f of scope.facts)assert.equal(f.source,'integral',f.id+' '+f.issue);
      const worst=Math.max(...scope.facts.map(f=>f.spread));
      const mesh=geo.reduce((s,x)=>s+x.area,0),reference=ref.areas.reduce((s,x)=>s+x,0);
      t.diagnostic('OCP '+ref.version+' · '+(detail?'fine':'normal')+' · '+(reference/100).toFixed(6)+
        ' cm², mesh '+(mesh/100).toFixed(6)+' cm², max row error '+(worst*100).toFixed(5)+'%');
      assert.ok(worst<(detail?.005:.015));
      const d=Object.assign(blankDraft(parts),{qty:'100',rateSqm:'58'});
      const r=evaluateCoating(d,scope.facts);
      assert.ok(Math.abs(r.totals.full-reference/100)<.00002);
      assert.equal(r.price.base,Math.round(reference*58/100));
    }
  });
