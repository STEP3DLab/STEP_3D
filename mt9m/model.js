'use strict';
let started=false;
window.loadScene=async function(){
 if(started)return;
 started=true;
 try{
 const res=await fetch('MT9M_2S.glb');
 if(!res.ok)throw Error('HTTP '+res.status);
 const raw=new Uint8Array(await res.arrayBuffer());
 const size=new DataView(raw.buffer).getUint32(12,true),offset=28+size;
const gltf=JSON.parse(new TextDecoder().decode(raw.slice(20,20+size)));
const view=$('view'),g=view.getContext('webgl2',{alpha:true,antialias:true});
 if(!g)throw Error('WebGL 2');
const vert='#version 300 es\n'+
'layout(location=0) in vec3 p; layout(location=1) in vec3 norm; uniform vec3 shift,sz,aim; uniform vec4 rot; uniform mat3 basis;uniform vec2 pixel;out vec3 N;out float h;vec3 turn(vec3 v){return v+2.0*cross(rot.xyz,cross(rot.xyz,v)+rot.w*v);}void main(){vec3 world=turn(p*sz)+shift;vec3 t=basis*(world-aim);gl_Position=vec4(t.xy*pixel,-t.z,1.0);N=basis*turn(norm/sz);h=world.y;}';
const frag=`#version 300 es
precision highp float;
in vec3 N; in float h;
uniform vec4 color;
uniform vec2 mr;
out vec4 outColor;
float bell(float v){float k=1.+v*v;return 1./(k*k);}
void main(){
 vec3 n=normalize(N);if(n.z<0.)n=-n;
 float m=mr.x,r=mr.y;
 vec3 refl=2.*n.z*n-vec3(0.,0.,1.);
 vec3 ink=pow(color.rgb,vec3(.4545));
 float rim=pow(1.-n.z,2.);
 float soft=.49+.24*n.y+.54*max(0.,dot(n,vec3(-.61,.58,.54)))+.2*max(0.,dot(n,vec3(.82,.3,.42)));
 float box=bell((refl.x+.78)/(.09+r*.52))*smoothstep(-.21,.38,refl.z);
 float strip=bell((refl.x+.42)/(.03+r*.16))*smoothstep(.0,.42,refl.z);
 float edge=bell((refl.x-.91)/(.048+r*.23))*(1.-smoothstep(-.22,.55,refl.z));
 float bar=bell((refl.y-.47)/(.094+.28*r))*smoothstep(-.5,.4,refl.z);
 float cap=smoothstep(.57,1.,refl.y);
 vec3 light=vec3(1.,.98,.96)*(box*1.42+strip*.61)+vec3(.53,.82,1.1)*(edge*1.9+bar*1.15+cap*1.1);
 vec3 c=mix(ink*soft,ink*(.38+.21*refl.y+.46*light),m)+light*(.117*(1.-r)+.06*rim)+vec3(.15,.26,.4)*rim;
 if(ink.b>ink.r*2.&&ink.r<.15)c*=vec3(.85,1.04,1.17);
 c*=.64+.36*smoothstep(-.015,.035,h);
 float a=color.a;
 if(a<.3){a=.055+rim*.40+light.b*.15;c+=vec3(.05,.13,.21);}
 else if(a<.7){c=vec3(.02,.72,.72)*(.74+.32*n.y)+light*.11;a=.59;}
 else if(a<.95){c=vec3(.12,.55,.63)+vec3(.28,.28,.27)*(-n.y)+light*.49+rim*.6;}
 outColor=vec4(clamp(c,0.,1.),a);
}`;
let pr=g.createProgram();
for(let [src,type] of [[vert,g.VERTEX_SHADER],[frag,g.FRAGMENT_SHADER]]){let s=g.createShader(type);g.shaderSource(s,src);g.compileShader(s);if(!g.getShaderParameter(s,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(s));g.attachShader(pr,s)}
g.linkProgram(pr);if(!g.getProgramParameter(pr,g.LINK_STATUS))throw Error(g.getProgramInfoLog(pr));g.useProgram(pr);
const u=Object.fromEntries(['shift','sz','aim','rot','basis','pixel','color','mr'].map(x=>[x,g.getUniformLocation(pr,x)]));
const arr=gltf.accessors.map(a=>{let v=gltf.bufferViews[a.bufferView];let C=({5126:Float32Array,5123:Uint16Array,5125:Uint32Array})[a.componentType];return new C(raw.buffer,offset+v.byteOffset,a.count*({SCALAR:1,VEC3:3,VEC4:4})[a.type])});
function fill(id,target){let b=g.createBuffer();g.bindBuffer(target,b);g.bufferData(target,arr[id],g.STATIC_DRAW)}
const meshes=gltf.meshes.map(m=>m.primitives.map(p=>{let vao=g.createVertexArray();g.bindVertexArray(vao);[p.attributes.POSITION,p.attributes.NORMAL].forEach((a,i)=>{fill(a,g.ARRAY_BUFFER);g.enableVertexAttribArray(i);g.vertexAttribPointer(i,3,g.FLOAT,false,0,0)});fill(p.indices,g.ELEMENT_ARRAY_BUFFER);let mat=gltf.materials[p.material],v=mat.pbrMetallicRoughness;return {vao,count:arr[p.indices].length,kind:gltf.accessors[p.indices].componentType,c:v.baseColorFactor,mr:[v.metallicFactor,v.roughnessFactor],name:mat.name}}));
const A=gltf.animations[0],nodes=gltf.nodes;
let tracks=A.channels.map(ch=>{let {input,output,interpolation}=A.samplers[ch.sampler],{node,path}=ch.target,x=arr[input],y=arr[output],n=y.length/x.length,d=nodes[node][path];return t=>{let i=0,k=x.length-1;while(i+1<k){let j=(i+k)>>1;if(x[j]<=t)i=j;else k=j}let w=interpolation==='STEP'?(t>=x[k]?1:0):Math.min(1,Math.max(0,(t-x[i])/(x[k]-x[i])));for(let z=0;z<n;z++)d[z]=y[n*i+z]*(1-w)+y[n*k+z]*w;if(n===4){let l=Math.hypot(...d);for(let a=0;a<4;a++)d[a]/=l}}});
const phases=[
  [0,3.8,'Устройство','Устройство камеры','Резиновое кольцо герметизирует стык корпуса и крышки. Через окно видно смесь.'],
  [6.65,7.86,'Откачка','Откачка воздуха','Насос откачивает воздух по шлангу. Стрелка показывает разницу с атмосферным давлением.'],
  [9.35,12.5,'Вспенивание','Рост пены','Пузырьки в силиконе расширяются и всплывают. Для пены в стакане оставляют запас места.'],
  [14.9,16.3,'Оседание','Пена оседает','Пузырьки лопаются, и уровень смеси снижается. Время зависит от состава силикона.'],
  [17,19.65,'Напуск','Напуск воздуха','Кран на шланге закрывают. Вентиль впускает воздух, пока давление не сравняется с атмосферным.']
];
let time=0,playing=false,az=-.38,el=.32,zoom=1,mode=null,prev=-10,dirty=true,last=performance.now(),focus=.182;
const initial=$('desc').textContent;
const hidePart=()=>$('part').hidden=true;
function ctrl(){
 $('run').querySelector('use').setAttribute('href',playing?'#pause':'#play');
 $('run').querySelector('span').textContent=playing?'Пауза':time>=24?'Повторить':time>0?'Продолжить':'Запустить цикл';
}
function go(t){time=t;dirty=true;mode=null;playing=false;ctrl();hidePart()}
for(let [i,c] of phases.entries()){
 let b=document.createElement('button');b.innerHTML='<b>0'+(i+1)+'</b>'+c[2];
 b.onclick=()=>{go(c[1]);if(i===2||i===3){az=-.14;el=.21}};
 $('jump').appendChild(b)
}
function update(){
 let i=phases.filter(x=>x[0]<=time).length-1;
 if(time===0)i=-1;
 if(i!==prev){
  prev=i;
  $('desc').textContent=i<0?initial:phases[i][4];
  $('status').textContent=i<0?'Рабочий цикл':phases[i][3];
  [...$('jump').children].forEach((b,j)=>b.setAttribute('aria-pressed',j===i))
 }
 $('seek').value=time;$('seek').style.setProperty('--progress',time/24*100+'%');
 let stamp=clock(time);if($('clock').dataset.now!==stamp){$('clock').dataset.now=stamp;$('clock').innerHTML=stamp+' <span>/ 0:24</span>'}
}
$('run').onclick=()=>{hidePart();if(!playing&&time>=24)time=0;if(!playing)mode=null;playing=!playing;last=performance.now();ctrl();dirty=true};
$('seek').oninput=e=>go(+e.target.value);
$('slice').onclick=()=>{hidePart();mode=$('slice').getAttribute('aria-pressed')!=='true';if(mode&&Math.cos(az)<.35){az=-.28;el=.23}dirty=true};
$('reset').onclick=()=>{hidePart();az=-.38;el=.32;zoom=1;mode=null;dirty=true};
$('shut').onclick=hidePart;
$('run').disabled=$('slice').disabled=false;
const details=[
 ['Вакуумметр','Показывает разницу давлений. При атмосферном давлении внутри камеры стрелка на нуле.',6,[-.085,.309,.016]],
 ['Игольчатый вентиль','Плавно впускает воздух в камеру после откачки. Стрелка вакуумметра возвращается к нулю.',8,[.085,.323,.002]],
 ['Запорный кран','Отделяет камеру от насоса. Кран закрывают перед выключением насоса.',10,[.158,.236,.006]],
 ['Насос ZenSen 2S','Одноступенчатый роторный насос откачивает воздух через шланг диаметром 10 мм. Производительность — 102 л/мин.',null,[.378,.112,.014]],
 ['Стальной корпус','Объём камеры — 8,7 л. Внутренний диаметр — 210 мм, высота — 250 мм, толщина стенки — 4,5 мм.',null,[0,.134,.109]],
 ['Акриловое окно','Через прозрачное окно в стальной крышке толщиной 5 мм можно следить за уровнем пены.',5,[.002,.274,.03]]
];
details.forEach(([name,copy],i)=>{
 const b=document.createElement('button');b.type='button';b.title=name;b.setAttribute('aria-label',name);
 b.onclick=()=>{
  if(!$('part').hidden&&$('partTitle').textContent===name)return hidePart();
  $('partTitle').textContent=name;$('partCopy').textContent=copy;$('part').hidden=false
 };
 $('spots').appendChild(b)
});
function marks(project,cut){
 const w=view.clientWidth,h=view.clientHeight;
 let used=[];
 [...$('spots').children].forEach((b,i)=>{
  let [, ,id,pos]=details[i],q=id===null?[0,0,0]:nodes[id].translation||[0,0,0];
  let [x,y]=project(pos.map((v,j)=>v+q[j]));
  b.hidden=playing||Math.cos(az)<.42||el<-.15||el>1.1||x<18||x>w-22||y<18||y>h-46||i===4&&cut||i===5&&el<.26||used.some(p=>Math.hypot(p[0]-x,p[1]-y)<38);
  if(!b.hidden){used.push([x,y]);b.style.left=x+'px';b.style.top=y+'px'}
 })
}
const base=$('ground'),ctx=base.getContext('2d');
function floor(project,w,h,d,m){
 if(base.width!==w||base.height!==h){base.width=w;base.height=h}
 ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w/d,h/d);
 if(el<.02)return;
 const blur=(p,rx,ry,opacity)=>{
  let [x,y]=project(p);
  ctx.save();ctx.translate(x,y);ctx.scale(rx*m,ry*m);
  let fill=ctx.createRadialGradient(0,0,.06,0,0,1);fill.addColorStop(0,'rgba(0,3,7,'+opacity+')');fill.addColorStop(.58,'rgba(0,3,7,'+opacity*.67+')');fill.addColorStop(1,'rgba(0,4,10,0)');
  ctx.fillStyle=fill;ctx.fillRect(-1,-1,2,2);ctx.restore()
 };
 let dy=Math.sin(el);
 blur([.17,0,-.01],.4,.09*dy+.025,.35);
 blur([0,0,0],.17,.169*dy+.006,.89);blur([0,0,0],.13,.13*dy+.003,.87);
 blur([.358,0,-.043],.2,.12*dy+.013,.88);
}
let pointers=new Map();function dist(){let [a,b]=[...pointers.values()];return Math.hypot(a[0]-b[0],a[1]-b[1])}
function scale(k){zoom=Math.min(3.1,Math.max(.63,zoom*k));dirty=true}
$('minus').onclick=()=>scale(.8);$('plus').onclick=()=>scale(1.25);
view.onwheel=e=>{e.preventDefault();scale(Math.exp(-e.deltaY*.0012))};
view.onpointerdown=e=>{hidePart();view.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY])};
view.onpointermove=e=>{let p=pointers.get(e.pointerId);if(!p)return;let old=pointers.size==2?dist():0;pointers.set(e.pointerId,[e.clientX,e.clientY]);if(old){scale(dist()/old)}else{az-=(e.clientX-p[0])*.009;el=Math.max(-1.48,Math.min(1.48,el+(e.clientY-p[1])*.009))}dirty=true};
view.onpointerup=view.onpointercancel=e=>pointers.delete(e.pointerId);
new ResizeObserver(()=>dirty=true).observe(view);
g.enable(g.DEPTH_TEST);g.depthFunc(g.LEQUAL);g.blendFuncSeparate(g.SRC_ALPHA,g.ONE_MINUS_SRC_ALPHA,g.ONE,g.ONE_MINUS_SRC_ALPHA);
const I=[1,1,1],zero=[0,0,0],q0=[0,0,0,1],seq=[...nodes.keys()].sort((a,b)=>(a===13?5:a===15?4:a===14?3:a>=16?2:1)-(b===13?5:b===15?4:b===14?3:b>=16?2:1));
function draw(){

 if(isMovie())return;
 update();
 for(let tr of tracks)tr(time);
 let cut=mode??(nodes[1].scale[0]<.5);$('slice').setAttribute('aria-pressed',cut);
 let d=Math.min(devicePixelRatio,2),w=Math.max(1,Math.round(view.clientWidth*d)),h=Math.max(1,Math.round(view.clientHeight*d));if(w!==view.width||h!==view.height){view.width=w;view.height=h}
 g.viewport(0,0,w,h);g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT);
 let ca=Math.cos(az),sa=Math.sin(az),cb=Math.cos(el),sb=Math.sin(el),small=innerWidth<=730||innerWidth<=820&&innerHeight>=innerWidth;
 const touch=small&&innerHeight>570;
 const open=nodes[4].translation[1];
 const m=Math.min(w/(touch?.725:.77),(h-(touch?48:50)*d)/(.448+open*1.48))*zoom*2;
 g.uniformMatrix3fv(u.basis,false,[ca,-sa*sb,sa*cb,0,cb,sb,-sa,-ca*sb,ca*cb]);g.uniform2f(u.pixel,m/w,m/h);let z=Math.max(0,Math.min(1,(zoom-1)/1.22));
 const ax=focus*(1-z),ay=.16+open*.62,az0=-.024*(1-z);
 const offx=touch?0:-.041*w,offy=touch?-20*d:-.031*h;
 const right=-offx*2/m,up=offy*2/m;
 g.uniform3f(u.aim,ax+ca*right-sa*sb*up,ay+cb*up,az0-sa*right-ca*sb*up);
 const project=([x,y,v])=>[(w*.5+offx+(ca*(x-ax)-sa*(v-az0))*m/2)/d,(h*.5+offy-(-sa*sb*(x-ax)+cb*(y-ay)-ca*sb*(v-az0))*m/2)/d];
 floor(project,w,h,d,m/2/d);
 marks(project,cut);

 for(let pass=0;pass<2;pass++){if(pass){g.enable(g.BLEND);g.enable(g.CULL_FACE);g.depthMask(false)}
 for(let i of seq){let n=nodes[i];if(i===1&&cut||i===2&&!cut||(!cut&&i>=16))continue;
 let S=i===1||i===2?I:n.scale||I;if(S[0]===0)continue;
 for(let p of meshes[n.mesh]){if((p.c[3]<1)!==!!pass)continue;
 g.uniform3fv(u.shift,n.translation||zero);g.uniform3fv(u.sz,S);g.uniform4fv(u.rot,n.rotation||q0);g.uniform4fv(u.color,p.c);g.uniform2fv(u.mr,p.mr);g.bindVertexArray(p.vao);g.drawElements(g.TRIANGLES,p.count,p.kind,0)}
 }}g.disable(g.CULL_FACE);g.disable(g.BLEND);g.depthMask(true)
}
function tick(t){
 if(!isMovie()&&!document.hidden){
  if(playing){
   time+=Math.min(.1,Math.max(0,(t-last)*.001));
   if(time>=24){time=24;playing=false;ctrl()}
   dirty=true
  }
  if(dirty){draw();dirty=false}
 }
 last=t;requestAnimationFrame(tick)
}
addEventListener('keydown',e=>{
 if(isMovie()||e.altKey||e.ctrlKey||e.metaKey)return;
 if(e.code==='Space'&&!e.target.closest('button,a,input')){e.preventDefault();$('run').click()}
 if(e.target!==view||!e.key.startsWith('Arrow'))return;
 e.preventDefault();
 if(e.key==='ArrowRight')az+=.13;if(e.key==='ArrowLeft')az-=.13;
 if(e.key==='ArrowUp')el=Math.min(1.48,el+.1);if(e.key==='ArrowDown')el=Math.max(-1.48,el-.1);
 dirty=true
});
addEventListener('modechange',()=>{if(isMovie()){playing=false;ctrl()}dirty=true});
view.addEventListener('webglcontextrestored',()=>location.reload());
ctrl();draw();$('msg').hidden=true;requestAnimationFrame(tick)
 }catch(err){
  console.warn(err);
  $('msg').hidden=false;
  $('msg').innerHTML='Не удалось открыть 3D-модель. <a href="#video">Смотреть видео</a><br><a href="MT9M_2S.glb" download>Скачать GLB</a>';
 }
}
if(!isMovie())window.loadScene();
