import assert from 'node:assert/strict';import {expertPageView} from './expert-table.mjs';
let rows=Array.from({length:1000},(_,i)=>({uid:i+1,status:i%3===0?'missing':'observed'}));const original=JSON.stringify(rows);
assert.equal(expertPageView(rows).rows.length,20);
assert.equal(expertPageView(rows,'all',50).rows[0].row.uid,981);
let all=[];for(let i=1;i<=50;i++)all.push(...expertPageView(rows,'all',i).rows.map(x=>x.row.uid));assert.deepEqual(all,rows.map(r=>r.uid));
let missing=expertPageView(rows,'missing',500);assert.equal(missing.matched,334);assert.equal(missing.page,17);assert.ok(missing.rows.every(x=>x.row.status==='missing'));assert.equal(JSON.stringify(rows),original);
const empty=expertPageView([],'missing',2);assert.equal(empty.rows.length,0);assert.equal(empty.page,1);assert.equal(empty.last,0);
let manual=Array.from({length:21},(_,i)=>({uid:i+1,label:'P'+(i+1),status:'planned'}));let v=expertPageView(manual,'planned',2);assert.equal(v.rows[0].index,20);manual[20].label='edited';assert.equal(expertPageView(manual,'all',2).rows[0].row.label,'edited');manual=manual.filter(x=>x.uid!==21);assert.equal(expertPageView(manual,'all',2).page,1);assert.equal(expertPageView(manual,'observed',1).rows.length,0);
assert.throws(()=>expertPageView(rows,'all',1,0));console.log('PASS pure table: 1000 rows, every ID once, filtered counts, 21→20 clamp, edit and export unchanged, empty, invalid page size');
