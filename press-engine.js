// All scheduling and billing decisions are made on scaled integers. Floating
// points are for display only. Missing or invalid data never means zero.
const M=1000000n;
const KN=10n**27n;  // cm² 1e8 × runner ratio 1e6 × MPa 1e6 × safety 1e6 × 10
const LIMIT=100000000n; // order quantities
const MAX=BigInt(Number.MAX_SAFE_INTEGER);
const CMAX=100000000000000n; // ¥1 trillion, cents
const numberOf=(v,d=1n)=>v==null?null:Number(v/d)+Number(v%d)/Number(d);
const ceilDiv=(a,b)=>(a+b-1n)/b;
const roundDiv=(a,b)=>(a*2n+b)/(2n*b);
const nominal=(value,den,errors,message,max=MAX)=>{
  if(value==null)return null;
  if(value>max){errors.push(message);return null;}
  return numberOf(value,den);
};
// [decimal places, maximum in display units, minimum scaled value]
export const rules={
  area:[8,1e8,1],pressure:[6,1e4,1],cavities:[0,1e6,1],runner:[4,1e5,0],safety:[6,1e3,1e6],
  mass:[6,1e8,1],clamp:[6,1e9,1],extra:[6,1e9,0],capacity:[9,1e9,1],
  cycle:[6,1e6,1],yield:[4,100,1],hours:[6,1e6,0],hourly:[6,1e8,0],
  tool:[2,1e12,1],lot:[0,Number(LIMIT),1],qty:[0,Number(LIMIT),1],stress:[4,1e3,0]
};
export function ruleText(k){
  const [places,max,min]=rules[k];
  return (!places?'正整数':min===0?'非负数':min===1?'正数':'不小于 '+min/(10**places))+
    '，最大 '+max+(places?'，最多 '+places+' 位小数':'');
}
function decimal(raw,k){
  if(typeof raw!=='string'||raw.length>36)return false;
  const t=raw.trim().replace(/[０-９．，]/gu,s=>String.fromCharCode(s.charCodeAt(0)-65248));
  if(!t)return null;
  // Only a dot is a decimal separator. Commas must form full groups of three.
  if(!/^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\.\d+)$/u.test(t))return false;
  const [d,max,min]=rules[k];
  const [a,b='']=t.replaceAll(',','').split('.');
  if(b.replace(/0+$/u,'').length>d)return false;
  const v=BigInt((a||'0')+b.slice(0,d).padEnd(d,'0'));
  return v<BigInt(min)||v>BigInt(max)*10n**BigInt(d)?false:v;
}
function read(obj,keys,errors){
  const result={};
  for(const k of keys){
    const v=decimal(obj[k],k);
    if(v===false)errors[k]=ruleText(k);
    result[k]=v===false?null:v;
  }
  return result;
}
export function switchUnit(raw,key,from,to){
  if(!Object.hasOwn({capacity:true,clamp:true},key))return null;
  const v=decimal(raw,key);
  if(v===false)return null;
  if(v==null)return '';
  const unit=key==='capacity'?{g:1n,kg:1000n}:{tf:980665n,kN:100000n};
  if(!Object.hasOwn(unit,from)||!Object.hasOwn(unit,to))return null;
  const d=rules[key][0],s=roundDiv(v*unit[from],unit[to]).toString().padStart(d+1,'0');
  const out=s.slice(0,-d)+(s.slice(-d).replace(/0+$/u,'')?'.'+s.slice(-d).replace(/0+$/u,''):'');
  return decimal(out,key)===false?null:out;
}
function clampMetrics(p,v,z,warnings){
  const {area,cavities,runner,pressure,safety,clamp}=v;
  const surface=area&&cavities&&runner!=null?area*cavities*(M+runner):null;
  const force=surface&&pressure&&safety?surface*pressure*safety:null;
  const supplied=clamp?clamp*(p.forceUnit==='tf'?980665n:100000n)*(KN/100000000000n):null;
  const tf=f=>f==null?null:numberOf(f,KN)/9.80665;
  const balance=supplied&&force?supplied-force:null;
  const high=force&&z.stress!=null?force*(M+z.stress):null;
  const highBalance=high&&supplied?supplied*M-high:null;
  if(balance!=null&&balance<0n)warnings.push('申报锁模力低于试算值，请复核压力、总投影和机台参数。');
  else if(highBalance!=null&&highBalance<0n)warnings.push('压力上浮后锁模差转负，请核实峰值与压力曲线。');
  if(clamp&&p.forceUnit!=='tf'&&p.forceUnit!=='kN')throw Error('锁模单位无效');
  return {
    totalArea:numberOf(surface,10n**14n),requiredKN:numberOf(force,KN),requiredTF:tf(force),
    declaredTF:tf(supplied),balanceTF:tf(balance),
    pressureLimit:supplied&&surface&&safety?numberOf(supplied,surface*safety*M):null,
    stressTF:high?tf(high)/1e6:null,
    stressBalanceTF:highBalance==null?null:tf(highBalance)/1e6
  };
}
function shotMetrics(p,v,z,warnings){
  // 1 g = 10^9 nanograms. Extra is a per-shot mass, never the runner area %.
  const net=z.mass&&v.cavities?z.mass*v.cavities*1000n:null;
  const shot=net&&v.extra!=null?net+v.extra*1000n:null;
  const source=v.capacity?v.capacity*(p.massUnit==='kg'?1000n:1n):null;
  const capacity=p.basis==='actual'?source:null;
  const balance=capacity&&shot?capacity-shot:null;
  const extraLimit=capacity&&net?capacity-net:null;
  if(source&&!capacity)warnings.push('容量未按同材料、同配置确认可用量，暂不计算料量差。');
  if(extraLimit!=null&&extraLimit<0n)warnings.push('净件合重已超申报容量，请核实材料、穴数与单位。');
  else if(balance!=null&&balance<0n)warnings.push('每模用料高于申报可用量，请核实附加料与实测容量。');
  const g=v=>numberOf(v,1000000000n);
  return {netShot:g(net),shot:g(shot),validCapacity:g(capacity),massBalance:g(balance),extraLimit:g(extraLimit)};
}
function economics(p,v,z,warnings){
  const {cycle,hours,cavities,yield:y,hourly,tool,lot}=v;
  const output=cavities&&y?cavities*y:null; // expected accepted pieces per shot × 1e6
  const shots=z.qty&&output?ceilDiv(z.qty*M,output):null;
  const good=shots?shots*output/M:null;
  const time=shots&&cycle?shots*cycle:null;
  const windowShots=hours!=null&&cycle?hours*3600n/cycle:null;
  const windowGood=windowShots!=null&&output?windowShots*output/M:null;
  const projectedDelta=windowGood!=null&&z.qty?windowGood-z.qty:null;
  const bill=duration=>roundDiv(duration*hourly,3600n*10n**10n);
  const machine=time&&hourly!=null?bill(time):null;
  let nre=null;
  if(p.fee==='none'||p.fee==='included')nre=0n;
  if(p.fee==='extra'&&tool)nre=tool;
  if(p.fee==='spread'&&tool&&lot&&z.qty)nre=roundDiv(tool*(z.qty<lot?z.qty:lot),lot);
  if(projectedDelta!=null&&projectedDelta<0n)warnings.push('可用机时内预计合格数量不足，请核排产与良率。');
  if(hourly===0n)warnings.push('机时费填了 0，请确认该费用确实不另计。');
  if(p.fee==='included')warnings.push('机时费视为持续含工装。若摊完需降价，请拆分基础机时费与工装后重算。');
  if(p.fee==='spread'&&nre!=null&&nre<tool)warnings.push('首批未摊完。核对余款追补、模具权属及后续降价。');
  const machineCents=nominal(machine,1n,warnings,'首批机时费超出显示范围，请核对单位。',CMAX);
  const firstCents=machineCents!=null&&nre!=null?nominal(machine+nre,1n,warnings,'首批金额超出显示范围，请核对单位。',CMAX):null;
  const windowCount=nominal(windowGood,1n,warnings,'窗口产量过大，请核对周期和工时。');
  // Continuous, unrounded machine cost in cents per accepted piece.
  const marginal=cycle&&output&&hourly!=null?{n:hourly*cycle,d:36000000n*output}:null;
  const curve=marginal&&(nre!=null||(p.fee==='spread'&&tool&&lot))?{marginal,fixed:p.fee==='extra'?tool:0n,
    cap:p.fee==='spread'?lot:null,fee:p.fee==='spread'?tool:0n}:null;
  return {
    throughput:cycle&&output?numberOf(output*3600n,cycle):null,
    shots:numberOf(shots),good:numberOf(good),productive:numberOf(time,3600n*M),
    windowGood:windowCount,windowBalance:windowCount==null?null:numberOf(projectedDelta),
    cycleLimit:hours!=null&&shots?numberOf(hours*3600n,shots*M):null,
    secondImpact:shots?numberOf(shots,3600n):null,
    extraSecondCost:machineCents!=null?numberOf(bill(time+shots*M)-machine,100n):null,
    unitMachine:marginal?numberOf(marginal.n,marginal.d*100n):null,
    machineCents,feeCents:numberOf(nre),firstCents,
    firstUnit:firstCents==null?null:firstCents/100/Number(z.qty),
    feeUnit:p.fee==='spread'&&lot&&tool?numberOf(tool,lot*100n):null,
    unbilled:p.fee==='spread'&&nre!=null?numberOf(tool-nre,100n):null,
    curve
  };
}
// Exact piecewise-linear intersection in continuous quantity. Ignore q=0.
// Fixed tooling is payable once. A per-piece surcharge ends at its stated cap.
function crossing(a,b){
  if(!a||!b)return null;
  const stops=[...new Set([0n,a.cap,b.cap,LIMIT].filter(x=>x!==null))].sort((x,y)=>Number(x-y));
  const segment=(curve,q)=>{
    const {marginal:{n,d},fixed,cap,fee}=curve;
    if(cap&&q<cap)return {n:n*cap+fee*d,d:d*cap,f:fixed};
    return {n,d,f:fixed+fee};
  };
  const out={points:[],intervals:[]};
  for(let i=0;i<stops.length-1;i++){
    const lo=stops[i],hi=stops[i+1],A=segment(a,lo),B=segment(b,lo);
    let slope=A.n*B.d-B.n*A.d,diff=(B.f-A.f)*A.d*B.d;
    if(!slope){
      if(!diff){
        const last=out.intervals.at(-1);
        if(last&&last[1]===Number(lo))last[1]=Number(hi);
        else out.intervals.push([Number(lo),Number(hi)]);
      }
      continue;
    }
    if(slope<0n){slope=-slope;diff=-diff;}
    if(diff>=slope&&diff>lo*slope&&diff<=hi*slope)out.points.push(numberOf(diff,slope));
  }
  out.intervals=out.intervals.map(([l,h])=>[Math.max(l,1),h]);
  out.points=out.points.filter(q=>!out.intervals.some(([l,h])=>q>=l&&q<=h));
  return out;
}
export function evaluate(book){
  const errors={},z=read(book,['mass','qty','stress'],errors);
  const plans=book.plans.map(p=>{
    const errors={},technicalWarnings=[],commercialWarnings=[];
    const keys=['area','pressure','cavities','runner','safety','clamp','extra','capacity','cycle','yield','hours','hourly'];
    if(['extra','spread'].includes(p.fee))keys.push('tool');
    if(p.fee==='spread')keys.push('lot');
    const v=read(p,keys,errors);
    const {curve,...econ}=economics(p,v,z,commercialWarnings);
    const forces=clampMetrics(p,v,z,technicalWarnings),mass=shotMetrics(p,v,z,technicalWarnings);
    return {errors,technicalWarnings,commercialWarnings,warnings:[...technicalWarnings,...commercialWarnings],curve,...forces,...mass,...econ};
  });
  const [a,b]=plans;
  const crossings=crossing(a.curve,b.curve);
  const deltaCents=a.firstCents!=null&&b.firstCents!=null?b.firstCents-a.firstCents:null;
  for(const p of plans)delete p.curve;
  return {errors,plans,crossings,deltaCents};
}

