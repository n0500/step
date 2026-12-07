const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {JSDOM,VirtualConsole}=require('jsdom');
const root=path.join(__dirname,'..');
const wait=()=>new Promise(r=>setTimeout(r,0));
test('Native player offers replay, stop, retry, and pauses detached audio',async()=>{
 const d=new JSDOM('<div class="student-view"><audio src="test.mp3"></audio></div>',{url:'https://n0500.github.io/step/',runScripts:'outside-only',virtualConsole:new VirtualConsole()});
 const w=d.window,played=[],paused=[],loaded=[];let canceled=0,fail=false;
 w.HTMLMediaElement.prototype.play=function(){played.push(this);if(fail)return Promise.reject(Error('offline'));this.dispatchEvent(new w.Event('play'));this.dispatchEvent(new w.Event('playing'));return Promise.resolve();};
 w.HTMLMediaElement.prototype.pause=function(){paused.push(this);};
 w.HTMLMediaElement.prototype.load=function(){loaded.push(this);};
 w.speechSynthesis={cancel(){canceled++;}};
 try{
  w.eval(fs.readFileSync(path.join(root,'stepup-audio-player.js'),'utf8'));
  const a=w.document.querySelector('audio'),p=w.document.querySelector('.stepup-audio-actions'),[replay,stop,retry]=p.querySelectorAll('button');
  assert.ok(a.controls);assert.equal(retry.hidden,true);replay.click();await wait();assert.equal(played.length,1);assert.ok(canceled);
  stop.click();assert.equal(paused.at(-1),a);assert.match(p.textContent,/Stopped/);
  fail=true;replay.click();await wait();assert.equal(retry.hidden,false);assert.match(p.textContent,/could not load or play/);
  fail=false;retry.click();await wait();assert.equal(loaded.length,1);assert.equal(retry.hidden,true);
  a.dispatchEvent(new w.Event('error'));assert.equal(retry.hidden,false);
  w.document.querySelector('.student-view').innerHTML='<p>Next exercise</p>';await wait();assert.equal(paused.at(-1),a);assert.equal(w.document.querySelectorAll('.stepup-audio-actions').length,0);
  const anchor=w.document.querySelector('p');let stopped=0;w.STEPUP_AUDIO.watchSpeech(anchor,()=>stopped++);anchor.remove();await wait();assert.equal(stopped,1);
 }finally{d.window.close();}
});
test('Unit 1 original conversation asset matches the textbook manifest',()=>{
 const bytes=fs.readFileSync(path.join(root,'assets/audio/mega-goal-1/unit-01/conversation.mp3'));
 assert.equal(bytes.length,965710);assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),'35f0d60e3dd5473d07649a6445e603a7750f7f0e4f713b1cef2988632f121b58');
});
