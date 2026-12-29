import {measureMesh} from './procurement-geometry.js';

// Ignore one invalid mesh without losing the other rows of a batch.
export function measureBatch(items) {
 return items.map(item => {
  try {
   const {problem, volume, degenerate} = measureMesh(item);
   return {volume:volume===null?null:volume/1000, problem, degenerate};
  } catch {
   return {volume:null, problem:'网格数据异常', degenerate:0};
  }
 });
}
if (typeof self!=='undefined' && typeof document==='undefined') {
 self.onmessage=({data})=>self.postMessage(measureBatch(data));
}
