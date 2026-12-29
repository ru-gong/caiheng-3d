import {Vector3} from 'three';
import {encodePng} from './png.js';
import {pictureLabels} from './snapshot-overlay.js';
import {feedbackSchema,matchFeedback} from './feedback.js';
import {openLightGlb} from './light-glb.js';
import {shareDialog} from './share.js';
import {$,esc,icon,menu,dialog,download,fmt} from './ui.js';
import {buildReport,csvCell,hasHiddenSelection,supplierScope,topics,states} from './report.js';
const line=(id,label)=>'<label>'+label+'<input id="'+id+'" maxlength="180"></label>';
const options=items=>items.map(t=>'<option>'+esc(t)+'</option>').join('');
const goodVec=v=>Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x)&&Math.abs(x)<1e12);
function validCamera(v){return (v?.parallel==null||(Number.isFinite(v.parallel)&&v.parallel>0&&v.parallel<1e12))&&goodVec(v?.pos)&&goodVec(v.target)&&v.pos.some((x,i)=>x!==v.target[i])}
function validView(v,l){
 const ids=a=>Array.isArray(a)&&a.length<=l&&a.every(i=>Number.isInteger(i)&&i>=0&&i<l)&&new Set(a).size===a.length;
 return validCamera(v)&&(!v.beforeFocus||validCamera(v.beforeFocus))&&ids(v.selected)&&ids(v.hidden)&&
 ['solid','edges','wire','studio'].includes(v.mode)&&['mono','auto','file'].includes(v.palette)&&
 ['assembly','radial','x','y','z','axial'].includes(v.axis)&&Number.isFinite(v.explode)&&v.explode>=0&&v.explode<=1.5;
}
const short=s=>typeof s==='string'&&s.length<=10000;
function rotateToken(n){
 const id=crypto.getRandomValues(new Uint8Array(16));
 n.token=Array.from(id,x=>x.toString(16).padStart(2,'0')).join('');
 if(n.feedback?.length)n.feedback=n.feedback.map(text=>text.startsWith('【旧版】')?text:'【旧版】'+text);
}
function validNote(n,l){
 return n&&(n.token==null||(typeof n.token==='string'&&/^[a-f0-9]{32}$/.test(n.token)))&&
 (n.feedback==null||(Array.isArray(n.feedback)&&n.feedback.length<=80&&n.feedback.every(short)))&&[n.question,n.parts,n.reply].every(short)&&Object.hasOwn(topics,n.category)&&states.includes(n.status)&&
 validView(n.view,l)&&typeof n.share==='boolean'&&(!n.pin||(Number.isInteger(n.pin.id)&&n.pin.id>=0&&n.pin.id<l&&goodVec(n.pin.point)))&&
 [n.measure,n.shape,n.money].every(rows=>Array.isArray(rows)&&rows.every(a=>Array.isArray(a)&&a.length===2&&a.every(short)))&&
 Array.isArray(n.warnings)&&n.warnings.every(short)&&typeof n.picture==='string'&&(!n.picture||/^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(n.picture));
}
async function screenshot(app,inspect,pin,withLabels=true,full=false){
 app.paint(performance.now(),true);
 const source=app.canvas,out=document.createElement('canvas'),ctx=out.getContext('2d');
 const scale=full?1:Math.min(1,1350/Math.max(source.width,source.height));
 const w=out.width=Math.round(source.width*scale),h=out.height=Math.round(source.height*scale);
 ctx.fillStyle='#f2f6f8';ctx.fillRect(0,0,w,h);ctx.drawImage(source,0,0,w,h);
 const uv=pin?new Vector3().fromArray(pin.point).add(app.parts[pin.id].delta).project(app.camera):null;
 const svg=withLabels&&pictureLabels(source,inspect.svg(),full);
 if(svg){
   const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml;charset=utf-8'}));
   try{const img=new Image();img.src=url;await img.decode();ctx.drawImage(img,0,0,w,h)}
   catch{throw Error('测量图层未能合成。可在测量面板关闭标注后重试。')}
   finally{URL.revokeObjectURL(url)}
 }
 if(uv){
   const x=(uv.x+1)*w/2,y=(1-uv.y)*h/2;
   ctx.strokeStyle='white';ctx.lineWidth=3;ctx.fillStyle='#c54a23';
   ctx.beginPath();ctx.arc(x,y,Math.max(7,w*.009),0,Math.PI*2);ctx.fill();ctx.stroke();
 }
 return out;
}
export function createReview({app,tree,draft,materials,offers,bom,press,coating,cutlist,el,inspect,cost,getSelected,choose,selectTool,getView,restoreView,notify}){
 let notes=[],meta={},modified=false,markers=[],initial='';
 function stamp(){const s=inspect.saveState();return JSON.stringify([s.records,s.plane])}
 const dirty=()=>!!initial&&(modified||initial!==stamp());
 const mark=()=>{modified=true};
 const fileName=()=>app.model?.config.name||'图纸';
 const rows=rr=>(rr||[]).map(([a,b])=>[String(a),String(b)]);
 let portableExport=null;
 function reset(){portableExport?.close();portableExport=null;notes=[];meta={subject:'',batch:''};modified=false;initial=stamp();draw()}
 function draw(){
   $('noteCount').textContent=notes.length?' '+notes.length:'';
   $('markers').replaceChildren();markers=[];
   el.innerHTML='<div class="sBlock rvConfig"><h3>图纸评审</h3>'+line('rvName','图号 / 版本')+line('rvBatch','询价批量 / 交付条件')+
    '<small class="muted">图号、版次与交付条件会随供应商版导出。</small>'+
    '<div class="row"><button id="rvPin" class="primary">'+icon('pin')+'图上批注</button><button class="outlined" id="rvNew">记录当前视图</button></div>'+
    '<p id="rvSel"></p><a target="_blank" rel="noopener" href="supplier-guide.html">工艺风险与询价问题库 ↗</a></div>'+
    '<div class="sBlock"><h3>评审记录 <span class="badge">'+notes.length+'</span></h3><div id="rvList"></div>'+
    (!notes.length?'<p>在模型上指定问题位置，或将当前视角、尺寸和工艺假设保存为一条记录。点击缩略图可回到原视角。</p>':'')+
    '<button id="rvPublic" class="outlined full">预览供应商版 · '+notes.filter(n=>n.share).length+' 项</button>'+
    '<button id="rvImport" class="outlined full" title="打开同版底稿后导入供方填写的回复 JSON">导入供应商答复</button><input type="file" id="rvInput" hidden accept=".json">'+
    '<button id="rvOwn" class="outlined full">预览内部评审</button></div><div class="sBlock"><div class="row"><button id="rvSave" class="outlined">'+icon('save')+'保存底稿</button><button id="rvRead" class="outlined">载入底稿</button></div>'+
    '<p>底稿含内部数据，需配合同一版原图使用。换图前请下载保存。</p></div>';
   for(const [id,k] of [['rvName','subject'],['rvBatch','batch']]){
     $(id).value=meta[k]||'';$(id).oninput=()=>{meta[k]=$(id).value;for(const n of notes)rotateToken(n);mark()};
   }
   $('rvName').placeholder='填写对外图号和版次';
   el.onclick=e=>{if(e.target.closest('button')&&$('oldNotes')?.open)$('oldNotes').close()};
   $('rvPin').onclick=()=>selectTool('note');$('rvNew').onclick=()=>capture();
   $('rvPublic').onclick=()=>preview(false);$('rvOwn').onclick=()=>preview(true);
   $('rvImport').onclick=()=>$('rvInput').click();
   $('rvInput').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)open(f,true)};
   $('rvSave').onclick=save;$('rvRead').onclick=()=>$('sessionInput').click();
   notes.forEach((n,i)=>{
     const node=document.createElement('div');node.className='rvCard';
     node.innerHTML='<div class="row"><strong>'+(i+1)+' · '+esc(n.status)+'</strong><div class="space"></div><small>'+esc(n.share?'含供应商版':'仅内部')+'</small></div>'+
       '<button class="rvGo" title="定位到记录视图">'+(n.picture?'<img alt="评审视图" src="'+n.picture+'">':'')+'<span>'+esc(n.parts)+'</span></button><p>'+esc(n.question)+'</p>'+
       (n.feedback?.length?'<details class="received"><summary>供方答复 '+n.feedback.length+' 条 · 仅内部</summary>'+n.feedback.map(t=>'<p>'+esc(t)+'</p>').join('')+'</details>':'')+
       '<div class="row"><button>编辑</button><button>定位</button><div class="space"></div><button>删除</button></div>';
     const go=()=>{selectTool('review');restoreView(jumpView(n.view));node.scrollIntoView({block:'nearest'});notify('已定位第 '+(i+1)+' 项 · 试算以记录时的快照为准')};
     const buttons=node.querySelectorAll('button');
     buttons[0].onclick=buttons[2].onclick=go;
     buttons[1].onclick=()=>edit(n,i);
     buttons[3].onclick=()=>{dialog('删除第 '+(i+1)+' 项','<p>'+esc(n.question)+'</p><button class="outlined" id="rvDelete">确定删除</button>');
       $('rvDelete').onclick=()=>{notes.splice(i,1);$('dialog').close();mark();draw()}};
     $('rvList').append(node);
     if(n.pin){
       const btn=document.createElement('button');btn.textContent=i+1;btn.className='rvDot'+(n.share?'':' private');
       btn.title=n.category+' · '+n.status;btn.onclick=go;
       $('markers').append(btn);markers.push({btn,pin:n.pin});
     }
   });
   selectionChanged();update();
 }
 function jumpView(saved){
   const e=inspect.planeState(),s=saved.section,d=s?.definitions?.[s?.current];
   if(!s?.enabled||!d)return {...saved,section:{...e,enabled:false}};
   let current=e.definitions.findIndex(item=>item.flip===d.flip&&item.name===d.name&&['anchor','n'].every(k=>item[k].every((x,j)=>Math.abs(x-d[k]?.[j])<1e-7)));
   if(current<0){
     if(e.definitions.length>=500){notify('截面已满，保留当前截面');return {...saved,section:e}}
     current=e.definitions.length;
     const id=1+Math.max(...e.definitions.map(x=>x.id));
     e.definitions.push({...d,id});
   }
   return {...saved,section:{...s,current,definitions:e.definitions}};
 }
 function selectionChanged(){
    if($('rvSel'))$('rvSel').textContent=(getSelected().length?'已选 '+getSelected().length+' 件':'未选零件，按当前视图记录')+'　·　新记录默认仅内部';
 }
 function update(){
   for(const {btn,pin} of markers){
     const p=app.parts[pin.id];
     if(!p?.mesh.visible){btn.hidden=true;continue}
     const v=new Vector3().fromArray(pin.point).add(p.delta);
     if(app.plane&&app.plane.distanceToPoint(v)<-1e-5){btn.hidden=true;continue}
     v.project(app.camera);btn.hidden=Math.max(Math.abs(v.x),Math.abs(v.y),Math.abs(v.z))>1;
     if(!btn.hidden)btn.style.transform='translate('+((v.x+1)*app.w/2-12)+'px,'+((1-v.y)*app.h/2-12)+'px)';
   }
 }
 function attachPreview(title,fields,expand=false){
   if(!fields?.length)return '';
   return '<details class="rvEvidence"'+(expand?' open':'')+'><summary>'+title+'</summary><table>'+fields.map(([key,value])=>'<tr'+(key==='间隙试算'?' class="rvEm"':'')+'><th>'+esc(key)+'</th><td>'+esc(value)+'</td></tr>').join('')+'</table></details>';
 }
 function edit(n,index){
   const owner=app.model;
   const fresh=index===undefined;
   dialog(fresh?'记录图纸问题':'编辑第 '+(index+1)+' 项','<div class="rvForm"><div class="row">'+
    '<select aria-label="工艺类别" id="rvCat">'+options(Object.keys(topics))+'</select><select aria-label="处理状态" id="rvState">'+options(states)+'</select></div>'+
    '<p><b>'+esc(n.parts)+'</b></p><label>问题或要求<textarea id="rvQ" rows="3" maxlength="3000"></textarea></label>'+
    '<label>回复 / 负责人 / 证据编号 · 默认仅内部<textarea id="rvReply" maxlength="3000" rows="2" placeholder="供应商版预览中可另行勾选附上原文"></textarea></label>'+
    '<label class="rvShare"><input type="checkbox" id="rvShare"> 纳入供应商版</label>'+
    (hasHiddenSelection(n)?'<div class="rvScope">记录时含隐藏的选中件，合计参数也含这些件。供应商版默认跳过整条，导出时可单独确认。</div>':'')+
    '<p class="muted">对外包含问题、记录时的整张截图、选中件名称与工艺参数、'+n.measure.length+' 条尺寸或截面信息。请核对可见范围。内部费用及导入的供方答复自动排除。</p>'+
    attachPreview('核对随附的几何与工艺假设',n.shape,n.shape.some(([k])=>k==='间隙试算'||k==='抽查性质'||k==='两表面最短距离'||k==='原件复核'))+
    attachPreview('核对随附的尺寸与截面',n.measure)+
    attachPreview('仅内部 · 风险提醒',(n.warnings||[]).map((v,i)=>['风险 '+(i+1),v]))+
    attachPreview('仅内部 · 费用与假设',n.money)+
    (n.picture?'<img alt="本条截图" src="'+n.picture+'">':'')+
    '<div class="row"><button class="primary" id="rvOK">保存记录</button><button class="outlined" id="rvCancel">取消</button></div></div>');
   $('rvCat').value=n.category;$('rvState').value=n.status;$('rvQ').value=n.question;
   $('rvShare').checked=n.share;$('rvReply').value=n.reply;
   $('rvCat').onchange=()=>{if(!$('rvQ').value.trim()||Object.values(topics).includes($('rvQ').value))$('rvQ').value=topics[$('rvCat').value]};
   $('rvCancel').onclick=()=>$('dialog').close();
   $('rvOK').onclick=()=>{
     if(owner!==app.model)return;
     if(!$('rvQ').value.trim()){$('rvQ').placeholder='请写一条需要说明的问题';$('rvQ').focus();return}
     if(fresh||n.question!==$('rvQ').value.trim()||n.category!==$('rvCat').value||n.reply!==$('rvReply').value||n.share!==$('rvShare').checked)rotateToken(n);
     Object.assign(n,{category:$('rvCat').value,status:$('rvState').value,question:$('rvQ').value.trim(),reply:$('rvReply').value,share:$('rvShare').checked});
     if(fresh)notes.push(n);
     $('dialog').close();mark();selectTool('review');draw();notify('记录已加入评审，可保存为底稿');
   };
 }
 async function capture(pin=null,overlap=null,clearance=null){
   if(!app.model)return;
   const selection=getSelected(),m=app.model;
   if(selection.length&&cost.report().pending){
     const end=performance.now()+650;
     while(cost.report().pending&&performance.now()<end)await new Promise(resolve=>setTimeout(resolve,28));
     if(m!==app.model||selection.map(p=>p.id).join()!==getSelected().map(p=>p.id).join())return;
     if(!pin&&cost.report().pending)return notify('属性计算中，请算完后再记入评审。');
   }
   const r=selection.length?cost.report():{};
   if(notes.length>=300)return notify('本底稿已达 300 项，请分批归档');
   const parts=selection.slice(0,6).map(p=>p.name).join('、')+(selection.length>6?' 等 '+selection.length+' 件':'')||'当前装配视图';
   const process=r.publicRows?.find(row=>row[0]==='工艺')?.[1];
   const category=draft.active()||['压铸','注塑'].includes(process)?'模具与成型':
     ['挤压型材','CNC 加工'].includes(process)?'型材与机加工':selection.length?'尺寸与装配':'图纸与询价边界';
   const n={pin,parts,view:getView(),category,status:states[0],question:draft.active()?'请在原始实体上复核红色和黄色区域，确认拔模斜度、开模方向、纹理要求与抽芯方案，并列明对外观、模具费用和周期的影响。':topics[category],reply:'',share:false,
    shape:[...rows(r.publicRows),...rows(draft.report().rows)],money:rows(r.financialRows),measure:rows(inspect.report({visibleOnly:true,selectedOnly:selection.length>0}).rows),warnings:(r.risks||[]).map(String)};
   try{
     n.picture=(await screenshot(app,inspect,pin)).toDataURL('image/jpeg',.91);
     if(m!==app.model)return;
     if(r.pending){
       if(getSelected().map(p=>p.id).join(',')!==selection.map(p=>p.id).join(','))return;
       const next=cost.report();
       n.shape=next.pending?[['状态','未记录计算中的属性']]:rows(next.publicRows);
       n.money=rows(next.financialRows);n.warnings=(next.risks||[]).map(String);
     }
     if(clearance){
       n.question=clearance.question;
       n.category='尺寸与装配';
       n.shape.unshift(...clearance.rows);
     }
     if(overlap){
       n.question=overlap;
       n.category='尺寸与装配';
       n.shape.unshift(['抽查性质','网格疑似重叠，需从原图确认。所选件逐项相加，含共同占用的空间']);
     }
     if(m.config?.scope){
       const s=m.config.scope;
       if(s.stepBranch)n.shape.unshift(['STEP 选读','本次包含 '+s.included+' / '+s.selected+' 项，略过 '+s.omitted+' 项。仅核对所选几何，请按完整图纸复核。']);
       else n.shape.unshift(['Creo 原件范围','本次载入 '+s.included+' / '+s.selected+' 项'+(s.filled?'，含同名 STEP 补面 '+s.filled+' 处':'')+'，略过 '+s.omitted+' 项，仅对已载入部分评审']);
     }
     edit(n);
   }catch(e){notify(e.message)}
 }
 function place(hit){
   if(!hit.part.selected)choose([hit.part],'only');
   selectTool('review');
   capture({id:hit.part.id,point:hit.point.clone().sub(hit.part.delta).toArray()});
 }
 function preview(internal){
   const allow={modelName:app.model?.config?.name||''};
   const base=internal?null:supplierScope(notes,meta,allow);
   if(internal?!notes.length:!base.marked){selectTool('history');notify(internal?'请先记录一个视图':'请先编辑记录并勾选“纳入供应商版”');return}
   const label=internal?'内部核价评审':'供应商技术澄清单';
   const ids=a=>'第 '+a.slice(0,8).join('、')+(a.length>8?' 等 '+a.length:'')+' 项';
   const check=(key,text)=>base[key].length?'<label><input type="checkbox" data-rv-allow="'+key+'"> '+esc(text)+'</label>':'';
   const controls=internal?'':[
     check('source','沿用疑似文件名或路径的字段　'+base.source.map(k=>meta[k]).join('　')),
     check('hidden','纳入'+ids(base.hidden)+'，含隐藏的选中件名称及合计参数'),
     check('files','纳入'+ids(base.files)+'，文字中可能有文件名或路径'),
     check('reply','附上'+ids(base.reply)+'的「回复 / 负责人 / 证据编号」原文')
   ].join('');
   dialog(label+' · 导出预览','<div class="row"><button class="primary" id="rvDownload">下载离线 HTML</button><span class="muted" id="rvScopeCount"></span></div>'+
     (controls?'<div class="rvScope"><b>仅本次导出 · 下列内容默认不附带</b>'+controls+'</div>':'')+
     (internal?'':'<div class="rvExportTip">请核对截图与文字后保存同版底稿。更改范围将清空预览试填，试填不计入导出。</div>')+
     '<iframe sandbox="allow-scripts" title="评审预览" id="rvPreview"></iframe>');
   const frame=$('rvPreview');
   let html='',scope=null;
   function refresh(){
     scope=internal?null:supplierScope(notes,meta,allow);
     html=buildReport(notes,meta,internal,undefined,allow);
     frame.hidden=!html;
     frame.srcdoc=internal?html:(html?buildReport(notes,meta,false,location.origin,allow):'');
     $('rvDownload').disabled=!html;
     $('rvScopeCount').textContent=internal?'含内部数据，请勿转发':!html?'本次无可导出项。请核对下方范围，或返回修改记录。':
       '将导出 '+scope.entries.length+' / '+scope.marked+' 条勾选记录'+(!scope.meta.subject?.trim()?' · 未附图号和版次':'');
   }
   refresh();
   if(!internal){
     for(const box of $('dialogBody').querySelectorAll('[data-rv-allow]'))box.onchange=()=>{
       allow[box.dataset.rvAllow]=box.checked;refresh();
     };
     const receivePreview=e=>{
       if(e.source!==frame.contentWindow||e.origin!=='null'||!frame.isConnected||e.data?.schema!==feedbackSchema)return;
       try{
         matchFeedback(e.data,scope.entries);
         download(new Blob([JSON.stringify(e.data)],{type:'application/json'}),'技术澄清回复-'+e.data.date+'.json');
       }catch{notify('试填答复校验未通过')}
     };
     window.addEventListener('message',receivePreview);
     $('dialog').addEventListener('close',()=>window.removeEventListener('message',receivePreview),{once:true});
   }
   $('rvDownload').onclick=()=>{
     if(!html)return;
     const tag=internal?meta.subject||fileName():base.meta.subject;
     download(new Blob([html],{type:'text/html;charset=utf-8'}),label+(tag?.trim()?'-'+tag.trim().slice(0,80):'')+'.html');
   };
 }
 async function copyPng(){
   if(!app.model)return;
   if(!globalThis.ClipboardItem||!navigator.clipboard?.write){notify('当前环境不能复制图片，已改为保存 PNG');png();return}
   try{
    const job=screenshot(app,inspect,null,true,true).then(encodePng);
    job.catch(()=>{});
    await navigator.clipboard.write([new ClipboardItem({'image/png':job})]);
    notify('已复制视图与图上尺寸，可直接粘贴');
   }catch{notify('未能复制，请点相机保存 PNG')}
 }
 function png(){
   if(!app.model)return;
   const now=new Date(),pad=n=>String(n).padStart(2,'0');
   const name='当前视图-'+now.getFullYear()+pad(now.getMonth()+1)+pad(now.getDate())+'-'+pad(now.getHours())+pad(now.getMinutes())+pad(now.getSeconds());
   screenshot(app,inspect,null,true,true).then(encodePng).then(blob=>download(blob,name+'.png')).catch(e=>notify(e.message));
 }
 function csv(){
   const list=getSelected().length?getSelected():app.visible();
   const lines=[['序号','零件名称','装配路径','相同名称总数','X (mm)','Y (mm)','Z (mm)','当前显示','零件树编号'],...list.map(p=>[p.id+1,p.name,p.path.join(' / '),p.siblings.length,...p.size.toArray().map(x=>x.toFixed(4)),p.mesh.visible?'是':'否','#'+p.id])];
   download(new Blob(['\ufeff',lines.map(r=>r.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),'内部零件清单-'+fileName()+'.csv');
   notify('内部清单含装配路径、同名总数及所选件的显示状态，请勿直接外发。');
 }
 function deliver(type){
   if(type==='share')return shareDialog(getSelected(),notify);
   if(type==='light')return portableExport=openLightGlb({model:app.model,selection:getSelected(),visible:app.visible(),notify});
   if(type==='internal'||type==='supplier')return preview(type==='internal');
 }
 function exportMenu(anchor){
   if(!app.model)return;
   const items=getSelected();
   const csvTitle=items.length?(items.some(p=>!p.mesh.visible)?'所选零件清单 · 含隐藏选中件':'所选零件清单 · 含装配路径'):'可见零件清单 · 含装配路径';
   menu(anchor,['当前视图',['camera','保存视图与尺寸',png,'PNG'],['camera','复制视图与尺寸',copyPng,'图片'],'讲图与询价',['pin','供应商版预览',()=>deliver('supplier'),'HTML'],['calc','内部评审预览',()=>deliver('internal'),'HTML'],['cube','所选零件交互讲图',()=>deliver('share'),'3D HTML'],['layers','轻量模型 · 可重开量测',()=>deliver('light'),'GLB'],
   '内部资料',['pin','批注与历史底稿',()=>selectTool('history')],['tree',csvTitle,csv,'CSV'],
   ['save','保存评审底稿',save,'JSON'],['folder','载入评审底稿',()=>$('sessionInput').click()]]);
 }
 function pack(snapshot=false){const scope=app.model.config?.scope;
   const branch=scope?.stepBranch?{version:1,source:scope.source,picks:scope.picks}:undefined;
   return {schema:1,branch,scopeVersion:2,engine:app.model.engine||"legacy",binding:app.model.binding||null,offers:offers?.saveState(),press:press?.saveState(),coating:coating?.saveState(),bom:bom?.saveState(),sectionSources:cost.exportSources?.(),stockSources:cost.exportStocks?.(),cutlist:cutlist?.serialize(),groups:tree.saveState(),model:app.model.hash,scale:app.model.config.scale,detail:app.model.config.format==='STEP'&&!!app.model.config.detail,count:app.parts.length,notes,meta,view:getView(),inspect:inspect.saveState(),cost:cost.saveState({snapshot}),materials:materials.saveState()}}
 function save(){
   if(!app.model?.hash){notify('当前浏览器无法计算图纸指纹，无法保存底稿');return false}
   try{
     const data=new Blob([JSON.stringify(pack())],{type:'application/json'});
     if(data.size>100e6)throw Error('底稿超过 100 MB，请分批保存');
     download(data,fileName()+'-内部底稿.json');modified=false;initial=stamp();return true;
   }catch(e){notify(e.message);return false}
 }
 function apply(s){
   tree.restoreState(s.groups);materials.restoreState(s.materials);offers?.restoreState(s.offers);press?.restoreState(s.press,app.parts);coating?.restoreState(s.coating,app.parts);bom?.restoreState(s.bom);
   if(!cost.restoreState(s.cost,app.parts))throw Error('底稿中的工艺参数不完整');
   cost.importSources?.(s.sectionSources);
   cost.importStocks?.(s.stockSources,app.parts);cutlist?.restore(s.cutlist,app.parts);
   inspect.restoreState(s.inspect);restoreView(s.view);
   meta=s.meta;notes=s.notes;for(const n of notes)if(!n.token)rotateToken(n);draw();
 }
 function receive(data,owner){
   const matches=matchFeedback(data,notes);
   if(!matches.length)return notify('同样的答复已记录，本次未重复导入');
   if(matches.some(({index})=>(notes[index].feedback?.length||0)>=80))throw Error('单项答复已达 80 条，请另存底稿再整理');
   const origins=matches.map(({index})=>notes[index].token);
   dialog('核对供应商答复 · '+matches.length+' 项','<p>下方是文件中的自报信息，请核实来源和版本。导入只追加内部记录，保留原有问题和处理状态。不会自动发送或确认。</p>'+
     matches.map(({index,answer})=>'<div class="received"><strong>'+ (index+1)+' · '+esc(notes[index].parts)+'</strong><p>'+esc(notes[index].question)+'</p><pre>'+esc(answer)+'</pre></div>').join('')+
     '<div class="row"><button id="rvAddAnswers" class="primary">追加到内部底稿</button><button class="outlined" id="rvIgnore">取消</button></div>');
   $('rvIgnore').onclick=()=>$('dialog').close();
   $('rvAddAnswers').onclick=()=>{
     if(owner!==app.model||matches.some(({index},i)=>origins[i]!==notes[index]?.token))return;
     for(const {index,answer} of matches)(notes[index].feedback||=[]).push(answer);
     $('dialog').close();mark();selectTool('review');draw();
     const item=el.querySelectorAll('.rvCard')[matches[0].index],received=item?.querySelector('details');
     if(received){received.open=true;received.scrollIntoView({block:'nearest'})}
     notify('已追加答复 · 请核实后另行更新状态，并保存底稿');
   };
 }
 async function open(file,repliesOnly=false){
   if(!app.model?.hash)return notify('请先打开对应的原始图纸');
   try{
     if(repliesOnly&&file.size>8e6)throw Error('回复文件超过 8 MB，请核对文件类型');
     if(file.size>100e6)throw Error('底稿超过 100 MB');
     const owner=app.model,s=JSON.parse(await file.text());if(app.model!==owner)return;
     if(s?.schema==='caiheng.rfq.reply.v1')throw Error('这是报价回执。请打开原图与发询价时的底稿，进入比价，选对应组，再点“询价与回收”回收报价。');
     if(s?.schema===feedbackSchema){
       if(file.size>8e6)throw Error('回复文件超过 8 MB，请核对文件类型');
       return receive(s,owner);
     }
     if(repliesOnly)throw Error('请选择澄清单生成的供方答复 JSON');
     const old=pack(true);
     if(s?.schema===1&&s.branch&&s.model!==old.model)throw Error('该底稿对应 STEP 局部范围。点“更多图纸 → STEP 按需打开”，选择相同原图，用“按底稿勾选”恢复范围，再载入底稿。');
     if(s?.schema===1&&s.model===old.model&&(s.engine||'legacy')!==old.engine){
       const advice=s.engine==='occt79.2'?'自动加速':s.engine==='js.p1'?'浏览器并行':'旧版兼容';
       throw Error('底稿所用的零件顺序不同。请点图纸名，选择“'+advice+'”并重新打开，再载入底稿。');
     }
     if(s?.schema!==1||old.model!==s.model||(old.binding||s.binding)&&s.binding!==old.binding||s.scale!==old.scale||s.detail!==old.detail||s.count!==old.count)throw Error('底稿与当前图纸、单位或精细设置不匹配。请先打开相同版本的原图。');
     if(!short(s.meta?.subject)||!short(s.meta?.batch)||!Array.isArray(s.notes)||s.notes.length>300||!validView(s.view,s.count)||!s.notes.every(n=>validNote(n,s.count)))throw Error('底稿记录格式不正确');
     const proceed=()=>{
       if(owner!==app.model)return;
       try{apply(s);modified=false;initial=stamp();selectTool('review');notify('评审底稿已恢复')}
       catch(e){apply(old);notify('无法恢复底稿，已保留原有记录')}
     };
     const tokens=s.notes.map(n=>n.token).filter(Boolean);
     if(tokens.length!==new Set(tokens).size)throw Error('底稿中的问题编号重复，请核对文件');
     if(s.scopeVersion!==2)for(const n of s.notes)n.share=false;
     if(dirty()){
       dialog('载入将替换当前记录','<button class="primary" id="rvLoad">继续载入</button>　<button class="outlined" id="rvBackup">保存当前底稿再载入</button>');
       $('rvLoad').onclick=()=>{$('dialog').close();proceed()};$('rvBackup').onclick=()=>{if(save()){$('dialog').close();proceed()}};
     }else proceed();
   }catch(e){notify(e instanceof SyntaxError?'无法识别 JSON 文件':e.message)}
 }
 $('sessionInput').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)open(f)};
 window.addEventListener('beforeunload',e=>{if(dirty()){e.preventDefault();e.returnValue=''}});
 for(const area of [$('cost'),$('panel-section'),$('panel-measure')])area.addEventListener('input',mark);
 $('cost').addEventListener('click',e=>{if(e.target.closest('[data-axis],[data-scenario],[data-action="clear"]'))mark()});
 return {update,reset,selectionChanged,toolChanged:t=>$('reviewBtn').classList.toggle('active',t==='note'),place,capture,png,copyPng,exportMenu,deliver,dirty,mark,save,open};
}
