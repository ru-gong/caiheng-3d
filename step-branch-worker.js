import {quickOutline} from './step-sketch.js';
import {indexBranches} from './step-branch-core.js';
import {hashFile} from './step-cache.js';
import {pageFile,usePageIndex} from './step-pages.js';
let index,digest,source,memo;
self.onmessage=async({data})=>{
 try{
   if(data.file){
     if(usePageIndex(data.file.size)){
       index=await pageFile(data.file,(done,total)=>self.postMessage({paged:Math.round(done/total*100)}));
       digest=Promise.resolve(index.hash);
       self.postMessage({catalog:index.catalog,streamable:typeof FileReaderSync==='function'});
       return;
     }
     if(data.file.size<64)throw Error('未能识别 STEP 文件。');
     const bytes=new Uint8Array(await data.file.arrayBuffer());
     index=indexBranches(bytes);
     self.postMessage({catalog:index.catalog});
     digest=hashFile(bytes.buffer).catch(()=>null);
   }else if(data.query){
     source=await digest;
     if(!source)throw Error('当前浏览器不能核对图纸版本，请使用离线启动器。');
     self.postMessage({source});
   }else if(data.picks&&index){
     source=await digest;
     if(!source)throw Error('无法核对文件指纹。');
     const key=data.picks.join(',');
     if(memo?.key!==key)memo=null;
     const fromPreview=!!memo;
     const result=memo?.result||index.subset(data.picks,source,data.preview);
     if(data.preview){
       memo={key,result};
       let outline;
       try{outline=quickOutline(result.out)}
       catch{throw Error('当前几何无法生成可靠的局部轮廓，可直接使用本机内核打开。')}
       self.postMessage({outline},[outline.vertices.buffer]);
     }else{
       memo=null;
       self.postMessage({...result,source,fromPreview},[result.out.buffer]);
     }
   }
 }catch(e){self.postMessage({error:e.message||'当前图纸不支持按需读入。'})}
};
