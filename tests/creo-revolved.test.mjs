// Synthetic ring: inner r = 4 + z/4, outer r = inner + z(4-z)/5.
// Two cubic charts meet tangentially at z = 2. The closing edges are
// genuine intersections of the inner and outer supports, with no caps.
import test from 'node:test';
import assert from 'node:assert/strict';
import {reconstructTurn} from '../creo-revolved.js';
import {prepareCreoTransfer} from '../creo-transfer.js';
import {creoCoverage} from '../creo-coverage.js';

const B=(...v)=>Buffer.concat(v.map(x=>typeof x==='string'?Buffer.from(x,'latin1'):typeof x==='number'?Buffer.from([x]):x));
const d=x=>{const b=Buffer.alloc(8);b.writeDoubleBE(x);return B(237,b)};
const seq=a=>B(...a.map(d)),tag=(i,s)=>B(224,i,s,0),table=(s,n)=>B(tag(0,s),248,n,247,3,251,227);
const pi=Math.PI,axis=[1,0,0,0,1,0,0,0,1,0,0,0],owner=B(245,129,32);
const inner=z=>4+z/4,outer=z=>inner(z)+z*(4-z)/5;
function metadata(){
 const index=new Map(['ND:0:UnitSystemDef_L03:1','CGFPersistTable','VisibGeom'].map(t=>[t,{check:[1,2]}]));
 return {verified:true,build:'12.4.0.0',units:{source:'active',mm:1},index};
}
function ring(flag=''){
 const faces=[],edges=new Map(),pad=.01,outerRadius=outer(2.5)+pad;
 const box=[-outerRadius,-outerRadius,-pad,outerRadius,outerRadius,4+pad];
 const seam=(layer,i)=>'s'+layer+'-'+i,circle=(level,i)=>'c'+level+'-'+i;
 for(let j=0;j<3;j++)for(let half=0;half<2;half++){
   const inside=j===2,v0=inside?16:0,v1=inside?20:1;
   const u0=pi*half,u1=u0+pi,z0=inside?0:2*j,z1=inside?4:z0+2;
   const R=inside?inner(4):j?outer(2.5):outer(2),gap=inside?0:pad;
   const limits=[-R,half?-R:0,z0,R,half?0:R,z1].map((x,i)=>x+(i<3?-gap:gap));
   const f={id:faces.length+1,u0,u1,v0,v1,z0,z1,inside,j,half,limits,links:[],feature:1+j};
   faces.push(f);
   const a=[u0,v0],b=[u1,v0],c=[u1,v1],e=[u0,v1];
   const corners=inside?[a,e,c,b]:[a,b,c,e];
   const keys=inside?[seam(j,half),circle(2,half),seam(j,1-half),circle(0,half)]:
     [circle(j,half),seam(j,1-half),circle(j+1,half),seam(j,half)];
   keys.forEach((key,k)=>{
    if(!edges.has(key))edges.set(key,{id:edges.size+1,type:key.startsWith('s')?1:key.startsWith('c1')?8:0,uses:[]});
    const edge=edges.get(key),reverse=edge.uses.length>0;
    const p=corners[k],q=corners[(k+1)%4];
    const use={face:f.id,sign:reverse?246:1,from:reverse?q:p,to:reverse?p:q};
    edge.uses.push(use);f.links.push({edge,use});
   });
   f.links.forEach(({use},i)=>use.next=f.links[(i+1)%4].edge.id);
 }
 const schema=B(tag(0,'curve(spline)'),227,tag(1,'id'),1,tag(1,'type'),12,tag(0,'gen_info'),226,
    tag(1,'flip'),1,tag(1,'tan_cond'),0,tag(2,'i_pnts'),249,2,3,seq([0,0,0,1,0,1]),
    tag(2,'end_tangts'),249,2,3,seq([1,0,0,0,0,1]),tag(2,'params'),248,2,seq([0,1]));
 const reference=B(tag(1,'geom_id'),117,tag(1,'geom_type'),44,tag(1,'feat_id'),3,tag(1,'orient'),1,
   tag(1,'boundary_type'),0,tag(1,'next_geom_ptr'),0,
   tag(2,'envlp'),249,2,2,seq([0,0,1,1]),tag(2,'outline'),249,2,3,seq([0,0,0,1,1,1]),
   tag(0,'srf_prim_ptr(tab_cyl)'),227,tag(2,'local_sys'),249,4,3,seq(axis),flag==='schema'?'':schema,
   tag(1,'list_id'),128,11,tag(1,'list_type'),57,242,247,3);
 const charts=faces.map(f=>{
   const {inside,id,j,z0,z1,limits}=f,first=inside?id===5:id===1;
   const frame=axis.slice();if(inside)frame[11]=-16;
   const bounds=[f.u0,f.v0,f.u1,f.v1];
   const dr=z=>2*(1.05-.4*z);
   if(flag==='margin' && id===3)limits[0]-=.001;
   const payload=inside?B(first?tag(2,'half_angle'):'',d(Math.atan(.25))):
    B(first?B(247,17):'',227,j+1,12,226,1,0,first?B(252,2):'',
    seq([outer(z0),0,z0,outer(z1),0,z1]),
    seq([dr(z0)+(flag==='tangent'&&j===1?.03:0),0,2,dr(z1),flag==='off-plane'&&id===1?.01:0,2]),
    first?B(248,2):'',seq([0,flag==='knot'&&id===1?1.15:1]));
   return B(227,id,inside?37:43,f.feature,inside?246:flag==='reversed'&&id===2?246:1,0,id<6?id+1:0,
     seq(bounds),seq(limits),first?tag(0,'srf_prim_ptr('+(inside?'cone':'srf_rev')+')'):'',
     227,first?B(tag(2,'local_sys'),249,4,3):'',seq(frame),payload,227,
     f.links[0].edge.id,1,seq(bounds),225,227,1,225,flag==='ownership'&&id===3?B(245,129,33):owner,98);
 });
 const curves=[...edges.values()].map((edge,i)=>{
   const label=(k,n)=>i?'':tag(k,n),[a,b]=edge.uses;
   return B(i?227:'',label(1,'crv_id'),edge.id,label(1,'type'),flag==='seam'&&!i?1:edge.type,
    label(1,'feat_id'),1,label(1,'crv_pnt_dir'),i?'':B(248,2),a.sign,b.sign,
    label(2,'crv_pnt_arr'),i?'':B(249,2,4),seq([...a.from,...b.from,...a.to,...b.to]),
    label(1,'crv_hdr_geom_ptr[0]'),a.face,label(1,'crv_hdr_geom_ptr[1]'),b.face,
    label(1,'next_crv_hdr_ptr[0]'),flag==='missing'&&!i?12:a.next,label(1,'next_crv_hdr_ptr[1]'),b.next,
    label(1,'ref_geom[0]'),0,label(1,'ref_geom[1]'),0,label(0,'topol_ref_data'),227,1,225);
 });
 if(flag==='body')box[5]+=.2;
 return B(tag(0,'Sld_VisGeom'),227,tag(0,'active_geom'),226,table('srf_array',7),reference,...charts,
    table('crv_array',edges.size),...curves,table('qlt_array',1),tag(1,'quilt_id'),128,11,
    tag(1,'data_type'),57,tag(1,'first_geom_ptr'),117,table('body_array',1),tag(1,'body_id'),owner,
    tag(1,'type'),98,tag(1,'attrs'),248,5,1,0,230,tag(1,'roll_back_attrs'),248,5,0,231,4,
    tag(1,'cr_type'),128+19,141,tag(1,'feat_id'),1,tag(1,'consumed_by_feat_id'),246,
    tag(1,'first_geom_ptr'),1,tag(1,'first_hybrid_body_ptr'),0,tag(2,'outline'),249,2,3,
    seq(box),tag(0,'topol_ref_data'),227);
}
function display(){
 const positions=[],conics=new Map(),n=32,ranges=[0],circles=[];
 for(const h of [0,2,4])for(const half of [0,1]){
   const r=outer(h),c=[0,0,h],x=[r,0,0],y=[0,r,0],t0=pi*half,t1=t0+pi;
   conics.set(positions.length/6,{c,x,y,t0,t1,n});
   const pt=k=>[r*Math.cos(t0+k*pi/n),r*Math.sin(t0+k*pi/n),h];
   for(let i=0;i<n;i++)positions.push(...pt(i),...pt(i+1));
   ranges.push(positions.length/6);circles.push(...c,r);
 }
 const ol={positions:new Float32Array(positions),edges:6,kinds:new Uint8Array(6).fill(1),
    circles:new Float32Array(circles),segments:positions.length/6,ranges:new Uint32Array(ranges)};
 return {ol,conics};
}
const build=(flag='',info=metadata(),{ol,conics}=display())=>reconstructTurn(ring(flag),info,ol,conics);

test('Analytic polynomial ring closes on every chart and agrees with independent area and volume',()=>{
 const {solid,faces}=build();
 const V=pi*(19.2+.04*4**5/30);
 let S=0;
 for(const r of [inner,outer])for(let i=0;i<20000;i++){
  const h=4/20000,a=r(i*h),b=r((i+1)*h);
  S+=pi*(a+b)*Math.hypot(h,b-a);
 }
 assert(Math.abs(solid.mm3/V-1)<.0008 && Math.abs(solid.mm2/S-1)<.0008);
 assert.equal(solid.mixed.verifiedEdges,6);assert.equal(solid.mixed.seams,6);
 assert.equal(solid.volumeError,null);assert.equal(solid.areaError,null);
 assert.equal(solid.coarse,false);assert(solid.revolved.arcBound<.00016);
 assert(faces.every(Number.isFinite));
});
test('A broken chart, different support, foreign owner, bad trim or inconsistent outline rejects the whole turn',()=>{
 for(const mode of ['tangent','off-plane','schema','ownership','knot','reversed','seam','missing','body','margin'])
  assert.throws(()=>build(mode),mode);
});
test('Every display arc and active unit definition is mandatory, including the interior of the arc',()=>{
 for(const mode of ['extra','missing','moved','reversed-basis','skipped','wrong-kind','sample']){
  const d=display(),{ol,conics}=d,first=conics.get(0);
  if(mode==='missing')conics.delete(0);
  if(mode==='extra')conics.set(777,first);
  if(mode==='moved')first.c[1]+=.001;
  if(mode==='reversed-basis')first.y[1]*=-1;
  if(mode==='skipped')ol.skipped=1;
  if(mode==='wrong-kind')ol.kinds[0]=5;
  if(mode==='sample')ol.positions[178]+=.01;
  assert.throws(()=>build('',metadata(),d),mode);
 }
 for(const info of [{...metadata(),build:'unknown'}, {...metadata(),validation:{mm3:1}},
   {...metadata(),index:new Map()},...['length','source','conflict'].map(mode=>({...metadata(),
   units:mode==='length'?{mm:25.4,source:'active'}:mode==='source'?{mm:1,source:'attribute'}:{mm:1,source:'active',conflictingMass:'g'}}))])
  assert.throws(()=>build('',info));
});


test('Reconstruction transfers only as an identified estimate with no historical properties',async()=>{
 const r=build(),file=new File(['synthetic'],'sample.prt'),group={file,id:0,type:'prt'};
 const node={id:0,group,matrix:axis,issues:[],children:[],name:file.name};
 const graph={nodes:[node],crossFolder:new Set(),issues:[]};
 const data={faces:r.faces,triangles:r.faces.length/9,solid:r.solid};
 const preview={records:new Map([[group,{info:metadata(),data}]]),visible:[{node,data}]};
 const result=await prepareCreoTransfer({},graph,preview);
 assert.equal(result.scope.included,1);
 const mesh=result.result.meshes[0];
 assert.equal(mesh.cad.revolved,true);assert(!('recorded' in mesh.cad));assert(!('recordedArea' in mesh.cad));
 assert.equal(mesh.positions,data.faces);
 assert.match(result.scope.issues.join('。'),/网格估算/);
 const report=await creoCoverage({},graph,preview);
 assert.deepEqual(report.scope,result.scope);
 assert.match(await report.blob.text(),/仅作网格估算/);
});

import {loadCreoGeometry} from '../creo.js';
test('Dedicated turn reconstruction is never requested for a large graph',async()=>{
 const group={id:1,type:'prt',file:new File(['test'],'check.prt')};
 const catalog={async read(){return metadata()},async geometry(g,options){requests.push(options.revolution);return null}};
 const requests=[];
 async function gate(n,m,ok){
  const unique=Array.from({length:m},(_,id)=>({...group,id}));
  const nodes=Array.from({length:n},(_,i)=>({id:i,group:unique[i%m],matrix:axis,issues:[],children:[]}));
  const graph={nodes,unique,issues:[]};requests.length=0;
  await loadCreoGeometry(catalog,graph);
  assert.equal(requests.length,m);assert(requests.every(x=>x===ok));
 }
 await gate(1,1,true);await gate(128,64,true);await gate(129,64,false);await gate(65,65,false);
});

