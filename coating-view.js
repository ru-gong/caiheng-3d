import {lengthOf,rowCode,unitField,choices,processes} from './coating-data.js';
import {areaSources} from './coating-geometry.js';
import {esc,fmt,m2,money,specFields,questions,errorText,rackText,evidenceText,publicCare,areaComparison} from './coating-output.js';
export const perPage=5;
const act=(id,text,cls='outlined',extra='')=>'<button type="button" data-co-action="'+id+'" class="'+cls+'" '+extra+'>'+esc(text)+'</button>';
const opts=(choices,value)=>Object.entries(choices).map(([k,v])=>'<option value="'+k+'"'+(value===k?' selected':'')+'>'+esc(v)+'</option>').join('');
const place=(k)=>'<span data-co-value="'+k+'"></span>';
const mark=(text,cls='')=>'<span class="ct-tag '+cls+'">'+esc(text)+'</span>';
const labelAmount=(label,text,tone='')=>'<div class="ct-line '+tone+'"><span>'+esc(label)+'</span><b>'+esc(text)+'</b></div>';
const message=(text,warn=false)=>'<p class="ct-note'+(warn?' ct-warn':'')+'">'+esc(text)+'</p>';
const control=(d,k,label,placeholder='',i=-1,style='')=>{
  const value=i===-1?d[k]:d.rows[i][k];
  const id=(i===-1?'':rowCode(i)+' ')+label;
  const attrs=' data-co-key="'+k+'" data-co-index="'+i+'" aria-label="'+esc(id)+'"';
  const common=' maxlength="'+lengthOf(k)+'" placeholder="'+esc(placeholder)+'" autocomplete="off" spellcheck="false"';
  const inner=Object.hasOwn(choices,k)?'<select'+attrs+'>'+opts(choices[k],value)+'</select>':
    ['source','acceptance'].includes(k)?'<textarea'+attrs+common+' rows="2">'+esc(value)+'</textarea>':
      '<input type="text"'+attrs+common+(lengthOf(k)===22?' inputmode="'+(['count','qty','capacity','racks'].includes(k)?'numeric':'decimal')+'"':'')+
      ' value="'+esc(value)+'">';
  return '<label class="ct-field '+style+'"><span>'+esc(label)+'</span>'+inner+'</label>';
};

export function frame(){
  return `<header class="ct-head">
    <div><h2>表面处理询价</h2><span data-co-value="scope">正在核对网格…</span></div>
    <a target="_blank" rel="noopener" href="./coating-guide.html">方法与边界 ↗</a>
    <button type="button" data-co-action="close" aria-label="关闭表面处理询价">×</button>
  </header>
  <div class="ct-loading" data-co-pane="loading"><b>核对原件记录与网格面积</b>
    <progress data-co-pane="progress" aria-label="面积核对进度"></progress>
    ${act('close','取消核对')}</div>
  <div class="ct-app" data-co-pane="app" hidden>
    <div data-co-pane="mast" class="ct-mast"></div>
    <div data-co-pane="warnings" class="ct-scope" hidden></div>
    <div data-co-pane="changes" class="ct-scope ct-changes" hidden>
      ${place('changes')}${act('acceptReadings','已核对本次读数')}
    </div>
    <div class="ct-columns">
      <section class="ct-work">
        <div class="ct-tabs">${['面积与件数','计价与批次','询价要求'].map((v,i)=>act('tab',v,'','data-ct-tab="'+i+'"')).join('')}
          ${act('summary','结果 ↓','ct-jump')}</div>
        <div data-co-pane="editor" class="ct-editor"></div>
      </section>
      <aside class="ct-results" data-co-pane="results" tabindex="-1"></aside>
    </div>
  </div>
  <div data-co-pane="review" class="ct-preview" hidden></div>
  <footer class="ct-foot" data-co-pane="foot" hidden></footer>`;
}
export function mast(d){
  return '<label class="ct-field"><span>工艺 · 分开存稿</span><select data-co-action="process" aria-label="选择工艺">'+opts(processes,d.process)+'</select></label>'+
    control(d,'qty','默认交付件数 / 行','每行可另填')+
    '<div><span>全表面 · 各取 1 件</span><b>'+place('full')+'</b></div>'+
    '<div><span>实做面积 · 各取 1 件</span><b>'+place('net')+'</b></div>'+
    '<div><span>合格件实做面积</span><b>'+place('lot')+'</b></div>';
}
export function footer(type,context){
  if(type==='review')return act('back','返回编辑')+
    '<label><input type="checkbox" data-co-action="confirm">已核对 '+context.facts.length+' 行'+
    (context.hidden?'（含 '+context.hidden+' 个隐藏选件）':'')+' 的对外范围与填写内容</label>'+
    act('supplier','下载询价单 HTML','primary','disabled');
  if(type==='clear'||type==='copy')return '<p role="status">'+
    (type==='clear'?'清除当前选组和工艺的试算输入？其他方案保留。':'将第一行的处理范围和扣除数值覆盖本组所有行？不改手填全表面、件数和说明。')+
    '</p>'+act('cancel','取消')+act('confirmEdit',type==='clear'?'确认清除':'覆盖全部','primary');
  return act('clear','清空本方案','ct-clear')+'<p data-co-value="status" role="status">输入随内部底稿保存，换图前请下载底稿。</p>'+
    act('internal','内部试算 HTML')+act('preview','预览询价单','primary');
}
export function preview(res,context){
  const incomplete=res.rows.filter(row=>row.net===null||row.goods===null).length;
  return '<p class="ct-note ct-warn">将导出 '+res.rows.length+' 行'+(context.hidden?'，包含 '+context.hidden+' 个隐藏选件':'')+'。'+
    (incomplete?incomplete+' 行数量或面积待补，仅供询问。':'')+
    '对外含代号、对外说明、合格数量、全表面、扣除及实做面积与来源。图名、内部名称、试算价、投量和费用假设不会自动附入。请检查备注。预览中填写的答复不会保存。文件只下载至本机。</p>'+
    '<iframe sandbox="" title="供应商询价单预览"></iframe>';
}
export function rowShell(d,tab){
  const many=d.rows.length>1;
  const intro=tab===0?
    '同工艺、同色按一单测算。全表面含孔壁和内腔，请扣除不可达面或遮蔽区。默认按每行一件组成一套。':
    '以下输入随询价单对外。留空处由供方确认，代号按本组顺序生成。对外标识可填图号或别名，请勿填内部价格。';
  const spec=tab===2?'<div class="ct-pair ct-spec">'+specFields.map(([k,label,placeholder])=>
    control(d,k,label,placeholder,-1,k==='acceptance'?'ct-both':'')).join('')+'</div><h3>逐件要求</h3>':'';
  return message(intro,tab===2)+spec+
    (many?'<div class="ct-bar"><input type="search" data-co-action="search" placeholder="查找本组零件" aria-label="查找零件或代号">'+
      (tab===0?act('copy','沿用 P001 范围'):'')+
      act('prev','上一页')+'<small data-co-value="pages"></small>'+act('next','下一页')+'</div>':'')+
    '<div class="ct-list" data-co-pane="list"></div>';
}
export function rowView(d,i,tab,context,res,opened){
  const p=context.parts[i],f=context.facts[i],r=d.rows[i],value=res.rows[i];
  const label=p.name||'未命名选件';
  const title='<div class="ct-line"><span class="ct-name"><b>'+rowCode(i)+'</b><strong title="'+esc(label)+'">'+esc(label)+'</strong></span>'+
    (f.hidden?mark('隐藏','ct-caution'):'')+(f.duplicate?mark('同位待核','ct-caution'):'')+
    '<span data-co-source="'+i+'"></span></div>';
  if(tab===2)return '<article class="ct-item">'+title+'<div class="ct-annotate">'+
    control(d,'code','对外标识','可留空',i)+control(d,'note','该件对外说明','挂点、遮蔽边界、图纸版次…',i)+
    '</div><p class="ct-dim">'+esc(publicCare(d.process,{...r,note:''},value))+'</p></article>';
  const masked=r.mask!=='all';
  const isOpen=opened.has(i)?opened.get(i):value.source==='hold'||!!f.issue||!!r.full.trim();
  const material=p.cad?.material;
  return '<article class="ct-item">'+title+
    '<div data-co-reading="'+i+'" class="ct-row-kpi"></div>'+
    '<div class="ct-row-inputs '+(masked?'':'ct-all')+'">'+
      control(d,'mask','处理范围','',i)+
      (masked?control(d,r.mask,choices.mask[r.mask],'每件',i):'')+
      control(d,'count','交付件数','跟随默认',i)+'</div>'+
    '<p data-co-alert="'+i+'" class="ct-bad" hidden></p>'+
    '<details data-co-details="'+i+'"'+(isOpen?' open':'')+'><summary>面积依据与手填修正</summary>'+
      '<p class="ct-dim">'+esc(evidenceText(f))+(material?'。原图材料标记 '+esc(material)+'，需核实。':'')+'</p>'+
      '<div class="ct-annotate">'+control(d,'full','全表面 cm² / 件','空值沿用原数据',i)+control(d,'evidence','修正依据 · 仅内部','原件版次、面积记录或测量人',i)+'</div>'+
    '</details></article>';
}

export function quoteView(d){
  const field=(key,label,placeholder='',style='')=>control(d,key,label,placeholder,-1,style);
  const racks=['pool','separate'].includes(d.rackMode);
  return '<h3>基础报价 <small>人民币 · 同工艺同色为一单</small></h3>'+
    '<div class="ct-pair">'+field('unit','计价单位')+field(unitField[d.unit],'单价 · '+choices.unit[d.unit],'必填，不代填')+
    field('taxMode','全部金额口径')+field('tax','换算税率 %','未填仅看输入口径')+
    field('bill','首道计费口径')+(d.unit==='piece'?'':field('areaBasis','计费面积 · 不改实做范围'))+
    field('floor','整单最低加工费 · 元','不叠加，按差额起收')+
    field('extra','每计价件另收 · 元','遮蔽、包装等')+
    field('sample','首批另收打样 · 元','含样件，整单一次')+
    field('fixture','首批专用挂具 · 元','整单一次')+'</div>'+
    message('切换单位分别记价，切换含税口径不改输入数字。另费空白会标记为未计，确认已含或不另收可填 0。')+
    '<h3>投入与返工 <small>初始值是试算假设</small></h3>'+
    '<div class="ct-pair">'+field('yield','最终良率 %','含返工后合格')+field('redo','返工占首次投量 %')+
    field('redoPrice','每件返工另费 · 元','免费填 0')+field('rackMode','装挂方式')+
    (racks?field('capacity','每挂容量 · 件')+field('racks','每批容量 · 挂')+
      field('rackFee','每挂另收 · 元','已含填 0')+field('batchFee','每批另收 · 元','已含填 0'):'')+'</div>'+
    message('每行投量和一次返工件数分别向上取整。良率已含返工回收，返工不再加投。'+
      (racks?'返工另批重挂，挂次和批次另费均按实际进位数计。请确认混挂、载荷和尺寸。':''))+
    field('source','报价来源与说明 · 仅内部','供应商、日期、币种与费用范围…','ct-private');
}

const metric=(label,value)=>'<div><small>'+esc(label)+'</small><b>'+esc(value)+'</b></div>';
function issueView(res){
  if(!res.errors.length)return '';
  const first=res.errors[0];
  return '<div class="ct-fix"><p>'+esc(errorText(first))+(res.errors.length>1?'，共 '+res.errors.length+' 项待核。':'。')+
    '</p>'+act('fix','去补齐')+'</div>';
}
function resultView(d,res){
  const r=res.price,t=res.totals;
  const mode=d.taxMode==='gross'?'含税':'未税';
  const label=(name,p)=>mode+name+(p?.partial?' · 已填小计':'');
  return '<div class="ct-fees">'+metric(label('首批',r?.first),money(r?.first.cents))+
    metric(label('同量复购',r?.again),money(r?.again.cents))+'</div>'+
    (r?'<div class="ct-view-price">'+
      '<div><span>订单</span><span>未税</span><span>税额</span><span>含税</span></div>'+
      [['首批',r.first],['复购',r.again]].map(([label,a])=>'<div><span>'+label+'</span><b>'+money(a.net)+'</b><b>'+
        money(a.tax)+'</b><b>'+money(a.gross)+'</b></div>').join('')+'</div>'+
      labelAmount('复购'+mode+(t.sets&&d.rows.length>1?' / 套':d.rows.length>1?'均值 / 合格件':' / 合格件'),
        '¥'+fmt(r.again.cents/(100*(t.sets||t.goods)),6))+
      (!d.tax.trim()?'<p class="ct-dim">未填税率，另一口径待核。</p>':''):'');
}
export function resultPane(d,res,tab,context){
  const t=res.totals;
  if(tab===2)return '<h3>供方需回复</h3>'+
    '<p class="ct-dim">这些问题随工艺模板生成。具体限值由双方按图纸和封样确认。</p>'+
    questions(d.process).map(([name,text],i)=>'<section class="ct-question"><b>'+(i+1)+'　'+esc(name)+'</b><p>'+esc(text)+'</p></section>').join('')+
    message('预览时只显示对外内容。费用、良率、内部名称和修正依据不会自动附入。');
  if(tab===0){
    const count=res.rows.reduce((a,row)=>(a[row.source]=(a[row.source]||0)+1,a),{});
    const evidence=Object.entries(count).map(([key,n])=>mark(areaSources[key]+' '+n,key==='hold'?'ct-caution':'')).join('');
    const f=t.full??0,excluded=f&&t.excluded!==null?(t.excluded/f*100):null;
    const warn=context.facts.filter((f,i)=>f.issue&&res.rows[i].source!=='manual').length;
    const corrected=context.facts.filter((f,i)=>f.issue&&res.rows[i].source==='manual').length;
    return '<h3>选组范围 <small>每行各取一件</small></h3><div class="ct-sources">'+evidence+'</div>'+
      labelAmount('全表面',fmt(t.full,6)+' cm²')+labelAmount('非处理或遮蔽',fmt(t.excluded,6)+' cm²')+
      labelAmount('实做面积',fmt(t.net,6)+' cm²','ct-em')+
      (excluded===null?'':'<div class="ct-bar-chart"><span style="width:'+(100-excluded)+'%"></span></div>'+
      '<p class="ct-dim">实做 '+fmt(100-excluded,2)+'%　·　扣除 '+fmt(excluded,2)+'%</p>')+
      (warn?message(warn+' 行原始面积有疑问。补充受控全表面与依据后方可计入。',true):'')+
      (corrected?message(corrected+' 行采用有依据的手填全表面。原始读数仍需核对。'):'')+
      '<h3>本批合格需求</h3>'+labelAmount('合格件数',fmt(t.goods)+' 件')+labelAmount('实做面积',m2(t.goodsArea),'ct-em')+
      message('面积按原装配单位读取。网格为离散估算，未检自交。孔内、螺纹、挂点和相邻件重合处请逐项核对。')+
      (context.stepHint?message('部分选件暂缺 STEP 面积积分。如本机支持，请在「测算 → 原件面积与体积」每次复核至多 32 件，再重选本组打开询价。'):'')+
      resultView(d,res)+issueView(res)+act('tab','设置计价与批次','outlined ct-next','data-ct-tab="1"');
  }
  const r=res.price;
  const lineSummary=r?'<h3>按输入口径拆分</h3>'+
    r.lines.map(l=>labelAmount(l.name,l.cents===null?'暂未计入':money(l.cents),
      l.key==='floor'&&l.cents>0?'ct-em':'')).join(''):'';
  const rackResult=res.racks?labelAmount('装挂 / 批次',rackText(res.racks)):
    labelAmount('装挂',choices.rackMode[d.rackMode]);
  return resultView(d,res)+issueView(res)+
    '<h3>投量与批次</h3>'+labelAmount('需求 / 首次投入',fmt(t.goods)+' / '+fmt(t.starts)+' 件')+
    labelAmount('预计损耗 / 返工',fmt(t.scrap)+' / '+fmt(t.repeat)+' 件')+rackResult+
    labelAmount('首次投入面积',m2(t.startsArea))+labelAmount('另行返工面积',m2(t.repeatArea))+
    labelAmount('首道计价量',d.unit==='piece'?fmt(t.billed)+' 件':
      d.unit==='sqm'?m2(t.billedArea):t.billedArea===null?'待补':fmt(t.billedArea/100,7)+' dm²','ct-em')+
    (r?.comparison?message(areaComparison(d,r.comparison)):'')+
    (r?.base===0?message('基础加工金额不足半分，按分舍入显示为零，请核对单位和最低费。',true):'')+lineSummary+
    (res.pending.length?message('暂未计入　'+res.pending.join('、')+'。',true):'')+
    '<p class="ct-dim">最低费只补基础加工差额。首批一次性另费不带入复购。未计来料报废、物流等未列费用。</p>'+
    act('tab','整理询价要求','outlined ct-next','data-ct-tab="2"');
}

