import {esc,icon,closeMenu} from './ui.js';

// Only titles from this static catalogue are searched. No drawing or price data is indexed.
export const catalogue=[
 ['branch','STEP 按需打开','大图 大档 STP 先开目录 大STP 装配 分支 部分 子件 子集 首开 局部 目录','图纸'],
 ['creo','打开 Creo 目录或原件','原生 PRT ASM 模型 边线 补面 总成 ProE','图纸'],
 ['through','穿透选取','找里面 内件 内部 遮挡 中间 选中','看图','Q'],
 ['near','找相邻件','查相邻 配合 零件 间隙 邻近 最近距离 表面','复核','J',1],
 ['gap','两件最短距离','间隙 配合 公差 镀层 STEP 曲面 余量 最小 间距 干涉','量测','J',2],
 ['money','重量、体积与包络','材料 密度 质量 价格 测算 成本 净重 毛重 包围盒 表面积','核价','',-1],
 ['repricing','原料调价核对','铝价 行情 价格 成本涨幅 废料 回收 调差 材料 调价 涨价 降价 原材料 抵扣','核价','',-1],
 ['coating','表面处理询价','喷漆 喷涂 阳极氧化 电镀 表处 平方米 表面积 遮蔽 挂具 膜厚 色差','核价','',-1],
 ['properties','原件面积与体积','积分 净体积 曲面 表面积 重量 原始 原件核对 精确 属性 物性 STEP','复核','',-1],
 ['station','切到型材测算','挤压 挤出 毛胚 毛坯 三维试坯 拉型材 米重 截面积 沿轴查截面 型材件','核价','',1,'沿轴查截面'],
 ['injection','切到注塑测算','塑胶 塑料 模具吨位 锁模力 注塑机 压力 机台 穴数 模腔 产能 射胶 投影面积','核价','',1,'机台与穴数'],
 ['die','切到压铸测算','铝合金 模具吨位 锁模力 压铸机 压力 机台 穴数 型腔 铸造 投影面积','核价','',1,'机台与穴数'],
 ['stock','毛坯摆向与棒料','毛料 开料 棒材 余量 包络 成本 CNC 圆棒 坯料','核价','',1],
 ['cuts','定尺排料','锯切 损耗 余料 锯缝 型材 米数 排样 下料 棒料','核价'],
 ['sheet','切到钣金测算','钣金件 冲压 展开厚度 利用率','核价','',1],
 ['cnc','切到 CNC 测算','机加工 铣削 车削 机加 毛料 加工费','核价','',1],
 ['materialList','混材重量清单','赋材 材质 材料 批量 多个 零件 价格 合计 总重 导出 csv','核价','B'],
 ['bomBtn','采购 BOM 用量核对','清单 表格 漏项 采购 用量 数量 核料 对账 匹配 csv','核价','L'],
 ['offers','比价、询价与回收','价格 报价 回执 阶梯 含税 未税 MOQ RFQ 模具 摊销 回本 批量 供应商','核价','R','', '选组后发询价'],
 ['qualityBtn','图纸核对','验图 体积 未闭合 同位 重复 异常 残缺 曲面','复核','K'],
 ['overlap','实体重叠抽查','干涉 碰撞 接触 交叠 夹层 包含 相交 分批 风险','复核','I'],
 ['revision','改版核对','版本 对比 图纸差异 变更 新旧 改模 修改 叠图 自动对齐 偏差 三图核料 毛坯 缺料 加工余量','复核','V'],
 ['draft','拔模分析','倒扣 风险 角度 开模 斜度 模具','复核','',1],
 ['resetSection','重置当前截面','恢复原位 归零 角度 偏移','量测'],
 ['clearMeasures','清空测量标注','移除 标记 删除尺寸','量测'],
 ['section','新建、移动与旋转剖面','切开 剖切 剖视图 斜切 任意 角度 三点 截面 切面 保存截面','量测','S'],
 ['zoomRect','框选放大','局部 框 放大 窗口','看图','W'],
 ['frame','原位放大','近看 周边 透明','看图','D',-1],
 ['contactCheck','挂点检查','挂痕 遮蔽 外露 表面 阳极 接触 区域 偏差','复核','',1],
 ['m.smart','智能测量','测量 边长 面积 直径 吸附 点 线 面','量测','M'],
 ['m.distance','两点距离','测量 尺寸 长度 长宽高 点到点 分量','量测'],
 ['m.thickness','法向厚度','测量 壁厚 薄壁','量测'],
 ['m.diameter','圆径测量','直径 半径 孔径 三点 圆弧','量测'],
 ['m.centers','圆心距','孔距 孔间距 轴线','量测'],
 ['m.parallel','平行面距','测量 平面 面到面 间距 间隙','量测'],
 ['m.faceAngle','两面夹角','测量 角度 补角','量测'],
 ['m.angle','三点角度','测量 夹角','量测'],
 ['m.pointPlane','点到面','距离 高度 垂直','量测'],
 ['m.coordinate','点坐标','位置 XYZ','量测'],
 ['m.bbox','外形尺寸','测量 长宽高 包络 外廓 包围盒','量测'],
 ['search','查找零件','零件树 搜索 名称 编号 筛选','看图','/'],
 ['groupSel','采购归组与别名','零件树 分组 分类 命名 名称','看图','',-1],
 ['treeFocus','放大选中','隔离 只看 多选 聚焦 定位','看图','F',-1],
 ['ghost','透视周边','透明 透视 内部','看图','G',-1],
 ['explode','爆炸或收拢','爆炸图 分离 拆开 还原 展开','看图','E'],
 ['styleBtn','带边着色与分色','颜色 边线 渲染 原色 线框 纯色','看图'],
 ['show','显示全部','取消隐藏 恢复','看图','⇧H'],
 ['ortho','切换正交投影','三视图 透视','看图','O'],
 ['note','图上批注','评审 澄清 工艺 风险 问题 图钉','沟通','N'],
 ['review','批注与历史底稿','评审 底稿 问题 工艺 供应商 回收 批注 证据','沟通'],
 ['present','进入演示','展示 讲解 汇报','沟通','P'],
 ['share','所选零件交互讲图','3D HTML 外发 分享 离线 匿名 供应商 导出 旋转','沟通','',-1],
 ['light','轻量模型 · 可重开量测','GLB GLTF 分享 导出 交换 瘦身 外发 供应商 匿名','沟通'],
 ['supplier','供应商版预览','澄清单 HTML 脱敏 外发 导出 分享','沟通'],
 ['internal','内部评审预览','核价 成本 HTML 内部 报告 导出','沟通'],
 ['shot','保存当前视图','截图 PNG 图片 照片 导出','沟通'],
 ['save','保存评审底稿','另存 内部 JSON 导出','图纸'],
 ['sessionInput','载入评审底稿','恢复 还原 JSON 打开','图纸'],
 ['fileName','图纸信息与快开设置','缓存 清除 快开 单位 轻量 低负载 精细 加速 比例 GLB 缩放','图纸'],
 ['origin','返回原件装配和边线','Creo 目录 PRT ASM','图纸'],
 ['open','打开图纸','导入 新建 加载 STP STEP GLB','图纸','⌘/Ctrl O']
];
const normalized=s=>s.normalize('NFKC').toLowerCase().replace(/[\s、·/.-]+/g,'');
const searchIndex = new Map(catalogue.map(row=>[row[0],row.slice(1,4).map(normalized)]));
export function searchActions(term,{count=0,group='',origin=false}={}){
 const keys=term.trim().slice(0,120).split(/\s+/).map(normalized).filter(Boolean);
 const lead=count===2?['gap','treeFocus','materialList','light','overlap']:count===1?
   ['money','properties','coating','station','die','injection','stock','draft','light']:count>2?
   ['treeFocus','materialList','bomBtn','light','overlap']:['branch','creo','search','through','m.distance','section','bomBtn','offers'];
 const rows=[];
 for(const row of catalogue){
   const [id,,,type,,need]=row;
   if((id==='origin'&&!origin)||(group&&type!==group))continue;
   const [title,synonyms,topic]=searchIndex.get(id);
   let rank=0;
   for(const q of keys){
     if(title===q)rank+=100;
     else if(title.includes(q))rank+=40;
     else if(synonyms.includes(q))rank+=18;
     else if(topic.includes(q)||normalized(row[4]||'')===q)rank+=5;
     else if(q.length>=4&&q.length<=20&&/^[\u3400-\u9fff]+$/.test(q)&&Array.from({length:q.length-3},(_,i)=>i+2).some(i=>[title,synonyms,topic].some(x=>x.includes(q.slice(0,i)))&&[title,synonyms,topic].some(x=>x.includes(q.slice(i)))))rank+=10;
     else {rank=-1;break}
   }
   if(rank<0)continue;
   const blocked=need===-1?!count:need>0&&count!==need;
   const hint=blocked?(need===-1?'请先选件':'需选 '+need+' 件'):'';
   if(!group&&!keys.length&&lead.includes(id))rank+=10-lead.indexOf(id);
   rows.push({row,rank:rank-(blocked?1:0),hint});
 }
 return rows.sort((a,b)=>b.rank-a.rank);
}

export function openActions({count,origin,execute}){
 if(document.querySelector('dialog[open]'))return;
 closeMenu();
 const box=document.createElement('dialog');
 box.className='commands';box.setAttribute('aria-label','查找功能');
 box.innerHTML='<header>'+icon('search')+'<input type="search" autocomplete="off" maxlength="120" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-label="搜索功能" aria-controls="cmdList" placeholder="找功能，如孔距、模具吨位、供应商"><button title="关闭" aria-label="关闭">'+icon('close')+'</button></header>'+
 '<div class="cmdGroups">'+['','看图','量测','核价','复核','沟通','图纸'].map((g,i)=>'<button data-group="'+g+'" aria-pressed="'+!i+'">'+(g||'全部')+'</button>').join('')+
 '</div><div id="cmdList" role="listbox" aria-label="功能列表"></div><footer><span></span><small>↑ ↓ 选择　↵ 进入　Esc 关闭</small></footer>';
 document.body.append(box);
 const input=box.querySelector('input'), list=box.querySelector('#cmdList'), status=box.querySelector('footer span');
 let group='',ix=0,rows=[];
 function highlight(to,scroll=true){
   if(!rows.length)return;
   list.children[ix]?.removeAttribute('aria-selected');
   ix=(to+rows.length)%rows.length;
   const n=list.children[ix];n.setAttribute('aria-selected','true');
   input.setAttribute('aria-activedescendant',n.id);
   if(scroll)n.scrollIntoView({block:'nearest'});
 }
 function render(){
   rows=searchActions(input.value,{count,origin,group});ix=0;
   input.removeAttribute('aria-activedescendant');
   list.innerHTML=rows.map(({row:[id,label,,category,hot],hint},i)=>
     '<button type="button" tabindex="-1" role="option" id="cmd'+i+'" data-idx="'+i+'" aria-disabled="'+!!hint+'"><span>'+category+'</span><strong>'+esc(label)+'</strong><small>'+esc(hint||rows[i].row[6]||hot||'↵')+'</small></button>').join('')||
     '<p>无匹配功能。试试“间隙”“包络”或切到“全部”。</p>';
   status.textContent='已选 '+count+' 件　·　'+rows.length+' 项功能';
   list.scrollTop=0;highlight(0,false);
 }
 function activate(i){
   const item=rows[i];
   if(!item)return;
   if(item.hint){status.textContent=item.hint+'　·　Esc 返回模型选择';input.focus();return}
   box.close();execute(item.row[0]);
 }
 input.oninput=render;
 input.onkeydown=e=>{
   if(e.isComposing||e.keyCode===229)return;
   if(!['ArrowUp','ArrowDown','Enter'].includes(e.key))return;
   e.stopPropagation();e.preventDefault();
   if(e.key==='Enter'){if(!e.repeat)activate(ix)}
   else highlight(ix+(e.key==='ArrowUp'?-1:1));
 };
 box.onclick=e=>{
   const b=e.target.closest('button');
   if(!b)return;
   if(b.hasAttribute('data-group')){
     group=b.dataset.group;
     for(const g of box.querySelectorAll('[data-group]'))g.setAttribute('aria-pressed',g===b?'true':'false');
     render();input.focus();
   }else if(b.hasAttribute('data-idx'))activate(+b.dataset.idx);
   else box.close();
 };
 box.addEventListener('close',()=>box.remove(),{once:true});
 render();box.showModal();input.focus();
}


export function partsFromLink(fragment,model){
 if(typeof fragment!=='string'||fragment.length>400||!model.hash||!/^#parts=[0-9a-f]{20}(?:,(?:0|[1-9]\d{0,6})){1,32}$/.test(fragment))return null;
 const [hash,...ids]=fragment.slice(7).split(',');
 if(hash!==model.hash.slice(0,20)||new Set(ids).size!==ids.length)return null;
 const chosen=ids.map(id=>model.parts[Number(id)]);
 return chosen.every((p,i)=>p?.id===Number(ids[i]))?chosen:null;
}

// No paths or instructions are accepted from a link. The installed catalogue
// supplies the drawing fingerprint, allowed occurrences and display names.
export function reviewTarget(catalogue,fragment){
 if(!Array.isArray(catalogue)||typeof fragment!=='string'||!/^#item=[0-9a-f]{20},(?:0|[1-9]\d{0,5})$/.test(fragment))return null;
 const [prefix,num]=fragment.slice(6).split(',');
 const files=catalogue.filter(c=>c.hash?.startsWith(prefix));
 if(files.length!==1)return null;
 const file=files[0],row=file.items?.find(x=>x[0]===Number(num));
 if(!row)return null;
 const [id,prototype,faces,mode,label]=row;
 return {file,id,prototype,faces,mode,label};
}
export function reviewMember(t,m){
 if(!t||!m||!m.config.file||m.config.scope||m.config.format!=='STEP'||m.engine!=='occt79.2'||
    !m.native||m.skipped||m.native.missing||m.hash!==t.file.hash||m.parts.length!==t.file.count)return null;
 const p=m.parts[t.id];
 return p?.id===t.id&&p.cad?.kind==='solid'&&!p.cad.missing&&p.cad.faces===t.faces&&
    p.cad.original===t.faces&&p.stepPrototype===t.prototype?p:null;
}
