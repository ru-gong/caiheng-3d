import {
  bookKey,booksLimit,clean,exampleBook,freshBook,maxLength,options,panelSnapshot,processNames,
  refreshBook,restoreBooks,seedChanged,snapshotBooks
} from './press-data.js';
import {evaluate,rules,ruleText,switchUnit} from './press-engine.js';
import {
  activeField,breakText,describeArea,describeMass,errorList,esc,fieldInfo,fmt,internalCSV,isRough,
  metricGroups,metricText,metricValue,missing,signed,sourceLabel,supplierHTML,supplierQuestions
} from './press-output.js';

const ac=(action,label,cls='',extra='')=>'<button type="button" class="'+cls+'" data-pr-action="'+action+'" '+extra+'>'+esc(label)+'</button>';
const val=(s,u='')=>s!==''?s+u:'未填';
const plans=['A','B'];
const tech=['area','cavities','runner','pressure','safety','clamp','extra','capacity','basis'];
const time=['cavities','cycle','yield','hours','hourly','fee','tool','lot'];
const smallFields={clamp:'forceUnit',capacity:'massUnit'};
const shared=['mass','qty','stress'];
const textOnly={vendor:'可填名称',machine:'型号 / 配置',evidence:'规格书页码、试模批次、待补证据…'};
const ttl={forceUnit:'申报锁模力单位',massUnit:'单次容量单位'};
const gap='—';
const symbol=(i,k)=>i+':'+k;

function input(b,fields,i,k){
  const v=(i===-1?b:b.plans[i])[k];
  const label=(i>=0?plans[i]+' ':'')+(ttl[k]||fields[k][0]);
  const attr=' aria-label="'+esc(label)+'" data-pr-field="'+symbol(i,k)+'"';
  if(Object.hasOwn(options,k))return '<select'+attr+'>'+Object.entries(options[k]).map(([value,text])=>
    '<option value="'+value+'"'+(value===v?' selected':'')+'>'+esc(text)+'</option>').join('')+'</select>';
  const length=' maxlength="'+maxLength(k)+'"';
  if(k==='evidence')return '<textarea'+attr+length+' rows="2" placeholder="'+textOnly[k]+'">'+esc(v)+'</textarea>';
  const type=Object.hasOwn(rules,k)?' inputmode="'+(rules[k][0]?'decimal':'numeric')+'"':'';
  return '<input type="text" autocomplete="off" spellcheck="false"'+attr+length+type+' placeholder="'+(textOnly[k]||'待填')+'" value="'+esc(v)+'">';
}
function matrixRow(b,fields,k){
  const [label,unit]=fields[k],mini=smallFields[k];
  const pair=b.plans.map((_,i)=>'<div class="pr-entry'+(mini?' pr-units':'')+'" data-pr-cell="'+symbol(i,k)+'">'+input(b,fields,i,k)+(mini?input(b,fields,i,mini):'')+'</div>').join('');
  return '<div class="pr-row'+(k==='evidence'?' pr-proof':'')+'" data-pr-row="'+k+'"><div>'+esc(label)+' <small>'+esc(unit)+'</small></div>'+pair+'</div>';
}
function sharedInput(b,fields,k){
  const [title,unit]=fields[k];
  return '<label class="pr-shared" data-pr-cell="'+symbol(-1,k)+'"><span>'+esc(title)+' <small>'+esc(unit)+'</small></span>'+input(b,fields,-1,k)+'</label>';
}
function sourceLine(s){
  return [s.material||'材料待核',s.density?s.density+' g/cm³':'密度待补',s.axis||'开模方向待核',describeArea(s)].join('　');
}
function comparisonFields(b,tab,demo,changed){
  const s=b.seed,die=s.process==='die',fields=fieldInfo(s.process);
  const rev=changed?ac('review','侧栏已变 · 核对','pr-attention'):'';
  const summary=esc(sourceLine(s));
  const info=tab===0?
    (die?'投影含浇道、料饼和溢流。压射液压不能直接用作金属比压。':'按分型面计流道投影。请用等效型腔压力，勿代入机台注射压力。'):
    '按合格件需求整模试算。可用净机时为本批实际获配工时，扣除换模、停机及保养。';
  const tip=tab===0?
    (die?'附加料重按整模填入浇道、料饼、溢流和加工余量。容量须核合金与压室配置。':'附加料重按整模填入水口等实际用量。只比较同树脂、同螺杆的可用量，PS 标称不换算。'):
    '机时费和工装均为未税人民币。按件另付以首批需求计，达到止摊量即停。机时费已含时不再加工装费。';
  const row=k=>matrixRow(b,fields,k);
  return '<div class="pr-source"><div class="pr-part"><b title="'+esc(s.name)+'">'+esc(s.name)+'</b>'+rev+
    '<span title="'+summary+'">'+summary+'</span><small>'+esc(describeMass(s))+(isRough(s)?' · 投影采样差异较大，请复核':'')+'</small></div>'+
    sharedInput(b,fields,'mass')+sharedInput(b,fields,'qty')+'</div>'+
    '<div class="pr-tabs">'+ac('tech','锁模与容量','', 'aria-pressed="'+(tab===0)+'"')+ac('time','产能与费用','','aria-pressed="'+(tab===1)+'"')+
    '<span class="pr-flex"></span><span class="pr-legend"><i></i>'+(demo?'同示例输入':'同侧栏快照')+' · 均待核实</span>'+ac('jump','查看结果 ↓','pr-jump')+'</div>'+
    '<div class="pr-grid"><div class="pr-editor" data-pr-role="editor">'+
    '<div class="pr-row pr-heading"><b>参数</b><b>方案 A</b><b>方案 B</b></div>'+
    row('vendor')+row('machine')+'<div class="pr-note">'+esc(info)+'</div>'+
    (tab===0?tech:time).map(row).join('')+
    (tab===0?'<div class="pr-case">'+sharedInput(b,fields,'stress')+'<small>仅作波动情景，不修改安全系数。</small></div>':'')+
    '<div class="pr-note">'+esc(tip)+'</div><details class="pr-details"><summary>记录依据与偏差 · 内部</summary>'+row('evidence')+'</details></div>'+
    '<div class="pr-results" data-pr-role="results" tabindex="-1"></div></div>';
}
function combine(b,res,tab){
  const notes=new Map();
  for(const [i,p] of res.plans.entries()){
    const todo=missing(b,i,tab);
    const problems=[...(tab===0?p.technicalWarnings:p.commercialWarnings)];
    if(todo.length)problems.push('待补 · '+todo.join('、'));
    for(const text of problems){
      if(!notes.has(text))notes.set(text,[]);
      notes.get(text).push(plans[i]);
    }
  }
  return [...notes.entries()].map(([t,labels])=>'<p class="'+(t.startsWith('待补')?'pr-missing':'pr-warn')+'"><b>'+labels.join('、')+'</b>　'+esc(t)+'</p>').join('');
}
function metricRow(res,row){
  const [key,label,u,,style]=row;
  return '<div class="pr-row pr-metric'+(style?' pr-'+style:'')+'"><span>'+esc(label)+' <small>'+esc(u)+'</small></span>'+
    res.plans.map(p=>{
      const value=metricValue(p,key),cls=value==null?'pr-dash':value<0?'pr-negative':'';
      return '<strong class="'+cls+'">'+esc(metricText(p,row))+'</strong>';
    }).join('')+'</div>';
}
function comparisonResults(b,res,tab){
  const pair=res.plans;
  const vendors=pair.map((p,i)=>{
    const name=clean('vendor',b.plans[i].vendor.trim());
    return '<b title="'+esc(name)+'">'+plans[i]+(name?'　'+esc(name):'')+'</b>';
  }).join('');
  const groups=metricGroups.slice(2*tab,2*tab+2).map((g,i)=>{
    const base=i===0?'<div class="pr-row pr-heading"><b>'+g.title+'</b>'+vendors+'</div>':
      '<div class="pr-subheading">'+esc(g.title)+'</div>';
    const body=g.rows.filter(([k])=>{
      if(['feeUnit','unbilled'].includes(k))return b.plans.some(p=>p.fee==='spread');
      if(['stressTF','stressBalanceTF'].includes(k))return !!b.stress.trim();
      return true;
    }).map(row=>metricRow(res,row)).join('');
    return base+body;
  }).join('');
  const extra=tab===0?
    '<div class="pr-note">tf 为公吨力。差值按申报值减试算值。正差仍需核查模具空间、侧推和试模数据。附加投影比例不用于推算料重。</div>':
    '<div class="pr-insight"><b>首批差额　B − A</b><strong>'+(res.deltaCents==null?gap:esc(signed(res.deltaCents/100,2,true))+' 元')+
    '</strong><span>'+esc(breakText(res.crossings))+'</span><small>交点按连续产量，整模取整会改变实付差额。未计材料、税、后加工及物流。</small></div>';
  const caution=tab===1&&pair.some(p=>p.technicalWarnings.length)
    ?'<p class="pr-warn">锁模与容量页仍有差异待查，金额试算不代表可生产。</p>':'';
  return groups+extra+caution+combine(b,res,tab);
}
function questionsPreview(process){
  return '<div class="pr-public"><div><h3>'+processNames[process]+'机台与模穴 · 技术核对单</h3>'+
    '<p>只生成下列通用问题和手填空白。不含图名、方案参数、价格、批量、供应商信息或备注。下载后可离线打印，不会自动发出。</p>'+
    '<div class="pr-actions">'+ac('download','下载无价 HTML','pr-primary')+ac('back','返回试算','pr-line')+'</div></div>'+
    supplierQuestions(process).map(([title,q],i)=>'<div><b>'+(i+1)+'　'+esc(title)+'</b><p>'+esc(q)+'</p></div>').join('')+'</div>';
}
function saveFile(content,mime,name){
  const blob=new Blob([content],{type:mime+';charset=utf-8'}),url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url;a.download=name;document.body.appendChild(a);
  try{a.click()}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500)}
}
function sourceChanges(old,now){
  const labels={name:'零件名',material:'材料',density:'密度',axis:'方向',manualMass:'手填体积',
    manualProjected:'手填投影',spread:'采样差异'};
  const fields=fieldInfo(now.process);
  const show=v=>typeof v==='boolean'?(v?'是':'否'):val(v);
  return Object.keys(old).filter(k=>old[k]!==now[k]).map(k=>{
    const label=labels[k]||fields[k].join(' ');
    return '<span>'+esc(label)+'　'+esc(show(old[k]))+' → '+esc(show(now[k]))+'</span>';
  }).join('');
}


export function createPress({notify=()=>{},mark=()=>{}}={}){
  let books=new Map(),dispose=null;
  function close(){dispose?.()}
  function reset(){close();books=new Map()}
  function saveState(){return snapshotBooks(books)}
  function restoreState(data,parts){
    const next=restoreBooks(data,parts);
    close();books=next;return true;
  }
  function open(args={}){
    let seed;
    try{seed=panelSnapshot(args)}catch(e){notify(e.message);return}
    close();
    const key=bookKey(seed);
    if(!books.has(key)&&books.size>=booksLimit){
      notify('已存 '+booksLimit+' 组机台试算。请先清除不再使用的试算，原数据已保留。');
      return;
    }
    const process=seed.process;
    let real=books.get(key)||freshBook(seed),b=real,demo=false,tab=0,preview=false,prompt='',errors=[];
    const dialog=document.createElement('dialog');
    dialog.className='pr-dialog';
    dialog.setAttribute('aria-label',processNames[process]+'机台与穴数核对');
    dialog.innerHTML='<div class="pr-layout"><div class="pr-head"><h2>机台与穴数</h2><span class="pr-badge">'+processNames[process]+'</span>'+
      '<span class="pr-flex"></span>'+ac('demo','虚构示例')+
      '<a href="./press-guide.html" target="_blank" rel="noreferrer noopener">口径说明</a>'+
      ac('csv','内部 CSV','pr-line')+ac('questions','无价问题单','pr-primary')+ac('close','×','pr-close','aria-label="关闭"')+'</div>'+
      '<div class="pr-dialog-note" data-pr-role="demo" hidden>虚构数据演练 · 与本件隔离，修改不保存</div>'+
      '<div class="pr-confirm" data-pr-role="confirm" hidden></div>'+
      '<div class="pr-body" data-pr-role="body"></div>'+
      '<div class="pr-foot"><span data-pr-role="tip" role="status"></span><span class="pr-flex"></span>'+ac('fix','定位修正','pr-attention')+
      ac('clear','清除此件试算')+'</div></div>';
    const role=k=>dialog.querySelector('[data-pr-role="'+k+'"]');
    const action=k=>dialog.querySelector('[data-pr-action="'+k+'"]');
    const field=(i,k)=>dialog.querySelector('[data-pr-field="'+symbol(i,k)+'"]');
    const changed=()=>!demo&&seedChanged(b.seed,seed);
    const cancel=()=>{
      prompt='';role('confirm').hidden=true;role('confirm').replaceChildren();
    };
    function ask(kind){
      const box=role('confirm');
      const review=kind==='review';
      prompt=kind;
      box.innerHTML=(review?'<b>侧栏值有变化。原快照 → 当前侧栏</b><div class="pr-changes">'+sourceChanges(b.seed,seed)+'</div>'+
        '<span>只替换与原快照相同的字段，已改值保留。B 不带入 A 的费率及工装。材料或净重改变后需重核容量。费用改变后需重新确认收费方式。</span>':
        '<b>清除此实例的'+processNames[process]+'试算并重载侧栏值？</b><span>将移除本页已填的两家数据。其他零件和工艺不受影响。</span>')+
        '<div class="pr-actions">'+ac('ok',review?'更新侧栏值':'清除此件','pr-line')+ac('cancel',review?'沿用底稿':'取消')+'</div>';
      box.hidden=false;
    }
    function commit(){
      if(!demo){real=b;books.set(key,b);mark()}
    }
    function update(message=''){
      const res=evaluate(b);
      errors=errorList(b,res);
      action('clear').hidden=demo||preview||!books.has(key);
      action('fix').hidden=preview||!errors.length;
      action('csv').disabled=!!errors.length;
      const problem=errors[0],status=role('tip');
      status.classList.toggle('pr-negative',!preview&&!!problem);
      status.textContent=preview?'仅本地生成通用问题。请勿外发内部 CSV 或底稿。':problem?
        (errors.length>1?errors.length+' 项需修正 · ':'')+problem.text:message||
        (changed()?'侧栏已变化，当前沿用底稿快照。':'仅供采购核问 · 不构成机台选型、安全或量产结论。破折号表示未算或不适用。');
      if(preview)return;
      for(const el of dialog.querySelectorAll('[data-pr-field]')){
        const [index,k]=el.dataset.prField.split(':'),i=Number(index);
        const p=i===-1?b:b.plans[i];
        const issue=(i===-1?res:res.plans[i]).errors[k];
        const cell=el.closest('[data-pr-cell]');
        if(!cell)continue;
        const enabled=i===-1||activeField(p,k);
        const matched=i===-1?k==='mass'&&b.mass!==''&&b.mass===b.seed.mass:sourceLabel(b,i,k);
        el.setAttribute('aria-invalid',issue?'true':'false');
        el.disabled=!enabled;
        if(!Object.hasOwn(ttl,k)){
          cell.classList.toggle('pr-matched',!!matched&&enabled&&!issue);
          cell.classList.toggle('pr-invalid',!!issue);
          cell.classList.toggle('pr-off',!enabled);
        }
        const unit=smallFields[k];
        const converted=unit&&field(i,unit).value!==p[unit];
        if(unit)el.classList.toggle('pr-unit-preview',!!converted);
        el.title=issue||(converted?'仅换算显示，按原填 '+p[k]+' '+p[unit]+' 核算。修改数字后按新单位保存。':'')+(enabled?(matched?(demo?'同示例 · ':'同侧栏快照 · '):'')+
          (Object.hasOwn(rules,k)?ruleText(k):el.getAttribute('aria-label')):'本收费方式无需填写，原值保留但不计入');
      }
      for(const k of ['tool','lot']){
        const row=dialog.querySelector('[data-pr-row="'+k+'"]');
        if(row)row.hidden=!b.plans.some(p=>activeField(p,k));
      }
      const result=role('results');
      result.innerHTML=comparisonResults(b,res,tab);
    }
    function render(){
      cancel();
      role('body').innerHTML=preview?questionsPreview(process):comparisonFields(b,tab,demo,changed());
      role('body').classList.toggle('pr-is-preview',preview);
      role('body').scrollTop=0;
      role('demo').hidden=!demo;
      action('demo').textContent=demo?'返回本件':'虚构示例';
      action('demo').hidden=preview;
      action('csv').hidden=preview;
      action('questions').textContent=preview?'返回试算':'无价问题单';
      update();
    }
    function edit(e){
      const el=e.target;
      if(!el.hasAttribute('data-pr-field')||el.disabled||preview)return;
      const select=el.tagName==='SELECT';
      if((select&&e.type!=='change')||(!select&&e.type!=='input'))return;
      const [index,k]=el.dataset.prField.split(':'),i=Number(index);
      if((i===-1&&!shared.includes(k))||(![0,1,-1].includes(i)))return;
      const p=i===-1?b:b.plans[i];
      if(!Object.hasOwn(p,k))return;
      const value=clean(k,el.value);
      if(value!==el.value)el.value=value;
      if(select&&(!Object.hasOwn(options,k)||!Object.hasOwn(options[k],value)))return;
      const unit=smallFields[k];
      const unitEdit=unit&&field(i,unit).value!==p[unit];
      if(p[k]===value&&!unitEdit&&!Object.hasOwn(ttl,k))return;
      cancel();
      let message='';
      if(k==='massUnit'||k==='forceUnit'){
        const target=k==='massUnit'?'capacity':'clamp';
        const out=p[k]===value?p[target]:switchUnit(p[target],target,p[k],value);
        if(out==null){
          el.value=p[k];field(i,target)?.focus();
          update('换算超限或原值有误。请先核对原值，或清空后换单位重填。');return;
        }
        if(out!==''){
          // Keep the supplier's original value authoritative. Repeated changes
          // between kN and tf must not invent a deficit at an exact boundary.
          field(i,target).value=out;
          update(p[k]===value?'已恢复原填单位。':plans[i]+' 仅换算显示，按原填 '+p[target]+' '+p[k]+' 核算。改填后按 '+value+' 保存。');
          return;
        }
      }
      if(unitEdit)p[unit]=field(i,unit).value;
      if(k==='mass'||k==='capacity'||((k==='machine'||k==='vendor')&&p[k].trim())){
        const affected=k==='mass'?[0,1]:[i];
        for(const j of affected){
          if(b.plans[j].basis==='actual'){
            b.plans[j].basis='';
            if(field(j,'basis'))field(j,'basis').value='';
            message='机台、净重或容量已修改，请重新确认同料可用量。';
          }
        }
      }
      p[k]=value;
      commit();update(message);
    }
    function onClick(e){
      const button=e.target.closest('[data-pr-action]');
      if(!button||button.disabled)return;
      const keyName=button.dataset.prAction;
      switch(keyName){
        case 'close':close();break;
        case 'demo':
          demo=!demo;preview=false;b=demo?exampleBook(process):real;render();break;
        case 'review':if(changed())ask('review');break;
        case 'clear':if(!demo)ask('clear');break;
        case 'cancel':cancel();break;
        case 'ok':
          if(!demo&&prompt==='review'){b=refreshBook(b,seed);commit();render()}
          else if(!demo&&prompt==='clear'){books.delete(key);b=real=freshBook(seed);mark();render()}
          break;
        case 'tech':case 'time':tab=Number(keyName==='time');render();break;
        case 'jump':
          role('results')?.focus();role('results')?.scrollIntoView?.({block:'start'});break;
        case 'questions':case 'back':preview=!preview;render();break;
        case 'fix':{
          const issue=errors[0];if(!issue)break;
          if(!field(issue.i,issue.k)){tab=time.includes(issue.k)?1:0;render()}
          field(issue.i,issue.k)?.focus();break;
        }
        case 'csv':
          if(preview)break;
          try{
            const text=internalCSV(b,{demo,current:seed});
            saveFile(text,'text/csv',(demo?'虚构演练-':'')+'内部机台与穴数试算.csv');
            notify('已生成内部 CSV，含机时与工装数据，请勿外发。');
          }catch(error){notify(error.message)}
          break;
        case 'download':
          if(!preview)break;
          try{
            saveFile(supplierHTML(process),'text/html',processNames[process]+'机台与模穴-技术核对单.html');
            notify('已生成无价技术核对单，未发送。');
          }catch(error){notify(error.message)}
          break;
      }
    }
    function cleanup(){
      if(dispose!==cleanup)return;
      dispose=null;
      if(dialog.open)dialog.close();
      dialog.remove();
    }
    dispose=cleanup;
    dialog.addEventListener('close',cleanup,{once:true});
    dialog.addEventListener('cancel',e=>{e.preventDefault();if(prompt)cancel();else if(preview){preview=false;render()}else cleanup()});
    dialog.addEventListener('keydown',e=>e.stopPropagation());
    dialog.addEventListener('input',edit);
    dialog.addEventListener('change',edit);
    dialog.addEventListener('click',onClick);
    document.body.appendChild(dialog);
    render();dialog.showModal();
  }
  return {open,reset,saveState,restoreState};
}

