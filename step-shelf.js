// Single in-memory lease for the exact File object whose selected branch is
// open. A newly chosen file must always be indexed again, even for a matching
// name, size, timestamp or saved selection.
export function catalogueLease(ttl=90000){
 let active=null,timer=null;
 function take(file){
   const v=active;
   if(!v)return;
   clearTimeout(timer);timer=null;active=null;v.worker.onerror=null;
   if(file===v.file&&performance.now()-v.t<ttl)return v;
   v.worker.terminate();
 }
 function drop(){take(null)}
 function keep(file,worker,catalog){
   drop();worker.onmessage=null;worker.onerror=drop;
   active={file,worker,catalog,t:performance.now()};
   timer=setTimeout(drop,ttl);
 }
 function change(file){if(active&&active.file!==file)drop()}
 return {take,keep,drop,change};
}
export const shelf=catalogueLease();
export function quickGroupKey(rows,picks){
 // Only exact, non-empty contiguous sibling occurrences can step sideways.
 if(!picks?.length||picks.at(-1)-picks[0]+1!==picks.length)return null;
 const matches=rows.filter(r=>r.lo===picks[0]&&r.hi===picks.at(-1)+1);
 for(const current of matches){
   const peers=rows.filter(r=>r.parent===current.parent&&r.hi>r.lo);
   const index=peers.indexOf(current);
   if(index>=0&&peers.length>1)return {index,length:peers.length,previous:peers[index-1],next:peers[index+1]};
 }
 return null;
}
