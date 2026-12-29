// Names help find repeated instances; they are not a BOM identity.
const cache=new WeakMap();
export function pickShortcuts(ordered,byQuantity=false){
 if(!ordered?.length)return [];
 let top=cache.get(ordered);
 if(!top){
   const largest=[],frequent=[],seen=new Set();
   for(const part of ordered){
     const group=part.siblings||part;
     if(seen.has(group))continue;
     seen.add(group);
     if(largest.length<5)largest.push(part);
     const size=part.siblings?.length||1;
     const pos=frequent.findIndex(q=>size>(q.siblings?.length||1));
     if(pos!==-1)frequent.splice(pos,0,part);
     else if(frequent.length<5)frequent.push(part);
     if(frequent.length>5)frequent.pop();
   }
   top={largest,frequent};
   cache.set(ordered,top);
 }
 return byQuantity?top.frequent:top.largest;
}

