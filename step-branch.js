import {shelf,quickGroupKey} from './step-shelf.js';
import {wirePreview} from './step-preview.js';
import {hasNative} from './step-native.js';
import {usePageIndex} from './step-pages.js';

const MAX=60;
const count=n=>Number(n).toLocaleString('zh-CN');
const elapsed=start=>((performance.now()-start)/1000).toFixed(2);
const size=file=>Number((file.size/1048576).toFixed(2))+' MiB';
const warn='选读仅保留所选几何、原装配位置及可关联的部分属性，不带全图标注、外观和完整材料。';
function selectionFromSession(s,original,total){
 const {version,source,picks}=s?.branch||{};
 if(s?.schema!==1||version!==1||!s.model||!Array.isArray(picks)||!picks.length||
    picks.length>=total||!picks.every((n,i)=>Number.isSafeInteger(n)&&n>=0&&n<total&&(!i||picks[i-1]<n)))
      throw Error('请选择本工具保存的 STEP 选读底稿。');
 if(original!==source)throw Error('原图和底稿的文件指纹不同，请核对图纸版本。');
 return picks;
}
export async function openBranch({file,load,onWhole,prior,low=false,direction=''}){
 const start=performance.now(),paged=file.size>640*1048576,streamed=usePageIndex(file.size);
 const el=document.createElement('dialog');el.className='brDialog';el.setAttribute('aria-labelledby','brHeading');
 el.innerHTML='<header><div><h2 id="brHeading">STEP 按需打开</h2><p></p></div><a target="_blank" rel="noopener" href="./step-guide.html#branch">选读说明 ↗</a><button data-close aria-label="取消选读">×</button></header>'+
   '<section class="brBusy"><b>正在读取装配目录…</b><p>原图仅在本机处理。可随时取消或改为整图。</p></section>'+
   '<section class="brMain" hidden><div class="brMetrics"></div><div class="brTools">'+
   '<input type="search" placeholder="搜索全图名称、路径、#编号" aria-label="搜索装配目录">'+
   '<button data-solid title="全部替换为图中声明的实体，略过曲面记录，仍需验图">只选实体</button>'+
   '<button data-found>勾选匹配</button><button data-clear>清空</button><button data-state>按底稿勾选</button><input type="file" hidden accept=".json"></div>'+
   '<nav aria-label="当前装配路径"></nav><div class="brCenter"><div class="brTable"></div><div class="brOutline" hidden></div></div>'+
   '<div class="brFoot"><button data-preview>预览勾选</button><span></span><button data-prev>上一页</button><button data-next>下一页</button></div></section>'+
   '<div class="brNote" role="status"></div><footer><strong></strong><button data-whole>打开整图</button><button data-read class="primary">只打开勾选项</button></footer>';
 const $=s=>el.querySelector(s),list=$('.brTable'),search=$('input[type=search]'),state=$('input[type=file]');
 const closed=()=>!el.isConnected;
 const step=(sel,fn)=>{$(sel).onclick=fn};
 const add=(where,tag,value,cls='')=>{
   const item=document.createElement(tag);if(value!=null)item.textContent=value;
   if(cls)item.className=cls;where.append(item);return item;
 };
 $('header p').textContent=file.name+' · '+size(file)+(streamed?' · 分段选读':'');
 if(streamed&&!paged)$('.brBusy p').textContent='正在分段建立目录，不生成整机网格。可取消或改为整图打开。';
 if(paged){
   $('[data-whole]').hidden=true;
   $('.brBusy p').textContent='图纸超过整读上限，正在分段核对文件和装配目录，不生成整图网格。可随时取消。';
 }
 let preview,worker,catalog,idMap,groups,leaves,sequence,flat,filtering=false,page=0,parent=-1,waiting=false,clock,source,checkFile,timeIndex;
 const chosen=new Set();
 let reusable=false,revived=false;
 function direct(row){
   if(!row||waiting||row.hi<=row.lo||row.hi-row.lo>=catalog.total)return;
   chosen.clear();choose(row,true);countSelected(true);$('[data-read]').click();
 }
 function closePreview(){
   if(preview)preview.end();
   preview=null;$('.brOutline').hidden=true;
   $('[data-preview]').textContent='预览勾选';
 }
 function finish(){
   closePreview();
   clearTimeout(clock);worker?.terminate();worker=null;
   el.close();el.remove();
 }
 function note(message,error=false){
   $('.brNote').textContent=message;$('.brNote').classList.toggle('fail',error);
 }
 function bound(seconds){
   clearTimeout(clock);
   clock=setTimeout(()=>failed('目录处理超时，建议打开完整图纸。',true),seconds*1000);
 }
 function block(value){
   waiting=value;$('.brMain').inert=waiting;
   $('[data-preview]').disabled=waiting||!chosen.size||chosen.size===catalog?.total;
   $('[data-read]').disabled=waiting||!chosen.size||chosen.size===catalog?.total;
 }
 function failed(msg,dead=false){
   closePreview();
   clearTimeout(clock);
   if(dead||!catalog){
     worker?.terminate();worker=null;block(true);
     $('.brMain').hidden=true;$('.brBusy').hidden=false;
     $('.brBusy b').textContent=paged?'无法可靠选读，请按子装配导出后打开':'请改用整图打开';
   }else block(false);
   if(paged)msg=msg.replace(/请(?:使用|改用)?(?:打开)?(?:整图|完整图纸)[^。]*/g,'请按子装配导出后重试').replace(/或(?:直接)?打开整图/g,'');
   note(msg,true);
 }
 function path(row){
   const words=[];
   for(let i=row;i>=0;i=catalog.rows[i].parent)words.unshift(catalog.rows[i].name);
   return words.join(' / ');
 }
 function countSelected(change=false){
   if(change)closePreview();
   const n=catalog.total;
   sequence[0]=0;
   for(let i=0;i<n;i++)sequence[i+1]=sequence[i]+Number(chosen.has(i));
   for(const box of list.querySelectorAll('input')){
     const {lo,hi}=catalog.rows[Number(box.value)],value=sequence[hi]-sequence[lo];
     box.checked=value>0&&value===hi-lo;box.indeterminate=value>0&&value<hi-lo;
   }
   const ns=[...chosen].reduce((sum,id)=>sum+Number(leaves[id].solid),0);
   $('footer strong').textContent='已选 '+count(chosen.size)+' / '+count(n)+' 项 · 实体 '+count(ns)+' · 曲面 '+count(chosen.size-ns);
   block(false);
   note(chosen.size===n?(paged?'原图超过整读上限。请缩小范围，仅打开需要的装配或实体。':'当前选中全部几何，请用“打开整图”保留完整属性。'):warn);
 }
 function choose(row,checked){
   for(let i=row.lo;i<row.hi;i++)if(checked)chosen.add(i);else chosen.delete(i);
 }
 function enter(id){
   parent=id;search.value='';find();
 }
 function nav(){
   const area=$('nav');area.replaceChildren();
   const chain=[];
   for(let i=parent;i>=0;i=catalog.rows[i].parent)chain.unshift(i);
   if(filtering)chain.length=0;
   add(area,'button','全部目录').onclick=()=>enter(-1);
   for(const i of chain){
     add(area,'span','›');
     const link=add(area,'button',catalog.rows[i].name);link.title=path(i);
     link.onclick=()=>enter(i);
   }
   if(filtering)add(area,'span','／ 全图匹配');
   area.scrollLeft=area.scrollWidth;
 }
 function draw(){
   nav();list.replaceChildren();list.scrollTop=0;
   if(!flat.length)add(list,'p','没有匹配的结果。');
   for(const i of flat.slice(page*MAX,(page+1)*MAX)){
     const row=catalog.rows[i],group=groups.has(i),empty=row.lo===row.hi;
     const item=add(list,'div',null,'brItem');
     const lab=add(item,'label'),box=add(lab,'input');
     box.type='checkbox';box.value=i;box.disabled=empty;box.setAttribute('aria-label','勾选 '+row.name+' #'+row.id);
     const text=add(lab,'span');
     const name=add(text,'b',row.name);name.title=path(i);
     add(text,'small','#'+row.id+(row.link?'　位置 '+(row.occ?row.occ+' · ':'')+'#'+row.link:'')+(row.parent>=0?'　'+path(row.parent):''));
     box.onchange=()=>{choose(row,box.checked);countSelected(true)};
     const desc=empty?'无实体或面':group?count(row.hi-row.lo)+' 项':row.solid?'实体':'曲面';
     add(item,'span',desc,group?'dir':row.solid?'solid':'shell');
     if(group)add(item,'button','展开 ›').onclick=()=>enter(i);
     if(!empty&&row.hi-row.lo<catalog.total){
       const quick=add(item,'button','只看','brSolo');
       quick.title='只打开这一项，替换勾选范围';
       quick.setAttribute('aria-label','只看 '+row.name+' #'+row.id);
       quick.onclick=()=>direct(row);
     }
   }
   const pages=Math.max(1,Math.ceil(flat.length/MAX));
   $('.brFoot span').textContent=count(flat.length)+' 条 · '+(page+1)+' / '+pages+' 页';
   $('[data-prev]').disabled=page===0;$('[data-next]').disabled=page>=pages-1;
   $('[data-found]').disabled=!flat.length;
   $('[data-found]').textContent=filtering?'勾选匹配':'勾选本层';
   countSelected();
 }
 function find(){
   const term=search.value.trim().toLowerCase();
   filtering=!!term;page=0;
   if(!filtering)flat=groups.get(parent)||[];
   else{
     // Match the nearest ancestor only once. Descendant counts and '展开'
     // remain visible even if the current query names a large subassembly.
     flat=[];
     let blockedHi=-1;
     for(let i=0;i<catalog.rows.length;i++){
       const row=catalog.rows[i];
       if(row.lo<blockedHi)continue;
       if(idMap[i].includes(term)||(term.includes('/')&&path(i).toLowerCase().includes(term))){
         if(row.hi>row.lo){flat.push(i);blockedHi=row.hi}
       }
     }
   }
   draw();
 }
 function install(data){
   timeIndex=elapsed(start);catalog=data;
   if(data.paged)$('header p').textContent+=' · '+count(data.declarations)+' 条记录';
   idMap=[];groups=new Map();leaves=new Array(data.total);sequence=new Uint32Array(data.total+1);
   for(const [i,row] of catalog.rows.entries()){
     if(!groups.has(row.parent))groups.set(row.parent,[]);
     groups.get(row.parent).push(i);
     idMap.push((row.name+' #'+row.id+(row.link?' '+row.occ+' #'+row.link:'')).toLowerCase());
     if(row.solid!=null&&row.hi>row.lo)leaves[row.lo]=row;
   }
   if(groups.get(-1)?.length===1&&groups.has(0))parent=0;
   $('.brBusy').hidden=true;$('.brMain').hidden=false;
   const metrics=$('.brMetrics');
   for(const [k,v] of [['几何项',count(data.total)],['声明实体',count(data.solid)],['独立曲面组',count(data.total-data.solid)],[revived?'目录复用':'目录耗时',timeIndex+' s']]){
     const wrap=add(metrics,'div');add(wrap,'span',k);add(wrap,'b',v);
   }
   $('[data-solid]').disabled=!data.solid||data.solid===data.total;
   find();
   if(prior){checkFile=prior;worker.postMessage({query:true});block(true);bound(30)}
 }
 function onSource(hash){
   source=hash;
   if(!checkFile)return;
   const snapshot=checkFile;checkFile=null;block(false);
   const ids=selectionFromSession(snapshot,hash,catalog.total);
   if(snapshot===prior&&direction){
     const row=quickGroupKey(catalog.rows,ids)?.[direction];
     if(row){direct(row);return}
   }
   chosen.clear();ids.forEach(id=>chosen.add(id));
   countSelected(true);note(snapshot===prior?'已按当前图纸恢复选读范围，可继续增减。':'已与原件指纹核对。选读完成后，请在“更多图纸”中载入同一份评审底稿。');
 }
 function read(data){
   const {out,branch,source}=data;
   const picks=[...chosen].sort((a,b)=>a-b);
   const name=file.name+' · 选读 '+picks.length+'/'+catalog.total;
   const slice=new File([out],'selected.step',{type:'application/step'});
   const scope={...branch,stepBranch:true,paged,omitted:catalog.total-chosen.size,issues:[warn],
     indexTime:timeIndex,fromPreview:data.fromPreview===true,prepareTime:elapsed(clockStart),picks,source};
   const peers=quickGroupKey(catalog.rows,picks);
   const stepNav=peers?{index:peers.index,length:peers.length,previous:peers.previous?.name,next:peers.next?.name}:null;
   if(reusable&&worker){
    shelf.keep(file,worker,catalog);worker=null;
   }
   finish();load({format:'STEP',name,scale:1,scope,file:slice,wholeFile:file,stepNav});
 }
 step('[data-close]',finish);step('[data-whole]',()=>{if(!paged){finish();onWhole(file)}});
 step('[data-prev]',()=>{page--;draw()});step('[data-next]',()=>{page++;draw()});
 step('[data-clear]',()=>{chosen.clear();countSelected(true)});
 step('[data-found]',()=>{flat.forEach(i=>choose(catalog.rows[i],true));countSelected(true)});
 step('[data-solid]',()=>{chosen.clear();leaves.forEach((r,i)=>{if(r.solid)chosen.add(i)});countSelected(true)});
 step('[data-state]',()=>state.click());
 state.onchange=async()=>{
   const input=state.files[0];state.value='';
   if(!input||closed())return;
   try{
     block(true);
     if(input.size>100e6)throw Error('底稿超过 100 MB。');
     const json=JSON.parse(await input.text());
     if(closed())return;
     checkFile=json;
     if(source)onSource(source);else{worker.postMessage({query:true});bound(30)}
   }catch(e){failed(e.message)}
 };
 let clockStart;
 step('[data-preview]',()=>{
   if(preview){closePreview();return}
   if(!worker||waiting||!chosen.size)return;
   block(true);note('正在核对装配位置并生成三维轮廓…');bound(40);
   worker.postMessage({picks:[...chosen].sort((a,b)=>a-b),preview:true});
 });
 step('[data-read]',()=>{
   if(!worker||waiting||!chosen.size)return;
   block(true);note('正在核对原图指纹，提取已选几何与装配关系…');bound(75);
   clockStart=performance.now();
   worker.postMessage({picks:[...chosen].sort((a,b)=>a-b)});
 });
 let timer;
 search.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>{if(!waiting&&!closed())find()},90)};
 el.addEventListener('cancel',e=>{e.preventDefault();finish()});
 el.onkeydown=e=>e.stopPropagation();
 document.body.append(el);el.showModal();block(true);bound(streamed?175:65);
 if(!await hasNative())return failed('选读需要本机内核，请从离线启动程序进入。',true);
 if(closed())return;
 try{
   const saved=shelf.take(low?null:file);
   if(saved){
     worker=saved.worker;
     // A browser-backed File becomes unreadable if its backing file changes.
     await file.slice(0,1).arrayBuffer();
     if(closed()){worker?.terminate();return}
     revived=reusable=true;
   }else worker=new Worker(new URL('./step-branch-worker.js',import.meta.url),{type:'module'});
   worker.onerror=()=>failed('未能读取目录，请核实原图和可用内存。',true);
   worker.onmessage=({data})=>{
     if(closed())return;
     if(Number.isFinite(data.paged)){
       $('.brBusy b').textContent=data.paged<100?'分段读取装配目录 · '+data.paged+'%':'整理装配关系与实例位置…';
       return;
     }
     clearTimeout(clock);
     try{
       if(data.error)failed(data.error);
       else if(data.catalog){
        // Keep at most one paged catalogue. Do not hold a full-file fallback.
        reusable=!low&&data.streamable&&file.size<=768*1048576&&(navigator.deviceMemory||8)>4;
        install(data.catalog);
       }
       else if(data.out)read(data);
       else if(data.outline){
         block(false);
         const div=$('.brOutline');div.hidden=false;
         preview=wirePreview(div,data.outline.vertices,data.outline.info);
         if(!preview){closePreview();throw Error('未能显示当前选择，请直接按需打开。')}
         $('[data-preview]').textContent='收起预览';
         note('仅预览勾选项的部分边线。拖动旋转，滚轮缩放，修改选择后请重新预览。');
       }
       else if(data.source)onSource(data.source);
     }catch(e){failed(e.message)}
   };
   if(saved)install(saved.catalog);else worker.postMessage({file});
 }catch(e){failed(e.message,true)}
}
