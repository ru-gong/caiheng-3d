import {$,esc,icon,dialog} from './ui.js';
const H=31;
export const treeMatch=(p,words)=>words.every(w=>/^#\d+$/.test(w)?Number(w.slice(1))===p.id:p.searchText.includes(w));
export class PartTree{
 constructor(actions){
  this.a=actions;this.list=$('treeList');this.rows=[];this.open=new Set();this.mode='hier';
  this.list.addEventListener('scroll',()=>this.paint());
  new ResizeObserver(()=>this.paint(true)).observe(this.list);
  $('search').oninput=()=>this.filter();
  $('clearSearch').onclick=()=>{$('search').value='';this.filter()};
  $('treeModes').onclick=e=>{const b=e.target.closest('[data-tree]');if(b)this.switch(b.dataset.tree)};
  $('collapse').onclick=()=>{this.open=this.open.size?new Set():new Set(this.keys);this.list.scrollTop=0;this.rebuild()};
  $('allMatches').onclick=()=>this.a.choose(this.matches,'add');
  $('hideMatches').onclick=()=>this.a.visibility(this.matches,false);
  this.list.addEventListener('click',e=>this.click(e));
  this.list.addEventListener('dblclick',e=>{if(!e.target.closest('button,input')){const n=this.lookup(e);if(n?.part)this.a.focus(n.items);else if(n?.key?.startsWith('h:')&&!this.query)this.a.enter?.(n)}});
  this.list.addEventListener('keydown',e=>{if(e.target.matches('.node')&&['Enter',' '].includes(e.key)){e.preventDefault();this.click(e)}});
  this.list.addEventListener('contextmenu',e=>{e.preventDefault();const n=this.lookup(e);if(n)this.a.menu(this.scope(n),e)});
  this.list.addEventListener('mouseover',e=>{const p=this.lookup(e)?.part;this.a.hover(p||null)});
  this.list.addEventListener('mouseleave',()=>this.a.hover(null));
 }
 lookup(e){return this.rows[Number(e.target.closest('.node')?.dataset.row)]}
 install(m){
  this.model=m;this.anchor=null;this.lastClick=null;this.over=null;this.active=null;this.keys=[];
  this.positions=new Int32Array(m.parts.length);
  $('search').value='';this.open.clear();this.query='';
  const root={children:[],items:[],key:'root',depth:-1};this.root=root;
  // Use occurrence IDs (including negative IDs for separate surface groups).
  // Older models without node identity keep their path-name grouping.
  const branches=new Map();
  let folders=0;
  const leaf=(p,parent)=>({name:p.name,items:[p],part:p,depth:parent.depth+1,parent,key:'p'+p.id});
  for(const p of m.parts){
    let parent=root;
    const ids=Array.isArray(p.occurrencePath)&&p.occurrencePath.length===p.path.length&&
      p.occurrencePath.every(Number.isSafeInteger)?p.occurrencePath:null;
    for(let i=0;i<p.path.length;i++){
      const name=p.path[i],token=ids?.[i]??name;
      let children=branches.get(parent);
      if(!children){children=new Map();branches.set(parent,children)}
      let g=children.get(token);
      if(!g){
        const key='h:'+(++folders);
        g={name,items:[],children:[],parent,depth:parent.depth+1,key};
        this.keys.push(key);parent.children.push(g);children.set(token,g);
        if(g.depth<1&&(m.parts.length<130||folders===1))this.open.add(key);
      }
      parent=g;parent.items.push(p);
    }
    p.node=leaf(p,parent);parent.children.push(p.node);
  }
  // Disambiguate siblings in the tree only. Source names, saved IDs and
  // searchable text retain the design's original values.
  for(const children of branches.values()){
    if(children.size<2)continue;
    const names=new Map();
    for(const g of children.values()){
      const first=names.get(g.name);
      if(!first){names.set(g.name,{group:g,count:1});continue}
      first.group.ordinal=1;g.ordinal=++first.count;
    }
  }
  const byType=[];
  for(const [name,items] of m.types){
   if(items.length===1){const n=leaf(items[0],root);items[0].typeNode=n;byType.push(n);continue}
   const g={name,items,children:[],key:'g:'+name,depth:0,parent:root};
   g.children=items.map(p=>p.typeNode=leaf(p,g));byType.push(g);this.keys.push(g.key);
  }
  this.groupTree();
  this.byType=byType.sort((a,b)=>b.items.length-a.items.length);
  $('treeTotal').textContent=m.parts.length.toLocaleString()+' 件';
  this.switch(!folders&&m.parts.length>100?'type':'hier');
 }
 groupTree(){
  this.keys=this.keys.filter(k=>!k.startsWith('buy:'));
  const groups=new Map();
  for(const p of this.model.parts){
    const name=p.buy||'',key='buy:'+name;
    if(!groups.has(name)){
     const g={name:name||'待归组',key,depth:0,parent:this.root,children:[],items:[]};
     this.keys.push(key);groups.set(name,g);
     if(name||this.model.parts.length<80)this.open.add(key);
    }
    const g=groups.get(name);g.items.push(p);
    p.buyNode={name:p.name,part:p,items:[p],parent:g,depth:1,key:'b'+p.id};
    p.searchText=[p.name,p.raw,p.alias||'',name,...p.path,p.original?.source,...(p.sourcePath||[])].join(' ').toLowerCase();
    g.children.push(p.buyNode);
  }
  this.byGroup=[...groups.values()].sort((a,b)=>(a.key==='buy:')-(b.key==='buy:')||a.name.localeCompare(b.name,'zh-CN'));
 }
 assign(items,changed){
  if(!items?.length)return;
  const first=items[0],multi=items.length>1,same=items.every(p=>p.buy===first.buy);
  const suggestions=this.byGroup.filter(g=>g.key!=='buy:').map(g=>'<option value="'+esc(g.name)+'"></option>').join('');
  dialog('采购分组 · '+items.length+' 件','<p><b>'+esc(first.name)+'</b>'+(multi?' 等 '+items.length+' 件':'')+'</p><div class="rvConfig">'+
    '<label>分组名称<input maxlength="48" id="groupName" list="groupNames" placeholder="'+(same?'如 外观件、执行器、结构件':'多组混选，输入新组名')+'"><datalist id="groupNames">'+suggestions+'</datalist></label>'+
    (multi?'':'<label>内部别名<input maxlength="64" id="aliasName" placeholder="保留图纸原名，也能用别名搜索"></label>')+
    '<p class="muted">归组只在当前底稿中保存，不改变源文件。原始件名会保留，内部别名和采购分组不写入对外文件。</p>'+
    '<div class="row"><button id="acceptGroup" class="primary">应用分组</button><button id="clearGroup" class="outlined">移回待归组</button></div></div>');
  if(same)$('groupName').value=first.buy||'';
  if(!multi)$('aliasName').value=first.alias||'';
  function clean(s){return s.trim().replace(/[\u0000-\u001f]/g,' ')}
  const apply=clear=>{
    const name=clear?'':clean($('groupName').value);
    if(!clear&&multi&&!name){$('groupName').focus();return}
    if(!multi)first.alias=clean($('aliasName').value);
    for(const p of items)p.buy=name;
    $('dialog').close();$('search').value='';this.groupTree();this.switch('buy');this.reveal(first);changed();
  };
  $('acceptGroup').onclick=()=>apply(false);$('clearGroup').onclick=()=>apply(true);
 }
 saveState(){return this.model.parts.filter(p=>p.alias||p.buy).map(p=>[p.id,p.buy||'',p.alias||''])}
 restoreState(state=[]){
  if(!Array.isArray(state)||state.length>this.model.parts.length)throw Error('分组数无效');
  const seen=new Set();
  for(const row of state){
   if(!Array.isArray(row)||row.length!==3||!Number.isInteger(row[0])||!this.model.parts[row[0]]||seen.has(row[0])||
   !row.slice(1).every(x=>typeof x==='string'&&x.length<=64&&!/[\u0000-\u001f]/.test(x)))throw Error('分组记录无效');
   seen.add(row[0]);
  }
  for(const p of this.model.parts)p.buy=p.alias='';
  for(const [i,group,alias] of state)Object.assign(this.model.parts[i],{buy:group,alias});
  this.groupTree();this.filter();
 }
 setMode(mode){
   this.mode=mode;
   for(const b of $('treeModes').children)b.classList.toggle('on',mode===b.dataset.tree);
 }
 switch(mode){this.setMode(mode);this.filter()}
 filter(){
  this.query=$('search').value.trim().toLowerCase();
  $('clearSearch').hidden=!this.query;this.list.scrollTop=0;this.rebuild();
 }
 // Filtering, checkboxes, right-click, visibility and zoom share exactly
 // the same scope. Materialise matched descendants only on demand.
 scope(n){
  if(!this.query||n.part)return n.items;
  if(!this.scopes.has(n))this.scopes.set(n,n.items.filter(p=>this.matched.has(p)));
  return this.scopes.get(n);
 }
 rowAt(p){
   const i=this.positions?.[p?.id];
   return i>=0&&this.rows[i]?.part===p?i:-1;
 }
 rebuild(paint=true){
  if(!this.model)return;
  const all=this.model.parts,words=this.query.split(/\s+/),selected=this.mode==='selected';
  this.matches=selected||this.query?all.filter(p=>(!selected||p.selected)&&(!this.query||treeMatch(p,words))):all;
  this.matched=this.query?new Set(this.matches):null;this.scopes=new Map();
  this.rows=[];this.positions.fill(-1);
  const visit=n=>{
    if(this.query&&!n.items.some(p=>this.matched.has(p)))return;
    if(n.part)this.positions[n.part.id]=this.rows.length;
    this.rows.push(n);if(n.children&&(this.open.has(n.key)||this.query))n.children.forEach(visit);
  };
  if(selected)for(const p of this.matches){this.positions[p.id]=this.rows.length;this.rows.push(p.node)}
  else (this.mode==='type'?this.byType:this.mode==='buy'?this.byGroup:this.root.children).forEach(visit);
  if($('locateMatches'))$('locateMatches').disabled=!this.matches.length;
  $('filterBar').hidden=!this.query;$('filterCount').textContent=this.matches.length+' 件';
  $('treeRows').style.height=this.rows.length*H+'px';
  if(paint)this.paint(true);
 }
 sync(active,options={}){
   this.active=active;
   if(active&&options?.reveal){this.reveal(active);return}
   if(this.mode==='selected')this.rebuild();else this.paint(true);
 }
 reveal(p){
  if(!p||this.model?.parts[p.id]!==p)return;
  let rebuild=this.mode==='selected'||this.rowAt(p)<0;
  if(this.mode==='selected'&&!p.selected)this.setMode('hier');
  if(this.query&&!treeMatch(p,this.query.split(/\s+/))){
    this.query='';$('search').value='';$('clearSearch').hidden=true;rebuild=true;
  }
  if(this.mode!=='selected'){
    const n=this.mode==='type'?p.typeNode:this.mode==='buy'?p.buyNode:p.node;
    for(let g=n.parent;g&&g!==this.root;g=g.parent)this.open.add(g.key);
  }
  if(rebuild)this.rebuild(false);
  const i=this.rowAt(p);
  if(i>=0)this.list.scrollTop=Math.max(0,i*H-(this.list.clientHeight-H)/2);
  this.paint(true);
 }
 mark(p){
  if(this.over===p)return;
  this.rendered?.get(this.rowAt(this.over))?.row.classList.remove('over');
  this.over=p;
  this.rendered?.get(this.rowAt(p))?.row.classList.add('over');
 }
 click(e){
  const n=this.lookup(e);if(!n)return;
  const action=e.target.closest('[data-act]')?.dataset.act;
  const items=this.scope(n);
  if(action==='toggle'||(!action&&!n.part)){
   if(this.query){this.a.choose(items,'toggle');return}
   if(this.open.has(n.key))this.open.delete(n.key);else this.open.add(n.key);
   this.rebuild();return;
  }
  if(action==='eye'){this.a.visibility(items,!items.every(p=>p.mesh.visible));return}
  if(action==='zoom'){if(n.key?.startsWith('h:')&&!this.query&&this.a.enter)this.a.enter(n);else this.a.focus(items,true);return}
  if(e.shiftKey&&this.anchor&&n.part){
    const a=this.rowAt(this.anchor),b=this.rowAt(n.part);
    if(a>=0&&b>=0){
      const range=[];
      for(let i=Math.min(a,b);i<=Math.max(a,b);i++)if(this.rows[i].part)range.push(this.rows[i].part);
      this.a.choose(range,'add');return
    }
  }
  this.anchor=n.part;
  if(!action&&n.part){
    const now=performance.now();
    if(this.lastClick?.part===n.part&&now-this.lastClick.time<325){this.lastClick=null;this.a.focus(items);return}
    this.lastClick={part:n.part,time:now};
  }
  this.a.choose(items,e.altKey||e.ctrlKey||e.metaKey?'only':'toggle');
 }
 makeRow(i){
   const n=this.rows[i],p=n.part,items=this.scope(n),row=document.createElement('div');
   row.dataset.row=i;
   if(p)row.dataset.pid=p.id;
   const count=items.length+(items.length===n.items.length?'':' / '+n.items.length);
   const caption=n.ordinal?n.name+' · #'+n.ordinal:n.name;
   row.title=p?['#'+p.id,...p.path,p.name,p.alias,p.buy,p.cad?.scopeProblem].filter(Boolean).join(' / '):caption+(this.query?' · 匹配 '+count:'');
   const depth=this.mode==='selected'?0:Math.min(n.depth,4);
   row.style.cssText='top:'+i*H+'px;padding-left:'+(6+depth*12)+'px';
   row.setAttribute('role','treeitem');row.tabIndex=0;
   const opened=this.open.has(n.key)||!!this.query;
   if(!p)row.setAttribute('aria-expanded',String(opened));
   const text=p?.alias?p.alias+' · '+n.name:caption,label=esc(text);
   const groupAction=this.query?'切换本组匹配项的选择':opened?'折叠':'展开';
   row.innerHTML=(p?'':'<button class="disclosure" data-act="toggle" aria-label="'+groupAction+' '+label+'" title="'+groupAction+'">'+icon(opened?'down':'right')+'</button>')+
    '<input type="checkbox" aria-label="选择 '+label+'" data-act="check">'+
    (p?'<span class="swatch"></span>':icon('folder'))+
    '<span class="nt">'+label+'</span>'+(p?.cad?.scopeProblem?'<span class="as-dot" title="'+esc(p.cad.scopeProblem)+'">'+(p.original?.quality==='placeholder'?'占位':p.cad?.origin==='display'?'展示':'待核')+'</span>':'')+(p?'':'<span class="tag">'+count+'</span>')+
    '<button class="zoom" data-act="zoom" title="'+(n.key?.startsWith('h:')&&!this.query?'进入子装配':'加入选择并放大')+'" aria-label="放大 '+label+'">'+icon('focus')+'</button>'+
    '<button class="view" data-act="eye"></button>';
   return {p,row,items,text,box:row.querySelector('input'),eye:row.querySelector('.view'),swatch:row.querySelector('.swatch')};
 }
 updateRow(entry){
   const {p,row,items,text,box,eye,swatch}=entry;
   let chosen=0,shown=0;
   for(const x of items){if(x.selected)chosen++;if(x.mesh.visible)shown++}
   const yes=chosen===items.length;
   const style='node'+(p?'':' group')+(yes?' selected':'')+(p&&this.active===p?' current':'')+(shown?'':' off')+(p&&this.over===p?' over':'');
   if(row.className!==style)row.className=style;
   if(entry.selected!==yes){row.setAttribute('aria-selected',String(yes));entry.selected=yes}
   box.checked=yes;box.indeterminate=chosen>0&&!yes;
   const action=shown===items.length?'隐藏':shown?'显示全部':'显示';
   if(entry.action!==action){
     eye.title=action;eye.setAttribute('aria-label',action+' '+text);
     eye.innerHTML=icon(shown?'eye':'hide');entry.action=action;
   }
   if(p){
     const color=p.displayColor.getHexString();
     if(entry.color!==color){swatch.style.background='#'+color;entry.color=color}
   }
 }
 paint(force=false){
  if(!this.model)return;
  const first=Math.max(0,Math.floor(this.list.scrollTop/H)-4),last=Math.min(this.rows.length,first+Math.ceil(this.list.clientHeight/H)+10);
  const changed=this.paintedRows!==this.rows;
  if(!force&&!changed&&this.first===first&&this.last===last)return;
  this.first=first;this.last=last;const host=$('treeRows');
  if(changed){
    host.replaceChildren();this.rendered=new Map();this.paintedRows=this.rows;
    if(!this.rows.length)host.innerHTML='<p class="muted" style="padding:20px 14px">'+(this.query?'没有匹配的零件':'尚未选择零件')+'</p>';
  }
  if(!this.rows.length)return;
  // Keep the visible overlap and its keyboard focus. Insert only newly
  // exposed rows, in tab order, when scrolling in either direction.
  for(const [i,entry] of this.rendered){
    if(i<first||i>=last){entry.row.remove();this.rendered.delete(i)}
  }
  let next=host.firstChild;
  for(let i=first;i<last;i++){
    let entry=this.rendered.get(i);
    if(!entry){
      entry=this.makeRow(i);this.updateRow(entry);this.rendered.set(i,entry);
      host.insertBefore(entry.row,next);
    }else{
      if(force)this.updateRow(entry);
      next=entry.row.nextSibling;
    }
  }
 }
}
