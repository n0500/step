/* StepUp — verified teacher certificate roster.
   Uses the SAME required-question IDs and 80% mastery rule as unit certificates.
   "Earned" means unlocked and available, not proof of file download. */
(function(){
  'use strict';
  const REQUIRED_MASTERY = 80;
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, c =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  function requirements(){
    const mods = [
      ['u1',window.STEPUP_U1_REVIEW],
      ['u2',window.STEPUP_U2_EXAM],
      ['u3',window.STEPUP_U3_REVIEW],
      ['u4',null],['u5',null],['u6',null]
    ];
    const available=(window.STEPUP_JOURNEY?.data?.units || []);
    return mods.filter(([unitId])=>available.some(u=>u.id===unitId)).map(([unitId,mod])=>{
      const questions=typeof mod?.getCertificateRequirements==='function'
        ? mod.getCertificateRequirements() : window.STEPUP_MASTERY?.requirements?.(unitId)||null;
      return {unitId,questions:Array.isArray(questions) ? questions : null,
        unit:available.find(u=>u.id===unitId)};
    });
  }

  function evaluateUnit(unitId, attempts, questions){
    if(!Array.isArray(questions) || !questions.length)
      return {earned:false,answered:0,total:0,accuracy:0};
    const target = new Map(), sections = new Map();
    questions.forEach(q=>{
      const key=String(q.section)+'|'+String(q.questionId);
      target.set(key,{answered:false,correct:false});
      sections.set(String(q.trainingId),String(q.section));
    });
    (attempts || []).forEach(a=>{
      if(!a) return;
      if(a.recordKind==='question'){
        if(a.examUnit!==unitId) return;
        const key=String(a.examSection)+'|'+String(a.questionId);
        const entry=target.get(key);
        if(!entry)return;
        entry.answered=true;
        if(a.correct===true || a.bestCorrect===true)entry.correct=true;
      }else if(Array.isArray(a.answers)){
        const section=sections.get(String(a.trainingId));
        if(!section)return;
        a.answers.forEach(answer=>{
          const id=answer?.question_id || answer?.questionId;
          const entry=target.get(section+'|'+String(id));
          if(!entry)return;
          entry.answered=true;
          if(answer.correct===true || answer.bestCorrect===true)entry.correct=true;
        });
      }
    });
    let answered=0,correct=0;
    target.forEach(v=>{if(v.answered)answered++;if(v.correct)correct++;});
    const accuracy=answered?Math.round(correct/answered*100):0;
    return {earned:answered===target.size && accuracy>=REQUIRED_MASTERY,
      answered,total:target.size,accuracy,correct};
  }

  function buildRows(students, attempts, classId, sources){
    const groups=new Map();
    (attempts||[]).forEach(a=>{
      if(!a?.studentId)return;
      if(!groups.has(a.studentId))groups.set(a.studentId,[]);
      groups.get(a.studentId).push(a);
    });
    return (students||[]).filter(s=>s.classId===classId && s.role==='student').map(s=>{
      const studentAttempts=groups.get(s.id)||[];
      const units=sources.filter(item=>item.questions?.length)
        .map(item=>{
          // Use the same saved-question and complete-review policy as the student.
          const result=window.STEPUP_MASTERY?.status?.(item.unitId,studentAttempts);
          return {unitId:item.unitId,number:item.unit.number,title:item.unit.title,
            earned:!!result?.earned,accuracy:result?.accuracy||0,mode:result?.mode||'pending',
            fullReview:result?.fullReview?.qualifies?result.fullReview:null};
        })
        .filter(u=>u.earned);
      return {id:s.id,name:s.displayName||'Student',units};
    }).filter(row=>row.units.length)
      .sort((a,b)=>a.name.localeCompare(b.name,'ar',{sensitivity:'base'}));
  }

  let lastExport={rows:[],cls:null},onlyReviews=false;
  function setReviewFilter(value){onlyReviews=!!value;window.PROVE?.setTeacherTab?.('certificates');}
  function ensureCSS(){
    if(document.getElementById('stepupTeacherCertificatesCSS'))return;
    const style=document.createElement('style');style.id='stepupTeacherCertificatesCSS';
    style.textContent=`
      .sct-wrap{max-width:1220px;margin:0 auto;text-align:left}
      .sct-heading{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px;margin-bottom:18px}
      .sct-heading h1{font-size:clamp(23px,2.4vw,32px);margin:4px 0}
      .sct-heading p{max-width:820px;line-height:1.8;margin:5px 0;color:#566276}
      .sct-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:16px 0}
      .sct-stat{background:#fff;border:1px solid #dfe9f2;border-radius:16px;padding:18px}
      .sct-stat span{display:block;color:#576579;font-weight:650;font-size:14px}
      .sct-stat strong{display:block;color:#173b55;font-size:31px;margin-top:5px;font-variant-numeric:tabular-nums}
      .sct-row-units{display:flex;flex-wrap:wrap;gap:7px}
      .sct-unit{display:inline-flex;align-items:center;gap:7px;border-radius:999px;background:#eaf6f4;color:#185f60;padding:8px 13px;font-weight:750;font-size:14px;border:1px solid #bfe5df}
      .sct-unit b{font-variant-numeric:tabular-nums;font-size:12px;color:#496476}
      .sct-wrap .sct-table th,.sct-wrap .sct-table td{text-align:left;vertical-align:middle;line-height:1.7}
      .sct-wrap .sct-table th{white-space:nowrap}
      .sct-note{font-size:13px;color:#586777;line-height:1.8;margin-top:10px}
      .sct-empty{text-align:center;color:#64748b;padding:35px 12px;line-height:1.9}
      .sct-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
      .sct-wrap .teacher-report-toolbar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px}
      .sct-wrap .teacher-report-toolbar .field{min-width:230px}
      @media(max-width:680px){.sct-stats{grid-template-columns:1fr}.sct-heading{align-items:flex-start}.sct-wrap .sct-table{min-width:550px}}
      @media print{.sct-actions,.sct-wrap .teacher-report-toolbar .field{display:none!important}.sct-wrap{max-width:none}}
    `;
    document.head.appendChild(style);
  }

  function render({students,attempts,classes,cls,classSelectHTML}){
    ensureCSS();
    if(!cls)return '<section class="card" dir="ltr">Create a class first to view student certificates.</section>';
    const sources=requirements();
    const unavailable=sources.filter(s=>!s.questions?.length);
    const roster=(students||[]).filter(s=>s.role==='student'&&s.classId===cls.id);
    const allRows=buildRows(roster,attempts,cls.id,sources);
    const reviewRows=allRows.map(row=>({...row,units:row.units.filter(u=>u.fullReview)})).filter(row=>row.units.length);
    const rows=onlyReviews?reviewRows:allRows;
    const reviewCertificates=reviewRows.reduce((n,row)=>n+row.units.length,0);
    const certificates=rows.reduce((n,row)=>n+row.units.length,0);
    lastExport={rows,cls};
    const tableRows=rows.map((row,i)=>`
      <tr>
        <td>${i+1}</td>
        <td><strong>${esc(row.name)}</strong></td>
        <td><div class="sct-row-units">${row.units.map(u=>`
          <span class="sct-unit" title="${esc(u.title)}">Unit ${Number(u.number)}
          <b>${onlyReviews?u.fullReview.accuracy:u.accuracy}%</b></span>`).join('')}</div></td>
        <td><strong>${row.units.length}</strong></td>
      </tr>`).join('');
    const message=unavailable.length
      ? '<div class="notice">Some unit requirements could not be verified. Certificates appear only after all required questions are verified.</div>'
      : '';
    return `<section class="teacher-reports-v2 sct-wrap" dir="ltr">
      <div class="sct-heading">
        <div><div class="eyebrow">StepUp · Certificates</div>
          <h1>Unit Mastery Certificates</h1>
          <p>Unit certificates are available after completing the required questions with at least 80% mastery, including saved Practice Again reviews. Previously earned certificates remain valid.</p></div>
        <div class="sct-actions">
          <button type="button" class="btn btn-secondary" onclick="PROVE.setTeacherTab('certificates')">Refresh List</button>
          <button type="button" class="btn btn-primary" onclick="STEPUP_CERT_REPORT.exportCSV()">Export List (CSV)</button>
        </div>
      </div>
      <div class="teacher-report-toolbar card" dir="ltr">
        ${classSelectHTML}
        <div class="teacher-report-code"><span>Class Code</span><strong dir="ltr">${esc(cls.code||'')}</strong></div>
      </div>
      ${message}
      <div class="sct-actions" role="group" aria-label="Certificate source">
        <button type="button" class="btn ${onlyReviews?'btn-secondary':'btn-primary'}" aria-pressed="${!onlyReviews}" onclick="STEPUP_CERT_REPORT.setReviewFilter(false)">All Unit Certificates</button>
        <button type="button" class="btn ${onlyReviews?'btn-primary':'btn-secondary'}" aria-pressed="${onlyReviews}" onclick="STEPUP_CERT_REPORT.setReviewFilter(true)">Practice Again Certificates</button>
      </div>
      <p class="sct-note sct-review-count">Practice Again: <strong>${reviewRows.length} students</strong> · <strong>${reviewCertificates} mastered unit reviews</strong>. Their unit certificates are available.</p>
      <div class="sct-stats">
        <div class="sct-stat"><span>Class Students</span><strong>${roster.length}</strong></div>
        <div class="sct-stat"><span>${onlyReviews?'Practice Again Certificate Holders':'Students with Certificates'}</span><strong>${rows.length}</strong></div>
        <div class="sct-stat"><span>${onlyReviews?'Mastered Practice Again Reviews':'Total Earned Unit Certificates'}</span><strong>${certificates}</strong></div>
      </div>
      <div class="card teacher-students-table">
        <div class="teacher-card-head"><div><h2>Certificate Roster — ${esc(cls.name)}</h2></div><span class="teacher-code-pill">${rows.length} students</span></div>
        <div class="table-wrap"><table class="sct-table">
          <thead><tr><th>No.</th><th>Student Name</th><th>Mastered Units</th><th>Certificate Count</th></tr></thead>
          <tbody>${tableRows||'<tr><td colspan="4" class="sct-empty">'+(onlyReviews?'No completed Practice Again reviews have reached 80% mastery in this class yet.':'No students in this class have earned unit mastery certificates yet.')+'</td></tr>'}</tbody>
        </table></div>
      </div>
      <p class="sct-note">${onlyReviews?'This list shows verified complete Practice Again reviews with at least 80% correct.':'Certificates use saved answers from unit practice and complete Practice Again reviews with at least 80% mastery.'} Previously earned certificates remain valid. Earning a certificate does not mean its file has been downloaded.</p>
    </section>`;
  }
  function exportCSV(){
    const {rows,cls}=lastExport;
    if(!cls)return;
    const cells=[['Class','Student Name','Unit','Unit Title','Mastery %','Source']];
    rows.forEach(row=>row.units.forEach(u=>cells.push([cls.name,row.name,u.number,u.title,onlyReviews?u.fullReview.accuracy:u.accuracy,onlyReviews?'Practice Again':u.mode==='teacher-approved'?'Teacher approved':'Unit Mastery'])));
    const value=cells.map(row=>row.map(v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"').join(',')).join('\r\n');
    const link=document.createElement('a');
    const href=URL.createObjectURL(new Blob(['\uFEFF'+value],{type:'text/csv;charset=utf-8'}));
    link.href=href;
    link.download='StepUp-Certificates-'+String(cls.code||'class').replace(/[^a-zA-Z0-9_-]/g,'-')+'.csv';
    document.body.appendChild(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(href),1000);
  }

  window.STEPUP_CERT_REPORT={render,exportCSV,evaluateUnit,buildRows,setReviewFilter,requirements};
})();

