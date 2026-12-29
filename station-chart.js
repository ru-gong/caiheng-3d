export const fmt=(v,d=3)=>v==null?'—':String(+v.toFixed(d));
export const pct=v=>v==null?'—':(v>=.005?'+':'')+fmt(v,2)+'%';
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const units={area:'mm²',perimeter:'mm',shift:'mm'};
const names={area:'截面积',perimeter:'交线周长',shift:'形心偏移'};

export function aroundStation(report,index) {
  const {length,samples}=report,offset=samples[index].offset;
  let step=length;
  for(const i of [index-1,index+1])if(samples[i])step=Math.min(step,Math.abs(samples[i].offset-offset));
  const span=clamp(step*10,length*.00002,length*.14);
  const left=clamp(offset-span/2,0,length-span);
  return [left,left+span];
}

export function stationChart(report,analysis,metric,threshold,domain,selected) {
  const {reference, samples}=report;
  const [lo,hi]=domain;
  const left=88,right=738,top=20,bottom=230;
  const ref=metric==='shift'?0:reference[metric];
  const band=threshold/100*(metric==='shift'?reference.span:ref);
  const valid=s=>s.area!=null&&s[metric]!=null;
  const indices=samples.map((s,i)=>i).filter(i=>samples[i].offset>=lo&&samples[i].offset<=hi);
  const values=indices.filter(i=>valid(samples[i])).map(i=>samples[i][metric]);
  const low=Math.min(ref,...values),high=Math.max(ref,...values),padding=Math.max((high-low)*.13,ref*.012,band*.09,.0001);
  const min=Math.max(0,low-padding),max=high+padding;
  const x=t=>left+(t-lo)/(hi-lo)*(right-left),y=a=>bottom-(a-min)/(max-min)*(bottom-top);
  const tx=d=>fmt(d,hi-lo<.1?6:hi-lo<10?4:2);
  const ty=d=>fmt(d,max-min<.1?6:max-min<10?4:2);
  const body=[`<rect width="760" height="278" fill="#fff"/>
    <rect x="${left}" y="${clamp(y(ref+band),top,bottom)}" width="${right-left}" height="${clamp(y(ref-band),top,bottom)-clamp(y(ref+band),top,bottom)}" fill="#eaf7f4"/>`];
  for(let j=0;j<=4;j++){
    const a=min+(max-min)*j/4,t=lo+(hi-lo)*j/4;
    body.push(`<path stroke="#dce6eb" stroke-width="1" d="M${left} ${y(a)}H${right}M${x(t)} ${top}V${bottom}"/>
      <text x="${left-10}" y="${y(a)+4.5}" text-anchor="end">${ty(a)}</text>
      <text x="${x(t)}" y="${bottom+22}" text-anchor="${j===4?'end':j?'middle':'start'}">${tx(t)}</text>`);
  }
  body.push(`<text x="${left}" y="14">${names[metric]}（${units[metric]}）</text>
    <text x="${(left+right)/2}" y="273" text-anchor="middle">距起端（mm）</text>
    <path d="M${left} ${y(ref)}H${right}" stroke="#69afa4" stroke-width="1.3" stroke-dasharray="6 4"/>`);
  let path='',connected=false;
  const points=[];
  for(const i of indices) {
    const s=samples[i],X=x(s.offset),Y=valid(s)?y(s[metric]):bottom;
    points.push({x:X,y:Y,index:i});
    if(!valid(s)){connected=false;continue;}
    path+=(connected?'L':'M')+X+' '+Y;connected=true;
  }
  if(!points.length)body.push('<text x="405" y="130" text-anchor="middle">此范围没有采样点</text>');
  if(path)body.push(`<path d="${path}" stroke="#08776d" stroke-width="1.9" fill="none" stroke-linejoin="round"/>`);
  for(const p of points) {
    const flagged=analysis.findings[p.index].alert;
    if(!valid(samples[p.index])){
      body.push(`<path d="M${p.x-4} ${p.y-4}l8 8m0-8l-8 8" stroke="#a04217" stroke-width="2"/>`);
    }else body.push(`<circle cx="${p.x}" cy="${p.y}" r="${flagged?3.7:2.6}" fill="${flagged?'#cd6317':'#08776d'}" stroke="#fff" stroke-width=".8"/>`);
  }
  const focus=points.find(p=>p.index===selected);
  if(focus)body.push(`<path stroke="#27475c" stroke-width="1.4" stroke-dasharray="3 3" d="M${focus.x} ${top}V${bottom}"/>
    <circle cx="${focus.x}" cy="${focus.y}" r="7.2" stroke="#24465b" stroke-width="2.4" fill="white"/>
    <circle cx="${focus.x}" cy="${focus.y}" r="3.7" fill="${analysis.findings[selected].alert?'#cd6317':'#08776d'}"/>`);
  function nearest(x,y){
    let distance=Infinity,chosen=null;
    for(const p of points) {
      const d=Math.abs(p.x-x)+Math.min(7,Math.abs(p.y-y)*.09);
      if(d<distance){distance=d;chosen=p.index;}
    }
    return chosen;
  }
  return {markup:body.join(''),nearest,points};
}

// Directed edges plus a common centre give the same nonzero winding as
// closed loops. Draw the actual boundary independently of that light fill.
// The numerical readings always come from the higher-precision worker data.
export function drawStationOutline(canvas,lines,sample) {
  const ctx=canvas.getContext('2d');
  if(!ctx)return false;
  const w=canvas.width,h=canvas.height;
  ctx.clearRect(0,0,w,h);
  if(!lines?.length)return false;
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for(let j=0;j<lines.length;j+=2){
    x0=Math.min(x0,lines[j]);y0=Math.min(y0,lines[j+1]);
    x1=Math.max(x1,lines[j]);y1=Math.max(y1,lines[j+1]);
  }
  const scale=Math.min((w-76)/Math.max(1e-8,x1-x0),(h-62)/Math.max(1e-8,y1-y0));
  const X=u=>w/2+(u-(x1+x0)/2)*scale,Y=v=>h/2-(v-(y1+y0)/2)*scale;
  if(lines.length<=16000&&sample.area>0) {
    ctx.beginPath();
    for(let j=0;j<lines.length;j+=4) {
      ctx.moveTo(w/2,h/2);ctx.lineTo(X(lines[j]),Y(lines[j+1]));
      ctx.lineTo(X(lines[j+2]),Y(lines[j+3]));ctx.closePath();
    }
    ctx.fillStyle='#c7e7e0';ctx.fill('nonzero');
  }
  ctx.beginPath();
  for(let j=0;j<lines.length;j+=4) {
    ctx.moveTo(X(lines[j]),Y(lines[j+1]));ctx.lineTo(X(lines[j+2]),Y(lines[j+3]));
  }
  ctx.lineWidth=2.6;ctx.strokeStyle=sample.area==null?'#a34518':'#17576a';ctx.stroke();
  if(sample.cx!=null){
    const x=X(sample.cx),y=Y(sample.cy);
    ctx.beginPath();ctx.moveTo(x-10,y);ctx.lineTo(x+10,y);ctx.moveTo(x,y-10);ctx.lineTo(x,y+10);
    ctx.lineWidth=3.5;ctx.strokeStyle='#c4601c';ctx.stroke();
  }
  ctx.font='21px system-ui,sans-serif';ctx.fillStyle='#536e7c';ctx.fillText('U →   V ↑',15,h-10);
  return true;
}
