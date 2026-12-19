const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const data=JSON.parse(fs.readFileSync('final-review.html','utf8').match(/const DATA=(\[.*\]);/)[1]);
const legacy=JSON.parse(fs.readFileSync('tests/final-review-legacy-bank.json','utf8'));
const coverage=JSON.parse(fs.readFileSync('tests/final-review-source-coverage.json','utf8'));
const norm=x=>x.toLowerCase().replaceAll('’',"'").replace(/[^a-z0-9_]+/g,'');
const options=x=>x.map(norm).sort();
test('all 78 source items and 78 previous questions are preserved',()=>{
 assert.equal(coverage.sourceItems.length,78);
 assert.equal(new Set(coverage.sourceItems.map(c=>c.source)).size,78);
 assert.deepEqual(data.map((u,i)=>({name:u.name,steps:u.steps.slice(0,legacy[i].steps.length)})),legacy);
 for(const row of coverage.sourceItems){
  const q=data[row.unit-1].steps.find(s=>s.type==='question'&&s.n===row.question);
  assert.ok(q,row.source);
  assert.equal(norm(q.q),norm(row.sourceQuestion),row.source);
  assert.deepEqual(options(q.options),options(row.sourceOptions),row.source);
  assert.equal(norm(q.options[q.answer]),norm(row.sourceOptions[row.sourceAnswer]),row.source);
 }
 assert.deepEqual(data.map(u=>u.steps.filter(s=>s.type==='question').length),[19,17,15,17,27,24]);
 const a=fs.readFileSync('app.js','utf8');
 assert.deepEqual(JSON.parse(a.match(/FINAL_REVIEW_TOTALS=(\[.*?\])/)[1]),data.map(u=>u.steps.filter(s=>s.type==='question').length));
});
