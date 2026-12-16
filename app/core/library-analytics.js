import {contentFingerprint} from './shuffle-bag.js';
import {graphemes} from './normalization.js';
import {timeTrialResult} from './time-trial.js';
const finite=n=>Number.isFinite(Number(n))?Number(n):0;
export function createPassageHistory(passages){
  const result=new Map(passages.map(p=>[p.id,{id:p.id,attempts:0,enteredCount:0,completions:0,bestWpm:0,averageWpm:0,averageAccuracy:0,minutes:0,lastAt:0,practicedChars:0,attemptedDates:new Set(),runs:[]} ]));
  const byFingerprint=new Map(passages.map(p=>[contentFingerprint(p.text),p.id]));
  const languages=new Map(passages.map(p=>[p.id,p.language]));
  function add(sessions=[]){
  for(const s of sessions){
    if(!s || !s.text || !['fa','en','de'].includes(s.language))continue;
    const ids=new Set(Array.isArray(s.sourceIds)?s.sourceIds:[]);
    if(s.textId)ids.add(s.textId);
    if(!ids.size && s.completionReason==='passage'){
      const match=byFingerprint.get(contentFingerprint(s.text));if(match)ids.add(match);
    }
    // Old composite decks did not store component IDs. Content matching is
    // restricted to full component inclusions, not loose substring matches.
    if(s.textId?.startsWith('deck-') && !s.sourceIds){
      for(const p of passages)if(p.language===s.language && String(p.text).length>=90 && s.text.includes(p.text))ids.add(p.id);
    }
    const graphemeOffsets=new Map();
    const toGrIndex=offset=>{
      const at=Math.max(0,Math.min(String(s.text).length,Number(offset)||0));
      if(!graphemeOffsets.has(at))graphemeOffsets.set(at,graphemes(String(s.text).slice(0,at),s.language).length);
      return graphemeOffsets.get(at);
    };
    for(const id of ids){
      const r=result.get(id);if(!r)continue;
      const part=(s.sourceParts||[]).find(p=>p.id===id);
      const start=part?toGrIndex(part.start):0,end=part?toGrIndex(part.end):toGrIndex(s.textLength||s.text.length);
      const covered=Math.max(0,Math.min(finite(s.completedChars),end)-start);
      if(part && !covered)continue;
      const full=s.completionReason==='time-trial'?false:part?covered>=end-start:s.completionReason==='passage';
      r.attempts++;if(full)r.completions++; // Section completion is valid even if the overall sprint stopped later.
      r.practicedChars+=covered;
      const duration=finite(s.activeDurationMs||s.summary?.durationMs);
      r.minutes+=duration/60000*(covered/Math.max(1,finite(s.completedChars)));
      const wpm=s.summary?.reliable!==false?finite(s.summary?.wpm):0;
      const acc=finite(s.summary?.accuracy);
      if(wpm>0){r.averageWpm+=wpm;r.bestWpm=Math.max(r.bestWpm,wpm);}
      r.averageAccuracy+=acc;
      const at=finite(s.endedAt||s.startedAt);r.lastAt=Math.max(r.lastAt,at);
      if(at)r.attemptedDates.add(new Date(at).toISOString().slice(0,10));
      const trial=s.timeTrial?timeTrialResult(s):null;
      r.runs.push({at,wpm,accuracy:acc,full,covered,trial:trial?{mode:trial.mode,score:trial.score,completion:trial.completion,succeeded:trial.succeeded}:null});
    }
  }
  }
  function finish(seenState={}){
  // Only verified completion exposures count as completed history.
  // Unfinished work remains visible through the resumable checkpoint, not the cooldown.
  for(const [bucketKey,bucket] of Object.entries(seenState||{})){
    const language=bucketKey.replace(/^deck:/,'');
    for(const entry of bucket?.history||[]){
      if(entry.completed!==true)continue; // The old `committed` flag meant first key, not completion.
      const r=result.get(entry.id);
      if(!r||languages.get(entry.id)!==language)continue;
      r.enteredCount++;
      r.lastAt=Math.max(r.lastAt,finite(entry.at));
    }
  }
  for(const r of result.values()){
    r.started=Math.max(r.attempts,r.enteredCount);
    if(r.attempts){r.averageWpm/=r.attempts;r.averageAccuracy/=r.attempts;}
    r.uniqueDays=r.attemptedDates.size;delete r.attemptedDates;
    r.runs.sort((a,b)=>b.at-a.at);r.runs=r.runs.slice(0,15);
  }
  return result;
  }
  return {add,finish};
}
export function perPassageHistory(passages,sessions=[],seenState={}){const a=createPassageHistory(passages);a.add(sessions);return a.finish(seenState);}

/** Stable ordering without mutating the original collection; history is optional. */
export function orderLibrary(items,history,order='default',language='en'){
  if(order==='default')return items;
  const collator=new Intl.Collator(language,{numeric:true,sensitivity:'base'});
  const value=t=>history.get(t.id)||{};
  return [...items].sort((a,b)=>{
    let delta=0;
    if(order==='recent')delta=(value(b).lastAt||0)-(value(a).lastAt||0);
    if(order==='least')delta=(value(a).completions||0)-(value(b).completions||0)||(value(a).lastAt||0)-(value(b).lastAt||0);
    if(order==='shortest')delta=a.text.length-b.text.length;
    return delta||collator.compare(a.title||'',b.title||'')||String(a.id).localeCompare(String(b.id));
  });
}
