import {categories,minimumUnits,metres,millimetres,kilograms,unitValue} from './cutlist-engine.js';
import {tailLabel} from './cutlist-data.js';

export const esc=v=>String(v??'').replace(/[<>"'&]/g,c=>({'<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','&':'&amp;'}[c]));
export const fmt=v=>v==null?'待核':String(v).replace(/^\d+/,s=>s.replace(/\B(?=(\d{3})+(?!\d))/g,','));
const distance=n=>n==null?'待核':fmt(metres(n))+' m';
const kg=(r,n)=>{const x=kilograms(r,n);return x==null?'待核':fmt(x)+' kg'};
export const money=(r,n)=>{const x=unitValue(r,n);return x==null?'待核':'¥'+fmt(x)};
const width=(n,total)=>(100*n/total).toFixed(8)+'%';
const share=(n,total)=>n==null||!total?'待核':n===0?'0%':n===total?'100%':n/total<.0005?'＜0.1%':n/total>=.9995?'＞99.9%':(100*n/total).toFixed(1)+'%';
export function button(action,label,cls='',addition=''){
 return '<button type="button" data-cl-action="'+action+'" class="'+cls+'" '+addition+'>'+esc(label)+'</button>';
}
const palette=['#168678','#497bb6','#b77637','#775e9c','#3c7885','#9a5368','#566990','#677331'];
const color=i=>palette[i%palette.length];
const label=(i,t)=>'<span class="cl-label" style="--cl-color:'+color(i)+'">'+esc(t)+'</span>';
const pageSize=7;
export const pages=r=>Math.ceil((r?.groups?.length||0)/pageSize);

function segment(length,stock,className,desc,hue=''){
 if(!length)return '';
 return '<span class="cl-span cl-'+className+'" style="width:'+width(length,stock)+(hue?';--cl-color:'+hue:'')+'" title="'+
  esc(desc)+' · '+millimetres(length)+' mm"></span>';
}
function bar(g,r){
 const aggregated=g.pieces>50;
 let spans=segment(r.front,r.stock,'bar-ends','头端总切除，含一刀');
 const chips=[];
 for(const s of g.sequence){
  const d=r.demands[s.index],hue=color(d.index),name=(s.index+1)+' · '+d.name;
  chips.push('<span class="cl-chip">'+label(s.index,name)+' '+millimetres(d.blank)+' × <b>'+fmt(s.count)+'</b></span>');
  if(aggregated)spans+=segment(s.span,r.stock,'piece',name+' × '+s.count+'，含加长与分切锯缝',hue);
  else for(let i=0;i<s.count;i++){
   spans+=segment(d.length,r.stock,'piece',name+' 净长',hue);
   spans+=segment(d.extra,r.stock,'allowance','工艺加长');
   if(i<s.cuts)spans+=segment(r.kerf,r.stock,'kerf','分切锯缝');
  }
 }
 spans+=segment(g.tail,r.stock,g.kind,tailLabel[g.kind]);
 spans+=segment(r.back,r.stock,'bar-ends','尾端总切除，含一刀');
 return '<article class="cl-pattern"><div class="cl-flex"><strong>排法 '+(g.index+1)+'</strong>'+
 '<span class="cl-tag">同排 '+fmt(g.copies)+' 支</span><span class="cl-tail">'+(g.kind==='none'?'无尾料':tailLabel[g.kind]+' '+millimetres(g.tail)+' mm / 支')+'</span></div>'+
 '<div class="cl-bar" aria-hidden="true">'+spans+'</div><div class="cl-order">'+chips.join('<span class="cl-arrow">→</span>')+'</div>'+
 '<p>每支 '+fmt(g.pieces)+' 件，分切 '+fmt(g.cuts)+' 刀'+(r.trimCuts?'，端切 '+r.trimCuts+' 刀':'')+'。'+
 (g.direct?'末件直接用齐端。':'')+(aggregated?'每支超过 50 件，色块按行合并，含加长和分切锯缝。':'')+'</p></article>';
}
function graphics(r,page){
 const count=pages(r),offset=(page-1)*pageSize;
 return '<div class="cl-flex"><b>共 '+r.groups.length+' 种排法</b><span>色块按长度比例显示，顺序标注毛坯 mm × 件数</span></div>'+
 '<div class="cl-key">'+[['bar-ends','两端含锯缝'],['allowance','加长'],['kerf','分切锯缝'],['short','短尾'],['reuse','可复用'],['unknown','待判']].map(([k,v])=>
  '<span><i class="cl-'+k+'"></i>'+v+'</span>').join('')+'</div>'+
 r.groups.slice(offset,offset+pageSize).map(g=>bar(g,r)).join('')+
 (count>1?'<div class="cl-pages">'+button('prev','上一页','cl-border',page===1?'disabled':'')+' 第 '+page+' / '+count+' 页 '+button('next','下一页','cl-border',page===count?'disabled':'')+'</div>':'');
}
function lengths(r){
 const tally=r.byBlank.length<r.demands.length?
 '<div class="cl-scroll"><table><thead><tr><th>毛坯长 mm</th><th>对应需求行</th><th>件数</th><th>分切刀数</th><th>毛坯合计 m</th></tr></thead><tbody>'+
 r.byBlank.map(t=>'<tr><td>'+millimetres(t.blank)+'</td><td class="cl-origins">'+t.rows.join('、')+'</td><td>'+fmt(t.count)+'</td><td>'+fmt(t.cuts)+'</td><td>'+metres(t.totalBlank)+'</td></tr>').join('')+
 '</tbody></table></div><p>上表按毛坯长度合并。下方保留各行净长与加工加长，两表数值请勿相加。</p>':'';
 return '<div class="cl-flex"><b>'+r.byBlank.length+' 种毛坯长 · '+fmt(r.pieces)+' 件</b><span>毛坯总长 '+distance(r.blank)+'，估重 '+kg(r,r.blank)+'</span></div>'+tally+
 '<div class="cl-scroll"><table><thead><tr><th>下料行</th><th>净长 + 加长<br>mm / 件</th><th>毛坯<br>mm / 件</th><th>件数</th><th>分切<br>刀数</th><th>净长合计<br>m</th><th>毛坯合计<br>m</th></tr></thead><tbody>'+
 r.demands.map(d=>'<tr><td>'+label(d.index,(d.index+1)+' · '+d.name)+'</td><td>'+millimetres(d.length)+' + '+millimetres(d.extra)+'</td><td>'+
 millimetres(d.blank)+'</td><td>'+fmt(d.count)+'</td><td>'+fmt(d.cuts)+'</td><td>'+metres(d.net)+'</td><td>'+metres(d.totalBlank)+'</td></tr>').join('')+
 '</tbody><tfoot><tr><td>合计</td><td></td><td></td><td>'+fmt(r.pieces)+'</td><td>'+fmt(r.cutPieces)+'</td><td>'+metres(r.ledger.net)+'</td><td>'+metres(r.blank)+'</td></tr></tfoot></table></div>'+
 '<p>另计端切 '+fmt(r.cutTrims)+' 刀。'+(r.saved?'末件齐端共省 '+fmt(r.saved)+' 刀。':'')+'各行件数、每支总长和总刀数已回算核对。</p>';
}
function ledger(r){
 const total=r.gross??r.opened;
 function row(title,n,tr=''){
  return '<tr'+tr+'><td>'+title+'</td><td>'+(n==null?'待核':fmt(metres(n)))+'</td><td>'+fmt(kilograms(r,n))+'</td><td>'+money(r,n)+'</td></tr>';
 }
 const items=categories.map(([key,title])=>row('<span class="cl-item"><i class="cl-'+key+'"></i>'+title+'</span>',r.ledger[key])).join('');
 return '<div class="cl-flex"><b>'+(r.gross==null?'开料总长':'采购总长')+'已平衡</b><span>净长占开料 '+share(r.ledger.net,r.opened)+' · 净长占采购 '+share(r.ledger.net,r.gross)+'</span></div>'+
 '<div class="cl-bar" aria-hidden="true">'+categories.map(([k,t])=>segment(r.ledger[k],total,k,t)).join('')+'</div>'+
 '<div class="cl-scroll"><table><thead><tr><th>互斥分项</th><th>长度 m</th><th>折重 kg</th><th>料值折算</th></tr></thead><tbody>'+items+
 '</tbody><tfoot>'+row(r.gross==null?'开料小计':'采购合计',total)+'</tfoot></table></div>'+
 '<p>全部锯缝含分切和端切。端部实废已扣端切锯缝。加工加长单列，废料合计不再含此项。'+(r.gross==null?'未开封库存未知，比例图仅含开料。':'')+'</p>'+
 '<div class="cl-scroll"><table><thead><tr><th>另看用量</th><th>长度 m</th><th>折重 kg</th><th>料值折算</th></tr></thead><tbody>'+
 row('本单耗料',r.occupied)+row('废料合计',r.scrap)+row('开料总长',r.opened)+row('毛坯总长',r.blank)+'</tbody></table></div>'+
 '<p>本单耗料按开料扣可复用尾料，包含加工加长和废料。废料合计为锯缝、端部实废和短尾。存在待判尾料时，这两项保留待核。折重均用原坯米重，机加工后的实物请另核。各项料值独立四舍五入至分，勿重复相加。</p>';
}
function metric(name,value,desc,cls=''){
 return '<div class="cl-metric '+cls+'"><span>'+name+'</span><strong>'+value+'</strong><small>'+desc+'</small></div>';
}
export function summary(r){
 const status=r.gap?'高出下界 '+fmt(r.gap)+' 支':'已达理论下界';
 const consumption=r.occupied==null?'本单耗料待核':'本单耗料 '+distance(r.occupied)+(unitValue(r,r.occupied)==null?'':' · '+money(r,r.occupied));
 const tails=r.ledger.unknown?'尾料待判 '+distance(r.ledger.unknown):'可复用 '+distance(r.ledger.reuse);
 return '<div class="cl-stats">'+metric('试排开料',fmt(r.bars)+' 支',distance(r.opened)+' · '+status)+
 metric('整支采购',r.purchased==null?'待核':fmt(r.purchased)+' 支',r.gross==null?'按重起订，缺米重':distance(r.gross)+' · '+kg(r,r.gross))+
 metric('整支采购额 · 未税',money(r,r.gross),'成品净长折值 '+money(r,r.ledger.net),'cl-em')+'</div>'+
 '<div class="cl-recap"><span>'+fmt(r.pieces)+' 件 · 共 '+fmt(r.cuts)+' 刀</span><span>'+consumption+'</span>'+
 '<span>'+tails+'</span><span>未开封 '+(r.unopened==null?'待核':fmt(r.unopened)+' 支')+'</span></div>';
}
export function resultBody(r,tab,page){
 return tab==='demands'?lengths(r):tab==='balance'?ledger(r):graphics(r,page);
}
export function caveats(sheet,r){
 return '<details class="cl-math"><summary>下界 '+fmt(r.lower)+' 支 · '+(r.gap?'相差 '+fmt(r.gap)+' 支，可能仍有优化空间':'已达到开料支数下界')+' · 查看算法和口径</summary>'+
 '<p>可用长 '+millimetres(r.usable)+' mm。每件按毛坯加一刀锯缝占位'+(r.flush?'，允许齐端时每支虚加一刀容量，仅末件恰好用尽才能省刀':'')+'。总长下界 '+fmt(r.sumBound)+' 支，长件数量下界 '+fmt(r.countBound)+' 支，取较大者。</p>'+
 '<p>比较 '+r.trials+' 种试排，采用“'+esc(r.algorithm)+'”。优先少开整支，再少损耗和少分散余料。达到下界只说明本口径下开料支数最少，余料分布仍可改进。下界差额不等于能节省的支数。</p>'+
 '<p>起订 '+esc(sheet.moq)+' '+minimumUnits[r.unit]+'，折整支 '+fmt(r.minBars)+'。至少覆盖开料后再向上取 '+fmt(r.multiple)+' 支的倍数。整支采购额按数量、整支长度、原坯米重和未税公斤价计算。尾料留存，不预扣残值。</p>'+
 '<p>采购试算未含夹持限制、切角、变形、公差、良率、运费及加工费。实际开料须由工艺人员确认。</p></details>';
}
export function errorsBlock(errors){
 if(!errors.length)return '';
 return '<div class="cl-errors"><h3>还需核实 '+errors.length+' 处</h3><p>先填写定尺、锯缝、净长和件数。价格、米重可以后补。</p>'+
 errors.slice(0,8).map(e=>button('fix',e.text,'cl-fix','data-target="'+esc(e.field)+'"')).join('')+
 (errors.length>8?'<p>另有 '+(errors.length-8)+' 处，请分批修正。</p>':'')+'</div>';
}

