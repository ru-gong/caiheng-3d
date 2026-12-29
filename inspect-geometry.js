import {pickMeshSafe} from './inspect-ray.js';
import {
  Box3, DoubleSide, Matrix3, Mesh, MeshBasicMaterial, Plane, Raycaster, ShapeUtils,
  Vector2, Vector3
} from './vendor/three/build/three.module.js';

const EPS = 1e-9;
const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const unit = (v) => v.clone().normalize();
const degrees = (rad) => rad * 180 / Math.PI;

// Plane-local U/V are orthonormal. Axis-aligned cuts use Y/Z, X/Z or X/Y.
export function planeBasis(normal) {
  const n = unit(normal);
  const u = Math.abs(n.x) > .9 ? V(0, 1, 0) : V(1, 0, 0);
  u.addScaledVector(n, -u.dot(n)).normalize();
  return {u, v: V().crossVectors(n, u), n};
}

export function boxAlong(box, n) {
  const center = box.getCenter(V());
  const half = box.getSize(V()).multiplyScalar(.5);
  const radius = Math.abs(n.x) * half.x + Math.abs(n.y) * half.y + Math.abs(n.z) * half.z;
  return {center, radius, middle: center.dot(n)};
}

export function circumcircle(a, b, c) {
  const u = b.clone().sub(a), v = c.clone().sub(a);
  const cross = V().crossVectors(u, v);
  const norm2 = cross.lengthSq();
  if (Math.min(u.lengthSq(), v.lengthSq(), c.distanceToSquared(b)) < EPS * EPS ||
      norm2 < 1e-10 * u.lengthSq() * v.lengthSq()) return null;
  const center = V().crossVectors(v, cross).multiplyScalar(u.lengthSq())
    .addScaledVector(V().crossVectors(cross, u), v.lengthSq())
    .multiplyScalar(.5 / norm2).add(a);
  const radius = center.distanceTo(a);
  if (!(radius > EPS && Number.isFinite(radius))) return null;
  const normal = unit(cross);
  const radial = unit(a.clone().sub(center));
  return {center, radius, normal, radial, tangent: V().crossVectors(normal, radial)};
}

export function pointAngle(a, vertex, c) {
  const u = a.clone().sub(vertex), v = c.clone().sub(vertex);
  if (u.lengthSq() < EPS * EPS || v.lengthSq() < EPS * EPS) return null;
  return degrees(Math.atan2(V().crossVectors(u, v).length(), u.dot(v)));
}

export function faceNormal(hit) {
  if (!hit?.face || !hit.object?.matrixWorld) return null;
  const n = hit.face.normal.clone().applyNormalMatrix(new Matrix3().getNormalMatrix(hit.object.matrixWorld));
  return n.lengthSq() > .99 ? n : null;
}

export function planeGap(point, anchor, normal) {
  const n = unit(normal);
  const distance = point.clone().sub(anchor).dot(n);
  return {foot: point.clone().addScaledVector(n, -distance), distance: Math.abs(distance)};
}

// A dedicated double-sided probe sees the opposite wall even when its face is
// normally culled. Never mutate the model's display material or clipping state.
const probe = new Mesh(undefined, new MeshBasicMaterial({side: DoubleSide}));
export function wallThickness(hit, eye) {
  const normal = faceNormal(hit);
  const mesh = hit?.object;
  if (!normal || !mesh?.geometry || mesh.isInstancedMesh) return null;
  const rayDirection = hit.point.clone().sub(eye).normalize();
  if (normal.dot(rayDirection) < 0) normal.negate();
  if (Math.abs(normal.dot(rayDirection)) < 1e-6) return null;
  const geometry = mesh.geometry;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  const size = geometry.boundingSphere.radius * mesh.matrixWorld.getMaxScaleOnAxis();
  const epsilon = Math.max(1e-7, size * 1e-8);
  const ray = new Raycaster(hit.point, normal, epsilon, size * 2.01);
  probe.geometry = geometry;
  probe.matrixWorld.copy(mesh.matrixWorld);
  const hits = pickMeshSafe(ray,probe);
  probe.geometry = null;
  const opposite = hits.find(i => i.faceIndex !== hit.faceIndex && i.distance > epsilon);
  if (!opposite) return null;
  const exit = faceNormal(opposite);
  const slope = exit ? degrees(Math.acos(Math.min(1, Math.abs(exit.dot(normal))))) : null;
  return {end: opposite.point.clone(), distance: opposite.distance, slope};
}

// Compact streaming cutter. Evaluate the world plane in mesh coordinates, so
// triangles wholly above/below the plane cost neither allocations nor transforms.
function cutMesh(geometry, matrix, frame, tolerance) {
  const {n, u, v, origin} = frame, m = matrix.elements;
  const attr = geometry.getAttribute('position'), idx = geometry.index;
  const coords = !attr.isInterleavedBufferAttribute && !attr.normalized && attr.itemSize === 3 ? attr.array : null;
  const faces = idx?.array;
  const end = Math.floor((idx ? idx.count : attr.count) / 3) * 3;
  function projection(axis) {
    const {x, y, z} = axis;
    return [m[0]*x+m[1]*y+m[2]*z, m[4]*x+m[5]*y+m[6]*z, m[8]*x+m[9]*y+m[10]*z,
      (m[12]-origin.x)*x+(m[13]-origin.y)*y+(m[14]-origin.z)*z];
  }
  const [nx, ny, nz, nd] = projection(n);
  const [ux, uy, uz, ud] = projection(u);
  const [vx, vy, vz, vd] = projection(v);
  const nodes = [], bins = new Map(), edges = new Map();
  const gap = tolerance * 2, gapSq = gap * gap;
  function node(x, y, z) {
    const px = ux*x+uy*y+uz*z+ud, py = vx*x+vy*y+vz*z+vd;
    const bx = Math.floor(px/gap), by = Math.floor(py/gap);
    // Iterate small integer offsets so huge world coordinates cannot stall a
    // counter above Number.MAX_SAFE_INTEGER.
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const bucket = bins.get((bx+i) + ',' + (by+j));
      if (bucket) for (const id of bucket) {
        const p = nodes[id];
        if ((p.x-px)**2 + (p.y-py)**2 <= gapSq) return id;
      }
    }
    const id = nodes.length, key = bx + ',' + by;
    nodes.push(new Vector2(px, py));
    if (!bins.has(key)) bins.set(key, []);
    bins.get(key).push(id);
    return id;
  }
  // The profile axis must lie in the cut side faces. Measure against the
  // actual triangle plane, including reflected or non-uniform transforms.
  function lean(ax,ay,az,bx,by,bz,cx,cy,cz) {
    const a=bx-ax,b=by-ay,c=bz-az,d=cx-ax,e=cy-ay,f=cz-az;
    const x=ux*a+uy*b+uz*c,y=vx*a+vy*b+vz*c,z=nx*a+ny*b+nz*c;
    const X=ux*d+uy*e+uz*f,Y=vx*d+vy*e+vz*f,Z=nx*d+ny*e+nz*f;
    const n=x*Y-y*X;
    return Math.abs(n)/Math.hypot(n,y*Z-z*Y,z*X-x*Z);
  }
  function link(a, b, kind, slant) {
    if (a === b) return;
    const key = a < b ? a + ':' + b : b + ':' + a;
    let edge = edges.get(key);
    if (!edge) { edge = {a, b, flags:0, sideCount:0}; edges.set(key, edge); }
    // A coplanar face contributes only its boundary, not triangulation diagonals.
    if (kind === 8) edge.flags ^= 8;
    else {
      edge.flags |= kind;
      if(Number.isFinite(slant)) edge.slant=Math.max(edge.slant||0,slant);
      if (kind === 2 || kind === 4) edge.sideCount++;
    }
  }
  const crossing = (a, b, c, d, e, f, p, q) => {
    const t = p / (p - q);
    return node(a + (d-a)*t, b + (e-b)*t, c + (f-c)*t);
  };
  let start = 0;
  function step(limit) {
    const stop = Math.min(end, start + limit * 3);
    for (let i = start; i < stop; i += 3) {
      const a = faces ? faces[i] : i, b = faces ? faces[i+1] : i+1, c = faces ? faces[i+2] : i+2;
      const ax = coords ? coords[3*a] : attr.getX(a), ay = coords ? coords[3*a+1] : attr.getY(a), az = coords ? coords[3*a+2] : attr.getZ(a);
      const bx = coords ? coords[3*b] : attr.getX(b), by = coords ? coords[3*b+1] : attr.getY(b), bz = coords ? coords[3*b+2] : attr.getZ(b);
      const cx = coords ? coords[3*c] : attr.getX(c), cy = coords ? coords[3*c+1] : attr.getY(c), cz = coords ? coords[3*c+2] : attr.getZ(c);
      let da = nx*ax+ny*ay+nz*az+nd, db = nx*bx+ny*by+nz*bz+nd, dc = nx*cx+ny*cy+nz*cz+nd;
      if ((da > tolerance && db > tolerance && dc > tolerance) ||
          (da < -tolerance && db < -tolerance && dc < -tolerance)) continue;
      if (Math.abs(da) <= tolerance) da = 0;
      if (Math.abs(db) <= tolerance) db = 0;
      if (Math.abs(dc) <= tolerance) dc = 0;
      const on = (da === 0) + (db === 0) + (dc === 0);
      if (on === 3) {
        const x = node(ax,ay,az), y = node(bx,by,bz), z = node(cx,cy,cz);
        link(x,y,8); link(y,z,8); link(z,x,8);
      } else if (on === 2) {
        const side = da + db + dc > 0 ? 2 : 4;
        const tilt=lean(ax,ay,az,bx,by,bz,cx,cy,cz);
        if (da) link(node(bx,by,bz),node(cx,cy,cz),side,tilt);
        else if (db) link(node(cx,cy,cz),node(ax,ay,az),side,tilt);
        else link(node(ax,ay,az),node(bx,by,bz),side,tilt);
      } else {
        let first = -1, last = -1;
        if (!da) first = node(ax,ay,az);
        else if (!db) first = node(bx,by,bz);
        else if (!dc) first = node(cx,cy,cz);
        if (da*db < 0) {
          const id = crossing(ax,ay,az,bx,by,bz,da,db);
          if (first < 0) first = id; else last = id;
        }
        if (db*dc < 0) {
          const id = crossing(bx,by,bz,cx,cy,cz,db,dc);
          if (first < 0) first = id; else last = id;
        }
        if (dc*da < 0) last = crossing(cx,cy,cz,ax,ay,az,dc,da);
        if (first >= 0 && last >= 0) link(first,last,1,lean(ax,ay,az,bx,by,bz,cx,cy,cz));
      }
    }
    start = stop;
    return start >= end;
  }
  return {step, edges, nodes};
}

function containsPoint(ring, p) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x-a.x)*(p.y-a.y)/(b.y-a.y) + a.x)
      inside = !inside;
  }
  return inside;
}

function fitRing(points,frame,part) {
  if (points.length<12 || points.length>50000) return null;
  const ring=[];
  // Tessellation diagonals split chords into collinear segments. Keep their
  // endpoints only, otherwise a faceted bore looks smaller at every midpoint.
  for (let i=0;i<points.length;i++) {
    const p=points[(i+points.length-1)%points.length],q=points[i],r=points[(i+1)%points.length];
    const dx=q.x-p.x,dy=q.y-p.y,ex=r.x-q.x,ey=r.y-q.y;
    const cross=dx*ey-dy*ex;
    if (Math.abs(cross)>.0001*Math.sqrt((dx*dx+dy*dy)*(ex*ex+ey*ey))) ring.push(q);
  }
  if (ring.length<12) return null;
  const a=ring[0];
  let b=a,c=a,span=0,height=0;
  for (const p of ring) {
    const d=p.distanceToSquared(a);
    if (d>span) {span=d;b=p;}
  }
  for (const p of ring) {
    const d=Math.abs((b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x));
    if (d>height) {height=d;c=p;}
  }
  if (height<span*.15) return null;
  const world=p=>frame.origin.clone().addScaledVector(frame.u,p.x).addScaledVector(frame.v,p.y);
  const samples=[a,b,c].map(world);
  const circle=circumcircle(...samples);
  if (!circle) return null;
  const rel=circle.center.clone().sub(frame.origin);
  const cx=rel.dot(frame.u),cy=rel.dot(frame.v);
  let largestError=0,turn=0,sign=0;
  const tolerance=Math.max(.00001,circle.radius*.002);
  for(let i=0;i<ring.length;i++) {
    const p=ring[i],q=ring[(i+1)%ring.length];
    const ax=p.x-cx,ay=p.y-cy,bx=q.x-cx,by=q.y-cy;
    const error=Math.abs(Math.hypot(ax,ay)-circle.radius);
    if(error>tolerance) return null;
    largestError=Math.max(largestError,error);
    const delta=Math.atan2(ax*by-ay*bx,ax*bx+ay*by);
    if(Math.abs(delta)>Math.PI/4 || (sign && sign*delta < -1e-6)) return null;
    if(!sign) sign=Math.sign(delta);
    turn+=delta;
  }
  if(Math.abs(Math.abs(turn)-Math.PI*2)>.001) return null;
  return {part,samples,...circle,count:ring.length,error:largestError};
}

export function closestCircle(circles,mesh,point,snapDistance) {
  let candidate=null,error=Infinity;
  for (const circle of circles||[]) {
    if (circle.part.mesh!==mesh) continue;
    const d=Math.abs(point.distanceTo(circle.center)-circle.radius);
    const tolerance=Math.min(circle.radius*.22,Math.max(circle.radius*.04,snapDistance));
    if (d<=tolerance && d<error) {candidate=circle;error=d;}
  }
  return candidate;
}

// An extruded cylinder may have a different number of tessellation vertices on
// each rim. Slicing that wall between the rims makes a slightly scalloped loop.
// A circular end alone cannot establish a cylinder. Confirm it against a band
// of triangles on the same radius spanning both levels, including the hit face.
async function supportedWall(g,matrix,ids,n,lo,hi,ring,anchor,cancelled) {
  const attr=g.getAttribute('position'),index=g.index?.array;
  const radius=ring.radius,span=hi-lo;
  if (span<radius*.02||attr.count>6000000) return false;
  const axialTol=Math.max(1e-6,span*1e-6),radialTol=Math.max(.00001,radius*.0002);
  const p=V(),tags=new Uint8Array(attr.count);
  function tag(i) {
    p.fromBufferAttribute(attr,i).applyMatrix4(matrix).sub(ring.center);
    const h=p.dot(n),z=h+anchor;
    const level=Math.abs(z-lo)<axialTol?16:Math.abs(z-hi)<axialTol?32:0;
    if (!level) return 0;
    p.addScaledVector(n,-h);
    if (Math.abs(p.length()-radius)>radialTol) return 0;
    const angle=Math.atan2(p.dot(ring.tangent),p.dot(ring.radial));
    return level|(Math.round(angle*8/Math.PI)&15);
  }
  if(!ids.every(i=>tag(i))) return false;
  let tick=performance.now();
  const pause=async()=>{await new Promise(resolve=>setTimeout(resolve,0));tick=performance.now();};
  for (let i=0;i<attr.count;i++) {
    tags[i]=tag(i);
    if((i&16383)===0 && performance.now()-tick>7) {await pause();if(cancelled())return false;}
  }
  let sectors=0;
  const count=index?.length||attr.count;
  const short=(s,t)=>{const d=Math.abs((s&15)-(t&15));return d<=2||d>=14;};
  for (let i=0;i+2<count;i+=3) {
    if((i&32767)===0&&performance.now()-tick>7) {await pause();if(cancelled())return false;}
    const a=tags[index?index[i]:i],b=tags[index?index[i+1]:i+1],c=tags[index?index[i+2]:i+2];
    if(!a||!b||!c||((a|b|c)&48)!==48) continue;
    // Large chords can be interior webs through a bore, not its outer wall.
    if (!short(a,b)||!short(a,c)||!short(b,c)) continue;
    sectors|=1<<(a&15)|1<<(b&15)|1<<(c&15);
    if(sectors===65535)return true;
  }
  let valid=0;
  for(let i=0;i<16;i++) if(sectors&(1<<i))valid++;
  return valid>=12;
}

export async function detectCircularEdge(hit,snapDistance,{cancelled=()=>false}={}) {
  const mesh=hit?.object,face=hit?.face,normal=faceNormal(hit);
  if (!mesh||!normal||!face) return null;
  const g=mesh.geometry,attr=g.getAttribute('position'),normals=g.getAttribute('normal');
  const ids=[face.a,face.b,face.c],points=ids.map(i=>V().fromBufferAttribute(attr,i).applyMatrix4(mesh.matrixWorld));
  const part={mesh};
  const probe=async(n,point)=>{
    const plane=new Plane().setFromNormalAndCoplanarPoint(n,point);
    const s=await sectionMeshes([part],plane,{cancelled,maxSegments:60000,circlesOnly:true});
    return !s||s.truncated?null:closestCircle(s.circles,mesh,point,snapDistance);
  };
  // Flat circular end faces and bore mouths.
  const planar=await probe(normal,hit.point);
  if (planar||cancelled()) return planar;
  // Cylinder walls: get a candidate axis from vertex normals or axial triangle
  // edges. Reject tapered walls by confirming the radius in a second slice.
  const directions=[];
  function candidate(axis) {
    if (axis.lengthSq()<1e-14) return;
    axis.normalize();
    if (Math.abs(axis.dot(normal))>.008 || directions.some(n=>Math.abs(n.dot(axis))>.9999999)) return;
    directions.push(axis);
  }
  if (normals) {
    const mat=new Matrix3().getNormalMatrix(mesh.matrixWorld);
    const ns=ids.map(i=>V().fromBufferAttribute(normals,i).applyNormalMatrix(mat));
    for(let i=0;i<3;i++) candidate(V().crossVectors(ns[i],ns[(i+1)%3]));
  }
  for(let i=0;i<3;i++) candidate(points[i].clone().sub(points[(i+1)%3]));
  for (const n of directions.slice(0,4)) {
    if(cancelled()) return null;
    const found=await probe(n,hit.point);
    if (!found) continue;
    const steps=points.map(p=>p.clone().sub(hit.point).dot(n));
    const far=steps.sort((a,b)=>Math.abs(b)-Math.abs(a))[0];
    if (Math.abs(far)<found.radius*.02) continue;
    const delta=far*.65;
    const next=hit.point.clone().addScaledVector(n,delta);
    const other=await probe(n,next);
    if (cancelled()) return null;
    const tolerance=Math.max(.00001,found.radius*.00015);
    if (other && Math.abs(other.radius-found.radius)<tolerance &&
        other.center.distanceTo(found.center.clone().addScaledVector(n,delta))<tolerance) return found;
  }
  // Check local principal directions only when two corners lie on one rim and
  // the third lies on another. A taper or isolated arc fails the wall test.
  for(const axis of [V(1,0,0),V(0,1,0),V(0,0,1)]) {
    if(cancelled())return null;
    const n=axis.transformDirection(mesh.matrixWorld);
    if(Math.abs(n.dot(normal))>.005)continue;
    const [lo,middle,hi]=points.map(p=>p.clone().sub(hit.point).dot(n)).sort((a,b)=>a-b);
    const tol=Math.max(.000001,(hi-lo)*.000001);
    if(hi-lo<tol*10||Math.min(middle-lo,hi-middle)>tol)continue;
    for(const anchor of [lo,hi]) {
      if(cancelled())return null;
      const shift=n.clone().multiplyScalar(anchor);
      const ring=await probe(n,hit.point.clone().add(shift));
      if(cancelled())return null;
      if(!ring||!(await supportedWall(g,mesh.matrixWorld,ids,n,lo,hi,ring,anchor,cancelled)))continue;
      return {...ring,center:ring.center.clone().sub(shift),samples:ring.samples.map(p=>p.clone().sub(shift))};
    }
  }
  return null;
}

function connectSection(cut, result, frame, part, circlesOnly) {
  const {nodes, edges} = cut, {u,v,origin} = frame;
  const incident = new Map();
  const emit = (dst, p) => {
    dst.push(origin.x + u.x*p.x + v.x*p.y, origin.y + u.y*p.x + v.y*p.y, origin.z + u.z*p.x + v.z*p.y);
  };
  const begin = result.lines.length, previousPerimeter = result.perimeter;
  // Coplanar triangulations can bridge two aligned holes with one long edge and
  // several shorter ones. Side faces already give the exact material boundary.
  let hasSide = false;
  for (const edge of edges.values()) if (edge.flags & 6) { hasSide = true; break; }
  let sloped=0,unknown=0;
  for (const {a,b,flags,sideCount,slant} of edges.values()) {
    if (hasSide && flags === 8) continue;
    if (!(flags & 9) && (flags & 6) !== 6 && sideCount !== 1) continue;
    for (const id of [a,b]) {
      if (!incident.has(id)) incident.set(id, []);
      const p = nodes[id];
      result.minU = Math.min(result.minU,p.x); result.maxU = Math.max(result.maxU,p.x);
      result.minV = Math.min(result.minV,p.y); result.maxV = Math.max(result.maxV,p.y);
      emit(result.lines,p);
    }
    incident.get(a).push(b); incident.get(b).push(a);
    const length=nodes[a].distanceTo(nodes[b]);
    result.perimeter += length;
    if(slant==null) unknown+=length;
    else if(slant>Math.sin(Math.PI/180)) sloped+=length;
  }
  if (!incident.size) return;
  result.parts++;
  const range={begin,end:result.lines.length,part,fillBegin:result.fill.length,fillEnd:result.fill.length,
    perimeter:result.perimeter-previousPerimeter,sloped,unknown,loops:0,area:null};
  result.ranges.push(range);
  // Ambiguous branches or gaps invalidate this part's area. Keep its lines so
  // an open or poorly tessellated surface can still be measured visually.
  for (const neighbors of incident.values()) if (neighbors.length !== 2) {
    result.openParts++; return;
  }
  const visited = new Set(), rings = [];
  for (const id of incident.keys()) {
    if (visited.has(id)) continue;
    let previous = -1, current = id;
    const points = [];
    let minX=Infinity, minY=Infinity, maxX=-Infinity, maxY=-Infinity;
    do {
      visited.add(current);
      const p = nodes[current];
      points.push(p);
      minX=Math.min(minX,p.x); maxX=Math.max(maxX,p.x);
      minY=Math.min(minY,p.y); maxY=Math.max(maxY,p.y);
      const [a,b] = incident.get(current);
      const next = a === previous ? b : a;
      previous = current; current = next;
    } while (!visited.has(current));
    if (current !== id || points.length < 3) { result.openParts++; return; }
    const area = Math.abs(ShapeUtils.area(points));
    if (!(area > 0)) { result.openParts++; return; }
    rings.push({points,area,minX,minY,maxX,maxY,depth:0,holes:[]});
  }
  // Even/odd nesting handles holes and separate islands independently of the
  // mesh's triangle winding. Overlapping parts remain separate quantities.
  rings.sort((a,b)=>b.area-a.area);
  if (rings.length > 2500) { result.complexParts++; return; }
  for (const r of rings) {
    const circle=fitRing(r.points,frame,part);
    if(circle) {r.circle=circle;result.circles.push(circle);}
  }
  if (circlesOnly) return;
  let partArea=0;
  for (let i=0;i<rings.length;i++) {
    const child = rings[i];
    for (let j=i-1; j>=0; j--) {
      const parent = rings[j];
      if (parent.minX > child.minX || parent.maxX < child.maxX ||
          parent.minY > child.minY || parent.maxY < child.maxY) continue;
      if (containsPoint(parent.points,child.points[0])) {
        child.depth = parent.depth+1;
        if (child.depth % 2) parent.holes.push(child.points);
        break;
      }
    }
    partArea += child.area * (child.depth%2 ? -1 : 1);
  }
  if (!(partArea>0)) {result.openParts++;return;}
  range.area=partArea;range.loops=rings.length;
  // Keep ordered loops before triangulating. Local doubles retain the
  // precision needed to distinguish thin walls far from the assembly origin.
  // Two doubles per vertex, bounded by the cutter's segment limit.
  range.contours=rings.map(({points,depth,circle})=>{
    const xy=new Float64Array(2*points.length);
    for(let i=0;i<points.length;i++) {xy[2*i]=points[i].x;xy[2*i+1]=points[i].y;}
    return {xy,depth,circle};
  });
  result.area+=partArea;result.loops+=rings.length;
  for (const r of rings) {
    if (r.depth%2) continue;
    if (incident.size > 25000 || result.fill.length > 600000) { result.fillLimited = true; break; }
    const faces = ShapeUtils.triangulateShape(r.points,r.holes);
    const all = r.points.concat(...r.holes);
    for (const face of faces) for (const i of face) emit(result.fill,all[i]);
  }
  range.fillEnd=result.fill.length;
}

export async function sectionMeshes(parts, plane, {
  cancelled = () => false,
  yieldControl = () => new Promise(resolve => setTimeout(resolve, 0)),
  budget = 7,
  maxSegments = 350000,
  circlesOnly = false
} = {}) {
  const frame = planeBasis(plane.normal);
  frame.origin = plane.coplanarPoint(V());
  const result = {lines:[],fill:[],ranges:[],circles:[],loops:0,parts:0,area:0,perimeter:0,
    openParts:0, complexParts:0, fillLimited:false, truncated:false,
    minU:Infinity,minV:Infinity,maxU:-Infinity,maxV:-Infinity,frame};
  let tick = performance.now();
  const worldBox = new Box3(), extent = V();
  partLoop: for (const part of parts) {
    if (cancelled()) return null;
    const mesh = part.mesh;
    if (!mesh.visible) continue;
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    worldBox.copy(geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
    const tolerance = Math.max(1e-8, worldBox.getSize(extent).length()*1e-7);
    if (!worldBox.expandByScalar(tolerance).intersectsPlane(plane)) continue;
    if (!result.parts) plane.projectPoint(worldBox.getCenter(extent),frame.origin);
    const cut = cutMesh(geometry,mesh.matrixWorld,frame,tolerance);
    let done = false;
    while (!done) {
      done = cut.step(8192);
      if (cut.edges.size + result.lines.length / 6 > maxSegments) {
        result.truncated = true;
        break partLoop;
      }
      if (performance.now() - tick >= budget) {
        await yieldControl();
        if (cancelled()) return null;
        tick = performance.now();
      }
    }
    connectSection(cut,result,frame,part,circlesOnly);
  }
  if (cancelled()) return null;
  result.width = result.parts ? result.maxU-result.minU : 0;
  result.height = result.parts ? result.maxV-result.minV : 0;
  result.lines = Float32Array.from(result.lines);
  result.fill = Float32Array.from(result.fill);
  result.closedArea = result.truncated ? null : result.area;
  result.closedParts = result.parts - result.openParts - result.complexParts;
  if (result.openParts || result.complexParts || result.truncated) result.area = null;
  return result;
}
