const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function fixture(){
 const dom=new JSDOM('<div id="app"><section class="student-view"></section></div>',{url:'https://n0500.github.io/step/',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:new VirtualConsole()});
 const w=dom.window,saved=[],profile={id:'qa',role:'student'};
 w.firebase={auth:()=>({currentUser:{uid:'qa'}})};
 w.PROVE={async recordJourneyAttempt(p){const a={...p,studentId:'qa'};saved.push(a);return a;}};
 w.HTMLElement.prototype.scrollIntoView=function(){};
 for(const f of ['journey-engine.js','answer-response-guard.js','unit5-step-compilations.js','unit5-6-content.js','unit5-6-revision.js','stepup-mastery.js','unit5-6-practice-again.js','journey-focus.js'])w.eval(fs.readFileSync(path.join(__dirname,'..',f),'utf8'));
 const M=w.STEPUP_MASTERY,J=w.STEPUP_JOURNEY,P=w.STEPUP_U56_PRACTICE;
 M.hydrate([],profile);J.html([],['u5','u6'],profile);
 return {dom,w,saved,M,J,P,view:()=>w.document.querySelector('.student-view')};
}
for(const [id,total,extra] of [['u5',32,2],['u6',28,1]]){
 test(id+' integrated practice does not change mastery or break existing local reviews',async()=>{
  const f=fixture();try{
   const {M,J,P,w,saved}=f,base=M.bank(id),practice=M.practiceBank(id);
   assert.equal(base.length,total);assert.equal(practice.length,total+extra);
   assert.equal(practice.filter(q=>q.integratedPractice).length,extra);
   assert.deepEqual(practice.filter(q=>!q.integratedPractice).map(q=>q.id),base.map(q=>q.id));
   for(const q of practice.filter(q=>q.integratedPractice))assert.equal(q.choices.length,3);
   J.openUnit(id);await wait(100);assert.equal(f.view().querySelector('.teacher-revision-supplement'),null);
   const key='stepup-u56-full-review-v1-qa-'+id;
   const old={uid:'qa',unit:id,runId:'previous-run',startedAt:'2026-12-07T10:00:00Z',keys:base.map(q=>q.section+'|'+q.id),answers:{}};
   const q=base[0];old.answers[old.keys[0]]={section:q.section,question_id:q.id,correct:true};
   w.localStorage.setItem(key,JSON.stringify(old));
   P.begin(id);assert.match(f.view().textContent,new RegExp('Question 2 of '+total));
   assert.equal(JSON.parse(w.localStorage.getItem(key)).runId,'previous-run');
   w.localStorage.removeItem(key);P.begin(id);
   for(let i=0;i<practice.length;i++){
     const q=practice[i];assert.match(f.view().textContent,new RegExp('Question '+(i+1)+' of '+practice.length));
     P.select(q.integratedPractice?(q.answer+1)%q.choices.length:q.answer);P.confirm();P.next();
   }
   for(let i=0;i<50&&!saved.length;i++)await wait(10);
   assert.equal(saved.length,1);assert.equal(saved[0].score,total);assert.equal(saved[0].total,total);
   assert.equal(M.fullReviewResult(id,saved[0]).qualifies,true);
   assert.deepEqual(saved[0].answers.map(q=>q.question_id),base.map(q=>q.id));
  }finally{f.dom.window.close()}
 });
}

for(const [answered,score] of [[0,0],[13,10],[28,22],[28,23],[28,28]]){
 test('Unit 6 uses the shared compact skill roadmap at '+answered+' answered / '+score+' correct',async()=>{
  const f=fixture();try{
   const {M,J,P,w}=f,bank=M.bank('u6'),profile={id:'qa',role:'student'};
   const records=bank.slice(0,answered).map((q,i)=>({recordKind:'question',examUnit:'u6',examSection:q.section,questionId:q.id,studentId:'qa',correct:i<score,submittedAt:'2026-12-07T10:00:00Z'}));
   const original=JSON.stringify(records);M.hydrate(records,profile);J.html(records,['u6'],profile);J.openUnit('u6');await wait(150);
   const host=f.view(),shell=host.querySelector('.journey-focus-shell[data-unit="u6"]');
   assert.ok(shell);assert.equal(host.querySelectorAll('.journey-focus-shell').length,1);
   assert.equal(host.querySelector('.sum-card-slot,.u56-full-entry,.journey-master-card,.teacher-revision-supplement'),null);
   const head=shell.querySelector('.journey-focus-head');
   assert.equal(head.dataset.ringPct,String(Math.round(score/28*100)));
   assert.equal(head.dataset.ringLabel,'mastery');
   assert.match(head.textContent,new RegExp(answered+'/28 questions answered'));
   const stages=Array.from(shell.querySelectorAll('.journey-focus-stage'));
   assert.deepEqual(stages.map(b=>b.dataset.skill),['Vocab','Grammar','Functions','Read','Listen','STEP']);
   const groups=[['core-1','core-5'],['core-2','core-3'],['core-4'],['reading'],['listening']];
   for(let i=0;i<groups.length;i++){
    const keys=groups[i],total=bank.filter(q=>keys.includes(q.section)).length,correct=records.filter(q=>keys.includes(q.examSection)&&q.correct).length;
    assert.equal(stages[i].querySelector('.journey-review-score').textContent,correct+'/'+total);
   }
   const calls=[];J.go=(u,key)=>calls.push([u,key]);J.startStep=u=>calls.push([u,'step']);
   for(const skill of ['Vocab','Grammar']){
    shell.querySelector('[data-skill="'+skill+'"]').click();
    const choices=Array.from(shell.querySelectorAll('[data-lesson]'));
    assert.equal(choices.length,2);if(skill==='Grammar'){assert.match(choices[0].textContent,/Giving Advice/);assert.match(choices[1].textContent,/Two- and Three-Word Verbs/);}
    choices.forEach(b=>b.click());
   }
   for(const skill of ['Functions','Read','Listen'])shell.querySelector('[data-skill="'+skill+'"]').click();
   assert.deepEqual(calls.map(x=>x[1]),['core-1','core-5','core-2','core-3','core-4','reading','listening']);
   if(answered===0)assert.equal(stages[5].disabled,true);
   if(answered===28){assert.equal(stages[5].disabled,false);stages[5].click();assert.deepEqual(calls.at(-1),['u6','step']);}
   const controls=shell.querySelector('.unit-simple-actions'),buttons=Array.from(controls.querySelectorAll('button'));
   assert.deepEqual(buttons.slice(0,2).map(b=>b.textContent),['Start Learning','Practice Again']);
   let begin=[];P.begin=id=>begin.push(id);buttons.slice(0,2).forEach(b=>b.click());assert.deepEqual(begin,['u6','u6']);
   assert.equal(buttons.some(b=>b.textContent==='View Certificate'),answered===28&&score>=23);
   assert.equal(JSON.stringify(records),original);
  }finally{f.dom.window.close()}
 });
}
