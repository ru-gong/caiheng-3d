// This document is a local snapshot. It has no network, CAD payload or price feed.
// Keep data in a non-executable block. Insert every untrusted string as text.
function ledgerView(){
 'use strict';
 const data=JSON.parse(document.getElementById('data').textContent);
 const $=id=>document.getElementById(id),format=x=>x.toLocaleString('zh-CN');
 const node=(type,text,cls)=>{const e=document.createElement(type);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e};
 const rows=data.rows,active='aria-pressed';
 $('source').textContent=data.source;
 $('scope').textContent=data.range;
 const part=r=>r[0].startsWith('未转')||r[0].startsWith('可转');
 const dim=v=>v==null||v===''?'—':Number.isFinite(+v)?String(Math.round(+v*1000)/1000):v;
 const size=r=>r.slice(4,7).map(dim).join(' × ');
 const buckets=[
   ['全部','含待核引用',()=>true],['待补几何','原件未转主图',r=>r[0].startsWith('未转')],
   ['三轴可参考','未转但外形可核',r=>r[0]==='未转 · 三轴参考'],['材料待核','未读到明确牌号',r=>part(r)&&!r[7]],
   ['疑似同位','查装机数量',r=>r[17]>0||r[19]?.includes('同位')],['未展开或待核','确认实际引用',r=>!part(r)&&r[0]!=='装配层级']
 ];
 const meta=rows.map((r,i)=>({i,r,text:[r[0],r[1],r[2],r[7],r[8],r[9],r[10],r[11],r[19],'#'+r[3]].join(' ').normalize('NFKC').toLowerCase()}));
 let group=0,page=0,chosen=null,list=[],filters=[],per=48;
 const topic=$('topic');
 for(const kind of new Set(rows.map(r=>r[0]))){const op=node('option',kind);op.value=kind;topic.append(op)}
 const labels=[['保存外形 · 局部 X × Y × Z / mm',r=>r.slice(4,7).map(x=>x==null||x===''?'—':x).join(' × ')],
 ['外形证据',r=>r[12]],['相符轴边线 / 标准网格单侧最大差 · mm',r=>r.slice(13,15).map(v=>v==null||v===''?'—':v).join(' / ')],
 ['原件材料字段 · 待确认',r=>r[7]||'请补牌号及供应状态'],['材料依据',r=>r[10]],['成对圆轮廓 · 不可当作孔数',r=>r[11]],
 ['引用 / 可转 / 同位剔除 / 其余未转',r=>r.slice(15,19).join(' / ')],['未转原因',r=>r[9]],['引用与版本风险',r=>r[19]],['使用限制',r=>r[20]]];
 function inspect(entry,focus=false){
   if(!entry)return;
   const {r,i}=entry;chosen=i;
   $('num').textContent=r[0]+'　·　首个节点 #'+r[3];
   $('name').textContent=r[1];$('question').textContent=r[8]||'先确认供货范围、版本和数量。';
   $('facts').replaceChildren();
   for(const [label,read] of labels){
     const x=read(r);if(x==null||x==='')continue;
     $('facts').append(node('dt',label),node('dd',x));
   }
   for(const tr of $('items').children)tr.setAttribute('aria-selected',String(Number(tr.dataset.i)===chosen));
   $('detail').scrollTop=0;
   if(focus&&window.innerWidth<850)$('detail').scrollIntoView({block:'start'});
 }
 function render(){
   const n=list.length,range=list.slice(page*per,(page+1)*per);
   $('prev').disabled=page===0;$('next').disabled=(page+1)*per>=n;
   $('count').textContent=n?'第 '+format(page*per+1)+'–'+format(page*per+range.length)+' 行，共 '+format(n)+' 行':'没有匹配记录';
   $('items').replaceChildren();$('detail').hidden=!n;$('none').hidden=n>0;
   for(const entry of range){
     const {r,i}=entry;
     const tr=node('tr');tr.dataset.i=String(i);
     const td=node('td'),btn=node('button',r[1],'name');
     td.append(btn,node('small','#'+r[3]+'　'+r[0],part(r)&&r[16]?'ok':'alert'));
     const dims=node('td',size(r));dims.append(node('small',r[7]||(!part(r)?'查原件关系':'材料待确认')));
     const qty=node('td',format(r[15]));qty.append(node('small',format(r[16])+' 可转'));
     tr.append(td,dims,qty);tr.onclick=()=>inspect(entry,true);$('items').append(tr);
   }
   inspect(range.find(x=>x.i===chosen)||range[0]);
   $('deck').scrollTop=0;
 }
 function query(){
   const keys=$('search').value.normalize('NFKC').trim().toLowerCase().split(/\s+/).filter(Boolean);
   const order=$('order').value;
   list=meta.filter(({r,text})=>buckets[group][2](r)&&(!topic.value||topic.value===r[0])&&keys.every(k=>text.includes(k)));
   if(order==='count')list.sort((a,b)=>b.r[15]-a.r[15]||a.i-b.i);
   if(order==='id')list.sort((a,b)=>a.r[3]-b.r[3]||a.i-b.i);
   if(order==='size')list.sort((a,b)=>Math.max(...b.r.slice(4,7).map(Number))-Math.max(...a.r.slice(4,7).map(Number))||a.i-b.i);
   filters.forEach((b,i)=>b.setAttribute(active,String(group===i)));
   page=0;chosen=null;render();
 }
 buckets.forEach(([title,hint,fn],i)=>{
   const b=node('button',title);b.append(node('b',format(rows.filter(fn).length)),node('small',hint));
   b.onclick=()=>{group=i;topic.value='';query()};filters.push(b);$('cards').append(b);
 });
 let timer;
 $('search').oninput=()=>{clearTimeout(timer);timer=setTimeout(query,90)};
 topic.onchange=$('order').onchange=query;
 $('reset').onclick=()=>{group=0;topic.value='';$('order').value='';$('search').value='';query()};
 $('prev').onclick=()=>{if(page>0){page--;render()}};
 $('next').onclick=()=>{if((page+1)*per<list.length){page++;render()}};
 $('print').onclick=()=>window.print();
 query();
}
const style='*{box-sizing:border-box}body{margin:0;background:#f3f6f7;color:#213947;font:14px/1.65 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}main{max-width:1480px;margin:auto;padding:18px 26px}button,input,select{font:inherit;color:inherit;padding:6px 10px;border:1px solid #cfdbdf;border-radius:7px;background:white;cursor:pointer}button:hover{color:#096a61;border-color:#329080}button:disabled{opacity:.45;cursor:default}button:focus-visible,input:focus,select:focus{outline:2px solid #219985}header,.row,footer,.controls{display:flex;gap:10px;align-items:center}header{justify-content:space-between}header small{font-weight:600;color:#066e64}h1{font-size:23px;margin:1px 0;line-height:1.45}h2{font-size:18px;margin:4px 0 16px}#source{margin-left:12px;font-weight:500;word-break:break-all;font-size:16px;color:#455e69}p{margin:6px 0;overflow-wrap:anywhere}#scope{font-size:13px;color:#546974}#cards{display:grid;grid-template-columns:repeat(6,1fr);gap:8px;margin:13px 0}#cards button{text-align:left;padding:9px 15px;line-height:1.45}#cards b{display:block;font-size:21px}small{display:block;color:#5c717e;font-size:12px}#cards button[aria-pressed=true]{background:#173c4d;color:white;border-color:#173c4d}#cards button[aria-pressed=true] small{color:#b8d5df}.controls{margin:12px 0;flex-wrap:wrap}.controls input{flex:1;cursor:text;min-width:210px}article{display:grid;grid-template-columns:1.8fr minmax(310px,1fr);gap:13px}section,aside{border:1px solid #d7e1e5;background:white;border-radius:10px;min-width:0}section{overflow:hidden;display:flex;flex-direction:column}#deck,aside{height:clamp(355px,calc(100vh - 405px),960px);overflow:auto}aside{height:clamp(406px,calc(100vh - 354px),1011px);padding:18px 21px;overflow-wrap:anywhere}table{width:100%;text-align:left;border-collapse:separate;border-spacing:0;table-layout:fixed}th{position:sticky;top:0;background:#eef3f5;color:#526b77;font-size:12px}th,td{padding:9px 14px;border-bottom:1px solid #e3ebee}th:first-child{width:44%}th:last-child{width:18%}td{overflow-wrap:anywhere}tr{cursor:pointer}tbody tr:hover td{background:#f6faf9}tr[aria-selected=true] td{background:#e5f4ef}tr[aria-selected=true] td:first-child{box-shadow:inset 3px 0 #078476}.name{border:0;background:transparent;display:block;padding:0;text-align:left;font-weight:620;overflow-wrap:anywhere}.ok,#num{color:#007061}.alert{color:#9e5817}#question{background:#fff5e6;color:#7a4e16;padding:12px;border-radius:6px}dt{margin-top:12px;font-size:12px;color:#55707c}dd{margin:2px 0}footer{padding:6px 12px;border-top:1px solid #dfebef;margin-top:auto}footer span{margin-right:auto}#none{text-align:center;padding:32px}.warn{font-size:12px;color:#74562e;margin-top:12px} [hidden]{display:none!important}@media(max-width:850px){main{padding:12px}#cards{grid-template-columns:repeat(3,1fr)}#cards button{padding:8px}article{display:block}aside{height:auto;margin-top:12px}#source{display:block;margin:0}th,td{padding:8px;font-size:12px}}@media print{body{background:white}#cards,.controls,section,header button{display:none}article{display:block}aside{border:0;padding:16px 0;height:auto;overflow:visible}}';
export function ledgerHtml({source,range,rows}){
 if(!Array.isArray(rows)||!rows.length||rows.some(r=>r.length!==22||typeof r[0]!=='string'||!r.slice(15,19).every(x=>Number.isSafeInteger(x)&&x>=0)||r[15]!==r[16]+r[17]+r[18]))throw Error('未能核对清单行，请改用明细 CSV。');
 const payload=JSON.stringify({source,range,rows}).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');
 return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><meta name="viewport" content="width=device-width,initial-scale=1"><title>原件询价核对 · 仅内部</title><style>'+style+'</style></head><body><main>'+
  '<header><div><small>采衡 3D　/　Creo　·　仅内部</small><h1>原件询价核对<span id="source"></span></h1></div><button id="print">打印当前明细</button></header><p id="scope"></p><div id="cards" aria-label="按整表记录筛选"></div>'+
  '<div class="controls"><input type="search" placeholder="原件名、材料、风险或 #节点" aria-label="搜索原件" id="search"><select aria-label="核对分组" id="topic"><option value="">全部分组</option></select>'+
  '<select aria-label="排序" id="order"><option value="">按核对分组</option><option value="count">引用多的在前</option><option value="size">已知长边在前</option><option value="id">按首个节点</option></select><button id="reset">清空筛选</button></div>'+
  '<article><section><div id="deck"><table><thead><tr><th>原件 / 核对状态</th><th>局部 XYZ · mm / 材料</th><th>引用处数</th></tr></thead><tbody id="items"></tbody></table><p id="none" hidden>没有符合条件的记录，可清空筛选。</p></div><footer><span id="count"></span><button id="prev">上页</button><button id="next">下页</button></footer></section>'+
  '<aside id="detail"><small id="num"></small><h2 id="name"></h2><b>询价前请核实</b><p id="question"></p><dl id="facts"></dl></aside></article><p class="warn">各筛选项可重叠，数量按整表行统计。页面含内部原件名和审查信息。局部外形仅用于识别，不用于下料或计重。筛选不会删去文件里的其他记录。</p>'+
  '<noscript>请用支持 JavaScript 的离线浏览器查看，或从原件窗口导出 CSV。</noscript></main><script type="application/json" id="data">'+payload+'</script><script>('+ledgerView.toString()+')();</script></body></html>';
}

