import {makeTree} from './pick-tree.js';
onmessage=({data})=>{
 try{
  const tree=makeTree(data.p,data.idx);
  postMessage(tree,tree?[tree.order.buffer,tree.boxes.buffer]:[]);
 }catch{postMessage(null)}
};
