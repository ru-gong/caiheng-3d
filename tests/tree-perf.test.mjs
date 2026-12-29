import test from 'node:test';
import assert from 'node:assert/strict';
import {PartTree} from '../tree.js';

// Count operations and retained rows instead of using CPU-dependent timings.
// All assemblies are synthetic. No external DOM or network is required.
function harness(t,n=200,path=i=>['总成',i%2?'右侧':'左侧','同名支架']){
  const previous=Object.getOwnPropertyDescriptor(globalThis,'document'),dom=new Map();
  const get=id=>{
    if(!dom.has(id))dom.set(id,{children:[],style:{},value:''});
    return dom.get(id);
  };
  Object.defineProperty(globalThis,'document',{value:{getElementById:get},configurable:true});
  t.after(()=>{if(previous)Object.defineProperty(globalThis,'document',previous);else delete globalThis.document;});
  const host=get('treeRows'),rendered=host.children;
  host.replaceChildren=()=>{rendered.length=0;};
  Object.defineProperty(host,'firstChild',{get:()=>rendered[0]||null});
  host.insertBefore=(row,next)=>{
    const index=next===null?rendered.length:rendered.indexOf(next);
    assert.ok(index>=0);rendered.splice(index,0,row);
  };
  const parts=Array.from({length:n},(_,id)=>({
    id,name:'销钉 #'+(id+1),raw:'PIN',path:path(id),mesh:{visible:true},selected:false,
    displayColor:{getHexString:()=>id%2?'ff0000':'00ff00'}
  }));
  const events=[],record=action=>(...args)=>events.push([action,...args]);
  const tree=Object.assign(Object.create(PartTree.prototype),{
    open:new Set(),mode:'hier',rows:[],list:{clientHeight:310,scrollTop:0},
    a:{choose:record('select'),focus:record('focus'),visibility:record('show')},
    makeRow(i){
      const node=this.rows[i],row={
        i,style:{},setAttribute(){},remove(){rendered.splice(rendered.indexOf(this),1);},
        get nextSibling(){return rendered[rendered.indexOf(this)+1]||null;},
        classList:{add(){},remove(){}}
      };
      return {p:node.part,items:this.scope(node),row,eye:{setAttribute(){}},text:node.name,box:{},swatch:{style:{}}};
    }
  });
  const click=(i,act='check',props={})=>tree.click({...props,target:{closest:s=>
    s==='[data-act]'?{dataset:{act}}:{dataset:{row:i}}}});
  tree.install({parts,types:new Map([['销钉',parts]])});
  return {tree,parts,events,get,click,rendered};
}

test('Nested folders remain distinct and reveal opens only the requested path in one paint',t=>{
  const {tree,parts,rendered}=harness(t);
  const first=parts[0],second=parts[1];
  assert.equal(first.node.parent.name,second.node.parent.name);
  assert.notEqual(first.node.parent,second.node.parent);
  assert.notEqual(first.node.parent.key,second.node.parent.key);
  const paint=tree.paint.bind(tree);
  let draws=0;
  tree.paint=force=>{draws++;paint(force);};
  second.selected=true;
  tree.sync(second,{reveal:true});
  assert.equal(draws,1);
  assert.equal(tree.rowAt(first),-1);
  assert.ok(tree.rowAt(second)>=0);
  assert.ok(tree.open.has(second.node.parent.key));
  assert.ok(!tree.open.has(first.node.parent.key));
  const row=rendered.find(r=>r.i===tree.rowAt(second));
  assert.match(row.className,/current/);
  tree.rebuild=()=>assert.fail('already visible path must not reflatten the tree');
  tree.rows.findIndex=()=>assert.fail('reveal must use the row index');
  tree.sync(second,{reveal:true});
  assert.equal(draws,2);
  assert.ok(rendered.includes(row));
  tree.reveal({...second});
  assert.equal(draws,2);
});

test('Search, group state and actions all share one cached filtered subset',t=>{
  const {tree,parts,events,get,click}=harness(t,20000);
  get('search').value='左侧 PIN';tree.filter();
  const group=tree.rows[0],scope=tree.scope(group);
  assert.equal(scope.length,10000);
  assert.ok(scope.every(p=>!(p.id%2)));
  tree.matches.includes=()=>assert.fail('linear membership test per descendant');
  group.items.filter=()=>assert.fail('repeated group filtering');
  click(0);click(0,'eye');click(0,'zoom');
  assert.equal(events[0][1],scope);assert.equal(events[0][2],'toggle');
  assert.equal(events[1][1],scope);assert.equal(events[1][2],false);
  assert.equal(events[2][1],scope);assert.equal(events[2][2],true);
  for(const p of scope){p.selected=true;p.mesh.visible=false;}
  tree.sync(parts[0]);
  const head=tree.rendered.get(0);
  assert.equal(head.box.checked,true);
  assert.equal(head.box.indeterminate,false);
  assert.match(head.row.className,/off/);
  assert.equal(head.eye.title,'显示');
  tree.sync(parts[1],{reveal:true});
  assert.equal(get('search').value,'');assert.ok(tree.rowAt(parts[1])>=0);
  assert.equal(tree.rendered.get(0).box.indeterminate,true);
});

test('Shift spans follow visible order and skip folder rows',t=>{
  const {tree,parts,click,events}=harness(t,10);
  tree.open=new Set(tree.keys);tree.rebuild();
  const start=tree.rowAt(parts[6]),end=tree.rowAt(parts[3]);
  click(start);click(end,'check',{shiftKey:true});
  assert.equal(events.at(-1)[2],'add');
  assert.deepEqual(events.at(-1)[1].map(p=>p.id),[6,8,1,3]);
  click(end,'check',{ctrlKey:true});
  assert.equal(events.at(-1)[2],'only');
  tree.switch('type');tree.reveal(parts[8]);assert.ok(tree.rowAt(parts[8])>=0);
});

test('Selection-only and procurement trees respect aliases and switching on a new active part',t=>{
  const {tree,parts,get}=harness(t);
  const p=parts[151];
  tree.restoreState([[151,'连接件','定位销']]);
  tree.switch('buy');get('search').value='连接件 定位销';tree.filter();
  assert.deepEqual(tree.matches,[p]);
  assert.equal(tree.rows[0],p.buyNode.parent);
  tree.switch('selected');assert.equal(tree.rows.length,0);
  p.selected=true;tree.sync(p,{reveal:true});
  assert.equal(tree.rowAt(p),0);assert.equal(tree.mode,'selected');
  assert.equal(get('search').value,'连接件 定位销');
  p.selected=false;tree.sync(p,{reveal:true});
  assert.equal(tree.mode,'hier');assert.ok(tree.rowAt(p)>=0);
  assert.deepEqual(tree.saveState(),[[151,'连接件','定位销']]);
  assert.throws(()=>tree.restoreState([[151,'a',''],[151,'b','']]));
});

test('Virtual scroll recycles overlapping rows and preserves tab order',t=>{
  const {tree,parts,rendered}=harness(t,2000,()=>[]);
  tree.switch('hier');
  assert.equal(tree.rows.length,2000);assert.equal(rendered.length,20);
  const row=rendered[10];
  for(const offset of [6,11,5,0,500,510,505,1930,0]){
    tree.list.scrollTop=31*offset;
    tree.paint();
    assert.ok(rendered.length<=20);
    assert.deepEqual(rendered.map(n=>n.i),Array.from({length:tree.last-tree.first},(_,i)=>tree.first+i));
    if(offset<12&&rendered.includes(row))assert.equal(tree.rendered.get(10).row,row);
    if(offset===6)assert.ok(rendered.includes(row));
  }
  tree.sync(parts.at(-1),{reveal:true});
  assert.ok(tree.rendered.get(1999).row.className.includes('current'));
});

test('Equal sibling captions do not merge distinct assembly occurrence IDs',t=>{
  const {tree,parts,events,click}=harness(t,8,()=>['重复总成','支架']);
  for(let i=0;i<parts.length;i++)parts[i].occurrencePath=[i<4?0:1,i%2?-2:2];
  tree.install(tree.model);
  const [a,b]=tree.root.children;
  assert.equal(tree.root.children.length,2);
  assert.equal(a.name,b.name);assert.deepEqual([a.ordinal,b.ordinal],[1,2]);
  assert.deepEqual(a.items.map(p=>p.id),[0,1,2,3]);
  assert.deepEqual(b.items.map(p=>p.id),[4,5,6,7]);
  assert.deepEqual(a.children[1].items.map(p=>p.id),[1,3]);
  tree.sync(parts[7],{reveal:true});
  click(tree.rows.indexOf(b.children[1]));
  assert.deepEqual(events.at(-1)[1].map(p=>p.id),[5,7]);
  assert.deepEqual(parts[7].path,['重复总成','支架']);
  for(const p of parts)p.occurrencePath=[p.id]; // wrong length uses legacy grouping
  tree.install(tree.model);
  assert.equal(tree.root.children.length,1);
});
