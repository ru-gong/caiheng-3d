const paths={
 zoomRect:'M3 8V3h5m5 0h5v5M3 13v5h5M10 7v6m-3-3h6M15 15l6 6M16 10a6 6 0 1 0-12 0 6 6 0 0 0 12 0',
 revision:'M3 3h12v12H3zM9 15v6h12V9h-6M6 9h6M9 6v6M12 18h6',
 offers:'M4 4h16v16H4zM4 9h16M11 9v11M4 14h16',
 list:'M3 5h2v2H3zM3 11h2v2H3zM3 17h2v2H3zM9 6h12M9 12h12M9 18h12',
 open:'M3 7V4h6l2 3h10v3M2 8v11h17l3-9H6l-3 9',down:'m6 9 6 6 6-6',
 presentation:'M3 4h18v13H3zM8 21l4-4 4 4M9 8l6 3-6 3z',
 out:'M4 14v6h16v-6M12 16V3m-5 5 5-5 5 5',help:'M12 17h.01M9 9a3 3 0 1 1 5 2c-1.4 1-2 1-2 3M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
 tree:'M3 3h6v5H3zM6 8v11h6m-6-6h6m0-2h8v4h-8zm0 6h8v4h-8z',
 pointer:'m4 3 16 8-7 2-3 8zM14 14l6 6',layers:'m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
 ruler:'m2 15 13-13 7 7L9 22zM12 5l3 3M9 8l2 2m-5 1 3 3',
 section:'M4 5h16v14H4zM3 21 21 3M4 15l10-10M10 19 20 9M16 19l4-4',
 explode:'m12 2 6 3-6 3-6-3zM2 13l6-3 6 3-6 3zM2 13v5l6 3 6-3v-5M8 16v5M18 9l4 2v5l-4 2M18 14l4-3',
 focus:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M8 8h8v8H8z',
 hide:'M3 3l18 18M9 5.5c6-1.5 10 2.5 13 6.5a19 19 0 0 1-3 3.5M6 7a17 17 0 0 0-4 5c3 4 7 8 14 6M10 10a3 3 0 0 0 4 4',
 eye:'M2 12Q12-2 22 12 12 26 2 12M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
 edges:'m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M8 5l9 5v5',
 pin:'M4 4h16v13H9l-5 4zM8 9h8m-8 4h5',dock:'M3 4h18v16H3zM15 4v16',fold:'M6 4l6 5 6-5M6 20l6-5 6 5',
 left:'m15 6-6 6 6 6',right:'m9 6 6 6-6 6',search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6',close:'M6 6l12 12M6 18 18 6',
 back:'M9 5l-6 6 6 6M3 11h12a6 6 0 0 1 6 6v2',cube:'m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10',
 fit:'M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5M9 12h6M12 9v6',ghost:'M16 9a7 7 0 1 1-14 0 7 7 0 0 1 14 0M22 15a7 7 0 1 1-14 0 7 7 0 0 1 14 0',
 camera:'M3 7h5l2-3h4l2 3h5v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',exit:'M9 3v6H3m12-6v6h6M9 21v-6H3m12 6v-6h6',
 check:'m4 12 5 5L20 6',plus:'M12 4v16M4 12h16',folder:'M3 6h6l3 3h9v11H3zM3 9h9',box:'M3 6l9-4 9 4v12l-9 4-9-4zM3 6l9 4 9-4m-9 4v12',
 warning:'m12 3 10 18H2zM12 9v4m0 4v.1',dot:'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',trash:'M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7',
 info:'M12 17v-6m0-4v.1M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',save:'M4 3h12l5 5v13H4zM8 3v6h8V3M8 21v-8h9v8',
 calc:'M5 3h14v18H5zM8 7h8m-8 5h1m3 0h1m3 0h.1M8 16h1m3 0h1m3 0h.1'
};
export const $=id=>document.getElementById(id);
export const icon=name=>'<svg viewBox="0 0 24 24" class="ic" aria-hidden="true"><path d="'+(paths[name]||paths.cube)+'"/></svg>';
export function esc(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
export function decorate(root=document){root.querySelectorAll('[data-icon]').forEach(b=>{b.insertAdjacentHTML('afterbegin',icon(b.dataset.icon));b.removeAttribute('data-icon');if(b.title&&!b.textContent)b.setAttribute('aria-label',b.title);});}
let timer;
export function notify(msg){$('toast').textContent=msg;$('toast').hidden=false;clearTimeout(timer);timer=setTimeout(()=>$('toast').hidden=true,3400)}
export function dialog(title,html){$('dialogTitle').textContent=title;$('dialogBody').innerHTML=html;decorate($('dialogBody'));if(!$('dialog').open)$('dialog').showModal();$('dialogBody').scrollTop=0;}
export function closeMenu(){
 const box=$('popup');
 if(!box.hidden){box.hidden=true;box.anchor=null;box.onclick=null;box.replaceChildren()}
}
export function menu(anchor,items,xy){
 const box=$('popup'),r=anchor?.getBoundingClientRect();
 if(!xy&&!box.hidden&&box.anchor===anchor){closeMenu();return}
 box.anchor=anchor;
 box.innerHTML=items.map((it,i)=>typeof it==='string'?'<div class="menuTitle">'+esc(it)+'</div>':'<button data-action="'+i+'" '+(it[4]?'disabled':'')+'>'+icon(it[0])+esc(it[1])+'<small>'+esc(it[3]||'')+'</small></button>').join('');
 box.hidden=false;
 box.style.left=Math.max(6,Math.min(innerWidth-box.offsetWidth-6,xy?xy[0]:r.left))+'px';
 box.style.top=Math.max(6,Math.min(innerHeight-box.offsetHeight-6,xy?xy[1]:r.bottom+6))+'px';
 box.onclick=e=>{const t=e.target.closest('button');if(t){closeMenu();items[t.dataset.action][2]()}};
}
export function download(blob,name){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name.replace(/[\\/:*?"<>|]/g,'_');a.click();setTimeout(()=>URL.revokeObjectURL(u),60000)}
export const fmt=(v,n=2)=>Number(v.toFixed(n)).toLocaleString('zh-CN',{maximumFractionDigits:n});
export const dims=box=>['x','y','z'].map(k=>fmt(box.max[k]-box.min[k])).join(' × ');
export function initialize(){
 decorate();$('dialog').addEventListener('close',()=>{if(!$('dialog').open)$('dialogBody').replaceChildren()});$('dismiss').onclick=()=>$('dialog').close();
 document.addEventListener('pointerdown',e=>{if(!$('popup').contains(e.target)&&!$('popup').anchor?.contains(e.target))closeMenu();if(!$('hitList').contains(e.target))$('hitList').hidden=true});
 window.addEventListener('resize',closeMenu);
}
