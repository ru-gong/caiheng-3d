import * as T from './vendor/three/build/three.module.js';
import {circumcircle,closestCircle,detectCircularEdge,faceNormal,pointAngle,planeGap,wallThickness} from './inspect-geometry.js';
import {createRimPanel} from './rim-panel.js';
import {createMarkup,projectionEndpoints} from './inspect-overlay.js';
import {createSnap,completeRim} from './inspect-snap.js';
import {createSections} from './inspect-sections.js';
import {fittedGap} from './inspect-contours.js';
import {smartEntity,smartDimension,decodeSmart,sameEntity,inspectionBox} from './inspect-smart.js';

const modes={
  smart:['智能测量',2,'点边看长度或半径，点面看面积','再点一个对象量距离或夹角。','M3 17 17 3l4 4L7 21ZM8 12l3 3M12 8l2 2M16 17h5M18.5 14.5v5'],
  distance:['两点距离',2,'依次点击起点和终点','同时给出 X、Y、Z 方向分量。','M5 19 19 5M5 13v6h6M13 5h6v6M3 5h4M17 19h4'],
  thickness:['法向厚度',1,'单击待测的外表面','沿所点面的法线，量至同一零件的下一层表面。','M3 5h18M3 19h18M12 7v10M9 10l3-3 3 3M9 14l3 3 3-3'],
  diameter:['圆径测量',3,'点击圆边或孔壁，也可选三点','先尝试识别闭合圆边。未识别时，沿同一圆周分散取三点。','M17.66 6.34a8 8 0 1 1-11.32 11.32 8 8 0 1 1 11.32-11.32M4 20 20 4'],
  centers:['圆心距',2,'依次点击两个圆心、圆边或孔壁','主值为两个圆心的空间直线距离。平行圆另列轴线距和轴向差。','M11 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M21 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M7 12h10M7 5v3M17 5v3M7 5h10'],
  angle:['三点角度',3,'依次点击起点、角顶点、终点','第二点是角顶点，测量两个方向之间的夹角。','M3 19h18M3 19 17 5M13 19a10 10 0 0 0-3-7'],
  parallel:['平行面距',2,'依次点击两个平行面','取第一个点到第二个平面的垂直距离。','M4 8h12l4-4H8ZM4 20h12l4-4H8ZM12 9v6M9 12l3-3 3 3'],
  faceAngle:['两面夹角',2,'依次点击两个平面','取两平面的锐角或直角，同时列出补角。','M4 19 14 8l6 4-10 9ZM4 19V6l6-3v10M13 8l5-4'],
  pointPlane:['点到面',2,'先取一点，再点目标平面','计算该点至无限延伸平面的垂直距离。','M3 20h12l6-6H9ZM12 4v11M12 12h3v3M10 4a2 2 0 1 0 4 0 2 2 0 1 0-4 0'],
  coordinate:['点坐标',1,'点击待查询的位置','记录取点时的世界 X、Y、Z 坐标。','M4 12h16M12 4v16M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0'],
  bbox:['外形尺寸',1,'单击一个零件，测量外形','也可用下方按钮测量整个选择。沿世界 X、Y、Z 轴计算包络。','M4 7 12 3l8 4v10l-8 4-8-4ZM4 7l8 4 8-4M12 11v10']
};
const V=(...xyz)=>new T.Vector3(...xyz);
const f=(x,d=2)=>String(+x.toFixed(d));
const length=x=>x>1e-7&&x<.005?'<0.005 mm':f(x)+' mm';
const xyzt=(p,precision=2)=>['X','Y','Z'].map((a,i)=>a+' '+f(p.getComponent(i),precision)).join('  ')+' mm';
const icon=d=>`<svg viewBox="0 0 24 24" class="iq-ico" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const elem=(tag,cls,text)=>{const e=document.createElement(tag);e.className=cls;e.textContent=text;return e;};
const snapOptions={
  auto:['自动','靠近轮廓、端点或圆心自动吸附，按 Alt 自由取点。'],
  face:['面上','在高亮面上取点，忽略轮廓和圆心。'],
  center:['圆心','点完整圆边或空心处的十字，取拟合圆心。重叠时请靠近目标圆边。'],
  edge:['线段','仅沿外轮廓与折边取点，忽略三角网格对角线。'],
  middle:['中点','靠近完整直线段，吸附两端之间的中点。'],
  vertex:['顶点','仅取轮廓和折边的端点，圆弧上是网格顶点。']
};

// Keep the standard 3D modes and numeric anchors in session files. A sheet
// annotation additionally identifies its construction and original plane.
const constructions={
  free:['distance','截面点距'],u:['distance','截面 U 向'],v:['distance','截面 V 向'],
  wall:['thickness','截面壁厚'],thin:['thickness','截面薄处候选'],
  radius:['distance','截面弧半径'],diameter:['diameter','截面圆径'],centers:['centers','截面圆心距']
};
const recordType=r=>r.sheet?constructions[r.sheet.kind][1]:r.mode==='smart'?r.title:r.cylinder?'圆柱段长':r.rimPair?'圆心距 A'+r.rimPair.join('–A'):modes[r.mode][0];
function dimensionText(key,points,slope=null,ringCount=0,sheet,cylinder=false) {
  const [a,b,c]=points;
  if(sheet) {
    const mm=x=>f(x,3)+' mm';
    if(sheet.kind==='radius')return {label:'R '+mm(a.distanceTo(b)),details:['网格圆弧拟合 · 请按原图核对','圆心 '+xyzt(a)]};
    if(key==='thickness') {
      const details=['沿截面边线法向 · 对侧偏角 '+f(slope)+'°'];
      if(sheet.rings) {
        const gap=fittedGap(a,b,sheet.rings.map(p=>V(...p)));
        if(gap!=null)details.push('按两条拟合圆边计算，圆间净距约 '+mm(gap)+'，请按原图核对。');
      }
      details.push('局部网格读数，斜切可放大结果，不代表整件最薄处。');
      return {label:(sheet.kind==='thin'?'薄处候选 ':'截面壁厚 ')+mm(a.distanceTo(b)),details};
    }
    if(key==='distance')return {label:mm(a.distanceTo(b)),details:['Δ '+xyzt(b.clone().sub(a))]};
    if(key==='centers') {
      const circles=[circumcircle(a,b,c),circumcircle(...points.slice(3))];
      return {circles,label:'圆心距 '+mm(circles[0].center.distanceTo(circles[1].center)),
        details:['两圆直径 '+circles.map(r=>mm(r.radius*2)).join(' / '),'按同一截面的两条闭合圆边拟合']};
    }
  }
  if (key==='distance') return {label:length(a.distanceTo(b)),details:['Δ '+xyzt(b.clone().sub(a))]};
  if (key==='coordinate') return {label:xyzt(a),details:['取点时的世界坐标']};
  if (key==='centers') {
    const ringA=circumcircle(a,b,c),ringB=circumcircle(...points.slice(3));
    const delta=ringB.center.clone().sub(ringA.center);
    const tilt=Math.acos(Math.min(1,Math.abs(ringA.normal.dot(ringB.normal))))*180/Math.PI;
    const details=['两圆直径 '+length(ringA.radius*2)+' / '+length(ringB.radius*2)];
    // The dimension spans two actual circle centres, including any axial offset.
    const label=(cylinder?'段长 ':'圆心距 ')+(cylinder?f(delta.length(),3)+' mm':length(delta.length()));
    if(cylinder)details.push('两端拟合圆心距 · 孔型需按剖切复核');
    if (tilt<=.1) {
      const depth=delta.dot(ringA.normal);
      const spacing=delta.clone().addScaledVector(ringA.normal,-depth).length();
      details.push('轴线距 '+length(spacing)+' · 轴向差 '+length(Math.abs(depth)),
        '以首圆平面为基准 · 平行容差 0.1°');
    } else details.push('圆轴夹角 '+f(tilt)+'°，按空间圆心距计算');
    details.push('取点圆心 Δ '+xyzt(delta));
    return {label,circles:[ringA,ringB],details};
  }
  if (key==='angle') return {label:f(pointAngle(a,b,c))+'°',details:['两边 '+length(a.distanceTo(b))+' / '+length(b.distanceTo(c))]};
  if (key==='diameter') {
    const circle=circumcircle(a,b,c);
    const longest=Math.max(a.distanceTo(b),b.distanceTo(c),a.distanceTo(c));
    const details=['半径 '+length(circle.radius),'圆心 '+xyzt(circle.center)];
    details.push(ringCount?'闭环识别 · '+ringCount+' 个网格顶点，请核对圆形特征':'三点拟合圆');
    if (longest<circle.radius*.65) details.push('三点过于集中，建议沿圆周分散取点复核。');
    return {label:'Ø '+(sheet?f(circle.radius*2,3)+' mm':length(circle.radius*2)),circle,details};
  }
  if (key==='thickness') {
    const details=['沿所点面法线至首次相交处'];
    if (slope!=null&&slope>.5) details.push('对侧倾斜 '+f(slope)+'°，此值为局部法向距离。');
    return {label:length(a.distanceTo(b)),details};
  }
  if (key==='parallel'||key==='pointPlane') return {label:length(a.distanceTo(b)),
    details:[key==='parallel'?'按局部三角面计算，平行容差 0.1°':'到目标平面的垂直距离，垂足可在面外']};
  if (key==='faceAngle') {
    const angle=pointAngle(a,b,c);
    return {label:f(angle)+'°',details:['补角 '+f(180-angle)+'° · 图中示意法向夹角']};
  }
  if (key==='bbox') {
    const size=points[7].clone().sub(a);
    return {label:size.toArray().map(x=>f(x)).join(' × ')+' mm',
      axes:size.toArray().map((x,i)=>x>1e-8?'XYZ'[i]+' '+length(x):''),
      details:['X × Y × Z · 世界轴包络','包络体积 '+f(size.x*size.y*size.z/1000)+' cm³']};
  }
}

function sources(meshes,parts) {
  const associated=new Set(meshes),names=[];
  for(const part of parts) if (associated.has(part.mesh)) {
    const value=String(part.name||part.mesh.name||'未命名零件');
    if (!names.includes(value)) names.push(value);
    if (names.length===3) break;
  }
  return names.join(' / ')+(associated.size>1?' · '+associated.size+' 件':'');
}

// Session files contain numeric geometry and part IDs. Never trust restored
// display strings, calculated amounts, SVG or HTML from an imported session.
function parseInspectState(state,parts) {
  function check(ok) {if (!ok) throw new Error('测量或截面记录格式无效，或与当前模型不匹配。');}
  const bool=x=>typeof x==='boolean';
  const id=x=>Number.isSafeInteger(x)&&x>0&&x<=10000000;
  const mode=x=>typeof x==='string'&&Object.hasOwn(modes,x);
  const vec=a=>Array.isArray(a)&&a.length===3&&a.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e11);
  const unit=a=>vec(a)&&Math.abs(V(...a).lengthSq()-1)<1e-7;
  check(state?.version===1&&mode(state.mode)&&bool(state.show)&&bool(state.snap)&&bool(state.sectionOnly));
  const plane=state.plane;
  check(plane&&bool(plane.enabled)&&bool(plane.lines)&&bool(plane.fill)&&
    (plane.partColors===undefined||bool(plane.partColors))&&Array.isArray(plane.definitions)&&
    plane.definitions.length>=1&&plane.definitions.length<=500&&Number.isInteger(plane.current)&&
    plane.current>=0&&plane.current<plane.definitions.length);
  const used=new Set();
  for(const d of plane.definitions) {
    check(d&&id(d.id)&&!used.has(d.id)&&typeof d.name==='string'&&d.name.trim()&&d.name.length<=36&&
      !/[\u0000-\u001f]/.test(d.name)&&unit(d.n)&&vec(d.anchor)&&bool(d.flip)&&Number.isFinite(d.az)&&
      Math.abs(d.az)<=180.00001&&Number.isFinite(d.el)&&Math.abs(d.el)<=90.00001);
    used.add(d.id);
  }
  check(Array.isArray(state.records)&&state.records.length<=10000);
  used.clear();
  let totalRefs=0;
  return state.records.map(r=>{
    check(r&&id(r.id)&&!used.has(r.id)&&mode(r.mode)&&bool(r.show)&&bool(r.exploded));
    used.add(r.id);
    const count=r.mode==='bbox'?8:r.mode==='centers'?6:r.mode==='coordinate'?1:['distance','thickness'].includes(r.mode)?2:3;
    check(Array.isArray(r.points)&&(r.mode==='smart'?r.points.length>=1&&r.points.length<=8:r.points.length===count)&&r.points.every(vec));
    check(r.slope===null || (r.mode==='thickness'&&Number.isFinite(r.slope)&&r.slope>=0&&r.slope<=90.0001));
    check(r.ringCount==null||r.ringCount===0||(r.mode==='diameter'&&Number.isInteger(r.ringCount)&&r.ringCount>=12&&r.ringCount<=50000));
    check(r.sectionName==null||(typeof r.sectionName==='string'&&r.sectionName.length<=36&&!/[\u0000-\u001f]/.test(r.sectionName)));
    const points=r.points.map(a=>V(...a)),[a,b,c]=points;
    let sheet,smart;
    if(r.mode==='smart'){
      const entities=decodeSmart(points,r.spec);
      check(!!entities&&!r.sectionName);
      smart=smartDimension(entities);
    }else check(r.spec===undefined);
    if(r.sheet!==undefined) {
      const s=r.sheet;
      check(s&&id(s.id)&&unit(s.normal)&&r.sectionName&&typeof s.kind==='string'&&
        Object.hasOwn(constructions,s.kind)&&constructions[s.kind][0]===r.mode);
      if(r.mode==='thickness')check(Number.isFinite(r.slope)&&r.slope<=14.0001);
      const normal=V(...s.normal);
      check(points.every(p=>Math.abs(normal.dot(p.clone().sub(a)))<=1e-4));
      sheet={id:s.id,kind:s.kind,normal:s.normal.slice()};
      if(s.rings!==undefined) {
        check(r.mode==='thickness'&&Array.isArray(s.rings)&&s.rings.length===6&&s.rings.every(vec));
        const samples=s.rings.map(p=>V(...p));
        check(samples.every(p=>Math.abs(normal.dot(p.clone().sub(a)))<=1e-4)&&fittedGap(a,b,samples)!=null);
        sheet.rings=s.rings.map(p=>p.slice());
      }
    }
    if (r.mode==='bbox') {
      const hi=points[7];
      check(hi.x>=a.x&&hi.y>=a.y&&hi.z>=a.z);
      for(let i=0;i<8;i++) check(points[i].equals(V(i&1?hi.x:a.x,i&2?hi.y:a.y,i&4?hi.z:a.z)));
    }
    if (r.mode==='angle'||r.mode==='faceAngle') {
      const angle=pointAngle(a,b,c);
      check(angle!=null&&(r.mode!=='faceAngle'||angle<=90.0001));
    }
    if (r.mode==='distance'||r.mode==='thickness') check(a.distanceTo(b)>0);
    if (r.mode==='diameter') check(!!circumcircle(a,b,c));
    if (r.mode==='centers') check(!!circumcircle(a,b,c)&&!!circumcircle(...points.slice(3)));
    check(Array.isArray(r.refs)&&r.refs.length>0&&r.refs.length<=parts.length);
    if(r.rimPair!==undefined){
      check(r.mode==='centers'&&!sheet&&!r.cylinder&&r.refs.length===1&&Array.isArray(r.rimPair)&&
        r.rimPair.length===2&&r.rimPair.every(k=>Number.isInteger(k)&&k>=1&&k<=4096));
    }
    if(r.cylinder!==undefined){
      check(r.cylinder===true&&r.mode==='centers'&&!sheet&&r.refs.length===1);
      const x=circumcircle(a,b,c),y=circumcircle(...points.slice(3));
      const d=x.center.clone().sub(y.center);
      check(Math.abs(x.normal.dot(y.normal))>.999999&&d.length()>1e-8&&
        Math.abs(x.radius-y.radius)<=x.radius*.055&&d.cross(x.normal).length()<=x.radius*.055);
    }
    totalRefs+=r.refs.length;check(totalRefs<=250000);
    const partIds=new Set();
    const refs=r.refs.map(ref=>{
      check(ref&&Number.isInteger(ref.id)&&ref.id>=0&&ref.id<parts.length&&!partIds.has(ref.id)&&vec(ref.at));
      partIds.add(ref.id);
      const part=parts[ref.id];check(part?.id===ref.id&&part.mesh);
      const matrix=(part.matrix||part.mesh.matrixWorld).clone().setPosition(...ref.at);
      return {mesh:part.mesh,matrix};
    });
    if(smart)check(refs.length<=smart.entities.length);
    if(sheet)check(refs.length<=2&&(!['wall','thin','radius','diameter'].includes(sheet.kind)||refs.length===1));
    const parsed={id:r.id,mode:r.mode,show:r.show,exploded:r.exploded,slope:r.slope,sheet,cylinder:r.cylinder,...(r.rimPair?{rimPair:r.rimPair.slice()}:{}),
      points,refs,name:sources(refs.map(ref=>ref.mesh),parts),available:true,shift:V(),
      sectionName:r.sectionName||'',ringCount:r.ringCount||0,...(smart||dimensionText(r.mode,points,r.slope,r.ringCount,sheet,r.cylinder))};
    if(r.projectXYZ!==undefined){
      check(r.projectXYZ===true&&!!projectionEndpoints(parsed));
      parsed.projectXYZ=true;
    }
    return parsed;
  });
}

export function createInspect(options) {
  const {
    camera,canvas,overlay,measureEl:el,notify=()=>{},render=()=>{},onChange=()=>{},
    getParts,getSelected,isExploded=()=>false,openTool,locateMeasure
  }=options;
  el.classList.add('iq-panel');
  el.innerHTML=`<div class="iq-head"><strong>测量方式</strong><span class="iq-muted">mm · mm² · °　<a class="iq-more" href="./section-guide.html#snap" target="_blank" rel="noopener">测量说明 ↗</a></span></div>
    <div class="iq-modes">${Object.entries(modes).map(([key,[title,,,tip,path]])=>`<button data-mode="${key}" title="${tip}">${icon(path)}${title}</button>`).join('')}
      <button data-mi="scan" title="扫描单个可见件的圆边、轴线与孔壁候选" aria-expanded="false">${icon('M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 9v6M9 12h6')}<span data-mi="scanTitle">扫描圆边</span></button>
    </div>
    <div data-mi="rims" class="iq-rims" hidden></div>
    <div class="iq-row"><label class="iq-checkbox"><input type="checkbox" data-mi="snap" checked>智能吸附</label>
      <button data-mi="box" class="iq-link" title="测量可见选中件的整体包络，未选择时可直接点零件">量选中件外形</button></div>
    <div data-mi="filters" class="iq-filters" role="group" aria-label="吸附目标">${Object.entries(snapOptions).map(([key,[label,tip]])=>`<button data-snap="${key}" title="${tip}" aria-pressed="${key==='auto'}">${label}</button>`).join('')}</div>
    <div data-mi="sectionControl" class="iq-row" hidden><label class="iq-checkbox"><input type="checkbox" data-mi="sectionOnly">只拾取剖面交线</label></div>
    <div class="iq-guide iq-measure-guide">
      <b data-mi="instruction"></b><span class="iq-muted" data-mi="description"></span>
      <div class="iq-draft-actions" data-mi="draftActions" hidden>
        <button data-mi="finish" title="保留当前单项，开始下一条测量">另起一条 ↵</button>
        <button data-mi="switch" title="切换刚才位置的吸附对象">改选</button>
        <button data-mi="depth" title="沿刚才的面法向测量同一零件的下一层表面">量厚</button>
      </div>
      <span class="iq-live" data-mi="live" aria-live="polite"></span>
    </div>
    <button data-mi="gap" class="draftEntry" hidden>两件最短距离 <span>原装配　J</span></button>
    <div class="iq-warn" data-mi="exploded" hidden>当前处于爆炸视图。跨件尺寸仅表示展示位置，请收拢后核对装配间隙。</div>
    <hr class="iq-line">
    <div class="iq-head"><strong data-mi="count">测量记录</strong><div class="iq-flex"><button class="iq-link" data-mi="undo">撤销</button>
    <button data-mi="clear" class="iq-link iq-danger" title="清空本图全部测量和标注，保留剖切定义">清空测量</button></div></div>
    <div data-mi="controls" class="iq-row" hidden><label class="iq-checkbox"><input type="checkbox" data-mi="show" checked>显示标注</label>
      <button data-mi="copy" class="iq-link">复制记录</button></div>
    <div data-mi="records"></div><div class="iq-muted iq-note">网格测量用于快速评审。曲面、细孔和公差尺寸请按原图复核。</div>`;
  const $=name=>el.querySelector('[data-mi="'+name+'"]');
  if(options.onClearance){
    $('gap').hidden=false;
    $('gap').onclick=options.onClearance;
  }
  const markup=createMarkup(overlay,camera,canvas,removeRecord);
  let tool='select',mode='smart',draft=[],cursor=null,records=[],lastId=0,boxTicket=0,centerTicket=-1,dimensionTicket=-1;
  let snapMode='auto',lastHover=null,pendingClick=null,queuedClick=null,axisDraft=false;
  let sections,cycleChoice=null,undoPair=null,restoreRemoved=null,focusId=0,dense=null;
  function denseView(){
    if(dense!=null)return dense;
    let n=0;
    for(const p of getParts())if(p.mesh?.visible&&!p.faded&&++n>=160)return dense=true;
    return dense=false;
  }
  const snap=createSnap(options,refreshPointer,e=>sections.capFace(e));
  const redraw=(pointerOnly=false)=>{
    const smart=tool==='measure'&&mode==='smart',dense=denseView();
    // On a curved mesh the "patch" may be only one triangle. Moving a
    // point over it should not redraw all the parts on every pointer event.
    const pointOnly=smart&&dense&&snapMode==='auto'&&cursor?.patch?.local;
    const first=smart&&draft[0]?.entity?.normal?draft[0]:null;
    const repaint=snap.show(pointOnly?null:cursor,sections?.plane(),first);
    markup.invalidate(!pointerOnly);
    // Moving over an unchanged face or a different position on a line only
    // changes the SVG preview. Avoid repainting the whole assembly.
    if(pointerOnly||dense)markup.update(records,draft,cursor,$('show').checked,tool==='measure',focusId);
    if(!pointerOnly&&!dense||repaint)render();
  };
  function cleanPointer(){
    cursor=null;queuedClick=pendingClick=lastHover=cycleChoice=null;
    if(snap.clear())render();
  }
  function refreshPointer(){
    const probe=pendingClick||lastHover;
    if(!probe||!wantsHit()||!probe.world.equals(camera.matrixWorld)||!probe.projection.equals(camera.projectionMatrix))return;
    if(pendingClick){
      const next=queuedClick;
      click(probe.hit,probe.event,true);
      if(pendingClick)queuedClick=next;
      else if(next)click(next.hit,next.event);
    }else hover(probe.hit,probe.event);
  }
  function probeAt(hit,event){
    return {hit,event,world:camera.matrixWorld.clone(),projection:camera.projectionMatrix.clone()};
  }
  function sectionState() {
    if (!sections) return;
    cleanPointer();
    const available=!!sections.plane();
    $('sectionControl').hidden=!available;
    if (!available) $('sectionOnly').checked=false;
    refreshInstructions();
  }
  sections=createSections({...options,notify,render,onChange,isExploded,
    onDraft:points=>{draft=points.slice();cursor=null;redraw();},
    onSectionChange:sectionState,
    getSheetRecords:()=>$('show').checked?records.filter(r=>r.sheet&&r.show&&r.available):[],
    onSheetMeasure:(items,name,{sheet,ringCount,slope})=>{
      complete({mode:constructions[sheet.kind][0],points:items.map(item=>item.point),
        sectionName:name,sheet,ringCount,slope},items.map(item=>item.mesh));
      return lastId;
    },
    onSheetUndo:removeRecord,
    startMeasuring:()=>{
      if (openTool) openTool('measure');else notify('请切换至测量面板，沿截面交线拾取。');
      setMode('distance');$('snap').checked=true;$('sectionOnly').checked=true;refreshInstructions();
    }
  });
  const rims=createRimPanel({onDraftChange:value=>{axisDraft=value;refreshInstructions();},onOpen:()=>{
    boxTicket++;draft=[];cleanPointer();refreshInstructions();redraw();
  },button:$('scan'),buttonLabel:$('scanTitle'),element:$('rims'),canvas,overlay,labelBoxes:markup.boxes,locateMeasure,throughAxis,scene:options.scene,camera,render,notify,getSelected,getParts,isExploded,plane:sections.plane,complete});
  function takesFace() {
    return mode==='thickness'||mode==='parallel'||mode==='faceAngle'||(mode==='pointPlane'&&draft.length===1)||mode==='bbox';
  }
  function refreshInstructions() {
    const [,steps,guide,tip]=modes[mode];
    $('instruction').textContent=guide+(steps>1&&mode!=='smart'?` · ${draft.length}/${steps}`:'');
    $('sectionOnly').disabled=['parallel','faceAngle','thickness','bbox'].includes(mode);
    const lock=$('sectionOnly').checked&&!$('sectionOnly').disabled;
    const hints=[tip];
    const useFilter=$('snap').checked&&!takesFace()&&!lock&&!['centers','diameter'].includes(mode);
    $('filters').hidden=!useFilter;
    for(const b of el.querySelectorAll('[data-snap]'))b.setAttribute('aria-pressed',String(b.dataset.snap===snapMode));
    if (takesFace()&&mode!=='bbox') hints.push('橙色高亮参考面。曲面仅代表局部网格。');
    else if (lock) hints.push('仅吸附截面交线与截面圆心。');
    else if(useFilter)hints.push(snapOptions[snapMode][1]);
    else if($('snap').checked&&mode==='diameter')hints.push('可直接点击孔中心。按 Alt 逐点取样。');
    if(mode==='smart'){
      const first=draft[0],count=first?.candidates?.length||0;
      if(first?.entity){
        const single=smartDimension([first.entity]);
        $('instruction').textContent=(first.saved?'M'+first.saved.id+' · ':'起点 · ')+single.title+'　'+(first.saved?single.label:xyzt(first.point));
        const note=first.patch?.local?'未识别连续平面，已取面上点。':'';
        hints.splice(0,hints.length,first.saved?'已记录。再选一个对象，改量两者的距或角。':note+'继续选第二个对象，或按 Enter 记录坐标。');
      }else if(!lock&&useFilter&&snapMode==='auto'){
        hints.splice(0,hints.length,'再点量距或夹角。Tab 换对象，Alt 自由取点。');
      }else if(!lock){
        $('instruction').textContent='按点测量 · 先取起点';
        hints.splice(0,hints.length,useFilter?snapOptions[snapMode][1]:'当前不吸附，直接点击表面取点。');
      }else{
        $('instruction').textContent='在截面上选点或拾取整圆';
        hints.splice(0,hints.length,'仅拾取剖面交线与截面圆心。');
      }
      $('draftActions').hidden=!first?.entity;
      $('finish').textContent=first?.saved?'另起一条 ↵':'记坐标 ↵';
      $('switch').hidden=count<=1;
      $('switch').textContent='改选 '+((first?.choice||0)+1)+'/'+count;
      $('depth').hidden=first?.entity?.type!=='plane'||!first.hit?.face;
    }else $('draftActions').hidden=true;
    $('description').textContent=hints.join('');
    $('exploded').hidden=!isExploded();
    $('live').textContent=draft.length&&mode!=='smart'?`已取 ${draft.length} 点，按 Esc 取消`:'';
    if (mode==='centers'&&draft[0]?.ring) $('live').textContent='首圆 Ø '+length(draft[0].ring.radius*2)+' · 请点击第二个圆';
    const idle=!axisDraft&&!draft.length&&centerTicket!==boxTicket&&dimensionTicket!==boxTicket&&!pendingClick;
    $('undo').disabled=!restoreRemoved&&idle&&!records.length;
    $('clear').disabled=idle&&!records.length;
    $('undo').textContent=restoreRemoved&&!axisDraft&&!pendingClick?restoreRemoved.caption:'撤销';
  }
  function setMode(key) {
    if (!Object.hasOwn(modes,key)) return;
    if(!$('rims').hidden)rims.reset();
    mode=key;draft=[];undoPair=null;cleanPointer();boxTicket++;
    for(const b of el.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed',String(b.dataset.mode===mode));
    refreshInstructions();redraw();
  }
  function setTool(value) {
    if(tool===value) {refreshInstructions();return;}
    if (tool==='section') sections.cancel();
    if(value!=='measure')rims.reset();
    tool=value;draft=[];undoPair=null;cleanPointer();boxTicket++;refreshInstructions();redraw();
  }
  function recordTitle(r) {return `M${r.id} · ${recordType(r)}`;}
  function recordDetails(r){
    if(!r.projectXYZ)return r.details;
    const [a,b]=projectionEndpoints(r),details=[...r.details];
    if(!details.some(d=>d.includes('Δ ')))details.push('Δ '+xyzt(b.clone().sub(a),3));
    details.push('A　'+xyzt(a,3),'B　'+xyzt(b,3));
    return details;
  }
  function recordText(r) {
    return [r.label,...recordDetails(r),r.sectionName,r.name,r.exploded?'爆炸位置':''].filter(Boolean).join(' | ');
  }
  function rows({visibleOnly=false,selectedOnly=false}={}) {
    if (visibleOnly&&!$('show').checked) return [];
    const selected=selectedOnly?new Set(getSelected().map(p=>p.mesh)):null;
    const list=records.filter(r=>(!visibleOnly||(r.show&&r.available))&&
      (!selected||r.refs.every(ref=>selected.has(ref.mesh))));
    return list.map(r=>[recordTitle(r),recordText(r)]);
  }
  function openPlane(normal,anchor,name,box,sheetId=null){
    const state=sections.planeState();
    const title=name.slice(0,36);
    let index=state.definitions.findIndex(d=>(d.id===sheetId||d.name===title)&&V(...d.n).dot(normal)>.99999999&&
      Math.abs(V(...d.anchor).sub(anchor).dot(normal))<1e-5);
    if(index<0){
      if(state.definitions.length>=500)return notify('已达 500 个截面，请先移除不需要的截面');
      const id=Math.max(...state.definitions.map(d=>d.id))+1;
      state.definitions.push({id,name:title,anchor:anchor.toArray(),n:normal.toArray(),flip:false});
      index=state.definitions.length-1;
    }
    state.current=index;
    state.enabled=state.lines=state.fill=true;
    openTool?.('section');
    sections.restorePlane(state);
    locateMeasure?.(box,state.definitions[index].flip?normal.clone().negate():normal);
  }
  function throughAxis(circle,box){
    if(isExploded())return notify('请先收拢爆炸图，再沿圆轴剖切');
    const u=circle.normal,n=camera.getWorldDirection(V()).negate();
    n.addScaledVector(u,-n.dot(u));
    if(n.lengthSq()<.001)n.crossVectors(u,Math.abs(u.y)<.9?V(0,1,0):V(1,0,0));
    openPlane(n.normalize(),circle.center,'过轴 Ø '+f(2*circle.radius,3),box);
  }
  function locateRecord(r){
    if(!r.available)return notify('请先显示关联零件并恢复测量时的相对位置');
    const b=inspectionBox(r);
    let normal=r.sheet?V(...r.sheet.normal):r.entities?.length===1?r.entities[0].normal||r.entities[0].ring?.normal:r.circle?.normal;
    const sight=camera.getWorldDirection(V()).negate(),ends=projectionEndpoints(r);
    if(normal&&sight.dot(normal)<0)normal=normal.clone().negate();
    if(!normal&&ends){
      const u=ends[1].clone().sub(ends[0]).normalize();
      if(Math.abs(u.dot(sight))>.84){
        normal=sight.addScaledVector(u,-u.dot(sight));
        if(normal.lengthSq()<1e-5)normal.crossVectors(u,Math.abs(u.y)<.9?V(0,1,0):V(1,0,0));
        normal.normalize();
      }
    }
    focusId=r.id;
    r.show=true;$('show').checked=true;
    changed();
    locateMeasure?.(b,normal);
  }
  function renderList() {
    $('count').textContent=`测量记录${records.length?' · '+records.length:''}`;
    $('controls').hidden=!records.length;
    const list=$('records');list.replaceChildren();
    if (!records.length) list.append(elem('p','iq-empty','完成取点后会自动记录结果，标注可随视图一同导出。'));
    for (const r of [...records].reverse()) {
      const item=elem('div','iq-record'+(!r.available?' iq-dim':''),'');
      const head=elem('div','iq-row','');
      const title=elem('label','iq-checkbox','');
      const visible=document.createElement('input');
      visible.type='checkbox';visible.checked=r.show;
      visible.setAttribute('aria-label','显示 '+recordTitle(r));
      visible.onchange=()=>{r.show=visible.checked;if (r.show) $('show').checked=true;redraw();update();onChange();};
      title.append(visible,elem('span','iq-tag','M'+r.id),document.createTextNode(recordType(r)));
      const del=elem('button','iq-link iq-danger','删除');
      del.dataset.deleteRecord=String(r.id);
      del.title='删除本条测量';del.setAttribute('aria-label','删除 '+recordTitle(r));
      del.onclick=()=>removeRecord(r.id);
      const controls=elem('div','iq-flex','');
      const copy=elem('button','iq-link','复制');
      copy.title='复制本条参数和来源';
      copy.onclick=async()=>{
        try {await navigator.clipboard.writeText(recordTitle(r)+'  '+recordText(r));notify('已复制 M'+r.id+' 的参数');}
        catch {notify('未能复制，可用导出保留测量记录');}
      };
      const round=r.circle||(r.entities?.length===1?r.entities[0].ring:null);
      if(r.available&&r.sheet){
        const cut=elem('button','iq-link','看截面');
        cut.onclick=()=>openPlane(V(...r.sheet.normal),r.points[0].clone().add(r.shift),'M'+r.id+' · '+r.sectionName,inspectionBox(r),r.sheet.id);
        controls.append(cut);
      }else if(r.available&&round&&!round.sweep&&!isExploded()){
        const cut=elem('button','iq-link','过轴剖切');
        cut.title='新建通过此圆轴线的截面';
        cut.onclick=()=>throughAxis({...round,center:round.center.clone().add(r.shift)},inspectionBox(r));
        controls.append(cut);
      }
      if(projectionEndpoints(r)){
        const xyz=elem('button','iq-link iq-components','ΔXYZ');
        xyz.title='在模型中显示有方向的 X、Y、Z 分量';
        xyz.dataset.projection=String(r.id);
        xyz.setAttribute('aria-pressed',String(!!r.projectXYZ));
        xyz.onclick=()=>{
          r.projectXYZ=!r.projectXYZ;
          if(r.projectXYZ){r.show=true;$('show').checked=true;}
          changed();
        };
        controls.prepend(xyz);
      }
      controls.append(copy,del);head.append(title,controls);item.append(head);
      if(r.available&&locateMeasure){
        const value=elem('button','iq-value iq-locate','');
        value.dataset.locateRecord=String(r.id);
        value.title='在模型中定位 M'+r.id+' 并显示本条标注';
        value.append(elem('span','',r.label),elem('small','','定位 ↗'));
        value.onclick=()=>locateRecord(r);
        item.append(value);
      }else item.append(elem('div','iq-value',r.label));
      if(r.id===focusId)item.classList.add('iq-current');
      for(const text of recordDetails(r)) if(text) item.append(elem('div','iq-muted',text));
      if (r.sectionName) item.append(elem('div','iq-muted','二维量测 · '+r.sectionName));
      const meta=elem('div','iq-muted iq-meta',r.name);meta.title=r.name;item.append(meta);
      if (r.exploded) item.append(elem('div','iq-muted','在爆炸位置测量'));
      if (!r.available) item.append(elem('div','iq-muted','位置或可见性已变，暂时隐藏标注'));
      list.append(item);
    }
  }
  function changed() {renderList();refreshInstructions();redraw();update();onChange();}
  function removeRecord(id){
    const ids=new Set(Array.isArray(id)?id:[id]);
    const previous=records;
    records=records.filter(r=>!ids.has(r.id));
    if(records.length===previous.length)return false;
    restoreRemoved=tool==='measure'?{records:previous,caption:'恢复删除'}:null;
    if(draft[0]?.saved&&ids.has(draft[0].saved.id))draft=[];
    if(undoPair&&ids.has(undoPair.record.id))undoPair=null;
    cleanPointer();rims.cancel();changed();
    return true;
  }
  function clearMeasurements(){
    boxTicket++;centerTicket=-1;cleanPointer();rims.reset();
    restoreRemoved=tool==='measure'&&records.length?{records,caption:'恢复清空'}:null;
    sections.cancel();sections.clearMeasurements();draft=[];records=[];undoPair=null;focusId=0;changed();
    notify('已清空测量记录与标注，截面定义已保留');
    return true;
  }
  function complete(fields,meshes=draft.map(p=>p.mesh),{first=null,pair=null,replace=null}={}) {
    restoreRemoved=null;
    const unique=[...new Set(meshes.filter(Boolean))];
    const modelName=sources(unique,getParts());
    const refs=unique.map(mesh=>({mesh,matrix:mesh.matrixWorld.clone()}));
    const r={
      id:replace?.id??++lastId,mode,points:draft.map(a=>a.point.clone()),show:true,details:[],name:modelName,refs,
      available:true,shift:V(),exploded:isExploded(),...fields
    };
    if(r.mode!=='smart')Object.assign(r,dimensionText(r.mode,r.points,r.slope,r.ringCount,r.sheet,r.cylinder));
    if(replace&&records.at(-1)===replace)records.pop();
    records.push(r);draft=first?[{...first,saved:r}]:[];
    undoPair=pair?{record:r,previous:pair}:null;
    cleanPointer();focusId=0;$('show').checked=true;
    changed();
    if(!first&&!pair)notify(r.rimPair?'A'+r.rimPair.join(' → A')+' · '+r.label:r.cylinder?'圆柱'+r.label:r.label.startsWith(recordType(r))?r.label:recordType(r)+'  '+r.label);
    return r;
  }
  function smartFirst(p,replace=null) {
    undoPair=null;
    if(p.entity.type==='point'){
      if(replace&&records.at(-1)===replace)records.pop();
      draft=[p];cleanPointer();changed();
    }else complete(smartDimension([p.entity]),[p.mesh],{first:p,replace});
  }
  function smartFinish(){
    const first=draft[0];
    if(!first)return;
    if(!first.saved)complete({mode:'coordinate'});
    else {draft=[];cleanPointer();refreshInstructions();redraw();}
  }
  function smartPick(p,event){
    const asPoint=!!event.altKey||!$('snap').checked||snapMode!=='auto'&&!$('sectionOnly').checked;
    return {...p,entity:smartEntity(p,asPoint)};
  }
  function smartStep(p,event) {
    const q=smartPick(p,event),first=draft[0];
    if(!first){smartFirst(q);return;}
    if(first.mesh===q.mesh&&sameEntity(first.entity,q.entity)){
      if(first.entity.normal&&first.point.distanceTo(q.point)>1e-6){
        complete({mode:'distance',points:[first.point,q.point]},[first.mesh],{pair:first,replace:first.saved});
        return;
      }
      if(first.saved)smartFinish();
      else notify('与起点重合，请换一个位置');
      return;
    }
    let result;
    if(first.entity.type==='point'&&q.entity.type==='point'){
      if(first.point.distanceTo(q.point)<1e-8)return notify('两个点重合，请重选终点');
      result={mode:'distance',points:[first.point,q.point]};
    }else result=smartDimension([first.entity,q.entity]);
    complete(result,[first.mesh,q.mesh],{pair:first,replace:first.saved});
  }
  function smartDepth(){
    const first=draft[0];
    if(!first?.hit?.face||first.entity?.type!=='plane')return;
    const t=wallThickness(first.hit,first.eye);
    if(!t)return notify('未找到同一零件的对侧表面，请改点外表面');
    complete({mode:'thickness',points:[first.point,t.end],slope:t.slope},[first.mesh],{pair:first,replace:first.saved});
  }
  function calculate() {
    const [p,q,r]=draft, a=p.point,b=q?.point,c=r?.point;
    if (mode==='distance') {
      const d=a.distanceTo(b);
      if (d<1e-8) return '两个点重合，请重选终点';
      complete({});
    } else if (mode==='coordinate') {
      complete({});
    } else if (mode==='angle') {
      const angle=pointAngle(a,b,c);
      if (angle==null) return '角顶点与端点重合，请重新取点';
      complete({});
    } else if(mode==='diameter') {
      const circle=circumcircle(a,b,c);
      if (!circle) return '三点重合或接近共线，请重选圆周点';
      complete({});
    } else if(mode==='thickness') {
      const t=wallThickness(p.hit,camera.isOrthographicCamera?p.hit.point.clone().sub(camera.getWorldDirection(V())):camera.position);
      if (!t) return '未找到同一零件的对侧表面，请改点外表面';
      complete({points:[a,t.end],slope:t.slope});
    } else if (mode==='parallel'||mode==='pointPlane') {
      const n2=q.normal;
      if (!n2) return '请点击平面内部';
      if (mode==='parallel') {
        const deviation=180/Math.PI*Math.acos(Math.min(1,Math.abs(p.normal.dot(n2))));
        if (deviation>.1) return '两面偏差 '+f(deviation)+'°，可改用两面夹角或点到面';
      }
      const gap=planeGap(a,b,n2);
      complete({points:[a,gap.foot,b]});
    } else if(mode==='faceAngle') {
      const n=p.normal.clone(),m=q.normal.clone();
      if(n.dot(m)<0) m.negate();
      const size=Math.max(a.distanceTo(b),.01)*.28;
      const mid=a.clone().lerp(b,.5);
      complete({points:[mid.clone().addScaledVector(n,size),mid,mid.clone().addScaledVector(m,size)]});
    }
    return null;
  }
  async function dimensions(meshes) {
    if (!meshes.length) {notify('请先显示要测量的零件');return;}
    if(!$('rims').hidden)rims.reset();
    draft=[];cleanPointer();redraw();
    const id=++boxTicket;
    dimensionTicket=id;refreshInstructions();
    const box=new T.Box3(),v=V();
    let tick=performance.now();
    $('live').textContent='正在计算网格外形…';
    for (const mesh of meshes) {
      const g=mesh.geometry,a=g.getAttribute('position'),m=mesh.matrixWorld;
      const start=g.drawRange.start,end=Math.min(g.index?.count??a.count,start+g.drawRange.count);
      for (let i=start;i<end;i++) {
        box.expandByPoint(v.fromBufferAttribute(a,g.index?g.index.getX(i):i).applyMatrix4(m));
        if ((i&32767)===0 && performance.now()-tick>8) {
          await new Promise(resolve=>setTimeout(resolve,0));
          if (id!==boxTicket) return;
          tick=performance.now();
        }
      }
    }
    if (id!==boxTicket) return;
    dimensionTicket=-1;
    if (box.isEmpty()) {refreshInstructions();notify('网格中没有可测量的顶点');return;}
    const points=[];
    for(let i=0;i<8;i++) points.push(V(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z));
    complete({mode:'bbox',points},meshes);
  }
  function pick(hit,event,commit=false) {
    const section=tool==='section';
    if(section&&sections.picking()==='face')return snap.face(hit,'plane');
    if(!section&&takesFace()){
      if(mode==='bbox')return hit?.point?{point:hit.point.clone(),mesh:hit.object,tip:'零件'}:null;
      if(mode!=='thickness'&&!event.altKey){
        const cut=sections.capFace(event,hit);
        if(cut)return cut;
      }
      return snap.face(hit,'plane');
    }
    const lock=!section&&$('sectionOnly').checked&&!$('sectionOnly').disabled;
    const contour=sections.contour(),plane=sections.plane();
    const enabled=(section||lock||$('snap').checked)&&!event.altKey;
    if(!enabled)return lock?null:markup.pickPoint(hit,event,null,null,false);
    const smart=!section&&mode==='smart'&&(lock||snapMode==='auto');
    const circular=!section&&(mode==='centers'||mode==='diameter'&&!draft.length);
    const filter=section||lock?'auto':mode==='diameter'?'auto':snapMode;
    if(filter==='face'&&!circular)return sections.capFace(event,hit)||snap.face(hit);
    if(plane&&contour&&(lock||filter==='auto'||filter==='center'||circular)){
      const sample=markup.pickPoint(hit,event,contour,plane,true,true);
      if(sample){
        const ring=closestCircle(contour.circles,sample.mesh,sample.point,0);
        if(ring&&(smart||circular||filter==='center'))return {...sample,ring,outline:ring,kind:'center',point:ring.center.clone(),tip:'截面圆心 Ø '+length(ring.radius*2)};
        if(lock||!circular&&filter!=='center')return sample;
      }
    }
    const selected=smart&&!draft.length?getSelected():null;
    const preferred=draft[0]?.mesh||(selected?.length===1?selected[0].mesh:null);
    const target=snap.pick(hit,event,plane,smart?'smart':circular?'curve':!section&&mode==='diameter'?'perimeter':filter,contour,lock,commit,preferred);
    if(smart&&!lock){
      if(snap.mainPending())return null;
      const candidates=target?.candidates||[];
      const surface=sections.capFace(event,hit)||(hit&&snap.face(hit));
      if(surface){
        surface.eye=camera.isOrthographicCamera?surface.point.clone().sub(camera.getWorldDirection(V())):camera.position.clone();
        const wall=snap.wall(surface,plane);
        if(wall)candidates.push(wall);
        candidates.push(surface);
      }
      return candidates.length?{...candidates[0],candidates,choice:0}:null;
    }
    if(target)return target;
    if(commit&&snap.mainPending())return null;
    if(lock||filter!=='auto'&&!circular)return null;
    if(circular&&hit?.point)return {point:hit.point.clone(),mesh:hit.object,hit,tip:'圆边或孔壁 · 点击识别'};
    if(!section&&mode==='diameter')return markup.pickPoint(hit,event,null,null,false);
    return sections.capFace(event,hit)||snap.face(hit);
  }
  function wantsHit() {return tool==='measure'||(tool==='section'&&!!sections.picking());}
  async function findRing(point,hit,cancelled) {
    if(point.ring)return point.ring;
    const mm=20*(camera.isOrthographicCamera?1:point.point.distanceTo(camera.position))/(Math.max(1,canvas.clientHeight)*camera.projectionMatrix.elements[5]);
    let ring=null;
    if (point.tip==='截面轮廓') {
      ring=closestCircle(sections.contour()?.circles,point.mesh,point.point,mm);
    } else if(hit) {
      try {ring=await detectCircularEdge(hit,mm,{cancelled});}
      catch (error) {console.warn('未能自动拟合圆边',error);}
    }
    return ring&&completeRim(ring,sections.plane())?ring:null;
  }
  async function centerStep(point,hit) {
    const ticket=++boxTicket;
    centerTicket=ticket;
    const cancelled=()=>ticket!==boxTicket||tool!=='measure'||mode!=='centers';
    refreshInstructions();
    $('live').textContent='正在识别圆周…';
    const ring=point.ring||await findRing(point,hit,cancelled);
    if(cancelled())return;
    centerTicket=-1;
    refreshInstructions();
    if(!ring) {
      $('live').textContent='未识别到完整圆。请点圆边、圆柱壁或截面圆环。';
      return;
    }
    const first=draft[0];
    if(first&&first.mesh===point.mesh&&ring.center.distanceTo(first.point)<1e-7&&Math.abs(first.ring.radius-ring.radius)<1e-7) {
      $('live').textContent='已取这个圆，请点击另一圆边或孔壁。';
      return;
    }
    draft.push({point:ring.center,mesh:point.mesh,ring});
    if (first) complete({points:[...first.ring.samples,...ring.samples]});
    else {refreshInstructions();redraw();}
  }
  async function recognize(point,hit) {
    const cancelled=()=>tool!=='measure'||mode!=='diameter'||draft.length!==1||draft[0]!==point;
    const ring=point.ring||await findRing(point,hit,cancelled);
    if(cancelled()) return;
    if (ring) complete({points:ring.samples,ringCount:ring.count},[point.mesh]);
    else $('live').textContent='已取第一点，请继续选另外两个圆周点。';
  }
  function click(hit,event={},retry=false) {
    if (!wantsHit()) return false;
    if(tool==='measure'&&rims.pick(hit)){cleanPointer();redraw();return true;}
    if(axisDraft)rims.cancel();
    if(dimensionTicket===boxTicket){boxTicket++;refreshInstructions();}
    if(pendingClick&&!retry){
      // Retain a quick second click while the first hit builds its local
      // topology. The same cancellation rules apply to both view snapshots.
      if(!queuedClick)queuedClick=probeAt(hit,event);
      $('live').textContent='已暂存下一次取点，正在定位轮廓…';
      return true;
    }
    const locked=chosenAt(event);
    cleanPointer();
    const p=locked||pick(hit,event,true);
    if(!p&&snap.pending()&&!event.altKey&&(tool==='section'?sections.picking()==='three':$('snap').checked&&!takesFace())){
      pendingClick=probeAt(hit,event);
      refreshInstructions();$('live').textContent='正在定位附近的轮廓…';redraw();
      return true;
    }
    if (tool==='section') return sections.click(hit,p);
    if (!p) {
      const lock=$('sectionOnly').checked&&!$('sectionOnly').disabled;
      const tip=lock?'请靠近截面交线取点':takesFace()||event.altKey||!$('snap').checked?'请点击零件表面':
        snap.limited()?'附近轮廓过密，请先放大或单独显示目标零件':mode==='centers'||mode==='diameter'?'请靠近完整圆边或圆心':
        snapMode==='auto'?'未命中可见轮廓或表面，请放大后靠近要量的边或面':snapOptions[snapMode][1];
      refreshInstructions();redraw();notify(tip);return true;
    }
    restoreRemoved=null;
    if(mode==='smart'){smartStep(p,event);return true;}
    if(mode==='bbox') {dimensions([p.mesh]);return true;}
    if(mode==='centers') {
      if (centerTicket!==boxTicket) {cursor=null;centerStep(p,hit);redraw();}
      return true;
    }
    if (takesFace()&&!p.normal) {notify('此处没有有效的三角面');return true;}
    if ((mode==='angle'||mode==='diameter')&&draft.some(d=>d.point.distanceToSquared(p.point)<1e-16)) {
      notify('与已选点重合，请换一个位置');return true;
    }
    cursor=null;draft.push(p);
    if (mode==='diameter'&&draft.length===1&&!event.altKey) {
      refreshInstructions();$('live').textContent='正在识别圆周…';redraw();
      recognize(p,hit);return true;
    }
    if (draft.length===modes[mode][1]) {
      const failure=calculate();
      if (failure) {draft.pop();notify(failure);}
    }
    refreshInstructions();redraw();return true;
  }
  function hover(hit,event={}) {
    if (!wantsHit()) {if(cursor) {cleanPointer();redraw();}return false;}
    const leave=event.type==='pointerleave'||event.type==='mouseleave'||event.buttons;
    if(tool==='measure'&&rims.picking()){
      cursor=leave||!hit?.point?null:{point:hit.point,tip:'扫描 · '+String(hit.part?.name||hit.object?.name||'当前零件').slice(0,24)};
      redraw(true);return true;
    }
    if(pendingClick&&!leave)return true;
    lastHover=leave?null:probeAt(hit,event);
    if(!leave&&!chosenAt(event))cycleChoice=null;
    cursor=leave?null:chosenAt(event)||pick(hit,event);
    if(tool==='measure'&&mode==='smart'){
      if(cursor)smartPreview(cursor,event);
      else if(!leave&&hit?.point&&snap.mainPending())cursor={point:hit.point,tip:'正在定位附近的轮廓…'};
    }
    if(cursor&&tool==='measure'&&mode==='distance'&&draft.length) cursor.tip=length(draft[0].point.distanceTo(cursor.point))+' · '+cursor.tip;
    redraw(true);return true;
  }
  function smartPreview(p,event){
    const entity=smartPick(p,event).entity;
    const first=draft[0],same=first?.mesh===p.mesh&&sameEntity(first.entity,entity);
    const single=smartDimension([entity]);
    let tip=entity.type==='point'?(p.patch?.local?'局部网格 · 仅取面上点':p.tip):
      entity.type==='line'?'直线段 '+single.label:
      entity.type==='arc'?'圆弧 '+single.label:
      entity.type==='wall'?'圆柱壁 '+single.label:
      entity.type==='circle'?(p.kind==='center'?'圆心 ':'圆边 ')+single.label:
      (entity.type==='cap'?'剖切平面 ':'面上点 · 平面面积 ')+single.label;
    if(first){
      if(same&&first.entity.normal&&first.point.distanceTo(p.point)>1e-6){
        tip='同面点距 '+length(first.point.distanceTo(p.point));p.preview={span:[first.point,p.point]};
      }else if(same)tip=first.saved?'同一对象 · 点击结束':'起点';
      else {
        const result=smartDimension([first.entity,entity]);
        if(first.entity.type==='point'&&entity.type==='point')result.label=length(first.point.distanceTo(p.point));
        p.preview=result;
        tip=(result.label.startsWith(result.title)?'':result.title+' ')+result.label+' · '+(entity.type==='point'?p.tip:entity.type==='line'?'线段':entity.type==='circle'?'整圆':entity.type==='wall'?'圆柱壁':entity.type==='arc'?'圆弧':'平面');
      }
    }
    const n=p.candidates?.length||0;
    if(n>1&&entity.type==='circle'&&p.candidates.some(other=>(other.ring||other.outline)&&
       (other.ring||other.outline)!==entity.ring)){
      const axis=entity.ring.normal.toArray().findIndex(v=>Math.abs(v)>.99999);
      if(axis>=0)tip+=' · '+'XYZ'[axis]+' '+f(entity.point.getComponent(axis),3);
    }
    if(n>1&&p.candidates.some(other=>other.mesh!==p.mesh)&&p.mesh?.name){
      const name=p.mesh.name.split(/\s*·\s*|\.prt\b/i)[0].trim();
      tip+=' · '+(name.length>9?name.slice(0,8)+'…':name);
    }
    p.tip=tip+(n>1?'　'+((p.choice||0)+1)+'/'+n+' Tab':'');
  }
  function chosenAt(e){
    const q=cycleChoice;
    if(!q||e.altKey||!q.world.equals(camera.matrixWorld)||!q.projection.equals(camera.projectionMatrix)||
       Math.hypot(q.event.clientX-e.clientX,q.event.clientY-e.clientY)>2)return null;
    return {...q.pick};
  }
  function nextCandidate(p,step=1){
    const {candidates}=p,n=candidates.length,choice=((p.choice||0)+step+n)%n;
    return {...candidates[choice],candidates,choice};
  }
  function handleKey(event){
    if(tool!=='measure'||event.ctrlKey||event.metaKey||event.altKey||event.isComposing||event.repeat||
       event.target?.matches?.('input,textarea,select,[contenteditable]'))return false;
    if(event.key==='Tab'&&mode==='smart'&&cursor?.candidates?.length>1&&lastHover){
      cursor=nextCandidate(cursor,event.shiftKey?-1:1);
      cycleChoice={...lastHover,pick:{...cursor}};smartPreview(cursor,lastHover.event);redraw(true);
      return true;
    }
    if(event.key==='Backspace'&&!$('undo').disabled){undo();return true;}
    if(event.key==='Enter'&&mode==='smart'&&draft.length&&!event.target?.matches?.('button,a')){
      smartFinish();return true;
    }
    return false;
  }
  function cancel() {
    if (sections.cancel()) return true;
    if(rims.cancel()){cleanPointer();redraw();return true;}
    if (!draft.length && centerTicket!==boxTicket&&dimensionTicket!==boxTicket&&!pendingClick) return false;
    boxTicket++;
    draft=[];cleanPointer();refreshInstructions();redraw();return true;
  }
  function onVisibilityChange() {
    dense=null;
    rims.reset();boxTicket++;undoPair=restoreRemoved=null;cleanPointer();
    if (!sections.picking()) {draft=[];cursor=null;}
    for (const record of records) {
      let hasShift=false;record.available=true;record.shift.set(0,0,0);
      for (const {mesh,matrix} of record.refs) {
        if (!mesh.visible) {record.available=false;break;}
        const now=mesh.matrixWorld.elements,before=matrix.elements;
        for(let j=0;j<12;j++) if (Math.abs(now[j]-before[j])>1e-7) {record.available=false;break;}
        if(!record.available) break;
        const offset=V(now[12]-before[12],now[13]-before[13],now[14]-before[14]);
        if (!hasShift) {record.shift.copy(offset);hasShift=true;}
        else if (record.shift.distanceToSquared(offset)>1e-10) {record.available=false;break;}
      }
      if(record.mode==='coordinate'&&record.shift.lengthSq()>1e-12)record.available=false;
    }
    sections.onVisibilityChange();changed();
  }
  function reset() {
    dense=null;rims.reset();boxTicket++;draft=[];cleanPointer();snap.reset();records=[];lastId=0;mode='smart';snapMode='auto';undoPair=restoreRemoved=null;focusId=0;
    $('show').checked=true;$('snap').checked=true;$('sectionOnly').checked=false;
    sections.reset();setMode(mode);changed();
  }
  for(const b of el.querySelectorAll('[data-mode]')) b.addEventListener('click',()=>{
    if(b.dataset.mode==='smart'){snapMode='auto';$('snap').checked=true;}
    setMode(b.dataset.mode);
  });
  $('box').addEventListener('click',()=>{
    const selected=getSelected();
    const visible=(selected.length?selected:getParts()).filter(p=>p.mesh.visible&&!p.faded);
    if(!selected.length&&visible.length>1){
      setMode('bbox');
      $('live').textContent='请点击要量外形的零件，或在树中多选后再量选中件';
      return;
    }
    dimensions(visible.map(p=>p.mesh));
  });
  $('show').addEventListener('change',()=>{cleanPointer();redraw();update();onChange();});
  for(const b of el.querySelectorAll('[data-snap]'))b.onclick=()=>{
    snapMode=b.dataset.snap;cleanPointer();refreshInstructions();redraw();
  };
  $('snap').addEventListener('change',()=>{
    if(!$('snap').checked)$('sectionOnly').checked=false;
    cleanPointer();refreshInstructions();redraw();
  });
  $('sectionOnly').addEventListener('change',()=>{
    if ($('sectionOnly').checked) $('snap').checked=true;
    boxTicket++;draft=[];cleanPointer();refreshInstructions();redraw();
  });
  function undo(){
    if(rims.cancel())return;
    if(!pendingClick&&centerTicket!==boxTicket&&dimensionTicket!==boxTicket){
      if(restoreRemoved){
        records=restoreRemoved.records;restoreRemoved=null;
      }else if(draft.length){
        const previous=draft.pop();
        if(previous.saved&&previous.saved===records.at(-1))records.pop();
      }else if(mode==='smart'&&undoPair&&undoPair.record===records.at(-1)){
        records.pop();draft=[undoPair.previous];
        if(draft[0].saved)records.push(draft[0].saved);
      }else records.pop();
      undoPair=null;
    }
    boxTicket++;cleanPointer();changed();
  }
  $('undo').title='退回上一步 · Backspace';
  $('undo').addEventListener('click',undo);
  $('finish').onclick=smartFinish;
  $('depth').onclick=smartDepth;
  $('switch').onclick=()=>{
    const first=draft[0];
    if(first?.candidates?.length>1){
      const p=nextCandidate(first);
      smartFirst({...p,entity:smartEntity(p)},first.saved);
    }
  };
  $('clear').addEventListener('click',clearMeasurements);
  $('copy').addEventListener('click',async()=>{
    try {await navigator.clipboard.writeText(rows().map(pair=>pair.join('  ')).join('\n'));notify('测量记录已复制');}
    catch {notify('未能复制，可用导出保留测量记录');}
  });
  function update() {
    if (sections.refreshColors()) render();
    const probe=pendingClick||lastHover;
    if(probe&&(!probe.world.equals(camera.matrixWorld)||!probe.projection.equals(camera.projectionMatrix))){
      cleanPointer();refreshInstructions();redraw();
    }
    markup.update(records,draft,cursor,$('show').checked,tool==='measure',focusId);
    rims.update();
  }
  function report(options) {return {title:'尺寸与截面',rows:[...sections.rows(),...rows(options)]};}
  function saveState() {
    const ids=new Map(getParts().map(p=>[p.mesh,p.id]));
    return {version:1,plane:sections.planeState(),mode,show:$('show').checked,
      snap:$('snap').checked,sectionOnly:$('sectionOnly').checked,
      records:records.map(r=>({
        id:r.id,mode:r.mode,show:r.show,exploded:r.exploded,slope:r.slope??null,ringCount:r.ringCount||0,sectionName:r.sectionName||'',
        ...(r.spec?{spec:r.spec.map(s=>({...s}))}:{}),
        ...(r.cylinder?{cylinder:true}:{}),
        ...(r.rimPair?{rimPair:r.rimPair.slice()}:{}),
        ...(r.projectXYZ?{projectXYZ:true}:{}),
        ...(r.sheet?{sheet:{...r.sheet,normal:r.sheet.normal.slice(),
          ...(r.sheet.rings?{rings:r.sheet.rings.map(a=>a.slice())}:{})}}:{}),
        points:r.points.map(p=>p.toArray()),
        refs:r.refs.map(({mesh,matrix})=>({id:ids.get(mesh),at:matrix.elements.slice(12,15)}))
      }))};
  }
  function restoreState(state) {
    const parsed=parseInspectState(state,getParts());
    records=parsed;snapMode='auto';focusId=0;lastId=parsed.reduce((hi,r)=>Math.max(hi,r.id),0);
    $('show').checked=state.show;$('snap').checked=state.snap;
    sections.restorePlane(state.plane);
    $('sectionOnly').checked=!!sections.plane()&&state.sectionOnly;
    setMode(state.mode);onVisibilityChange();
  }
  // Avoid callbacks into a parent that has not yet finished attaching its own UI.
  renderList();refreshInstructions();
  for (const b of el.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed',String(b.dataset.mode===mode));
  return {
    click,hover,wantsHit,handleKey,setTool,setMode,reset,update,report,onVisibilityChange,cancel,saveState,restoreState,onSelectionChange:rims.selectionChanged,
    sectionPosition:sections.sectionPosition,moveSection:sections.moveSection,
    clearMeasurements,resetCurrentSection:sections.resetCurrentSection,
    clearSection:sections.clearSection,setAxis:sections.setAxis,planeState:sections.planeState,
    capHits:sections.capHits,restorePlane:sections.restorePlane,svg:()=>markup.svg
  };
}

