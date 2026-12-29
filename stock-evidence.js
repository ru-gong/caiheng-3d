// The on-screen summaries and copied record use the same measurements.
import {n} from './stock-sheet.js';
import {axialExtent,directions,toWorld,totalSpan} from './stock-probe.js';
import {endChanges,areaFloor,distFloor,riskInputs,locationStory,smallAreaUncertainty} from './stock-proof.js';

export const dim=(x,d=3)=>x!==0&&Math.abs(x)<.5*10**-d?(x<0?String(+x.toPrecision(2)):'＜'+10**-d):n(x,d);
export const vec=p=>p.map(x=>n(x)).join('，');
export const axisName=a=>['X','Y','Z'].map((x,j)=>a[j]?(a[j]<0?'−':'+')+x:'').join('');
export const partName=s=>s==='old'?'旧版':'新版';
export const text={good:'余量达到设定值',bad:'成品有缺料',warn:'成品能覆盖，余量不足',neutral:'局部临界，需复核'};
export const markLabel=m=>m.filled?'内腔 · 毛坯为实料':m.name+' · '+(m.tone==='bad'?'缺料 '+dim(-m.d):m.tone==='warn'?'余量差 '+dim(m.req-m.d):'余 '+n(m.d))+' mm';
export const areaText=x=>dim(x,4);
const types={missing:'成品缺料',unmet:'余量不足'};
const periods={held:'两版同处',added:'新增',gone:'旧版独有'};
const signed=(x,d=3)=>x&&+n(x,d)===0?'≈0':(x>0?'+':'')+n(x,d);
export const deltaName=(kind,period)=>periods[period]+(kind==='missing'?'缺料':'余量不足')+'区';
export function changeSummary(data){
 const {missing,unmet,sample}=data.delta;
 const ends=endChanges(data);
 if(missing.added.size>=areaFloor||ends.some(e=>e.missing>distFloor))return '有新增缺料';
 if(sample&&!sample.uncertain&&totalSpan(sample.added)>distFloor)return '样点新增缺料';
 if(unmet.added.size>=areaFloor||ends.some(e=>e.unmet>distFloor))return '有新增余量不足';
 if(data.now.status==='neutral'||data.old.status==='neutral'||smallAreaUncertainty(data))return '局部待核';
 return missing.held.size>=areaFloor?'投影与两端未见新增':'未见新增不足';
}
function sampleText(data){
 const {sample}=data.delta;
 if(!sample)return '';
 const a=directions(data),p=toWorld(data,[...sample.uv,0]);
 const at=a.slice(0,2).map(k=>k.name+'='+n(p[k.index],5)).join('，');
 return '重合区样点 '+at+'。'+(sample.uncertain?'轴向区间待核。':
  a[2].name+' 向未覆盖区间 '+spansText(data,sample.before)+' → '+spansText(data,sample.after)+' mm。此样点只代表一条轴线。');
}
export function changeTable(data){
 const {delta}=data;
 const head='<tr><th>投影 mm²</th><th>两版同处</th><th>新增</th><th>旧版独有</th></tr>';
 const zones=Object.entries(types).map(([type,title])=>{
  const cell=key=>{
   const {size,loops}=delta[type][key],x=areaText(size);
   return '<td>'+(loops?'<button data-zone="'+type+'" data-period="'+key+'" title="定位'+deltaName(type,key)+'">'+x+' ›</button>':x)+'</td>';
  };
  return '<tr><td>'+title+'</td>'+Object.keys(periods).map(cell).join('')+'</tr>';
 }).join('');
 const ends=endChanges(data).map(e=>'<tr><td><button data-end="'+e.id+'">'+e.name+' ›</button></td><td>'+n(e.old)+'</td><td>'+n(e.now)+'</td><td>'+signed(e.now-e.old)+'</td></tr>').join('');
 return '<table>'+head+zones+'</table>'+
  (delta.toMissing>=areaFloor?'<p>其中 '+areaText(delta.toMissing)+' mm² 从余量不足转为成品缺料。</p>':'')+
  (delta.toUnmet>=areaFloor?'<p>其中 '+areaText(delta.toUnmet)+' mm² 从成品缺料转为余量不足。</p>':'')+
  '<p>按同一平面位置分区，点数值定位。面积小于 0.0001 mm² 不作归因。</p>'+
  (delta.sample?'<p>'+sampleText(data)+'</p>':'')+
  '<table><tr><th>端面 mm</th><th>旧版</th><th>新版</th><th>变化</th></tr>'+ends+'</table>'+
  '<p>两端另核，负值表示成品超出料长。同处投影不能说明沿轴材料相同。</p>';
}
export function massTitle(m,key){
 if(!m)return '核对旧版毛坯估重';
 return '历史估重 '+n(m.mass,2)+' g · '+(m.difference>.00001?'低于 '+key+' 向下限 '+dim(m.difference,2)+' g':'未低于 '+key+' 向下限');
}
export function massProof(data,m,trial){
 return [
  (m.source||'手填估重，出处待核')+'，旧版每件 '+n(m.mass,3)+' g。密度按 '+n(m.density,4)+' g/cm³ 试算。',
  '保留投影通腔，旧版零余量下限约 '+n(data.old.section,3)+' mm² × '+n(data.old.length)+' mm × '+n(m.density,4)+' ÷ 1000 = '+n(m.lower,2)+' g。',
  '同轴向、同密度下，新版下限约 '+n(m.revised,2)+' g。网格净体积变化 '+signed((data.now.volume-data.old.volume)/1000)+' cm³，不能据此推算实际投料变化。',
  (trial?'当前试坯':'导入整根按图长')+'约 '+n(m.nominal,2)+' g，未计锯缝。'+(m.difference>.00001?'同轴向和密度下，旧估不足以覆盖旧件。请核料型、版次、密度与称重口径。':'达到重量下限也不能证明截面覆盖。')
 ];
}
export function boundSummary(bound){
 if(!bound.active)return '未计偏差';
 const has=t=>bound.rows.some(m=>m.tone===t);
 return has('risk')?'余量下界为负':has('unknown')?'截面下界待核':has('short')?'下界低于要求':has('edge')?'下界临界':'下界达到要求';
}
export function boundFormula(data,bound){
 return ['绕毛坯定位中心，最远半径 '+n(data.blank.radius)+' mm，扭转位移上限 '+dim(bound.rotation)+' mm。',
  '截面扣减 '+dim(bound.section)+' mm = 轮廓内退 + 定位合量 '+dim(bound.offset)+' + 弯曲偏移 + 扭转位移。首尾各扣轴向定位与本端短切。'];
}
export function boundTable(data,bound){
 if(!bound.active)return '';
 const rows=bound.rows.map(m=>'<tr><td>'+m.name+'</td><td>'+n(m.d)+'</td><td>'+dim(m.loss)+'</td><td data-risk="'+m.tone+'">'+(m.lower==null?'待核':dim(m.lower))+'</td><td>'+n(m.req)+'</td></tr>').join('');
 return '<table><tr><th>mm</th><th>名义</th><th>扣减</th><th>下界</th><th>要求</th></tr>'+rows+'</table>'+
  '<p>'+boundFormula(data,bound).join('')+'</p>'+
  (bound.rows.some(m=>m.lower==null)?'<p>截面有缺料或临界，缺料深度依赖采样，不作截面下界推算。</p>':'')+
  '<p>下界为负只提示风险，各项极值未必同时出现。请用型材实测和装夹数据复核。</p>';
}
export function spansText(data,intervals){
 const values=axialExtent(data,intervals);
 if(values===null)return '压边或交点异常';
 return values.length?values.map(([a,b])=>n(a)+'～'+n(b)).join(' / '):'无料';
}
export function probeImpact(q,trial){
 const stock=trial?'试坯':'图示原坯';
 if(!q.old||!q.now)return ['轴线压边或交点异常','换点核对，暂不推断增减。'];
 const add=totalSpan(q.add),remove=totalSpan(q.remove);
 const title=[add?'新增 '+dim(add):'',remove?'移除 '+dim(remove):''].filter(Boolean).join('，');
 const current=q.now.length;
 let impact='';
 if(!q.blank)impact='轴线压在'+stock+'轮廓上，覆盖待核';
 else if(q.extra.length)impact='新增段沿轴有 '+dim(totalSpan(q.extra))+' mm 超出'+stock;
 else if(q.after.length)impact=(add?'新增段已覆盖，':'')+'沿轴仍有 '+dim(totalSpan(q.after))+' mm 超出'+stock;
 else if(add)impact=stock+'覆盖新增段'+(q.old.length?'，旧版此处已有投影':'，此处投影新增');
 else if(current)impact=stock+'覆盖本轴线新版材料';
 else impact=q.old.length?'新版此处已无材料':'两版此处均无材料';
 return [title?title+' mm':'沿轴未见变化',impact];
}
export function probeTable(data,q,trial){
 const [label,impact]=probeImpact(q,trial),names=['旧版','新版',trial?'试坯':'来图'];
 let low=Infinity,high=-Infinity;
 for(const list of [q.old,q.now,q.blank])for(const [a,b] of list||[]){low=Math.min(low,a);high=Math.max(high,b)}
 const span=high>low?high-low:1;
 const bar=intervals=>(intervals||[]).map(([a,b])=>'<i style="left:'+((a-low)*100/span)+'%;width:'+((b-a)*100/span)+'%"></i>').join('');
 const rows=['old','now','blank'].map((k,j)=>{
  const v=spansText(data,q[k]);
  return '<div class="sm-span sm-'+k+'"><b>'+names[j]+'</b><span>'+bar(q[k])+'</span><em title="'+v+'">'+v+'</em></div>';
 }).join('');
 const buttons=[['add','新增'],['remove','移除'],['after','新版未覆盖段']].map(([key,name])=>(q[key]||[]).map(([a,b],i)=>{
  const tag=spansText(data,[[a,b]]);
  return '<button data-span="'+key+'" data-index="'+i+'" title="剖切这段的中点">'+name+' '+tag+' ›</button>';
 }).join('')).join('');
 const prefix=q.add?.length||q.remove?.length?directions(data)[2].name+' 向':'';
 return '<div class="sm-spans">'+rows+'</div><div class="sm-impact"><strong>'+prefix+label+'</strong>'+
  '<div>'+impact+'</div>'+(q.uncertain?'<button data-sm="near">查相邻点 ±0.05 mm ›</button>':buttons)+'</div>';
}
export function sliceAnnotation(data,cut){
 if(!cut.at||cut.span<=.001)return '';
 const [u,v]=directions(data),[left,y,right]=cut.at;
 const range=[left,right].map(x=>(x+data.origin[0])*u.sign).sort((a,b)=>a-b);
 return v.name+'='+n(v.sign*(y+data.origin[1]))+'，沿 '+u.name+' '+range.map(x=>n(x,2)).join('～')+'，'+(cut.kind==='less'?'移除 ':'新增 ')+n(cut.span,2)+' mm';
}
export function stockRecord({data,opt,key,proof,record,alignment,mode,sources,drawing,fileName,fingerprint,bound,mass,q,cut}){
 const blank=data.blank,trial=proof.trial;
 const lines=['三图核料 · '+proof.scope+' · '+key+' 向等截面直料 · XYZ 按新版图纸坐标 · mm'];
 for(const [idx,side] of ['old','now'].entries()){
  const src=sources?.[idx],p=drawing.parts.find(z=>z.side===side)?.p;
  lines.push(partName(side)+'  '+[src?.name,p?.name].filter(Boolean).join(' / ')+(src?.range?' · 局部范围':'')+(src?.skipped?' · 有未读件':''));
  if(src?.hash)lines.push('文件指纹 '+src.hash);
 }
 lines.push(mode==='world'?'两版图纸原位。':'旧版套合到新版，旋转 '+n(alignment.angle)+'°，平移 '+vec(alignment.matrix.slice(12,15))+'，置信度 '+({high:'较高',medium:'中',low:'低'}[alignment.confidence]||'待核')+'。');
 if(mode!=='world'&&alignment.matrix)lines.push('旧到新矩阵（列主序） '+alignment.matrix.join(' '));
 lines.push(trial?'旧版反推试坯，无供方原坯图。外扩/内收/首加长/尾加长 '+[opt.skin,opt.fill?'补实':opt.core,opt.front,opt.back].join('/')+'，'+(opt.fill?'贯孔全部补实':'保留投影通腔')+'。':
  '原坯 '+fileName+'，图号与版次 '+(record.drawing||'待核')+'，'+(opt.datum==='world'?'同坐标原位':'外框居中')+'，来图轴 '+(opt.axisStock==='same'?key:opt.axisStock)+'，截面最大相对偏差 '+n(blank.drift*100,5)+'%。');
 if(!trial&&fingerprint)lines.push('原坯 SHA-256 '+fingerprint);
 lines.push('U/V/W '+data.axes.map(axisName).join('/')+'，偏移 '+vec([opt.u,opt.v,opt.w])+'，转角 '+opt.turn+'°。装夹基准 '+(record.datum||'待核')+'。',
  '毛坯截面 '+n(blank.section)+' mm²，图示长度 '+n(blank.hi-blank.lo)+' mm。要求余量依据 '+(record.requirement||'试设，未见工艺依据')+'。',
  proof.missing.length?'待核 '+proof.missing.join('、')+'。':'已记录人工输入依据，请对照受控图核实。',locationStory(data)+' · '+changeSummary(data),
  '全长投影新增 '+areaText(data.change[1])+' mm²，移除 '+areaText(data.change[0])+' mm²。');
 for(const [kind,title] of Object.entries(types)){
  lines.push(title+'投影（mm²） '+Object.keys(periods).map(k=>periods[k]+' '+areaText(data.delta[kind][k].size)).join('，'));
 }
 if(data.delta.toMissing>=areaFloor||data.delta.toUnmet>=areaFloor)lines.push('余量不足转缺料 '+areaText(data.delta.toMissing)+' mm²，缺料转余量不足 '+areaText(data.delta.toUnmet)+' mm²。');
 if(data.delta.sample)lines.push(sampleText(data));
 for(const k of ['old','now']){
  const part=data[k];
  lines.push(partName(k)+' · '+text[part.status]+' · 投影 '+n(part.section)+' mm²，缺料 '+areaText(part.deficit)+' mm²。长度 '+n(part.length)+'，净体积 '+n(part.volume/1000)+' cm³。');
  for(const m of [...part.marks,...part.regions]){
   const where='，位置 XYZ '+vec(toWorld(data,m.p));
   lines.push(markLabel(m)+'，要求 '+n(m.req)+(m.filled?where+'。无毛坯孔壁可测，请核后加工。':
    '，测得 '+dim(m.d)+where+'，对应'+(m.edge||'料边')+' '+vec(toWorld(data,m.q))));
  }
  if(part.count>part.regions.length)lines.push('缺料区共 '+part.count+' 处，列前 '+part.regions.length+' 处。');
 }
 if(mass)lines.push(massTitle(mass,key),...massProof(data,mass,trial));
 if(q){
  const axes=directions(data),p=toWorld(data,[...q.uv,0]);
  if(q.nearFrom){
   const from=toWorld(data,[...q.nearFrom,0]);
   lines.push('原点压边或交点异常，以下改查相邻点。原坐标 '+axes.slice(0,2).map(a=>a.name+'='+n(from[a.index],5)).join('，'));
  }
  lines.push('沿 '+key+' 轴取点，'+axes.slice(0,2).map(a=>a.name+'='+n(p[a.index],5)).join('，')+'。'+probeImpact(q,trial).join('，'));
  for(const [k,label] of Object.entries({old:'旧版',now:'新版',blank:trial?'试坯':'原坯来图',add:'新增',remove:'移除',before:'原缺料',after:'现缺料',extra:'新增缺料'})){
   const a=q[k];lines.push(label+' '+(a?.length===0?'无':spansText(data,a)));
  }
 }
 if(cut)lines.push('剖切 '+key+'='+n(cut.z)+'，旧版 '+n(cut.oldArea)+' → 新版 '+n(cut.newArea)+' mm²，新增 '+n(cut.moreArea)+'，移除 '+n(cut.lessArea)+'，净变化 '+signed(cut.newArea-cut.oldArea)+' mm²，缺料 '+n(cut.priorLack)+' → '+n(cut.lack)+' mm²。'+sliceAnnotation(data,cut));
 if(bound?.active){
  lines.push('偏差上限 · '+(record.tolerance||'试设')+'。'+riskInputs.map(([k,title])=>title+' '+n(bound.values[k],5)).join('，'),...boundFormula(data,bound));
  for(const k of ['old','now'])lines.push(partName(k)+'余量下界 '+bound[k].rows.map(m=>m.name+' '+(m.lower==null?'待核':dim(m.lower))).join('，'));
  lines.push('按输入上限保守叠加，各极值未必同时发生。负下界只提示风险。');
 }else lines.push('未计偏差。');
 lines.push('网格估计，缺料深度由局部采样。请核对受控图、实测截面、定尺、弯扭、公差、装夹及加工可达性。');
 return lines.join('\n');
}
