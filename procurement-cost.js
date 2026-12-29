import {profileAmounts,profileMoney,profileDefaults,profileLimits,profileLabels} from './extrusion-cost.js';
import {stockVolume} from './stock-geometry.js';
// Geometry uses mm, mm² and mm³. Inputs from the panel have explicit unit labels.
export const materials={
  al:['铝合金 / 6063',2.7],al61:['6061-T6',2.7],al63:['6063-T5',2.7],alRef:['铝 · 牌号待核',2.7],adc:['压铸铝 / ADC12',2.74],mg:['镁合金 / AZ91D',1.81],
  zinc:['锌合金 / Zamak 3',6.6],steel:['碳钢',7.85],sus:['不锈钢 / 304',7.93],
  cu:['紫铜',8.96],brass:['黄铜',8.5],abs:['ABS',1.05],pc:['PC',1.2],pcabs:['PC＋ABS',1.15],
  pp:['PP',.9],pom:['POM',1.41],pa:['PA66-GF30',1.36],custom:['自定义',null]
};
export const processes={
  basic:['材料估算','al'],profile:['挤压型材','al'],die:['压铸','adc'],injection:['注塑','abs'],
  cnc:['CNC 加工','al'],sheet:['钣金冲压','steel']
};
export const defaults=(process='basic')=>{
  const material=processes[process][1], die=process==='die';
  return {
    ...profileDefaults,process,material,density:materials[material][1],cadVolume:'',price:'',utilization:100,yield:100,
    axis:process==='profile'?'auto':'Z',nx:0,ny:0,nz:1,manualProjected:'',pressure:die?60:40,
    cavities:1,runner:die?25:15,safety:1.25,manualSection:'',saw:0,blankX:'',blankY:'',blankZ:'',
    cycle:'',hourly:'',tool:'',lot:'',extra:'',plateLength:'',plateWidth:'',thickness:''
  };
};
export function isMold(p){return p.process==='injection'||p.process==='die';}
export function direction(p,dims){
  const axis=p.axis==='auto'?'XYZ'[dims.indexOf(Math.max(...dims))]:p.axis;
  if(axis==='custom'){
    const v=[p.nx,p.ny,p.nz].map(n=>Number(n));
    if([p.nx,p.ny,p.nz].some(missing) || !v.every(Number.isFinite) || !Math.hypot(...v)) return null;
    return v;
  }
  return [...'XYZ'].map(l=>Number(l===axis));
}
const missing=v=>v===''||v===null||v===undefined;
const valid=(n,min=0,max=Infinity)=>!missing(n)&&Number.isFinite(+n)&&+n>=min&&+n<=max;
const positive=n=>valid(n)&&+n>0;
const integer=n=>positive(n)&&Number.isSafeInteger(+n);
const percent=n=>positive(n)&&+n<=100;
const some=(...args)=>args.some(n=>!missing(n));
// Net weight g = V(mm³) × ρ(g/cm³) / 1000.
// Meter weight kg/m = section(mm²) × ρ(g/cm³) / 1000.
// 1 MPa = 1 N/mm², 1 metric tonne-force = 9806.65 N.
export function estimate(g,p,projection=null,count=1){
  // Accept direct 2.1 callers supplying an old equal offset over defaults.
  // Stored records go through strict, mutually exclusive schemas below.
  if(Object.hasOwn(p,'skin')&&!p.outerSkin&&!p.innerSkin)p={...p,outerSkin:p.skin,innerSkin:p.skin};
  // A bad draft value must never be interpreted as "leave blank to use CAD".
  // Preserve the original value in the editor and invalidate only the calculation copy.
  const invalid=invalidParameters(p);
  if(invalid.length){
    p={...p};
    for(const key of invalid)p[key]=badNumber;
  }
  const r={issues:[],risks:[],hasManualVolume:!missing(p.cadVolume)};
  const process=p.process, mold=isMold(p);
  const error=(msg)=>{r.issues.push(msg);return null;};
  const warn=(msg)=>r.risks.push(msg);
  if(count>1) warn('所选零件合为一组，按相同密度计算，体积相加不扣交叠。混合材料请分别核价。');
  if(g.invalid) warn(g.invalid+' 件未通过网格校验。用原始 CAD 复核实体与净体积。');
  if(g.degenerate) warn('已忽略网格中重复顶点形成的退化面，薄壁与小孔需核实。');
  r.volume=r.hasManualVolume ? (positive(p.cadVolume)?+p.cadVolume*1000:error('手填净体积须大于 0')):g.volume;
  if(count===1 && r.volume!=null && g.envelope>0 && r.volume>g.envelope*1.001){
    r.volume=error('净体积大于包络，请核对单位和模型');
  }
  r.density=positive(p.density)?+p.density:error('材料密度须大于 0');
  r.mass=r.volume!=null && r.density!=null ? r.volume*r.density/1000:null;
  r.rawMass=r.mass;
  const productivity=percent(p.utilization)?+p.utilization/100:error('材料利用率须在 0 到 100% 之间且不为 0');
  const yieldRate=percent(p.yield)?+p.yield/100:error('良率须在 0 到 100% 之间且不为 0');
  r.cavities=mold?(integer(p.cavities)?+p.cavities:error('模穴数须为正整数')):1;
  if(mold){
    r.manualProjected=!missing(p.manualProjected);
    r.projected=r.manualProjected ? (positive(p.manualProjected)?+p.manualProjected*100:error('单穴投影须大于 0')):projection?.area>0?projection.area:null;
    let press=positive(p.pressure)?+p.pressure:error('型腔压力须大于 0');
    let runner=valid(p.runner)?1+(+p.runner/100):error('附加投影比例不能为负或留空');
    let margin=valid(p.safety,1)?+p.safety:error('锁模安全系数须不小于 1');
    if (r.projected && r.cavities && runner){
      r.totalProjected = r.projected*r.cavities*runner;
      if (press && margin){
        r.forceKn=r.totalProjected*press*margin/1000;
        r.forceTf=r.forceKn/9.80665;
      }
    }
    if(count>1 && !r.manualProjected) warn('单穴投影按所选装配轮廓并集。分开排模时请改填真实排布面积，并检查穴数是否重复。');
    if(!r.manualProjected && projection?.spread>.015) warn('两档投影采样差异超过 1.5%，细长或多孔轮廓请由 CAD 复测。');
    if(!r.manualProjected && projection && !r.projected) warn('此方向无有效投影。请调整开模方向或填入单穴投影。');
    warn(process==='die'?'核对压射峰值、浇道、料饼与溢流投影、压室容量、排气和缩孔。':'核对型腔压力分布、流道、注射量、排气、缩水与熔接线。');
    warn('锁模力只用于初筛。核对分型、滑块侧推、拉杆间距、模厚与开模行程，再由模厂定机。');
  } else if(process==='profile'){
    profileAmounts(g,p,projection,r,count);
  } else if(process==='cnc'||process==='sheet'){
    const sheet=process==='sheet';
    const locked=!sheet&&count===1?g.stockFit:null;
    const raw=locked?locked.size:sheet ? [p.plateLength,p.plateWidth,p.thickness]:[p.blankX,p.blankY,p.blankZ].map((a,j)=>missing(a)?g.dims[j]:a);
    const good=raw.every(positive);
    r.blankDims=good?raw.map(Number):null;
    if(!good && (!sheet||raw.some(v=>!missing(v)&&!positive(v)))) error('坯料尺寸须大于 0');
    if(good && !sheet && !locked && raw.some((d,j)=>+d<g.dims[j]-1e-6))
      r.blankDims=error('坯料小于当前轴向包络，请核对长宽高');
    r.blankVolume=r.blankDims ? (locked?stockVolume(locked.kind,raw):r.blankDims.reduce((vol,n)=>vol*n,1)):null;
    if(locked&&!r.blankVolume)error('毛坯摆向数据异常，需重新核对');
    if(r.blankVolume && r.volume && r.blankVolume<r.volume*.999)
      r.blankVolume=error('毛坯体积小于净体积，需检查展开和单位');
    r.rawMass=r.blankVolume && r.density ? r.blankVolume*r.density/1000:null;
    r.removal=r.blankVolume && r.volume ? Math.max(0,1-r.volume/r.blankVolume)*100:null;
    warn(locked?'按单件定向包络及已设余量计算。请核实采购规格、夹持、工序顺序与实际余量。':sheet?'展开料需核实折弯扣除、排样、冲切搭边、毛刺方向及表面保护。':'按装配坐标的矩形毛坯估算，确认摆向、夹持余量、刀具可达性、薄壁变形与表面要求。');
  } else warn('先确认材质牌号、密度、供货形态、尺寸公差与表面要求。');
  if(process!=='profile')r.stock=r.rawMass!=null && productivity ? r.rawMass/productivity:null;
  if (!missing(p.price) && !valid(p.price)) error('材料单价不能为负');
  r.materialCost=valid(p.price) && r.stock!=null ? r.stock/1000*+p.price:null;
  if(process==='profile')profileMoney(p,r);
  r.machineCost=0;r.toolCost=0;r.extraCost=0;
  if(some(p.hourly,p.cycle))
    r.machineCost=positive(p.cycle)&&valid(p.hourly)&&r.cavities ? +p.cycle*+p.hourly/3600/r.cavities : error('请同时填写单周期秒数和机时费，并核对穴数');
  if(some(p.tool,p.lot))
    r.toolCost=valid(p.tool)&&integer(p.lot)?+p.tool/+p.lot:error('请同时填写模具费和正整数摊销量');
  if(!missing(p.extra)) r.extraCost=valid(p.extra)?+p.extra:error('后加工费不能为负');
  // Yield applies to every attempted part. Tooling is spread over accepted units.
  if(!invalid.length && [r.materialCost,r.machineCost,r.toolCost,r.extraCost,yieldRate].every(Number.isFinite))
    r.cost=(r.materialCost+r.machineCost+r.extraCost)/yieldRate+r.toolCost;
  if(invalid.length)error('小计暂停，请修正'+invalid.map(k=>fieldNames[k]).join('、'));
  if([r.mass,r.stock,r.cost,r.forceTf,r.volume,r.rawMass,r.machineCost,r.materialCost,r.toolCost,r.meterMass,r.section,r.totalProjected].some(v=>v!=null&&!Number.isFinite(v))){
    for (const [k,v] of Object.entries(r)) if(typeof v==='number'&&!Number.isFinite(v)) r[k]=null;
    r.cost=null;error('输入量级过大，请核对单位');
  }
  return r;
}

// Session data is a fixed, unit-specific schema. No user strings enter the DOM
// as source markup. Validate the entire incoming document before any mutation.
const limits={...profileLimits,
  density:[.000001,100],cadVolume:[1e-12,1e15],price:[0,1e12],utilization:[1e-8,100],yield:[1e-8,100],
  nx:[-1e12,1e12],ny:[-1e12,1e12],nz:[-1e12,1e12],manualProjected:[1e-12,1e15],
  pressure:[1e-8,10000],cavities:[1,1e6,true],runner:[0,100000],safety:[1,1000],
  manualSection:[1e-12,1e15],saw:[0,1e9],blankX:[1e-12,1e9],blankY:[1e-12,1e9],blankZ:[1e-12,1e9],
  cycle:[1e-8,1e12],hourly:[0,1e12],tool:[0,1e15],lot:[1,1e15,true],extra:[0,1e12],
  plateLength:[1e-12,1e9],plateWidth:[1e-12,1e9],thickness:[1e-12,1e9]
};
export const scenarioCapacity={groups:8192,references:1000000};
export const badNumber='数值不完整';
export const fieldNames={...profileLabels,
  density:'参考密度',cadVolume:'手填 CAD 净体积',price:'原料单价',utilization:'材料利用率',yield:'成品良率',
  nx:'向量 X',ny:'向量 Y',nz:'向量 Z',manualProjected:'单穴投影覆盖值',pressure:'型腔压力 / 金属比压',
  cavities:'模穴数',runner:'流道附加投影',safety:'安全系数',manualSection:'原坯截面',saw:'单刀锯缝',
  blankX:'坯料 X',blankY:'坯料 Y',blankZ:'坯料 Z',cycle:'周期',hourly:'机时费',tool:'模具 / 工装费',
  lot:'合格品摊销量',extra:'后加工与其他费用',plateLength:'展开长',plateWidth:'展开宽',thickness:'板厚'
};
export function fieldRequirement(key){
  const [lo,hi,whole]=limits[key];
  return fieldNames[key]+'须在 '+lo+' 至 '+hi+' 之间'+(whole?'，并且为整数':'');
}
function inBounds(key,n){
  const [lo,hi,whole]=limits[key];
  return Number.isFinite(n)&&n>=lo&&n<=hi&&(!whole||Number.isSafeInteger(n));
}
function asNumber(v){
  if(typeof v==='number')return v;
  if(typeof v!=='string'||!v.trim())return NaN;
  return Number(v);
}
const numericKeys=Object.keys(limits);
export function invalidParameters(p){
  return numericKeys.filter(k=>p[k]!==''&&!inBounds(k,asNumber(p[k])));
}
function exactRecord(o,names){
  return o && typeof o==='object' && !Array.isArray(o) &&
    Object.keys(o).length===names.length && names.every(name=>Object.hasOwn(o,name));
}
const parameterNames=['process','material','axis',...numericKeys];
const equalOffsets=[...parameterNames.filter(k=>k!=='outerSkin'&&k!=='innerSkin'),'skin'];
const preRound=equalOffsets.filter(k=>!['stockKind','stockOD','stockID'].includes(k));
function checkedValues(source,version){
  // 2.0 stored a single cut loss. Retain its amount once, as one kerf.
  if(exactRecord(source,parameterNames.filter(k=>!Object.hasOwn(profileDefaults,k))))source={...profileDefaults,...source};
  // 2.1 used one distance on both boundaries. Preserve an empty or invalid
  // value as such, including explicit version 2 error markers.
  if(exactRecord(source,equalOffsets)||exactRecord(source,preRound)){
    const {skin,...rest}=source;
    source={...profileDefaults,...rest,outerSkin:skin,innerSkin:skin};
  }
  if(!exactRecord(source,parameterNames) ||
     typeof source.process!=='string' || !Object.hasOwn(processes,source.process) ||
     typeof source.material!=='string' || !Object.hasOwn(materials,source.material) ||
     !['auto','X','Y','Z','custom'].includes(source.axis) ||
     (source.axis==='auto' && source.process!=='profile')) return null;
  const out={process:source.process,material:source.material,axis:source.axis};
  for(const key of numericKeys){
    const n=source[key];
    if(n===''){out[key]='';continue;}
    // Version 2 permits only an explicit invalid marker. No raw strings or
    // out-of-range numbers are accepted through the ordinary numeric path.
    if(version===2&&exactRecord(n,['invalid'])){
      if(n.invalid===null)out[key]=badNumber;
      else if(Number.isFinite(n.invalid)&&!inBounds(key,n.invalid))out[key]=n.invalid;
      else return null;
      continue;
    }
    if(!inBounds(key,n))return null;
    out[key]=n;
  }
  return out;
}
export function saveScenarios(choices){
  const entries=[];
  let version=choices.size>256?2:1;
  for(const [key,choice] of choices){
    const values=[];
    for(const scenario of choice.scenarios.values()){
      const clean={...scenario};
      for(const k of numericKeys){
        if(scenario[k]==='')continue;
        const n=asNumber(scenario[k]);
        if(inBounds(k,n))clean[k]=n;
        else{
          version=2;
          clean[k]={invalid:Number.isFinite(n)?n:null};
        }
      }
      values.push(clean);
    }
    entries.push({ids:key.split(',').map(Number),active:choice.active,values});
  }
  return {version,entries};
}
export function loadScenarios(obj,parts){
  if(!exactRecord(obj,['version','entries']) || ![1,2].includes(obj.version) || !Array.isArray(obj.entries) ||
      obj.entries.length>scenarioCapacity.groups || !Array.isArray(parts)) return null;
  const allowed=new Set(parts.map(m=>m.id)), choices=new Map();
  let total=0;
  for(const entry of obj.entries){
    if(!exactRecord(entry,['ids','active','values']) || !Array.isArray(entry.ids) || !entry.ids.length ||
       entry.ids.length>parts.length || (total+=entry.ids.length)>scenarioCapacity.references || !Array.isArray(entry.values) ||
       !entry.values.length || entry.values.length>Object.keys(processes).length) return null;
    let prev=-1;
    for(const id of entry.ids){
      if(!Number.isSafeInteger(id)|| id<=prev || !allowed.has(id)) return null;
      prev=id;
    }
    const key=entry.ids.join(',');
    if(choices.has(key)) return null;
    const scenarios=new Map();
    for(const source of entry.values){
      const p=checkedValues(source,obj.version);
      if(!p || scenarios.has(p.process)) return null;
      scenarios.set(p.process,p);
    }
    if(!scenarios.has(entry.active)) return null;
    choices.set(key,{active:entry.active,scenarios});
  }
  return choices;
}

export function costDrivers(r,p){
  if(!Number.isFinite(r.cost) || !(r.cost>0)) return null;
  const y=p.yield/100;
  const entries=[[p.process==='profile'?'原料与挤压':'材料',r.materialCost/y],['机台',r.machineCost/y],['后加工',r.extraCost/y],['模费',r.toolCost]];
  entries.sort((a,b)=>b[1]-a[1]);
  const impact=[['料价 +1 元/kg',r.stock/1000/y]];
  if (y>.01) {
    const delta=(r.materialCost+r.machineCost+r.extraCost)*.01/(y*(y-.01));
    if(delta>0) impact.push(['良率下降 1 个百分点',delta]);
  }
  if(+p.hourly>0) impact.push(['周期 +1 秒',+p.hourly/3600/r.cavities/y]);
  if(+p.lot>=2 && +p.tool>0) impact.push(['摊销量减少一半',+p.tool/Math.floor(+p.lot/2)-r.toolCost]);
  return {main:entries[0][0],share:entries[0][1]/r.cost*100,impact};
}

// Explain incomplete rows without manufacturing a zero or reusing another
// process's projection. Weight is per input, the subtotal per good output.
// The technical mold projection is independent of the cost arithmetic.
export function scenarioStatus(g,p,r,{projection=null,count=1,busy='',failed=''}={}){
  const profile=p.process==='profile',mold=isMold(p),sheet=p.process==='sheet';
  const issues=[],add=(text,key='',action='去补录')=>issues.push({text,key,action});
  const invalid=invalidParameters(p),first=invalid[0];
  const netPending=g.pending&&!r.hasManualVolume;
  const zeroAxis=(profile||mold)&&!direction(p,g.dims);
  const amount=Number.isFinite(r.stock),priced=Number.isFinite(r.cost);
  const net=Number.isFinite(r.mass);
  const noPrice=missing(p.price);
  const needed=['plateLength','plateWidth','thickness'].find(k=>missing(p[k]));
  const scope=['原料'];
  if(profile&& !missing(p.extrudeFee))scope.push('挤压');
  if(profile&& !missing(p.chipMass)&& !missing(p.chipPrice))scope.push('扣屑款');
  if(!missing(p.hourly)&& !missing(p.cycle))scope.push('机台');
  if(!missing(p.tool)&& !missing(p.lot))scope.push('工装');
  if(!missing(p.extra))scope.push('后加工');
  let stockLabel=net?'待核用量':'待核净重';
  if(profile&&!amount)stockLabel=busy?'计算中':count!==1?'需单选':!projection?'待算投影':'待核截面';
  if(sheet&&needed)stockLabel='待填展开';
  if(!amount&&p.process==='cnc'&&!r.blankVolume)stockLabel='待核尺寸';
  if(first)add(fieldNames[first]+'有误',first,'去修正');
  else if(!r.density)add('待填材料密度','density');
  else if(!net&& !netPending)add(r.hasManualVolume?'净体积有误':'净体积待复核','cadVolume','核净体积');
  if(netPending)add('实体积分核对中');
  if(profile){
    if(count!==1)add('型材需单选一件');
    else if(zeroAxis)add('挤压方向无效','nx','改方向');
    else if(busy)add('全长投影计算中');
    else if(failed||!projection)add(failed||'未载入本方案全长投影','project','重算投影');
    else if(projection.reason)add(projection.reason,'axis','核方向');
    else if(!first&&!amount&&net){
      const key=['outerSkin','innerSkin','endA','endB','saw'].find(k=>missing(p[k]));
      const edit=key||(!r.design?'extrusion':!missing(p.manualSection)?'manualSection':!missing(p.supplierMeter)?'supplierMeter':'extrusion');
      add(key?'待填'+fieldNames[key]:r.issues[0]||'毛坯截面待核',edit,key?'去补录':'核试坯');
    }
    if(!first&&amount&&some(p.chipPrice,p.chipMass)&&r.materialCost==null){
      if(missing(p.chipMass)||missing(p.chipPrice))add('屑重与回收价未填齐',missing(p.chipMass)?'chipMass':'chipPrice');
      else if(!noPrice||r.issues.length)add('回收抵扣待核','chipMass','核抵扣');
    }
  }else if(sheet&&needed)add('待填'+fieldNames[needed],needed);
  else if(!first&&!amount&&!r.blankVolume&&['sheet','cnc'].includes(p.process))
    add('毛坯尺寸待核',sheet?'plateLength':g.stockFit?'stock':'blankX','核尺寸');
  if(noPrice)add('未填原料价','price','补原料价');
  if(!first){
    for(const key of ['utilization','yield',...(mold?['cavities']:[])]){
      if(missing(p[key]))add('待填'+fieldNames[key],key);
    }
    for(const [left,right,label] of [['hourly','cycle','机时费与周期'],['tool','lot','工装费与摊销量']]){
      if(missing(p[left])!==missing(p[right]))add(label+'未填齐',missing(p[left])?left:right);
    }
  }
  if(mold&&!r.forceTf){
    if(zeroAxis&&!r.manualProjected)add('开模方向无效','nx','改方向');
    else if(!r.projected)add(busy?'锁模投影计算中':'锁模投影待核',busy?'':'project','核投影');
    else if(!first){
      const key=['pressure','runner','safety'].find(k=>missing(p[k]));
      if(key)add('锁模缺'+fieldNames[key],key);
    }
  }
  if(!priced&&!issues.length)add(r.issues[0]||'费用待复核','price','核参数');
  const target=issues.find(v=>v.key);
  return {
    netLabel:netPending?'核对中':!r.density?'待填密度':'待核体积',
    stockLabel:netPending?'核对中':stockLabel,
    costLabel:noPrice?'待填料价':!amount?'待核投料':first?'待修正':'待补齐',
    scope:priced?(scope.length===1?'仅原料':scope.join('、')):'',
    message:issues.map(v=>v.text).join(' · '),key:target?.key,action:target?.action
  };
}
