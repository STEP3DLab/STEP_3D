const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const core=fs.readFileSync('core.mjs','utf8').replace(/export (async )?function /g,(_,a)=>(a||'')+'function ');
const app=fs.readFileSync('expert-table.mjs','utf8').replace('export function ','function ')+'\n'+fs.readFileSync('app.mjs','utf8').split('\n').slice(1).join('\n'),workerSource=fs.readFileSync('worker.js','utf8');
function page(fallback=false){
 const elements=new Map(),sets=new Map(),query=new Map(),ctx2d={clearRect(){},fillRect(){},strokeRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},fillText(){}};
 function e(){return{dataset:{},hidden:false,disabled:false,children:[],textContent:'',value:'',files:[],checked:false,width:720,height:390,attributes:{},style:{},classList:{toggle(){},add(){},remove(){}},addEventListener(k,f){this['on'+k]=f},setAttribute(k,v){this.attributes[k]=v},getAttribute(k){return this.attributes[k]},removeAttribute(k){delete this.attributes[k]},append(...n){this.children.push(...n)},replaceChildren(...n){this.children=n},getContext(){return ctx2d},getBoundingClientRect(){return{left:0,top:0,width:this.width,height:this.height}},scrollIntoView(){},click(){this.onclick?.({preventDefault(){}})}}}
 const get=(k)=>{if(!elements.has(k))elements.set(k,e());return elements.get(k)};
 const arr=(sel,data,key)=>{sets.set(sel,data.map(v=>{let b=e();b.dataset[key]=v;return b}));};
 arr('[data-step]',['files','settings','results'],'step');arr('[data-plane]',['XY','XZ','YZ'],'plane');arr('[data-cov-plane]',['XY','XZ','YZ'],'covPlane');arr('[data-clear]',['scan','mesh','ref'],'clear');
 for(const id of ['scan','mesh','ref'])for(const kind of ['file','name','clear','upload-text'])query.set('[data-'+kind+'="'+id+'"]',e());
 const document={getElementById:get,querySelector(s){return query.get(s)??e()},querySelectorAll(s){return sets.get(s)??[]},createElement:e,createTextNode:t=>({textContent:t})};
 get('tol').value='0.15';get('radius').value='0.15';
 class MockWorker{constructor(){if(fallback)throw Error('disabled')}terminate(){this.stopped=true}async postMessage(data){let self={postMessage:report=>{if(!this.stopped)this.onmessage({data:report})}};let ctx=vm.createContext({self,TextEncoder,TextDecoder,crypto:globalThis.crypto});vm.runInContext(workerSource,ctx);if(data.scan||data.mesh){for(const k of ['scan','ref','mesh','registration'])if(data[k]){ctx.bytes=Array.from(new Uint8Array(data[k]));data={...data,[k]:vm.runInContext('Uint8Array.from(bytes).buffer',ctx)}}}await self.onmessage({data})}}
 const ctx=vm.createContext({document,TextEncoder,TextDecoder,crypto:globalThis.crypto,Blob,URL,btoa,atob,Worker:MockWorker,setTimeout,console});vm.runInContext('class File {constructor(parts,name){this.data=typeof parts[0]==="string"?Uint8Array.from(new TextEncoder().encode(parts.join(""))):new Uint8Array(parts[0]).slice();this.name=name;this.size=this.data.byteLength}async arrayBuffer(){return this.data.buffer}async text(){return new TextDecoder().decode(this.data)}};\n'+core+'\n'+app,ctx);return{ctx,get,sets,query}
}
async function waitReady(p){for(let i=0;i<300;i++){if(p.get('status').textContent==='Анализ завершён.')return;await new Promise(r=>setTimeout(r,25))}throw Error(p.get('status').textContent)}

async function waitExpert(p){for(let i=0;i<400;i++){if(p.get('expertStatus').textContent.startsWith('Проверено'))return;await new Promise(r=>setTimeout(r,25))}throw Error(p.get('expertStatus').textContent)}


async function waitPlan(p){for(let i=0;i<400;i++){if(p.get('expertStatus').textContent.startsWith('Назначено'))return;await new Promise(r=>setTimeout(r,25))}throw Error(p.get('expertStatus').textContent+' '+p.get('status').textContent)}
async function main(){
 for(const fallback of [false,true]){let p=page(fallback);p.get('surfaceDemo').click();await waitReady(p);assert.equal(vm.runInContext('report.scan_representation',p.ctx),'stl_sampled_surface');assert.equal(p.get('expertTools').hidden,true);assert.equal(p.get('coveragePanel').hidden,true);assert.equal(p.get('sourceSurfacePanel').hidden,false);assert.equal(p.get('reverseTitle').hidden,false);assert.match(p.get('interpret').textContent,/Сеточные данные/);assert.equal(vm.runInContext('report.comparison.within',p.ctx),1);assert.ok(vm.runInContext('report.surface_comparison.reference_to_source.within',p.ctx)<.55);
 p.get('newCheck').click();assert.equal(p.get('sourceSurfacePanel').hidden,true);
 // Upload the real complete reconstructed STL and CAD through the ordinary input.
 for(const [id,path] of [['scan','example/tless19-reconstructed.stl'],['mesh','example/tless19-cad.stl']]){p.ctx.one=Array.from(fs.readFileSync(path));p.ctx.name=path.split('/').pop();p.get(id).files=[vm.runInContext('((bytes,name)=>({name,size:bytes.length,arrayBuffer:async()=>Uint8Array.from(bytes).buffer}))(one,name)',p.ctx)];p.get(id).onchange()}
 p.get('scale').value='1';p.get('meshScale').value='1';p.get('aligned').checked=true;p.get('tol').value='1';p.get('run').click();await waitReady(p);assert.equal(vm.runInContext('report.source_topology.triangles',p.ctx),23304);assert.equal(vm.runInContext('report.mesh_topology.triangles',p.ctx),4692);assert.ok(vm.runInContext('report.surface_comparison.reference_to_source.within',p.ctx)<.61);assert.equal(p.get('expertTools').hidden,true);assert.equal(p.get('sourceSurfacePanel').hidden,false);
 }console.log('PASS surface UI: synthetic demo and real STL upload, both directed metrics, scan visibility not shown, Worker and fallback');
}
main().catch(e=>{console.error(e);process.exit(1)});
