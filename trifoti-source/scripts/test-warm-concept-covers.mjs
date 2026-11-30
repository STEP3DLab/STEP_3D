import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const file=path=>readFileSync(new URL('../../'+path,import.meta.url));
test('homepage concept tiles use real uncropped previews but preserve full concept pages',()=>{
 const root='trifoti/warm/', html=file(root+'index.html').toString();assert.equal(html,file('docs/'+root+'index.html').toString());
 for(const [name,originalWidth] of [['atlas',1024],['wolves',1774]]){
  const original='concepts/'+name+'.webp';
  const imgs=[...html.matchAll(new RegExp('<img[^>]*src="'+original.replace('.','\\.')+'"[^>]*>','g'))];
  assert.equal(imgs.length,2);
  const full=file(root+original);
  for(const [img] of imgs){
   assert.match(img,/sizes="auto, /);assert.match(img,/loading="lazy"/);
   assert(img.includes(original+' '+originalWidth+'w'));
   for(const w of [480,800])assert(img.includes('concepts/'+name+'-'+w+'.webp '+w+'w'));
  }
  for(const w of [480,800]){
   const src=root+'concepts/'+name+'-'+w+'.webp', preview=file(src);
   assert.deepEqual(preview,file('docs/'+src));assert(preview.length<full.length*.75);
   assert.match(preview.subarray(8,12).toString(),/^WEBP$/);
  }
  const detail=file(root+'concepts/'+name+'.html').toString();
  assert.match(detail,new RegExp('["/]'+name+'\\.webp'));
  assert.doesNotMatch(detail,new RegExp(name+'-(480|800)\\.webp'));
 }
});
