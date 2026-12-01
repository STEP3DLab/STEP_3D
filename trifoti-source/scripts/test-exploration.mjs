import test from 'node:test';
import assert from 'node:assert/strict';
import {projects} from '../dist/project-data.js';
import {caseKeys,mediaId,mediaIndex,parseCaseRoute,selectionIds,selectionRoute,selectionFromHash,PUBLIC_SITE,exactLink,relatedWorks,thematicRoutes,technicalNotes,countedNoun} from '../dist/exploration-data.js';
import {createProjectNavigation,projectLink} from '../dist/project-navigation.js';
import {comparisonSrcset,mountExploration} from '../dist/exploration-panel.js';
for(const key of caseKeys)test('Exact routes round-trip every stable frame: '+key,()=>{const ids=projects[key].media.map(mediaId);assert.equal(new Set(ids).size,ids.length);for(const [index,id] of ids.entries()){assert.equal(mediaIndex(key,id),index);assert.deepEqual(parseCaseRoute(new URL(exactLink(key,id)).hash),{key,media:id});assert.equal(projectLink('https://private.example/?brief=secret',key,id),exactLink(key,id))}});
test('Legacy routes and invalid media safely resolve without accepting unknown cases',()=>{assert.deepEqual(parseCaseRoute('#project/mascot'),{key:'mascot',media:null});assert.deepEqual(parseCaseRoute('#project/mascot/media/unknown'),{key:'mascot',media:null});for(const hash of ['#project/__proto__','#project/constructor','#project/missing','#project/mascot/media/%3Cscript%3E','#project/mascot/extra','#project/mascot/media/'+ 'x'.repeat(200)])assert.equal(parseCaseRoute(hash),null)});
test('Selections bounded, unique, public-only and portable',()=>{assert.deepEqual(selectionIds('mascot,pink,pink,gesture,restoration,secret'),['mascot','pink','gesture']);for(const value of ['__proto__,constructor','%3Cscript%3E','x'.repeat(101)])assert.deepEqual(selectionIds(value),[]);assert.deepEqual(selectionFromHash(selectionRoute(['mascot','stdAwards','rto-traveling-cup'])),['mascot','stdAwards','rto-traveling-cup']);assert.equal(selectionFromHash('#contact'),null)});
test('Related map is explicit, complete, non-self and carries an explanation',()=>{assert.deepEqual(Object.keys(relatedWorks).sort(),caseKeys.slice().sort());for(const [key,items] of Object.entries(relatedWorks))for(const item of items){assert(caseKeys.includes(item.key));assert.notEqual(key,item.key);assert(item.reason.length>25)}});
test('All three themes point only to existing media, not invented stages',()=>{assert.deepEqual(thematicRoutes.map(r=>r.title),['Характер персонажа','Награда как объект','Внимание к форме']);for(const route of thematicRoutes){assert(route.frames.length>=3);for(const [key,id] of route.frames)assert(mediaIndex(key,id)>=0)}});
test('Comparison technology uses verified existing manufacturing text or explicit missing information',()=>{assert.equal(technicalNotes(projects.stdAwards),projects.stdAwards.sections[0].text);assert.equal(technicalNotes(projects['rto-traveling-cup']),projects['rto-traveling-cup'].sections[0].text);for(const key of ['mascot','pink','gesture','restoration'])assert.match(technicalNotes(projects[key]),/не уточнена/)});
function fixture(hash='#projects',clipboard){const all=[];const document={activeElement:null,createElement(tag){const node={tag,children:[],listeners:{},textContent:'',value:'',hidden:false,open:false,checked:false,disabled:false,append(...children){this.children.push(...children)},contains(node){return this===node||this.children.some(child=>child===node||child.contains?.(node))},replaceChildren(...children){if(document.activeElement!==this&&this.contains(document.activeElement))document.activeElement=null;this.children=children},setAttribute(key,value){this[key]=value},addEventListener(type,fn){this.listeners[type]=fn},focus(options){document.activeElement=this;this.focusOptions=options;this.focusCalls=(this.focusCalls||0)+1},select(){this.selected=true},scrollIntoView(options){this.scrolled=true;this.scrollOptions=options;this.scrollCalls=(this.scrollCalls||0)+1}};all.push(node);return node},createTextNode(text){return{textContent:text}}};const host=document.createElement('section'),location={hash};const history={entries:[],pushState(state,_,value){this.entries.push(value);location.hash=value},replaceState(state,_,value){if(this.entries.length)this.entries[this.entries.length-1]=value;location.hash=value}};const opened=[];const panel=mountExploration({host,document,location,history,clipboard,onOpen:(...args)=>opened.push(args)});const find=text=>all.find(n=>n.textContent===text);const choose=(key,value=true)=>{const check=all.find(n=>n.tag==='input'&&n.value===key);check.checked=value;check.listeners.change()};return{all,host,document,location,history,panel,find,choose,opened};}
test('Panel defaults closed; selection is opt-in and limited to three',()=>{const f=fixture();assert.equal(f.host.children[0].open,false);f.choose('mascot');assert.equal(f.find('Скопировать подборку').disabled,true);f.choose('pink');assert.equal(f.find('Скопировать подборку').disabled,false);f.choose('gesture');f.choose('stdAwards');assert.equal(f.location.hash,'#explore/mascot,pink,gesture');assert.equal(f.all.find(n=>n.value==='stdAwards').checked,false);assert.equal(f.history.entries.length,1)});
test('Fresh portable link opens panel and reconstructs comparison without storage',()=>{const f=fixture('#explore/mascot,pink');assert.equal(f.host.children[0].open,true);assert.equal(f.host.children[0].scrolled,true);assert.equal(f.all.filter(n=>n.tag==='input'&&n.checked).length,2);assert.equal(f.all.filter(n=>n.tag==='article').length,2);assert.equal(f.history.entries.length,0)});
test('Comparison controls are independent; video remains a labelled poster',()=>{const f=fixture('#explore/mascot,gesture');const images=f.all.filter(n=>n.tag==='img');const next=f.all.find(n=>n['aria-label']==='Следующий ракурс: '+projects.mascot.title);const original=images[1].src;next.listeners.click();assert.equal(images[0].src,projects.mascot.media[1].src);assert.equal(images[1].src,original);assert.equal(f.all.filter(n=>n.tag==='video').length,0);assert(f.all.some(n=>n.tag==='figcaption'&&n.textContent.startsWith('Постер видео.')));f.all.find(n=>n.textContent==='Открыть этот ракурс').listeners.click();assert.equal(f.opened[0][1],'white-side')});
test('Reset clears selection and focuses a surviving checkbox',()=>{const f=fixture('#explore/mascot,pink');f.find('Сбросить выбор').listeners.click();assert.equal(f.location.hash,'#projects');assert.equal(f.find('Скопировать подборку').disabled,true);assert.equal(f.document.activeElement.value,'stdAwards')});
test('Copy uses canonical public URL, failure offers selectable fallback',async()=>{let value;const f=fixture('#explore/mascot,pink',{async writeText(text){value=text;throw Error('denied')}});f.find('Скопировать подборку').focus();await f.find('Скопировать подборку').listeners.click();assert.equal(value,PUBLIC_SITE+'#explore/mascot,pink');assert.equal(f.document.activeElement.value,value);assert.equal(f.document.activeElement.selected,true)});
test('Pending copy cannot restore old selection or steal focus after reset/navigation/close',async()=>{for(const interrupt of ['reset','route','close']){let settle;const f=fixture('#explore/mascot,pink',{writeText(){return new Promise((_,reject)=>settle=()=>reject(Error('denied')))}});const pending=f.find('Скопировать подборку').listeners.click();if(interrupt==='reset')f.find('Сбросить выбор').listeners.click();if(interrupt==='route'){f.location.hash='#contact';f.panel.sync()}if(interrupt==='close'){f.host.children[0].open=false;f.host.children[0].listeners.toggle()}const focused=f.document.activeElement;settle();await pending;assert.equal(f.document.activeElement,focused)}});
test('Returning from gallery preserves comparison nodes and independent frame position',()=>{const f=fixture('#explore/mascot,pink');const images=f.all.filter(n=>n.tag==='img'),next=f.all.find(n=>n['aria-label']==='Следующий ракурс: '+projects.mascot.title);next.listeners.click();const count=f.all.length;f.location.hash='#project/mascot/media/white-side';f.panel.sync();f.location.hash='#explore/mascot,pink';f.panel.sync();assert.equal(f.all.length,count);assert.equal(images[0].src,projects.mascot.media[1].src)});
test('Same-case exact route changes render new frame once; slide replace keeps single gallery entry',()=>{const location={hash:'#projects'},entries=[{hash:'#projects',state:null}];let index=0;const opens=[];let closes=0;const history={get state(){return entries[index].state},pushState(state,_,hash){entries.splice(++index);entries.push({state,hash});location.hash=hash},replaceState(state,_,hash){entries[index]={state,hash};location.hash=hash},back(){if(index){location.hash=entries[--index].hash;nav.sync()}},forward(){if(index<entries.length-1){location.hash=entries[++index].hash;nav.sync()}}};const nav=createProjectNavigation({keys:caseKeys,location,history,onOpen:(...args)=>opens.push(args),onClose:()=>closes++});nav.open('mascot','red-head');assert.deepEqual(opens.at(-1),['mascot','red-head']);nav.frame('mascot','white-side');assert.equal(entries.length,2);nav.sync();assert.equal(opens.length,1);history.back();assert.equal(closes,1);history.forward();assert.deepEqual(opens.at(-1),['mascot','white-side']);history.pushState(null,'','#project/mascot/media/sketch');nav.sync();nav.sync();assert.deepEqual(opens.at(-1),['mascot','sketch']);assert.equal(opens.length,3)});

test('Russian counts use correct singular, few and plural forms including teens',()=>{for(const [n,expected] of [[1,'кадр'],[2,'кадра'],[3,'кадра'],[4,'кадра'],[5,'кадров'],[11,'кадров'],[12,'кадров'],[14,'кадров'],[21,'кадр'],[22,'кадра'],[25,'кадров']])assert.equal(countedNoun(n,'кадр','кадра','кадров'),expected)});

for(const moveFocus of [false,true])test(`Delayed selection fallback preserves newer focus (${moveFocus?'moved':'trigger retained'})`,async()=>{
 let reject;const f=fixture('#explore/mascot,pink',{writeText:()=>new Promise((_,r)=>reject=r)});const share=f.find('Скопировать подборку');share.focus();const pending=share.listeners.click();const other=f.find('Сбросить выбор');
 if(moveFocus)other.focus();reject(Error('Denied'));await pending;const url=f.all.find(n=>n.tag==='input'&&n.readOnly);
 assert.equal(f.all.find(n=>n.children.includes(url)).hidden,false);assert.equal(url.value,PUBLIC_SITE+'#explore/mascot,pink');assert.equal(f.document.activeElement,moveFocus?other:url);assert.equal(!!url.selected,!moveFocus);
});
test('Successful delayed selection copy never moves newer focus',async()=>{
 let resolve;const f=fixture('#explore/mascot,pink',{writeText:()=>new Promise(r=>resolve=r)});const share=f.find('Скопировать подборку');share.focus();const pending=share.listeners.click();const other=f.find('Сбросить выбор');other.focus();resolve();await pending;
 assert.equal(f.document.activeElement,other);assert(f.find('Ссылка подборки скопирована.'));
});

for(const control of ['previous','next','open'])for(const route of ['#explore/pink,gesture','#explore/pink','#explore/'])test(`History replacement restores removed comparison focus (${control}, ${route})`,()=>{
 const f=fixture('#explore/mascot,pink'),comparison=f.all.find(n=>n.className==='exploration-comparison');
 const button=control==='open'?f.find('Открыть этот ракурс'):f.all.find(n=>n['aria-label']===(control==='next'?'Следующий':'Предыдущий')+' ракурс: '+projects.mascot.title);
 button.focus();f.location.hash=route;f.panel.sync();
 const target=route==='#explore/pink,gesture'?comparison.children[0]:f.find('Подборка и сравнение');
 assert.equal(f.document.activeElement,target);assert(f.host.contains(target));assert(!comparison.contains(button));assert.equal(target.focusOptions,undefined,'Native focus may reveal the new context');
 if(route==='#explore/pink,gesture'){assert.equal(target.tag,'h3');assert.equal(target.textContent,'Сравнить две работы');assert.equal(target.tabIndex,-1)}
 const count=f.all.length,calls=target.focusCalls;f.panel.sync();assert.equal(f.all.length,count);assert.equal(target.focusCalls,calls,'Paired popstate/hashchange must not focus again');
 f.location.hash='#explore/mascot,pink';f.panel.sync();assert(f.host.contains(f.document.activeElement),'Forward history keeps a connected target');
});
test('History replacement never steals focus from controls that survive',()=>{
 for(const text of ['Скопировать подборку','Сбросить выбор','Подборка и сравнение','Исследовать работы · подборка, сравнение, маршруты']){
  const f=fixture('#explore/mascot,pink'),target=f.find(text);target.focus();f.location.hash='#explore/pink,gesture';f.panel.sync();assert.equal(f.document.activeElement,target);assert.equal(target.focusCalls,1);
 }
 const f=fixture('#explore/mascot,pink'),checkbox=f.all.find(n=>n.tag==='input'&&n.value==='mascot');checkbox.focus();f.location.hash='#explore/pink,gesture';f.panel.sync();assert.equal(f.document.activeElement,checkbox);assert.equal(checkbox.focusCalls,1);
 const outside=f.document.createElement('button');outside.focus();f.location.hash='#explore/mascot,gesture';f.panel.sync();assert.equal(f.document.activeElement,outside);assert.equal(outside.focusCalls,1);
});
test('Unchanged history preserves the focused comparison control and current frame',()=>{
 const f=fixture('#explore/mascot,pink'),next=f.all.find(n=>n['aria-label']==='Следующий ракурс: '+projects.mascot.title),image=f.all.find(n=>n.tag==='img');
 next.listeners.click();next.focus();const count=f.all.length;f.location.hash='#project/mascot/media/white-side';f.panel.sync();f.location.hash='#explore/mascot,pink';f.panel.sync();f.panel.sync();
 assert.equal(f.document.activeElement,next);assert.equal(next.focusCalls,1);assert.equal(f.all.length,count);assert.equal(image.src,projects.mascot.media[1].src);
});

for(const interrupt of ['none','focus','route','close','task'])test(`History reveal waits for restoration and respects newer intent (${interrupt})`,()=>{
 const f=fixture('#explore/mascot,pink'),frames=[];f.document.defaultView={requestAnimationFrame:fn=>frames.push(fn)};
 const next=f.all.find(n=>n['aria-label']==='Следующий ракурс: '+projects.mascot.title);next.focus();f.location.hash='#explore/pink,gesture';f.panel.sync();f.panel.sync();
 const target=f.document.activeElement;assert.equal(frames.length,1);assert.equal(target.scrolled,undefined);
 if(interrupt==='focus')f.find('Сбросить выбор').focus();
 if(interrupt==='route'){f.location.hash='#directions';f.panel.sync()}
 if(interrupt==='close')f.host.children[0].open=false;
 if(interrupt==='task')f.find('Визуальные истории').listeners.click();
 const focused=f.document.activeElement;frames[0]();assert.equal(f.document.activeElement,focused,'Delayed reveal must never refocus');
 assert.equal(!!target.scrolled,interrupt==='none');if(interrupt==='none')assert.deepEqual(target.scrollOptions,{block:'nearest',behavior:'instant'});
});

test('Comparison uses existing responsive candidates and clears them for unmatched photos and video posters',()=>{
 const f=fixture('#explore/restoration,gesture');
 const images=f.all.filter(n=>n.tag==='img'),initial=projects.restoration.media[0].src;
 assert.equal(images[0].src,initial);assert.match(images[0].sizes,/^auto, /);
 assert.equal(images[0].srcset,'assets/responsive/restoration/initial-480.webp 480w, assets/responsive/restoration/initial-800.webp 800w, '+initial+' 960w');
 assert.equal(images[1].srcset,'');
 assert.deepEqual(comparisonSrcset('assets/projects/vmeste-prize/vmeste-prize.jpg').split(' ').filter(s=>s.endsWith('w')||s.endsWith('w,')),['480w,','720w']);
 const previous=f.all.find(n=>n['aria-label']==='Предыдущий ракурс: '+projects.restoration.title);
 previous.listeners.click();assert.match(images[0].srcset,/result-detail-480/);
 for(let i=0;i<3;i++)previous.listeners.click();
 assert.equal(images[0].src,projects.restoration.media[2].src);assert.equal(images[0].srcset,'');
 f.all.find(n=>n.textContent==='Открыть этот ракурс').listeners.click();
 assert.deepEqual(f.opened[0].slice(0,2),['restoration','model-front']);
});

test('A failed comparison thumbnail retries its original once and leaves the next frame responsive',()=>{
 const f=fixture('#explore/restoration,vmeste-prize');
 const [a,b]=f.all.filter(n=>n.tag==='img');
 let removed=0;
 a.removeAttribute=key=>{assert.equal(key,'srcset');a.srcset='';removed++};
 a.currentSrc=a.src; a.listeners.error(); assert.equal(removed,0);
 a.currentSrc='https://example.test/initial-480.webp';a.naturalWidth=10;a.listeners.error();assert.equal(removed,0);
 a.naturalWidth=0; const alt=a.alt; a.listeners.error();a.listeners.error();
 assert.equal(a.src,projects.restoration.media[0].src);assert.equal(removed,1);assert.equal(a.alt,alt);assert(b.srcset);
 f.all.find(n=>n['aria-label']==='Следующий ракурс: '+projects.restoration.title).listeners.click();
 assert(a.srcset);assert.notEqual(a.alt,alt);
});

test('Comparison announces only the changed card, preserves focus and identifies video posters',()=>{
 const f=fixture('#explore/mascot,pink'),cards=f.all.filter(n=>n.tag==='article'&&n.className==='comparison-card');
 const live=cards.map(card=>card.children.find(n=>n.role==='status'));
 assert.equal(live.length,2);assert(live.every(node=>node['aria-atomic']==='true'&&node.className==='sr-only'&&!node.textContent));
 const next=f.all.find(n=>n['aria-label']==='Следующий ракурс: '+projects.mascot.title);
 const previous=f.all.find(n=>n['aria-label']==='Предыдущий ракурс: '+projects.mascot.title);
 next.focus();next.listeners.click();assert.equal(f.document.activeElement,next);
 assert.equal(live[0].textContent,projects.mascot.title+'. Ракурс 2 из '+projects.mascot.media.length+'. '+projects.mascot.media[1].caption);
 assert.equal(live[1].textContent,'');
 previous.listeners.click();previous.listeners.click();
 assert.match(live[0].textContent,/Постер видео/);assert.equal(live[1].textContent,'');
});
