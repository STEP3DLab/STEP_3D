import {analyze} from './core.mjs';
import assert from 'node:assert/strict';
const mesh=[];for(let i=0;i<50;i++)for(let j=0;j<50;j++){mesh.push([i,j,0,i+1,j,0,i+1,j+1,0],[i,j,0,i+1,j+1,0,i,j+1,0])}
const p=new Float64Array(20000*3);let s=8721;const rand=()=>((s=(Math.imul(s,1664525)+1013904223)|0)>>>0)/4294967296;
let sum=0;for(let i=0;i<20000;i++){p[3*i]=rand()*50;p[3*i+1]=rand()*50;const z=rand()*.4-.2;p[3*i+2]=z;sum+=z*z}
let start=performance.now(),r=analyze(p,mesh,1,1,.1),elapsed=(performance.now()-start)/1000;assert(Math.abs(r.comparison.rms-Math.sqrt(sum/20000))<1e-12);console.log(JSON.stringify({synthetic:true,points:r.point_count,seconds:elapsed,comparison:r.comparison,analytic_rms:Math.sqrt(sum/20000)},null,2));
