import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeInformationPack,packetURL} from '../../trifoti/warm/information-pack.js';
const read=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8');
function fixture(){
 let focus, rejected;
 const subscribers={};
 const node=id=>({id,hidden:true,addEventListener(event,fn){this[event]=fn},focus(){focus=id},select(){this.highlighted=true}});
 const nodes=new Map(),get=id=>{if(!nodes.has(id))nodes.set(id,node(id));return nodes.get(id)};
 const keys=['mascot','stdAwards','red7-panels','pink'],cards=keys.map(k=>({...node(k),dataset:{packCase:k}})),choices=keys.map(k=>({...node(k),dataset:{packChoice:k}}));
 const document={get activeElement(){return [...nodes.values(),...choices].find(x=>x.id===focus)},getElementById:get,querySelectorAll:s=>s.includes('case')?cards:choices};
 const window={location:{hash:'#cases/mascot,stdAwards,red7-panels'},navigator:{clipboard:{writeText(){return new Promise((r,j)=>rejected=j)}}},addEventListener:(name,fn)=>subscribers[name]=fn};
 initializeInformationPack({document,window});return {get,cards,choices,subscribers,window,reject:()=>rejected(Error('denied')),active:()=>focus};
}
test('blue packet handles delayed denial and repeated history events without focus loss',async()=>{
 const f=fixture();const copy=f.get('pack-copy'),url=f.get('pack-url'),print=f.get('pack-print');
 copy.focus();const slow=copy.click();print.focus();f.subscribers.popstate();f.subscribers.hashchange();f.reject();await slow;
 assert.equal(f.active(),'pack-print');assert.equal(f.get('pack-copy-fallback').hidden,false);
 assert.equal(url.value,packetURL(['mascot','stdAwards','red7-panels']));assert.equal(url.highlighted,undefined);
 copy.focus();const immediate=copy.click();f.reject();await immediate;assert.equal(f.active(),'pack-url');assert.equal(url.highlighted,true);
 f.window.location.hash='#cases/red7-panels';f.subscribers.hashchange();assert.equal(f.active(),'pack-copy');assert.equal(f.get('pack-copy-fallback').hidden,true);
});
test('fourth choice explanation is attached to the chooser, not the distant toolbar',()=>{
 const f=fixture();const fourth=f.choices.at(-1);fourth.checked=true;fourth.change();
 assert.equal(fourth.checked,false);assert.match(f.get('pack-choice-feedback').textContent,/не больше трёх/);assert(!f.get('pack-feedback').textContent);
 const html=read('trifoti/warm/information-pack.html');assert.match(html,/<\/fieldset><p[^>]*id="pack-choice-feedback"[^>]*role="status"/);
 for(const name of ['information-pack.js','information-pack.css','information-pack.html'])assert.equal(read('trifoti/warm/'+name),read('docs/trifoti/warm/'+name));
});
