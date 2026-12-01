import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const source=new URL('../warm/runtime/',import.meta.url);
const output=new URL('../../trifoti/warm/',import.meta.url);
const html=readFileSync(new URL('index.html',output),'utf8');
test('warm runtime has independent authoritative sources',()=>{
 for(const file of readdirSync(source).filter(f=>/\.(js|css)$/.test(f))) assert.equal(readFileSync(new URL(file,source),'utf8'),readFileSync(new URL(file,output),'utf8'),file);
});
test('warm bear has native playback without any eager video request',()=>{
 const video=html.match(/<video[^>]*id="bear-video"[^>]*>/)[0];
 assert.match(video,/\bcontrols\b/);assert.match(video,/preload="none"/);
 assert.match(html,/<div[^>]*id="bear-stage"[^>]*role="group"/);
 assert.doesNotMatch(html.match(/<div[^>]*id="bear-stage"[^>]*>/)[0],/aria-describedby/);
 for(const id of ['bear-keyboard-help','rotate-toggle','bear-reset']) assert.match(html.match(new RegExp('<[^>]*id="'+id+'"[^>]*>'))[0],/\bhidden\b/);
 const bear=readFileSync(new URL('bear-video.js',output),'utf8');
 assert.match(bear,/disclosures\.every\(node=>node\.open\)/);
 assert.match(bear,/video\.controls=false/);assert.match(bear,/video\.played/);
 assert.match(bear,/if\(restoreNativeFocus\)stage\.focus/);
 assert.match(html,/bear-recovery=20261130-native/);
});
test('warm meeting generator keeps the recovery and selection markup contracts',()=>{
 const meeting=readFileSync(new URL('meeting.html',output),'utf8');
 assert.match(meeting,/<section id="meeting-empty"><div id="meeting-loading"><h1>Открываем выбранные работы/);
 assert.match(meeting,/<div id="meeting-selection" hidden><h1>Какие работы показать\?/);
 const transforms=readFileSync(new URL('apply.py',source),'utf8');
 assert.match(transforms,/20261130-blue-recovery/);
 assert.match(meeting,/<script type="module" src="meeting\.js\?v=20261130-blue-recovery&amp;player=20261201">/);
});

test('RED7 covers use responsive derivatives only on the warm homepage',()=>{
 const m=readFileSync(new URL('../../docs/trifoti/warm/index.html',import.meta.url),'utf8');assert.equal(html,m);
 const origins=new Map([['ring-installed',1152],['copper-detail',1152],['finishing',1536]]);
 const pattern=/<img\b[^>]*\bsrc="photos\/red7\/(ring-installed|copper-detail|finishing)\.webp"[^>]*>/g;
 const matches=[...html.matchAll(pattern)];assert.equal(matches.length,6);
 for(const [tag,n] of matches){
  assert(tag.includes('sizes="auto, '));assert(tag.includes('loading="lazy"'));
  for(const w of [480,800,origins.get(n)]){
   const file=n+(w===origins.get(n)?'':'-'+w)+'.webp';
   assert(tag.includes('photos/red7/'+file+' '+w+'w'));
   if(w!==origins.get(n)){
    const a=readFileSync(new URL('photos/red7/'+file,output));
    const b=readFileSync(new URL('../../docs/trifoti/warm/photos/red7/'+file,import.meta.url));
    assert.deepEqual(a,b);assert(a.length<.83*readFileSync(new URL('photos/red7/'+n+'.webp',output)).length);
   }
  }
 }
 const caseHtml=readFileSync(new URL('cases/red7-panels.html',output),'utf8');
 const caseData=readFileSync(new URL('project-data.js',output),'utf8');
 for(const n of origins.keys()){
  assert(caseHtml.includes(n+'.webp'));assert(caseData.includes(n+'.webp'));
  assert(!caseHtml.includes(n+'-480.webp'));assert(!caseData.includes(n+'-480.webp'));
 }
});
