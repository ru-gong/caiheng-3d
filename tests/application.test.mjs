import test from 'node:test';
import assert from 'node:assert/strict';
import {rimGroup} from '../rim-panel.js';
import {buildReport} from '../report.js';
import {matchFeedback,feedbackSchema} from '../feedback.js';

test('Offline synthetic case: measurements, screenshots, replies and internal costs',()=>{
 const a={meta:{subject:'教学模组',batch:'演练批次'},notes:['a','b'].map((k,i)=>({
   token:k.repeat(32),category:'尺寸与装配',parts:'练习件 '+(i+1),status:'待确认',question:'请确认孔距',share:true,
   picture:'data:image/jpeg;base64,QUJD',measure:i?[]:[['孔距','轴线距 64 mm'],['孔径','5 mm'],['边距','8 mm']],
   shape:[['米重','1.2345 kg/m']],money:[['原料单价','28.4321']],warnings:[],feedback:[]
 }))};
 const message={schema:feedbackSchema,supplier:'示例工艺组',contact:'演练员',date:'2028-02-29',
   items:a.notes.map(({token},i)=>({token,decision:'可满足',impact:'不变',deviation:'',evidence:'样本 '+i,next:''}))};
 const r=structuredClone(a);
 const replies=matchFeedback(message,r.notes);
 assert.deepEqual(replies.map(x=>x.index),[0,1]);
 for(const {index,answer} of replies)r.notes[index].feedback.push(answer);
 assert.deepEqual(r.notes.map(n=>n.token),a.notes.map(n=>n.token));
 assert.deepEqual(r.notes.map(n=>n.status),['待确认','待确认']);
 const m=matchFeedback(message,a.notes);
 assert.deepEqual(m.map(x=>x.answer),r.notes.map(n=>n.feedback[0]));
 assert.deepEqual(matchFeedback(message,r.notes),[]);
 assert.equal(r.notes[0].measure.length,3);assert.equal(r.notes[1].measure.length,0);
 const supplier=buildReport(r.notes,r.meta,false),inside=buildReport(r.notes,r.meta,true);
 assert.match(supplier,/轴线距 64 mm/);assert.match(supplier,/1\.2345 kg\/m/);
 assert.match(supplier,/下载回复 JSON/);
 assert.equal((supplier.match(/data:image\/jpeg;/g)||[]).length,2);
 assert.doesNotMatch(supplier,/示例工艺组|28\.4321|原料单价|postMessage|<script src|\.glb|127\.0\.0\.1/);
 assert.match(inside,/示例工艺组/);assert.match(inside,/28\.4321/);assert.doesNotMatch(inside,/下载回复 JSON/);
 const nonce=/script-src 'nonce-([a-f0-9]+)'/.exec(supplier)[1];
 assert.ok(supplier.includes('<script nonce="'+nonce+'">'));
 const fromExternal=buildReport(r.notes,r.meta,false,'https://example.org');
 assert.doesNotMatch(fromExternal,/postMessage/);
});
test('Rim groups pair coaxial ends, distinguish adjacent bores and retain counterbores',()=>{
 const rings=[];
 for(const x of [-32,32])for(const y of [-32,32])for(const z of [-40,40]){
   rings.push({center:[x,y,z],normal:[0,0,Math.sign(z)],diameter:5.30001});
 }
 rings.push({center:[-32,-32,41],normal:[0,0,1],diameter:8});
 const groups=rimGroup(rings);
 assert.deepEqual(groups.map(g=>[g.dia,g.edges.length,g.axes.length]),[['5.3',8,4],['8',1,1]]);
 const [left,right]=groups[0].axes;
 assert.equal(right[0].center[0]-left[0].center[0],64);
});
