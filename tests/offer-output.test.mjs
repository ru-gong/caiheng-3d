import test from 'node:test';
import assert from 'node:assert/strict';
import {offerHTML,offerCSV,scanText,opportunityText,scenarioText} from '../offer-output.js';
import {compare,crossover,example} from '../offer-engine.js';
function parseCSV(body){
 const lines=body.slice(1).trimEnd().split('\r\n');
 return lines.map(s=>{
  const out=[];let word='',quote=false;
  for(let i=0;i<s.length;i++){
   if(s[i]==='"'){
    if(quote&&s[i+1]==='"'){word+='"';i++}else quote=!quote;
   }else if(s[i]===','&&!quote){out.push(word);word=''}
   else word+=s[i];
  }
  assert.equal(quote,false);out.push(word);return out;
 });
}

test('Internal CSV with BOM has rectangular per-supplier quantities and quote source columns',()=>{
 const b=example();
 const text=offerCSV(b,{demo:true});
 assert.equal(text.charCodeAt(0),0xfeff);
 const [header,...rows]=parseCSV(text);
 assert.equal(rows.length,9);
 assert.equal(new Set(header).size,header.length);
 for(const row of rows){
  assert.equal(row.length,header.length);
  assert.match(row[0],/虚构示例/);
 }
 const value=(r,k)=>rows[r][header.indexOf(k)];
 assert.equal(value(0,'未税总额 元'),'42450.00');
 assert.equal(value(1,'含税总额 元'),'51350.00');
 assert.equal(value(1,'单价内已知摊额未税 元'),'1415.93');
 assert.equal(value(1,'单付及打样未税 元'),'21000.00');
 assert.equal(value(2,'未税总额 元'),'');
 assert.equal(value(1,'包装单费 元'),'0');
 assert.equal(value(2,'包装单费 元'),'0.6');
 assert.match(value(2,'费用缺项'),/运费/);
 assert.equal(value(4,'计费组'),'1000');
 assert.equal(value(7,'较基准未税差额 元'),'-24915.17');
 assert.equal(value(7,'到量后扣减未税 元'),'2123.89');
});

test('Spreadsheet formula prefixes are neutralized and line breaks cannot split rows',()=>{
 const b=example();
 b.title='\u200B  =1+1';b.spec='\t ＋1';b.offers[0].source='-DDE';b.offers[0].supplier='@a";\n"b,c';
 const [header,row,...rest]=parseCSV(offerCSV(b));
 assert.equal(rest.length,8);
 assert.equal(row[header.indexOf('比价组')],"'=1+1");assert.equal(row[header.indexOf('计价范围和版次')],"'＋1");
 assert.equal(row[header.indexOf('凭证')],"'-DDE");assert.equal(row[header.indexOf('供应商')],"'@a\"; \"b,c");
});

test('Printable snapshot is offline, script-free and escapes all labels without exposing actual selection in the sample',()=>{
 const book=example(),{audits}=compare(book);
 const scan={index:1,result:crossover(audits[0],audits[1],6000)};
 book.title='</h1><script>alert(1)</script>';
 book.offers[0].supplier='<svg onload=alert(1)>';
 book.offers[0].risk='<img src="bad">';
 book.refsIgnored='不可见字段';
 const html=offerHTML(book,{demo:true,scan,names:['真实名称']});
 assert.match(html,/虚构示例/);assert.match(html,/内部/);
 assert.match(html,/default-src 'none'/);assert.match(html,/@media print/);
 assert.match(html,/&lt;script&gt;/);assert.match(html,/&lt;svg/);
 assert.doesNotMatch(html,/<script|<svg|<img|https?:\/\/|真实名称|不可见字段/);
 assert.match(html,/2,381/);assert.match(html,/2,441/);assert.match(html,/¥42,450.00/);
 assert.match(html,/待补 1 项/);
 assert.match(offerCSV(book,{demo:true,scan}),/2,381/);
 const plain=scanText(scan,book.base);assert.match(plain,/3 次/);
 book.ids=Array.from({length:1000},(_,i)=>i);
 const actual=offerHTML(book,{names:book.ids.map(id=>'<件 '+id+'>')});
 assert.match(actual,/展开其余 988/);assert.match(actual,/&lt;件 999&gt;/);
});

test('Primary and tier scenarios report both cash and incremental inventory without changing the order',()=>{
 const book=example();book.qty='990';
 const {primary}=compare(book);
 assert.equal(primary[0].paid,1000);
 book.qty='970';
 const r=compare(book).primary[0];
 assert.equal(r.paid,980);assert.equal(r.opportunity.paid,1000);
 assert.match(opportunityText(r),/加订 20 组/);
 assert.match(opportunityText(r),/预计余量 30 组/);
 assert.match(offerHTML(book,{demo:true}),/跨档核对/);
 assert.match(scenarioText(book),/0.435/);
 book.rawShock='0';assert.ok(scenarioText(book));
 book.rawShock='-';assert.equal(scenarioText(book),'');
});

test('Offline scan worker receives only the current calculation and explicitly reports missing evidence',async t=>{
 const prior=globalThis.self,events=[];
 t.after(()=>{if(prior===undefined)delete globalThis.self;else globalThis.self=prior});
 globalThis.self={postMessage:data=>events.push(data)};
 await import('../offer-scan.js');
 const book=example();
 self.onmessage({data:{book,index:1,end:6000}});
 assert.equal(events[0].result.sustained,2441);
 self.onmessage({data:{book,index:2,end:6000}});
 assert.match(events[1].error,/补全/);
});

test('大额报价以整分显示，前导零和长凭证号按文本导出',async()=>{
 const {yuan}=await import('../offer-output.js');
 assert.equal(yuan(9007199254740963),'¥90,071,992,547,409.63');
 const b=example();b.offers[0].code='000105';b.offers[0].source='100000000000000031';
 const [head,first]=parseCSV(offerCSV(b));
 assert.equal(first[head.indexOf('方案编号')],"'000105");
 assert.equal(first[head.indexOf('凭证')],"'100000000000000031");
});
