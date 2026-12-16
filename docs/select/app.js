const by=id=>document.getElementById(id),v=by('viewer'),box=by('exportBox'),key='trifoti-selection-1',cats=['Все работы','Интерьеры','Арт-объекты','Скульптура','Награды','Предметы','Макеты'],labels=['Без решения','На главную','В раздел','Не брать'],esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
const icon=i=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="'+['M4 4H20V16H10L4 21Z','M12 2L15 9L22 10L17 15L18 22L12 18L6 22L7 15L2 10L9 9Z','M3 4H10L12 7H21V20H3Z','M6 6L18 18M6 18L18 6','M2 12Q12 -3 22 12Q12 27 2 12M15 12A3 3 0 1 1 9 12A3 3 0 1 1 15 12'][i]+'"/></svg>'
let items=[],state={},cat=0,preview=false,visible=[],queue=[],pos=0,changes=[],timer
try{state=JSON.parse(localStorage.getItem(key))||{}}catch{}
const get=x=>state[x.path]?.s||0,note=x=>state[x.path]?.n||'',selected=()=>items.filter(x=>[1,2].includes(get(x))),number=x=>String(x.id+1).padStart(3,'0')
function save(){try{localStorage.setItem(key,JSON.stringify(state))}catch{by('saved').textContent='Сохраните JSON до закрытия страницы';toast('Браузер не сохраняет выбор. Скачайте JSON.')}}
function toast(s){by('toast').hidden=false;by('toast').textContent=s;clearTimeout(timer);timer=setTimeout(()=>by('toast').hidden=true,3200)}
function buttons(x){return [1,2,3].map(i=>'<button data-s="'+i+'" aria-pressed="'+(get(x)==i)+'" class="'+(get(x)==i?'s'+i:'')+'">'+icon(i)+labels[i]+'</button>').join('')}
function card(x){
 let s=get(x)
 return '<article data-id="'+x.id+'"><button class="photo"><img loading="lazy" src="../'+x.path+'" alt="'+esc(x.d)+'"><span class="num">'+number(x)+'</span>'+(s?'<span class="badge s'+s+'">'+labels[s]+'</span>':'')+'</button><div class="row label"><b>'+esc(x.n)+'</b><span class="sp"></span><button class="clean '+(note(x)?'has':'')+'" aria-label="Комментарий">'+icon(0)+'</button></div><small>'+esc(note(x)||cats[x.c]+' · '+x.d)+'</small><div class="actions">'+buttons(x)+'</div></article>'
}
function projects(){by('projects').innerHTML='<option value="">Все проекты</option>'+[...new Set(items.filter(x=>!cat||cat===x.c).map(x=>x.n))].sort((a,b)=>a.localeCompare(b,'ru')).map(n=>'<option>'+esc(n)+'</option>').join('')}
function render(){
 const counts=labels.map((_,i)=>items.filter(x=>get(x)==i).length),done=items.length-counts[0],pct=Math.round(100*done/items.length)
 by('count').textContent='Решено '+done+' из '+items.length;by('percent').textContent=pct+'%';by('fill').style.width=pct+'%'
 by('undo').disabled=!changes.length;by('review').innerHTML=(preview?'← К отбору':icon(4)+' Подборка')+' '+(counts[1]+counts[2])
 by('title').textContent=preview?'Подборка':'Отбор портфолио'
 const st=by('status'),prev=st.value||'-1'
 st.innerHTML='<option value="-1">Все статусы</option>'+labels.map((n,i)=>'<option value="'+i+'">'+n+' · '+counts[i]+'</option>').join('')
 st.value=prev
 by('filters').style.display=by('cats').style.display=preview?'none':'flex'
 by('cats').innerHTML=cats.map((n,i)=>'<button class="'+(cat==i?'sel':'')+'" data-c="'+i+'">'+n+' <span>'+items.filter(x=>!i||x.c==i).length+'</span></button>').join('')
 const q=by('find').value.trim().toLowerCase().replace(/^№/,'')
 visible=items.filter(x=>(!cat||x.c==cat)&&(prev==-1||get(x)==prev)&&(!by('projects').value||x.n==by('projects').value)&&(number(x)+' '+x.n+' '+x.d+' '+note(x)).toLowerCase().includes(q))
 by('total').textContent='Кадров · '+visible.length
 const g=by('grid');g.className=preview?'preview':''
 const group=(a,title='')=>a.length?(title?'<h2>'+title+' · '+a.length+'</h2>':'')+'<div class="grid">'+a.map(card).join('')+'</div>':''
 if(preview){visible=[];g.innerHTML=cats.map((n,i)=>{let a=items.filter(x=>i?get(x)==2&&x.c==i:get(x)==1);visible.push(...a);return group(a,i?n:'На главную')}).join('')}
 else g.innerHTML=group(visible)
 if(!visible.length)g.innerHTML='<div class="empty">'+(preview?'Отметьте кадры «На главную» или «В раздел».':'По этим условиям ничего не найдено.')+'</div>'
}
function decide(x,s){let old=get(x);changes.push([x,old]);state[x.path]={s:s==old?0:s,n:note(x)};save();if(!v.open)render()}
by('undo').onclick=()=>{let [x,s]=changes.pop();state[x.path].s=s;save();render();toast('№ '+number(x)+' · '+labels[s])}
by('review').onclick=()=>{preview=!preview;render();scrollTo(0,0)}
by('cats').onclick=e=>{let b=e.target.closest('button');if(!b)return;cat=+b.dataset.c;projects();render();scrollTo(0,0)}
for(let i of ['find','projects','status'])by(i).oninput=render
by('grid').onclick=e=>{let a=e.target.closest('article'),b=e.target.closest('button');if(!a||!b)return;let x=items[+a.dataset.id];if(b.dataset.s)return decide(x,+b.dataset.s);queue=visible.slice();pos=queue.indexOf(x);show();v.showModal();if(b.classList.contains('clean'))by('note').focus();else by('big').focus()}
function show(){let x=queue[pos];by('caption').textContent=number(x)+' · '+x.n;by('index').textContent=(pos+1)+' / '+queue.length;by('big').src='../'+x.path;by('detail').textContent=cats[x.c]+' · '+x.d;by('note').value=note(x);by('choices').innerHTML=buttons(x);by('prev').disabled=!pos;by('next').disabled=pos==queue.length-1}
by('prev').onclick=()=>{if(pos){pos--;show()}}
by('next').onclick=()=>{if(pos<queue.length-1){pos++;show()}}
by('big').onclick=()=>{by('full').src=by('big').src;by('zoom').showModal()}
by('note').oninput=e=>{let x=queue[pos];state[x.path]={s:get(x),n:e.target.value};save()}
v.onclose=()=>{render();let el=document.querySelector('[data-id="'+queue[pos].id+'"]');if(el)el.scrollIntoView({block:'nearest'})}
function pick(i){let x=queue[pos];decide(x,i);if(by('auto').checked&&get(x)){if(pos==queue.length-1)return v.close();pos++}show()}
by('choices').onclick=e=>{let b=e.target.closest('button');if(b)pick(+b.dataset.s)}
document.onkeydown=e=>{if(!v.open||by('zoom').open||e.target.tagName=='TEXTAREA'||e.ctrlKey||e.metaKey)return;if(e.key=='ArrowLeft')by('prev').click();if(e.key=='ArrowRight')by('next').click();if(/^[0-3]$/.test(e.key))pick(+e.key)}
function download(blob,name){let a=document.createElement('a');a.download=name;a.href=URL.createObjectURL(blob);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)}
by('backup').onclick=()=>download(new Blob([JSON.stringify({trifoti:1,state},null,2)],{type:'application/json'}),'TRIFOTI.json')
by('load').onchange=async e=>{try{let data=JSON.parse(await e.target.files[0].text());if(data.trifoti!==1||!data.state)throw Error();let next={};for(let x of items){let r=data.state[x.path];if(r&&[0,1,2,3].includes(r.s)&&typeof r.n=='string')next[x.path]={s:r.s,n:r.n.slice(0,320)}}if(confirm('Заменить текущий выбор данными из файла?')){state=next;changes=[];save();render()}}catch{toast('Не удалось прочитать файл TRIFOTI')}e.target.value=''}
by('pdf').onclick=()=>{by('summary').textContent=labels.map((s,i)=>s+' — '+items.filter(x=>get(x)==i).length).join(' · ');by('chosen').disabled=!selected().length;by('msg').textContent='';box.showModal()}
by('cancel').onclick=()=>box.close()
fetch('data.json').then(r=>r.json()).then(a=>{items=a.map(([path,c,n,d],id)=>({path,c,n,d,id}));projects();render()}).catch(()=>by('grid').textContent='Не удалось загрузить каталог. Обновите страницу.')
