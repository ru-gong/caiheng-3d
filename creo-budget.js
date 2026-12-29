
// The same queue is used for preview coverage and actual transfer. Keep
// references to eligible small previews only, never copies of dense arrays.
// Under pressure prefer the greatest reduction of whichever limit is binding.
function queue(by){
 const heap=[];
 const higher=(a,b)=>a[by]>b[by] || (a[by]===b[by] && a.order<b.order);
 function add(row){
  let i=heap.length;
  while(i>0){
   const parent=(i-1)>>1;
   if(!higher(row,heap[parent]))break;
   heap[i]=heap[parent];i=parent;
  }
  heap[i]=row;
 }
 function take(){
  while(heap.length){
   const row=heap[0],tail=heap.pop();
   if(heap.length){
    let i=0;
    while(i*2+1<heap.length){
     let child=i*2+1;
     if(child+1<heap.length && higher(heap[child+1],heap[child]))child++;
     if(!higher(heap[child],tail))break;
     heap[i]=heap[child];i=child;
    }
    heap[i]=tail;
   }
   if(!row.used)return row;
  }
  return null;
 }
 return {add,take};
}
export function transferBudget(maxUnique,maxInstances){
 const distinct=queue('unique'),instances=queue('total');
 let unique=0,total=0,order=0,failed=false;
 return {stage(triangles,n,reduction=0,payload=null){
  if(failed)return null;
  if(!Number.isSafeInteger(triangles) || !Number.isSafeInteger(n) || triangles<=0 || n<=0 ||
     !Number.isSafeInteger(reduction) || reduction<0 || reduction>=triangles || !Number.isSafeInteger(triangles*n))
   throw Error('三角面数量无效，请核对原件。');
  unique+=triangles;total+=triangles*n;
  if(reduction && n>1 && payload){
   const row={unique:reduction,total:reduction*n,payload,order:order++};
   distinct.add(row);instances.add(row);
  }
  const swaps=[];
  while(unique>maxUnique || total>maxInstances){
   const row=unique>maxUnique?distinct.take():instances.take();
   if(!row){failed=true;return null}
   row.used=true;
   unique-=row.unique;total-=row.total;swaps.push(row.payload);
  }
  return swaps;
 }};
}
export function backupQuality(data,small){
 const a=data?.solid,b=small?.solid;
 if(!a || a.coarse || !b?.coarse || !(a.surfaceCount>0 && a.curveCount>0) ||
    b.surfaceCount!==a.surfaceCount || b.curveCount!==a.curveCount ||
    b.agreement!==a.agreement || !!a.mixed!==!!b.mixed || small.triangles>=data.triangles ||
    !(small.faces instanceof Float32Array) || !(small.triangles>0) || small.faces.length!==small.triangles*9)return false;
 const historical=Math.max(a.volumeError??0,a.areaError??0,b.volumeError??0,b.areaError??0);
 return historical<=.005 && a.mm3>0 && a.mm2>0 &&
   Math.abs(b.mm3/a.mm3-1)<.001 && Math.abs(b.mm2/a.mm2-1)<.001;
}

