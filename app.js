// StepUp UI + guided learning build 2026-09-12
(() => {
  const cfg = window.PROVEIT_CONFIG;
  const DATA = window.PROVEIT_DATA;
  const app = document.getElementById("app");
  const state = {
    fb: null, user: null, profile: null, route: "home",
    activeTraining: null, exam: null, classes: [], attempts: [],
    selectedClassId: null, selectedStudentId: null,
    studentTab: "home", teacherTab: "home", classMode: null
  };

  const esc = (s="") => String(s).replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[m]));
  const uid = () => "loc_" + Math.random().toString(36).slice(2,10);
  const nowISO = () => new Date().toISOString();
  const fmtTime = sec => `${Math.floor(sec/60)}:${String(sec%60).padStart(2,"0")}`;
  const slug = s => String(s).toLowerCase().trim().replace(/\s+/g," ").replace(/[^\p{L}\p{N}]+/gu,"-").replace(/^-|-$/g,"");
  // Release 6 opens the completed Unit 6 for the three designated classes.
  // Persisted teacher choices made after this release remain authoritative.
  const UNIT_ACCESS_RELEASE = 6;
  const U6_RELEASE_CLASSES = new Set(['MG1-2DYU','MG1-KRCT','MG1-Z7PI']);
  function releasedOpenUnitIds(record){
    const ids=[...(record?.openUnits||["u1"])];
    const release=Number(record?.unitAccessRelease||0);
    if(release<3&&!ids.includes("u3"))ids.push("u3");
    if(release<5&&!ids.includes("u5"))ids.push("u5");
    if(release<6&&U6_RELEASE_CLASSES.has(String(record?.code||"").trim().toUpperCase())&&!ids.includes("u6"))ids.push("u6");
    if(!ids.includes("u1"))ids.unshift("u1");
    return [...new Set(ids)].sort((a,b)=>Number(a.slice(1))-Number(b.slice(1)));
  }
  function withReleasedUnitAccess(record){
    return record?{...record,openUnits:releasedOpenUnitIds(record)}:record;
  }
  async function sha256(txt){
    const data = new TextEncoder().encode(txt);
    const hash = await crypto.subtle.digest("SHA-256",data);
    return [...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,"0")).join("");
  }

  /* Teacher-only libraries (QR, PDF, Excel ≈1.5 MB) load on demand instead of
     for every student on every visit. */
  const LIBS={
    qrcode:"https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js",
    jspdf:"https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js",
    html2canvas:"https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js",
    xlsx:"https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"
  };
  const libLoads={};
  function loadLib(name){
    if(!libLoads[name])libLoads[name]=new Promise(res=>{
      const sc=document.createElement("script");sc.src=LIBS[name];sc.async=true;
      sc.onload=()=>res(true);sc.onerror=()=>{delete libLoads[name];res(false);};
      document.head.appendChild(sc);
    });
    return libLoads[name];
  }
  function loadLibs(names){return Promise.all(names.map(loadLib));}
  function prefetchTeacherLibs(){
    const go=()=>loadLibs(Object.keys(LIBS));
    if("requestIdleCallback" in window)requestIdleCallback(go,{timeout:4000});else setTimeout(go,2500);
  }

  function initFirebase(){
    try{
      if(!cfg.firebase.enabled) return null;
      if(!firebase.apps.length) firebase.initializeApp(cfg.firebase);
      return {auth: firebase.auth(), db: firebase.firestore()};
    }catch(e){ console.warn(e); return null; }
  }
  state.fb = initFirebase();

  const local = {
    get(k, fallback){ try{return JSON.parse(localStorage.getItem("proveit_"+k)) ?? fallback}catch{return fallback} },
    set(k,v){localStorage.setItem("proveit_"+k,JSON.stringify(v))},
    users(){return this.get("users",[])},
    classes(){return this.get("classes",[])},
    attempts(){return this.get("attempts",[])},
    saveUser(u){let a=this.users().filter(x=>x.id!==u.id);a.push(u);this.set("users",a)},
    saveClass(c){let a=this.classes().filter(x=>x.id!==c.id);a.push(c);this.set("classes",a)},
    saveAttempt(at){let a=this.attempts();a.push(at);this.set("attempts",a)}
  };

  function classCodeFromUrl(){
    const code=new URLSearchParams(window.location.search).get("class");
    return code ? code.trim().toUpperCase() : "";
  }

  async function boot(){
    if(state.fb){
      state.fb.auth.onAuthStateChanged(async user=>{
        state.user=user||null;
        if(user){
          await loadProfile();
          await renderDashboard();
        }else{
          state.profile=null;
          window.STEPUP_U6_READING?.reset();
          const classCode=classCodeFromUrl();
          if(classCode) await renderClassJoin(classCode);
          else renderLanding();
        }
      });
    } else {
      const sess = local.get("session",null);
      if(sess){
        state.user={uid:sess.uid,email:sess.email||null};
        state.profile=local.users().find(x=>x.id===sess.uid)||null;
        if(state.profile) return renderDashboard();
      }
      const classCode=classCodeFromUrl();
      if(classCode) await renderClassJoin(classCode);
      else renderLanding();
    }
  }

  async function loadProfile(){
    if(!state.fb || !state.user) return;
    const snap = await state.fb.db.collection("users").doc(state.user.uid).get();
    state.profile = snap.exists ? {id:snap.id,...snap.data()} : null;
  }

  // Synchronize the visible student profile from the committed server document.
  // The user UID, existing learning progress and authentication are unchanged.
  async function refreshStudentProfile(expectedName=""){
    if(!state.fb || !state.user || state.profile?.role!=="student") return false;
    const accountId=state.user.uid;
    const snap=await state.fb.db.collection("users").doc(accountId).get({source:"server"});
    if(!snap.exists || snap.data().role!=="student") return false;
    const actualName=String(snap.data().displayName||"").trim().replace(/\s+/g," ");
    if(expectedName && actualName!==String(expectedName).trim().replace(/\s+/g," "))return false;
    if(state.user.uid!==accountId) return false;
    state.profile={id:snap.id,...snap.data()};
    state.studentTab="profile";
    await renderStudent();
    return true;
  }

  function shell(content, title=""){
    const isStudent=state.profile?.role==="student";
    const initial=esc((state.profile?.displayName||"S").trim().charAt(0).toUpperCase()||"S");
    return `
      <header class="appbar ${isStudent?"student-appbar":""}">
        <div class="brand"><div class="logo">SU</div><div><strong>StepUp</strong><small>${state.profile?.role==="teacher"?"Teacher dashboard · Learning and mastery":`Learn • Master • Practice • Progress${title?` • ${esc(title)}`:""}`}</small></div></div>
        <div class="nav-actions">
          ${state.profile?(isStudent
            ?`<button class="student-header-avatar" aria-label="Open profile" onclick="PROVE.setStudentTab('profile')">${initial}</button>`
            :`<span>${esc(state.profile.displayName||state.profile.name||state.profile.role)}</span>${state.profile.role==="teacher"?`<button class="btn btn-outline teacher-profile-btn" onclick="PROVE.setTeacherTab('profile')" aria-label="Profile">👤</button>`:""}<button class="btn btn-outline" onclick="PROVE.logout()">Logout</button>`):""}
        </div>
      </header>
      ${content}`;
  }

  function renderLanding(){
    app.innerHTML = `
      <div class="auth-shell">
        <div class="card hero">
          <div class="hero-badge">✨ StepUp</div>
          <div class="eyebrow" style="margin-top:12px">Mega Goal 1 • Your Learning Journey</div>
          <h1>StepUp</h1>
          <p class="hero-subtitle">Learn • Master • Practice • Progress</p>
          <p class="muted">A light learning journey that helps you master the unit, practise STEP skills, and see your progress without feeling like extra homework.</p>
          ${!state.fb?`<div class="notice">Demo mode is active. Connect Firebase before sharing with students.</div>`:""}
          <h3>Choose your role</h3>
          <div class="auth-role">
            <div class="role-card active" data-role="student" onclick="PROVE.pickRole('student')"><strong>Student</strong><small>طالبة</small></div>
            <div class="role-card" data-role="teacher" onclick="PROVE.pickRole('teacher')"><strong>Teacher</strong><small>معلمة</small></div>
            <div class="role-card" data-role="owner" onclick="PROVE.pickRole('owner')"><strong>Owner</strong><small>المالكة</small></div>
          </div>
          <div id="authBox"></div>
        </div>
      </div>`;
    pickRole("student");
  }

  function pickRole(role){
    document.querySelectorAll(".role-card").forEach(x=>x.classList.toggle("active",x.dataset.role===role));
    const box=document.getElementById("authBox");
    if(role==="student"){
      box.innerHTML=`
        <div style="margin-top:18px">
          <div class="form-grid">
            <div class="field"><label>Full name / الاسم الكامل</label><input id="stName" autocomplete="name"></div>
            <div class="field"><label>Class code / كود الفصل</label><input id="stClassCode" autocapitalize="characters"></div>
            <div class="field"><label>PIN (4 digits)</label><input id="stPin" type="password" inputmode="numeric" maxlength="4" autocomplete="current-password"></div>
          </div>
          <div class="quick-entry-note">Existing students only. New account registration is closed. / الدخول للحسابات الحالية فقط؛ تم إيقاف إنشاء الحسابات الجديدة.</div>
          <button class="btn btn-primary" style="margin-top:12px" onclick="PROVE.studentContinue()">Continue</button>
        </div>`;
    } else {
      box.innerHTML=`
        <div class="form-grid" style="margin-top:18px">
          <div class="field"><label>Email</label><input id="authEmail" type="email"></div>
          <div class="field"><label>Password</label><input id="authPassword" type="password"></div>
        </div>
        <div style="display:flex;gap:8px;margin-top:12px">
          <button class="btn btn-primary" onclick="PROVE.emailLogin('${role}')">Sign in</button>
          
        </div>
        <p class="muted" style="font-size:12px">${role==="owner"?"Owner account must match the owner email configured in Firebase.":"Teacher sign-in is available for existing accounts only."}</p>`;
    }
  }

  async function renderClassJoin(classCode){
    const classObj=await findClassByCode(classCode);
    if(!classObj){
      history.replaceState({}, "", window.location.pathname);
      renderLanding();
      setTimeout(()=>alert("This class link is not valid."),50);
      return;
    }
    app.innerHTML=`
      <div class="auth-shell">
        <div class="card student-entry-card">
          <div class="student-entry-head">
            <div class="hero-badge">StepUp</div>
            <div class="eyebrow" style="margin-top:12px">Student Access</div>
            <h1>Welcome 👋</h1>
            <p class="hero-subtitle">Learn • Master • Practice • Progress</p>
            <div class="class-badge">📘 ${esc(classObj.name||"Your Class")}</div>
            ${classObj.school?`<p class="muted">${esc(classObj.school)}</p>`:""}
          </div>
          <div class="form-grid">
            <div class="field"><label>Full name / الاسم الكامل</label><input id="stName" autocomplete="name"></div>
            <div class="field"><label>PIN (4 digits)</label><input id="stPin" type="password" inputmode="numeric" maxlength="4" autocomplete="current-password"></div>
          </div>
          <div class="quick-entry-note">Use your registered name and PIN. New account registration is closed. / استخدمي اسمك ورمز PIN المسجلين؛ إنشاء الحسابات الجديدة مغلق.</div>
          <button class="btn btn-primary" style="width:100%;margin-top:14px" onclick="PROVE.studentContinue('${esc(classCode)}')">Continue</button>
        </div>
      </div>`;
  }

  function goMainLogin(){
    history.replaceState({}, "", window.location.pathname);
    renderLanding();
  }

  async function studentCreds(name,classCode,pin){
    const normalized = `${classCode.toUpperCase().trim()}|${name.toLowerCase().trim().replace(/\s+/g," ")}`;
    const h = await sha256(normalized);
    return { email:`s_${h.slice(0,24)}@students.proveit.local`, password:`${pin}Aa!${h.slice(0,4)}` };
  }

  async function studentContinue(forcedClassCode=""){
    const name=(document.getElementById("stName")?.value||"").trim();
    const classCode=(forcedClassCode || document.getElementById("stClassCode")?.value || "").trim().toUpperCase();
    const pin=(document.getElementById("stPin")?.value||"").trim();
    if(!name || !classCode || !/^\d{4}$/.test(pin)){
      return alert("أدخلي الاسم الكامل ورمز PIN المكوّن من 4 أرقام.");
    }
    const classObj=await findClassByCode(classCode);
    if(!classObj) return alert("تعذّر العثور على الفصل. تأكدي من رابط الفصل أو رمزه.");
    const c=await studentCreds(name,classCode,pin);
    if(state.fb){
      try{
        const cr=await state.fb.auth.signInWithEmailAndPassword(c.email,c.password);
        const profile=await state.fb.db.collection("users").doc(cr.user.uid).get();
        if(!profile.exists){
          await state.fb.auth.signOut();
          return alert("ملف الحساب غير متاح. يرجى التواصل مع المعلمة لاستعادته.");
        }
        return; // Firebase auth observer displays the existing dashboard.
      }catch(e){
        return alert("تعذّر الدخول. تأكدي من الاسم ورمز PIN. إنشاء الحسابات الجديدة مغلق حاليًا.");
      }
    }
    const existing=local.users().find(x=>x.loginEmail===c.email);
    if(!existing) return alert("الحساب غير مسجل. تم إيقاف إنشاء الحسابات الجديدة في STEP UP.");
    if(existing.loginPassword!==c.password) return alert("رمز PIN غير صحيح. تواصلي مع معلمتك إذا نسيته.");
    local.set("session",{uid:existing.id,email:c.email});
    state.user={uid:existing.id,email:c.email};
    state.profile=existing;
    state.studentTab="home";
    return renderDashboard();
  }

  async function studentRegister(){
    return alert("إنشاء الحسابات الجديدة متوقف في STEP UP. يمكن الدخول بالحساب المسجل فقط.");
  }

  async function studentLogin(){
    const name=document.getElementById("stName").value.trim(), classCode=document.getElementById("stClassCode").value.trim().toUpperCase(), pin=document.getElementById("stPin").value.trim();
    if(!name || !classCode || !/^\d{4}$/.test(pin)) return alert("Enter full name, class code, and a 4-digit PIN.");
    const c=await studentCreds(name,classCode,pin);
    if(state.fb){
      try{await state.fb.auth.signInWithEmailAndPassword(c.email,c.password)}catch(e){alert("Login failed. Check name, class code and PIN.")}
    }else{
      const u=local.users().find(x=>x.loginEmail===c.email && x.loginPassword===c.password);
      if(!u)return alert("Profile not found.");
      local.set("session",{uid:u.id,email:c.email});state.user={uid:u.id,email:c.email};state.profile=u;renderDashboard();
    }
  }

  async function teacherRegister(){
    return alert("إنشاء الحسابات الجديدة متوقف في STEP UP. استخدمي حساب المعلمة الحالي.");
  }

  async function emailLogin(role){
    const email=document.getElementById("authEmail").value.trim(), password=document.getElementById("authPassword").value;
    if(state.fb){
      try{
        const cr=await state.fb.auth.signInWithEmailAndPassword(email,password);
        const snap=await state.fb.db.collection("users").doc(cr.user.uid).get();
        let prof=snap.exists?{id:snap.id,...snap.data()}:null;
        if(role==="owner" && email.toLowerCase()===cfg.ownerEmail.toLowerCase() && !prof){
          const p={role:"owner",displayName:"Owner",createdAt:nowISO()};await state.fb.db.collection("users").doc(cr.user.uid).set(p);prof={id:cr.user.uid,...p};
        }
        if(!prof || prof.role!==role){await state.fb.auth.signOut();return alert("This account is not registered for this role.");}
        state.profile=prof;renderDashboard();
      }catch(e){alert("Sign in failed: "+e.message)}
    } else {
      let u=local.users().find(x=>x.loginEmail===email && x.loginPassword===password && x.role===role);
      if(!u && role==="owner" && email.toLowerCase()===cfg.ownerEmail.toLowerCase()){
        const id=uid();u={id,role:"owner",displayName:"Owner",loginEmail:email,loginPassword:password,createdAt:nowISO()};local.saveUser(u);
      }
      if(!u)return alert("Account not found in demo mode.");
      local.set("session",{uid:u.id,email});state.user={uid:u.id,email};state.profile=u;renderDashboard();
    }
  }

  async function logout(){
    window.STEPUP_U6_READING?.reset();
    clearTeacherCache();
    if(state.fb) await state.fb.auth.signOut();
    else {localStorage.removeItem("proveit_session");state.user=null;state.profile=null;renderLanding();}
  }

  async function findClassByCode(code){
    if(state.fb){
      const d=await state.fb.db.collection("joinCodes").doc(code).get();
      if(!d.exists)return null;
      const j=d.data();
      return withReleasedUnitAccess({id:j.classId,code,name:j.className||"",teacherId:j.teacherId,school:j.school||"",openUnits:j.openUnits||["u1"],unitAccessRelease:j.unitAccessRelease});
    }
    return withReleasedUnitAccess(local.classes().find(x=>x.code===code)||null);
  }


  function navIcon(id){
    const icons={
      home:`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10.7 12 3l9 7.7v9.1a1.2 1.2 0 0 1-1.2 1.2H15v-6H9v6H4.2A1.2 1.2 0 0 1 3 19.8z"/></svg>`,
      honors:`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10v5a5 5 0 0 1-10 0zM7 5H3v2a4 4 0 0 0 5 4m9-6h4v2a4 4 0 0 1-5 4m-4 2v6m-4 2h8"/></svg>`,
      practice:`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H20v17H7.5A2.5 2.5 0 0 0 5 21.5z"/><path d="M5 4.5v17M9 6h7M9 10h7M9 14h5"/></svg>`,
      tools:`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 1.4 4.1L17.5 8.5l-4.1 1.4L12 14l-1.4-4.1-4.1-1.4 4.1-1.4z"/><path d="m18.5 13 .9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z"/></svg>`,
      progress:`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19V9M10 19V5M16 19v-7M22 19H2"/></svg>`,
      profile:`<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/></svg>`
    };
    return icons[id]||"";
  }

  function studentTabs(){
    const items=[["home","Home"],["journey","My Journey"],["progress","My Progress"],["assistant","Assistant"],["honors","لوحة الشرف"],["final-review","Final Review"]];
    return `<nav class="role-tabs student-nav" data-role="student" aria-label="Student navigation">${items.map(([id,label])=>`<button class="role-tab ${state.studentTab===id?"active":""}" data-student-tab="${id}" onclick="PROVE.setStudentTab('${id}')"><span class="student-nav-icon">${navIcon(id==="journey"||id==="final-review"?"practice":id==="assistant"?"tools":id)}</span><span class="student-nav-label">${label}</span></button>`).join("")}</nav>`;
  }

  const TEACHER_STUDENT_TABS=["reports","formative","certificates","motivation"];
  function teacherTabs(){
    const tab=state.teacherTab;
    const btn=(id,label,cls="")=>`<button type="button" class="role-tab ${cls} ${tab===id?"active":""}" ${tab===id?'aria-current="page"':''} data-tab="${id}" onclick="PROVE.setTeacherTab('${id}')">${label}</button>`;
    const inStudents=TEACHER_STUDENT_TABS.includes(tab);
    return `<nav class="role-tabs teacher-nav" data-role="teacher" dir="ltr" aria-label="Teacher dashboard sections">
      <div class="teacher-nav-main">
        ${btn("home","Home")}
        <button type="button" class="role-tab teacher-group-btn ${inStudents?"active":""}" data-group="students" onclick="PROVE.setTeacherTab('reports')">Students and Results</button>
        ${btn("pins","Student Access")}
        ${btn("classes","Classes and Units")}
        ${btn("classmode","Class Mode")}
        ${btn("final-review","Final Review")}
        <button type="button" class="role-tab" onclick="window.open('final-championship.html','_blank','noopener')">Final Championship</button>
        <button type="button" class="role-tab teacher-group-btn" data-group="tools" aria-expanded="false" aria-controls="teacherTools" onclick="window.STEPUP_TEACHER_NAV&&STEPUP_TEACHER_NAV.toggleTools()">Teaching Tools</button>
        <button class="teacher-refresh-btn" type="button" title="Refresh Data" aria-label="Refresh Data" onclick="PROVE.refreshTeacher()">↻</button>
      </div>
      <div class="teacher-subtabs" data-group="students" ${inStudents?"":"hidden"}>
        ${btn("reports","Student Results","teacher-sub")}
        ${btn("formative","Formative Assessment","teacher-sub")}
        ${btn("certificates","Unit Certificates","teacher-sub")}
        ${btn("motivation","Encouragement Cards","teacher-sub")}
      </div>
      <div id="teacherTools" class="teacher-subtabs" data-group="tools" hidden></div>
    </nav>`;
  }


  const FINAL_REVIEW_TOTALS=[19,17,15,17,27,24];
  const FINAL_REVIEW_GRAND_TOTAL=FINAL_REVIEW_TOTALS.reduce((a,b)=>a+b,0);
  function reviewStudent(){
    const p=state.profile;
    if(!state.fb||p?.role!=="student"||state.fb.auth.currentUser?.uid!==p.id)throw Error("Sign in to your student account.");
    return {fb:state.fb,p};
  }
  async function finalReviewLoad(){
    const {fb,p}=reviewStudent();
    const docs=await Promise.all(FINAL_REVIEW_TOTALS.map((_,i)=>fb.db.collection("finalReviewProgress").doc(p.id+"_"+i).get({source:"server"})));
    return Object.fromEntries(docs.map((d,i)=>[i,d.exists?d.data():null]).filter(x=>x[1]));
  }
  async function finalReviewSave(unit,progress,revision){
    const {fb,p}=reviewStudent();
    if(!Number.isInteger(unit)||unit<0||unit>5)throw Error("Invalid unit");
    const ref=fb.db.collection("finalReviewProgress").doc(p.id+"_"+unit);
    return fb.db.runTransaction(async tx=>{
      const doc=await tx.get(ref), old=doc.exists?doc.data():null;
      const conflict=(old?.revision||0)!==revision;
      if(fb.auth.currentUser?.uid!==p.id)throw Error("Account changed");
      let history=Array.isArray(old?.history)?old.history.slice():[];
      const current=old?.progress;
      const completed=history.some(h=>h.finished!==false&&h.attemptId===progress.attemptId);
      if(completed)return {record:old};
      const contains=(a,b)=>a.attemptId===b.attemptId&&Object.keys(b.answers).every(k=>a.answers[k]===b.answers[k]&&(!b.revealed[k]||a.revealed[k]));
      let next=progress;
      if(conflict&&current){
        if(!progress.finished&&contains(current,progress)&&current.done>progress.done)return {record:old};
        if(!current.finished&&!contains(progress,current)){
          if(progress.finished)next=current;
          else history.push({...current,finished:false});
        }
      }
      if(progress.finished)history.push(progress);
      const record={studentId:p.id,teacherId:p.teacherId,classId:p.classId,unit:String(unit),progress:next,history,revision:(old?.revision||0)+1,updatedAt:firebase.firestore.FieldValue.serverTimestamp()};
      tx.set(ref,record);
      return {conflict:false,record:{...record,updatedAt:null}};
    });
  }
  async function teacherFinalReview(classes,cls){
    const frame=finalReviewHTML("class");
    if(!state.fb||!cls)return frame;
    const teacherId=state.profile.id;
    let report="";
    try{
      const [roster,snapshot]=await Promise.all([getStudentsForTeacher(teacherId),state.fb.db.collection("finalReviewProgress").where("teacherId","==",teacherId).get({source:"server"})]);
      const students=roster.filter(p=>p.classId===cls.id&&p.status!=="disabled"&&p.status!=="inactive"&&p.status!=="archived"&&p.status!=="deleted"&&!p.disabled&&!p.archived).sort((a,b)=>String(a.displayName||"").localeCompare(String(b.displayName||""),"ar"));
      const records=new Map(snapshot.docs.map(d=>[d.id,d.data()]));
      const rows=students.map(p=>{
        let answered=0,completed=0,started=false;
        const cells=FINAL_REVIEW_TOTALS.map((total,i)=>{
          const r=records.get(p.id+"_"+i),cur=r?.progress,history=Array.isArray(r?.history)?r.history.filter(h=>h.finished!==false):[];
          if(!cur)return "<td>Not started</td>";
          started=true;const done=cur.done||0,correct=cur.correct||0;
          const ever=(cur.finished&&done===total)||history.some(h=>h.done===total);
          const priorDone=Math.max(0,...history.map(h=>Number(h.done)||0));
          if(ever)completed++;answered+=ever?total:Math.min(total,Math.max(done,priorDone));
          const best=history.reduce((best,h)=>!best||(h.correct/Math.max(1,h.done)>best.correct/Math.max(1,best.done))?h:best,null);
          return `<td><strong>${ever?"Completed":Math.round(100*done/total)+"%"}</strong><br><small>Current: ${done}/${total} · Correct: ${correct}/${total}<br>Best: ${best?best.correct+"/"+best.done:"—"} · Attempts: ${history.length}${!cur.finished&&ever?" · Reviewing again":!ever&&priorDone>0?" · Added questions remaining":""}</small></td>`;
        }).join("");
        return {started,completed,html:`<tr><th scope="row" dir="auto">${esc(p.displayName||"Student")}</th>${cells}<td>${completed}/6 · ${Math.round(100*answered/FINAL_REVIEW_GRAND_TOTAL)}%</td></tr>`};
      });
      report=`<p><strong>${rows.filter(x=>x.started).length}/${rows.length}</strong> started · <strong>${rows.filter(x=>!x.started).length}</strong> not started · <strong>${rows.filter(x=>x.completed===6).length}</strong> completed all units</p><div style="overflow:auto"><table style="width:100%;min-width:900px;text-align:start"><thead><tr><th>Student</th>${FINAL_REVIEW_TOTALS.map((_,i)=>"<th>Unit "+(i+1)+"</th>").join("")}<th>Overall</th></tr></thead><tbody>${rows.map(r=>r.html).join("")||'<tr><td colspan="8">No active students.</td></tr>'}</tbody></table></div>`;
    }catch(e){report='<p role="alert">Final Review results could not be loaded. Check your connection or database permissions; no students have been marked as not started.</p>';}
    return `<section class="card" style="margin-bottom:16px"><h2>Final Review · Student Results</h2><p>Independent from STEP grades, certificates and honor board.</p>${classSelect(classes)}<button class="btn btn-secondary" onclick="PROVE.refreshTeacher()">Refresh results</button>${report}</section>${frame}`;
  }

  function finalReviewHTML(mode){
    const fragment=new URLSearchParams({mode});
    if(mode==="student"&&state.profile?.id)fragment.set("account",String(state.profile.id));
    return `<section class="final-review-shell" aria-label="Final Review"><iframe title="Final Review" src="final-review.html?v=20261219-full-review#${esc(fragment.toString())}" allowfullscreen style="display:block;width:100%;height:calc(100dvh - 150px);min-height:520px;border:0;border-radius:18px;background:#101c30"></iframe></section>`;
  }

  function setStudentTab(tab){
    if(tab==="practice")tab="journey";
    if(tab==="tools")tab="assistant";
    state.studentTab=tab;
    renderStudent();
  }

  // Navigation reuses recently loaded data so switching tabs is instant.
  // Any other render (after saving, deleting, refresh) reads fresh data.
  const teacherReadCache=new Map();
  const TEACHER_CACHE_MS=120000;
  let teacherPreferCache=false;
  async function teacherCached(key,loader){
    if(!state.fb||state.profile?.role!=="teacher")return loader();
    const hit=teacherReadCache.get(key);
    if(teacherPreferCache&&hit&&Date.now()-hit.ts<TEACHER_CACHE_MS)return hit.value.slice();
    const value=await loader();
    teacherReadCache.set(key,{ts:Date.now(),value});
    return value.slice();
  }
  function clearTeacherCache(){teacherReadCache.clear();}
  function setTeacherTab(tab){
    state.teacherTab=tab;
    const inStudents=TEACHER_STUDENT_TABS.includes(tab);
    document.querySelectorAll('.role-tabs[data-role="teacher"] .role-tab').forEach(b=>{
      const on=b.dataset.tab===tab||(b.dataset.group==="students"&&inStudents);
      b.classList.toggle("active",on);
    });
    document.querySelector("main.container")?.classList.add("teacher-loading");
    teacherPreferCache=true;
    return renderTeacher().finally(()=>{teacherPreferCache=false;});
  }
  function refreshTeacher(){
    clearTeacherCache();
    document.querySelector("main.container")?.classList.add("teacher-loading");
    return renderTeacher();
  }

  async function renderDashboard(){
    if(!state.profile)return renderLanding();
    if(state.profile.role==="owner"||state.profile.role==="teacher")prefetchTeacherLibs();
    if(state.profile.role==="owner")return renderOwner();
    if(state.profile.role==="teacher")return renderTeacher();
    return renderStudent();
  }

  async function getAllUsers(){
    if(state.fb){
      const s=await state.fb.db.collection("users").get();return s.docs.map(d=>({id:d.id,...d.data()}));
    } return local.users();
  }
  async function getUserById(id){
    if(state.fb){
      const d=await state.fb.db.collection("users").doc(id).get();
      return d.exists?{id:d.id,...d.data()}:null;
    }
    return local.users().find(x=>x.id===id)||null;
  }
  async function getStudentsForTeacher(teacherId){
    if(state.fb){
      return teacherCached("students|"+teacherId,async()=>{
        const s=await state.fb.db.collection("users").where("teacherId","==",teacherId).get();
        return s.docs.map(d=>({id:d.id,...d.data()})).filter(x=>x.role==="student");
      });
    }
    return local.users().filter(x=>x.role==="student"&&x.teacherId===teacherId);
  }
  async function getClassById(id){
    if(state.fb){
      const d=await state.fb.db.collection("classes").doc(id).get();
      return d.exists?withReleasedUnitAccess({id:d.id,...d.data(),openUnits:d.data().openUnits||["u1"]}):null;
    }
    const c=local.classes().find(x=>x.id===id);
    return c?withReleasedUnitAccess({...c,openUnits:c.openUnits||["u1"]}):null;
  }

  async function getClasses(filterTeacher=null){
    if(state.fb){
      return teacherCached("classes|"+(filterTeacher||""),async()=>{
        let q=state.fb.db.collection("classes"); if(filterTeacher)q=q.where("teacherId","==",filterTeacher);
        const s=await q.get();return s.docs.map(d=>withReleasedUnitAccess({id:d.id,...d.data(),openUnits:d.data().openUnits||["u1"]}));
      });
    }
    return local.classes().filter(c=>!filterTeacher||c.teacherId===filterTeacher).map(c=>withReleasedUnitAccess({...c,openUnits:c.openUnits||["u1"]}));
  }
  async function getAttempts(filters={}){
    // Teacher reads must carry the same ownership constraint as Firestore rules.
    if(state.profile?.role==="teacher")filters={...filters,teacherId:state.profile.id};
    let arr;
    if(state.fb){
      arr=await teacherCached("attempts|"+(filters.studentId||"")+"|"+(filters.teacherId||"")+"|"+(filters.classId||""),async()=>{
        let q=state.fb.db.collection("attempts");
        if(filters.studentId)q=q.where("studentId","==",filters.studentId);
        if(filters.teacherId)q=q.where("teacherId","==",filters.teacherId);
        if(filters.classId)q=q.where("classId","==",filters.classId);
        const s=await q.get();return s.docs.map(d=>({id:d.id,...d.data()}));
      });
    } else arr=local.attempts();
    // Per-answer records (Unit 2 exam review) are kept for the student's own
    // resume logic, but are not results: keep them out of teacher/owner reports.
    if(state.profile?.role!=="student"&&!filters.includeQuestionRecords)arr=arr.filter(a=>a.recordKind!=="question");
    return arr.filter(a=>(!filters.studentId||a.studentId===filters.studentId)&&(!filters.teacherId||a.teacherId===filters.teacherId)&&(!filters.classId||a.classId===filters.classId));
  }


  function pctAverage(arr){
    return arr.length ? Math.round(arr.reduce((s,a)=>s+(a.percentage||0),0)/arr.length) : 0;
  }
  function latestPerTraining(attempts){
    const map={};
    [...attempts].sort((a,b)=>(b.submittedAt||"").localeCompare(a.submittedAt||"")).forEach(a=>{
      if(!map[a.trainingId]) map[a.trainingId]=a;
    });
    return Object.values(map);
  }
  function resultLevel(p){
    if(p>=80) return {label:"Mastered",cls:"mastered"};
    if(p>=60) return {label:"Developing",cls:"developing"};
    return {label:"Needs Practice",cls:"needs"};
  }
  function availableTrainingCount(){
    return DATA.units.filter(u=>u.available).reduce((n,u)=>n+(u.trainings||[]).length,0);
  }
  function trainingTypeAverage(attempts,type){
    return pctAverage(attempts.filter(a=>a.trainingType===type));
  }
  function unitProgress(attempts,unit){
    const total=(unit.trainings||[]).length;
    if(!total) return {done:0,total:0,pct:0};
    const done=new Set(attempts.filter(a=>a.unitId===unit.id).map(a=>a.trainingId)).size;
    return {done,total,pct:Math.round(done/total*100)};
  }
  function skillStats(attempts){
    const m={};
    attempts.forEach(a=>(a.answers||[]).forEach(x=>{
      m[x.skill]??={ok:0,total:0,need:x.need||""};
      m[x.skill].total++;
      if(x.correct)m[x.skill].ok++;
      if(!m[x.skill].need && x.need)m[x.skill].need=x.need;
    }));
    return Object.entries(m).map(([skill,v])=>({
      skill, ok:v.ok, total:v.total, pct:Math.round(v.ok/v.total*100), need:v.need
    })).sort((a,b)=>a.pct-b.pct);
  }
  function renderStudentSkillBars(attempts){
    const stats=skillStats(attempts);
    if(!stats.length)return "<p class='muted'>Your skill profile will appear after your first practice.</p>";
    return stats.map(s=>{
      const level=resultLevel(s.pct);
      return `<div class="skill-row"><div>${esc(s.skill)}</div><div class="bar"><div class="fill" style="width:${s.pct}%"></div></div><div>${s.pct}%</div></div>
      <div class="mini-stat"><span class="result-badge ${level.cls}">${level.label}</span></div>`;
    }).join("");
  }
  function renderStudentNeeds(attempts){
    const weak=skillStats(attempts).filter(s=>s.pct<80).slice(0,4);
    if(!attempts.length)return "<p class='muted'>Complete a practice to get personalized recommendations.</p>";
    if(!weak.length)return "<div class='notice success'>Excellent. Your current skill profile shows strong mastery. Keep practicing to maintain it.</div>";
    return `<ul class="action-list">${weak.map(s=>`<li><strong>${esc(s.skill)} — ${s.pct}%:</strong> ${esc(s.need||"Review this skill and try another focused practice.")}</li>`).join("")}</ul>`;
  }
  function unitById(id){
    const legacy=DATA.units.find(u=>u.id===id)||null;
    if((legacy?.trainings||[]).length||!["u3","u4","u6"].includes(id))return legacy;
    const journey=window.STEPUP_JOURNEY?.data?.units?.find(u=>u.id===id);
    // Class Mode expects a trainings array even for journey-only units.
    return journey?{...journey,trainings:journey.trainings||[]}:legacy;
  }
  function unitIsReady(unit){
    if((unit?.trainings||[]).length>0)return true;
    if(unit?.id==="u3")return !!window.STEPUP_U3_REVIEW&&!!window.STEPUP_JOURNEY?.data?.units?.find(u=>u.id==="u3");
    // Unit 4 is prepared but NOT auto-opened for classes.
    // Its teacher-controlled Open Unit switch stays authoritative.
    if(unit?.id==="u4")return window.STEPUP_U4_READY===true;
    // Unit 5 is a complete FMF live lesson + student practice; access remains teacher-controlled.
    if(unit?.id==="u5")return !!window.STEPUP_U5_LIVE && !!window.STEPUP_U5_STEP;
    if(unit?.id==="u6")return window.STEPUP_U56_CONTENT?.u6?.ready===true && !!window.STEPUP_JOURNEY?.data?.units?.find(u=>u.id==="u6");
    return false;
  }
  function openUnitsForClass(cls){
    const ids=releasedOpenUnitIds(cls);
    return ids.map(unitById).filter(unitIsReady).sort((a,b)=>a.number-b.number);
  }
  function latestAttemptFor(attempts,trainingId){
    return attempts.find(a=>a.trainingId===trainingId)||null;
  }
  function latestSkillStats(attempts){
    return skillStats(latestPerTraining(attempts));
  }
  function weakSkillsForUnit(attempts,unit){
    const ids=new Set((unit.trainings||[]).map(t=>t.id));
    return latestSkillStats(attempts.filter(a=>ids.has(a.trainingId))).filter(s=>s.pct<80);
  }
  function trainingDomainForSkill(unit,skill=""){
    const needle=String(skill||"").trim().toLowerCase();
    if(!unit||!needle)return "";
    for(const t of (unit.trainings||[])){
      if(!["reading","grammar"].includes(t.type))continue;
      if((t.questions||[]).some(q=>String(q.skill||"").trim().toLowerCase()===needle))return t.type;
    }
    return "";
  }
  function weakSkillsByDomain(attempts,unit){
    return weakSkillsForUnit(attempts,unit)
      .map(s=>({...s,domain:trainingDomainForSkill(unit,s.skill)}))
      .filter(s=>s.domain==="reading"||s.domain==="grammar");
  }
  async function buildStudentContext(){
    const attempts=(await getAttempts({studentId:state.profile.id})).sort((a,b)=>b.submittedAt.localeCompare(a.submittedAt));
    const cls=await getClassById(state.profile.classId);
    const openUnits=openUnitsForClass(cls);
    return {attempts,cls,openUnits};
  }
  function targetedReviewId(unitId,domain,skill=""){
    return `${unitId}-remedial-${domain}-${slug(skill)||"skill"}`;
  }
  function nextStudentStep(ctx){
    for(const unit of ctx.openUnits){
      for(const t of unit.trainings){
        if(!ctx.attempts.some(a=>a.trainingId===t.id))return {kind:"training",unit,training:t};
      }
      // Recommend one weak skill at a time. A remedial review is never mixed
      // across skills: each detected weakness gets its own focused review.
      const weak=weakSkillsByDomain(ctx.attempts,unit).sort((a,b)=>a.pct-b.pct);
      for(const item of weak){
        const remedialId=targetedReviewId(unit.id,item.domain,item.skill);
        if(!ctx.attempts.some(a=>a.trainingId===remedialId)){
          return {kind:"remedial",unit,domain:item.domain,skill:item,weak:[item]};
        }
      }
    }
    if(ctx.openUnits.length)return {kind:"waiting",unit:ctx.openUnits[ctx.openUnits.length-1]};
    return {kind:"none"};
  }

  async function classReportData(classId,snapshot=null){
    const classes=snapshot?.classes||await getClasses(state.profile.role==="teacher"?state.profile.id:null);
    const cls=classes.find(c=>c.id===classId);
    let students,attempts;
    if(state.profile.role==="teacher"){
      const teacherStudents=snapshot?.students||await getStudentsForTeacher(state.profile.id);
      students=teacherStudents.filter(x=>x.classId===classId);
      const teacherAttempts=snapshot?.attempts||await getAttempts({teacherId:state.profile.id});
      attempts=teacherAttempts.filter(a=>a.classId===classId);
    } else {
      const users=await getAllUsers();
      students=users.filter(x=>x.role==="student"&&x.classId===classId);
      attempts=(await getAttempts()).filter(a=>a.classId===classId);
    }
    const available=(cls?.openUnits||["u1"]).flatMap(id=>(unitById(id)?.trainings||[]));
    const totalTrainings=available.length;
    const availableIds=new Set(available.map(t=>t.id));
    const coreAttempts=attempts.filter(a=>availableIds.has(a.trainingId));
    const studentRows=students.map(s=>{
      const sa=attempts.filter(a=>a.studentId===s.id),core=sa.filter(a=>availableIds.has(a.trainingId)),latest=latestPerTraining(core);
      const completed=new Set(core.map(a=>a.trainingId)).size;
      return {id:s.id,name:s.displayName,attempts:sa.length,completed,totalTrainings,overall:pctAverage(latest),reading:trainingTypeAverage(latest,"reading"),grammar:trainingTypeAverage(latest,"grammar"),last:sa.length?[...sa].sort((a,b)=>b.submittedAt.localeCompare(a.submittedAt))[0].submittedAt:""};
    });
    const completedPairs=new Set(coreAttempts.map(a=>`${a.studentId}|${a.trainingId}`)).size;
    const possible=students.length*totalTrainings;
    return {cls,students,attempts,studentRows,totalTrainings,completion:possible?Math.round(completedPairs/possible*100):0,readingAvg:trainingTypeAverage(coreAttempts,"reading"),grammarAvg:trainingTypeAverage(coreAttempts,"grammar"),overallAvg:pctAverage(latestPerTraining(coreAttempts))};
  }

  async function renderOwner(){
    const users=await getAllUsers(), classes=await getClasses(), attempts=await getAttempts();
    const teachers=users.filter(x=>x.role==="teacher"), students=users.filter(x=>x.role==="student");
    const rows=teachers.map(t=>{
      const tc=classes.filter(c=>c.teacherId===t.id), ts=students.filter(s=>s.teacherId===t.id);
      return `<tr><td>${esc(t.displayName)}</td><td>${esc(t.school||"")}</td><td>${tc.length}</td><td>${ts.length}</td><td>${esc(t.status||"active")}</td></tr>`;
    }).join("");
    app.innerHTML=shell(`
      <main class="container">
        <div class="report-head"><div><div class="eyebrow">Owner Control Center</div><h1>Platform Overview</h1><p class="muted">Global usage and growth across teachers, classes, and students.</p></div><div class="no-print"><button class="btn btn-secondary" onclick="PROVE.printPage()">Save PDF</button><button class="btn btn-primary" onclick="PROVE.exportOwnerCSV()">Export CSV</button></div></div>
        <div class="grid grid-4">
          <div class="card kpi"><div class="num">${teachers.length}</div><div class="label">Teachers</div></div>
          <div class="card kpi"><div class="num">${classes.length}</div><div class="label">Classes</div></div>
          <div class="card kpi"><div class="num">${students.length}</div><div class="label">Students</div></div>
          <div class="card kpi"><div class="num">${attempts.length}</div><div class="label">Attempts</div></div>
        </div>
        <div class="card"><h2>Teachers</h2><div class="table-wrap"><table><thead><tr><th>Teacher</th><th>School</th><th>Classes</th><th>Students</th><th>Status</th></tr></thead><tbody>${rows||"<tr><td colspan='5'>No teachers yet.</td></tr>"}</tbody></table></div></div>
        ${renderPlatformSkillSummary(attempts)}
      </main>`,"Owner");
  }

  function renderPlatformSkillSummary(attempts){
    const map={};attempts.forEach(a=>(a.answers||[]).forEach(x=>{map[x.skill]??={ok:0,total:0};map[x.skill].total++;if(x.correct)map[x.skill].ok++;}));
    const rows=Object.entries(map).sort((a,b)=>(a[1].ok/a[1].total)-(b[1].ok/b[1].total)).map(([k,v])=>{const p=Math.round(v.ok/v.total*100);return `<div class="skill-row"><div>${esc(k)}</div><div class="bar"><div class="fill" style="width:${p}%"></div></div><div>${p}%</div></div>`}).join("");
    return `<div class="card"><h2>Platform Skill Performance</h2>${rows||"<p class='muted'>No attempt data yet.</p>"}</div>`;
  }

  let teacherRenderSeq=0;
  async function renderTeacher(){
    const seq=++teacherRenderSeq;
    // First load can take a few seconds on a slow network: show the bar and a
    // loading card right away instead of an empty page.
    if(!document.querySelector('.role-tabs[data-role="teacher"]')){
      app.innerHTML=shell(`<main class="container teacher-workspace-shell teacher-loading" dir="ltr" lang="en">${teacherTabs()}<div class="card teacher-first-load"><div class="teacher-first-spinner"></div><strong>Loading your classes…</strong></div></main>`,"Teacher");
    }
    const classes=await getClasses(state.profile.id);
    if(!classes.some(c=>c.id===state.selectedClassId))state.selectedClassId=classes[0]?.id||null;
    const cls=classes.find(c=>c.id===state.selectedClassId);
    let body="";
    if(state.teacherTab==="home")body=await teacherHome(classes,cls);
    if(state.teacherTab==="classes")body=await teacherClasses(classes,cls);
    if(state.teacherTab==="classmode")body=await teacherClassMode(classes,cls);
    if(state.teacherTab==="final-review")body=await teacherFinalReview(classes,cls);
    if(state.teacherTab==="reports")body=await teacherReports(classes,cls);
    if(state.teacherTab==="formative")body=await teacherFormative(classes,cls);
    if(state.teacherTab==="certificates")body=await teacherCertificates(classes,cls);
    if(state.teacherTab==="motivation")body=await teacherMotivation(classes,cls);
    if(state.teacherTab==="pins")body=await teacherPins(classes,cls);
    if(state.teacherTab==="profile")body=teacherProfile(classes);
    if(seq!==teacherRenderSeq)return; // a newer tab click is already loading
    app.innerHTML=shell(`<main class="container teacher-workspace-shell" dir="ltr" lang="en">${teacherTabs()}${body}</main>`,"Teacher");
    window.STEPUP_TEACHER_WORKSPACE?.bind();
    window.STEPUP_U6_READING?.teacherMount(cls,state.teacherTab);
    if(state.teacherTab==="pins")bindPinSearch();
    // The flipped-classroom report is loaded automatically for the selected
    // class, without relying on a separate button in Class Mode.
    if(state.teacherTab==="reports"&&cls?.id){
      window.STEPUP_FLIPPED_U4?.report?.(cls.id);
    }
  }
  async function teacherPins(classes,cls){
    if(!cls)return `<section class="teacher-pins"><div class="notice">Create a class first to view student access.</div></section>`;
    const all=await getStudentsForTeacher(state.profile.id);
    const students=all.filter(s=>s.classId===cls.id).sort((a,b)=>String(a.displayName||"").localeCompare(String(b.displayName||""),"ar"));
    const known=students.filter(s=>s.pin).length;
    const rows=students.map(s=>`<div class="teacher-pin-row" data-name="${esc(String(s.displayName||"").toLowerCase())}">
        <span class="teacher-pin-name">${esc(s.displayName||"")}</span>
        <div class="teacher-pin-actions">
        ${s.pin?`<span class="teacher-pin-code" dir="ltr">${esc(s.pin)}</span>`:`<span class="teacher-pin-missing">PIN not saved yet</span>`}
        <button type="button" class="btn btn-secondary teacher-pin-reset" data-student-id="${esc(s.id)}" ${/^[0-9]{4}$/.test(String(s.pin||""))?"":'disabled title="Current PIN is not saved"'}>Set New PIN</button>
        </div>
      </div>`).join("");
    return `<section class="teacher-pins" dir="ltr">
      <div class="teacher-section-head"><div><div class="eyebrow">Access and Recovery</div><h1>Student Access</h1><p class="muted">Add students, view PINs and reset access. Saved PINs: ${known} of ${students.length}</p></div><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-primary" onclick="PROVE.addStudent()">+ Add Student</button><button type="button" class="btn btn-secondary" onclick="PROVE.refreshTeacher()">Refresh Data</button></div></div>
      <p class="muted teacher-pin-help">If a student forgets her PIN, share the saved PIN or set a new one. This applies to name-and-PIN accounts. Email-linked accounts recover their passwords by email.</p>
      ${classSelect(classes)}
      <label for="teacherPinSearch">Find a Student PIN</label>
      <input id="teacherPinSearch" class="teacher-pin-search" type="search" placeholder="Search by student name…" autocomplete="off">
      <div class="teacher-pin-list">${rows||'<div class="notice">There are no students in this class yet.</div>'}</div>
    </section>`;
  }

  // Teacher-only provisioning. The secondary in-memory Auth instance keeps
  // the primary teacher session intact. No existing Auth user is changed.
  let addStudentBusy=false;
  async function addStudent(){
    if(state.profile?.role!=="teacher" || !state.fb?.auth.currentUser)
      return alert("Sign in as a teacher using Firebase.");
    if(document.getElementById("stepupAddStudentDialog"))return;
    const teacher=state.fb.auth.currentUser;
    const db=state.fb.db;
    const teacherId=teacher.uid;
    let classes;
    try{
      const result=await db.collection("classes").where("teacherId","==",teacherId).get({source:"server"});
      classes=result.docs.map(d=>({...d.data(),id:d.id})).filter(c=>c.code && !c.archived);
    }catch(e){return alert("Could not load your classes. Check your connection.");}
    if(state.fb.auth.currentUser?.uid!==teacherId)return;
    if(!classes.length)return alert("Create an active class first.");
    const dialog=document.createElement("dialog");
    dialog.id="stepupAddStudentDialog";
    dialog.setAttribute("aria-labelledby","stepupAddStudentTitle");
    dialog.style.cssText="width:min(92vw,480px);max-height:85vh;overflow:auto;border:1px solid #dbe4ea;border-radius:18px;padding:24px;color:inherit;background:white;box-shadow:0 20px 70px #10253644";
    dialog.innerHTML='<form id="stepupAddStudentForm" dir="ltr" autocomplete="off"><h2 id="stepupAddStudentTitle" style="margin:0 0 8px">Add Student</h2><p class="muted">Create a name-and-PIN account in one of your classes. Public registration stays closed.</p><div class="field"><label for="stepupNewStudentName">Full name</label><input id="stepupNewStudentName" dir="auto" required minlength="2" maxlength="80" autocomplete="off"></div><div class="field"><label for="stepupNewStudentClass">Class</label><select id="stepupNewStudentClass" required></select></div><div class="field"><label for="stepupNewStudentPin">4-digit PIN</label><input id="stepupNewStudentPin" dir="ltr" inputmode="numeric" type="text" required maxlength="4" autocomplete="off"><p class="muted" style="font-size:12px;margin:4px 0">Choose a unique, hard-to-guess PIN.</p></div><p id="stepupAddStudentStatus" role="status" aria-live="polite" style="white-space:pre-line"></p><div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap"><button type="button" class="btn btn-secondary" id="stepupAddStudentCancel">Cancel</button><button type="submit" class="btn btn-primary" id="stepupAddStudentSubmit">Create Account</button></div></form>';
    document.body.appendChild(dialog);
    const form=dialog.querySelector("form"), nameInput=dialog.querySelector("#stepupNewStudentName");
    const pinInput=dialog.querySelector("#stepupNewStudentPin"), classInput=dialog.querySelector("select");
    const status=dialog.querySelector("#stepupAddStudentStatus"), submit=dialog.querySelector("#stepupAddStudentSubmit"), cancel=dialog.querySelector("#stepupAddStudentCancel");
    for(const c of classes){
      const opt=document.createElement("option");
      opt.value=c.id; opt.textContent=(c.name||"Class")+" ("+c.code+")";
      opt.selected=c.id===state.selectedClassId; classInput.appendChild(opt);
    }
    const say=(message,error=false)=>{status.textContent=message;status.style.color=error?"#a42828":"#245b44";};
    const setBusy=busy=>{addStudentBusy=busy;submit.disabled=busy;cancel.disabled=busy;nameInput.disabled=busy;classInput.disabled=busy;pinInput.disabled=busy;};
    cancel.addEventListener("click",()=>dialog.close());
    dialog.addEventListener("cancel",e=>{if(addStudentBusy)e.preventDefault();});
    dialog.addEventListener("close",()=>dialog.remove(),{once:true});
    dialog.showModal();
    nameInput.focus();
    form.addEventListener("submit",async e=>{
      e.preventDefault();
      if(addStudentBusy)return;
      const name=nameInput.value.trim().replace(/\s+/g," ");
      const pin=pinInput.value.trim().replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776));
      const classId=classInput.value;
      if(name.length<2||name.length>80||!/^[0-9]{4}$/.test(pin)||!classes.some(c=>c.id===classId))
        return say("Enter a valid name, class and four-digit PIN.",true);
      if(state.fb.auth.currentUser?.uid!==teacherId)return say("Teacher session changed. Sign in again.",true);
      setBusy(true);
      let secondary=null,created=null,profileSaved=false,attemptedWrite=false,uncertain=false,stage="rules";
      try{
        // The read is allowed only by the new deployed rules. If it fails,
        // no Firebase Authentication account has been created.
        say("Checking teacher permissions…");
        await db.collection("teacherProvisioning").doc(teacherId).get({source:"server"});
        stage="class";
        const clsSnap=await db.collection("classes").doc(classId).get({source:"server"});
        const cls=clsSnap.data();
        if(!clsSnap.exists||cls.teacherId!==teacherId||cls.archived||!cls.code)throw Error("class-unavailable");
        const classCode=String(cls.code).trim().toUpperCase();
        const join=await db.collection("joinCodes").doc(classCode).get({source:"server"});
        if(!join.exists||join.data().teacherId!==teacherId||join.data().classId!==classId)throw Error("class-unavailable");
        const existing=await db.collection("users").where("teacherId","==",teacherId).get({source:"server"});
        if(existing.docs.some(d=>{
          const u=d.data();
          return u.role==="student"&&u.classId===classId&&String(u.displayName||"").trim().replace(/\s+/g," ").toLowerCase()===name.toLowerCase();
        }))throw Error("duplicate");
        const credentials=await studentCreds(name,classCode,pin);
        const aliasId="a_"+credentials.email.slice(2,26);
        const alias=await db.collection("loginAliases").doc(aliasId).get({source:"server"});
        if(alias.exists)throw Error("duplicate");
        if(state.fb.auth.currentUser?.uid!==teacherId)throw Error("session-changed");
        stage="auth";
        say("Creating student account…");
        secondary=firebase.initializeApp(firebase.app().options,"stepup-provision-"+Date.now()+"-"+Math.random().toString(36).slice(2,8));
        const auth=secondary.auth();
        await auth.setPersistence(firebase.auth.Auth.Persistence.NONE);
        const result=await auth.createUserWithEmailAndPassword(credentials.email,credentials.password);
        created=result.user;
        if(state.fb.auth.currentUser?.uid!==teacherId)throw Error("session-changed");
        stage="profile";
        const profile={role:"student",displayName:name,classId,classCode,teacherId,school:cls.school||"",pin,createdAt:nowISO()};
        attemptedWrite=true;
        await db.collection("users").doc(created.uid).set(profile);
        profileSaved=true;
      }catch(err){
        // Only delete an Auth user created in this invocation, and only if
        // we know no profile was written. Ambiguous network outcomes are not retried.
        if(created&&!profileSaved){
          try{
            if(attemptedWrite){
              const own=await secondary.firestore().collection("users").doc(created.uid).get({source:"server"});
              if(own.exists){
                const p=own.data();
                if(p.role==="student"&&p.teacherId===teacherId&&p.classId===classId&&p.displayName===name)profileSaved=true;
                else uncertain=true;
              }else await created.delete();
            }else await created.delete();
          }catch(_){uncertain=true;}
        }
        if(!profileSaved){
          if(uncertain){
            say("Account creation could not be confirmed. Do not retry yet; check Firebase Authentication and the student profile with the administrator.",true);
          }else if(stage==="rules"){
            say("Student provisioning is not enabled in Firebase yet, or your connection/permissions are unavailable. Ask the administrator to publish the updated Firestore rules. No account was created.",true);
          }else if(err.message==="duplicate"||err.code==="auth/email-already-in-use"){
            say("This name or login already exists in the selected class. No existing account was changed.",true);
          }else if(err.message==="class-unavailable"||err.message==="session-changed"){
            say("The selected class or teacher session is no longer available. Refresh and try again.",true);
          }else if(err.code==="auth/operation-not-allowed"||err.code==="auth/admin-restricted-operation"){
            say("Firebase Authentication does not allow account creation. Contact the administrator.",true);
          }else{
            say("Could not create the account. Check Firebase permissions and your internet connection ("+String(err.code||"error").replace(/[^a-zA-Z0-9/_-]/g,"").slice(0,60)+").",true);
          }
        }
      }finally{
        if(secondary){
          try{await secondary.auth().signOut();}catch(_){}
          try{await secondary.delete();}catch(_){}
        }
        setBusy(false);
      }
      if(profileSaved){
        say("Account created successfully. The student can sign in using her class link, name and PIN.");
        nameInput.value="";pinInput.value="";
        clearTeacherCache();
        if(state.profile?.role==="teacher"&&state.fb.auth.currentUser?.uid===teacherId){
          state.selectedClassId=classId;
          try{await renderTeacher();}catch(_){say("Account created. Refresh the student list to see it.");}
        }
      }else if(uncertain){
        submit.disabled=true;
      }
    });
  }

  function bindPinSearch(){
    const input=document.getElementById("teacherPinSearch");
    if(!input)return;
    input.addEventListener("input",()=>{
      const q=input.value.trim().toLowerCase();
      document.querySelectorAll(".teacher-pin-row").forEach(r=>{r.hidden=!!q&&!r.dataset.name.includes(q);});
    });
    document.querySelector(".teacher-pin-list")?.addEventListener("click",event=>{
      const button=event.target.closest(".teacher-pin-reset");
      if(!button||button.disabled)return;
      if(!window.STEPUP_PIN_RECOVERY)return alert("Refresh the page to load PIN recovery.");
      return STEPUP_PIN_RECOVERY.open(button.dataset.studentId,async()=>{
        clearTeacherCache();
        if(state.profile?.role==="teacher"&&state.teacherTab==="pins")await renderTeacher();
      });
    });
  }
  function classSelect(classes){return `<div class="field"><label for="teacherClassSelect">Selected Class</label><select id="teacherClassSelect" onchange="PROVE.selectClass(this.value)">${classes.map(c=>`<option value="${esc(c.id)}" ${c.id===state.selectedClassId?"selected":""}>${esc(c.name)} (${esc(c.code)})</option>`).join("")||"<option>No classes</option>"}</select></div>`}

  function teacherRecentActivity(attempts){
    const recent=[...attempts].sort((a,b)=>(b.submittedAt||"").localeCompare(a.submittedAt||"")).slice(0,5);
    if(!recent.length)return `<div class="teacher-empty-state"><strong>No activity yet</strong><span>Student activity will appear here after the first practice.</span></div>`;
    return `<div class="teacher-activity-list">${recent.map(a=>{
      const level=resultLevel(a.percentage||0);
      return `<div class="teacher-activity-item">
        <div>
          <strong>${esc(a.studentName||"Student")}</strong>
          <span>${esc(a.trainingTitle||"Practice")}</span>
        </div>
        <div class="teacher-activity-score">
          <span class="result-badge ${level.cls}">${a.percentage||0}%</span>
          <small>${a.submittedAt?new Date(a.submittedAt).toLocaleDateString("en-GB"):""}</small>
        </div>
      </div>`;
    }).join("")}</div>`;
  }

  function teacherQuickActions(cls){
    if(!cls)return "";
    return `<div class="teacher-quick-actions">
      <button class="teacher-action-card" onclick="PROVE.setTeacherTab('classes')">
        <span class="teacher-action-icon">👥</span>
        <span><strong>Manage Classes</strong><small>Links, QR, unit access</small></span>
      </button>
      <button class="teacher-action-card" onclick="PROVE.showClassQR('${esc(cls.code)}','${esc(cls.name).replace(/'/g,"&#39;")}')">
        <span class="teacher-action-icon">▦</span>
        <span><strong>Class QR</strong><small>Open student access</small></span>
      </button>
      <button class="teacher-action-card" onclick="PROVE.setTeacherTab('classmode')">
        <span class="teacher-action-icon">▶</span>
        <span><strong>Class Mode</strong><small>Project and solve together</small></span>
      </button>
      <button class="teacher-action-card" onclick="PROVE.setTeacherTab('reports')">
        <span class="teacher-action-icon">▤</span>
        <span><strong>Reports</strong><small>Class and student results</small></span>
      </button>
    </div>`;
  }

  async function syncClassHonorRolls(classes,students,attempts){
    const report=window.STEPUP_CERT_REPORT;
    if(!window.STEPUP_CELEBRATE?.hasStepStamp || !report?.requirements || !window.STEPUP_MASTERY?.status)return;
    const sources=report.requirements();
    if(!sources.length || sources.some(s=>!s.questions?.length))return;
    for(const cls of classes){
      const classAttempts=attempts.filter(a=>!a.classId || a.classId===cls.id);
      const histories=new Map();
      for(const attempt of classAttempts){
        if(!histories.has(attempt.studentId))histories.set(attempt.studentId,[]);
        histories.get(attempt.studentId).push(attempt);
      }
      const rows=report.buildRows(students,classAttempts,cls.id,sources);
      const onBoard=new Set(rows.map(row=>row.id));
      const stamped=new Set();
      const sealOnly=[];
      for(const student of students){
        if(student.role!=="student" || student.classId!==cls.id)continue;
        const history=histories.get(student.id);
        if(history && sources.some(s=>window.STEPUP_CELEBRATE.hasStepStamp(s.unit,history))){
          stamped.add(student.id);
          if(!onBoard.has(student.id))sealOnly.push(student.displayName);
        }
      }
      sealOnly.sort((a,b)=>a.localeCompare(b,"ar"));
      const scores=rows.map(row=>({
        name:row.name,stepStamp:stamped.has(row.id),
        count:row.units.length,
        total:row.units.reduce((sum,unit)=>sum+unit.accuracy,0)
      }));
      // For equal unit counts, total accuracy orders the exact averages.
      scores.sort((a,b)=>b.count-a.count || b.total-a.total || a.name.localeCompare(b.name,"ar"));
      let rank=0;
      const standings=scores.map((score,index)=>{
        const prev=scores[index-1];
        if(!prev || score.count!==prev.count || score.total!==prev.total)rank=index+1;
        return {name:score.name,rank,stepStamp:score.stepStamp};
      });
      const names=standings.map(entry=>entry.name);
      if(JSON.stringify(cls.honorSealOnly)===JSON.stringify(sealOnly) && JSON.stringify(cls.honorRoll)===JSON.stringify(names) &&
         Array.isArray(cls.honorStandings) && cls.honorStandings.length===standings.length &&
         standings.every((entry,i)=>entry.stepStamp===cls.honorStandings[i]?.stepStamp && entry.rank===cls.honorStandings[i]?.rank && entry.name===cls.honorStandings[i]?.name))continue;
      const fields={honorRoll:names,honorStandings:standings,honorSealOnly:sealOnly};
      if(state.fb)await state.fb.db.collection("classes").doc(cls.id).update(fields);
      else local.saveClass({...cls,...fields});
      Object.assign(cls,fields);
    }
  }

  function classHonorHTML(cls){
    const standings=Array.isArray(cls?.honorStandings)?cls.honorStandings:null;
    const stamp='<span class="honor-stamp"><span aria-hidden="true">✦</span> ختم <bdi>STEP</bdi></span>';
    const titles=["","المركز الأول","المركز الثاني","المركز الثالث"];
    function row(entry){
      const rank=Number(entry.rank);
      const label=titles[rank] || "المركز "+rank.toLocaleString("ar-SA");
      return `<li class="honor-row" data-place="${rank}"><span class="honor-rank" aria-label="${label}">${rank.toLocaleString("ar-SA")}</span><div class="honor-person">${titles[rank]?'<small>'+label+'</small>':''}<bdi>${esc(entry.name)}</bdi></div>${entry.stepStamp?stamp:''}</li>`;
    }
    const leading=standings?.filter(entry=>entry.rank<=3)||[];
    const remaining=standings?.filter(entry=>entry.rank>3)||[];
    const leaders=leading.length?'<ol class="honor-list">'+leading.map(row).join("")+'</ol>':
      '<p class="honor-empty">'+(standings?'ستظهر هنا أسماء الطالبات عند حصولهن على أول شهادة إتقان.':'سيظهر ترتيب الفصل بعد تحديث اللوحة من حساب المعلمة.')+'</p>';
    const rest=remaining.length?`<details class="honor-more"><summary>بقية المراكز (${remaining.length.toLocaleString("ar-SA")})</summary><ol class="honor-list">${remaining.map(row).join("")}</ol></details>`:'';
    const extra=cls?.honorSealOnly?.length?`<section class="honor-seals"><h3>حاملات ختم STEP</h3><ul>${cls.honorSealOnly.map(name=>'<li><bdi>'+esc(name)+'</bdi> '+stamp+'</li>').join("")}</ul></section>`:'';
    return `<section class="honor-board" dir="rtl" lang="ar" aria-label="لوحة شرف الفصل"><header class="honor-head"><span class="honor-emblem" aria-hidden="true">🏆</span><div><h2>لوحة شرف الفصل</h2>${cls?.name?'<bdi>'+esc(cls.name)+'</bdi>':''}</div></header><div class="honor-body">${leaders}${rest}${extra}<details class="honor-method"><summary>كيف يُحسب الترتيب؟</summary><p>تتقدّم الطالبة التي أتقنت وحدات أكثر، ثم يُقارن متوسط الإتقان في تلك الوحدات. عند التعادل تتشارك الطالبات المركز نفسه. وتُميّز الشارة الذهبية من حصلت على ختم STEP.</p></details></div></section>`;
  }

  async function teacherHome(classes,cls){
    if(!window.STEPUP_TEACHER_WORKSPACE)return '<div class="notice" dir="ltr">The teacher dashboard could not load. Refresh the page.</div>';
    const [students,attempts]=await Promise.all([
      getStudentsForTeacher(state.profile.id),
      getAttempts({teacherId:state.profile.id,includeQuestionRecords:true})
    ]);
    const dashboard=STEPUP_TEACHER_WORKSPACE.home({classes,cls,profile:state.profile,students,attempts,classSelectHTML:classSelect(classes)});
    try{
      await syncClassHonorRolls(classes,students,attempts);
      return dashboard;
    }catch(error){
      console.warn("StepUp: honor roll update failed",error);
      return dashboard+'<p class="notice" dir="rtl">تعذّر تحديث لوحة الشرف. أعيدي تحديث صفحة المعلمة للمحاولة مجددًا.</p>';
    }
  }
  function studentClassLink(code){
    const base=window.location.origin+window.location.pathname;
    return `${base}?class=${encodeURIComponent(code)}`;
  }

  async function copyStudentLink(code){
    const link=studentClassLink(code);
    try{
      await navigator.clipboard.writeText(link);
      alert("Student link copied.");
    }catch(e){
      prompt("Copy this student link:",link);
    }
  }

  function showClassQR(code,className=""){
    const link=studentClassLink(code);
    const overlay=document.createElement("div");
    overlay.className="qr-overlay";
    overlay.id="classQrOverlay";
    overlay.innerHTML=`
      <div class="qr-modal">
        <div class="eyebrow">Student Access</div>
        <h2>${esc(className||"Class QR")}</h2>
        <p class="muted">Students scan this QR and enter only their name + PIN.</p>
        <div id="classQrBox" class="qr-box"></div>
        <div class="qr-link">${esc(link)}</div>
        <div style="display:flex;gap:8px;margin-top:14px">
          <button class="btn btn-primary" style="flex:1" onclick="PROVE.copyStudentLink('${esc(code)}')">Copy Link</button>
          <button class="btn btn-secondary" style="flex:1" onclick="PROVE.closeClassQR()">Close</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const box=document.getElementById("classQrBox");
    if(!window.QRCode){box.innerHTML="<span>Loading QR…</span>";loadLib("qrcode").then(()=>{if(document.getElementById("classQrBox")===box){box.innerHTML="";drawQR();}});return;}
    drawQR();
    function drawQR(){
    if(window.QRCode){
      new QRCode(document.getElementById("classQrBox"),{
        text:link,width:205,height:205,
        colorDark:"#17324d",colorLight:"#ffffff",
        correctLevel:QRCode.CorrectLevel.M
      });
    }else{
      document.getElementById("classQrBox").innerHTML="<span>QR library did not load. Use Copy Link.</span>";
    }
    }
  }

  function closeClassQR(){
    document.getElementById("classQrOverlay")?.remove();
  }


  async function teacherClasses(classes,cls){
    const students=await getStudentsForTeacher(state.profile.id);
    const cards=classes.map(c=>{
      const count=students.filter(s=>s.classId===c.id).length;
      const openCount=(c.openUnits||["u1"]).filter(id=>unitIsReady(unitById(id))).length;
      const isSelected=c.id===state.selectedClassId;
      return `
      <div class="card teacher-class-card ${isSelected?"selected":""}">
        <div class="teacher-class-card-head">
          <div>
            <div class="teacher-class-title-row">
              <h2>${esc(c.name)}</h2>
              ${isSelected?`<span class="pill open-chip">Selected Class</span>`:""}
            </div>
            <div class="teacher-class-meta">
              <span><strong>${count}</strong> students</span>
              <span><strong>${openCount}</strong> open units</span>
              <span class="teacher-code-pill">${esc(c.code)}</span>
            </div>
          </div>
          <div class="teacher-class-actions">
            <button class="btn btn-secondary" onclick="PROVE.selectClass('${c.id}')">Select Class</button>
          </div>
        </div>

        <div class="teacher-class-share">
          <button class="btn btn-primary" onclick="PROVE.copyStudentLink('${esc(c.code)}')">Copy Student Link</button>
          <button class="btn btn-secondary" onclick="PROVE.showClassQR('${esc(c.code)}','${esc(c.name).replace(/'/g,"&#39;")}')">Class QR Code</button>
        </div>

        <details class="teacher-unit-access" ${isSelected?"open":""}><summary>Available Units for This Class</summary>
          <div class="teacher-card-head"><div><h3>Unit Access</h3><p class="muted">Choose the units available to students in this class.</p></div></div>
          ${DATA.units.map(u=>{
            const isOpen=(c.openUnits||["u1"]).includes(u.id),ready=unitIsReady(u);
            return `<div class="lock-row">
              <div>
                <strong>Unit ${u.number}: ${esc(u.title)}</strong>
                <div class="mini-stat">${!ready?"Content is not available yet":isOpen?"Available to students":"Hidden from students"}</div>
              </div>
              <div class="teacher-unit-actions">
                <span class="pill ${isOpen&&ready?"open-chip":"locked-chip"}">${isOpen&&ready?"Open":"Closed"}</span>
                ${u.id!=="u1"&&ready?`<button class="btn btn-secondary" onclick="PROVE.toggleUnit('${c.id}','${u.id}',${!isOpen})">${isOpen?"Close":"Open Unit"}</button>`:""}
                ${u.id==="u5"&&ready?`<button type="button" class="btn btn-secondary" onclick="PROVE.previewUnit5()">معاينة الوحدة</button>`:""}
                ${u.id==="u4"&&ready?`<button type="button" class="btn btn-secondary" onclick="PROVE.previewUnit4()">Preview Content</button>`:""}
              </div>
            </div>`;
          }).join("")}
        </details>
      </div>`;
    }).join("");

    return `<section class="teacher-classes-v2">
      <div class="teacher-section-head">
        <div>
          <div class="eyebrow">Setup and Sharing</div>
          <h1>Classes and Units</h1>
          <p class="muted">Select a class to share its link and manage unit access.</p>
        </div>
        <button class="btn btn-success" onclick="PROVE.createClass()">+ Create Class</button>
      </div>
      <div class="teacher-class-list">${cards||"<div class='notice'>There are no classes yet.</div>"}</div>
    </section>`;
  }
  function findRecommendedClassTraining(openUnits,attempts){
    const ordered=openUnits.flatMap(u=>u.trainings.map(t=>({...t,unitId:u.id})));if(!ordered.length)return null;let best=ordered[0],bestCount=Infinity;
    for(const t of ordered){const count=new Set(attempts.filter(a=>a.trainingId===t.id).map(a=>a.studentId)).size;if(count<bestCount){best=t;bestCount=count}}
    return best;
  }

  function unit5StepClassTrainings(){
    const feature=window.STEPUP_U5_STEP;
    if(!feature?.banks)return [];
    return ['grammar','fmf'].map(section=>({
      id:'u5-step-class-'+section,unitId:'u5',unitNumber:5,
      title:'Unit 5 STEP • '+feature.titles[section],type:'grammar',
      subtitle:'6 questions • 60 seconds per question • Reveal answer and explanation',
      durationSeconds:60,perQuestionTimer:true,
      questions:feature.banks[section].map(q=>({
        id:q.question_id,stem:q.prompt,choices:[...q.choices],answer:q.answer,
        explanation:q.explanation,skill:q.skill,source:q.source_ref,sourceUrl:q.source_url
      }))
    }));
  }

  // Teacher-only STEP compilation practice aligned to MG1 Unit 6 Grammar.
  // Wording and four answer options are taken from cited unofficial compilation PDFs.
  // Inclusion in a compilation does not establish confirmed official exam occurrence.
  function unit6StepGrammarClassTraining(){
    const questions=[
      {
        id:'U6-CLASS-STEP-SHOULD-11',
        stem:'Eating ice cream is bad for my health, I ....... eat ice cream any more.',
        choices:["shouldn't","couldn't","can't","mustn't"],answer:0,
        explanation:"Shouldn't is used to advise against an unhealthy habit.",
        skill:'Giving advice • Should / Should not',
        source:'Free STEP Academy • Series 5 • Q11 • PDF page 8 (unofficial compilation)',
        sourceUrl:'https://eduschool40.blog/wp-content/uploads/2019/05/%D8%AA%D9%85%D8%A7%D8%B1%D9%8A%D9%86-5-%D8%A8%D8%AF%D9%88%D9%86-%D8%A7%D9%84%D8%AD%D9%84-1.pdf'
      },
      {
        id:'U6-CLASS-STEP-HAD-BETTER-21',
        stem:"A: All flights from Manchester have been cancelled.\nB: I suppose you'd .......... take the train then.",
        choices:['rather','well','better','should'],answer:2,
        explanation:"You'd better = you had better, which gives strong advice.",
        skill:'Giving advice • Had better',
        source:'STEP @ozayz22 • Model 1 • Q21 • PDF page 19 (unofficial compilation)',
        sourceUrl:'https://masnod.net/wp-content/uploads/2023/12/%D9%86%D9%85%D9%88%D8%B0%D8%AC-%D8%A7%D8%AE%D8%AA%D8%A8%D8%A7%D8%B1-%D8%B3%D8%AA%D9%8A%D8%A8-9-pdf8.pdf'
      },
      {
        id:'U6-CLASS-STEP-TAKE-UP-327',
        stem:"A: I've just started playing tennis. It's great!\nB: That's good! I think I need to ............ a new sport too.",
        choices:['take up','take after','take out','take to'],answer:0,
        explanation:"Take up a sport means to start participating in that sport.",
        skill:'Two-word verbs • Take up',
        source:'Free STEP Academy • Series 5 • Q327 • PDF page 34 (unofficial compilation)',
        sourceUrl:'https://eduschool40.blog/wp-content/uploads/2019/05/%D8%AA%D9%85%D8%A7%D8%B1%D9%8A%D9%86-5-%D8%A8%D8%AF%D9%88%D9%86-%D8%A7%D9%84%D8%AD%D9%84-1.pdf'
      }
    ];
    if(questions.length!==3||questions.some(q=>q.choices.length!==4||q.answer<0||q.answer>3||!q.sourceUrl))return null;
    return {id:'u6-step-class-grammar',unitId:'u6',unitNumber:6,
      title:'Unit 6 Grammar • STEP Compilations',type:'grammar',
      subtitle:'3 questions from unofficial STEP compilations • Advice modals + two-word verbs • 60 seconds each • Teacher only',
      durationSeconds:60,perQuestionTimer:true,questions};
  }

  async function teacherClassMode(classes,cls){
    if(!cls)return `<section class="teacher-classmode-v2"><div class="teacher-section-head"><div><div class="eyebrow">In the Classroom</div><h1>Class Mode</h1></div></div><div class="notice">Create a class first.</div></section>`;
    const open=openUnitsForClass(cls),r=await classReportData(cls.id),rec=findRecommendedClassTraining(open,r.attempts);
    const items=open.flatMap(u=>u.trainings.map(t=>`
      <div class="teacher-practice-row">
        <div class="teacher-practice-icon">${t.type==="reading"?"📖":"✍️"}</div>
        <div class="teacher-practice-copy">
          <strong>Unit ${u.number} • ${esc(t.title)}</strong>
          <span>${esc(t.subtitle)}</span>
        </div>
        <button class="btn btn-primary" onclick="PROVE.startClassMode('${t.id}')">Start Class Mode</button>
      </div>`)).join("");


    const u5StepRows=open.some(u=>u.id==="u5")?unit5StepClassTrainings().map(t=>`<div class="teacher-practice-row"><div class="teacher-practice-icon">STEP</div><div class="teacher-practice-copy"><strong>${esc(t.title)}</strong><span>${esc(t.subtitle)}</span></div><button class="btn btn-primary" onclick="PROVE.startClassMode('${t.id}')">Start Class Mode</button></div>`).join(""):"";
    const u6GrammarStep=unit6StepGrammarClassTraining();
    const u6GrammarStepRow=u6GrammarStep?`<div class="teacher-practice-row"><div class="teacher-practice-icon">STEP</div><div class="teacher-practice-copy"><strong>${esc(u6GrammarStep.title)}</strong><span>${esc(u6GrammarStep.subtitle)}</span></div><button class="btn btn-primary" onclick="PROVE.startClassMode('u6-step-class-grammar')">Start Class Mode</button></div>`:'';
    const u5LiveOpen=open.some(u=>u.id==="u5");
    const u5LiveRow=window.STEPUP_U5_LIVE
      ? `<div class="teacher-practice-row" style="border:2px solid #aadbd2;background:#effaf7;border-radius:14px;margin-bottom:14px;padding:13px">
        <div class="teacher-practice-icon">FMF</div>
        <div class="teacher-practice-copy"><strong>Unit 5 · Full LIVE Lesson (30 min)</strong>
        <span>Pre-check → Must / Should → Adverbs → Places → Directions → Group challenge → Exit ticket.
        ${u5LiveOpen?"Unit 5 is open to this class.":"Students cannot access this yet: open Unit 5 under Classes & Units."}</span></div>
        <div style="display:flex;gap:7px;flex-wrap:wrap;justify-content:flex-end">${!u5LiveOpen?`<button class="btn btn-secondary" type="button" onclick="PROVE.toggleUnit('${esc(cls.id)}','u5',true)">Enable Unit 5</button>`:""}<button class="btn btn-secondary" type="button" onclick="PROVE.copyStudentLink('${esc(cls.code)}')">Copy Class Link</button><button class="btn btn-secondary" type="button" onclick="PROVE.previewUnit5()">معاينة الوحدة</button><button class="btn btn-primary" type="button" onclick="STEPUP_U5_LIVE.openTeacher('${esc(cls.id)}','${esc(cls.code)}')">Open Full Lesson</button></div>
      </div>`
      : "";
    const u4ReadingRow=open.some(u=>u.id==="u4")&&window.STEPUP_U4_READY===true
      ? '<div class="teacher-practice-row"><div class="teacher-practice-icon">📖</div><div class="teacher-practice-copy"><strong>Unit 4 • The World of Plastic</strong><span>Reading Class Mode • 4 comprehension questions • 40 seconds per question</span></div><button class="btn btn-primary" onclick="PROVE.startClassMode(&quot;u4-reading-classmode&quot;)">Teach Reading</button></div>'
      : "";

    return `<section class="teacher-classmode-v2">
      <div class="teacher-section-head">
        <div>
          <div class="eyebrow">In the Classroom</div>
          <h1>Class Mode</h1>
          <p class="muted">Display the questions, discuss answers with students, then reveal the answer.</p>
        </div>
      </div>

      <div class="teacher-classmode-controls card">
        ${classSelect(classes)}
        <div class="teacher-classmode-summary">
          <span class="teacher-code-pill">${esc(cls.code)}</span>
          <span>${r.students.length} students</span>
        </div>
      </div>

      <div class="teacher-practice-row" style="margin:14px 0 18px">
        <div class="teacher-practice-icon">✍️</div>
        <div class="teacher-practice-copy"><strong>Writing Coach · Whole-Class Practice</strong><span>Write together → get one hint → let students revise → check improvement. No grades.</span></div>
        <button class="btn btn-primary" type="button" onclick="window.MG1Assistant?.openClassWritingCoach ? window.MG1Assistant.openClassWritingCoach() : alert('Writing Coach is loading. Please refresh the page.')">Start Writing Coach</button>
      </div>
      ${window.STEPUP_FLIPPED_U4?.teacherCard(cls)||""}

      ${rec?`<div class="teacher-recommended card">
        <div>
          <div class="eyebrow">Recommended Class Practice</div>
          <h2>${esc(rec.title)}</h2>
          <p class="muted">${rec.type==="reading"?"Reading":"Grammar"} • Based on saved activity for the selected class</p>
        </div>
        <button class="btn btn-primary" onclick="PROVE.startClassMode('${rec.id}')">Start Recommended Practice</button>
      </div>`:""}

      <div class="card">
        <div class="teacher-card-head"><div><div class="eyebrow">Available Content</div><h2>Practice in Open Units</h2></div></div>
        <div class="teacher-practice-list">${(u5LiveRow+items+u4ReadingRow+u5StepRows+u6GrammarStepRow)||"<p class='muted'>There are no open units yet.</p>"}</div>
      </div>
    </section>`;
  }

  async function teacherCertificates(classes,cls){
    if(!cls)return '<section class="card" dir="ltr">Create a class first to view student certificates.</section>';
    if(!window.STEPUP_CERT_REPORT)return '<div class="notice">The certificate list could not load. Refresh the page.</div>';
    try{
      const [students,attempts]=await Promise.all([
        getStudentsForTeacher(state.profile.id),
        getAttempts({teacherId:state.profile.id,includeQuestionRecords:true})
      ]);
      return window.STEPUP_CERT_REPORT.render({
        students,attempts,classes,cls,classSelectHTML:classSelect(classes)
      });
    }catch(error){
      console.error("StepUp: certificate roster could not be loaded",error);
      return '<div class="notice" dir="ltr">Student certificates could not load. Check your connection and try again.</div>';
    }
  }

  async function teacherMotivation(classes,cls){
    if(!cls)return '<section class="card" dir="ltr">Create a class first to view encouragement cards.</section>';
    if(!window.STEPUP_MOTIVATION)return '<div class="notice">Encouragement cards could not load. Refresh the page.</div>';
    try{
      const [students,attempts]=await Promise.all([
        getStudentsForTeacher(state.profile.id),
        getAttempts({teacherId:state.profile.id})
      ]);
      return window.STEPUP_MOTIVATION.render({
        students,attempts,cls,classSelectHTML:classSelect(classes)
      });
    }catch(error){
      console.error("StepUp: encouragement cards could not be loaded",error);
      return '<div class="notice" dir="ltr">Encouragement cards could not load. Check your connection and try again.</div>';
    }
  }

  const formativeSelection=new Map();
function formativeRecord(a){
  if(!a||a.recordKind==="question"||!a.trainingId)return null;
  const actual=Number(a.attemptTotal)>0&&a.attemptPercentage!=null&&Number.isFinite(Number(a.attemptPercentage));
  const cumulative=!actual&&["u1-full-review","u2-exam-review"].includes(a.studyMethod);
  const total=Number(actual?a.attemptTotal:a.total), pct=Number(actual?a.attemptPercentage:a.percentage);
  if(!(total>0)||(!actual&&a.percentage==null)||!Number.isFinite(pct)||pct<0||pct>100)return null;
  const unit=String(a.unitId||a.examUnit||(a.unitNumber?"u"+a.unitNumber:"other"));
  const basis=actual?"attempt":cumulative?"cumulative":"reported";
  return {key:JSON.stringify([unit,a.trainingId,a.studyMethod||"",basis,total]),unit,title:a.trainingTitle||a.trainingId,basis,total,pct,at:String(a.submittedAt||""),a};
}

function formativeSummary(students,attempts,key){
  const active=students.filter(s=>s.active!==false&&s.disabled!==true&&!["inactive","disabled","cancelled","canceled","archived","deleted"].includes(String(s.status||"").toLowerCase()));
  const by=new Map(active.map(s=>[s.id,[]]));
  attempts.forEach(a=>{const x=formativeRecord(a);if(x&&x.key===key&&by.has(a.studentId))by.get(a.studentId).push(x);});
  const rows=active.map(s=>{
    const records=by.get(s.id).sort((a,b)=>a.at.localeCompare(b.at));
    const first=records[0],last=records[records.length-1];
    const comparable=records.length>1&&last.basis!=="cumulative"&&first.at&&last.at&&first.at!==last.at;
    return {s,first,last,comparable,change:comparable?last.pct-first.pct:null};
  }).sort((a,b)=>(a.last?.pct??101)-(b.last?.pct??101));
  const assessed=rows.filter(r=>r.last),mastered=assessed.filter(r=>r.last.pct>=80);
  const paired=assessed.filter(r=>r.comparable);
  return {rows,assessed,mastered,paired,total:active.length,rate:assessed.length?mastered.length/assessed.length*100:null,meanChange:paired.length?paired.reduce((n,r)=>n+r.change,0)/paired.length:null};
}

function formativeDecision(rate){
  if(rate==null)return "Collect evidence before choosing an intervention.";
  if(rate>=80)return "Continue instruction; provide focused support to students below mastery.";
  if(rate>=50)return "Differentiate instruction: guided practice for learners needing support and enrichment for mastered learners.";
  return "Consider whole-class reteaching using a different approach, followed by reassessment.";
}

function formativeSelect(value){
  formativeSelection.set(state.selectedClassId,value);
  return setTeacherTab("formative");
}

async function teacherFormative(classes,cls){
  if(!cls)return '<section class="card"><h1>Formative Assessment</h1><p>Create a class first.</p></section>';
  const [all,attempts]=await Promise.all([getStudentsForTeacher(state.profile.id),getAttempts({classId:cls.id})]);
  const students=all.filter(s=>s.classId===cls.id);
  const roster=new Set(students.map(s=>s.id));
  const options=new Map();
  attempts.forEach(a=>{const r=formativeRecord(a);if(r&&roster.has(a.studentId)){const old=options.get(r.key);if(!old||r.at>old.at)options.set(r.key,r);}});
  const items=[...options.values()].sort((a,b)=>b.at.localeCompare(a.at));
  const key=items.some(x=>x.key===formativeSelection.get(cls.id))?formativeSelection.get(cls.id):items[0]?.key;
  const opt=items.find(x=>x.key===key);
  const stats=formativeSummary(students,attempts,key);
  const rate=stats.rate==null?"—":stats.rate.toFixed(1)+"%";
  const pct=v=>v==null?"—":Number(v).toFixed(1).replace(/\.0$/,"")+"%";
  const pp=v=>v==null?"—":(v>0?"+":"")+Number(v).toFixed(1).replace(/\.0$/,"")+" pp";
  const basisLabel=b=>b==="attempt"?"Actual attempt":b==="cumulative"?"Cumulative evidence":"Saved score";
  const rows=stats.rows.map(r=>{
    const focus=r.last?(r.last.pct>=80?"Enrichment":r.last.pct>=50?"Guided skill practice":"Targeted reteaching + retry"):"Collect evidence";
    const weak=r.last&&Array.isArray(r.last.a.answers)?[...new Set(r.last.a.answers.filter(x=>x&&x.correct===false&&x.skill).map(x=>String(x.skill)))].slice(0,3).join(", "):"";
    return `<tr><td><button class="teacher-student-link" data-id="${esc(r.s.id)}" onclick="PROVE.openStudent(this.dataset.id)">${esc(r.s.displayName||r.s.name||"Student")}</button></td><td>${pct(r.first?.pct)}</td><td>${pct(r.last?.pct)}</td><td>${pp(r.change)}</td><td>${esc(focus)}${weak&&r.last.pct<80?`<small style="display:block">${esc(weak)}</small>`:""}</td></tr>`;
  }).join("");
  return `<section class="tw" aria-label="Formative assessment">
    <div class="report-head"><div><div class="eyebrow">STEP UP • Assessment for Learning</div><h1>Formative Assessment</h1><p class="muted">Evidence → Feedback → Differentiation → Reassessment</p></div><button type="button" class="btn btn-secondary no-print" onclick="PROVE.printPage()">Print / Save PDF</button></div>
    <div class="card">${classSelect(classes)}<div class="field"><label for="formativeAssessment">Assessment / Skill practice</label><select id="formativeAssessment" onchange="PROVE.formativeSelect(this.value)" ${items.length?"":"disabled"}>${items.length?items.map(x=>`<option value="${esc(x.key)}" ${x.key===key?"selected":""}>${esc(x.unit.toUpperCase()+" • "+x.title+" • "+basisLabel(x.basis)+" • "+x.total+" items")}</option>`).join(""):'<option>No saved assessments yet</option>'}</select></div><p class="muted">Individual mastery: 80% (STEP UP criterion). One selected assessment and score basis only; unassessed students are not counted as failures.</p></div>
    <div class="teacher-metric-grid"><div class="teacher-metric-card"><span>Assessed / active roster</span><strong>${stats.assessed.length}/${stats.total}</strong></div><div class="teacher-metric-card"><span>Mastered</span><strong>${stats.mastered.length}</strong></div><div class="teacher-metric-card"><span>Class mastery (assessed)</span><strong>${rate}</strong></div><div class="teacher-metric-card"><span>Not yet assessed</span><strong>${stats.total-stats.assessed.length}</strong></div></div>
    <div class="card"><h2>Instructional decision</h2>${stats.assessed.length<stats.total?'<p class="notice">Provisional: coverage is incomplete. Collect remaining evidence before applying a whole-class decision.</p>':""}<p><strong>${esc(formativeDecision(stats.rate))}</strong></p><p class="muted">MOE Test Guide 2025, pp. 28–29: ≥80% continue with support; 50–&lt;80% differentiate; &lt;50% reteach. Follow school guidance.</p></div>
    <div class="card"><h2>Progress &amp; next steps</h2><p>Comparable first/latest records: <strong>${stats.paired.length}</strong> • Mean change: <strong>${pp(stats.meanChange)}</strong></p><p class="muted">Percentage-point change is observed improvement, not proof of an intervention effect. Cumulative records and unlike assessment formats are not paired. Review errors and use targeted practice before reassessing.</p><div class="table-wrap"><table><thead><tr><th>Student</th><th>First</th><th>Latest</th><th>Change</th><th>Suggested next step</th></tr></thead><tbody>${rows||'<tr><td colspan="5">No active students.</td></tr>'}</tbody></table></div></div></section>`;
}

function formativeReflection(ctx){
  const records=ctx.attempts.map(formativeRecord).filter(Boolean).sort((a,b)=>b.at.localeCompare(a.at));
  const last=records[0];
  if(!last)return "";
  const key="stepup-reflection-v1:"+state.profile.id+":"+last.key;
  let saved="";
  try{saved=localStorage.getItem(key)||"";}catch(_){}
  const choices=[["independent","I can do this independently / أستطيع الحل باستقلالية"],["practice","I need more practice / أحتاج تدريبًا إضافيًا"],["support","I need help / أحتاج دعمًا"]];
  return `<div class="card" dir="auto"><div class="section-kicker">Assessment for Learning</div><h2>My Learning Reflection</h2><p>${esc(last.title)} • ${last.pct}%</p><p>How confident are you with this skill?</p><div class="field"><label for="stepReflection">My next step</label><select id="stepReflection" data-reflection-key="${esc(key)}" onchange="PROVE.saveFormativeReflection(this)"><option value="">Choose / اختاري</option>${choices.map(([v,l])=>`<option value="${v}" ${saved===v?"selected":""}>${esc(l)}</option>`).join("")}</select></div><p id="stepReflectionStatus" role="status" class="muted">Saved on this device only. ${saved?"Your reflection is saved.":""}</p><button class="btn btn-secondary" onclick="PROVE.setStudentTab('journey')">Continue learning / تابعي تعلمك</button></div>`;
}

function saveFormativeReflection(el){
  const allowed=["independent","practice","support",""];
  if(!allowed.includes(el.value))return;
  const status=document.getElementById("stepReflectionStatus");
  try{if(el.value)localStorage.setItem(el.dataset.reflectionKey,el.value);else localStorage.removeItem(el.dataset.reflectionKey);if(status)status.textContent=el.value?"Reflection saved on this device.":"Reflection cleared.";}catch(_){if(status)status.textContent="Could not save on this device.";}
}

  async function teacherReports(classes,cls){
    if(!cls)return '<section class="tw" dir="ltr"><h1>Students and Results</h1><div class="notice">Create a class first to view results.</div></section>';
    if(!window.STEPUP_TEACHER_WORKSPACE)return '<div class="notice" dir="ltr">The results list could not load. Refresh the page.</div>';
    const [students,saved]=await Promise.all([getStudentsForTeacher(state.profile.id),getAttempts({teacherId:state.profile.id,includeQuestionRecords:true})]);
    const r=await classReportData(cls.id,{classes,students,attempts:saved.filter(a=>a.recordKind!=="question")});
    const rows=r.studentRows.map(s=>`<tr>
      <td><button class="teacher-student-link" onclick="PROVE.openStudent('${s.id}')">${esc(s.name)}</button></td>
      <td>${s.completed}/${s.totalTrainings}</td><td>${s.reading}%</td><td>${s.grammar}%</td><td>${s.overall}%</td>
      <td><button class="btn btn-danger teacher-delete-student" onclick="PROVE.deleteStudent('${s.id}')">Delete</button></td>
    </tr>`).join('');
    const legacyHTML=`<details class="tw-details"><summary>Skill Analysis and Additional Practice Reports</summary><div class="tw-details-body">
      <p class="tw-note">These results cover additional practice. Unit review results appear in the student list above.</p>
      <div class="teacher-export-actions"><button class="btn btn-secondary" onclick="PROVE.exportClassPDF()">Practice Report (PDF)</button><button class="btn btn-primary" onclick="PROVE.exportClassExcel()">Practice Report (Excel)</button></div>
      <div class="teacher-metric-grid compact"><div class="teacher-metric-card"><span>Practice Completion</span><strong>${r.completion}%</strong></div><div class="teacher-metric-card"><span>Average Reading Score</span><strong>${r.readingAvg}%</strong></div><div class="teacher-metric-card"><span>Average Grammar Score</span><strong>${r.grammarAvg}%</strong></div></div>
      <div class="grid grid-2 teacher-report-insights"><div class="card"><h2>Class Needs</h2>${renderNeeds(r.attempts)}</div><div class="card"><h2>Skill Performance</h2>${renderSkillBars(r.attempts)}</div></div>
      <div class="card teacher-students-table"><h2>Student Practice Details</h2><div class="table-wrap"><table><thead><tr><th>Student</th><th>Completed Practice</th><th>Reading</th><th>Grammar</th><th>Average</th><th>Account Management</th></tr></thead><tbody>${rows||'<tr><td colspan="6">There are no students in this class.</td></tr>'}</tbody></table></div></div>
    </div></details>`;
    return STEPUP_TEACHER_WORKSPACE.reports({classes,cls,students:r.students,attempts:saved,classSelectHTML:classSelect(classes),legacyHTML});
  }
  function teacherProfile(classes){
    return `<section class="teacher-profile-v2">
      <div class="teacher-section-head">
        <div><div class="eyebrow">Profile</div><h1>${esc(state.profile.displayName)}</h1><p class="muted">${esc(state.profile.school||"")}</p></div>
      </div>
      <div class="card teacher-profile-card">
        <div class="teacher-profile-avatar">T</div>
        <div class="teacher-profile-info">
          <strong>${esc(state.profile.displayName||"")}</strong>
          <span>${esc(state.profile.school||"")}</span>
          <div class="teacher-profile-meta"><span>${classes.length} classes</span><span>StepUp Teacher</span></div>
        </div>
      </div>
    </section>`;
  }

  async function createClass(){
    const name=prompt("Class name (e.g. Grade 10 - A):"); if(!name)return;
    let code=`MG1-${Math.random().toString(36).slice(2,6).toUpperCase()}`;
    const c={teacherId:state.profile.id,name,code,school:state.profile.school||"",openUnits:["u1"],unitAccessRelease:UNIT_ACCESS_RELEASE,createdAt:nowISO()};
    if(state.fb){
      for(let i=0;i<5;i++){
        const chk=await state.fb.db.collection("joinCodes").doc(code).get();
        if(!chk.exists)break;
        code=`MG1-${Math.random().toString(36).slice(2,6).toUpperCase()}`;
        c.code=code;
      }
      const classRef=state.fb.db.collection("classes").doc();
      const joinRef=state.fb.db.collection("joinCodes").doc(code);
      const batch=state.fb.db.batch();
      batch.set(classRef,c);
      batch.set(joinRef,{classId:classRef.id,className:name,code,teacherId:state.profile.id,school:state.profile.school||"",openUnits:["u1"],unitAccessRelease:UNIT_ACCESS_RELEASE,createdAt:nowISO()});
      await batch.commit();
      state.selectedClassId=classRef.id;
    }else{
      c.id=uid();local.saveClass(c);state.selectedClassId=c.id;
    }
    renderTeacher();
  }
  function previewUnit5(){
    if(state.profile?.role!=="teacher")return;
    document.getElementById('stepupU5Preview')?.remove();
    const previous=document.activeElement,dialog=document.createElement('dialog');
    dialog.id='stepupU5Preview';dialog.setAttribute('aria-label','معاينة الوحدة الخامسة');
    dialog.style.cssText='width:min(1100px,96vw);height:94dvh;max-width:96vw;padding:0;border:0;border-radius:16px;background:#f4f8fc';
    dialog.innerHTML='<header style="display:flex;justify-content:space-between;align-items:center;padding:12px;background:#eaf3fa"><strong>Unit 5 · معاينة الوحدة</strong><button type="button" class="btn btn-secondary" data-close-preview>إغلاق المعاينة</button></header><iframe title="Unit 5 student experience preview" sandbox="allow-scripts allow-modals" src="unit5-teacher-preview.html?v=20261111-preview-1" style="border:0;width:100%;height:calc(100% - 70px)"></iframe>';
    const close=()=>{dialog.close();dialog.remove();previous?.focus();};
    dialog.querySelector('[data-close-preview]').addEventListener('click',close);
    dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
    document.body.appendChild(dialog);dialog.showModal();dialog.querySelector('button').focus();
  }
  function previewUnit4(){
    if(state.profile?.role!=="teacher")return;
    const data=window.STEPUP_JOURNEY?.data;
    const unit=data?.units?.find(u=>u.id==="u4");
    if(!unit)return alert("Unit 4 content is not loaded. Refresh STEP UP and try again.");
    const bank=(data.questions||[]).filter(q=>q.unit_id==="MG1_U4"&&q.stage==="Mastery");
    const missions=unit.missions||[];
    const sections=[
      {heading:"1 · Real Talk",id:"m1",desc:"Two expressions from the Conversation."},
      {heading:"2 · Grammar: The Passive",id:"m2",desc:"Present, past, present perfect and future passive."},
      {heading:"3 · Grammar: Comparisons & Sense Verbs",id:"m3",desc:"Comparative, superlative, as...as and sense verbs."},
      {heading:"4 · Form, Meaning & Function",id:"m4",desc:"Demonstratives, articles, imperatives, possessives, one/ones, too/enough."},
      {heading:"5 · Reading: The World of Plastic",id:"m5",desc:"Complete textbook reading and comprehension questions.",reading:true},
      {heading:"6 · Vocabulary in Context · After Reading",id:"m7",desc:"Seven words from the original reading. Highlighted excerpts help students infer meaning before choosing."},
      {heading:"7 · Listening: The Flying Helicopter Alarm",id:"m6",desc:"Original Conversation (Adnan and Omar) and three questions.",listening:true}
    ];
    const actual=sections.map(s=>{
      const m=missions.find(x=>x.id===s.id);
      return {...s,qs:bank.filter(q=>q.mission===m?.source)};
    });
    const h=s=>esc(String(s??""));
    const questionHTML=(q,idx)=>{
      const ids=["option_a_id","option_b_id","option_c_id","option_d_id"];
      const keys=["option_a_text","option_b_text","option_c_text","option_d_text"];
      const n=ids.findIndex(k=>q[k]===q.correct_option_id);
      return `<details class="u4tp-question"><summary><span>${idx+1}.</span> ${h(q.prompt)} <small>View answer</small></summary>${q.context_excerpt?(window.STEPUP_U4_CONTEXT?.render(q)||""):""}<div class="u4tp-options">`+
        keys.map((k,i)=>`<div class="${i===n?"u4tp-correct":""}"><b>${"ABCD"[i]}.</b> ${h(q[k])}${i===n?' <strong>✓ Correct</strong>':""}</div>`).join("")+
        `</div>${q.explanation?`<p class="u4tp-explain">${h(q.explanation)}</p>`:""}</details>`;
    };
    const reading=String(unit.reading||"").split(/\n\s*\n/).filter(Boolean);
    const readingHTML=reading.length>1?
      `<details class="u4tp-original"><summary>Read the complete textbook passage (${reading.length-1} paragraphs)</summary>`+
      reading.slice(1).map(p=>`<p>${h(p)}</p>`).join("")+`</details>`:"";
    const listeningHTML=`<div class="u4tp-audio"><b>Original Conversation Audio</b><audio controls preload="none" src="assets/audio/mega-goal-1/unit-04/conversation.mp3"></audio><p>${h(unit.listening||"")}</p></div>`;
    const content=actual.map(s=>`<details class="u4tp-section"><summary><span>${h(s.heading)}</span><b>${s.qs.length} questions</b></summary><div class="u4tp-section-body"><p>${h(s.desc)}</p>${s.reading?readingHTML:""}${s.listening?listeningHTML:""}${s.qs.map(questionHTML).join("")}</div></details>`).join("");
    let style=document.getElementById("u4TeacherPreviewStyle");
    if(!style){
      style=document.createElement("style");style.id="u4TeacherPreviewStyle";
      style.textContent=`
  .u4tp-overlay{position:fixed;inset:0;z-index:100100;display:flex;justify-content:center;align-items:center;background:rgba(12,28,49,.75);padding:12px}
  .u4tp-panel{background:#fff;color:#18344d;width:min(1050px,100%);max-height:94dvh;overflow:auto;overscroll-behavior:contain;border-radius:18px;box-shadow:0 16px 60px #0004;direction:ltr;font-family:Arial,sans-serif}
  .u4tp-head{position:sticky;top:0;z-index:2;background:#f2f8fc;border-bottom:1px solid #ceddea;padding:17px 20px;display:flex;align-items:center;justify-content:space-between;gap:12px}
  .u4tp-head h2{margin:3px 0;font-size:clamp(20px,3vw,28px)}.u4tp-head small{color:#45677d;font-weight:700}
  .u4tp-close,.u4tp-all{border:1px solid #b6cbdc;border-radius:10px;background:#fff;color:#17486b;font-size:15px;font-weight:700;padding:10px 14px;cursor:pointer}
  .u4tp-content{padding:18px 20px 26px;display:grid;gap:12px}.u4tp-note{background:#e6f5f1;border:1px solid #bfdfd7;padding:12px;border-radius:12px;font-size:15px;line-height:1.55}
  .u4tp-tools{display:flex;align-items:center;flex-wrap:wrap;gap:12px}.u4tp-count{font-weight:800;font-size:17px}
  .u4tp-section{border:1px solid #d1e0ea;border-radius:13px;overflow:hidden}.u4tp-section>summary{list-style:none;cursor:pointer;padding:17px;display:flex;justify-content:space-between;align-items:center;gap:10px;background:#f4f8fc;font-weight:800;font-size:17px}
  .u4tp-section>summary::-webkit-details-marker{display:none}.u4tp-section>summary b{font-size:13px;white-space:nowrap;color:#426683;background:#fff;padding:6px 9px;border-radius:10px}
  .u4tp-section-body{padding:14px;display:grid;gap:11px}.u4tp-section-body>p{margin:0 0 5px;color:#42647c;font-size:14px}
  .u4tp-question{border:1px solid #dbe5ec;border-radius:10px;background:#fff;overflow:hidden}
  .u4tp-question>summary{list-style:none;cursor:pointer;padding:13px 12px;line-height:1.55;font-size:16px;font-weight:650}
  .u4tp-question>summary::-webkit-details-marker{display:none}.u4tp-question>summary>span{color:#147d83}.u4tp-question>summary>small{color:#557488;float:right;margin-left:10px;font-size:12px}
  .u4tp-options{padding:3px 12px 8px;display:grid;gap:5px}.u4tp-options>div{background:#f5f7fa;border-radius:7px;padding:9px 10px;font-size:15px;line-height:1.4}
  .u4tp-options>div.u4tp-correct{background:#e1f4e9;color:#176641;border:1px solid #a5d9bc}.u4tp-options b{margin-right:6px}.u4tp-options strong{font-size:12px}
  .u4tp-explain{padding:0 14px 12px;margin:0;font-size:14px;color:#42647c}
  .u4tp-original{background:#f9fbff;border:1px solid #e0e8f0;padding:12px;border-radius:10px}.u4tp-original>summary{cursor:pointer;font-weight:750}.u4tp-original p{line-height:1.75;margin:14px 0;font-size:16px}
  .u4tp-audio{display:grid;gap:7px;padding:12px;border:1px solid #d2e4ee;border-radius:10px}.u4tp-audio audio{width:100%}.u4tp-audio p{font-size:14px;line-height:1.7}
  @media(max-width:600px){.u4tp-panel{max-height:96dvh}.u4tp-head{padding:13px}.u4tp-content{padding:12px}.u4tp-section>summary{padding:12px;font-size:15px}.u4tp-question>summary{font-size:15px}}
  `;
      document.head.appendChild(style);
    }
    document.getElementById("stepupU4TeacherPreview")?.remove();
    const overlay=document.createElement("div");
    overlay.className="u4tp-overlay";overlay.id="stepupU4TeacherPreview";
    overlay.setAttribute("role","dialog");overlay.setAttribute("aria-modal","true");
    overlay.setAttribute("aria-label","Unit 4 teacher-only content preview");
    overlay.innerHTML=`<div class="u4tp-panel"><header class="u4tp-head"><div><small>STEP UP · TEACHER PREVIEW</small><h2>Unit 4 · The Art of Advertising</h2></div><button class="u4tp-close" data-u4tp="close" type="button">✕ Close</button></header><main class="u4tp-content"><div class="u4tp-note"><strong>Preview only — not an assignment.</strong> Opening this panel does not open Unit 4 to any class, save attempts or affect mastery and certificates. STEP Practice is optional (6 questions). Earn the independent STEP Seal with at least 5 correct answers out of 6 (75% threshold). STEP never counts toward the 80% unit certificate. Questions are shown in the currently published unit order.</div><div class="u4tp-tools"><span class="u4tp-count">${bank.length} required questions · 7 sections</span><button class="u4tp-all" type="button" data-u4tp="answers">Show all answers</button></div>${content}</main></div>`;
    overlay.addEventListener("click",event=>{
      const btn=event.target.closest("[data-u4tp]");
      if(btn?.dataset.u4tp==="close"){overlay.remove();return;}
      if(btn?.dataset.u4tp==="answers"){
        const items=Array.from(overlay.querySelectorAll(".u4tp-section,.u4tp-question,.u4tp-original"));
        const shouldOpen=items.some(d=>!d.open);
        items.forEach(d=>d.open=shouldOpen);
        btn.textContent=shouldOpen?"Collapse all":"Show all answers";
      }
      if(event.target===overlay)overlay.remove();
    });
    const key=e=>{if(e.key==="Escape"){overlay.remove();document.removeEventListener("keydown",key);}};
    document.addEventListener("keydown",key);
    document.body.appendChild(overlay);
    overlay.querySelector(".u4tp-close")?.focus();
  }
  function selectClass(id){state.selectedClassId=id;teacherPreferCache=true;return renderTeacher().finally(()=>{teacherPreferCache=false;})}
  async function toggleUnit(classId,unitId,open){
    const classes=await getClasses(state.profile.id),c=classes.find(x=>x.id===classId);if(!c)return;
    let openUnits=[...(c.openUnits||["u1"])];
    if(open&&!openUnits.includes(unitId))openUnits.push(unitId);
    if(!open)openUnits=openUnits.filter(x=>x!==unitId);
    if(!openUnits.includes("u1"))openUnits.unshift("u1");
    openUnits.sort((a,b)=>(unitById(a)?.number||0)-(unitById(b)?.number||0));
    if(state.fb){
      const batch=state.fb.db.batch();
      batch.update(state.fb.db.collection("classes").doc(classId),{openUnits,unitAccessRelease:UNIT_ACCESS_RELEASE});
      if(c.code)batch.update(state.fb.db.collection("joinCodes").doc(c.code),{openUnits,unitAccessRelease:UNIT_ACCESS_RELEASE});
      await batch.commit();
    }else{c.openUnits=openUnits;c.unitAccessRelease=UNIT_ACCESS_RELEASE;local.saveClass(c)}
    renderTeacher();
  }
  function renderSkillBars(attempts){
    const m={};attempts.forEach(a=>(a.answers||[]).forEach(x=>{m[x.skill]??={ok:0,total:0};m[x.skill].total++;if(x.correct)m[x.skill].ok++;}));
    return Object.entries(m).map(([k,v])=>{const p=Math.round(v.ok/v.total*100);return `<div class="skill-row"><div>${esc(k)}</div><div class="bar"><div class="fill" style="width:${p}%"></div></div><div>${p}%</div></div>`}).join("")||"<p class='muted'>No data yet.</p>";
  }
  function renderNeeds(attempts){
    const m={};attempts.forEach(a=>(a.answers||[]).forEach(x=>{m[x.skill]??={ok:0,total:0};m[x.skill].total++;if(x.correct)m[x.skill].ok++;}));
    const weak=Object.entries(m).map(([k,v])=>[k,Math.round(v.ok/v.total*100)]).sort((a,b)=>a[1]-b[1]).slice(0,3);
    return weak.length?`<ul class="action-list">${weak.map(([k,p])=>`<li><strong>${esc(k)}</strong> — ${p}% ${p<70?"⚠️ Needs attention":""}</li>`).join("")}</ul>`:"<p class='muted'>No data yet.</p>";
  }

  async function openStudent(id){
    state.selectedStudentId=id;
    const s=await getUserById(id); if(!s)return;
    const isTeacher=state.profile?.role==="teacher";
    if(isTeacher&&s.teacherId!==state.profile.id)return alert("This student is not enrolled in your classes.");
    const saved=(await getAttempts({studentId:id,includeQuestionRecords:isTeacher})).sort((a,b)=>String(b.submittedAt||'').localeCompare(String(a.submittedAt||'')));
    const attempts=isTeacher?saved.filter(a=>a.recordKind!=="question"):saved;
    const cls=isTeacher?await getClassById(s.classId):null;
    if(isTeacher)state.selectedClassId=s.classId;
    const latest=latestPerTraining(attempts);
    const avg=pctAverage(latest.length?latest:attempts);
    const reading=trainingTypeAverage(latest.length?latest:attempts,"reading");
    const grammar=trainingTypeAverage(latest.length?latest:attempts,"grammar");
    const completed=new Set(attempts.map(a=>a.trainingId)).size;
    const total=availableTrainingCount();
    const rows=attempts.map(a=>{
      const level=resultLevel(a.percentage);
      return `<tr><td>${esc(a.trainingTitle)}</td><td>${esc(a.trainingType)}</td><td>${a.score}/${a.total} (${a.percentage}%)</td><td><span class="result-badge ${level.cls}">${level.label}</span></td><td>${fmtTime(a.elapsedSeconds)}</td><td>${new Date(a.submittedAt).toLocaleString()}</td></tr>`;
    }).join("");
    app.innerHTML=shell(`
      <main class="container ${isTeacher?'teacher-workspace-shell':''}" ${isTeacher?'dir="ltr" lang="en"':''}>
        ${isTeacher?teacherTabs()+STEPUP_TEACHER_WORKSPACE.studentSummary({student:s,attempts:saved,cls}):''}
        ${isTeacher?'<details class="tw-details"><summary>Additional Practice Reports and Detailed History</summary><div class="tw-details-body">':''}
        <div class="report-head">
          <div><div class="eyebrow">Student Profile</div><h1>${esc(s.displayName)}</h1><p class="muted">${esc(s.classCode||"")}</p><p class="muted"><strong>PIN:</strong> <span dir="ltr">${s.pin?esc(s.pin):"Available after the student first signs in"}</span></p></div>
          <div class="no-print"><button class="btn btn-secondary" onclick="PROVE.setTeacherTab('reports')">← Back</button><button class="btn btn-secondary" onclick="PROVE.downloadStudentPDF('${s.id}')">Export PDF</button><button class="btn btn-primary" onclick="PROVE.downloadStudentExcel('${s.id}')">Export Excel</button><button class="btn btn-danger" onclick="PROVE.deleteStudent('${s.id}',true)">Delete Student</button></div>
        </div>
        <div class="grid grid-4">
          <div class="card kpi"><div class="num">${completed}/${total}</div><div class="label">Trainings completed</div></div>
          <div class="card kpi"><div class="num">${reading}%</div><div class="label">Reading</div></div>
          <div class="card kpi"><div class="num">${grammar}%</div><div class="label">Grammar</div></div>
          <div class="card kpi"><div class="num">${avg}%</div><div class="label">Overall</div></div>
        </div>
        <div class="grid grid-2"><div class="card"><h2>Skill Profile</h2>${renderSkillBars(attempts)}</div><div class="card"><h2>Recommended Focus</h2>${renderNeeds(attempts)}</div></div>
        <div class="card"><h2>Attempt History</h2><div class="table-wrap"><table><thead><tr><th>Training</th><th>Type</th><th>Score</th><th>Status</th><th>Time</th><th>Date</th></tr></thead><tbody>${rows||"<tr><td colspan='6'>No attempts yet.</td></tr>"}</tbody></table></div></div>
        ${isTeacher?'</div></details>':''}
      </main>`,"Student Report");
    if(isTeacher)window.STEPUP_TEACHER_WORKSPACE?.bind();
  }

  function studentStepCopy(step){
    if(step.kind==="training")return {
      eyebrow:"Next Step",
      title:`Continue with Unit ${step.unit.number}`,
      desc:`${step.training.title} — ${step.training.subtitle}`,
      primary:`<button class="btn btn-primary" onclick="PROVE.startTraining('${step.training.id}')">Continue Practice</button>`
    };
    if(step.kind==="remedial"){
      const domain=step.domain==="reading"?"reading":"grammar";
      const label=domain==="reading"?"Reading":"Grammar";
      const skill=step.skill?.skill||step.weak?.[0]?.skill||"Focused skill";
      const safeSkill=encodeURIComponent(skill).replace(/'/g,"%27");
      return {
        eyebrow:"Recommended Focus",
        title:`${label} Focused Review • ${skill}`,
        desc:`3 targeted questions on this skill only — no other skills are mixed in.`,
        primary:`<button class="btn btn-primary" onclick="PROVE.startRemedial('${step.unit.id}','${domain}','${safeSkill}')">Review ${skill}</button>`
      };
    }
    if(step.kind==="waiting")return {
      eyebrow:"Completed",
      title:`Unit ${step.unit.number} completed ✅`,
      desc:`Nice work. The next unit will open soon.`,
      primary:`<button class="btn btn-secondary" onclick="PROVE.setStudentTab('progress')">View Progress</button>`
    };
    return {
      eyebrow:"Start Here",
      title:"Begin your first practice",
      desc:"Start with the first available training to build your dashboard.",
      primary:`<button class="btn btn-primary" onclick="PROVE.setStudentTab('practice')">Open Practice</button>`
    };
  }

  function renderStudentFocusCards(stats){
    const weak=stats.filter(s=>s.pct<80).slice(0,3);
    if(!stats.length)return "<p class='muted'>Complete a practice to get personalized recommendations.</p>";
    if(!weak.length)return "<div class='notice success'>Excellent work. You do not have urgent weak skills right now. Keep practicing to maintain your level.</div>";
    return `<div class="focus-list">${weak.map(s=>`<div class="focus-item"><div class="focus-head"><strong>${esc(s.skill)}</strong><span class="result-badge ${resultLevel(s.pct).cls}">${s.pct}%</span></div><p>${esc(s.need||"Review this skill and try another focused practice.")}</p></div>`).join("")}</div>`;
  }

  function renderStudentRecentAttempt(attempts){
    const recent=attempts[0];
    if(!recent)return "<p class='muted'>Your recent activity will appear after your first practice.</p>";
    const level=resultLevel(recent.percentage);
    return `<div class="recent-attempt-card"><div class="recent-title"><div><strong>${esc(recent.trainingTitle)}</strong><div class="mini-stat">${esc(recent.trainingType)} • ${new Date(recent.submittedAt).toLocaleDateString()}</div></div><span class="result-badge ${level.cls}">${level.label}</span></div><div class="recent-metrics"><div><span class="mini-stat">Score</span><strong>${recent.percentage}%</strong></div><div><span class="mini-stat">Correct</span><strong>${recent.score}/${recent.total}</strong></div><div><span class="mini-stat">Time</span><strong>${fmtTime(recent.elapsedSeconds)}</strong></div></div></div>`;
  }

  function renderStudentSkillHighlights(stats, mode="strong"){
    let list=[];
    if(mode==="strong") list=[...stats].sort((a,b)=>b.pct-a.pct).slice(0,3);
    else list=stats.filter(s=>s.pct<80).slice(0,3);
    if(!list.length){
      return mode==="strong"
        ? "<p class='muted'>Your strengths will appear after a completed practice.</p>"
        : "<div class='notice success'>No major weak skills at the moment. Great job.</div>";
    }
    return `<div class="mini-skill-list">${list.map(s=>`<div class="mini-skill-item"><div><strong>${esc(s.skill)}</strong><div class="mini-stat">${mode==="strong"?"Strong area":"Needs support"}</div></div><span>${s.pct}%</span></div>`).join("")}</div>`;
  }

  function renderCompactSkillOverview(stats){
    if(!stats.length)return "<p class='muted'>Your skill overview will appear after your first practice.</p>";
    return `${stats.slice(0,6).map(s=>`<div class="skill-row compact"><div>${esc(s.skill)}</div><div class="bar"><div class="fill" style="width:${s.pct}%"></div></div><div>${s.pct}%</div></div>`).join("")}${stats.length>6?`<div class="mini-stat">Showing 6 of ${stats.length} tracked skills.</div>`:""}`;
  }


  async function deleteStudent(studentId,fromProfile=false){
    try{
      if(!studentId)return;

      const student=await getUserById(studentId);
      if(!student)return alert("Student not found.");

      if(state.profile?.role!=="teacher"){
        return alert("Only the teacher can delete a student.");
      }
      if(student.teacherId!==state.profile.id){
        return alert("You can delete only students in your own classes.");
      }

      const attempts=await getAttempts({studentId});
      const ok=confirm(
        `Delete ${student.displayName || "this student"}?\n\n` +
        `This will remove the student from StepUp and delete ${attempts.length} saved attempt(s)/result(s).\n\n` +
        `If the student joins again later using the same name and PIN, a new StepUp profile can be created.`
      );
      if(!ok)return;

      if(state.fb){
        // Delete attempts in safe batches, then remove the StepUp profile.
        const refs=attempts.map(a=>state.fb.db.collection("attempts").doc(a.id));
        for(let i=0;i<refs.length;i+=400){
          const batch=state.fb.db.batch();
          refs.slice(i,i+400).forEach(ref=>batch.delete(ref));
          await batch.commit();
        }
        await state.fb.db.collection("users").doc(studentId).delete();
      }else{
        local.set("attempts",local.attempts().filter(a=>a.studentId!==studentId));
        local.set("users",local.users().filter(u=>u.id!==studentId));
      }

      state.selectedStudentId=null;
      alert("Student deleted successfully.");
      state.teacherTab="reports";
      await renderTeacher();
    }catch(e){
      console.error("Delete student failed",e);
      alert("Could not delete the student: "+(e?.message||e));
    }
  }

  async function renderStudent(){
    if(readUnsaved().some(x=>x.studentId===state.profile?.id))flushUnsaved();
    const ctx=await buildStudentContext();let body="";
    if(state.studentTab==="home")body=studentHome(ctx);
    if(state.studentTab==="journey"||state.studentTab==="practice")body=studentJourney(ctx);
    if(state.studentTab==="practice-library")body=studentPractice(ctx);
    if(state.studentTab==="assistant"||state.studentTab==="tools")body=studentAssistant(ctx);
    if(state.studentTab==="progress")body=studentProgress(ctx);
    if(state.studentTab==="honors")body=classHonorHTML(ctx.cls);
    if(state.studentTab==="final-review")body=finalReviewHTML("student");
    if(state.studentTab==="profile")body=studentProfile(ctx);
    if(!body){state.studentTab="home";body=studentHome(ctx);}
    app.innerHTML=shell(`<main class="container student-app-shell">${studentTabs()}<section class="student-view">${body}</section></main>`,"Student");
    window.STEPUP_U6_READING?.studentMount(state.profile,ctx.cls);
  }

  function studentToolIcon(kind){
    const icons={
      assistant:`<svg viewBox="0 0 24 24"><path d="M12 2.8 13.7 8l5.2 1.7-5.2 1.7L12 16.6l-1.7-5.2-5.2-1.7L10.3 8z"/><path d="m18.4 14.3.8 2.4 2.4.8-2.4.8-.8 2.4-.8-2.4-2.4-.8 2.4-.8z"/></svg>`,
      writing:`<svg viewBox="0 0 24 24"><path d="M4 20h4l11-11-4-4L4 16z"/><path d="m13.5 6.5 4 4M4 20h16"/></svg>`,
      dictionary:`<svg viewBox="0 0 24 24"><path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M4 4.5v17M8 7h8M8 11h6"/></svg>`,
      growth:`<svg viewBox="0 0 24 24"><path d="M4 18h4v-4h4v-4h4V6h4"/><path d="m16 6 4 0 0 4"/></svg>`
    };
    return icons[kind]||"";
  }

  function learningToolsList(compact=false){
    const tools=[
      {id:"assistant",title:"Assistant",tag:"AI Tutor",desc:"Ask questions, get a clear explanation, and continue your journey."},
      {id:"writing",title:"Writing Coach",tag:"Writing",desc:"Optional help when you want support with writing."},
      {id:"dictionary",title:"Dictionary",tag:"Quick",desc:"Search meanings, hear pronunciation, and save words for later."},
      {id:"growth",title:"My Growth",tag:"StepUp Path",desc:"See your level, goals, achievements, and learning progress."}
    ];
    const rows=tools.map((t,i)=>`<button class="student-tool-row ${i===0?"featured":""}" onclick="PROVE.openStudentTool('${t.id}')">
      <span class="student-tool-icon tool-${t.id}">${studentToolIcon(t.id)}</span>
      <span class="student-tool-copy"><span class="student-tool-title-line"><strong>${t.title}</strong><span class="student-tool-tag">${t.tag}</span></span><small>${t.desc}</small></span>
      <span class="student-tool-arrow" aria-hidden="true">›</span>
    </button>`).join("");
    return `<div class="student-tools-list ${compact?"compact":""}">${rows}</div>`;
  }

  function weeklyJourney(attempts){
    const now=new Date();
    const day=(now.getDay()+6)%7; // Monday = 0
    const start=new Date(now); start.setHours(0,0,0,0); start.setDate(start.getDate()-day);
    const active=new Set();
    attempts.forEach(a=>{
      const d=new Date(a.submittedAt||a.createdAt||0);
      if(!Number.isNaN(d.getTime()) && d>=start && d<=now) active.add(d.toLocaleDateString("en-CA"));
    });
    const days=Math.min(active.size,7);
    const goal=5;
    const level=days>=5?"Diamond":days===4?"Gold":days===3?"Silver":days>=1?"Bronze":"Ready";
    const pct=Math.min(100,Math.round(days/goal*100));
    const dots=Array.from({length:goal},(_,i)=>`<span class="journey-dot ${i<days?"done":""}"></span>`).join("");
    return `<section class="student-weekly-card">
      <div class="weekly-copy"><div class="section-kicker">My Weekly Journey</div><h2>${days} active ${days===1?"day":"days"} this week</h2><p>Complete practice on ${Math.max(0,goal-days)} more ${goal-days===1?"day":"days"} to reach the weekly goal.</p></div>
      <div class="weekly-status"><span class="weekly-level">${level}</span><strong>${pct}%</strong></div>
      <div class="journey-track" aria-label="${days} of ${goal} active practice days">${dots}</div>
    </section>`;
  }

  function studentHome(ctx){
    const firstName=esc((state.profile.displayName||"Student").trim().split(/\s+/)[0]);
    if(new URLSearchParams(location.search).get("flipped")==="u4")window.STEPUP_FLIPPED_U4?.studentCard(ctx.cls,state.profile);
    const journey=window.STEPUP_JOURNEY?.homeHTML?window.STEPUP_JOURNEY.homeHTML(ctx.attempts,ctx.openUnits,state.profile):"";
    return `<div class="student-home-clean"><div class="student-welcome"><div><div class="section-kicker">Welcome back</div><h1>Hi, ${firstName}</h1><p>${esc(ctx.cls?.name||state.profile.classCode||"Your class")} ${ctx.cls?.school?`• ${esc(ctx.cls.school)}`:""}</p></div></div>${journey||`<section class="student-continue-card"><div class="continue-copy"><div class="section-kicker">Your next step</div><h2>Continue where you left off</h2><p>Your journey will appear here.</p></div><div class="continue-action"><button class="btn btn-primary" onclick="PROVE.setStudentTab('journey')">My Journey</button></div></section>`}${weeklyJourney(ctx.attempts)}<section class="student-home-section"><div class="student-section-head"><div><div class="section-kicker">Your pace</div><h2>Keep it light</h2></div><button class="text-link" onclick="PROVE.setStudentTab('progress')">My Progress</button></div><p class="muted">A short, focused session is enough. StepUp always shows the next useful step.</p></section></div>`;
  }

  function studentJourney(ctx){
    if(window.STEPUP_JOURNEY?.html)return window.STEPUP_JOURNEY.html(ctx.attempts,ctx.openUnits,state.profile);
    return studentPractice(ctx);
  }

  function studentAssistant(ctx){
    return `<div class="student-assistant-hub"><section class="assistant-main-card"><div><div class="section-kicker" style="color:#ddd8ff">Your study companion</div><h1>Need help?</h1><p>Ask about the unit you are studying. Get one clear explanation or a quick practice — then return to your journey.</p></div><button class="journey-main-btn" onclick="PROVE.openStudentTool('assistant')">Ask Assistant</button></section><div class="assistant-mini-tools"><button onclick="PROVE.openStudentTool('dictionary')"><span>📘</span><b>Dictionary + My Words</b><small>Look up a word, hear it, and save it for later.</small></button><button onclick="PROVE.openStudentTool('writing')"><span>✍️</span><b>Writing Coach</b><small>Optional support when you want help planning or revising writing.</small></button></div></div>`;
  }

  function studentPractice(ctx){
    const openSet=new Set(ctx.openUnits.map(u=>u.id));
    const challengeAttempts=ctx.attempts.filter(a=>a.trainingType==="challenge").sort((a,b)=>String(b.submittedAt||"").localeCompare(String(a.submittedAt||"")));
    const latestChallenge=challengeAttempts[0]||null;
    const availableQuestionCount=ctx.openUnits.reduce((n,u)=>n+(u.trainings||[]).reduce((m,t)=>m+(t.questions||[]).length,0),0);
    const challengeCard=availableQuestionCount>=3?`<section class="mini-challenge-card">
      <div class="mini-challenge-copy"><div class="section-kicker">Timed practice</div><h2>Mini STEP Challenge</h2><p>Up to 10 mixed questions • 15 minutes • Three-Pass Method</p>${latestChallenge?`<span class="mini-challenge-latest">Latest ${latestChallenge.percentage}%</span>`:""}</div>
      <div class="mini-challenge-actions"><div class="three-pass-mini"><span>1 Easy</span><span>2 Check</span><span>3 Eliminate</span></div><button class="btn btn-primary" onclick="PROVE.startMiniChallenge()">Start Challenge</button></div>
    </section>`:"";
    const cards=DATA.units.map(u=>{const ready=(u.trainings||[]).length>0,open=ready&&openSet.has(u.id);return `<div class="card unit-card ${open?"":"locked"}"><span class="pill ${open?"ok":"warn"}">${open?"Available":"🔒 Coming Soon"}</span><h3>Unit ${u.number}: ${esc(u.title)}</h3>${open?u.trainings.map(t=>{const at=latestAttemptFor(ctx.attempts,t.id);return `<div class="training-card"><div><h4>${t.type==="reading"?"Reading":"Grammar"} • ${esc(t.title)}</h4><div class="muted">${esc(t.subtitle)}</div>${at?`<div class="pill">Latest: ${at.percentage}%</div>`:""}</div><button class="btn btn-primary" onclick="PROVE.startTraining('${t.id}')">${at?"Practice Again":"Start"}</button></div>`}).join(""):`<p class="muted">This unit is not open yet.</p>`}</div>`}).join("");
    return `<div class="student-page-head"><div class="section-kicker">Practice</div><h1>Training Library</h1><p>Choose an open unit and continue at your pace.</p></div>${challengeCard}<div class="grid grid-2">${cards}</div>`;
  }

  function studentTools(){
    return `<div class="student-page-head"><div class="section-kicker">Learning Tools</div><h1>Learn smarter</h1><p>Choose the support you need. Every tool stays inside StepUp.</p></div>${learningToolsList(false)}`;
  }

  function cloneReviewQuestion(q,t,unit){
    return {
      ...q,
      _sourceType:t.type,
      _sourceTitle:t.title,
      _passage:t.type==="reading"?(t.passage||""):"",
      _sourceUnitId:unit.id,
      _sourceUnitNumber:unit.number,
      _sourceUnitTitle:unit.title
    };
  }

  async function buildSkillFocusedPool(unit,skill,domain,targetCount=3){
    const normalizedSkill=String(skill||"").trim().toLowerCase();
    const domainTrainings=(unit?.trainings||[]).filter(t=>t.type===domain);
    const sourceTraining=domainTrainings.find(t=>(t.questions||[]).some(q=>String(q.skill||"").trim().toLowerCase()===normalizedSkill))||domainTrainings[0]||{};
    const pool=[];
    const add=(q,t=sourceTraining)=>{
      if(!q || pool.length>=targetCount)return;
      if(String(q.skill||skill).trim().toLowerCase()!==normalizedSkill)return;
      if(pool.some(x=>String(x.stem||"").trim().toLowerCase()===String(q.stem||"").trim().toLowerCase()))return;
      pool.push(cloneReviewQuestion({...q,skill},t,unit));
    };

    // First use only existing questions that assess the exact weak skill.
    domainTrainings.forEach(t=>(t.questions||[]).forEach(q=>{
      if(String(q.skill||"").trim().toLowerCase()===normalizedSkill)add(q,t);
    }));

    // If the bank has fewer than 3 exact-skill items, ask Assistant to
    // create the missing source-grounded items. Never fill with another skill.
    if(pool.length<targetCount && window.MG1Assistant?.generateTargetedReview){
      try{
        const generated=await window.MG1Assistant.generateTargetedReview({
          unit:unit.number,
          skill,
          domain,
          count:targetCount-pool.length,
          passage:domain==="reading"?(sourceTraining.passage||pool[0]?._passage||""):"",
          seedQuestions:pool.map(x=>x.stem)
        });
        for(const q of (generated||[])){
          if(pool.length>=targetCount)break;
          const answer=Number(q.answer ?? q.answerIndex);
          if(!q?.stem || !Array.isArray(q.choices) || q.choices.length!==4 || !Number.isInteger(answer) || answer<0 || answer>3)continue;
          add({
            stem:String(q.stem).trim(),
            choices:q.choices.map(x=>String(x).trim()),
            answer,
            explanation:String(q.explanation||"").trim(),
            need:String(q.need||`Focus only on the ${skill} clue before choosing.`).trim(),
            skill
          },sourceTraining);
        }
      }catch(e){
        console.warn("Targeted review generation failed",e);
      }
    }
    return {pool:pool.slice(0,targetCount),sourceTraining,domainTrainings};
  }

  function renderErrorReview(attempts){
    const rows=[];
    const sorted=[...(attempts||[])].sort((a,b)=>String(b.submittedAt||"").localeCompare(String(a.submittedAt||"")));
    for(const a of sorted){
      for(const x of (a.answers||[])){
        if(x.correct)continue;
        const unitId=x.sourceUnitId||a.unitId||"";
        const unit=unitById(unitId);
        const rawType=x.sourceType||a.trainingType||"";
        const sourceType=["reading","grammar"].includes(rawType)?rawType:(trainingDomainForSkill(unit,x.skill)||"");
        if(!sourceType)continue;
        const key=`${unitId}|${sourceType}|${x.skill||"Other"}`;
        if(rows.some(r=>r.key===key))continue;
        rows.push({
          key,unitId,unitNumber:x.sourceUnitNumber||a.unitNumber||null,sourceType,skill:x.skill||"Other",
          clue:x.clue||x.need||"Identify the strongest clue before choosing the answer.",
          score:a.percentage??0,date:a.submittedAt||""
        });
        if(rows.length>=5)break;
      }
      if(rows.length>=5)break;
    }
    if(!rows.length)return `<div class="card error-review-card"><div class="student-section-head"><div><div class="section-kicker">Error review</div><h2>Clues to Fix</h2></div></div><div class="notice success">No recent errors to review. Keep going.</div></div>`;
    return `<div class="card error-review-card"><div class="student-section-head"><div><div class="section-kicker">Error review</div><h2>Clues to Fix</h2></div><span class="error-review-count">${rows.length} focus ${rows.length===1?"area":"areas"}</span></div>
      <div class="error-review-list">${rows.map(r=>{const safeSkill=encodeURIComponent(r.skill).replace(/'/g,"%27");const label=r.sourceType==="reading"?"Reading":"Grammar";return `<div class="error-review-row"><div class="error-review-main"><div class="error-review-skill">${esc(r.skill)}</div><div class="error-review-clue"><span>Clue to notice</span>${esc(r.clue)}</div><small>${label}${r.unitNumber?` • Unit ${esc(r.unitNumber)}`:""} • Attempt score ${esc(r.score)}%</small></div><button class="btn btn-secondary" onclick="PROVE.reviewError('${esc(r.unitId)}','${safeSkill}','${r.sourceType}')">Review this skill</button></div>`}).join("")}</div>
    </div>`;
  }

  async function reviewError(unitId,encodedSkill="",requestedDomain=""){
    const skill=decodeURIComponent(encodedSkill||"").trim();
    const unit=unitById(unitId);
    if(!unit){state.studentTab="practice";return renderStudent();}
    if(!skill)return alert("Choose a skill to review first.");
    const domain=["reading","grammar"].includes(requestedDomain)?requestedDomain:(trainingDomainForSkill(unit,skill)||"grammar");
    const {pool,sourceTraining}=await buildSkillFocusedPool(unit,skill,domain,3);
    if(pool.length<3){
      alert("StepUp couldn't prepare three questions for this exact skill right now. Please try again in a moment.");
      return;
    }
    const label=domain==="reading"?"Reading":"Grammar";
    const countText="3 targeted questions";
    const t={
      id:targetedReviewId(unit.id,domain,skill),
      type:"remedial",
      reviewDomain:domain,
      title:`${label} Focused Review • ${skill}`,
      subtitle:`${countText} on ${skill} only`,
      durationSeconds:Math.max(120,pool.length*60),
      questions:pool,
      passage:domain==="reading"?(sourceTraining.passage||pool[0]?._passage||""):"",
      source:sourceTraining.source||"",
      unitId:unit.id,
      unitNumber:unit.number,
      unitTitle:unit.title,
      topics:[skill]
    };
    state.activeTraining=t;
    state.exam={current:0,answers:Array(pool.length).fill(null),flagged:Array(pool.length).fill(false),remaining:t.durationSeconds,startedAt:Date.now(),timer:null};
    renderExam();
    state.exam.timer=setInterval(()=>{state.exam.remaining--;updateExamTimer();if(state.exam.remaining<=0){clearInterval(state.exam.timer);submitExam(true)}},1000);
  }

  function studentProgress(ctx){
    const allAttempts=ctx.attempts;
    ctx={...ctx,attempts:ctx.attempts.filter(a=>a.recordKind!=="question")};
    const cards=ctx.openUnits.map(u=>{const done=u.trainings.filter(t=>ctx.attempts.some(a=>a.trainingId===t.id)).length,p=u.trainings.length?Math.round(done/u.trainings.length*100):0;return `<div class="card progress-card"><div class="progress-head"><div><strong>Unit ${u.number}: ${esc(u.title)}</strong><div class="mini-stat">${done}/${u.trainings.length} core practices completed</div></div><strong>${p}%</strong></div><div class="progress-track"><div class="progress-value" style="width:${p}%"></div></div></div>`}).join("");
    const latest=latestPerTraining(ctx.attempts.filter(a=>a.trainingType!=="remedial"));
    const rows=ctx.attempts.slice(0,12).map(a=>{
      const fullReview=a.studyMethod==="u1-full-review" || a.studyMethod==="u2-exam-review";
      const current=fullReview && Number(a.attemptTotal)>0 && Number.isFinite(Number(a.attemptPercentage));
      const pct=current?Number(a.attemptPercentage):a.percentage,l=resultLevel(pct);
      const detail=fullReview?`<small class="muted" style="display:block">${current?`This attempt • cumulative accuracy ${a.percentage}%`:"Cumulative accuracy"}</small>`:"";
      return `<tr><td>${esc(a.trainingTitle)}</td><td>${esc(a.trainingType)}</td><td>${pct}%${detail}</td><td><span class="result-badge ${l.cls}">${l.label}</span></td><td>${new Date(a.submittedAt).toLocaleDateString()}</td></tr>`;
    }).join("");
    const journeyProgress=window.STEPUP_JOURNEY?.progressHTML?window.STEPUP_JOURNEY.progressHTML(allAttempts,ctx.openUnits,state.profile):"";
    return `<div class="student-page-head"><div class="section-kicker">Progress</div><h1>My Progress</h1><p>See what you have mastered and what deserves one quick review.</p></div>${journeyProgress}${formativeReflection(ctx)}
      <details class="card" style="margin-bottom:14px"><summary style="cursor:pointer;font-weight:800">Detailed STEP practice results</summary><div style="margin-top:14px"><div class="grid grid-2">${cards}</div>
      <div class="card"><h2>Current Skill Profile</h2>${renderStudentSkillBars(latest)}</div>
      ${renderErrorReview(ctx.attempts)}
      <div class="card"><h2>Recommended Focus</h2>${renderStudentNeeds(latest)}</div>
      <div class="card"><div class="student-section-head"><div><div class="section-kicker">History</div><h2>Recent Results</h2></div></div><div class="table-wrap"><table><thead><tr><th>Training</th><th>Type</th><th>Score</th><th>Status</th><th>Date</th></tr></thead><tbody>${rows||"<tr><td colspan='5'>No results yet.</td></tr>"}</tbody></table></div></div></div></details>`;
  }

  function studentProfile(){
    return `<div class="student-page-head"><div class="section-kicker">Profile</div><h1>My Profile</h1><p>Keep your name accurate. Class and school information are managed by your teacher.</p></div>
      <div class="student-profile-clean card">
        <div class="student-profile-avatar">${esc((state.profile.displayName||"S").trim().charAt(0).toUpperCase()||"S")}</div>
        <div class="student-profile-main"><strong>${esc(state.profile.displayName||"")}</strong><span>StepUp Student</span><small>يمكن اعتماد الاسم الجديد للدخول مع بقاء رمز PIN نفسه</small></div>
        <button class="btn btn-secondary" onclick="window.STEPUP_NAME_LOGIN?.editName ? window.STEPUP_NAME_LOGIN.editName() : alert('تعذّر تحميل أداة تعديل الاسم. أغلقي التبويب وأعيدي فتح STEP UP.')">Change Login Name</button>
        <div id="stepupRenameStatus" role="status" aria-live="polite" dir="rtl" style="display:none;grid-column:1/-1;min-width:0;width:100%;margin-top:10px;padding:10px 12px;border:1px solid #cad6de;border-radius:10px;background:#f6f9fb;color:#214354;font-size:13px;line-height:1.6"></div>
      </div>
      <div class="card student-profile-details">
        <div><span>Class</span><strong>${esc(state.profile.classCode||"—")}</strong></div>
        <div><span>School</span><strong>${esc(state.profile.school||"—")}</strong></div>
        <div><span>Account</span><strong>Student</strong></div>
      </div>
      <button class="btn btn-outline student-logout-btn" onclick="PROVE.logout()">Log out</button>`;
  }

  async function openStudentTool(kind){
    state.studentTab="assistant";
    if(kind==="assistant" && window.MG1Assistant?.render)return window.MG1Assistant.render();
    if(kind==="writing" && window.MG1Assistant?.openWritingCoach)return window.MG1Assistant.openWritingCoach();
    if(kind==="dictionary" && window.MG1Assistant?.openDictionary)return window.MG1Assistant.openDictionary();
    if(kind==="growth" && window.STEPUP_ADV?.renderStudentGrowth)return window.STEPUP_ADV.renderStudentGrowth();
    alert("This tool is still loading. Please try again in a moment.");
  }

  async function recordJourneyAttempt(payload){
    if(!state.profile?.id)throw new Error("Student profile is not ready.");
    const attempt={
      studentId:state.profile.id,studentName:state.profile.displayName,classId:state.profile.classId,classCode:state.profile.classCode,teacherId:state.profile.teacherId,
      trainingId:payload.trainingId,trainingTitle:payload.trainingTitle,trainingType:payload.trainingType,unitId:payload.unitId,unitNumber:payload.unitNumber,
      score:Number(payload.score||0),total:Number(payload.total||0),percentage:Number(payload.percentage||0),elapsedSeconds:Number(payload.elapsedSeconds||0),
      // Keep actual retry scores separate from cumulative question mastery.
      ...(payload.trainingId==="journey-u2-step" || payload.studyMethod==="u1-full-review" || payload.studyMethod==="u2-exam-review"?{
        attemptScore:Number(payload.attemptScore||0),
        attemptTotal:Number(payload.attemptTotal||0),
        attemptPercentage:Number(payload.attemptPercentage||0)
      }:{}),
      ...(payload.studyMethod==="u2-exam-review"?{
        attemptNumber:Number(payload.attemptNumber||1),
        bestScore:Number(payload.bestScore||0),bestTotal:Number(payload.bestTotal||0),bestPercentage:Number(payload.bestPercentage||0),
        ...(payload.trainingType==="reading"?{
          readingTimeSeconds:Number(payload.readingTimeSeconds||0),readingQualifies:payload.readingQualifies===true,
          bestReadingTimeSeconds:payload.bestReadingTimeSeconds==null?null:Number(payload.bestReadingTimeSeconds)
        }:{})
      }:{}),
      // Preserve full-review diagnostics across devices without changing certificate rules.
      ...(payload.studyMethod==="full-original-bank"||payload.studyMethod==="optional-new-examples"?{
        recordKind:payload.recordKind,reviewRunId:payload.reviewRunId||null,
        attemptScore:Number(payload.attemptScore??payload.score??0),
        attemptTotal:Number(payload.attemptTotal??payload.total??0),
        attemptPercentage:Number(payload.attemptPercentage??payload.percentage??0)
      }:{}),
      autoSubmitted:false,answers:Array.isArray(payload.answers)?payload.answers:[],studyMethod:payload.studyMethod||"journey",submittedAt:nowISO()
    };
    if(!state.fb){attempt.id=uid();local.saveAttempt(attempt);return attempt;}
    try{
      await state.fb.db.collection("attempts").add(attempt);
    }catch(firstError){
      // The teacher may have moved the student to another class since sign-in:
      // reload the profile and try once more with the current class.
      try{
        await loadProfile();
        if(state.profile){attempt.classId=state.profile.classId;attempt.classCode=state.profile.classCode;attempt.teacherId=state.profile.teacherId;}
        await state.fb.db.collection("attempts").add(attempt);
      }catch(secondError){
        console.error("StepUp: result not saved",firstError,secondError);
        queueUnsaved(attempt,secondError);
        throw secondError;
      }
    }
    flushUnsaved();
    return attempt;
  }

  /* Results that could not be saved: shown to the student with a Save again button,
     kept on this device, and re-sent automatically the next time the app opens. */
  const UNSAVED_KEY="stepup_unsaved_results_v2";
  function readUnsaved(){try{const a=JSON.parse(localStorage.getItem(UNSAVED_KEY)||"[]");return Array.isArray(a)?a:[]}catch(_){return []}}
  function writeUnsaved(a){try{localStorage.setItem(UNSAVED_KEY,JSON.stringify(a))}catch(_){}}
  function queueUnsaved(attempt,err){
    const list=readUnsaved().filter(x=>!(x.studentId===attempt.studentId&&x.trainingId===attempt.trainingId&&x.submittedAt===attempt.submittedAt));
    list.push(attempt);writeUnsaved(list);showUnsavedBanner(err);
  }
  function showUnsavedBanner(err){
    const mine=readUnsaved().filter(x=>x.studentId===state.profile?.id);
    let b=document.getElementById("stepupUnsavedBanner");
    if(!mine.length){b?.remove();return;}
    if(!b){b=document.createElement("div");b.id="stepupUnsavedBanner";document.body.appendChild(b);}
    const code=err?.code?` (${esc(String(err.code))})`:"";
    b.innerHTML=`<div><b>⚠ ${mine.length===1?"Your last result was":mine.length+" results were"} not saved.</b><small>Check the internet connection, then tap Save again.${code}</small></div><button type="button" onclick="PROVE.retryUnsaved()">Save again</button>`;
  }
  let flushing=false;
  async function flushUnsaved(manual=false){
    if(!state.fb||flushing||!state.profile?.id||state.profile.role!=="student")return;
    const all=readUnsaved(),mine=all.filter(x=>x.studentId===state.profile.id);
    if(!mine.length){showUnsavedBanner();return;}
    flushing=true;let lastErr=null;const left=all.filter(x=>x.studentId!==state.profile.id);
    for(const a of mine){
      try{a.classId=state.profile.classId;a.classCode=state.profile.classCode;a.teacherId=state.profile.teacherId;await state.fb.db.collection("attempts").add(a);}
      catch(e){lastErr=e;left.push(a);}
    }
    writeUnsaved(left);flushing=false;
    if(lastErr){showUnsavedBanner(lastErr);if(manual)alert("Still not saved. Please check the internet connection and try again.");}
    else{
      document.getElementById("stepupUnsavedBanner")?.remove();
      // Completing an old background save must not replace a live question,
      // skill result, final report or mistake-repair screen with the dashboard.
      const activeReview=document.querySelector('.student-view .journey-question-card,.student-view .journey-feedback,.student-view .journey-result,.student-view .smart-results,.student-view .fix-recovery,.student-view .u5live-shell');
      if((manual||mine.length) && state.studentTab && !activeReview)renderStudent();
    }
  }
  function retryUnsaved(){return flushUnsaved(true);}

  // Profile display names are independent of the legacy name+PIN credentials.
  // Never change the Firebase Auth email/password here: doing so can block
  // sign-in on projects with email enumeration protection.
  // One canonical implementation. Never fall back to the obsolete Auth
  // email/password rename flow, which falsely reported correct PINs as wrong.
  async function editStudentName(){
    const handler=window.STEPUP_NAME_LOGIN?.editName;
    if(typeof handler==="function")return handler();
    return alert("الصفحة تعمل بنسخة قديمة من تعديل الاسم. أغلقي تبويب STEP UP وافتحي الرابط مجددًا.");
  }


  // Projector-only reading activity. Uses the current Unit 4 question bank;
  // does not create student attempts or alter certificate/mastery data.
  function buildUnit4ReadingClassTraining(){
    if(window.STEPUP_U4_READY!==true)return null;
    const data=window.STEPUP_JOURNEY?.data;
    const unit=data?.units?.find(u=>u.id==="u4");
    const mission=unit?.missions?.find(m=>m.type==="reading");
    if(!unit||!mission)return null;
    const bank=(data.questions||[]).filter(q=>q.unit_id==="MG1_U4"&&q.mission===mission.source&&q.stage==="Mastery");
    if(bank.length!==3)return null;
    const questions=bank.map(q=>{
      const choiceIds=[q.option_a_id,q.option_b_id,q.option_c_id,q.option_d_id];
      const answer=choiceIds.indexOf(q.correct_option_id);
      if(answer<0)return null;
      return {stem:q.prompt,choices:[q.option_a_text,q.option_b_text,q.option_c_text,q.option_d_text],
        answer,explanation:q.explanation||"",questionId:q.question_id};
    }).filter(Boolean);
    if(questions.length!==3)return null;
    const paragraphs=String(unit.reading||"").split(/\n\s*\n/).filter(Boolean);
    if(paragraphs.length<5)return null;
    const safeText=paragraphs.slice(1).map(x=>"<p style=\"margin:0 0 16px\">"+esc(x)+"</p>").join("");
    return {id:"u4-reading-classmode",title:"The World of Plastic",
      subtitle:"Unit 4 • Reading • 3 questions",type:"reading",durationSeconds:40,
      passage:"<div style=\"max-height:67vh;overflow-y:auto;font-size:20px;line-height:1.75;text-align:left\">"+safeText+"</div>",
      rawPassage:paragraphs.slice(1).join("\n\n"),questions};
  }

  function findTraining(id){
    if(id==="u5-step-class-grammar"||id==="u5-step-class-fmf")return unit5StepClassTrainings().find(t=>t.id===id)||null;
    if(id==="u6-step-class-grammar")return unit6StepGrammarClassTraining();
    if(id==="u4-reading-classmode")return buildUnit4ReadingClassTraining();
    for(const u of DATA.units){const t=u.trainings.find(x=>x.id===id);if(t)return {...t,unitId:u.id,unitNumber:u.number,unitTitle:u.title}}
    return null;
  }
  function startTraining(id){
    const t=findTraining(id);if(!t)return;
    state.activeTraining=t;
    state.exam={current:0,answers:Array(t.questions.length).fill(null),flagged:Array(t.questions.length).fill(false),remaining:t.durationSeconds,startedAt:Date.now(),timer:null};
    renderExam();state.exam.timer=setInterval(()=>{state.exam.remaining--;updateExamTimer();if(state.exam.remaining<=0){clearInterval(state.exam.timer);submitExam(true)}},1000);
  }
  async function startRemedial(unitId,requestedDomain="",encodedSkill=""){
    const ctx=await buildStudentContext(),unit=unitById(unitId);if(!unit)return;
    const requestedSkill=decodeURIComponent(encodedSkill||"").trim();
    const weak=weakSkillsByDomain(ctx.attempts,unit).sort((a,b)=>a.pct-b.pct);
    let chosen=null;
    if(requestedSkill){
      chosen=weak.find(x=>x.skill.toLowerCase()===requestedSkill.toLowerCase())||{
        skill:requestedSkill,
        domain:["reading","grammar"].includes(requestedDomain)?requestedDomain:(trainingDomainForSkill(unit,requestedSkill)||"grammar")
      };
    }else if(["reading","grammar"].includes(requestedDomain)){
      chosen=weak.find(x=>x.domain===requestedDomain)||null;
    }else{
      chosen=weak[0]||null;
    }
    if(!chosen){state.studentTab="progress";return renderStudent();}
    return reviewError(unitId,encodeURIComponent(chosen.skill),chosen.domain);
  }

  function practiceStrategy(t){
    const text=`${t?.title||""} ${(t?.topics||[]).join(" ")} ${t?.subtitle||""}`.toLowerCase();
    const effectiveType=t?.reviewDomain||t?.type;
    if(t?.type==="challenge"){
      return {
        title:"STEP Strategy",
        tip:"Use the Three-Pass Method: answer easy questions first, return for one careful check, then use elimination on the hardest questions.",
        steps:["Easy first","Review later","Check clue","Eliminate"]
      };
    }
    if(effectiveType==="reading"){
      return {
        title:"Reading Strategy",
        tip:"Read the question first, mark 1–2 keywords, scan for the same idea or a synonym, then eliminate unsupported, too broad, or contradictory options.",
        steps:["Question","Keywords","Match evidence","Eliminate"]
      };
    }
    const rules=[
      [/subject|agreement/,"Find the true subject first. Words between the subject and verb do not change the real subject."],
      [/countable|uncountable|quantity/,"Look at the noun before choosing the quantity word. Do not use a or an with an uncountable noun."],
      [/article/,"Listen to the sound, not only the first letter: an hour, a university."],
      [/present simple/,"A frequency word can be a strong clue, but still check the subject."],
      [/present continuous|progressive/,"If the action is happening now or is temporary, test the be + verb-ing pattern."],
      [/past simple/,"A finished time such as yesterday, last, or ago usually closes the action."],
      [/past continuous/,"When often introduces the shorter action; while often introduces the longer action."],
      [/present perfect/,"Since starts a point in time; for gives a period of time. Check the connection to now."],
      [/past perfect/,"Put had + past participle on the action that happened first."],
      [/future/,"Ask: prediction, plan, or arranged appointment?"],
      [/modal/,"After a modal, use the base verb."],
      [/gerund|infinitive/,"Check the word immediately before the blank. It often controls the next form."],
      [/passive/,"Keep the tense inside be + past participle."],
      [/conditional/,"Match both halves. One verb often reveals the conditional type."],
      [/compar/,"Than signals a comparison. The + a group often signals a superlative."],
      [/pronoun|relative/,"For reference, look backward for the nearest noun that matches meaning and number."],
      [/preposition/,"Learn prepositions in phrases, not as isolated words."],
      [/conjunction|connector/,"Read both sides and name the relationship before looking at the options."],
      [/writing|accuracy|capital|punctuation/,"Test one feature at a time: agreement, tense, form, article, preposition, word order, capitalization, then punctuation."]
    ];
    const hit=rules.find(([re])=>re.test(text));
    return {
      title:"Smart Move",
      tip:hit?.[1]||"Before you choose, identify what the blank needs: a noun, verb, adjective, adverb, connector, or preposition.",
      steps:[]
    };
  }

  function strategyCardHTML(t){
    const st=practiceStrategy(t);
    return `<details class="step-strategy-card">
      <summary><span class="step-strategy-icon">✦</span><span>${esc(st.title)}</span><small>Tap for a quick clue</small></summary>
      <div class="step-strategy-body">
        <p>${esc(st.tip)}</p>
        ${st.steps?.length?`<div class="step-strategy-steps">${st.steps.map((x,i)=>`<span><b>${i+1}</b>${esc(x)}</span>`).join("")}</div>`:""}
      </div>
    </details>`;
  }

  function cloneChallengeQuestion(q,t,u){
    return {
      ...q,
      _sourceType:t.type,
      _sourceTitle:t.title,
      _passage:t.type==="reading"?t.passage:"",
      _sourceUnitId:u.id,
      _sourceUnitNumber:u.number,
      _sourceUnitTitle:u.title
    };
  }

  async function startMiniChallenge(){
    const ctx=await buildStudentContext();
    let grammar=[],reading=[];
    ctx.openUnits.forEach(u=>(u.trainings||[]).forEach(t=>{
      (t.questions||[]).forEach(q=>{
        const item=cloneChallengeQuestion(q,t,u);
        if(t.type==="reading")reading.push(item); else if(t.type==="grammar")grammar.push(item);
      });
    }));
    const shuffle=a=>[...a].sort(()=>Math.random()-.5);
    grammar=shuffle(grammar); reading=shuffle(reading);
    const targetCount=Math.min(10,grammar.length+reading.length);
    if(targetCount<3)return alert("Complete/open more practice content before starting the Mini STEP Challenge.");
    const readingCount=Math.min(reading.length,Math.max(0,Math.min(4,Math.floor(targetCount*.4))));
    const grammarCount=Math.min(grammar.length,targetCount-readingCount);
    let pool=[...grammar.slice(0,grammarCount),...reading.slice(0,readingCount)];
    if(pool.length<targetCount){
      const used=new Set(pool.map(x=>`${x._sourceTitle}|${x.stem}`));
      const extra=shuffle([...grammar,...reading]).filter(x=>!used.has(`${x._sourceTitle}|${x.stem}`)).slice(0,targetCount-pool.length);
      pool.push(...extra);
    }
    pool=shuffle(pool).slice(0,targetCount);
    const t={
      id:`mini-step-${Date.now()}`,
      type:"challenge",
      title:"Mini STEP Challenge",
      subtitle:`${pool.length} questions • 15 minutes • Three-Pass Method`,
      durationSeconds:900,
      questions:pool,
      unitId:"mixed",
      unitNumber:null,
      unitTitle:"Mixed STEP Practice",
      topics:[...new Set(pool.map(q=>q.skill).filter(Boolean))].slice(0,6)
    };
    state.activeTraining=t;
    state.exam={current:0,answers:Array(pool.length).fill(null),flagged:Array(pool.length).fill(false),remaining:t.durationSeconds,startedAt:Date.now(),timer:null,pass:1};
    renderExam();
    state.exam.timer=setInterval(()=>{state.exam.remaining--;updateExamTimer();if(state.exam.remaining<=0){clearInterval(state.exam.timer);submitExam(true)}},1000);
  }

  function challengePassCopy(pass){
    if(pass===1)return {title:"Pass 1 • Answer the easy ones",text:"Answer what you know quickly. Mark anything that needs another look."};
    if(pass===2)return {title:"Pass 2 • Careful check",text:"Return to marked or unanswered questions. Unflag a question when you are confident; keep it flagged for Pass 3."};
    return {title:"Pass 3 • Eliminate & confirm",text:"Use elimination on the hardest questions, then confirm your final answers."};
  }

  function challengeTargets(pass=state.exam?.pass||1){
    const e=state.exam||{};
    if(pass===1)return (state.activeTraining?.questions||[]).map((_,i)=>i);
    if(pass===2)return (state.activeTraining?.questions||[]).map((_,i)=>i).filter(i=>e.flagged?.[i]||e.answers?.[i]===null);
    return (state.activeTraining?.questions||[]).map((_,i)=>i).filter(i=>e.flagged?.[i]);
  }

  function advanceChallengePass(){
    const e=state.exam;
    if(!e)return;
    if(e.pass===1){
      const targets=challengeTargets(2);
      if(!targets.length)return submitExam(false);
      e.pass=2;e.current=targets[0];return renderExam();
    }
    if(e.pass===2){
      const targets=challengeTargets(3);
      if(!targets.length)return submitExam(false);
      e.pass=3;e.current=targets[0];return renderExam();
    }
    submitExam(false);
  }

  function renderExam(){
    const t=state.activeTraining,e=state.exam,q=t.questions[e.current];
    const isChallenge=t.type==="challenge";
    const unitLine=isChallenge?"Mixed STEP Practice":`Unit ${t.unitNumber}: ${esc(t.unitTitle)}`;
    const challengePass=isChallenge?challengePassCopy(e.pass||1):null;
    const passBanner=isChallenge?`<div class="three-pass-banner"><div><strong>${esc(challengePass.title)}</strong><span>${esc(challengePass.text)}</span></div><span class="three-pass-pill">${e.pass||1}/3</span></div>`:"";
    const readingContext=isChallenge&&q._sourceType==="reading"&&q._passage
      ?`<div class="challenge-reading-context"><div class="eyebrow">Reading context • Unit ${esc(q._sourceUnitNumber||"")}</div><div class="passage-text">${q._passage}</div></div>`:"";
    const remedialReading=t.type==="remedial"&&t.reviewDomain==="reading";
    const reviewPassage=remedialReading?(q._passage||t.passage||""):"";
    const left=(t.type==="reading"||remedialReading)
      ?`<section class="passage"><div class="eyebrow">${remedialReading?"Reading Quick Review":"Reading Passage"}</div><h2>${esc(t.title)}</h2><div class="muted" style="font-size:12px;margin-bottom:12px">${esc(q._sourceTitle||t.source||"")}</div>${strategyCardHTML(t)}<div class="passage-text">${reviewPassage||t.passage||""}</div></section>`
      :`<section class="passage"><div class="eyebrow">${isChallenge?"Mini STEP Challenge":t.type==="remedial"?"Grammar Quick Review":"Grammar Focus"}</div><h2>${esc(t.title)}</h2>${t.source?`<p class="muted">${esc(t.source)}</p>`:""}${isChallenge?"":strategyCardHTML(t)}${isChallenge?`<div class="three-pass-method"><strong>Three-Pass Method</strong><ol><li>Answer easy questions immediately.</li><li>Return to questions that need a careful check.</li><li>Use elimination for the hardest questions and confirm.</li></ol></div>`:`<h3>Skills in this practice</h3><ul>${(t.topics||[]).map(x=>`<li>${esc(x)}</li>`).join("")}</ul><div class="notice">Choose the best answer. No explanations are shown until you submit.</div>`}</section>`;
    const flagText=isChallenge?(e.pass===1?"⚑ Review later":e.pass===2?"⚑ Keep for Pass 3":"⚑ Hard question"):"⚑ Flag for Review";
    const targets=isChallenge&&e.pass>1?challengeTargets(e.pass):null;
    const targetSet=new Set(targets||[]);
    const targetPos=targets?targets.indexOf(e.current):-1;
    const prevDisabled=isChallenge&&e.pass>1?targetPos<=0:e.current===0;
    let nextLabel;
    if(isChallenge){
      if(e.pass===1)nextLabel=e.current===t.questions.length-1?"Go to Pass 2":"Save & Next";
      else if(e.pass===2)nextLabel=targetPos===targets.length-1?"Go to Pass 3":"Save & Next";
      else nextLabel=targetPos===targets.length-1?"Submit Challenge":"Save & Next";
    }else nextLabel=e.current===t.questions.length-1?"Submit Test":"Save & Next";

    app.innerHTML=`
      <header class="exam-top"><div><strong>${esc(t.subtitle)}</strong><div style="font-size:12px;opacity:.8">${unitLine}</div></div><div class="exam-metrics"><div class="metric">Answered <strong id="ansCount"></strong></div><div class="metric">Time <strong id="examTimer"></strong></div></div></header>
      <main class="exam-shell">${left}<section class="question-side">${passBanner}<div class="qnav">${t.questions.map((_,i)=>{const blocked=isChallenge&&e.pass>1&&!targetSet.has(i);return `<button class="qdot ${e.answers[i]!==null?"answered":""} ${i===e.current?"current":""} ${e.flagged[i]?"flagged":""} ${blocked?"pass-muted":""}" ${blocked?"disabled":""} onclick="PROVE.goQ(${i})">${i+1}</button>`}).join("")}</div>
      <div class="qbox"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><span class="muted">Question ${e.current+1} of ${t.questions.length}</span><button class="flag ${e.flagged[e.current]?"active":""}" onclick="PROVE.toggleFlag()">${flagText}</button></div>${readingContext}<div class="stem">${esc(q.stem)}</div>
      ${q.choices.map((c,i)=>`<button type="button" class="choice ${e.answers[e.current]===i?"selected":""}" aria-pressed="${e.answers[e.current]===i}" onclick="PROVE.choose(${i})"><strong>${String.fromCharCode(65+i)}.</strong><span>${esc(c)}</span></button>`).join("")}
      <div class="exam-actions"><button class="btn btn-secondary" ${prevDisabled?"disabled":""} onclick="PROVE.prevQ()">Previous</button><button class="btn btn-primary" onclick="PROVE.nextQ()">${nextLabel}</button></div></div></section></main>`;
    updateExamTimer();
  }
  function updateExamTimer(){
    const el=document.getElementById("examTimer"), ac=document.getElementById("ansCount");if(!el)return;
    el.textContent=fmtTime(Math.max(0,state.exam.remaining));ac.textContent=`${state.exam.answers.filter(x=>x!==null).length}/${state.activeTraining.questions.length}`;
  }
  function choose(i){state.exam.answers[state.exam.current]=i;renderExam()}
  function goQ(i){state.exam.current=i;renderExam()}
  function toggleFlag(){state.exam.flagged[state.exam.current]=!state.exam.flagged[state.exam.current];renderExam()}
  function prevQ(){
    if(state.activeTraining?.type==="challenge" && (state.exam?.pass||1)>1){
      const targets=challengeTargets(state.exam.pass),pos=targets.indexOf(state.exam.current);
      if(pos>0){state.exam.current=targets[pos-1];renderExam()}
      return;
    }
    if(state.exam.current>0){state.exam.current--;renderExam()}
  }
  function nextQ(){
    if(state.activeTraining?.type==="challenge"){
      const pass=state.exam?.pass||1;
      if(pass===1){
        if(state.exam.current<state.activeTraining.questions.length-1){state.exam.current++;renderExam()}
        else advanceChallengePass();
        return;
      }
      const targets=challengeTargets(pass),pos=targets.indexOf(state.exam.current);
      if(pos>=0&&pos<targets.length-1){state.exam.current=targets[pos+1];renderExam()}
      else advanceChallengePass();
      return;
    }
    if(state.exam.current<state.activeTraining.questions.length-1){state.exam.current++;renderExam()}else submitExam(false)
  }

  function clueForQuestion(q,t){
    const sourceType=q?._sourceType||t?.type;
    const context={...t,type:sourceType,title:q?._sourceTitle||t?.title,topics:[q?.skill,...(t?.topics||[])].filter(Boolean)};
    return q?.need||practiceStrategy(context).tip;
  }

  async function submitExam(auto){
    if(!auto){
      const un=state.exam.answers.filter(x=>x===null).length, fl=state.exam.flagged.filter(Boolean).length;
      if(!confirm(`Unanswered: ${un}\nFlagged: ${fl}\nSubmit now?`))return;
    }
    clearInterval(state.exam.timer);
    const t=state.activeTraining;let score=0;
    const answers=t.questions.map((q,i)=>{
      const selected=state.exam.answers[i],correct=selected===q.answer;if(correct)score++;
      return {
        question:i+1,skill:q.skill,selected,correctAnswer:q.answer,correct,need:q.need||"",
        stem:q.stem||"",
        selectedText:selected===null||selected===undefined?"":String(q.choices?.[selected]||""),
        correctText:String(q.choices?.[q.answer]||""),
        clue:clueForQuestion(q,t),
        explanation:q.explanation||"",
        sourceType:q._sourceType||t.type,
        sourceTitle:q._sourceTitle||t.title,
        sourceUnitId:q._sourceUnitId||t.unitId||"",
        sourceUnitNumber:q._sourceUnitNumber||t.unitNumber||null
      };
    });
    const attempt={
      studentId:state.profile.id,studentName:state.profile.displayName,classId:state.profile.classId,classCode:state.profile.classCode,
      teacherId:state.profile.teacherId,trainingId:t.id,trainingTitle:t.title,trainingType:t.type,unitId:t.unitId,unitNumber:t.unitNumber,
      score,total:t.questions.length,percentage:Math.round(score/t.questions.length*100),elapsedSeconds:Math.min(t.durationSeconds,Math.round((Date.now()-state.exam.startedAt)/1000)),
      autoSubmitted:auto,answers,studyMethod:t.type==="challenge"?"three-pass":"standard",submittedAt:nowISO()
    };
    if(state.fb) await state.fb.db.collection("attempts").add(attempt); else{attempt.id=uid();local.saveAttempt(attempt)}
    showAttemptReport(attempt,t);
  }

  function showAttemptReport(a,t){
    const weak=a.answers.filter(x=>!x.correct);
    const by={};a.answers.forEach(x=>{by[x.skill]??={ok:0,total:0,need:x.need};by[x.skill].total++;if(x.correct)by[x.skill].ok++;});
    const skills=Object.entries(by).map(([k,v])=>{const p=Math.round(v.ok/v.total*100);return `<div class="skill-row"><div>${esc(k)}</div><div class="bar"><div class="fill" style="width:${p}%"></div></div><div>${p}%</div></div>`}).join("");
    const uniqueWeak=[...new Map(weak.map(x=>[`${x.sourceUnitId||t.unitId}|${x.sourceType||t.type}|${x.skill}`,x])).values()];
    const needs=uniqueWeak.length?`<div class="error-review-list">${uniqueWeak.map(x=>{
      const unitId=x.sourceUnitId||t.unitId||"";
      const unit=unitById(unitId);
      const domain=["reading","grammar"].includes(x.sourceType)?x.sourceType:(trainingDomainForSkill(unit,x.skill)||"grammar");
      const safeSkill=encodeURIComponent(x.skill||"Other").replace(/'/g,"%27");
      return `<div class="error-review-row"><div class="error-review-main"><div class="error-review-skill">${esc(x.skill)}</div><div class="error-review-clue"><span>Focus</span>${esc(x.need||"Review this skill and try a short focused practice.")}</div><small>${domain==="reading"?"Reading":"Grammar"} • 3 questions • this skill only</small></div><button class="btn btn-secondary no-print" onclick="PROVE.reviewError('${esc(unitId)}','${safeSkill}','${domain}')">Review this skill</button></div>`;
    }).join("")}</div>`:"<div class='notice success'>Excellent — no weak skill was detected in this attempt.</div>";
    const review=t.questions.map((q,i)=>{const ans=a.answers[i],sel=ans.selected;return `<div class="student-review-item"><strong>Q${i+1}. ${esc(q.stem)}</strong><p class="${ans.correct?"status ok":"status bad"}">${ans.correct?"Correct":"Needs review"}</p><p>Your answer: ${sel===null?"No answer":esc(q.choices[sel])}</p>${ans.correct?"":`<p>Correct answer: <strong>${esc(q.choices[q.answer])}</strong></p><div class="clue-missed"><span>Clue to notice</span><strong>${esc(ans.clue||clueForQuestion(q,t))}</strong></div>`}<p class="muted">${esc(q.explanation)}</p>${ans.correct?"":`<button class="btn btn-secondary explain-mistake-btn no-print" onclick="PROVE.explainMyMistake(${i})"><span class="explain-mistake-spark">✦</span> Explain my mistake</button>`}</div>`}).join("");
    const reportMeta=t.type==="challenge"?"Mixed STEP Challenge":`Unit ${t.unitNumber} • ${esc(t.type)}`;
    app.innerHTML=shell(`<main class="container student-app-shell">${studentTabs()}<section class="student-view"><div class="report-head"><div><div class="eyebrow">My STEP Report</div><h1>${esc(t.title)}</h1><p class="muted">${reportMeta}</p></div><div class="no-print"><button class="btn btn-secondary" onclick="PROVE.setStudentTab('home')">Back to My Dashboard</button></div></div>
      <div class="card"><div class="score">${a.score}/${a.total} <span style="font-size:22px">(${a.percentage}%)</span></div><p>Time used: ${fmtTime(a.elapsedSeconds)}</p></div>
      <div class="grid grid-2"><div class="card"><h2>Skill Breakdown</h2>${skills}</div><div class="card"><h2>What I Need</h2>${needs}</div></div>
      <div class="card"><h2>Review</h2>${review}</div></section></main>`,"Student Report");
  }

  async function explainMyMistake(questionIndex){
    const t=state.activeTraining;
    const q=t?.questions?.[questionIndex];
    const selected=state.exam?.answers?.[questionIndex];
    if(!t || !q || !window.MG1Assistant?.render){
      alert("Assistant is still loading. Please try again in a moment.");
      return;
    }

    const cleanContextText=(value,max)=>String(value??"").replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim().slice(0,max);
    const selectedText=selected===null || selected===undefined
      ? "No answer"
      : `${String.fromCharCode(65+selected)}) ${cleanContextText(q.choices?.[selected],70)}`;
    const correctText=`${String.fromCharCode(65+q.answer)}) ${cleanContextText(q.choices?.[q.answer],70)}`;
    const sourcePassage=q._passage||(t.type==="reading"?t.passage:"");
    const rawPassage=sourcePassage ? cleanContextText(sourcePassage,160) : "";
    const passageContext=rawPassage ? `\nPassage context: ${rawPassage}` : "";
    const unitContext=q._sourceUnitNumber?`Unit ${q._sourceUnitNumber}: ${cleanContextText(q._sourceUnitTitle||"",40)}`:(t.unitNumber?`Unit ${t.unitNumber}: ${cleanContextText(t.unitTitle,40)}`:"Mixed STEP Challenge");
    const prompt=`Explain my mistake from StepUp Practice.
${unitContext}
Skill: ${cleanContextText(q.skill||t.type,40)}
Question: ${cleanContextText(q.stem,160)}
My answer: ${selectedText}
Correct answer: ${correctText}${passageContext}
Explain only this mistake in a friendly, concise way:
1) The clue I missed.
2) Why my choice does not fit.
3) Why the correct answer fits.
4) One short strategy I can use next time.
Do not start a new lesson unless I ask.`;

    state.studentTab="tools";
    await renderStudent();
    window.MG1Assistant.render();

    // Use the assistant exactly as configured; only prefill the current Practice context.
    let tries=0;
    const sendWhenReady=()=>{
      const input=document.getElementById("mg1Input");
      const send=document.getElementById("mg1Send");
      if(input && send){
        input.value=prompt;
        input.focus();
        send.click();
        return;
      }
      if(++tries<12)setTimeout(sendWhenReady,50);
      else alert("Assistant is still loading. Please try again.");
    };
    setTimeout(sendWhenReady,0);
  }

  function stopClassModeTimer(){if(state.classMode?.timer){clearInterval(state.classMode.timer);state.classMode.timer=null}}
  function startClassMode(trainingId){if(trainingId==="u4-reading-classmode"&&window.STEPUP_U4_CLASSMODE_READING?.open){window.STEPUP_U4_CLASSMODE_READING.open();return;}const t=findTraining(trainingId);if(!t)return;stopClassModeTimer();state.classMode={training:t,index:0,revealed:false,paused:t.id==="u4-reading-classmode",remaining:t.durationSeconds,timer:null};runClassModeTimer();renderClassModeScreen()}
  function runClassModeTimer(){stopClassModeTimer();if(!state.classMode||state.classMode.paused)return;state.classMode.timer=setInterval(()=>{if(!state.classMode||state.classMode.paused)return;state.classMode.remaining=Math.max(0,state.classMode.remaining-1);const el=document.getElementById("cmTimer");if(el)el.textContent=fmtTime(state.classMode.remaining);if(state.classMode.remaining<=0)stopClassModeTimer()},1000)}

  let unit4ClassAudio=null;
  async function readUnit4ClassPassage(){
    const t=state.classMode?.training;
    if(t?.id!=="u4-reading-classmode")return;
    try{
      const url=await window.STEPUP_FLIPPED_U4?.loadOriginalAudio?.();
      if(!url)throw new Error("Original audiobook URL is not available");
      if(state.classMode?.training?.id!=="u4-reading-classmode")return;
      if(!unit4ClassAudio)unit4ClassAudio=new Audio(url);
      else if(unit4ClassAudio.src!==url)unit4ClassAudio.src=url;
      await unit4ClassAudio.play();
    }catch(error){
      console.warn("Unit 4 textbook reading audio",error);
      alert("The original reading recording could not load. Check your internet connection and try again.");
    }
  }
  function stopUnit4ClassPassage(){
    if(unit4ClassAudio)unit4ClassAudio.pause();
  }
  function resetUnit4QuestionTimer(){
    if(state.classMode?.training?.id!=="u4-reading-classmode"&&!state.classMode?.training?.perQuestionTimer)return;
    state.classMode.remaining=state.classMode.training.durationSeconds;
    state.classMode.paused=false;
    if(state.classMode.training.id==="u4-reading-classmode")stopUnit4ClassPassage();
    runClassModeTimer();
  }

  function classQuestionHtml(q,cm){return `<div class="eyebrow">Question ${cm.index+1}</div><div class="classmode-stem">${esc(q.stem)}</div>${q.choices.map((c,i)=>`<div class="classmode-choice ${cm.revealed&&i===q.answer?"correct":""}"><strong>${String.fromCharCode(65+i)}.</strong> ${esc(c)}</div>`).join("")}${cm.revealed?`<div class="classmode-explain"><strong>Answer: ${String.fromCharCode(65+q.answer)}</strong><br>${esc(q.explanation||"")}${q.source?`<small style="display:block;margin-top:12px;font-size:14px">${esc(q.source)}${q.sourceUrl?` · <a href="${esc(q.sourceUrl)}" target="_blank" rel="noopener noreferrer">Source</a>`:""}</small>`:""}</div>`:""}<div class="exam-actions"><button class="btn btn-secondary" ${cm.index===0?"disabled":""} onclick="PROVE.classPrev()">Previous</button><div><button class="btn btn-secondary" onclick="PROVE.revealClassAnswer()">Reveal Answer</button> <button class="btn btn-primary" onclick="PROVE.classNext()">${cm.index===cm.training.questions.length-1?"Finish":"Next Question"}</button></div></div>`}
  function renderClassModeScreen(){const cm=state.classMode,t=cm.training,q=t.questions[cm.index];app.innerHTML=`<div class="classmode-shell"><div class="classmode-toolbar"><div><strong>Class Mode • ${esc(t.title)}</strong><div style="font-size:12px;opacity:.8">Question ${cm.index+1} of ${t.questions.length}</div></div><div style="display:flex;gap:8px;align-items:center"><strong id="cmTimer">${fmtTime(cm.remaining)}</strong><button class="btn btn-outline" onclick="PROVE.toggleClassPause()">${cm.paused?"Resume":"Pause & Discuss"}</button><button class="btn btn-outline" onclick="PROVE.exitClassMode()">Exit</button></div></div><div class="classmode-content">${t.type==="reading"?`<div class="grid grid-2"><div class="classmode-card"><h2>Reading Passage</h2>${t.id==="u4-reading-classmode"?`<p style="font-size:14px">Read together, then select Resume to start the first 40-second question.</p><div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap"><button class="btn btn-secondary" onclick="PROVE.readUnit4ClassPassage()">▶ Read Aloud</button><button class="btn btn-outline" onclick="PROVE.stopUnit4ClassPassage()">Stop Audio</button></div>`:""}<div class="passage-text">${t.passage}</div></div><div class="classmode-card">${classQuestionHtml(q,cm)}</div></div>`:`<div class="classmode-card">${classQuestionHtml(q,cm)}</div>`}</div></div>`}
  function toggleClassPause(){if(!state.classMode)return;state.classMode.paused=!state.classMode.paused;if(state.classMode.paused)stopClassModeTimer();else runClassModeTimer();renderClassModeScreen()}
  function revealClassAnswer(){if(state.classMode){state.classMode.revealed=true;if(state.classMode.training.id==="u4-reading-classmode"||state.classMode.training.perQuestionTimer){state.classMode.paused=true;stopClassModeTimer();}renderClassModeScreen()}}
  function classPrev(){if(state.classMode&&state.classMode.index>0){state.classMode.index--;state.classMode.revealed=false;resetUnit4QuestionTimer();renderClassModeScreen()}}
  function classNext(){if(!state.classMode)return;if(state.classMode.index<state.classMode.training.questions.length-1){state.classMode.index++;state.classMode.revealed=false;resetUnit4QuestionTimer();renderClassModeScreen()}else exitClassMode()}
  function exitClassMode(){stopClassModeTimer();if(state.classMode?.training?.id==="u4-reading-classmode")stopUnit4ClassPassage();state.classMode=null;state.teacherTab="classmode";renderTeacher()}


  async function savePdfPages(pageHtmls, filename, orientation="portrait"){
    await loadLibs(["jspdf","html2canvas"]);
    if(!window.html2canvas || !window.jspdf){
      alert("PDF libraries did not load. Please refresh the page and try again.");
      return;
    }
    const {jsPDF}=window.jspdf;
    const doc=new jsPDF({orientation,unit:"mm",format:"a4"});
    const pageW=doc.internal.pageSize.getWidth();
    const pageH=doc.internal.pageSize.getHeight();
    const margin=8;
    const maxW=pageW-(margin*2);
    const maxH=pageH-(margin*2);

    for(let i=0;i<pageHtmls.length;i++){
      const host=document.createElement("div");
      host.setAttribute("dir","ltr");
      host.style.cssText=`
        position:fixed;left:-12000px;top:0;
        width:${orientation==="landscape"?"1120px":"780px"};
        background:#ffffff;color:#1d2a35;padding:28px;
        font-family:Arial,Tahoma,"Segoe UI",sans-serif;
        box-sizing:border-box;z-index:-9999;
      `;
      host.innerHTML=pageHtmls[i];
      document.body.appendChild(host);

      if(document.fonts && document.fonts.ready){
        try{await document.fonts.ready}catch(e){}
      }

      const canvas=await html2canvas(host,{
        scale:2,
        backgroundColor:"#ffffff",
        useCORS:true,
        logging:false,
        windowWidth:host.scrollWidth,
        windowHeight:host.scrollHeight
      });
      document.body.removeChild(host);

      if(i>0)doc.addPage();
      const ratio=Math.min(maxW/canvas.width,maxH/canvas.height);
      const imgW=canvas.width*ratio;
      const imgH=canvas.height*ratio;
      const x=(pageW-imgW)/2;
      const y=margin;
      doc.addImage(canvas.toDataURL("image/jpeg",0.94),"JPEG",x,y,imgW,imgH);
    }
    doc.save(filename);
  }

  function pdfReportStyles(){
    return `
      <style>
        *{box-sizing:border-box}
        body{margin:0}
        .report{font-family:Arial,Tahoma,"Segoe UI",sans-serif;color:#1d2a35}
        h1{font-size:24px;margin:0 0 8px;color:#17324d}
        h2{font-size:18px;margin:18px 0 9px;color:#17324d}
        .meta{font-size:13px;line-height:1.7;margin-bottom:14px}
        .metaLine{display:flex;align-items:baseline;gap:5px;flex-wrap:wrap;margin:2px 0}
        .biLabel{display:inline-flex;align-items:baseline;gap:4px;white-space:nowrap;font-weight:700}
        .ar{direction:rtl;unicode-bidi:isolate;font-family:Tahoma,Arial,"Segoe UI",sans-serif}
        .valueAuto{direction:auto;unicode-bidi:isolate}
        .biHead{display:inline-flex;align-items:baseline;gap:6px}
        .thBi{display:flex;align-items:center;gap:4px;white-space:nowrap}
        .kpis{display:flex;gap:10px;flex-wrap:wrap;margin:12px 0 16px}
        .kpiBox{border:1px solid #d8e0e6;border-radius:8px;padding:10px 12px;min-width:120px}
        .kpiBox strong{display:block;font-size:20px;color:#17324d}
        table{width:100%;border-collapse:collapse;font-size:12px}
        th{background:#2b6088;color:#fff;padding:8px;text-align:left}
        td{padding:8px;border-bottom:1px solid #e7edf1;vertical-align:top}
        tr:nth-child(even) td{background:#f7f9fa}
        [dir="auto"]{unicode-bidi:plaintext}
        .nameCell{font-weight:700;font-size:13px}
        .small{font-size:11px;color:#6b7984}
        .skillRow{display:grid;grid-template-columns:220px 1fr 55px;gap:8px;align-items:center;margin:8px 0}
        .bar{height:8px;background:#e7edf1;border-radius:99px;overflow:hidden}
        .fill{height:100%;background:#2f7784}
        .footer{margin-top:14px;font-size:10px;color:#84919a;text-align:right}
      </style>
    `;
  }

  async function downloadStudentPDF(studentId){
    const s=await getUserById(studentId); if(!s)return alert("Student not found.");
    const attempts=(await getAttempts({studentId})).sort((a,b)=>b.submittedAt.localeCompare(a.submittedAt));
    const avg=attempts.length?Math.round(attempts.reduce((n,a)=>n+a.percentage,0)/attempts.length):0;

    const map={};
    attempts.forEach(a=>(a.answers||[]).forEach(x=>{
      map[x.skill]??={ok:0,total:0};
      map[x.skill].total++;
      if(x.correct)map[x.skill].ok++;
    }));
    const skillRows=Object.entries(map).map(([k,v])=>({
      skill:k,pct:Math.round(v.ok/v.total*100)
    }));

    const chunks=[];
    for(let i=0;i<attempts.length;i+=16)chunks.push(attempts.slice(i,i+16));
    if(!chunks.length)chunks.push([]);

    const pages=chunks.map((chunk,idx)=>`
      ${pdfReportStyles()}
      <div class="report">
        <h1>StepUp | Student Progress Report</h1>
        <div class="meta">
          <div class="metaLine"><span class="biLabel"><span>Student</span><span>/</span><span class="ar">الطالبة</span><span>:</span></span><span class="valueAuto">${esc(s.displayName)}</span></div>
          <div class="metaLine"><span class="biLabel"><span>Class</span><span>/</span><span class="ar">الفصل</span><span>:</span></span><span class="valueAuto">${esc(s.classCode||"")}</span></div>
          <div class="metaLine"><span class="biLabel"><span>Overall average</span><span>/</span><span class="ar">المتوسط</span><span>:</span></span><span>${avg}%</span></div>
        </div>
        ${idx===0?`<div class="kpis">
          <div class="kpiBox"><strong>${attempts.length}</strong><span>Attempts</span></div>
          <div class="kpiBox"><strong>${avg}%</strong><span>Overall</span></div>
        </div>`:""}
        <h2>${idx===0?`<span class="biHead"><span>Attempt History</span><span>/</span><span class="ar">سجل المحاولات</span></span>`:"Attempt History - continued"}</h2>
        <table>
          <thead><tr><th>Training</th><th>Type</th><th>Score</th><th>Time</th><th>Date</th></tr></thead>
          <tbody>
            ${chunk.map(a=>`<tr>
              <td dir="auto">${esc(a.trainingTitle)}</td>
              <td>${esc(a.trainingType)}</td>
              <td>${a.score}/${a.total} (${a.percentage}%)</td>
              <td>${fmtTime(a.elapsedSeconds)}</td>
              <td>${new Date(a.submittedAt).toLocaleDateString("en-GB")}</td>
            </tr>`).join("") || `<tr><td colspan="5">No attempts yet.</td></tr>`}
          </tbody>
        </table>
        <div class="footer">StepUp | STEP Training Lab</div>
      </div>
    `);

    pages.push(`
      ${pdfReportStyles()}
      <div class="report">
        <h1><span class="biHead"><span>Skill Profile</span><span>/</span><span class="ar">ملف المهارات</span></span></h1>
        <div class="meta"><div class="metaLine"><span class="biLabel"><span>Student</span><span>/</span><span class="ar">الطالبة</span><span>:</span></span><span class="valueAuto">${esc(s.displayName)}</span></div></div>
        ${skillRows.length?skillRows.map(x=>`
          <div class="skillRow">
            <div dir="auto">${esc(x.skill)}</div>
            <div class="bar"><div class="fill" style="width:${x.pct}%"></div></div>
            <div>${x.pct}%</div>
          </div>`).join(""):`<p>No skill data yet.</p>`}
        <div class="footer">StepUp | STEP Training Lab</div>
      </div>
    `);

    await savePdfPages(pages,`PROVE_IT_${slug(s.displayName)||"student"}_report.pdf`,"portrait");
  }

  async function exportClassPDF(){
    if(!state.selectedClassId)return alert("Select a class first.");
    const r=await classReportData(state.selectedClassId);
    if(!r.cls)return;

    const studentChunks=[];
    for(let i=0;i<r.studentRows.length;i+=18)studentChunks.push(r.studentRows.slice(i,i+18));
    if(!studentChunks.length)studentChunks.push([]);

    const pages=studentChunks.map((chunk,idx)=>`
      ${pdfReportStyles()}
      <div class="report">
        <h1>StepUp | Class Report</h1>
        <div class="meta">
          <div class="metaLine"><span class="biLabel"><span>Teacher</span><span>/</span><span class="ar">المعلمة</span><span>:</span></span><span class="valueAuto">${esc(state.profile.displayName)}</span></div>
          <div class="metaLine"><span class="biLabel"><span>Class</span><span>/</span><span class="ar">الفصل</span><span>:</span></span><span class="valueAuto">${esc(r.cls.name)}</span><span style="margin-inline-start:12px;font-weight:700">Code:</span><span>${esc(r.cls.code)}</span></div>
        </div>
        ${idx===0?`<div class="kpis">
          <div class="kpiBox"><strong>${r.students.length}</strong><span>Students</span></div>
          <div class="kpiBox"><strong>${r.completion}%</strong><span>Completion</span></div>
          <div class="kpiBox"><strong>${r.readingAvg}%</strong><span>Reading</span></div>
          <div class="kpiBox"><strong>${r.grammarAvg}%</strong><span>Grammar</span></div>
        </div>`:""}
        <h2>${idx===0?`<span class="biHead"><span>Students</span><span>/</span><span class="ar">الطالبات</span></span>`:"Students - continued"}</h2>
        <table>
          <thead>
            <tr><th><span class="thBi"><span>Student</span><span>/</span><span class="ar">الطالبة</span></span></th><th>Completed</th><th>Reading</th><th>Grammar</th><th>Overall</th><th>Last activity</th></tr>
          </thead>
          <tbody>
            ${chunk.map(s=>`<tr>
              <td class="nameCell" dir="auto">${esc(s.name)}</td>
              <td>${s.completed}/${s.totalTrainings}</td>
              <td>${s.reading||0}%</td>
              <td>${s.grammar||0}%</td>
              <td>${s.overall||0}%</td>
              <td>${s.last?new Date(s.last).toLocaleDateString("en-GB"):"-"}</td>
            </tr>`).join("") || `<tr><td colspan="6">No students yet.</td></tr>`}
          </tbody>
        </table>
        <div class="footer">StepUp | STEP Training Lab</div>
      </div>
    `);

    const stats=skillStats(r.attempts);
    pages.push(`
      ${pdfReportStyles()}
      <div class="report">
        <h1><span class="biHead"><span>Skill Performance</span><span>/</span><span class="ar">أداء المهارات</span></span></h1>
        <div class="meta">
          <div class="metaLine"><span class="biLabel"><span>Class</span><span>/</span><span class="ar">الفصل</span><span>:</span></span><span class="valueAuto">${esc(r.cls.name)}</span><span style="margin-inline-start:12px;font-weight:700">Code:</span><span>${esc(r.cls.code)}</span></div>
        </div>
        ${stats.length?stats.map(s=>`
          <div class="skillRow">
            <div dir="auto">${esc(s.skill)}</div>
            <div class="bar"><div class="fill" style="width:${s.pct}%"></div></div>
            <div>${s.pct}%</div>
          </div>`).join(""):`<p>No skill data yet.</p>`}
        <div class="footer">StepUp | STEP Training Lab</div>
      </div>
    `);

    await savePdfPages(pages,`PROVE_IT_${slug(r.cls.name)||"class"}_report.pdf`,"landscape");
  }

  async function exportClassExcel(){
    if(!state.selectedClassId)return alert("Select a class first.");
    await loadLib("xlsx");
    if(typeof XLSX==="undefined")return alert("Excel library did not load. Check the internet connection and try again.");
    // Keep the original aggregate report, and include the saved question
    // evidence separately so review completion and certificates can be audited.
    const saved=(await getAttempts({includeQuestionRecords:true})).filter(a=>a.classId===state.selectedClassId);
    const r=await classReportData(state.selectedClassId,{attempts:saved.filter(a=>a.recordKind!=="question")});
    if(!r.cls)return;
    const wb=XLSX.utils.book_new();
    const summary=[
      ["StepUp | Class Report",""],
      ["Teacher",state.profile.displayName],
      ["School",state.profile.school||""],
      ["Class",r.cls.name],
      ["Class Code",r.cls.code],
      ["Students",r.students.length],
      ["Training Completion",`${r.completion}%`],
      ["Reading Average",`${r.readingAvg}%`],
      ["Grammar Average",`${r.grammarAvg}%`],
      ["Overall Attempt Average",`${r.overallAvg}%`]
    ];
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(summary),"Summary");

    const students=[["Student","Trainings Completed","Available Trainings","Reading %","Grammar %","Overall %","Attempts","Last Activity"]];
    r.studentRows.forEach(s=>students.push([s.name,s.completed,s.totalTrainings,s.reading,s.grammar,s.overall,s.attempts,s.last?new Date(s.last).toLocaleString():""]));
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(students),"Students");

    const attempts=[["Student","Class","Unit","Training","Type","Score","Total","Percentage","Time Seconds","Submitted At"]];
    r.attempts.forEach(a=>attempts.push([a.studentName,a.classCode,a.unitNumber,a.trainingTitle,a.trainingType,a.score,a.total,a.percentage,a.elapsedSeconds,a.submittedAt]));
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(attempts),"Attempts");

    const skills=[["Skill","Correct","Total","Mastery %"]];
    skillStats(r.attempts).forEach(s=>skills.push([s.skill,s.ok,s.total,s.pct]));
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(skills),"Skills");

    const units=window.STEPUP_JOURNEY?.data?.units||[];
    const requirements=[["Unit ID","Unit","Section","Question ID","Training ID"]];
    const certificates=[["Student ID","Student","Class ID","Unit ID","Unit","Answered","Required","Correct","Unit Mastery %","Certificate Earned","Certificate Source"]];
    for(const u of units){
      const req=window.STEPUP_MASTERY?.requirements?.(u.id);
      if(!Array.isArray(req)||!req.length)continue;
      req.forEach(q=>requirements.push([u.id,u.number,q.section,q.questionId,q.trainingId]));
      for(const student of r.students){
        const status=window.STEPUP_MASTERY.status(u.id,saved.filter(a=>a.studentId===student.id)),p=status.progress||{};
        certificates.push([student.id,student.displayName,student.classId,u.id,u.number,p.answered||0,p.total||0,p.correct||0,p.accuracy||0,status.earned===true,status.mode||'pending']);
      }
    }
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(requirements),"Unit Requirements");
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(certificates),"Certificate Status");
    const evidence=[["Record ID","Student ID","Class ID","Unit ID","Exam Unit","Section","Question ID","Record Kind","Training ID","Study Method","Correct","Best Correct","Score","Total","Percentage","Submitted At","Saved Answers"]];
    saved.forEach(a=>evidence.push([a.id||'',a.studentId||'',a.classId||'',a.unitId||'',a.examUnit||'',a.examSection||'',a.questionId||'',a.recordKind||'',a.trainingId||'',a.studyMethod||'',
      a.correct===true,a.bestCorrect===true,a.score??'',a.total??'',a.percentage??'',a.submittedAt||'',JSON.stringify((a.answers||[]).map(q=>({
        question_id:q.question_id||q.questionId||'',section:q.section||'',correct:q.correct===true,bestCorrect:q.bestCorrect===true
      })))]));
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(evidence),"Certificate Evidence");
    XLSX.writeFile(wb,`PROVE_IT_${slug(r.cls.name)||"class"}_report.xlsx`);
  }

  async function downloadStudentExcel(studentId){
    await loadLib("xlsx");
    if(typeof XLSX==="undefined")return alert("Excel library did not load. Check the internet connection and try again.");
    const s=await getUserById(studentId); if(!s)return;
    const attempts=(await getAttempts({studentId})).sort((a,b)=>b.submittedAt.localeCompare(a.submittedAt));
    const latest=latestPerTraining(attempts);
    const wb=XLSX.utils.book_new();
    const summary=[
      ["StepUp | Student Progress Report",""],
      ["Student",s.displayName],
      ["Class",s.classCode||""],
      ["Overall %",pctAverage(latest.length?latest:attempts)],
      ["Reading %",trainingTypeAverage(latest.length?latest:attempts,"reading")],
      ["Grammar %",trainingTypeAverage(latest.length?latest:attempts,"grammar")],
      ["Completed Trainings",new Set(attempts.map(a=>a.trainingId)).size],
      ["Available Trainings",availableTrainingCount()]
    ];
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(summary),"Summary");
    const at=[["Training","Type","Unit","Score","Total","Percentage","Time Seconds","Submitted At"]];
    attempts.forEach(a=>at.push([a.trainingTitle,a.trainingType,a.unitNumber,a.score,a.total,a.percentage,a.elapsedSeconds,a.submittedAt]));
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(at),"Attempts");
    const sk=[["Skill","Correct","Total","Mastery %","Recommended Focus"]];
    skillStats(attempts).forEach(x=>sk.push([x.skill,x.ok,x.total,x.pct,x.need||""]));
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(sk),"Skills");
    XLSX.writeFile(wb,`PROVE_IT_${slug(s.displayName)||"student"}_report.xlsx`);
  }

  async function exportTeacherCSV(){
    const attempts=await getAttempts({teacherId:state.profile.id}); downloadCSV("teacher_results.csv",attempts);
  }
  async function exportOwnerCSV(){
    const attempts=await getAttempts(); downloadCSV("platform_results.csv",attempts);
  }
  function downloadCSV(name,attempts){
    const rows=[["Student","Class","Unit","Training","Type","Score","Total","Percentage","TimeSeconds","SubmittedAt"]];
    attempts.forEach(a=>rows.push([a.studentName,a.classCode,a.unitNumber,a.trainingTitle,a.trainingType,a.score,a.total,a.percentage,a.elapsedSeconds,a.submittedAt]));
    const csv=rows.map(r=>r.map(v=>`"${String(v??"").replace(/"/g,'""')}"`).join(",")).join("\n");
    const blob=new Blob(["\ufeff"+csv],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download=name;link.click();URL.revokeObjectURL(url);
  }
  function printPage(){window.print()}

  window.PROVE = {
    finalReviewLoad,finalReviewSave,
    pickRole,studentContinue,studentRegister,studentLogin,teacherRegister,emailLogin,logout,goMainLogin,
    renderOwner,renderTeacher,renderStudent,refreshStudentProfile,createClass,selectClass,toggleUnit,previewUnit4,previewUnit5,openStudent,deleteStudent,addStudent,setStudentTab,setTeacherTab,refreshTeacher,openStudentTool,editStudentName,startTraining,startRemedial,startMiniChallenge,reviewError,choose,goQ,toggleFlag,prevQ,nextQ,explainMyMistake,copyStudentLink,showClassQR,closeClassQR,
    startClassMode,toggleClassPause,revealClassAnswer,classPrev,classNext,exitClassMode,readUnit4ClassPassage,stopUnit4ClassPassage,
    downloadStudentPDF,downloadStudentExcel,exportClassPDF,exportClassExcel,exportTeacherCSV,exportOwnerCSV,printPage,recordJourneyAttempt,retryUnsaved,formativeSelect,saveFormativeReflection
  };
  boot();
})();

