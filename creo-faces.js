// Conversion of a deliberately small set of self-contained Creo PSB solids.
// Reference attribution and limitations are in creo-guide.html. Independently
// built from format observations, without PTC software or a converter binary.
// Searches never cross a section, part, model reference or body. No convex
// hull, guessed cap, silhouette or fallback primitive can become a solid.
import {PSB,rigid,binary} from './creo-native.js';
import {edgeAt} from './creo-geometry.js';
import {ShapeUtils,Vector2} from './vendor/three/build/three.module.js';
const invalid=reason=>{throw Error(reason||'unsupported')};
function check(v,reason){if(!v)invalid(reason)}
const field=(type,name)=>'\xe0'+String.fromCharCode(type)+name+'\0';
class Source extends PSB {
  maybe(s){if(this.s.startsWith(s,this.at)){this.at+=s.length;return true}return false}
  label(type,name){this.token(field(type,name))}
  code(){const c=this.peek();return c===246?(this.at++,-1):this.int()}
  ref(){if(this.maybe('\xf7'))this.int()}
  // Only explicit terminal links can follow a contour or edge record.
  // The raw owner revision is metadata, never a coordinate or a face ID.
  link(){
   if(this.maybe('\xeb')){for(let i=0;i<4;i++)this.byte()}
   else if(this.maybe('\xea')){for(let i=0;i<3;i++)this.byte()}
   else this.int();
  }
  links(n){check(n<=2048,'links');for(let j=0;j<n;j++)this.link()}
  scalar(){
   // Low-byte patch of the binary64 value immediately below 1/8.
   // Restricted to scalar fields in these checked surface/curve tables.
   const length=this.peek();
   if(length<=2 && this.s.charCodeAt(this.at+1)===3){
    this.at+=2;
    const d=this.value;
    d.setFloat64(0,.125-Number.EPSILON/16);
    for(let i=7-length;i<8;i++)d.setUint8(i,this.byte());
    return d.getFloat64(0);
   }
   // IEEE fill with a repeated low byte. Limit non-FF patterns to
   // sub-nanometre perturbations, followed by all chart agreement checks.
   if(this.peek()!==238)return super.scalar();
   this.byte();
   const d=this.value;
   d.setUint8(0,this.byte());d.setUint8(1,this.byte());
   const b=this.byte();
   for(let i=2;i<8;i++)d.setUint8(i,b);
   const x=d.getFloat64(0);
   check(Number.isFinite(x) && (b===255 || Math.abs(x)<1e-9),'scalar');
   return x;
  }
  dir(){const flag=this.byte();if(flag===1)return 1;if(flag===246)return -1;invalid('direction')}
  arrayHead(){this.maybe('\xf3');this.token('\xf8');const count=this.int();check(count>0&&count<=7200,'size');this.token('\xf7');this.int();this.token('\xfb\xe3');return count}
}
function visgeom(raw){
 const s=binary(raw);
 const start=s.indexOf(field(0,'srf_array'));
 check(start>=0,'surface-missing');
 const p=new Source(s,start);
 check(s.indexOf(field(0,'srf_array'),start+1)<0,'multi-surface');
 // Older visible sections can list three unbounded datum planes followed
 // by a single chain of bounded planes. Only that specific layout can
 // qualify without a body table. A missing table in a modern section is
 // never sufficient to enter this branch.
 const legacy3=s.startsWith(field(0,'Sld_VisGeom')+'\xe3'+field(0,'active_geom')+'\xe2'+field(0,'srf_array')) &&
   !s.includes(field(1,'list_id')) && !s.includes(field(0,'body_array')) && !s.includes(field(0,'qlt_array'));
 let contourPrototype=false;
 const datums=new Set();
 const faces=new Map(),edges=new Map();

 p.label(0,'srf_array');const count=p.arrayHead();check(count<=1500,'size');
 let parents=0,sweepCount=0,owners=0,fullTangents=false;
 const profile=(name,expectLabel)=>{
  const named=p.maybe(field(0,name+'(spline)')) || p.maybe(field(0,name+'(trf_arc)'));
  if(expectLabel)check(named || p.peek()===247,'profile-field');
  p.maybe('\xf1');p.ref();p.token('\xe3');p.ref();
  const declared=p.maybe(field(1,'id'));
  const label=(t,key)=>{if(declared)p.label(t,key)};
  p.code();
  label(1,'type');const type=p.int();check(type===12 || type===22,'profile-type');
  label(0,'gen_info');p.token('\xe2');p.ref();
  label(1,'flip');p.maybe('\xf1');
  const flip=p.dir();
  if(type===22){
   const vector=key=>{
    if(declared){p.label(2,key);p.token('\xf8\x03')}
    return p.array(3);
   };
   const center=vector('center');
   label(2,'radius');const radius=p.scalar();
   label(2,'t0');const t0=p.scalar();
   label(2,'t1');const t1=p.scalar();
   const x=vector('x_vec'),y=vector('y_vec'),z=vector('z_vec');
   check(radius>0 && t1>t0 && t1-t0<Math.PI*2+.0001,'arc-bounds');
   check(rigid([...x,...y,...z,...center]),'arc-frame');
   if(declared)p.maybe('\xf2');
   return {type,flip,center,x,y,z,t0,t1,radius};
  }
  label(1,'tan_cond');const tangent=p.int();check(tangent===3 || tangent===0,'sweep-tangent');
  if(declared){p.label(2,'i_pnts');p.token('\xf9');sweepCount=p.int();p.token('\x03')}
  else if(p.maybe('\xfc'))sweepCount=p.int();
  check(sweepCount>=2 && sweepCount<=128,'sweep-count');
  const points=p.array(sweepCount*3);
  if(declared || p.peek()===224){
   fullTangents=p.maybe(field(2,'tangts'));
   if(!fullTangents)p.label(2,'end_tangts');
   p.token('\xf9');check(p.int()===(fullTangents?sweepCount:2),'tangent-count');p.token('\x03');
  }else if(p.maybe('\xfc'))check(p.int()===(fullTangents?sweepCount:2),'tangent-count');
  const tangents=p.array(fullTangents?sweepCount*3:6);
  if(!declared)p.ref();
  if(declared){p.label(2,'params');p.token('\xf8');check(p.int()===sweepCount,'param-count')}
  else if(p.maybe('\xfc')||p.maybe('\xf8'))check(p.int()===sweepCount,'param-count');
  const params=p.array(sweepCount);
  if(declared)p.maybe('\xf2');
  return {type,flip,points,tangents,params,tangent,fullTangents};
 };

 for(let i=0;i<count;i++){

  const label=(type,n)=>{if(!i)p.label(type,n)};
  label(1,'geom_id');const id=p.int();
  label(1,'geom_type');const type=p.byte();
  check([34,36,37,38,42,43,44].includes(type),'family-'+type);
  label(1,'feat_id');const feature=p.int();
  label(1,'orient');const orient=p.dir();
  label(1,'boundary_type');const boundary=p.code();
  label(1,'next_geom_ptr');const next=p.int();

  let extent,outline;
  if(!i){
   p.label(2,'envlp');p.token('\xf9\x02\x02');extent=p.array(4);
   p.label(2,'outline');p.token('\xf9\x02\x03');outline=p.array(6);
  }else{
   const v=p.array(10);extent=v.slice(0,4);outline=v.slice(4)
  }

  const named=p.maybe(field(0,'srf_prim_ptr('+({34:'plane',36:'cylinder',37:'cone',38:'torus',42:'ruled_srf',43:'srf_rev',44:'tab_cyl'})[type]+')'));
  if(!named)p.ref();
  p.token('\xe3');
  if(named){p.label(2,'local_sys');p.token('\xf9\x04\x03')}

  const frame=p.array(12);
  check(rigid(frame),'frame-invalid');
  let radius,alpha,major,sweep,ruled;
  if(type===36){
   if(named)p.label(2,'radius');
   radius=p.scalar();
   check(radius>0,'radius');
  }else if(type===37){
   if(named)p.label(2,'half_angle');alpha=p.scalar();check(Math.abs(alpha)<Math.PI/2,'angle');
  }else if(type===38){
   if(named)p.label(2,'radius1');major=p.scalar();
   if(named)p.label(2,'radius2');radius=p.scalar();
  }
  if(type===44 || type===43){
   sweep=profile('curve',named);
   check(sweep.type===12,'sweep-type');
  }else if(type===42){
   if(named)p.label(2,'height');
   const height=p.scalar();check(Math.abs(height)<1e-12,'height');

   const first=profile('curve_1',named);

   const second=profile('curve_2',named);
   ruled=[first,second];
  }

  if(!i)p.label(0,'frst_cntr_ptr');
  if(!p.maybe('\xf1'))p.maybe('\xf2');p.ref();
  const datum=legacy3&&p.maybe('\xe1');
  if(datum){
   check(i<3 && type===34 && boundary===1 && next===0 && !datums.has(id),'legacy-datum');
   datums.add(id);
  }else p.token('\xe3');
  const contours=[];
  for(let j=0;!datum && j<1000;j++){
   const title=(type,n)=>{if(!contourPrototype)p.label(type,n)};

   title(1,'frst_cntr_crv_hdr_ptr');const first=p.int();
   title(1,'trv');const trv=p.dir();
   title(2,'envlp');if(!contourPrototype)p.token('\xf9\x02\x02');
   const bounds=p.array(4);
   contours.push({first,trv,bounds});

   title(0,'next_cntr_ptr');contourPrototype=true;p.maybe('\xf1');
   if(p.maybe('\xe1'))break;
   p.ref();p.token('\xe3');p.ref();
  }

  label(0,'topol_ref_data');p.ref();p.token('\xe3');
  // The parent list can appear first on any row, and a new count
  // remains active for subsequent positional replays of that array.
  const namedParents=p.maybe(field(1,'parent_feats'));
  if(i && !namedParents)p.ref();
  const explicit=p.maybe('\xf8');
  if(explicit)parents=p.int();
  check(parents<=2048 && (!namedParents || explicit),'parent-count');
  const topology=parentCount=>{
   p.links(parentCount);
   if(i)p.ref();
   label(1,'owner_feat_revnum');p.link();
   label(0,'srf_flip_dat');p.token('\xe1');
  };
  const at=p.at;
  try{topology(parents)}
  catch(e){
   // A missing optional array has no payload. Only its exact metadata
   // trailer, including owner and flip marker, may close the record.
   if(!parents || explicit)throw e;
   p.at=at;topology(0);
  }
  const ownerField=p.maybe(field(1,'GeomOwn_feat_id_arr'));
  if(ownerField){p.token('\xf8');owners=p.int()}
  else if(owners && p.maybe('\xf8'))owners=p.int();
  if(owners)p.links(owners);
  let listId=null,listType=null;
  if(!legacy3){
   label(1,'list_id');p.maybe('\xf5');listId=p.int();
   label(1,'list_type');listType=p.int();
  }else check(datum || (type===34 && boundary===0 && !datums.has(id)),'legacy-boundary');
  p.maybe('\xf2');p.ref();
  if(i+1<count)p.token('\xe3');
  check(!faces.has(id),'duplicate-face');
  if(!datum)faces.set(id,{id,type,feature,orient,next,extent,outline,frame,radius,alpha,major,sweep,ruled,contours,listId,listType});
 }

 readCurves(p,faces,edges,owners);
 if(legacy3){
  check(datums.size===3 && faces.size>=4,'legacy-datums');
  const pointed=new Set([...faces.values()].map(f=>f.next));
  const roots=[...faces.keys()].filter(id=>!pointed.has(id));
  check(roots.length===1,'legacy-root');
  const seen=new Set();
  for(let id=roots[0];id!==0;id=faces.get(id).next){
   check(faces.has(id) && !seen.has(id),'legacy-chain');seen.add(id);
  }
  check(seen.size===faces.size,'legacy-rest');
  // A single owner chain must also describe one connected shell. There
  // must be no stray boundary, independent quilt, or extra closed body.
  const links=new Map([...faces.keys()].map(id=>[id,[]]));
  for(const e of edges.values()){
   check(e.type===0 && e.uv.length===8,'legacy-curve');
   const [a,b]=e.refs;
   links.get(a).push(b);links.get(b).push(a);
  }
  const reach=new Set(roots);
  for(const id of reach)for(const next of links.get(id))reach.add(next);
  check(reach.size===faces.size,'legacy-disconnected');
  return {faces,edges,legacy3};
 }
 const k=s.indexOf(field(0,'body_array'),p.at);
 check(k>0 && s.indexOf(field(0,'body_array'),k+1)<0,'body-missing');
 const body=new Source(s,k);
 body.label(0,'body_array');body.maybe('\xf2');
 check(body.arrayHead()===1,'multiple-bodies');
 body.label(1,'body_id');body.maybe('\xf5');const bodyId=body.int();
 body.label(1,'type');const kind=body.int();
 check(kind===98,'body-type');
 const first=s.indexOf(field(1,'first_geom_ptr'),body.at);
 check(first>body.at && first-body.at<350,'body-head');
 body.at=first;body.label(1,'first_geom_ptr');
 let id=body.int();body.label(1,'first_hybrid_body_ptr');check(body.int()===0,'hybrid');
 const seen=new Set();
 while(id!==0){
  const face=faces.get(id);check(face && !seen.has(id),'body-chain');
  check(face.listId===bodyId&&face.listType===kind,'face-owner');
  seen.add(id);id=face.next;
 }
 check(seen.size===faces.size,'body-rest');

 return {faces,edges};
}

function readCurves(p,faces,edges,owners,mixed=false){
 const seen=new Set();
 p.label(0,'crv_array');const edgeCount=p.arrayHead();let n=2,samples=0;
 for(let i=0;i<edgeCount;i++){
  const label=(type,n)=>{if(!i)p.label(type,n)};

  label(1,'crv_id');const id=p.int();
  label(1,'type');const type=p.byte();
  label(1,'feat_id');const feature=p.int();
  label(1,'crv_pnt_dir');if(!i)p.token('\xf8\x02');
  const dir=p.dir(),dirs=[dir,mixed && p.maybe('\xe4')?dir:p.dir()];
  label(2,'crv_pnt_arr');
  if(!i){p.token('\xf9');n=p.int();p.token('\x04')}
  else if(p.maybe('\xfc'))n=p.int();

  check(n>=2 && n<=4096,'edge-path');
  check((samples+=n)<=60000,'size');
  const uv=p.array(n*4);

  const refs=[];
  for(const name of ['crv_hdr_geom_ptr','next_crv_hdr_ptr','ref_geom']){
   for(let j=0;j<2;j++){label(1,name+'['+j+']');refs.push(p.int())}
  }

  label(0,'topol_ref_data');p.ref();p.token('\xe3');
  if(p.maybe('\xf7'))p.link();
  if(p.maybe('\xf8'))p.links(p.int());
  for(let k=0;k<4 && p.peek()!==225;k++)p.link();
  p.token('\xe1');
  if(owners)p.ref();
  if(p.maybe('\xf5'))p.token('\x05\xf6');
  p.maybe('\xf2');if(i+1<edgeCount)p.token('\xe3');
  check(!seen.has(id),'duplicate-edge');
  seen.add(id);
  if(mixed && !faces.has(refs[0]) && !faces.has(refs[1]))continue;
  check(dirs[0]===-dirs[1],'edge-dirs');
  check(faces.has(refs[0])&&faces.has(refs[1]),'edge-refs');
  edges.set(id,{id,type,feature,dirs,refs,uv});
 }

 p.token('\xe0\x00');

 return edgeCount;
}

// Certain named 12.4 visible tables contain one material body and many
// unrelated reference quilts. These namespaces are kept separate. A quilt
// cannot supply a missing face, edge or placement. It is never evaluated.
// Require a counted surface frame, exactly one header per slot and one
// explicit owner per header before following the unique material body.
const carriers=new Map([[34,'plane'],[36,'cylinder'],[37,'cone'],[38,'torus'],[40,'splsrf'],
 [41,'fillet_srf'],[42,'ruled_srf'],[43,'srf_rev'],[44,'tab_cyl'],[45,'b_splsrf']]);
function activeSlots(s,start,end,owner,quilt){
 const p=new Source(s,start);
 check(s.indexOf(field(0,'srf_array'),start+1)<0,'multi-surface');
 p.label(0,'srf_array');const n=p.arrayHead();
 check(n<=1500,'size');
 const rows=[],first=p.at,prototypes=new Set(),table=new Map();
 let probes=0;
 // Only the clear active frame is examined. A candidate must include all
 // six header fields, ten scalars and a matching named or positional
 // carrier. Reject ambiguous or incomplete inventories, including slots
 // duplicated by a header-shaped payload elsewhere in the surface frame.
 for(let pos=first-1;(pos=s.indexOf('\xe3',pos))>=0 && pos<end;pos++){
  check(++probes<6000,'size');
  const named=pos===first-1;
  p.at=pos+1;
  const label=(type,key)=>{if(named)p.label(type,key)};
  let row;
  try{
   label(1,'geom_id');const id=p.int();if(!id)continue;
   label(1,'geom_type');const type=p.byte();if(!carriers.has(type))continue;
   label(1,'feat_id');const feature=p.int();
   label(1,'orient');const orient=p.dir();
   label(1,'boundary_type');const boundary=p.code();
   if(![0,1,6,8,-1].includes(boundary))continue;
   label(1,'next_geom_ptr');const next=p.int();
   let extent,outline;
   if(named){
    p.label(2,'envlp');p.token('\xf9\x02\x02');extent=p.array(4);
    p.label(2,'outline');p.token('\xf9\x02\x03');outline=p.array(6);
   }else{
    const params=p.array(10);extent=params.slice(0,4);outline=params.slice(4);
   }
   const prototype=p.maybe(field(0,'srf_prim_ptr('+carriers.get(type)+')'));
   if(!prototype)p.ref();
   p.token('\xe3');
   row={id,type,feature,orient,boundary,next,extent,outline,prototype,pos,at:p.at};
  }catch{continue}
  check(row.at<end && !table.has(row.id) && rows.length<n,'mixed-inventory');
  check(row.prototype!==prototypes.has(row.type),'mixed-prototype');
  prototypes.add(row.type);table.set(row.id,row);rows.push(row);
 }
 check(n===rows.length && rows[0].pos===first-1,'mixed-count');
 const material=new Map();
 for(let j=0;j<n;j++){
  const row=rows[j],limit=rows[j+1]?.pos??end;
  check(row.at<limit-2,'mixed-limit');
  row.end=limit;
  if(!j){
   // This variant is only for a named quilt prototype followed by a
   // separate body; never reinterpret an unowned or ambiguous first row.
   const marker=field(1,'list_id')+quilt+field(1,'list_type')+'\x39\xf2\xf7';
   const at=s.indexOf(marker,row.at);
   check(at>row.at && at<limit,'mixed-first');
   p.at=at+marker.length;p.int();check(p.at===limit,'mixed-first');
  }else if(s.charCodeAt(limit-1)===98){
   check(s.slice(limit-owner.length,limit)===owner,'mixed-owner');
   material.set(row.id,row);
  }else if(s.charCodeAt(limit-1)===57){
   // An explicit two-byte quilt identifier, with its own list type.
   const lead=s.charCodeAt(limit-3);
   check(lead>=128 && lead<192,'mixed-quilt');
  }else{
   check(s.slice(limit-2,limit)==='\xf6\xf6' && row.boundary===6 && !row.next,'mixed-unknown');
  }
 }
 for(const row of rows)if(!material.has(row.id))check(!material.has(row.next),'mixed-link');
 return {material,total:rows.length};
}
function activeAnalytic(s,row,owner,flipAt,profile){
 const {type,at,end,boundary,prototype}=row;
 check(boundary===0 && ([34,36,37,38].includes(type) || profile && type===43),'mixed-family');
 const p=new Source(s,at);
 if(prototype){p.label(2,'local_sys');p.token('\xf9\x04\x03')}
 const frame=p.array(12);check(rigid(frame),'mixed-frame');
 let radius,alpha,major,sweep;
 const number=key=>{if(prototype)p.label(2,key);return p.scalar()};
 if(type===36){
  radius=number('radius');check(radius>0,'radius');
 }else if(type===37){
  alpha=number('half_angle');check(Math.abs(alpha)<Math.PI/2,'angle');
 }else if(type===38){
  major=number('radius1');radius=number('radius2');
 }else if(type===43)sweep=profile(p,row);
 if(!p.maybe('\xf1'))p.maybe('\xf2');
 p.ref();p.token('\xe3');
 const contours=[];
 for(;;){
  check(p.at<end && contours.length<200,'mixed-contour');
  const first=p.int(),trv=p.dir(),bounds=p.array(4);
  contours.push({first,trv,bounds});
  p.maybe('\xf1');if(p.maybe('\xe1'))break;
  p.ref();p.token('\xe3');p.ref();
 }
 p.ref();p.token('\xe3');
 // The owner follows bounded feature metadata. Only known reference,
 // feature-id, flip and owner-array tokens are permitted in this interval.
 let hasEnd=false,fields=0;
 while(p.at<end-owner.length){
  check(++fields<=150,'mixed-topology');
  if(p.maybe('\xe1')){hasEnd=true;continue}
  if(p.maybe('\xf1'))check(p.peek()===247 || p.peek()===248,'mixed-link');
  if(p.maybe('\xf7')){p.int();continue}
  if(p.maybe('\xe3')){
   check(flipAt>0 && flipAt<=p.at && p.at<end-owner.length,'mixed-flip');
   hasEnd=true;continue;
  }
  const flips=p.maybe(field(1,'ft_ids_flip_orient'));
  if(flips)hasEnd=true;
  if(flips || p.maybe(field(1,'parent_feats')) || p.maybe(field(1,'GeomOwn_feat_id_arr'))){p.maybe('\xf1');check(p.peek()===248,'mixed-field')}
  if(p.maybe('\xf8'))p.links(p.int());else p.link();
 }
 check(hasEnd && p.at===end-owner.length,'mixed-trailer');
 p.token(owner);
 return {...row,frame,radius,alpha,major,sweep,contours,mixed:true};
}
function activeBody(raw,profile=null){
 const s=binary(raw);
 const active=field(0,'Sld_VisGeom')+'\xe3'+field(0,'active_geom')+'\xe2';
 check(s.startsWith(active+field(0,'srf_array')) && !s.includes(field(0,'inactive_geom')),'mixed-active');
 const single=key=>{
  const label=field(0,key),at=s.indexOf(label);
  check(at>=0&&s.indexOf(label,at+1)<0,'mixed-table');
  return at;
 };
 const a=single('srf_array'),b=single('crv_array'),q=single('qlt_array'),k=single('body_array');
 check(a<b && b<q && q<k,'mixed-order');
 const ref=new Source(s,q);
 ref.label(0,'qlt_array');ref.arrayHead();
 ref.label(1,'quilt_id');
 const key=ref.at;ref.int();check(ref.at===key+2,'mixed-quilt');
 const quilt=s.slice(key,ref.at);
 ref.label(1,'data_type');ref.token('\x39');
 const probe=s.indexOf(field(1,'list_type'),a);
 check(probe>a && probe<b && s.charCodeAt(probe+field(1,'list_type').length)===57,'mixed-prototype');
 const body=new Source(s,k);
 body.label(0,'body_array');body.maybe('\xf2');
 check(body.arrayHead()===1,'multiple-bodies');
 body.label(1,'body_id');
 const at=body.at;
 body.token('\xf5');body.byte();body.byte();
 const owner=s.slice(at,body.at)+'\x62';
 body.label(1,'type');body.token('\x62');
 const first=s.indexOf(field(1,'first_geom_ptr'),body.at);
 check(first>body.at && first-body.at<350,'mixed-head');
 body.at=first;body.label(1,'first_geom_ptr');
 let id=body.int();body.label(1,'first_hybrid_body_ptr');check(body.int()===0,'hybrid');
 check(id>0,'mixed-empty');
 const {material,total}=activeSlots(s,a,b,owner,quilt);
 const faces=new Map(),edges=new Map(),flipAt=s.indexOf(field(1,'ft_ids_flip_orient'),a);
 // Positional arrays on the optional revolution path replay the last
 // declared dimensions in storage order, independently of body traversal.
 const stored=profile?new Map():null;
 if(stored)for(const row of material.values())stored.set(row.id,activeAnalytic(s,row,owner,flipAt,profile));
 while(id){
  const row=material.get(id);
  check(row && !faces.has(id),'mixed-chain');
  faces.set(id,stored?stored.get(id):activeAnalytic(s,row,owner,flipAt));id=row.next;
 }
 check(faces.size===material.size && faces.size>=3,'mixed-remainder');
 const p=new Source(s,b);
 const complete=readCurves(p,faces,edges,true,true);
 check(p.at===q+2 && edges.size>0,'mixed-curves');
 return {faces,edges,mixed:{references:total-faces.size,otherEdges:complete-edges.size}};
}

const dis=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);

// Interpolating cubic with native knot spacing and stored end tangents.
// Solve for the first derivatives by continuity of the second derivative.
// These are interpolation points, not a B-spline control polygon.
function prepareSpline(s){
 const {params:k,points:p,tangents:t}=s,n=k.length;
 const width=k[n-1]-k[0];
 check(width>1e-12 && width<1e8,'spline-width');
 const h=k.slice(1).map((v,i)=>v-k[i]);
 check(h.every(v=>v>width*1e-11),'spline-knots');
 if(s.fullTangents){s.derivatives=t;return}
 const derivatives=new Float64Array(n*3),ratios=new Float64Array(n);
 for(let i=0;i<3;i++){
  derivatives[i]=t[i];derivatives[(n-1)*3+i]=t[3+i];
 }
 for(let i=1;i<n-1;i++){
  const a=h[i-1],b=h[i],diagonal=2*(a+b)-b*ratios[i-1];
  ratios[i]=a/diagonal;
  for(let j=i*3;j<i*3+3;j++){
   const rhs=3*((p[j]-p[j-3])*b/a+(p[j+3]-p[j])*a/b);
   derivatives[j]=(rhs-b*derivatives[j-3])/diagonal;
  }
 }
 for(let i=n-2;i>0;i--)for(let j=i*3;j<i*3+3;j++)derivatives[j]-=ratios[i]*derivatives[j+3];
 s.derivatives=derivatives;
}
function splineXYZ(s,u){
 if(!s.derivatives)prepareSpline(s);
 const {params:k,points:p,flip,derivatives:d}=s,last=k.length-1;
 const t=k[0]+(k[last]-k[0])*(flip<0?1-u:u);
 let i=0,hi=last;
 while(i+1<hi){
  const mid=(i+hi)>>1;
  if(t<k[mid])hi=mid;
  else i=mid;
 }
 const h=k[i+1]-k[i],z=(t-k[i])/h,y=1-z;
 const h00=y*y*(1+2*z),h01=z*z*(3-2*z),h10=h*z*y*y,h11=-h*y*z*z;
 const xyz=j=>p[j]*h00+p[j+3]*h01+d[j]*h10+d[j+3]*h11;
 return [xyz(i*3),xyz(i*3+1),xyz(i*3+2)];
}

function profileXYZ(s,t){
 if(s.type===12)return splineXYZ(s,t);
 const a=s.t0+(s.t1-s.t0)*(s.flip<0?1-t:t);
 return s.center.map((x,i)=>x+s.radius*(s.x[i]*Math.cos(a)+s.y[i]*Math.sin(a)));
}
// Surface frames store rows, unlike the assembly member's axis vectors.
// Evaluate both stored parameter charts at every sample. A third-party
// display edge never supplies missing curve coordinates or patch topology.
function lift(face,u,v){
 const {type,frame:m,radius:r}=face;
 let rad=r,d=v;
 if(type===37){
  rad=Math.tan(face.alpha)*v;d=v;
 }else if(type===38){
  rad=face.major+r*Math.cos(v);d=r*Math.sin(v);
 }
 let a=type===34?u:rad*Math.cos(u),b=type===34?v:rad*Math.sin(u);
 if(type===34)d=0;
 if(type===42){
  const p=profileXYZ(face.ruled[0],u),q=profileXYZ(face.ruled[1],u);
  a=p[0]+v*(q[0]-p[0]);b=p[1]+v*(q[1]-p[1]);d=p[2]+v*(q[2]-p[2]);
 }
 if(type===43){
  const q=splineXYZ(face.sweep,v);
  a=q[0]*Math.cos(u)-q[1]*Math.sin(u);
  b=q[0]*Math.sin(u)+q[1]*Math.cos(u);
  d=q[2];
 }
 if(type===44){
  const q=splineXYZ(face.sweep,u);
  a=q[0];b=q[1];d=v+q[2];
 }
 return [m[0]*a+m[1]*b+m[2]*d+m[9],m[3]*a+m[4]*b+m[5]*d+m[10],m[6]*a+m[7]*b+m[8]*d+m[11]];
}
function join(model,t=1e-5){
 const {faces,edges}=model;
 for(const face of faces.values()){face.sides=new Map();face.loops=[]}
 let worst=0,first;
 for(const e of edges.values()){
  const [f0,f1]=e.refs.map(k=>faces.get(k));
  const paths=[[],[]];
  for(let j=0;j<e.uv.length;j+=4){
   const a=lift(f0,e.uv[j],e.uv[j+1]),b=lift(f1,e.uv[j+2],e.uv[j+3]);
   let k=dis(a,b);if(k>worst){worst=k;first=[e.id,f0.type,f1.type,e.uv.length,j]}
   paths[0].push(a);paths[1].push(b);
  }
  for(let i=0;i<2;i++){
   const face=faces.get(e.refs[i]);
   check(!face.sides.has(e.id),'same-side');
   const path=paths[i],params=Array.from({length:e.uv.length/4},(_,j)=>[e.uv[j*4+i*2],e.uv[j*4+i*2+1]]);
   if(e.dirs[i]===-1){path.reverse();params.reverse()}
   face.sides.set(e.id,{id:e.id,side:i,path,params,next:e.refs[2+i],edge:e});
  }
 }
 if(!(worst<t))return {error:'lift-'+first.slice(1,3).join(':'),worst,first};
 for(const face of faces.values()){
  const used=new Set();
  for(const {first} of face.contours){
   const loop=[];
   let id=first;
   do{
    const side=face.sides.get(id);check(!used.has(id)&&!!side,'loop');
    const next=face.sides.get(side.next);check(!!next,'next');
    const gap=dis(side.path.at(-1),next.path[0]);
    check(gap<t,'gap');worst=Math.max(worst,gap);
    loop.push(side);used.add(id);id=side.next;
   }while(id!==first);
   face.loops.push(loop);
  }
  check(used.size===face.sides.size,'unused');
 }
 return {worst,first};
}

const sqDist=(a,b)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const axis=(f,i)=>[f.frame[i],f.frame[i+3],f.frame[i+6]];
function normal(f,a,b,c,t=0,w=0){
 if(f.type===43 || f.type===42){
  const {du,dv}=partials(f,t,w);return cross(du,dv);
 }
 const z=axis(f,2);
 if(f.type===34)return z;
 if(f.type===44){
  const derivative=sub(lift(f,t+1e-6,0),lift(f,t-1e-6,0));
  return cross(derivative,z)
 }
 const m=f.frame,v=[(a[0]+b[0]+c[0])/3-m[9],(a[1]+b[1]+c[1])/3-m[10],(a[2]+b[2]+c[2])/3-m[11]];
 const h=dot(z,v),u=[v[0]-z[0]*h,v[1]-z[1]*h,v[2]-z[2]*h];
 const r=Math.hypot(...u);
 if(f.type===38)return f.major===0?v:u.map((x,i)=>v[i]-f.major*x/r);
 if(f.type===37)return u.map((x,i)=>x-z[i]*r*Math.tan(f.alpha));
 return u;
}

// Analytic distance and nearest chart for an intersection of two elementary
// surfaces. The angle is always unwrapped next to the source parameter.
// A singular pole or an unsupported sheet cannot provide a chart here.

// Local projection onto a known parametric surface. The paired pcurves
// provide the initial chart, and all iterations stay within its local
// neighbourhood. Singular derivatives cannot define a valid projection.
function partials(face,u,v){
 const h=.000002;
 const du=sub(lift(face,u+h,v),lift(face,u-h,v)).map(x=>x/(2*h));
 const dv=sub(lift(face,u,v+h),lift(face,u,v-h)).map(x=>x/(2*h));
 return {du,dv};
}
function projectParametric(face,point,u,v){
 const u0=u,v0=v;
 for(let k=0;k<12;k++){
  const p=lift(face,u,v),delta=sub(point,p),{du,dv}=partials(face,u,v);
  const a=dot(du,du),b=dot(du,dv),c=dot(dv,dv);
  const x=dot(du,delta),y=dot(dv,delta),det=a*c-b*b;
  check(det>a*c*1e-12,'singular');
  const su=(x*c-y*b)/det,sv=(y*a-x*b)/det;
  if(Math.abs(su)*Math.sqrt(a)+Math.abs(sv)*Math.sqrt(c)<2e-9){
   const n=cross(du,dv).map(z=>z/Math.sqrt(det));
   return {d:dot(n,delta),n,uv:[u,v]};
  }
  u+=su;v+=sv;
  check(Math.abs(u-u0)<.5 && Math.abs(v-v0)<.5,'branch');
 }
 throw Error('projection');
}

function projection(f,point,u,v){
 if(f.type>=42)return projectParametric(f,point,u,v);
 const X=axis(f,0),Y=axis(f,1),Z=axis(f,2),q=sub(point,f.frame.slice(9));
 const x=dot(q,X),y=dot(q,Y),z=dot(q,Z);
 if(f.type===34)return {d:z,n:Z,uv:[x,y]};
 const rho=Math.hypot(x,y);
 check(rho>1e-12,'singular');
 const radial=X.map((a,i)=>(a*x+Y[i]*y)/rho);
 const turn=(angle,target)=>angle+2*Math.PI*Math.round((target-angle)/(2*Math.PI));
 const angle=turn(Math.atan2(y,x),u);
 if(f.type===36)return {d:rho-f.radius,n:radial,uv:[angle,z]};
 if(f.type===37){
  const c=Math.cos(f.alpha),s=Math.sin(f.alpha);
  return {d:rho*c-z*s,n:radial.map((a,i)=>c*a-s*Z[i]),uv:[angle,z]};
 }
 check(f.type===38 && f.major>=0,'intersection-type');
 const r=rho-f.major,t=Math.hypot(r,z);
 check(t>1e-12,'singular');
 return {d:t-f.radius,n:radial.map((a,i)=>(a*r+Z[i]*z)/t),uv:[angle,turn(Math.atan2(z,r),v)]};
}

// Refine only between a pair of already matched native intersection samples.
// Use the chord-normal plane to select the local branch of the intersection.
// Both source charts must independently lift to the same point again.
function intersection(f,g,start,end,t,epsilon){
 const seed=start.map((x,i)=>x+t*(end[i]-x));
 const cut=Math.min(epsilon*.025,2e-8);
 const a=lift(f,start[0],start[1]),b=lift(f,end[0],end[1]);
 const len=Math.sqrt(sqDist(a,b));
 check(len>1e-12,'zero-chord');
 const tangent=sub(b,a).map(x=>x/len),linear=a.map((x,i)=>x+t*(b[i]-x));
 function verify(point){
  check(sqDist(point,linear)<(.4*len+epsilon)**2,'branch');
  const uv=[...projection(f,point,seed[0],seed[1]).uv,...projection(g,point,seed[2],seed[3]).uv];
  for(let j=0;j<4;j++){
   const family=j<2?f.type:g.type;
   if(family!==34 && (j%2===0 || family===38))
    check(Math.abs(uv[j]-seed[j])<.4,'branch');
  }
  check(sqDist(point,lift(f,uv[0],uv[1]))<cut*cut && sqDist(point,lift(g,uv[2],uv[3]))<cut*cut,'chart');
  return {uv,point};
 }
 // A tangent intersection may already have an exact common generator or
 // circular arc in one chart. In that case no Newton solve is needed.
 for(const [first,second,k] of [[f,g,0],[g,f,2]]){
  if(first.type===34)continue;

  const p=lift(first,seed[k],seed[k+1]);
  if(Math.abs(projection(second,p,seed[2-k],seed[3-k]).d)<cut*.30)return verify(p);
 }
 let point=linear;
 for(let i=0;i<10;i++){
  const A=projection(f,point,seed[0],seed[1]),B=projection(g,point,seed[2],seed[3]);
  const p=cross(B.n,tangent),q=cross(tangent,A.n),den=dot(A.n,p);
  check(Math.abs(den)>1e-6,'tangent');
  if(Math.max(Math.abs(A.d),Math.abs(B.d))<cut*.02)return verify(point);
  point=point.map((x,k)=>x-(A.d*p[k]+B.d*q[k])/den);
  check(sqDist(point,linear)<(.4*len+epsilon)**2,'branch');
 }
 throw Error('convergence');
}

// Split sweeps at the stored interpolation stations before testing the
// chordal error, so a short knot span cannot disappear in uniform sampling.
function sweepFractions(face,u,du,step,resolution=0){
 const {params,flip}=face.sweep,p0=params[0],span=params.at(-1)-p0;
 check(Math.min(u,u+du)>=-.0001 && Math.max(u,u+du)<=1.0001,'spline-domain');
 if(Math.abs(du)<1e-10)return [];
 const cuts=[0,1];
 for(let i=1;i<params.length-1;i++){
  const q=(params[i]-p0)/span;
  const t=((flip<0?1-q:q)-u)/du;
  if(t>1e-6 && t<1-1e-6)cuts.push(t);
  else if(resolution && t>0 && t<1) return sweepFractions(face,u,du,step,0);
 }
 cuts.sort((a,b)=>a-b);
 const out=[],position=t=>lift(face,u+t*du,0);
 function interval(a,b,p,q,depth){
  const chord=sqDist(p,q),m=(a+b)/2,mid=position(m);
  let worst=0;
  for(const fraction of [.25,.5,.75]){
   const linear=p.map((v,i)=>v+fraction*(q[i]-v));
   const exact=fraction===.5?mid:position(a+(b-a)*fraction);
   worst=Math.max(worst,sqDist(linear,exact));
  }
  // Limit sag by the angular fitting criterion and by an absolute cap.
  const allowed=Math.min((step*.05)**2,Math.max((step*.0001)**2,chord*(step/8)**2));
  if(resolution){
   // The error from a straight chord on one cubic span is itself a
   // cubic with zero endpoints. Rebuild its middle Bezier controls
   // from the values at t=1/3 and t=2/3 and bound the full interval by
   // their convex hull. Never skip over a saved interpolation station.
   const residual=t=>position(a+(b-a)*t).map((x,i)=>x-(p[i]+t*(q[i]-p[i])));
   const x=residual(1/3),y=residual(2/3);
   const c1=x.map((v,i)=>3*v-1.5*y[i]),c2=y.map((v,i)=>3*v-1.5*x[i]);
   if(Math.max(dot(c1,c1),dot(c2,c2))<=resolution**2)return;
  }else if(worst<=allowed && Math.abs(du)*(b-a)<=step*.75)return;
  check(depth<14 && out.length<500,'spline-size');
  interval(a,m,p,mid,depth+1);out.push(m);
  interval(m,b,mid,q,depth+1);
 }
 for(let j=0;j<cuts.length-1;j++){
  if(j)out.push(cuts[j]);
  interval(cuts[j],cuts[j+1],position(cuts[j]),position(cuts[j+1]),0);
 }
 return out;
}

function chartDistance(f,du,dv){
 const x=Math.abs(du);
 if(f.type===34)return 0;
 if(f.type===38 || f.type===43)return Math.max(x,Math.abs(dv));
 if(f.type===42)return x*Math.max(...f.ruled.map(q=>q.type===22?q.t1-q.t0:2));
 return x*(f.type===44?2:1);
}
function compactStep(face,base,scale){
 if(!scale)return base;
 const radius=face.type===36?face.radius:face.type===38&&face.major===0?2*face.radius:0;
 if(!(radius>0))return base;
 return Math.min(.44,Math.max(base,Math.sqrt(.0016/(scale*radius))));
}
function torusStep(face,step){
 if((face.mixed||face.adaptive) && face.type===38 && face.major>face.radius*8 && face.radius>0)
  return Math.min(step,Math.sqrt(.55*face.radius*step/(face.major+face.radius)));
 return step;
}
function vertices(model,epsilon,step,microScale=0,compactScale=0){
 const {faces,edges}=model,leader=new Int32Array(edges.size*2);
 let id=0;
 for(const e of edges.values()){
  e.head=id;e.tail=id+1;
  leader[id]=id;leader[id+1]=id+1;id+=2;
 }
 function root(i){
  while(i!==leader[i]){leader[i]=leader[leader[i]];i=leader[i]}
  return i;
 }
 for(const f of faces.values())for(const side of f.sides.values()){
  const next=f.sides.get(side.next);
  const a=side.edge.dirs[side.side]>0?side.edge.tail:side.edge.head;
  const b=next.edge.dirs[next.side]>0?next.edge.head:next.edge.tail;
  const x=root(a),y=root(b);leader[x]=y;
 }
 const nodes=[],shared=new Map();
 function addNode(point,key=-1){
  if(key>=0 && shared.has(key)){
   const index=shared.get(key);
   check(sqDist(nodes[index],point)<epsilon**2,'weld');
   return index;
  }
  if(key>=0)shared.set(key,nodes.length);
  check(nodes.length<180000 && point.every(v=>Number.isFinite(v)&&Math.abs(v)<1e7),'size');
  nodes.push(point);return nodes.length-1;
 }
 for(const e of edges.values()){
  const f=faces.get(e.refs[0]),g=faces.get(e.refs[1]);
  const sides=[f.sides.get(e.id),g.sides.get(e.id)];
  const source=f.type===34 && g.type===34?null:f.type>=g.type?f:g;
  const channel=source===g?2:0;
  const uv=e.uv,newPoints=[];
  for(const side of sides)side.ring=[];
  function add(index,sample,point){
   const key=index===0?root(e.head):index===uv.length-4?root(e.tail):-1;
   const k=addNode(point,key);
   newPoints.push(k);
   for(let i=0;i<2;i++)sides[i].ring.push({k,u:sample[i*2],v:sample[i*2+1]});
  }
  for(let j=0;j<uv.length;j+=4){
   const a=lift(f,uv[j],uv[j+1]),b=lift(g,uv[j+2],uv[j+3]);
   const pt=a.map((v,k)=>(v+b[k])/2);
   add(j,uv.slice(j,j+4),pt);
   if(source && j+4<uv.length){
    const u=uv[j+channel],v=uv[j+channel+1];
    const du=uv[j+channel+4]-u,dv=uv[j+channel+5]-v;
    check(Math.abs(du)<Math.PI*2+.001,'angle');
    const other=source===f?g:f;
    const du2=uv[j+6-channel]-uv[j+2-channel],dv2=uv[j+7-channel]-uv[j+3-channel];
    if((Math.abs(du)>1e-7 && Math.abs(dv)>1e-7) ||
       (other.type!==34 && Math.abs(du2)>1e-7 && Math.abs(dv2)>1e-7)){
     if(f.type===38 && g.type===38 && f.major===0 && g.major===0 &&
        Math.abs(f.radius-g.radius)<1e-10 && sqDist(f.frame.slice(9),g.frame.slice(9))<1e-20 &&
        e.type===6 && uv.length>=16){
      // Shared split of the same sphere: only the saved samples specify
      // this trimming path. Do not invent an intersection between them.
      check(sqDist(a,lift(f,uv[j+4],uv[j+5]))<(.18*f.radius)**2,'sphere-samples');
      continue;
     }
     const span=Math.max(chartDistance(source,du,dv),chartDistance(other,du2,dv2));
     const count=Math.ceil(span/(step*.85));
     check(count<=72,'trim-size');
     const first=uv.slice(j,j+4),last=uv.slice(j+4,j+8);
     for(let k=1;k<count;k++){
      const part=intersection(f,g,first,last,k/count,epsilon);
      add(-1,part.uv,part.point);
     }
     continue;
    }
    // Keep the chord sag of a micro-gap cylinder/plane intersection
    // below 0.2 micrometres whenever that can be done within budget.
    let target=Math.abs(du)>1e-9?torusStep(source,step):step;
    if(source.mixed && source.type===36 && other.type===34 && Math.abs(dv)<1e-9)
     target=Math.min(target,step<.1?.016:.026);
    if(source.mixed && source.type===38 && source.major===0)target=Math.min(target,step<.1?.03:.056);
    if(microScale && source.type===36 && other.type===34 && Math.abs(dv)<1e-8)
     target=Math.max(Math.abs(du)/256,Math.min(target,Math.sqrt(.0016/(source.radius*microScale))));
    const n=Math.ceil(chartDistance(source,du,dv)/target);
    check(n<=256,'size');
    const adaptive=compactScale && other.type===34 && Math.min(u,u+du)>=-.0001 && Math.max(u,u+du)<=1.0001;
    const fractions=source.type===44 && (adaptive || source.sweep.params.length>2)?
     sweepFractions(source,u,du,step,adaptive?.00022/compactScale:0):null;
    for(let i=1;i<(fractions?fractions.length+1:n);i++){
     const t=fractions?fractions[i-1]:i/n,params=uv.slice(j,j+4).map((a,k)=>a+(uv[j+4+k]-a)*t);
     const p=lift(source,u+du*t,v+dv*t);
     const other=source===f?g:f;
     if(other.type!==34){
       const i=2-channel;
       check(sqDist(p,lift(other,params[i],params[i+1]))<epsilon**2*4,'secondary');
     }
     add(-1,params,p);
    }
   }
  }
  e.poly=newPoints;
  for(const side of sides)if(e.dirs[side.side]<0)side.ring.reverse();
 }
 for(const f of faces.values()){
  f.rings=f.loops.map(loop=>{
   const ring=[];
   for(const side of loop)for(let i=0;i<side.ring.length-1;i++)ring.push(side.ring[i]);
   check(ring.length>=3,'ring');
   return ring;
  });
 }
 return nodes;
}
// A legal triangulation may contain a diagonal along a straight run of
// adjacent native edges. When this would collapse a triangle at float
// precision, switch that diagonal within the same planar quadrilateral.
// Preserve all boundary vertices, incidence, area and orientation.
function qualityPlanar(triangles,flat,nodes){
 const uvArea=(i,j,k)=>{
  const a=flat[i],b=flat[j],c=flat[k];
  return Math.abs((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x));
 };
 const p=flat.map(v=>nodes[v.vertex].map(x=>Math.fround(x)));
 const length=(i,j)=>sqDist(p[i],p[j]);
 const usable=(i,j,k)=>{
  const n=cross(sub(p[j],p[i]),sub(p[k],p[i]));
  return dot(n,n)>0;
 };
 let keys=0;
 for(let i=0;i<triangles.length;i++){
  const row=triangles[i];
  if(usable(...row))continue;
  if((keys+=triangles.length)>1200000)check(false,'large-planar');
  let best=0,longest=0;
  for(let k=0;k<3;k++){
   const d=length(row[k],row[(k+1)%3]);
   if(d>longest){longest=d;best=k}
  }
  const x=row[best],z=row[(best+1)%3],y=row[(best+2)%3];
  check(longest>0 && uvArea(x,y,z)<longest*1e-6,'thin-face');
  const neighbor=triangles.findIndex((v,t)=>t!==i && v.includes(x) && v.includes(z));
  if(neighbor<0)check(false,'flat-boundary');
  const w=triangles[neighbor].find(j=>j!==x && j!==z);
  check(w!=null,'thin-face');
  const before=uvArea(x,y,z)+uvArea(z,w,x),after=uvArea(x,y,w)+uvArea(y,z,w);
  if(!usable(x,y,w) || !usable(y,z,w) || Math.abs(before-after)>Math.max(1e-13,before*1e-8))check(false,'thin-face');
  triangles[i]=[x,y,w];triangles[neighbor]=[y,z,w];
 }
}

// A single surface record can have disjoint islands. Require a complete
// non-intersecting set of closed contours with matching signed orientation.
// Nesting is decided from the saved loops alone. Each positive loop receives
// only its immediate negative children, so islands inside holes stay solid.
function planarRegions(lists){
 const total=lists.reduce((sum,r)=>sum+r.vertices.length,0);
 check(total<=1700 && lists.length<=180,'island-limit');
 const edges=[],sign=Math.sign(ShapeUtils.area(lists[0].vertices))*lists[0].trv;
 const turn=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
 let extent=1;
 for(const r of lists){
  check(r.area>1e-14 && Math.sign(ShapeUtils.area(r.vertices))*r.trv===sign,'island-orientation');
  for(const p of r.vertices)extent=Math.max(extent,Math.abs(p.x),Math.abs(p.y));
 }
 const tol=Math.max(1e-9,extent*1e-12);
 for(const r of lists){
  const vs=r.vertices,n=vs.length;
  for(let i=0;i<n;i++){
   const a=vs[i],b=vs[(i+1)%n],c=vs[(i+2)%n];
   const length=Math.hypot(b.x-a.x,b.y-a.y);
   check(length>tol && (Math.abs(turn(a,b,c))>length*tol ||
      (b.x-a.x)*(c.x-b.x)+(b.y-a.y)*(c.y-b.y)>0),'island-backtrack');
   edges.push({a,b,minX:Math.min(a.x,b.x)-tol,maxX:Math.max(a.x,b.x)+tol,
                minY:Math.min(a.y,b.y)-tol,maxY:Math.max(a.y,b.y)+tol,eps:length*tol});
  }
 }
 const apart=(e,f)=>{
  const a=turn(e.a,e.b,f.a),b=turn(e.a,e.b,f.b);
  return (a>e.eps&&b>e.eps)||(a< -e.eps&&b< -e.eps);
 };
 for(let i=0;i<edges.length;i++){
  const e=edges[i];
  for(let j=0;j<i;j++){
   const f=edges[j];
   if(e.a===f.b || e.b===f.a || e.maxX<f.minX || e.minX>f.maxX || e.maxY<f.minY || e.minY>f.maxY)continue;
   check(apart(e,f)||apart(f,e),'island-intersection');
  }
 }
 function contains(r,p){
  let inside=false;
  for(let i=0,j=r.vertices.length-1;i<r.vertices.length;j=i++){
   const a=r.vertices[j],b=r.vertices[i];
   if((a.y>p.y)!==(b.y>p.y) && p.x<a.x+(b.x-a.x)*(p.y-a.y)/(b.y-a.y))inside=!inside;
  }
  return inside;
 }
 const out=[];
 for(const r of lists){
  let parent=null;
  for(const other of lists){
   if(other===r || !contains(other,r.vertices[0]))continue;
   check(other.area>r.area,'island-size');
   if(!parent || parent.area>other.area)parent=other;
  }
  check(parent?parent.trv===-r.trv:r.trv===1,'island-nesting');
  r.parent=parent;if(r.trv===1)out.push(r);
 }
 return out.map(root=>[root,...lists.filter(r=>r.parent===root)]);
}

function planar(face,nodes,emit,epsilon){
 const x=axis(face,0),y=axis(face,1),z=axis(face,2),o=face.frame.slice(9);
 check(face.rings.reduce((s,r)=>s+r.length,0)<12000,'size');
 const lists=face.rings.map((ring,index)=>{
  const vertices=ring.map(({k})=>{
   const q=sub(nodes[k],o);
   check(Math.abs(dot(q,z))<epsilon*2,'plane-distance');
   const value=new Vector2(dot(q,x),dot(q,y));value.vertex=k;return value;
  });
  return {vertices,trv:face.contours[index].trv,area:Math.abs(ShapeUtils.area(vertices))};
 });
 if(lists.filter(r=>r.trv===1).length>1){
  const regions=planarRegions(lists);
  for(const patch of regions)planarPatch(face,nodes,emit,patch);
  face.islands=regions.length;
 }else planarPatch(face,nodes,emit,lists);
}

// Check the returned index diagram independently in the original frame.
// Each boundary segment must occur exactly once. Every other segment has
// two opposite incidences. A crossing, dropped bridge or repeated triangle
// cannot be patched by creating geometry.
function checkPlanarPartition(lists,flat,triangles){
 const n=flat.length,edges=new Map();
 const key=(a,b)=>Math.min(a,b)*n+Math.max(a,b);
 function side(a,b){
  const k=key(a,b),value=a>b?1:-1;
  if(!edges.has(k))edges.set(k,value);
  else{check(edges.get(k)===-value,'hole-intersection');edges.set(k,0)}
 }
 for(let [a,b,c] of triangles){
  const p=flat[a],q=flat[b],r=flat[c];
  const sign=(q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x);
  check(Number.isFinite(sign)&&sign!==0,'hole-degenerate');
  if(sign<0)[b,c]=[c,b];
  side(a,b);side(b,c);side(c,a);
 }
 let first=0;
 for(const {vertices} of lists){
  const count=vertices.length;
  for(let j=0;j<count;j++){
   const k=key(first+j,first+(j+1)%count);
   check(Math.abs(edges.get(k))===1,'hole-boundary');
   edges.delete(k);
  }
  first+=count;
 }
 for(const count of edges.values())check(count===0,'hole-bridge');
}

function planarPatch(face,nodes,emit,lists){
 lists.sort((a,b)=>b.area-a.area);
 const outer=lists[0],holes=lists.slice(1);
 const total=outer.area-holes.reduce((sum,x)=>sum+x.area,0);
 check(total>0,'area');
 const expected=lists.reduce((n,r)=>n+r.vertices.length,0)+holes.length*2-2;
 let triangles=ShapeUtils.triangulateShape(outer.vertices,holes.map(v=>v.vertices));
 let repeat=null;
 if(holes.length && triangles.length<expected && expected<=3900 && holes.length<=450){
  // Several aligned holes can place a horizontal bridge directly through
  // a second boundary. Rotate the 2-D scan basis only. Every returned
  // index still designates its original native vertex.
  for(const angle of [.413,-.7821,1.137]){
   const a=Math.cos(angle),b=Math.sin(angle);
   const rings=lists.map(r=>r.vertices.map(p=>new Vector2(a*p.x-b*p.y,b*p.x+a*p.y)));
   const candidate=ShapeUtils.triangulateShape(rings[0],rings.slice(1));
   if(candidate.length!==expected)continue;
   triangles=candidate;repeat=rings;face.aligned=true;break;
  }
 }
 const flat=lists.flatMap(v=>v.vertices);
 // A run of several collinear boundary vertices may leave adjacent
 // zero-width ears after Float32 conversion. A single local flip cannot
 // fix that run. Retry by improving convex interior diagonals on the same
 // planar chart. No vertices may be removed, merged or moved.
 try{qualityPlanar(triangles,flat,nodes)}
 catch(e){
  if(e.message!=='thin-face'||triangles.length>3000)throw e;
  const retry=repeat?ShapeUtils.triangulateShape(repeat[0],repeat.slice(1)):ShapeUtils.triangulateShape(outer.vertices,holes.map(v=>v.vertices));
  improveChart(retry,flat,1);
  qualityPlanar(retry,flat,nodes);
  triangles=retry;face.rebalanced=true;
 }
 if(repeat)checkPlanarPartition(lists,flat,triangles);
 let covered=0;
 for(const indices of triangles){
  const [a,b,c]=indices.map(i=>flat[i]);
  covered+=Math.abs((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x))*.5;
  emit(face,a.vertex,b.vertex,c.vertex,(a.x+b.x+c.x)/3,(a.y+b.y+c.y)/3);
 }
 check(Math.abs(covered-total)<Math.max(1e-11,total*1e-5),'area-mismatch');
}

// Ear clipping may leave diagonals along a run of almost-collinear trim
// samples. Flip only convex interior quadrilaterals, with a strictly better
// minimum angle. Boundary segments and the covered chart remain unchanged.
function improveChart(triangles,flat,weight){
 const n=flat.length;
 const key=(i,j)=>Math.min(i,j)*n+Math.max(i,j);
 const edges=new Map(),stack=[];
 const det=(a,b,c)=>(flat[b].x-flat[a].x)*(flat[c].y-flat[a].y)-(flat[c].x-flat[a].x)*(flat[b].y-flat[a].y);
 function link(index,row,add=true){
  for(let i=0;i<3;i++){
   const k=key(row[i],row[(i+1)%3]);
   let refs=edges.get(k);
   if(!refs){refs=[];edges.set(k,refs)}
   if(!add){const j=refs.indexOf(index);check(j>=0,'trim-incidence');refs.splice(j,1);continue}
   refs.push(index);check(refs.length<=2,'trim-incidence');
   if(refs.length===2)stack.push(k);
  }
 }
 for(let i=0;i<triangles.length;i++)link(i,triangles[i]);
 let operations=0;
 while(stack.length){
  if(++operations>n*90)break;
  const k=stack.pop(),ref=edges.get(k);
  if(ref.length!==2)continue;
  const [i,j]=ref,a=Math.floor(k/n),c=k%n;
  const b=triangles[i].find(p=>p!==a&&p!==c),d=triangles[j].find(p=>p!==a&&p!==c);
  check(b!=null && d!=null && b!==d,'trim-incidence');
  const A=det(a,b,c),B=det(c,d,a),C=det(a,b,d),D=det(b,c,d);
  if(A*B<0 || C*D<=0)continue;
  const x=(u,v)=>(flat[u].x-flat[v].x)*weight,y=(u,v)=>flat[u].y-flat[v].y;
  const cosB=x(a,b)*x(c,b)+y(a,b)*y(c,b),cosD=x(c,d)*x(a,d)+y(c,d)*y(a,d);
  const p=cosB*Math.abs(B),q=cosD*Math.abs(A);
  if(p+q>=-1e-9*(Math.abs(p)+Math.abs(q)))continue;
  const before=Math.abs(A)+Math.abs(B),after=Math.abs(C)+Math.abs(D);
  if(Math.abs(before-after)>before*1e-8)continue;
  if(edges.get(key(b,d))?.length)continue;
  link(i,triangles[i],false);link(j,triangles[j],false);
  triangles[i]=[a,b,d];triangles[j]=[b,c,d];
  link(i,triangles[i]);link(j,triangles[j]);
 }
}

// A spherical trimming loop can pass through a pole where multiple UV
// pairs represent the same endpoint. Re-chart it stereographically, using
// actual radial directions. Reject a chart reaching its antipodal point.
function sphericalChart(face,nodes){
 const center=face.frame.slice(9),r=face.radius;
 const unit=v=>{
  const n=Math.hypot(...v);check(n>1e-11,'sphere-normal');
  return v.map(x=>x/n);
 };
 const ray=k=>unit(sub(nodes[k],center));
 let mean=[0,0,0],area=[0,0,0];
 for(const ring of face.rings)for(let i=0;i<ring.length;i++){
  const a=ray(ring[i].k),b=ray(ring[(i+1)%ring.length].k);
  const ab=cross(a,b);
  for(let j=0;j<3;j++){mean[j]+=a[j];area[j]+=ab[j]}
 }
 const Z=unit(Math.hypot(...area)>1e-9?area.map(v=>v*(dot(area,mean)<0?-1:1)):mean);
 const X=unit(cross(Z,Math.abs(Z[0])>.85?[0,1,0]:[1,0,0])),Y=cross(Z,X);
 function project(k){
  const p=ray(k),d=1+dot(p,Z);
  check(d>.30,'sphere-antipode');
  return new Vector2(dot(p,X)/d,dot(p,Y)/d);
 }
 function point(a,b){
  const d=a*a+b*b;
  return center.map((q,i)=>q+r*(2*(a*X[i]+b*Y[i])+(1-d)*Z[i])/(1+d));
 }
 const gap=(a,b)=>Math.sqrt(sqDist(nodes[a.vertex],nodes[b.vertex]))/r;
 return {project,point,gap};
}

// Native trimmed UV patches may have oblique cuts or multiple contours.
// The tessellator never places an interior vertex on a boundary edge.
// Its shared bisectors lie on the original surface, not on a flat cap.

// For a strictly monotone radial profile, the radial plane is a one-to-one
// chart. Certify monotonicity from all three differences of the equivalent
// cubic Bézier control polygon, then invert radius by bounded bisection.
function radialChart(face,nodes){
 const {params:k,points:p,tangents:t,flip}=face.sweep;
 if(k.length!==2 || [p[1],p[4],t[1],t[4]].some(v=>Math.abs(v)>1e-12))return null;
 const h=(k[1]-k[0])/3;
 const r=[p[0],p[0]+t[0]*h,p[3]-t[3]*h,p[3]],z=[p[2],p[2]+t[2]*h,p[5]-t[5]*h,p[5]];
 const low=Math.min(r[0],r[3]),high=Math.max(r[0],r[3]),direction=Math.sign(r[3]-r[0]);
 if(!(low>1e-6 && high>low && high<3*low))return null;
 for(let i=1;i<4;i++){
  const dr=(r[i]-r[i-1])*direction;
  if(!(dr>1e-12 && Math.abs(z[i]-z[i-1])<.5*dr))return null;
 }
 const X=axis(face,0),Y=axis(face,1),o=face.frame.slice(9);
 function project(i){
  const q=sub(nodes[i],o);return new Vector2(dot(X,q),dot(Y,q));
 }
 function uv(x,y){
  const value=Math.hypot(x,y);
  check(value>=low-.0001 && value<=high+.0001,'radial-range');
  let a=0,b=1;
  for(let i=0;i<36;i++){
   const m=(a+b)/2;
   if((splineXYZ(face.sweep,m)[0]-value)*direction*flip<0)a=m;
   else b=m;
  }
  return [Math.atan2(y,x),(a+b)/2];
 }
 const point=(x,y)=>lift(face,...uv(x,y));
 const gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)/low;
 return {point,project,gap,uv};
}

function trimmedSurface(face,nodes,emit,epsilon,step){
 face.trimmed=true;

 const sphere=face.type===38 && face.major===0?sphericalChart(face,nodes):null;
 const radial=face.type===43?radialChart(face,nodes):null,chart=sphere||radial;
 check([36,37,38,42,43,44].includes(face.type),'trim-type');
 check(face.rings.reduce((n,r)=>n+r.length,0)<4000,'trim-size');
 const charts=face.rings.map((ring,j)=>{
  const vertices=ring.map(({k,u,v})=>{
   const clean=x=>Math.round(x*1e11)/1e11;
   const pt=chart?chart.project(k):new Vector2(clean(u),clean(v));pt.vertex=k;return pt;
  });
  // Each native seam has two ends. A chart discontinuity at a pole needs
  // a separate representation, and is not an edge in this UV domain.
  const loop=face.loops[j];
  if(!sphere)for(let i=0;i<loop.length;i++){
   const last=loop[i].ring.at(-1),next=loop[(i+1)%loop.length].ring[0];
   check(Math.abs(last.u-next.u)<1e-4 && Math.abs(last.v-next.v)<Math.max(epsilon,1e-7),'trim-seam');
  }
  return {vertices,area:Math.abs(ShapeUtils.area(vertices))};
 });
 charts.sort((a,b)=>b.area-a.area);
 const outer=charts[0],holes=charts.slice(1),total=outer.area-holes.reduce((s,h)=>s+h.area,0);
 check(total>0,'trim-domain');
 const paired=new Map(),boundary=new Set();
 const pair=(a,b)=>Math.min(a.vertex,b.vertex)*180000+Math.max(a.vertex,b.vertex);
 for(const {vertices} of charts)for(let j=0;j<vertices.length;j++){
  const a=vertices[j],b=vertices[(j+1)%vertices.length];
  boundary.add(pair(a,b));
  if(sphere)step=Math.max(step,sphere.gap(a,b)*.65);
 }
 let triangles=ShapeUtils.triangulateShape(outer.vertices,holes.map(h=>h.vertices));
 const flat=charts.flatMap(h=>h.vertices);
 let covered=0;
 const weight=(face.type===38 || face.type>=42)?1:face.type===36?face.radius:Math.abs(Math.tan(face.alpha))*Math.abs(flat[0].y);
 improveChart(triangles,flat,weight || 1);
 const gap=(a,b)=>{
  const length=chart?chart.gap(a,b):chartDistance(face,a.x-b.x,a.y-b.y);
  if(chart && length<=.18 && boundary.has(pair(a,b)))return 0;
  return length;
 };
 function triangle(a,b,c,depth=0){
  check(depth<24 && nodes.length<180000,'trim-size');
  const ab=gap(a,b),bc=gap(b,c),ca=gap(c,a),longest=Math.max(ab,bc,ca);
  if(longest<step*1.06){
   const x=(a.x+b.x+c.x)/3,y=(a.y+b.y+c.y)/3;
   emit(face,a.vertex,b.vertex,c.vertex,...(radial?radial.uv(x,y):[x,y]));
   return;
  }
  if(longest===bc)[a,b,c]=[b,c,a];
  else if(longest===ca)[a,b,c]=[c,a,b];
  const key=pair(a,b);
  check(!boundary.has(key),'trim-coarse');
  let mid=paired.get(key);
  if(!mid){
   mid=new Vector2((a.x+b.x)/2,(a.y+b.y)/2);
   const point=chart?chart.point(mid.x,mid.y):lift(face,mid.x,mid.y);
   check(point.every(v=>Number.isFinite(v)&&Math.abs(v)<1e7),'size');
   mid.vertex=nodes.length;nodes.push(point);paired.set(key,mid);
  }
  triangle(a,mid,c,depth+1);
  triangle(mid,b,c,depth+1);
 }
 for(const indices of triangles){
  const [a,b,c]=indices.map(i=>flat[i]);
  covered+=Math.abs((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x))*.5;
  triangle(a,b,c);
 }
 check(Math.abs(covered-total)<Math.max(1e-12,total*1e-5),'trim-coverage');
}

// Fast path for rectangles. Stitch the native boundary to an inset grid
// so neighbouring faces retain the very same polyline even at a pole.
function roundSurface(face,nodes,emit,epsilon,step){

 if(face.mixed && face.type===38 && face.major===0)step=Math.min(step,step<.1?.03:.056);
 const source=[...face.sides.values()].flatMap(side=>side.ring);
 let u0=Infinity,u1=-Infinity,v0=Infinity,v1=-Infinity;
 for(const {u,v} of source){u0=Math.min(u0,u);u1=Math.max(u1,u);v0=Math.min(v0,v);v1=Math.max(v1,v)}
 const du=u1-u0,dv=v1-v0;
 check(du>1e-8 && du<Math.PI*2+.001 && dv>1e-8 && (face.type!==38 || dv<Math.PI*2+.001),'domain');
 check(face.type!==37 || face.alpha>0 && v0>=-epsilon,'signed-cone');
 if(face.rings.length>1)return trimmedSurface(face,nodes,emit,epsilon,step);
 const a=[],b=[],c=[],d=[],tolU=Math.min(.0001,du*.01),tolV=Math.min(epsilon*1.01,dv*.01);
 for(const pt of source){
  const x=Math.abs(pt.u-u0)<tolU,y=Math.abs(pt.u-u1)<tolU;
  const lo=Math.abs(pt.v-v0)<tolV,hi=Math.abs(pt.v-v1)<tolV;
  if(!(x||y||lo||hi))return trimmedSurface(face,nodes,emit,epsilon,step);
  if(x)c.push(pt);if(y)d.push(pt);if(lo)a.push(pt);if(hi)b.push(pt);
 }
 const chain=(items,key)=>{
  items.sort((x,y)=>x[key]-y[key]);
  const out=[];
  for(const v of items)if(!out.length || out.at(-1).k!==v.k)out.push(v);
  return out;
 };
 const lo=chain(a,'u'),hi=chain(b,'u'),left=chain(c,'v'),right=chain(d,'v');
 if(!(left.length>=2&&right.length>=2&&lo.length&&hi.length))return trimmedSurface(face,nodes,emit,epsilon,step);
 check(left[0].k===lo[0].k && right[0].k===lo.at(-1).k && left.at(-1).k===hi[0].k && right.at(-1).k===hi.at(-1).k,'corners');
 const strip=(x,y,key)=>{
  let i=0,j=0;
  while(i<x.length-1 || j<y.length-1){
   if(j===y.length-1 || (i<x.length-1 && x[i+1][key]<=y[j+1][key])){
    emit(face,x[i].k,y[j].k,x[i+1].k,(x[i].u+y[j].u+x[i+1].u)/3,(x[i].v+y[j].v+x[i+1].v)/3);i++;
   }else{
    emit(face,x[i].k,y[j].k,y[j+1].k,(x[i].u+y[j].u+y[j+1].u)/3,(x[i].v+y[j].v+y[j+1].v)/3);j++;
   }
  }
 };
 if(face.type!==38 && face.type!==43 && left.length===2 && right.length===2){strip(lo,hi,'u');return}
 const nu=Math.max(2,Math.ceil(du/torusStep(face,step))),nv=(face.type===38||face.type===43)?Math.max(2,Math.ceil(dv/step)):2;
 check(nodes.length+(nu-1)*(nv-1)<180000,'size');
 const grid=[];
 for(let j=1;j<nv;j++){
  const row=[];
  for(let i=1;i<nu;i++){
   const u=u0+du*i/nu,v=v0+dv*j/nv;
   row.push({u,v,k:nodes.length});nodes.push(lift(face,u,v));
  }
  if(grid.length)strip(grid.at(-1),row,'u');
  grid.push(row);
 }
 strip(lo,grid[0],'u');strip(hi,grid.at(-1),'u');
 strip(left,grid.map(row=>row[0]),'v');strip(right,grid.map(row=>row.at(-1)),'v');
}
function mesh(model,mm=1,coarse=false,epsilon=.0001,compact=false){

 const joined=join(model,epsilon);
 check(!joined.error,joined.error);
 epsilon=joined.worst>=.0001/mm?epsilon:.0001/mm;
 const compactScale=coarse&&compact?mm:0;
 const angleStep=coarse?(model.adaptive?.10:.16):.075;
 const nodes=vertices(model,epsilon,angleStep,joined.worst>=.0001/mm?mm:0,compactScale);
 const triangles=[];
 function emit(face,i,j,k,u,vv){
  const a=nodes[i],b=nodes[j],c=nodes[k];
  const v=dot(normal(face,a,b,c,u,vv),cross(sub(b,a),sub(c,a)))*face.orient;
  check(Number.isFinite(v) && Math.abs(v)>1e-18,'zero-area');
  check(triangles.length<900000,'size');
  if(v<0)triangles.push(i,k,j);else triangles.push(i,j,k);
 }
 for(const face of model.faces.values()){
  if(face.type===34)planar(face,nodes,emit,epsilon);
  else roundSurface(face,nodes,emit,.0001/mm,compactStep(face,angleStep,compactScale));
 }
 const pairs=new Map(),origin=nodes[0],array=new Float32Array(triangles.length*3);
 let volume=0,area=0;
 function side(i,j){
  const key=Math.min(i,j)*nodes.length+Math.max(i,j),value=i>j?1:-1;
  if(!pairs.has(key))pairs.set(key,value);
  else{check(pairs.get(key)===-value,'winding');pairs.set(key,0)}
 }
 for(let i=0;i<triangles.length;i+=3){
  const a=triangles[i],b=triangles[i+1],c=triangles[i+2];
  side(a,b);side(b,c);side(c,a);
  for(let j=0;j<3;j++)for(let k=0;k<3;k++)array[(i+j)*3+k]=nodes[triangles[i+j]][k]*mm;
  const x=sub(nodes[a],origin),y=sub(nodes[b],origin),z=sub(nodes[c],origin);
  volume+=dot(x,cross(y,z))/6;area+=Math.hypot(...cross(sub(y,x),sub(z,x)))/2;
 }
 for(const n of pairs.values())check(!n,'open');
 check(volume>0,'volume');
 return {array,nodes,volume:volume*mm**3,area:area*mm**2,worst:joined.worst};
}

function d2(a,b){return (a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2}
function nearPath(p,path){
 let best=Infinity;
 for(let i=1;i<path.length;i++){
  const a=path[i-1],b=path[i];
  const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2];
  const rx=p[0]-a[0],ry=p[1]-a[1],rz=p[2]-a[2];
  const t=Math.min(1,Math.max(0,(rx*dx+ry*dy+rz*dz)/(dx*dx+dy*dy+dz*dz||1)));
  best=Math.min(best,(rx-t*dx)**2+(ry-t*dy)**2+(rz-t*dz)**2);
 }
 return best;
}
// OL may split a stored directrix into a number of shorter curves.
// Require agreement at both ends and an interior sample, or, for a split,
// verify every display sample against a path from the solid itself.
function witness(model,mm,ol,mesh){
 if(!ol?.edges || ol.skipped)return 'no-ol';
 const candidates=[];
 let upper=0;
 for(const e of model.edges.values()){
  const face=model.faces.get(e.refs[0]),side=face.sides.get(e.id);
  const path=(mesh?e.poly.map(k=>mesh.nodes[k]):side.path).map(v=>v.map(x=>x*mm));
  for(const p of path)for(let i=0;i<3;i++){
   upper=Math.max(upper,Math.abs(p[i]));
  }
  candidates.push({a:path[0],b:path.at(-1),path,id:e.id});
 }
 const tolerance=Math.max(.00016,mesh.worst*mm)+upper*1.8e-7,grid=new Map(),cell=tolerance*2;
 const key=(x,y,z)=>x+','+y+','+z;
 for(const edge of candidates){
  for(const point of [edge.a,edge.b]){
   const k=key(...point.map(v=>Math.round(v/cell)));
   if(!grid.has(k))grid.set(k,[]);
   grid.get(k).push(edge)
  }
 }
 const used=new Set();
 let splits=0,ops=0;
 function onPath(point,tol){
  for(const e of candidates){
   if((ops+=e.path.length)>12000000)return false;
   if(nearPath(point,e.path)<tol*tol)return true;
  }
  return false;
 }
 for(let i=0;i<ol.edges;i++){
  const edge=edgeAt(ol,ol.ranges[i]),a=edge.start,b=edge.end;
  const [x,y,z]=Array.from(a,v=>Math.round(v/cell));
  const matches=new Set();
  for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++)for(let l=-1;l<=1;l++){
   const row=grid.get(key(x+j,y+k,z+l));
   if(row)for(const e of row)if(!used.has(e.id)){
    if(++ops>12000000)return 'limit';
    const sq=Math.min(Math.max(d2(a,e.a),d2(b,e.b)),Math.max(d2(a,e.b),d2(b,e.a)));
    if(sq<tolerance*tolerance)matches.add(e);
   }
  }
  if(!matches.size){
   const tol=tolerance*2;
   if(!onPath(a,tol)||!onPath(b,tol))return 'endpoint';
   for(let j=edge.from;j<edge.to;j++){
    const pt=ol.positions.subarray(j*6,j*6+3);
    if(!onPath(pt,Math.max(tol,edge.radius*.002)))return 'split';
   }
   splits++;continue;
  }
  const mid=ol.positions.subarray((edge.from+Math.floor((edge.to-edge.from)/2))*6,(edge.from+Math.floor((edge.to-edge.from)/2))*6+3);
  let found,best=Infinity;
  for(const e of matches){
   if((ops+=e.path.length)>12000000)return 'limit';
   const err=nearPath(mid,e.path);
   if(err<best){best=err;found=e}
  }
  if(!found)return 'path';
  const approximate=Math.max(tolerance*2,.005,edge.radius*.025,Math.sqrt(d2(a,b))*.025);
  if(best>approximate*approximate)return 'midpoint';
  used.add(found.id);
 }
 return splits?'split-ok':'ok';
}

// A split edge with a sub-micrometre chart discrepancy needs a stronger
// witness. Test continuous segments, not just endpoints or a few samples.
// For each segment P + t V, intersect t in [0,1] with the tube of radius
// tolerance around every nearby target segment. The entire interval [0,1]
// must be covered, first from display to native edges, then in reverse.
// This is a bound for these two polylines, not a CAD modelling tolerance.
function tubeWitness(model,mm,ol,generated,conics,tolerance=.0009){
 let count=0;
 for(const e of model.edges.values())count+=e.poly.length-1;
 if(!count || count>24000 || !ol.segments || ol.segments>24000 ||
    ol.positions.length!==ol.segments*6)return false;
 const native=new Float64Array(count*6),internal=new Uint8Array(count);let n=0;
 // A cylindrical surface can be recorded as two half-cylinder faces.
 // A shared generator on the *same* oriented support is a chart split,
 // so an independent display wire need not contain this interior line.
 // Its adjacent arcs and every external boundary still have to match.
 function splitGenerator(e){
  if(e.type!==1)return false;
  const [a,b]=e.refs.slice(0,2).map(id=>model.faces.get(id));
  if(a.type!==36 || b.type!==36 || a.orient!==b.orient ||
    Math.abs(a.radius-b.radius)*mm>1e-9)return false;
  for(let k=0;k<3;k++){
   if(Math.abs(a.frame[k+9]-b.frame[k+9])>Math.min(1e-7/mm,a.radius*1e-5) ||
      Math.abs(a.frame[3*k+2]-b.frame[3*k+2])>1e-10)return false;
  }
  const u=e.uv[0],v=e.uv[2];
  for(let k=0;k<9;k+=3){
   const x=a.frame[k]*Math.cos(u)+a.frame[k+1]*Math.sin(u);
   const y=b.frame[k]*Math.cos(v)+b.frame[k+1]*Math.sin(v);
   if(Math.abs(x-y)>1e-5)return false;
  }
  for(let k=4;k<e.uv.length;k+=4)
   if(Math.abs(e.uv[k]-e.uv[0])>1e-10 || Math.abs(e.uv[k+2]-e.uv[2])>1e-10)return false;
  return true;
 }
 let splits=0;
 for(const e of model.edges.values()){
  const next=n+e.poly.length-1;
  if(splitGenerator(e)){internal.fill(1,n,next);splits++}
  n=next;
 }
 if(splits>model.edges.size/3)return false;
 n=0;
 for(const e of model.edges.values())for(let i=1;i<e.poly.length;i++){
  const a=generated.nodes[e.poly[i-1]],b=generated.nodes[e.poly[i]];
  for(let k=0;k<3;k++)native[n++]=a[k]*mm;
  for(let k=0;k<3;k++)native[n++]=b[k]*mm;
 }
 const r2=tolerance*tolerance;
 let work=0;
 function direction(source,target,ignore=null){
  // A median hierarchy keeps small wires fast without requiring a fine,
  // globally populated 3-D grid. Its leaves never approximate geometry.
  function tree(rows){
   const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
   for(const i of rows)for(let k=0;k<3;k++){
    low[k]=Math.min(low[k],target[i+k],target[i+3+k]);
    high[k]=Math.max(high[k],target[i+k],target[i+3+k]);
   }
   if(rows.length<=12)return {low,high,rows};
   let k=0;
   for(let j=1;j<3;j++)if(high[j]-low[j]>high[k]-low[k])k=j;
   rows.sort((i,j)=>target[i+k]+target[i+k+3]-target[j+k]-target[j+k+3]);
   const cut=rows.length>>1;
   return {low,high,left:tree(rows.slice(0,cut)),right:tree(rows.slice(cut))};
  }
  const root=tree(Array.from({length:target.length/6},(_,i)=>6*i));
  const stack=[],intervals=[];
  function tube(x,y,z,u,v,w,lo=0,hi=1){
   lo=Math.max(lo,0);hi=Math.min(hi,1);
   if(lo>hi)return;
   // Intersect a straight parametric displacement with a closed ball.
   // Evaluate the minimum in vector form to avoid subtracting two large
   // squared distances when the two lines are nearly parallel.
   const den=u*u+v*v+w*w;
   if(den<1e-24){
    if(Math.max(x*x+y*y+z*z,(x+u)**2+(y+v)**2+(z+w)**2)<=r2)intervals.push([lo,hi]);
    return;
   }
   const center=-(x*u+y*v+z*w)/den;
   const left=r2-((x+center*u)**2+(y+center*v)**2+(z+center*w)**2);
   if(left<0)return;
   const half=Math.sqrt(left/den);
   const a=Math.max(lo,center-half),b=Math.min(hi,center+half);
   if(a<=b)intervals.push([a,b]);
  }
  for(let i=0;i<source.length;i+=6){
   if(ignore && ignore[i/6])continue;
   const x=source[i],y=source[i+1],z=source[i+2],u=source[i+3]-x,v=source[i+4]-y,w=source[i+5]-z;
   const low=[Math.min(x,x+u)-tolerance,Math.min(y,y+v)-tolerance,Math.min(z,z+w)-tolerance];
   const high=[Math.max(x,x+u)+tolerance,Math.max(y,y+v)+tolerance,Math.max(z,z+w)+tolerance];
   if(low.some(t=>!(t>=-1e5)) || high.some(t=>!(t<=1e5)))return false;
   stack.push(root);intervals.length=0;
   while(stack.length){
    const node=stack.pop();
    if(++work>5000000)return false;
    if(node.low[0]>high[0] || node.high[0]<low[0] || node.low[1]>high[1] ||
       node.high[1]<low[1] || node.low[2]>high[2] || node.high[2]<low[2])continue;
    if(!node.rows){stack.push(node.left,node.right);continue}
    for(const j of node.rows){
     if(++work>5000000 || intervals.length>2400)return false;
     const a=target[j],b=target[j+1],c=target[j+2],d=target[j+3],e=target[j+4],f=target[j+5];
     if(Math.min(a,d)>high[0] || Math.max(a,d)<low[0] || Math.min(b,e)>high[1] ||
        Math.max(b,e)<low[1] || Math.min(c,f)>high[2] || Math.max(c,f)<low[2])continue;
     // Two endpoint balls plus the finite right circular cylinder.
     const X=x-a,Y=y-b,Z=z-c,A=d-a,B=e-b,C=f-c,L=A*A+B*B+C*C;
     tube(X,Y,Z,u,v,w);tube(x-d,y-e,z-f,u,v,w);
     if(L<1e-24)continue;
     const along=(X*A+Y*B+Z*C)/L,slope=(u*A+v*B+w*C)/L;
     if(Math.min(along,along+slope)>1 || Math.max(along,along+slope)<0)continue;
     const i0=slope?-along/slope:0,i1=slope?(1-along)/slope:1;
     tube(X-A*along,Y-B*along,Z-C*along,u-A*slope,v-B*slope,w-C*slope,Math.min(i0,i1),Math.max(i0,i1));
    }
   }
   intervals.sort((a,b)=>a[0]-b[0]);
   let end=0;
   for(const [a,b] of intervals){
    if(a>end+1e-13)return false;
    end=Math.max(end,b);if(end>=1)break;
   }
   if(end<1-1e-13)return false;
  }
  return true;
 }
 // Re-evaluate circular and elliptical OL arcs directly in their own
 // stored basis. The ordinary display tessellation is intentionally
 // coarser, especially during manipulation of a very large assembly.
 let display=ol.positions;
 if(conics?.size){
  const lines=[];
  for(let i=0;i<ol.edges;i++){
   const a=ol.ranges[i],b=ol.ranges[i+1],arc=conics.get(a);
   if(!arc || b-a!==arc.n){
    for(let j=6*a;j<6*b;j++)lines.push(ol.positions[j]);
    continue;
   }
   const {c,x,y,t0,t1}=arc;
   // The second derivative norm is bounded by |x| + |y|.
   const radius=Math.hypot(...x)+Math.hypot(...y);
   const count=Math.max(arc.n,Math.ceil(Math.abs(t1-t0)*Math.sqrt(radius/.0004)));
   if(!Number.isFinite(count) || count>2048 || lines.length+6*count>6*24000)return false;
   const point=t=>c.map((p,i)=>p+x[i]*Math.cos(t)+y[i]*Math.sin(t));
   let prev=point(t0);
   for(let j=1;j<=count;j++){
    const next=point(t0+(t1-t0)*j/count);
    lines.push(...prev,...next);prev=next;
   }
  }
  if(lines.length>6*24000)return false;
  display=new Float64Array(lines);
 }
 generated.smoothSplits=splits;
 return direction(display,native) && direction(native,display,internal);
}

// Independent full-curve check for the mixed-table variant. Include every
// physical boundary. Exclude only a type-1 chart seam on identical oriented
// cylinders or tori. Neither a stored wire nor a reference surface can fill
// a gap. Re-sample analytic isolines in their own chart with a 0.1 µm chord
// bound, then compare the complete polylines in both directions.
function activeWitness(model,scale,ol,generated,conics){
 const edges=new Map(),nodes=[];
 let seams=0;
 if(!ol?.edges || ol.skipped || ol.kinds.length!==ol.edges)return false;
 for(let j=0;j<ol.edges;j++){
  if(ol.kinds[j]===5)continue;
  if(ol.kinds[j]!==1 || !conics?.has(ol.ranges[j]))return false;
 }
 for(const e of model.edges.values()){
  const [f,g]=e.refs.slice(0,2).map(id=>model.faces.get(id));
  if(e.type===1){
   if(![36,38].includes(f.type) || f.type!==g.type || f.orient!==g.orient ||
      Math.abs(f.radius-g.radius)*scale>1e-8 ||
      (f.type===38 && Math.abs(f.major-g.major)*scale>1e-8))return false;
   if([2,5,8].some(i=>Math.abs(f.frame[i]-g.frame[i])>1e-9) ||
      [9,10,11].some(i=>Math.abs(f.frame[i]-g.frame[i])*scale>1e-8))return false;
   seams++;continue;
  }
  if(e.type!==0 && e.type!==8)return false;
  const uv=e.uv,poly=[];
  for(let j=0;j+4<uv.length;j+=4){
   const side=f.type>=g.type?0:2,source=side?g:f,other=side?f:g;
   const u=uv[j+side],v=uv[j+side+1],du=uv[j+side+4]-u,dv=uv[j+side+5]-v;
   let count=1;
   if(source.type!==34){
    if(Math.abs(du)>1e-9 && Math.abs(dv)>1e-9)return false;
    let radius=source.radius,angle=du;
    if(source.type===37)radius=Math.abs(Math.tan(source.alpha))*Math.max(Math.abs(v),Math.abs(v+dv));
    if(source.type===38){
     if(Math.abs(dv)>1e-9)angle=dv;
     else radius+=Math.abs(source.major);
    }
    count=Math.max(1,Math.ceil(Math.abs(angle)*Math.sqrt(radius*scale/.0008)));
   }
   if(!(count<=2048) || nodes.length+count+1>24000)return false;
   for(let k=j?1:0;k<=count;k++){
    const q=lift(source,u+du*k/count,v+dv*k/count);
    if(Math.abs(projection(other,q,0,0).d)*scale>1e-4)return false;
    poly.push(nodes.length);nodes.push(q);
   }
  }
  edges.set(e.id,{...e,poly});
 }
 if(edges.size!==ol.edges || seams>edges.size)return false;
 const shape={faces:model.faces,edges},reference={nodes,worst:generated.worst};
 if(witness(shape,scale,ol,reference)!=='ok'||!tubeWitness(shape,scale,ol,reference,conics))return false;
 model.mixed.seams=seams;model.mixed.verifiedEdges=edges.size;
 return true;
}


// Recheck the exact floating-point coordinates that go to the GPU, including
// triangles small enough to have collapsed when converted to Float32.
function floatMetrics(data){
 const origin=data.subarray(0,3);
 let volume=0,area=0;
 for(let i=0;i<data.length;i+=9){
  const x=data[i]-origin[0],y=data[i+1]-origin[1],z=data[i+2]-origin[2];
  const ax=data[i+3]-data[i],ay=data[i+4]-data[i+1],az=data[i+5]-data[i+2];
  const bx=data[i+6]-data[i],by=data[i+7]-data[i+1],bz=data[i+8]-data[i+2];
  const nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx;
  const twice=Math.sqrt(nx*nx+ny*ny+nz*nz);
  check(twice>0 && Number.isFinite(twice),'float-collapse');
  volume+=x*nx+y*ny+z*nz;area+=twice;
 }
 return {volume:volume/6,area:area/2};
}

// Separate native vertex records may coincide exactly after conversion.
// Never silently weld such records together or count a touching shell as
// material. A display mesh can still be rotated and inspected in this panel.
function touchingVertices(nodes,scale){
 const n=nodes.length;
 const table=new Uint32Array(2**Math.ceil(Math.log2(n*2)));
 const points=new Float32Array(n*3),bits=new Uint32Array(points.buffer);
 for(let i=0;i<n;i++){
  const k=i*3;
  for(let j=0;j<3;j++)points[k+j]=Math.fround(nodes[i][j]*scale)||0;
  const x=bits[k],y=bits[k+1],z=bits[k+2];
  let h=Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791);
  h=(h^(h>>>16))&(table.length-1);
  let probes=0;
  while(table[h]){
   const q=3*(table[h]-1);
   if(bits[q]===x && bits[q+1]===y && bits[q+2]===z)return true;
   if(++probes>2000)throw Error('size');
   h=(h+1)&(table.length-1);
  }
  table[h]=i+1;
 }
 return false;
}


const labels=new Map([[34,'平面'],[36,'圆柱'],[37,'圆锥'],[38,'环面'],[42,'直纹面'],[43,'回转面'],[44,'样条扫掠']]);
const allowedReasons=new Set(['open','winding','zero-area','area-mismatch','float-collapse',
 'float-metrics','no-witness','endpoint','midpoint','split','historical','multiple-bodies','body-rest',
 'mixed-empty','mixed-family','mixed-chain','mixed-remainder','edge-refs','body-chain',
 'family-40','family-41','family-45','profile-field','thin-face','trim-coverage']);

// Full visible spherical charts can lack silhouette edges. Verify that
// all loaded faces share the same centre, radius and outward direction,
// and that the closed triangles cover a whole sphere exactly once.
// The formula is an internal consistency check only. It cannot replace an
// independent source for costing, so the result stays preview-only.
function previewSphere(model,info,ol,metrics,coarse){
 if(info.validation || info.units.source!=='active' || info.units.conflictingLength ||
   ol?.edges || ol?.triangles || ol?.skipped || model.faces.size<2 || model.faces.size>12)return false;
 const ref=model.faces.values().next().value,k=info.units.mm;
 const radius=ref.radius*k;
 if(!(radius>.001 && radius<100000))return false;
 for(const f of model.faces.values()){
  if(f.type!==38 || f.major!==0 || f.orient!==1 || Math.abs(f.radius-ref.radius)*k>1e-8)return false;
  for(let i=9;i<12;i++)if(Math.abs(f.frame[i]-ref.frame[i])*k>1e-8)return false;
 }
 const area=4*Math.PI*radius**2,volume=radius*area/3,limit=coarse?.015:.005;
 return Math.abs(metrics.area/area-1)<limit && Math.abs(metrics.volume/volume-1)<limit;
}

// Returning a rejection here leaves the independently read wireframe intact.
// No unsuccessful part can be sent to the main viewer as an accepted mesh.
export function buildNativeFaces(raw,info,ol,{coarse=false,conics=null,compact=false}={}){
 try{
  const {units,validation}=info,scale=units?.mm;
  check(scale>0 && raw?.length>0 && raw.length<=1048576,'unsupported');
  let model;
  try{model=visgeom(raw)}
  catch(error){
   if(!ol?.edges || ol.skipped || ol.triangles || units.source!=='active' ||
      units.conflictingLength || units.conflictingMass || info.build!=='12.4.0.0')throw error;
   try{model=activeBody(raw)}
   catch(mixed){
    if(['mixed-empty','mixed-family','mixed-chain','mixed-remainder'].includes(mixed.message))throw mixed;
    throw error;
   }
  }

  if(model.legacy3){
   check(/^3\.0 M\d{3}$/.test(info.build) && units.source==='active','legacy-release');
   check(ol?.edges===model.edges.size && !ol.skipped && ol.kinds.length===ol.edges &&
    ol.kinds.every(k=>k===5),'no-witness');
  }
  // Only a known, independently checked import with a full OL reference
  // can qualify for the one-micrometre limit. Both source charts and the
  // connected contour endpoints are tested, before any output is emitted.
  const corroborated=validation?.mm3>0 && validation?.mm2>0 && !validation.caution && ol?.edges && !ol.skipped;
  const epsilon=(corroborated?.001:.0001)/scale;
  let generated,adaptive=0;
  try{generated=mesh(model,scale,coarse,epsilon,compact)}
  catch(error){
   if(error.message!=='winding' || !corroborated || model.mixed || model.legacy3)throw error;
   // On a small roundover the major-circle sag can exceed the spacing
   // of adjacent rows on the small circle. Retry with shorter angular
   // spans, never by changing a normal or reversing a triangle.
   model=visgeom(raw);
   for(const f of model.faces.values()){
    if(f.type===38 && f.major>f.radius*8 && f.radius>0){f.adaptive=true;adaptive++}
   }
   if(!adaptive)throw error;
   model.adaptive=true;
   generated=mesh(model,scale,coarse,epsilon,compact);
  }

  const gap=generated.worst*scale;
  const micro=gap>=.0001;
  const {array,volume,area}=generated;
  const metrics=floatMetrics(array);
  check(volume>0 && area>0 && Math.abs(metrics.volume/volume-1)<.003 && Math.abs(metrics.area/area-1)<.003,'float-metrics');
  const agreement=witness(model,scale,ol,generated);
  const v=validation?.mm3,a=validation?.mm2;
  const volumeError=v ? Math.abs(metrics.volume/v-1):null;
  const areaError=a ? Math.abs(metrics.area/a-1):null;
  if(agreement==='no-ol'){
    if(!micro && previewSphere(model,info,ol,metrics,coarse) && !touchingVertices(generated.nodes,scale))
      return {faces:array,rejected:'sphere-preview'};
    check(v && a && !validation.caution && !ol?.skipped,'no-witness');
  }else check(agreement==='ok' || agreement==='split-ok',agreement);
  if(model.mixed)check(agreement==='ok' && !micro && activeWitness(model,scale,ol,generated,conics),'no-witness');
  if(model.legacy3)check(agreement==='ok' && !micro,'no-witness');
  const splitWitness=micro && agreement==='split-ok';
  if(micro)check(corroborated && (agreement==='ok' ||
    splitWitness && tubeWitness(model,scale,ol,generated,conics)),'no-witness');
  if(adaptive)check(agreement==='ok' || splitWitness,'no-witness');
  const limit=(micro || adaptive)?.005:coarse?.018:.01;
  check((!v || volumeError<=limit) && (!a || areaError<=limit),'historical');
  if(touchingVertices(generated.nodes,scale))return {faces:array,rejected:'touching'};
  const families=[...new Set([...model.faces.values()].map(face=>face.type===38 && face.major===0?'球面':labels.get(face.type)))];
  const trimmed=[...model.faces.values()].filter(f=>f.trimmed).length;
  const rebalanced=[...model.faces.values()].filter(f=>f.rebalanced).length;
  const islandFaces=[...model.faces.values()].filter(f=>f.islands).length;
  const aligned=[...model.faces.values()].filter(f=>f.aligned).length;
  return {faces:array,solid:{trimmed,gap,...(aligned?{aligned}:{}),...(adaptive?{adaptive}:{}),...(model.mixed?{mixed:model.mixed}:{}),...(islandFaces?{islandFaces}:{}),...(rebalanced?{rebalanced}:{}),...(splitWitness?{polylineBound:.0009,smoothSplits:generated.smoothSplits}:{}),...(model.legacy3?{legacy3:true}:{}),surfaceCount:model.faces.size,curveCount:model.edges.size,
   families,coarse,agreement,mm3:metrics.volume,mm2:metrics.area,volumeError,areaError}};
 }catch(e){
  return {rejected:allowedReasons.has(e.message)?e.message:'unsupported'};
 }
}


// Used by the optional standard-density revolution check only.
export function revolutionCharts(raw,profile){
 const model=activeBody(raw,profile);
 return {model,join,normal,lift,witness,tubeWitness,floatMetrics,touchingVertices};
}
