import {Mesh} from './vendor/three/build/three.module.js';

// Extremely narrow seam triangles may intersect a ray while their barycentric
// denominator rounds to zero. The bundled raycaster then tries to dot a null
// interpolated vertex normal. Retry the same positions, indices, draw range,
// material sides and transforms without interpolated normals. Face normals
// are still computed from the three vertices. The original mesh is untouched.
export function pickMeshSafe(raycaster,mesh) {
  try{return raycaster.intersectObject(mesh,false);}
  catch(error){
    const source=mesh?.geometry;
    if(!(error instanceof TypeError)||!source?.attributes?.normal||mesh.isSkinnedMesh||mesh.isInstancedMesh)throw error;
    const geometry=Object.create(source);
    geometry.attributes={...source.attributes};
    delete geometry.attributes.normal;
    const proxy=new Mesh(geometry,mesh.material);
    proxy.layers.mask=mesh.layers.mask;
    proxy.matrixWorld.copy(mesh.matrixWorld);
    proxy.morphTargetInfluences=mesh.morphTargetInfluences;
    const hits=raycaster.intersectObject(proxy,false);
    for(const h of hits)h.object=mesh;
    return hits;
  }
}
