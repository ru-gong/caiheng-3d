import {test} from 'node:test';
import assert from 'node:assert/strict';
import {snapshot,newCase,exercise,evaluate,readAmount,decimalText as fmt,cash} from '../repricing-core.js';
import {internalHTML,resultPanel} from '../repricing-output.js';

function run(fields={}){
 const {data,base}=exercise();
 return evaluate({...data,...fields},base);
}
const exact=(r,n,d=1)=>{
 assert.ok(r);
 assert.equal(r.n*BigInt(d),r.d*BigInt(n),'应为 '+n+'/'+d+'，得到 '+r.n+'/'+r.d);
};
const per=keys=>r=>keys.map(k=>fmt(r[k]));
const money=per(['rawImpact','discount','part','direct','combined','claim','gap']);
test('虚构铝件，含税指数和成品各自除税，未税废料只冲减一次，差额按整批未舍入量算',()=>{
 const r=run();
 assert.deepEqual(r.issues,[]);assert.deepEqual(r.missing,[]);assert.deepEqual(r.proof,[]);assert.deepEqual(r.flags,[]);
 exact(r.raw.old,20);exact(r.raw.current,22);exact(r.sale.delta,6,5);
 exact(r.rest,30);exact(r.rawImpact,1);exact(r.discount,18,100);
 exact(r.part,82,100);exact(r.claim,1);exact(r.gap,18,100);exact(r.implied,590);
 assert.equal(cash(r.totals.part,true),'+4,100.00');
 assert.equal(cash(r.totals.gap,true),'+900.00');
});
test('每组用量、实绩合格产出和本次调价组数分开，按吨、kg、整批或每组转换均不加二次良率',()=>{
 const reference=run();
 for(const f of [{basis:'kg',feed:'0.5',scrap:'0.15'},{basis:'lot',feed:'100',scrap:'30',good:'200'}]){
  const r=run({...f,rawUnit:'kg',rawOld:'22.6',rawNew:'24.86',saleUnit:'ton',saleOld:'12,000',saleNew:'13,200',
   requestUnit:'lot',request:'5,650'});
  assert.deepEqual(money(r),money(reference));assert.deepEqual(r.totals,reference.totals);
  const x=run({...f,qty:'100'});
  exact(x.totals.part,82);
 }
 const split=run({basis:'lot',good:'3',feed:'1.5',scrap:'0.5'});
 exact(split.part,4,5);
});
test('按废料归属拆分零件价、买方处置和相关净支出，不把供方保留金额冲第二次',()=>{
 assert.deepEqual(money(run({owner:'buyer'})),['1','0','1','0.18','0.82','1','0']);
 assert.deepEqual(money(run({owner:'split',share:'55'})),['1','0.099','0.901','0','0.901','1','0.099']);
 for(const owner of ['keep','none']){
  const r=run({owner,saleNew:'',saleOld:'',saleMode:'',share:'-50'});
  assert.deepEqual(money(r),['1','0','1','0','1','1','0']);
  exact(r.rest,owner==='none'?180:30);
 }
 const lower=run({saleNew:'10'});
 exact(lower.discount,-3,10);exact(lower.part,13,10);
 assert.equal(cash(lower.gap),'−0.30');
});
test('原料、回收和供方税率互不代入，各期税率可不同，填零和留空有区别',()=>{
 const f={rawMode:'gross',rawOld:'21600',rawOldRate:'8',rawNew:'24420',rawNewRate:'11',
  saleMode:'gross',saleOld:'12.6',saleOldRate:'5',saleNew:'13.2',saleNewRate:'0',
  request:'1.07',requestRate:'7'};
 const r=run(f);
 assert.deepEqual(money(r),money(run()));
 assert.equal(run({...f,saleNewRate:''}).part,null);
 assert.equal(run({...f,requestRate:''}).gap,null);
 exact(run({saleOld:'0',saleNew:'0',request:'0'}).gap,-1);
 const decimal=run({requestRate:'0.13'});
 assert.match(decimal.flags.join(''),/0.13%/);
 exact(decimal.claim,11300,10013);
});
test('采购降价、回收降价、供方要求正负不一、零指数调整均显式区分',()=>{
 const f={rawOld:'24860',rawNew:'22600',saleOld:'13.2',saleNew:'12',request:'−1.13'};
 const r=run(f);
 exact(r.part,-82,100);exact(r.claim,-1);exact(r.gap,-18,100);exact(r.implied,590);
 assert.equal(cash(r.totals.gap,true),'−900.00');
 assert.match(run({...f,request:'1.13'}).flags.join(''),/相反/);
 const fixed=run({rawNew:'22600'});exact(fixed.part,-18,100);assert.equal(fixed.implied,null);
 assert.equal(run({request:'0'}).impliedLow,true);
 const many=run({request:'820',requestMode:'net'});assert.match(many.flags.join(''),/1,000 倍/);
});
test('整批从未舍入值直接核到分，精确处理半分和极小单组值，不把未填当零',()=>{
 const common={net:'1',feed:'1',owner:'none',rawOld:'1000',rawNew:'1000.001',rawMode:'net',qty:'10000000',request:'0',requestMode:'net'};
 const r=run(common);
 exact(r.part,1,1e9);assert.match(cash(r.part),/不足/);assert.equal(cash(r.totals.part,true),'+0.01');
 const pos=run({...common,qty:'5000000'});
 assert.equal(cash(pos.totals.part,true),'+0.01');
 assert.equal(cash(pos.totals.gap,true),'−0.01');
 assert.equal(cash(run({...common,qty:'1',request:'-0.005'}).totals.claim,true),'−0.01');
 const thirds=run({qty:'3',requestUnit:'lot',request:'1',requestMode:'net'});
 assert.equal(cash(thirds.claim),'+0.333333');assert.equal(cash(thirds.totals.claim,true),'+1.00');
 exact(thirds.totals.gap,-146,100);
});
test('独立整数反算 120 组材料、回收、分配比例与需求批量，分成先后次序不影响结果',()=>{
 for(let i=1;i<=120;i++){
  const g=700+i,s=120+i%9,p=1+i%99,q=3509+i,u=(i*19)%353-120,v=(i*13)%121-30;
  const r=run({feed:String(g),scrap:String(s),owner:'split',share:String(p),qty:String(q),
   rawMode:'net',rawOld:'21000',rawNew:String(21000+u),saleOld:'13250',saleNew:String(13250+v),saleUnit:'ton'});
  // u and v in yuan/tonne. 1 tonne = 1,000,000 g.
  exact(r.part,g*u*100-s*v*p,100000000);
  exact(r.totals.part,(g*u*100-s*v*p)*q,100000000);
 }
});
test('缺用量、缺价格、错误分成与物料失衡均不生成净影响，不以空白作为不抵扣',()=>{
 for(const [k,v] of Object.entries({net:'',feed:'',basis:'',owner:'',scrap:'',rawOld:'',rawNew:'',rawMode:'',rawUnit:'',rawOldRate:'',rawNewRate:'',saleOld:'',saleNew:'',saleMode:'',saleUnit:''})){
  const r=run({[k]:v});
  assert.equal(r.part,null,k);assert.equal(r.gap,null,k);assert.equal(r.totals.gap,null,k);
  assert.ok(r.missing.some(m=>m.key===k),k);
 }
 for(const f of [{feed:'319'},{scrap:'181'},{basis:'lot',good:'0'},{basis:'lot',good:'1.50'},
  {owner:'split',share:'0'},{owner:'split',share:'101'},{owner:'split',share:''},{rawNew:'0'},{saleOld:'-1'},
  {net:'1,2'},{basis:'each'},{owner:'constructor'},{rawNewRate:'13%'},{rawMode:'net+tax'}]){
  const r=run(f);assert.equal(r.part,null,JSON.stringify(f));assert.equal(r.gap,null);assert.equal(r.totals.gap,null);
 }
 const equal=run({scrap:'180'});exact(equal.rest,0);exact(equal.part,784,1000);
});
test('只有材料输入时可见材料试算，整批要求须先给批量，不能代入实绩产出',()=>{
 for(const f of [{request:''},{requestMode:''},{requestRate:''},{requestRate:'120'},
  {requestUnit:'lot',basis:'lot',good:'20',qty:''},{requestUnit:'lot',qty:'0'},{requestUnit:'lot',qty:'3.2'}]){
  const r=run(f);assert.ok(r.part);assert.equal(r.claim,null);assert.equal(r.gap,null);
 }
 const noQty=run({qty:''});assert.ok(noQty.gap);assert.equal(noQty.totals.part,null);
 assert.equal(run({newTime:'演练月甲'}).status,'依据待补');
 assert.equal(run({source:''}).status,'依据待补');
});
test('明确数字格式和边界，允许完整千分位、中文全角和负调价，不误读百分比、指数与单位',()=>{
 for(const s of ['1e-3','１２.３４５６７８９','0xFFFF','','.25','1,00','-3.2',' ',true,42,null,'1/2','1²','2 kg','13%','Infinity','1000000000.000001','1 000','123,45.60']){
  assert.equal(readAmount(s),null,String(s));
 }
 exact(readAmount('＋１，２３４．５０'),2469,2);exact(readAmount('−5',{negative:true}),-5);
 exact(readAmount('33.333300'),333333,10000);exact(readAmount('00000.00000'),0);
});

const part=(id=0,name='样件')=>({id,name,mesh:{visible:true}});
function input(parts,params={},rows=[]){
 const model={parts};const selection=[...parts];
 const b={density:2.7,material:'铝材',manual:false,meshes:parts.map(()=>({volume:100000,problem:''})),...params};
 return {model,selection,cost:{physicalBasis:s=>{assert.deepEqual(s,selection);return b},report:()=>({rows:[['工艺','挤压型材'],...rows]})}};
}
test('只读当前实例原位体积和假设密度，积分优先，拒绝用计价用量、侧栏价格或显示舍入值反推净重',()=>{
 const p=part();p.cad={kind:'solid',volume:100127.01,recorded:100200};
 const args=input([p],{},[['净重估算','270.343 g'],['计价用量','900 g'],['原料单价','30 元/kg']]);
 const base=snapshot(args),f=newCase(base);
 assert.equal(base.mass,'270.342927');assert.match(base.origin,/实体积分/);
 assert.equal(f.feed,'');assert.equal(f.saleOld,'');assert.equal(f.rawOld,'');assert.equal(f.request,'');
 assert.equal(f.process,'挤压型材');assert.equal(f.grade,'铝材');assert.equal(f.netSource,'side');
 const r=evaluate({...exercise().data,net:f.net,netSource:'side',grade:'不同合金'},base);
 assert.equal(r.part,null);assert.ok(r.issues.some(i=>i.key==='net'));
});
test('手填 CAD 体积使用未舍入值，体积错误、超包络、闭合异常、2% 偏差、曲面或待积分时均不自动取重',()=>{
 const p=part(),b={manual:true,manualVolumeMm3:100007.004};
 const x=snapshot(input([p],b,[['净重估算','270.019 g']]));
 assert.equal(x.mass,'270.018911');assert.match(x.origin,/手填/);
 for(const args of [{manual:true,manualVolumeMm3:null},{density:0},{density:101},{meshes:[{volume:98001,problem:'开口'}]},{meshes:[null]}]){
  assert.equal(snapshot(input([p],args)).mass,'');
 }
 assert.equal(snapshot(input([p],b,[['净重估算','—']])).mass,'');
 for(const cad of [{kind:'solid'},{kind:'surface'},{missing:1},{kind:'solid',volume:105000},{kind:'solid',volume:100000,recorded:110000},{pending:true}]){
  const base=snapshot(input([{...p,cad}]));assert.equal(base.mass,'');assert.ok(base.issue);
 }
 const creo=snapshot(input([{...p,cad:{kind:'solid',origin:'creo'}}]));assert.equal(creo.mass,'270');
});
test('局部载入和隐藏件显式提示，异材、疑似同位与错图不自动合计',()=>{
 const pieces=[part(),part(1)];pieces[1].mesh.visible=false;
 const args=input(pieces);args.model.config={scope:{stepBranch:true,selected:5,included:1,omitted:4,source:'PRIVATE_PATH'}};
 const base=snapshot(args);assert.equal(base.mass,'540');assert.match(base.range,/STEP 选读/);
 assert.match(base.warnings.join('|'),/隐藏/);assert.doesNotMatch(JSON.stringify(base),/PRIVATE_PATH/);
 assert.throws(()=>snapshot({...args,selection:[part()]}),/切换/);
 assert.throws(()=>snapshot({...args,selection:[pieces[0],pieces[0]]}),/重复/);
 assert.throws(()=>snapshot({...args,selection:[]}),/选择/);
 const mixed=pieces.map((p,i)=>({...p,cad:{material:i?'铝合金':'不锈钢'}}));
 assert.equal(snapshot(input(mixed)).mass,'');
 const overlap=pieces.map(p=>({...p,matrix:{elements:[]},tris:12,mesh:{geometry:{}},box:{min:{x:0,y:0,z:0},max:{x:1,y:1,z:1}}}));
 assert.match(snapshot(input(overlap)).warnings.join(''),/同位/);assert.equal(snapshot(input(overlap)).mass,'');
});
test('内部报告带出处、边界与追问，示例独立，已隐藏回收条件或旧税率不被带出',()=>{
 const {data,base}=exercise();
 const html=internalHTML(data,base);
 assert.match(html,/虚构演练/);assert.match(html,/仅内部/);assert.match(html,/未税/);assert.match(html,/\+900.00/);
 assert.match(html,/反推供方口径/);assert.match(html,/590 g/);assert.match(html,/料头|锯屑/);
 assert.doesNotMatch(html,/<script|<iframe|https?:|<link |<img/i);
 const changed={...data,record:'<img src="x">记录',caseName:'<script>模拟文字</script>',owner:'none',saleOld:'599123.28',scrap:'49.098883',
  saleOldRate:'81.123',rawMode:'net',rawOldRate:'91.8222'};
 const document=internalHTML(changed,base);
 assert.match(document,/&lt;img/);assert.match(document,/&lt;script/);
 assert.doesNotMatch(document,/<script|<img|599123.28|49.098883|81.123|91.8222/);
 const incomplete={...changed,feed:''};
 assert.match(internalHTML(incomplete,base),/实际投料待填/);
 assert.doesNotMatch(resultPanel(incomplete,evaluate(incomplete,base)),/反推供方口径/);
});

test('原图材料名与侧栏不同保留两者供复核，不能把图纸文字自动当作密度',()=>{
 const p=part();p.cad={material:'钢材A'};
 const x=snapshot(input([p]));
 assert.match(x.warnings.join(''),/钢材A.*铝材/);
 assert.equal(x.density,2.7);assert.equal(x.mass,'270');
});
