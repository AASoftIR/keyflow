import {graphemes,sanitizePracticeText} from '../core/normalization.js';
import {validatePracticeContent} from '../core/content-validator.js';

// Versioned, original bilingual corpus. Do not change these entries within v1:
// daily challenges must be reproducible across machines and releases.
const BANK=Object.freeze({
 en:Object.freeze([
  'At the station, a traveler checked the clock and read the sign twice. The next train would leave in ten minutes. She closed her notebook, picked up her bag, and walked toward the platform without rushing.',
  'The small garden behind the library was quiet after the rain. A drop of water fell from a leaf as the caretaker opened the gate. He placed three new pots along the path and swept the steps before lunch.',
  'A good map does more than show roads. It helps the reader notice distance, direction, and the spaces between familiar places. When the route changes, a clear map makes it easier to choose a new path.',
  'Our team moved the meeting to Tuesday at 10:30. Before the call, please check the 12 open tasks, update the notes, and prepare a short summary. If a task is blocked, write down the reason and the next step.',
  'The museum kept a careful record of each object: its size, material, date, and condition. The new display used three levels of light, so visitors could read the labels without damaging the oldest paper.',
  'A useful experiment begins with a clear question. Change one factor, keep the other conditions steady, and record the result. A surprising measurement may reveal a mistake, but it may also suggest a better idea.',
  'The delivery arrived at 8:45 with 24 packages. Two labels were missing, and one box weighed 3.5 kilograms more than expected. The clerk checked the invoice, marked the exceptions, and called the supplier.',
  'A designer reviewed the screen in a narrow window, then in a large one. The headings were clear, but two buttons moved when an error appeared. She reserved space for the message and tested the layout again.',
  'The evening walk followed a narrow path beside the river. Across the water, the lights of a distant bridge began to appear. A quiet breeze moved through the trees, and the sound of traffic slowly faded.',
  'Before publishing a report, check the evidence behind every claim. A neat chart cannot repair an incomplete measurement. Explain the method, mark uncertain values, and leave a clear record of what changed.'
 ]),
 fa:Object.freeze([
  'مسافر در ایستگاه به ساعت نگاه کرد و نوشته روی تابلو را دوباره خواند. قطار بعدی ده دقیقه دیگر حرکت می‌کرد. او دفترش را بست و کیف خود را برداشت و آرام به سوی سکو رفت.',
  'باغ کوچک پشت کتابخانه پس از باران آرام بود. قطره‌ای از روی برگ افتاد و باغبان در را باز کرد. او سه گلدان تازه کنار راه گذاشت و پیش از ناهار پله‌ها را تمیز کرد.',
  'یک نقشه خوب تنها خیابان‌ها را نشان نمی‌دهد. به خواننده کمک می‌کند فاصله و جهت و فضای میان مکان‌های آشنا را بهتر ببیند. اگر مسیر تغییر کند، انتخاب راه تازه آسان‌تر خواهد بود.',
  'جلسه گروه به روز سه‌شنبه منتقل شد. پیش از جلسه فهرست کارها را بررسی کنید و یادداشت کوتاهی آماده کنید. اگر کاری متوقف شده است، دلیل و قدم بعدی آن را به روشنی بنویسید.',
  'موزه برای هر شیء اندازه و جنس و تاریخ و وضعیت نگهداری آن را ثبت می‌کرد. در نمایشگاه تازه نور به اندازه‌ای تنظیم شد که بازدیدکنندگان بتوانند نوشته‌ها را بخوانند و کاغذ آسیب نبیند.',
  'یک آزمایش مفید با پرسشی روشن آغاز می‌شود. یک عامل را تغییر دهید و شرایط دیگر را ثابت نگه دارید. نتیجه‌ای غیرمنتظره شاید نشانه خطا باشد یا راهی برای یافتن پاسخ بهتر باز کند.',
  'در ساعت ۸ صبح بسته‌ها به انبار رسیدند. روی ۲ جعبه نشانی درست نبود و وزن یکی با فهرست تفاوت داشت. مسئول انبار شماره‌ها را بررسی کرد و موارد نامشخص را جدا نوشت.',
  'طراح ابتدا صفحه را در پنجره کوچک و سپس در پنجره بزرگ بررسی کرد. هنگام نمایش خطا جای دو دکمه تغییر می‌کرد. او فضای ثابتی برای پیام در نظر گرفت و دوباره آزمایش کرد.',
  'مسیر پیاده‌روی عصر از کنار رودخانه می‌گذشت. چراغ‌های پل دوردست کم کم روشن شدند و نسیم ملایمی میان درختان وزید. صدای رفت و آمد شهر به آرامی کمتر شد.',
  'پیش از انتشار گزارش باید شواهد هر نتیجه را بررسی کرد. نمودار زیبا جای اندازه‌گیری ناقص را نمی‌گیرد. روش کار را توضیح دهید و بخش‌های نامطمئن را مشخص کنید.'
 ])
});
export const ARENA_TRACKS=Object.freeze({
 speed:Object.freeze({label:'Velocity',seconds:45,accuracy:95,level:2,parts:2,description:'45-second race. Cover as much clean text as possible.'}),
 precision:Object.freeze({label:'Precision',seconds:90,accuracy:99,level:3,parts:2,description:'90 seconds with a 99% accuracy target. Every mistake matters.'}),
 endurance:Object.freeze({label:'Endurance',seconds:120,accuracy:97,level:4,parts:4,description:'Two minutes of sustained, accurate typing across a longer passage.'})
});
const dateKey=now=>new Date(now).toISOString().slice(0,10);
function hash(value,seed=2166136261){let n=seed;for(let i=0;i<value.length;i++)n=Math.imul(n^value.charCodeAt(i),16777619);return (n>>>0).toString(36);}
const canonical=c=>JSON.stringify([1,c.language,c.track,c.title,c.text,c.day||'']);
export function makeChallenge(raw){
 if(!raw||typeof raw!=='object'||!['en','fa'].includes(raw.language)||!Object.hasOwn(ARENA_TRACKS,raw.track)||typeof raw.text!=='string'||raw.text.length>3200)throw Error('Invalid challenge format.');
 const language=raw.language, track=raw.track, title=String(raw.title||'Custom challenge').trim().slice(0,80)||'Custom challenge';
 // No invisible directional overrides, executable markup or non-typeable controls.
 const text=sanitizePracticeText(raw.text,{language,allowDiacritics:false});
 if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(text))throw Error('Remove unsupported control characters.');
 const valid=validatePracticeContent(text,{language,layoutId:language==='fa'?'fa-standard':'en-us',minLength:80,maxLength:2800});
 if(!valid.ok)throw Error(valid.issues.join(' '));
 const day=raw.day??'';
 if(day!==''&&(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||dateKey(Date.parse(day+'T00:00:00Z'))!==day))throw Error('Invalid challenge day.');
 const c={v:1,language,track,title,text:valid.text,day};
 const serialized=canonical(c);
 return {...c,id:`arena-${hash(serialized)}-${hash(serialized,2246822519)}`};
}
export function dailyChallenge(language,track,day=dateKey(Date.now())){
 if(!Object.hasOwn(BANK,language)||!Object.hasOwn(ARENA_TRACKS,track)||typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('Invalid daily challenge selection.');
 const bank=BANK[language], config=ARENA_TRACKS[track];
 let state=parseInt(hash(`${day}|${language}|${track}|arena-v1`),36)>>>0;
 const remaining=bank.slice(), chosen=[];
 for(let i=0;i<config.parts;i++){state=(Math.imul(state,1664525)+1013904223)>>>0;chosen.push(remaining.splice(state%remaining.length,1)[0]);}
 return makeChallenge({language,track,title:`${config.label} · ${day}`,text:chosen.join(' '),day});
}
export function encodeChallenge(challenge){const c=makeChallenge(challenge);return JSON.stringify({app:'keyflow-arena',v:1,language:c.language,track:c.track,title:c.title,text:c.text,day:c.day},null,2);}
export function decodeChallenge(input){
 if(typeof input!=='string'||input.length>16000)throw Error('Challenge code is too large.');
 let raw;try{raw=JSON.parse(input);}catch{throw Error('Paste a complete KeyFlow challenge code.');}
 if(raw?.app!=='keyflow-arena'||raw.v!==1)throw Error('Unsupported KeyFlow challenge version.');
 const c=makeChallenge(raw);
 if(c.day){const official=dailyChallenge(c.language,c.track,c.day);if(c.id!==official.id||c.text!==official.text)throw Error('Daily challenge content does not match the official version.');}
 return c;
}
export function challengePassage(challenge){
 const c=makeChallenge(challenge),track=ARENA_TRACKS[c.track];
 return {id:c.id,title:c.title,source:'arena',language:c.language,level:track.level,text:c.text,challenge:c};
}
export function arenaPlan(challenge){
 if(!challenge)return null;
 const c=makeChallenge(challenge),track=ARENA_TRACKS[c.track];
 return {mode:'arena',language:c.language,level:track.level,characters:graphemes(c.text,c.language).length,effort:graphemes(c.text,c.language).length,referenceWpm:Math.round(graphemes(c.text,c.language).length/5/(track.seconds/60)),allowanceMs:track.seconds*1000};
}
export function arenaResult(session){
 const c=session?.challenge;if(!c||!Object.hasOwn(ARENA_TRACKS,c.track))return null;
 const track=ARENA_TRACKS[c.track],summary=session.summary||{},total=Number(session.textLength)||0;
 if(total<=0)return null;
 const coverage=Math.min(1,Math.max(0,(Number(session.completedChars)||0)/total));
 const accuracy=Math.max(0,Math.min(100,Number(summary.accuracy)||0));
 const reliable=summary.reliable===true&&session.strictAccuracy===true&&session.timeTrial?.allowanceMs===track.seconds*1000&&session.textId===c.id&&session.text===c.text&&session.language===c.language&&['passage','time-trial'].includes(session.completionReason)&&Number(session.activeDurationMs)>0;
 const score=reliable?Math.round(coverage*accuracy*10):0;
 const full=coverage===1&&session.completionReason==='passage';
 const passed=reliable&&full&&accuracy>=track.accuracy&&session.activeDurationMs<=track.seconds*1000+100;
 return {id:c.id,track:c.track,day:c.day||'',title:c.title,language:c.language,score,coverage:Math.round(coverage*100),accuracy,wpm:reliable?Math.max(0,Number(summary.wpm)||0):0,passed,reliable,full,elapsedMs:Number(session.activeDurationMs)||0,at:Number(session.endedAt)||0};
}
export function arenaRecords(sessions,challenge){
 const results=(sessions||[]).filter(s=>s.challenge?.id===challenge.id&&s.text===challenge.text).map(arenaResult).filter(r=>r?.reliable);
 const ranked=results.slice().sort((a,b)=>b.score-a.score||b.wpm-a.wpm||a.elapsedMs-b.elapsedMs||a.at-b.at);
 return {attempts:results.length,best:ranked[0]||null,last:results.sort((a,b)=>b.at-a.at)[0]||null};
}
