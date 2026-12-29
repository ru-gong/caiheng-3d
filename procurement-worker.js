import {extrusion} from './extrusion-engine.js';
import {measureMesh,silhouette} from './procurement-geometry.js';
self.onmessage=({data:{task,items,normal,volume}})=>{
  try {
    if (task==='measure') self.postMessage({results:items.map(measureMesh)});
    else if (task==='project') self.postMessage({result:silhouette(items,normal)});
    else if (task==='profile-auto') self.postMessage({result:extrusion(items,null,volume)});
    else if (task==='profile') self.postMessage({result:extrusion(items,normal,volume)});
    else throw Error('未知测算请求');
  } catch(e) { self.postMessage({error:e.message || '计算失败，请缩小所选范围'}); }
};
