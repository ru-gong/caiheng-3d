import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluate,switchUnit} from '../press-engine.js';
import {bookKey,exampleBook,freshBook,panelSnapshot,refreshBook,restoreBooks,snapshotBooks} from '../press-data.js';

const panel={part:{id:0,name:'自制试件'},process:'injection',projected:10000,pressure:40,
  cavities:2,runner:15,safety:1.25,material:'树脂',axis:'X 轴'};
const book=(changes={})=>freshBook(panelSnapshot({...panel,...changes}));
const A=b=>evaluate(b).plans[0];
const near=(actual,expected,tolerance=1e-9)=>assert.ok(Math.abs(actual-expected)<tolerance,actual+' ≈ '+expected);

test('侧栏 mm² → cm²，未给重量和报价时锁模仍可独立核对，未确认容量和费用保持空白',()=>{
 const b=book(),p=A(b);
 assert.equal(b.seed.area,'100');
 assert.equal(p.totalArea,230);
 assert.equal(p.requiredKN,1150);
 near(p.requiredTF,1150/9.80665);
 for(const k of ['balanceTF','pressureLimit','shot','netShot','validCapacity','massBalance','throughput','windowGood','shots','machineCents','feeCents','firstCents'])assert.equal(p[k],null,k);
 assert.equal(evaluate(b).deltaCents,null);
 assert.equal(evaluate(b).crossings,null);
 assert.throws(()=>panelSnapshot({part:panel.part,process:'cnc'}));
 assert.throws(()=>panelSnapshot({process:'die'}));
 const tiny=book({projected:0.00001});
 assert.equal(tiny.seed.area,'0.0000001');assert.ok(A(tiny).requiredTF>0);
 assert.doesNotThrow(()=>restoreBooks({version:1,books:[tiny]},[{id:0}]));
});

test('压力边界可在压力未知时反算，kN 与公吨力区分，差值和敏感性保持方向',()=>{
 const b=book(),a=b.plans[0];
 Object.assign(a,{forceUnit:'kN',clamp:'1150'});
 assert.equal(A(b).balanceTF,0);
 assert.equal(A(b).pressureLimit,40);
 near(A(b).stressTF,1265/9.80665);
 near(A(b).stressBalanceTF,-115/9.80665);
 assert.match(A(b).warnings.join(''),/上浮/);
 a.pressure='';
 assert.equal(A(b).requiredTF,null);assert.equal(A(b).pressureLimit,40);
 Object.assign(a,{pressure:'40',forceUnit:'tf',clamp:'100'});
 near(A(b).balanceTF,100-1150/9.80665);
 assert.ok(A(b).warnings.some(t=>t.includes('低于')));
 b.stress='';assert.equal(A(b).stressTF,null);
 assert.equal(switchUnit('100','clamp','tf','kN'),'980.665');
 assert.equal(switchUnit('980.665','clamp','kN','tf'),'100');
 assert.equal(switchUnit('1.25','capacity','kg','g'),'1250');
 assert.equal(switchUnit('-1','clamp','tf','kN'),null);
 assert.equal(switchUnit('0.000000001','capacity','g','kg'),null);
});

test('压铸的附加投影不能代替每模附加料重；实际同料容量可相减，PS、未核实及理论值禁用',()=>{
 const b=book({process:'die',mass:120,runner:30,manualMass:true}),a=b.plans[0];
 assert.equal(A(b).netShot,240);assert.equal(A(b).shot,null);assert.equal(A(b).totalArea,260);
 Object.assign(a,{capacity:'.25',massUnit:'kg',extra:'12'});
 for(const basis of ['','ps','theory']){
  a.basis=basis;assert.equal(A(b).validCapacity,null);assert.equal(A(b).massBalance,null);
  assert.equal(A(b).shot,252);assert.match(A(b).warnings.join(''),/未按同材料/);
 }
 a.basis='actual';
 assert.equal(A(b).validCapacity,250);assert.equal(A(b).massBalance,-2);assert.equal(A(b).extraLimit,10);
 a.extra='0';assert.equal(A(b).shot,240);assert.equal(A(b).massBalance,10);
 a.extra='';a.capacity='0.239';assert.equal(A(b).shot,null);assert.equal(A(b).extraLimit,-1);
 assert.match(A(b).warnings.join(''),/净件合重已超/);
 a.runner='';assert.equal(A(b).requiredKN,null);assert.equal(A(b).netShot,240);
 b.mass='';a.extra='30';assert.equal(A(b).shot,null);assert.equal(A(b).massBalance,null);
});

test('整模进位及工时窗向下取整，单件良率只计一次，摊销按需求合格件而非余量',()=>{
 const b=book({cavities:3,cycle:12,yield:80,hourly:180,tool:900,lot:30}),a=b.plans[0];
 b.qty='10';Object.assign(a,{hours:'0.013',fee:'spread'});
 const p=A(b);assert.equal(p.throughput,720);assert.equal(p.shots,5);
 assert.equal(p.good,12);assert.equal(p.windowGood,7);assert.equal(p.windowBalance,-3);
 near(p.cycleLimit,9.36);near(p.productive,60/3600);near(p.secondImpact,5/3600);
 assert.equal(p.extraSecondCost,0.25);
 assert.equal(p.machineCents,300);assert.equal(p.feeCents,30000);assert.equal(p.unbilled,600);assert.equal(p.firstCents,30300);
 assert.equal(p.firstUnit,30.3);assert.equal(p.unitMachine,.25);assert.equal(p.feeUnit,30);
 assert.ok(p.warnings.some(t=>t.includes('不足')));
 b.qty='48';assert.equal(A(b).shots,20);assert.equal(A(b).feeCents,90000);assert.equal(A(b).unbilled,0);
 a.fee='extra';b.qty='10';assert.equal(A(b).firstCents,90300);a.lot='-1';assert.equal(A(b).firstCents,90300);
 for(const f of ['included','none']){a.fee=f;assert.equal(A(b).firstCents,300);assert.equal(A(b).feeCents,0)}
 a.fee='';assert.equal(A(b).firstCents,null);assert.equal(A(b).machineCents,300);
 a.fee='extra';a.tool='';assert.equal(A(b).firstCents,null);
 a.fee='none';a.hourly='';assert.equal(A(b).firstCents,null);
 a.hourly='0';assert.equal(A(b).firstCents,0);assert.match(A(b).warnings.join(''),/填了 0/);
});

test('按分四舍五入，边界一模不误进位，窗口内整模不误少算',()=>{
 const b=book({cavities:1,cycle:1,yield:100,hourly:18,tool:.01,lot:2});
 b.qty='1';Object.assign(b.plans[0],{fee:'spread',hours:'.01'});
 assert.equal(A(b).machineCents,1);assert.equal(A(b).feeCents,1);
 assert.equal(A(b).extraSecondCost,0);assert.ok(!A(b).warnings.some(t=>t.includes('未摊完')));
 assert.equal(A(b).firstCents,2);assert.equal(A(b).windowGood,36);
 Object.assign(b.plans[0],{cycle:'0.1',hours:'0.1',yield:'33.33'});
 b.qty='3333';assert.equal(A(b).shots,10000);assert.equal(A(b).windowGood,1199);
 b.qty='3334';assert.equal(A(b).shots,10004);
});

test('连续成本交点在按件收费截止前后各出现一次，整模首批另算',()=>{
 const b=exampleBook('injection'),result=evaluate(b);
 assert.equal(result.deltaCents,164933);
 near(result.crossings.points[0],4291.970802919708);near(result.crossings.points[1],29400);
 b.qty='';assert.equal(evaluate(b).deltaCents,null);assert.deepEqual(evaluate(b).crossings,result.crossings);
 b.plans[1]=structuredClone(b.plans[0]);
 assert.deepEqual(evaluate(b).crossings,{points:[],intervals:[[1,100000000]]});
 b.plans[1].tool='500';assert.deepEqual(evaluate(b).crossings,{points:[],intervals:[]});
 b.plans[1].tool=b.plans[0].tool;b.plans[1].fee='spread';b.plans[1].lot='2400';
 assert.deepEqual(evaluate(b).crossings,{points:[],intervals:[[2400,100000000]]});
 b.plans[1].hourly='';assert.equal(evaluate(b).crossings,null);
});

test('未填、违规和极大输入只暂停依赖字段，零、负数和隐式科学计数都不可混用',()=>{
 const b=exampleBook('injection'),a=b.plans[0];
 for(const bad of ['-2','1e2','0x20','0','2.2','２．１','1,00','1 000','0.','1000001']){
  a.cavities=bad;const p=A(b);assert.ok(p.errors.cavities,bad);
  for(const k of ['shot','requiredKN','shots','firstCents'])assert.equal(p[k],null,k);
 }
 a.cavities='２';a.runner='０';a.safety='０．９';assert.equal(A(b).requiredKN,null);
 a.safety='１';assert.equal(A(b).requiredKN,800);
 a.hourly='1,000.50';assert.ok(A(b).firstCents>0);
 a.hourly='-1';assert.equal(A(b).firstCents,null);assert.equal(A(b).requiredKN,800);
 b.qty='1e2';assert.ok(evaluate(b).errors.qty);assert.equal(A(b).shots,null);
 b.qty='100000000';Object.assign(a,{hourly:'100000000',cycle:'1000000',yield:'.0001'});
 assert.equal(A(b).firstCents,null);assert.ok(A(b).warnings.some(t=>t.includes('显示范围')));
 a.cycle='0.000001';a.cavities='1000000';a.yield='100';a.hours='1000000';
 assert.equal(A(b).windowGood,null);assert.equal(A(b).windowBalance,null);
 assert.doesNotThrow(()=>JSON.stringify(evaluate(b)));
});

test('按实例和工艺隔离，B 不带 A 报价；显式刷新保留手填并撤回关联的材料或收费口径',()=>{
 const b=book({hourly:120,tool:2000,lot:200,mass:100}),[a,d]=b.plans;
 assert.deepEqual([d.hourly,d.tool,d.lot],['','','']);assert.equal(a.fee,'');
 a.pressure='60';d.basis='actual';d.fee='extra';a.fee='spread';a.basis='actual';b.mass='123';
 const seed=panelSnapshot({...panel,pressure:45,hourly:129,tool:2110,lot:150,mass:102});
 const next=refreshBook(b,seed);
 assert.equal(next.mass,'123');assert.equal(next.plans[0].pressure,'60');assert.equal(next.plans[1].pressure,'45');
 assert.equal(next.plans[0].hourly,'129');assert.equal(next.plans[1].hourly,'');
 assert.equal(next.plans[0].fee,'');assert.equal(next.plans[1].fee,'extra');
 assert.ok(next.plans.every(p=>p.basis===''));assert.equal(a.hourly,'120');
 assert.throws(()=>refreshBook(b,panelSnapshot({...panel,process:'die'})));
 const c=book({process:'die'});b.plans[0].hourly='-1';
 const stored=snapshotBooks(new Map([b,c].map(x=>[bookKey(x.seed),x])));
 assert.equal(stored.books.length,2);
 const restored=restoreBooks(stored,[{id:0}]);
 assert.deepEqual(snapshotBooks(restored),stored);
 stored.books[0].plans[0].hourly='0';assert.equal(restored.get('0:injection').plans[0].hourly,'-1');
 assert.ok(A(restored.get('0:injection')).errors.hourly);
 assert.throws(()=>restoreBooks(stored,[{id:1}]));
 for(const mutate of [
    s=>s.version=2,s=>s.hidden=1,s=>s.books.push(s.books[1]),s=>s.books[0].plans[1].basis='__proto__',
    s=>s.books[0].plans[1].hourly=0,s=>s.books[0].qty={},s=>s.books[0].seed.id=-1,
    s=>s.books[0].seed.mass='-1',s=>s.books[0].seed.manualMass='0',s=>s.books[0].plans[0].vendor='ab\u202e',
    s=>s.books[0].plans[0].evidence='X'.repeat(501),s=>s.books[0].plans[0].other='x'
 ]){
   const copy=structuredClone(stored);mutate(copy);assert.throws(()=>restoreBooks(copy,[{id:0}]));
 }
 assert.equal(snapshotBooks(restoreBooks(undefined)),undefined);
});


test('与真实侧栏估算核对注塑、压铸、手填投影及体积的单位和结果',async()=>{
 const {defaults,estimate}=await import('../procurement-cost.js');
 const g={volume:25000,envelope:100000,dims:[80,60,20],invalid:0,degenerate:0};
 const projection={area:2335.7495364,spread:.006};
 for(const process of ['injection','die']){
  for(const manual of [false,true]){
   const p={...defaults(process),manualProjected:manual?'12.3456':'',cadVolume:manual?'18.75':'',
    cycle:'34.25',cavities:3,hourly:'81.67',yield:97.5,lot:3200,tool:7500};
   const r=estimate(g,p,projection,1);
   const b=book({...p,projected:r.projected,manualProjected:r.manualProjected,mass:r.mass,
      manualMass:r.hasManualVolume,density:r.density,spread:projection.spread});
   b.plans[0].fee='spread';
   assert.equal(b.seed.manualProjected,manual);assert.equal(b.seed.manualMass,manual);
   near(+b.mass,r.mass,1e-6);
   const a=A(b);
   near(a.totalArea,r.totalProjected/100,1e-7);
   near(a.requiredKN,r.forceKn,1e-6);
   near(a.requiredTF,r.forceTf,1e-7);
   near(a.unitMachine,r.machineCost/(p.yield/100));
   near(a.feeUnit,r.toolCost);
   assert.equal(a.firstCents,null,'未填需求不能将摊销量视为首批数量');
  }
 }
});

