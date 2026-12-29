import {renderExtrusion,profileRows,profileInput,profileFinancial} from './extrusion-panel.js';
import {stockSnapshot,restoreStocks,stockNote,barSeed} from './procurement-stock.js';
import {samePlace} from './model-quality.js';
import {qualify,evidenceRows} from './volume-control.js';
import {summarize} from './procurement-geometry.js';
import {defaults,direction,materials,processes,isMold,estimate,saveScenarios,loadScenarios,costDrivers,scenarioStatus,
  invalidParameters,badNumber,fieldNames,fieldRequirement,scenarioCapacity} from './procurement-cost.js';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(n,d=2)=>{
  if (!Number.isFinite(n)) return '—';
  if (n && Math.abs(n)<10**-d) return Number(n.toPrecision(3)).toString();
  return n.toLocaleString('zh-CN',{maximumFractionDigits:d});
};
const u=(n,unit,d=2)=>Number.isFinite(n)?fmt(n,d)+' '+unit:'—';
const mass=n=>Number.isFinite(n) && n>=1000 ? u(n/1000,'kg',3):u(n,'g',3);
const vol=n=>Number.isFinite(n)?u(n/1000,'cm³',3):'—';
const dims=arr=>arr?.length?arr.map(n=>fmt(n,3)).join(' × ')+' mm':'—';
const price=n=>Number.isFinite(n)?'¥'+fmt(n,4):'—';
const rows=items=>items.map(([a,b])=>'<div class="pc-row"><span>'+esc(a)+'</span><strong>'+esc(b)+'</strong></div>').join('');
const axisName=(p,proj)=>p.axis==='auto'?(proj?.axis?'自动 · '+proj.axis+' 轴':'自动 · 待确认') :
  p.axis==='custom'?'向量 ('+[p.nx,p.ny,p.nz].join(', ')+')':p.axis+' 轴';
const dirLabel=p=>isMold(p)?'开模方向':'挤压方向';
function shapeKey(part){ return part.matrix.elements.join(','); }
function faceCount(part){
  const geom=part.mesh.geometry;
  return (geom.index||geom.attributes.position).count/3;
}
function serialize(part,transfers,seen){
  const previous=seen.get(part.mesh.geometry);
  if(previous) return {...previous,m:Array.from(part.matrix.elements)};
  // STEP cache positions and indices can share a model-sized ArrayBuffer.
  // Copy only this view and transfer each geometry once per worker request.
  const attr=part.mesh.geometry.attributes.position;
  let p;
  if (attr.isInterleavedBufferAttribute || attr.normalized || attr.isFloat16BufferAttribute || attr.itemSize!==3){
    p=new Float64Array(attr.count*3);
    for(let j=0;j<attr.count;j++){
      p[j*3]=attr.getX(j);p[j*3+1]=attr.getY(j);p[j*3+2]=attr.getZ(j);
    }
  } else p=attr.array.slice();
  const i=part.mesh.geometry.index?.array.slice() || null;
  transfers.push(p.buffer);
  if(i) transfers.push(i.buffer);
  seen.set(part.mesh.geometry,{p,i});
  return {p,i,m:Array.from(part.matrix.elements)};
}
const warning=text=>text?'<div class="pc-warning">'+esc(text)+'</div>':'';
const spot=(label,val)=>'<div><small>'+esc(label)+'</small><b>'+esc(val)+'</b></div>';
const completion=(p,status)=>!status.message?'':'<div class="pc-next"><span>'+esc(status.message)+'</span>'+
  (status.key?'<button type="button" data-complete="'+esc(status.key)+'" data-for="'+esc(p.process)+'" aria-label="'+esc(processes[p.process][0]+' · '+status.action)+'">'+esc(status.action)+' →</button>':'')+'</div>';
function comparisonRow(s,r,status,active){
  const cell=(v,fallback,format)=>Number.isFinite(v)?'<b>'+esc(format(v))+'</b>':'<span class="pc-todo">'+esc(fallback)+'</span>';
  const grams=v=>fmt(v,3);
  const grade=materials[s.material][0]+(r.density?' · ρ '+fmt(r.density,4):'');
  const terms=[];
  if(s.price!==''&&Number.isFinite(+s.price)&&+s.price>=0&&+s.price<=1e12)terms.push('¥'+fmt(+s.price,4)+'/kg');
  if(Number.isFinite(+s.yield)&&+s.yield>0&&+s.yield<=100)terms.push('良率 '+fmt(+s.yield,4)+'%');
  if(status.scope)terms.push(status.scope);
  const blank=s.process==='profile'&&r.design&&r.stock!=null?
    '<small>'+esc((s.manualSection||s.supplierMeter?r.source:r.stockName)+' · 外 '+fmt(r.design.outerSkin,4)+' mm · '+
      (r.design.innerApplied?'内 '+fmt(r.design.innerSkin,4)+' mm':'内腔未计'))+'</small>':'';
  return '<div class="pc-scenario'+(active?' pc-current':'')+'">'+
    '<button class="pc-pick" type="button" data-scenario="'+s.process+'" aria-pressed="'+active+'">'+
    '<span class="pc-name"><strong>'+esc(processes[s.process][0])+'</strong><span>'+esc(grade)+'</span></span>'+
    '<span class="pc-amounts">'+cell(r.mass,status.netLabel,grams)+cell(r.stock,status.stockLabel,grams)+cell(r.cost,status.costLabel,price)+'</span>'+
    blank+'<small>'+esc(terms.join(' · '))+'</small></button>'+completion(s,status)+'</div>';
}
function issueDetails(g){
  return Object.entries(g.issues).map(([k,n])=>n+' 件'+k).join('，');
}
function buildRows(g,p,r,proj,count,wait){
  const process=p.process, mold=isMold(p);
  const central=[
    ['试算对象',count===1?'1 件':count+' 件合计，按同材一组'],
    ['工艺',processes[process][0]],
    ['材料假设',materials[p.material][0]+' · '+u(r.density,'g/cm³',4)],
    ['X × Y × Z',dims(g.dims)],
    ['包络体积',vol(g.envelope)],
    ['网格表面积',u(g.area/100,'cm²')],
    [r.hasManualVolume?'手填净体积':g.evidence.length?'核对后净体积':'网格净体积',vol(r.volume)],
    ['净重估算',mass(r.mass)],
    ['网格校验',g.invalid?issueDetails(g):'闭合边检查通过，未检自交'],...g.evidence
  ];
  const craft=[];
  if(mold || process==='profile') craft.push([dirLabel(p),axisName(p,proj)]);
  if(mold){
    craft.push([r.manualProjected?'单穴投影 · 手填':'单穴投影 · 轮廓并集',r.projected?u(r.projected/100,'cm²',3):'待确认'],
      ['模穴数 / 附加投影',p.cavities+' 穴 / '+p.runner+'%'],
      ['总承压投影',r.totalProjected?u(r.totalProjected/100,'cm²',3):'—'],
      [process==='die'?'峰值金属比压':'等效型腔压力',p.pressure+' MPa'],
      ['安全系数',String(p.safety)],['锁模力初估',u(r.forceTf,'tf',2)+' / '+u(r.forceKn,'kN',2)]);
  } else if(process==='profile'){
    craft.push(...profileRows(r,p,u,mass,vol));
    if(r.samples) craft.push(['1/4、1/2、3/4 截面',r.samples.map(n=>fmt(n,2)).join(' / ')+' mm²']);
  }else if(process==='cnc'||process==='sheet'){
    if(process==='cnc'&&g.stockFit)craft.push(...stockNote(g.stockFit));
    else craft.push([process==='cnc'?'矩形毛坯':'单件展开坯料',dims(r.blankDims)]);
    craft.push(['毛坯体积',vol(r.blankVolume)],['毛坯重量',mass(r.rawMass)],['去料率',u(r.removal,'%')]);
  }
  if(wait) craft.push(['计算状态',wait]);
  const financial=[
    ['计价用量',Number.isFinite(r.stock)?mass(r.stock):'用量待核'],...(process==='profile'?profileFinancial(r,p,price,mass):[['材料利用率 / 良率',p.utilization+'% / '+p.yield+'%']]),
    ['原料单价',p.price!==''?p.price+' 元/kg':'未填'],
    [p.process==='profile'?'投料与挤压净额':'投料成本',Number.isFinite(r.materialCost)?price(r.materialCost):p.price===''?'未填原料价':'参数待核']
  ];
  if(p.hourly!=='' || p.cycle!=='') financial.push(['机时 / 周期',p.hourly+' 元/h · '+p.cycle+' s'],['机台成本',price(r.machineCost)]);
  if(p.extra!=='') financial.push(['后加工',price(r.extraCost)]);
  if(p.tool!=='' || p.lot!=='') financial.push(['模具费 / 摊销量','¥'+p.tool+' / '+p.lot],['分摊模费',price(r.toolCost)]);
  financial.push([count===1?'单件试算小计':'每组试算小计',Number.isFinite(r.cost)?price(r.cost):p.price===''?'未填原料价':'参数待核']);
  const drivers=costDrivers(r,p);
  if(drivers){
    financial.push(['已计费用中占比最高',drivers.main+' · '+fmt(drivers.share,1)+'%']);
    for(const [what,delta] of drivers.impact) financial.push([what,'+'+price(delta)]);
  }
  const risks=[...r.issues,...r.risks,'尺寸按网格近似，参数为试算假设。未填费用未计入，税费、利润、运费和未计回收另核。'];
  return {title:processes[process][0]+' · '+count+' 件',rows:[...central,...craft,...financial],risks,
    publicRows:[...central,...craft].map(row=>row[0]==='同名补面'?['同名补面','采用经抽样比对的配套 STEP，请复核版本与局部坐标。']:row),financialRows:financial};
}

export function createProcurement({el,onChange=()=>{},notify=()=>{},openStock,openStation,openPress,openCuts,mark=()=>{}}){
  el.classList.add('pc3');
  let selection=[],g=null,p=defaults(),projection=null,phase='',fault='',manual=false;
  let worker=null,timer=null,epoch=0,projStatus='',projError='',lastKey=null,currentReport=null;
  let cache=new WeakMap(), choices=new Map(), details={adjust:false,cost:false},references=0;
  const directions=new Map(),sectionSources=new Map();
  let stockSources=new Map();
  const exportStocks=()=>Array.from(stockSources,([id,stock])=>[Number(id),stock]);
  function importStocks(data,parts){
    stockSources=restoreStocks(data,parts,choices);
    if(g){standardView();update()}
  }
  const numberOrNull=v=>v!==''&&Number.isFinite(+v)&&+v>=0?+v:null;
  function drillStock(){
    if(selection.length!==1||!g)return;
    const scenario=choices.get(lastKey)?.scenarios.get('cnc')||p;
    const r=estimate(g,scenario,projection,1);
    openStock?.({part:selection[0],density:r.density,price:numberOrNull(scenario.price),volume:r.volume?r.volume/1000:null});
  }
  function applyStock(proposal){
    if(selection.length!==1||proposal.part!==selection[0]||!g)return false;
    const limited=capacityNotice();
    if(limited){notify(limited);return false}
    const prev=choices.get(lastKey)?.scenarios.get('cnc');
    const base=prev||{...defaults('cnc'),material:p.material,density:p.density,price:p.price};
    if(invalidParameters(base).some(k=>k.startsWith('blank'))){
      notify('请先修正 CNC 方案中的坯料长宽高，再应用摆向。');return false
    }
    const checked=stockSnapshot(selection[0],proposal);
    p={...base,cadVolume:p.cadVolume};
    stockSources.set(lastKey,checked);remember();standardView();computeDirection();mark();
    return true;
  }
  function drillStation(){
    if(selection.length!==1||!g||p.process!=='profile')return;
    if(p.axis==='auto'&&!projection?.axis)return notify(projStatus||'请手动指定挤压方向，再沿轴核对截面。');
    const n=direction(p.axis==='auto'?{...p,axis:projection.axis}:p,g.dims);
    if(!n||!n.every(Number.isFinite)||!Math.hypot(...n))return notify('请核对挤压方向。');
    openStation?.({part:selection[0],normal:n.map(x=>x/Math.hypot(...n)),density:estimate(g,p,projection,1).density});
  }
  function drillPress(){
    if(selection.length!==1||!g||!isMold(p))return;
    const r=estimate(g,p,projection,1);
    if(!r.projected&&projStatus)return notify('投影正在计算，请稍后再试。');
    const args={part:selection[0],process:p.process,projected:r.projected,manualProjected:r.manualProjected,
      mass:r.mass,manualMass:r.hasManualVolume,density:r.density,material:materials[p.material]?.[0]||'自定义',
      axis:axisName(p,projection),spread:projection?.spread};
    for(const k of ['pressure','cavities','runner','safety','cycle','hourly','tool','lot','yield'])
      args[k]=invalidParameters(p).includes(k)?null:numberOrNull(p[k]);
    openPress?.(args);
  }
  function drillCuts(){
    if(!selection.length||!g)return openCuts?.();
    const r=estimate(g,p,projection,selection.length),one=selection.length===1;
    const bar=p.process==='cnc'&&one&&barSeed(stockSources.get(lastKey),r.density);
    const extruded=p.process==='profile'&&one;
    if(p.process==='profile'&&!r.meterMass)return notify('请先单选一件并确认有效毛坯米重');
    const name=one?selection[0].name:'组合用料 · 请核对';
    const key=lastKey;
    const price=numberOrNull(p.price);
    // Input lengths are cut lengths without kerfs or head/tail trims.
    // Do not copy the profile saw allowance into the cutting layout.
    return openCuts?.({name:bar?name+' · Ø '+bar.diameter+' 棒料（端面余量已分列）':name,key,
      coreLength:bar?bar.coreLength:extruded?r.length:null,length:bar?bar.length:extruded?r.blankLength:null,kgm:bar?bar.kgm:extruded?r.meterMass:null,price});
  }
  function priorProfile(part){return choices.get(String(part.id))?.scenarios.get('profile')}
  function applyProfile({part,area,normal,density,name}){
    if(selection.length!==1||part!==selection[0])return false;
    const limited=capacityNotice();
    if(limited){notify(limited);return false}
    if(!Number.isFinite(area)||area<=0||area>1e15||!Number.isFinite(density)||density<1e-6||density>100||
       !Array.isArray(normal)||normal.length!==3||!normal.every(Number.isFinite)||Math.abs(Math.hypot(...normal)-1)>1e-4)return false;
    const prev=priorProfile(part);
    // Assign only the confirmed fields. Never reuse a raw material price
    // when a density/grade assumption has changed.
    const same=prev&&Number(prev.density)===density;
    p={...(prev||defaults('profile')),cadVolume:p.cadVolume,manualSection:area,supplierMeter:'',stockKind:0,stockOD:'',stockID:'',outerSkin:0,innerSkin:0,fillMask:0,endA:0,endB:0,chipMass:'',chipPrice:'',material:same?prev.material:'custom',
      price:same?prev.price:'',extrudeFee:same?prev.extrudeFee:'',density,axis:'custom',nx:normal[0],ny:normal[1],nz:normal[2]};
    sectionSources.set(lastKey,String(name||'二维截面').slice(0,36));
    remember();
    if(g){standardView();computeDirection()}
    else if(fault||manual)calculate();
    return true;
  }
  function exportSources(){
    return Array.from(sectionSources,([id,name])=>[Number(id),name]);
  }
  function importSources(data=[]){
    if(!Array.isArray(data)||data.length>scenarioCapacity.groups)throw Error('型材截面来源数据异常');
    const next=new Map();
    for(const row of data){
      if(!Array.isArray(row)||row.length!==2||!Number.isSafeInteger(row[0])||!choices.get(String(row[0]))?.scenarios.has('profile')||
         typeof row[1]!=='string'||row[1].length>36||next.has(String(row[0])))throw Error('型材截面来源与测算不匹配');
      next.set(String(row[0]),row[1]);
    }
    sectionSources.clear();for(const [k,v] of next)sectionSources.set(k,v);
    if(g)update();
  }
  function directionKey(s){
    return [s.process==='profile'?(s.axis==='auto'?'profile-auto':'profile'):'project',direction(s,g.dims)?.join(','),lastKey].join(':');
  }
  const by=id=>el.querySelector('[data-calc="'+id+'"]');
  function capacityNotice(){
    if(choices.has(lastKey))return '';
    const limit=choices.size>=scenarioCapacity.groups?'已达 '+scenarioCapacity.groups+' 组上限':
      references+selection.length>scenarioCapacity.references?'新增本组会超出 100 万次零件引用上限':'';
    return limit?limit+'。已有参数均保留。请先保存底稿，再选中不再使用的组合，点“重置参数”后新增。':'';
  }
  function standardView(){
    const field=(key,label,unit,placeholder='',attrs='min="0"')=>
      '<label class="pc-field"><span>'+esc(label)+'</span><span class="pc-control"><input type="number" step="any" inputmode="decimal" '+
      attrs+' data-key="'+key+'" aria-label="'+esc(label)+'" value="'+esc(p[key]===badNumber?'':p[key])+'" placeholder="'+esc(p[key]===badNumber?'数值不完整，请重填':placeholder)+'">'+
      (unit?'<i>'+esc(unit)+'</i>':'')+'</span></label>';
    const select=(key,label,entries)=>'<label class="pc-field"><span>'+esc(label)+'</span><select data-key="'+key+'" aria-label="'+esc(label)+'">'+
      Object.entries(entries).map(([k,v])=>'<option value="'+k+'" '+(k===p[key]?'selected':'')+'>'+esc(v[0])+'</option>').join('')+'</select></label>';
    const block=(key,title,content,open=false)=>'<details data-fold="'+key+'" '+(open?'open':'')+'><summary>'+esc(title)+'</summary><div class="pc-folddown">'+content+'</div></details>';
    const pair=(a,b)=>'<div class="pc-pair">'+a+b+'</div>';
    const model=p.process, mold=isMold(p), profile=model==='profile',die=model==='die';
    const axes=(profile?['auto']:[]).concat(['X','Y','Z','custom']);
    const dir=(mold||profile)?'<div class="pc-dir"><span>'+dirLabel(p)+'</span><div class="pc-switch">'+
      axes.map(k=>'<button type="button" data-axis="'+k+'" aria-pressed="'+(p.axis===k)+'">'+(k==='custom'?'自定':k==='auto'?'自动':k)+'</button>').join('')+'</div></div>'+
      (p.axis==='custom'?'<div class="pc-triplet">'+['nx','ny','nz'].map((k,i)=>field(k,'向量 '+'XYZ'[i],'','','')).join('')+'</div>':''):'';
    let craft='';
    if(mold) craft=dir+'<div data-calc="footprint"></div>'+
      pair(field('pressure',die?'峰值金属比压':'等效型腔压力','MPa'),field('cavities','模穴数','穴','','min="1"'))+
      pair(field('runner',die?'浇道 / 溢流附加':'流道附加投影','%'),field('safety','安全系数','倍','','min="1"'))+
      field('manualProjected','单穴投影覆盖值','cm²','留空按模型计算')+
      '<div data-calc="craft"></div><p>上述参数为示例。按分型面设置方向，附加比例以零件投影为基数。'+
      (die?'请计入料饼、溢流及浇排系统。':'请用型腔内等效压力，勿填液压表读数。')+'</p>';
    if(profile) craft=profileInput({p,dir,field,pair,block,details,count:selection.length});
    const locked=model==='cnc'&&stockSources.get(lastKey);
    if(locked)craft='<div class="pc-fit">'+rows(stockNote(locked))+
        '<div class="pc-fit-actions"><button type="button" data-action="stock">重选摆向</button>'+
        '<button type="button" data-action="unstock">恢复原坯</button></div></div><div data-calc="craft"></div>';
    else if(model==='cnc') craft='<p>留空按装配轴向的包络取值。可增加夹持和加工余量。</p><div class="pc-triplet">'+
      ['blankX','blankY','blankZ'].map((k,j)=>field(k,'坯料 '+'XYZ'[j],'mm',fmt(g.dims[j],2))).join('')+'</div><div data-calc="craft"></div>';
    if(model==='sheet')craft='<p>请填单件展开坯料，另用材料利用率计入整板排样损耗。</p><div class="pc-triplet">'+
      field('plateLength','展开长','mm')+field('plateWidth','展开宽','mm')+field('thickness','板厚','mm')+'</div><div data-calc="craft"></div>';
    el.innerHTML='<div class="pc-title"><strong>'+fmt(selection.length,0)+' 件'+(selection.length>1?' · 同材合计':' · 几何属性')+'</strong><span><button type="button" data-action="compare">工艺对比 ↓</button>　<button type="button" data-action="clear">重置参数</button></span></div>'+
      pair(select('process','制造工艺',processes),select('material','材料假设',materials))+
      (profile?'<div data-calc="lead"></div>':'')+
      '<div data-calc="geometry"></div>'+
      block('adjust','手填 CAD 净体积',field('cadVolume','所选合计净体积','cm³','留空按图纸核对'),details.adjust || !!g.invalid&&!g.pending)+
      '<div class="pc-rule"></div>'+
      pair(field('density','参考密度','g/cm³'),field('price','未税原料价','元/kg','待填'))+
      (craft?'<div class="pc-rule"></div>'+craft:'')+
      (mold&&openPress&&selection.length===1?'<button class="pc-expand" type="button" data-action="press">机台与穴数 · 比较两套方案 →</button>':'')+
      (profile&&openStation&&selection.length===1?'<button class="pc-expand" type="button" data-action="station">沿轴查截面 · 定位孔槽与变化 →</button>':'')+
      ((profile||locked?.kind==='round')&&openCuts?'<button class="pc-expand" type="button" data-action="cut">定尺排料 · 核算整支采购量 →</button>':'')+
      '<div class="pc-rule"></div><div data-calc="subtotal"></div>'+
      block('cost','用量、机时与模具分摊',
        pair(field('utilization',profile?'预算收得率 · 对照':'材料利用率','%','','min="0" max="100"'),field('yield','成品良率','%','','min="0" max="100"'))+
        pair(field('hourly','机时费','元/h'),field('cycle',mold?'每模周期':'单件周期','s'))+
        pair(field('tool','模具 / 工装费','元'),field('lot','合格品摊销量',selection.length>1?'组':'件'))+
        field('extra','后加工与其他费用',selection.length>1?'元/组':'元/件')+
        '<div data-calc="breakdown"></div><p>小计 =（投料 + 机台 + 后加工）÷ 良率 + 模费分摊。空白费用不计，税运、利润与未计回收另核。</p>',details.cost)+
      block('impact','价格敏感项','<div data-calc="impact"></div>',details.impact)+
      '<div data-calc="scenarios"></div><div data-calc="caution"></div><div class="pc-rule"></div><div class="pc-title"><strong>询价核对</strong>'+
      '<a href="./procurement-guide.html" target="_blank" rel="noopener">算法与边界 ↗</a></div><ul data-calc="risks"></ul>';
    if(profile&&selection.length===1){
      const lead=by('lead');
      lead.append(el.querySelector('.pc-dir'));
      if(p.axis==='custom')lead.append(el.querySelector('.pc-triplet'));
      lead.append(by('sample'));
    }
    if(capacityNotice()){
      for(const field of el.querySelectorAll('input,select,button'))field.disabled=true;
    }
    for(const fold of el.querySelectorAll('details')){
      fold.addEventListener('toggle',()=>{details[fold.dataset.fold]=fold.open;});
    }
  }
  function showImage(container){
    if(!projection?.preview) return;
    const c=container.querySelector('canvas');
    if(!c) return;
    const ctx=c.getContext('2d'), image=ctx.createImageData(128,128);
    for(let i=0;i<projection.preview.length;i++) if(projection.preview[i]){
      image.data.set([20,137,126,255],i*4);
    }
    ctx.putImageData(image,0,0);
    const r=projection.dims[0]/projection.dims[1];
    c.style.width=Math.max(1,Math.round(Math.min(68,46*r)))+'px';
    c.style.height=Math.max(1,Math.round(Math.min(46,68/r)))+'px';
  }
  function update(){
    if(!g) return;
    const mold=isMold(p), profile=p.process==='profile';
    const count=selection.length;
    g.stockFit=stockSources.get(lastKey)||null;
    const r=estimate(g,p,projection,count);
    const invalid=invalidParameters(p);
    for(const field of el.querySelectorAll('input[data-key]')){
      const key=field.dataset.key, bad=invalid.includes(key);
      field.setCustomValidity(bad?fieldRequirement(key):'');
      field.setAttribute('aria-invalid',String(bad));
    }
    const procMsg=projStatus||projError;
    currentReport=buildRows(g,p,r,projection,count,procMsg);
    const section=profile&&sectionSources.get(lastKey);
    if(section){
      const source=['截面取值依据',section+' · 按二维正截面作为毛料假设，未随剖面移动而重算'];
      currentReport.rows.push(source);currentReport.publicRows.push(source);
    }
    currentReport.pending=!!projStatus||!!(g.pending&&!r.hasManualVolume);
    const bad=g.invalid && !r.hasManualVolume;
    by('geometry').innerHTML='<div class="pc-metrics">'+spot('试算 · ρ '+fmt(r.density,4),mass(r.mass))+spot(r.hasManualVolume?'净体积 · 手填':'净体积',vol(r.volume))+'</div>'+
      '<div class="pc-dims">'+rows([['X × Y × Z',dims(g.dims)],['包络体积',vol(g.envelope)],['表面积',u(g.area/100,'cm²')]])+'</div>'+
      (count===1&&openStock&&['basic','cnc'].includes(p.process)&&!(p.process==='cnc'&&g.stockFit)?
        '<button class="pc-expand" type="button" data-action="stock">毛坯摆向 · 矩形坯与圆棒 →</button>':'')+
      (count===1&&p.process==='basic'?'<button class="pc-expand" type="button" data-action="openProfile">挤压毛坯 · 还原截面与核重 →</button>':'')+
      warning(bad?issueDetails(g)+(g.pending?'。核对完成后自动更新。':'。重量待确认，可补填全部所选件的净体积。'):count>1?'按同材合计，体积相加不扣重叠。':'')+
      (g.evidence.length?'<div class="pc-dims pc-verify">'+rows(g.evidence)+'</div>':
       !bad && !r.hasManualVolume?'<p class="pc-check">闭合边检查通过 · 网格近似值</p>':'')+
      warning(g.coLocated?'疑似重复装配。合计含同位项，计价前请核对清单。':'')+warning(capacityNotice())+
      (invalid.length?'<div class="pc-warning">小计暂停。'+esc(fieldRequirement(invalid[0]))+
        '。<button type="button" data-fix="'+invalid[0]+'">定位修改</button></div>':'');
    if(mold){
      const box=by('footprint');
      box.innerHTML='<div class="pc-projection">'+(projection?.preview?'<div class="pc-mask"><canvas width="128" height="128" aria-label="当前方向轮廓"></canvas></div>':'')+
        '<div><small>'+esc(r.manualProjected?'单穴投影 · 手填':'单穴投影 · 轮廓并集')+'</small><b>'+
        (r.projected?u(r.projected/100,'cm²',3):esc(projStatus || '待确认'))+'</b>'+
        (projection?.area && r.manualProjected?'<small>模型 '+u(projection.area/100,'cm²',3)+'</small>':'')+'</div></div>';
      showImage(box);
      by('craft').innerHTML=rows([['总承压投影',r.totalProjected?u(r.totalProjected/100,'cm²',3):'—']])+
        '<div class="pc-sum"><span>估算锁模力</span><b>'+u(r.forceTf,'tf',2)+'</b></div>';
    }
    if(profile)renderExtrusion({by,r,p,projection,section,count,projStatus:procMsg,u,mass,price,rows,warning,esc,vol});
    if(p.process==='cnc'||p.process==='sheet')
      by('craft').innerHTML=rows([['毛坯体积',vol(r.blankVolume)],['毛坯重量',mass(r.rawMass)],['去料率',u(r.removal,'%')]]);
    const current=scenarioStatus(g,p,r,{projection,count,busy:projStatus,failed:projError});
    const unit=count>1?'组':'件';
    by('subtotal').innerHTML=rows([['投料 · 每投产'+unit,Number.isFinite(r.stock)?mass(r.stock):current.stockLabel]])+
      '<div class="pc-sum"><span>每合格'+unit+' · 未税小计</span><b>'+(Number.isFinite(r.cost)?price(r.cost):current.costLabel)+'</b></div>'+
      completion(p,current)+(current.scope?'<p>'+(current.scope==='仅原料'?'仅计原料':'已计入'+esc(current.scope))+'。税运、利润与未填费用另核。</p>':'');
    const fee=(v,a,b)=>a===''&&b===''?'未填未计':Number.isFinite(v)?price(v):'待补齐';
    by('breakdown').innerHTML=rows([[p.process==='profile'?'投料与挤压净额':'投料成本',Number.isFinite(r.materialCost)?price(r.materialCost):p.price===''?'待填料价':'待核用量'],
      ['机台成本',fee(r.machineCost,p.hourly,p.cycle)],['分摊模费',fee(r.toolCost,p.tool,p.lot)]]);
    const drivers=costDrivers(r,p);
    by('impact').parentElement.parentElement.hidden=!drivers;
    by('impact').innerHTML=drivers ? rows([['已计费用最大项',drivers.main+' · '+fmt(drivers.share,1)+'%'],
      ...drivers.impact.map(([what,delta])=>[what,'+'+price(delta)])])+
      '<p>逐项变动，其余输入不变。仅显示已计入费用的影响。</p>':'';
    const scenarios=choices.get(lastKey)?.scenarios;
    const extras=Object.keys(processes).filter(k=>k!==p.process&&!scenarios?.has(k));
    const append=extras.length?'<select data-add-scenario aria-label="添加对比工艺"><option value="">＋ 添加工艺</option>'+
      extras.map(k=>'<option value="'+k+'">'+esc(processes[k][0])+'</option>').join('')+'</select>':'';
    by('scenarios').innerHTML=
      '<div class="pc-compare"><div class="pc-title"><strong>同一选择 · 工艺对比</strong>'+append+'</div>'+
      '<p>每投产'+unit+'的净重和投料，对应每合格'+unit+'的未税小计。点击方案切换。</p>'+
      '<div class="pc-amounts"><span>净重 g</span><span>投料 g</span><span>未税小计</span></div>'+
      (scenarios?[...scenarios.values()]:[p]).map(s=>{
        if(s===p)return comparisonRow(p,r,current,true);
        const alt={...s,cadVolume:p.cadVolume};
        const proj=directions.get(directionKey(alt));
        const rr=estimate(g,alt,proj,count);
        return comparisonRow(alt,rr,scenarioStatus(g,alt,rr,{projection:proj,count}),false);
      }).join('')+'<p>各方案共用净体积。请核对材质、良率和已计范围，空白费用未计入。</p></div>';
    by('caution').innerHTML=warning([projError,...r.issues].filter(Boolean).join('。'));
    by('risks').innerHTML=r.risks.filter(t=>!t.startsWith('所选零件')&&!t.includes('未通过网格')).map(t=>'<li>'+esc(t)+'</li>').join('');
    onChange();
  }
  function clearWork(){
    epoch++;
    clearTimeout(timer); timer=null;
    worker?.terminate();worker=null;
  }
  function run(task,parts,normal,done,fail){
    try {
      const token=epoch;
      if(!worker) worker=new Worker(new URL('./procurement-worker.js',import.meta.url),{type:'module'});
      if(task.startsWith('profile'))timer=setTimeout(()=>{if(token===epoch)fail('截面计算超时，请简化成单件或降低精度后再试。')},25000);
      worker.onmessage=({data})=>{
        if(token!==epoch) return;
        if(data.error) fail(data.error); else done(data);
      };
      worker.onerror=e=>{
        e.preventDefault();
        if(token===epoch) fail('本地几何计算失败，请缩小选择范围并检查程序文件。');
      };
      worker.onmessageerror=()=>{if(token===epoch) fail('无法读取测算结果');};
      const transfers=[], seen=new Map(), items=parts.map(part=>serialize(part,transfers,seen));
      worker.postMessage({task,items,normal,volume:g?.volume},transfers);
    } catch(e){fail(e.message);}
  }
  function computeDirection(){
    clearWork();
    projStatus=projError=''; projection=null;
    const mold=isMold(p), profile=p.process==='profile';
    if(mold || profile){
      const n=direction(p,g.dims);
      if(profile&&selection.length!==1)projError='只对单件推算挤压坯。';
      else if(!n) projError='请填写三个方向分量，且不能全为 0';
      else if(directions.has(directionKey(p))) projection=directions.get(directionKey(p));
      else if(selection.reduce((s,part)=>s+faceCount(part),0)>1500000 || selection.length>250)
        projError=mold?'方向分析请缩小到单件或子装配，也可手填单穴投影。':'超过 150 万面。请简化单件后再核对全长投影，暂不计价。';
      else {
        projStatus=mold?'计算投影中…':'叠合全长截面中…';
        timer=setTimeout(()=>run(mold?'project':p.axis==='auto'?'profile-auto':'profile',selection,n,({result})=>{
          clearWork();projection=result;projStatus='';
          directions.set(directionKey(p),result);
          if(directions.size>24) directions.delete(directions.keys().next().value);
          update();
        },msg=>{clearWork();projStatus='';projError=msg;update();}),90);
      }
    }
    update();
  }
  function pending(){
    const state=[['状态',fault||phase]];
    currentReport={title:'采购测算',rows:state,risks:[],publicRows:state,financialRows:[],pending:!manual&&!fault};
    el.innerHTML='<div class="pc-wait"><strong>'+esc(fault||phase)+'</strong>'+
      (manual||fault?'<button type="button" data-action="start">'+(fault?'重新测算':'开始测算')+'</button>':
        '<button type="button" data-action="stop">取消测算</button>')+'</div>';
    onChange();
  }
  function summary(){
    // Worker batches may arrive after already cached results. Join by mesh identity, never by position.
    const checked=selection.map(part=>qualify(cache.get(part.mesh).value,part.cad));
    g=summarize(checked);
    g.basis=[...new Set(checked.map(x=>x.basis).filter(Boolean))].join(' · ');
    g.evidence=selection.some(part=>part.cad)?evidenceRows(checked):[];
    const overlap=selection.length>1?samePlace(selection):null;
    g.coLocated=overlap?.size||0;
    if(g.coLocated)g.evidence.push(['数量待核','疑似同位 '+g.coLocated+' 项，仍逐项计重，请确认有无重复装配']);
    g.pending=selection.some(part=>part.cad?.pending);
  }
  function refreshNative(invalidate=false){
    if(!g||!g.pending&&!invalidate)return;
    directions.clear();summary();computeDirection();
  }
  function calculate(){
    clearWork();manual=false;fault='';phase='正在核对三角网格…';pending();
    const results=[],total=selection.length;
    let index=0;
    const fail=msg=>{clearWork();fault=msg;pending();};
    function next(){
      const batch=[];
      let triangles=0;
      while(index<total && triangles<180000 && batch.length<96){
        const part=selection[index++], cached=cache.get(part.mesh);
        if(cached?.key===shapeKey(part)) results.push(cached.value);
        else{
          if(faceCount(part)>2400000 || part.mesh.geometry.attributes.position.count>6000000){
            fail('单件网格超出本地校验预算，请先降低网格精度。');return;
          }
          batch.push(part);triangles+=faceCount(part);
        }
      }
      if(!batch.length){
        clearWork();
        summary();phase='';
        standardView();computeDirection();return;
      }
      run('measure',batch,null,({results:chunk})=>{
        chunk.forEach((value,j)=>cache.set(batch[j].mesh,{key:shapeKey(batch[j]),value}));
        results.push(...chunk);
        if(total>96){phase='已测算 '+results.length+' / '+total+' 件';pending();}
        next();
      },fail);
    }
    if(total<=96 && selection.every(part=>cache.get(part.mesh)?.key===shapeKey(part))) next();
    else timer=setTimeout(next,65);
  }
  function setSelection(parts){
    const key=parts.map(x=>x.id).sort((a,b)=>a-b).join(',');
    if(lastKey===key && selection[0]?.mesh===parts[0]?.mesh) return;
    clearWork();
    selection=parts.slice();lastKey=key;
    const saved=choices.get(key);
    p=saved?.scenarios.get(saved.active)||defaults();
    currentReport=g=projection=null;projError=projStatus=fault=phase='';manual=false;
    if(!parts.length){
      el.innerHTML='<div class="pc-empty"><svg width="38" height="38" viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M4 12 19 4l15 8-15 8Zm0 0v16l15 8m0-16v16l5-2.8M34 12v7"/><circle cx="30" cy="27" r="6"/><path d="m34 32 5 5"/></svg><b>选择要核价的零件</b><p>在模型或零件树中点选，查看体积、重量与用料。选择制造工艺后，可试算型材米重或锁模力。</p></div>';
      onChange();return;
    }
    if(parts.length>350 || parts.reduce((s,x)=>s+faceCount(x),0)>900000){
      manual=true;phase='已选 '+fmt(parts.length,0)+' 件，建议按相同材料分批核价。';pending();
    }else calculate();
  }
  function remember(){
    const prior=choices.get(lastKey);
    const choice=prior||{scenarios:new Map(),label:selection[0].name};
    if(!prior)references+=selection.length;
    choice.active=p.process;
    choice.scenarios.set(p.process,p);
    // CAD volume is shared by all process comparisons for a given selection.
    for(const scenario of choice.scenarios.values())scenario.cadVolume=p.cadVolume;
    choices.set(lastKey,choice);
    if(!prior&&choices.size===257)notify('已记录 257 组测算，前面的方案全部保留。请保存底稿备份。');
    if(!prior&&(choices.size===scenarioCapacity.groups||references===scenarioCapacity.references))
      notify('测算记录已达上限，请先保存底稿。已有方案仍可修改。');
  }
  el.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if(!b) return;
    if(b.dataset.action==='start'){calculate();return;}
    if(b.dataset.action==='stop'){
      clearWork();manual=true;phase='测算已停止，选择已保留。';pending();return;
    }
    if(!g||capacityNotice()) return;
    if(b.dataset.action==='compare'){
      by('scenarios')?.scrollIntoView?.({block:'start'});
      return;
    }
    if(b.dataset.complete){
      const key=b.dataset.complete,process=b.dataset.for;
      const changed=process!==p.process;
      if(changed){
        if(!choices.get(lastKey)?.scenarios.has(process))return;
        const select=el.querySelector('[data-key="process"]');
        select.value=process;select.dispatchEvent(new Event('change',{bubbles:true}));mark();
      }
      if(key==='project'&&!changed)computeDirection();
      if(['extrusion','stockKind','stockOD','stockID','fillMask'].includes(key)&&projection?.shape){el.querySelector('[data-action="extrusion"]')?.click();return}
      if(key==='stock'&&openStock){drillStock();return}
      const field=el.querySelector('[data-key="'+key+'"]')||
        el.querySelector('[data-axis][aria-pressed="true"]')||el.querySelector('[data-key="process"]');
      const fold=field.closest('details');
      if(fold)fold.open=true;
      field.focus({preventScroll:true});field.scrollIntoView?.({block:'center'});
      return;
    }
    if(b.dataset.action==='openProfile'){
      const select=el.querySelector('[data-key="process"]');select.value='profile';mark();select.dispatchEvent(new Event('change',{bubbles:true}));return;
    }
    if(b.dataset.action==='supplierCheck'&&projection?.shape){
      const q=projection,item=selection[0],r=estimate(g,p,q,1),endA=+p.endA,endB=+p.endB;
      if(!r.design||!r.blankLength||!r.density||q.reason)return notify('请先核对轴向、密度和试坯余量');
      import('./extrusion-compare.js').then(({compareSupplier})=>{
        if(q===projection&&item===selection[0])return compareSupplier({part:item,projection:q,design:r.design,length:r.blankLength,density:r.density,endA,endB});
      }).catch(err=>notify(err.message||'无法打开来料复核'));return;
    }
    if(b.dataset.action==='extrusion'&&projection?.shape){
      const q=projection,item=selection[0];
      import('./extrusion-view.js').then(({openExtrusion})=>{
        if(q!==projection||item!==selection[0])return;
        openExtrusion(item,q,p,estimate(g,p,q,1),values=>{
          if(q!==projection||item!==selection[0])return;
          if(+p.stockKind!==values.stockKind){
            const reset=p.manualSection||p.supplierMeter||p.chipMass||p.chipPrice||p.extrudeFee;
            if(reset)notify('已换料型，清除旧截面、米重、挤压费和回收数据。请核对料价。');
            sectionSources.delete(lastKey);p.manualSection=p.supplierMeter=p.chipMass=p.chipPrice=p.extrudeFee='';
          }
          Object.assign(p,values);remember();standardView();update();mark();
        });
      }).catch(err=>notify(err.message||'三维试坯打开失败'));return;
    }
    if(b.dataset.action==='station'){drillStation();return}
    if(b.dataset.action==='press'){drillPress();return}
    if(b.dataset.action==='stock'){drillStock();return}
    if(b.dataset.action==='cut'){drillCuts();return}
    if(b.dataset.action==='unstock'){
      stockSources.delete(lastKey);mark();standardView();update();notify('已恢复原 CNC 坯料尺寸');return;
    }
    if(b.dataset.fix){
      const key=b.dataset.fix;
      if(!invalidParameters(p).includes(key))return;
      if(['nx','ny','nz'].includes(key)&&p.axis!=='custom'){
        p.axis='custom';remember();standardView();computeDirection();
      }
      const field=el.querySelector('[data-key="'+key+'"]');
      if(field){
        const fold=field.closest('details');
        if(fold)fold.open=true;
        field.focus();field.scrollIntoView({block:'center'});
      }
      return;
    }
    if(b.dataset.scenario && b.dataset.scenario!==p.process){
      const chooser=el.querySelector('[data-key="process"]');
      chooser.value=b.dataset.scenario;
      chooser.dispatchEvent(new Event('change',{bubbles:true}));
    }else if(b.dataset.action==='clear'){
      sectionSources.delete(lastKey);stockSources.delete(lastKey);
      if(choices.delete(lastKey))references-=selection.length;
      p=defaults();details={adjust:false,cost:false};
      projection=null;standardView();computeDirection();notify('已重置当前选择的参数');
    }else if(b.dataset.axis && b.dataset.axis!==p.axis){
      if(p.process==='profile')resetAxisInputs();
      p.axis=b.dataset.axis;remember();projection=null;standardView();computeDirection();
    }
  });
  el.addEventListener('change',e=>{
    if(g&&!capacityNotice()&&e.target.matches('[data-add-scenario]')&&Object.hasOwn(processes,e.target.value)){
      const select=el.querySelector('[data-key="process"]');
      select.value=e.target.value;select.dispatchEvent(new Event('change',{bubbles:true}));
      by('scenarios')?.scrollIntoView?.({block:'start'});mark();return;
    }
    const key=e.target.dataset.key;
    if(!g||!key||e.target.tagName!=='SELECT'||capacityNotice()) return;
    const value=e.target.value;
    if(key==='process'){
      const prev=p;
      if(value!==p.process&&!choices.has(lastKey))remember();
      const known=choices.get(lastKey)?.scenarios.get(value);
      p=known||defaults(value);p.cadVolume=prev.cadVolume;
      if(!known && prev.material===p.material){p.density=prev.density;p.price=prev.price;}
      projection=null;remember();standardView();computeDirection();
    }else if(key==='material'){
      p.material=value;
      if(value!=='custom') p.density=materials[value][1];
      p.price='';
      if(p.process==='profile'){
        p.chipMass=p.chipPrice=p.extrudeFee=p.supplierMeter='';
        for(const key of ['chipMass','chipPrice','extrudeFee','supplierMeter']){const f=el.querySelector('[data-key="'+key+'"]');if(f)f.value=''}
      }
      el.querySelector('[data-key="density"]').value=p.density;
      el.querySelector('[data-key="price"]').value='';
      remember();update();
    }
  });
  function resetAxisInputs(){
    if(+p.stockKind||p.manualSection||p.supplierMeter||+p.fillMask||+p.outerSkin||+p.innerSkin||+p.endA||+p.endB||p.chipPrice||p.chipMass)notify('已换轴，清除原方向的截面、米重、留量、补孔和回收数据。');
    sectionSources.delete(lastKey);
    for(const [key,value] of Object.entries({manualSection:'',supplierMeter:'',stockKind:0,stockOD:'',stockID:'',fillMask:0,outerSkin:0,innerSkin:0,endA:0,endB:0,chipMass:'',chipPrice:''})){
      p[key]=value;
      const field=el.querySelector('[data-key="'+key+'"]');
      if(field)field.value=value;
    }
  }
  el.addEventListener('input',e=>{
    const key=e.target.dataset.key;
    if(!g||!key||e.target.tagName!=='INPUT'||capacityNotice()) return;
    if(p.process==='profile'&&['nx','ny','nz'].includes(key))resetAxisInputs();
    if(p.process==='profile'&&key==='manualSection')sectionSources.delete(lastKey);
    if(key==='density'&&p.process==='profile'){
      p.material='custom';el.querySelector('[data-key="material"]').value='custom';
      if(+p.density!==+e.target.value){
        const old=['price','chipMass','chipPrice','extrudeFee','supplierMeter'];
        if(old.some(k=>p[k]!==''))notify('密度已变，已清除原料价、挤压费、供方米重和回收数据。');
        for(const k of old){p[k]='';const f=el.querySelector('[data-key="'+k+'"]');if(f)f.value=''}
      }
    }
    p[key]=e.target.validity?.badInput?badNumber:e.target.value;remember();
    if(['nx','ny','nz'].includes(key)) computeDirection(); else update();
  });
  function reset(){
    cache=new WeakMap();choices.clear();stockSources.clear();sectionSources.clear();directions.clear();lastKey=null;references=0;details={adjust:false,cost:false};
    setSelection([]);
  }
  function physicalBasis(parts){
    const same=parts.length===selection.length&&parts.every((part,i)=>part===selection[i]);
    return {density:same&&g&&Number.isFinite(+p.density)&&+p.density>0?+p.density:null,
      material:same&&g?materials[p.material]?.[0]||'自定义':'',
      manual:same&&g&&Number(p.cadVolume)>0,
      manualVolumeMm3:same&&g&&+p.cadVolume>=1e-12&&+p.cadVolume<=1e15 ? +p.cadVolume*1000 : null,
      meshes:parts.map(part=>{const x=cache.get(part.mesh);return x?.key===shapeKey(part)?x.value:null})};
  }
  function report(){
    return currentReport||{title:'采购测算',rows:[],risks:[],publicRows:[],financialRows:[],pending:false};
  }
  el.innerHTML='<div class="pc-empty"><b>点选零件后查看属性与测算</b></div>';
  function saveState({snapshot=false}={}){
    const doc=saveScenarios(choices);
    if(!snapshot&&doc.version===2){
      const notices=[];
      if(choices.size>256)notices.push('已保留全部 '+choices.size+' 组测算，请用新版查看器打开');
      outer:for(const [key,choice] of choices){
        for(const scenario of choice.scenarios.values()){
          const [k]=invalidParameters(scenario);
          if(!k)continue;
          const ids=key.split(',');
          const label=String(choice.label||'#'+ids[0]).slice(0,30)+(ids.length>1?'等 '+ids.length+' 件':'');
          notices.push('已保留错误值，待核 '+label+' · '+processes[scenario.process][0]+' · '+fieldNames[k]+'，请点“定位修改”');
          break outer;
        }
      }
      if(notices.length)notify(notices.join('。'));
    }
    return doc;
  }
  function restoreState(obj,parts){
    const next=loadScenarios(obj,parts);
    if(!next) return false;
    const current=selection;
    const byId=new Map(parts.map(part=>[part.id,part]));
    references=0;
    for(const [key,choice] of next){
      const ids=key.split(',');
      choice.label=byId.get(Number(ids[0]))?.name;
      references+=ids.length;
    }
    sectionSources.clear();stockSources.clear();choices=next;lastKey=null;
    setSelection(current);return true;
  }
  function readGeometry(){
    return {g,basis:g?.basis||'',waiting:currentReport?.pending,message:manual?'选择范围较大，可缩小范围查看体积。':fault};
  }
  return {readGeometry,setSelection,reset,applyStock,exportStocks,importStocks,drillCuts,drillStock,priorProfile,applyProfile,exportSources,importSources,refreshNative,report,physicalBasis,saveState,restoreState};
}
