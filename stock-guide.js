// Self-contained ideal rectangular plate, no file or network access.
(()=>{
  const el=id=>document.getElementById(id);
  const angle=el('angle'),box=el('envelope');
  const fmt=(n,d=3)=>String(+n.toFixed(d));
  function draw(){
    const a=angle.valueAsNumber,r=a*Math.PI/180;
    const x=60*Math.cos(r)+20*Math.sin(r),y=20*Math.cos(r)+60*Math.sin(r);
    const volume=x*y*10/1000,weight=volume*2.7;
    const diff=Math.max(0,weight-32.4);
    el('degrees').textContent=a+'°';
    el('plate').setAttribute('transform','rotate('+(-a)+')');
    box.setAttribute('x',-x*2);box.setAttribute('y',-y*2);
    box.setAttribute('width',x*4);box.setAttribute('height',y*4);
    el('xy').textContent=fmt(x)+' × '+fmt(y)+' mm';
    el('gross').textContent=fmt(volume)+' cm³ · '+fmt(weight)+' g';
    el('difference').textContent=fmt(diff)+' g · '+fmt(diff/weight*100,2)+'%';
    el('cost').textContent=fmt(diff*22/1000,4)+' 元/件';
  }
  angle.addEventListener('input',draw);draw();
})();
