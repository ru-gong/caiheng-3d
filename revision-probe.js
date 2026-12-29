import {Vector3,Triangle} from './vendor/three/build/three.module.js';

// Query in the shared new-drawing coordinate frame. Nearest triangle is a
// geometrical relation, not proof that two manufacturing features correspond.
export function nearestVersionPoint(parts,side,probe){
 if(!probe?.isVector3||!probe.toArray().every(Number.isFinite))return null;
 const order=parts.filter(p=>p.side!==side).map(p=>({p,d:p.box.distanceToPoint(probe)})).sort((a,b)=>a.d-b.d);
 const tri=new Triangle(),tmp=new Vector3(),closest=new Vector3(),ab=new Vector3(),ac=ab.clone();
 let best=Infinity,target=null,faceIndex=null;
 for(const {p,d} of order){
  if(d*d>=best)break;
  const {src,m,g}=p,idx=g.index,count=idx?idx.count:src.count;
  for(let i=0;i+2<count;i+=3){
   const a=idx?idx.getX(i):i,b=idx?idx.getX(i+1):i+1,c=idx?idx.getX(i+2):i+2;
   tri.a.fromBufferAttribute(src,a).applyMatrix4(m);
   tri.b.fromBufferAttribute(src,b).applyMatrix4(m);
   tri.c.fromBufferAttribute(src,c).applyMatrix4(m);
   if(!ab.subVectors(tri.a,tri.b).cross(ac.subVectors(tri.c,tri.b)).lengthSq())continue;
   tri.closestPointToPoint(probe,tmp);
   const sq=probe.distanceToSquared(tmp);
   if(sq<best){
    best=sq;closest.copy(tmp);target=p;faceIndex=i/3;
    if(!best)break;
   }
  }
 }
 if(!target)return null;
 const old=side==='old'?probe.clone():closest;
 const now=side==='now'?probe.clone():closest;
 return {old,now,delta:now.clone().sub(old),distance:Math.sqrt(best),target,faceIndex};
}
export function linkedProbe(host){
 const elem=document.createElementNS('http://www.w3.org/2000/svg','svg');
 elem.setAttribute('class','rv-spot-probe');
 elem.setAttribute('aria-hidden','true');host.append(elem);
 const tonality={old:'#c55311',now:'#0679a7'};
 const near=(x,y,width,height)=>x>=0&&x<=width&&y>=0&&y<=height;
 let cursor=null;
 function draw(hit,camera,layout,w,h,wipe){
  const split=layout==='split',width=w/(split?2:1),bar=width*wipe;
  let markup='';
  const xy=p=>{const q=p.clone().project(camera);return [(q.x+1)*width/2,(1-q.y)*h/2]};
  if(cursor&&split){
   const x=cursor.x%width,y=cursor.y,dx=x+(cursor.x>=width?0:width);
   if(near(dx,y,w,h))markup=`<path d="M${dx-13},${y}h26M${dx},${y-13}v26" stroke="#23677b" stroke-width="1.4"/><circle cx="${dx}" cy="${y}" r="7" stroke="#fff" fill="none" stroke-width="2"/>`;
  }
  if(hit?.pair){
   const {old,now}=hit.pair,[x,y]=xy(old),[u,v]=xy(now);
   const draw=(x,y,key)=>{
    if(layout==='wipe'&&(key==='old'?x>bar:x<bar)||!near(x,y,width,h))return '';
    const active=key===hit.side,r=active?5:4;
    return `<circle cx="${x+(split&&key==='now'?width:0)}" cy="${y}" r="${r+1}" fill="${tonality[key]}" stroke="white" stroke-width="2"/>`;
   };
   if(layout==='overlay'){
    markup+=`<path d="M${x} ${y} L${u} ${v}" fill="none" stroke="#fff" stroke-width="4"/><path d="M${x} ${y} L${u} ${v}" fill="none" stroke="#193e52" stroke-dasharray="5 2" stroke-width="2"/>`;
   }
   if(layout!=='now')markup+=draw(x,y,'old');
   if(layout!=='old')markup+=draw(u,v,'now');
  }
  if(!markup){if(elem.firstChild)elem.replaceChildren();return}
  elem.innerHTML=markup;
 }
 return {draw,setCursor:p=>{cursor=p},dispose:()=>elem.remove()};
}
