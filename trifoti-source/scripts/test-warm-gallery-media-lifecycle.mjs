import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {releaseGalleryVideo} from '../../trifoti/warm/media-recovery.js';
const read=f=>readFileSync(new URL('../../'+f,import.meta.url),'utf8');
test('blue case videos release the current resource exactly once and background keeps its position',()=>{
 const events=[];let src='asset';
 const video={pause(){events.push('pause')},getAttribute(){return src},removeAttribute(){src=null;events.push('release')},load(){events.push('load')}};
 releaseGalleryVideo(video);releaseGalleryVideo(video);assert.deepEqual(events,['pause','release','load','pause']);
 const app=read('trifoti/warm/app.js');assert.equal((app.match(/forEach\(releaseGalleryVideo\)/g)||[]).length,3);
 assert.match(app,/if\(!keepFloating\|\|document\.pictureInPictureElement!==video\)video\.pause\(\)/);
 assert.match(app,/if\(document\.hidden\)pauseProjectMedia\(true\)/);
 assert.match(app,/pagehide',\(\)=>pauseProjectMedia\(\)/);
 assert.match(read('trifoti/warm/index.html'),/video-lifecycle=20261130/);
 assert.equal(read('trifoti/warm/media-recovery.js'),read('trifoti/media-recovery.js'));
 for(const f of ['media-recovery.js','app.js','index.html'])assert.equal(read('trifoti/warm/'+f),read('docs/trifoti/warm/'+f));
});
