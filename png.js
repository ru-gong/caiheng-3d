// Browsers can defer main-thread canvas.toBlob until an idle period during
// a resize or a long redraw. Give each export a short-lived, local encoder.
async function background(canvas){
 const image=await createImageBitmap(canvas);
 let worker;
 try{
  worker=new Worker(new URL('./png-worker.js',import.meta.url),{type:'module'});
  return await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('PNG 编码超时')),15000);
   const stop=()=>{clearTimeout(timer);reject(Error('无法使用后台编码'))};
   worker.onerror=e=>{e.preventDefault();stop()};
   worker.onmessageerror=stop;
   worker.onmessage=({data})=>{
    if(!data?.size||data.type!=='image/png')return stop();
    clearTimeout(timer);resolve(data);
   };
   try{worker.postMessage(image,[image])}catch{stop()}
  });
 }finally{worker?.terminate();image.close()}
}
export async function encodePng(canvas){
 if(!canvas.width||!canvas.height)throw Error('图像区域为空');
 if(globalThis.OffscreenCanvas&&globalThis.createImageBitmap&&globalThis.Worker){
  try{return await background(canvas)}catch{/* Unsupported transfers can use the original canvas. */}
 }
 const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
 if(!blob?.size)throw Error('生成图片失败，请缩小窗口重试。');
 return blob;
}
