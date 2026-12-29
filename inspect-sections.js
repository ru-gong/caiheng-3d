import * as THREE from './vendor/three/build/three.module.js';
import {sectionMeshes, boxAlong, faceNormal} from './inspect-geometry.js';
import {showSheet,saveSheet,sheetData,sheetMarks} from './inspect-sheet.js';

const V=(...xyz)=>new THREE.Vector3(...xyz);
const axes={x:[1,0,0],y:[0,1,0],z:[0,0,1]};
const fmt=(x,d=2)=>String(+x.toFixed(d));
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const deg=x=>180*x/Math.PI;
const rad=x=>x*Math.PI/180;
const finiteArray=(a)=>Array.isArray(a)&&a.length===3&&a.every(x=>Number.isFinite(x)&&Math.abs(x)<1e12);
const angleOf=n=>[deg(Math.atan2(n.y,n.x)),deg(Math.asin(clamp(n.z,-1,1)))];
const normalOf=(az,elev)=>V(Math.cos(rad(elev))*Math.cos(rad(az)),Math.cos(rad(elev))*Math.sin(rad(az)),Math.sin(rad(elev))).normalize();
const axisOf=n=>Object.keys(axes).find(key=>n.distanceToSquared(V(...axes[key]))<1e-12);
const cutName=id=>'截面 '+(id<=26?String.fromCharCode(64+id):id);
const slider=(field,label,min,max,unit)=>`<div class="iq-slider">
  <label for="iq-${field}-number">${label}</label>
  <input aria-label="${label}滑杆" type="range" min="${min}" max="${max}" step="any" data-slider="${field}">
  <span class="iq-number ${unit==='°'?'iq-degree':''}">
   <input aria-label="${label}" type="number" id="iq-${field}-number" step="${unit==='°'?1:.1}" data-number="${field}"><small>${unit}</small>
  </span>
</div>`;

export function createSections({
  scene,camera,canvas,sectionEl:el,notify,render,setPlane,getParts,getSelected,lookAlong,onChange,isExploded,
  onDraft,startMeasuring,onSectionChange,onSheetMeasure,onSheetUndo,getSheetRecords=()=>[],onProfileSection
}) {
  el.classList.add('iq-panel');
  el.innerHTML=`<div class="iq-head"><strong>截面管理</strong><button class="iq-link" data-sec="add">＋ 新建截面</button></div>
   <div class="iq-flex"><select class="iq-stretch" aria-label="当前截面" data-sec="list"></select>
    <button class="iq-smallButton" data-sec="rename">改名</button><button data-sec="remove" class="iq-smallButton iq-subtle">删除</button></div>
   <input class="iq-name" aria-label="截面名称" maxlength="36" data-sec="name" hidden>
   <div class="iq-row"><label class="iq-checkbox"><input type="checkbox" data-sec="active">启用剖切</label>
    <label class="iq-checkbox"><input type="checkbox" data-sec="flip">反向</label>
    <button class="iq-link" data-sec="look">正视截面</button></div>
   <div class="iq-axis">${['x','y','z'].map((k,i)=>`<button data-axis="${k}" title="通过可见包络中心，法向为 ${k.toUpperCase()}"><i style="--axis:${['#c3554b','#26836a','#477bc5'][i]}"></i>${k.toUpperCase()} 轴</button>`).join('')}</div>
   <div class="iq-actions"><button data-sec="face">拾取一个面</button><button data-sec="three">三点定面</button></div>
   <div class="iq-guide" data-sec="hint"></div>
   <div class="iq-head"><strong>截面位置</strong><button data-sec="center" class="iq-link">移至选中件中心</button></div>
   ${slider('offset','偏移',-1,1,'mm')}
   ${slider('azimuth','方位角',-180,180,'°')}
   ${slider('elevation','仰角',-90,90,'°')}
   <button class="iq-reset-section" data-sec="reset" title="当前截面回到可见模型中心和 X 轴方向，关闭反向，保留其他截面">重置当前位置和角度</button>
   <div class="iq-muted">偏移沿法向，零点为可见包络中心。方位角从 +X 转向 +Y，仰角朝 +Z 为正。</div>
   <hr class="iq-line">
   <div class="iq-head"><strong>截面轮廓</strong><button class="iq-link" data-sec="measure">测量截面 →</button></div>
   <div class="iq-row iq-cut-colors"><label class="iq-checkbox"><input type="checkbox" data-sec="lines" checked>显示交线</label>
    <label class="iq-checkbox"><input type="checkbox" data-sec="fill" checked>填充闭环</label>
    <select data-sec="palette" aria-label="截面配色"><option value="parts">分件着色</option><option value="orange">统一橙色</option></select></div>
   <div class="iq-actions"><button data-sec="sheet" class="iq-primary">二维截面测量</button>
     <button data-sec="svg" title="按毫米导出当前网格交线，仅供评审">导出截面 SVG</button></div>
   <div class="iq-muted">打开二维图可量壁厚、圆弧和孔距，查找薄处或估算型材米重。<a class="iq-more" href="./section-guide.html" target="_blank" rel="noopener">用法与限制</a></div>
   <div class="iq-summary" data-sec="stats" aria-live="polite"></div>`;
  const $=name=>el.querySelector('[data-sec="'+name+'"]');
  let definitions=[], current=-1, lastId=0, enabled=false, picking='', points=[];
  let clipping=null, result=null, revision=0, timer=0, failed=false;
  let visibleBox=new THREE.Box3(), offsetRange={middle:0,radius:1},moving=null;
  let cutGroup=null,sheet=null,partColors=true;
  const getCurrent=()=>definitions[current];
  const currentNormal=()=>V(...getCurrent().n);
  const sceneBox=(parts)=>{
    const b=new THREE.Box3(), tmp=new THREE.Box3();
    for (const p of parts) {
      if (!p.mesh.visible) continue;
      const g=p.mesh.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      b.union(tmp.copy(g.boundingBox).applyMatrix4(p.mesh.matrixWorld));
    }
    return b;
  };
  function refreshBox() {
    visibleBox=sceneBox(getParts());
    if (visibleBox.isEmpty()) visibleBox.set(V(-1,-1,-1),V(1,1,1));
  }
  function createDefinition() {
    const id=++lastId;
    const n=V(1,0,0), anchor=visibleBox.getCenter(V());
    return {id,name:cutName(id),n:n.toArray(),anchor:anchor.toArray(),flip:false,az:0,el:0};
  }
  function updateList() {
    $('list').replaceChildren(...definitions.map((d,i)=>new Option(d.name,String(i))));
    $('list').value=String(current);
    $('name').hidden=true;
    $('remove').disabled=definitions.length===1;
  }
  function guide() {
    $('face').setAttribute('aria-pressed',String(picking==='face'));
    $('three').setAttribute('aria-pressed',String(picking==='three'));
    const text=picking==='face'?'单击参考面，以该面建立截面。':
      picking==='three'?`依次选取三个不共线的点 · ${points.length}/3`:
      enabled?'拖动偏移，或直接输入角度与距离。':'点击轴向或拾取模型上的面，开始剖切。';
    const detail=picking?'已暂时显示完整模型，按 Esc 取消。':
      enabled?'新建可保留当前截面，在列表中随时切换。':'也可选三点定面，或用下方参数创建斜截面。';
    $('hint').innerHTML=`<b>${text}</b><span class="iq-muted">${detail}</span>`;
  }
  function setField(field,value) {
    const slide=el.querySelector('[data-slider="'+field+'"]');
    const number=el.querySelector('[data-number="'+field+'"]');
    if (field==='offset') {
      const limit=Math.max(.001,offsetRange.radius,Math.abs(value));
      slide.min=String(-limit);slide.max=String(limit);
    }
    slide.value=String(value);
    if (number!==document.activeElement) number.value=String(Number(value.toFixed(4)));
  }
  function sync() {
    const d=getCurrent(); if (!d) return;
    const n=currentNormal();
    offsetRange=boxAlong(visibleBox,n);
    $('active').checked=enabled;
    $('flip').checked=d.flip;
    $('look').disabled=!enabled||!!picking;
    $('measure').disabled=!result?.lines.length||!enabled||!!picking;
    for (const button of el.querySelectorAll('[data-axis]')) {
      button.setAttribute('aria-pressed',String(button.dataset.axis===axisOf(n)));
    }
    setField('azimuth',d.az);setField('elevation',d.el);
    setField('offset',n.dot(V(...d.anchor))-offsetRange.middle);
    guide();
  }
  function rows() {
    if (!enabled || !getCurrent() || picking) return [];
    const d=getCurrent(), n=currentNormal();
    const lines=[
      ['当前截面', d.name+(d.flip?' · 反向':'')],
      ['单位法向', n.toArray().map(x=>fmt(x,5)).join(' / ')],
      ['原点沿法向至截面',fmt(n.dot(V(...d.anchor)),4)+' mm'],
      ['方位角 / 仰角',fmt(d.az)+'° / '+fmt(d.el)+'°']
    ];
    if (!result) return [...lines,['轮廓',moving?'移动中':failed?'计算失败':'计算中']];
    if (result.truncated) return [...lines,['轮廓','超出计算上限，请缩小范围']];
    if (!result.parts) return [...lines,['轮廓','未与可见零件相交']];
    lines.push(['相交零件',result.parts+' 件'],
      ['截面跨度 U × V',fmt(result.width)+' × '+fmt(result.height)+' mm'],
      ['交线总长',fmt(result.perimeter)+' mm'],
      ['截面积合计',result.area==null?(result.openParts+result.complexParts)+' 件交线未闭合或复杂，未计总面积':fmt(result.area)+' mm²'],
      ...(result.area==null&&result.closedParts?[['闭合件小计',result.closedParts+' 件 · '+fmt(result.closedArea)+' mm²']]:[]),
      ['截面口径','按可见网格逐件累加，扣除同件内孔，跨件重叠未合并。'+(isExploded()?'按爆炸位置剖切。':'')]);
    return lines;
  }
  function showStats() {
    $('measure').disabled=!result?.lines.length||!enabled||!!picking;
    for (const k of ['sheet','svg']) $(k).disabled=$('measure').disabled||!!result?.truncated;
    const line=(label,value,major=false)=>`<div class="iq-row"><span>${label}</span><strong class="${major?'iq-value':''}">${value}</strong></div>`;
    let body='';
    if (!enabled || picking) body='<div class="iq-muted">启用后计算当前可见零件与平面的交线。</div>';
    else if (moving) body='<div class="iq-muted">正在移动截面，松开后更新交线与截面积。</div>';
    else if (failed) body='<div class="iq-warn">轮廓计算失败。可先放大选中的少量零件，再建截面。</div>';
    else if (!result) body='<div class="iq-muted">正在计算交线与截面积…</div>';
    else if (result.truncated) body='<div class="iq-warn">轮廓过多，只显示部分交线。请放大选中件后再剖切。</div>';
    else if (!result.parts) body='<div class="iq-muted">截面与可见零件未相交，请调整偏移或角度。</div>';
    else {
      const {u,v}=result.frame;
      const axisLabel=dir=>['X','Y','Z'].find((_,i)=>Math.abs(dir.getComponent(i))>.99999999);
      const a=axisLabel(u),b=axisLabel(v);
      body=line('截面积合计',result.area==null?'待复核':fmt(result.area)+' mm²',true)+
        line(a&&b?`跨度 ${a} × ${b}`:'跨度 U × V',fmt(result.width)+' × '+fmt(result.height)+' mm')+
        line('交线总长',fmt(result.perimeter)+' mm')+
        line('相交零件 / 闭合环',result.parts+' 件 / '+result.loops+' 环');
      if (result.openParts||result.complexParts) {
        if (result.closedParts) body+=line('闭合件小计',result.closedParts+' 件 · '+fmt(result.closedArea)+' mm²');
        body+=`<div class="iq-warn">${result.openParts+result.complexParts} 件有开口、分支或复杂交线，未计入小计。可在「二维截面测量」中筛选待复核件。</div>`;
      }
      if (result.fillLimited) body+='<div class="iq-muted">部分复杂闭环只绘制交线。</div>';
      if (isExploded()) body+='<div class="iq-warn">当前剖切基于爆炸位置，收拢后再核对装配关系。</div>';
      body+='<div class="iq-muted iq-note">基于可见网格，逐件计入面积和周长。扣除同件内孔，跨件重叠重复计入。</div>';
    }
    $('stats').innerHTML=body;
  }
  function discard() {
    revision++; clearTimeout(timer);
    if (sheet?.open) sheet.close();
    sheet=null;
    if (cutGroup) {
      scene.remove(cutGroup);
      for (const child of cutGroup.children) {child.geometry.dispose();child.material.dispose();}
      cutGroup=null;
    }
    result=null;failed=false;
  }
  // Keep the same two draw calls for a single part or thousands of parts.
  // Only colors change on selection. The exact intersection points remain
  // independent from the small display offset and from all hit tests.
  const gold=new THREE.Color(0xffbd39),brown=new THREE.Color(0xa3420c);
  const ink=new THREE.Color(0x17354a),mist=new THREE.Color(0xd4dfe4);
  function refreshColors() {
    if(!cutGroup||!result)return false;
    const fill=cutGroup.children.find(c=>c.isMesh)?.geometry.getAttribute('color');
    const edge=cutGroup.children.find(c=>c.isLineSegments)?.geometry.getAttribute('color');
    let count=0,fallback=null;
    for(const r of result.ranges) {
      if(r.part.selected==null&&!fallback)fallback=new Set(getSelected().map(p=>p.mesh));
      r.selected=r.part.selected??fallback.has(r.part.mesh);
      if(r.selected)count++;
    }
    const paint=(attr,begin,end,c)=>{
      if(!attr)return;
      const buf=attr.array;
      for(let i=begin;i<end;i+=3) {buf[i]=c.r;buf[i+1]=c.g;buf[i+2]=c.b;}
    };
    let changed=false;
    for (const [i,r] of result.ranges.entries()) {
      const key=(partColors?4:0)+(r.selected?(count>1?3:2):count?1:0);
      if(r.styleKey===key)continue;
      r.styleKey=key;changed=true;
      const part=r.part;
      const base=part.auto||part.displayColor;
      const color=new THREE.Color(0xffae52),line=brown.clone();
      if(partColors) {
        if(base?.isColor)color.copy(base).offsetHSL(0,.08,.065);
        else color.setHSL(((part.id??i)*.381966+.52)%1,.58,.65,THREE.SRGBColorSpace);
        line.copy(color).multiplyScalar(.17).lerp(ink,.22);
      }
      if(r.selected) {
        if(count===1||!partColors)color.copy(gold);
        else color.lerp(gold,.29);
        line.setHex(0x9b3804);
      } else if(count&&partColors) {
        color.lerp(mist,.39);
      }
      r.fillColor=color;r.edgeColor=line;
      paint(fill,r.fillBegin,r.fillEnd,color);paint(edge,r.begin,r.end,line);
    }
    if(changed) {
      if(fill)fill.needsUpdate=true;
      if(edge)edge.needsUpdate=true;
    }
    return changed;
  }
  // The displayed cap is a generated mesh. Resolve the exact unshifted
  // triangle back to its owning part before considering the back wall.
  function capHits(ray,through=false) {
    if(!clipping||clipping.distanceToPoint(ray.origin)>=0||!result?.fill?.length||result.truncated||!$('fill').checked)return [];
    const q=ray.intersectPlane(clipping,V());
    if(!q)return [];
    const hits=[],a=V(),b=V(),c=V(),pt=V(),coords=result.fill;
    for(const range of result.ranges){
      const part=range.part;
      if(!part.mesh.visible||(!through&&part.faded)||range.fillEnd<=range.fillBegin)continue;
      if(part.current&&part.current.distanceToPoint(q)>1e-4)continue;
      for(let k=range.fillBegin;k<range.fillEnd;k+=9){
        if(ray.intersectTriangle(a.fromArray(coords,k),b.fromArray(coords,k+3),c.fromArray(coords,k+6),false,pt)){
          hits.push({point:q.clone(),distance:q.distanceTo(ray.origin),part,object:part.mesh,sectionCap:true});break;
        }
      }
    }
    return hits;
  }
  // A cut face is a valid reference plane, but not a real surface for
  // thickness or a substitute for a hole wall. Keep that distinction visible.
  const capRay=new THREE.Raycaster(),capPatches=new WeakMap();
  function capFace(event,hit){
    if(!clipping||!result?.fill?.length||result.truncated||!$('fill').checked)return null;
    const rect=canvas.getBoundingClientRect();
    if(!rect.width||!rect.height||!Number.isFinite(event.clientX+event.clientY))return null;
    capRay.setFromCamera({x:2*(event.clientX-rect.left)/rect.width-1,y:1-2*(event.clientY-rect.top)/rect.height},camera);
    const ray=capRay.ray,first=capHits(ray)[0];
    if(!first||hit?.distance<first.distance-1e-5)return null;
    const range=result.ranges.find(r=>r.part===first.part);
    if(!capPatches.has(range))capPatches.set(range,{world:true,values:result.fill.subarray(range.fillBegin,range.fillEnd)});
    return {point:first.point,normal:clipping.normal.clone(),mesh:first.object,hit:first,
      kind:'face',patch:capPatches.get(range),tip:'剖切平面'};
  }
  function drawSection() {
    if (!result?.lines.length || !clipping) return;
    cutGroup=new THREE.Group();
    cutGroup.name='截面辅助图形';
    const shift=Math.max(1e-6,visibleBox.min.distanceTo(visibleBox.max)*2e-6);
    cutGroup.position.copy(clipping.normal).multiplyScalar(shift);
    cutGroup.userData.inspect=true;
    function add(data,material,isLine) {
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.BufferAttribute(data,3));
      geometry.setAttribute('color',new THREE.BufferAttribute(new Float32Array(data.length),3).setUsage(THREE.DynamicDrawUsage));
      const object=isLine?new THREE.LineSegments(geometry,material):new THREE.Mesh(geometry,material);
      object.raycast=()=>{};
      object.renderOrder=isLine?71:70;
      object.userData.inspect=true;
      object.visible=isLine?$('lines').checked:$('fill').checked;
      cutGroup.add(object);
    }
    if (result.fill.length && !result.truncated) {
      add(result.fill,new THREE.MeshBasicMaterial({
        vertexColors:true,transparent:true,opacity:.93,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,
        polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2,toneMapped:false
      }),false);
    }
    add(result.lines,new THREE.LineBasicMaterial({
      vertexColors:true,transparent:true,opacity:1,depthWrite:false,depthTest:true,toneMapped:false
    }),true);
    refreshColors();
    scene.add(cutGroup);
  }
  // The renderer and edge materials hold the clipping plane by reference.
  // During a drag discard stale caps once, then move this same plane. Only
  // the final commit rebuilds contours and invalidates the orbit pivot.
  function sectionPosition(){
    const d=getCurrent();
    if(!enabled||!clipping||picking||!d)return null;
    const offset=currentNormal().dot(V(...d.anchor))-offsetRange.middle;
    const limit=Math.max(.001,offsetRange.radius,Math.abs(offset));
    return {id:d.id,n:[...d.n],anchor:[...d.anchor],flip:d.flip,offset,min:-limit,max:limit};
  }
  function moveSection(offset,commit=false,id){
    const pos=sectionPosition();
    if(!pos||sheet?.open||!Number.isFinite(offset)||Math.abs(offset)>1e10||id!=null&&pos.id!==id)return false;
    const d=getCurrent(),n=currentNormal(),from=moving||pos;
    d.anchor=V(...from.anchor).addScaledVector(n,offset-from.offset).toArray();
    if(commit){apply();return true;}
    if(!moving){
      moving=from;discard();showStats();onSectionChange();
    }
    clipping.constant=-clipping.normal.dot(V(...d.anchor));
    setField('offset',offset);render();return true;
  }
  function apply(delay=0) {
    moving=null;discard();
    const d=getCurrent();
    clipping=null;
    if (enabled && !picking && d) {
      const n=currentNormal().multiplyScalar(d.flip?1:-1);
      clipping=new THREE.Plane().setFromNormalAndCoplanarPoint(n,V(...d.anchor));
    }
    setPlane(clipping);
    sync();showStats();onSectionChange();render();onChange();
    if (!clipping) return;
    const id=revision;
    const plane=new THREE.Plane().setFromNormalAndCoplanarPoint(currentNormal(),V(...d.anchor));
    timer=setTimeout(async()=>{
      try {
        const output=await sectionMeshes(getParts(),plane,{cancelled:()=>id!==revision});
        if (id!==revision || !output) return;
        result=output;
        drawSection();showStats();render();onChange();
      } catch (error) {
        if (id!==revision) return;
        console.warn('截面交线未生成',error);
        failed=true;showStats();render();onChange();
      }
    },delay);
  }
  function stopPicking() {picking='';points=[];onDraft([]);}
  function putNormal(n,anchor) {
    const d=getCurrent();d.n=n.normalize().toArray();d.anchor=anchor.toArray();
    [d.az,d.el]=angleOf(n);
    enabled=true;stopPicking();apply();
  }
  function setAxis(axis) {
    const k=String(axis).toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(axes,k)) return;
    refreshBox();
    putNormal(V(...axes[k]),visibleBox.getCenter(V()));
  }
  function resetCurrentSection(){
    const d=getCurrent();
    if(!d)return false;
    stopPicking();refreshBox();
    d.n=[1,0,0];d.anchor=visibleBox.getCenter(V()).toArray();
    d.az=d.el=0;d.flip=false;
    for(const field of el.querySelectorAll('[data-number]'))field.value='0';
    apply();
    notify('当前截面已回到可见模型中心 · X 轴方向'+(enabled?'':'，剖切保持关闭'));
    return true;
  }
  $('reset').onclick=resetCurrentSection;
  function setParameter(field,value,delay) {
    if (!Number.isFinite(value)) {sync();return;}
    const d=getCurrent();
    if (field==='offset') {
      d.anchor=visibleBox.getCenter(V()).addScaledVector(currentNormal(),clamp(value,-1e10,1e10)).toArray();
    } else {
      if (field==='azimuth') d.az=clamp(value,-180,180);
      if (field==='elevation') d.el=clamp(value,-90,90);
      d.n=normalOf(d.az,d.el).toArray();
    }
    enabled=true;stopPicking();apply(delay);
  }
  for (const input of el.querySelectorAll('[data-slider]')) input.addEventListener('input',()=>setParameter(input.dataset.slider,input.valueAsNumber,85));
  for (const input of el.querySelectorAll('[data-number]')) {
    input.addEventListener('change',()=>{
      setParameter(input.dataset.number,input.valueAsNumber,0);
      input.value=String(Number(Number(el.querySelector('[data-slider="'+input.dataset.number+'"]').value).toFixed(4)));
    });
    input.addEventListener('keydown',e=>{if(e.key==='Enter') input.blur();});
  }
  for (const btn of el.querySelectorAll('[data-axis]')) btn.addEventListener('click',()=>setAxis(btn.dataset.axis));
  $('list').addEventListener('change',()=>{
    stopPicking();current=Number($('list').value);enabled=true;updateList();apply();
  });
  $('rename').addEventListener('click',()=>{
    const field=$('name');field.hidden=false;field.value=getCurrent().name;field.focus();field.select();
  });
  $('name').addEventListener('keydown',e=>{
    if(e.key==='Enter') $('name').blur();
    else if(e.key==='Escape') {$('name').value=getCurrent().name;$('name').blur();e.stopPropagation();}
  });
  $('name').addEventListener('blur',()=>{
    const name=$('name').value.trim().slice(0,36);
    if (name) getCurrent().name=name;
    updateList();onChange();
  });
  $('add').addEventListener('click',()=>{
    if(definitions.length>=500){notify('当前图纸已保存 500 个截面，请先移除不需要的截面');return;}
    stopPicking();
    const next=createDefinition(),prior=getCurrent();
    if (prior) {
      next.n=[...prior.n];next.anchor=[...prior.anchor];
      next.flip=prior.flip;next.az=prior.az;next.el=prior.el;
    }
    definitions.push(next);current=definitions.length-1;enabled=true;
    updateList();apply();notify('已新建'+next.name+'，可继续调整方向与位置');
  });
  $('remove').addEventListener('click',()=>{
    if (definitions.length<=1) return;
    stopPicking();definitions.splice(current,1);current=Math.min(current,definitions.length-1);updateList();apply();
  });
  $('active').addEventListener('change',()=>{stopPicking();enabled=$('active').checked;apply();});
  $('flip').addEventListener('change',()=>{stopPicking();getCurrent().flip=$('flip').checked;enabled=true;apply();});
  $('look').addEventListener('click',()=>{if(clipping) lookAlong(clipping.normal.clone().negate());});
  $('palette').addEventListener('change',()=>{
    partColors=$('palette').value==='parts';
    refreshColors();render();onChange();
  });
  for (const name of ['lines','fill']) $(name).addEventListener('change',()=>{
    if(cutGroup) for (const c of cutGroup.children) c.visible=$(c.isLineSegments?'lines':'fill').checked;
    render();onChange();
  });
  $('measure').addEventListener('click',()=>{
    if (!result?.lines.length) return;
    $('lines').checked=true;
    if(cutGroup) for (const c of cutGroup.children) if(c.isLineSegments) c.visible=true;
    startMeasuring();render();
  });
  $('sheet').addEventListener('click',()=>{
    if(result?.lines.length&&!result.truncated)sheet=showSheet(result,getCurrent().name,onSheetMeasure,onSheetUndo,{
      sectionId:getCurrent().id,records:getSheetRecords(),exploded:isExploded(),onProfileSection
    });
  });
  $('svg').addEventListener('click',()=>{
    if(!result?.lines.length||result.truncated)return;
    const data=sheetData(result);
    saveSheet(data,getCurrent().name,sheetMarks(data,getSheetRecords(),getCurrent().id));
  });
  $('center').addEventListener('click',()=>{
    const b=sceneBox(getSelected());
    if (b.isEmpty()) {notify('请先在零件树选择一个可见零件');return;}
    getCurrent().anchor=b.getCenter(V()).toArray();
    stopPicking();enabled=true;apply();
  });
  for (const pick of ['face','three']) $(pick).addEventListener('click',()=>{
    const next=picking===pick?'':pick;
    stopPicking();picking=next;apply();
  });
  function click(hit,sample) {
    if (!picking) return false;
    if (picking==='face'&&!hit || picking==='three'&&!sample) {notify('请点击模型表面或靠近轮廓');return true;}
    if (picking==='face') {
      const n=faceNormal(hit);
      if (!n) {notify('该处没有有效的三角面，请重选');return true;}
      if (n.dot(camera.isOrthographicCamera?camera.getWorldDirection(camera.position.clone()).negate():camera.position.clone().sub(hit.point))<0) n.negate();
      getCurrent().flip=false;
      putNormal(n,hit.point.clone());return true;
    }
    if (!sample) return true;
    if (points.some(p=>p.point.distanceToSquared(sample.point)<1e-14)) {notify('请换一个位置');return true;}
    points.push(sample);
    if (points.length<3) {onDraft(points);guide();render();return true;}
    const [a,b,c]=points.map(p=>p.point);
    const ab=b.clone().sub(a),ac=c.clone().sub(a),n=V().crossVectors(ab,ac);
    if (n.lengthSq()<1e-10*ab.lengthSq()*ac.lengthSq()) {
      points.pop();notify('三个点接近共线，请重选第三点');return true;
    }
    if (n.dot(camera.isOrthographicCamera?camera.getWorldDirection(camera.position.clone()).negate():camera.position.clone().sub(a))<0) n.negate();
    getCurrent().flip=false;putNormal(n,a);return true;
  }
  function cancel() {
    if (!picking) return false;
    stopPicking();apply();return true;
  }
  function clearSection() {if(!enabled&&!picking)return;stopPicking();enabled=false;apply();}
  function reset() {
    stopPicking();refreshBox();lastId=0;definitions=[createDefinition()];
    current=0;enabled=false;$('lines').checked=true;$('fill').checked=true;
    partColors=true;$('palette').value='parts';
    updateList();apply();
  }
  function planeState() {
    return {enabled,current,definitions:definitions.map(d=>({...d,n:[...d.n],anchor:[...d.anchor]})),
      fill:$('fill').checked,lines:$('lines').checked,partColors};
  }
  function restorePlane(state) {
    if(!state || !Array.isArray(state.definitions) || !state.definitions.length) {reset();return;}
    const valid=[];
    for (const [i,item] of state.definitions.slice(0,500).entries()) {
      if (!finiteArray(item?.n) || !finiteArray(item?.anchor)) continue;
      const n=V(...item.n);
      if (n.lengthSq()<1e-14) continue;
      n.normalize(); const [az,el]=angleOf(n);
      const id=Number.isSafeInteger(item.id)&&item.id>0&&item.id<1e7?item.id:i+1;
      const name=String(item.name||cutName(id)).slice(0,36);
      valid.push({id,name,n:n.toArray(),anchor:[...item.anchor],flip:!!item.flip,az,el});
    }
    if(!valid.length) {reset();return;}
    stopPicking();refreshBox();definitions=valid;lastId=Math.max(...definitions.map(d=>d.id));
    current=Number.isInteger(state.current)?clamp(state.current,0,valid.length-1):0;
    enabled=!!state.enabled;$('fill').checked=state.fill!==false;$('lines').checked=state.lines!==false;
    partColors=state.partColors!==false;$('palette').value=partColors?'parts':'orange';
    updateList();apply();
  }
  function onVisibilityChange() {
    refreshBox();
    if (enabled || picking) apply(80);
    else sync();
  }
  visibleBox.set(V(-1,-1,-1),V(1,1,1));
  definitions=[createDefinition()];current=0;
  updateList();sync();showStats();
  return {
    sectionPosition,moveSection,capHits,capFace,click,cancel,reset,resetCurrentSection,clearSection,setAxis,rows,planeState,restorePlane,onVisibilityChange,refreshColors,
    clearMeasurements:()=>{if(sheet?.open)sheet.clearMeasurements();},
    picking:()=>picking,plane:()=>clipping,contour:()=>$('lines').checked?result:null
  };
}

