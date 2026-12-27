import {analyzeSubmission} from './core.mjs?v=061';
const el=id=>document.getElementById(id);
const fmt=x=>x==null?'—':new Intl.NumberFormat('ru-RU',{maximumFractionDigits:4}).format(x);
const fmtResidual=n=>n>0&&n<.0001?'<0,0001':fmt(n);
const bytes=n=>n<1024?n+' Б':n<1048576?fmt(n/1024)+' КБ':fmt(n/1048576)+' МБ';
const fileIds=['scan','mesh','ref'];
const initialText={scan:'Выбрать скан',mesh:'Выбрать STL',ref:'Выбрать эталон'};
const selectIds=['scale','meshScale','refScale','tol','radius','aligned'];
const planes={XY:[0,1],XZ:[0,2],YZ:[1,2]};
const reducedMotion=()=>typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
let worker=null,report=null,generation=0,scanPlane='XY',covPlane='XY';
let builtIn={},exampleReady=false,quietRender=false,orbitYaw=.62,orbitPitch=-.38,orbitLayer='both',orbitDrag=null;
const selected=id=>el(id).files?.[0]??builtIn[id];
function clearExample(){builtIn={};exampleReady=false;quietRender=false;document.querySelector('.main').classList.remove('example-ready');el('exampleBanner').hidden=true}
function drawOrbit(){
 if(!report)return;
 const canvas=el('orbitPlot');if(typeof matchMedia==='function'){const mobile=matchMedia('(max-width:620px)').matches;const cw=mobile?600:820,ch=mobile?450:360;if(canvas.width!==cw||canvas.height!==ch){canvas.width=cw;canvas.height=ch}}const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height,mesh=report.mesh_preview??[],pts=report.preview,hasMesh=mesh.length>0;
 el('orbitCard').hidden=!pts.length; if(!pts.length)return;
 if(!hasMesh&&orbitLayer==='cad')orbitLayer='scan';
 for(const b of document.querySelectorAll('[data-layer]')){b.disabled=b.dataset.layer==='cad'&&!hasMesh;b.setAttribute('aria-pressed',String(b.dataset.layer===orbitLayer))}
 const mn=[...report.minimum],mx=[...report.maximum];
 for(const t of mesh)for(let i=0;i<9;i++){let k=i%3;mn[k]=Math.min(mn[k],t[i]);mx[k]=Math.max(mx[k],t[i])}
 const center=mn.map((q,i)=>(q+mx[i])/2),extent=Math.max(1e-12,Math.hypot(...mx.map((q,i)=>q-mn[i]))),k=Math.min(w,h)*.82/extent;
 const cy=Math.cos(orbitYaw),sy=Math.sin(orbitYaw),cp=Math.cos(orbitPitch),sp=Math.sin(orbitPitch);
 const project=p=>{let x=p[0]-center[0],y=p[1]-center[1],z=p[2]-center[2];let a=cy*x-sy*y,b=sy*x+cy*y;return[w/2+k*a,h/2-k*(cp*z-sp*b),cp*b+sp*z]};
 ctx.clearRect(0,0,w,h);ctx.fillStyle='#f3f6fa';ctx.fillRect(0,0,w,h);
 if(hasMesh&&orbitLayer!=='scan'){
  let tris=mesh.map(t=>[project(t.slice(0,3)),project(t.slice(3,6)),project(t.slice(6,9))]);tris.sort((a,b)=>a.reduce((v,p)=>v+p[2],0)-b.reduce((v,p)=>v+p[2],0));
  for(let t of tris){ctx.beginPath();ctx.moveTo(t[0][0],t[0][1]);ctx.lineTo(t[1][0],t[1][1]);ctx.lineTo(t[2][0],t[2][1]);ctx.lineTo(t[0][0],t[0][1]);if(ctx.fill){ctx.fillStyle=orbitLayer==='cad'?'#9aaec3':'#d6e0e9';ctx.fill()}ctx.strokeStyle=orbitLayer==='cad'?'#788da3':'#a2b3c4';ctx.lineWidth=.4;ctx.stroke()}
 }
 if(orbitLayer!=='cad'){
  const p=pts.map(q=>({v:project(q),d:q[3]})).sort((a,b)=>a.v[2]-b.v[2]);
  for(const q of p){ctx.fillStyle=q.d==null?'#2869a8':q.d<=report.comparison.threshold_mm?'#108978':'#ce4140';ctx.fillRect(q.v[0]-1.4,q.v[1]-1.4,2.8,2.8)}
 }
 text('orbitLegend',fmt(pts.length)+' точек и '+fmt(mesh.length)+' граней для визуализации. '+(report.comparison?'Зелёный ≤ '+fmt(report.comparison.threshold_mm)+' мм; красный — вне порога. ':'')+'Метрики по всем загруженным точкам. Вращайте модель.');
}
function orbitMove(y,p){orbitYaw+=y;orbitPitch=Math.max(-1.5,Math.min(1.5,orbitPitch+p));drawOrbit()}

const text=(id,value)=>{el(id).textContent=value};
function state(msg='',kind=''){el('status').className='status'+(kind?' '+kind:'');text('status',msg)}
function currentStep(step){
 for(const a of document.querySelectorAll('[data-step]')){
  if(a.dataset.step===step)a.setAttribute('aria-current','step');else a.removeAttribute('aria-current');
  a.dataset.complete=String((a.dataset.step==='files'&&!!selected('scan'))||(a.dataset.step==='settings'&&!!report));
  if(a.dataset.step==='results')a.setAttribute('aria-disabled',String(!report));
 }
}
function metric(label,value,emphasis){let card=document.createElement('div'),b=document.createElement('b'),s=document.createElement('span');card.className='metric';if(emphasis)card.dataset.emphasis=emphasis;b.textContent=value;s.textContent=label;card.append(b,s);return card}
function metrics(id,values){el(id).replaceChildren(...values.map(v=>metric(...v)))}
function setActivePlane(kind,p){
 const key=kind==='scan'?'plane':'covPlane';
 for(const b of document.querySelectorAll(kind==='scan'?'[data-plane]':'[data-cov-plane]'))b.setAttribute('aria-pressed',String(b.dataset[key]===p));
}
const safeAxis=(x,y)=>Number.isFinite(x)&&Number.isFinite(y)?Math.max(0,y-x):0;
function draw(canvas,points,min,max,plane,color){
 const [a,b]=planes[plane],ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
 ctx.clearRect(0,0,w,h);ctx.fillStyle='#fbfcfe';ctx.fillRect(0,0,w,h);
 // Use one physical scale for both axes; a line or point stays centered.
 const left=50,right=18,top=18,bottom=37,ww=w-left-right,hh=h-top-bottom,dx=safeAxis(min[a],max[a]),dy=safeAxis(min[b],max[b]);
 const k=Math.min(ww/Math.max(dx,1e-12),hh/Math.max(dy,1e-12)),rx=left+(ww-dx*k)/2,ry=top+(hh-dy*k)/2;
 ctx.strokeStyle='#e3eaf3';ctx.lineWidth=1;
 for(let j=0;j<=4;j++){let x=left+j*ww/4,y=top+j*hh/4;ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,top+hh);ctx.stroke();ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(left+ww,y);ctx.stroke()}
 ctx.strokeStyle='#becbdc';ctx.strokeRect(left,top,ww,hh);
 ctx.fillStyle='#65768b';ctx.font='11px sans-serif';ctx.textAlign='left';ctx.fillText(plane[0]+' '+fmt(min[a]),left, h-14);ctx.textAlign='right';ctx.fillText(fmt(max[a]),left+ww,h-14);ctx.textAlign='left';ctx.fillText(plane[1],8,top+11);ctx.fillText(fmt(max[b]),8,top+25);ctx.fillText(fmt(min[b]),8,top+hh);
 for(const p of points){ctx.fillStyle=color(p);let x=rx+(p[a]-min[a])*k,y=ry+(max[b]-p[b])*k;ctx.fillRect(x-1.6,y-1.6,3.2,3.2)}
}
function drawScan(){if(!report)return;let r=report,c=r.comparison;draw(el('plot'),r.preview,r.minimum,r.maximum,scanPlane,p=>p[3]==null?'#4374b5':p[3]<=c.threshold_mm?'#108978':'#c53c3a');text('plotLegend',scanPlane+' · Точек для экрана: '+fmt(r.preview.length)+'. Метрики по всем точкам. '+(c?'Зелёный: в пороге; красный: вне порога.':'Синий: точки скана.'));setActivePlane('scan',scanPlane)}
function drawCoverage(){const c=report?.site_coverage;if(!c||c.unique_sites==null)return;draw(el('coveragePlot'),c.preview,c.minimum,c.maximum,covPlane,p=>p[3]==='observed'?'#108978':p[3]==='boundary'?'#d1901a':'#c53c3a');text('coverageLegend',covPlane+' · Зелёный: найдены; красный: нет близкой точки; оранжевый: граница. '+'Точек на экране: '+fmt(c.preview.length)+'.');setActivePlane('coverage',covPlane)}
function renderCoverage(cov){
 el('coveragePanel').hidden=!cov;el('coverageMetrics').replaceChildren();text('coverageLegend','');
 if(!cov)return;
 if(cov.unique_sites==null){text('coverageText','Недостаточно данных: '+cov.reason+'. Частичный результат не используется.');el('coveragePlot').hidden=true;return}
 el('coveragePlot').hidden=false;
 metrics('coverageMetrics',[
 ['Уникальные точки',fmt(cov.unique_sites)],['Наблюдаемые',fmt(cov.detected)],
 ['Не найдены',fmt(cov.missing),cov.missing?'red':undefined],['На границе',fmt(cov.borderline)],
 ['Доля наблюдаемых',cov.fraction==null?fmt(cov.interval[0]*100)+'–'+fmt(cov.interval[1]*100)+'%':fmt(cov.fraction*100)+'%']]);
 text('coverageText','Радиус: '+fmt(cov.threshold_mm)+' мм. '+(cov.status==='UNKNOWN'?'У границы порога есть численно неопределённые точки; указана диагностическая вилка.':'Все заданные точки классифицированы.')+(cov.duplicate_sites?' Повторы эталона исключены: '+fmt(cov.duplicate_sites)+'.':''));
 drawCoverage()
}
function renderInsight(r){
 const root=el('insight');root.replaceChildren();let items=[];
 function bar(label,value,fraction,note,kind){const card=document.createElement('div'),head=document.createElement('div'),l=document.createElement('span'),v=document.createElement('strong'),meter=document.createElement('div'),fill=document.createElement('span'),foot=document.createElement('div');card.className='insight-item';card.dataset.kind=kind;head.className='insight-head';l.textContent=label;v.textContent=value;head.append(l,v);meter.className='meter';meter.setAttribute('aria-hidden','true');fill.style.width=Math.max(0,Math.min(100,fraction*100))+'%';meter.append(fill);foot.className='insight-foot';foot.textContent=note;card.append(head,meter,foot);return card}
 const c=r.comparison,cv=r.site_coverage;
 if(c)items.push(bar('Точки в пределах порога',fmt(c.within*100)+'%',c.within,'Скан → STL · порог '+fmt(c.threshold_mm)+' мм','distance'));
 if(cv&&cv.unique_sites!=null)items.push(bar('Наблюдаемые контрольные точки',cv.fraction==null?fmt(cv.interval[0]*100)+'–'+fmt(cv.interval[1]*100)+'%':fmt(cv.fraction*100)+'%',cv.interval[0],fmt(cv.detected)+' из '+fmt(cv.unique_sites)+' · '+fmt(cv.missing)+' не найдены','coverage'));
 root.hidden=!items.length;root.classList.toggle('one',items.length===1);root.replaceChildren(...items);
 if(c&&cv?.unique_sites!=null&&cv.missing>0){const note=document.createElement('div');note.className='insight-note';note.textContent='Близость к STL не означает полноту скана: '+'не найдено контрольных точек: '+fmt(cv.missing)+'. ';const a=document.createElement('a');a.href='#coveragePanel';a.textContent='Открыть карту';note.append(a);root.append(note)}
}
function renderRegistration(reg){
 el('registrationPanel').hidden=!reg;if(!reg)return;
 const ok=reg.status==='OK',s=el('regStatus');s.textContent=ok?'В пределах порога':reg.status==='FAIL'?'Вне порога':'На границе порога';
 s.className=ok?'reg-ok':'uncertain';
 metrics('regMetrics',[
 ['Расчётных реперов',fmt(reg.fit.count)],['Проверочных реперов',fmt(reg.check.count)],
 ['RMS расчёта',fmtResidual(reg.fit.rms)+' мм'],['Максимум проверки',fmtResidual(reg.check.max)+' мм']]);
 text('regInterpret',ok?'Жёсткое преобразование выполнено. Остатки расчётных и проверочных реперов в заданном пороге '+fmt(reg.threshold_mm)+' мм. Это не метрологическая аттестация; независимость соответствий не подтверждена.':'Совмещение не подтверждено по заданным точкам, сравнение со STL и эталонными точками не выполнялось. Порог '+fmt(reg.threshold_mm)+' мм. Показана исходная геометрия скана.');
 text('regResid',reg.fit.values.map(r=>'fit · '+r.id+': '+fmt(r.mm)+' мм').concat(reg.check.values.map(r=>'check · '+r.id+': '+fmt(r.mm)+' мм')).join('\n'))
}
function render(r,name){
 report=r;document.querySelector('.main').classList.add('has-result');scanPlane='XY';covPlane='XY';text('name',name);el('results').hidden=false;let data=[
 ['Точек',fmt(r.point_count)],['Дубликатов',fmt(r.duplicate_count)],['Габарит X',fmt(r.span[0])+' '+r.units],['Габарит Y / Z',fmt(r.span[1])+' / '+fmt(r.span[2])+' '+r.units]];
 if(r.comparison){let c=r.comparison;data.push(['RMS',fmt(c.rms)+' мм'],['P95',fmt(c.p95)+' мм'],['Максимум',fmt(c.max)+' мм'],['В пороге',fmt(c.within*100)+'%'])}
 renderRegistration(r.registration);renderInsight(r);metrics('metrics',data);orbitYaw=.62;orbitPitch=-.38;orbitLayer='both';drawOrbit();drawScan();
 text('interpret',r.source?.dataset==='GigaBot N46 v1'?'Суммарные отклонения измеренных точек от CAD STL после опубликованного оценочного совмещения. Контрольные точки — центры граней CAD, не независимый эталон и не процент всей поверхности.':r.source?.geometry_comparison_blocked?'Сравнение остановлено: остатки реперов не подтверждают совмещение. Диагностические сведения относятся к исходному скану.':r.comparison?'Односторонние расстояния до STL. Это диагностический показатель, не метрологически сертифицированный результат. Пропуски проверяются отдельно по эталонным точкам.':'Проверены структура и координаты скана. Без поверхности сравнения нельзя оценить отклонения от CAD.');
 const c=r.comparison;
 text('detail','Диапазон координат: '+r.minimum.map(fmt).join(' / ')+' … '+r.maximum.map(fmt).join(' / ')+' ('+r.units+'). '+(r.duplicate_count==null?'Дубликаты не вычислены из-за объема данных. ':'')+(c?'BVH: '+fmt(c.evaluated_pairs)+' из '+fmt(c.possible_pairs)+' возможных пар; '+fmt(c.node_visits)+' посещений узлов. Без скрытой выборки или частичного результата.':''));
 const provenance={schema:r.schema,source:r.source,units:r.units,comparison:r.comparison?{method:c.method,threshold_mm:c.threshold_mm,evaluated_pairs:c.evaluated_pairs,possible_pairs:c.possible_pairs,numerical_certification:c.numerical_certification}:null,registration:r.registration??null,physical_accuracy:r.physical_accuracy,competence:r.competence};
 text('provenance',JSON.stringify(provenance,null,2));renderCoverage(r.site_coverage);
 state('Анализ завершён.',r.source?.geometry_comparison_blocked?'warn':'done');currentStep('results');if(!quietRender)el('results').scrollIntoView({behavior:reducedMotion()?'auto':'smooth',block:'start'});quietRender=false;
}
function stop(){generation++;if(worker)worker.terminate();worker=null;el('run').disabled=false;el('cancel').disabled=true}
function busy(msg){state(msg,'busy');el('run').disabled=true;el('cancel').disabled=false}
function clearReport(){report=null;document.querySelector('.main').classList.remove('has-result');el('results').hidden=true;el('coveragePanel').hidden=true;el('registrationPanel').hidden=true}
function begin(data,name){stop();clearReport();busy('Идёт расчёт на устройстве…');let w;try{w=new Worker('./worker.js?v=061')}catch(e){fallback(data,name,generation);return}worker=w;w.onmessage=e=>{if(worker!==w)return;stop();if(e.data.error){state(e.data.error,'warn')}else render(e.data.report,name)};w.onerror=e=>{e.preventDefault();if(worker!==w)return;w.terminate();worker=null;fallback(data,name,generation)};w.postMessage(data)}
function syncFiles(){
 let n=0;
 for(const id of fileIds){const f=selected(id),card=document.querySelector('[data-file="'+id+'"]'),nm=document.querySelector('[data-name="'+id+'"]'),btn=document.querySelector('[data-clear="'+id+'"]'),upload=document.querySelector('[data-upload-text="'+id+'"]');if(f)n++;card.classList.toggle('selected',!!f);nm.textContent=f?f.name+' · '+bytes(f.size):'Файл не выбран';nm.classList.toggle('loaded',!!f);btn.hidden=!f;upload.textContent=f?'Заменить файл':initialText[id]}
 document.querySelector('.main').classList.toggle('has-input',!!selected('scan'));const reg=el('regFile').files?.[0];text('regFilename',reg?reg.name+' · '+bytes(reg.size):'Файл не выбран');text('regUploadText',reg?'Заменить реперы':'Выбрать реперы');el('regClear').hidden=!reg;const box=el('runCaption');box.replaceChildren();let strong=document.createElement('b'),sub=document.createElement('span');const scan=selected('scan'),mesh=selected('mesh'),ref=selected('ref');strong.textContent=!scan?'Добавьте скан':n===1?'Готов к диагностике скана':'Выбрано файлов: '+n;sub.textContent=!scan?'Выберите собственные файлы или готовый пример.':(mesh||ref)?'Проверьте единицы, пороги и совмещение.':'Без эталона будет выполнена проверка структуры облака.';box.append(strong,sub)
}
function changeInput(step='files'){stop();clearReport();syncFiles();state();currentStep(step)}
for(const id of fileIds)el(id).addEventListener('change',()=>{delete builtIn[id];if(id==='scan'||id==='mesh'){exampleReady=false;document.querySelector('.main').classList.remove('example-ready');el('exampleBanner').hidden=true;el('aligned').checked=false;el(id==='scan'?'scale':'meshScale').value=''}changeInput()});
for(const id of selectIds)el(id).addEventListener('change',()=>changeInput('settings'));el('regTol').addEventListener('change',()=>changeInput('settings'));el('regFile').addEventListener('change',()=>{if(el('regFile').files?.[0])el('aligned').checked=false;changeInput('settings')});el('regClear').onclick=()=>{el('regFile').value='';changeInput('settings')};
for(const b of document.querySelectorAll('[data-clear]'))b.addEventListener('click',()=>{el(b.dataset.clear).value='';delete builtIn[b.dataset.clear];if(b.dataset.clear==='scan'||b.dataset.clear==='mesh'){exampleReady=false;document.querySelector('.main').classList.remove('example-ready');el('exampleBanner').hidden=true;el('aligned').checked=false}changeInput()});
for(const a of document.querySelectorAll('[data-step]'))a.addEventListener('click',e=>{if(a.getAttribute('aria-disabled')==='true'){e.preventDefault();return}currentStep(a.dataset.step)});
for(const b of document.querySelectorAll('[data-plane]'))b.addEventListener('click',()=>{scanPlane=b.dataset.plane;drawScan()});
for(const b of document.querySelectorAll('[data-cov-plane]'))b.addEventListener('click',()=>{covPlane=b.dataset.covPlane;drawCoverage()});
el('newCheck').onclick=()=>{clearExample();stop();clearReport();for(const id of fileIds)el(id).value='';for(const id of ['scale','meshScale','refScale'])el(id).value='';el('tol').value='0.15';el('radius').value='0.15';el('aligned').checked=false;el('regFile').value='';el('regTol').value='0.1';el('regOptions').open=false;syncFiles();state();currentStep('files');el('inputCard').scrollIntoView({behavior:reducedMotion()?'auto':'smooth'})};
el('run').onclick=async()=>{stop();const gen=generation;clearReport();let scan=selected('scan'),mesh=selected('mesh'),ref=selected('ref'),reg=el('regFile').files[0],regTol=Number(el('regTol').value),scale=el('scale').value?Number(el('scale').value):null,meshScale=Number(el('meshScale').value),refScale=Number(el('refScale').value),tol=Number(el('tol').value),radius=Number(el('radius').value),aligned=el('aligned').checked;
 try{if(!scan)throw Error('Выберите облако точек.');if([scan,mesh,ref].some(f=>f&&f.size>67108864))throw Error('Ограничение 64 МБ на файл.');if((mesh||ref)&&((!aligned&&!reg)||!scale))throw Error('Подтвердите совмещение и единицы скана.');if(reg&&aligned)throw Error('Выберите один способ совмещения: реперы или готовое совмещение.');if(reg&&(!scale||reg.size>262144||!(regTol>=1e-6&&regTol<=1e6)))throw Error('Реперы: укажите единицы скана, порог от 0,000001 до 1 000 000 мм и файл до 256 КБ.');if(mesh&&(!meshScale||!Number.isFinite(tol)||tol<=0))throw Error('Укажите единицы STL и порог.');if(ref&&(!refScale||!Number.isFinite(radius)||radius<=0))throw Error('Укажите единицы эталонных точек и радиус.');
 busy('Читаю файлы…');let s=await scan.arrayBuffer(),m=mesh?await mesh.arrayBuffer():null,f=ref?await ref.arrayBuffer():null,g=reg?await reg.arrayBuffer():null;if(gen!==generation)return;begin({scan:s,scanName:scan.name,mesh:m,scale,meshScale,tol,ref:f,refName:ref?.name,refScale,radius,registration:g,regTol,aligned},scan.name+(mesh?' + '+mesh.name:'')+(ref?' + '+ref.name:'')+(reg?' + '+reg.name:''))}catch(e){if(gen!==generation)return;stop();state(e.message,'warn')}};
el('demo').onclick=()=>{clearExample();syncFiles();begin({demo:true,masked:false},'Синтетический пример · плоскость 40 × 20 мм · смещение 0,1 мм')};el('masked').onclick=()=>{clearExample();syncFiles();begin({demo:true,masked:true},'Синтетический пример · отсутствует часть плоскости')};el('large').onclick=()=>{clearExample();syncFiles();begin({demo:true,large:true},'Синтетический пример · 20 000 точек · 5 000 треугольников · порог 0,1 мм')};
el('regDemo').onclick=()=>{clearExample();syncFiles();begin({demo:true,registered:true},'Синтетический пример · 90° поворот и перенос · 4 расчётных и 2 проверочных репера')};el('cancel').onclick=()=>{stop();state('Расчёт отменён.')};
el('download').onclick=()=>{if(!report)return;const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='reverse-lab-report.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
el('print').onclick=()=>window.print();
async function fallback(data,name,gen){if(gen!==generation)return;busy('Расчёт в основном потоке…');await new Promise(r=>setTimeout(r,30));if(gen!==generation)return;try{if(!data.demo&&(data.scan.byteLength>16*1024*1024||(data.mesh&&data.mesh.byteLength>8*1024*1024)||(data.ref&&data.ref.byteLength>8*1024*1024)))throw Error('Фоновый вычислитель недоступен. Для крупных файлов откройте сайт в обычном браузере.');const r=await analyzeSubmission(data);if(gen!==generation)return;stop();render(r,name)}catch(e){if(gen!==generation)return;stop();state(e.message,'warn')}}
syncFiles();currentStep('files');
const examplesData={
 giga:{paths:['./example/gigabot-scan.ply','./example/gigabot-cad.stl','./example/gigabot-sites.ply'],title:'Тестовая деталь · GigaBot N46',description:'Реальная пластмассовая деталь высотой 100 мм. Ensenso N46 · 1 829 точек после пространственной обрезки, CAD STL · 512 треугольников. Совмещение по оценке авторов; центры граней CAD не являются независимыми измерениями.',source:'https://researchdata.tuwien.ac.at/records/7qe6e-wmw04',credit:'Источник · Bodur et al., TU Wien',meta:'./example/gigabot-source.json',tol:'1',radius:'3'},
 tless:{paths:['./example/tless19-scan.ply','./example/tless19-cad.stl'],title:'Промышленная деталь · T-LESS №19',description:'11 654 вершины реконструкции по реальным RGB-D измерениям Primesense; CAD из того же набора, 4 692 треугольника. Сопоставление в опубликованных системах координат, без подгонки. Не исходный сырой скан и не метрологический эталон.',source:'https://cmp.felk.cvut.cz/t-less/',credit:'Источник · Hodaň et al., WACV 2017',meta:'./example/source.json',tol:'1',radius:'3'}
};
async function loadRealExample(auto=false,key='giga'){
 stop();clearReport();clearExample();for(const id of fileIds)el(id).value='';el('regFile').value='';el('regOptions').open=false;syncFiles();const gen=generation;
 busy('Загружаю тестовую деталь…');
 try{
  const info=examplesData[key],paths=info.paths;
  const files=await Promise.all(paths.map(async path=>{const r=await fetch(path,{credentials:'same-origin'});if(!r.ok)throw Error('Не удалось загрузить тестовую деталь ('+r.status+').');return new File([await r.arrayBuffer()],path.split('/').pop())}));
  if(gen!==generation)return;
  builtIn={scan:files[0],mesh:files[1],ref:files[2]};document.querySelector('.shell').classList.remove('show-examples');el('examplesToggle').setAttribute('aria-expanded','false');text('exampleTitle',info.title);text('exampleDescription',info.description);text('exampleSource',info.credit);el('exampleSource').href=info.source;el('exampleScanLink').href=paths[0];el('exampleCADLink').href=paths[1];el('exampleMetaLink').href=info.meta;exampleReady=true;quietRender=auto;el('exampleBanner').hidden=false;document.querySelector('.main').classList.add('example-ready');el('scale').value='1';el('meshScale').value='1';el('tol').value=info.tol;el('radius').value=info.radius;el('refScale').value=files[2]?'1':'';el('aligned').checked=true;syncFiles();el('run').onclick();
 }catch(e){if(gen!==generation)return;stop();state(e.message+' Можно выбрать свои файлы.','warn')}
}
el('examplesToggle').onclick=()=>{const shell=document.querySelector('.shell'),open=el('examplesToggle').getAttribute('aria-expanded')!=='true';shell.classList.toggle('show-examples',open);el('examplesToggle').setAttribute('aria-expanded',String(open))};
el('realDemo').onclick=()=>loadRealExample(false,'giga');el('tlessDemo').onclick=()=>loadRealExample(false,'tless');
el('ownFiles').onclick=()=>el('newCheck').onclick();
for(const b of document.querySelectorAll('[data-layer]'))b.onclick=()=>{orbitLayer=b.dataset.layer;drawOrbit()};
el('orbitLeft').onclick=()=>orbitMove(-.25,0);el('orbitRight').onclick=()=>orbitMove(.25,0);el('orbitUp').onclick=()=>orbitMove(0,-.2);el('orbitDown').onclick=()=>orbitMove(0,.2);el('orbitReset').onclick=()=>{orbitYaw=.62;orbitPitch=-.38;drawOrbit()};
const orbitCanvas=el('orbitPlot');
orbitCanvas.addEventListener('pointerdown',e=>{orbitDrag=[e.clientX,e.clientY];orbitCanvas.setPointerCapture?.(e.pointerId)});
orbitCanvas.addEventListener('pointermove',e=>{if(orbitDrag){orbitMove((e.clientX-orbitDrag[0])*.009,(e.clientY-orbitDrag[1])*.009);orbitDrag=[e.clientX,e.clientY]}});
for(const event of ['pointerup','pointercancel','lostpointercapture'])orbitCanvas.addEventListener(event,()=>orbitDrag=null);
orbitCanvas.addEventListener('keydown',e=>{const d={ArrowLeft:[-.2,0],ArrowRight:[.2,0],ArrowUp:[0,-.2],ArrowDown:[0,.2]}[e.key];if(d){e.preventDefault();orbitMove(...d)}});
if(typeof location!=='undefined'&&typeof fetch==='function'&&new URLSearchParams(location.search).get('start')!=='empty')loadRealExample(true);
