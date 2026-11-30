// Local original-image inspection. Native scrolling/pinch remain untouched.
export function mountPhotoDetail({viewer,host,document}){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n};
 const controls=el('div');controls.className='photo-detail';controls.setAttribute('role','group');controls.setAttribute('aria-label','Детали фотографии');host.append(controls);
 const minus=el('button','−'),plus=el('button','Рассмотреть +'),fit=el('button','Вписать'),status=el('span'),pan=el('div');pan.className='photo-pan';status.setAttribute('role','status');status.setAttribute('aria-atomic','true');
 for(const b of [minus,plus,fit])b.type='button';minus.setAttribute('aria-label','Уменьшить фото');plus.setAttribute('aria-label','Увеличить фото');controls.append(plus,minus,fit,status,pan);
 let image=null,zoom=1,loadHandler=null,destroyed=false,point=null,layout=null;
 function apply(){
  const active=Boolean(image)&&zoom>1;viewer.classList.toggle('photo-detail-active',active);pan.hidden=!active;minus.disabled=fit.disabled=!active;plus.setAttribute('aria-disabled',String(zoom>=4));
  const message=active?`${Math.round(zoom*100)}% · от вписанного кадра`:'Фото целиком';if(status.textContent!==message)status.textContent=message;
  if(!image)return;
  if(!active){image.style.width='';image.style.height='';viewer.scrollLeft=viewer.scrollTop=0;return}
  const ratio=(image.naturalWidth||1)/(image.naturalHeight||1),w=viewer.offsetWidth||viewer.clientWidth||640,h=viewer.offsetHeight||viewer.clientHeight||440;
  const width=Math.min(w,h*ratio);image.style.width=`${width*zoom}px`;image.style.height=`${width/ratio*zoom}px`;
 }
 // Use the stable outer box above: scrollbars must not cause resize/zoom feedback.
 // Observe the viewer itself so rotation, responsive columns and viewport-height changes all refit.
 function layoutSize(){return [viewer.offsetWidth||viewer.clientWidth,viewer.offsetHeight||viewer.clientHeight]}
 function sameLayout(){const [w,h]=layoutSize();return layout?.[0]===w&&layout?.[1]===h}
 function rememberLayout(){layout=[...layoutSize(),viewer.scrollLeft,viewer.scrollTop]}
 function resize(){if(!destroyed&&image&&zoom>1&&viewer.clientWidth>0&&viewer.clientHeight>0&&!sameLayout()){apply();if(point)restorePoint(point);rememberLayout()}}
 // Layout can clamp scroll before the observer runs. Only genuine panning in a stable box updates the anchor.
 function scrolled(){
  if(destroyed||!image||zoom===1||!sameLayout()||(layout[2]===viewer.scrollLeft&&layout[3]===viewer.scrollTop))return;
  point=framePoint();rememberLayout();
 }
 viewer.addEventListener?.('scroll',scrolled,{passive:true});
 const window=document.defaultView,Observer=window?.ResizeObserver,observer=Observer?new Observer(resize):null;
 if(observer)observer.observe(viewer,{box:'border-box'});else window?.addEventListener('resize',resize);
 function focusWillDisappear(){const active=document.activeElement;return active===minus||active===fit||pan.contains(active)}
 // Convert the centre of the visible frame into image-relative coordinates.
 // Match the same point after changing size, allowing natural edge clamping.
 function framePoint(){
  const box=viewer.getBoundingClientRect?.(),photo=image.getBoundingClientRect?.();
  if(!box||!photo?.width||!photo.height)return null;
  const dx=box.left+viewer.clientLeft+viewer.clientWidth/2-photo.left;
  const dy=box.top+viewer.clientTop+viewer.clientHeight/2-photo.top;
  return {photo,dx,dy};
 }
 function restorePoint(before){
  const after=framePoint();
  if(!after)return;
  const fraction=n=>Math.max(0,Math.min(n,1));
  viewer.scrollLeft+=fraction(before.dx/before.photo.width)*after.photo.width-after.dx;
  viewer.scrollTop+=fraction(before.dy/before.photo.height)*after.photo.height-after.dy;
 }
 function setZoom(value){const previous=zoom;const next=Math.max(1,Math.min(4,value));if(next===previous)return;const before=image&&previous>1&&next>1?framePoint():null;zoom=next;if(zoom===1&&focusWillDisappear())plus.focus({preventScroll:true});apply();if(zoom>1&&previous===1){viewer.scrollLeft=Math.max(0,(viewer.scrollWidth-viewer.clientWidth)/2);viewer.scrollTop=Math.max(0,(viewer.scrollHeight-viewer.clientHeight)/2)}else if(before)restorePoint(before);point=zoom>1?framePoint():null;rememberLayout()}
 function move(x,y){viewer.scrollBy?.({left:x*80,top:y*80,behavior:'instant'});scrolled()}
 for(const [text,label,x,y] of [['←','Сдвинуть просмотр влево',-1,0],['↑','Сдвинуть просмотр вверх',0,-1],['↓','Сдвинуть просмотр вниз',0,1],['→','Сдвинуть просмотр вправо',1,0]]){const button=el('button',text);button.type='button';button.setAttribute('aria-label',label);button.addEventListener('click',()=>move(x,y));pan.append(button)}
 plus.addEventListener('click',()=>setZoom(zoom+0.5));minus.addEventListener('click',()=>setZoom(zoom-0.5));fit.addEventListener('click',()=>{setZoom(1);plus.focus({preventScroll:true})});
 function reset(){if(zoom===1)return false;setZoom(1);if(pan.contains(document.activeElement))plus.focus({preventScroll:true});return true}
 function setItem(media,item){if(image&&loadHandler)image.removeEventListener('load',loadHandler);zoom=1;image=item.type==='video'?null:media;if(!image&&controls.contains(document.activeElement))viewer.focus({preventScroll:true});else if(image&&focusWillDisappear())plus.focus({preventScroll:true});controls.hidden=!image;loadHandler=()=>{apply();if(point)restorePoint(point);rememberLayout()};image?.addEventListener('load',loadHandler);point=null;apply();rememberLayout()}
 function key(event){if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.isComposing)return false;if(event.key==='Escape'&&reset()){event.preventDefault();event.stopPropagation();return true}if(!image||!(viewer.contains(event.target)||controls.contains(event.target)))return false;const steps={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};if(zoom>1&&steps[event.key]){event.preventDefault();move(...steps[event.key]);return true}if(['+','=','-','0'].includes(event.key)){event.preventDefault();setZoom(event.key==='0'?1:zoom+(event.key==='-'?-0.5:0.5));return true}return false}
 return {setItem,key,reset,isZoomed:()=>zoom>1,destroy(){destroyed=true;viewer.removeEventListener?.('scroll',scrolled);observer?.disconnect();if(!observer)window?.removeEventListener('resize',resize);if(image&&loadHandler)image.removeEventListener('load',loadHandler);reset();controls.remove()}};
}
