// All analysis buffers are private. The original geometry, materials, instance
// transforms and active edge buffers may be in use by other tools or workers.
export const DRAFT_LIMIT = 600000;
const NEAR_ZERO = .05;
const categories = [
  {name:'近零拔模',color:'#d84a54'},
  {name:'低于阈值',color:'#f4a427'},
  {name:'朝上模侧',color:'#18a98b'},
  {name:'朝下模侧',color:'#4b82d4'}
];
const axes={x:[1,0,0],y:[0,1,0],z:[0,0,1]};
const rad=Math.PI/180;
const number=(v,d=2)=>(+v.toFixed(d)).toLocaleString('zh-CN',{maximumFractionDigits:d});
const mm2=v=>(v>0&&v<.005?'<0.005':number(v))+' mm²';
const ratio=(a,total)=>a>0&&100*a/total<.05?'<0.05%':number(100*a/total,1)+'%';
const finite=v=>Number.isFinite(v.x)&&Number.isFinite(v.y)&&Number.isFinite(v.z);
const validThreshold=t=>Number.isFinite(t)&&t>=.1&&t<=89.9;

function unitDirection(vector) {
  const n=vector?.isVector3?vector.clone():null;
  if(!n||!finite(n)||n.lengthSq()<1e-20||!Number.isFinite(n.lengthSq()))
    throw new Error('开模方向无效，请选择坐标轴或当前视角。');
  return n.normalize();
}

// Expand indexed triangles only after checking the total allocation. Work
// relative to one anchor, preserving detail on translated CAD assemblies.
export function prepareDraft(THREE,parts) {
  if(!Array.isArray(parts)||!parts.length)throw new Error('请先在零件树选中需要检查的零件。');
  let total=0;
  const entries=[];
  for(const p of parts) {
    const g=p.mesh?.geometry,pos=g?.getAttribute('position'),index=g?.index;
    const matrix=p.matrix||p.mesh?.matrixWorld;
    if(!pos||pos.itemSize<3||!matrix?.isMatrix4||p.mesh.isInstancedMesh||
        !matrix.elements.every(Number.isFinite))throw new Error('当前零件缺少有效的静态三角网格或原位坐标。');
    const m=matrix.elements;
    if(m[3]||m[7]||m[11]||m[15]!==1)throw new Error('仅支持仿射变换后的静态网格。');
    const size=index?.count??pos.count;
    const start=g.drawRange?.start||0,end=Math.min(size,start+(g.drawRange?.count??Infinity));
    if(!Number.isSafeInteger(start)||start<0||end<start||!Number.isSafeInteger(end)||(end-start)%3)
      throw new Error('三角网格范围无效，请检查图纸。');
    total+=(end-start)/3;
    if(total>DRAFT_LIMIT)throw new Error('所选超过 60 万个三角面。请减少选择，或以普通精度重开 STEP。');
    const det=matrix.determinant();
    if(!Number.isFinite(det)||det===0)throw new Error('零件存在退化的坐标变换，请先检查图纸。');
    if(end>start)entries.push({pos,index,start,end,matrix,sign:Math.sign(det)});
  }
  if(!entries.length)throw new Error('当前选择没有可检查的三角面。');
  const first=entries[0],anchor=new THREE.Vector3().fromBufferAttribute(first.pos,
    first.index?first.index.getX(first.start):first.start).applyMatrix4(first.matrix);
  if(!finite(anchor))throw new Error('网格坐标无效，请检查原始模型。');
  const vertices=new Float32Array(total*9),normals=new Float32Array(total*3),areas=new Float64Array(total);
  const triangle=new Float64Array(9);
  let count=0,totalArea=0;
  for(const {pos,index,start,end,matrix,sign} of entries) {
    const m=matrix.elements,tx=m[12]-anchor.x,ty=m[13]-anchor.y,tz=m[14]-anchor.z;
    const xyz=pos.itemSize===3&&!pos.normalized&&!pos.isInterleavedBufferAttribute&&!pos.isFloat16BufferAttribute?pos.array:null;
    const faces=index?.array;
    for(let i=start;i<end;i+=3) {
      for(let j=0;j<3;j++) {
        const id=faces?faces[i+j]:i+j,k=j*3;
        const x=xyz?xyz[3*id]:pos.getX(id),y=xyz?xyz[3*id+1]:pos.getY(id),z=xyz?xyz[3*id+2]:pos.getZ(id);
        triangle[k]  =m[0]*x+m[4]*y+m[8]*z+tx;
        triangle[k+1]=m[1]*x+m[5]*y+m[9]*z+ty;
        triangle[k+2]=m[2]*x+m[6]*y+m[10]*z+tz;
      }
      const ax=triangle[3]-triangle[0],ay=triangle[4]-triangle[1],az=triangle[5]-triangle[2];
      const bx=triangle[6]-triangle[0],by=triangle[7]-triangle[1],bz=triangle[8]-triangle[2];
      const nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx;
      const twice=Math.sqrt(nx*nx+ny*ny+nz*nz);
      if(!Number.isFinite(twice))throw new Error('三角面含无效坐标，请检查原始模型。');
      if(!(twice>0))continue;
      for(let k=0;k<9;k++)vertices[count*9+k]=triangle[k];
      // A reflected instance reverses winding. Retain the source shell's
      // normal orientation, as Three.js does for negative determinant meshes.
      const scale=sign/twice;
      normals[3*count]=nx*scale;normals[3*count+1]=ny*scale;normals[3*count+2]=nz*scale;
      areas[count++]=twice*.5;totalArea+=twice*.5;
    }
  }
  if(!count||!Number.isFinite(totalArea))throw new Error('未找到有效面积，请检查退化网格或模型单位。');
  const palette=categories.map(c=>new THREE.Color(c.color).toArray());
  return {anchor,vertices:vertices.subarray(0,count*9),normals:normals.subarray(0,count*3),
    areas:areas.subarray(0,count),totalArea,count,skipped:total-count,parts:entries.length,
    colors:new Uint8Array(count*9),palette};
}

// Signed draft angle is asin(n·d). Compare sines for consistent thresholds
// across the two sides and avoid an inverse trig call for every triangle.
export function classifyDraft(data,direction,threshold=1) {
  if(!validThreshold(threshold))throw new Error('阈值范围为 0.1° 至 89.9°。');
  const d=unitDirection(direction),zero=Math.sin(NEAR_ZERO*rad),limit=Math.sin(threshold*rad);
  const {normals,colors,palette,areas}=data;
  const values=[0,0,0,0],counts=[0,0,0,0];
  for(let i=0,j=0;i<data.count;i++,j+=3) {
    const x=normals[j],y=normals[j+1],z=normals[j+2];
    const dot=x*d.x+y*d.y+z*d.z,abs=Math.abs(dot);
    const category=abs<=zero+1e-8?0:abs<limit-1e-8?1:dot>=0?2:3;
    values[category]+=areas[i];counts[category]++;
    // A little static directional shading preserves shape without the strong
    // specular highlights of the assembly's Phong materials.
    const light=.82+.18*Math.abs(.424*x+.707*y+.566*z);
    const rgb=palette[category];
    const r=Math.round(255*rgb[0]*light),g=Math.round(255*rgb[1]*light),b=Math.round(255*rgb[2]*light);
    for(let k=i*9;k<i*9+9;k+=3) {colors[k]=r;colors[k+1]=g;colors[k+2]=b;}
  }
  return {values,counts,direction:d,threshold,review:values[0]+values[1]};
}

const terms=t=>['≤ 0.05°','> 0.05° 且 < '+number(t)+'°','≥ +'+number(t)+'°','≤ −'+number(t)+'°'];
const directionText=n=>n.toArray().map(x=>String(+x.toFixed(4))).join(' / ');
const warning='按原位网格逐面初筛，包含内部面和贴合面。开口或法线反向可能影响结果，不据此判定倒扣或量产可行性。';
function question(stats) {
  return (stats.review>0?'请在原始实体上复核红、黄区域，':'请在原始实体上复核深腔和侧孔，')+
    '确认分型线、脱模方向和纹理要求。哪些面要改斜度或增加抽芯？请分列模具费用、周期和外观风险。';
}

export function createDraftCheck({THREE,scene,camera,el,getSelected,notify=()=>{},render=()=>{}}) {
  let data=null,stats=null,overlay=null,threshold=1,source='z';
  const $=key=>el.querySelector('[data-dc="'+key+'"]');
  const active=()=>!!overlay;
  function direction(input) {
    if(input==='view')return unitDirection(camera.getWorldDirection(new THREE.Vector3()).negate());
    if(typeof input==='string'&&Object.hasOwn(axes,input.toLowerCase()))
      return new THREE.Vector3(...axes[input.toLowerCase()]);
    return unitDirection(input);
  }
  function report() {
    if(!active()||!stats)return {rows:[]};
    const limits=terms(stats.threshold);
    const amount=v=>mm2(v)+' · '+ratio(v,data.totalArea);
    const rows=[
      ['拔模角初筛',data.parts+' 件 · 网格表面积 '+mm2(data.totalArea)],
      ['开模方向 X / Y / Z',directionText(stats.direction)+' · 正向视为上模侧'],
      ['复核阈值',number(stats.threshold)+'° · 仅用于本次筛查'],
      ['待复核面积',amount(stats.review)],
      ...categories.map(({name},i)=>[name+' '+limits[i],amount(stats.values[i])]),
      ['计算口径','近零与低于阈值按拔模角绝对值分类。'+warning],
      ['供方确认',question(stats)]
    ];
    if(data.skipped)rows.splice(-2,0,['退化面',number(data.skipped,0)+' 个，未计入']);
    return {rows};
  }
  function draw() {
    const d=stats.direction,limits=terms(stats.threshold),t=stats.threshold;
    $('axis').textContent='X / Y / Z　'+directionText(d);
    $('threshold').value=String(t);
    for(const button of el.querySelectorAll('[data-dc-axis]')) {
      const k=button.dataset.dcAxis;
      const match=k==='view'?source==='view':source!=='view'&&Math.abs(d[k])>1-1e-8;
      button.setAttribute('aria-pressed',String(match));
    }
    for(const button of el.querySelectorAll('[data-dc-angle]'))
      button.setAttribute('aria-pressed',String(Number(button.dataset.dcAngle)===t));
    $('summary').textContent=data.parts+' 件 · 网格表面积 '+mm2(data.totalArea);
    $('value').textContent=mm2(stats.review);
    $('pct').textContent=ratio(stats.review,data.totalArea);
    for (const [i,value] of stats.values.entries()) {
      $('range'+i).textContent=limits[i];
      $('amount'+i).textContent=mm2(value);
      $('pct'+i).textContent=ratio(value,data.totalArea);
      $('bar'+i).style.width=(value/data.totalArea*100)+'%';
    }
    $('question').textContent=question(stats);
    $('warning').textContent=warning+(data.skipped?' 已排除 '+number(data.skipped,0)+' 个退化三角面。':'');
  }
  function update(d) {
    stats=classifyDraft(data,d,threshold);
    overlay.geometry.getAttribute('color').needsUpdate=true;
    draw();render();
  }
  function refresh() {
    if(!active())return false;
    update(stats.direction);
    return true;
  }
  function buildPanel() {
    el.classList.add('dc-panel');
    el.innerHTML=`<div class="dc-title">拔模角初筛</div>
      <p class="dc-muted" data-dc="summary"></p>
      <h4>开模方向</h4>
      <div class="dc-tools">${['x','y','z','view'].map((k,i)=>`<button type="button" data-dc-axis="${k}">${['X','Y','Z','取当前视角'][i]}</button>`).join('')}<button type="button" data-dc="flip">反向</button></div>
      <p data-dc="axis" class="dc-axis"></p>
      <p class="dc-muted">取视角时从模型指向相机。旋转查看不改变已取方向。</p>
      <div class="dc-setting"><h4>复核阈值</h4><label><input data-dc="threshold" type="number" aria-label="拔模角复核阈值" min="0.1" max="89.9" step="0.1"> °</label></div>
      <div class="dc-tools">${[.5,1,2,3].map(t=>`<button type="button" data-dc-angle="${t}">${t}°</button>`).join('')}</div>
      <div class="dc-sum" aria-live="polite"><span>待复核</span><strong data-dc="value"></strong><b data-dc="pct"></b></div>
      <div class="dc-bar" aria-hidden="true">${categories.map((c,i)=>`<span data-dc="bar${i}" style="background:${c.color}"></span>`).join('')}</div>
      <div class="dc-table">${categories.map((c,i)=>`<div class="dc-row"><i style="background:${c.color}"></i><span>${c.name}<small data-dc="range${i}"></small></span><b data-dc="amount${i}"></b><span data-dc="pct${i}"></span></div>`).join('')}</div>
      <p class="dc-muted">红、黄两类按拔模角绝对值合计。法向朝开模正向记为上模侧。阈值请按产品要求调整。</p>
      <div class="dc-question"><b>建议向供应商确认</b><p data-dc="question"></p></div>
      <p class="dc-muted" data-dc="warning"></p>`;
    for(const b of el.querySelectorAll('[data-dc-axis]'))b.onclick=()=>{
      try {const d=direction(b.dataset.dcAxis);source=b.dataset.dcAxis;update(d);}
      catch(error){notify(error.message);}
    };
    $('flip').onclick=()=>update(stats.direction.clone().negate());
    for(const b of el.querySelectorAll('[data-dc-angle]'))b.onclick=()=>{
      threshold=Number(b.dataset.dcAngle);refresh();
    };
    const input=$('threshold');
    input.onchange=()=>{
      const value=input.valueAsNumber;
      if(!validThreshold(value)) {
        input.value=String(threshold);notify('请输入 0.1° 至 89.9° 之间的角度');return;
      }
      threshold=Math.round(value*10)/10;refresh();
    };
    input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();input.blur();}};
  }
  function close() {
    if(!overlay)return;
    scene.remove(overlay);overlay.geometry.dispose();overlay.material.dispose();
    overlay=null;stats=null;data=null;
    el.replaceChildren();el.classList.remove('dc-panel');render();
  }
  function open(input='z') {
    if(overlay)close();
    try {
      const d=direction(input);
      data=prepareDraft(THREE,getSelected());
      source=input==='view'?'view':'fixed';
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.BufferAttribute(data.vertices,3));
      geometry.setAttribute('color',new THREE.BufferAttribute(data.colors,3,true).setUsage(THREE.DynamicDrawUsage));
      const material=new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide,toneMapped:false,
        polygonOffset:true,polygonOffsetFactor:0,polygonOffsetUnits:-1});
      overlay=new THREE.Mesh(geometry,material);
      overlay.name='拔模角初筛';overlay.userData.draftCheck=true;
      overlay.position.copy(data.anchor);overlay.renderOrder=2;overlay.raycast=()=>{};
      scene.add(overlay);buildPanel();update(d);
      return true;
    } catch(error) {
      close();data=null;stats=null;
      notify(error.message||'未能生成拔模角初筛，请减少选择。');return false;
    }
  }
  return {open,close,active,refresh,report};
}
