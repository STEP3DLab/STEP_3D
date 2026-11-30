// Reveal the decorative background only after its mask is usable.
// The real portrait is the fallback while loading, with no JS, or on error.
export function mountPortraitMask({document,window}){
 const portrait=document.querySelector('.team-card[aria-labelledby="team-fedor"] .team-portrait');
 if(!portrait||!window.CSS?.supports?.('mask-mode','luminance')||
    !window.IntersectionObserver||!window.Image?.prototype.decode)return;
 const observer=new window.IntersectionObserver(entries=>{
  if(!entries.some(entry=>entry.isIntersecting))return;
  observer.disconnect();
  const mask=new window.Image();
  mask.crossOrigin='anonymous';
  mask.src=new URL('./assets/team/fedor-background-mask-lossless-20261111.svg',import.meta.url).href;
  mask.decode().then(()=>portrait.classList.add('portrait-mask-ready'),()=>{});
 },{rootMargin:'650px 0px'});
 observer.observe(portrait);
}
if(typeof document!=='undefined')mountPortraitMask({document,window});
