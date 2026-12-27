import {scanCoverage} from './core.mjs';
import assert from 'node:assert/strict';
const scan=new Float64Array([0,0,0,1,0,0,2,0,0]), sites=new Float64Array([...scan,0,0,.1,1,0,.1,2,0,.1]);
const cases=[{name:'one face, r=.15',scan,radius:.15,expected:6},{name:'one face, r=.05',scan,radius:.05,expected:3},{name:'both faces, r=.05',scan:sites,radius:.05,expected:6},{name:'both faces, r=.15',scan:sites,radius:.15,expected:6}];
let out=[];for(let c of cases){const r=scanCoverage(c.scan,sites,c.radius);assert.equal(r.detected,c.expected);assert.equal(r.unique_sites,6);assert.equal(r.status,'OK');out.push({case:c.name,radius_mm:c.radius,observed:r.detected,missing:r.missing,known_actual_sampled_faces:c.scan===scan?1:2,physical_or_competence:'UNKNOWN'})}
console.log(JSON.stringify({synthetic:true,thickness_mm:.1,proximity_is_not_face_identity:true,cases:out},null,2));
