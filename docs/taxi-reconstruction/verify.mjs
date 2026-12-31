import {simulate,separation,bounds,presets,hit} from './dynamics.js';
import assert from 'node:assert/strict';
const {hypot,abs,cos,sin}=Math;
let runs=0,steps=0;
for(let i=0;i<3;i++){
  const sets=bounds[i].map(([l,h],k)=>[l,Object.values(presets[i])[k],h]);
  for(const yellow of sets[0])for(const white of sets[1])for(const angle of sets[2]){
    const sim=simulate(i,{yellow,white,angle});
    ++runs;
    assert.ok(sim.normal>0 && sim.end<4);
    assert.ok(abs(sim.initial.gap)<1e-8 && hypot(sim.initial.x-hit.x,sim.initial.z-hit.z)<1e-8);
    assert.ok(sim.time(0)===-sim.pre && sim.time(.5)===0 && sim.time(1)===sim.end);
    for(let k=-Math.round(sim.pre*240);k<=Math.round(sim.end*240);k++){
      const s=sim.sample(k/240);
      const gap=separation(...s).gap;
      ++steps;
      assert.ok(k<0?gap>0:gap>-1e-4);
      if(k<0 && k%20===0){
        assert.ok(abs(hypot(s[0].vx,s[0].vz)-yellow/3.6)<1e-6);
        assert.ok(abs(hypot(s[1].vx,s[1].vz)-white/3.6)<1e-6);
      }
    }
    const before=sim.incoming,after=sim.sample(0);
    for(let coord of ['vx','vz']) assert.ok(abs(after[0][coord]+after[1][coord]-before[0][coord]-before[1][coord])<1e-6);
    const energy=arr=>arr.reduce((s,b)=>s+b.vx**2+b.vz**2+(4.70**2+1.84**2)/12*b.w**2,0);
    assert.ok(energy(after)<=energy(before));
    assert.ok(energy(sim.sample(sim.end))<.00001);
  }
  const sim=simulate(i,presets[i]);console.log('Version',i+1,'normal closing speed, m/s',sim.normal.toFixed(3),'time to stop, s',sim.end.toFixed(3));
}
console.log(runs,'parameter combinations,',steps,'states checked.');
