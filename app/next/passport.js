// Separate observed skills from participation points. Never infer proficiency
// from a partial run, a timing anomaly or one repeatedly memorized passage.
const median=arr=>{const a=arr.slice().sort((x,y)=>x-y);return a.length?(a[(a.length-1)>>1]+a[a.length>>1])/2:null;};
export function skillPassport(sessions,{language='en',targetWpm=45}={}){
 const distinct=new Map();
 for(const s of (sessions||[]).slice().sort((a,b)=>(b.endedAt||0)-(a.endedAt||0))){
  if(s.language!==language||s.challenge||s.completionReason!=='passage'||!s.summary?.reliable||s.completedChars<s.textLength||s.textLength<80||!Number.isFinite(s.summary.accuracy)||!Number.isFinite(s.summary.wpm)||!Number.isFinite(s.summary.consistency))continue;
  const key=String(s.text||'').normalize('NFC').replace(/\s+/gu,' ').trim();if(!key||distinct.has(key))continue;distinct.set(key,s);if(distinct.size>=20)break;
 }
 const rows=[...distinct.values()],paceTarget=Math.max(1,Number(targetWpm)||45),long=rows.filter(s=>s.textLength>=450);
 const build=(id,title,values,target,unit,action)=>{const value=median(values);return {id,title,samples:values.length,value:value===null?null:Math.round(value*10)/10,target,unit,action,status:values.length<3?'collecting':value>=target?'demonstrated':'training'};};
 const skills=[build('precision','Precision',rows.map(s=>s.summary.accuracy),97,'%','weak'),build('pace','Pace',rows.map(s=>s.summary.wpm),paceTarget,'WPM','text'),build('rhythm','Rhythm',rows.map(s=>s.summary.consistency),70,'%','rhythm'),build('endurance','Endurance accuracy',long.map(s=>s.summary.accuracy),95,'%','endurance')];
 const training=skills.filter(s=>s.status==='training').sort((a,b)=>a.value/a.target-b.value/b.target);
 const recommendation=training[0]||skills.find(s=>s.status==='collecting')||skills[3];
 return {samples:rows.length,skills,recommendation,language};
}
