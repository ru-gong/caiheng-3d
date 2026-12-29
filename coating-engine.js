import {unitField,choices,needsIntegral} from './coating-data.js';

// The measurement is approximate. At the costing boundary fix each full and
// excluded area to 0.000001 cm². Thereafter use discrete counts, integer
// micro-units and one half-up cent rounding per charge, then convert tax once.
const ONE=1000000n,HUNDRED=100n*ONE,CENT=10000n;
const micro=v=>BigInt(Math.round(v*1e6));
const decimal=v=>Number(v)/1e6;
const nearest=(a,b)=>(2n*a+b)/(2n*b);
const ceiling=(a,b)=>Number((a+b-1n)/b);
const valid=v=>Number.isFinite(v)&&v>=0;
const safeCount=1e9;
const safeAmount=9999999999999n;
const amount=c=>{if(c<0n||c>safeAmount)throw RangeError('超出金额限额');return Number(c);};
const byPieces=(rate,n)=>amount(nearest(micro(rate)*BigInt(n),CENT));
const byArea=(rate,area,unit)=>amount(nearest(micro(rate)*area,CENT*ONE*(unit==='sqm'?10000n:100n)));
const fixedArea=v=>v==null?null:decimal(v);
const present=v=>String(v??'').trim()!=='';
export function readDecimal(raw,{max=1e8,positive=false,integer=false}={}){
  const s=String(raw??'').trim();
  if(s.length>22||!(integer?/^\d+$/:/^(?:\d+|\d*\.\d{1,6})$/).test(s))return null;
  const v=Number(s);
  return valid(v)&&v<=max&&(!positive||v>0)?v:null;
}
function entry(o,k,label,errors,opt={},index=-1){
  const value=readDecimal(o[k],opt);
  if(value===null){
    const missing=!present(o[k]);
    const desc=missing?'待填':opt.integer?'需为正整数，最多 '+opt.max:
      (opt.positive?'需大于 0':'需为非负数')+'，最多 '+(opt.max??1e8)+'，至多 6 位小数';
    errors.push({key:k,index,missing,text:label+desc});
  }
  return value;
}
const countRules={integer:true,positive:true,max:10000000};
const percentRules={max:100};
function rowArea(row,fact,i,errors,review){
  const manual=present(row.full);
  let full=null,excluded=null;
  const issue=(key,text,missing=false)=>errors.push({key,index:i,text,missing});
  if(manual){
    const value=entry(row,'full','手填全表面',errors,{positive:true},i);
    if(!present(row.evidence))issue('evidence','请注明手填面积依据',true);
    else if(value!==null)full=micro(value);
  }else if(review)issue('full',(fact?.issue?fact.issue+'。':'')+review+'，请重做原件复核或补受控面积和依据',true);
  else if(!fact?.mm2||fact.issue)issue('full',(fact?.issue||'缺少面积')+'，请补全表面与依据',true);
  else if(!valid(fact.mm2)||fact.mm2>1e10||fact.mm2<.0001)issue('full','面积超出试算范围');
  else full=micro(fact.mm2/100);
  const mode=row.mask;
  if(mode==='all')excluded=0n;
  else if(['excluded','net','percent'].includes(mode)){
    const value=entry(row,mode,choices.mask[mode],errors,{max:mode==='percent'?100:1e8,positive:mode==='net'},i);
    if(value!==null&&full!==null){
      if(mode==='percent')excluded=nearest(full*micro(value),HUNDRED);
      if(mode==='excluded')excluded=micro(value);
      if(mode==='net')excluded=full-micro(value);
      if(excluded<0n||excluded>=full){
        issue(mode,excluded<0n?'实做面积超过全表面':'请保留正的处理面积，整件不做请移出选组');
        excluded=null;
      }
    }
  }else issue('mask','请选择处理范围');
  if(full===null)excluded=null;
  const net=excluded!==null?full-excluded:null;
  return {manual,source:manual&&full!==null?'manual':full!==null?fact.source:'hold',
    full:fixedArea(full),excluded:fixedArea(excluded),net:fixedArea(net)};
}
function summed(rows,key){
  let total=0;
  for(const r of rows){
    if(!valid(r[key]))return null;
    total+=r[key];
  }
  return total;
}
function surface(rows,key,by){
  let total=0n;
  for(const r of rows){
    if(!valid(r[key])||by&&!valid(r[by]))return null;
    total+=micro(r[key])*(by?BigInt(r[by]):1n);
  }
  return total;
}
function rackLoad(rows,capacity,perBatch,separate){
  function passes(key){
    if(separate){
      let racks=0,batches=0;
      for(const row of rows){
        const n=Math.ceil(row[key]/capacity);
        racks+=n;batches+=Math.ceil(n/perBatch);
      }
      return {racks,batches};
    }
    const racks=Math.ceil(summed(rows,key)/capacity);
    return {racks,batches:Math.ceil(racks/perBatch)};
  }
  const initial=passes('starts'),repeat=passes('repeat');
  return {initial,repeat,racks:initial.racks+repeat.racks,batches:initial.batches+repeat.batches};
}
export function taxSplit(cents,mode,rate){
  if(!Number.isSafeInteger(cents)||cents<0||!['net','gross'].includes(mode))throw Error('金额口径错误');
  const netIn=mode==='net';
  if(!valid(rate)||rate>100)return {net:netIn?cents:null,gross:netIn?null:cents,tax:null};
  const input=BigInt(cents),factor=HUNDRED+micro(rate);
  const net=netIn?cents:amount(nearest(input*HUNDRED,factor));
  const gross=netIn?amount(nearest(input*factor,HUNDRED)):cents;
  return {net,gross,tax:gross-net};
}
function charges(d,totals,area,racks,params,netArea,fullArea){
  const lines=[];
  const add=(key,name,basis,cents,first=false)=>lines.push({key,name,basis,cents,first});
  const fee=(k,n=1)=>params[k]===null?null:byPieces(params[k],n);
  const piece=d.unit==='piece',priced=piece?totals.billed:decimal(area)/(d.unit==='sqm'?10000:100);
  const base=piece?byPieces(params.rate,totals.billed):byArea(params.rate,area,d.unit);
  add('base','基础加工',d[unitField[d.unit]]+' '+choices.unit[d.unit],base);
  const floor=fee('floor');
  let comparison=null;
  if(!piece&&netArea<fullArea){
    // Compare both policies using the same entered rate. A very large
    // alternative cannot invalidate the in-range policy the user chose.
    try{
      const full=byArea(params.rate,fullArea,d.unit),net=byArea(params.rate,netArea,d.unit);
      comparison={full,net,raw:full-net,after:floor===null?null:Math.max(floor,full)-Math.max(floor,net)};
    }catch(e){if(!(e instanceof RangeError))throw e;}
  }
  add('floor','最低费补差',floor===null?'':d.floor+' 元 / 订单',floor===null?null:Math.max(0,floor-base));
  add('extra','逐件附加',params.extra===null?'':d.extra+' 元 × '+totals.billed+' 件',fee('extra',totals.billed));
  if(racks){
    add('rackFee','装挂另费',params.rackFee===null?'':d.rackFee+' 元 × '+racks.racks+' 挂',fee('rackFee',racks.racks));
    add('batchFee','批次另费',params.batchFee===null?'':d.batchFee+' 元 × '+racks.batches+' 批',fee('batchFee',racks.batches));
  }else if(d.rackMode==='pending')add('rackFee','装挂及批次','',null);
  if(totals.repeat)add('redoPrice','返工另费',d.redoPrice+' 元 × '+totals.repeat+' 件',fee('redoPrice',totals.repeat));
  add('sample','首批打样',params.sample===null?'':'整单一次',fee('sample'),true);
  add('fixture','首批专用挂具',params.fixture===null?'':'整单一次',fee('fixture'),true);
  const split=first=>{
    const included=lines.filter(x=>first||!x.first);
    const cents=amount(included.reduce((n,x)=>x.cents===null?n:n+BigInt(x.cents),0n));
    return {...taxSplit(cents,d.taxMode,params.tax),cents,partial:included.some(x=>x.cents===null)};
  };
  const first=split(true),again=split(false);
  return {lines,priced,base,floor,first,again,comparison,delta:params.sample===null||params.fixture===null?null:first.cents-again.cents};
}

export function evaluateCoating(d,facts){
  const errors=[],pending=[],params={};
  const plain=(key,text,missing=false)=>errors.push({key,index:-1,text,missing});
  const read=(k,label,rule)=>entry(d,k,label,errors,rule);
  const quantity=present(d.qty)||d.rows.some(r=>!present(r.count))?read('qty','默认交付件数',countRules):null;
  const y=read('yield','最终良率',{...percentRules,positive:true});
  const redo=read('redo','返工比例',percentRules);
  const rows=d.rows.map((row,i)=>{
    const fact=facts?.[i]?.id===row.id?facts[i]:null;
    const review=needsIntegral(d,facts,i)?d.refs[i][0]==='conflict'?'存稿有面积冲突':'上次采用 STEP 曲面积分':'';
    const dims=rowArea(row,fact,i,errors,review);
    const goods=present(row.count)?entry(row,'count','合格件数',errors,countRules,i):quantity;
    let starts=null,repeat=null;
    if(y&&goods){
      starts=ceiling(BigInt(goods)*HUNDRED,micro(y));
      if(starts>safeCount){plain('yield','投量过大，请复核良率或拆批');starts=null;}
      if(starts&&redo!==null)repeat=ceiling(BigInt(starts)*micro(redo),HUNDRED);
    }
    const billed=d.bill==='goods'?goods:starts;
    return {id:row.id,...dims,goods,starts,repeat,billed};
  });
  const totals={
    full:fixedArea(surface(rows,'full')),excluded:fixedArea(surface(rows,'excluded')),net:fixedArea(surface(rows,'net')),
    goods:summed(rows,'goods'),starts:summed(rows,'starts'),repeat:summed(rows,'repeat'),billed:summed(rows,'billed'),
    goodsArea:fixedArea(surface(rows,'net','goods')),startsArea:fixedArea(surface(rows,'net','starts')),
    repeatArea:fixedArea(surface(rows,'net','repeat')),scrap:null,
    sets:rows.length&&rows.every(r=>r.goods===rows[0].goods)?rows[0].goods:null
  };
  const netArea=surface(rows,'net','billed'),fullArea=surface(rows,'full','billed');
  const area=d.unit!=='piece'&&d.areaBasis==='full'?fullArea:netArea;
  totals.billedArea=fixedArea(area);
  if(totals.goods!==null&&totals.starts!==null)totals.scrap=totals.starts-totals.goods;
  if(!rows.length)plain('qty','请先选择零件');
  if(totals.goods>safeCount||totals.starts>safeCount)plain('qty','合计超过 10 亿件，请拆批');
  let racks=null;
  const optional=(k,label,rule={})=>{
    if(present(d[k]))params[k]=read(k,label,rule);
    else{params[k]=null;pending.push(label);}
  };
  if(!['sqm','dm','piece'].includes(d.unit)||!['net','gross'].includes(d.taxMode)||
     !Object.hasOwn(choices.bill,d.bill)||!Object.hasOwn(choices.areaBasis,d.areaBasis))
    plain('unit','计价单位或税费口径有误');
  else params.rate=read(unitField[d.unit],'加工单价',{positive:true});
  for(const [k,label] of [['floor','最低费'],['extra','逐件附加'],['sample','打样费'],['fixture','专用挂具费']])
    optional(k,label);
  if(redo>0)params.redoPrice=read('redoPrice','返工每件另费');
  if(['pool','separate'].includes(d.rackMode)){
    const capacity=read('capacity','每挂容量',countRules),perBatch=read('racks','每批挂数',countRules);
    optional('rackFee','每挂另费');optional('batchFee','每批另费');
    if(capacity&&perBatch&&totals.repeat!==null&&totals.starts!==null)
      racks=rackLoad(rows,capacity,perBatch,d.rackMode==='separate');
  }else if(d.rackMode==='pending')pending.push('装挂批次费');
  else if(d.rackMode!=='included')plain('rackMode','装挂方式有误');
  params.tax=present(d.tax)?read('tax','税率',percentRules):null;
  let price=null;
  if(!errors.length&&totals.billed&&area>0n){
    try{price=charges(d,totals,area,racks,params,netArea,fullArea);}
    catch(error){
      if(!(error instanceof RangeError))throw error;
      plain(unitField[d.unit],'总金额超出试算范围，请复核单价并拆单');
    }
  }
  return {rows,totals,racks,price,errors,pending};
}
