import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bookKey,exampleBook,freshBook,panelSnapshot} from '../press-data.js';
import {internalCSV,supplierHTML,supplierQuestions,breakText,missing,fmt} from '../press-output.js';

test('问题单只接受固定工艺，不带价格、内部身份、实物参数、外链、脚本或模型数据',()=>{
  for(const p of ['die','injection']){
    const b=exampleBook(p),sensitive=['绝密图名2','私有供应商887','内部价100','机台代号111','隐藏证据','<iframe src="a"></iframe>'];
    [b.seed.name,b.plans[0].vendor,b.plans[0].evidence,b.plans[1].machine,b.plans[1].evidence,b.seed.material]=sensitive;
    const html=supplierHTML(b.seed.process,b);
    assert.equal(html,supplierHTML(p));assert.ok(supplierQuestions(p).length>=7);
    for(const t of sensitive)assert.ok(!html.includes(t));
    assert.doesNotMatch(html,/元\/|人民币|元\/h|元\/件|¥|￥|价格|成本|单价|机时费|工装收费|内部|虚构|示例|https?:|script|<form|<iframe|<object|data:|blob:|url\(/iu);
    assert.match(html,/default-src 'none'/);assert.match(html,/分型面/);
    assert.match(html,p==='die'?/峰值金属比压/:/型腔压力/);
  }
  for(const unsafe of [null,{},'__proto__','die<script>',{process:'die'},{toString:()=>'die'}]){
    assert.throws(()=>supplierHTML(unsafe));assert.throws(()=>supplierQuestions(unsafe));
  }
});

test('内部 CSV 拦截表格公式前缀、换行和控制字符，回收用户原始数值及未参与收费说明',()=>{
  const b=exampleBook('injection');
  b.seed.name='=参考X';b.seed.manualProjected=true;b.plans[0].vendor='\u200b＠方案甲';
  b.plans[1].machine='-机型甲';b.plans[0].evidence='+SUM(1)\n文本,"续行"';b.plans[1].evidence='000123';
  const csv=internalCSV(b,{demo:true});
  assert.ok(csv.startsWith('\ufeff'));assert.match(csv,/虚构演练/);
  for(const t of ['=参考X','＠方案甲','-机型甲','+SUM(1)','000123'])assert.ok(csv.includes('"\''+t),t);
  assert.match(csv,/手填单穴/);assert.match(csv,/文本,""续行""/);assert.doesNotMatch(csv,/SUM\(1\)\n/);
  assert.match(csv,/首批小计/);assert.match(csv,/15104\.00/);assert.match(csv,/16753\.33/);assert.match(csv,/1649\.33/);
  assert.match(csv,/0.52 kg/);assert.match(csv,/不另计/);
  const current={...b.seed,pressure:'30'};
  assert.match(internalCSV(b,{current}),/当前侧栏已有变化/);
  b.plans[1].tool='-1';assert.throws(()=>internalCSV(b),/B 工装总额/);
  b.plans[1].fee='included';assert.doesNotThrow(()=>internalCSV(b));
});

test('不完整的空白保留待补，不按零导出；净重来源独立于投影与密度确认',()=>{
  const seed=panelSnapshot({part:{id:1,name:'实例'},process:'die',axis:'Z',projected:800,spread:0.02});
  const b=freshBook(seed),csv=internalCSV(b);
  assert.match(csv,/需用 CAD 复测/);assert.match(csv,/待补/);
  assert.match(csv,/"首批小计","元","—","—"/);assert.doesNotMatch(csv,/虚构演练/);
  assert.equal(bookKey(b.seed),'1:die');
  assert.ok(missing(b,0,0).includes('金属比压'));assert.ok(missing(b,1,1).includes('工装收费'));
  assert.ok(!missing(b,1,1).includes('止摊量'));assert.match(breakText(null),/补齐/);
  assert.notEqual(fmt(-0.00001),'-0');assert.equal(fmt(null),'—');
});

