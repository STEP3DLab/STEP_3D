import assert from 'node:assert/strict';import fs from 'node:fs';import{analyzeSubmission,pickProjectedTriangle,automaticControlPoints,validateControlPicks,scanCoverage}from './core.mjs';
let plane=[[0,0,0,10,0,0,0,10,0],[0,0,2,10,0,2,0,10,2]];
let pick=pickProjectedTriangle(plane.map(t=>[t.slice(0,3),t.slice(3,6),t.slice(6,9)]),2,2);
assert.equal(pick.index,1);assert.deepEqual(validateControlPicks(plane,[{facet:pick.index,weights:pick.weights}]).details[0].point,[2,2,2]);
assert.equal(pickProjectedTriangle(plane.map(t=>[t.slice(0,3),t.slice(3,6),t.slice(6,9)]),30,30),null);
let scan=new Float64Array([2,2,2.1,2,2,2.2,9,9,9]);let cv=scanCoverage(scan,new Float64Array([2,2,2,5,5,5]),.3,30e6,true);assert.equal(cv.detected,1);assert.equal(cv.missing,1);assert.ok(Math.abs(cv.rows[0].distance_mm-.1)<1e-12);assert.equal(cv.rows[1].distance_mm,null);
let mesh=[[0,0,0,1,0,0,0,1,0],[0,0,1,3,0,1,0,3,1]],p=automaticControlPoints(mesh,1000);assert.equal(p.filter(x=>x.facet===0).length,100);assert.equal(p.filter(x=>x.facet===1).length,900);assert.deepEqual(p,automaticControlPoints(mesh,1000));assert.equal(validateControlPicks(mesh,p).details.length,1000);
for(const bad of [{facet:-1,weights:[1,0,0]},{facet:0,weights:[.6,.6,0]},{facet:0,weights:[-.1,.5,.6]},{facet:0,weights:[0,0,NaN]}])assert.throws(()=>validateControlPicks(mesh,[bad]));
const ab=p=>Uint8Array.from(fs.readFileSync('example/'+p)).buffer;
let args={scan:ab('gigabot-scan.ply'),scanName:'gigabot-scan.ply',mesh:ab('gigabot-cad.stl'),scale:1,meshScale:1,aligned:true};
let a=await analyzeSubmission({...args,expert:{mode:'auto',count:250,radius:3}});assert.equal(a.unique_sites,250);assert.equal(a.detected,90);assert.equal(a.missing,160);assert.ok(a.rows.every(x=>x.distance_mm==null||x.distance_mm<=3*(1+32*Number.EPSILON)));let manual=await analyzeSubmission({...args,expert:{mode:'manual',radius:3,picks:a.rows.slice(0,5).map(x=>({facet:x.facet,weights:x.weights}))}});assert.deepEqual(manual.rows.map(x=>x.distance_mm),a.rows.slice(0,5).map(x=>x.distance_mm));assert.equal(manual.unique_sites,5);assert.equal(manual.competence,'UNKNOWN');
let blocked=await assert.rejects(()=>analyzeSubmission({...args,aligned:false,expert:{mode:'auto',count:250,radius:3}}));
let synth=await analyzeSubmission({demo:true,masked:true,expert:{mode:'manual',radius:.2,picks:[{facet:0,weights:[.5,.5,0]},{facet:0,weights:[.5,0,.5]}]}});assert.equal(synth.unique_sites,2);
console.log('PASS expert auto/manual, front-face picking, area ratio, invalid input, exact nearest-in-radius, real GigaBot 90/250, reused manually 5/5')
