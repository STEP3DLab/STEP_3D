import assert from'node:assert/strict';import fs from'node:fs';import{analyzeSubmission,normalizeCriteria,evaluateCriteria,criteriaFingerprint}from'./core.mjs';
const ab=p=>Uint8Array.from(fs.readFileSync('example/'+p)).buffer;
const mesh=ab('gigabot-cad.stl'),scan=ab('gigabot-scan.ply');
let prep=await analyzeSubmission({cadOnly:true,mesh,meshScale:1,scan:new ArrayBuffer(1)});assert.equal(prep.cad_only,true);assert.equal(prep.comparison,null);assert.equal(prep.point_count,null);assert.equal(prep.source.scan_sha256,null);assert.equal(prep.mesh_triangles,512);assert.equal(prep.mesh_preview_indices.length,512);
let auto=await analyzeSubmission({cadOnly:true,mesh,meshScale:1,expert:{mode:'auto',count:250,radius:3}});assert.equal(auto.unique_sites,250);assert.equal(auto.status,'PLANNED');assert.ok(auto.rows.every(x=>x.distance_mm===null&&x.status==='planned'));
let manual=await analyzeSubmission({cadOnly:true,mesh,meshScale:1,expert:{mode:'manual',radius:3,picks:auto.rows.slice(0,5).map(x=>({facet:x.facet,weights:x.weights}))}});assert.deepEqual(manual.rows.map(x=>x.xyz),auto.rows.slice(0,5).map(x=>x.xyz));assert.equal(manual.unique_sites,5);
await assert.rejects(()=>analyzeSubmission({cadOnly:true,mesh,meshScale:2}));await assert.rejects(()=>analyzeSubmission({cadOnly:true,mesh:new ArrayBuffer(1),meshScale:1}));await assert.rejects(()=>analyzeSubmission({cadOnly:true,mesh,meshScale:1,expert:{mode:'manual',radius:3,picks:[{facet:99999,weights:[1,0,0]}]}}));
let csv=new TextEncoder().encode('x,y,z\n'+auto.rows.map(r=>r.xyz.join(',')).join('\n')+'\n').buffer;
let rr=await analyzeSubmission({scan,scanName:'gigabot-scan.ply',mesh,scale:1,meshScale:1,ref:csv,refName:'reference.csv',refScale:1,aligned:true,tol:1,radius:3});
assert.equal(rr.site_coverage.detected,90);assert.equal(rr.site_coverage.missing,160);
let c=normalizeCriteria({schema:'reverse-lab-rubric-1',name:'test before scan',mesh_sha256:prep.source.mesh_sha256,mesh_mm_per_unit:1,rules:[{id:'p',label:'Control sites',metric:'coverage',limit:40,weight:100,critical:true,radius_mm:3,reference_sha256:rr.source.reference_sha256,reference_mm_per_unit:1}]});
assert.throws(()=>evaluateCriteria(c,prep));let evaluated=evaluateCriteria(c,rr);assert.equal(evaluated.score,0);assert.equal(evaluated.critical_fail,true);assert.equal(evaluated.rows[0].interval[0],36);
console.log('PASS CAD-only: raw scan ignored, no metrics/score, real STL 512, 250 planned sites, bound reference 90/250 observed and threshold rule diagnostic FAIL')
