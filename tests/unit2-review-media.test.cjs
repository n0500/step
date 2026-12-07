const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom');
const root=path.join(__dirname,'..');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

function fixture(){
  const errors=[],vc=new VirtualConsole();vc.on('jsdomError',error=>errors.push(error.message));
  const dom=new JSDOM('<div id="app"><section class="student-view"></section></div>',{
    url:'https://n0500.github.io/step/',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc
  });
  const w=dom.window,profile={id:'media-qa',uid:'media-qa',role:'student',displayName:'QA Student',classId:'qa',teacherId:'qa-teacher'};
  const writes=[],summaries=[],spoken=[];let canceled=0;
  w.firebase={apps:[{}],auth:()=>({currentUser:{uid:profile.id},onAuthStateChanged(){return()=>{};}}),firestore:()=>({collection(name){return{
    doc(){return{async get(){assert.fail('The cached profile should avoid remote reads');}};},
    async add(record){assert.equal(name,'attempts');writes.push(JSON.parse(JSON.stringify(record)));return{id:'qa-'+writes.length};},
    update(){assert.fail('Historical records must not be overwritten');},delete(){assert.fail('Historical records must not be deleted');}
  };}})};
  w.PROVE={setStudentTab(){w.document.querySelector('.student-view').innerHTML='';},async recordJourneyAttempt(record){summaries.push(record);return record;}};
  w.SpeechSynthesisUtterance=function(text){this.text=text;};
  w.speechSynthesis={cancel(){canceled++;},getVoices:()=>[{name:'English A',lang:'en-US'},{name:'English B',lang:'en-GB'}],speak(speech){spoken.push(speech);speech.onstart?.();}};
  w.HTMLElement.prototype.scrollIntoView=function(){};
  w.document.addEventListener('click',event=>{const button=event.target.closest('button[onclick]');if(button&&!button.disabled)w.eval(button.getAttribute('onclick'));});
  function load(file){
    const baseline=process.env.STEP_U2_BASELINE && path.join(process.env.STEP_U2_BASELINE,file);
    w.eval(fs.readFileSync(baseline && fs.existsSync(baseline)?baseline:path.join(root,file),'utf8'));
  }
  ['speech-voices.js','data.js','unit2-grammar.js','unit2-classmode-reading.js','journey-engine.js','answer-response-guard.js',
    'unit1-cleanup.js','unit1-review-all.js','unit3-content.js','unit3-review-all.js','unit2-source-override.js','unit2-exam-review.js','mg1-kb.js'].forEach(load);
  const api=w.STEPUP_U2_EXAM,bank=api.getMasteryBank();
  function hydrate(records){w.STEPUP_JOURNEY.html(records,['u1','u2','u3'],profile);}
  function beginReading(){
    const button=w.document.querySelector('.u2-reading-try,[onclick="STEPUP_JOURNEY.beginUnit2Skill()"]');
    assert.ok(button,'A reading start button must be available');button.click();
  }
  async function answer(choice){api.answer(choice);for(let i=0;i<100;i++){if(w.document.querySelector('.journey-feedback'))return;await wait(10);}assert.fail('Answer feedback did not appear');}
  function passage(){
    const element=w.document.querySelector('.u2-reading-passage,.journey-passage');
    assert.ok(element,'The passage must stay visible with the question');
    const text=element.textContent;
    for(const expected of ['JobPool','Media Intern','Archaeological Interns','Environmental Engineering','paid internship for the summer','unpaid three-month internship','Food and accommodation'])assert.ok(text.includes(expected),'Missing reading context: '+expected);
    assert.notEqual(w.getComputedStyle(element).display,'none');
  }
  function player(){assert.ok(w.document.querySelector('.u2-listening-player'),'The listening player must remain available');assert.ok(w.document.querySelector('[onclick="STEPUP_U2_EXAM.listen()"]'));}
  hydrate([]);
  return{dom,w,api,bank,errors,writes,summaries,spoken,hydrate,beginReading,answer,passage,player,load,get canceled(){return canceled;}};
}

test('the student journey shows the complete reading with every Unit 2 question',async()=>{
  const f=fixture();try{
    f.w.STEPUP_JOURNEY.go('u2','reading');
    const questions=f.bank.filter(q=>q.section==='reading');
    for(let i=0;i<questions.length;i++){
      f.beginReading();f.passage();assert.equal(f.w.document.querySelector('.journey-question-card h2').textContent,questions[i].prompt);
      await f.answer(questions[i].answer);if(i<questions.length-1)await f.api.next();
    }
    assert.equal(f.writes.length,4);assert.equal(f.errors.length,0);
  }finally{f.dom.window.close();}
});

test('direct reading entry also keeps the full passage with the question',()=>{
  const f=fixture();try{f.w.STEPUP_JOURNEY.startReading('u2');f.beginReading();f.passage();}finally{f.dom.window.close();}
});

test('reading feedback retains the evidence for correct and incorrect answers',async()=>{
  const f=fixture();try{
    f.api.start('reading');const questions=f.bank.filter(q=>q.section==='reading');
    for(let i=0;i<2;i++){
      f.beginReading();await f.answer(i?questions[i].answer:(questions[i].answer+1)%4);
      f.passage();assert.match(f.w.document.querySelector('.journey-feedback h2').textContent,i?/Correct!/:/Not quite/);
      if(i===0)await f.api.next();
    }
  }finally{f.dom.window.close();}
});

test('listening plays and replays the complete dialogue with every question',async()=>{
  const f=fixture();try{
    f.w.STEPUP_JOURNEY.go('u2','listening');const questions=f.bank.filter(q=>q.section==='listening');
    for(let i=0;i<questions.length;i++){
      f.player();const before=f.spoken.length;f.w.document.querySelector('[onclick="STEPUP_U2_EXAM.listen()"]').click();
      const speech=f.spoken.slice(before);assert.equal(speech.length,7);assert.match(speech[0].text,/job at the TV station/);assert.match(speech[6].text,/organized, reliable, hardworking/);
      assert.ok(speech.every(s=>s.lang===s.voice.lang&&s.rate>0));assert.match(f.w.document.querySelector('#u2ListeningStatus').textContent,/Playing/);
      f.api.listen();assert.equal(f.spoken.length,before+14);f.api.stopAudio();assert.match(f.w.document.querySelector('#u2ListeningStatus').textContent,/Stopped/);
      await f.answer(questions[i].answer);if(i<questions.length-1)await f.api.next();
    }
    assert.equal(f.writes.length,4);assert.equal(f.errors.length,0);
  }finally{f.dom.window.close();}
});

test('direct listening entry uses the same question player as the student journey',()=>{
  const f=fixture();try{f.w.STEPUP_JOURNEY.startListening('u2');f.player();f.api.listen();assert.equal(f.spoken.length,7);}finally{f.dom.window.close();}
});

test('listening feedback still allows replay to check the evidence',async()=>{
  const f=fixture();try{
    f.api.start('listening');const q=f.bank.find(q=>q.section==='listening');await f.answer((q.answer+1)%4);
    f.player();f.api.listen();assert.equal(f.spoken.length,7);assert.match(f.w.document.querySelector('.journey-feedback h2').textContent,/Not quite/);
  }finally{f.dom.window.close();}
});

test('the decorated journey preserves the reading and listening media and historical records',async()=>{
  const f=fixture();try{
    const old=[{trainingId:'journey-u2-reading',answers:[{question_id:'legacy-u2-reading',correct:true}],percentage:100,submittedAt:'2026-09-01'},
      {trainingId:'mastery-certificate-u2',recordKind:'certificate',certificateEarned:true,percentage:100,submittedAt:'2026-09-01'}];
    const original=JSON.stringify(old),requirements=JSON.stringify(f.api.getCertificateRequirements());
    ['journey-focus.js','stability-fixes.js','stepup-athari.js','stepup-celebrate.js','stepup-mastery.js'].forEach(f.load);
    f.hydrate(old);f.api.open();await wait(350);
    f.api.readingLesson();f.beginReading();await wait(30);f.passage();
    f.api.start('listening');await wait(30);f.player();
    assert.equal(JSON.stringify(old),original);assert.equal(JSON.stringify(f.api.getCertificateRequirements()),requirements);
    assert.equal(f.writes.length,0);assert.equal(f.summaries.length,0);assert.equal(f.errors.length,0);
    f.w.STEPUP_JOURNEY.startReading('u1');assert.ok(f.w.document.querySelector('.journey-passage'));
    f.w.STEPUP_JOURNEY.startListening('u1');assert.ok(f.w.document.querySelector('[onclick*="playAudio"]'));
  }finally{f.dom.window.close();}
});

test('the Unit 2 conversation uses consistent ordinary voices rather than the first device effects',()=>{
  const f=fixture();try{
    const alex={name:'Alex',lang:'en-US'},daniel={name:'Daniel',lang:'en-GB'};
    f.w.speechSynthesis.getVoices=()=>[{name:'Albert',lang:'en-US'},{name:'Bad News',lang:'en-US'},alex,daniel];
    f.api.start('listening');f.api.listen();
    assert.equal(f.spoken.length,7);
    for(let i=0;i<7;i++){
      const expected=i%2===0?daniel:alex;
      assert.equal(f.spoken[i].voice,expected);assert.equal(f.spoken[i].lang,expected.lang);assert.equal(f.spoken[i].pitch,1);
    }
    assert.equal(f.writes.length,0);assert.equal(f.summaries.length,0);
  }finally{f.dom.window.close();}
});

test('the device voice filter protects Unit 1 and Unit 2 reading while Unit 3 uses original audio',()=>{
  const f=fixture();try{
    const ordinary={name:'Samantha',lang:'en-US'};
    f.w.speechSynthesis.getVoices=()=>[{name:'Albert',lang:'en-US'},{name:'Bad News',lang:'en-US'},ordinary];
    f.w.STEPUP_U1_REVIEW.start('listening');f.w.STEPUP_U1_REVIEW.playAudio();assert.equal(f.spoken.at(-1).voice,ordinary);
    const spokenBefore=f.spoken.length;let played=false;
    f.w.HTMLMediaElement.prototype.play=function(){played=true;return Promise.resolve();};
    f.w.HTMLMediaElement.prototype.pause=function(){};
    f.w.STEPUP_U3_REVIEW.start('listening');f.w.STEPUP_U3_REVIEW.listen();assert.ok(played);assert.equal(f.spoken.length,spokenBefore);
    f.api.start('reading');f.api.listenReading();assert.equal(f.spoken.at(-1).voice,ordinary);
    assert.match(f.spoken.at(-1).text,/JobPool/);
  }finally{f.dom.window.close();}
});

test('a conversation with only one ordinary speaker does not select an effect for the other role',()=>{
  const f=fixture();try{
    const ordinary={name:'Samantha',lang:'en-US'};
    f.w.speechSynthesis.getVoices=()=>[{name:'Bad News',lang:'en-US'},ordinary];
    f.api.start('listening');f.api.listen();assert.equal(f.spoken.length,7);
    assert.ok(f.spoken.every(s=>s.voice===ordinary));
  }finally{f.dom.window.close();}
});

test('stale conversation callbacks cannot overwrite Stop or a newer replay',()=>{
  const f=fixture();try{
    f.api.start('listening');f.api.listen();
    const ended=f.spoken.at(-1).onend,failed=f.spoken[0].onerror;
    f.api.stopAudio();ended();failed();assert.match(f.w.document.querySelector('#u2ListeningStatus').textContent,/Stopped/);
    f.api.listen();ended();failed();assert.match(f.w.document.querySelector('#u2ListeningStatus').textContent,/Playing/);
    f.spoken.at(-1).onend();assert.match(f.w.document.querySelector('#u2ListeningStatus').textContent,/Finished/);
  }finally{f.dom.window.close();}
});

test('an error on the first conversation line stops the queue and offers replay',()=>{
  const f=fixture();try{
    f.api.start('listening');f.api.listen();const before=f.canceled;
    f.spoken[0].onerror();assert.ok(f.canceled>before);assert.match(f.w.document.querySelector('#u2ListeningStatus').textContent,/Audio stopped/);
    f.api.listen();assert.match(f.w.document.querySelector('#u2ListeningStatus').textContent,/Playing/);
    f.w.speechSynthesis.speak=()=>{throw new Error('playback failed');};
    f.api.listen();assert.match(f.w.document.querySelector('#u2ListeningStatus').textContent,/Audio stopped/);
  }finally{f.dom.window.close();}
});

test('published Unit 2 original audio uses the verified textbook track and does not synthesize speech',async()=>{
  const f=fixture();try{
    const crypto=require('node:crypto');
    const file=fs.readFileSync(path.join(root,'assets/audio/mega-goal-1/unit-02/conversation.mp3'));
    assert.equal(file.length,1714642);
    assert.equal(crypto.createHash('sha256').update(file).digest('hex'),'acd7187cd6c4acd279ca686fc6cef2a3dcf8de26b51dd875db50343cd1cc942f');
    let played=0,paused=0,loaded=0;
    f.w.HTMLMediaElement.prototype.play=function(){played++;this.dispatchEvent(new f.w.Event('play'));return Promise.resolve();};
    f.w.HTMLMediaElement.prototype.pause=function(){paused++;};
    f.w.HTMLMediaElement.prototype.load=function(){loaded++;};
    f.load('stepup-student-audio.js');
    f.api.start('listening');await wait(20);
    const audio=f.w.document.querySelector('.student-view .u2-listening-player audio');
    assert.ok(audio);assert.equal(audio.getAttribute('src'),'assets/audio/mega-goal-1/unit-02/conversation.mp3');
    const status=f.w.document.querySelector('.stepup-audio-status');
    assert.ok(status);assert.equal(f.w.document.querySelectorAll('.stepup-audio-status').length,1);
    f.api.listen();assert.equal(played,1);assert.equal(f.spoken.length,0);
    audio.dispatchEvent(new f.w.Event('error'));
    const retry=status.querySelector('button');assert.equal(retry.hidden,false);retry.click();await wait(10);
    assert.equal(loaded,1);assert.equal(played,2);assert.equal(retry.hidden,true);
    f.api.stopAudio();assert.ok(paused>0);
    const before=paused;f.w.PROVE.setStudentTab('home');await wait(20);assert.ok(paused>before);
    assert.equal(f.w.document.querySelector('.stepup-audio-status'),null);
    assert.equal(f.writes.length,0);
  }finally{f.dom.window.close();}
});
