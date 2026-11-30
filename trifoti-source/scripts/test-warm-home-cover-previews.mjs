import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync,readFileSync} from 'node:fs';
const root=new URL('../../',import.meta.url);
const read=path=>readFileSync(new URL(path,root),'utf8');

test('Blue home reuses established image derivatives without replacing originals or case links',()=>{
 const html=read('trifoti/warm/index.html');
 assert.equal(html,read('docs/trifoti/warm/index.html'));
 const images=[...html.matchAll(/<img src="([^"]+)" srcset="([^"]+)" sizes="auto, \(max-width: 650px\) 92vw, 760px"[^>]+>/g)];
 assert.equal(images.length,10);
 const names=new Set();
 for(const [tag,src,srcset] of images){
  assert.match(tag,/loading="lazy"/);
  assert(src.startsWith('/STEP_3D/trifoti/assets/projects/'));
  const candidates=srcset.split(', ').map(item=>item.split(' '));
  assert.equal(candidates.at(-1)[0],src);
  assert.match(candidates[0][0],/\/assets\/responsive\/.*-480\.webp$/);
  assert.equal(candidates[0][1],'480w');
  for(const [url] of candidates)assert(existsSync(new URL(url.slice('/STEP_3D/'.length),root)),url);
  names.add(src.split('/').at(-1));
 }
 assert.deepEqual([...names].sort(),['award-series.webp','feather-front.jpg','result.webp','trophy.webp','two-figure-composition.jpg','vmeste-prize.jpg']);
 assert.doesNotMatch(read('trifoti/warm/catalog.html'),/sizes="auto, \(max-width: 650px\) 92vw, 760px"/);
});
