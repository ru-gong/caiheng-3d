import {Vector3} from './vendor/three/build/three.module.js';
import {circumcircle} from './inspect-geometry.js';
import {contourIndex,ringAt,radiusAt,wallAt,scanThin} from './inspect-contours.js';
import {profileBar} from './inspect-profile.js';

const fmt=(x,d=3)=>String(+x.toFixed(d));
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
const esc=text=>String(text).replace(/[\u0000-\u001f]/g,' ').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

// The plane's local U,V coordinates are in millimetres. SVG / canvas use a
// downward positive screen Y, so V is reflected once during projection.
export function sheetData(section) {
  const {frame:{u,v,origin},minU,maxV,width,height,lines,fill}=section;
  function project(source) {
    const target=new Float64Array(source.length/3*2);
    for(let i=0,j=0;i<source.length;i+=3) {
      const x=source[i]-origin.x,y=source[i+1]-origin.y,z=source[i+2]-origin.z;
      target[j++]=u.x*x+u.y*y+u.z*z-minU;
      target[j++]=maxV-(v.x*x+v.y*y+v.z*z);
    }
    return target;
  }
  const local=project(lines);
  const paths=section.ranges.map(r=>{
    const begin=r.begin/3*2,end=r.end/3*2;
    const loops2d=[];
    let cursor=begin;
    for(const {xy,depth,circle} of r.contours||[]) {
      const start=cursor;
      for(let i=0;i<xy.length;i+=2) {
        const j=(i+2)%xy.length;
        local[cursor++]=xy[i]-minU;local[cursor++]=maxV-xy[i+1];
        local[cursor++]=xy[j]-minU;local[cursor++]=maxV-xy[j+1];
      }
      loops2d.push({begin:start,end:cursor,depth,circle});
    }
    let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
    for(let i=begin;i<end;i+=2) {
      left=Math.min(left,local[i]);right=Math.max(right,local[i]);
      top=Math.min(top,local[i+1]);bottom=Math.max(bottom,local[i+1]);
    }
    return {begin,end,fillBegin:r.fillBegin/3*2,fillEnd:r.fillEnd/3*2,part:r.part,
      area:r.area,perimeter:r.perimeter,loops:r.loops,loops2d,left,right,top,bottom,
      sloped:r.sloped,unknown:r.unknown,
      fillColor:r.fillColor,edgeColor:r.edgeColor,selected:r.selected};
  });
  const toWorld=p=>new Vector3().copy(origin).addScaledVector(u,p.x+minU).addScaledVector(v,maxV-p.y);
  const toSheet=(world,part)=>{
    const delta=world.clone().sub(origin);
    return {x:delta.dot(u)-minU,y:maxV-delta.dot(v),part};
  };
  return {lines:local,fill:project(fill),paths,width,height,toWorld,toSheet,section,left:0,top:0,area:section.area};
}

// The drawing origin stays fixed when focusing on one cut part. Distances,
// world anchors and SVG coordinates keep the same basis across all views.
export function sheetSubset(data,key) {
  if (key==='all') return data;
  const paths=key==='open'?data.paths.filter(p=>p.area==null):[data.paths[Number(key)]].filter(Boolean);
  if (!paths.length) return data;
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity,area=0;
  for(const p of paths) {
    left=Math.min(left,p.left);right=Math.max(right,p.right);
    top=Math.min(top,p.top);bottom=Math.max(bottom,p.bottom);
    if (area!=null) area=p.area==null?null:area+p.area;
  }
  return {...data,paths,left,top,width:right-left,height:bottom-top,area};
}

export function nearestSheetPoint(data,x,y,limit,start=null,axis='free') {
  const {lines,paths}=data;
  const lockU=!!start && axis==='u',lockV=!!start && axis==='v';
  let best=null,score=limit*limit;
  const centerMode=['centers','diameter','free'].includes(axis)&&!data.section?.truncated;
  let centerHit=null;
  for (const entry of paths) {
    const u=lockV?start.x:x,v=lockU?start.y:y;
    if (u<entry.left-limit || u>entry.right+limit || v<entry.top-limit || v>entry.bottom+limit) continue;
    const {begin,end,part}=entry;
    if(centerMode)for(const loop of entry.loops2d||[]){
      if(!loop.circle)continue;
      const q=data.toSheet(loop.circle.center,part);
      const d=(q.x-x)**2+(q.y-y)**2;
      if(d<=Math.min(limit,loop.circle.radius*.48)**2 &&
        (!centerHit||d<centerHit.d-1e-12||d<=centerHit.d+1e-12&&loop.circle.radius<centerHit.radius)){
        centerHit={...q,entry,offset:loop.begin,isCenter:true,d,radius:loop.circle.radius};
      }
    }
    for(let i=begin;i<end;i+=4) {
      const ax=lines[i],ay=lines[i+1],bx=lines[i+2],by=lines[i+3];
      if(!lockV && (x<Math.min(ax,bx)-limit||x>Math.max(ax,bx)+limit)) continue;
      if(!lockU && (y<Math.min(ay,by)-limit||y>Math.max(ay,by)+limit)) continue;
      const dx=bx-ax,dy=by-ay,len=dx*dx+dy*dy;
      if(len<1e-18) continue;
      let t;
      if(lockU || lockV) {
        const delta=lockU?dy:dx,remaining=lockU?start.y-ay:start.x-ax;
        if(Math.abs(delta)<1e-10) {
          if(Math.abs(remaining)>1e-8) continue;
          t=clamp(lockU?(x-ax)/dx:(y-ay)/dy,0,1);
        } else t=remaining/delta;
        if(t < -1e-8 || t>1+1e-8) continue;
      } else t=clamp(((x-ax)*dx+(y-ay)*dy)/len,0,1);
      const qx=ax+dx*t,qy=ay+dy*t;
      const dist=(lockV?0:(x-qx)**2)+(lockU?0:(y-qy)**2);
      if(dist<score) {best={x:qx,y:qy,part,entry,offset:i};score=dist;}
    }
  }
  if(centerHit&&(!best||centerHit.d<=score))return centerHit;
  return best;
}

const distance=(a,b)=>Math.hypot(b.x-a.x,b.y-a.y);
function mark(data,id,kind,parts,points) {
  let a=data.toSheet(points[0],parts[0]),b=data.toSheet(points[1],parts.at(-1));
  const circles=[];
  if(kind==='centers'||kind==='diameter') {
    for(let k=0;k<points.length;k+=3) {
      const ring=circumcircle(...points.slice(k,k+3));
      const center=data.toSheet(ring.center,parts[k?parts.length-1:0]);
      circles.push({...center,radius:ring.radius});
    }
    if(kind==='centers')[a,b]=circles;
    else b={x:2*circles[0].x-a.x,y:2*circles[0].y-a.y,part:a.part};
  }
  const prefix={radius:'R ',wall:'壁厚 ',thin:'薄处候选 ',centers:'圆心距 ',diameter:'Ø ',u:'U ',v:'V '}[kind]||'';
  return {id,a,b,kind,circles,text:prefix+fmt(distance(a,b))+' mm'};
}

// Restored marks only belong to this plane at its current position. A reused
// section name or a parallel plane at another offset must not leak labels.
export function sheetMarks(data,records,sectionId) {
  const parts=new Map(data.paths.map(p=>[p.part.mesh,p.part]));
  const {n,origin}=data.section.frame,marks=[];
  for(const r of records) {
    if(!r.sheet||r.sheet.id!==sectionId||Math.abs(n.dot(new Vector3(...r.sheet.normal))-1)>1e-10)continue;
    const refs=r.refs.map(ref=>parts.get(ref.mesh));
    if(refs.some(p=>!p))continue;
    const world=r.points.map(p=>p.clone().add(r.shift));
    if(world.some(p=>Math.abs(n.dot(p.clone().sub(origin)))>1e-5))continue;
    marks.push(mark(data,r.id,r.sheet.kind,refs,world));
  }
  return marks;
}

// Keep nearby dimensions legible in both the canvas and the exported SVG.
// Limit the collision search even when a long saved session is reopened.
function placeLabel(used,x,y,width,height,left,top,right,bottom) {
  const cx=clamp(x,left+width/2,right-width/2);
  let box;
  for(const dy of [-.7,.7,-1.85,1.85,-3,3,-4.15,4.15]) {
    const cy=clamp(y+dy*height,top+height/2,bottom-height/2);
    box={x:cx,y:cy,w:width};
    if(used.length>=160||!used.some(b=>Math.abs(b.x-cx)<(b.w+width)/2+height*.1&&Math.abs(b.y-cy)<height*1.1))break;
  }
  if(used.length<160)used.push(box);
  return box;
}

export function sheetSvg(data,name,dimensions=[]) {
  const {lines,paths,section}=data;
  let {width,height,left=0,top=0}=data;
  if (section.truncated) throw new Error('交线不完整，请缩小剖切范围。');
  let right=left+width,bottom=top+height;
  for(const {a,b} of dimensions) {
    left=Math.min(left,a.x,b.x);top=Math.min(top,a.y,b.y);
    right=Math.max(right,a.x,b.x);bottom=Math.max(bottom,a.y,b.y);
  }
  width=right-left;height=bottom-top;
  const size=Math.max(width,height,.01);
  const border=size*(dimensions.length?.10:.025);
  const stroke=clamp(size/900,.001,.25),font=size/48;
  const w=fmt(width+border*2,7),h=fmt(height+border*2,7);
  const vec=axis=>axis.toArray().map(x=>fmt(x,7)).join(', ');
  const body=[`<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="${left-border} ${top-border} ${w} ${h}" stroke-linejoin="round">
<title>${esc(name)} · 网格截面</title><desc>毫米。U = (${vec(section.frame.u)})，V = (${vec(section.frame.v)})。网格近似，仅用于评审。分件交线未作布尔合并。</desc>`];
  for (const {begin,end,part,area} of paths) {
    const path=[];
    for(let i=begin;i<end;i+=4) path.push(`M${fmt(lines[i],6)} ${fmt(lines[i+1],6)}L${fmt(lines[i+2],6)} ${fmt(lines[i+3],6)}`);
    body.push(`<g><title>${esc(part.name||'零件')} · ${area==null?'交线待复核':fmt(area)+' mm²'}</title><path d="${path.join('')}" stroke="${area==null?'#a04b20':'#17394a'}" stroke-width="${stroke}" fill="none"/></g>`);
  }
  const labelStroke=Math.max(stroke*1.5,size/700),used=[],labels=[];
  for (const {a,b,text,circles=[]} of dimensions) {
    for(const c of circles)body.push(`<circle cx="${c.x}" cy="${c.y}" r="${c.radius}" stroke="#087c72" stroke-width="${stroke}" fill="none" stroke-dasharray="${stroke*4} ${stroke*3}"/>`);
    const x=(a.x+b.x)/2,y=(a.y+b.y)/2;
    const ems=1+[...text].reduce((s,c)=>s+(c.charCodeAt(0)>255?1:.64),0);
    const fs=Math.min(font,+w*.96/ems);
    const box=placeLabel(used,x,y,fs*ems,font*1.25,left-border,top-border,right+border,bottom+border);
    body.push(`<g stroke="#087c72" stroke-width="${labelStroke}" fill="#087c72"><line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/><circle cx="${a.x}" cy="${a.y}" r="${labelStroke*1.6}"/><circle cx="${b.x}" cy="${b.y}" r="${labelStroke*1.6}"/><line x1="${x}" y1="${y}" x2="${box.x}" y2="${box.y}" stroke-width="${stroke}"/></g>`);
    labels.push(`<text x="${box.x}" y="${box.y+fs*.34}" text-anchor="middle" font-family="sans-serif" fill="#087c72" font-size="${fs}" stroke="#fff" stroke-width="${fs*.22}" paint-order="stroke">${esc(text)}</text>`);
  }
  body.push(...labels,'</svg>');
  return body.join('\n');
}

export function saveSheet(data,name,dimensions=[]) {
  const file=new Blob([sheetSvg(data,name,dimensions)],{type:'image/svg+xml;charset=utf-8'});
  const url=URL.createObjectURL(file),a=document.createElement('a');
  a.href=url;
  a.download=String(name).replace(/[^\p{L}\p{N}_· -]/gu,'_')+'-网格截面-mm.svg';
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

export function showSheet(section,name,onMeasure,onUndo,{
  sectionId=1,records=[],exploded=false,onProfileSection
}={}) {
  const whole=sheetData(section);
  let data=whole;
  const dlg=document.createElement('dialog');
  dlg.className='iq-sheet iq-panel';
  dlg.setAttribute('aria-label','二维截面测量');
  dlg.innerHTML=`<div class="iq-sheet-head"><strong></strong><span class="iq-muted" data-sheet="area"></span>
    <button class="iq-link" data-sheet="fit">适配</button><button data-sheet="save">保存 SVG</button>
    <button class="iq-remove" data-sheet="close" aria-label="关闭二维截面">×</button></div>
    <div class="iq-sheet-tools"><select data-sheet="focus" aria-label="筛选截面零件" title="筛选截面零件，自动放大"></select>
    <div class="iq-flex"><button data-dir="free" aria-pressed="true">两点距离</button><button data-dir="u">U 水平</button>
      <button data-dir="v">V 垂直</button><button data-dir="wall">点边量厚</button>
      <button data-dir="diameter">圆径 Ø</button><button data-dir="centers">圆心距</button><button data-dir="radius">弧半径 R</button></div>
    <button class="iq-link" data-sheet="undo" disabled>撤销</button>
    <div class="iq-flex iq-sheet-actions"><button data-analysis="thin" aria-pressed="false">查找薄处</button>
      <button data-analysis="profile" aria-pressed="false">型材米重</button></div></div>
    <div class="iq-sheet-analysis" data-sheet="thin" hidden>
      <div class="iq-flex"><strong data-sheet="thinTitle" role="status"></strong><div class="iq-flex" data-sheet="spots"></div>
        <button data-sheet="keep" class="iq-primary" hidden>记入测量</button></div>
      <span data-sheet="roundGap" hidden></span>
      <span class="iq-muted">本截面网格采样，点击候选可放大。短倒角、圆角和斜壁可能漏检，不能据此判定整件最小壁厚。</span>
    </div>
    <div class="iq-sheet-analysis" data-sheet="profile" hidden></div>
    <div class="iq-sheet-hint"><span data-sheet="tip" role="status"></span>
      <span>拖动平移 · 滚轮缩放 · <a class="iq-more" href="./section-guide.html" target="_blank" rel="noopener">量测说明</a></span></div>
    <div class="iq-paper"><canvas aria-label="二维截面轮廓，点击交线测量"></canvas></div>
    <div class="iq-sheet-foot"><b data-sheet="result"></b><span class="iq-muted" data-sheet="part"></span>
      <div class="iq-flex iq-sheet-erase" data-sheet="actions" hidden>
        <select data-sheet="record" aria-label="待删除的可见测量"></select>
        <button class="iq-link iq-danger" data-sheet="delete">删除</button>
        <button class="iq-link iq-danger" data-sheet="clear" title="删除本次截面图当前显示的全部测量">清空本图标注</button></div>
      <span class="iq-muted">网格交线 · mm</span></div>`;
  const $=key=>dlg.querySelector('[data-sheet="'+key+'"]');
  const paper=dlg.querySelector('.iq-paper'),canvas=paper.querySelector('canvas');
  const ctx=canvas.getContext('2d');
  const profile=profileBar($('profile'),{name,exploded,transfer:onProfileSection?(payload=>{
    dlg.close();onProfileSection(payload);
  }):null});
  const byPart=new Map();
  const scope=$('focus');
  scope.add(new Option('全部相交零件 · '+data.paths.length,'all'));
  const pending=section.openParts+section.complexParts;
  if(pending)scope.add(new Option('只看待复核件 · '+pending,'open'));
  const groups=['待复核','已闭合'].map(text=>{
    const group=document.createElement('optgroup');group.label=text;return group;
  });
  for(const [index,entry] of data.paths.entries()) {
    const path=new Path2D(),fill=new Path2D(),l=data.lines,f=data.fill;
    for(let i=entry.begin;i<entry.end;i+=4) {path.moveTo(l[i],l[i+1]);path.lineTo(l[i+2],l[i+3]);}
    for(let i=entry.fillBegin;i<entry.fillEnd;i+=6) {
      fill.moveTo(f[i],f[i+1]);fill.lineTo(f[i+2],f[i+3]);fill.lineTo(f[i+4],f[i+5]);fill.closePath();
    }
    const color=(entry.fillColor||entry.part.displayColor)?.getHexString?.();
    const edge=entry.edgeColor?.getHexString?.();
    const title=entry.part.name||'零件 '+(index+1);
    const option=new Option((entry.selected?'已选 · ':'')+(index+1)+' · '+title,String(index));
    option.title=[...(entry.part.path||[]),title].join(' / ');
    groups[entry.area==null?0:1].append(option);
    byPart.set(entry.part,{path,fill,part:entry.part,color:color?'#'+color:'#9cbdc8',
      title,area:entry.area,perimeter:entry.perimeter,edge:edge?'#'+edge:'#284c5d',selected:entry.selected});
  }
  for(const group of groups) if(group.children.length)scope.append(group);
  scope.hidden=data.paths.length<2;
  let paths=[...byPart.values()],active=new Set(byPart.keys());
  dlg.querySelector('strong').textContent=name+' · 二维截面';
  let w=0,h=0,dpr=1,scale=1,baseScale=1,tx=0,ty=0,drag=null,cursor=null,start=null,axis='free',frame=0;
  const dimensions=sheetMarks(whole,records,sectionId);
  const tips={
    free:'依次点击两处交线，量两点之间的直线距离。',u:'先点起点，再点水平方向上的另一条交线。',
    v:'先点起点，再点垂直方向上的另一条交线。',wall:'点一条边，在截面内垂直于这条边量至材料对侧。斜切会放大读数。',
    diameter:'点完整圆边或空心处的圆心，读拟合直径。',centers:'依次点两个圆心或完整圆边，量圆心间距。',
    radius:'点击较长的圆弧或完整圆边，读拟合半径。'
  };
  let analysis='',revision=0,selected=null,preview=null;
  const visible=m=>active.has(m.a.part)&&active.has(m.b.part);
  const problem=text=>{$('tip').classList.add('iq-problem');$('tip').textContent=text;};
  function sync() {
    const last=dimensions.findLast(visible);
    $('tip').classList.remove('iq-problem');
    $('tip').textContent=analysis&&data.paths.length>1?'直接点交线或在左上角选一件，放大后分析。':
      start?(axis==='centers'?'请点另一个圆边，按 Esc 取消。':'请取终点，按 Esc 取消。'):tips[axis];
    $('undo').disabled=!start&&!last;
    $('actions').hidden=!last;
    const choices=dimensions.filter(visible).reverse();
    $('record').replaceChildren(...choices.map(m=>new Option('M'+m.id+' · '+m.text,String(m.id))));
    $('result').textContent=last?'M'+last.id+' · '+last.text:'点击交线测量';
    $('area').textContent=fmt(data.width)+' × '+fmt(data.height)+' mm'+(data.area==null?' · 交线待复核':' · '+fmt(data.area)+' mm²');
  }
  const screen=p=>({x:tx+p.x*scale,y:ty+p.y*scale});
  const dot=(p,c)=>{
    ctx.fillStyle=c;ctx.strokeStyle='white';ctx.lineWidth=1.5;
    ctx.beginPath();ctx.arc(p.x,p.y,4,0,Math.PI*2);ctx.fill();ctx.stroke();
  };
  const stroke=(a,b,c)=>{
    ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.strokeStyle=c;ctx.lineWidth=1.7;ctx.stroke();
  };
  const used=[],labels=[];
  function dimension(a,b,label,c) {
    a=screen(a);b=screen(b);
    stroke(a,b,c);dot(a,c);dot(b,c);
    const x=(a.x+b.x)/2,y=(a.y+b.y)/2;
    if(x<0||x>w||y<0||y>h)return;
    ctx.font='600 12px sans-serif';
    const width=ctx.measureText(label).width+16;
    const box=placeLabel(used,x,y,width,22,2,2,w-2,h-2);
    stroke({x,y},box,c);
    labels.push({...box,c,label});
  }
  function circle(center,radius,c) {
    const p=screen(center);
    ctx.save();ctx.setLineDash([4,3]);ctx.strokeStyle=c;ctx.lineWidth=1.6;
    ctx.beginPath();ctx.arc(p.x,p.y,radius*scale,0,2*Math.PI);ctx.stroke();ctx.restore();
    dot(p,c);
  }
  function paint() {
    frame=0;
    used.length=0;labels.length=0;
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,w,h);
    ctx.save();ctx.translate(tx,ty);ctx.scale(scale,scale);
    ctx.lineJoin='round';ctx.lineWidth=1.2/scale;
    for(const entry of paths) {
      ctx.fillStyle=entry.color;ctx.globalAlpha=entry.selected ? .75 : .49;ctx.fill(entry.fill);
      ctx.globalAlpha=1;ctx.strokeStyle=entry.area==null?'#a04b20':entry.edge;ctx.stroke(entry.path);
    }
    if(cursor) {
      const hover=byPart.get(cursor.part);
      if (hover) {ctx.lineWidth=1.85/scale;ctx.strokeStyle='#c45e16';ctx.stroke(hover.path);}
    }
    ctx.restore();
    ctx.strokeStyle='#758895';ctx.lineWidth=1;ctx.fillStyle='#5e7381';ctx.textBaseline='middle';ctx.textAlign='left';ctx.font='11px sans-serif';
    const minLength=55/scale,order=10**Math.floor(Math.log10(minLength));
    const ruler=([1,2,5,10].find(n=>n*order>=minLength)||10)*order;
    ctx.beginPath();ctx.moveTo(18,h-26);ctx.lineTo(18,h-19);ctx.lineTo(18+ruler*scale,h-19);ctx.lineTo(18+ruler*scale,h-26);ctx.stroke();
    ctx.fillText(fmt(ruler,6)+' mm',18,h-35);
    ctx.fillText('U →   V ↑',w-84,h-24);
    for(const m of dimensions) if(visible(m)) {
      for(const p of m.circles)circle(p,p.radius,'#087c72');
      dimension(m.a,m.b,m.text,'#087c72');
    }
    if(selected&&!$('keep').disabled)dimension(selected.a,selected.b,'薄处候选 '+fmt(selected.distance)+' mm','#ad4711');
    if(start?.circle)circle(start.center,start.circle.radius,'#087c72');
    else if(start)dot(screen(start),'#087c72');
    if(preview?.circle) {
      circle(preview.center,preview.circle.radius,'#c45e16');
      if(axis==='centers'&&start)dimension(start.center,preview.center,fmt(distance(start.center,preview.center))+' mm','#ad4711');
    } else if(preview?.a)dimension(preview.a,preview.b,(axis==='radius'?'R ':'')+fmt(preview.radius??preview.distance)+' mm','#ad4711');
    else if(start&&cursor&&!start.circle)dimension(start,cursor,fmt(distance(start,cursor))+' mm','#ad4711');
    if(cursor)dot(screen(cursor),'#c45e16');
    ctx.textAlign='center';ctx.textBaseline='middle';
    for(const {x,y,w,c,label} of labels) {
      ctx.fillStyle=c;ctx.fillRect(x-w/2,y-11,w,22);
      ctx.fillStyle='#fff';ctx.fillText(label,x,y);
    }
    const part=cursor?byPart.get(cursor.part):paths.length===1?paths[0]:null;
    $('part').textContent=preview?.gap!=null?'两拟合圆间净距约 '+fmt(preview.gap)+' mm · 请按原图核对':
      part?(part.title+' · '+(part.area==null?'待复核':fmt(part.area)+' mm²')+' · 交线 '+fmt(part.perimeter)+' mm'):
      data.area==null?'棕色为待复核交线，可筛选单件放大查看':'';
  }
  function request() {if(!frame)frame=requestAnimationFrame(paint);}
  function fit() {
    w=paper.clientWidth;h=paper.clientHeight;
    if(!w||!h) return;
    dpr=Math.min(2,window.devicePixelRatio||1);canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
    baseScale=Math.min((w*.85)/Math.max(data.width,.000001),(h*.8)/Math.max(data.height,.000001));
    scale=baseScale;tx=(w-data.width*scale)/2-data.left*scale;ty=(h-data.height*scale)/2-data.top*scale;
    request();
  }
  function local(event) {
    const rect=canvas.getBoundingClientRect();
    return {x:event.clientX-rect.left,y:event.clientY-rect.top};
  }
  const nearest=p=>nearestSheetPoint(data,(p.x-tx)/scale,(p.y-ty)/scale,12/scale,start,axis);
  function hover(point) {
    cursor=point;preview=null;
    if(!point||analysis&&data.paths.length>1)return;
    if(axis==='centers'||axis==='diameter'||point.isCenter)preview=ringAt(data,point);
    else if(axis==='wall')preview=wallAt(data,point);
    else if(axis==='radius')preview=radiusAt(data,point);
  }
  function add(kind,parts,points,extra={}) {
    const items=points.map((point,i)=>({point,mesh:parts[i>=points.length/2?parts.length-1:0].mesh}));
    const sheet={id:sectionId,kind,normal:section.frame.n.toArray()};
    if(extra.rings)sheet.rings=extra.rings;
    const id=onMeasure(items,name,{sheet,slope:extra.slope,ringCount:extra.ringCount});
    dimensions.push(mark(whole,id,kind,parts,points));
    start=null;hover(null);sync();request();
    return id;
  }
  function addLine(kind,{a,b,slope,rings}) {
    return add(kind,[a.part,b.part],[data.toWorld(a),data.toWorld(b)],{slope,rings});
  }
  function pick() {
    if(!cursor) {problem('请靠近交线，或放大后取点。');return;}
    if(analysis&&data.paths.length>1) {
      scope.value=String(whole.paths.indexOf(cursor.entry));scope.onchange();return;
    }
    if(axis==='wall'||axis==='radius') {
      if(preview)return addLine(axis,preview);
      problem(contourIndex(data,cursor.entry).error||(axis==='wall'?
        '未找到可靠的近似平行对侧。请避开转角和倒角，或改用两点距离。':
        '未识别到稳定圆弧。请选完整圆或跨度较大的弧段，必要时提高导入精度。'));
      return;
    }
    if(axis==='diameter'||axis==='centers') {
      if(!preview){problem('这里没有识别到完整圆，请检查斜切或孔口缺边。');return;}
      const {circle,part}=preview;
      if(axis==='diameter')return add(axis,[part],circle.samples,{ringCount:circle.count});
      if(!start) {start=preview;hover(null);sync();request();return;}
      if(start.circle===circle){problem('已取这个圆，请点击另一圆边。');return;}
      return add(axis,[start.part,part],[...start.circle.samples,...circle.samples]);
    }
    if(!start){start=cursor;hover(null);sync();request();return;}
    if(distance(start,cursor)*scale<1){problem('两个点太近，请放大后重新选取。');return;}
    addLine(axis,{a:start,b:cursor});
  }
  function updateKeep() {
    $('keep').hidden=!selected;
    $('keep').disabled=!!selected&&dimensions.some(m=>m.id===selected.savedId);
    $('keep').textContent=$('keep').disabled?'已记入':'记入测量';
    $('roundGap').hidden=selected?.gap==null;
    if(selected?.gap!=null)$('roundGap').textContent='网格读数 '+fmt(selected.distance)+' mm · 两拟合圆间净距约 '+fmt(selected.gap)+' mm，请按原图核对。';
  }
  $('keep').onclick=()=>{
    if(!selected||$('keep').disabled)return;
    selected.savedId=addLine('thin',selected);
    updateKeep();
  };
  function selectSpot(spot,button,zoom) {
    selected=spot;
    for(const b of $('spots').children)b.setAttribute('aria-pressed',String(b===button));
    if(zoom) {
      const center={x:(spot.a.x+spot.b.x)/2,y:(spot.a.y+spot.b.y)/2};
      scale=clamp(Math.min(w,h)*.22/spot.distance,baseScale,baseScale*5000);
      tx=w/2-center.x*scale;ty=h/2-center.y*scale;
    }
    updateKeep();request();
  }
  async function analyze(key) {
    const token=++revision;
    analysis=key;start=null;hover(null);selected=null;
    for(const b of dlg.querySelectorAll('[data-analysis]'))b.setAttribute('aria-pressed',String(b.dataset.analysis===key));
    $('thin').hidden=key!=='thin';$('spots').replaceChildren();
    profile.clear();updateKeep();sync();request();
    if(key==='profile') {profile.show(data);return;}
    if(key!=='thin')return;
    $('thinTitle').textContent='正在采样截面壁厚…';
    const result=await scanThin(data,{cancelled:()=>token!==revision});
    if(!result||token!==revision)return;
    if(result.error){$('thinTitle').textContent=result.error;return;}
    const {tested,candidates}=result;
    $('thinTitle').textContent='采样 '+tested+' 处 · '+(candidates.length?'薄处候选':'未找到可靠的近似平行壁，请手动复核');
    for(const [i,spot] of candidates.entries()) {
      const b=document.createElement('button');
      b.textContent=(i+1)+' · '+fmt(spot.distance)+' mm';b.title='放大至候选位置';
      b.onclick=()=>selectSpot(spot,b,true);b.setAttribute('aria-pressed','false');
      $('spots').append(b);
    }
    if(candidates.length)selectSpot(candidates[0],$('spots').firstChild,false);
  }
  for(const b of dlg.querySelectorAll('[data-analysis]'))b.onclick=()=>{
    const key=b.dataset.analysis;
    analyze(analysis===key?'':key);
  };
  canvas.addEventListener('wheel',e=>{
    e.preventDefault();
    const p=local(e),next=clamp(scale*Math.exp(-e.deltaY*.002),baseScale/8,baseScale*5000);
    tx=p.x-(p.x-tx)*next/scale;ty=p.y-(p.y-ty)*next/scale;scale=next;
    hover(nearest(p));request();
  },{passive:false});
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0) return;
    canvas.setPointerCapture(e.pointerId);drag={...local(e),tx,ty,id:e.pointerId,moved:false};
  });
  canvas.addEventListener('pointermove',e=>{
    const p=local(e);
    if (drag&&e.pointerId===drag.id) {
      const dx=p.x-drag.x,dy=p.y-drag.y;
      if (drag.moved||Math.hypot(dx,dy)>4) {
        drag.moved=true;tx=drag.tx+dx;ty=drag.ty+dy;hover(null);request();return;
      }
    }
    hover(nearest(p));request();
  });
  canvas.addEventListener('pointerup',e=>{
    if (!drag||e.pointerId!==drag.id) return;
    const origin=drag;drag=null;const p=local(e);
    if (origin.moved||Math.hypot(p.x-origin.x,p.y-origin.y)>4) return;
    hover(nearest(p));pick();request();
  });
  canvas.addEventListener('pointercancel',()=>{drag=null;hover(null);request();});
  canvas.addEventListener('pointerleave',()=>{if(!drag){hover(null);request();}});
  for(const b of dlg.querySelectorAll('[data-dir]')) b.onclick=()=>{
    axis=b.dataset.dir;start=null;hover(null);
    for(const n of dlg.querySelectorAll('[data-dir]'))n.setAttribute('aria-pressed',String(n===b));
    analyze('');
  };
  $('fit').onclick=fit;
  scope.onchange=()=>{
    data=sheetSubset(whole,scope.value);
    paths=data.paths.map(p=>byPart.get(p.part));
    active=new Set(paths.map(p=>p.part));
    drag=null;analyze(analysis);fit();
  };
  $('save').onclick=()=>{
    const suffix=scope.value==='all'?'':'-'+scope.selectedOptions[0].text.slice(0,42);
    saveSheet(data,name+suffix,dimensions.filter(visible));
  };
  $('undo').onclick=()=>{
    const i=dimensions.findLastIndex(visible);
    if(start)start=null;
    else if(i>=0)onUndo(dimensions.splice(i,1)[0].id);
    hover(null);updateKeep();sync();request();
  };
  function removeMarks(ids,commit=false){
    const selectedIds=new Set(ids);
    for(let i=dimensions.length-1;i>=0;i--)if(selectedIds.has(dimensions[i].id))dimensions.splice(i,1);
    if(commit)onUndo(ids.length===1?ids[0]:ids);
    start=null;hover(null);updateKeep();sync();request();
  }
  $('delete').onclick=()=>{if($('record').value)removeMarks([Number($('record').value)],true);};
  $('clear').onclick=()=>removeMarks(dimensions.filter(visible).map(m=>m.id),true);
  dlg.clearMeasurements=()=>removeMarks(dimensions.map(m=>m.id));
  $('close').onclick=()=>dlg.close();
  dlg.addEventListener('keydown',e=>{
    e.stopPropagation();
    if(e.key==='Escape'&&start) {e.preventDefault();start=null;hover(null);sync();request();}
  });
  const observer=new ResizeObserver(fit);
  dlg.addEventListener('close',()=>{revision++;profile.clear();cancelAnimationFrame(frame);observer.disconnect();dlg.remove();},{once:true});
  document.body.append(dlg);dlg.showModal();sync();fit();observer.observe(paper);
  return dlg;
}

