import assert from 'node:assert/strict';import fs from 'node:fs';import {fitLandmarks,parseLandmarks,registeredDemo,analyzeSubmission} from './core.mjs';
const enc=s=>new TextEncoder().encode(s).buffer;
const csv=fs.readFileSync('registration-template.csv','utf8'),rows=parseLandmarks(enc(csv)),r=fitLandmarks(rows,.1);assert.equal(r.report.status,'OK');assert.equal(r.report.fit.count,4);assert.equal(r.report.check.count,2);assert(Math.abs(r.report.determinant-1)<1e-12);assert(r.report.check.max<1e-10);
const expected=[5,29,33],result=r.apply([9,5,3]);for(let i=0;i<3;i++)assert(Math.abs(expected[i]-result[i])<1e-10);
const clone=()=>structuredClone(rows);let bad=clone();bad[4].t[0]+=.3;let rb=fitLandmarks(bad,.1);assert.equal(rb.report.status,'FAIL');assert.deepEqual(rb.report.rotation,r.report.rotation);assert.deepEqual(rb.report.translation_mm,r.report.translation_mm);assert(Math.abs(rb.report.check.max-.3)<1e-10);
let boundary=clone();boundary[4].t[0]+=.1;assert.equal(fitLandmarks(boundary,.1).report.status,'UNKNOWN');
const reflected=rows.map(({s,...o})=>({...o,s,t:[-s[0],s[1],s[2]]}));
assert.notEqual(fitLandmarks(reflected,.001).report.status,'OK');
const scaled=rows.map(({s,...o})=>({...o,s,t:s.map(v=>1.05*v)}));assert.equal(fitLandmarks(scaled,.01).report.status,'FAIL');
bad=clone();bad[3].s=[5,5,0];bad[3].t=[5,25,30];assert.throws(()=>fitLandmarks(bad,.1),/пространственно/);
bad=clone();bad[3].s=bad[0].s;assert.throws(()=>fitLandmarks(bad,.1),/близкие/);
bad=clone();bad[4].id=bad[1].id;assert.throws(()=>fitLandmarks(bad,.1),/повторные/);
for(let s of [csv.replace('F2,fit','F1,fit'),csv.replace('10,30,30','NaN,30,30'),csv.replace('sx,sy,sz','x,y,z'),csv.replace('F2,fit','F2,test'),csv+'\nC3,check,1,1'])assert.throws(()=>parseLandmarks(enc(s)));
let state=58214;const rand=()=>((state=(Math.imul(state,1664525)+1013904223)|0)>>>0)/4294967296;
let worst=0;
for(let trial=0;trial<500;trial++){let q=Array.from({length:4},()=>rand()*2-1),n=Math.hypot(...q);q=q.map(x=>x/n);const [w,x,y,z]=q,R=[[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],[2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],[2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]],T=Array.from({length:3},()=>rand()*100-50),shift=trial%5===0?[100000,120000,-70000]:[0,0,0],apply=p=>R.map((row,i)=>row.reduce((s,v,j)=>s+v*p[j],0)+T[i]);let a=[[0,0,0],[20,0,0],[0,30,0],[0,0,40],[5,11,8],[6,7,9],[7,2,4]].map((p,i)=>{let s=p.map((v,k)=>v+shift[k]);return{id:'R'+i,set:i<4?'fit':'check',s,t:apply(s)}});let out=fitLandmarks(a,1e-3);assert.equal(out.report.status,'OK');let pt=[10,20,30].map((v,i)=>v+shift[i]),target=apply(pt),pred=out.apply(pt);let err=Math.hypot(...pred.map((p,i)=>p-target[i]));worst=Math.max(worst,err);assert(err<1e-7,err)}
let demo=registeredDemo();assert.equal(demo.point_count,441);assert.equal(demo.site_coverage.detected,441);assert(Math.abs(demo.comparison.rms-.1)<1e-12);assert.equal(demo.registration.status,'OK');assert.equal(demo.physical_accuracy,'UNKNOWN');
let scan=enc('x,y,z\n0,0,0\n1,0,0\n'),mesh=enc('solid s\nfacet normal 0 0 1\nouter loop\nvertex 0 20 30\nvertex 20 20 30\nvertex 10 40 30\nendloop\nendfacet\nendsolid s'),data={scan,scanName:'s.csv',mesh,scale:1,meshScale:1,tol:.1,registration:enc(csv),regTol:.1,aligned:false};
let ok=await analyzeSubmission(data);assert.equal(ok.registration.status,'OK');assert.equal(ok.comparison.within,1);assert.equal(ok.source.registration_sha256.length,64);
let failed=await analyzeSubmission({...data,registration:enc(csv.replace('5,25,35','5.3,25,35'))});assert.equal(failed.registration.status,'FAIL');assert.equal(failed.comparison,null);assert.equal(failed.source.geometry_comparison_blocked,true);assert.equal(failed.physical_accuracy,'UNKNOWN');await assert.rejects(()=>analyzeSubmission({...data,aligned:true}));
console.log('PASS registration: known rigid transform, 500 seeded rotations, worst probe error',worst,'mm; holdout isolation, reflection/scale/planarity/duplicates/boundary/malformed, actual mesh pipeline, heldout gate')
