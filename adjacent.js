import {checkSurfaces} from './interference-batches.js';

// Bounds can reject a pair but never supply a reported surface distance.
export function boxSeparation(a,b){
 const d=k=>Math.max(a.min[k]-b.max[k],b.min[k]-a.max[k],0);
 return Math.hypot(d('x'),d('y'),d('z'));
}
export function candidateOK(p){
 const g=p?.mesh?.geometry,c=p?.cad,b=p?.box;
 if(!g||!b||p.original&&p.original.quality!=='closed'||c&&(c.kind!=='solid'||c.missing||c.faces===0))return false;
 if(g.isInstancedBufferGeometry||p.mesh.isSkinnedMesh||p.mesh.isInstancedMesh||g.morphAttributes?.position?.length)return false;
 if(g.drawRange?.start||g.drawRange?.count<(g.index?.count??g.attributes?.position?.count))return false;
 return ['x','y','z'].every(k=>Number.isFinite(b.max[k]-b.min[k])&&b.max[k]>b.min[k]);
}
export function planNearby(a,parts,limit,{visible=false}={}){
 if(!candidateOK(a))throw Error('请选择完整的三维零件。曲面或占位件可选两件后按 J 单独测距。');
 if(!Number.isFinite(limit)||limit<0||limit>10000)throw Error('请输入 0 到 10000 mm 之间的搜索距离。');
 const pairs=[];let excluded=0,hidden=0,pruned=0;
 for(const b of parts){
   if(b===a||b.id===a.id)continue;
   if(visible&&!b.mesh?.visible){hidden++;continue}
   if(!candidateOK(b)){excluded++;continue}
   const bound=boxSeparation(a.box,b.box);
   if(bound>limit+1e-6){pruned++;continue}
   pairs.push({a,b,bound});
 }
 pairs.sort((x,y)=>x.bound-y.bound||x.b.id-y.b.id);
 return {pairs,hidden,excluded,pruned};
}

export async function findNearby(a,parts,limit,{visible=false,signal,progress=()=>{},check=checkSurfaces}={}){
 const {pairs,hidden,excluded,pruned}=planNearby(a,parts,limit,{visible});
 const rows=[],unknown=[];
 const total=pairs.length;
 let outside=0;
 const cancelled=()=>{if(signal?.aborted)throw new DOMException('已取消查找','AbortError')};
 cancelled();
 // Chunk the requests so progress and cancellation also work in crowded assemblies.
 const end=Math.min(total,512);
 for(let start=0;start<end;start+=32){
   cancelled();
   const batch=pairs.slice(start,Math.min(start+32,end));
   progress(start,total);
   const hits=await check(batch,{signal,progress:n=>progress(start+n,total)});
   cancelled();
   if(hits.length!==batch.length)throw Error('返回零件数不一致，请重新查找。');
   for(const r of hits){
    if(!Number.isFinite(r.gap)||r.gap<0||![r.pointA,r.pointB].every(p=>p?.length===3&&p.every(Number.isFinite))){
      unknown.push(r.b);continue;
    }
    if(r.gap>limit+1e-8){outside++;continue}
    rows.push(r);
   }
   progress(start+batch.length,total);
 }
 rows.sort((x,y)=>x.gap-y.gap||x.b.id-y.b.id);
 return {rows,unknown,excluded,hidden,total,pruned,outside,pending:total-end,limit,visible};
}
