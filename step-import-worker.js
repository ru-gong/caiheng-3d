/* Runs STEP parsing and tessellation off the UI thread. All assets are local. */
importScripts('./vendor/occt/occt-import-js.js');

function isTriples(values) {
  return (Array.isArray(values) || ArrayBuffer.isView(values)) && values.length % 3 === 0;
}

// OCCT can emit empty records for STEP items without tessellated faces.
// The tree uses indices into the original list and may reuse a mesh many times.
function remapTree(node, mapping) {
  if (!node) return node;
  const meshes = [];
  for (const old of node.meshes || []) {
    if (!Number.isInteger(old) || old < 0 || old >= mapping.length)
      throw new Error('STEP 组件引用的网格不存在。');
    if (mapping[old] !== -1) meshes.push(mapping[old]);
  }
  return { ...node, meshes, children:(node.children || []).map(child => remapTree(child, mapping)) };
}

self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ type:'progress', message:'正在准备本地 STEP 解析器…' });
    const occt = await occtimportjs({
      locateFile: name => new URL('./vendor/occt/' + name, self.location.href).href,
      print: () => {},
      printErr: () => {}
    });
    self.postMessage({ type:'progress', message:'正在解析 STP 并生成三维网格，大型装配可能需要较长时间…' });
    const result = occt.ReadStepFile(new Uint8Array(data.buffer), {
      linearUnit:'millimeter',
      linearDeflectionType:'bounding_box_ratio',
      linearDeflection:data.detail?0.00025:0.001,
      angularDeflection:data.detail?0.16:0.32
    });
    if (!result.success || !result.meshes?.length) throw new Error('文件中未读取到可显示的 STEP 几何，请确认文件完整且为 STP/STEP 格式。');
    self.postMessage({ type:'progress', message:'正在整理组件与显示数据…' });
    const transfer = [], meshes = [];
    const originalCount = result.meshes.length;
    const mapping = new Int32Array(originalCount).fill(-1);
    for (const [old, mesh] of result.meshes.entries()) {
      const xyz = mesh?.attributes?.position?.array, faces = mesh?.index?.array;
      if (!isTriples(xyz) || !isTriples(faces))
        throw new Error('模型中包含不完整的三角网格。');
      // OCCT provides indices for all tessellated shapes. Only two empty
      // lists together confirm that an entry is an empty placeholder.
      if (!xyz.length && !faces.length) continue;
      if (!xyz.length || !faces.length) throw new Error('模型中包含不完整的三角网格。');
      for (const value of xyz)
        if (!Number.isFinite(value) || !Number.isFinite(Math.fround(value))) throw new Error('模型坐标无效。');
      const positions = new Float32Array(xyz);
      const count = positions.length/3;
      // Validate before converting: Uint32Array would silently truncate or wrap.
      for (const value of faces)
        if (!Number.isInteger(value) || value < 0 || value >= count) throw new Error('模型网格索引无效。');
      const indices = new Uint32Array(faces);
      const n = mesh.attributes.normal?.array;
      let normals = n?.length === xyz.length ? new Float32Array(n) : null;
      if (normals && !normals.every(Number.isFinite)) normals = null; // recompute in createStepScene
      transfer.push(positions.buffer, indices.buffer);
      if (normals) transfer.push(normals.buffer);
      mapping[old] = meshes.length;
      meshes.push({ name:mesh.name, color:mesh.color, positions, normals, indices });
    }
    if (!meshes.length) throw new Error('STEP 中没有可显示的三角面。请确认导出时包含实体或曲面。');
    const root = remapTree(result.root, mapping);
    self.postMessage({ type:'result', root, meshes, originalCount, skipped:originalCount - meshes.length }, transfer);
  } catch (error) {
    self.postMessage({ type:'error', message: error instanceof Error ? error.message : 'STP 解析失败。' });
  }
};
