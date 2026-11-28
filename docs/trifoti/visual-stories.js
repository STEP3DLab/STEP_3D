import {projects} from './project-data.js?v=20261026-directions';
import {mediaId,exactLink} from './exploration-data.js?v=20261026-directions';
import {thumbnailSource} from './media-utils.js?v=20261026-directions';

// Editorial views of existing assets. These are not production timelines.
export const visualStories=[
 {id:'bear-colours',title:'Медведь: два цветовых исполнения',key:'mascot',note:'Реальные фотографии с разным освещением и ракурсами. Это сопоставление исполнений, не конфигуратор заказа.',groups:[
  {label:'Белое исполнение',ids:['white-edition','white-front','white-side']},
  {label:'Красное исполнение',ids:['red-edition','red-profile','red-three-quarter','red-back','red-head']}]},
 {id:'object-model',title:'Восстановление: объект и модель',key:'restoration',note:'Объект на месте и проработка в модели. Ракурсы не совмещены; фотографии не обозначают последовательность «до / после».',groups:[
  {label:'Объект на месте',ids:['initial','loss-detail','result','result-detail']},
  {label:'Скульптурная модель',ids:['model-front','model-angle']}]},
 {id:'std-story',title:'Награды СТД: образ, серия, вручение',key:'stdAwards',note:'Три стороны одного проекта: обсуждение образа, готовые награды и церемония. На первом фото показана проработка у доски, а не сам процесс производства.',groups:[
  {label:'Рассказ в трёх фотографиях',ids:['design-process','award-series','award-ceremony'],labels:['Обсуждение образа и этапов работы','Готовая серия в мастерской','Вручение премии']}]},
 {id:'rto-story',title:'Кубок РТО: изделие и церемония',key:'rto-traveling-cup',note:'Кубок, команда первого обладателя и общий кадр Спартакиады РТО 2026 года. Общая фотография не обозначает состав одного театра.',groups:[
  {label:'Рассказ в трёх фотографиях',ids:['trophy','ceremony','winners'],labels:['Готовый кубок','Первый обладатель: «Ленком Марка Захарова»','Участники и победители Спартакиады']}]}
];
export function storyMedia(key,id){return projects[key]?.media.find(item=>mediaId(item)===id)}
const atlasSingles={
 'assets/projects/vmeste-prize/vmeste-prize.jpg':'assets/responsive/vmeste-prize/vmeste-prize-480.webp',
 'assets/projects/two-figure-composition/two-figure-composition.jpg':'assets/responsive/two-figure-composition/two-figure-composition-480.webp'
};
export function atlasPreview(key,item){
 return atlasSingles[item.src]||(projects[key].media.length<2?(item.poster||item.src):thumbnailSource(item));
}
export function atlasFrames(key='all',kind='all'){
 return Object.entries(projects).flatMap(([projectKey,project])=>project.media.map(item=>({key:projectKey,item})))
  .filter(frame=>(key==='all'||frame.key===key)&&(kind==='all'||(kind==='video')===(frame.item.type==='video')));
}
const storyWidths={
 'assets/projects/bear/white-front.webp':[480,800,1280],
 'assets/projects/bear/red-three-quarter.webp':[480,800,1280],
 'assets/projects/restoration/initial.webp':[480,800,960],
 'assets/projects/restoration/loss-detail.webp':[480,800,960],
 'assets/projects/restoration/result.webp':[480,800,960],
 'assets/projects/restoration/result-detail.webp':[480,800,960],
 'assets/projects/restoration/model-angle.webp':[480,800,1235],
 'assets/projects/std-awards/award-series.webp':[480,800,1536],
 'assets/projects/std-awards/award-ceremony.webp':[480,800,1536],
 'assets/projects/rto-traveling-cup/trophy.webp':[480,1152]
};
function storySrcset(src){
 const widths=storyWidths[src];if(!widths)return '';
 const stem=src.replace('/projects/','/responsive/').replace(/\.webp$/,'');
 return widths.map((w,i)=>`${i===widths.length-1?src:stem+'-'+w+'.webp'} ${w}w`).join(', ');
}
export function mountVisualStories({host,document,onOpen,part='all'}){
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
 const region=el('section',null,'visual-stories');region.setAttribute('aria-label',part==='atlas'?'Атлас кадров':'Визуальные истории');region.append(el('h3',part==='atlas'?'Все кадры портфолио':'Рассмотреть подробнее'));
 host.append(region);
 function disclosure(title,build){const details=el('details'),summary=el('summary',title),body=el('div',null,'visual-story-body');details.append(summary,body);let built=false;details.addEventListener('toggle',()=>{if(details.open&&!built){built=true;build(body)}});region.append(details);return details}
 function attribution(host,key){const project=projects[key];host.append(el('p',project.attribution||project.type,'form-note'));const sources=el('div',null,'visual-story-sources');for(const source of project.sources||[]){const link=el('a',source.label);link.href=source.url;link.target='_blank';link.rel='noopener noreferrer';sources.append(link)}host.append(sources)}
 function frameLink(key,item,text){const link=el('a',text,'visual-frame-link');link.href=exactLink(key,mediaId(item));link.addEventListener('click',event=>{if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault();onOpen(key,mediaId(item),link)});return link}
 function viewer(key,group,paired){const card=el('article',null,'visual-story-card');card.append(el('h4',group.label));const figure=el('figure'),image=el('img'),caption=el('figcaption');image.loading='lazy';image.decoding='async';
  // If a derived picture is missing, keep the story usable with its original.
  image.addEventListener('error',()=>{
   if(image.srcset&&image.currentSrc!==image.src&&!image.naturalWidth)image.removeAttribute('srcset');
  });
  image.sizes=paired?'auto, (max-width: 650px) 92vw, (max-width: 1240px) 45vw, 560px':'auto, (max-width: 920px) 92vw, 850px';image.width=640;image.height=640;figure.append(image,caption);card.append(figure);const controls=el('div',null,'exploration-actions'),previous=el('button','←'),next=el('button','→'),counter=el('span');previous.type=next.type='button';previous.setAttribute('aria-label','Предыдущий кадр: '+group.label);next.setAttribute('aria-label','Следующий кадр: '+group.label);counter.setAttribute('role','status');controls.append(previous,counter,next);card.append(controls);const opener=el('div');card.append(opener);let index=0;
  const update=()=>{const item=storyMedia(key,group.ids[index]);const src=item.poster||item.src;image.srcset=storySrcset(src);image.src=src;image.alt=item.caption;caption.textContent=(group.labels?.[index]?group.labels[index]+'. ':'')+item.caption;counter.textContent=`${index+1} / ${group.ids.length}`;opener.replaceChildren(frameLink(key,item,'Открыть этот кадр в галерее'));};
  previous.addEventListener('click',()=>{index=(index+group.ids.length-1)%group.ids.length;update()});next.addEventListener('click',()=>{index=(index+1)%group.ids.length;update()});update();return card;
 }
 if(part!=='atlas')for(const story of visualStories)disclosure(story.title,body=>{body.append(el('p',story.note,'form-note'));const grid=el('div',null,story.groups.length===2?'visual-story-grid':'visual-story-single');for(const group of story.groups)grid.append(viewer(story.key,group,story.groups.length===2));body.append(grid);attribution(body,story.key)});
 if(part!=='stories'){const atlas=disclosure(`Атлас: ${atlasFrames('all','photo').length} фото и ${atlasFrames('all','video').length} видео`,body=>{
  body.append(el('p','Миниатюры всех кадров: нажмите, чтобы открыть полный кадр с подписью. Видео показаны постерами и запускаются только в галерее по вашему нажатию.','form-note'));
  const filters=el('div',null,'visual-atlas-filters');const projectLabel=el('label','Работа'),projectSelect=el('select'),kindLabel=el('label','Тип материала'),kindSelect=el('select');
  for(const [value,text] of [['all','Все работы'],...Object.entries(projects).map(([key,p])=>[key,p.title])]){const option=el('option',text);option.value=value;projectSelect.append(option)}
  for(const [value,text] of [['all','Фото и видео'],['photo','Только фотографии'],['video','Только видео']]){const option=el('option',text);option.value=value;kindSelect.append(option)}
  projectSelect.value=kindSelect.value='all';projectLabel.append(projectSelect);kindLabel.append(kindSelect);filters.append(projectLabel,kindLabel);body.append(filters);const status=el('p',null,'form-note');status.setAttribute('role','status');const grid=el('div',null,'visual-atlas-grid');body.append(status,grid);
  function render(){const frames=atlasFrames(projectSelect.value,kindSelect.value);status.textContent=`Показано кадров: ${frames.length}.`;grid.replaceChildren();if(!frames.length){grid.append(el('p','Для этой работы нет материалов выбранного типа. Измените фильтр.'));return}for(const {key,item} of frames){const figure=el('figure'),link=frameLink(key,item,null),image=el('img'),caption=el('figcaption');const preview=atlasPreview(key,item),original=item.poster||(item.type==='video'?null:item.src);
   // Retry the source still, never the video itself, if the thumbnail is missing.
   if(original&&preview!==original)image.addEventListener('error',()=>{image.src=original},{once:true});
   image.src=preview;if(atlasSingles[item.src])image.className='atlas-full-frame';image.alt=item.caption;image.loading='lazy';image.decoding='async';image.width=320;image.height=240;link.append(image,el('span',(item.type==='video'?'Видео · ':'Фото · ')+projects[key].title));caption.textContent=item.caption;figure.append(link,caption,el('p',projects[key].attribution||projects[key].type,'form-note'));grid.append(figure)}}
  projectSelect.addEventListener('change',render);kindSelect.addEventListener('change',render);render();
 });
 if(part==='atlas')atlas.open=true;}
 return region;
}
