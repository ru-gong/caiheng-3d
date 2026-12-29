// A quick inventory of simple Part 21 entity records, before tessellation.
// Counts are hints about representation, never a BOM or a solid-validity test.
export function inventoryStep(bytes) {
 const totals={solid:0,open:0,closed:0,surfaces:0,assembly:0};
 const tags={MANIFOLD_SOLID_BREP:'solid',BREP_WITH_VOIDS:'solid',FACETED_BREP:'solid',
  CLOSED_SHELL:'closed',OPEN_SHELL:'open',SHELL_BASED_SURFACE_MODEL:'surfaces',
  NEXT_ASSEMBLY_USAGE_OCCURRENCE:'assembly'};
 const l=bytes.length,text=new TextDecoder('ascii');
 for(let i=0;i<l;i++){
   const c=bytes[i];
   if(c===39){while(++i<l){if(bytes[i]===39){if(bytes[i+1]===39){i++;continue}break}}continue}
   if(c===47&&bytes[i+1]===42){i++;while(++i<l&&!(bytes[i]===42&&bytes[i+1]===47)){}i++;continue}
   if(c!==61)continue;
   let a=i+1;
   while(bytes[a]<=32)a++;
   const first=bytes[a]&223;
   if(first!==77&&first!==66&&first!==70&&first!==67&&first!==79&&first!==83&&first!==78)continue;
   let b=a;
   while(b<l&&(bytes[b]===95||(bytes[b]&223)>=65&&(bytes[b]&223)<=90))b++;
   if(b-a<10||b-a>42)continue;
   const key=tags[text.decode(bytes.subarray(a,b)).toUpperCase()];
   if(key)totals[key]++;
   i=b-1;
 }
 return totals;
}
