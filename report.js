import {feedbackBlocks} from './feedback.js';
import {esc} from './ui.js';
export const topics={
 '图纸与询价边界':'请核对图号、版本和材料牌号，按样件及量产阶梯数量分别报价。列出 MOQ、含税口径、包装、运费、交期和报价有效期。',
 '尺寸与装配':'请在图上标明基准、关键公差和配合间隙，说明检具、量测位置及首件报告的提交方式。',
 '外观与表面':'请确认外观面分级、纹理方向、膜厚、挂点和色差限度，提供同批工艺样板及判定条件。',
 '型材与机加工':'请提供毛料截面、实测米重、定尺与切损，标明装夹面、加工余量及形位变形控制措施。',
 '模具与成型':'请提供分型方向、穴数、含流道的总投影和压力依据。标出浇口、顶针、滑块及可能缩水或变形的位置。',
 '质量与验证':'请说明风险产生位置、预防措施、检测方法、抽检频次、判定标准和验证样本。列出未关闭事项及负责人。',
 '报价拆分':'请分列净重、投料与回收、单机周期、二次加工、表面处理、包装及检验。一次性费用单列模具、工装、检具和摊销条件。',
 '其他':''
};
export const states=['待确认','关键风险','已确认'];
export function csvCell(v){
 let s=String(v??'').replace(/[\r\n]/g,' ');
 if(/^\s*[=+\-@\t]/.test(s))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
}
// The review snapshot may contain figures calculated for several selected parts.
// Omitting only a hidden part's label would still disclose its contribution to
// those figures. Keep the entire mixed record out until explicitly included.
export function hasHiddenSelection(note){
 const v=note.view;
 if(v?.isolate===true||!v?.hidden?.length||!v?.selected?.length)return false;
 const hidden=new Set(v.hidden);
 return v.selected.some(id=>hidden.has(id));
}
function fileText(text,modelName){
 if(typeof text!=='string'||!text.trim())return false;
 return (!!modelName&&text.trim()===modelName.trim())||
   /\.(?:stp|step|glb|prt|asm)(?:\.\d+)?(?![a-z0-9_])|(?:[a-z]:[\\/]|\\\\|\/(?:Users|Volumes|home|private|tmp)\/)/i.test(text);
}
export function supplierScope(notes,meta,allow={}){
 const entries=[],hidden=[],files=[],reply=[],source=[];
 const exposed={subject:meta.subject,batch:meta.batch};
 for(const key of ['subject','batch']){
   if(!fileText(meta[key],allow.modelName))continue;
   source.push(key);
   if(allow.source!==true)exposed[key]='';
 }
 let marked=0;
 notes.forEach((n,i)=>{
   if(n.share!==true)return;
   marked++;
   const hasHidden=hasHiddenSelection(n);
   const hasFiles=fileText(n.parts,allow.modelName)||fileText(n.question)||
     [n.measure,n.shape].some(rows=>rows.some(row=>row.some(v=>fileText(v))));
   if(hasHidden)hidden.push(i+1);
   if(hasFiles)files.push(i+1);
   if(n.reply?.trim())reply.push(i+1);
   if((hasHidden&&allow.hidden!==true)||(hasFiles&&allow.files!==true))return;
   entries.push(allow.reply===true?n:{...n,reply:''});
 });
 return {entries,meta:exposed,marked,hidden,files,reply,source};
}
export function buildReport(notes,meta,internal,previewOrigin,allow={}){
 const scope=internal?{entries:notes,meta}:supplierScope(notes,meta,allow);
 const {entries}=scope;
 meta=scope.meta;
 if(!entries.length)return '';
 const title=internal?'采购工程评审 · 内部':'图纸技术澄清单';
 const feedback=internal?null:feedbackBlocks(entries,meta,previewOrigin);
 const policy=feedback?.nonce&&/^[a-zA-Z0-9]+$/.test(feedback.nonce)?"script-src 'nonce-"+feedback.nonce+"'; ":"";
 const table=rows=>rows.length?'<table>'+rows.map(([a,b])=>'<tr><th>'+esc(a)+'</th><td>'+esc(b)+'</td></tr>').join('')+'</table>':'';
 const intro=internal?'内部试算含未确认参数。材料、损耗、良率、费用边界和税费需分别核对。':'请逐项回复可行性、偏差、对价格和交期的影响，附依据及建议方案。变更须经双方书面确认。';
 return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; '+policy+'base-uri \'none\'; form-action \'none\'"><title>'+title+'</title><style>'+
 'body{max-width:1040px;margin:auto;padding:4vw;font:15px/1.65 system-ui,"Microsoft YaHei",sans-serif;color:#172b3b;overflow-wrap:anywhere}header{border-top:5px solid #087c72;padding-top:18px}small,header b{color:#087c72}h1{font-size:29px;margin:3px 0}h2{font-size:21px;margin:7px 0}h3{font-size:16px;margin:8px 0}p{white-space:pre-wrap;margin:10px 0}section{border-top:1px solid #bdcdd1;margin-top:24px;padding-top:20px}figure{margin:0}img{width:100%;max-height:520px;object-fit:contain;border-radius:9px;background:#f3f6f8}article{display:grid;grid-template-columns:1fr 1fr;gap:24px}th,td{border-bottom:1px solid #e2e9ed;padding:6px 4px;text-align:left;vertical-align:top}th{font-weight:450;width:43%;color:#516571}table{width:100%;border-collapse:collapse;font-size:13px}em{color:#ab4b25;font-style:normal}aside{background:#edf7f4;padding:12px;border-left:3px solid #087c72;margin:16px 0}footer{font-size:12px;margin-top:20px;color:#526578}h2,aside,tr,img{break-inside:avoid}@media(max-width:650px){article{display:block}}@media print{body{padding:0;font-size:12px}section+section{break-before:page}table{font-size:11px}img{max-height:360px}aside{border:1px solid #90b7b2}}'+
 (feedback?.style||'')+'</style><header><b>采衡 3D　/　'+entries.length+' 项　·　'+new Date().toLocaleDateString('zh-CN')+'</b><h1>'+title+'</h1><h3>'+esc(meta.subject)+'</h3><p>'+esc(meta.batch)+'</p><p>'+intro+'</p></header>'+(feedback?.header||'')+
 entries.map((n,i)=>'<section><small>'+String(i+1).padStart(2,'0')+'　/　'+esc(n.category)+'　·　'+esc(n.status)+(internal?(n.share?'　·　可对外':'　·　仅内部'):'')+'</small><h2>'+esc(n.parts)+'</h2><aside><p>'+esc(n.question)+'</p>'+(n.reply?'<p>已记录的反馈　'+esc(n.reply)+'</p>':'')+'</aside><article><figure>'+
 (n.picture&&/^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(n.picture)?'<img alt="评审视图" src="'+n.picture+'">':'')+
 (n.measure.length?'<h3>尺寸与剖切</h3>'+table(n.measure):'')+'</figure><div>'+ (n.shape.length?'<h3>几何与工艺假设</h3>'+table(n.shape):'')+
 (internal&&n.money.length?'<h3>内部核价</h3>'+table(n.money):'')+(internal?n.warnings.map(r=>'<p><em>'+esc(r)+'</em></p>').join(''):'')+
 '</div></article>'+(internal?(n.feedback||[]).map(text=>'<aside><b>收到的供方答复 · 待内部核实</b><p>'+esc(text)+'</p></aside>').join(''):(feedback?.sections?.[i]||'<p>回复人及日期　________________　　证据编号　________________</p>'))+'</section>').join('')+(feedback?.tail||'')+
 '<footer>长度单位为 mm。尺寸、体积和投影基于显示网格或标注的手填数据，重量按所列密度估算。切面和爆炸视图只说明位置。吨位为锁模力初筛，须复核实际排布、压力和机台能力。请以双方确认的受控图纸、技术协议和签样为准。</footer></html>';
}
