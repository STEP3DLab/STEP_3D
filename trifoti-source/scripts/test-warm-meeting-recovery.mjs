import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {projects} from '../../trifoti/warm/project-data.js';

const read=relative=>readFileSync(new URL('../../'+relative,import.meta.url),'utf8');
test('Blue presentation fallback is available before scripts, with all current blue cases',()=>{
 const page=read('trifoti/warm/meeting.html');
 const recovery=page.match(/<div id="meeting-loading">([\s\S]*?)<\/nav><\/div>/)?.[1];
 assert.ok(recovery);
 assert.match(page,/<div id="meeting-selection" hidden>/);
 assert.match(page,/id="meeting-skip" href="#meeting-stage" hidden/);
 const links=[...recovery.matchAll(/href="cases\/([^"]+)\.html"/g)].map(m=>m[1]);
 assert.deepEqual(links,Object.keys(projects));
 for(const key of links) assert.match(read('trifoti/warm/cases/'+key+'.html'),/<head\b/);
 assert.equal(page,read('docs/trifoti/warm/meeting.html'));
});
test('Blue meeting uses the tested main focus and retry logic with independent blue project data',()=>{
 const blue=read('trifoti/warm/meeting.js'),red=read('trifoti/meeting.js');
 const body=text=>text.slice(text.indexOf('export function initializeMeeting'));
 assert.equal(body(blue),body(red));
 assert.equal(blue,read('docs/trifoti/warm/meeting.js'));
});
