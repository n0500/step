/* STEP UP — original audio reliability, student exercises only. */
(function(){
 'use strict';
 const selector='.student-view audio';
 const tracked=new Map();
 const speechSelector='.student-view .u1-audio-status,.student-view #u2ListeningStatus,.student-view .u2-reading-layout,.student-view .fix-audio-note';
 let speechOwners=new Set();
 function pause(a){try{a.pause()}catch(_){}}
 function cancelSpeech(){try{window.speechSynthesis?.cancel()}catch(_){}}
 function stopAll(){tracked.forEach((_,a)=>pause(a));cancelSpeech();}
 function enhance(a){
   if(tracked.has(a))return;
   const wrap=document.createElement('div');wrap.className='stepup-audio-status';
   wrap.innerHTML='<span role="status" aria-live="polite">Ready to play · Replay anytime.</span><button type="button" hidden>Retry audio</button>';
   a.insertAdjacentElement('afterend',wrap);
   const msg=wrap.querySelector('span'),retry=wrap.querySelector('button');
   function status(s,failed=false){msg.textContent=s;retry.hidden=!failed;}
   function playing(){tracked.forEach((_,other)=>{if(other!==a)pause(other)});cancelSpeech();status('Playing original recording…');}
   function failed(){status('Audio could not load or play. Check your connection and retry.',true);}
   function ready(){status('Ready to play · Replay anytime.');}
   const events={play:playing,playing:playing,ended:()=>status('Finished · Replay anytime.'),error:failed,waiting:()=>status('Loading audio…'),loadedmetadata:ready,canplay:()=>{if(a.paused)ready();}};
   for(const [event,fn] of Object.entries(events))a.addEventListener(event,fn);
   retry.addEventListener('click',()=>{
     if(!a.isConnected)return;
     status('Loading audio…');
     try{a.load();Promise.resolve(a.play()).catch(()=>{if(a.isConnected)failed()});}catch(_){failed()}
   });
   tracked.set(a,{wrap,events});
   if(a.error)failed();
 }
 function scan(){
   for(const [a,record] of tracked){if(!a.isConnected||!a.matches(selector)){pause(a);for(const [event,fn] of Object.entries(record.events))a.removeEventListener(event,fn);record.wrap.remove();tracked.delete(a);}}
   const owners=new Set(document.querySelectorAll(speechSelector));
   if([...speechOwners].some(el=>!owners.has(el)))cancelSpeech();
   speechOwners=owners;
   document.querySelectorAll(selector).forEach(enhance);
 }
 const css=document.createElement('style');
 css.textContent='.student-view .stepup-audio-status{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:6px 0 10px;font-size:12px;color:#536c7f}.student-view .stepup-audio-status button{border:1px solid #b9cfe1;border-radius:9px;background:#fff;color:#214f75;padding:8px 12px;font:inherit;font-weight:700}.student-view .stepup-audio-status button[hidden]{display:none!important}';
 document.head.appendChild(css);
 new MutationObserver(scan).observe(document.body,{childList:true,subtree:true});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)stopAll();});
 window.addEventListener('pagehide',stopAll);
 window.STEPUP_AUDIO={stopAll,scan,originalPlayer(unit){const n=String(unit).padStart(2,'0');return '<audio controls preload="metadata" playsinline aria-label="Original textbook conversation" style="width:100%;min-height:48px" src="assets/audio/mega-goal-1/unit-'+n+'/conversation.mp3"></audio>';}};
 scan();
})();
