import {$,esc,fmt,dialog} from './ui.js';

export function matchRecords(parts,records){
 if(parts.length!==records?.length)return false;
 return parts.every((p,i)=>{
  const r=records[i];
  return r&&p.id===i&&i===r.id&&p.raw===r.raw&&JSON.stringify(p.path)===JSON.stringify(r.path)&&
    Array.isArray(r.matrix)&&r.matrix.length===16&&r.matrix.every((v,j)=>Number.isFinite(v)&&Math.abs(v-p.matrix.elements[j])<=1e-4+1e-6*Math.abs(v))&&
    r.triangles===p.tris;
 });
}

// Scope and warnings come only from the active import, never from part names.
export function occurrenceWarning(p){
 const c=p.cad;
 if(c?.scopeProblem)return c.scopeProblem;
 if(c?.missing)return '存在缺面';
 if(c?.kind==='surface')return '曲面，需核对闭合性';
 if(c?.original!=null&&c.faces!=null&&c.original!==c.faces)return '导入前后面数不一致';
 if(!c||c.kind!=='solid')return '仅有网格，实体待核';
 return '';
}
export function sourceBadge(p){
 const msg=occurrenceWarning(p);
 const path=[...p.path,p.raw||p.name].filter(Boolean).join(' / ');
 return '<details class="as-badge'+(msg?' as-alert':'')+'"><summary>'+
  esc(msg||'实体记录')+' · '+fmt(p.tris,0)+' 个三角面</summary>'+esc(path)+'</details>';
}

export function showAssembly(model,locate,zoom){
 if(!model?.parts.length)return;
 const {config,parts}=model;
 const partial=config.scope||model.skipped;
 dialog('装配清单与定位',
  '<div class="as-head"><strong>'+esc(config.name)+'</strong> · '+esc(config.format)+
  '<br>已载入 '+fmt(parts.length,0)+' 个位置'+(partial?' · 仅统计已载入范围':'')+
  (model.skipped?' · 未显示 '+fmt(model.skipped,0)+' 个空网格':'')+'</div>'+
  '<div class="as-filter"><select id="asSelect" aria-label="核对类型">'+
  '<option value="all">全部位置</option><option value="review">需要核对</option>'+
  '<option value="selected">已选位置</option><option value="hidden">当前不可见</option>'+
  '<option value="repeated">同名多件</option></select>'+
  '<input id="asFilter" type="search" aria-label="在清单内搜索" placeholder="名称、别名、路径或 #编号"></div>'+
  '<div id="asList"></div><div class="row"><button class="outlined" id="asPrev">上一页</button>'+
  '<span id="asCount" role="status"></span><button class="outlined" id="asNext">下一页</button></div>'+
  '<p class="muted">点击名称在原位置放大。网格和实体记录反映本次导入范围，数量请与受控 BOM 核对。</p>');
 const search=$('asFilter'),which=$('asSelect'),rows=$('asList');
 let page=0,items=parts;
 const size=80;
 function render(){
  const from=page*size,to=Math.min(items.length,from+size);
  $('asPrev').disabled=page===0;
  $('asNext').disabled=to===items.length;
  $('asCount').textContent=items.length?(from+1)+'–'+to+' / '+items.length:'无匹配项';
  rows.innerHTML=items.slice(from,to).map(p=>{
   const warning=occurrenceWarning(p);
   return '<div class="as-entry"><div><button data-locate="'+p.id+'">#'+p.id+'　'+
    esc(p.alias?p.alias+' · '+p.name:p.name)+'</button><button class="outlined" data-solo="'+p.id+
    '">单独看</button></div><small>'+esc(p.path.join(' / '))+'</small>'+
    '<div class="'+(warning?'as-alert':'')+'">'+esc(warning||'实体记录')+
    ' · '+fmt(p.tris,0)+' 个三角面'+(p.mesh.visible?'':' · 不可见')+'</div></div>';
  }).join('');
  rows.scrollTop=0;
 }
 function filter(){
  const q=search.value.trim().toLowerCase();
  items=parts.filter(p=>{
   if(which.value==='review'&&!occurrenceWarning(p))return false;
   if(which.value==='selected'&&!p.selected)return false;
   if(which.value==='hidden'&&p.mesh.visible)return false;
   if(which.value==='repeated'&&!(p.siblings?.length>1))return false;
   if(!q)return true;
   if(/^#\d+$/.test(q))return p.id===Number(q.slice(1));
   return [p.name,p.raw,p.alias,p.buy,...p.path].join(' ').toLowerCase().includes(q);
  });
  page=0;render();
 }
 $('asPrev').onclick=()=>{page--;render()};
 $('asNext').onclick=()=>{page++;render()};
 which.onchange=search.oninput=filter;
 rows.onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  const p=parts[Number(b.dataset.solo??b.dataset.locate)];if(!p)return;
  $('dialog').close();
  if(b.dataset.solo!=null)zoom([p]);else locate([p]);
 };
 render();
}
