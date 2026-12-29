// Compose from geometric annotations only. Snapshot all layers before
// decoding the SVG, so later pointer events cannot move labels in the PNG.
const ns='http://www.w3.org/2000/svg';
export function pictureLabels(canvas,measures,extra=false){
 const rect=canvas.getBoundingClientRect(),doc=canvas.ownerDocument;
 if(!rect.width||!rect.height)return null;
 const add=(host,key,attributes)=>{
   const node=doc.createElementNS(ns,key);
   for(const [k,v] of Object.entries(attributes||{}))node.setAttribute(k,String(v));
   host.append(node);return node;
 };
 const svg=doc.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 '+rect.width+' '+rect.height);
 svg.setAttribute('width',String(canvas.width));svg.setAttribute('height',String(canvas.height));
 svg.setAttribute('font-family','-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif');
 function capture(layer){
   if(!layer?.childElementCount||layer.hasAttribute('hidden')||!layer.getClientRects().length)return;
   const bounds=layer.getBoundingClientRect();
   if(!bounds.width||!bounds.height)return;
   const out=add(svg,'g',{transform:'translate('+(bounds.left-rect.left)+' '+(bounds.top-rect.top)+')'});
   for(const c of layer.children)out.append(c.cloneNode(true));
 }
 capture(measures);
 if(extra){
   capture(doc.getElementById('rackOverlay'));
   capture(doc.getElementById('ifRay'));
   const axes=doc.querySelector('#overlay .iq-axis-markers:not([hidden])');
   if(axes){
     capture(axes.querySelector('svg'));
     for(const b of axes.querySelectorAll('[data-rim-axis]:not([hidden])')){
       const {width,height,left,top}=b.getBoundingClientRect();
       if(!width||!height||!/^A[0-9]+$/.test(b.textContent))continue;
       const selected=b.getAttribute('aria-pressed')==='true';
       const x=left-rect.left,y=top-rect.top;
       add(svg,'rect',{x,y,width,height,rx:height/2,fill:selected?'#bb430d':'#fff4d8',stroke:'white','stroke-width':1.5});
       add(svg,'text',{x:x+width/2,y:y+height/2+3.7,fill:selected?'white':'#6e4400','text-anchor':'middle','font-weight':650,'font-size':11}).textContent=b.textContent;
     }
   }
 }
 return svg.childElementCount?new XMLSerializer().serializeToString(svg):null;
}
