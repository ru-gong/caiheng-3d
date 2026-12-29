// Optional second witness for the circular contours of an active part. This
// checks individual recorded cylindrical patches, never synthesizes the
// other half of a wall or a cap, and does not participate in solid import.
import {PSB,block,binary,rigid} from './creo-native.js';
import {readBodyOutline,BODY_LIMIT} from './creo-outline.js';
const EPS=.0001;
const label=(k,name)=>'\xe0'+String.fromCharCode(k)+name+'\0';
const carriers=new Map([[34,'plane'],[36,'cylinder'],[37,'cone'],[38,'torus'],[40,'splsrf'],
 [41,'fillet_srf'],[42,'ruled_srf'],[43,'srf_rev'],[44,'tab_cyl'],[45,'b_splsrf']]);
function optional(p,value){
 if(!p.s.startsWith(value,p.at))return false;
 p.at+=value.length;return true;
}
function table(p,name){
 p.token(label(0,name));optional(p,'\xf2');optional(p,'\xf3');p.token('\xf8');
 const n=p.int();p.token('\xf7');p.int();p.token('\xfb\xe3');return n;
}
function scan(s){
 const a=s.indexOf(label(0,'srf_array')),b=s.indexOf(label(0,'crv_array')),
       q=s.indexOf(label(0,'qlt_array')),k=s.indexOf(label(0,'body_array'));
 if(!(a>0 && a<b && b<q && q<k))return null;
 const body=new PSB(s,k);if(table(body,'body_array')!==1)return null;
 body.token(label(1,'body_id'));
 const start=body.at;body.token('\xf5');body.int();
 const owner=s.slice(start,body.at)+'\x62';
 body.token(label(1,'type')+'\x62');
 const p=new PSB(s,a),n=table(p,'srf_array'),begin=p.at-1;
 const heads=[],ids=new Set(),types=new Set();
 if(n<1 || n>6000)return null;
 let probes=0;
 for(let pos=begin;pos>=0 && pos<b;pos=s.indexOf('\xe3',pos+1)){
  if(++probes>30000)return null;
  const named=pos===begin;
  const key=name=>{if(named)p.token(label(1,name))};
  p.at=pos+1;
  let row;
  try{
   key('geom_id');const id=p.int();if(!id)continue;
   key('geom_type');const type=p.byte();if(!carriers.has(type))continue;
   key('feat_id');p.int();
   key('orient');if(![1,246].includes(p.byte()))continue;
   key('boundary_type');const trim=p.byte();if(![0,1,6,8,246].includes(trim))continue;
   key('next_geom_ptr');p.int();
   if(named)p.token(label(2,'envlp')+'\xf9\x02\x02');
   const extent=p.array(4);
   if(named)p.token(label(2,'outline')+'\xf9\x02\x03');
   p.array(6);
   const prototype=optional(p,label(0,'srf_prim_ptr('+carriers.get(type)+')'));
   if(!prototype && optional(p,'\xf7'))p.int();
   p.token('\xe3');
   row={id,type,trim,extent,prototype,pos,at:p.at};
  }catch{continue}
  if(row.at>=b || ids.has(row.id) || row.prototype===types.has(row.type) || heads.length>=n)return null;
  heads.push(row);ids.add(row.id);types.add(row.type);
  // A tag-shaped high byte of a PSB integer cannot begin another header.
  pos=p.at-1;
 }
 if(heads.length!==n || heads[0].pos!==begin)return null;
 const result=[];
 for(let j=0;j<n;j++){
  const h=heads[j],limit=heads[j+1]?.pos??b;
  if(limit<=h.at+3)return null;
  if(h.type!==36 || h.trim!==0 || s.slice(limit-owner.length,limit)!==owner)continue;
  p.at=h.at;
  if(h.prototype)p.token(label(2,'local_sys')+'\xf9\x04\x03');
  const m=p.array(12);
  if(h.prototype)p.token(label(2,'radius'));
  const r=p.scalar(),[u0,v0,u1,v1]=h.extent;
  if(!(p.at<limit-owner.length && r>0 && rigid(m) && u0<u1 && u1-u0<Math.PI*2+.00001 && v0<v1))return null;
  const axis=[2,5,8].findIndex(i=>Math.abs(m[i])>.999999);
  if(axis<0 || [2,5,8].some((i,j)=>j!==axis && Math.abs(m[i])>1e-6))continue;
  result.push({r,axis,a:m.slice(9).map((x,i)=>x+m[3*i+2]*v0),b:m.slice(9).map((x,i)=>x+m[3*i+2]*v1)});
 }
 return result;
}
export function matchPatches(items,positions,mm){
 if(!items?.length || !positions.length || !(mm>0))return null;
 const marked=new Set(),ordered=positions.slice().sort((a,b)=>a.point.u-b.point.u);
 let comparisons=0;
 for(const {r,axis,a,b} of items){
  const i=(axis+1)%3,j=(axis+2)%3,u=a[i]*mm;
  let lo=0,hi=ordered.length;
  while(lo<hi){
   const mid=(lo+hi)>>>1;
   if(ordered[mid].point.u<u-EPS)lo=mid+1;else hi=mid;
  }
  let match=null;
  for(let k=lo;k<ordered.length;k++){
   const p=ordered[k];
   if(p.point.u>u+EPS)break;
   if(++comparisons>1200000)return null;
   if(p.axis!==axis || Math.abs(p.r-r*mm)>EPS ||
      Math.abs(Math.min(a[axis],b[axis])*mm-p.a)>EPS ||
      Math.abs(Math.max(a[axis],b[axis])*mm-p.b)>EPS)continue;
   if(![a,b].every(t=>Math.hypot(t[i]*mm-p.point.u,t[j]*mm-p.point.v)<=EPS))continue;
   if(match)return null;
   match=p;
  }
  if(match)marked.add(match);
 }
 return marked;
}
export async function cylinderWitness(file,info,signal){
 const entry=info.index.get('VisibGeom');
 if(info.build!=='12.4.0.0' || !entry?.check || entry.decoded>BODY_LIMIT ||
    !info.index.get('ND:0:UnitSystemDef_L03:1')?.check)return null;
 try{
  const raw=await block(file,info.index,'VisibGeom');
  signal?.throwIfAborted();
  if(!readBodyOutline(raw,info))return null;
  return scan(binary(raw));
 }catch{signal?.throwIfAborted();return null}
}

