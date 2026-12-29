import {Matrix4, Raycaster, Vector3} from './vendor/three/build/three.module.js';

const V = () => new Vector3();
const near = '#066e65', fire = '#d56118', white = '#ffffff';
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const px = n => Number(n.toFixed(1));
const clamp = (value, min, max) => Math.max(min,Math.min(value,max));
const textWidth=(s,size)=>Math.ceil([...s].reduce((n,c)=>n+(c.charCodeAt(0)>255?size:size*.6),0));

// The view controls sit above the model. Share these boxes with circular
// feature tags so neither the buttons nor committed dimensions are covered.
function controls(overlay){
  const root=overlay.closest?.('#workspace');
  if(!root)return [];
  const boxes=[],base=overlay.getBoundingClientRect();
  for(const item of root.querySelectorAll('#viewStatus > :not([hidden]),#orient,#viewBar,#cutMotion:not([hidden]),#exploder:not([hidden]),#ifTools:not([hidden])')){
    const r=item.getBoundingClientRect();
    if(r.width&&r.height)boxes.push({x:r.left-base.left+r.width*.5,y:r.top-base.top+r.height*.5,w:r.width,h:r.height});
  }
  return boxes;
}

export function projectionEndpoints(record){
  if(record.mode==='smart')return record.span||null;
  if(record.mode==='centers')return record.circles.map(r=>r.center);
  return ['distance','pointPlane','parallel','thickness'].includes(record.mode)?record.points.slice(0,2):null;
}

export function createMarkup(overlay,camera,canvas,onDelete) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  // XMLSerializer emits the namespace from createElementNS. Adding another
  // unqualified xmlns here makes an invalid image in some SVG decoders.
  svg.setAttribute('class','iq-overlay');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('pointer-events','none');
  svg.setAttribute('font-family','-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif');
  // Only committed records belong to the SVG exported to review. Drafts,
  // pointer hints and the editable controls live in separate sibling layers.
  const transient=svg.cloneNode(false),buttons=document.createElement('div');
  transient.setAttribute('class','iq-overlay iq-preview');
  buttons.className='iq-delete-layer';
  const actions=new Map();
  overlay.append(svg,transient,buttons);
  function updateButtons(positions) {
    for(const [id,b] of actions)if(!positions.has(id)){b.remove();actions.delete(id);}
    for(const [id,{x,y}] of positions){
      let b=actions.get(id);
      if(!b){
        b=document.createElement('button');b.type='button';b.textContent='×';b.dataset.deleteMeasure=id;
        b.title='删除测量 M'+id;b.setAttribute('aria-label',b.title);
        b.onclick=e=>{e.stopPropagation();onDelete(id);};
        actions.set(id,b);buttons.append(b);
      }
      b.style.left=px(x)+'px';b.style.top=px(y)+'px';
    }
  }
  const view = new Matrix4(), lastView = new Matrix4();
  const tmp = V();
  let width=0,height=0,renderedWidth=0,renderedHeight=0,invalid=true,committed='';
  let dirty=true,anchors=[];
  const invalidate=(recordsChanged=true)=>{invalid=true;dirty=dirty||recordsChanged;};
  const ray = new Raycaster();
  function project(point,offset) {
    tmp.copy(point);
    if (offset) tmp.add(offset);
    tmp.applyMatrix4(view);
    if (tmp.z < -1 || tmp.z > 1 || !Number.isFinite(tmp.z)) return null;
    return {x:(tmp.x+1)*width/2,y:(1-tmp.y)*height/2};
  }
  function update(records, draft, cursor, shown, editable=false, focusId=0) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) {
      svg.replaceChildren();transient.replaceChildren();updateButtons(new Map());invalid=dirty=true;committed='';anchors=[];return;
    }
    view.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    if (!invalid && view.equals(lastView) && renderedWidth===w && renderedHeight===h) return;
    const rebuild=dirty||!view.equals(lastView)||renderedWidth!==w||renderedHeight!==h;
    dirty=false;
    width=w; height=h;
    invalid = false;
    lastView.copy(view);
    if (renderedWidth!==w || renderedHeight!==h) {
      renderedWidth=w; renderedHeight=h;
      svg.setAttribute('viewBox',`0 0 ${w} ${h}`);
      svg.setAttribute('width',String(w));svg.setAttribute('height',String(h));
      transient.setAttribute('viewBox',`0 0 ${w} ${h}`);
    }
    const labels=[],occupied=rebuild?controls(overlay):[...anchors],positions=new Map();
    const visible=p=>p&&p.x>=0&&p.x<=width&&p.y>=0&&p.y<=height;
    let html='',currentId=null;
    const line=(a,b,color=near,dashed=false)=>{
      if (!a || !b) return;
      const path=`M${px(a.x)},${px(a.y)}L${px(b.x)},${px(b.y)}`;
      const dash=dashed?' stroke-dasharray="4 4"':'';
      html+=`<path d="${path}" fill="none" stroke="#ffffff" stroke-width="3.6" stroke-opacity=".75"${dash}/><path d="${path}" fill="none" stroke="${color}" stroke-width="1.55"${dash}/>`;
    };
    function dot(p,color=near,r=3.8) {
      if (!p) return;
      html+=`<circle cx="${px(p.x)}" cy="${px(p.y)}" r="${r}" fill="${color}" stroke="white" stroke-width="1.65"/>`;
    }
    function label(p,text,color=near,small=false) {
      if (!p || p.x < -12 || p.x>width+12 || p.y < -12 || p.y>height+12) return;
      const size=small?11:12;
      const canRemove=editable&&onDelete&&currentId!=null&&!positions.has(currentId);
      const room=canRemove?20:0;
      const maxWidth=Math.max(24,width-4-room);
      let rows=[text];
      if(textWidth(text,size)+16>maxWidth){
        const mid=text.length>>1;
        const breaks=[...text.matchAll(/\s+/g)].map(m=>m.index).filter(j=>j>0&&j<text.length-1);
        const split=breaks.sort((a,b)=>Math.abs(a-mid)-Math.abs(b-mid))[0]||mid;
        rows=[text.slice(0,split),text.slice(split)];
      }
      const bw=Math.min(maxWidth,Math.max(...rows.map(s=>textWidth(s,size)))+16);
      const bh=(small?20:23)+(rows.length-1)*(size+3);
      const x=clamp(p.x,bw/2+2,width-bw/2-2-room);
      let y=clamp(p.y,bh/2+2,height-bh/2-2);
      for (let k=0;k<10;k++) {
        const tryY=clamp(p.y+((k%2===0)?1:-1)*Math.ceil(k/2)*(bh+3),bh/2+2,height-bh/2-2);
        if (!occupied.some(o=>Math.abs(o.x-x-room/2)<(o.w+bw+room)/2+2 && Math.abs(o.y-tryY)<(o.h+bh)/2+2)) {
          y=tryY;break;
        }
      }
      if (Math.abs(y-p.y)>10 || Math.abs(x-p.x)>bw/2) line(p,{x,y},color,true);
      occupied.push({x:x+room/2,y,w:bw+room,h:bh});
      if(canRemove)positions.set(currentId,{x:Math.min(width-10,x+bw/2+10),y});
      if(currentId===focusId&&editable)labels.push(`<g transform="translate(${px(x)} ${px(y)})"><rect x="${-bw/2-3}" y="${-bh/2-3}" width="${bw+6}" height="${bh+6}" rx="8" fill="#fff" stroke="#128b80" stroke-width="1.4"/></g>`);
      const content=rows.map((s,i)=>{
        const squeeze=textWidth(s,size)>bw-16?' textLength="'+(bw-16)+'" lengthAdjust="spacingAndGlyphs"':'';
        return `<text x="0" y="${size*.34+(i-(rows.length-1)/2)*(size+3)}" text-anchor="middle" fill="white" font-size="${size}" font-weight="600"${squeeze}>${esc(s)}</text>`;
      }).join('');
      labels.push(`<g transform="translate(${px(x)} ${px(y)})"><rect x="${-bw/2}" y="${-bh/2}" width="${bw}" height="${bh}" rx="5" fill="${color}" stroke="${white}" stroke-width="1.15"/>${content}</g>`);
    }
    function dimension(a,b,text,color=near,away=20) {
      if (!a||!b) return;
      const dx=b.x-a.x, dy=b.y-a.y, len=Math.hypot(dx,dy);
      if(len<4){
        if(!visible(a)&&!visible(b))return;
        const to={x:clamp(a.x+(a.x>width*.58?-94:94),1,width-1),y:clamp(a.y+44,1,height-1)};
        dot(a,color);line(a,to,color,true);label(to,text,color);return;
      }
      const nx=len>1?-dy/len:0, ny=len>1?dx/len:-1;
      const shifted = (p,d)=>({x:p.x+d*nx,y:p.y+d*ny});
      const center={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
      const valid=p=>p.x>6&&p.x<width-6&&p.y>6&&p.y<height-6;
      if(!valid(shifted(center,away))&&valid(shifted(center,-away)))away*=-1;
      const l=shifted(a,away),r=shifted(b,away);
      line(a,shifted(a,away+Math.sign(away)*4),color,true);
      line(b,shifted(b,away+Math.sign(away)*4),color,true);
      line(l,r,color);
      if (len>20) for (const [p,sign] of [[l,1],[r,-1]]) {
        const tip={x:p.x+sign*dx/len*7,y:p.y+sign*dy/len*7};
        line(p,shifted(tip,3),color);line(p,shifted(tip,-3),color);
      }
      dot(a,color);dot(b,color);
      const p=shifted(center,away),half=textWidth(text,12)/2+8;
      const space=(Math.abs(dx)*half+Math.abs(dy)*12)/len;
      if(len<space*2+32){
        // On a short dimension, keep the arrows and both endpoints visible.
        const dist=len/2+space+14,prefer=(width/2-p.x)*dx+(height/2-p.y)*dy>0?1:-1;
        for(const sign of [prefer,-prefer]){
          const q={x:p.x+sign*dx*dist/len,y:p.y+sign*dy*dist/len};
          if(q.x<half+4||q.x>width-half-22||q.y<15||q.y>height-15)continue;
          line(sign>0?r:l,q,color);label(q,text,color);return;
        }
      }
      label(p,text,color);
    }
    function drawRing({center,radius,radial,tangent,sweep=2*Math.PI},offset,color=near) {
      let path='';
      const v=V();
      for(let i=0;i<=64;i++) {
        const a=i*sweep/64;
        v.copy(center).addScaledVector(radial,radius*Math.cos(a)).addScaledVector(tangent,radius*Math.sin(a));
        const screen=project(v,offset);
        if (!screen) return;
        path+=(i?'L':'M')+px(screen.x)+','+px(screen.y);
      }
      html+=`<path d="${path}" fill="none" stroke="#fff" stroke-width="3"/><path d="${path}" fill="none" stroke="${color}" stroke-width="1.6"/>`;
    }
    function cross(center,color) {
      if(!center)return;
      line({x:center.x-7,y:center.y},{x:center.x+7,y:center.y},color);
      line({x:center.x,y:center.y-7},{x:center.x,y:center.y+7},color);
    }
    function measureGeometry(record,text,color=near,preview=false){
      const {entities,shift,span,rays,anchor}=record;
      for(const [index,e] of entities.entries()){
        const c=project(e.point,shift);
        if(e.ring){
          drawRing(e.ring,shift,color);cross(c,color);
          if(!span&&!rays){
            const radial=project(e.points[e.ring.sweep?1:0],shift);
            if(visible(c)&&radial){
              if(!e.ring.sweep){
                const other=project(e.point.clone().multiplyScalar(2).sub(e.points[0]),shift);
                line(other,radial,color,true);
              }else line(c,radial,color,true);
              dot(radial,color,3);
              const side=c.x>width*.65?-1:1;
              const room=Math.min(80,Math.max(42,Math.abs(radial.x-c.x)+30));
              const pos={x:clamp(c.x+side*room,2,width-2),y:clamp(c.y-30,2,height-2)};
              line(c,pos,color);label(pos,text,color);
            }
          }
        }else if(e.type==='line'){
          const [a,b]=e.points.map(p=>project(p,shift));
          line(a,b,color);
          if(entities.length>1){dot(a,color,2.7);dot(b,color,2.7);}
        }else if(e.type==='plane'||e.type==='cap'){
          dot(c,color);
          if(anchor&&visible(c)){
            const pos={x:clamp(c.x+(c.x>width*.67?-58:58),1,width-1),y:clamp(c.y-34,1,height-1)};
            line(c,pos,color);label(pos,text,color);
          }else if(span&&c){
            const foot=project(span[index],shift);
            if(foot&&Math.hypot(c.x-foot.x,c.y-foot.y)>5)line(c,foot,color,true);
          }
        }else if(anchor&&c){
          dot(c,color);label({x:c.x,y:c.y-18},text,color);
        }
      }
      if(span){
        const [a,b]=span.map(p=>project(p,shift));
        dimension(a,b,text,color,preview?-24:23);
      }
      if(rays){
        const [a,o,b]=rays.map(p=>project(p,shift));
        line(o,a,color);line(o,b,color,record.extension);dot(o,color,3);
        if(o&&a&&b){
          const start=Math.atan2(a.y-o.y,a.x-o.x),end=Math.atan2(b.y-o.y,b.x-o.x);
          const turn=Math.atan2(Math.sin(end-start),Math.cos(end-start));
          const reach=Math.min(36,.65*Math.hypot(a.x-o.x,a.y-o.y),.65*Math.hypot(b.x-o.x,b.y-o.y));
          const at=(angle,d)=>({x:o.x+Math.cos(angle)*d,y:o.y+Math.sin(angle)*d});
          if(reach>6&&Math.abs(turn)>.04){
            const l=at(start,reach),r=at(end,reach);
            html+=`<path d="M${px(l.x)},${px(l.y)} A${px(reach)},${px(reach)} 0 0 ${turn>0?1:0} ${px(r.x)},${px(r.y)}" stroke="${color}" stroke-width="2" fill="none"/>`;
          }
          label(at(start+turn/2,reach+26),text,color);
        }
      }
    }
    function projection(record){
      const points=projectionEndpoints(record);
      if(!record.projectXYZ||!points)return;
      const [start,end]=points.map(q=>project(q,record.shift));
      if(start&&end){
        const dx=end.x-start.x,dy=end.y-start.y,len=Math.hypot(dx,dy);
        if(len<20)label({x:start.x+18,y:start.y+14},'A/B',near,true);
        else{
          for(const [i,p] of [start,end].entries()){
            if(!visible(p))continue;
            const ring=record.circles?.[i]||record.entities?.[i]?.ring;
            const rim=ring&&project(ring.center.clone().addScaledVector(ring.radial,ring.radius),record.shift);
            const d=(i?1:-1)*(rim?Math.min(86,Math.hypot(rim.x-p.x,rim.y-p.y)+22):17);
            const q={x:clamp(p.x+d*dx/len,12,width-12),y:clamp(p.y+d*dy/len,12,height-12)};
            if(rim)line(p,q,near,true);
            label(q,i?'B':'A',near,true);
          }
        }
      }
      const p=points[0].clone();
      for(let i=0;i<3;i++){
        const value=points[1].getComponent(i),delta=value-p.getComponent(i);
        if(Math.abs(delta)<1e-7)continue;
        const a=project(p,record.shift),b=project(p.setComponent(i,value),record.shift);
        if(!a||!b)continue;
        const color=['#a83e31','#0b7362','#3159a3'][i];
        const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
        if(len<=1&&!visible(b))continue;
        const x=(a.x+b.x)*.5+(len>1?dy/len*16:a.x<width-138?92:-92),y=(a.y+b.y)*.5-(len>1?dx/len*16:18);
        line(a,b,color,true);
        if(len<=1)line(b,{x,y},color,true);
        dot(a,color,2.8);dot(b,color,2.8);
        const magnitude=Math.abs(delta)<.0005?'<0.0005':String(+Math.abs(delta).toFixed(3));
        label({x,y},'Δ'+'XYZ'[i]+' '+(delta<0?'−':'+')+magnitude+' mm',color,true);
      }
    }
    if (shown&&rebuild) for (const record of records) {
      if (!record.available || !record.show) continue;
      currentId=record.id;
      const pts=record.points.map(p=>project(p,record.shift));
      const text=`M${record.id} · ${record.label}`;
      if(record.mode==='smart'){
        measureGeometry(record,text);
      }else if (record.mode==='angle'||record.mode==='faceAngle') {
        line(pts[0],pts[1]);line(pts[1],pts[2]);
        for (const p of pts) dot(p);
        const mid=pts[1];
        if (mid) label({x:mid.x,y:mid.y-22},text);
      } else if (record.mode==='coordinate') {
        const p=pts[0];dot(p);
        if (p) label({x:p.x,y:p.y-18},text);
      } else if (record.mode==='diameter'||record.mode==='centers') {
        const centers=[];
        for (const circle of record.circles||[record.circle]) {
          drawRing(circle,record.shift);
          centers.push(project(circle.center,record.shift));
        }
        if(record.mode==='centers') {
          dimension(centers[0],centers[1],text);
        }
        else {
          for (const p of pts) dot(p);
          const middle=centers[0];
          if (middle) {
            dot(middle,near,2.8);
            line(middle,pts[0],near,true);
            label({x:middle.x,y:middle.y-17},text);
          }
        }
      } else if(record.mode==='bbox') {
        const corners = pts;
        for (let i=0;i<8;i++) for (let j=0;j<3;j++) if (!(i & (1<<j))) line(corners[i],corners[i+(1<<j)],near,true);
        for(let j=0;j<3;j++) if(record.axes[j]) dimension(corners[0],corners[1<<j],record.axes[j],['#ac4543','#087c72','#345aab'][j],j===1?-20:20);
      } else {
        dimension(pts[0],pts[1],text);
        if (pts[2]) { line(pts[1],pts[2],near,true);dot(pts[2]); }
      }
      projection(record);
    }
    if(rebuild){
      const placed=html+labels.join('');
      if(placed!==committed){svg.innerHTML=placed;committed=placed;}
      anchors=[...occupied];
      updateButtons(positions);
    }
    html='';labels.length=0;currentId=null;
    const partial=draft.map(item=>project(item.entity?.point||item.point));
    if(draft[0]?.saved&&(!shown||!draft[0].saved.show)){
      const r=draft[0].saved;
      measureGeometry(r,r.label,near,true);
    }
    partial.forEach((p,i)=>{
      if(draft[i].saved)return;
      if (draft[i].ring) drawRing(draft[i].ring,null,fire);
      if (i) line(partial[i-1],p,fire,true);
      dot(p,fire,4.6);
      if (p) label({x:p.x+15,y:p.y-15},String.fromCharCode(65+i),fire,true);
    });
    if (cursor) {
      const p=project(cursor.point);
      if(cursor.preview?.span&&partial.length&&!cursor.preview.same){
        const [a,b]=cursor.preview.span.map(q=>project(q));
        if(a&&b){line(a,b,fire,true);dot(a,fire,3);dot(b,fire,3);}
      }
      if (p) {
        if(cursor.outline) {
          drawRing(cursor.outline,null,fire);
          const center=project(cursor.outline.center);
          if(center){
            line({x:center.x-8,y:center.y},{x:center.x+8,y:center.y},fire);
            line({x:center.x,y:center.y-8},{x:center.x,y:center.y+8},fire);
          }
        }
        if(cursor.segment&&!cursor.outline){
          const [a,b]=cursor.segment.map(point=>project(point));
          line(a,b,fire);dot(a,fire,3);dot(b,fire,3);
        }
        if (partial.length&&!cursor.preview) line(partial.at(-1),p,fire,true);
        if(cursor.kind==='middle'){
          html+=`<path d="M${px(p.x)} ${px(p.y-6)}l6 11h-12Z" fill="${fire}" stroke="white" stroke-width="1.7"/>`;
        }else if(cursor.kind==='vertex'){
          html+=`<rect x="${px(p.x-5)}" y="${px(p.y-5)}" width="10" height="10" rx="1.5" fill="${fire}" stroke="white" stroke-width="1.7"/>`;
        }else dot(p,fire,cursor.kind==='center'?3.4:4.5);
        if (cursor.tip) label({x:clamp(p.x+30,1,width-1),y:clamp(p.y+(p.y>height-70?-25:25),2,height-2)},cursor.tip,fire,true);
      }
    }
    const preview=html+labels.join('');
    if(preview||transient.childElementCount)transient.innerHTML=preview;
  }
  function pickPoint(hit,event,section,plane,snap,onlySection=false) {
    const rect=canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    width=rect.width;height=rect.height;
    view.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    const mx=event.clientX-rect.left,my=event.clientY-rect.top;
    const allowSnap=snap && !event.altKey;
    if (allowSnap && plane && section?.lines?.length) {
      // Intersect the pointer ray with the exact plane first. A small 3D window
      // rejects distant segments without projecting the complete section.
      ray.setFromCamera({x:2*mx/width-1,y:1-2*my/height},camera);
      const planeHit=ray.ray.intersectPlane(plane,V());
      if (planeHit) {
        const cos=Math.abs(ray.ray.direction.dot(plane.normal));
        const pixelSize=2*(camera.isOrthographicCamera?1:planeHit.distanceTo(ray.ray.origin)) / (height*camera.projectionMatrix.elements[5]);
        const band=12*pixelSize/Math.max(.00001,cos);
        const a=V(),b=V(),q=V(),line=section.lines;
        let best=null,bestScore=100;
        for(const range of section.ranges) {
          for(let i=range.begin;i<range.end;i+=6) {
            if ((line[i]<planeHit.x-band&&line[i+3]<planeHit.x-band) || (line[i]>planeHit.x+band&&line[i+3]>planeHit.x+band) ||
                (line[i+1]<planeHit.y-band&&line[i+4]<planeHit.y-band) || (line[i+1]>planeHit.y+band&&line[i+4]>planeHit.y+band) ||
                (line[i+2]<planeHit.z-band&&line[i+5]<planeHit.z-band) || (line[i+2]>planeHit.z+band&&line[i+5]>planeHit.z+band)) continue;
            a.fromArray(line,i); b.fromArray(line,i+3);
            const s=project(a),t=project(b);
            if (!s || !t) continue;
            const dx=t.x-s.x,dy=t.y-s.y,len=dx*dx+dy*dy;
            const f=len<1e-10 ? 0 : clamp(((mx-s.x)*dx+(my-s.y)*dy)/len,0,1);
            const score=(s.x+dx*f-mx)**2+(s.y+dy*f-my)**2;
            if (score>=bestScore) continue;
            const wa=-tmp.copy(a).applyMatrix4(camera.matrixWorldInverse).z;
            const wb=-tmp.copy(b).applyMatrix4(camera.matrixWorldInverse).z;
            const blend=camera.isPerspectiveCamera ? f*wa/(wb*(1-f)+f*wa) : f;
            q.lerpVectors(a,b,blend);
            best={point:q.clone(),mesh:range.part.mesh,tip:'截面轮廓',segment:[a.clone(),b.clone()]};
            bestScore=score;
          }
        }
        if (best) return best;
      }
    }
    if (onlySection || !hit?.point || !hit.object) return null;
    return {point:hit.point.clone(),mesh:hit.object,tip:'面上点'};
  }
  return {svg,update,invalidate,pickPoint,boxes:()=>anchors};
}

