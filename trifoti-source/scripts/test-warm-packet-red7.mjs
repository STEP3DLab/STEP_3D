import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {projects} from '../../trifoti/warm/project-data.js';
import {packetSelection,packetURL} from '../../trifoti/warm/information-pack.js';
const read=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8');
test('the warm sharing packet accepts every case that the portfolio can pass to it',()=>{
 const href='trifoti/warm/information-pack.html', pack=read(href);
 const cards=[...pack.matchAll(/data-pack-case="([^"]+)">([\s\S]*?)<\/article>/g)];
 const choices=[...pack.matchAll(/data-pack-choice="([^"]+)"/g)].map(x=>x[1]);
 assert.equal(pack,read('docs/'+href));assert.deepEqual(new Set(choices),new Set(Object.keys(projects)));
 assert.deepEqual(cards.map(x=>x[1]),choices);assert.equal(choices.length,10);
 assert.match(pack,/Дизайн интерьеров · Скульптура · Сувениры и призы · Макетирование/);
 assert.match(pack,/<noscript><p>Без JavaScript здесь показаны все кейсы \(10\)/);
 for(const [,key,html] of cards){
  assert.match(html,new RegExp('href="https://step3dlab.github.io/STEP_3D/trifoti/warm/cases/'+key+'\\.html"'));
  assert.match(read('trifoti/warm/cases/'+key+'.html'),/<!doctype html>/i);
 }
 const red7=cards.find(x=>x[1]==='red7-panels')[2];
 assert(red7.includes(projects['red7-panels'].attribution));
 assert.deepEqual(packetSelection(new URL(packetURL(['red7-panels','mascot','stdAwards'])).hash,choices),['red7-panels','mascot','stdAwards']);
 assert(!read('trifoti/information-pack.html').includes('data-pack-case="red7-panels"'));
});
