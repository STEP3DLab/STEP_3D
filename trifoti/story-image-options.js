// Existing full-frame image derivatives only. The original URL remains a separate action.
const root='/STEP_3D/trifoti/assets/';
const widths={
 "bear/red-three-quarter.webp": [
  480,
  800,
  1280
 ],
 "bear/white-front.webp": [
  480,
  800,
  1280
 ],
 "character/pink-front.webp": [
  480,
  800,
  960
 ],
 "feather-award/feather-front.jpg": [
  480,
  800,
  1280
 ],
 "restoration/initial.webp": [
  480,
  800,
  960
 ],
 "restoration/loss-detail.webp": [
  480,
  800,
  960
 ],
 "restoration/model-angle.webp": [
  480,
  800,
  1235
 ],
 "restoration/result.webp": [
  480,
  800,
  960
 ],
 "restoration/result-detail.webp": [
  480,
  800,
  960
 ],
 "rto-traveling-cup/trophy.webp": [
  480,
  1152
 ],
 "std-awards/award-ceremony.webp": [
  480,
  800,
  1536
 ],
 "std-awards/award-series.webp": [
  480,
  800,
  1536
 ],
 "two-figure-composition/two-figure-composition.jpg": [
  480,
  800,
  1280
 ],
 "vmeste-prize/vmeste-prize.jpg": [
  480,
  720
 ]
};
export function storyImageOptions(source){
 const prefix=source.startsWith(root+'projects/')?root+'projects/':source.startsWith('assets/projects/')?'assets/projects/':'';
 if(!prefix)return {};
 const key=source.slice(prefix.length),candidates=widths[key];
 if(!Array.isArray(candidates))return {};
 const stem=key.replace(/\.[^.]+$/,'');
 const srcset=candidates.map((width,i)=>`${i===candidates.length-1?source:root+'responsive/'+stem+'-'+width+'.webp'} ${width}w`).join(', ');
 return {srcset,sizes:'(max-width:500px) calc(100vw - 30px), (max-width:932px) calc(100vw - 74px), 858px'};
}
