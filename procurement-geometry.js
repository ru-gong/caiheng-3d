// All input coordinates are transformed to assembled millimetres. No viewer visibility,
// clipping, explode or camera transform enters an engineering calculation.
function bounds(){
  return {min:[Infinity,Infinity,Infinity], max:[-Infinity,-Infinity,-Infinity]};
}
function include(b, vertices, index){
  for (let j=0; j<3; j++){
    const n=vertices[index+j];
    if (!Number.isFinite(n)) throw Error('存在无效顶点，请核对原图');
    if (n < b.min[j]) b.min[j]=n;
    if (n > b.max[j]) b.max[j]=n;
  }
}
function vertices({p,i,m}, basis){
  if (!p?.length || p.length%3 || !(i?.length ?? p.length/3) ||
      (i?.length ?? p.length/3)%3 || m.length!==16) throw Error('三角网格不完整');
  const v = new Float64Array(p.length), b=bounds();
  for (let k=0;k<p.length;k+=3){
    const a=p[k], c=p[k+1], d=p[k+2];
    const x=m[0]*a+m[4]*c+m[8]*d+m[12], y=m[1]*a+m[5]*c+m[9]*d+m[13], z=m[2]*a+m[6]*c+m[10]*d+m[14];
    if (basis){
      for (let j=0;j<3;j++) v[k+j] = basis[j][0]*x+basis[j][1]*y+basis[j][2]*z;
    } else {
      v[k]=x; v[k+1]=y; v[k+2]=z;
    }
    if (!i) include(b, v, k);
  }
  if (i) for(let k=0;k<i.length;k++) include(b,v,i[k]*3);
  return {v,i,b};
}
function size(b){ return b.max.map((hi,j)=>hi-b.min[j]); }
function combineBounds(items){
  const b = bounds();
  for (const {min,max} of items){ include(b,min,0); include(b,max,0); }
  return b;
}
// Weld coincident CAD face seams on a fine grid. Hash collisions are compared by
// integer coordinates, never by hash alone. Only used to validate topology.
function seamIds(v,b){
  const n=v.length/3, s=1/Math.max(Math.max(...size(b))*1e-7,1e-9);
  const bins=new Int32Array(v.length), ids=new Uint32Array(n);
  const count=2**Math.ceil(Math.log2(2*n)), table=new Uint32Array(count);
  for(let a=0,k=0;a<n;a++,k+=3){
    const x=bins[k]=Math.round((v[k]-b.min[0])*s);
    const y=bins[k+1]=Math.round((v[k+1]-b.min[1])*s);
    const z=bins[k+2]=Math.round((v[k+2]-b.min[2])*s);
    let h=(Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791)) & (count-1);
    while(table[h]){
      const k2=3*(table[h]-1);
      if (bins[k2]===x && bins[k2+1]===y && bins[k2+2]===z) break;
      h=(h+1)&(count-1);
    }
    if (!table[h]) table[h]=a+1;
    ids[a]=table[h]-1;
  }
  return ids;
}
function edge(a,b,n){return a<b ? 2*(a*n+b) : 2*(b*n+a)+1;}
function root(link, a){
  while(link[a]!==a){
    link[a]=link[link[a]]; a=link[a];
  }
  return a;
}
function linkVertices(link, a,b){
  const j=root(link,a), k=root(link,b);
  if(j!==k) link[Math.max(j,k)] = Math.min(j,k);
}
export function measureMesh(input){
  const {v,i,b}=vertices(input);
  const dims=size(b), envelope=dims[0]*dims[1]*dims[2];
  const n=v.length/3, length=i?.length ?? n, ids=seamIds(v,b);
  const edges=new Float64Array(length);
  // Per-connected-shell accumulation avoids silently cancelling disconnected,
  // oppositely wound solids. A genuine enclosed void can also cause mixed signs;
  // in that case require the solid volume from the original CAD system.
  const links=new Uint32Array(n), tetra=new Float64Array(n);
  for(let a=0;a<n;a++) links[a]=a;
  let used=0, area=0, degenerate=0;
  const [ox,oy,oz]=b.min;
  for(let k=0;k<length;k+=3){
    const a=i?i[k]:k, d=i?i[k+1]:k+1, c=i?i[k+2]:k+2;
    const u=ids[a],w=ids[d],t=ids[c];
    if(u===w || w===t || t===u){degenerate++;continue;}
    const A=a*3, B=d*3, C=c*3;
    const x=v[A], y=v[A+1], z=v[A+2];
    const bx=v[B]-x, by=v[B+1]-y, bz=v[B+2]-z;
    const cx=v[C]-x, cy=v[C+1]-y, cz=v[C+2]-z;
    const nx=by*cz-bz*cy, ny=bz*cx-bx*cz, nz=bx*cy-by*cx;
    const twice=Math.sqrt(nx*nx+ny*ny+nz*nz);
    area+=twice/2;
    tetra[u]+=((x-ox)*nx+(y-oy)*ny+(z-oz)*nz)/6;
    links[u]!==links[w] && linkVertices(links,u,w);
    links[u]!==links[t] && linkVertices(links,u,t);
    edges[used++]=edge(u,w,n); edges[used++]=edge(w,t,n); edges[used++]=edge(t,u,n);
  }
  const sorted=edges.subarray(0,used).sort();
  let open=0,nonManifold=0,flipped=0, positive=false,negative=false,volume=0;
  for(let j=0;j<used;){
    const id=Math.floor(sorted[j]/2);
    let end=j+1;
    while(end<used && Math.floor(sorted[end]/2)===id) end++;
    if(end-j===1) open++;
    else if(end-j!==2) nonManifold++;
    else if(sorted[j]===sorted[j+1]) flipped++;
    j=end;
  }
  for(let k=0;k<n;k++) if(tetra[k] && links[k]!==k) tetra[root(links,k)]+=tetra[k];
  for(let k=0;k<n;k++) if(links[k]===k){
    const signed=tetra[k]; volume+=signed;
    if(Math.abs(signed)>envelope*1e-12){
      if(signed>0) positive=true; else negative=true;
    }
  }
  volume=Math.abs(volume);
  const problem=open ? '网格存在开口' : nonManifold ? '边界重合或非流形' : flipped ? '面朝向不一致' :
    positive && negative ? '多壳方向相反，需核实内腔' :
    !(volume>0) || !Number.isFinite(volume) || volume>envelope*(1+1e-6) ? '体积或包络异常' : '';
  return {b,area,volume:problem ? null:volume,problem,degenerate,open,flipped,nonManifold};
}
export function summarize(results){
  const b=combineBounds(results.map(r=>r.b)), dims=size(b);
  const issues={}, invalid=results.filter(r=>r.problem);
  for(const r of invalid) issues[r.problem]=(issues[r.problem]||0)+1;
  return {dims,envelope:dims[0]*dims[1]*dims[2],area:results.reduce((s,r)=>s+r.area,0),
    volume:invalid.length?null:results.reduce((s,r)=>s+r.volume,0),
    issues,invalid:invalid.length,degenerate:results.reduce((s,r)=>s+r.degenerate,0)};
}
function normalize(v){
  const len=Math.hypot(...v);
  if(!(len>0) || !Number.isFinite(len)) throw Error('方向向量不能为零');
  return v.map(x=>x/len);
}
function cross([x,y,z],[a,b,c]){return [y*c-z*b,z*a-x*c,x*b-y*a];}
function inBasis(items,normal){
  const w=normalize(normal);
  const u=normalize(cross(Math.abs(w[2])>.95 ? [0,1,0] : [0,0,1],w)), v=cross(w,u);
  const meshes=items.map(item=>vertices(item,[u,v,w]));
  const b=combineBounds(meshes.map(m=>m.b));
  return {meshes,b,dims:size(b)};
}
// Conservative in scope, not a filled bounding rectangle. Rasterise all triangle
// interiors into the same mask so through holes stay open and overlaps count once.
// Two resolutions give a convergence signal, not a rigorous error bound.
function raster({meshes,b,dims},N,thumbnail){
  const [width,height]=dims;
  if (!(width>0 && height>0)) return {area:0};
  const originX=b.min[0],originY=b.min[1], sx=N/width,sy=N/height;
  const mask=new Uint8Array(N*N);
  for (const {v,i} of meshes){
    const length=i?.length ?? v.length/3;
    for (let k=0;k<length;k+=3){
      let a=i?i[k]*3:k*3, d=i?i[k+1]*3:(k+1)*3, c=i?i[k+2]*3:(k+2)*3;
      if(v[a+1]>v[d+1]) { const t=a;a=d;d=t; }
      if(v[d+1]>v[c+1]) { const t=c;c=d;d=t; }
      if(v[a+1]>v[d+1]) { const t=a;a=d;d=t; }
      const y0=(v[a+1]-originY)*sy,y1=(v[d+1]-originY)*sy,y2=(v[c+1]-originY)*sy;
      const begin=Math.ceil(y0-.5),end=Math.ceil(y2-.5);
      if(begin===end) continue;
      const x0=(v[a]-originX)*sx,x1=(v[d]-originX)*sx,x2=(v[c]-originX)*sx;
      const dx20=(x2-x0)/(y2-y0),dx10=(x1-x0)/(y1-y0),dx21=(x2-x1)/(y2-y1);
      for(let y=begin;y<end;y++){
        const s=y+.5, l=x0+(s-y0)*dx20, r=s<y1?x0+(s-y0)*dx10:x1+(s-y1)*dx21;
        const lo=Math.max(0,Math.ceil(Math.min(l,r)-.5)), hi=Math.min(N,Math.ceil(Math.max(l,r)-.5));
        if(hi>lo) mask.fill(1,y*N+lo,y*N+hi);
      }
    }
  }
  const preview=thumbnail ? new Uint8Array(128*128) : null;
  let pixels=0;
  for(let q=0;q<mask.length;q++) pixels+=mask[q];
  if (thumbnail) for(let y=0;y<128;y++) for(let x=0;x<128;x++){
    preview[y*128+x]=mask[Math.floor((127.5-y)*N/128)*N+Math.floor((x+.5)*N/128)];
  }
  return {area:width*height*pixels/(N*N),preview};
}
export function silhouette(items,normal){
  const data=inBasis(items,normal);
  const estimate=raster(data,512,false), fine=raster(data,1536,true);
  const spread=fine.area>0?Math.abs(fine.area-estimate.area)/fine.area:null;
  return {area:fine.area,dims:data.dims,preview:fine.preview,spread};
}
// Integrate the directed cross-section segments of a closed, consistently wound
// mesh. Coplanar vertices follow a common half-open rule for the adjacent faces.
function sectionArea({v,i,b},cut){
  const length=i?.length ?? v.length/3, ox=b.min[0],oy=b.min[1];
  let sum=0;
  for(let k=0;k<length;k+=3){
    let x0,y0,x1,y1;
    for(let t=0;t<3;t++){
      const a=(i?i[k+t]:k+t)*3,c=(i?i[k+(t+1)%3]:k+(t+1)%3)*3;
      const za=v[a+2],zc=v[c+2];
      if((za<cut)===(zc<cut)) continue;
      const f=(cut-za)/(zc-za), x=v[a]-ox+(v[c]-v[a])*f, y=v[a+1]-oy+(v[c+1]-v[a+1])*f;
      if(za<cut){x0=x;y0=y;} else {x1=x;y1=y;}
    }
    if(x0!==undefined && x1!==undefined) sum+=x0*y1-x1*y0;
  }
  return Math.abs(sum)/2;
}
export function profileSections(items,normal){
  const {meshes,b,dims}=inBasis(items,normal);
  const areas=[.25,.5,.75].map(t=>meshes.reduce((sum,m)=>sum+sectionArea(m,b.min[2]+t*dims[2]),0));
  return {dims,areas};
}

// A short cutoff can be wider than its extrusion length. Rank the model axes
// by three real cross-sections versus the mean net section. For equally
// consistent candidates (e.g. a plain bar), take the longest as a tie-break.
export function suggestProfileAxis(items,volume){
  const choices=[];
  for(let j=0;j<3;j++){
    const candidate=profileSections(items,[0,1,2].map(k=>Number(j===k)));
    const length=candidate.dims[2];
    if(!(length>0)) continue;
    const mean=volume/length;
    const error=mean>0?Math.max(...candidate.areas.map(s=>Math.abs(s-mean)/mean)):null;
    choices.push({...candidate,axis:'XYZ'[j],error});
  }
  if(!choices.length) throw Error('未找到有效挤压长度。');
  choices.sort((a,b)=>Math.abs(a.error-b.error)>.0001?a.error-b.error:b.dims[2]-a.dims[2]);
  return choices[0];
}

// Project the entire part onto planes perpendicular to the extrusion,
// including material found at only one end. Sample areas are witnesses only.
export function profileBasis(items,normal){
 const data=inBasis(items,normal), w=normalize(normal);
 const u=normalize(cross(Math.abs(w[2])>.95?[0,1,0]:[0,0,1],w));
 data.axes=[u,cross(w,u),w];
 return data;
}
export function projectionWitness(data,N=2048){return raster(data,N,false).area}
