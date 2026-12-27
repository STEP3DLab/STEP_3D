import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {criteriaFingerprint,makeAssignmentPackage,readAssignmentPackage,prepareCAD,analyzeSubmission,evaluateCriteria} from './core.mjs';
const ab=b=>Uint8Array.from(b).buffer,hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
const mesh=ab(readFileSync('example/gigabot-cad.stl')),scan=ab(readFileSync('example/gigabot-scan.ply'));
const ref=ab(new TextEncoder().encode('x,y,z\n0,0,10\n0,0,20\n'));
const c={schema:'reverse-lab-rubric-1',name:'Portable rehearsal',mesh_sha256:await hash(mesh),mesh_mm_per_unit:1,rules:[{id:'C1',label:'Coverage',metric:'coverage',limit:40,weight:100,critical:true,radius_mm:3,reference_sha256:await hash(ref),reference_mm_per_unit:1}]};
const sha=await criteriaFingerprint(c),p=await makeAssignmentPackage(c,sha,{mesh:{name:'private/path.stl',buffer:mesh},ref:{name:'personal.csv',buffer:ref},scan:{name:'participant.ply',buffer:scan}});
assert.deepEqual(Object.keys(p.files),['mesh','ref']);assert.equal(p.files.mesh.name,'reference.stl');assert.equal(p.files.ref.name,'control.csv');assert.ok(!JSON.stringify(p).includes('participant'));
const parsed=await readAssignmentPackage(JSON.stringify(p,null,2));assert.equal(parsed.sha,sha);assert.equal(await hash(parsed.files.mesh.buffer),c.mesh_sha256);assert.equal(await hash(parsed.files.ref.buffer),c.rules[0].reference_sha256);
for(const mutate of [
 x=>x.rubric.rules[0].limit=50,x=>x.rubric.extra='scan',x=>x.rubric_sha256='0'.repeat(64),x=>x.files.mesh.data='A'+x.files.mesh.data.slice(1),x=>x.files.ref.data='A'+x.files.ref.data.slice(1),x=>x.files.ref.data+='=',x=>x.files.ref.bytes++,x=>x.files.ref.mm_per_unit=10,x=>x.files.ref.name='../control.csv',x=>x.files.mesh=null,x=>x.files.scan={},x=>x.scan={},x=>x.files.ref.data=x.files.ref.data.slice(0,-2)+'!!',x=>x.files.ref.data='A'.repeat(4*Math.ceil(2*1048576/3)+4)]){const x=structuredClone(p);mutate(x);await assert.rejects(readAssignmentPackage(JSON.stringify(x)))}
await assert.rejects(makeAssignmentPackage(c,sha,{mesh:{name:'x.stl',buffer:ref},ref:{name:'x.csv',buffer:ref}}));
await assert.rejects(makeAssignmentPackage(c,sha,{mesh:{name:'x.stl',buffer:mesh}}));
await assert.rejects(readAssignmentPackage(' '.repeat(16*1048576+1)));
const count={schema:'reverse-lab-rubric-1',name:'Count only',mesh_sha256:null,mesh_mm_per_unit:null,rules:[{id:'A',label:'Count',metric:'point_count',weight:100,limit:10,critical:false}]};
const q=await makeAssignmentPackage(count,await criteriaFingerprint(count),{});assert.deepEqual(q.files,{mesh:null,ref:null});assert.deepEqual((await readAssignmentPackage(JSON.stringify(q))).files,{});
console.log('PASS package: exact bytes/units/hash, 14 corrupted bundles rejected, size, missing reference, no scan, count-only');
