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
