import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {dailyChallenge,makeChallenge,decodeChallenge,encodeChallenge,challengePassage,arenaPlan,arenaResult,arenaRecords,ARENA_TRACKS} from '../app/next/arena.js';
import {skillPassport} from '../app/next/passport.js';
import {resultCardSvg} from '../app/next/result-card.js';
import {calculateSessionSummary} from '../app/core/stats.js';
import {saveSession} from '../app/core/storage.js';
import {graphemes} from '../app/core/normalization.js';
let count=0;
async function test(label,fn){await fn();count++;console.log('✓ v3.8: '+label);}
const day='2026-12-02', c=dailyChallenge('en','speed',day), n=graphemes(c.text,c.language).length;
const attempt=(overrides={})=>({id:'test',textId:c.id,challenge:c,language:c.language,text:c.text,textLength:n,completedChars:n,completionReason:'passage',strictAccuracy:true,timeTrial:arenaPlan(c),activeDurationMs:40000,endedAt:10,summary:{reliable:true,accuracy:98,wpm:60,errors:5,consistency:77},...overrides});
await test('versioned daily races are reproducible, vary by discipline and validate across 365 days',()=>{
 for(const lang of ['en','fa'])for(const track of Object.keys(ARENA_TRACKS)){
  const ids=new Set();for(let i=0;i<365;i++){const day=new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10);const a=dailyChallenge(lang,track,day),b=dailyChallenge(lang,track,day);assert.deepEqual(a,b);assert.deepEqual(decodeChallenge(encodeChallenge(a)),a);ids.add(a.id);}
  assert.equal(ids.size,365);assert.equal(arenaPlan(dailyChallenge(lang,track,day)).allowanceMs,ARENA_TRACKS[track].seconds*1000);
 }
 assert.notEqual(dailyChallenge('en','speed',day).text,dailyChallenge('en','endurance',day).text);
 assert.equal(challengePassage(c).source,'arena');
});
await test('custom challenge imports accept only bounded, validated passages and official daily identity',()=>{
 const custom=makeChallenge({...c,day:'',title:'A friend challenge'});const imported=decodeChallenge(encodeChallenge(custom));assert.deepEqual(imported,custom);
 const raw=JSON.parse(encodeChallenge(c));raw.text=raw.text+' Extra sentence.';assert.throws(()=>decodeChallenge(JSON.stringify(raw)),/official/);
 assert.throws(()=>decodeChallenge('not json'),/complete/);assert.throws(()=>decodeChallenge('x'.repeat(16001)),/large/);
 assert.throws(()=>makeChallenge({...c,text:'short'}),/short/);assert.throws(()=>makeChallenge({...c,text:c.text+' 🙂'}),/Unmapped/);
 assert.throws(()=>makeChallenge({...c,track:'__proto__'}),/format/);assert.throws(()=>makeChallenge({...c,day:'2026-02-31'}),/day/);
 const stripped=JSON.parse(encodeChallenge({...custom,apiKey:'secret',history:[1,2,3]}));assert.equal(stripped.apiKey,undefined);assert.equal(stripped.history,undefined);
});
await test('coverage, goal and timing determine challenge score; partial and invalid runs cannot pass',()=>{
 const full=arenaResult(attempt());assert.equal(full.score,980);assert.equal(full.passed,true);
 const partial=arenaResult(attempt({completedChars:Math.floor(n/2),completionReason:'time-trial',activeDurationMs:45000}));assert.ok(partial.score>=485&&partial.score<=490);assert.equal(partial.passed,false);assert.equal(partial.reliable,true);
 assert.equal(arenaResult(attempt({strictAccuracy:false})).reliable,false);
 assert.equal(arenaResult(attempt({timeTrial:{allowanceMs:90000}})).reliable,false);
 assert.equal(arenaResult(attempt({text:'edited'})).score,0);
 assert.equal(arenaResult(attempt({summary:{reliable:false,accuracy:100,wpm:999}})).score,0);
 assert.equal(arenaResult(attempt({activeDurationMs:50000})).passed,false);
 const record=arenaRecords([attempt({summary:{reliable:true,accuracy:98,wpm:59}}),attempt({summary:{reliable:true,accuracy:98,wpm:70},endedAt:11}),attempt({strictAccuracy:false}),attempt({text:'other'})],c);assert.equal(record.attempts,2);assert.equal(record.best.wpm,70);
});
await test('skill passport requires distinct, reliable and complete evidence instead of XP',()=>{
 const normal=(i,overrides={})=>({language:'en',endedAt:i,text:'A different passage '+i,textLength:500,completedChars:500,completionReason:'passage',summary:{reliable:true,accuracy:98,wpm:40,consistency:80},...overrides});
 const rows=[normal(1),normal(2),normal(3),normal(4,{text:'A different passage 3'}),normal(5,{challenge:c}),normal(6,{completedChars:10}),normal(7,{summary:{reliable:false,accuracy:100,wpm:300,consistency:100}}),normal(8,{language:'fa'})];
 const p=skillPassport(rows,{language:'en',targetWpm:60});assert.equal(p.samples,3);assert.equal(p.skills.find(x=>x.id==='precision').status,'demonstrated');assert.equal(p.recommendation.id,'pace');assert.equal(skillPassport([normal(1)]).skills[0].status,'collecting');assert.equal(skillPassport([]).skills[0].value,null);
});
await test('result card exports only local metrics and contains no credentials, typed passage or active content',()=>{
 const svg=resultCardSvg(attempt({apiKey:'secret',events:[{key:'private'}]}));assert.match(svg,/980 \/ 1000/);assert.doesNotMatch(svg,/secret|private|<script|<image|https?:\/\/(?!www\.w3\.org)/);assert.ok(!svg.includes(c.text));
 assert.match(resultCardSvg(attempt({summary:{reliable:false,accuracy:90}})),/Timing not validated/);
});
await test('rolling burst calculation matches brute force for a long mixed-error sequence',()=>{
 const events=Array.from({length:10000},(_,i)=>({type:'key',t:i*120,correct:i%7!==0,code:'KeyA'}));let best=0;
 for(let i=0;i+19<events.length;i++){const w=events.slice(i,i+20);best=Math.max(best,w.filter(e=>e.correct).length/5/((w.at(-1).t-w[0].t)/60000));}
 assert.ok(Math.abs(calculateSessionSummary({events,activeDurationMs:1200000,completedChars:events.length}).burstWpm-best)<1e-8);
});
await test('session database unavailability reports a real failure',async()=>{await assert.rejects(()=>saveSession({id:'unsaved'}),/cannot be saved/i);});
let src=await readFile(new URL('../app/ai/generator.js',import.meta.url),'utf8');
for(const [from,to] of [['./providers.js','data:text/javascript;base64,'+Buffer.from('export const providerChat=()=>{throw Error("mock only")};').toString('base64')],['../core/content-validator.js',new URL('../app/core/content-validator.js',import.meta.url).href],['../core/normalization.js',new URL('../app/core/normalization.js',import.meta.url).href]])src=src.replace(`from '${from}'`,`from '${to}'`);
const {generatePracticeText}=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
await test('optional AI copyedit uses the same counted request budget and mocked transport',async()=>{
 const passage=dailyChallenge('en','endurance',day).text;let calls=0;
 const candidate=await generatePracticeText({providerId:'openrouter',config:{apiKey:'fake'},model:'instruct',options:{language:'en',level:3,length:'medium',layoutId:'en-us',weakCharacters:[],aiPreset:'quality',deepReview:true},chat:async()=>{calls++;return {text:JSON.stringify({title:'Workshop',text:passage,language:'en',level:3,tags:[]})};}});
 assert.equal(calls,2);assert.equal(candidate.diagnostics.requests,2);assert.equal(candidate.diagnostics.maxRequests,6);assert.equal(candidate.deepReviewed,true);assert.ok(candidate.diagnostics.trace.some(x=>x.kind==='review-accepted'));
});
await test('AI quality review failure preserves a good draft and does not issue extra retries',async()=>{
 const passage=dailyChallenge('en','endurance',day).text;let calls=0;
 const candidate=await generatePracticeText({providerId:'openrouter',config:{apiKey:'fake'},model:'instruct',options:{language:'en',level:3,length:'medium',layoutId:'en-us',weakCharacters:[],aiPreset:'quality',deepReview:true},chat:async()=>{if(++calls>1)throw Error('rate limit');return {text:JSON.stringify({title:'Workshop',text:passage,language:'en',level:3})};}});
 assert.equal(calls,2);assert.equal(candidate.diagnostics.requests,2);assert.equal(candidate.deepReviewed,false);assert.equal(candidate.diagnostics.trace.at(-1).kind,'review-kept-original');
});
console.log(`\n${count} KeyFlow 3.8 regression checks passed.`);
