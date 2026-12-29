import * as THREE from './vendor/three/build/three.module.js';

export function readStep(buffer, { detail=false, signal, onProgress = () => {}, timeoutMs = 30*60*1000 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('已取消导入', 'AbortError'));
    const worker = new Worker(new URL('./step-import-worker.js', import.meta.url));
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      worker.terminate();
      if (error) reject(error); else resolve(result);
    };
    const abort = () => finish(new DOMException('已取消导入', 'AbortError'));
    const timer = setTimeout(() => finish(new Error('解析时间过长，已停止。可以重新导入，或先将大型装配拆分为较小的 STEP 文件。')), timeoutMs);
    signal?.addEventListener('abort', abort, { once:true });
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') onProgress(data.message);
      else if (data.type === 'error') finish(new Error(data.message));
      else if (data.type === 'result') finish(null, data);
    };
    worker.onerror = event => {
      event.preventDefault();
      finish(new Error('本地 STEP 解析器运行失败，请检查前端依赖是否完整，或尝试较小的 STP 文件。'));
    };
    worker.onmessageerror = () => finish(new Error('无法接收解析结果，请重新导入。'));
    try { worker.postMessage({ buffer,detail }, [buffer]); }
    catch (error) { finish(error); }
  });
}

export function createStepScene(result) {
  if (!result.meshes?.length) throw new Error('STEP 文件中没有可显示的零件。');
  const root = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color:0xbac2cc, metalness:.25, roughness:.55, side:THREE.DoubleSide });
  const geometries = new Map(), used = new Set();
  const addMesh = (index, parent, fallback) => {
    const source = result.meshes[index];
    if (!source) throw new Error('STEP 组件引用的网格不存在。');
    let geometry = geometries.get(index);
    if (!geometry) {
      geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(source.positions,3));
      geometry.setIndex(new THREE.BufferAttribute(source.indices,1));
      if (source.normals?.length === source.positions.length)
        geometry.setAttribute('normal', new THREE.BufferAttribute(source.normals,3));
      else geometry.computeVertexNormals();
      geometries.set(index, geometry);
    }
    const mesh = new THREE.Mesh(geometry, material);
    const sourceName = typeof source.name === 'string' ? source.name.trim() : '';
    const generic = /^(SOLID|SHELL|COMPOUND|MANIFOLD_SOLID_BREP|NONE|BODY|PART)([\s_#-]*\d+)?$/i.test(sourceName);
    const tint = parent.userData.instanceColor || source.color;
    if (tint?.length >= 3) mesh.userData.sourceColor = tint.slice(0,3);
    if (source.cad) mesh.userData.cad=source.cad;
    if(result.native)mesh.userData.prototypeNumber=index;
    mesh.name = (!generic && sourceName) || fallback || sourceName || '零件_' + (index+1);
    parent.add(mesh);
    used.add(index);
  };
  const addNode = (node, parent) => {
    const group = new THREE.Group(); group.name = node.name || '';
    if(node.matrix){
      const a=node.matrix;
      if(!Array.isArray(a)||a.length!==16||!a.every(Number.isFinite)||a[3]!==0||a[7]!==0||a[11]!==0||a[15]!==1)
        throw Error('装配位置数据有误。');
      group.matrix.fromArray(a);
      if(Math.abs(Math.abs(group.matrix.determinant())-1)>1e-6)throw Error('装配坐标不是刚体变换。');
      group.matrixAutoUpdate=false;
    }
    if(node.color?.length===3)group.userData.instanceColor=node.color;
    parent.add(group);
    const indices = node.meshes || [];
    let solid=0,surface=0;
    indices.forEach((index, ordinal) => {
      const kind=result.meshes[index]?.cad?.kind;
      const suffix=kind==='surface'?'曲面 '+(++surface):'实体 '+(kind?++solid:ordinal+1);
      addMesh(index,group,(node.name || '组件')+(indices.length>1?' / '+suffix:''));
    });
    for (const child of node.children || []) addNode(child,group);
  };
  try {
    if (result.root) addNode(result.root,root);
    result.meshes.forEach((_, index) => { if (!used.has(index)) addMesh(index,root,''); });
    return root;
  } catch (error) {
    for (const geometry of geometries.values()) geometry.dispose();
    material.dispose();
    throw error;
  }
}

export function validateGlb(buffer) {
  const view = new DataView(buffer);
  if (buffer.byteLength < 20 || view.getUint32(0,true) !== 0x46546c67 || view.getUint32(4,true) !== 2)
    throw new Error('文件不是有效的 GLB 2.0 模型。');
  const length = view.getUint32(8,true), jsonLength = view.getUint32(12,true);
  if (length !== buffer.byteLength || 20+jsonLength > length || view.getUint32(16,true) !== 0x4e4f534a)
    throw new Error('GLB 文件不完整或格式错误。');
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,jsonLength)));
  for (const item of [...(json.buffers || []), ...(json.images || [])]) {
    if (item.uri && !item.uri.startsWith('data:'))
      throw new Error('此 GLB 引用了外部文件，请先导出为资源完整内嵌的 GLB，再离线导入。');
  }
}

export function disposeModel(root) {
  if (!root) return;
  const geometries = new Set(), materials = new Set(), textures = new Set();
  root.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);
    for (const material of [object.material].flat().filter(Boolean)) {
      materials.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  for (const texture of textures) texture.dispose();
}

// A glTF primitive may index just one product in an accessor shared with
// the rest of an assembly. Normalize the part before computing *any* box,
// profile, overlap, handoff or cost so sibling vertices cannot distort them.
export function referencedGeometry(g){
 const p=g.getAttribute('position'),index=g.index;
 if(!p||p.itemSize!==3||!Number.isInteger(p.count)||p.count<3)throw Error('GLB 顶点数据不完整。');
 const length=index?.count??p.count;
 const start=g.drawRange?.start||0,end=Math.min(length,start+(g.drawRange?.count??Infinity));
 if(!Number.isInteger(start)||start<0||!Number.isInteger(end)||start>=end||(end-start)%3)throw Error('GLB 三角形范围无效。');
 const range=start!==0||end!==length;
 const convert=p.isInterleavedBufferAttribute||p.normalized||p.isFloat16BufferAttribute;
 if(!range&&!index&&!convert){g.computeBoundingBox();return g}
 const id=index?new Int32Array(p.count).fill(-1):null;
 let n=0;
 if(index){
   for(let k=start;k<end;k++){
     const i=index.getX(k);
     if(i<0||i>=p.count||!Number.isInteger(i))throw Error('GLB 网格存在越界顶点。');
     if(id[i]===-1)id[i]=n++;
   }
 }else n=end-start;
 if(!range&&!convert&&n===p.count){g.computeBoundingBox();return g}
 const piece=new THREE.BufferGeometry();
 const pos=new Float32Array(n*3),normal=g.getAttribute('normal');
 const norm=normal&&normal.itemSize===3&&normal.count===p.count?new Float32Array(n*3):null;
 const target=index?(n<=65535?new Uint16Array(end-start):new Uint32Array(end-start)):null;
 const tmp=new THREE.Vector3();
 let copied=0;
 for(let k=start;k<end;k++){
   const i=index?index.getX(k):k,j=id?id[i]:k-start;
   if(target)target[k-start]=j;
   if(j!==copied)continue;
   tmp.fromBufferAttribute(p,i).toArray(pos,3*j);
   if(norm)tmp.fromBufferAttribute(normal,i).toArray(norm,3*j);
   copied++;
 }
 if(copied!==n)throw Error('GLB 顶点映射不完整。');
 piece.setAttribute('position',new THREE.BufferAttribute(pos,3));
 if(target)piece.setIndex(new THREE.BufferAttribute(target,1));
 if(norm)piece.setAttribute('normal',new THREE.BufferAttribute(norm,3));
 piece.computeBoundingBox();
 return piece;
}
