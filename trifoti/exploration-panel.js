import {optionalModule,optionalFallback} from './optional-module.js?v=20261026-seven';
import {projects} from './project-data.js?v=20261026-directions';
import {caseKeys,selectionIds,selectionRoute,selectionFromHash,PUBLIC_SITE,mediaId,exactLink,relatedWorks,thematicRoutes,technicalNotes,countedNoun} from './exploration-data.js?v=20261026-directions';
import {copyProjectLink} from './project-navigation.js?v=20261026-directions';
function element(document,tag,text,className){const node=document.createElement(tag);if(text)node.textContent=text;if(className)node.className=className;return node}
// Existing derivatives keep the same composition; full gallery still uses the source.
const comparisonWidths={
 'assets/projects/bear/red-three-quarter.webp':[480,800,1280],
 'assets/projects/bear/white-front.webp':[480,800,1280],
 'assets/projects/character/pink-front.webp':[480,800,960],
 'assets/projects/feather-award/feather-front.jpg':[480,800,1280],
 'assets/projects/restoration/initial.webp':[480,800,960],
 'assets/projects/restoration/loss-detail.webp':[480,800,960],
 'assets/projects/restoration/model-angle.webp':[480,800,1235],
 'assets/projects/restoration/result.webp':[480,800,960],
 'assets/projects/restoration/result-detail.webp':[480,800,960],
 'assets/projects/rto-traveling-cup/trophy.webp':[480,1152],
 'assets/projects/std-awards/award-ceremony.webp':[480,800,1536],
 'assets/projects/std-awards/award-series.webp':[480,800,1536],
 'assets/projects/two-figure-composition/two-figure-composition.jpg':[480,800,1280],
 'assets/projects/vmeste-prize/vmeste-prize.jpg':[480,720]
};
export function comparisonSrcset(src){
 const widths=comparisonWidths[src];if(!widths)return '';
 const stem=src.replace('/projects/','/responsive/').replace(/\.[^.]+$/,'');
 return widths.map((w,i)=>`${i===widths.length-1?src:stem+'-'+w+'.webp'} ${w}w`).join(', ');
}
export function mountExploration({host,document,location,history,onOpen,clipboard,onBrief,loadStories=()=>import('./visual-stories.js?v=20261026-directions&sizes=20261128-fallback&atlas=20261128-fallback')}){
 let selected=[],revision=0,pendingSelection=false;const subscribers=new Set();const el=(tag,text,cls)=>element(document,tag,text,cls);
 const panel=el('details',null,'exploration-panel');panel.id='explore';const summary=el('summary','Исследовать работы · подборка, сравнение, маршруты');panel.append(summary);host.append(panel);
 panel.addEventListener('toggle',()=>{if(!panel.open)revision++});
 const shell=el('div',null,'exploration-body');panel.append(shell);
 const chooser=el('div',null,'exploration-tasks');chooser.setAttribute('role','group');chooser.setAttribute('aria-label','Задача просмотра');shell.append(chooser);
 const panes=new Map(),taskButtons=new Map();let task='selection';
 for(const [id,label] of [['selection','Подборка и сравнение'],['stories','Визуальные истории'],['atlas','Атлас кадров']]){const button=el('button',label),pane=el('section');button.type='button';pane.id='explore-'+id;pane.setAttribute('aria-label',label);button.setAttribute('aria-controls',pane.id);button.setAttribute('aria-pressed',String(id===task));pane.hidden=id!==task;chooser.append(button);shell.append(pane);panes.set(id,pane);taskButtons.set(id,button);button.addEventListener('click',()=>showTask(id))}
 const body=panes.get('selection');
 const loaders=new Map();for(const id of ['stories','atlas']){const host=el('div');panes.get(id).append(host);loaders.set(id,optionalModule({load:loadStories,mount:module=>module.mountVisualStories({host,document,onOpen,part:id}),onError:()=>optionalFallback({host,document,message:'Этот просмотр не загрузился. Галерея, подборка и бриф продолжают работать.'})}))}
 function showTask(id,focus=false){if(!panes.has(id))return;task=id;revision++;for(const [key,pane] of panes){pane.hidden=key!==id;taskButtons.get(key).setAttribute('aria-pressed',String(key===id))}loaders.get(id)?.();if(focus)taskButtons.get(id).focus({preventScroll:true})}

 body.append(el('p','Необязательный просмотр портфолио. Выберите до трёх работ, сравните две или пройдите тематический маршрут. Подборка хранится только в этой вкладке; ссылка содержит лишь публичные ID проектов.','form-note'));
 const field=el('fieldset');field.append(el('legend','Подборка для обсуждения'));const choices=el('div',null,'exploration-choices');field.append(choices);body.append(field);
 const checks=new Map();for(const key of caseKeys){const label=el('label'),check=el('input');check.type='checkbox';check.value=key;check.addEventListener('change',()=>{toggle(key,check.checked)});label.append(check,document.createTextNode(projects[key].title));choices.append(label);checks.set(key,check)}
 const actions=el('div',null,'exploration-actions'),share=el('button','Скопировать подборку'),reset=el('button','Сбросить выбор');share.type=reset.type='button';actions.append(share,reset);const brief=el('button','Добавить подборку в бриф');brief.type='button';if(onBrief)actions.append(brief);const packet=el('a','Справка с подборкой ↗','exploration-packet');packet.target='_blank';packet.rel='noopener noreferrer';packet.setAttribute('aria-label','Открыть справку с подборкой — новая вкладка');actions.append(packet);const meeting=el('a','Показать на встрече','exploration-packet');meeting.id='meeting-open';actions.append(meeting);body.append(actions);brief.addEventListener('click',()=>{const message=onBrief?.([...selected]);if(message)status.textContent=message});
 const status=el('p',null,'form-note');status.setAttribute('role','status');body.append(status);
 const fallback=el('label','Ссылка подборки для копирования','case-share-fallback'),url=el('input');url.readOnly=true;fallback.hidden=true;fallback.append(url);body.append(fallback);
 let comparisonTitle=null;const comparison=el('section',null,'exploration-comparison');comparison.setAttribute('aria-label','Сравнение проектов');body.append(comparison);
 function writeRoute(){if(location.hash.startsWith('#project/')||location.hash.startsWith('#stories/')){pendingSelection=true;return}const route=selected.length?selectionRoute(selected):'#projects';const method=location.hash.startsWith('#explore/')?'replaceState':'pushState';history[method](null,'',route)}
 function renderSelection(){revision++;for(const fn of subscribers)fn([...selected]);fallback.hidden=true;meeting.hidden=!selected.length;meeting.href='meeting.html#show/'+selected.join(',')+'/0';packet.href='information-pack.html'+(selected.length?'#cases/'+selected.join(','):'');for(const [key,check] of checks)check.checked=selected.includes(key);share.disabled=selected.length<2;brief.disabled=!selected.length;reset.disabled=!selected.length;status.textContent=selected.length?`Выбрано ${selected.length} из 3. ${selected.length>=2?'Сравнение первых двух работ ниже.':'Добавьте ещё одну работу для сравнения и общей ссылки.'}`:'Выберите 2–3 работы. Без сохранения истории просмотров.';comparison.replaceChildren();comparisonTitle=null;if(selected.length<2)return;comparisonTitle=el('h3','Сравнить две работы');comparisonTitle.tabIndex=-1;comparison.append(comparisonTitle);if(selected.length===3)comparison.append(el('p','Третья работа включена в ссылку. Чтобы сравнить её, снимите выбор с одной из первых двух.','form-note'));const grid=el('div',null,'comparison-grid');comparison.append(grid);for(const key of selected.slice(0,2))grid.append(compareCard(key));}
 function compareCard(key){const p=projects[key],card=el('article',null,'comparison-card');card.append(el('h4',p.title),el('p',p.direction,'eyebrow'));const figure=el('figure'),image=el('img'),caption=el('figcaption');image.loading='lazy';image.decoding='async';
 // A missing derived preview must not hide a picture whose original still opens.
 image.addEventListener('error',()=>{
  if(image.srcset&&image.currentSrc!==image.src&&!image.naturalWidth)image.removeAttribute('srcset');
 });
 image.sizes='auto, (max-width: 650px) 90vw, (max-width: 1200px) 42vw, 560px';image.width=640;image.height=640;figure.append(image,caption);card.append(figure);let index=0;const controls=el('div',null,'exploration-actions'),previous=el('button','←'),next=el('button','→'),counter=el('span'),open=el('button','Открыть этот ракурс');for(const button of [previous,next,open])button.type='button';previous.setAttribute('aria-label','Предыдущий ракурс: '+p.title);next.setAttribute('aria-label','Следующий ракурс: '+p.title);controls.append(previous,counter,next);
 // Only explicit frame changes need an announcement, not initial card creation.
 const announcement=el('p',null,'sr-only');announcement.setAttribute('role','status');announcement.setAttribute('aria-atomic','true');
 card.append(controls,open,announcement);const update=(announce=false)=>{const item=p.media[index];const src=item.poster||item.src;image.srcset=comparisonSrcset(src);image.src=src;image.alt=item.caption;caption.textContent=(item.type==='video'?'Постер видео. ':'')+item.caption;counter.textContent=`${index+1} / ${p.media.length}`;previous.disabled=next.disabled=p.media.length<2;if(announce)announcement.textContent=`${p.title}. Ракурс ${index+1} из ${p.media.length}. ${caption.textContent}`;};previous.addEventListener('click',()=>{index=(index+p.media.length-1)%p.media.length;update(true)});next.addEventListener('click',()=>{index=(index+1)%p.media.length;update(true)});open.addEventListener('click',()=>onOpen(key,mediaId(p.media[index]),open));update();card.append(el('p',technicalNotes(p)),el('p',p.attribution||p.type,'form-note'));for(const source of p.sources||[]){const link=el('a',source.label);link.href=source.url;link.target='_blank';link.rel='noopener noreferrer';card.append(link)}return card;}
 share.addEventListener('click',async()=>{const token=++revision;url.value=PUBLIC_SITE+selectionRoute(selected);const copied=await copyProjectLink(url.value,clipboard);if(token!==revision||!panel.open)return;status.textContent=copied?'Ссылка подборки скопирована.':'Автоматическое копирование недоступно. Скопируйте ссылку ниже.';fallback.hidden=copied;if(!copied&&document.activeElement===share){url.focus();url.select()}});
 reset.addEventListener('click',()=>{selected=[];writeRoute();renderSelection();checks.values().next().value.focus()});
 const routes=el('section',null,'exploration-routes');routes.append(el('h3','Тематические маршруты'),el('p','Редакционные подборки по общей теме, не новые направления и не хронология.','form-note'));panes.get('stories').append(routes);
 for(const route of thematicRoutes){const details=el('details'),heading=el('summary',`${route.title} · ${route.frames.length} ${countedNoun(route.frames.length,'кадр','кадра','кадров')} / ${new Set(route.frames.map(frame=>frame[0])).size} ${countedNoun(new Set(route.frames.map(frame=>frame[0])).size,'работа','работы','работ')}`);details.append(heading,el('p',route.description));const list=el('ol');for(const [key,id] of route.frames){const item=projects[key].media.find(media=>mediaId(media)===id),row=el('li'),link=el('a',projects[key].title+' · '+item.caption+(item.type==='video'?' Видео.':''));link.href=exactLink(key,id);link.addEventListener('click',event=>{if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault();onOpen(key,id,link)});row.append(link);list.append(row)}details.append(list);routes.append(details)}

 const close=el('button','Свернуть исследование');close.type='button';close.addEventListener('click',()=>{revision++;panel.open=false;summary.focus()});shell.append(close);
 // History replaces comparison controls; reveal only their replacement focus after native scroll restoration.
 function restoreSelection(ids){
  const active=document.activeElement,replaced=comparison.contains(active),copyField=active===url;
  const losingAction=(ids.length<2&&active===share)||(!ids.length&&[brief,reset,meeting].includes(active));
  selected=ids;renderSelection();showTask('selection');
  if(!replaced&&!copyField&&!losingAction)return;
  const target=copyField&&!share.disabled?share:(replaced&&comparisonTitle)||taskButtons.get('selection'),hash=location.hash;
  target.focus();
  document.defaultView?.requestAnimationFrame?.(()=>{if(document.activeElement===target&&location.hash===hash&&panel.open&&task==='selection')target.scrollIntoView({block:'nearest',behavior:'instant'})});
 }
 function sync(){const ids=selectionFromHash(location.hash);if(ids===null){revision++;if(!location.hash.startsWith('#project/')&&!location.hash.startsWith('#stories/'))pendingSelection=false;return}if(pendingSelection){pendingSelection=false;history.replaceState(history.state,'',selected.length?selectionRoute(selected):'#projects');return}panel.open=true;if(ids.join(',')!==selected.join(',')){restoreSelection(ids)}}
 function toggle(key,checked=!selected.includes(key)){if(!caseKeys.includes(key))return {ok:false,message:'Неизвестная работа.'};const next=checked?[...new Set([...selected,key])]:selected.filter(id=>id!==key);if(next.length>3){checks.get(key).checked=false;status.textContent='Можно выбрать не больше трёх работ. Уберите одну, чтобы добавить другую.';return {ok:false,message:status.textContent}}selected=next;writeRoute();renderSelection();return {ok:true,message:checked?'Работа добавлена в подборку.':'Работа убрана из подборки.'}}

 renderSelection();sync();if(location.hash.startsWith('#explore/'))panel.scrollIntoView?.({block:'start'});
 // Meeting exit restores the exact selection and a stable keyboard target after layout settles.
 if(new URLSearchParams(location.search||'').get('from')==='meeting'&&location.hash.startsWith('#explore/')){
  const restore=()=>{if(meeting.hidden)return;meeting.scrollIntoView?.({block:'center'});meeting.focus({preventScroll:true})};
  if(document.readyState==='complete')restore();else document.defaultView?.addEventListener('load',restore,{once:true});
  history.replaceState(history.state,'',(location.pathname||'index.html')+location.hash);
 }
 return {sync,toggle,getSelected:()=>[...selected],subscribe(fn){subscribers.add(fn);fn([...selected]);return ()=>subscribers.delete(fn)},showSelection(){const catalog=document.getElementById('all-projects');if(catalog)catalog.open=true;panel.open=true;showTask('selection',true);panel.scrollIntoView?.({block:'start'})}};
}
export {mountRelated} from './related-works.js?v=20261026-directions';
