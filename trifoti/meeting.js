import {projects} from './project-data.js?v=20261026-directions';
import {selectionIds} from './exploration-data.js?v=20261026-directions';
import {createMediaSlot} from './portfolio-media.js?v=20261026-portfolio-tools';
import {galleryArrow} from './dialog-controls.js?v=20261022-gallery';
export function meetingFrames(ids){return selectionIds(ids.join(',')).flatMap(key=>projects[key].media.map((item,index)=>({key,item,index})))}
export function meetingRoute(hash){
 if(typeof hash!=='string'||hash.length>140)return {ids:[],index:0};
 const match=/^#show\/([a-zA-Z0-9,-]+)\/(\d{1,2})$/.exec(hash);if(!match)return {ids:[],index:0};
 const ids=selectionIds(match[1]),length=meetingFrames(ids).length;return {ids,index:Math.max(0,Math.min(Number(match[2]),length-1))};
}
export function meetingHash(ids,index=0){const safe=selectionIds(ids.join(',')),length=meetingFrames(safe).length;return safe.length?'#show/'+safe.join(',')+'/'+Math.max(0,Math.min(Number.isInteger(index)?index:0,length-1)):''}
export function initializeMeeting({document,window}){
 const get=id=>document.getElementById(id),player=get('meeting-player'),empty=get('meeting-empty'),loading=get('meeting-loading'),selection=get('meeting-selection'),skip=get('meeting-skip');
 if(!player||!empty||!loading||!selection||!skip)return null;
 const host=get('meeting-media'),status=get('meeting-media-status'),load=get('meeting-load'),select=get('meeting-case'),exit=get('meeting-exit');
 let ids=[],frames=[],index=0,loadState='idle';
 function loadAction(state,text,hidden=false){
  loadState=state;load.textContent=text;load.hidden=hidden;
  if(state==='video'||state==='loading'||state==='image')load.setAttribute('aria-disabled','true');else load.removeAttribute('aria-disabled');
 }
 const slot=createMediaSlot({document,host,status,
  onReady:()=>{if(loadState==='loading')loadAction('image','Изображение загружено')},
  onError:()=>{
   const active=document.activeElement,failedPlayer=active?.tagName==='VIDEO'&&host.contains(active);
   loadAction('retry','Повторить загрузку');
   if(failedPlayer)load.focus();
  }
 });
 function render(){
  const frame=frames[index];if(!frame)return;const p=projects[frame.key],item=frame.item;
  const active=document.activeElement,prev=get('meeting-prev'),next=get('meeting-next'),singleFrame=frames.length<2;
  // Disabling a focused button also removes focus, just like replacing media.
  const displaced=get('meeting-sources').contains?.(active)||host.contains?.(active)||active===load||(singleFrame&&(active===prev||active===next));
  get('meeting-title').textContent=p.title;get('meeting-direction').textContent=p.direction;
  get('meeting-caption').textContent=(item.type==='video'?'Постер видео. ':'')+item.caption;
  get('meeting-credit').textContent=(p.attribution||p.type)+(!p.attribution?' Персональные роли участников в этом кейсе не уточнены.':'');
  get('meeting-counter').textContent=`${index+1} / ${frames.length}`;get('meeting-case-link').href='cases/'+frame.key+'.html#media-'+item.src.split('/').pop().replace(/\.[^.]+$/,'');
  const sources=get('meeting-sources');sources.replaceChildren();for(const source of p.sources||[]){const li=document.createElement('li'),a=document.createElement('a');a.href=source.url;a.textContent=source.label;a.target='_blank';a.rel='noopener noreferrer';a.setAttribute('aria-label',source.label+' — новая вкладка');li.append(a);sources.append(li)}
  select.value=frame.key;prev.disabled=next.disabled=singleFrame;
  loadAction('idle','Показать управление видео',item.type!=='video');slot.show(item);
  exit.href='index.html?from=meeting#explore/'+ids.join(',');
  if(displaced)get('meeting-stage').focus({preventScroll:true});
 }
 function sync(){
  const route=meetingRoute(window.location.hash);
  if(ids.join(',')===route.ids.join(',')&&index===route.index&&frames.length)return;
  ids=route.ids;index=route.index;frames=meetingFrames(ids);
  const active=document.activeElement;
  const leavingPlayer=!frames.length&&(player.contains(active)||active===skip);
  const leavingEmpty=frames.length&&empty.contains(active);
  const leavingLoading=!frames.length&&loading.contains(active);
  exit.href=ids.length?'index.html?from=meeting#explore/'+ids.join(','):'index.html#projects';
  select.replaceChildren();for(const key of ids){const option=document.createElement('option');option.value=key;option.textContent=projects[key].title;select.append(option)}
  // render must see focused media before replacing it so it can restore focus.
  if(frames.length)render();else slot.clear();
  // Keep the static recovery links until the first render has succeeded.
  player.hidden=!frames.length;empty.hidden=!!frames.length;skip.hidden=!frames.length;
  loading.hidden=true;selection.hidden=false;
  if(leavingEmpty)get('meeting-stage').focus({preventScroll:true});
  else if(leavingPlayer||leavingLoading)exit.focus({preventScroll:true});
 }
 function go(next){if(!frames.length)return;const destination=(next+frames.length)%frames.length;if(destination===index)return;index=destination;window.history.replaceState(window.history.state,'',meetingHash(ids,index));render()}
 get('meeting-prev').addEventListener('click',()=>go(index-1));get('meeting-next').addEventListener('click',()=>go(index+1));
 select.addEventListener('change',()=>{const next=frames.findIndex(frame=>frame.key===select.value);if(next>=0)go(next)});
 load.addEventListener('click',()=>{
  const item=frames[index]?.item,video=item?.type==='video';
  if(!item||(loadState!=='retry'&&!(loadState==='idle'&&video)))return;
  loadAction(video?'video':'loading',video?'Управление видео открыто':'Загрузка изображения…');
  get('meeting-caption').textContent=(video?'Видео. ':'')+item.caption;
  const node=slot.show(item,{video});
  // The media comes before its trigger in Tab order. Enter the new native controls.
  if(video&&document.activeElement===load)node.focus();
 });
 document.addEventListener('keydown',event=>{
  if(event.defaultPrevented||event.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
  // Browser/assistive shortcuts, native controls and editable fields remain native.
  const native=event.target.isContentEditable||event.target.closest('video,audio,input,textarea,select,[contenteditable]:not([contenteditable="false"])');
  if(native)return;
  if(event.key==='Escape'){event.preventDefault();exit.click();return}
  if(player.hidden)return;const direction=galleryArrow(event);
  if(direction){event.preventDefault();go(index+direction)}else if(event.key==='Home'||event.key==='End'){event.preventDefault();go(event.key==='Home'?0:frames.length-1)}
 });
 get('meeting-skip').addEventListener('click',event=>{if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||player.hidden)return;event.preventDefault();const stage=get('meeting-stage'),header=document.querySelector('.meeting-top');stage.style.scrollMarginTop=(Math.ceil(header.getBoundingClientRect().height)+8)+'px';stage.focus({preventScroll:true});stage.scrollIntoView({block:'start'})});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)slot.pause()});window.addEventListener('pagehide',slot.pause);
 window.addEventListener('hashchange',sync);window.addEventListener('popstate',sync);sync();return {sync,go};
}
if(typeof document!=='undefined'&&typeof window!=='undefined')initializeMeeting({document,window});
