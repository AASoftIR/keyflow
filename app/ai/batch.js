import {validatePracticeContent,parseGeneratedJson} from '../core/content-validator.js';
export const BATCH_RANGES={short:[320,620],medium:[540,1050],long:[850,1600],endurance:[1350,2400]};
export function batchPrompt(options,count,punctuation){const [min,max]=BATCH_RANGES[options.length]||BATCH_RANGES.short;return [{role:'system',content:'Return JSON only: {"passages":[{"title":"...","text":"...","language":"..."}]}. Write distinct natural typing exercises, not instructions or Markdown.'},{role:'user',content:JSON.stringify({count:Math.max(1,Math.min(10,count)),language:options.language,level:options.level,charactersEach:[min,max],topics:options.topic.split(/[;؛]/).map(x=>x.trim()).filter(Boolean),punctuation,targetKeys:options.weakCharacters,format:options.format,mission:options.mission,instructions:'Use different vocabulary and sentences in every passage. Finish each with a complete sentence. No emoji, control characters or markup.'})}];}
function grams(s){const words=String(s).normalize('NFC').toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)||[];return new Set(words.slice(2).map((w,i)=>`${words[i]} ${words[i+1]} ${w}`));}
export function batchDuplicate(a,b){if(String(a).trim().normalize('NFC')===String(b).trim().normalize('NFC'))return true;const x=grams(a),y=grams(b);let common=0;for(const t of x)if(y.has(t))common++;return common>=8&&common/Math.min(x.size,y.size)>=.65;}
export function parseBatch(raw,count){const parsed=parseGeneratedJson(raw);const list=Array.isArray(parsed)?parsed:parsed.passages;if(!Array.isArray(list))throw Error('Expected a passages array.');return list.slice(0,count).filter(x=>x&&typeof x.text==='string').map(x=>({title:String(x.title||'Untitled').slice(0,140),text:x.text,language:x.language}));}
export function validateBatchItem(item,options,otherTexts=[]){const [min,max]=BATCH_RANGES[options.length]||BATCH_RANGES.short;const result=validatePracticeContent(item.text,{...options,minLength:min,maxLength:max});if(item.language&&item.language!==options.language)result.issues.push('Declared language differs from requested language.');if(otherTexts.some(t=>batchDuplicate(t,result.text)))result.issues.push('Duplicate or substantial overlap with another passage.');result.ok=!result.issues.length;return result;}

export function estimateDifficulty(text,language='en'){
  const words=String(text).match(/[\p{L}\p{M}\u200c]+/gu)||[];
  if(!words.length)return null;
  const average=words.reduce((n,w)=>n+Array.from(w).length,0)/words.length;
  const sentences=Math.max(1,String(text).split(/[.!?؟]+/u).filter(x=>x.trim()).length);
  const complexity=average+(words.length/sentences)/12+Math.min(1.5,(String(text).match(/[\p{N},،:;؛()]/gu)||[]).length/words.length*4);
  return {level:Math.max(1,Math.min(5,Math.round(complexity-(language==='fa'?3:3.5)))),averageWordLength:Math.round(average*10)/10,wordsPerSentence:Math.round(words.length/sentences)};
}
