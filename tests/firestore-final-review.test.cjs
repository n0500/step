const test=require("node:test");
const fs=require("node:fs");
const {initializeTestEnvironment,assertSucceeds,assertFails}=require("@firebase/rules-unit-testing");
const {doc,collection,getDoc,getDocs,query,where,setDoc,updateDoc,serverTimestamp}=require("firebase/firestore");
test("Final Review progress is private, versioned, and teacher-readable",async()=>{
 const env=await initializeTestEnvironment({projectId:"demo-step-c44ef",firestore:{host:"127.0.0.1",port:8080,rules:fs.readFileSync("firestore.rules","utf8")}});
 try{
  await env.withSecurityRulesDisabled(async ctx=>{
   const db=ctx.firestore();
   await Promise.all([["frA",{role:"student",teacherId:"frT",classId:"frC"}],["frB",{role:"student",teacherId:"frT",classId:"frC"}],["frT",{role:"teacher",status:"active"}],["frOther",{role:"teacher",status:"active"}]].map(([id,p])=>setDoc(doc(db,"users",id),p)));
  });
  const a=env.authenticatedContext("frA").firestore(),b=env.authenticatedContext("frB").firestore(),t=env.authenticatedContext("frT").firestore(),other=env.authenticatedContext("frOther").firestore(),anon=env.unauthenticatedContext().firestore();
  const ref=db=>doc(db,"finalReviewProgress","frA_0");
  const payload={studentId:"frA",teacherId:"frT",classId:"frC",unit:"0",progress:{pos:2,answers:{"1":1},revealed:{"1":true},done:1,correct:1,finished:false,attemptId:"a1"},history:[],revision:1,updatedAt:serverTimestamp()};
  await assertSucceeds(getDoc(ref(a)));
  await assertFails(getDoc(ref(b)));
  await assertFails(setDoc(ref(a),{...payload,teacherId:"frOther"}));
  await assertFails(setDoc(ref(b),payload));
  await assertSucceeds(setDoc(ref(a),payload));
  await assertSucceeds(getDoc(ref(a)));
  await assertSucceeds(getDoc(ref(t)));
  await assertFails(getDoc(ref(other)));
  await assertFails(getDoc(ref(anon)));
  await assertFails(getDoc(ref(b)));
  await assertSucceeds(getDocs(query(collection(t,"finalReviewProgress"),where("teacherId","==","frT"))));
  await assertFails(getDocs(collection(t,"finalReviewProgress")));
  await assertFails(updateDoc(ref(t),{revision:2,updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(ref(a),{revision:1,updatedAt:serverTimestamp()}));
  await assertSucceeds(updateDoc(ref(a),{revision:2,updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(ref(a),{revision:3,"progress.finished":true,updatedAt:serverTimestamp()}));
  const finished={...payload.progress,done:12,finished:true,pos:17};
  await assertSucceeds(updateDoc(ref(a),{revision:3,progress:finished,history:[finished],updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(ref(a),{revision:4,progress:payload.progress,history:[],updatedAt:serverTimestamp()}));
  await assertFails(getDocs(collection(b,"finalReviewProgress")));
  await assertSucceeds(updateDoc(ref(a),{revision:4,progress:{...payload.progress,attemptId:"a2"},updatedAt:serverTimestamp()}));
  const fresh=env.authenticatedContext("frA").firestore();
  require("node:assert/strict").deepEqual((await getDoc(ref(fresh))).data().history,[finished]);
  const expanded={...payload.progress,attemptId:"a2",pos:18,done:13,correct:13,finished:true};
  await assertFails(updateDoc(ref(a),{revision:5,progress:{...expanded,done:14},history:[finished,{...expanded,done:14}],updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(ref(a),{revision:5,progress:{...expanded,pos:23},history:[finished,{...expanded,pos:23}],updatedAt:serverTimestamp()}));
  await assertSucceeds(updateDoc(ref(a),{revision:5,progress:expanded,history:[finished,expanded],updatedAt:serverTimestamp()}));
  require("node:assert/strict").deepEqual((await getDoc(ref(fresh))).data().history,[finished,expanded]);
  await assertSucceeds(setDoc(doc(a,"finalReviewProgress","frA_3"),{...payload,unit:"3",progress:expanded,history:[expanded]}));
  await assertFails(setDoc(doc(a,"finalReviewProgress","frA_1"),{...payload,unit:"1",progress:expanded,history:[expanded]}));
 }finally{await env.cleanup()}
});
