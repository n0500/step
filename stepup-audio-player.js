/* Consistent native audio controls for student exercises. No scoring or storage changes. */
(function(){
 'use strict';
 const players=new Map();
 let active=null,scheduled=false,ttsAnchor=null,ttsStop=null;
 function stopSpeech(){try{window.speechSynthesis?.cancel();}catch(_){}}
 function pause(a){try{a.pause();}catch(_){}}
 function stop(a){pause(a);try{a.currentTime=0;}catch(_){}}
 function stopAll(except){for(const a of players.keys())if(a!==except)pause(a);if(active!==except)active=null;}
 function watchSpeech(anchor,stopFn){ttsAnchor=anchor||null;ttsStop=typeof stopFn==='function'?stopFn:null;}
 function clearSpeech(){ttsAnchor=null;ttsStop=null;}
 function attach(a){
   if(players.has(a))return;
   a.controls=true;a.setAttribute('playsinline','');a.preload=a.preload||'metadata';
   const panel=document.createElement('div');panel.className='stepup-audio-actions';
   const status=document.createElement('small');status.className='stepup-audio-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
   const buttons=document.createElement('div');
   const replay=document.createElement('button');replay.type='button';replay.textContent='↻ Replay';
   const stopBtn=document.createElement('button');stopBtn.type='button';stopBtn.textContent='■ Stop';
   const retry=document.createElement('button');retry.type='button';retry.textContent='Retry audio';retry.hidden=true;
   buttons.append(replay,stopBtn,retry);panel.append(buttons,status);a.insertAdjacentElement('afterend',panel);
   const say=s=>status.textContent=s;
   const failed=()=>{retry.hidden=false;say('Audio could not load or play. Check your connection and retry.');};
   const ready=()=>{retry.hidden=true;say('Ready · Play or replay the recording.');};
   const play=()=>{try{Promise.resolve(a.play()).catch(failed);}catch(_){failed();}};
   const handlers={
    loadedmetadata:ready,canplay:ready,playing:()=>{retry.hidden=true;say('Playing audio…');},
    play:()=>{stopAll(a);stopSpeech();clearSpeech();active=a;},
    ended:()=>{say('Finished · Replay anytime.');if(active===a)active=null;},
    waiting:()=>say('Loading audio…'),stalled:()=>{retry.hidden=false;say('Audio is taking longer to load. Retry if needed.');},error:failed
   };
   for(const [type,handler] of Object.entries(handlers))a.addEventListener(type,handler);
   replay.addEventListener('click',()=>{try{a.currentTime=0;}catch(_){}play();});
   stopBtn.addEventListener('click',()=>{stop(a);say('Stopped · Replay anytime.');});
   retry.addEventListener('click',()=>{retry.hidden=true;say('Reloading audio…');try{a.load();play();}catch(_){failed();}});
   players.set(a,{panel,handlers});
   if(a.error)failed();else if(a.readyState>0)ready();else say('Tap Play to listen.');
 }
 function scan(){
   scheduled=false;
   if(ttsAnchor&&!ttsAnchor.isConnected){const fn=ttsStop;clearSpeech();try{fn?fn():stopSpeech();}catch(_){}}
   for(const [a,x] of players)if(!a.isConnected||!a.closest('.student-view')){
     pause(a);for(const [type,handler] of Object.entries(x.handlers))a.removeEventListener(type,handler);
     x.panel.remove();players.delete(a);if(active===a)active=null;
   }
   document.querySelectorAll('.student-view audio').forEach(attach);
 }
 const style=document.createElement('style');style.id='stepup-audio-style';
 style.textContent='.stepup-audio-actions{display:grid;gap:5px;margin:8px 0 12px;text-align:left}.stepup-audio-actions>div{display:flex;flex-wrap:wrap;gap:8px}.stepup-audio-actions button{min-height:40px;padding:8px 13px;border:1px solid #c6d6e4;border-radius:10px;background:#fff;color:#254c72;font-weight:700;cursor:pointer}.stepup-audio-actions button[hidden]{display:none!important}.stepup-audio-status{display:block;color:#49627b;font-size:12px;line-height:1.5}';
 document.head.appendChild(style);
 const schedule=()=>{if(!scheduled){scheduled=true;queueMicrotask(scan);}};
 const observer=new MutationObserver(schedule);observer.observe(document.body,{childList:true,subtree:true});
 window.addEventListener('pagehide',()=>{stopAll();stopSpeech();clearSpeech();});
 window.STEPUP_AUDIO={watchSpeech,clearSpeech,stopAll,scan};scan();
})();
