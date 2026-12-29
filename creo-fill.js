import {fillCandidates} from './creo-transfer.js';
import {checkRow,pairRows} from './creo-fill-core.js';
const PAGE=40,TRI=1500000;
const el=(tag,cls,str)=>{
 const item=document.createElement(tag);if(cls)item.className=cls;if(str!=null)item.textContent=str;
 return item;
};
export function chooseFills({catalog,graph,preview,selection,hidden,signal}){
 if(signal.aborted)return null;
 const rows=pairRows(fillCandidates(graph,preview,selection,hidden),catalog);
 const n=rows.filter(r=>!r.problem).length;
 const panel=el('dialog','cfDialog');
 panel.setAttribute('aria-labelledby','cfTitle');
 panel.innerHTML='<header><div><h2 id="cfTitle">同名 STEP 补面</h2><span></span></div><button data-back aria-label="关闭补面">✕</button></header>'+
   '<div class="cfTip"></div><div class="cfTools"><input type="search" placeholder="搜索原件或 STEP" aria-label="搜索补面原件"><button data-all>核对本页</button><button data-stop hidden>停止</button></div>'+
   '<div class="cfBody"></div><div class="cfPager"><button data-prev>上一页</button><span></span><button data-next>下一页</button></div>'+
   '<footer><span aria-live="polite"></span><button data-back>返回原件</button><button class="cfApply" disabled>按原位置补面</button></footer>';
 const $=s=>panel.querySelector(s), list=$('.cfBody'),tip=$('.cfTip'),search=$('input');
 $('header span').textContent=rows.length?'当前范围有 '+rows.length+' 种零件可以比对，其中 '+n+' 种找到匹配文件。':'当前范围没有可以补面的零件。';
 tip.textContent=!rows.length?
   '请在原件树选择能读到边线和装配位置、未能闭合的 PRT，或清空选择以查找全部可见件。缺件、定位不明、记录冲突的零件，请另导出完整装配 STEP。':
   '返回原件后可补选同名 STEP，例如 shaft.prt.3 配 shaft.prt.3.step。请把文件放在同目录并一起导入，导出时保留原件的局部坐标。仅补当前可见范围，用本机内核逐件核对。';
 if(n)tip.append(el('strong',null,'请核对版本、单位与导出方向后逐项勾选。抽查通过仍可能有内腔或细节差异，材料另核。'));
 let page=0,filtered=rows,job,closed=false,triangles=0;
 const chosen=new Map();
 function update(){
   $('[data-stop]').hidden=!job;$('[data-all]').hidden=!!job;
   search.disabled=!!job;
   const selected=[...chosen.keys()].reduce((v,g)=>v+occurrences.get(g),0);
   $('.cfApply').disabled=!!job||!selected;
   $('footer span').textContent=job?'正在逐件核对 · 可随时停止':selected?
     '已确认 '+chosen.size+' 种 · '+selected+' 处，原件保持不变':
     n?'通过后逐件勾选，再确认转入范围。':'仅同目录、无重名歧义的单个实体可补面。';
   $('[data-prev]').disabled=!!job||page===0;
   $('[data-next]').disabled=!!job||(page+1)*PAGE>=filtered.length;
   $('.cfPager').hidden=filtered.length<=PAGE;
   $('.cfPager span').textContent=(page+1)+' / '+Math.ceil(filtered.length/PAGE);
   $('[data-all]').disabled=!visible().some(r=>!r.problem&&!r.entry);
   for(const row of visible())if(row.ui){
     row.ui.go.disabled=!!job;row.ui.tick.disabled=!!job;
   }
 }
 const occurrences=new Map(rows.map(r=>[r.group,r.nodes.length]));
 const visible=()=>filtered.slice(page*PAGE,(page+1)*PAGE);
 function paint(row){
   const {box,msg,tick,go}=row.ui;
   box.classList.toggle('pass',!!row.entry);box.classList.toggle('fail',!!row.error);
   msg.textContent=row.problem||row.error||row.detail||'核对局部包络、边线、闭合与积分';
   tick.checked=chosen.has(row.group);
   tick.hidden=!row.entry;go.hidden=!!row.entry||!!row.problem;
   go.textContent=row.error?'重试':'核对';
 }
 function draw(){
   list.replaceChildren();
   if(!filtered.length)list.append(el('p',null,rows.length?'没有匹配项':'已闭合的可读实体可从原件窗口直接转入。'));
   for(const row of visible()){
     const box=el('div','cfRow'),main=el('div','cfName'),msg=el('span'),tick=el('input'),go=el('button');
     const name=row.group.file.name;
     main.append(el('b',null,name+' × '+row.nodes.length));
     if(row.file)main.append(el('small',null,'↳ '+row.file.name+(row.exact?' · 同序号':' · 需核版本')));
     tick.type='checkbox';tick.setAttribute('aria-label','已核对并补入 '+name);
     tick.title='已核对导出版本和坐标';
     tick.onchange=()=>{if(tick.checked)chosen.set(row.group,row.entry);else chosen.delete(row.group);update()};
     go.onclick=()=>run([row]);
     box.append(main,msg,tick,go);list.append(box);row.ui={box,msg,tick,go};paint(row);
   }
   list.scrollTop=0;update();
 }
 async function run(batch){
   if(job)return;
   job=new AbortController();const token=job.signal;update();
   for(const row of batch){
     if(row.problem||row.entry||token.aborted)continue;
     row.error='';row.detail='正在核对…';paint(row);
     try{
       const {entry,check}=await checkRow(row,{signal:token,onProgress:s=>{row.ui.msg.textContent=s}});
       if(token.aborted)break;
       if(triangles+entry.data.triangles>TRI)throw Error('本次核对累计超过 150 万面，请返回原件分批选取');
       triangles+=entry.data.triangles;row.entry=entry;
       row.detail='可补 · 最大抽样差 '+Number(check.maxWire.toFixed(5))+' mm / 门槛 '+Number(check.tol.toFixed(4))+' mm · '+Number(check.mm3.toPrecision(6))+' mm³';
       row.ui.msg.title='双向共核对 '+check.samples+' 个点，包络最大差 '+Number(check.gap.toFixed(5))+' mm';
     }catch(e){row.error=token.aborted?'已停止':e.message||'核对未完成'}
     paint(row);
   }
   job=null;if(!closed)update();
 }
 return new Promise(resolve=>{
   function abort(){finish(null)}
   function finish(value){
     if(closed)return;closed=true;job?.abort();signal.removeEventListener('abort',abort);
     panel.close();panel.remove();resolve(value);
   }
   panel.addEventListener('keydown',e=>e.stopPropagation());
   panel.addEventListener('cancel',e=>{e.preventDefault();abort()});
   signal.addEventListener('abort',abort,{once:true});
   for(const b of panel.querySelectorAll('[data-back]'))b.onclick=abort;
   $('.cfApply').onclick=()=>{if(!job&&chosen.size)finish(chosen)};
   $('[data-all]').onclick=()=>run(visible());
   $('[data-stop]').onclick=()=>job?.abort();
   $('[data-prev]').onclick=()=>{page--;draw()};
   $('[data-next]').onclick=()=>{page++;draw()};
   search.oninput=()=>{
     const term=search.value.trim().toLowerCase();
     filtered=rows.filter(r=>(r.group.file.name+' '+(r.file?.name||'')).toLowerCase().includes(term));
     page=0;draw();
   };
   $('.cfTools').hidden=!rows.length;
   document.body.append(panel);draw();panel.showModal();
 });
}
