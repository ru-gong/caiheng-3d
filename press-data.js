// One independent comparison per part instance and process. No model references
// or price data are retained in the separate, static supplier question sheet.
export const processNames = {injection:'注塑',die:'压铸'};
export const options = {
  forceUnit:{tf:'tf',kN:'kN'},
  massUnit:{g:'g',kg:'kg'},
  basis:{'':'未核实',actual:'同料可用量',ps:'PS 标称',theory:'理论 / 额定'},
  fee:{'':'未确认',none:'明确无另费',included:'机时费已含',extra:'首批一次付',spread:'按件摊至上限'}
};
export const booksLimit=4096;
export const fromPanel=['area','pressure','cavities','runner','safety','cycle','yield','hourly','tool','lot'];
export const panelSource=(i,k)=>fromPanel.includes(k)&&(!i||!['hourly','tool','lot'].includes(k));
export const maxLength=k=>({name:240,material:100,axis:140,vendor:64,machine:80,evidence:500}[k]||36);
const plain=s=>typeof s==='string'&&!/[\x00-\x1F\x7F-\x9F\u2028\u2029\u202A-\u202E\u2066-\u2069]/u.test(s);
export const clean=(k,s)=>String(s??'').replace(/[\x00-\x1F\x7F-\x9F\u2028\u2029\u202A-\u202E\u2066-\u2069]/gu,c=>k==='evidence'&&c==='\n'?c:' ').slice(0,maxLength(k));
const validId=id=>Number.isSafeInteger(id)&&id>=0;
const validProcess=p=>typeof p==='string'&&Object.hasOwn(processNames,p);
const isNum=v=>typeof v==='number'&&Number.isFinite(v);
function sideNumber(v,positive=false,places=null){
  if(typeof v==='string'&&/^(?:\d+(\.\d*)?|\.\d+)$/.test(v.trim()))v=Number(v);
  if(!isNum(v)||v<0||(positive&&v===0))return '';
  const z=places==null?v:Number(v.toFixed(places));
  if(v>0&&z===0)return '';
  const tiny=/^(\d)(?:\.(\d+))?e-(\d+)$/u.exec(String(z));
  if(tiny&&Number(tiny[3])<=12)return '0.'+'0'.repeat(Number(tiny[3])-1)+tiny[1]+(tiny[2]||'');
  // Preserve a very small/large value as an out-of-range draft rather than as zero.
  return String(z);
}
export function panelSnapshot(input={}){
  const {part,process}=input||{};
  if(!validProcess(process)||!validId(part?.id))throw Error('请先选择一个零件，再从注塑或压铸测算打开。');
  const seed={
    id:part.id,process,name:clean('name',part.name||('实例 '+(part.id+1))),
    material:clean('material',input.material),axis:clean('axis',input.axis),
    density:sideNumber(input.density,true),mass:sideNumber(input.mass,true,6),
    manualMass:input.manualMass===true,manualProjected:input.manualProjected===true,
    spread:sideNumber(input.spread,false,6),
    area:sideNumber(isNum(input.projected)?input.projected/100:null,true,8)
  };
  for(const k of fromPanel.slice(1))seed[k]=sideNumber(input[k]);
  return seed;
}
export const bookKey=seed=>seed.id+':'+seed.process;
function plan(seed,i){
  const p={
    vendor:'',machine:'',evidence:'',clamp:'',forceUnit:'tf',
    extra:'',capacity:'',massUnit:'g',basis:'',hours:'',fee:''
  };
  for(const k of fromPanel)p[k]=panelSource(i,k)?seed[k]:'';
  return p;
}
export function freshBook(seed){
  return {seed:{...seed},mass:seed.mass,qty:'',stress:'10',plans:[plan(seed,0),plan(seed,1)]};
}
export const seedChanged=(a,b)=>Object.keys(a).some(k=>a[k]!==b[k]);
export function refreshBook(book,seed){
  if(bookKey(seed)!==bookKey(book.seed))throw Error('零件或工艺不符，请重新打开。');
  const old=book.seed,copy=structuredClone(book);
  copy.seed={...seed};
  if(book.mass===old.mass)copy.mass=seed.mass;
  for(const [i,p] of copy.plans.entries()){
    for(const k of fromPanel)if(panelSource(i,k)&&p[k]===old[k])p[k]=seed[k];
    if(['mass','density','material','manualMass'].some(k=>old[k]!==seed[k]))p.basis='';
    if(p.tool!==book.plans[i].tool||p.lot!==book.plans[i].lot||p.hourly!==book.plans[i].hourly)p.fee='';
  }
  return copy;
}
function exact(o,keys){
  return o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
}
const exampleSeed=panelSnapshot({part:{id:0},process:'injection'});
const seedKeys=Object.keys(exampleSeed),planKeys=Object.keys(plan(exampleSeed,0));
const okString=(k,v)=>typeof v==='string'&&v.length<=maxLength(k)&&plain(k==='evidence'?v.replaceAll('\n',' '):v);
const validPlan=p=>exact(p,planKeys)&&planKeys.every(k=>okString(k,p[k])&&(!Object.hasOwn(options,k)||Object.hasOwn(options[k],p[k])));
function validSeed(s){
  return exact(s,seedKeys)&&validId(s.id)&&validProcess(s.process)&&seedKeys.every(k=>{
    if(k==='id'||k==='process')return true;
    if(typeof exampleSeed[k]==='boolean')return typeof s[k]==='boolean';
    if(!okString(k,s[k]))return false;
    return ['name','material','axis'].includes(k)||s[k]===''||sideNumber(Number(s[k]))===s[k];
  });
}
// Numeric edits are deliberately persisted as strings, including incomplete
// drafts. They must never become a different price, a zero or a panel default.
export function restoreBooks(state,parts){
  const result=new Map();
  if(state===undefined)return result;
  if(!exact(state,['version','books'])||state.version!==1||!Array.isArray(state.books)||state.books.length>booksLimit)throw Error('机台与穴数底稿的版本或数量有误。');
  if(parts!==undefined&&!Array.isArray(parts))throw Error('缺少零件清单。');
  const ids=parts===undefined?null:new Set(parts.map(p=>p.id));
  for(const b of state.books){
    if(!exact(b,['seed','mass','qty','stress','plans'])||!validSeed(b.seed)||
       !(okString('mass',b.mass)&&okString('qty',b.qty)&&okString('stress',b.stress))||
       !Array.isArray(b.plans)||b.plans.length!==2||!validPlan(b.plans[0])||!validPlan(b.plans[1])||
       (ids&&!ids.has(b.seed.id))||result.has(bookKey(b.seed)))throw Error('机台与穴数底稿有未知零件、重复方案或无效字段，原数据已保留。');
    result.set(bookKey(b.seed),structuredClone(b));
  }
  return result;
}
export const snapshotBooks=books=>books.size?structuredClone({version:1,books:[...books.values()]}):undefined;
export function exampleBook(process){
  const die=process==='die';
  const b=freshBook(panelSnapshot({
    part:{id:0,name:'虚构演练 · 安装座'},process,
    material:die?'示例铝合金':'示例树脂',density:die?2.7:1.05,
    mass:die?270:105,axis:'Z 轴',projected:10000,pressure:die?60:40,
    cavities:2,runner:die?25:15,safety:1.25,cycle:40,yield:98
  }));
  b.qty='5000';
  Object.assign(b.plans[0],{vendor:'示例甲',machine:'演练 A',clamp:die?'220':'125',extra:die?'190':'30',capacity:die?'820':'255',basis:'actual',hours:'32',hourly:'180',fee:'extra',tool:'10000'});
  Object.assign(b.plans[1],{vendor:'示例乙',machine:'演练 B',cavities:'4',clamp:die?'350':'250',extra:die?'320':'60',capacity:die?'1.45':'0.52',massUnit:'kg',basis:'actual',cycle:'50',hours:'24',hourly:'240',fee:'spread',tool:'15000',lot:'6000'});
  return b;
}

