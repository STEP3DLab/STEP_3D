import * as T from './vendor/three.module.min.js';
import {surroundings} from './surroundings.js';
import {makeCar} from './cars.js';
import {simulate,hit,presets,bounds} from './dynamics.js';
import {roadway,shadow,tracks} from './road.js';
import {icon} from './icons.js';
import {flatView} from './flat.js';

const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
const {cos,sin,min,max,abs,PI,hypot}=Math, clamp=(x,a,b)=>max(a,min(x,b));
const pressed=(button,v)=>button.setAttribute('aria-pressed',String(v));
const world=$('#world'),viewer=$('#viewer'),seek=$('#seek'),play=$('#play'),panel=$('#panel');
const rateValues=[1,.5,.25,2];
const names=['Выезд справа','Смена полосы','Два поворота'];
const stories=[
 'Жёлтое едет прямо, белое поворачивает направо из Новоспасского переулка.',
 'Жёлтое едет прямо, белое приближается из соседней полосы справа.',
 'Жёлтое поворачивает налево с улицы Гвоздева, белое — направо из Новоспасского переулка.'
];
const query=new URLSearchParams(location.search);
const startingMode=clamp(parseInt(query.get('scenario'))||1,1,3)-1;
const startingView=max(0,['overview','top','hit','damage'].indexOf(query.get('view')));
let initialFrame=true;
let mode=startingMode,view=startingView,exam=0,progress=.345,playing=false,rate=0,overlay=true,dirty=true;
let W=0,H=0,zoom=1,az=.88,elev=.65,model,topBox,params=presets.map(p=>({...p}));
let renderer,camera,persp,ortho,routes,cars,flat,city;
const scene=new T.Scene(),v=(...p)=>new T.Vector3(...p);
const labels=[$('#tag0'),$('#tag1')];
let toastT=0;
function hint(msg){
  clearTimeout(toastT);let h=$('#hint');h.textContent=msg;h.classList.add('visible');
  toastT=setTimeout(()=>h.classList.remove('visible'),2400);
}
function startScene(){
  const surface=document.createElement('canvas'),gl=surface.getContext('webgl2',{alpha:false,antialias:true,powerPreference:'high-performance'});
  world.appendChild(surface);
  if(!gl){
    flat=flatView(surface);view=1;
    $('#gesture').textContent='WebGL 2 недоступен. Сцена показана в виде интерактивной схемы сверху.';
    $('#note').textContent='Схема сверху · WebGL 2 недоступен · Траектории условны';
    all('[data-view="0"],[data-view="3"]').forEach(b=>b.hidden=true);
  }else{
    renderer=new T.WebGLRenderer({canvas:surface,context:gl,antialias:true});
    renderer.outputColorSpace=T.SRGBColorSpace;
    persp=new T.PerspectiveCamera(37,1,.05,220);
    ortho=new T.OrthographicCamera(-1,1,1,-1,.1,180);
    roadway(T,scene,renderer);city=surroundings(T,scene);
    cars=[makeCar(T,true),makeCar(T,false)];
    for(const car of cars){shadow(T,car);scene.add(car)}
    routes=tracks(T,scene);
    surface.addEventListener('webglcontextrestored',()=>{dirty=true});
  }
}
function resize(){
  W=world.clientWidth;H=world.clientHeight;
  if(renderer){
    renderer.setPixelRatio(min(devicePixelRatio||1,W<700?2:1.75,Math.sqrt(3300000/(W*H))));
    renderer.setSize(W,H,false);
  }else flat.resize(W,H);
  dirty=true;
}
function prepare(){
  model=simulate(mode,params[mode]);
  let x1=Infinity,x2=-Infinity,z1=Infinity,z2=-Infinity;
  for(let i=0;i<=80;i++)for(let b of model.sample(model.time(i/80))){
    x1=min(x1,b.x);x2=max(x2,b.x);z1=min(z1,b.z);z2=max(z2,b.z)
  }
  topBox={x:(x1+x2)/2,z:(z1+z2)/2,w:x2-x1+6.6,h:z2-z1+6.6};
  routes?.reset(model);
  ['yellow','white','angle'].forEach((id,i)=>{
    const el=$('#'+id); [el.min,el.max]=bounds[mode][i];el.value=params[mode][id];
    $('output[for="'+id+'"]').textContent=el.value+(i===2?'°':' км/ч');
  });
  const decimal=x=>x.toFixed(1).replace('.',',');
  $('#measure strong').textContent=decimal(model.normal)+' м/с · '+decimal(model.normal*3.6)+' км/ч';
  $('#story').textContent=stories[mode];
  if($('#compare').open)compare();
  all('[data-version]').forEach((b,i)=>pressed(b,i===mode));
  dirty=true;
}
function area(){
  let top=$('header').getBoundingClientRect().bottom+10;
  top=max(top,$('#versions').getBoundingClientRect().bottom+6);
  let bottom=$('#dock').getBoundingClientRect().top-10;
  if(W<570)bottom=min(bottom,$('#tools').getBoundingClientRect().top-3);
  const height=max(bottom-top,120);
  return {top,bottom,height,middle:(top+bottom)/2+height*.046};
}
function compose(state,zone){
  let aspect=W/H;
  if(view===1){
    const scale=max(topBox.w/(W*.85),topBox.h/(zone.height*.92))/zoom;
    camera=ortho;camera.left=-scale*W/2;camera.right=-camera.left;
    camera.top=scale*zone.middle;camera.bottom=-scale*(H-zone.middle);
    camera.up.set(0,0,-1);camera.position.set(topBox.x,21,topBox.z);camera.lookAt(topBox.x,0,topBox.z);
  }else{
    camera=persp;camera.aspect=aspect;
    const target=v((state[0].x+state[1].x)*.5,.7,(state[0].z+state[1].z)*.5);
    const yaw=(mode===2&&view!==3&&aspect<.85)?az-.61*clamp((-model.time(progress)-.28)/1.75,0,1):az;
    const dir=v(sin(yaw)*cos(elev),sin(elev),cos(yaw)*cos(elev));
    const right=v(cos(yaw),0,-sin(yaw)),up=v().crossVectors(dir,right);
    let tangent=Math.tan(camera.fov*PI/360);
    let distance=0;
    if(view===3){
      const car=state[exam];
      target.set(car.x,.76,car.z);
      distance=max(3.12/(tangent*aspect),(exam?2.16:1.75)*H/(tangent*zone.height));
    }else{
      const fw=W<570?.85:.71,fh=W<570?.79:.77;
      for(const b of state){
        const c=cos(b.a),s=sin(b.a);
        for(let x of [-2.32,2.32])for(let z of [-.93,.93])for(let y of [0,1.43]){
          const p=v(b.x+c*x+s*z,y,b.z-s*x+c*z).sub(target);
          distance=max(distance,p.dot(dir)+max(abs(p.dot(right))/(tangent*aspect*fw),abs(p.dot(up))*H/(tangent*zone.height*fh)));
        }
      }
      distance=max(distance,8.5);
      if(view===2){
        const q=clamp(1-abs(model.time(progress))/.46,0,1);
        target.lerp(v(hit.x,.72,hit.z),q*.83);
        distance=distance*(1-q)+q*max(4.5,2.2/(aspect*tangent),H*1.08/(zone.height*tangent));
      }
    }
    camera.setViewOffset(W,H,0,H*.5-zone.middle,W,H);
    const lensDistance=max(2.4,distance/zoom);
    camera.near=max(.07,lensDistance-54);
    camera.far=max(220,lensDistance+150);
    camera.position.copy(target).addScaledVector(dir,lensDistance);
    camera.lookAt(target);
  }
  const reach=view===1?25:camera.position.distanceTo(v((state[0].x+state[1].x)*.5,0,(state[0].z+state[1].z)*.5));
  scene.fog.near=reach+5;scene.fog.far=reach+84;
  for(const obj of city.children)if(obj.userData.blockSide)obj.visible=obj.userData.blockSide*camera.position.z<29;
  camera.updateProjectionMatrix();camera.updateMatrixWorld();
}
function screen(x,y,z){
  const pt=v(x,y,z).project(camera);
  return [(pt.x+1)*W/2,(1-pt.y)*H/2];
}
function markScene(state,time,zone){
  const roads=$('#streets');roads.hidden=view!==1||!overlay;
  if(!roads.hidden){
    const street=roads.children, top=zone.top+14, bottom=zone.bottom-14;
    const [x,y]=flat?flat.project(-4,-6.8):screen(-4,0,-6.8),wide=W>640;
    const ySide=clamp(y,top+36,bottom-36);
    const pos=[
     [wide?W*.112:W*.19,ySide],
     [wide?W*.86:W*.81,ySide],
     [clamp(x,.33*W,.66*W),top],
     [clamp(x,.33*W,.66*W),bottom]
    ];
    pos.forEach(([x,y],i)=>{street[i].style.transform='translate('+x+'px,'+y+'px) translate(-50%,-50%)'});
  }
  if(flat)return;
  const show=overlay&&view!==3;
  $('#labels').hidden=!show;
  if(!show)return;
  const pos=state.map(b=>screen(b.x,view===1?0:1.59,b.z));
  const lead=view===1?24:W<570?26:51;
  const rects=labels.map((el,i)=>{
    let [x,y]=pos[i];let w=el.offsetWidth,h=el.offsetHeight;
    return {el,x,y,w,h,top:y-lead-h,left:x-w/2};
  });
  let [a,b]=rects;
  if(abs(a.x-b.x)<a.w+5&&abs(a.y-b.y)<a.h+14)(a.y<b.y?a:b).top-=a.h+11;
  for(let r of rects){
    r.el.style.visibility=(view===1||view===2||r.top<zone.top-8||r.top>zone.bottom-20||r.left<4||r.left+r.w>W-4)?'hidden':'';
    r.el.style.setProperty('--leader',max(0,r.y-r.top-r.h-4)+'px');
    r.el.style.transform='translate('+r.left+'px,'+r.top+'px)';
  }
  const m=$('#mark');
  m.classList.toggle('mini',view===1);
  
  m.hidden=!(time>-.045&&time<.11);
  if(!m.hidden){
    const [x,y]=screen(hit.x,.9,hit.z);
    m.style.transform='translate('+x+'px,'+y+'px) translate(-50%,-50%)';
    m.style.opacity=min(1,(time+.045)*35,(.11-time)*18);
  }
}
function draw(){
  dirty=false;
  const time=model.time(view===3?1:progress),state=model.sample(time);
  const zone=area();
  if(renderer){
    for(let i=0;i<2;i++){
      const b=state[i],car=cars[i];
      car.position.set(b.x,0,b.z);car.rotation.y=b.a;
      car.userData.roll(b.d);
      car.userData.setDamage(clamp(time/.095,0,1));
      car.visible=view!==3||exam===i;
    }
    compose(state,zone);
    routes.update(time,overlay&&view!==3);
    renderer.render(scene,camera);
    markScene(state,time,zone);
  }else {flat.render(model,state,time,zone,view,zoom,overlay,topBox);markScene(state,time,zone)}
  updateTime(time);
}
function updateTime(time){
  seek.value=Math.round(progress*1000);
  $('#timeline').style.setProperty('--pos',progress*100+'%');
  $('#modelTime').textContent=(abs(time)<.005?'':time<0?'−':'+')+abs(time).toFixed(2).replace('.',',')+' с';
  all('[data-go]').forEach((btn,i)=>btn.classList.toggle('on',i===(abs(time)<.08?1:time<0?0:2)));
}
function pause(value=true){
  playing=!value;
  play.innerHTML=icon(playing?'pause':progress>=1?'restart':'play');
  play.setAttribute('aria-label',playing?'Пауза':'Воспроизвести');
  play.title=play.getAttribute('aria-label')+' (пробел)';
}
function setProgress(p){
  initialFrame=false;progress=clamp(p,0,1);dirty=true;pause();updateTime(model.time(progress));
}
function toggle(){
  if(view===3)changeView(flat?1:0);
  if(progress>=.999||initialFrame)progress=0;
  initialFrame=false;
  pause(playing);dirty=true;
}
function orientation(){
  zoom=1;
  if(view===3){az=model.sample(model.end)[exam].a+(exam?1.03:-.32);elev=exam?.33:.20}
  else if(view===2){az=1.28;elev=.91}
  else{az=mode===1?.59:.84;elev=.69}
  dirty=true;
}
function changeView(n,snap=true){
  view=n;
  if(view===2&&snap)setProgress(.5);
  if(view===3){pause();exam=0}
  viewer.classList.toggle('exam',view===3);
  all('[data-view]').forEach((b,i)=>pressed(b,i===view));
  pressed($('#inspectA'),!exam);pressed($('#inspectB'),exam);
  orientation();
}
function adjustZoom(factor){zoom=clamp(zoom*factor,.48,view===1?4:2.55);dirty=true}
function showPanel(kind){
  if(kind&&panel.dataset.kind===kind&&!panel.hidden)kind=null;
  viewer.classList.toggle('opened',!!kind);
  panel.hidden=!kind;panel.dataset.kind=kind||'';
  if(kind){
    pause();$('#params').hidden=kind!=='params';$('#about').hidden=kind!=='about';
    $('#panelTitle').textContent=kind==='params'?'Условия эксперимента':'О реконструкции';
    panel.scrollTop=0;$('#close').focus({preventScroll:true});
  }
}
function compare(){
  $('#compare tbody').innerHTML=params.map((p,i)=>{
    const normal=simulate(i,p).normal;
    return '<tr class="'+(mode===i?'sel':'')+'"><td>'+names[i]+'</td><td>'+p.angle+'°</td><td>'+normal.toFixed(1).replace('.',',')+' м/с</td></tr>';
  }).join('');
}
function downloadCSV(){
  const rows=[['Версия модели','Угол между осями (град)','Сближение (м/с)','Время (с)','Этап','Такси','X (м)','Z (м)','Курс (град)','Скорость (км/ч)','Vx (м/с)','Vz (м/с)','Угловая скорость (рад/с)']];
  const num=n=>n.toFixed(5).replace('.',',');
  params.forEach((p,i)=>{
    const sim=simulate(i,p);
    function save(t,bodies,phase){
      bodies.forEach((b,j)=>rows.push([names[i],p.angle,num(sim.normal),num(t),phase,j?'белое':'жёлтое',...[b.x-hit.x,b.z-hit.z,b.a*180/PI,hypot(b.vx,b.vz)*3.6,b.vx,b.vz,b.w].map(num)]))
    }
    for(let k=-Math.round(sim.pre*100);k<0;k++)save(k/100,sim.sample(k/100),'сближение');
    save(0,sim.incoming,'до импульса');save(0,sim.sample(0),'после импульса');
    for(let k=1;k/100<sim.end;k++)save(k/100,sim.sample(k/100),'торможение');
    save(sim.end,sim.sample(sim.end),'остановка');
  });
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob(['\uFEFF'+rows.map(row=>row.join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  a.download='taxi-model.csv';document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}
function wire(){
  all('[data-i]').forEach(b=>b.insertAdjacentHTML('afterbegin',icon(b.dataset.i)));
  all('[data-view]').forEach(btn=>btn.onclick=()=>changeView(+btn.dataset.view));
  all('[data-version]').forEach(btn=>btn.onclick=()=>{
    mode=+btn.dataset.version;prepare();
    if(view===3)changeView(0);
    if(progress>=.999){setProgress(.345);initialFrame=true}
    if(!playing&&view===0&&zoom===1)orientation();
    hint(stories[mode]);
  });
  all('[data-go]').forEach(b=>b.onclick=()=>setProgress(+b.dataset.go));
  seek.oninput=()=>setProgress(+seek.value/1000);play.onclick=toggle;
  $('#again').onclick=()=>{setProgress(0);pause(false)};
  $('#rate').onclick=()=>{rate=(rate+1)%rateValues.length;$('#rate').textContent=String(rateValues[rate]).replace('.',',')+'×'};
  $('#plus').onclick=()=>adjustZoom(1.2);$('#minus').onclick=()=>adjustZoom(1/1.2);
  $('#resetCam').onclick=()=>changeView(flat?1:0,false);
  $('#paths').onclick=e=>{overlay=!overlay;pressed(e.currentTarget,overlay);dirty=true};
  if(!document.fullscreenEnabled)$('#full').hidden=true;
  $('#full').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await viewer.requestFullscreen()}catch{hint('Полноэкранный режим недоступен в этом браузере')}};
  document.onfullscreenchange=()=>{resize();$('#full').title=document.fullscreenElement?'Выйти из полноэкранного режима':'На весь экран'};
  $('#settings').onclick=()=>showPanel('params');$('#info').onclick=()=>showPanel('about');
  $('#close').onclick=$('#shade').onclick=()=>showPanel(null);
  all('#params input').forEach(el=>el.oninput=()=>{params[mode][el.id]=+el.value;prepare();if(view===3)orientation()});
  $('#compare').ontoggle=()=>{if($('#compare').open)compare()};
  $('#csv').onclick=downloadCSV;
  $('#defaults').onclick=()=>{params[mode]={...presets[mode]};prepare()};
  $('#run').onclick=()=>{showPanel(null);if(view>1)changeView(flat?1:0);setProgress(0);toggle()};
  [$('#inspectA'),$('#inspectB')].forEach((el,i)=>el.onclick=()=>{
    exam=i;orientation();pressed($('#inspectA'),!exam);pressed($('#inspectB'),exam)
  });
  window.addEventListener('resize',resize);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});
  window.addEventListener('keydown',e=>{
    if(e.key==='Escape'){showPanel(null);return}
    if(e.target.matches('input,summary')||!panel.hidden)return;
    if(e.code==='Space'){e.preventDefault();toggle()}
    if(view===3)return;
    if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();setProgress(progress+(e.key==='ArrowRight'?.006:-.006))}
  });
  const ptr=new Map();let span=0;
  const gap=()=>{let [a,b]=[...ptr.values()];return hypot(a.x-b.x,a.y-b.y)};
  world.onpointerdown=e=>{
    if(!panel.hidden){showPanel(null);return}
    ptr.set(e.pointerId,{x:e.clientX,y:e.clientY});world.setPointerCapture(e.pointerId);
    if(ptr.size===2)span=gap();
  };
  world.onpointermove=e=>{
    if(!ptr.has(e.pointerId))return;
    const last=ptr.get(e.pointerId),x=e.clientX,y=e.clientY;
    ptr.set(e.pointerId,{x,y});
    if(ptr.size===2){let g=gap();if(span>0)adjustZoom(g/span);span=g}
    else if(!flat){
      if(view===1){changeView(0,false);elev=1.43;az=0}
      az-=(x-last.x)*.008;elev=clamp(elev+(y-last.y)*.007,.065,1.545);dirty=true;
    }
  };
  world.onlostpointercapture=world.onpointercancel=world.onpointerup=e=>ptr.delete(e.pointerId);
  world.addEventListener('wheel',e=>{e.preventDefault();adjustZoom(Math.exp(-clamp(e.deltaY,-150,150)*.0018))},{passive:false});
  world.ondblclick=()=>orientation();
}
let stamp=0;
function loop(now){
  if(playing){
    const elapsed=clamp(now-stamp,0,110);
    progress=min(1,progress+elapsed*rateValues[rate]/9500);dirty=true;
    if(progress>=1)pause();
  }
  stamp=now;
  if(dirty)draw();requestAnimationFrame(loop);
}
try{
  startScene();wire();prepare();changeView(view);resize();draw();
  $('#loading').remove();requestAnimationFrame(loop);
}catch(error){console.error(error);$('#loading').textContent='Не удалось открыть сцену. Обновите страницу или попробуйте другой браузер.'}
