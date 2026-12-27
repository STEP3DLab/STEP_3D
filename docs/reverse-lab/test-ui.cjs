const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const core=fs.readFileSync('core.mjs','utf8').replace(/export (async )?function /g,(_,a)=>(a||'')+'function ');
const app=fs.readFileSync('app.mjs','utf8').split('\n').slice(1).join('\n'),workerSource=fs.readFileSync('worker.js','utf8');
function page(fallback=false){
 const elements=new Map(),sets=new Map(),query=new Map(),ctx2d={clearRect(){},fillRect(){},strokeRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},fillText(){}};
 function e(){return{dataset:{},hidden:false,disabled:false,children:[],textContent:'',value:'',files:[],checked:false,width:720,height:390,attributes:{},style:{},classList:{toggle(){},add(){},remove(){}},addEventListener(k,f){this['on'+k]=f},setAttribute(k,v){this.attributes[k]=v},getAttribute(k){return this.attributes[k]},removeAttribute(k){delete this.attributes[k]},append(...n){this.children.push(...n)},replaceChildren(...n){this.children=n},getContext(){return ctx2d},scrollIntoView(){},click(){this.onclick?.({preventDefault(){}})}}}
 const get=(k)=>{if(!elements.has(k))elements.set(k,e());return elements.get(k)};
 const arr=(sel,data,key)=>{sets.set(sel,data.map(v=>{let b=e();b.dataset[key]=v;return b}));};
 arr('[data-step]',['files','settings','results'],'step');arr('[data-plane]',['XY','XZ','YZ'],'plane');arr('[data-cov-plane]',['XY','XZ','YZ'],'covPlane');arr('[data-clear]',['scan','mesh','ref'],'clear');
 for(const id of ['scan','mesh','ref'])for(const kind of ['file','name','clear','upload-text'])query.set('[data-'+kind+'="'+id+'"]',e());
 const document={getElementById:get,querySelector(s){return query.get(s)??e()},querySelectorAll(s){return sets.get(s)??[]},createElement:e};
 get('tol').value='0.15';get('radius').value='0.15';
 class MockWorker{constructor(){if(fallback)throw Error('disabled')}terminate(){this.stopped=true}async postMessage(data){let self={postMessage:report=>{if(!this.stopped)this.onmessage({data:report})}};let ctx=vm.createContext({self,TextEncoder,TextDecoder,crypto:globalThis.crypto});vm.runInContext(workerSource,ctx);if(data.scan){for(const k of ['scan','ref','mesh'])if(data[k]){ctx.bytes=Array.from(new Uint8Array(data[k]));data={...data,[k]:vm.runInContext('Uint8Array.from(bytes).buffer',ctx)}}}await self.onmessage({data})}}
 const ctx=vm.createContext({document,TextEncoder,TextDecoder,crypto:globalThis.crypto,Blob,URL,Worker:MockWorker,setTimeout,console});vm.runInContext(core+'\n'+app,ctx);return{ctx,get,sets,query}
}
async function waitReady(p){for(let i=0;i<300;i++){if(p.get('status').textContent==='Анализ завершён.')return;await new Promise(r=>setTimeout(r,25))}throw Error(p.get('status').textContent)}
async function main(){
 for(const fallback of [false,true]){let p=page(fallback);p.get('run').click();assert.equal(p.get('status').textContent,'Выберите облако точек.');p.get('masked').click();await waitReady(p);let r=vm.runInContext('report',p.ctx);assert.equal(r.site_coverage.detected,690);assert.equal(r.site_coverage.missing,171);assert.equal(r.comparison.within,1);p.sets.get('[data-plane]')[1].click();assert.match(p.get('plotLegend').textContent,/^XZ/);p.sets.get('[data-cov-plane]')[2].click();assert.match(p.get('coverageLegend').textContent,/^YZ/);p.get('demo').click();await waitReady(p);assert.equal(vm.runInContext('report',p.ctx).site_coverage.detected,861);p.get('newCheck').click();assert.equal(p.get('results').hidden,true);assert.equal(vm.runInContext('report',p.ctx),null);assert.equal(p.sets.get('[data-step]')[2].attributes['aria-disabled'],'true');
 if(!fallback){p.get('large').click();await waitReady(p);assert.equal(vm.runInContext('report',p.ctx).comparison.evaluated_pairs,308738);p.get('newCheck').click();
 const f=(name,text)=>({name,size:text.length,arrayBuffer:async()=>new TextEncoder().encode(text).buffer});
 p.get('scan').files=[f('one.csv','x,y,z\n0,0,0\n1,0,0\n2,0,0\n')];p.get('ref').files=[f('two.csv','x,y,z\n0,0,0\n1,0,0\n2,0,0\n0,0,0.1\n1,0,0.1\n2,0,0.1\n')];p.get('scan').onchange();assert.match(p.query.get('[data-name="scan"]').textContent,/one.csv/);p.get('run').click();assert.match(p.get('status').textContent,/Подтвердите/);p.get('scale').value='1';p.get('refScale').value='1';p.get('aligned').checked=true;p.get('run').click();await waitReady(p);assert.equal(vm.runInContext('report',p.ctx).site_coverage.detected,6);p.get('radius').value='0.05';p.get('radius').onchange();assert.equal(p.get('results').hidden,true);p.get('run').click();await waitReady(p);assert.equal(vm.runInContext('report',p.ctx).site_coverage.detected,3);assert.match(p.get('provenance').textContent,/reference_sha256/);
 }}
 console.log('PASS UI: 3 examples, upload state, required fields, thin-wall test, projections, stale reset, worker and fallback')
}
main().catch(e=>{console.error(e);process.exit(1)});
