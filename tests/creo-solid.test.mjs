// Synthetic PSB sections. Charts, incidence and independent volume/area
// references are generated from analytic test objects, never from user files.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildNativeFaces} from '../creo-faces.js';
import {prepareCreoTransfer} from '../creo-transfer.js';

const B=(...parts)=>Buffer.concat(parts.map(x=>typeof x==='string'?Buffer.from(x,'latin1'):typeof x==='number'?Buffer.from([x]):x));
const d=x=>{const b=Buffer.alloc(8);b.writeDoubleBE(x);return B(237,b)};
const sequence=a=>B(...a.map(d));
const heading=(t,k)=>B(224,t,k,0);
const named={34:'plane',36:'cylinder',37:'cone',38:'torus',42:'ruled_srf',43:'srf_rev',44:'tab_cyl'};
const axis=[1,0,0,0,1,0,0,0,1,0,0,0];
const chart=(ids,uv,props={})=>({ids,uv,type:34,orient:1,frame:axis,...props});
const pi=Math.PI;
function prism(sweep=false){
 const faces=[];
 // XY planes, normal +Z.
 const xy=[[0,0],[2,0],[2,3],[0,3]];
 faces.push(chart([3,2,1,0],xy.slice().reverse(),{orient:-1}),
   chart([4,5,6,7],xy,{frame:[...axis.slice(0,11),4]}));
 const x=[0,0,1,1,0,0,0,1,0],y=[0,1,0,0,0,1,1,0,0];
 faces.push(chart([0,4,7,3],[[0,0],[0,4],[3,4],[3,0]],{orient:-1,frame:[...x,0,0,0]}));
 faces.push(chart([1,2,6,5],[[0,0],[3,0],[3,4],[0,4]],{frame:[...x,2,0,0]}));
 if(sweep)faces.push(chart([0,1,5,4],[[0,0],[1,0],[1,4],[0,4]],{type:44}));
 else faces.push(chart([0,1,5,4],[[0,0],[0,2],[4,2],[4,0]],{orient:-1,frame:[...y,0,0,0]}));
 faces.push(chart([2,3,7,6],[[0,2],[0,0],[4,0],[4,2]],{frame:[...y,0,3,0]}));
 const base=sweep?6+2/3:6;
 return {faces,volume:base*4,area:2*base+4*(8+(sweep?Math.SQRT2+Math.asinh(1):2))};
}
function revolution(cone=false){
 const faces=[],bottom=1,top=2,r=cone?1:2,R=2;
 for(let i=0;i<4;i++){
  const next=(i+1)%4,a=i*pi/2,b=(i+1)*pi/2;
  faces.push(chart([i,next,next+4,i+4],[[a,bottom],[b,bottom],[b,top],[a,top]],{type:cone?37:36}));
 }
 const xy=(i,x)=>[x*Math.cos(i*pi/2),x*Math.sin(i*pi/2)];
 faces.push(chart([3,2,1,0],[3,2,1,0].map(i=>xy(i,r)),{orient:-1,frame:[...axis.slice(0,11),bottom]}));
 faces.push(chart([4,5,6,7],[0,1,2,3].map(i=>xy(i,R)),{frame:[...axis.slice(0,11),top]}));
 return {faces,volume:pi*(r*r+r*R+R*R)/3,area:pi*(r*r+R*R+(r+R)*Math.hypot(1,R-r))};
}
function torus(){
 const faces=[],id=(u,v)=>u%4+4*(v%4);
 for(let i=0;i<4;i++)for(let j=0;j<4;j++){
  const uv=[[i,j],[i+1,j],[i+1,j+1],[i,j+1]];
  faces.push(chart(uv.map(p=>id(...p)),uv.map(p=>p.map(x=>x*pi/2)),{type:38}));
 }
 return {faces,volume:2*pi*pi*3,area:4*pi*pi*3};
}
function encode(input,{knots=[0,1],reverse=false,badRadius=false,badTangent=false,broken=false,generators=false,flatSweep=false,bodyCount=1,unowned=false,mixed=false,breakTable=false,linkQuilt=false,wrongOwner=false,skipSurface=false,wrongQuilt=false,crossEdge=false,repeatId=false}={}){
 const {faces}=input,edges=new Map(),prototypes=new Set();
 faces.forEach((f,i)=>{
   f.id=i+1;
   const rings=[f,...(f.extra||[])];
   for(const ring of rings)ring.boundary=ring.ids.map((from,k)=>{
    const to=ring.ids[(k+1)%ring.ids.length];
    const key=[from,to].sort((a,b)=>a-b).join(',');
    if(!edges.has(key))edges.set(key,{id:edges.size+1,from,to,uses:[]});
    const e=edges.get(key),dir=e.from===from?1:246;
    if(e.uses.length)assert.equal(dir,246);
    const a=ring.uv[k],b=f.sphere&&k===1?[a[0],pi/2]:ring.uv[(k+1)%ring.ids.length];
    e.uses.push({face:f.id,dir,a:dir===1?a:b,b:dir===1?b:a});
    return e;
   });
 });
 for(const f of faces)for(const ring of [f,...(f.extra||[])])ring.boundary.forEach((e,i)=>{
   e.uses.find(use=>use.face===f.id).next=ring.boundary[(i+1)%ring.boundary.length].id;
 });
 const table=mixed?[{...faces[0],id:repeatId?1:117,reference:true},...faces]:faces;
 const body=mixed?B(245,129,32):7;
 const rows=table.map((face,i)=>{
  const label=(type,key)=>i?'':heading(type,key);
  const prototype=!prototypes.has(face.type);prototypes.add(face.type);
  const first=(t,k)=>prototype?heading(t,k):'';
  const family=[];
  if(face.type===36)family.push(first(2,'radius'),d(badRadius?99:2));
  if(face.type===37)family.push(first(2,'half_angle'),d(badRadius?.25:pi/4));
  if(face.type===38)family.push(first(2,'radius1'),d(badRadius?4:face.sphere?0:face.major??3),first(2,'radius2'),d(1));
  if(face.type===42){
   family.push(first(2,'height'),d(0));
   for(let i=0;i<2;i++){
    family.push(first(0,'curve_'+(i+1)+'(trf_arc)'),227,first(1,'id'),246,first(1,'type'),22,
      first(0,'gen_info'),226,first(1,'flip'),241,1,
      first(2,'center'),prototype?'\xf8\x03':'',sequence([0,0,1+i]),
      first(2,'radius'),d(badRadius?3:i+1),first(2,'t0'),d(0),first(2,'t1'),d(2*pi));
    for(let j=0;j<3;j++)family.push(first(2,'xyz'[j]+'_vec'),prototype?'\xf8\x03':'',sequence(axis.slice(3*j,3*j+3)));
   }
  }
  if(face.type===43)family.push(first(0,'curve(spline)'),227,first(1,'id'),246,first(1,'type'),12,
    first(0,'gen_info'),226,first(1,'flip'),241,1,first(1,'tan_cond'),3,
    first(2,'i_pnts'),prototype?'\xf9\x02\x03':'',sequence([1,0,1,badRadius?3:2,0,2]),
    first(2,'end_tangts'),prototype?'\xf9\x02\x03':'',sequence([1,0,1,1,0,1]),
    first(2,'params'),'\xf8\x02',sequence([0,1]),prototype?242:'');
  if(face.type===44)family.push(first(0,'curve(spline)'),227,first(1,'id'),246,first(1,'type'),12,
    first(0,'gen_info'),226,first(1,'flip'),241,1,first(1,'tan_cond'),badTangent?1:3,
    first(2,'i_pnts'),249,knots.length,3,sequence(knots.flatMap(t=>[2*t,flatSweep?0:-2*t*(1-t),0])),
    first(2,'end_tangts'),'\xf9\x02\x03',sequence([2,flatSweep?0:-2,0,2,flatSweep?0:2,0]),
    first(2,'params'),248,knots.length,sequence(knots),242);
  return B(label(1,'geom_id'),face.id,label(1,'geom_type'),face.type,label(1,'feat_id'),1,label(1,'orient'),
    (face.orient>0)!==(reverse && face.id===1)?1:246,label(1,'boundary_type'),0,label(1,'next_geom_ptr'),
    face.reference?(linkQuilt?1:0):face.id<faces.length?face.id+1:0,
    label(2,'envlp'),i?'':'\xf9\x02\x02',sequence([0,0,1,1]),
    label(2,'outline'),i?'':'\xf9\x02\x03',sequence([0,0,0,1,1,1]),
    first(0,'srf_prim_ptr('+named[face.type]+')'),227,first(2,'local_sys'),prototype?'\xf9\x04\x03':'',sequence(face.frame),...family,
    label(0,'frst_cntr_ptr'),227,label(1,'frst_cntr_crv_hdr_ptr'),face.boundary[0].id,
    label(1,'trv'),1,label(2,'envlp'),i?'':'\xf9\x02\x02',sequence([0,0,1,1]),
    label(0,'next_cntr_ptr'),...(face.extra||[]).map(r=>B(227,r.boundary[0].id,r.trv<0?246:1,sequence([0,0,1,1]))),
    225,label(0,'topol_ref_data'),227,label(1,'owner_feat_revnum'),1,label(0,'srf_flip_dat'),225,
    label(1,'list_id'),face.reference?B(128,11):unowned?9:wrongOwner&&i===2?B(245,129,33):body,
    label(1,'list_type'),face.reference?B(57,242,247,3):98,i+1<table.length?227:'');
 });
 const lines=[...edges.values()].map((edge,i)=>{
  const label=(t,key)=>i?'':heading(t,key),[a,b]=edge.uses;
  return B(label(1,'crv_id'),edge.id,label(1,'type'),generators&&edge.uses.every(u=>faces[u.face-1].type===36)?1:0,label(1,'feat_id'),1,label(1,'crv_pnt_dir'),i?'':'\xf8\x02',a.dir,b.dir,
    label(2,'crv_pnt_arr'),i?'':'\xf9\x02\x04',sequence([...a.a,...b.a,...a.b,...b.b]),
    label(1,'crv_hdr_geom_ptr[0]'),crossEdge&&!i?117:a.face,label(1,'crv_hdr_geom_ptr[1]'),b.face,
    label(1,'next_crv_hdr_ptr[0]'),broken&&!i?111:a.next,label(1,'next_crv_hdr_ptr[1]'),b.next,
    label(1,'ref_geom[0]'),0,label(1,'ref_geom[1]'),0,label(0,'topol_ref_data'),227,1,225,i+1<edges.size?227:'');
 });
 const start=(key,n)=>B(heading(0,key),248,n,247,3,251,227);
 const prefix=mixed?B(heading(0,'Sld_VisGeom'),227,heading(0,'active_geom'),226):'';
 const quilts=mixed?B(start('qlt_array',1),heading(1,'quilt_id'),128,wrongQuilt?12:11,
   heading(1,'data_type'),57,heading(1,'first_geom_ptr'),117):B(heading(0,'qlt_array'),225);
 return B(prefix,start('srf_array',table.length+Number(breakTable)),...rows,start('crv_array',edges.size),...lines,
   quilts,start('body_array',bodyCount),heading(1,'body_id'),body,heading(1,'type'),98,heading(1,'attrs'),0,
   heading(1,'first_geom_ptr'),skipSurface?2:1,heading(1,'first_hybrid_body_ptr'),0);
}
const proof=input=>({units:{mm:1,source:'active'},validation:{mm3:input.volume,mm2:input.area}});
for(const [name,shape,negative] of [
 ['flat prism',()=>prism(),{reverse:true}],['cylinder',()=>revolution(),{badRadius:true}],
 ['cone frustum',()=>revolution(true),{badRadius:true}],['ring torus',torus,{badRadius:true}],
 ['cubic sweep',()=>prism(true),{badTangent:true}]
]){
 test(name+' requires coherent trimmed surfaces and independent metric agreement',()=>{
  const input=shape();
  const r=buildNativeFaces(encode(input),proof(input),null);
  assert.ok(r.solid,r.rejected);
  assert.ok(r.solid.mm3>0 && Math.abs(r.solid.mm3/input.volume-1)<.01);
  assert.ok(r.solid.mm2>0 && Math.abs(r.solid.mm2/input.area-1)<.01);
  assert.ok(buildNativeFaces(encode(input,negative),proof(input),null).rejected);
  assert.ok(buildNativeFaces(encode(input,{broken:true}),proof(input),null).rejected);
  assert.ok(buildNativeFaces(encode(input),{units:{mm:1},validation:{mm3:input.volume*1.2,mm2:input.area}},null).rejected);
 });
}
test('No raw display reference and no independent volume cannot be declared solid',()=>{
 const input=prism(),raw=encode(input);
 assert.equal(buildNativeFaces(raw,{units:{mm:1}},null).rejected,'no-witness');
 assert.ok(buildNativeFaces(encode(input,{bodyCount:2}),proof(input),null).rejected);
 assert.ok(buildNativeFaces(encode(input,{unowned:true}),proof(input),null).rejected);
 assert.ok(buildNativeFaces(raw.slice(0,-2),proof(input),null).rejected);
});
test('Transfer keeps occurrence matrices, excludes overlapping copies and binds to selected source content',async()=>{
 const input=prism(),r=buildNativeFaces(encode(input),proof(input),null);
 const top={id:0,type:'asm',file:new File(['base'],'base.asm')};
 const part={id:1,type:'prt',file:new File(['unit'],'unit.prt')};
 const root={group:top,id:0,issues:[],children:[],matrix:axis};
 for(let i=1;i<=3;i++){
  const frame=axis.slice();frame[9]=i===3?22:11;
  root.children.push({parent:root,id:i,group:part,children:[],issues:[],matrix:frame,ref:{frame,id:20+i}});
 }
 const graph={nodes:[root,...root.children],issues:[],crossFolder:new Set()};
 const info={units:{mm:1,source:'active'},index:new Map(),validation:{mm3:24}};
 const preview={records:new Map([[top,{info}],[part,{info,data:{solid:r.solid,faces:r.faces,triangles:r.faces.length/9}}]])};
 const out=await prepareCreoTransfer({},graph,preview);
 assert.equal(out.scope.selected,3);assert.equal(out.scope.included,2);assert.equal(out.scope.omitted,1);
 assert.equal(out.result.meshes.length,1);
 assert.equal(out.result.meshes[0].cad.recorded,24);
 assert.deepEqual(out.result.root.children.map(n=>n.matrix[12]),[11,22]);
 const again=await prepareCreoTransfer({},graph,preview);
 assert.equal(out.sourceKey,again.sourceKey);
 part.file=new File(['change'],'unit.prt');
 assert.notEqual(out.sourceKey,(await prepareCreoTransfer({},graph,preview)).sourceKey);
 const subset=await prepareCreoTransfer({},graph,preview,{selection:new Set([3])});
 assert.equal(subset.scope.included,1);assert.notEqual(subset.sourceKey,out.sourceKey);
});


test('Separately defined shells touching at an identical edge can be displayed but cannot be weighed',()=>{
 const a=prism(),b=prism();
 for(const face of b.faces){
  face.ids=face.ids.map(v=>v+8);
  face.frame=face.frame.slice();
  face.frame[9]+=2;face.frame[10]+=3;
 }
 const input={faces:[...a.faces,...b.faces],volume:a.volume*2,area:a.area*2};
 const result=buildNativeFaces(encode(input),proof(input),null);
 assert.equal(result.rejected,'touching');
 assert.equal(result.solid,undefined);
 assert.ok(result.faces.length>0);
});

function miter(slope=.163){
 const input=revolution(),q=Math.hypot(1,slope),c=1/q,s=slope/q;
 for(const face of input.faces.slice(0,4)){
  for(const a of face.uv)if(a[1]===2)a[1]+=2*slope*Math.cos(a[0]);
 }
 const cap=input.faces.at(-1);
 cap.frame=[c,0,-s,0,1,0,s,0,c,0,0,2];
 for(const p of cap.uv)p[0]*=q;
 input.area+=4*pi*(q-1);
 return input;
}
test('Oblique cylinder cuts must match an independent analytic plane and both measured properties',()=>{
 const input=miter(),result=buildNativeFaces(encode(input),proof(input),null);
 assert.ok(result.solid,result.rejected);
 assert.ok(Math.abs(result.solid.mm3/input.volume-1)<.003);
 assert.ok(Math.abs(result.solid.mm2/input.area-1)<.003);
 let cap=0;
 for(let i=0;i<result.faces.length;i+=3){
   const [x,y,z]=result.faces.subarray(i,i+3);
   assert.ok(z>=1-1e-6 && z<=2+.163*x+1e-6);
   if(Math.abs(z-2-.163*x)<1e-6 && Math.abs(Math.hypot(x,y)-2)<1e-6)cap++;
 }
 assert.ok(cap>=32);
 input.faces.at(-1).frame[11]+=.001;
 assert.ok(buildNativeFaces(encode(input),proof(input),null).rejected);
});


function tiltedDome(slope=.25){
 const faces=[],base=[],q=Math.hypot(1,slope),c=1/q,s=slope/q;
 const point=i=>[i*pi/2,Math.atan(slope*Math.cos(i*pi/2))];
 for(let j=0;j<4;j++){
  const [u,v]=point(j);
  base.push([Math.cos(v)*Math.cos(u)*q,Math.cos(v)*Math.sin(u)]);
  faces.push(chart([j,(j+1)%4,4],[point(j),point(j+1),[u,pi/2]],{type:38,sphere:true}));
 }
 faces.push(chart([3,2,1,0],base.reverse(),{orient:-1,frame:[c,0,-s,0,1,0,s,0,c,0,0,0]}));
 return {faces,volume:2*pi/3,area:3*pi};
}
test('A spherical pole and an inclined cutting plane need a common seam',()=>{
 const input=tiltedDome();
 const r=buildNativeFaces(encode(input),proof(input),null);
 assert.ok(r.solid,r.rejected);
 assert.ok(Math.abs(r.solid.mm3/input.volume-1)<.004);
 assert.ok(Math.abs(r.solid.mm2/input.area-1)<.004);
 assert.ok(buildNativeFaces(encode(input,{badRadius:true}),proof(input),null).rejected);
});

test('A saved spline with non-uniform parameters is checked against its analytic extrusion',()=>{
 const input=prism(true),knots=[0,.17,.53,.92,1];
 const p=buildNativeFaces(encode(input,{knots}),proof(input),null);
 assert.ok(p.solid,p.rejected);
 assert.ok(Math.abs(p.solid.mm3/input.volume-1)<.001);
 assert.ok(buildNativeFaces(encode(input,{knots:[0,.5,.5,1]}),proof(input),null).rejected);
 assert.ok(buildNativeFaces(encode(input,{knots:[0,.51,.40,1]}),proof(input),null).rejected);
});
function boxDisplay(){
 const xyz=[[0,0,0],[2,0,0],[2,3,0],[0,3,0],[0,0,4],[2,0,4],[2,3,4],[0,3,4]];
 const edges=[];
 for(let i=0;i<4;i++){
  const j=(i+1)%4;
  edges.push([i,j],[4+i,4+j],[i,4+i]);
 }
 return {positions:new Float32Array(edges.flatMap(([a,b])=>[...xyz[a],...xyz[b]])),
  ranges:Uint32Array.from({length:13},(_,i)=>i),kinds:new Uint8Array(12),
  circles:new Float32Array(48),segments:12,edges:12};
}
test('A submicrometre chart mismatch requires the original wire and both historical checks',()=>{
 const input=prism(),display=boxDisplay();
 input.faces[1].frame[11]+=.0005;
 const ok=buildNativeFaces(encode(input),proof(input),display);
 assert.ok(ok.solid,ok.rejected);
 assert.ok(Math.abs(ok.solid.gap-.0005)<1e-8);
 assert.ok(buildNativeFaces(encode(input),proof(input),null).rejected);
 assert.ok(buildNativeFaces(encode(input),{units:{mm:1},validation:{mm3:24}},display).rejected);
 const shifted=boxDisplay();shifted.positions[0]+=.003;
 assert.ok(buildNativeFaces(encode(input),proof(input),shifted).rejected);
 input.faces[1].frame[11]+=.0006;
 assert.ok(buildNativeFaces(encode(input),proof(input),display).rejected);
});


for(const [family,type] of [['直纹面',42],['回转面',43]]){
 test('A '+family+' frustum must agree with an independently computed cone and reject an inconsistent profile',()=>{
  const input=revolution(true);
  for(const face of input.faces.slice(0,4)){
    face.type=type;
    face.uv=face.uv.map(([u,v])=>[type===42?u/(2*pi):u,v-1]);
  }
  const result=buildNativeFaces(encode(input),proof(input),null);
  assert.ok(result.solid,result.rejected);
  assert.ok(result.solid.families.includes(family));
  assert.ok(Math.abs(result.solid.mm3/input.volume-1)<.002);
  assert.ok(Math.abs(result.solid.mm2/input.area-1)<.002);
  assert.ok(buildNativeFaces(encode(input,{badRadius:true}),proof(input),null).rejected);
 });
}

// Synthetic early-release section. Three unbounded, non-material datum
// planes precede one visible chain with six bounded planar faces.
function legacyBox({datumBad=false,breakChain=false}={}){
 const input=prism(),raw=encode(input);
 const edges=raw.subarray(raw.indexOf(heading(0,'crv_array')),raw.indexOf(heading(0,'qlt_array')));
 const datums=input.faces.slice(0,3).map((face,i)=>{
   const label=(t,n)=>i?'':heading(t,n);
   return B(label(1,'geom_id'),100+i,label(1,'geom_type'),34,label(1,'feat_id'),20+i,
     label(1,'orient'),1,label(1,'boundary_type'),datumBad?0:1,label(1,'next_geom_ptr'),0,
     label(2,'envlp'),i?'':'\xf9\x02\x02',sequence([0,0,1,1]),
     label(2,'outline'),i?'':'\xf9\x02\x03',sequence([0,0,0,1,1,1]),
     label(0,'srf_prim_ptr(plane)'),227,label(2,'local_sys'),i?'':'\xf9\x04\x03',sequence(face.frame),
     label(0,'frst_cntr_ptr'),i?'':241,225,label(0,'topol_ref_data'),227,
     label(1,'owner_feat_revnum'),1,label(0,'srf_flip_dat'),225,227);
 });
 const solids=input.faces.map((face,i)=>{
   const label=(t,n)=>i?'':heading(t,n);
   return B(face.id,34,30,face.orient>0?1:246,0,i!==5 && !(breakChain&&i===2)?i+2:0,
     sequence([0,0,1,1,0,0,0,1,1,1]),227,sequence(face.frame),227,
     label(1,'frst_cntr_crv_hdr_ptr'),face.boundary[0].id,label(1,'trv'),1,
     label(2,'envlp'),i?'':'\xf9\x02\x02',sequence([0,0,1,1]),
     label(0,'next_cntr_ptr'),225,227,1,225,i===5?'':227);
 });
 return B(heading(0,'Sld_VisGeom'),227,heading(0,'active_geom'),226,
    heading(0,'srf_array'),248,9,247,3,251,227,...datums,...solids,edges,heading(0,'lo_array'),225);
}
test('Legacy visible planes require release, datum, complete chain and exact OL counterparts',()=>{
 const display=boxDisplay();display.kinds.fill(5);
 const raw=legacyBox(),info={units:{mm:1,source:'active'},build:'3.0 M070'};
 const ok=buildNativeFaces(raw,info,display);
 assert.equal(ok.solid?.mm3,24,ok.rejected);
 assert.equal(ok.solid.mm2,52);
 assert.ok(buildNativeFaces(raw,{...info,build:'7.0.2.0'},display).rejected);
 assert.ok(buildNativeFaces(raw,{...info,units:{mm:1,source:'attribute'}},display).rejected);
 assert.ok(buildNativeFaces(raw,info,null).rejected);
 assert.ok(buildNativeFaces(legacyBox({datumBad:true}),info,display).rejected);
 assert.ok(buildNativeFaces(legacyBox({breakChain:true}),info,display).rejected);
 display.edges--;assert.ok(buildNativeFaces(raw,info,display).rejected);display.edges++;
 display.positions[0]=.2;assert.ok(buildNativeFaces(raw,info,display).rejected);
});


function splitBox({dropLast=false,diagonal=false,offAxis=0}={}){
 const s=boxDisplay(),p=s.positions.slice(6,dropLast?-6:undefined);
 const tail=diagonal?[0,0,0,2,3,0]:[];
 const positions=new Float32Array([0,0,0,1,offAxis,0,1,offAxis,0,2,0,0,...p,...tail]);
 const n=positions.length/6;
 return {positions,ranges:Uint32Array.from({length:n+1},(_,i)=>i),kinds:new Uint8Array(n).fill(5),
  circles:new Float32Array(4*n),segments:n,edges:n};
}
test('A split boundary with a micro-gap needs continuous two-way wire coverage',()=>{
 const input=prism();input.faces[1].frame[11]+=.0005;
 const raw=encode(input),info=proof(input);
 const pass=buildNativeFaces(raw,info,splitBox());
 assert.equal(pass.solid?.polylineBound,.0009,pass.rejected);
 assert.equal(pass.solid?.agreement,'split-ok');
 // All endpoints of the extra diagonal are on the part, but its interior is not.
 assert.equal(buildNativeFaces(raw,info,splitBox({diagonal:true})).rejected,'no-witness');
 // Every remaining display segment matches, but one native side has no counterpart.
 assert.equal(buildNativeFaces(raw,info,splitBox({dropLast:true})).rejected,'no-witness');
 assert.ok(buildNativeFaces(raw,info,splitBox({offAxis:.003})).rejected);
 assert.ok(buildNativeFaces(raw,{units:info.units,validation:{mm3:24}},splitBox()).rejected);
});


// Display circles have no internal periodic seams. The visible object has
// four cylindrical patches on one common oriented support.
test('Continuous coverage uses stored arc bases and excludes only matching cylinder generators',()=>{
 const input=revolution();input.faces.at(-1).frame[11]+=.0005;
 const raw=encode(input,{generators:true}),info=proof(input);
 const n=64,lines=[],conics=new Map();
 for(const z of [1,2]){
  conics.set(lines.length/6,{c:[0,0,z],x:[2,0,0],y:[0,2,0],t0:0,t1:pi*2,n});
  const point=i=>[2*Math.cos(i*2*pi/n),2*Math.sin(i*2*pi/n),z];
  for(let i=0;i<n;i++)lines.push(...point(i),...point(i+1));
 }
 const display={edges:2,segments:2*n,positions:new Float32Array(lines),
   ranges:new Uint32Array([0,n,2*n]),kinds:new Uint8Array([1,1]),circles:new Float32Array([0,0,1,2,0,0,2,2])};
 for(const coarse of [false,true]){
   const pass=buildNativeFaces(raw,info,display,{coarse,conics});
   assert.equal(pass.solid?.smoothSplits,4,pass.rejected);
   assert.equal(pass.solid.polylineBound,.0009);
 }
 assert.ok(buildNativeFaces(raw,info,display).rejected);
 assert.ok(buildNativeFaces(encode(input),info,display,{conics}).rejected);
 conics.get(0).x[0]=2.02;
 assert.ok(buildNativeFaces(raw,info,display,{conics}).rejected);
});

test('Complete spherical charts without a wire or saved metrics stay strictly preview-only',()=>{
 function sphere(){
  const upper=tiltedDome(0).faces.slice(0,4);
  const lower=tiltedDome(0).faces.slice(0,4).map(f=>({
   ...f,ids:f.ids.map(k=>k===4?5:(4-k)%4),frame:[1,0,0,0,-1,0,0,0,-1,0,0,0]
  }));
  return {faces:upper.concat(lower)};
 }
 const info={units:{mm:25.4,source:'active'}},raw=encode(sphere());
 for(const coarse of [false,true]){
  const r=buildNativeFaces(raw,info,null,{coarse});
  assert.equal(r.solid,undefined);
  assert.equal(r.rejected,'sphere-preview');assert.ok(r.faces.length>90);
  for(let i=0;i<r.faces.length;i+=3)assert.ok(Math.abs(Math.hypot(...r.faces.subarray(i,i+3))-25.4)<.00001);
 }
 assert.ok(!buildNativeFaces(raw,{units:{mm:25.4,source:'attribute'}},null).faces);
 assert.ok(!buildNativeFaces(raw,{...info,validation:{mm3:42}},null).faces);
 assert.ok(!buildNativeFaces(encode(tiltedDome(0)),info,null).faces);
 const wrong=sphere();wrong.faces[0].frame=[...axis.slice(0,11),.002];
 assert.ok(!buildNativeFaces(encode(wrong),info,null).faces);
});

test('Compact repeated sweeps retain the true curve while straight generators need no excess samples',()=>{
 const curved=prism(true),straight={...prism(true),volume:24,area:52};
 const coarse=buildNativeFaces(encode(straight,{flatSweep:true}),proof(straight),null,{coarse:true});
 const compact=buildNativeFaces(encode(straight,{flatSweep:true}),proof(straight),null,{coarse:true,compact:true});
 assert.equal(compact.solid?.mm3,24,compact.rejected);assert.equal(compact.solid.mm2,52);
 assert.ok(compact.faces.length<coarse.faces.length);
 const part=buildNativeFaces(encode(curved),proof(curved),null,{coarse:true,compact:true});
 assert.ok(part.solid,part.rejected);assert.ok(part.solid.volumeError<.0005);
 assert.ok(buildNativeFaces(encode(curved,{broken:true}),proof(curved),null,{coarse:true,compact:true}).rejected);
});


function splitPrism(n=5,extra=1e-9){
 const input=prism();
 for(const face of input.faces){face.frame=face.frame.slice();face.frame[10]+=8}
 const [floor,,,,front]=input.faces;
 const ids=Array.from({length:n},(_,i)=>i+8);
 const points=ids.map((_,k)=>[(k+1)*2/(n+1),extra*(k+1)*(n-k)]);
 floor.ids.splice(3,0,...ids.toReversed());floor.uv.splice(3,0,...points.toReversed());
 front.ids.splice(1,0,...ids);front.uv.splice(1,0,...points.map(([x])=>[0,x]));
 return input;
}


test('A run of collapsed planar ears is retessellated using the same boundary and all original vertices',()=>{
 const input=splitPrism(8,-1e-10);
 const r=buildNativeFaces(encode(input),proof(input),null);
 assert.equal(r.solid.rebalanced,1);
 assert.equal(r.solid.mm3,input.volume);
 assert.equal(r.solid.mm2,input.area);
 const points=new Set();
 for(let k=0;k<r.faces.length;k+=3)points.add(r.faces.slice(k,k+3).join(','));
 assert.equal(points.size,16);
 assert.equal(r.faces.length/9,2*points.size-4);
 assert.equal(buildNativeFaces(encode(input,{broken:true}),proof(input),null).solid,undefined);
 assert.equal(buildNativeFaces(encode(splitPrism(8,-.002)),proof(input),null).solid,undefined);
 assert.equal(buildNativeFaces(encode(input),proof({...input,volume:12}),null).solid,undefined);
});


function planarIslands(rectangles){
 const floor=chart([],[],{orient:-1,extra:[]});
 const lid=chart([],[],{extra:[],frame:[...axis.slice(0,11),4]});
 const input={faces:[floor,lid],volume:0,area:0};
 for(const [index,[x,y,w,h,sign=1]] of rectangles.entries()){
  const xy=[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
  if(sign<0)xy.reverse();
  input.volume+=sign*w*h*4;input.area+=sign*2*w*h+8*(w+h);
  const ids=xy.map((_,j)=>index*8+j);
  const bottom={ids:ids.toReversed(),uv:xy.toReversed(),trv:sign};
  const top={ids:ids.map(n=>n+4),uv:xy,trv:sign};
  if(!index){Object.assign(lid,top);Object.assign(floor,bottom)}
  else{lid.extra.push(top);floor.extra.push(bottom)}
  for(let j=0;j<4;j++){
   const k=(j+1)%4,[u,v]=xy[j],[a,b]=xy[k];
   const d=Math.hypot(a-u,b-v),p=(a-u)/d,q=(b-v)/d;
   input.faces.push(chart([ids[j],ids[k],ids[k]+4,ids[j]+4],
    [[0,0],[d,0],[d,4],[0,4]],{frame:[p,0,q,q,0,-p,0,1,0,u,v,0]}));
  }
 }
 return input;
}
test('A planar face may enclose separate material regions or contain an island within a hole',()=>{
 for(const spec of [[[0,0,3,5],[5,1,4,2]],[[0,0,10,10],[1,1,8,8,-1],[2,3,4,2]]]){
  const input=planarIslands(spec),r=buildNativeFaces(encode(input),proof(input),null);
  assert.equal(r.solid?.mm3,input.volume);assert.equal(r.solid.mm2,input.area);
  assert.equal(r.solid.islandFaces,2);
  assert.equal(buildNativeFaces(encode(input),proof({...input,area:1}),null).solid,undefined);
 }
});
test('Misnested, overlapping or touching planar islands cannot become closed material',()=>{
 for(const more of [[[2,1,4,2]],[[6,5,1,1]],[[5,1,2,2]],[[5,-1,3,3]],[[1,1,4,3,-1],[8,0,1,1,-1],[9,2,1,1]]]){
  const input=planarIslands([[0,0,6,5],...more]);
  assert.equal(buildNativeFaces(encode(input),proof(input),null).solid,undefined);
 }
});


test('A visible body remains independent of a reference quilt only with a complete, witnessed active table',()=>{
 const input=prism(),display=boxDisplay();display.kinds.fill(5);
 const info={build:'12.4.0.0',units:{mm:1,source:'active'}};
 const draw=(options={},ref=display,props=info)=>buildNativeFaces(encode(input,{mixed:true,...options}),props,ref);
 const ok=draw();
 assert.equal(ok.solid?.mm3,24,ok.rejected);assert.equal(ok.solid.mm2,52);
 assert.equal(ok.solid.surfaceCount,6);assert.equal(ok.solid.mixed.references,1);
 assert.equal(ok.solid.mixed.verifiedEdges,12);assert.equal(ok.solid.mixed.seams,0);
 for(const changes of [{breakTable:true},{linkQuilt:true},{wrongOwner:true},{skipSurface:true},{wrongQuilt:true},
     {unowned:true},{bodyCount:2},{broken:true},{reverse:true},{crossEdge:true},{repeatId:true}]){
  assert.equal(draw(changes).solid,undefined,JSON.stringify(changes));
 }
 assert.equal(draw({},null).solid,undefined);
 assert.equal(draw({},{...display,edges:11,kinds:display.kinds.slice(0,11)}).solid,undefined);
 assert.equal(draw({},{...display,skipped:1}).solid,undefined);
 assert.equal(draw({},display,{...info,build:'12.0.0.0'}).solid,undefined);
 assert.equal(draw({},display,{...info,units:{mm:1,source:'attribute'}}).solid,undefined);
 const moved=boxDisplay();moved.kinds.fill(5);moved.positions[0]+=.5;
 assert.equal(draw({},moved).solid,undefined);
 const swap=boxDisplay();swap.kinds.fill(5);swap.positions.copyWithin(6,0,6);
 assert.equal(draw({},swap).solid,undefined);
});


test('Mixed visible cylinders require all analytical arcs and exclude true chart seams only',()=>{
 const input=revolution(),n=18,conics=new Map(),lines=[],circles=[];
 const meta={build:'12.4.0.0',units:{mm:1,source:'active'}};
 const encoded=encode(input,{mixed:true,generators:true});
 for(const z of [1,2])for(let i=0;i<4;i++){
  const t0=i*pi/2,t1=(i+1)*pi/2;
  conics.set(lines.length/6,{c:[0,0,z],x:[2,0,0],y:[0,2,0],t0,t1,n});
  circles.push(0,0,z,2);
  const point=j=>[2*Math.cos(t0+j*pi/(2*n)),2*Math.sin(t0+j*pi/(2*n)),z];
  for(let j=0;j<n;j++)lines.push(...point(j),...point(j+1));
 }
 const display={edges:8,segments:8*n,positions:new Float32Array(lines),
   ranges:Uint32Array.from({length:9},(_,i)=>n*i),kinds:new Uint8Array(8).fill(1),circles:new Float32Array(circles)};
 for(const coarse of [false,true]){
  const r=buildNativeFaces(encoded,meta,display,{coarse,conics});
  assert.equal(r.solid?.mixed.seams,4,r.rejected);
  assert.equal(r.solid.mixed.verifiedEdges,8);
  assert.ok(Math.abs(r.solid.mm3/input.volume-1)<.0002);
 }
 assert.equal(buildNativeFaces(encode(input,{mixed:true}),meta,display,{conics}).solid,undefined);
 assert.equal(buildNativeFaces(encoded,meta,display).solid,undefined);
 conics.get(0).x[0]+=.002;
 assert.equal(buildNativeFaces(encoded,meta,display,{conics}).solid,undefined);
});


function slimTorus(ratio=80,split=.333){
 const input=torus(),ol=[],ranges=[0],circles=[];
 input.volume=2*pi*pi*ratio;
 input.area=4*pi*pi*ratio;
 for(let i=0;i<4;i++){
  const angle=(i+split)*pi/2,from=i*pi/2,to=(i+1)*pi/2;
  const a=input.faces[4*i],b=input.faces[4*i+1];
  a.ids.splice(3,0,16+i);a.uv.splice(3,0,[angle,pi/2]);
  b.ids.splice(1,0,16+i);b.uv.splice(1,0,[angle,pi/2]);
  for(let j=0;j<4;j++){
   const f=input.faces[4*i+j];f.major=ratio;
   const v=j*pi/2,radius=ratio+Math.cos(v),z=Math.sin(v);
   const arc=(lo,hi)=>{
    const point=k=>[radius*Math.cos(lo+(hi-lo)*k/20),radius*Math.sin(lo+(hi-lo)*k/20),z];
    for(let k=0;k<20;k++)ol.push(...point(k),...point(k+1));
    ranges.push(ol.length/6);circles.push(0,0,z,radius);
   };
   if(j===1){arc(from,angle);arc(angle,to)}else arc(from,to);
  }
 }
 const display={edges:ranges.length-1,segments:ol.length/6,positions:new Float32Array(ol),
  ranges:Uint32Array.from(ranges),kinds:new Uint8Array(ranges.length-1).fill(1),circles:new Float32Array(circles)};
 return {input,display};
}


test('Long-radius bends with different trim segment counts require both independent stored properties',()=>{
 const {input,display}=slimTorus(110,.115),info=proof(input),raw=encode(input);
 for(const coarse of [false,true]){
  const good=buildNativeFaces(raw,info,display,{coarse});
  assert.equal(good.solid?.adaptive,16,good.rejected||"no refinement");
  assert.ok(good.solid.volumeError<.003 && good.solid.areaError<.003);
 }
 assert.equal(buildNativeFaces(raw,info,null).solid,undefined);
 assert.equal(buildNativeFaces(raw,{...info,validation:{mm3:input.volume}},display).solid,undefined);
 assert.equal(buildNativeFaces(raw,proof({...input,area:input.area*.9}),display).solid,undefined);
 assert.equal(buildNativeFaces(encode(input,{reverse:true}),info,display).solid,undefined);
 const wrong=display.positions.slice();wrong[0]-=.5;
 assert.equal(buildNativeFaces(raw,info,{...display,positions:wrong}).solid,undefined);
});


test('Rows of holes sharing one scan line preserve every boundary and the exact extrusion volume',()=>{
 const spec=[[0,0,20,10]];
 for(let row=0;row<2;row++)for(let col=0;col<4;col++)spec.push([5*col+1,5*row+1,3,2,-1]);
 const input=planarIslands(spec),raw=encode(input),reference=proof(input);
 const result=buildNativeFaces(raw,reference,null);
 assert.equal(result.solid?.aligned,2,result.rejected||'unexpected bridge path');
 assert.equal(result.solid.mm3,(20*10-8*3*2)*4);
 assert.equal(result.solid.mm2,input.area);
 const vertices=new Set();
 for(let j=0;j<result.faces.length;j+=3)vertices.add(result.faces.slice(j,j+3).join(','));
 assert.equal(vertices.size,72);
 assert.equal(result.faces.length/9,2*vertices.size-4+4*8);
 assert.equal(buildNativeFaces(encode(input,{broken:true}),reference,null).solid,undefined);
 assert.equal(buildNativeFaces(encode(input,{reverse:true}),reference,null).solid,undefined);
 for(const x of [2,4,20]){
  const wrong=structuredClone(spec);wrong[2][0]=x;
  const other=planarIslands(wrong);
  assert.equal(buildNativeFaces(encode(other),proof(other),null).solid,undefined);
 }
});

