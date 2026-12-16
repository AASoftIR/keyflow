import {batchPrompt,parseBatch,validateBatchItem} from './batch.js';
import {parseGeneratedJson} from '../core/content-validator.js';
export const BATCH_KEY='keyflow.batch-workspace.v1';
const safeOptions=o=>Object.fromEntries(['language','level','length','topic','weakCharacters','format','mission','allowDiacritics','layoutId','calibration','aiReasoningMode','aiTokenBudget'].map(k=>[k,o[k]]));
export function newBatch({provider,model,options,count,punctuation},id=globalThis.crypto?.randomUUID?.()||String(Date.now())){
  const topics=String(options.topic||'').split(/[;؛]/).map(x=>x.trim()).filter(Boolean);
  return {id,provider,model,options:safeOptions(options),punctuation,items:Array.from({length:Math.max(1,Math.min(10,Math.trunc(Number(count)||1)))},(_,i)=>({id:`${id}-${i+1}`,topic:topics[i%topics.length]||'',state:'pending',attempts:0,title:'',text:''}))};
}
export function recoverBatch(job){if(!job||!Array.isArray(job.items)||job.items.length>10||!job.options||!job.provider||!job.model)return null;return {...job,items:job.items.map(i=>({...i,state:i.state==='running'?'paused':i.state}))};}
export function retryableItems(job,now=Date.now()){return job.blockedUntil>now?[]:job.items.filter(i=>['pending','failed','paused'].includes(i.state)&&!(i.retryAt>now));}
export function validateDraft(job,item,existing=[]){return validateBatchItem(item,job.options,[...existing,...job.items.filter(i=>i.id!==item.id&&['ready','saved'].includes(i.state)).map(i=>i.text)]);}
export function failureAdvice(kind,fa=false){const m={quota:['Rate limit or exhausted balance. Wait for quota or check balance, then retry failed items.','سهمیه محدود یا تمام شده است؛ پس از بررسی سهمیه فقط موارد ناموفق را تکرار کن.'],empty:['No readable text. Lower reasoning or choose a text model explicitly.','متن خوانا دریافت نشد؛ حالت استدلال را کم کن یا خودت مدل متنی انتخاب کن.'],auth:['Check the saved API key.','کلید ذخیره‌شده را بررسی کن.'],quality:['Edit the draft or retry this item.','پیش‌نویس را ویرایش کن یا فقط همین مورد را تکرار کن.'],network:['Check connection, proxy and timeout.','اتصال، پراکسی و مهلت پاسخ را بررسی کن.']};return (m[kind]||m.network)[fa?1:0];}
function failureKind(e){return [401,403].includes(e?.status)?'auth':[402,429].includes(e?.status)?'quota':e?.code==='EMPTY_COMPLETION'?'empty':e?.code==='QUALITY'?'quality':'network';}
// No credentials, raw provider error body, transport config, or request headers in durable state.
export async function runBatch(job,{request,existing=[],onChange=()=>{},signal,concurrency=2,now=Date.now}={}){
  const queue=retryableItems(job,now());let next=0,blocked=false;
  const emit=()=>onChange(job);
  async function worker(){while(!signal?.aborted&&!blocked&&next<queue.length){const item=queue[next++];item.state='running';item.attempts++;delete item.error;delete item.retryAt;emit();try{
      const options={...job.options,topic:item.topic||job.options.topic};const prompt=batchPrompt(options,1,job.punctuation);prompt[1].content+=`\nIndependent passage ${job.items.indexOf(item)+1} of ${job.items.length}. Use a distinct angle and vocabulary. Avoid these previous titles: ${JSON.stringify(job.items.filter(x=>x.title).map(x=>x.title))}.`;
      const response=await request({job,item,prompt,signal});if(signal?.aborted)throw Object.assign(Error('Cancelled'),{code:'ABORTED'});
      let parsed;try{parsed=parseBatch(response.text??response,1)[0];}catch{throw Object.assign(Error('Invalid passage response'),{code:'QUALITY'});}if(!parsed)throw Object.assign(Error('No passage'),{code:'EMPTY_COMPLETION'});
      Object.assign(item,parsed);const checked=validateDraft(job,item,existing);item.text=checked.text;if(!checked.ok){item.issues=checked.issues;throw Object.assign(Error('Validation failed'),{code:'QUALITY'});}item.issues=[];item.state='ready';
    }catch(e){if(signal?.aborted||e?.code==='ABORTED'){item.state='paused';}else{item.state='failed';item.error=failureKind(e);if(e?.status===429){item.retryAt=now()+Math.max(1000,(Number(e.retryAfter)||60)*1000);job.blockedUntil=Math.max(job.blockedUntil||0,item.retryAt);blocked=true;}if([401,402,403].includes(e?.status))blocked=true;}}emit();}}
  await Promise.all(Array.from({length:Math.max(1,Math.min(2,concurrency))},worker));return job;
}

/** Import an external AI response into the existing durable review workflow.
 * No network request, credential or automatic provider switch. Ready/saved
 * drafts are immutable here; a subsequent paste fills only unfinished slots. */
export function importExternalBatch(job,raw,existing=[]){
  if(job?.provider!=='external')throw Error('Use a separate external batch workspace.');
  const slots=job.items.filter(i=>['pending','failed','paused'].includes(i.state));
  if(!slots.length)throw Error('All items already have valid drafts.');
  if(typeof raw!=='string'||raw.length>150000)throw Error('Paste a JSON response up to 150,000 characters.');
  const data=parseGeneratedJson(raw);const list=Array.isArray(data)?data:data?.passages;
  if(!Array.isArray(list)||!list.length)throw Error('No passages found.');
  const parsed=list.slice(0,slots.length); // Preserve positions even for malformed entries.
  for(let n=0;n<parsed.length;n++){
    const item=slots[n];const entry=parsed[n];item.attempts++;delete item.retryAt;
    if(!entry||typeof entry.text!=='string'){item.state='failed';item.error='quality';item.issues=['Missing text in response item.'];continue;}
    Object.assign(item,{title:String(entry.title||'Untitled').slice(0,140),text:entry.text,language:entry.language});
    const checked=validateDraft(job,item,existing);item.text=checked.text;item.issues=checked.issues;
    item.state=checked.ok?'ready':'failed';if(checked.ok)delete item.error;else item.error='quality';
  }
  return job;
}

/** Explicit export of valid drafts only. Excludes credentials, diagnostics and provider configuration. */
export function exportBatchDrafts(job){
  const passages=(job?.items||[]).filter(i=>['ready','saved'].includes(i.state)&&typeof i.text==='string'&&i.text.trim()).map(i=>({title:i.title||'Untitled',text:i.text,language:job.options.language}));
  return {passages};
}
