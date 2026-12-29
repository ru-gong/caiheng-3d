// An independent saved body record, never a replacement surface. This check
// cannot prove that a freeform surface is bounded by its visible edges.
import {PSB,binary} from './creo-native.js';
const HEAD='\xe0\x00Sld_VisGeom\0\xe3\xe0\x00active_geom\0\xe2\xe0\x00srf_array\0';
export const BODY_LIMIT=5*1024*1024;
function contains(buffer,start,text){
 if(start<0 || start+text.length>buffer.length)return false;
 for(let i=0;i<text.length;i++)if(buffer[start+i]!==text.charCodeAt(i))return false;
 return true;
}
// Do not turn a large surface table into a second copy of the drawing.
// The body header is a compact, named record following the surface table.
function locate(raw){
 if(!contains(raw,0,HEAD))return null;
 let active=-1,surfaces=-1,edges=-1,body=-1;
 for(let i=raw.indexOf(224);i>=0;i=raw.indexOf(224,i+1)){
  if(raw[i+1]!==0)continue;
  if(contains(raw,i+2,'inactive_geom\0'))return null;
  if(contains(raw,i+2,'active_geom\0')){if(active!==-1)return null;active=i}
  if(contains(raw,i+2,'srf_array\0')){if(surfaces!==-1)return null;surfaces=i}
  if(contains(raw,i+2,'crv_array\0')){if(edges!==-1)return null;edges=i}
  if(contains(raw,i+2,'body_array\0')){if(body!==-1)return null;body=i}
 }
 return 0<active && active<surfaces && surfaces<edges && edges<body?{surfaces,edges,body}:null;
}
function table(p,key){
 p.token('\xe0\x00'+key+'\0');
 if(p.peek()===242)p.byte();
 if(p.peek()===243)p.byte();
 p.token('\xf8');const count=p.int();p.token('\xf7');p.int();p.token('\xfb\xe3');
 return count;
}
// Check that the first surface advertised by the body is actually in the
// visible table. This does not certify the full chain of faces.
function surfaceAnchor(raw,{surfaces,edges},first){
 const p=new PSB(binary(raw.subarray(surfaces,Math.min(edges,surfaces+192))));
 const count=table(p,'srf_array');
 if(count<1 || count>6000)return false;
 const start=surfaces+p.at-1;
 const high=first<128?first:first<16384?128+(first>>>8):192+(first>>>16);
 let found=0,probes=0;
 for(let i=start;i<edges && i>=0;i=raw.indexOf(227,i+1)){
   if(++probes>30000)return false;
   const named=i===start;
   if(!named && (raw[i+1]!==high ||
      first>=128 && raw[i+(first<16384?2:3)]!==(first&255) ||
      first>=16384 && raw[i+2]!==((first>>>8)&255)))continue;
   const q=new PSB(binary(raw.subarray(i+1,Math.min(edges,i+(named?126:19)))));
   const label=key=>{if(named)q.token('\xe0\x01'+key+'\0')};
   try{
    label('geom_id');if(q.int()!==first)continue;
    label('geom_type');if(![34,36,37,38,40,41,42,43,44,45].includes(q.byte()))continue;
    label('feat_id');q.int();
    label('orient');if(![1,246].includes(q.byte()))continue;
    label('boundary_type');if(q.byte()!==0)continue;
    label('next_geom_ptr');q.int();
    found++;
   }catch{}
   if(found>1)return false;
 }
 return found===1;
}
export function readBodyOutline(raw,info){
 const u=info?.units;
 if(!raw?.length || raw.length>BODY_LIMIT || info?.build!=='12.4.0.0' ||
    u?.source!=='active' || !(u.mm>0) || u.conflictingLength || u.conflictingMass)return null;
 try{
  const loc=locate(raw);if(!loc)return null;
  const {body,edges}=loc;
  const p=new PSB(binary(raw.subarray(body,body+512)));
  if(table(p,'body_array')!==1)return null;
  p.token('\xe0\x01body_id\0\xf5');if(!(p.int()>0))return null;
  p.token('\xe0\x01type\0\x62');
  p.token('\xe0\x01attrs\0\xf8\x05\x01\x00\xe6');
  p.token('\xe0\x01roll_back_attrs\0\xf8\x05\x00\xe7\x04');
  p.token('\xe0\x01cr_type\0');if(![5005,5013,5016].includes(p.int()))return null;
  p.token('\xe0\x01feat_id\0');if(p.peek()===246)p.byte();else p.int();
  p.token('\xe0\x01consumed_by_feat_id\0\xf6');
  p.token('\xe0\x01first_geom_ptr\0');const first=p.int();if(!first)return null;
  p.token('\xe0\x01first_hybrid_body_ptr\0\x00');
  p.token('\xe0\x02outline\0\xf9\x02\x03');
  const box=p.array(6).map(x=>x*u.mm);
  p.token('\xe0\x00topol_ref_data\0\xe3');
  if(!box.every(x=>Number.isFinite(x) && Math.abs(x)<1e7))return null;
  const span=box.slice(3).map((x,j)=>x-box[j]);
  if(!span.every(x=>x>0))return null;
  const ref=info.validation;
  if(ref?.caution || ref?.mm3 && ref.mm3>span[0]*span[1]*span[2]*1.001)return null;
  const curves=table(new PSB(binary(raw.subarray(edges,edges+128))),'crv_array');
  if(curves<1 || curves>16000 || !surfaceAnchor(raw,loc,first))return null;
  return box;
 }catch{return null}
}
const blank=()=>[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
function value(b,i,x){if(x<b[i])b[i]=x;if(x>b[3+i])b[3+i]=x}
const TAU=Math.PI*2;
export function curveExtrema(){
 const box=blank();
 let count=0;
 return {box,get count(){return count},arc(c,x,y,t0,t1){
   count++;
   const lo=Math.min(t0,t1),hi=Math.max(t0,t1);
   for(let j=0;j<3;j++){
    const f=t=>c[j]+x[j]*Math.cos(t)+y[j]*Math.sin(t);
    value(box,j,f(lo));value(box,j,f(hi));
    const max=Math.atan2(y[j],x[j]);
    for(const base of [max,max+Math.PI]){
     const t=base+TAU*Math.ceil((lo-base)/TAU);
     if(t<=hi)value(box,j,f(t));
    }
   }
 }};
}
export function compareBodyOutline(box,g,trace){
 if(box?.length!==6 || !trace || !g?.edges || g.skipped || g.kinds?.length!==g.edges || !g.positions?.length ||
    g.positions.length%6 || g.faces?.length%9 || !box.every(Number.isFinite))return null;
 let arcs=0,polyline=false;
 for(const type of g.kinds){
  if(type===1 || type===4)arcs++;
  else if(type===7)polyline=true;
  else if(type!==5)return null;
 }
 if(arcs!==trace.count)return null;
 const b=trace.box.slice();
 for(let i=0;i<g.positions.length;i++){
  if(!Number.isFinite(g.positions[i]))return null;
  value(b,i%3,g.positions[i]);
 }
 const dimensions=box.slice(3).map((x,j)=>x-box[j]);
 if(!dimensions.every(d=>d>0))return null;
 const limit=dimensions.map(d=>Math.min(.02,d*.005)),errors=[0,0,0];
 for(let i=0;i<6;i++){
  const diff=(b[i]-box[i])*(i<3?-1:1),axis=i%3;
  if(!Number.isFinite(diff) || diff>limit[axis])return null;
  errors[axis]=Math.max(errors[axis],Math.abs(diff));
 }
 const mesh=g.solid?.coarse===false && g.faces.length?blank():null;
 for(let i=0;i<g.faces.length;i++){
  const j=i%3,x=g.faces[i];
  if(!(box[j]-limit[j]<=x && x<=box[j+3]+limit[j]))return null;
  if(mesh)value(mesh,j,x);
 }
 let gap=0,axes=0,meshGap=0;
 for(let j=0;j<3;j++){
  const delta=mesh?Math.max(Math.abs(mesh[j]-box[j]),Math.abs(mesh[j+3]-box[j+3])):0;
  if(errors[j]>limit[j] || delta>limit[j]){dimensions[j]=null;continue}
  axes++;gap=Math.max(gap,errors[j]);meshGap=Math.max(meshGap,delta);
 }
 return axes?{dimensions,axes,gap,...(mesh?{meshGap}:{}),mode:polyline?'polyline':arcs?'conic':'line'}:null;
}
// A large assembly may first show a light preview. When a standard mesh has
// since been read for transfer or CSV review, keep only its numeric verdict.
// Never retain either mesh or put reference dimensions in a measurement.
const checked=new WeakMap();
export function rememberStandardOutline(record,data){
 if(record?.data?.solid?.coarse && record.data.outline && data?.solid?.coarse===false){
  checked.set(record,data.outline?.meshGap==null?null:data.outline);
 }
}
export function outlineFor(record){
 return checked.has(record)?checked.get(record):record?.data?.outline;
}


export const outlineMode={
 line:'直线端点',
 conic:'含圆弧或椭圆弧，按参数核对极值',
 polyline:'含显示折线，按折点核对'
};
export function outlineVolume(o){
 if(o?.axes!==3 || o.dimensions?.length!==3 || !o.dimensions.every(x=>x>0 && Number.isFinite(x)))return null;
 const v=o.dimensions[0]*o.dimensions[1]*o.dimensions[2]/1000;
 return Number.isFinite(v) && v>0?v:null;
}

