import {sourceBadge} from './assembly-file.js';
import {esc,icon,fmt} from './ui.js';
import {bounds} from './model.js';
import {pickShortcuts} from './quick-parts.js';

function action(id,label,glyph='',cls='',title=''){
 return `<button type="button" class="${cls}" data-go="${esc(id)}" title="${esc(title||label)}">${glyph?icon(glyph):''}${esc(label)}</button>`;
}
const clean=name=>String(name||'').replace(/\.(asm|prt)(\.\d+)?$/i,'');
const dot=p=>`<i class="rd-chip" style="background:#${p.displayColor.getHexString()}"></i>`;
function section(label,body,aside=''){
 return `<section class="rd-block"><h3>${label}${aside}</h3>${body}</section>`;
}
const mm=x=>x>0&&x<.001?'＜0.001':fmt(x,3);
export function readPanel(el,{act,highlight}){
 let m,chosen,actions,mode='module',over=null,track=[],scope=null;
 function link(k,items){actions.set(String(k),items);return k}
 function row(items,label,sub,group=false,alias='',node=null){
  if(!items?.length)return '';
  const k=link('set'+actions.size,{items,node}),p=items[0];
  return `<div class="rd-target" data-hover="${k}"><button data-go="${k}" title="单独查看 · ${esc(label)}">${group?icon('folder'):dot(p)}<span>${esc(alias||label)}</span><small>${esc(sub)}</small>${icon('right')}</button></div>`;
 }
 function modules(model){
  let branches=model.parts[0]?.node?.parent;
  while(branches?.parent)branches=branches.parent;
  let i=0;
  while(branches?.children?.length===1&&branches.children[0].children&&++i<200)branches=branches.children[0];
  const groups=(scope||branches)?.children||[];
  const aggregate=groups.some(g=>g.children)&&groups.length>1;
  const use=mode==='module'&&aggregate;
  const targets=use?groups.slice().sort((a,b)=>b.items.length-a.items.length):
    pickShortcuts((scope?.items||model.parts).slice().sort((a,b)=>b.radius-a.radius),mode==='count');
  const render=g=>{
   if(use&&g.children){
    const name=g.name+(g.ordinal?' #'+g.ordinal:'');
    return row(g.items,name,g.items.length+' 件',true,clean(name),g);
   }
   const p=use?g.part:g;
   const byCount=!use&&mode==='count';
   return row(byCount?p.siblings:[p],p.name,byCount?p.siblings.length+' 件':mm(Math.max(...p.size.toArray()))+' mm',false,p.alias||clean(p.name));
  };
  const opts=(aggregate?[['module','装配']]:[]).concat([['size','大件'],['count','同名']]);
  const pick=opts.map(([k,label])=>action('@'+k,label,'',(use?k==='module':mode==='count'?k==='count':k==='size')?'active':'')).join('');
  return section('快速定位',targets.slice(0,6).map(render).join('')+(targets.length>6?`<details><summary>另外 ${targets.length-6} 项</summary>${targets.slice(6,42).map(render).join('')}${targets.length>42?action('search','在树中搜索全部','search'):''}</details>`:''),`<div class="rd-group">${pick}</div>`);
 }
 function route(p){
  const chain=[];
  for(let n=p.node?.parent;n?.parent;n=n.parent)chain.unshift(n);
  if(!chain.length&&!p.siblings?.length)return '';
  const html=chain.map(n=>row(n.items,n.name+(n.ordinal?' #'+n.ordinal:''),n.items.length+' 件',true,clean(n.name)+(n.ordinal?' #'+n.ordinal:''),n)).join('');
  return html||p.siblings.length>1?section('所在装配',html+(p.siblings.length>1?row(p.siblings,'全部同名件',p.siblings.length+' 件'):''),action('tree','回到树','tree','rd-more')):'';
 }
 function selection(items,active,isolate,ghost){
  const n=items.length,p=active||items[n-1],many=n>1,hidden=items.filter(p=>!p.mesh.visible).length;
  const title=many?'已选 '+fmt(n,0)+' 个零件':p.alias||p.name;
  const meta=many?(new Set(items.map(x=>x.type))).size+' 种名称':'#'+p.id+'　'+(p.alias?p.name:p.path.at(-1)||'当前零件');
  return `<section class="rd-head"><div class="rd-meta">${!many?dot(p):''}<span title="${esc(meta)}">${esc(meta)}</span>${action('clear','清空','','rd-more')}</div>
    <h2>${esc(title)}</h2>${!many?sourceBadge(p):''}
    <div class="rd-line">${action('toggle',isolate?'返回原视图':'单独看',isolate?'back':'focus','primary','隔离选择或恢复原视图　F')}${action('here','原位放大','zoomRect','outlined','放大并透视周边　D')}${action(hidden?'reveal':'hide',hidden?'显示':'隐藏',hidden?'eye':'hide','outlined')}</div>
    ${hidden?`<small>已选含 ${hidden} 个隐藏件，尺寸按所选全部原位计算。</small>`:''}
    ${ghost?`<div class="rd-ghost">周边已淡化 ${action('ghost','恢复着色','','rd-more')}</div>`:''}
    </section>`;
 }
 function overview(){
  if(scope)return `<section class="rd-head"><div class="rd-meta"><span>局部装配 · ${scope.items.length} 件</span>${action('up','返回上级','back','rd-more')}</div><h2>${esc(scope.name)}</h2>
   <div class="rd-line">${action('localAll','选择本组','check','outlined')}${action('through','穿透选取','layers','outlined')}${action('explode','爆炸','explode','outlined')}</div></section>`;
  const limited=m.config.scope;
  return `<section class="rd-head"><div class="rd-meta"><span>${esc(m.config.format)}　·　${fmt(m.parts.length,0)} 项</span>${action('file','图纸详情','info','rd-more')}</div>
    <h2>${esc(m.config.name)}</h2>
    <div class="rd-line">${action('original','装配清单','list','outlined')}${action('walks','快速检查','check','outlined')}</div>
    ${limited||m.skipped||m.inventory?.open||m.inventory?.surfaces?action('file','核对载入范围','warning','rd-notice'):''}</section>`;
 }
 function extent(range,n,boxOn,exploded){
  if(!range.length)return section('当前无可见件',action('show','显示全部','eye','outlined'));
  const full=range.length===(scope?.items.length||m.parts.length);
  const title=n?'所选':!full?'可见 '+range.length+' 件':scope?'本组':m.config.scope||m.skipped?'已载入范围':'整图';
  const box=bounds(range,true);
  const lengths=['x','y','z'].map(k=>box.max[k]-box.min[k]);
  return section(title+'外形 <small>mm</small>',
   `<div class="rd-kpis">${lengths.map((x,k)=>`<button data-go="cut${k}" title="沿 ${'XYZ'[k]} 轴剖切"><i>${'XYZ'[k]}</i><b>${mm(x)}</b></button>`).join('')}</div>
   ${exploded?'<div class="rd-alert">包络和尺寸按装配原位，未计爆炸位移。</div>':''}
   <div class="rd-stat"><span>包络体积</span><b>${mm(lengths.reduce((a,b)=>a*b)/1000)} cm³</b></div>
   <div data-physical></div>`,
   action('box',boxOn?'关闭包络':'显示包络','box','rd-more'));
 }
 function checks(n,options){
  const a=[['m.smart','智能测量','ruler'],['section','剖切查看','section']];
  if(n===2)a.unshift(['gap','两件最短距离','fit']);
  if(n)a.push(['m.thickness','壁厚','edges'],['m.centers','圆心距','dot']);
  if(!n)a.push(['through','穿透选取','layers'],['revision','改版核对','revision']);
  if(options.exact)a.push(['properties','核原件','check']);
  if(n===1)a.push(['near','找相邻件','layers'],['mark','挂点检查','pin']);
  return section('常用检查',`<div class="rd-grid">${a.map(([k,t,i])=>action(k,t,i,'outlined')).join('')}</div>`);
 }
 function nearbyBranches(){
  if(!m.config.scope?.stepBranch||!m.config.wholeFile)return '';
  const nav=m.config.stepNav;
  const flip=(where,k,iconKey)=>nav?.[where]==null?'':action(k,where==='previous'?'上一个':'下一个',iconKey,'rd-alt',nav[where]);
  return '<div class="rd-next">'+action('stepChange','重新选读','tree','rd-more')+
    (nav?'<span>'+(nav.index+1)+' / '+nav.length+'</span>'+flip('previous','stepPrevious','left')+flip('next','stepNext','right'):'')+'</div>';
 }
 function update({model,list,range,active,app,boxOn,exact,branch}){
  if(!model)return;
  if(m!==model||scope!==branch)mode='module';scope=branch;
  if(over){highlight(null);over=null}
  m=model;chosen=list;actions=new Map();track=list;
  const n=list.length,selected=n?selection(list,active,app.isolate,app.ghost):overview();
  const set=n>1?section('逐件查看',list.slice(0,6).map(p=>row([p],p.name,mm(Math.max(...p.size.toArray()))+' mm')).join(''),action('selected','全部 '+n+' 件','','rd-more')):'';
  el.innerHTML=nearbyBranches()+selected+extent(range,n,boxOn,app.explode||app.expTween)+(!n?modules(model):'')+
    checks(n,{exact})+set+(n===1?route(list[0]):'')+
    (!n?'<p class="rd-help">双击放大单件，勾选多件后按 F 一起看。按住 Alt 点选可穿透外壳。</p>':'');
 }
 function physical(snapshot,items){
  const target=el.querySelector('[data-physical]');
  if(!target||!items.length||items.length!==track.length||items.some((p,i)=>p!==track[i]))return;
  const {g,basis,waiting,message}=snapshot;
  if(!g){
   target.innerHTML=waiting?'<small>核对几何中…</small>':message?`<small>${esc(message)}</small>`:'';
   return;
  }
  const hint=g.invalid?Object.keys(g.issues).join('、')||'体积待核':g.pending?'体积计算中':basis;
  target.innerHTML=`<div class="rd-stat"><span>网格表面积</span><b>${mm(g.area/100)} cm²</b></div>
    <div class="rd-stat"><span>${items.length>1?'体积合计':'净体积'}</span><b>${g.volume!=null?mm(g.volume/1000)+' cm³':'待核对'}</b></div>
    <div class="rd-evidence">${esc(hint)}${items.length>1?' · 逐件相加，未扣重叠':''}${g.coLocated?' · 疑似同位 '+g.coLocated+' 项':''}</div>`;
 }
 el.onclick=e=>{
  const k=e.target.closest('[data-go]')?.dataset.go;
  if(!k)return;
  if(k.startsWith('@')){mode=k.slice(1);act('refresh');return}
  const row=actions.get(k);
  if(row?.node)act('branch',row.node);
  else if(row)act('isolate',row.items);
  else act(k,chosen);
 };
 el.onpointerover=e=>{
  const key=e.target.closest('[data-hover]')?.dataset.hover,items=actions?.get(key)?.items;
  const p=items?.length===1?items[0]:null;
  if(over!==p){over=p;highlight(p)}
 };
 el.onpointerleave=()=>{if(over){over=null;highlight(null)}};
 return {update,physical};
}
