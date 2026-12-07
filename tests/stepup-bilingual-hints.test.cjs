const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom');
function fixture(){const dom=new JSDOM('<div id="app"><section class="student-view"></section></div>',{url:'https://n0500.github.io/step/',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:new VirtualConsole()});
 const w=dom.window,saved=[],profile={id:'qa',role:'student'};
 w.firebase={auth:()=>({currentUser:{uid:'qa'}})};w.PROVE={async recordJourneyAttempt(p){saved.push(p);return {...p,studentId:'qa'};}};
 w.HTMLElement.prototype.scrollIntoView=function(){};
 const load=f=>w.eval(fs.readFileSync(path.join(__dirname,'..',f),'utf8'));
 load('stepup-bilingual-hints.js');
 return {dom,w,saved,load,profile,view:()=>w.document.querySelector('.student-view')};
}
function verify(root){const box=root.querySelector('[data-stepup-help]');assert.ok(box);assert.equal(root.querySelectorAll('[data-stepup-help]').length,1);
 const en=box.querySelector('[data-help-mode=en]'),ar=box.querySelector('[data-help-mode=ar]'),ep=box.querySelector('[data-help-panel=en]'),ap=box.querySelector('[data-help-panel=ar]');
 assert.equal(en.type,'button');assert.equal(ar.type,'button');assert.equal(ep.hidden,true);assert.equal(ap.hidden,true);
 en.click();assert.equal(ep.hidden,false);assert.equal(ap.hidden,true);assert.equal(en.getAttribute('aria-expanded'),'true');assert.match(ep.textContent,/Example:/);
 ar.click();assert.equal(ep.hidden,true);assert.equal(ap.hidden,false);assert.equal(ap.dir,'rtl');assert.match(ap.textContent,/[\u0600-\u06ff]/);assert.equal(en.getAttribute('aria-expanded'),'false');
 ar.click();assert.equal(ap.hidden,true);assert.equal(ar.getAttribute('aria-expanded'),'false');}
test('Bilingual hints switch and close without exposing stored answer explanations',()=>{const f=fixture();try{const q={prompt:'You had better ___ early.',skill:'Had Better',choices:['sleep','slept','sleeping','to sleep'],answer:0,explanation:'SECRET_CORRECT_ANSWER',hint:'SECRET_SOLUTION'};f.view().innerHTML=f.w.STEPUP_HINTS.render(q);
 verify(f.view());const html=f.view().innerHTML;assert.doesNotMatch(html,/SECRET_CORRECT_ANSWER|SECRET_SOLUTION/);assert.match(html,/base form/);assert.match(html,/You had better study tonight/);assert.equal(f.saved.length,0);
 }finally{f.dom.window.close()}});
test('Regular Unit 6 exercises and continuous review use the shared hints without saving answers',()=>{const f=fixture();try{
 for(const p of ['journey-engine.js','answer-response-guard.js','unit5-step-compilations.js','unit5-6-content.js','unit5-6-revision.js','stepup-mastery.js','unit5-6-practice-again.js'])f.load(p);
 const J=f.w.STEPUP_JOURNEY,M=f.w.STEPUP_MASTERY,P=f.w.STEPUP_U56_PRACTICE;M.hydrate([],f.profile);J.html([],['u5','u6'],f.profile);
 for(const id of ['u5','u6']){J.go(id,'core-2');verify(f.view());assert.equal(f.saved.length,0);P.begin(id);verify(f.view());assert.equal(f.view().querySelector('[data-confirm]').disabled,true);assert.equal(f.saved.length,0);}
 }finally{f.dom.window.close()}});
test('Comprehension topics do not reuse answer-specific hints or explanations',()=>{const f=fixture();try{
 const a=f.w.STEPUP_HINTS.content({skill:'Reading • Main Idea',prompt:'What should the driver do?',choices:['A','B']});assert.match(a.title,/Reading/);assert.match(a.en,/passage/);
 const b=f.w.STEPUP_HINTS.content({skill:'Grammar • Should',prompt:'You had better ___ home.',choices:['go','went']});assert.match(b.title,/Strong advice/);
 }finally{f.dom.window.close()}});
