'use strict';
const $=id=>document.getElementById(id);
const clock=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
const movie=$('movie');
const isMovie=()=>location.hash==='#video';
const chapters=[
  [0,'Установка MT9M/2S'],[5,'Устройство камеры'],[15,'Загрузка силикона'],
  [20,'Откачка воздуха'],[30,'Выход пузырьков'],[46.25,'Отключение насоса'],[50,'Напуск воздуха']
];
const mobile=matchMedia('(max-width: 720px)').matches||navigator.connection?.saveData;
const mediaURL=mobile?'MT9M_720p.mp4':'MT9M_1080p.mp4';
if(mobile){const link=document.querySelector('.playlist a');link.href=mediaURL;link.textContent='Скачать видео HD'}
let requestedTime=0,localMedia;
async function jumpVideo(t){
 requestedTime=t;
 movie.play().catch(()=>{});
 if(innerWidth<900)movie.scrollIntoView({block:'nearest'});
 if(movie.readyState<1){movie.addEventListener('loadedmetadata',()=>jumpVideo(requestedTime),{once:true});return}
 // Some embedded browsers and mirrors ignore range requests.
 if(t>0&&(!movie.seekable.length||movie.seekable.end(movie.seekable.length-1)+.1<t)&&!movie.src.startsWith('blob:')){
  try{
   localMedia??=fetch(mediaURL).then(r=>{if(!r.ok)throw Error('HTTP '+r.status);return r.blob()}).then(b=>URL.createObjectURL(b));
   const url=await localMedia;
   if(!isMovie()||requestedTime!==t)return;
   movie.src=url;
   movie.addEventListener('loadedmetadata',()=>{movie.currentTime=requestedTime;if(isMovie())movie.play().catch(()=>{})},{once:true});
   movie.load();return;
  }catch{localMedia=null}
 }
 movie.currentTime=t;
}
for(const [start,title] of chapters){
  const btn=document.createElement('button');
  btn.innerHTML='<small>'+clock(start)+'</small>'+title;
  btn.onclick=()=>jumpVideo(start);
  $('chapters').append(btn);
}
function highlight(){
 const ix=chapters.filter(c=>c[0]<=movie.currentTime+.01).length-1;
 [...$('chapters').children].forEach((btn,i)=>i===ix?btn.setAttribute('aria-current','step'):btn.removeAttribute('aria-current'));
}
movie.ontimeupdate=highlight;highlight();
function menu(show){$('menu').hidden=!show;$('save').setAttribute('aria-expanded',show)}
$('save').onclick=()=>menu($('menu').hidden);
document.addEventListener('click',e=>{if(!e.target.closest('#save'))menu(false)});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){menu(false);$('part').hidden=true;if($('lab').classList.contains('expanded'))expand(false)}});
function expand(open){
 $('lab').classList.toggle('expanded',open);
 document.body.style.overflow=open?'hidden':'';
 $('expand').querySelector('use').setAttribute('href',open?'#closeI':'#expandI');
 $('expand').title=open?'Свернуть':'На весь экран';
 $('expand').setAttribute('aria-label',$('expand').title);
}
$('expand').onclick=()=>expand(!$('lab').classList.contains('expanded'));
function page(){
 let video=isMovie();
 expand(false);$('lab').hidden=video;$('cinema').hidden=!video;
 for(const id of ['tab3d','tabVideo']){
   if((id==='tabVideo')===video)$(id).setAttribute('aria-current','page');
   else $(id).removeAttribute('aria-current');
 }
 if(video){
   if(!movie.getAttribute('src'))movie.src=mediaURL;
   movie.preload='metadata';
 }else{movie.pause();window.loadScene?.()}
 window.dispatchEvent(new Event('modechange'));
}
$('tabVideo').addEventListener('click',()=>{
 if(!movie.getAttribute('src'))movie.src=mediaURL;
 if(!isMovie())movie.play().catch(()=>{});
});
addEventListener('hashchange',page);
page();
