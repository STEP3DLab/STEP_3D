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
 class MockWorker{constructor(){if(fallback)throw Error('disabled')}terminate(){this.stopped=true}async postMessage(data){let self={postMessage:report=>{if(!this.stopped)this.onmessage({data:report})}};let ctx=vm.createContext({self,TextEncoder,TextDecoder,crypto:globalThis.crypto});vm.runInContext(workerSource,ctx);if(data.scan){for(const k of ['scan','ref','mesh','registration'])if(data[k]){ctx.bytes=Array.from(new Uint8Array(data[k]));data={...data,[k]:vm.runInContext('Uint8Array.from(bytes).buffer',ctx)}}}await self.onmessage({data})}}
 const ctx=vm.createContext({document,TextEncoder,TextDecoder,crypto:globalThis.crypto,Blob,URL,Worker:MockWorker,setTimeout,console});vm.runInContext(core+'\n'+app,ctx);return{ctx,get,sets,query}
}
async function waitReady(p){for(let i=0;i<300;i++){if(p.get('status').textContent==='Анализ завершён.')return;await new Promise(r=>setTimeout(r,25))}throw Error(p.get('status').textContent)}

async function waitExpert(p){for(let i=0;i<400;i++){if(p.get('expertStatus').textContent.startsWith('Проверено'))return;await new Promise(r=>setTimeout(r,25))}throw Error(p.get('expertStatus').textContent)}

async function main(){
 let p=page(false);for(const [id,path] of [['scan','gigabot-scan.ply'],['mesh','gigabot-cad.stl']]){p.ctx.payload=Array.from(fs.readFileSync('example/'+path));const f=vm.runInContext('({name:"'+path+'",size:payload.length,arrayBuffer:async()=>Uint8Array.from(payload).buffer})',p.ctx); // bind bytes to file, not shared mutable payload
 const bytes=Array.from(fs.readFileSync('example/'+path));p.ctx.one=bytes;p.get(id).files=[vm.runInContext('((bytes)=>({name:"'+path+'",size:bytes.length,arrayBuffer:async()=>Uint8Array.from(bytes).buffer}))(one)',p.ctx)]}
 p.get('scale').value='1';p.get('meshScale').value='1';p.get('tol').value='1';p.get('aligned').checked=true;p.get('scan').onchange();p.get('scale').value='1';p.get('meshScale').value='1';p.get('aligned').checked=true;
 await vm.runInContext('bindCriteria()',p.ctx);vm.runInContext('setExampleRubric()',p.ctx);for(let i=0;i<100&&vm.runInContext('criteriaPending',p.ctx);i++)await new Promise(r=>setTimeout(r,10));await vm.runInContext('freezeCriteria()',p.ctx);assert.ok(vm.runInContext('criteriaFrozen.sha',p.ctx).length===64);assert.equal(p.get('criteriaScore').textContent,'');p.get('run').click();await waitReady(p);assert.equal(vm.runInContext('report.criteria_report.score',p.ctx),50);assert.equal(vm.runInContext('report.criteria_report.fixed_before_analysis',p.ctx),true);assert.equal(vm.runInContext('report.criteria_report.critical_fail',p.ctx),true);
 p.get('criteriaUnlock').click();assert.equal(vm.runInContext('report.criteria_report',p.ctx),undefined);await vm.runInContext('freezeCriteria()',p.ctx);assert.equal(vm.runInContext('report.criteria_report.fixed_before_analysis',p.ctx),false);p.get('newCheck').click();assert.ok(vm.runInContext('criteriaFrozen',p.ctx));assert.equal(p.get('criteriaOutcome').hidden,true);
 console.log('PASS criteria UI: source binding, freeze before run, actual 50/100 score, critical status, after-run preview, assignment preserved on reset')
}
main().catch(e=>{console.error(e);process.exit(1)});
