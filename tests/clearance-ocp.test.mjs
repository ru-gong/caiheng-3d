// Optional independent reference. Set CLEARANCE_OCP_PYTHON to an existing
// Python interpreter with OCP installed. No installer or network access.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import {createStepScene} from '../model-import.js';
import {computeClearance} from '../clearance-geometry.js';
import {closestTriangles} from '../clearance-triangles.js';

const python=process.env.CLEARANCE_OCP_PYTHON;
const pairs=[[0,1],[0,2],[0,3],[0,4],[0,6],[0,8],[1,4],[3,4],[3,6],[8,10],[8,11],[16,17],[16,18],[18,19]];
export const ocpReference=String.raw`
import sys,json
from OCP.STEPControl import STEPControl_Reader
from OCP.TopExp import TopExp_Explorer
from OCP.TopAbs import TopAbs_SOLID,TopAbs_SHELL
from OCP.BRepExtrema import BRepExtrema_DistShapeShape
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakePolygon,BRepBuilderAPI_MakeFace
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
from OCP.gp import gp_Pnt
from OCP.BRep import BRep_Builder
from OCP.TopoDS import TopoDS_Compound
import OCP

def pieces(s,kind):
    e=TopExp_Explorer(s,kind)
    while e.More():
        yield e.Current()
        e.Next()

def surface(s):
    # A solid's interior is outside the scope of a surface-distance check.
    # Preserve every nonempty shell, including any internal cavity walls.
    builder=BRep_Builder()
    group=TopoDS_Compound()
    builder.MakeCompound(group)
    for shell in pieces(s,TopAbs_SHELL):
        builder.Add(group,shell)
    return group

def distance(a,b):
    d=BRepExtrema_DistShapeShape()
    d.SetDeflection(1e-9)
    d.SetMultiThread(False)
    d.LoadS1(a)
    d.LoadS2(b)
    if not d.Perform() or not d.IsDone() or d.NbSolution()<1:
        raise RuntimeError("OCP distance failed")
    return d.Value()

def face(t):
    wire=BRepBuilderAPI_MakePolygon(*[gp_Pnt(*p) for p in t],True).Wire()
    return BRepBuilderAPI_MakeFace(wire).Face()

request=json.load(sys.stdin)
reader=STEPControl_Reader()
reader.ReadFile('assets/drive.step')
assert reader.TransferRoots()>0
solids=list(pieces(reader.OneShape(),TopAbs_SOLID))
shells=[surface(s) for s in solids]
rows=[]
for i,j in request['pairs']:
    rows.append([i,j,distance(solids[i],solids[j]),distance(shells[i],shells[j])])
a=BRepPrimAPI_MakeBox(gp_Pnt(-5,-5,-5),10,10,10).Shape()
b=BRepPrimAPI_MakeBox(gp_Pnt(-2,-2,-2),4,4,4).Shape()
c=BRepPrimAPI_MakeBox(gp_Pnt(5.00002,-5,-5),10,10,10).Shape()
d=BRepPrimAPI_MakeBox(gp_Pnt(3,-5,-5),10,10,10).Shape()
print(json.dumps(dict(
    version=OCP.__version__,count=len(solids),rows=rows,
    nested=[distance(a,b),distance(surface(a),surface(b))],
    gap=distance(surface(a),surface(c)),cross=distance(surface(a),surface(d)),
    random=[distance(face(x),face(y)) for x,y in request['triangles']]
)))
`;

async function meshDistances(detail) {
  const occt=await createRequire(import.meta.url)('../vendor/occt/occt-import-js.js')();
  const r=occt.ReadStepFile(fs.readFileSync(new URL('../assets/drive.step',import.meta.url)),{
    linearUnit:'millimeter',linearDeflectionType:'bounding_box_ratio',
    linearDeflection:detail?.00025:.001,angularDeflection:detail?.16:.32
  });
  const root=createStepScene({root:r.root,meshes:r.meshes.map(m=>({name:m.name,
    positions:Float32Array.from(m.attributes.position.array),indices:Uint32Array.from(m.index.array)}))});
  root.updateMatrixWorld(true);
  const meshes=[];
  root.traverse(o=>{if(o.isMesh)meshes.push({p:o.geometry.attributes.position.array,
    i:o.geometry.index.array,m:o.matrixWorld.elements});});
  return pairs.map(([i,j])=>computeClearance(meshes[i],meshes[j]).distance);
}
const near=(a,b,tolerance)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=tolerance,`${a} vs ${b} ± ${tolerance}`);

test('OCP solid, external shell, arbitrary face and teaching STEP mesh distances',
  {skip:!python,timeout:90000},async t=>{
  let seed=15;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const tri=offset=>Array.from({length:3},()=>[random()*18,random()*22,random()*15+offset]);
  const triangles=Array.from({length:96},(_,j)=>[tri(0),tri(j%2?18:0)]);
  const output=execFileSync(python,['-B','-c',ocpReference],{
    cwd:fileURLToPath(new URL('..',import.meta.url)),input:JSON.stringify({pairs,triangles}),
    encoding:'utf8',timeout:72000,env:{...process.env,OMP_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1'}});
  const ref=JSON.parse(output.trim().split('\n').at(-1));
  assert.equal(ref.count,32);near(ref.nested[0],0,1e-8);near(ref.nested[1],3,1e-8);
  near(ref.gap,.00002,1e-9);near(ref.cross,0,1e-8);
  let worst=0;
  for(const [j,[a,b]] of triangles.entries()){
    const value=closestTriangles(a,b).distance;near(value,ref.random[j],1e-7);
    worst=Math.max(worst,Math.abs(value-ref.random[j]));
  }
  t.diagnostic(`OCP ${ref.version} · 96 triangle pairs, max error ${worst} mm`);
  const normal=await meshDistances(false),fine=await meshDistances(true);
  for(const [k,[i,j,solid,surface]] of ref.rows.entries()) {
    near(solid,surface,1e-6);near(normal[k],surface,.065);near(fine[k],surface,.017);
    if(k===0||k===1||k===5||k===7||k===8||k===9||k===10||k===11||k===12) {
      near(normal[k],surface,1e-6);near(fine[k],surface,1e-6);
    }
    t.diagnostic(`${i} ↔ ${j} · solid ${solid} / shell ${surface} / standard ${normal[k]} / fine ${fine[k]} mm`);
  }
});
