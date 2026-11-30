import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8');
test('blue gallery uses the same tested viewport-refitting photo inspection as the primary site',()=>{
 const module=read('trifoti/warm/gallery-photo-detail.js');
 assert.equal(module,read('trifoti/gallery-photo-detail.js'));
 assert.equal(module,read('docs/trifoti/warm/gallery-photo-detail.js'));
 assert.match(read('trifoti/warm/index.html'),/photo-viewport=20261130/);
 for (const folder of ['trifoti/','trifoti/warm/']){
  assert.match(read(folder+'app.js'),/gallery-photo-detail\.js\?[^'"]+&center=20261201/);
  assert.match(read(folder+'index.html'),/photo-center=20261201/);
 }
});
