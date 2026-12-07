const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom');
const source=fs.readFileSync(path.join(__dirname,'..','unit6-reading-integration.js'),'utf8');
const bank=JSON.parse(source.slice(source.indexOf('BANK=')+5,source.indexOf(',DEFAULT_CODES=')));
const home='<div class="student-home-clean"></div>';
const unit='<section class="journey-unit-hero"><h1>QA Unit 6</h1></section>';
const compact='<div class="journey-focus-shell"><section class="journey-focus-head"><h1>QA Unit 6</h1></section><div class="journey-focus-roadmap"></div><section class="unit-simple-actions"></section></div>';
const tick=()=>new Promise(r=>setTimeout(r,10));
function completed(pass,improved=false){
 const now=Date.now()-1000,answers={};let n=0;
 for(const q of bank){const first=q.kind==='assessment'&&++n>3&&!pass?(q.correct+1)%q.opts.length:q.correct;answers[q.id]={first,last:first,attempts:1};}
 return {stage:9,pos:0,notes:{ingredients:'Fruit',factors:'Taste'},answers,started:now-1000,finished:now,updatedAt:now,improvement:{attempts:improved?[{answers:bank.filter(q=>q.kind==='assessment').map(q=>q.correct),started:now,finished:now+1}]:[],current:null}};
}
function fixture(remote,active=true,fail=false){
 const dom=new JSDOM('<div id="app"><section class="student-view">'+home+'</section></div>',{url:'https://n0500.github.io/step/',runScripts:'outside-only',virtualConsole:new VirtualConsole()});
 const w=dom.window,profile={id:'qa',role:'student',classId:'class',teacherId:'teacher',displayName:'QA'},cls={id:'class',code:'MG1-Z7PI',u6ReadingEnabled:active};
 const writes=[];
 w.firebase={apps:[{}],auth:()=>({currentUser:{uid:'qa'}}),firestore:()=>({collection(name){return {where(){return{async get(){if(fail)throw Error('offline');return {docs:remote?[{id:'u6-self-paced-reading_class_qa',data:()=>({assignmentKind:'u6-self-paced-reading',lessonState:remote})}]:[]}}}},doc(){return{onSnapshot(){return()=>{}},async set(record){writes.push(record)}}}}}})};
 w.STEPUP_JOURNEY={data:{units:[{id:'u6',title:'QA Unit 6'}]}};
 w.eval(source);
 const api=w.STEPUP_U6_READING;
 const host=()=>w.document.querySelector('.student-view'),card=()=>w.document.getElementById('u6-reading-student-card'),modal=()=>w.document.getElementById('u6-reading-modal');
 const mount=()=>api.studentMount(profile,cls);
 return {dom,w,api,host,card,modal,mount,writes,async go(html){host().innerHTML=html;await tick()}};
}
for(const [label,state,active] of [['mastered on a different device',completed(true),true],['mastered by Improve My Score',completed(false,true),true],['mastered even after deactivation',completed(true),false]]){
 test(label+': hidden on Home, available only in Unit 6',async()=>{
  const f=fixture(state,active);try{assert.equal(f.api.stats(f.api.sanitize(state)).certificateEarned,true);f.mount();await tick();assert.equal(f.card(),null);assert.equal(f.modal(),null);
   await f.go(unit);assert.match(f.card().textContent,/Certificate earned/);assert.match(f.card().textContent,/View learning report & certificate/);
   await f.go(compact);assert.ok(f.card().closest('.journey-focus-shell'));assert.ok(f.card().previousElementSibling.classList.contains('unit-simple-actions'));assert.equal(f.w.document.querySelectorAll('#u6-reading-student-card').length,1);
   f.card().querySelector('button').click();await tick();assert.ok(f.modal());f.api.close();
   await f.go('<section class="journey-unit-hero"><h1>Different Unit</h1></section>');assert.equal(f.card(),null);
   await f.go(home);assert.equal(f.card(),null);assert.equal(f.writes.length,0);
  }finally{f.dom.window.close()}
 });
}
test('completed but below mastery remains on Home for improvement',async()=>{
 const f=fixture(completed(false));try{f.mount();await tick();assert.match(f.card().textContent,/Improve My Score/);assert.equal(f.modal(),null);await f.go(compact);assert.match(f.card().textContent,/Improve My Score/);await f.go(home);assert.ok(f.card());assert.equal(f.writes.length,0)}finally{f.dom.window.close()}
});
test('new assigned student still sees Home card and auto-opens after status lookup',async()=>{
 const f=fixture(null);try{f.mount();await tick();assert.match(f.card().textContent,/Start Reading Lesson/);assert.ok(f.modal());f.api.close();assert.equal(f.writes.length,0)}finally{f.dom.window.close()}
});
test('offline status lookup does not auto-open a potentially completed lesson',async()=>{
 const f=fixture(null,true,true);try{f.mount();await tick();assert.ok(f.card());assert.equal(f.modal(),null);assert.equal(f.writes.length,0)}finally{f.dom.window.close()}
});
