// node --test tests/feedback.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {feedbackBlocks,feedbackSchema,matchFeedback} from '../feedback.js';

const token=c=>c.repeat(32);
const notes=[
 {share:true,token:token('a'),question:'问题机密',money:[['secret price','987.65']],parts:'零件甲',picture:'data:image/jpeg;base64,AAAA'},
 {share:false,token:token('c'),question:'不公开'},
 {share:true,token:token('b'),reply:'以前填写过的内容',feedback:['供应商原回复']}
];
const one=(c='a')=>({token:token(c),decision:'可满足',deviation:'',impact:'不变',evidence:'编号 A',next:''});
const reply=()=>({schema:feedbackSchema,supplier:'工厂甲',contact:'张工',date:'2028-02-29',items:[one()]});

test('Supplier layout only uses public tokens, one random nonce and a fixed script',()=>{
 const a=feedbackBlocks(notes,{subject:'内部图号',batch:'秘密批次'}),b=feedbackBlocks(notes,{});
 assert.match(a.nonce,/^[a-zA-Z0-9]{32}$/);
 assert.notEqual(a.nonce,b.nonce);
 assert.ok(a.tail.includes('<script nonce="'+a.nonce+'">'));
 assert.equal(a.tail.replace(a.nonce,b.nonce),b.tail);
 assert.equal(a.sections.length,3);
 assert.equal(a.sections[1],'');
 assert.ok(a.sections[0].includes(token('a')));
 assert.ok(a.sections[2].includes(token('b')));
 const html=JSON.stringify(a);
 for(const hidden of ['内部图号','秘密批次','问题机密','secret price','987.65','零件甲','data:image','不公开',token('c'),'以前填写过的内容','供应商原回复'])assert.ok(!html.includes(hidden));
 assert.doesNotMatch(a.style,/<style/);assert.match(a.style,/@media print/);
 assert.doesNotMatch(a.tail,/fetch\(|XMLHttpRequest|localStorage|sessionStorage|sendBeacon|https?:\/\//);
});

test('Missing, repeated or invalid token or unavailable random source gives paper only',()=>{
 const saved=Object.getOwnPropertyDescriptor(globalThis,'crypto');
 const check=blocks=>{
  assert.equal(blocks.nonce,'');assert.equal(blocks.tail,'');
  assert.ok(blocks.sections[0].includes('回复人及日期'));
  assert.doesNotMatch(JSON.stringify(blocks),/<script|data-token|<textarea/);
 };
 for(const value of [undefined,'','abc','"><script>',token('a')])
   check(feedbackBlocks([notes[0],{share:true,token:value}]));
 try{
   Object.defineProperty(globalThis,'crypto',{value:undefined,configurable:true});
   check(feedbackBlocks(notes));
 }finally{Object.defineProperty(globalThis,'crypto',saved)}
});

// The exported script runs independently with no module imports or browser APIs
// beyond the minimal controls and Blob download shim below.
function standalone(){
 const blocks=feedbackBlocks(notes,{});
 const html=[blocks.header,...blocks.sections,blocks.tail].join('');
 const events={},downloaded=[];
 function el(){
  const listeners={};
  return {listeners,value:'',nextElementSibling:{},classList:{add(){},remove(){}},addEventListener(k,fn){listeners[k]=fn},
   setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]},scrollIntoView(){},focus(){this.focused=true}};
 }
 const all=[];
 function group(source,token){
  const map={};
  for(const m of source.matchAll(/data-fb="(\w+)"/g)){
   map[m[1]]=el();all.push(map[m[1]]);
  }
  return {dataset:{token},map,querySelector(s){return map[s.split('"')[1]]}};
 }
 const info=group(blocks.header);
 const cards=blocks.sections.filter(Boolean).map(s=>group(s,/data-token="([^"]+)"/.exec(s)[1]));
 const button=el(),status=el();
 const document={documentElement:el(),body:{append(){}},
  querySelector:()=>info,querySelectorAll:s=>s==='.fb-card'?cards:all,
  getElementById:id=>id==='fb-status'?status:button,
  createElement(tag){assert.equal(tag,'a');return {click(){downloaded.push({blob:this.href,name:this.download})},remove(){}}}};
 const src=/<script nonce="[a-f0-9]+">([\s\S]+)<\/script>/.exec(html)[1];
 vm.runInNewContext(src,{window:{addEventListener(k,fn){events[k]=fn}},document,Blob,URL:{createObjectURL:b=>b,revokeObjectURL(){}},setTimeout(){}},{timeout:1000});
 const type=(scope,key,value)=>{scope.map[key].value=value;scope.map[key].listeners.input()};
 const write=(scope,fields)=>Object.entries(fields).forEach(([k,v])=>type(scope,k,v));
 return {info,cards,events,write,downloaded,status,submit:button.listeners.click};
}

test('Fill, print and download just the completed answers, then import by exact token despite reordered notes',async()=>{
 const {info,cards,events,write,downloaded,status,submit}=standalone();
 submit();assert.equal(downloaded.length,0);assert.equal(info.map.supplier.focused,true);
 write(info,{supplier:'工厂甲',contact:'张工',date:'2028-02-29'});
 write(cards[1],{decision:'有条件满足',impact:'单价另议，交期 +2 天'});
 submit();assert.equal(downloaded.length,0);assert.match(status.textContent,/第 2 项/);
 write(cards[1],{deviation:'内圆角 2 mm\n尺寸 < 2.5 mm',evidence:'试件 A',next:'周五复样'});
 events.beforeprint();
 assert.equal(cards[1].map.deviation.nextElementSibling.textContent,'内圆角 2 mm\n尺寸 < 2.5 mm');
 submit();assert.equal(downloaded.length,1);
 assert.equal(downloaded[0].name,'技术澄清回复-2028-02-29.json');
 const partial=JSON.parse(await downloaded[0].blob.text());
 assert.deepEqual(partial,{...reply(),items:[{token:token('b'),decision:'有条件满足',impact:'单价另议，交期 +2 天',deviation:'内圆角 2 mm\n尺寸 < 2.5 mm',evidence:'试件 A',next:'周五复样'}]});
 write(cards[0],{decision:'待核实'});submit();assert.equal(downloaded.length,1);
 write(cards[0],{next:'李工明天核实'});submit();
 const data=JSON.parse(await downloaded[1].blob.text());
 const copy=structuredClone(notes).reverse(), before=structuredClone(copy);
 const result=matchFeedback(data,copy);
 assert.deepEqual(copy,before);assert.deepEqual(result.map(x=>x.index),[2,0]);
 assert.match(result[0].answer,/李工明天核实/);
 assert.match(result[1].answer,/工厂甲[\s\S]*张工[\s\S]*2028-02-29[\s\S]*有条件满足[\s\S]*试件 A/);
 for(const {answer,index} of result){assert.ok(answer.length<=6000);(copy[index].feedback??=[]).push(answer)}
 assert.deepEqual(matchFeedback(data,copy),[]);
});

test('Reject malformed or ambiguous replies atomically and refuse retracted or stale tokens',()=>{
 const rows=structuredClone(notes),safe=structuredClone(rows);
 const bad=[
  null,[],{},{...reply(),schema:'old'},{...reply(),supplier:3},{...reply(),date:'2027-02-29'},
  {...reply(),contact:' '},{...reply(),contact:'\n假冒'},{...reply(),supplier:'<img onerror=alert(1)>'},
  {...reply(),money:{}},{...reply(),items:[]},{...reply(),items:[one(),one()]},
  {...reply(),items:[one(),one('c')]},{...reply(),items:[one(),one('f')]},
  ...[{token:token('z')},{decision:'确认'},{decision:'无法满足'},{decision:'待核实'},
    {next:'<script>bad</script>'},{impact:'a\u0000b'},{deviation:'\u202E恶意'},
    {evidence:'中'.repeat(1201)},{evidence:null},{next:[]},{__unknown:1}].map(p=>({...reply(),items:[one(),{...one('b'),...p}]}))
 ];
 for(const data of bad)assert.throws(()=>matchFeedback(data,rows));
 assert.deepEqual(rows,safe);
 assert.throws(()=>matchFeedback(reply(),[notes[0],notes[0]]));
 assert.throws(()=>matchFeedback(reply(),[{...notes[0],share:1}]));
 const max={...reply(),supplier:'甲'.repeat(100),contact:'工'.repeat(64),items:[{...one(),
  deviation:'中'.repeat(1500),impact:'中'.repeat(1000),evidence:'中'.repeat(1200),next:'中'.repeat(1000)}]};
 assert.ok(matchFeedback(max,rows)[0].answer.length<=6000);
});
