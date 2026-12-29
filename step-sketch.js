// Optional first look while the local kernel is still reading a large STEP.
// This worker has no measurement, hit-test, mass, review, cache or export path.
// Any ambiguity in placements or units suppresses the preview. Unsupported
// curves are omitted, never replaced with a guessed straight edge.
const fail=()=>{throw Error('不支持速览的图纸结构')};
function check(v){if(!v)fail();return v}
const names=('UNKNOWN SHAPE_DEFINITION_REPRESENTATION SHAPE_REPRESENTATION_RELATIONSHIP CONTEXT_DEPENDENT_SHAPE_REPRESENTATION NEXT_ASSEMBLY_USAGE_OCCURRENCE '+
 'SHAPE_REPRESENTATION ADVANCED_BREP_SHAPE_REPRESENTATION MANIFOLD_SURFACE_SHAPE_REPRESENTATION FACETED_BREP_SHAPE_REPRESENTATION '+
 'AXIS2_PLACEMENT_3D DIRECTION CARTESIAN_POINT PRODUCT_DEFINITION_SHAPE ITEM_DEFINED_TRANSFORMATION PRODUCT_DEFINITION '+
 'MANIFOLD_SOLID_BREP BREP_WITH_VOIDS FACETED_BREP SHELL_BASED_SURFACE_MODEL ORIENTED_CLOSED_SHELL CLOSED_SHELL OPEN_SHELL ADVANCED_FACE FACE_SURFACE '+
 'FACE_BOUND FACE_OUTER_BOUND EDGE_LOOP ORIENTED_EDGE EDGE_CURVE VERTEX_POINT VERTEX_LOOP '+
 'PRODUCT PRODUCT_DEFINITION_FORMATION PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE APPLICATION_PROTOCOL_DEFINITION PROPERTY_DEFINITION_REPRESENTATION PROPERTY_DEFINITION SHAPE_ASPECT MATERIAL_DESIGNATION EXTERNALLY_DEFINED_ITEM DOCUMENT_FILE DOCUMENT LINE CIRCLE TRIMMED_CURVE SURFACE_CURVE SEAM_CURVE B_SPLINE_CURVE_WITH_KNOTS COMPLEX').split(' ');
const K=Object.fromEntries(names.map((n,i)=>[n,i]));
// Only letters, decimal digits and underscores advance a declaration.
// State 0 ends a word, state 1 is a valid but unknown type, 2 is the root.
const codes=new Uint8Array(256);
for(let i=48;i<=57;i++)codes[i]=i-47;
for(let i=65;i<=90;i++)codes[i]=i-54;
codes[95]=37;
const states=3+names.reduce((n,s)=>n+s.length,0);
const transitions=new Uint16Array(states*64),terminal=new Uint8Array(states);
for(let i=1;i<states;i++)transitions.fill(1,(i<<6)+1,(i<<6)+38);
let nextState=3;
for(const name of names){
  let state=2;
  for(let j=0;j<name.length;j++){
    const pos=(state<<6)+codes[name.charCodeAt(j)];
    if(transitions[pos]===1)transitions[pos]=nextState++;
    state=transitions[pos];
  }
  terminal[state]=K[name];
}

// Invariant under byte order. A clear entry says neither byte can start
// a delimiter, escaped string or comment.
const special=new Uint8Array(65536);
for(const token of [34,39,47,59])for(let c=0;c<256;c++){
  special[(token<<8)+c]=special[(c<<8)+token]=1;
}
const digit=x=>x>=48&&x<=57;
const skipText=(p,b,partial=false)=>{
  const q=b[p];let end=b.indexOf(q,p+1);
  while(end>=0&&b[end+1]===q)end=b.indexOf(q,end+2);
  if(end<0){if(partial)return b.length;fail()}
  return end;
};
function skipSpace(b,i){
  while(b[i]<=32)i++;
  return i;
}
function indexOfStep(b,branch=false){
  check(b instanceof Uint8Array&&b.length<=640*1048576&&b.length>64);
  const parser=stepIndexer(b,branch);
  parser.consume(b,0);
  return parser.finish();
}
// In partial mode, return the number of bytes ending at the last verified
// delimiter. Repeat only the incomplete suffix with the next file block.
export function stepIndexer(source,branch=true){
  const paged=!(source instanceof Uint8Array);
  const total=source.length;
  const ascii=new TextDecoder('ascii');
  const maxId=paged?36000000:24000000,cap=paged?34000000:12500000;
  let len=Math.min(maxId,Math.max(2048,Math.ceil(total/(paged?52:38))));
  let offsets=new Uint32Array(len),kinds=new Uint8Array(len);
  let sizes=paged?new Uint16Array(len):null;
  const huge=new Map();
  let nearby=0,extraFrames=0;
  let cursor=0;
  const definitions=[],relations=[],instances=[];
  let edges=0,usage=0,count=0,data=false,end=false,header=0;
  const meta=[];
  function consume(b,base,partial=false){
  check(base===cursor&&b.length>0&&base+b.length<=total);
  if(!base&&(!partial||b.length>=2048))check(ascii.decode(b.subarray(0,2048)).includes('ISO-10303-21'));
  // This is just an upper bound. A quoted or commented semicolon is never
  // a commit point, regardless of where the block ends.
  const stop=partial?b.lastIndexOf(59)+1:b.length;
  const view=new DataView(b.buffer,b.byteOffset,b.byteLength);
  let cut=0,committedEnd=end;
  for(let i=0;i<stop;){
    const c=b[i++];
    if(c<=32)continue;
    if(c===59){cut=i;committedEnd=end;continue}
    if(c===39||c===34){i=skipText(i-1,b,partial)+1;continue}
    if(c===47&&b[i]===42){
      const from=i;
      while(i<b.length-1&&!(b[i]===42&&b[i+1]===47))i++;
      if(partial&&i>=b.length-1)break;
      check(i<b.length-1&&i>from);i+=2;continue;
    }
    if(c!==35){
      if(c===68&&b[i]===65&&b[i+1]===84&&b[i+2]===65&&b[skipSpace(b,i+3)]===59){check(!data);data=true;header=base+skipSpace(b,i+3)+1}
      if(c===69&&data&&b[i]===78&&b[i+1]===68&&b[i+2]===83&&b[i+3]===69&&b[i+4]===67)end=true;
      continue;
    }
    check(data&&!end);
    let id=0;
    for(;;){
      const x=b[i]-48;
      if(!(x>=0&&x<=9))break;
      id=id*10+x;i++;
      if(id>=maxId)fail();
    }
    check(id>0);i=skipSpace(b,i);check(b[i]===61);
    i=skipSpace(b,i+1);
    const at=i;
    let kind=K.COMPLEX;
    if(b[i]!==40){
      let state=2,j=i;
      for(;;){
        const next=transitions[(state<<6)+codes[b[j]]];
        if(!next)break;
        state=next;j++;
      }
      check(j>i&&b[skipSpace(b,j)]===40);
      kind=terminal[state];
      // Skip only an opening parenthesis, two quotes and a comma. A third
      // quote instead of a comma may introduce an escaped apostrophe.
      i=b[j]===40&&b[j+1]===39&&b[j+2]===39&&b[j+3]===44?j+4:j;
    }
    // A literal can cross the read boundary after an apparent semicolon.
    // Do not update ID tables, counters or the hot slab until it is closed.
    while(i<stop){
      if(i+4<=stop&&!(special[view.getUint16(i)]|special[view.getUint16(i+2)])){i+=4;continue}
      const v=b[i];
      if(v===59)break;
      if(v===39||v===34){
        if(b[i+1]===v&&b[i+2]!==v)i++;
        else i=skipText(i,b,partial);
      } else if(v===47&&b[i+1]===42)fail();
      i++;
    }
    if(partial&&i>=stop)break;
    check(b[i]===59);i++;cut=i;
    if(id>=len){
      len=Math.min(maxId,Math.max(id+1024,len*2));
      const a=new Uint32Array(len),k=new Uint8Array(len);
      if(sizes){const m=new Uint16Array(len);m.set(sizes);sizes=m}
      a.set(offsets);k.set(kinds);offsets=a;kinds=k;
    }
    check(!offsets[id]&&++count<=cap);
    offsets[id]=base+at;
    kinds[id]=kind;
    if(kind===K.EDGE_CURVE)edges++;
    else if(kind===K.NEXT_ASSEMBLY_USAGE_OCCURRENCE)usage++;
    else if(kind===K.SHAPE_DEFINITION_REPRESENTATION)definitions.push(id);
    else if(kind===K.SHAPE_REPRESENTATION_RELATIONSHIP)relations.push(id);
    else if(kind===K.CONTEXT_DEPENDENT_SHAPE_REPRESENTATION)instances.push(id);
    if(branch){
      if(kind===K.APPLICATION_PROTOCOL_DEFINITION||kind===K.PROPERTY_DEFINITION_REPRESENTATION||kind===K.MATERIAL_DESIGNATION||
         kind===K.DOCUMENT||kind===K.DOCUMENT_FILE||kind===K.EXTERNALLY_DEFINED_ITEM)meta.push(id);
      check(meta.length<600000);
    }
    if(usage>120000||instances.length>120000||relations.length>120000||definitions.length>120000)fail();
    if(sizes){
      const n=base+i-offsets[id];
      if(kind&&source.keep){
        const product=(kind<=K.FACETED_BREP_SHAPE_REPRESENTATION)||
          (kind>=K.PRODUCT_DEFINITION_SHAPE&&kind<=K.SHELL_BASED_SURFACE_MODEL)||
          (kind>=K.PRODUCT&&kind<=K.MATERIAL_DESIGNATION);
        if(product){
          nearby=base+i+575;
          // Some exporters place an entire run of child frames here.
          // Cache only; the reference and placement checks are unchanged.
          extraFrames=kind===K.SHAPE_REPRESENTATION?base+i+8192:0;
        }
        const start=i-n;
        const frame=kind===K.CARTESIAN_POINT||kind===K.AXIS2_PLACEMENT_3D||kind===K.DIRECTION;
        if(product||frame&&base+start<nearby||
           kind===K.COMPLEX&&b[skipSpace(b,start+1)]===82)
          source.keep(offsets[id],b,start,i);
        else if(frame&&base+start<extraFrames)source.keep(offsets[id],b,start,i,true);
      }
      if(n<65536)sizes[id]=n;
      else huge.set(id,n);
    }
  }
  if(partial){
    end=committedEnd;
    if(!base&&cut&&cut<2048)check(ascii.decode(b.subarray(0,cut)).includes('ISO-10303-21'));
  }else cut=b.length;
  cursor+=cut;
  return cut;
  }
  function last(id){return offsets[id]+(sizes[id]||huge.get(id))}
  function fetchRecord(id){
    const value=source.subarray(offsets[id],last(id));
    check(value.length&&value[value.length-1]===59);
    return value;
  }
  let work=0;
  function refs(id,expected){
    let i=offsets[id];check(i&&(!expected||kinds[id]===expected));
    const b=paged?fetchRecord(id):source;
    if(paged)i=0;
    const start=i,arr=[];
    for(;b[i]!==59;i++){
      if(i>=b.length)fail();
      if(b[i]===39||b[i]===34)i=skipText(i,b);
      else if(b[i]===35){
        let v=0;
        while(digit(b[i+1]))v=10*v+b[++i]-48;
        check(offsets[v]&&arr.length<300000);
        arr.push(v);
      }
    }
    work+=i-start;
    if(work>total*6+500000)fail();
    return arr;
  }
  function record(id,expected){
    let i=offsets[id];check(i&&(!expected||kinds[id]===expected));
    const b=paged?fetchRecord(id):source;
    if(paged)i=0;
    const end=b.indexOf(59,i);
    check(end>i&&end-i<32000);
    work+=end-i;
    if(work>total*6+500000)fail();
    return ascii.decode(b.subarray(i,end)).replace(/'(?:[^']|'')*'/g,"''").replace(/\s+/g,'');
  }
  function finish(){
    check(cursor===total&&end&&definitions.length>0&&edges>0&&instances.length===usage);
    return {refs,record,kinds,definitions,relations,instances,edges,offsets,header,meta,resetBudget:()=>{work=0},
      ...(paged?{last}:{}),count};
  }
  return {consume,finish};
}
const sub=(u,v)=>[u[0]-v[0],u[1]-v[1],u[2]-v[2]];
const dot=(u,v)=>u[0]*v[0]+u[1]*v[1]+u[2]*v[2];
const cross=(u,v)=>[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
const unit=u=>{const k=Math.sqrt(dot(u,u));check(k>1e-12);return u.map(x=>x/k)};
const distance=(u,v)=>Math.hypot(u[0]-v[0],u[1]-v[1],u[2]-v[2]);
const origin=[[1,0,0],[0,1,0],[0,0,1],[0,0,0]];
function apply(m,v,w=1){
  return [0,1,2].map(i=>m[0][i]*v[0]+m[1][i]*v[1]+m[2][i]*v[2]+m[3][i]*w);
}
const compose=(a,b)=>b.map((v,k)=>apply(a,v,k===3?1:0));
function inverse(m){
 const t=[0,1,2].map(k=>[m[0][k],m[1][k],m[2][k]]);
 t.push(m.slice(0,3).map(v=>-dot(m[3],v)));
 return t;
}
function frameSource(db){
  const {refs,record}=db;
  function vec(id,k=K.CARTESIAN_POINT){
    const s=record(id,k),a=s.slice(s.lastIndexOf('(')+1,-2).split(',').map(Number);
    check(a.length===3&&a.every(x=>Number.isFinite(x)&&Math.abs(x)<1e9));return a;
  }
  function frame(id){
    const r=refs(id,K.AXIS2_PLACEMENT_3D);
    check(r.length===3);
    const z=unit(vec(r[1],K.DIRECTION));
    const y=unit(cross(z,unit(vec(r[2],K.DIRECTION))));
    return [cross(y,z),y,z,vec(r[0])];
  }
  return {vec,frame};
}
function placements(db){
 const {refs,record,kinds,definitions,relations,instances}=db;
 const repByProduct=new Map(),extras=new Map(),children=new Map(),nested=new Set(),seenUsage=new Set();
 const {frame}=frameSource(db);
 for(const id of definitions){
   const [shape,rep]=refs(id);
   if(kinds[shape]!==K.PRODUCT_DEFINITION_SHAPE)continue;
   const [p]=refs(shape);
   if(kinds[p]!==K.PRODUCT_DEFINITION)continue;
   check(!repByProduct.has(p)&&rep);repByProduct.set(p,rep);
 }
 for(const id of relations){
   const [main,alt]=refs(id);
   if(!extras.has(main))extras.set(main,[]);
   extras.get(main).push(alt);
 }
 for(const id of instances){
   const [rel,pds]=refs(id);
   const [usage]=refs(pds,K.PRODUCT_DEFINITION_SHAPE);
   check(!seenUsage.has(usage));seenUsage.add(usage);
   const [parent,child]=refs(usage,K.NEXT_ASSEMBLY_USAGE_OCCURRENCE);
   const [inner,outer,tr]=refs(rel,K.COMPLEX);
   check(repByProduct.get(parent)===outer&&repByProduct.get(child)===inner&&parent!==child);
   check(record(rel).includes('REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#'+tr+')'));
   const [from,to]=refs(tr,K.ITEM_DEFINED_TRANSFORMATION);
   const m=from===to?origin:compose(frame(to),inverse(frame(from)));
   if(!children.has(parent))children.set(parent,[]);
   children.get(parent).push([child,m,id]);
   nested.add(child);
 }
 const used=new Set(),prototypes=new Map();
 let links=0;
 function walk(id,m,depth){
   check(depth<96&&++links<=120000);
   used.add(id);
   const rep=repByProduct.get(id);
   if(!prototypes.has(rep))prototypes.set(rep,[]);
   prototypes.get(rep).push(m);
   if(children.has(id))for(const [child,relative] of children.get(id))walk(child,compose(m,relative),depth+1);
 }
 for(const p of repByProduct.keys())if(!nested.has(p))walk(p,origin,0);
 check(used.size>0&&used.size===repByProduct.size);
 return {prototypes,extras,children,repByProduct,nested};
}

// Evaluate only whole clamped splines matching both topological endpoints.
// A trimmed interval without a verified identity is left to the kernel.
function spline(db,vec,id,start,end){
 const s=db.record(id),ids=db.refs(id);
 if(!ids.length||ids.length>192)return;
 const m=s.match(/B_SPLINE_CURVE(?:_WITH_KNOTS)?\((?:''\,|\$\,)?(\d+),\((?:#\d+,)*#\d+\),[^()]*?\.F\.,\.[FTU]\./);
 if(!m)return;
 const d=Number(m[1]);
 if(!Number.isInteger(d)||d<1||d>10||ids.length<d+1)return;
 const knotPart=s.slice(m.index+m[0].length);
 const lists=[...knotPart.matchAll(/\(([-+0-9.E,]+)\)/g)];
 if(lists.length<2)return;
 const mult=lists[0][1].split(',').map(Number),values=lists[1][1].split(',').map(Number);
 const weights=lists[2]?.[1].split(',').map(Number);
 if(mult.length!==values.length||mult.length<2||mult[0]!==d+1||mult.at(-1)!==d+1||
   (weights&&(weights.length!==ids.length||!weights.every(w=>isFinite(w)&&w>1e-10)))||
   (!!weights!==s.includes('RATIONAL_B_SPLINE_CURVE(')))return;
 const u=[];
 for(let i=0;i<values.length;i++){
   if(!Number.isFinite(values[i])||i&&values[i]<=values[i-1]||!Number.isInteger(mult[i])||mult[i]<1||mult[i]>d+1)return;
   if(i&&i<values.length-1&&mult[i]>d)return;
   for(let j=0;j<mult[i];j++)u.push(values[i]);
 }
 if(u.length!==ids.length+d+1)return;
 const pts=ids.map(i=>vec(i));
 const test=(p,q)=>distance(p,q)<.025;
 if(!(test(pts[0],start)&&test(pts.at(-1),end)||test(pts[0],end)&&test(pts.at(-1),start)))return;
 const cp=pts.map(([x,y,z],i)=>{const w=weights?.[i]??1;return [x*w,y*w,z*w,w]});
 if(d===1)return pts;
 const result=[pts[0]],steps=Math.max(1,Math.ceil(6/(values.length-1)));
 for(let k=d;k<ids.length;k++){
   if(u[k+1]<=u[k])continue;
   function evaluate(t){
     const a=[];
     for(let q=k-d;q<=k;q++)a.push(cp[q].slice());
     for(let r=1;r<=d;r++)for(let j=d;j>=r;j--){
       const q=j+k-d,alpha=(t-u[q])/(u[q+d-r+1]-u[q]);
       for(let h=0;h<=3;h++)a[j][h]=(1-alpha)*a[j-1][h]+alpha*a[j][h];
     }
     const [x,y,z,w]=a[d];return [x/w,y/w,z/w];
   }
   function segment(from,to,p0,p1,depth){
     if(result.length>768)return false;
     const mid=(from+to)*.5,pt=evaluate(mid);
     const drift=distance(pt,[(p0[0]+p1[0])*.5,(p0[1]+p1[1])*.5,(p0[2]+p1[2])*.5]);
     if(drift>.045)return depth<9&&segment(from,mid,p0,pt,depth+1)&&segment(mid,to,pt,p1,depth+1);
     result.push(p1);return true;
   }
   for(let n=1;n<=steps;n++){
     const a=u[k]+(u[k+1]-u[k])*(n-1)/steps,b=u[k]+(u[k+1]-u[k])*n/steps;
     if(!segment(a,b,result.at(-1),evaluate(b),0))return;
   }
 }
 return result;
}
function sketchEdge(db,frame,vec,id){
 const {refs,kinds,record}=db;
 const [va,vb,curve]=refs(id,K.EDGE_CURVE);
 const vertex=v=>vec(refs(v,K.VERTEX_POINT)[0]);
 const start=vertex(va),end=vertex(vb);
 let c=curve;
 if(kinds[c]===K.SURFACE_CURVE||kinds[c]===K.SEAM_CURVE)c=refs(c)[0];
 if(kinds[c]===K.LINE)return distance(start,end)>1e-7?[start,end]:null;
 if(kinds[c]===K.B_SPLINE_CURVE_WITH_KNOTS||kinds[c]===K.COMPLEX)return spline(db,vec,c,start,end);
 let sign=record(id).endsWith(',.T.)')?1:-1;
 if(kinds[c]===K.TRIMMED_CURVE){
   const trim=record(c);
   if(!trim.includes(',.T.,.')){if(!trim.includes(',.F.,.'))return;sign*=-1}
   c=refs(c)[0];
 }
 if(kinds[c]!==K.CIRCLE)return;
 const spec=record(c);
 const radius=Number(spec.slice(spec.lastIndexOf(',')+1,-1));
 if(!Number.isFinite(radius)||radius<1e-6||radius>1e8)return;
 const m=frame(refs(c)[0]);
 const angular=p=>{
   const v=sub(p,m[3]);
   if(Math.abs(dot(v,m[2]))>.025||Math.abs(Math.sqrt(dot(v,v))-radius)>.025)return NaN;
   return Math.atan2(dot(v,m[1]),dot(v,m[0]));
 };
 const a=angular(start),b=angular(end);
 if(!Number.isFinite(a+b))return;
 if(va!==vb&&distance(start,end)<1e-7)return;
 let sweep=sign*(b-a);
 if(va===vb)sweep=Math.PI*2;else if(sweep<0)sweep+=Math.PI*2;
 let steps=Math.max(2,Math.ceil(sweep*2.6),Math.ceil(sweep/(2*Math.acos(1-Math.min(.06/radius,1)))));
 if(va===vb)steps=4*Math.ceil(steps/4);
 if(steps>2048)return;
 const points=[start];
 for(let j=1;j<steps;j++){
   const t=a+sign*sweep*j/steps;
   points.push(apply(m,[radius*Math.cos(t),radius*Math.sin(t),0]));
 }
 points.push(end);return points;
}
function outlines(db){
 const {prototypes,extras}=placements(db);
 const {vec,frame}=frameSource(db);
 const {refs,kinds,record}=db;
 const checkedContexts=new Set();
 const context=id=>{
   if(checkedContexts.has(id))return;
   const s=record(id,K.COMPLEX);
   const assigned=s.match(/GLOBAL_UNIT_ASSIGNED_CONTEXT\(\((#[\d,#]+)\)\)/);
   check(s.includes('GEOMETRIC_REPRESENTATION_CONTEXT(3)')&&assigned);
   const lengths=assigned[1].split(',').map(k=>record(+k.slice(1))).filter(u=>u.includes('LENGTH_UNIT('));
   check(lengths.length===1&&lengths[0].includes('SI_UNIT(.MILLI.,.METRE.)'));
   checkedContexts.add(id);
 };
 let visited=0,shown=0,omitted=0,count=0,actual=0;
 const maxSegments=1450000;
 const chunks=[];
 const baseStride=Math.max(1,Math.ceil(db.edges/240000));
 for(const [rep,locations] of prototypes){
   const seen=new Set(),edgeIDs=[];
   const descend=(id,depth)=>{
     if(seen.has(id))return;
     check(depth<25&&++visited<6500000);
     seen.add(id);
     const k=kinds[id];
     if(k===K.EDGE_CURVE){edgeIDs.push(id);return}
     if(k===K.VERTEX_LOOP||k===K.AXIS2_PLACEMENT_3D)return;
     const ids=refs(id);
     switch(k){
       case K.SHAPE_REPRESENTATION:case K.ADVANCED_BREP_SHAPE_REPRESENTATION:
       case K.MANIFOLD_SURFACE_SHAPE_REPRESENTATION:case K.FACETED_BREP_SHAPE_REPRESENTATION:
         context(ids.pop());
         for(const other of extras.get(id)||[])descend(other,depth+1);
         break;
       case K.MANIFOLD_SOLID_BREP:case K.BREP_WITH_VOIDS:case K.FACETED_BREP:
       case K.SHELL_BASED_SURFACE_MODEL:case K.ORIENTED_CLOSED_SHELL:
       case K.CLOSED_SHELL:case K.OPEN_SHELL:case K.FACE_BOUND:case K.FACE_OUTER_BOUND:
       case K.EDGE_LOOP:case K.ORIENTED_EDGE:break;
       case K.ADVANCED_FACE:case K.FACE_SURFACE:ids.pop();break;
       default:fail();
     }
     for(const r of ids)descend(r,depth+1);
   };
   descend(rep,0);
   if(!edgeIDs.length)continue;
   const lines=[],breaks=[];
   const stride=Math.max(baseStride,Math.ceil(locations.length*edgeIDs.length/200000));
   let ne=0;
   count+=edgeIDs.length;
   for(let i=0;i<edgeIDs.length;i+=stride){
     const pts=sketchEdge(db,frame,vec,edgeIDs[i]);
     if(!pts||pts.length<2)continue;
     for(let j=1;j<pts.length;j++){
       const a=pts[j-1],b=pts[j];
       lines.push(a[0],a[1],a[2],b[0],b[1],b[2]);
     }
     if(lines.length>maxSegments*10)fail();
     breaks.push(lines.length);ne++;
   }
   if(!ne)continue;
   const size=lines.length*locations.length;
   actual+=size;
   if(actual>maxSegments*6*16)fail();
   shown+=ne*locations.length;
   omitted+=(edgeIDs.length-ne)*locations.length;
   chunks.push({locations,lines:new Float64Array(lines),breaks});
 }
 check(shown>0&&count>=db.edges*.85);
 let decimate=Math.max(1,Math.ceil(actual/6/maxSegments));
 let chosen=0,realEdges=0;
 for(;decimate<=24;decimate++){
   chosen=0;realEdges=0;
   for(const {breaks,locations} of chunks){
     for(let i=0;i<breaks.length;i+=decimate){
       chosen+=locations.length*(breaks[i]-(i?breaks[i-1]:0));
       realEdges+=locations.length;
     }
   }
   if(chosen<=maxSegments*6)break;
 }
 check(chosen>0&&chosen<=maxSegments*6);
 const xy=new Float32Array(chosen);let index=0;
 for(const {lines,locations,breaks} of chunks){
   for(const m of locations){
     // Thin by whole topological edges, never by arbitrary line segments.
     for(let i=0;i<breaks.length;i+=decimate){
       for(let p=i?breaks[i-1]:0;p<breaks[i];p+=3){
         const x=lines[p],y=lines[p+1],z=lines[p+2];
         for(let k=0;k<3;k++){
           const q=m[0][k]*x+m[1][k]*y+m[2][k]*z+m[3][k];
           if(!Number.isFinite(q)||Math.abs(q)>1e9)fail();
           xy[index++]=q;
         }
       }
     }
   }
 }
 check(index>=6);
 return {vertices:xy.subarray(0,index),info:{quick:true,light:true,edges:realEdges,omitted:omitted+shown-realEdges,decimate}};
}
export function quickOutline(bytes){return outlines(indexOfStep(bytes))}


export {indexOfStep,placements,K};
