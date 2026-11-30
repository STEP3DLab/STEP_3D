import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const read=(path)=>readFileSync(new URL('../../'+path,import.meta.url));
const points=rule=>new Set(rule.match(/unicode-range:([^}]+)/)[1].split(',').flatMap(part=>{
 const [start,end]=part.slice(2).split('-').map(n=>Number.parseInt(n,16));
 return Array.from({length:(end??start)-start+1},(_,i)=>start+i);
}));

test('The Unbounded home font uses exactly one common fragment and keeps the original fallback',()=>{
 for(const dir of ['trifoti/','trifoti/warm/']){
  const css=read(dir+'style.css').toString('utf8');
  const html=read(dir+'index.html').toString('utf8');
  const faces=[...css.matchAll(/@font-face\{font-family:Unbounded;[^}]+\}/g)].map(m=>m[0]);
  assert.equal(faces.length,2);
  assert.match(faces[0],/\/unbounded\.woff2'\) format\('woff2'\);font-weight:200 900;font-display:swap/);
  assert.match(faces[1],/\/trifoti-display\.woff2'\) format\('woff2'\);font-weight:200 900;font-display:swap/);
  const full=points(faces[0]),common=points(faces[1]);assert.equal(common.size,476);assert.equal(full.size,662);
  assert([...full].every(c=>!common.has(c)));
  for(const c of 'ТРИФОТИAB2026Ёё«»—₽')assert(common.has(c.codePointAt(0)),c);
  assert(full.has('Ā'.codePointAt(0)));
  assert.match(html,/style\.css\?[^"]*font=20261130-common/);
 }
 const payload=read('trifoti/assets/fonts/trifoti-display.woff2');
 assert.equal(payload.subarray(0,4).toString(),'wOF2');
 assert.equal(payload.length,108904);
 assert.equal(createHash('sha256').update(payload).digest('hex'),'68a150ca1f5f74744961691826d312189748fc70aa7d65c06978afadcdc5028e');
 for(const prefix of ['docs/trifoti/','trifoti-source/dist/'])assert.deepEqual(read(prefix+'assets/fonts/trifoti-display.woff2'),payload);
});
