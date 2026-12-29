self.onmessage=async({data:image})=>{
 try{
  const target=new OffscreenCanvas(image.width,image.height);
  const bitmap=target.getContext('bitmaprenderer');
  if(bitmap)bitmap.transferFromImageBitmap(image);
  else target.getContext('2d').drawImage(image,0,0);
  self.postMessage(await target.convertToBlob({type:'image/png'}));
 }catch{self.postMessage(null)}
 finally{image.close()}
};
