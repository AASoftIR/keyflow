// Compact projections never include raw typed content, event arrays or intervals.
import {aggregateSessions,calculateSessionSummary} from './stats.js';
export const STATS_PAGE_SIZE=48;
export function sessionProjection(s){
  const {id,startedAt,endedAt,language,title,level,practiceMode,timeTrial,challenge,strictAccuracy,sprintSeconds,pausePolicy,completionReason,keyStats,pairStats,inputDelay}=s;
  return {id,startedAt,endedAt,language,title,level,practiceMode,timeTrial,challenge:challenge?{track:challenge.track}:null,strictAccuracy,sprintSeconds,pausePolicy,completionReason,keyStats,pairStats,inputDelay,summary:s.summary?.reliable!==undefined?s.summary:calculateSessionSummary(s)};
}
export function cohortKey(s){
  const deadline=s.timeTrial?`${s.timeTrial.mode||'trial'}:${s.timeTrial.allowanceMs||0}ms`:s.sprintSeconds?`sprint:${s.sprintSeconds}s`:s.completionReason==='sprint'?'legacy-sprint:unknown':'untimed';
  return [s.language,s.practiceMode||'text',s.level||'unknown',deadline,s.strictAccuracy?'strict':'free',s.pausePolicy||'legacy',s.challenge?.track||'ordinary'].join(' · ');
}
export function statsPage(rows,requested=''){
  const cohorts=[...new Set(rows.slice().reverse().map(cohortKey))];
  const cohort=cohorts.includes(requested)?requested:cohorts[0]||'';
  const comparable=rows.filter(s=>cohortKey(s)===cohort);
  return {cohorts,cohort,comparable,agg:aggregateSessions(comparable),en:aggregateSessions(comparable,'en'),fa:aggregateSessions(comparable,'fa')};
}
