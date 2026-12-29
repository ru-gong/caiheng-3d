import * as T from './vendor/three/build/three.module.js';
import {scanRims} from './rim-scan.js';
import {esc,download} from './ui.js';

const vector=a=>new T.Vector3(...a);
const fmt=(v,k=3)=>String(+v.toFixed(k));
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const parallelLimit=Math.cos(.08*Math.PI/180);
const aligned=(a,b)=>Math.abs(dot(a.normal,b.normal))>=parallelLimit;
const centerText=r=>r.center.map((x,i)=>'XYZ'[i]+' '+fmt(x)).join('　');
const labels={outside:'外圆',inside:'内圆',through:'通孔候选',blind:'盲孔候选',step:'沉孔候选'};
const sortAxes=(a,b)=>{
  for(let j=2;j>=0;j--){
    const diff=+fmt(b[0].center[j])-Number(fmt(a[0].center[j]));
    if(diff)return j===0?-diff:diff;
  }
  return 0;
};
// Use real end circles only. A close axial level is a selection hint,
// never a projection or an adjustment of the measured z-coordinate.
export function matchedRimEnd(rings,reference){
  let best=null,limit=.01;
  for(const r of rings){
    if(!aligned(reference,r))continue;
    const gap=Math.abs(dot(reference.normal,r.center)-dot(reference.normal,reference.center));
    if(gap<=limit&&(!best||gap<limit)){best=r;limit=gap}
  }
  return best;
}
function nearAxis(x,y,z,n){
  // No allocations in this inner loop; grilles can contain thousands
  // of same-size circles. Check the squared transverse distance.
  const a=y*n[2]-z*n[1],b=z*n[0]-x*n[2],c=x*n[1]-y*n[0];
  return a*a+b*b+c*c<.03**2;
}
function sameAxis(a,b){
  if(!aligned(a,b))return false;
  const x=a.center[0]-b.center[0],y=a.center[1]-b.center[1],z=a.center[2]-b.center[2];
  return nearAxis(x,y,z,a.normal)&&nearAxis(x,y,z,b.normal);
}
function groupAxes(rings) {
  const axes=[],axisOf=new Map();
  function matches(axis,ring){
    for(let i=0;i<axis.length;i++)if(!sameAxis(axis[i],ring))return false;
    return true;
  }
  for(const ring of rings){
    // Close to a grouping boundary there may be A~B and B~C without
    // A~C. Never merge a chain of offsets into one fictitious position.
    let axis=axes.find(a=>matches(a,ring));
    if(!axis)axes.push(axis=[]);
    axis.push(ring);
  }
  axes.sort(sortAxes);
  axes.forEach((axis,i)=>axis.forEach(ring=>axisOf.set(ring,i+1)));
  return {axes,axisOf};
}

// Groups retain both circular edges. A second, diameter-independent set of
// axis positions prevents a counterbore from incrementing the position count.
export function rimGroup(rings,axisOf=groupAxes(rings).axisOf){
  const bySize=new Map(),groups=[],directions=[];
  for(const ring of rings){
    const dia=fmt(ring.diameter,2);
    if(!bySize.has(dia))bySize.set(dia,[]);
    let group=bySize.get(dia).find(g=>aligned(g.edges[0],ring));
    if(!group){
      let direction=directions.find(d=>aligned(d,ring));
      if(!direction){
        const cardinal=ring.normal.findIndex(v=>Math.abs(v)>=parallelLimit);
        direction={normal:ring.normal,label:cardinal<0?'斜向 '+(1+directions.filter(d=>d.oblique).length):'XYZ'[cardinal],oblique:cardinal<0};
        directions.push(direction);
      }
      group={dia,direction,edges:[],axes:[]};
      bySize.get(dia).push(group);groups.push(group);
    }
    group.edges.push(ring);
  }
  for(const g of groups){
    const bins=new Map();
    for(const ring of g.edges){
      const key=axisOf.get(ring);
      if(!bins.has(key))bins.set(key,[]);
      bins.get(key).push(ring);
    }
    g.axes=[...bins.values()].sort(sortAxes);
  }
  return groups.sort((a,b)=>b.axes.length-a.axes.length||a.dia-b.dia);
}
export function rimIndex(data){
  const {axes,axisOf}=groupAxes(data.rings),groups=rimGroup(data.rings,axisOf);
  const wall=r=>data.walls?.[r.wallIndex];
  const kind=r=>labels[wall(r)?.kind]||'圆边';
  for(const g of groups){
    const kinds=new Set(g.edges.map(kind));
    g.label=kinds.size===1?kinds.values().next().value:'混合圆边';
  }
  function proof(r){
    const w=wall(r);
    if(!w)return '仅识别圆边，未核实完整圆柱壁';
    const linked=data.walls[w.lower??w.upper];
    const extra=linked?' · '+(w.lower!=null?'下段':'沉台')+' Ø '+fmt(data.rings[linked.ends[0]].diameter)+' × '+fmt(linked.length)+' mm':'';
    const measure=w.kind==='blind'||w.kind==='step'?'深':'段长';
    return kind(r)+' '+measure+' '+fmt(w.length)+' mm'+extra;
  }
  return {axes,groups,axisOf,kind,wall,proof};
}
export function rimCsv(data){
  const {groups,axisOf,wall,kind,proof}=rimIndex(data);
  const rows=['轴位编号,分组方向,分组直径 mm,圆柱段号,网格候选,段长 mm,拟合直径 mm,圆心 X mm,圆心 Y mm,圆心 Z mm,轴 X,轴 Y,轴 Z,拟合径向偏差 mm,关联段号,网格核对结果,备注'];
  for(const g of groups)for(const axis of g.axes)for(const r of axis){
    const w=wall(r),pair=w?.lower??w?.upper;
    rows.push(['A'+axisOf.get(r),g.direction.label,g.dia,w?'W'+(w.id+1):'',kind(r),w?fmt(w.length,6):'',
      ...[r.diameter,...r.center,...r.normal,r.error??0].map(n=>fmt(n,6)),pair==null?'':'W'+(pair+1),proof(r),
      '每行一条圆边，两端共用段号，轴位不可直接计孔'].join(','));
  }
  return '\ufeff'+rows.join('\r\n');
}

function featureBox(rings){
  const box=new T.Box3(),d=new T.Vector3();
  for(const r of rings){
    const center=vector(r.center);
    d.set(...r.normal.map(n=>Math.sqrt(Math.max(0,1-n*n))*r.diameter*.5));
    box.expandByPoint(center.clone().add(d));box.expandByPoint(center.clone().sub(d));
  }
  return box.expandByScalar(box.getSize(d).length()*.22);
}

export function createRimPanel({button,buttonLabel=button,element,scene,camera,canvas,overlay,labelBoxes,locateMeasure,throughAxis,
  render,notify,getSelected,getParts,isExploded,complete,plane,onOpen=()=>{},onDraftChange=()=>{}}){
  let version=0,picking=false,source,highlight,activeMarkers,layer=null,leaders=null,resetMarkers=false;
  let cancelAxis=null;
  function draft(fn){
    const changed=!!cancelAxis!==!!fn;
    cancelAxis=fn;
    if(changed)onDraftChange(!!fn);
  }
  function cancel(){
    if(picking){reset();return true;}
    if(!cancelAxis)return false;
    cancelAxis();return true;
  }
  const memo=new WeakMap(),view=new T.Matrix4(),lastView=new T.Matrix4();
  let previousWidth,previousHeight,showTags=true,previousBoxes=null;
  function clearLines(){
    if(highlight){scene.remove(highlight);highlight.geometry.dispose();highlight.material.dispose();highlight=null;render();}
    activeMarkers=null;layer?.remove();layer=leaders=null;
  }
  function reset(){
    version++;picking=false;showTags=true;source=null;draft(null);clearLines();element.hidden=true;element.replaceChildren();
    buttonLabel.textContent='扫描圆边';button.setAttribute('aria-expanded','false');
  }
  function update(){
    if(!activeMarkers||!showTags||!overlay||!canvas)return;
    view.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    const width=canvas.clientWidth,height=canvas.clientHeight;
    const reserved=labelBoxes?.();
    if(!resetMarkers&&view.equals(lastView)&&width===previousWidth&&height===previousHeight&&reserved===previousBoxes)return;
    previousBoxes=reserved;
    lastView.copy(view);previousWidth=width;previousHeight=height;resetMarkers=false;
    const used=[],paths=[],visible=[];
    for(const m of activeMarkers){
      if(m.btn)m.btn.hidden=true;
      if(visible.length===60)continue;
      const q=vector(m.ring.center).applyMatrix4(view),x=width*(q.x+1)/2,y=height*(1-q.y)/2;
      if(Math.abs(q.z)>1||x<0||x>width||y<0||y>height)continue;
      const depth=-vector(m.ring.center).applyMatrix4(camera.matrixWorldInverse).z;
      const radius=height*camera.projectionMatrix.elements[5]*m.ring.diameter/(4*(camera.isOrthographicCamera?1:depth));
      visible.push({m,x,y,radius});
    }
    const avg=(k,fallback)=>visible.length>1?visible.reduce((s,m)=>s+m[k],0)/visible.length:fallback;
    const cx=avg('x',width*.5),cy=avg('y',height*.5);
    const busy=visible.length>16,spread=k=>Math.max(...visible.map(m=>m[k]))-Math.min(...visible.map(m=>m[k]));
    const sx=busy?spread('x'):0,sy=busy?spread('y'):0;
    const tall=sx<Math.min(sy*.42,160),wide=sy<Math.min(sx*.42,124);
    const anchors=[];
    for(const {m,x,y,radius} of visible){
      const angle=Math.atan2(y-cy,x-cx);
      if(anchors.some(q=>Math.hypot(q.x-x,q.y-y)<(busy?46:8))){
        continue;
      }
      anchors.push({x,y});
      const side=tall?(x<cx?Math.PI:0):wide?(y<cy?-1:1)*Math.PI/2:angle===0?-.6:angle;
      let target=null;
      for(const turn of [0,.65,-.65,1.3,-1.3,Math.PI]){
        const offset=tall?Math.max(35,sx/2+32-Math.abs(x-cx)):wide?Math.max(31,sy/2+28-Math.abs(y-cy)):
          radius>75?32:Math.min(60,radius+22);
        const tx=Math.max(22,Math.min(width-22,x+Math.cos(side+turn)*offset));
        const ty=Math.max(18,Math.min(height-18,y+Math.sin(side+turn)*offset));
        if(reserved?.some(q=>Math.abs(q.x-tx)<q.w/2+22&&Math.abs(q.y-ty)<q.h/2+12))continue;
        if(used.some(q=>Math.abs(q.x-tx)<42&&Math.abs(q.y-ty)<23))continue;
        target={x:tx,y:ty};break;
      }
      if(!target)continue;
      if(!m.btn)m.btn=m.create();
      m.btn.hidden=false;
      used.push(target);m.btn.style.left=target.x.toFixed(1)+'px';m.btn.style.top=target.y.toFixed(1)+'px';
      const color=m.btn.getAttribute('aria-pressed')==='true'?'#be450e':'#935d0d';
      const path='M'+x.toFixed(1)+','+y.toFixed(1)+'L'+target.x.toFixed(1)+','+target.y.toFixed(1);
      paths.push('<path d="'+path+'" stroke="white" stroke-width="3"/><path d="'+path+'" stroke="'+color+'" stroke-width="1.15"/>');
      paths.push('<circle cx="'+x.toFixed(1)+'" cy="'+y.toFixed(1)+'" r="2.7" fill="'+color+'" stroke="white"/>');
    }
    leaders.innerHTML=paths.join('');
  }
  function draw(g,index,current,selected,axisClick,nearest,origin){
    clearLines();
    const count=g.edges.length>240?24:64;
    const xyz=new Float32Array(g.edges.length*count*6),colors=new Float32Array(xyz.length);
    let slot=0;
    for(const [j,axis] of g.axes.entries()){
      const color=new T.Color(axis.includes(origin)?0x007869:j===current?0xd9470a:0xffb125);
      for(const r of axis){
        const center=vector(r.center),n=vector(r.normal);
        const u=vector(r.points[0]).sub(center).normalize().multiplyScalar(r.diameter/2);
        const v=new T.Vector3().crossVectors(n,u),p=u.clone().add(center);
        for(let k=1;k<=count;k++){
          const t=2*Math.PI*k/count;
          p.toArray(xyz,slot);color.toArray(colors,slot);slot+=3;
          p.copy(center).addScaledVector(u,Math.cos(t)).addScaledVector(v,Math.sin(t));
          p.toArray(xyz,slot);color.toArray(colors,slot);slot+=3;
        }
      }
    }
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.BufferAttribute(xyz,3));
    geometry.setAttribute('color',new T.BufferAttribute(colors,3));
    highlight=new T.LineSegments(geometry,new T.LineBasicMaterial({vertexColors:true,transparent:true,depthTest:false,depthWrite:false,toneMapped:false}));
    highlight.renderOrder=50;highlight.frustumCulled=false;highlight.raycast=()=>{};
    scene.add(highlight);
    if(overlay&&canvas){
      layer=document.createElement('div');layer.className='iq-axis-markers';layer.hidden=!showTags;
      leaders=document.createElementNS('http://www.w3.org/2000/svg','svg');
      leaders.setAttribute('width','100%');leaders.setAttribute('height','100%');layer.append(leaders);
      activeMarkers=[];
      // Prioritize the inspected axis and distribute labels across the
      // group. As the user zooms in, only visible axes consume the budget.
      const order=new Set([current]),step=Math.ceil(g.axes.length/60);
      if(origin){const idx=g.axes.findIndex(a=>a.includes(origin));if(idx!==-1)order.add(idx);}
      for(let k=0;k<step;k++)for(let i=k;i<g.axes.length;i+=step)order.add(i);
      const create=(j,r)=>{
        const btn=document.createElement('button');
        btn.type='button';btn.textContent='A'+index.axisOf.get(r);btn.dataset.rimAxis=String(j);
        btn.setAttribute('aria-pressed',String(j===current));
        if(r===origin)btn.dataset.origin='true';
        const hint=()=>{
          const end=j===current?selected:nearest(g.axes[j]);
          btn.title=(end===origin?'基准 ':'选轴位 ')+btn.textContent+' · '+centerText(end)+' mm · '+index.proof(end);
        };
        hint();btn.onpointerenter=btn.onfocus=hint;
        btn.onclick=e=>{e.stopPropagation();axisClick(j);};
        layer.append(btn);return btn;
      };
      for(const j of order){
        const axis=g.axes[j],r=j===current?selected:nearest(axis);
        activeMarkers.push({ring:r,create:()=>create(j,r)});
      }
      overlay.append(layer);resetMarkers=true;update();
    }
    render();
  }
  function display(data){
    const index=rimIndex(data),{groups,axes,axisOf,wall,proof}=index;
    const dense=data.rings.length>1500;
    const note=dense?'超过 1500 条圆边，仅按直径与轴向分组，未核对孔壁。':data.limited||data.open||data.skipped?'存在未核实网格，部分孔型未判定。':'';
    const name=esc(source.name||source.mesh.name||'未命名零件');
    element.innerHTML=`<div class="iq-head"><strong>圆边与孔位</strong><button class="iq-link" data-marks>隐藏编号</button><button class="iq-link" data-export>下载明细 CSV</button></div>
      <div class="iq-muted rim-source" title="${name}">${name}</div>
      <div class="rim-counts"><div><b>${axes.length}</b> 轴位</div><div><b>${dense?'—':data.walls.length}</b> 圆柱段</div><div><b>${data.rings.length}</b> 圆边</div></div>
      <div class="rimChoices">${groups.map((g,i)=>`<button data-group="${i}" title="轴向 ${g.direction.normal.map(x=>fmt(x,5)).join(' / ')} · ${g.edges.length} 条圆边">
        <b>Ø ${g.dia} <small>× ${g.axes.length} 轴</small></b><span>${g.direction.label} · ${g.label}</span></button>`).join('')}</div>
      <div data-sub></div>
      <div class="iq-muted rim-limit">内外圆按近同轴合并。轴位、圆边不能当作孔数。${note}</div>
      <details><summary>如何判断孔型</summary><p>直径按 0.01 mm 分组。轴向差 ≤ 0.08°、横向偏差 &lt; 0.03 mm 合并为一个轴位。橙线穿透显示两端，标记优先显示当前轴位。</p>
      <p>闭合网格中核对完整圆柱壁、端面和孔内遮挡。平底、环形台肩与相邻孔段符合时才提示对应候选。斜孔、锥底、粗网格、螺纹及公差需按受控图复核。</p></details>`;
    const sub=element.querySelector('[data-sub]');
    let first=null,pinned=false,same=true;
    function nearest(axis){
      if(first&&axis.includes(first))return first;
      if(same&&first&&axis.length>1){
        const near=matchedRimEnd(axis,first);
        if(near)return near;
      }
      const dir=camera.getWorldDirection(new T.Vector3());
      const score=r=>camera.isOrthographicCamera?vector(r.center).dot(dir):vector(r.center).distanceToSquared(camera.position);
      return axis.reduce((best,r)=>score(r)<score(best)?r:best);
    }
    function group(i){
      const g=groups[i];let current=0,selected=nearest(g.axes[0]);
      for(const b of element.querySelectorAll('[data-group]'))b.setAttribute('aria-pressed',String(+b.dataset.group===i));
      sub.innerHTML=`<div class="iq-row rim-instruction"><span class="iq-muted" data-label></span><button class="iq-link" data-front>正视同组</button><button class="iq-link" data-cancel>取消</button></div>
        <div class="rimAxes">${g.axes.map((axis,j)=>`<button data-axis="${j}" title="选轴位 A${axisOf.get(axis[0])}">A${axisOf.get(axis[0])}</button>`).join('')}</div>
        <div class="iq-row rim-datum">
         <button class="iq-link" data-pin></button>
         <label title="优先选择与首圆轴向差不超过 0.01 mm 的平行圆边，无匹配时选近端。尺寸始终取真实圆心。"><input type="checkbox" data-level>同面优先</label>
        </div>
        <div class="rim-selected"><div class="iq-row"><strong data-number></strong><button class="iq-link" data-end>换端</button></div>
          <div data-point></div><div data-proof></div></div>
        <div class="rim-buttons"><button data-dia>标直径</button><button data-length>标段长</button><button data-locate>定位</button><button data-section>过轴剖切</button></div>`;
      const ui=key=>sub.querySelector('[data-'+key+']');
      const selectedWall=()=>wall(selected);
      function region(){
        const s=selectedWall(),other=s?data.walls[s.lower??s.upper]:null;
        return featureBox(s?[...s.ends,...(other?.ends||[])].map(j=>data.rings[j]):[selected]);
      }
      function direction(){
        const n=vector(selected.normal),r=selectedWall();
        if(r){
          const other=r.ends.map(k=>data.rings[k]).find(x=>x!==selected);
          if(vector(other.center).sub(vector(selected.center)).dot(n)>0)n.negate();
        }else if(n.dot(camera.getWorldDirection(new T.Vector3()))>0)n.negate();
        return n;
      }
      const buttons=Array.from(sub.querySelectorAll('[data-axis]'));
      function title(b,j,r){
        b.title=(r===first&&pinned?'基准 ':'选轴位 ')+'A'+axisOf.get(r)+' · '+centerText(r)+' mm';
      }
      function refresh(){
        const axis=g.axes[current],w=selectedWall();
        draft(first?()=>{first=null;pinned=false;refresh();}:null);
        ui('label').textContent=pinned?'基准 A'+axisOf.get(first)+' · 点其他编号连续测量':first?'已取 A'+axisOf.get(first)+'，再选一轴量圆心距':'点编号选两轴量圆心距';
        ui('pin').textContent=pinned?'解除基准 A'+axisOf.get(first):'固定 A'+axisOf.get(first||selected)+' 为基准';
        ui('pin').setAttribute('aria-pressed',String(pinned));
        ui('pin').title=(pinned?'当前基准，点此结束连续测量':'固定首圆，连续量到其他圆心')+' · '+centerText(first||selected)+' mm';
        ui('level').checked=same;
        ui('cancel').textContent=pinned?'结束':'取消';
        ui('front').hidden=!!first||!locateMeasure;
        ui('cancel').hidden=!first;
        buttons.forEach((b,j)=>{
          b.setAttribute('aria-pressed',String(j===current));
          b.toggleAttribute('data-origin',pinned&&g.axes[j].includes(first));
          if(j===current||g.axes.length<=80)title(b,j,j===current?selected:nearest(g.axes[j]));
          else b.title='选轴位 '+b.textContent;
        });
        const holder=sub.querySelector('.rimAxes'),b=buttons[current];
        if(b.offsetTop<holder.scrollTop||b.offsetTop+b.offsetHeight>holder.scrollTop+holder.clientHeight)holder.scrollTop=b.offsetTop;
        ui('number').textContent='A'+axisOf.get(selected)+' · Ø '+fmt(selected.diameter)+' mm';
        ui('end').hidden=axis.length<2;ui('end').textContent='换端 '+(axis.indexOf(selected)+1)+'/'+axis.length;
        ui('point').textContent=centerText(selected)+' mm';
        ui('proof').textContent=proof(selected);
        ui('length').disabled=!w;
        ui('length').title=w?'标注同一圆柱段两端的圆心距':'未验证完整圆柱壁';
        ui('locate').disabled=!locateMeasure;ui('section').disabled=!throughAxis;
        draw(g,index,current,selected,choose,nearest,pinned?first:null);
      }
      function choose(j){
        if(j!==current){current=j;selected=nearest(g.axes[j]);}
        if(first===selected){first=null;pinned=false;}
        else if(!first)first=selected;
        else{
          complete({mode:'centers',rimPair:[axisOf.get(first),axisOf.get(selected)],
            points:[...first.points,...selected.points].map(vector)},[source.mesh]);
          if(!pinned)first=null;
        }
        refresh();
      }
      ui('cancel').onclick=cancel;
      ui('level').onchange=()=>{same=ui('level').checked;refresh();};
      ui('pin').onclick=()=>{
        if(pinned)return cancel();
        first=first||selected;pinned=true;refresh();
      };
      ui('end').onclick=()=>{
        const axis=g.axes[current],moveOrigin=first===selected;
        selected=axis[(axis.indexOf(selected)+1)%axis.length];
        if(moveOrigin)first=selected;
        refresh();
      };
      ui('dia').onclick=()=>{
        cancel();
        complete({mode:'diameter',points:selected.points.map(vector),ringCount:selected.count},[source.mesh]);
      };
      ui('length').onclick=()=>{
        cancel();
        const w=selectedWall();
        if(w)complete({mode:'centers',points:w.ends.flatMap(k=>data.rings[k].points.map(vector)),cylinder:true},[source.mesh]);
      };
      ui('locate').onclick=()=>locateMeasure?.(region(),direction());
      ui('front').onclick=()=>locateMeasure?.(featureBox(g.edges),direction());
      ui('section').onclick=()=>throughAxis?.({normal:vector(selected.normal),center:vector(selected.center),radius:selected.diameter/2},region());
      buttons.forEach((b,j)=>{
        b.onclick=()=>choose(j);
        b.onpointerenter=b.onfocus=()=>title(b,j,j===current?selected:nearest(g.axes[j]));
      });
      refresh();
    }
    element.querySelectorAll('[data-group]').forEach(b=>b.onclick=()=>group(+b.dataset.group));
    const marks=element.querySelector('[data-marks]');
    marks.hidden=!overlay||!canvas;
    marks.onclick=()=>{
      showTags=!showTags;
      marks.textContent=showTags?'隐藏编号':'显示编号';
      if(layer)layer.hidden=!showTags;
      if(showTags){resetMarkers=true;update();}
    };
    element.querySelector('[data-export]').onclick=()=>{
      download(new Blob([rimCsv(data)],{type:'text/csv;charset=utf-8'}),'圆边核对-'+source.name+'.csv');
    };
    group(0);
  }
  async function start(p){
    if(!p?.mesh?.visible)return notify('请点选一个可见零件');
    if(isExploded()||plane()){reset();return notify('请先收拢爆炸图并关闭剖切，再扫描完整零件');}
    picking=false;source=p;
    const token=++version;
    element.hidden=false;element.textContent='正在核对圆边与孔壁…';buttonLabel.textContent='收起圆边';button.setAttribute('aria-expanded','true');
    try{
      const data=memo.get(p)||await scanRims(p,{cancelled:()=>version!==token});
      if(version!==token||data.cancelled)return;
      if(!data.rings.length){element.textContent='未发现可拟合的完整圆边。仍可用圆径测量取三点复核。';return;}
      if(data.rings.length>4096){element.textContent='识别 '+data.rings.length+' 条圆边，超出 4096 条分组上限。请放大，用「圆径测量」点单个圆边或取三点复核。';return;}
      memo.set(p,data);display(data);
    }catch(e){if(token===version)element.textContent=e.message||'未能扫描完整圆边。';}
  }
  button.onclick=()=>{
    if(source||picking){reset();return;}
    if(isExploded()||plane())return notify('请先收拢爆炸图并关闭剖切，再扫描完整零件');
    const selected=getSelected(),list=selected.length?selected:getParts().filter(p=>p.mesh.visible);
    onOpen();
    if(list.length===1&&list[0].mesh.visible)return start(list[0]);
    if(!getParts().some(p=>p.mesh.visible))return notify('请先显示要扫描的零件');
    picking=true;buttonLabel.textContent='取消扫描';button.setAttribute('aria-expanded','true');
    element.hidden=false;element.textContent='点模型中的一个可见零件来扫描圆边，或在树中只选一件。按 Esc 取消。';
  };
  function pick(hit){
    if(!picking)return false;
    const part=hit?.part||getParts().find(p=>p.mesh===hit?.object);
    if(!part?.mesh.visible||part.faded)notify('请点击要扫描的可见零件');
    else start(part);
    return true;
  }
  function selectionChanged(){
    const selected=getSelected();
    if(picking&&selected.length===1&&selected[0].mesh.visible)start(selected[0]);
    else if(source&&(selected.length!==1||selected[0]!==source))reset();
  }
  return {reset,update,selectionChanged,pick,cancel,picking:()=>picking};
}
