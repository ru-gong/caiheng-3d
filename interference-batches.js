import {targeted,surfaceBatch} from './interference-scan.js';
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
function check(signal){if(signal?.aborted)throw new DOMException('已停止抽查','AbortError')}
const error=message=>{throw Error(message)};
const finiteBox=(lo,hi)=>lo?.length===3&&hi?.length===3&&lo.every(Number.isFinite)&&hi.every((x,i)=>Number.isFinite(x)&&x>lo[i]);
function bounds(p,index){
 const cad=p.cad,g=p.mesh?.geometry;
 if(!g||cad&&(cad.kind!=='solid'||cad.missing||cad.faces===0))return null;
 const lo=p.box?.min.toArray(),hi=p.box?.max.toArray();
 if(!finiteBox(lo,hi))return null;
 const v=g.attributes.position,tri=(g.index?.count||v.count)/3;
 const bytes=v.count*(v.array instanceof Float32Array&&!v.isInterleavedBufferAttribute&&!v.normalized?12:24)+tri*12;
 return {index,lo,hi,g,tri,bytes};
}
function chooseAxis(records){
 const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity],span=[0,0,0];
 for(const r of records)for(let i=0;i<3;i++){
   lo[i]=Math.min(lo[i],r.lo[i]);hi[i]=Math.max(hi[i],r.hi[i]);
   span[i]+=r.hi[i]-r.lo[i];
 }
 const score=span.map((v,i)=>(hi[i]-lo[i])/Math.max(v,1e-10));
 return score.indexOf(Math.max(...score));
}
const defaultLimits={steps:55000000,pairs:180000,instances:2700,tris:1250000,bytes:45*1048576,perBatch:2000,batches:260,results:30000};
export async function candidates(parts,{signal,progress=()=>{},limits=defaultLimits}={}){
 const records=[],seen=new Set();
 let stamp=performance.now();
 check(signal);
 for(let i=0;i<parts.length;i++){
   const p=parts[i];if(!p||seen.has(p))continue;
   seen.add(p);
   const b=bounds(p,i);if(b)records.push(b);
   if(!(i%600)&&performance.now()-stamp>15){await pause();check(signal);stamp=performance.now()}
 }
 const axis=chooseAxis(records),u=(axis+1)%3,v=(axis+2)%3,edges=[];
 records.sort((a,b)=>a.lo[axis]-b.lo[axis]||a.index-b.index);
 let steps=0,refined=false;
 // Each pair has exactly one earlier endpoint. Keep neighbours together
 // to amortize tessellation copies and local BVHs on long contact surfaces.
 for(let i=0;i<records.length;i++){
   const a=records[i];
   for(let j=i+1;j<records.length;j++){
     const b=records[j];
     if(b.lo[axis]>=a.hi[axis]-.005)break;
     if(++steps>limits.steps)error('零件包络过密。请选中目标总成，按所选分批检查。');
     if(a.hi[u]<=b.lo[u]+.005||b.hi[u]<=a.lo[u]+.005||a.hi[v]<=b.lo[v]+.005||b.hi[v]<=a.lo[v]+.005)continue;
     if(!refined&&edges.length>=Math.min(limits.pairs,120000)){
       await slabs(records,parts,signal);
       let count=0;
       for(let z=0;z<edges.length;z++){
         const e=edges[z];if(!separated(e[0],e[1]))edges[count++]=e;
       }
       edges.length=count;refined=true;check(signal);
     }
     if(refined&&separated(a,b))continue;
     if(edges.length>=limits.pairs)error('包络候选超过 18 万对，请按子装配分批检查。');
     edges.push([a,b]);
   }
   if(performance.now()-stamp>14){
     progress(Math.round(65*i/records.length),1000,{stage:'plan',count:edges.length});
     await pause();check(signal);stamp=performance.now();
   }
 }
 return {edges,screened:records.length};
}
function* chunks(edges,limits,stats){
 const ids=new Map(),geoms=new Set();
 let triangles=0,bytes=0,list=[];
 function take(){
   const idsByRow=Array.from(ids.keys()),tasks=list;
   ids.clear();geoms.clear();triangles=bytes=0;list=[];
   return {idsByRow,tasks};
 }
 for(const [a,b] of edges){
   const dims=()=>{
     let v=0,m=0;
     for(const r of a.g===b.g?[a]:[a,b])if(!geoms.has(r.g)){v+=r.tri;m+=r.bytes}
     return [v,m];
   };
   let [v,m]=dims();
   if(list.length&&(triangles+v>limits.tris||bytes+m>limits.bytes||ids.size+2>limits.instances||list.length>=limits.perBatch)){
     yield take();
     [v,m]=dims();
   }
   if(a.tri>800000||b.tri>800000||v>2400000||m>96*1048576){stats.tooLarge++;continue}
   for(const r of [a,b]){
     if(!ids.has(r.index))ids.set(r.index,ids.size);
     geoms.add(r.g);
   }
   triangles+=v;bytes+=m;
   list.push([ids.get(a.index),ids.get(b.index)]);
 }
 if(list.length)yield take();
}
export async function scanBatches(parts,{signal,progress=()=>{},chord=0,limits=defaultLimits}={}){
 const source=parts.slice(),{edges,screened}=await candidates(source,{signal,progress,limits});
 check(signal);
 const result={batch:true,pairs:[],candidates:edges.length,screened,excluded:parts.length-screened,
   batches:0,tooLarge:0,invalid:0,incomplete:0,tested:0,skipped:0,valid:0};
 const testedParts=new Set();
 let offset=0,prev=-1;
 function step(i){
   const n=Math.floor(70+920*i/Math.max(1,edges.length));
   if(n<=prev)return;
   prev=n;
   progress(n,1000,{stage:'batch',count:edges.length,round:result.batches,done:offset,hits:result.pairs.length});
 }
 for(const {idsByRow,tasks} of chunks(edges,limits,result)){
   if(result.batches>=limits.batches||result.pairs.length>=limits.results)break;
   check(signal);
   result.batches++;
   const members=idsByRow.map(i=>source[i]);
   step(offset);
   const r=await targeted(members,tasks,{signal,chord,density:edges.length>800?17:25,progress:value=>step(offset+tasks.length*value/1000)});
   check(signal);
   for(const id of r.validIds)testedParts.add(idsByRow[id]);
   result.tested+=r.tested;result.invalid+=r.invalid;result.incomplete+=r.incomplete;
   for(const pair of r.pairs){
     const [i,j]=[idsByRow[pair.a],idsByRow[pair.b]].sort((a,b)=>a-b);
     result.pairs.push({...pair,a:source[i],b:source[j]});
   }
   offset+=tasks.length;
   if(r.tested+r.invalid+r.incomplete!==tasks.length)error('候选对数量未闭合，请缩小选择范围。');
   await pause();check(signal);
 }
 result.valid=testedParts.size;
 result.truncated=offset+result.tooLarge<edges.length||result.tooLarge>0;
 result.skipped=edges.length-result.tested;
 result.pairs.sort((a,b)=>b.depth-a.depth||b.hits-a.hits||a.a.id-b.a.id||a.b.id-b.b.id);
 progress(1000,1000,{stage:'done'});
 return result;
}

export function relationship(pair){
 if(!pair.checked)return '';
 if(!Number.isFinite(pair.gap))return '未算完';
 if(!pair.gap)return '接触或相交';
 if(pair.gap<=Math.max(.001,pair.precision||0))return '贴近待核';
 return '包入待核';
}
export function incidence(list){
 const counts=new Map();
 for(const {a,b} of list)for(const p of [a,b])counts.set(p,(counts.get(p)||0)+1);
 return Array.from(counts.entries()).sort((a,b)=>b[1]-a[1]||a[0].id-b[0].id);
}
export async function checkSurfaces(pairs,{signal,progress=()=>{}}={}){
 const parts=[],records=new Map(),byPair=new Map(),edges=[];
 const limits={...defaultLimits,perBatch:180,tris:850000,bytes:36000000};
 function entry(p){
   if(!records.has(p)){records.set(p,bounds(p,parts.length));parts.push(p)}
   return records.get(p);
 }
 const facts=pairs.map(()=>null);
 const key=(i,j)=>Math.min(i,j)*120001+Math.max(i,j);
 for(let n=0;n<pairs.length;n++){
   const a=entry(pairs[n].a),b=entry(pairs[n].b);
   if(!a||!b)continue;
   edges.push([a,b]);byPair.set(key(a.index,b.index),n);
 }
 // Keep repeated members in the same worker batch, including large base parts.
 edges.sort((p,q)=>p[0].index-q[0].index||p[1].index-q[1].index);
 let done=0,k=0;const stats={tooLarge:0};
 for(const {idsByRow,tasks} of chunks(edges,limits,stats)){
   check(signal);
   if(++k>640)break;
   const members=idsByRow.map(i=>parts[i]);
   const r=await surfaceBatch(members,tasks,{signal,progress:x=>progress(done+Math.floor(tasks.length*x/1000),pairs.length)});
   if(r.facts.length!==tasks.length)throw Error('表面距离返回数量有误');
   check(signal);
   for(let j=0;j<tasks.length;j++){
     const [a,b]=tasks[j].map(i=>idsByRow[i]);
     const id=byPair.get(key(a,b));facts[id]=r.facts[j];
   }
   done+=tasks.length;
   progress(done,pairs.length);
   await pause();
 }
 check(signal);
 return pairs.map((p,i)=>({...p,checked:true,gap:null,precision:null,...facts[i]}));
}

// A diagonally placed screen or PCB can cover most of a robot's world box.
// When that happens, a second family of part-aligned slabs can reject pairs
// before building triangle trees. Never infer contact from a slab overlap.
function directions(records,parts){
 const votes=new Map();
 const delta=Math.max(1,Math.floor(records.length/900));
 for(let k=0;k<records.length;k+=delta){
   const r=records[k],m=parts[r.index].matrix.elements,p=r.g.attributes.position,i=r.g.index;
   if(!p?.getX||!m||m.length!==16)continue;
   const stride=Math.max(1,Math.floor(r.tri/80));
   const seen=new Set();
   const diff=(a,b)=>{
     const x=p.getX(a)-p.getX(b),y=p.getY(a)-p.getY(b),z=p.getZ(a)-p.getZ(b);
     return [m[0]*x+m[4]*y+m[8]*z,m[1]*x+m[5]*y+m[9]*z,m[2]*x+m[6]*y+m[10]*z];
   };
   for(let t=0;t<r.tri;t+=stride){
     const a=i?i.getX(3*t):3*t,b=i?i.getX(3*t+1):3*t+1,c=i?i.getX(3*t+2):3*t+2;
     const [x,y,z]=diff(b,a),[u,v,w]=diff(c,a);
     let n=[y*w-z*v,z*u-x*w,x*v-y*u],len=Math.hypot(...n);
     if(!Number.isFinite(len)||len<1e-13)continue;
     const biggest=Math.max(...n.map(Math.abs));
     if(biggest>len*(1-1e-12))continue;
     if(n.some(q=>q===-biggest))len=-len;
     n=n.map(q=>q/len);
     const name=n.map(q=>Math.round(q*250)).join('/');
     if(seen.has(name))continue;
     seen.add(name);
     const v0=votes.get(name)||{n,count:0};v0.count++;votes.set(name,v0);
   }
 }
 const basis=[];
 for(const {n} of Array.from(votes.values()).sort((a,b)=>b.count-a.count)){
   if(basis.every(w=>Math.abs(w[0]*n[0]+w[1]*n[1]+w[2]*n[2])<.985))basis.push(n);
   if(basis.length===5)break;
 }
 return basis;
}
async function slabs(records,parts,signal){
 const axes=directions(records,parts),cache=new Map();
 if(!axes.length)return;
 let stamp=performance.now();
 for(const r of records){
   const m=parts[r.index].matrix?.elements,p=r.g.attributes.position;
   if(!p?.getX||!m||m.length!==16)continue;
   const key=m.slice(0,12).join(',');
   const last=cache.get(r.g);
   const limits=last?.key===key?last.limits:axes.map(([a,b,c])=>{
     const x=m[0]*a+m[1]*b+m[2]*c,y=m[4]*a+m[5]*b+m[6]*c,z=m[8]*a+m[9]*b+m[10]*c;
     let lo=Infinity,hi=-Infinity;
     for(let j=0;j<p.count;j++){
       const v=x*p.getX(j)+y*p.getY(j)+z*p.getZ(j);
       lo=Math.min(lo,v);hi=Math.max(hi,v);
     }
     return [lo,hi];
   });
   cache.set(r.g,{key,limits});
   r.slabs=limits.map(([lo,hi],i)=>{
     const [a,b,c]=axes[i],t=a*m[12]+b*m[13]+c*m[14];
     // Outward rounding only. The additional test never reuses the minimum
     // thickness rule, as the primary sample axis may be oblique to a slab.
     const extra=Math.max(1e-6,Math.max(Math.abs(t),Math.abs(lo),Math.abs(hi))*1e-12);
     return [lo+t-extra,hi+t+extra];
   });
   if(performance.now()-stamp>14){await pause();check(signal);stamp=performance.now()}
 }
}
function separated(a,b){
 if(!a.slabs||!b.slabs)return false;
 for(let i=0;i<a.slabs.length;i++)if(a.slabs[i][0]>b.slabs[i][1]||a.slabs[i][1]<b.slabs[i][0])return true;
 return false;
}
