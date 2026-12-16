import {READING_SPACING,normalizeReadingSpacing,wordLens,normalizePracticeProfiles,normalizePracticeProfile,arrangeReadingWorkspace} from './ui/reading-workspace.js';
import {installNavigationLens} from './ui/liquid-navigation.js';
import {PRACTICE_QUEUE_KEY,planPracticeQueue,advancePracticeQueue,errorTargets,targetDrill} from './next/training-queue.js';
import {BATCH_KEY,newBatch,recoverBatch,retryableItems,validateDraft,runBatch,failureAdvice,importExternalBatch,exportBatchDrafts} from './ai/batch-queue.js';
import {FONT_PRESETS,fontFamily,importLocalFont,restoreLocalFont} from './core/local-fonts.js';
import {batchPrompt,parseBatch,validateBatchItem,estimateDifficulty} from './ai/batch.js';
import {sessionProjection} from './core/stats-page.js';
import {STATS_PAGE_SIZE,statsPage} from './core/stats-page.js';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
import { BUILTIN_TEXTS, TOPICS } from './data/builtin-texts.js';
import { loadSettings, saveSettings, getSessions, getRecentSessions, getSessionById, saveSession, getCustomTexts, saveText, deleteText, loadProviderConfig, saveProviderConfig, clearProviderKey, loadProgression, saveProgression } from './core/storage.js';
import { sanitizePracticeText, cleanImportedText, normalizeForComparison, graphemes } from './core/normalization.js';
import { KeyboardMapper, LAYOUTS, formatChord, fingerForCode } from './core/layouts.js';
import { printablePracticeKey, TypingEngine } from './core/typing-engine.js';
import { aggregateSessions, buildAdaptiveText, fatigueCurve } from './core/stats.js';
import { pickFreshText, pickFreshPassage, blendBoundedPassages, targetCharacters, deckAvailability, commitSessionCompletions, reconcileFirstKeyHistory } from './core/shuffle-bag.js';
import { validatePracticeContent } from './core/content-validator.js';
import { PROVIDERS, listProviderModels, pickRecommendedModel, testAiTransport, fallbackModels, providerChat, classifyAiFailure } from './ai/providers.js';
import { generatePracticeText, buildPortablePrompt } from './ai/generator.js';
import { getModelHealth, recordModelHealth, preferHealthyFallbacks, resetModelHealth } from './ai/model-health.js';
import { parseGeneratedJson } from './core/content-validator.js';
import { getCredential, setCredential, removeCredential, credentialStorageMode } from './core/credentials.js';
import { perPassageHistory,createPassageHistory,orderLibrary } from './core/library-analytics.js';
import { stageEvidence, nextEarnedStage } from './core/mastery.js';
import { warmAudioLater, applyAudioSettings, playFeedback, testAudio, getAudioStatus, primeAudioFromGesture, configureFeedbackCues } from './audio/audio.js';
import { localVoices, voiceStatus, configureVoiceCoach, announceVoice, stopVoiceCoach } from './audio/voice-coach.js';
import { KeyboardView } from './ui/keyboard.js';
import { normalizeStudioSettings, effectiveMotion, estimatedPracticeMinutes, studioPreset, practiceProgress } from './ui/studio.js';
import { drawLineChart, drawBars } from './ui/charts.js';
import { profileForLanguage, rankForXp, rankProgress, updateProgression, recommendedDifficulty, curriculumFor } from './core/progression.js';
import { paceGhost, mistakeMicroscope, errorTimeline, compareSession, dailyQuests } from './core/insights.js';
import { segmentForCursor, typingFontScale } from './core/viewport.js';
import { normalizeSprintSeconds,timeRemaining,milestoneSummary,wordBoundaries,wordHorizon,recommendRecovery,bookmarkKey,boundedBookmarks } from './core/practice-lab.js';
import {makeTimeTrialPlan,normalizeTimeTrialMode,timeTrialRemaining,timeTrialResult} from './core/time-trial.js';
import {buildReplayTimeline,replayAt,formatReplayTime} from './core/replay-timeline.js';
import {profileFrames} from './core/frame-profiler.js';
import { getSeenState,saveJson,loadJson,mergeBackupRecords } from './core/storage.js';
import {recordReview,dueReviews,completedSourceIds} from './next/review.js';
import {buildPersonalGhost,personalGhostAt,findPersonalBest} from './next/ghost.js';
import {errorDNA,repairDrill} from './next/forensics.js';
import {FatigueRadar} from './next/fatigue.js';
import {CODE_WORKOUTS,codeWorkout} from './next/code-fluency.js';
import {beginCircuit,advanceCircuit,circuitNextPassage} from './next/circuit.js';
import {createBackup,validateBackup,VAULT_STORAGE_KEYS} from './next/vault.js';
import {makeCheckpoint,validCheckpoint,CHECKPOINT_KEY} from './next/checkpoint.js';
import {ARENA_TRACKS,dailyChallenge,makeChallenge,encodeChallenge,decodeChallenge,challengePassage,arenaPlan,arenaResult,arenaRecords} from './next/arena.js';
import {skillPassport} from './next/passport.js';
import {resultCardSvg} from './next/result-card.js';
import {getPendingAiDraft,stagePendingAiDraft,discardPendingAiDraft,clearPendingAiDraftOnCompletion,persistAiDraft} from './core/ai-drafts.js';

let settings=loadSettings();
let progression=loadProgression();
let route='practice';
let routeSerial=0;
let cleanup=()=>{};
const activeDifficulty=language=>Math.max(1,Math.min(5,Number(settings.manualDifficultyByLanguage?.[language]??settings.stageByLanguage?.[language])||3));
const difficultyName=level=>({1:'Beginner',2:'Easy',3:'Medium',4:'Hard',5:'Expert'})[Number(level)]||'Medium';
let practiceState={level:activeDifficulty(settings.language),mode:'text',currentText:null};
let progressFilter=settings.language;
let statsOffset=0,statsCohort='',statsJob=0;
let statsWorker=null;
let libraryWorker=null,libraryJob=0;
let localMusic=null,musicUrl=null;
let generatedDraft=null;
let smartQueue=loadJson(PRACTICE_QUEUE_KEY,null);
let circuitState=loadJson('keyflow.circuit',null);
let calibrationTimer=0;
let customTextCache=null;
let runtimeInfo={rendererMode:'browser',appliedEnv:[],distro:'',desktop:'',session:'',gpuVendors:[],startupLog:'',mediaFrameworkBundled:false,gstreamerReady:false,gstreamerPluginPath:'',gstreamerScanner:''};
const view=document.querySelector('#view');
const contextLabel=document.querySelector('#window-context');
const modalLayer=document.querySelector('#modal-layer');
const toastLayer=document.querySelector('#toast-layer');
const updateNavigationLens=installNavigationLens(document.querySelector('.sidebar'));

const esc=value=>String(value??'').replace(/[&<>'"]/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[ch]));
const fmt1=n=>Number.isFinite(Number(n))?Number(n).toFixed(1):'0.0';
const minutesLabel=ms=>{const m=Math.round((ms||0)/60000);return m>=60?`${Math.floor(m/60)}h ${m%60}m`:`${m}m`;};
const localDateKey=value=>{const d=value instanceof Date?value:new Date(value);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
const langName=lang=>({fa:'فارسی',en:'English',de:'Deutsch'})[lang]||lang;
const currentLayoutId=lang=>LAYOUTS[settings.layoutByLanguage[lang]]?settings.layoutByLanguage[lang]:lang==='fa'?settings.persianLayout:lang==='de'?'de-standard':settings.englishLayout;
const currentCalibration=lang=>settings.calibration[currentLayoutId(lang)] ||= {};
const getCustomTextsCached=async()=>{if(customTextCache)return customTextCache;customTextCache=getCustomTexts().then(rows=>{customTextCache=rows;return rows;}).catch(error=>{customTextCache=null;console.warn('Local text library temporarily unavailable:',error);return [];});return customTextCache;};
const invalidateCustomTextCache=()=>{customTextCache=null;};
const frameProbeKey='keyflow.frame-probes';
const readFrameProbes=()=>{
  const rows=loadJson(frameProbeKey,[]);
  return Array.isArray(rows)?rows.filter(r=>r&&Number.isFinite(r.at)&&Number.isFinite(r.p95Ms)&&Number.isFinite(r.fps)).slice(-12):[];
};
const recordFrameProbe=(result,context)=>{
  if(result.reason!=='complete')return;
  saveJson(frameProbeKey,[...readFrameProbes().slice(-11),{
    at:Date.now(),context,fps:result.fps,p95Ms:result.p95Ms,
    worstMs:result.worstMs,longFrames:result.longFrames,quality:result.quality
  }]);
};

function toast(message,type='normal',timeout=2800){
  const el=document.createElement('div');el.className=`toast ${type==='error'?'bad':type==='success'?'good':''}`;
  el.setAttribute('role','status');el.textContent=message;toastLayer.append(el);
  setTimeout(()=>el.remove(),timeout);
}
let modalReturnFocus=null;
let modalKeydown=null;
let modalCleanup=()=>{};
function closeModal(){
  modalCleanup();modalCleanup=()=>{};
  if(modalKeydown)document.removeEventListener('keydown',modalKeydown,true);
  modalKeydown=null;modalLayer.replaceChildren();
  const target=modalReturnFocus;modalReturnFocus=null;
  if(target?.isConnected)target.focus({preventScroll:true});
}
function openModal(html,onReady){
  modalCleanup();modalCleanup=()=>{};
  if(!modalLayer.querySelector('.modal'))modalReturnFocus=document.activeElement;
  if(modalKeydown)document.removeEventListener('keydown',modalKeydown,true);
  modalLayer.innerHTML=`<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true" aria-label="KeyFlow dialog" tabindex="-1"><button type="button" class="modal-close" aria-label="Close dialog" title="Close dialog">×</button>${html}</div></div>`;
  const modal=modalLayer.querySelector('.modal');
  modalLayer.querySelector('.modal-backdrop').addEventListener('mousedown',e=>{if(e.target===e.currentTarget)closeModal();});
  modal.querySelector('.modal-close').onclick=closeModal;
  modalKeydown=e=>{
    if(!modal.isConnected||e.isComposing||e.keyCode===229)return;
    if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();closeModal();return;}
    if(e.key!=='Tab')return;
    const available=[...modal.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter(el=>el.getClientRects().length>0);
    if(!available.length){e.preventDefault();modal.focus();return;}
    const first=available[0],last=available.at(-1);
    if(e.shiftKey&&(document.activeElement===first||document.activeElement===modal)){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&(document.activeElement===last||document.activeElement===modal)){e.preventDefault();first.focus();}
  };
  document.addEventListener('keydown',modalKeydown,true);
  onReady?.(modal);
  queueMicrotask(()=>{if(modal.isConnected&&!modal.contains(document.activeElement)){const target=modal.querySelector('[autofocus],input,select,textarea,button:not(.modal-close)')||modal;target.focus({preventScroll:true});}});
}
function persistSettings(){saveSettings(settings);applyAppearance();}
function scheduleCalibrationSave(){clearTimeout(calibrationTimer);calibrationTimer=setTimeout(()=>saveSettings(settings),900);}
function applyAppearance(){
  document.body.classList.toggle('focus-mode',!!settings.focusMode);
  document.body.classList.toggle('zen-practice',!!settings.zenPractice && route==='practice');
  document.body.classList.toggle('perf-ultra',settings.performanceMode==='ultra');
  document.body.classList.toggle('compact-density',settings.density==='compact');
  document.body.classList.toggle('keyboard-hidden',settings.showKeyboard===false);
  document.body.dataset.theme=settings.theme||'amber';
  const studio=normalizeStudioSettings(settings);
  document.body.dataset.visual=studio.visualStyle;
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches||false;
  document.body.dataset.motion=effectiveMotion({...studio,reduceMotion:settings.reduceMotion,performanceMode:settings.performanceMode,prefersReducedMotion:reduced});
  document.body.dataset.caret=settings.caretStyle||'underline';
  document.documentElement.style.setProperty('--practice-max',`${settings.practiceWidth||1250}px`);
  document.body.classList.toggle('renderer-safe',String(runtimeInfo.rendererMode||'').includes('safe'));
  document.documentElement.style.setProperty('--motion',document.body.dataset.motion==='none'?'0':'1');
  document.querySelector('#language-quick').textContent=({fa:'فا',en:'EN',de:'DE'})[settings.language];
  document.documentElement.lang=settings.interfaceLanguage;
  const navLabels={en:['Practice','Progress','Library','AI Studio','Lab','Arena','Settings'],fa:['تمرین','آمار','کتابخانه','هوش مصنوعی','آزمایشگاه','رقابت','تنظیمات'],de:['Übung','Fortschritt','Bibliothek','KI-Studio','Labor','Arena','Einstellungen']}[settings.interfaceLanguage]||[];
  document.querySelectorAll('.nav-button small').forEach((el,i)=>{if(navLabels[i]){el.textContent=navLabels[i];el.closest('button').setAttribute('aria-label',navLabels[i]);el.closest('button').title=navLabels[i];}});
  document.documentElement.style.setProperty('--practice-font',fontFamily(settings.language,settings.fontsByLanguage[settings.language]));
  document.documentElement.style.setProperty('--reading-line-height',String(READING_SPACING[normalizeReadingSpacing(settings.readingSpacingByLanguage[settings.language])]));
  for(const [key,css] of Object.entries({text:'--user-text-color',correct:'--user-correct-color',error:'--user-error-color',caret:'--user-caret-color'})){const value=settings.colorOverrides[key];if(/^#[0-9a-f]{6}$/i.test(value||''))document.documentElement.style.setProperty(css,value);else document.documentElement.style.removeProperty(css);}
  configureFeedbackCues({correct:settings.soundCorrect,error:settings.soundError,complete:settings.soundComplete});updateNavigationLens();
}
function layoutMapper(lang){
  const profileId=currentLayoutId(lang);
  return new KeyboardMapper({profileId,calibration:currentCalibration(lang),onLearn:(ch,record)=>{
    if(ch&&record) settings.calibration[profileId][ch]=record;
    scheduleCalibrationSave();
  }});
}

async function loadRuntimeInfo(){
  if(!window.__TAURI_INTERNALS__) return;
  try{ runtimeInfo=await invoke('runtime_info'); }catch(error){ console.warn('Runtime diagnostics unavailable:',error); }
  applyAppearance();
}

async function setupWindowButtons(){
  if(!window.__TAURI_INTERNALS__) {
    document.querySelector('.window-actions').style.opacity='.35';
    document.querySelectorAll('[data-resize]').forEach(el=>el.style.display='none');
    return;
  }
  const win=getCurrentWindow();
  document.querySelector('#win-min').onclick=()=>win.minimize();
  document.querySelector('#win-max').onclick=()=>win.toggleMaximize();
  document.querySelector('#win-close').onclick=()=>win.close();

  // data-tauri-drag-region remains as the native fast path, but this explicit
  // fallback makes moving the undecorated window reliable across Linux WMs.
  const titlebar=document.querySelector('.titlebar');
  titlebar.addEventListener('mousedown',e=>{
    if(e.button!==0 || e.target.closest('button,input,select,textarea,a')) return;
    if(e.detail===2){ win.toggleMaximize().catch(()=>{}); return; }
    win.startDragging().catch(()=>{});
  });

  // Without OS decorations some Linux compositors expose no native border to
  // grab. Eight tiny hit-zones call Tauri's supported resize-drag API instead.
  document.querySelectorAll('[data-resize]').forEach(grip=>{
    grip.addEventListener('mousedown',e=>{
      if(e.button!==0) return;
      e.preventDefault();
      e.stopPropagation();
      win.startResizeDragging(grip.dataset.resize).catch(()=>{});
    });
  });
}

async function routeTo(next,opts={}){
  // Dismiss completion/loading modals before switching routes, including slow DB saves.
  closeModal();
  const serial=++routeSerial;
  if(statsWorker){statsWorker.terminate();statsWorker=null;}
  if(libraryWorker){libraryWorker.terminate();libraryWorker=null;}libraryJob++;
  cleanup?.(); cleanup=()=>{};
  route=next;
  document.querySelectorAll('[data-route]').forEach(b=>{const active=b.dataset.route===next;b.classList.toggle('active',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  document.body.dataset.page=next;updateNavigationLens();
  const labels={practice:'Practice',progress:'Progress',library:'Text library',ai:'AI studio',lab:'Training lab',arena:'Arena',settings:'Settings'};
  contextLabel.textContent=labels[next]||next;
  view.scrollTop=0;
  // Render a visible, responsive shell BEFORE awaiting local history/database.
  // KDE/WebKitGTK can need time to open IndexedDB after app launch; leaving
  // the previous practice screen in place made this look like a UI freeze.
  if(next==='practice' && (opts.fresh || !opts.text)){
    view.innerHTML='<div class="practice-loading" role="status" aria-live="polite"><strong>Preparing practice…</strong><span>Loading your passage without blocking input.</span></div>';
  }
  let dispose;
  if(next==='practice') dispose=await renderPractice(opts,serial);
  else if(next==='progress') dispose=await renderProgress(serial);
  else if(next==='library') dispose=await renderLibrary(serial);
  else if(next==='ai') dispose=await renderAi(serial);
  else if(next==='lab') dispose=await renderLab(serial);
  else if(next==='arena') dispose=await renderArena(serial,opts);
  else dispose=await renderSettings();
  if(serial!==routeSerial){dispose?.();return;}
  cleanup=dispose||(()=>{});
  if(!document.activeElement?.dataset.practiceInput)view.focus({preventScroll:true});
}

async function selectPracticeText({language=settings.language,level=practiceState.level,mode=practiceState.mode,fastStart=false,allowRepeats=false}={}){
  // Cold-start recovery: never lose an AI passage just because the user opened
  // Practice Now, did not type, and restarted. Only actual completion consumes it.
  if(fastStart && mode==='text'){
    const pending=getPendingAiDraft();
    if(pending?.language===language)return {...pending,restoredPending:true};
  }
  // Cold launch must not wait for an IndexedDB open/upgrade. Built-in material
  // is already available synchronously; user texts join the deck later.
  const custom=fastStart?[]:await getCustomTextsCached();
  const pool=[...BUILTIN_TEXTS,...custom];
  const target=targetCharacters(level,settings.sessionLength);
  if(mode==='weak'){
    const aggregate=aggregateSessions(await getRecentSessions({language,limit:140}),language);
    return {id:`adaptive-${Date.now()}`,language,level,title:language==='fa'?'تمرین تطبیقی ضعف‌ها':'Adaptive weakness drill',source:'adaptive',tags:['adaptive'],text:buildAdaptiveText(aggregate,language,target)};
  }
  if(mode==='rhythm'){
    const aggregate=aggregateSessions(await getRecentSessions({language,limit:140}),language);
    return makeRhythmText(aggregate,language,level,target);
  }
  const tag=mode==='punctuation'?(language==='fa'?'نشانه':'punctuation'):mode==='numbers'?(language==='fa'?'اعداد':'numbers'):null;
  if(tag){
    const focused=pickFreshPassage(pool,{language,level,recentWindow:settings.recentWindow,cooldownDays:settings.freshnessDays,
      lengthMode:settings.sessionLength,targetChars:target,tag,allowRepeats,record:false});
    if(!focused)return null; // A requested specialist drill must not silently become ordinary prose.
    if(focused.text.length>=Math.ceil(target*.88))return focused;
    const remaining=Math.max(180,target-focused.text.length-2);
    const rest=pickFreshPassage(pool,{language,level,recentWindow:settings.recentWindow,cooldownDays:settings.freshnessDays,
      lengthMode:settings.sessionLength,targetChars:remaining,excludeIds:focused.sourceIds||[focused.id],allowRepeats,record:false});
    if(!rest)return focused;
    return blendBoundedPassages(focused,rest,{targetChars:target,language})||focused;
  }

  let picked=pickFreshPassage(pool,{language,level,recentWindow:settings.recentWindow,cooldownDays:settings.freshnessDays,lengthMode:settings.sessionLength,targetChars:target,allowRepeats,record:false});
  // The fast-start deck uses bundled texts to avoid IndexedDB startup delays.
  // When its fresh pool is empty, expand to personal/AI texts instead of
  // silently returning to an older bundled paragraph.
  if(!picked && fastStart){
    const extra=await getCustomTextsCached();
    if(extra.length)picked=pickFreshPassage([...BUILTIN_TEXTS,...extra],{language,level,recentWindow:settings.recentWindow,cooldownDays:settings.freshnessDays,lengthMode:settings.sessionLength,targetChars:target,allowRepeats,record:false});
  }
  if(!picked && !allowRepeats){
    try{
      const sessions=await getRecentSessions({language,limit:2500});
      const repaired=reconcileFirstKeyHistory(sessions,[...pool,...(fastStart?await getCustomTextsCached():[])],language);
      if(repaired.changed){
        const expanded=fastStart?[...BUILTIN_TEXTS,...await getCustomTextsCached()]:pool;
        picked=pickFreshPassage(expanded,{language,level,cooldownDays:settings.freshnessDays,lengthMode:settings.sessionLength,targetChars:target,record:false});
        if(repaired.restored>0)toast(`Recovered ${repaired.restored} texts that were shown but not practiced.`, 'success',6000);
      }
    }catch(error){console.warn('Legacy text usage reconciliation unavailable:',error);}
  }
  if(!picked && !allowRepeats && mode==='text'){
    const pending=getPendingAiDraft();
    if(pending?.language===language)return {...pending,restoredPending:true};
  }
  return picked;
}

function makeRhythmText(aggregate,language,level,length=650){
  const weak=aggregate.weakPairs.slice(0,7).map(x=>x.pair).filter(Boolean);
  if(language==='fa'){
    const core=weak.length?weak.join('، '):'تا، را، من، که، در';
    const parts=[`${core}. ریتم را ثابت نگه دار و بین واژه‌ها مکث اضافه نکن.`,`هر حرکت را سبک و کوتاه انجام بده و پس از هر کلید انگشت را به جای طبیعی خود برگردان.`,`اگر یک گذار دشوار شد، سرعت را کمی کم کن اما ضرباهنگ را نشکن. ${core}.`,`هدف این بخش سرعت لحظه‌ای نیست؛ هدف ساختن حرکت یکنواختی است که در متن طولانی هم باقی بماند.`];
    let text='';let i=0;while(text.length<length){text+=(text?' ':'')+parts[i++%parts.length];}
    return {id:`rhythm-${Date.now()}`,language,level,title:'ریتم و گذار',source:'adaptive',tags:['rhythm'],text:text.slice(0,length).trim()};
  }
  const core=weak.length?weak.join(', '):'th, he, in, er, an';
  const parts=[`${core}. Keep the beat even and do not rush the spaces.`,`Make every movement light, short, and repeatable. Let each finger return naturally before the next transition.`,`When a pair feels awkward, slow it down without breaking the beat, then place it back into normal words: ${core}.`,`The goal is not one fast burst; it is a rhythm that survives a longer passage.`];
  let text='';let i=0;while(text.length<length){text+=(text?' ':'')+parts[i++%parts.length];}
  return {id:`rhythm-${Date.now()}`,language,level,title:'Rhythm transitions',source:'adaptive',tags:['rhythm'],text:text.slice(0,length).trim()};
}

function makeRecoveryText(session){
  const aggregate=aggregateSessions([session],session.language);
  return {
    id:`recovery-${session.id}`,
    language:session.language,
    level:practiceState.level,
    title:session.language==='fa'?'مرور خطاهای همین تمرین':'Retry this session’s weak moves',
    source:'recovery',
    tags:['recovery','adaptive'],
    text:buildAdaptiveText(aggregate,session.language,300)
  };
}

function coachRecommendation(aggregate,target){
  if(!aggregate.sessions) return {title:'Build a baseline',text:'Complete two or three normal sessions first. Keyflow will then choose drills from your real errors and timing.',action:'Start baseline',mode:'text'};
  if(aggregate.inputDelayP95>35) return {title:'Fix responsiveness first',text:`Your recent UI input p95 is about ${Math.round(aggregate.inputDelayP95)} ms. Use Ultra latency mode and the renderer diagnostics before judging finger speed.`,action:'Open settings',route:'settings'};
  if(aggregate.accuracy<92) return {title:'Accuracy block',text:'Speed is currently less important than clean keystrokes. Use strict mode or an adaptive weakness drill for one short session.',action:'Train weak keys',mode:'weak'};
  if(aggregate.averageConsistency<70) return {title:'Rhythm block',text:'Your accuracy is usable, but timing varies. A rhythm session should improve movement transitions more than another random story.',action:'Start rhythm',mode:'rhythm'};
  if(aggregate.weakPairs[0]?.errorRate>8) return {title:'Transition block',text:`The pair “${aggregate.weakPairs[0].pair}” is a stronger signal than a single weak letter. Train transitions next.`,action:'Train transitions',mode:'weak'};
  if(aggregate.recentAverageWpm<target*.85) return {title:'Controlled speed block',text:'Accuracy and rhythm are stable enough to push pace. Stay near your target without sacrificing clean input.',action:'Practice pace',mode:'text'};
  return {title:'Raise difficulty',text:'Recent speed, accuracy, and consistency are healthy. Move up one content level or choose punctuation/numbers for a harder motor pattern.',action:'New harder text',mode:'text',harder:true};
}

function saveCircuit(value){circuitState=value;saveJson('keyflow.circuit',value);}
async function launchCircuit(){
  let passage=await selectPracticeText({allowRepeats:true,mode:'text'});
  if(!passage){toast('Add a practice passage first.','error');return;}
  saveCircuit(beginCircuit(passage));
  routeTo('practice',{text:circuitNextPassage(circuitState),mode:'text'});
}
async function continueSmartQueue(){
  if(!smartQueue||smartQueue.index>=smartQueue.ids.length){toast('Practice queue complete.','success');return;}
  const id=smartQueue.ids[smartQueue.index];const catalog=[...BUILTIN_TEXTS,...await getCustomTextsCached(),...boundedBookmarks(loadJson('keyflow.saved-passages',[])).map((x,i)=>({...x,id:`saved-${x.key||i}`,source:'saved',level:x.level||3}))];
  const item=catalog.find(t=>t.id===id);if(!item){toast('Queued passage was removed. Rebuild the queue in Library.','error');return;}routeTo('practice',{text:item,mode:'text',fromQueue:true});
}
function openQueueBuilder(all,history){
  openModal(`<div class="eyebrow">Smart practice queue</div><h2>Build your next session</h2><p class="muted">Never changes your language or difficulty without your selection. Least-practiced matches first.</p><div class="field-row two"><label class="field">Language<select id="queue-lang" class="select"><option value="en">English</option><option value="fa">فارسی</option><option value="de">Deutsch</option></select></label><label class="field">Difficulty<select id="queue-level" class="select"><option value="all">Any</option>${[1,2,3,4,5].map(i=>`<option value="${i}">${difficultyName(i)}</option>`).join('')}</select></label><label class="field">Length<select id="queue-length" class="select"><option value="any">Any</option><option value="short">Short · up to 620</option><option value="medium">Medium · 621–1050</option><option value="long">Long · 1051–2400</option><option value="endurance">Endurance · over 2400</option></select></label><label class="field">Passages<input id="queue-count" type="number" min="1" max="10" value="3" class="input"></label></div><label class="field">Topics / title / tags (semicolon separated)<input id="queue-topic" class="input"></label><div id="queue-preview" class="data-list"></div><div class="head-actions"><button class="btn primary" id="queue-start">Start this queue</button></div>`,modal=>{
    modal.querySelector('#queue-lang').value=settings.language;let planned=[];
    const update=()=>{planned=planPracticeQueue(all,{language:modal.querySelector('#queue-lang').value,level:modal.querySelector('#queue-level').value,length:modal.querySelector('#queue-length').value,topic:modal.querySelector('#queue-topic').value,count:modal.querySelector('#queue-count').value,history});modal.querySelector('#queue-preview').innerHTML=planned.map(t=>`<div class="data-row"><strong dir="auto">${esc(t.title)}</strong><span>${t.text.length} chars · ${difficultyName(t.level)}</span></div>`).join('')||'<p>No exact matches. Adjust filters.</p>';modal.querySelector('#queue-start').disabled=!planned.length;};
    modal.querySelectorAll('input,select').forEach(el=>el.onchange=update);update();modal.querySelector('#queue-start').onclick=()=>{if(smartQueue&&smartQueue.index<smartQueue.ids.length&&!confirm('Replace the existing practice queue?'))return;smartQueue={ids:planned.map(t=>t.id),index:0};if(!saveJson(PRACTICE_QUEUE_KEY,smartQueue)){toast('Could not save queue.','error');return;}closeModal();continueSmartQueue();};
  });
}
function openTargetMap(aggregate,language){
  const targets=errorTargets(aggregate);openModal(`<div class="eyebrow">Measured error map</div><h2>Train a specific key or transition</h2><p class="muted">Only keys and pairs with recorded mistakes. Latency is observed; finger suggestions come from the selected layout, not a measurement of your fingers.</p><div class="data-list">${targets.map((x,i)=>`<div class="data-row"><strong dir="auto">${esc(printablePracticeKey(x.target))}</strong><span>${x.errors}/${x.hits} errors · ${Math.round(x.errorRate)}% · ${Math.round(x.avgLatency)} ms</span><button class="btn small-btn" data-target-drill="${i}">Train</button></div>`).join('')||'<p>No measured mistakes in this history page.</p>'}</div>`,modal=>modal.querySelectorAll('[data-target-drill]').forEach(b=>b.onclick=async()=>{const x=targets[Number(b.dataset.targetDrill)];const pool=[...BUILTIN_TEXTS,...await getCustomTextsCached()];const raw=targetDrill(x.target,pool,language);if(!raw)return;const text=sanitizePracticeText(raw,{language,allowDiacritics:settings.allowPersianDiacritics});if(!text||validatePracticeContent(text,{language,layoutId:currentLayoutId(language),calibration:currentCalibration(language),allowDiacritics:settings.allowPersianDiacritics,minLength:1,maxLength:4000}).issues.some(issue=>issue!=='The text contains a suspicious repeated phrase.')){toast('This target cannot be mapped safely with the current keyboard.','error');return;}closeModal();routeTo('practice',{text:{id:`target-${Date.now()}`,title:`Repair · ${x.target}`,source:'adaptive',language,level:activeDifficulty(language),text},mode:'weak'});}));
}
function openDNA(sessions,language=settings.language){
  const dna=errorDNA(sessions,{language});
  openModal(`<div class="eyebrow">Error DNA · actual keystrokes</div><h2>Your confusion fingerprint</h2><p class="muted">Wrong key pairs are tracked separately from slow-but-correct keys. Repeated problems are more useful than a single mistake.</p><h3>Wrong key → expected key</h3><div class="data-list">${dna.confusions.map(x=>`<div class="data-row"><strong dir="auto">${esc(x.actual===' '?'␠':x.actual||'—')} → ${esc(x.expected===' '?'␠':x.expected)}</strong><span>${x.count} mistakes</span></div>`).join('')||'<p class="muted">No incorrect keystrokes recorded.</p>'}</div><h3>Slow keys (3+ observations)</h3><div class="data-list">${dna.slowKeys.slice(0,8).map(x=>`<div class="data-row"><strong dir="auto">${esc(x.key)}</strong><span>${x.averageMs} ms average</span><span>${x.count} samples</span></div>`).join('')||'<p class="muted">Type more sessions for reliable timings.</p>'}</div><div class="head-actions"><button class="btn primary" id="dna-train" ${repairDrill(dna,language)?'':'disabled'}>Train real trouble words</button></div>`,modal=>{
    modal.querySelector('#dna-train').onclick=()=>{const text=repairDrill(dna,language);if(text){closeModal();routeTo('practice',{text:{id:`dna-${Date.now()}`,title:'Error DNA · repair',language,level:3,text,source:'dna'}});}};
  });
}
async function openVault(){
  openModal(`<div class="eyebrow">Data Vault · offline</div><h2>Own your progress</h2><p>Export practice history, custom passages, bookmarks, progression and review schedule. Native wallet API keys and proxy credentials are deliberately excluded.</p><div class="head-actions"><label class="field"><span><input id="vault-raw" type="checkbox"> Include personal passages, raw typing events and checkpoint text in full backup</span></label><button id="vault-export" class="btn primary">Export full backup</button><button id="vault-import" class="btn">Import + merge backup</button><input id="vault-file" type="file" accept=".json,application/json" hidden></div><div id="vault-state" class="status-line" role="status"></div><p class="muted small">Import merges by record ID without deleting current data. Settings and local progress are only replaced with your confirmation.</p>`,modal=>{
    const status=modal.querySelector('#vault-state');
    modal.querySelector('#vault-export').onclick=async()=>{
      status.textContent='Preparing local backup…';
      try{
        const raw=modal.querySelector('#vault-raw').checked;
        const [sessions,texts]=await Promise.all([getSessions(),raw?getCustomTextsCached():Promise.resolve([])]);
        if(!raw){exportSessions(sessions);status.textContent='Exported summary only. Check the raw-data option for a restorable full backup.';return;}
        const local=Object.fromEntries(VAULT_STORAGE_KEYS.map(k=>[k,loadJson(k,null)]));
        const backup=createBackup({settings,sessions,texts,local});
        const blob=new Blob([JSON.stringify(backup)],{type:'application/json'});
        const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`keyflow-vault-${localDateKey(Date.now())}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),15000);
        status.textContent=`Exported ${sessions.length} sessions and ${texts.length} personal passages (no API keys).`;
      }catch(error){status.textContent=`Export error: ${error.message}`;}
    };
    modal.querySelector('#vault-import').onclick=()=>modal.querySelector('#vault-file').click();
    modal.querySelector('#vault-file').onchange=async e=>{
      const file=e.target.files?.[0];if(!file)return;
      if(file.size>30*1024*1024){status.textContent='Backup is larger than the 30 MB safety limit.';return;}
      try{
        const data=validateBackup(JSON.parse(await file.text()));
        status.textContent=`Validated ${data.sessions.length} runs and ${data.texts.length} passages. Importing…`;
        const counts=await mergeBackupRecords(data.sessions,data.texts);
        invalidateCustomTextCache();
        if(confirm('Also restore the backed-up app preferences, spaced reviews, bookmarks and circuit? Existing data will be preserved where absent. API keys will stay unchanged.')){
          settings=loadSettings();Object.assign(settings,data.settings);persistSettings();
          for(const key of VAULT_STORAGE_KEYS)if(Object.hasOwn(data.preferences,key)&&data.preferences[key]!==null)saveJson(key,data.preferences[key]);
          progression=loadProgression();circuitState=loadJson('keyflow.circuit',null);
        }
        status.textContent=`Imported ${counts.sessions} new sessions and ${counts.texts} new passages. Existing records retained.`;
      }catch(error){status.textContent=`Import error: ${error.message}`;}
    };
  });
}

async function renderPractice(opts={},serial=routeSerial){
  if(opts.text){practiceState.currentText=opts.text;settings.language=opts.text.language||settings.language;if(opts.fromQueue||['ai','arena'].includes(opts.text.source))practiceState.level=Math.max(1,Math.min(5,Number(opts.text.level)||3));persistSettings();}
  if(opts.mode)practiceState.mode=opts.mode;else if(opts.text)practiceState.mode='text';
  if(!practiceState.currentText||practiceState.currentText.language!==settings.language||opts.fresh){
    practiceState.level=activeDifficulty(settings.language);
    const picked=await selectPracticeText({fastStart:!!opts.fastStart,allowRepeats:!!opts.allowRepeats});
    if(serial!==routeSerial)return;
    practiceState.currentText=picked;
    if(picked?.source==='ai'){settings.language=picked.language;practiceState.level=Math.max(1,Math.min(5,Number(picked.level)||3));persistSettings();}
  }
  const original=practiceState.currentText;
  if(!original){
    const custom=await getCustomTextsCached();if(serial!==routeSerial)return;
    const available=deckAvailability([...BUILTIN_TEXTS,...custom],{language:settings.language,level:practiceState.level,cooldownDays:settings.freshnessDays});
    view.innerHTML=`<section class="panel fresh-empty" role="status"><div class="eyebrow">Fresh-only mode · ${settings.freshnessDays}-day protection</div><h2>You've practiced all available fresh material.</h2><p>${available.exact} fresh passages remain at this difficulty, out of ${available.fresh} across all difficulties. Keyflow will not silently mix levels or recycle yesterday's text. Add a new passage, generate one with AI, or explicitly choose a replay.</p><div class="head-actions"><button class="btn primary" id="new-ai-content">Generate new AI text</button><button class="btn" id="new-library-content">Import text</button><button class="btn ghost" id="allow-old-text">Replay an older passage</button><button class="btn" id="empty-arena">Play offline Arena</button></div></section>`;
    const pending=getPendingAiDraft();
    if(pending){
      const notice=document.createElement('div');notice.className='pending-ai-banner';
      notice.innerHTML=`<strong>Unfinished AI passage saved</strong><span>${esc(pending.title)} · ${langName(pending.language)} · never marked completed</span><button class="btn primary" id="recover-ai-empty">Practice saved AI passage</button>`;
      view.querySelector('.fresh-empty')?.prepend(notice);
      notice.querySelector('#recover-ai-empty').onclick=()=>routeTo('practice',{text:pending});
    }
    document.querySelector('#new-ai-content').onclick=()=>routeTo('ai');
    document.querySelector('#new-library-content').onclick=()=>routeTo('library');
    document.querySelector('#empty-arena').onclick=()=>routeTo('arena');
    document.querySelector('#allow-old-text').onclick=()=>routeTo('practice',{fresh:true,allowRepeats:true});
    return;
  }
  const text={...original,text:original.challenge?original.challenge.text:sanitizePracticeText(original.text,{language:settings.language,allowDiacritics:settings.allowPersianDiacritics})};
  if(text.freshHistorySaved===false)toast('Local storage is unavailable: anti-repeat history may not survive a restart.','error',7000);
  const mapper=layoutMapper(settings.language);
  const validation=validatePracticeContent(text.text,{language:settings.language,layoutId:currentLayoutId(settings.language),calibration:currentCalibration(settings.language),allowDiacritics:settings.allowPersianDiacritics,minLength:20});
  const dir=settings.language==='fa'?'rtl':'ltr';
  const targetWpm=settings.language==='fa'?settings.persianTargetWpm:settings.englishTargetWpm;
  const challenge=text.challenge||null;
  // Arena uses versioned, fixed rules. No global accuracy, length, sprint or
  // deadline settings are modified when entering or leaving a challenge.
  const timeTrial=challenge?arenaPlan(challenge):makeTimeTrialPlan(text.text,{language:settings.language,level:text.level||practiceState.level,mode:settings.timeTrialMode});
  const trialName=challenge?ARENA_TRACKS[challenge.track].label+' Arena':timeTrial?.mode==='pro'?'Professional':'Intermediate';
  const profile=profileForLanguage(progression,settings.language);const rankInfo=rankProgress(profile);
  view.innerHTML=`<div class="practice-wrap reading-workspace">
    <header class="workspace-heading"><div><span class="workspace-kicker">KEYFLOW / PRACTICE</span><h1>${settings.language==='fa'?'تمرین تایپ':settings.language==='de'?'Schreibtraining':'Typing practice'}</h1></div><div class="workspace-actions"><button id="workspace-type" class="btn ghost small-btn" aria-expanded="false" aria-controls="workspace-typography">Aa · Text appearance</button><button id="workspace-profiles" class="btn ghost small-btn">Saved setups</button></div></header>
    <div class="practice-toolbar panel">
      <div class="segmented"><button data-lang="en" class="${settings.language==='en'?'active':''}">EN</button><button data-lang="fa" class="${settings.language==='fa'?'active':''}">فا</button><button data-lang="de" class="${settings.language==='de'?'active':''}">DE</button></div>
      <button type="button" id="practice-tools-toggle" class="btn ghost small-btn" aria-expanded="false" aria-controls="practice-mode">Options <span aria-hidden="true">⌄</span></button>
      <span class="toolbar-sep"></span>
      <label class="tiny dim">MODE</label><select id="practice-mode" class="select"><option value="text">Text</option><option value="weak">Weak-key drill</option><option value="rhythm">Rhythm lab</option><option value="punctuation">Punctuation</option><option value="numbers">Numbers & symbols</option></select>
      <label class="tiny dim">DIFFICULTY</label><select id="practice-level" class="select">${`<option value="auto">Auto · earned tier</option>`+[1,2,3,4,5].map(x=>`<option value="${x}">${x} · ${difficultyName(x)}</option>`).join('')}</select>
      <label class="tiny dim">LENGTH</label><select id="practice-length" class="select"><option value="quick">Quick</option><option value="standard">Standard</option><option value="long">Long</option><option value="endurance">Endurance</option></select>
      <label class="tiny dim">SPRINT</label><select id="practice-sprint" class="select"><option value="0">Untimed</option><option value="30">30 sec</option><option value="60">1 min</option><option value="120">2 min</option><option value="180">3 min</option><option value="300">5 min</option>${settings.sprintSeconds&&!([30,60,120,180,300].includes(settings.sprintSeconds))?`<option value="${settings.sprintSeconds}">${settings.sprintSeconds}s custom</option>`:''}<option value="custom">Custom seconds…</option></select>
      <label class="tiny dim" title="Auto deadline based on this exact passage, its difficulty and keyboard effort">TIME TRIAL</label><select id="practice-time-trial" class="select" aria-label="Adaptive passage deadline"><option value="off">Off</option><option value="steady">Intermediate</option><option value="pro">Professional</option></select>
      <span class="pill rank-pill" title="XP rank measures participation; the 1–5 skill tier is earned by consistent performance.">XP rank ${rankInfo.rank.rank} · ${esc(rankInfo.rank.name)}</span>
      <div class="spacer"></div>
      <button id="zen-practice" class="btn ghost small-btn" title="Hide distracting metrics while typing">${settings.zenPractice?'Exit Zen':'Zen'}</button>
      <button id="accuracy-lock" class="btn ghost small-btn" title="Do not advance after a wrong key">Accuracy lock ${settings.strictAccuracy?'ON':'OFF'}</button>
      <button id="pause-toggle" class="btn ghost small-btn" ${timeTrial?'disabled title="A time trial runs continuously after your first key"':'title="Pause and resume without changing the score clock"'}>${timeTrial?'Trial clock running':'Take a break'}</button><button id="focus-toggle" class="btn ghost small-btn">${settings.focusMode?'Exit focus':'Focus'}</button>
      <button id="retry-text" class="btn ghost small-btn">Retry</button>
      <button id="new-text" class="btn primary">New text</button>
    </div>
    <section class="studio-brief panel" aria-label="Practice session and quick routines">
      <div class="studio-brief-lead">
        <span class="studio-signal"><i aria-hidden="true"></i> READY TO PRACTICE</span>
        <strong>${challenge?esc(ARENA_TRACKS[challenge.track].label)+' challenge':'Find your rhythm'}<span class="studio-period">.</span></strong>
        <p>${esc(difficultyName(practiceState.level))} · ${esc(langName(settings.language))} · About ${estimatedPracticeMinutes(text.text.length,targetWpm)} min at your target pace</p>
      </div>
      <div class="studio-routines" role="group" aria-label="Start a guided routine">
        <button type="button" data-studio-routine="warmup" title="Quick fresh text at your selected difficulty"><span class="routine-dot warm"></span>Warm-up</button>
        <button type="button" data-studio-routine="precision" title="Target your measured weak keys"><span class="routine-dot precise"></span>Repair</button>
        <button type="button" data-studio-routine="flow" title="Long focused session with Zen enabled"><span class="routine-dot flow"></span>Flow</button>
        <button type="button" data-studio-routine="code" title="Realistic Python keyboard fluency"><span class="routine-dot code"></span>Code</button>
      </div>
      <div class="studio-completion" aria-label="Current passage completion">
        <div><span>THIS RUN</span><strong id="studio-completion-label">0%</strong></div>
        <div class="studio-completion-track"><i id="studio-completion-fill"></i></div>
      </div>
    </section>
    ${validCheckpoint(loadJson(CHECKPOINT_KEY,null))&&!opts.checkpoint?'<div class="resumable-banner panel"><span>◷ An interrupted practice is saved locally.</span><div><button class="btn primary small-btn" id="resume-saved">Resume exactly where I stopped</button><button class="btn ghost small-btn" id="discard-saved">Discard</button></div></div>':''}
    <section class="metrics metrics-eight">
      <div class="metric"><strong id="m-wpm">0</strong><span>WPM</span></div>
      <div class="metric"><strong id="m-burst">0</strong><span>burst</span></div>
      <div class="metric"><strong id="m-acc">100%</strong><span>Accuracy</span></div>
      <div class="metric"><strong id="m-cons">100%</strong><span>Consistency</span></div>
      <div class="metric"><strong id="m-errors">0</strong><span>Errors</span></div>
      <div class="metric"><strong id="m-latency">0 ms</strong><span>handler delay p95</span></div>
      <div class="metric"><strong id="m-target">warm-up</strong><span>vs target ${targetWpm}</span></div>
      <div class="metric"><strong id="m-time">00:00</strong><span>active time</span></div>
    </section>
    ${(()=>{const pending=getPendingAiDraft();return pending && pending.id!==text.id?`<div class="pending-ai-banner" role="status"><strong>Unfinished AI passage available</strong><span>${esc(pending.title)} · not completed</span><button id="resume-pending-ai" class="btn small-btn">Practice it</button><button id="dismiss-pending-ai" class="btn ghost small-btn">Dismiss</button></div>`:pending && pending.id===text.id?`<div class="ai-recovery-status" role="status">AI passage saved in your Library · ${text.restoredPending?'restored after restart · ':''}not yet completed</div>`:''})()}
    <section class="typing-card panel" id="typing-card">
      <div class="typing-meta"><span>${esc(text.title)} · ${esc(text.source||'builtin')} · ${esc(difficultyName(text.level||practiceState.level))} · ${text.text.length} / ${text.targetChars||text.text.length} chars</span><span>${langName(settings.language)} · ${esc(LAYOUTS[currentLayoutId(settings.language)]?.label||'layout')}</span></div>
      <button type="button" id="practice-details-toggle" class="btn ghost small-btn" aria-expanded="false" aria-controls="typing-guidance">Training details <span aria-hidden="true">⌄</span></button>
      <div class="practice-coach-row">
        <span class="coach-chip">Finger <strong id="next-finger">—</strong></span>
        <span class="coach-chip">Clean streak <strong id="clean-streak">0</strong></span><span class="coach-chip">Fatigue radar <strong id="fatigue-radar">Building baseline</strong></span><span class="coach-chip">Estimated finish <strong id="finish-eta">—</strong></span><span class="coach-chip">Target pace <strong id="pace-status">ready</strong></span>
        <span class="coach-chip">XP <strong>${profile.xp||0}</strong> · ${Math.round(rankInfo.progress*100)}%</span>
        <span class="coach-chip ${settings.language==='fa'?'good':''}">Renderer <strong>${settings.language==='fa'?'Persian safe':'standard'}</strong></span>
        <span id="audio-runtime" class="coach-chip audio-runtime">Cuelume <strong>${getAudioStatus().state}</strong></span>
      </div>
      <nav class="reading-tools" aria-label="Practice passage navigation">
        <div class="reading-group">
          <button id="read-follow" aria-pressed="${settings.followCursor!==false}" title="Keep the active character in view">${settings.followCursor!==false?'● Auto-follow':'○ Auto-follow'}</button>
          <button id="read-home" title="Jump back to the current typing position">↳ Current key</button>
          <button id="read-up" title="Browse the previous page">↑ Previous</button>
          <button id="read-down" title="Browse the next page">↓ Next</button>
        </div>
        <div class="reading-group">
          <span id="segment-status" class="reading-status">Part <strong>1</strong> / 1 · 0%</span>
          <button id="read-zoom-out" aria-label="Smaller passage text">A−</button>
          <button id="read-zoom-in" aria-label="Larger passage text">A+</button>
        </div>
      </nav>
      <div class="practice-insights" aria-live="off"><button id="ghost-toggle" title="Compare yourself with a previous completed run on this exact text">PB ghost: looking up…</button><span id="word-horizon">Words remaining: —</span><span id="sprint-status">Untimed practice</span><span id="fresh-pool-status" class="fresh-count" title="New material not shown during the last 21 days">Fresh pool · —</span><span id="precision-coach">Building rhythm</span><button id="bookmark-text" title="Save this passage for later">☆ Save passage</button></div>
      ${timeTrial?`<div class="time-trial-board" id="time-trial-board" aria-label="Adaptive time trial"><div><span class="eyebrow">${esc(trialName.toUpperCase())} TIME TRIAL · ${difficultyName(timeTrial.level)}</span><strong id="time-trial-clock" role="timer" aria-live="off">${Math.floor(timeTrial.allowanceMs/60000)}:${String(Math.floor(timeTrial.allowanceMs/1000)%60).padStart(2,'0')}</strong></div><p id="time-trial-note">${timeTrial.characters} characters · reference ${timeTrial.referenceWpm} WPM · starts with first key</p><div class="time-trial-track"><i id="time-trial-fill"></i></div></div>`:''}
      <div class="typing-guidance" id="typing-guidance" aria-label="Next physical key guidance">
        <div class="guidance-target"><span class="guide-title">TYPE NEXT</span><strong id="next-char" class="guide-character" dir="auto">—</strong></div>
        <div class="guidance-chord"><span class="guide-title">PHYSICAL KEYS</span><strong id="next-chord">—</strong><small id="hint-source">Layout guide</small></div>
        <div class="guidance-hand"><span class="guide-title">USE THIS FINGER</span><strong id="guide-finger">—</strong></div>
        <div class="guidance-last" data-state="ready"><span class="guide-title">LAST INPUT</span><strong id="last-typed">Ready</strong><small id="last-key-result">Press the highlighted key</small></div>
      </div>
      <div id="mistake-feedback" class="mistake-feedback" data-state="ready" role="status" aria-live="polite" aria-atomic="true"><span id="mistake-feedback-label" class="mistake-feedback-label">No mistakes yet</span><span class="mistake-values"><span>Pressed <strong id="mistake-typed" dir="auto">—</strong></span><span class="mistake-arrow">≠</span><span>Expected <strong id="mistake-expected" dir="auto">—</strong></span></span><span id="mistake-history" class="mistake-history" title="Most recent incorrect keystrokes"></span><button type="button" id="mistake-dismiss" title="Clear last-error display" aria-label="Clear last-error display">×</button></div>
      <div id="focus-key-rail" class="focus-key-rail" aria-label="Immediate next-key guide" aria-live="off">
        <span class="focus-key-title">NEXT</span><strong class="focus-key-char" id="focus-next-char" dir="auto">—</strong>
        <span class="focus-key-instruction">PRESS</span><kbd class="focus-key-chord" id="focus-next-chord">—</kbd>
        <span class="focus-key-finger" id="focus-next-finger">—</span>
        <span class="focus-key-last" id="focus-key-last">Eyes on the passage · start typing</span>
      </div>
      <section id="workspace-typography" class="workspace-typography" hidden aria-label="Live typography controls"><label>Reading font <select id="workspace-font" class="select">${[...FONT_PRESETS[settings.language],'Local'].map(f=>`<option ${((settings.fontsByLanguage[settings.language]||'System')===f)?'selected':''}>${esc(f)}</option>`).join('')}</select></label><label>Line spacing <select class="select" id="workspace-spacing">${Object.keys(READING_SPACING).map(x=>`<option value="${x}" ${normalizeReadingSpacing(settings.readingSpacingByLanguage[settings.language])===x?'selected':''}>${x}</option>`).join('')}</select></label><label>Size <input type="range" id="workspace-size" min="0.8" max="1.55" step="0.05" value="${settings.textScale||1}"></label><button class="btn small-btn" id="workspace-readable">Restore readable text</button><small>Changes keep your cursor, timer and typed characters. Fonts use installed system faces.</small></section>
      <div class="word-lens" id="word-lens" aria-label="Current word progress"><span class="word-lens-label">WORD <b id="lens-position">—</b></span><strong id="lens-current" dir="auto">—</strong><span class="word-lens-progress"><i id="lens-fill"></i></span><span class="word-lens-next-label">UP NEXT</span><span id="lens-next" dir="auto">—</span></div>
      <div id="typing-text" class="typing-text ${settings.language==='fa'?'rtl':''}" dir="${dir}" tabindex="0" role="region" aria-label="Practice passage; scroll to browse"></div>
      ${text.freshSelection===false||text.shortfallChars>0||!validation.ok?`<div class="passage-notices" id="passage-notices" role="status" aria-label="Passage availability and content health">
      ${text.freshSelection===false?'<div class="inline-good">You chose a deliberate replay; this passage may be familiar.</div>':''}
      ${text.shortfallChars>0?`<div class="fresh-notice">Fresh-only deck: ${text.shortfallChars} characters below the requested length. Keyflow prefers a shorter new passage over recycling an old one.</div>`:''}
      ${!validation.ok?`<div class="inline-error" style="margin-bottom:14px">Content health ${validation.health}/100 — ${esc(validation.issues.join(' '))}</div>`:''}
      </div>`:''}
      <div class="milestone-track" id="milestone-track" aria-label="Live eight-part precision map">${Array.from({length:8},()=>'<span class="milestone"></span>').join('')}</div><div class="milestone-label" id="milestone-label">Eight-part precision map · sections update as you type</div>
      <div class="typing-progress-track ${settings.language==='fa'?'rtl':''}" aria-hidden="true"><i id="typing-progress-fill"></i><b id="typing-ghost" title="Position at target WPM"></b></div>
      <div class="live-keys" dir="auto"><span>INPUT RECEIVED</span><strong id="live-key-trace" aria-live="off">Start typing to see your keystrokes…</strong></div>
      <div class="typing-bottom">
        <div class="legend"><span><i style="background:var(--good)"></i>correct</span><span><i style="background:var(--accent)"></i>current</span><span><i style="background:var(--bad)"></i>mistake</span><button id="audio-coach" class="audio-coach ${settings.soundEnabled?'on':''}" title="Click to hear the coaching cues"><span class="dot"></span><strong>Audio coach ${settings.soundEnabled?'ON':'OFF'}</strong><span>${settings.soundEnabled?(settings.keySounds?'soft key · word · error':'word · error'):'click to enable'}</span></button></div>
        <span class="practice-difficulty-note">${difficultyName(practiceState.level)} · ${esc(settings.sessionLength||'long')} length · ${text.text.length} characters</span>
      </div>
    </section>
    <section class="keyboard-panel panel">
      <div class="key-summary"><span>Physical key hint uses <strong>KeyboardEvent.code</strong></span><span id="mapping-status">Profile + self-learning</span><span>${settings.showWeakKeyHeatmap!==false?'heatmap loads after first paint · ':''}special marks: ${settings.allowPersianDiacritics?'enabled':'filtered'}</span></div>
      <div id="keyboard" class="keyboard"></div>
    </section>
  </div>`;
  document.querySelector('#practice-time-trial').insertAdjacentHTML('afterend',`<label class="tiny dim" for="practice-accuracy-goal" title="A visible precision target, independent of strict input lock">ACCURACY GOAL</label><select id="practice-accuracy-goal" class="select" aria-label="Keystroke accuracy goal"><option value="0">Off</option><option value="95">95%</option><option value="97">97%</option><option value="99">99%</option></select>`);
  document.querySelector('#practice-accuracy-goal').value=String(settings.accuracyGoal||0);
  document.querySelector('#practice-accuracy-goal').insertAdjacentHTML('afterend',`<label class="tiny dim" for="practice-lookahead">LOOK AHEAD</label><select id="practice-lookahead" class="select" aria-label="Upcoming key preview"><option value="0">Off</option><option value="2">2 keys</option><option value="4">4 keys</option><option value="6">6 keys</option></select>`);
  document.querySelector('#practice-lookahead').value=String(settings.lookAheadCount??2);
  document.querySelector('.practice-insights').insertAdjacentHTML('afterend',`<div class="precision-goal-line" id="precision-goal-line" data-state="ready" role="status" aria-live="off"><span>PRECISION TARGET</span><strong id="precision-goal-value">${settings.accuracyGoal?settings.accuracyGoal+'%':'OFF'}</strong><span id="precision-goal-status">${settings.accuracyGoal?'Type to begin. Your goal counts every wrong key.':'Choose an accuracy goal in Options.'}</span></div>`);
  document.querySelector('.practice-insights').insertAdjacentHTML('afterend',`<div class="runtime-profiler" role="group" aria-label="Typing frame stability profiler"><button id="practice-frame-profile" class="btn ghost small-btn" type="button">8s frame probe</button><span id="practice-frame-result" role="status" aria-live="polite">Measure actual frame stutters while typing · runs only when requested.</span></div>`);
  document.querySelector('#focus-key-rail').insertAdjacentHTML('afterend',`<div id="practice-lookahead-strip" class="practice-lookahead-strip" ${settings.lookAheadCount===0?'hidden':''}><span>COMING NEXT</span><strong id="practice-lookahead-value" dir="auto">—</strong><small>Peripheral key preview</small></div>`);
  document.querySelector('#audio-coach').insertAdjacentHTML('afterend',`<button type="button" class="audio-coach voice-quick-toggle" id="voice-quick-toggle" title="Cycle optional local spoken coaching">Voice <strong>${esc(settings.voiceCoachMode||'off')}</strong></button>`);
  arrangeReadingWorkspace(view);
  configureVoiceCoach({mode:settings.voiceCoachMode,voiceId:settings.voiceCoachId,rate:settings.voiceCoachRate,volume:settings.voiceCoachVolume});
  document.querySelector('#practice-mode').value=practiceState.mode;document.querySelector('#practice-level').value=settings.manualDifficultyByLanguage?.[settings.language] == null?'auto':String(practiceState.level);document.querySelector('#practice-length').value=settings.sessionLength||'long';document.querySelector('#practice-sprint').value=String(timeTrial?0:settings.sprintSeconds||0);document.querySelector('#practice-time-trial').value=challenge?'off':settings.timeTrialMode||'off';
  if(challenge){
    for(const id of ['practice-mode','practice-level','practice-length','practice-sprint','practice-time-trial','accuracy-lock','practice-accuracy-goal']){const control=document.getElementById(id);control.disabled=true;control.title='Arena rules are fixed for comparable local results.';}
    document.querySelector('#accuracy-lock').textContent='Accuracy lock ON';
    document.querySelector('#practice-accuracy-goal').value=String(ARENA_TRACKS[challenge.track].accuracy);
    document.querySelector('#typing-card .typing-meta').insertAdjacentHTML('afterend',`<div class="arena-run-rule"><span>ARENA · ${ARENA_TRACKS[challenge.track].seconds}s · ${ARENA_TRACKS[challenge.track].accuracy}% goal · fixed rules</span><button id="leave-arena" class="btn ghost small-btn">Exit challenge</button></div>`);
    document.querySelector('#leave-arena').onclick=()=>{practiceState.currentText=null;routeTo('arena');};
  }
  document.querySelector('#resume-pending-ai')?.addEventListener('click',()=>{
    const pending=getPendingAiDraft();if(pending)routeTo('practice',{text:pending});
  });
  document.querySelector('#dismiss-pending-ai')?.addEventListener('click',()=>{
    discardPendingAiDraft();document.querySelector('.pending-ai-banner')?.remove();toast('AI reminder dismissed. The passage remains in your Library.');
  });
  const keyboard=new KeyboardView(document.querySelector('#keyboard'),mapper);
  const engine=new TypingEngine({language:settings.language,strictAccuracy:challenge?true:settings.strictAccuracy,mapper,onFeedback:playFeedback});
  const textViewport=document.querySelector('#typing-text');
  if(document.querySelector('#passage-notices'))textViewport.setAttribute('aria-describedby','passage-notices');
  if(text.source==='code')textViewport.classList.add('code-fluency');
  textViewport.style.setProperty('--typing-font-size',`${Math.round((settings.language==='fa'?30:28)*typingFontScale(settings.textScale))}px`);
  engine.setText(text.text,{...text,mode:practiceState.mode,timeTrial,sprintSeconds:timeTrial?0:settings.sprintSeconds,pausePolicy:timeTrial?'deadline-no-pause':`idle:${settings.idlePauseSeconds};blur:${settings.pauseWhenUnfocused}`});engine.mount(textViewport);
  if(opts.checkpoint){
    if(engine.restore(opts.checkpoint.engine))toast('Previous cursor, mistakes, and active time restored.','success',5000);
    else toast('Saved checkpoint could not be restored; starting normally.','error');
  }
  const resumeBtn=document.querySelector('#resume-saved');
  if(resumeBtn)resumeBtn.onclick=()=>{const saved=loadJson(CHECKPOINT_KEY,null);if(validCheckpoint(saved)){routeTo('practice',{text:saved.passage,checkpoint:saved});}};
  const discardBtn=document.querySelector('#discard-saved');
  if(discardBtn)discardBtn.onclick=()=>{localStorage.removeItem(CHECKPOINT_KEY);discardBtn.closest('.resumable-banner')?.remove();toast('Saved interruption discarded.');};
  // Passage freshness commits ONLY after a saved, completed session.
  // Pressing one key (or abandoning a mixed deck) never consumes a source.
  engine.setFollowCursor(settings.followCursor!==false);
  const firstSegment=segmentForCursor(0,engine.chars.length);
  document.querySelector('#segment-status').textContent=`Part 1 / ${firstSegment.count} · 0%`;
  const horizonWords=wordBoundaries(engine.chars);
  const lensCurrent=document.querySelector('#lens-current'),lensNext=document.querySelector('#lens-next'),lensPosition=document.querySelector('#lens-position'),lensFill=document.querySelector('#lens-fill');
  let lensSignature='';
  const updateWordLens=index=>{const l=wordLens(horizonWords,index),sig=`${l.position}|${l.percent}`;if(sig===lensSignature)return;lensSignature=sig;const p=`${l.position}/${l.total}`;if(lensPosition.textContent!==p)lensPosition.textContent=p;if(lensCurrent.textContent!==(l.word||'✓'))lensCurrent.textContent=l.word||'✓';if(lensNext.textContent!==(l.next||'—'))lensNext.textContent=l.next||'—';lensFill.style.width=l.percent+'%';};
  updateWordLens(engine.index);
  const sectionAttempts=new Uint32Array(8),sectionErrors=new Uint32Array(8);
  let lastSectionPaint=0,lastSprintPaint=0;
  const milestones=[...document.querySelectorAll('#milestone-track .milestone')];
  const wordStatus=document.querySelector('#word-horizon'),sprintStatus=document.querySelector('#sprint-status'),precisionStatus=document.querySelector('#precision-coach');
  const refreshFreshStatus=()=>{const pool=[...BUILTIN_TEXTS,...(Array.isArray(customTextCache)?customTextCache:[])];const fresh=deckAvailability(pool,{language:settings.language,level:practiceState.level,cooldownDays:settings.freshnessDays});const target=document.querySelector('#fresh-pool-status');if(target)target.textContent=`Fresh texts · ${fresh.fresh}/${fresh.total} · ${fresh.days}d protected`;};
  // Computing the exact fresh count can scan hundreds of user passages and
  // recent completions. Never run that scan 900ms into a cold launch (it
  // previously caused a very noticeable first-keystroke freeze). Defer it to
  // an actually idle, untouched practice screen. It is informational only.
  let initialFreshTimer=0,freshIdleHandle=0;
  initialFreshTimer=setTimeout(()=>{
    if(disposed||engine.startedAt||performance.now()-lastPracticeInput<2500)return;
    const show=()=>{if(!disposed&&!engine.startedAt&&performance.now()-lastPracticeInput>=2500)refreshFreshStatus();};
    if(typeof window.requestIdleCallback==='function')freshIdleHandle=window.requestIdleCallback(show,{timeout:2500});
    else show();
  },5500);
  const updateMilestones=(index,total)=>{const rows=milestoneSummary(sectionAttempts,sectionErrors,index,total);rows.forEach((x,i)=>{milestones[i].className='milestone'+(x.completed?' done':'')+(x.active?' active':'')+(x.attempts>=8&&x.accuracy<80?' weak':'');milestones[i].title=`Section ${i+1}: ${x.attempts} keys, ${x.errors} errors${x.accuracy===null?'':`, ${x.accuracy}% accuracy`}`;});};
  let lastWordPosition=-1;
  const updateWordStatus=index=>{const h=wordHorizon(horizonWords,index);if(lastWordPosition===h.position)return;lastWordPosition=h.position;wordStatus.textContent=`Word ${h.position}/${h.total} · ${h.remaining} left${h.next?' · Next: '+h.next:''}`;wordStatus.dir=settings.language==='fa'?'rtl':'ltr';};
  const ui={segment:document.querySelector('#segment-status'),follow:document.querySelector('#read-follow'),nextChar:document.querySelector('#next-char'),nextChord:document.querySelector('#next-chord'),hintSource:document.querySelector('#hint-source'),wpm:document.querySelector('#m-wpm'),burst:document.querySelector('#m-burst'),acc:document.querySelector('#m-acc'),cons:document.querySelector('#m-cons'),errors:document.querySelector('#m-errors'),latency:document.querySelector('#m-latency'),time:document.querySelector('#m-time'),target:document.querySelector('#m-target'),finger:document.querySelector('#next-finger'),streak:document.querySelector('#clean-streak'),audioRuntime:document.querySelector('#audio-runtime'),progressFill:document.querySelector('#typing-progress-fill'),ghost:document.querySelector('#typing-ghost'),eta:document.querySelector('#finish-eta'),pace:document.querySelector('#pace-status'),studioDone:document.querySelector('#studio-completion-label'),studioFill:document.querySelector('#studio-completion-fill'),trialClock:document.querySelector('#time-trial-clock'),trialFill:document.querySelector('#time-trial-fill'),trialNote:document.querySelector('#time-trial-note')};
  const focusChar=document.querySelector('#focus-next-char');
  const focusChord=document.querySelector('#focus-next-chord');
  const focusFinger=document.querySelector('#focus-next-finger');
  const focusLast=document.querySelector('#focus-key-last');
  const focusRail=document.querySelector('#focus-key-rail');
  const lookaheadStrip=document.querySelector('#practice-lookahead-strip'),lookaheadValue=document.querySelector('#practice-lookahead-value');
  const drawLookahead=index=>{
    const count=Number(settings.lookAheadCount)||0;if(!count)return;
    const shown=engine.chars.slice(index+1,index+1+count).map(ch=>ch===' '?'␣':ch==='‌'?'ZWNJ':ch==='\n'?'↵':ch==='\t'?'⇥':ch);
    lookaheadValue.textContent=shown.join('  ·  ')||'Finish';
  };
  const guideFinger=document.querySelector('#guide-finger');
  let previousHintSignature='';
  const updateHint=(char,hint)=>{
    const printable=printablePracticeKey(char||'✓'),chord=hint?formatChord(hint):char?'Calibrate this key':'Complete';
    const signature=[printable,chord,hint?.code,hint?.confidence].join('|');if(signature===previousHintSignature)return;previousHintSignature=signature;
    ui.nextChar.textContent=printable;ui.nextChord.textContent=chord;
    ui.hintSource.textContent=hint?.confidence==='learned'?'learned from this keyboard':hint?'layout profile':'no mapping';
    ui.finger.textContent=hint?.code?fingerForCode(hint.code):'—';
    guideFinger.textContent=ui.finger.textContent;
    // This stable ribbon sits directly above the typing viewport. Updating its
    // text cannot reflow the glyph layer: all cells have fixed geometry.
    focusChar.textContent=printable;focusChord.textContent=chord;focusFinger.textContent=ui.finger.textContent;
    keyboard.highlight(hint);
  };
  updateHint(engine.chars[engine.index],mapper.hintFor(engine.chars[engine.index],settings.language));
  drawLookahead(engine.index);
  if(opts.checkpoint){
    for(const e of engine.events){
      if(e.type!=='key')continue;
      const bucket=Math.min(7,Math.floor(e.index/Math.max(1,engine.chars.length)*8));
      sectionAttempts[bucket]++;if(!e.correct)sectionErrors[bucket]++;
    }
  }
  updateWordStatus(engine.index);updateMilestones(engine.index,engine.chars.length);
  let disposed=false,hintRaf=0,lastHint=null,lastPracticeInput=0,frameProbeAbort=null;
  let lastSecondaryPaint=0,lastVoiceMilestone=0;
  const onNext=e=>{lastPracticeInput=performance.now();lastHint=e.detail;updateHint(e.detail.character,e.detail.hint);updateWordStatus(e.detail.index);drawLookahead(e.detail.index);updateWordLens(e.detail.index);};
  let bestGhost=null,ghostActive=loadJson('keyflow.ghost-enabled',true)!==false;
  const ghostToggle=document.querySelector('#ghost-toggle');
  const refreshGhostLabel=()=>{ghostToggle.textContent=!bestGhost?'PB ghost · no record yet':`PB ghost ${ghostActive?'ON':'OFF'} · ${Math.round(bestGhost.wpm)} WPM`;ghostToggle.disabled=!bestGhost;};
  refreshGhostLabel();
  ghostToggle.onclick=()=>{ghostActive=!ghostActive;saveJson('keyflow.ghost-enabled',ghostActive);refreshGhostLabel();};
  let ghostLookupTimer=0;
  const typingIsHot=()=>engine.startedAt&&!engine.paused&&!engine.finished&&performance.now()-lastPracticeInput<2500;
  const loadGhost=async()=>{
    if(disposed)return;
    if(typingIsHot()){ghostLookupTimer=setTimeout(loadGhost,2800);return;}
    try{
      const historical=await getRecentSessions({language:settings.language,limit:300});
      if(disposed)return;
      // The IndexedDB promise can settle after the user begins their run.
      // Never perform a historical-best scan in that first critical burst.
      if(typingIsHot()){ghostLookupTimer=setTimeout(loadGhost,2800);return;}
      bestGhost=findPersonalBest(historical,text);refreshGhostLabel();
    }catch(error){console.warn('Personal best lookup skipped:',error);}
  };
  ghostLookupTimer=setTimeout(loadGhost,2400);
  const onProgress=e=>{const d=e.detail;const pct=practiceProgress(d.index,d.total);if(ui.studioDone && ui.studioDone.textContent!==`${pct}%`){ui.studioDone.textContent=`${pct}%`;ui.studioFill.style.transform=`scaleX(${pct/100})`;}if(ui.progressFill)ui.progressFill.style.transform=`scaleX(${d.total?Math.min(1,d.index/d.total):0})`;
    // Immediate caret/key feedback remains untouched; secondary analytics are
    // throttled to at most ten paints per second during typing bursts.
    const now=performance.now();if(now-lastSecondaryPaint<100 && d.index!==d.total)return;lastSecondaryPaint=now;
    ui.wpm.textContent=Math.round(d.wpm);ui.burst.textContent=Math.round(d.burstWpm||0);ui.acc.textContent=`${Math.round(d.accuracy)}%`;ui.errors.textContent=d.errors;ui.cons.textContent=`${Math.round(d.consistency)}%`;ui.streak.textContent=String(d.currentStreak||0);ui.latency.title=`Handler to next frame p95: ${Math.round(d.renderDelayP95||0)} ms`;ui.latency.textContent=`${d.inputDelayP95<1?d.inputDelayP95.toFixed(1):Math.round(d.inputDelayP95)} ms`;const sec=Math.floor(d.elapsed/1000);ui.time.textContent=`${String(Math.floor(sec/60)).padStart(2,'0')}:${String(sec%60).padStart(2,'0')}`;
    const goal=challenge?ARENA_TRACKS[challenge.track].accuracy:Number(settings.accuracyGoal)||0,goalLine=document.querySelector('#precision-goal-line');if(goalLine){const reaching=goal>0&&d.accuracy>=goal;goalLine.dataset.state=!goal?'ready':reaching?'pass':'miss';document.querySelector('#precision-goal-value').textContent=goal?`${goal}%`:'OFF';document.querySelector('#precision-goal-status').textContent=!goal?'Choose an accuracy goal in Options.':d.index||d.errors?`${d.accuracy.toFixed(1)}% now · ${reaching?'on target':'slow down and protect accuracy'} · ${d.errors} errors`:'Type to begin.';}
    const milestone=Math.floor(pct/25)*25;if(milestone>=25&&milestone>lastVoiceMilestone&&milestone<=100){lastVoiceMilestone=milestone;announceVoice('milestones',settings.language==='fa'?`${milestone} درصد تکمیل شد`:`${milestone} percent complete`,{language:settings.language});}
    if(timeTrial&&ui.trialClock){const left=timeTrialRemaining(d.elapsed,timeTrial);ui.trialClock.textContent=`${Math.floor(left/60)}:${String(left%60).padStart(2,'0')}`;ui.trialFill.style.transform=`scaleX(${Math.min(1,d.elapsed/timeTrial.allowanceMs)})`;ui.trialClock.classList.toggle('urgent',left<=15);ui.trialNote.textContent=`${pct}% typed · ${Math.round(d.accuracy)}% accuracy · ${left}s remaining${engine.paused?' · paused':''}`;}const ghost=paceGhost({index:d.index,total:d.total,elapsedMs:d.elapsed,targetWpm});
    const rivalIndex=bestGhost&&ghostActive?personalGhostAt(bestGhost,d.elapsed):null;
    const targetPosition=rivalIndex===null?ghost.ghostPct:(d.total?Math.min(100,rivalIndex/d.total*100):0);
    if(settings.language==='fa'){ui.ghost.style.right=`${targetPosition}%`;ui.ghost.style.left='auto';}else{ui.ghost.style.left=`${targetPosition}%`;ui.ghost.style.right='auto';}
    ui.ghost.title=rivalIndex===null?'Position at target WPM':`Your previous best · ${Math.round(bestGhost.wpm)} WPM`;
    if(rivalIndex!==null)ui.pace.textContent=`${Math.abs(Math.round(d.index-rivalIndex))} chars ${d.index>=rivalIndex?'ahead of PB':'behind PB'}`;
    const segment=segmentForCursor(d.index,d.total);
    const segmentLabel=`Part ${segment.section} / ${segment.count} · ${segment.progress}%`;
    if(ui.segment.textContent!==segmentLabel)ui.segment.textContent=segmentLabel;
    ui.eta.textContent=ghost.secondsLeft==null?'after warm-up':`${Math.floor(ghost.secondsLeft/60)}m ${String(ghost.secondsLeft%60).padStart(2,'0')}s`;
    if(rivalIndex===null)ui.pace.textContent=ghost.behindChars>0?`${ghost.behindChars} chars behind`:'on target';
    const delta=d.wpm-targetWpm;ui.target.textContent=d.index<12?'warm-up':`${delta>=0?'+':''}${Math.round(delta)} WPM`;ui.target.className=delta>=0?'positive':'negative';};
  const updateAudioRuntime=()=>{const status=getAudioStatus();if(!ui.audioRuntime)return;ui.audioRuntime.classList.toggle('running',status.state==='active');ui.audioRuntime.classList.toggle('failed',!!status.lastError);ui.audioRuntime.innerHTML=`Cuelume <strong>${esc(status.lastError?'failed':status.state==='sent'?'cue requested (unverified)':status.state)}</strong> · ${esc(status.theme)} · ${Math.round(status.volume*100)}%`;};
  const onAudioStatus=()=>updateAudioRuntime();window.addEventListener('keyflow-audio-status',onAudioStatus);updateAudioRuntime();

  // Startup performance: render the practice UI and attach the key handler first.
  // Historical analytics and heatmap work happen after the first paint.
  let heatmapIdle=0;
  if(settings.showWeakKeyHeatmap!==false){
    const loadHeatmap=async()=>{try{const sessions=await getRecentSessions({language:settings.language,limit:140});if(disposed)return;if(typingIsHot()){scheduleHeatmap();return;}keyboard.setHeatmap(aggregateSessions(sessions,settings.language).weakKeys);}catch{}};
    // Never force an expensive history/heatmap calculation while a user is
    // typing (old requestIdleCallback(timeout:1200) could interrupt input).
    const scheduleHeatmap=()=>{heatmapIdle=window.setTimeout(async()=>{
      if(disposed)return;
      if(engine.startedAt && !engine.paused && !engine.finished && performance.now()-lastPracticeInput<1700){scheduleHeatmap();return;}
      await loadHeatmap();
    },1800);};
    scheduleHeatmap();
  }

  const onFinish=async e=>{
    const s=e.detail;
    const trial=timeTrialResult(s);
    const arenaScore=arenaResult(s);
    announceVoice('complete',settings.language==='fa'?(s.completionReason==='passage'?'متن کامل شد.':'تمرین زمان‌دار پایان یافت.'):(s.completionReason==='passage'?'Passage complete.':'Timed practice finished.'),{language:settings.language});
    clearInterval(idleGuardian);clearInterval(sprintGuardian);
    // Feedback immediately; IndexedDB transactions can be slow on first launch.
    if(serial===routeSerial && !disposed){
      openModal(`<div class="eyebrow">${s.completionReason==='time-trial'?'Deadline reached · partial run':s.completionReason==='sprint'?'Sprint finished':'Session finished'}</div><h2>Preparing your session review…</h2><p class="muted">Calculating progress and saving your results locally.</p>`);
    }
    let saved=true;
    try{await saveSession(s);}catch(error){saved=false;console.error('Session storage failed:',error);toast('Session could not be saved: '+error.message,'error',6500);}
    if(saved){
      const checkpoint=loadJson(CHECKPOINT_KEY,null);
      if(!challenge && checkpoint?.passage?.id===s.textId)localStorage.removeItem(CHECKPOINT_KEY);
      clearPendingAiDraftOnCompletion(s);
    }
    let circuitAdvanced=false,queueAdvanced=false;
    if(saved && !challenge){
      if(opts.fromQueue||smartQueue?.ids?.[smartQueue.index]===s.textId){const next=advancePracticeQueue(smartQueue,s);if(next!==smartQueue){smartQueue=next;queueAdvanced=saveJson(PRACTICE_QUEUE_KEY,smartQueue);}}
      // If the user finishes a passage before the idle-time migration starts,
      // reconcile legacy first-key events with the actual session database
      // BEFORE writing new schema-4 completions. This preserves every genuine
      // historical finish instead of silently dropping older results.
      const legacyHistory=getSeenState()[`deck:${s.language}`];
      if(legacyHistory && (Number(legacyHistory.freshSchema)||0)<4){
        try{
          const historical=await getRecentSessions({limit:5000});
          const catalog=[...BUILTIN_TEXTS,...await getCustomTextsCached()];
          reconcileFirstKeyHistory(historical,catalog,s.language);
        }catch(error){console.warn('Completion-history migration delayed:',error);}
      }
      const usage=commitSessionCompletions(s,text,{now:s.endedAt});
      if(!usage.saved)toast('Completed-text history was not saved; retry after checking storage.','error',6000);
      const usedIds=completedSourceIds(s);
      if(usedIds.length){let review=loadJson('keyflow.review',{});for(const id of usedIds)review=recordReview(review,id,s.summary);saveJson('keyflow.review',review);}
      if(circuitState?.step && circuitState.step!=='complete' && text.language===circuitState.language &&
         ((circuitState.step==='repair'&&text.source==='circuit')||(circuitState.step!=='repair'&&text.text===circuitState.passage?.text))){
        const next=advanceCircuit(circuitState,s,repairDrill(errorDNA([s],{language:s.language}),s.language));
        circuitAdvanced=next.step!==circuitState.step;saveCircuit(next);
      }
    }
    if(serial===routeSerial)practiceState.currentText=null;
    if(saved && !challenge && s.completionReason==='passage'){progression=updateProgression(progression,s.language,s.summary,targetWpm);saveProgression(progression);}
    const updatedProfile=profileForLanguage(progression,s.language),updatedRank=rankProgress(updatedProfile);
    const recentLang=await getRecentSessions({language:s.language,limit:120}).catch(()=>[]);
    if(serial!==routeSerial || disposed)return; // navigation while saving cannot reopen a stale completion modal
    const previous=recentLang.filter(x=>x.id!==s.id&&x.summary?.reliable).at(-1)||null;
    const comparison=compareSession(s,previous);
    const comparisonLabel=comparison?`<div class="session-delta"><strong>Compared with last valid run:</strong> ${comparison.wpmDelta>=0?'+':''}${fmt1(comparison.wpmDelta)} WPM · ${comparison.accuracyDelta>=0?'+':''}${fmt1(comparison.accuracyDelta)}% accuracy · ${comparison.consistencyDelta>=0?'+':''}${fmt1(comparison.consistencyDelta)}% consistency</div>`:'';
    const microscope=mistakeMicroscope(s);
    const previousBest=Math.max(0,...recentLang.filter(x=>x.id!==s.id&&x.summary?.reliable!==false).map(x=>Number(x.summary?.wpm)||0));
    const isPersonalBest=saved&&s.completionReason==='passage'&&!!s.summary.reliable&&s.summary.wpm>previousBest+.49;
    let levelNote='';
    if(!challenge && settings.autoLevel!==false && s.completionReason==='passage'){
      const before=Math.max(1,Math.min(5,Number(settings.stageByLanguage?.[s.language])||3));
      const next=nextEarnedStage(recentLang,s.language,before,targetWpm);
      settings.stageByLanguage||={};settings.stageByLanguage[s.language]=next;
      if(settings.manualDifficultyByLanguage?.[s.language]==null)practiceState.level=next;
      persistSettings();
      const evidence=stageEvidence(recentLang,s.language,before,targetWpm);
      levelNote=next!==before?`Skill tier ${next} unlocked with three qualifying sessions.`:`Tier ${before}: ${evidence.successes}/3 qualifying sessions (≥96% accuracy, ≥65% consistency, ≥${evidence.required} WPM).`;
    }
    const goal=challenge?ARENA_TRACKS[challenge.track].accuracy:Number(settings.accuracyGoal)||0,goalMet=goal&&s.summary.accuracy>=goal;
    const accuracyBadge=goal?` <span class="pill ${goalMet?'good':'bad'}">${goal}% precision ${goalMet?'met':'missed'}${s.completionReason==='passage'?'':' · partial run'}</span>`:'';
    const reliability=(s.summary.reliable?'<span class="pill good">TIMING VALID</span>':'<span class="pill bad">TIMING ANOMALY · SPEED IGNORED</span>')+accuracyBadge;
    const arenaReview=arenaScore?`<div class="arena-result panel"><div><span class="eyebrow">${esc(ARENA_TRACKS[arenaScore.track].label)} · LOCAL CHALLENGE</span><strong>${arenaScore.reliable?arenaScore.score+' / 1000':'Unranked run'}</strong><p>${arenaScore.coverage}% coverage · ${fmt1(arenaScore.accuracy)}% accuracy · ${arenaScore.passed?'Target achieved':'Keep training'}${saved?'':' · NOT SAVED'}</p></div><div class="head-actions"><button id="finish-arena" class="btn primary">Back to Arena</button><button id="finish-arena-retry" class="btn">Race again</button></div></div>`:'';
    const headline=s.summary.reliable?`${Math.round(s.summary.wpm)} WPM`:'Speed not scored';
    const trialReview=trial&&!challenge?`<div class="time-trial-review ${trial.succeeded?'passed':'missed'}"><strong>${trial.succeeded?'Time trial passed':'Time trial · deadline missed'}</strong><p>${trial.completion}% of passage typed · ${trial.remainingChars} characters remaining · ${fmt1(trial.accuracy)}% keystroke accuracy · ${trial.score}/100 coverage × accuracy score</p><p>${(trial.timeUsedMs/1000).toFixed(1)}s active time / ${(trial.allowanceMs/1000).toFixed(0)}s allowed · ${s.summary.errors} mistakes · ${s.summary.backspaces} corrections</p>${trial.succeeded?'<small>Full passage completed under the deadline.</small>':'<small>Your typed portion is saved and scored. The unfinished passage stays eligible for future practice; it is not counted as completed.</small>'}</div>`:'';
    openModal(`<div class="eyebrow">${s.completionReason==='time-trial'?'Time expired · partial analysis':s.completionReason==='sprint'?'Timed sprint finished':'Session complete'} ${isPersonalBest?'· personal best':''}</div><h2>${headline} · ${fmt1(s.summary.accuracy)}% ${isPersonalBest?'<span class="pill good">NEW PB</span>':''} ${reliability}</h2>${arenaReview}${trialReview}${!s.summary.reliable?'<div class="inline-error" style="margin-bottom:12px">The active-session clock detected impossible timing, so this run cannot corrupt personal bests, rank pace, or trend charts.</div>':''}${levelNote?`<div class="inline-good" style="margin-bottom:12px">${esc(levelNote)}</div>`:''}<div class="rank-complete"><strong>Rank ${updatedRank.rank.rank} · ${esc(updatedRank.rank.name)}</strong><span>+${updatedProfile.lastGain||0} XP · ${Math.round(updatedRank.progress*100)}% to ${esc(updatedRank.next.name)}</span></div>${comparisonLabel}<div class="stat-grid completion-stats"><div class="panel stat-card"><span class="label">Raw speed</span><strong>${s.summary.reliable?Math.round(s.summary.rawWpm):'—'}</strong><small>WPM</small></div><div class="panel stat-card"><span class="label">Best burst</span><strong>${s.summary.reliable?Math.round(s.summary.burstWpm):'—'}</strong><small>WPM</small></div><div class="panel stat-card"><span class="label">Flow score</span><strong>${Math.round(s.summary.flowScore)}</strong><small>/ 100</small></div><div class="panel stat-card"><span class="label">Consistency</span><strong>${Math.round(s.summary.consistency)}%</strong></div><div class="panel stat-card"><span class="label">Errors</span><strong>${s.summary.errors}</strong></div><div class="panel stat-card"><span class="label">Corrections</span><strong>${fmt1(s.summary.correctionRate)}%</strong></div><div class="panel stat-card"><span class="label">Mapped key-side balance</span><strong>${Math.round(s.summary.handBalance)}%</strong></div><div class="panel stat-card"><span class="label">Long pauses</span><strong>${s.summary.longPauses}</strong></div><div class="panel stat-card"><span class="label">Input p95</span><strong>${Math.round(s.inputDelay?.p95||0)} ms</strong></div><div class="panel stat-card"><span class="label">Active time</span><strong>${(s.summary.durationMs/1000).toFixed(1)}s</strong></div></div><div class="head-actions" style="margin-top:18px;flex-wrap:wrap"><button id="finish-new" class="btn primary">New text</button><button id="finish-card" class="btn">Export result card</button>${circuitAdvanced?`<button id="finish-circuit" class="btn primary">${circuitState.step==='complete'?'View circuit results':'Continue circuit →'}</button>`:''}<button id="finish-recovery" class="btn">Retry mistakes</button><button id="finish-progress" class="btn">Open progress</button><button id="finish-replay" class="btn">Replay keystrokes</button><button id="finish-microscope" class="btn">Mistake microscope</button></div>`,modal=>{modal.querySelector('#finish-card').onclick=()=>downloadResultCard(s);
      if(queueAdvanced&&smartQueue.index<smartQueue.ids.length){const next=document.createElement('button');next.className='btn primary';next.textContent=`Next queued passage (${smartQueue.index+1}/${smartQueue.ids.length})`;modal.querySelector('#finish-new').after(next);next.onclick=()=>{closeModal();continueSmartQueue();};}
      modal.querySelector('#finish-arena')?.addEventListener('click',()=>routeTo('arena'));
      modal.querySelector('#finish-arena-retry')?.addEventListener('click',()=>routeTo('practice',{text,mode:'text'}));
      modal.querySelector('#finish-new').onclick=()=>{closeModal();routeTo('practice',{fresh:true});};if(circuitAdvanced)modal.querySelector('#finish-circuit').onclick=()=>{closeModal();if(circuitState.step==='complete')routeTo('lab');else routeTo('practice',{text:circuitNextPassage(circuitState)});};modal.querySelector('#finish-recovery').onclick=()=>{closeModal();routeTo('practice',{text:makeRecoveryText(s),mode:'weak'});};modal.querySelector('#finish-progress').onclick=()=>{closeModal();routeTo('progress');};modal.querySelector('#finish-replay').onclick=()=>showReplay(s);
      modal.querySelector('#finish-microscope').onclick=()=>{
        openModal(`<div class="eyebrow">Session analysis</div><h2>Mistake microscope</h2><p class="muted">Real words containing wrong keystrokes, not guessed weak characters.</p><div class="data-list">${microscope.map(x=>`<div class="data-row"><strong dir="auto">${esc(x.word)}</strong><span>${x.count} mistake${x.count===1?'':'s'}</span><span>position ${x.indices[0]+1}</span></div>`).join('')||'<div class="empty">No mistakes. Excellent control.</div>'}</div><div class="head-actions"><button class="btn primary" id="micro-drill">Train these words</button></div>`,m=>m.querySelector('#micro-drill').onclick=()=>{
          const words=microscope.map(x=>x.word);
          if(!words.length){closeModal();return;}
          const passage=Array.from({length:6},()=>words.join(' ')).join('. ')+'.';
          closeModal();routeTo('practice',{text:{id:`micro-${s.id}`,language:s.language,level:practiceState.level,title:'Mistake microscope drill',source:'microscope',text:passage}});
        });
      };});
  };
  let typedTrace='';
  const traceNode=document.querySelector('#live-key-trace');
  const mistakeBox=document.querySelector('#mistake-feedback');
  const mistyped=document.querySelector('#mistake-typed'),mistakeExpected=document.querySelector('#mistake-expected');
  const lastTyped=document.querySelector('#last-typed'),lastResult=document.querySelector('#last-key-result');
  const lastKeyPanel=document.querySelector('.guidance-last'),mistakeHistory=document.querySelector('#mistake-history');
  const recentMistakes=[];
  document.querySelector('#mistake-dismiss').onclick=()=>{mistakeBox.dataset.state='ready';document.querySelector('#mistake-feedback-label').textContent='Last error cleared';mistyped.textContent='—';mistakeExpected.textContent='—';recentMistakes.length=0;mistakeHistory.replaceChildren();};
  const fatigue=new FatigueRadar();
  const fatigueNode=document.querySelector('#fatigue-radar');
  let checkpointTimer=0;
  const commitCheckpoint=()=>{
    if(challenge||engine.finished||!engine.startedAt||!engine.index)return;
    const data=makeCheckpoint(text,engine);
    if(data.engine)saveJson(CHECKPOINT_KEY,data);
  };
  const scheduleCheckpoint=()=>{if(challenge||checkpointTimer)return;checkpointTimer=setTimeout(()=>{checkpointTimer=0;if(performance.now()-lastPracticeInput<1100){scheduleCheckpoint();return;}commitCheckpoint();},1800);};
  const saveOnHidden=()=>{if(document.visibilityState==='hidden')commitCheckpoint();};
  document.addEventListener('visibilitychange',saveOnHidden);
  const onAttempt=e=>{
    scheduleCheckpoint();
    const radar=fatigue.observe(e.detail);
    if(radar){fatigueNode.textContent=radar.message;fatigueNode.dataset.level=radar.level;}
    // Always show the actual wrong input, not only a red underline on the
    // target text. This uses textContent, so arbitrary keyboard input is safe.
    lastTyped.textContent=printablePracticeKey(e.detail.key);
    lastResult.textContent=e.detail.correct?'Correct key':`Expected ${printablePracticeKey(e.detail.expected)}`;
    lastKeyPanel.dataset.state=e.detail.correct?'correct':'error';
    focusRail.dataset.state=e.detail.correct?'correct':'error';
    focusLast.textContent=e.detail.correct?'✓ '+printablePracticeKey(e.detail.key):
      `${printablePracticeKey(e.detail.key)} ≠ ${printablePracticeKey(e.detail.expected)} · try again`;
    if(!e.detail.correct){
      announceVoice('mistakes',settings.language==='fa'?`کلید درست: ${printablePracticeKey(e.detail.expected)}`:`Try ${printablePracticeKey(e.detail.expected)} instead.`,{language:settings.language});
      mistyped.textContent=printablePracticeKey(e.detail.key);
      mistakeExpected.textContent=printablePracticeKey(e.detail.expected);
      mistakeBox.dataset.state='error';
      document.querySelector('#mistake-feedback-label').textContent='Incorrect key';
      recentMistakes.push({actual:printablePracticeKey(e.detail.key),expected:printablePracticeKey(e.detail.expected)});
      if(recentMistakes.length>5)recentMistakes.shift();
      // DOM text, never innerHTML: keyboard input is untrusted.
      mistakeHistory.replaceChildren(...recentMistakes.map(pair=>{
        const item=document.createElement('span');item.className='mistake-pair';item.textContent=`${pair.actual} ≠ ${pair.expected}`;return item;
      }));
    }
    typedTrace=(typedTrace+e.detail.key).slice(-100);traceNode.textContent=typedTrace;traceNode.classList.toggle('trace-error',!e.detail.correct);const bucket=Math.min(7,Math.floor(e.detail.index/Math.max(1,e.detail.total)*8));sectionAttempts[bucket]++;if(!e.detail.correct)sectionErrors[bucket]++;const now=performance.now();if(now-lastSectionPaint>170){lastSectionPaint=now;updateMilestones(engine.index,engine.chars.length);const r=recommendRecovery({attempts:sectionAttempts,mistakes:sectionErrors,total:engine.chars.length,index:engine.index});precisionStatus.textContent=r.text;precisionStatus.dataset.level=r.level;}};
  engine.addEventListener('attempt',onAttempt);
  engine.addEventListener('next',onNext);engine.addEventListener('progress',onProgress);engine.addEventListener('finish',onFinish);
  const refocus=()=>engine.focusInput();
  const typography=document.querySelector('#workspace-typography'),fontControl=document.querySelector('#workspace-font'),spacingControl=document.querySelector('#workspace-spacing'),sizeControl=document.querySelector('#workspace-size');
  const updateReadingGeometry=()=>{textViewport.style.setProperty('--typing-font-size',`${Math.round((settings.language==='fa'?30:28)*typingFontScale(settings.textScale))}px`);engine._invalidateMarkers();engine.scrollToCurrent(true);};
  document.querySelector('#workspace-type').onclick=e=>{typography.hidden=!typography.hidden;e.currentTarget.setAttribute('aria-expanded',String(!typography.hidden));updateReadingGeometry();refocus();};
  fontControl.onchange=()=>{settings.fontsByLanguage[settings.language]=fontControl.value;persistSettings();updateReadingGeometry();if(fontControl.value==='Local')restoreLocalFont(settings.language).then(ok=>{if(!ok)toast('No imported font. Using the readable system fallback.');}).catch(()=>toast('Local font unavailable; using fallback.','error'));refocus();};
  spacingControl.onchange=()=>{settings.readingSpacingByLanguage[settings.language]=normalizeReadingSpacing(spacingControl.value);persistSettings();updateReadingGeometry();refocus();};
  sizeControl.oninput=()=>{settings.textScale=typingFontScale(sizeControl.value);updateReadingGeometry();};
  sizeControl.onchange=()=>{persistSettings();refocus();};
  document.querySelector('#workspace-readable').onclick=()=>{settings.fontsByLanguage[settings.language]='System';settings.readingSpacingByLanguage[settings.language]='balanced';settings.textScale=1;delete settings.colorOverrides.text;fontControl.value='System';spacingControl.value='balanced';sizeControl.value='1';persistSettings();updateReadingGeometry();refocus();};
  document.querySelector('#workspace-profiles').onclick=()=>{
    const profiles=normalizePracticeProfiles(settings.practiceProfiles);
    openModal(`<div class="eyebrow">Reading workspace</div><h2>Saved practice setups</h2><p class="muted">Save language, level, length, mode, timer and accuracy rules. Applying a setup starts a new passage; it never alters a completed result.</p><div class="head-actions"><input id="profile-name" class="input" maxlength="48" placeholder="e.g. Persian evening practice"><button class="btn primary" id="profile-save">Save current setup</button></div><div class="profile-list">${profiles.map((p,i)=>`<div class="profile-row"><div><strong>${esc(p.name)}</strong><small>${esc(langName(p.language))} · ${esc(p.length)} · ${p.level==null?'Auto':esc(difficultyName(p.level))} · ${p.sprintSeconds?p.sprintSeconds+'s':p.timeTrialMode==='off'?'Untimed':esc(p.timeTrialMode)}</small></div><button class="btn small-btn" data-apply-profile="${i}" ${challenge?'disabled':''}>Apply</button><button class="btn ghost small-btn" data-delete-profile="${i}">Delete</button></div>`).join('')||'<p class="muted">No saved setups yet.</p>'}</div>`,modal=>{
      modal.querySelector('#profile-save').onclick=()=>{if(challenge){toast('Arena uses fixed rules. Save setups outside Arena.');return;}const p=normalizePracticeProfile({name:modal.querySelector('#profile-name').value,language:settings.language,mode:practiceState.mode,level:settings.manualDifficultyByLanguage?.[settings.language]??null,length:settings.sessionLength,sprintSeconds:settings.sprintSeconds,timeTrialMode:settings.timeTrialMode,strictAccuracy:settings.strictAccuracy,accuracyGoal:settings.accuracyGoal,lookAheadCount:settings.lookAheadCount});if(!p){toast('Enter a setup name.','error');return;}const same=profiles.findIndex(x=>x.name.toLowerCase()===p.name.toLowerCase());if(same<0&&profiles.length>=12){toast('Delete a setup first (12 maximum).','error');return;}if(same>=0)profiles[same]=p;else profiles.push(p);settings.practiceProfiles=profiles;persistSettings();closeModal();toast('Practice setup saved.','success');refocus();};
      modal.querySelectorAll('[data-delete-profile]').forEach(b=>b.onclick=()=>{profiles.splice(Number(b.dataset.deleteProfile),1);settings.practiceProfiles=profiles;persistSettings();closeModal();toast('Practice setup removed.');refocus();});
      modal.querySelectorAll('[data-apply-profile]').forEach(b=>b.onclick=()=>{if(challenge)return;const p=profiles[Number(b.dataset.applyProfile)];if(!p)return;if(engine.startedAt&&!engine.finished&&!confirm('Apply this setup and start a new passage? Your unfinished passage remains available.'))return;Object.assign(settings,{language:p.language,sessionLength:p.length,sprintSeconds:p.sprintSeconds,timeTrialMode:p.timeTrialMode,strictAccuracy:p.strictAccuracy,accuracyGoal:p.accuracyGoal,lookAheadCount:p.lookAheadCount});settings.manualDifficultyByLanguage||={};settings.manualDifficultyByLanguage[p.language]=p.level;practiceState.currentText=null;practiceState.mode=p.mode;persistSettings();closeModal();routeTo('practice',{fresh:true,mode:p.mode});});
    });
  };

  const setFollowLabel=enabled=>{ui.follow.setAttribute('aria-pressed',String(enabled));ui.follow.textContent=enabled?'● Auto-follow':'○ Auto-follow';};
  const onFollowChange=e=>setFollowLabel(e.detail.enabled);
  engine.addEventListener('followchange',onFollowChange);
  ui.follow.onclick=()=>{engine.setFollowCursor(!engine.followCursor);settings.followCursor=engine.followCursor;persistSettings();refocus();};
  document.querySelector('#read-home').onclick=()=>{engine.setFollowCursor(true);settings.followCursor=true;persistSettings();refocus();};
  document.querySelector('#read-up').onclick=()=>{engine.browsePage(-1);refocus();};
  document.querySelector('#read-down').onclick=()=>{engine.browsePage(1);refocus();};
  const resizeText=delta=>{
    settings.textScale=typingFontScale((settings.textScale||1)+delta);
    textViewport.style.setProperty('--typing-font-size',`${Math.round((settings.language==='fa'?30:28)*settings.textScale)}px`);
    persistSettings();sizeControl.value=String(settings.textScale);engine._invalidateMarkers();engine.scrollToCurrent(true);refocus();
  };
  document.querySelector('#read-zoom-out').onclick=()=>resizeText(-.1);
  document.querySelector('#read-zoom-in').onclick=()=>resizeText(.1);

  // Idle guardian: long thinking/away time should not count as physical typing.
  // It cannot fire before the first character and does no synchronous work in
  // the keydown path. The status/control is always visible and opt-out exists.
  let lastActivity=performance.now();
  const onActivity=()=>{lastActivity=performance.now();};
  engine.addEventListener('next',onActivity);
  const sprintGuardian=setInterval(()=>{
    if(disposed || !engine.startedAt || engine.finished || engine.paused)return;
    if(timeTrial){if(timeTrialRemaining(engine._activeDuration(),timeTrial)===0)engine.finishTimeTrial();return;}
    const seconds=settings.sprintSeconds||0;if(!seconds)return;
    const left=timeRemaining(engine._activeDuration(),seconds);
    if(left!==lastSprintPaint){lastSprintPaint=left;sprintStatus.textContent=`Sprint · ${Math.floor(left/60)}:${String(left%60).padStart(2,'0')} left`;}
    if(left===0)engine.finishSprint();
  },250);
  sprintStatus.textContent=timeTrial?`${trialName} trial · ${Math.round(timeTrial.allowanceMs/1000)}s budget`:settings.sprintSeconds?`Sprint · ${settings.sprintSeconds/60} min after first key`:'Untimed practice';
  const idleGuardian=setInterval(()=>{
    if(timeTrial || !engine.startedAt || engine.paused || engine.finished || !settings.idlePauseSeconds)return;
    if(performance.now()-lastActivity >= settings.idlePauseSeconds*1000){engine.pause('idle');showPause('Idle pause');}
  },2000);
  // Do not pause an untouched session on the transient focus changes that
  // WebKitGTK/KDE can emit while a frameless AppImage is appearing.  Pausing
  // before the first key was the source of the occasional 'frozen at start'
  // experience.
  const onBlur=()=>{if(!timeTrial && settings.pauseWhenUnfocused&&!engine.finished&&engine.startedAt){engine.pause('window');showPause();}};window.addEventListener('blur',onBlur);
  function showPause(label='Paused'){
    if(document.querySelector('.pause-cover'))return;
    const cover=document.createElement('div');cover.className='pause-cover';
    cover.innerHTML=`<div class="pause-box"><h3>${esc(label)}</h3><p>Only active typing time is scored. Resume when ready; your position is preserved.</p><button class="btn primary">Resume typing</button></div>`;
    document.querySelector('#typing-card')?.append(cover);
    cover.querySelector('button').onclick=()=>{cover.remove();engine.resume();lastActivity=performance.now();refocus();engine.scrollToCurrent(true);};
  }
  document.querySelectorAll('[data-lang]').forEach(b=>b.onclick=async()=>{settings.language=b.dataset.lang;progressFilter=settings.language;practiceState.level=activeDifficulty(settings.language);practiceState.currentText=null;persistSettings();await routeTo('practice',{fresh:true});});
  document.querySelector('#practice-mode').onchange=e=>{practiceState.mode=e.target.value;practiceState.currentText=null;routeTo('practice',{fresh:true});};
  document.querySelector('#practice-level').onchange=e=>{
    settings.manualDifficultyByLanguage||={};
    settings.manualDifficultyByLanguage[settings.language]=e.target.value==='auto'?null:Number(e.target.value);
    practiceState.level=activeDifficulty(settings.language);
    persistSettings();practiceState.currentText=null;routeTo('practice',{fresh:true});
  };
  document.querySelector('#practice-length').onchange=e=>{settings.sessionLength=e.target.value;persistSettings();practiceState.currentText=null;routeTo('practice',{fresh:true});};
  document.querySelector('#practice-sprint').onchange=e=>{if(e.target.value==='custom'){const value=prompt('Custom active-time limit (5–600 seconds)',String(settings.sprintSeconds||60));if(value===null||!normalizeSprintSeconds(value)){e.target.value=String(settings.sprintSeconds);return;}settings.sprintSeconds=normalizeSprintSeconds(value);}else settings.sprintSeconds=normalizeSprintSeconds(e.target.value);if(settings.sprintSeconds)settings.timeTrialMode='off';persistSettings();routeTo('practice',{text:practiceState.currentText});};
  document.querySelector('#practice-time-trial').onchange=e=>{settings.timeTrialMode=normalizeTimeTrialMode(e.target.value);if(settings.timeTrialMode!=='off')settings.sprintSeconds=0;persistSettings();routeTo('practice',{text:practiceState.currentText});};
  document.querySelector('#practice-accuracy-goal').onchange=e=>{settings.accuracyGoal=Number(e.target.value);persistSettings();const goal=document.querySelector('#precision-goal-value');if(goal)goal.textContent=settings.accuracyGoal?`${settings.accuracyGoal}%`:'OFF';const status=document.querySelector('#precision-goal-status');if(status)status.textContent=settings.accuracyGoal?'Goal updated; the next progress sample will evaluate it.':'Precision goal disabled.';};
  document.querySelector('#practice-lookahead').onchange=e=>{settings.lookAheadCount=Number(e.target.value);persistSettings();lookaheadStrip.hidden=settings.lookAheadCount===0;drawLookahead(engine.index);};
  document.querySelector('#practice-frame-profile').onclick=async e=>{
    const button=e.currentTarget,out=document.querySelector('#practice-frame-result');
    if(frameProbeAbort){frameProbeAbort.abort();frameProbeAbort=null;return;}
    frameProbeAbort=new AbortController();const controller=frameProbeAbort;
    button.textContent='Stop probe';out.textContent='Recording real frame times for 8 seconds. Keep typing normally…';
    engine.focusInput();
    const result=await profileFrames({durationMs:8000,signal:controller.signal,isVisible:()=>document.visibilityState!=='hidden'});
    if(disposed||controller!==frameProbeAbort)return;
    frameProbeAbort=null;button.textContent='8s frame probe';
    recordFrameProbe(result,'practice');
    out.textContent=result.reason==='complete'?`${result.fps} FPS avg · p95 ${result.p95Ms}ms · worst ${result.worstMs}ms · ${result.longFrames} stalled frames · ${result.quality}`:
      result.reason==='hidden'?'Stopped: window became hidden.':'Probe cancelled.';
    out.dataset.quality=result.quality;
  };
  document.querySelector('#zen-practice').onclick=()=>{settings.zenPractice=!settings.zenPractice;persistSettings();document.querySelector('#zen-practice').textContent=settings.zenPractice?'Exit Zen':'Zen';};
  const bookmarksKey='keyflow.saved-passages';
  const updateBookmarkLabel=()=>{const stored=boundedBookmarks(loadJson(bookmarksKey,[]));const saved=stored.some(x=>x.key===bookmarkKey(text.text));document.querySelector('#bookmark-text').textContent=saved?'★ Saved passage':'☆ Save passage';};
  updateBookmarkLabel();
  document.querySelector('#bookmark-text').onclick=()=>{const stored=boundedBookmarks(loadJson(bookmarksKey,[]));const key=bookmarkKey(text.text);const idx=stored.findIndex(x=>x.key===key);if(idx>=0){stored.splice(idx,1);toast('Passage removed from saved collection.');}else{stored.push({key,text:text.text,language:settings.language,title:text.title,level:text.level||practiceState.level,savedAt:Date.now()});toast('Passage saved for future practice.','success');}saveJson(bookmarksKey,boundedBookmarks(stored));updateBookmarkLabel();};
  document.querySelector('#practice-tools-toggle').onclick=e=>{
    const opened=document.querySelector('.practice-toolbar').classList.toggle('tools-open');
    e.currentTarget.setAttribute('aria-expanded',String(opened));
    engine.focusInput();
  };
  document.querySelector('#practice-details-toggle').onclick=e=>{
    const opened=document.querySelector('#typing-card').classList.toggle('details-open');
    e.currentTarget.setAttribute('aria-expanded',String(opened));
    // Deliberate user-triggered layout change: the engine must re-measure the
    // fixed caret overlay afterwards. No automatic collapsing mid-keystroke.
    engine._invalidateMarkers();requestAnimationFrame(()=>engine.scrollToCurrent(true));engine.focusInput();
  };
  document.querySelectorAll('[data-studio-routine]').forEach(button=>button.onclick=()=>{
    const preset=studioPreset(button.dataset.studioRoutine);if(!preset)return;
    if(preset.source==='code'){
      const workout=codeWorkout('python');
      if(!workout){toast('Code workout is temporarily unavailable.','error');return;}
      settings.zenPractice=false;persistSettings();practiceState.mode='text';
      routeTo('practice',{text:workout,mode:'text'});return;
    }
    settings.sessionLength=preset.sessionLength;
    settings.zenPractice=preset.zenPractice;
    practiceState.mode=preset.mode;practiceState.currentText=null;persistSettings();
    routeTo('practice',{fresh:true,mode:preset.mode});
  });
  document.querySelector('#new-text').onclick=()=>{practiceState.currentText=null;routeTo('practice',{fresh:true});};
  document.querySelector('#retry-text').onclick=()=>routeTo('practice',{text:practiceState.currentText});
  document.querySelector('#accuracy-lock').onclick=()=>{settings.strictAccuracy=!settings.strictAccuracy;persistSettings();routeTo('practice',{text:practiceState.currentText});};
  document.querySelector('#pause-toggle').onclick=()=>{if(engine.finished||timeTrial)return;engine.pause('manual');showPause();};
  document.querySelector('#focus-toggle').onclick=()=>{settings.focusMode=!settings.focusMode;persistSettings();document.querySelector('#focus-toggle').textContent=settings.focusMode?'Exit focus':'Focus';};
  document.querySelector('#audio-coach').onclick=async()=>{if(!settings.soundEnabled){settings.soundEnabled=true;settings.keySounds=true;if(settings.soundVolume<.2)settings.soundVolume=.46;persistSettings();applyAudioSettings({soundEnabled:true,soundVolume:settings.soundVolume,keyClickSounds:true,soundProfile:settings.soundProfile});}const status=await testAudio();const b=document.querySelector('#audio-coach');if(b){b.classList.add('on');b.innerHTML=`<span class="dot"></span><strong>Audio coach ${status.state==='active'?'ACTIVE':'ON'}</strong><span>comfort mix</span>`;}updateAudioRuntime();};
  document.querySelector('#voice-quick-toggle').onclick=e=>{const sequence=['off','mistakes','milestones','all'];settings.voiceCoachMode=sequence[(sequence.indexOf(settings.voiceCoachMode)+1)%sequence.length];const result=configureVoiceCoach({mode:settings.voiceCoachMode,voiceId:settings.voiceCoachId,rate:settings.voiceCoachRate,volume:settings.voiceCoachVolume});persistSettings();e.currentTarget.querySelector('strong').textContent=settings.voiceCoachMode;if(settings.voiceCoachMode!=='off'&&!result.available)toast('No on-device speech voices detected. Install a local voice or use Cuelume sound cues.','error',6000);else if(settings.voiceCoachMode!=='off')announceVoice('complete','Voice coach is ready.',{force:true});};
  return()=>{disposed=true;frameProbeAbort?.abort();stopVoiceCoach();clearTimeout(checkpointTimer);if(!engine.finished)commitCheckpoint();document.removeEventListener('visibilitychange',saveOnHidden);clearInterval(idleGuardian);clearInterval(sprintGuardian);clearTimeout(initialFreshTimer);if(freshIdleHandle)window.cancelIdleCallback?.(freshIdleHandle);cancelAnimationFrame(hintRaf);if(heatmapIdle)clearTimeout(heatmapIdle);clearTimeout(ghostLookupTimer);engine.destroy();window.removeEventListener('blur',onBlur);window.removeEventListener('keyflow-audio-status',onAudioStatus);};
}

async function renderProgress(serial=routeSerial){
  const job=++statsJob;
  if(statsWorker){statsWorker.terminate();statsWorker=null;}
  if(progressFilter==='all')progressFilter=settings.language;
  const started=performance.now();
  view.innerHTML='<div class="practice-loading" role="status"><strong>Opening Stats…</strong><span>Reading a bounded page of history in the background.</span></div>';
  let payload;
  try{
    if(typeof Worker==='undefined')throw Error('Worker unavailable');
    payload=await new Promise((resolve,reject)=>{
      const worker=new Worker(new URL('./core/stats-worker.js',import.meta.url),{type:'module'});statsWorker=worker;
      const deadline=setTimeout(()=>{worker.terminate();if(statsWorker===worker)statsWorker=null;reject(Error('Stats worker timeout'));},5000);
      worker.onmessage=({data})=>{clearTimeout(deadline);worker.terminate();if(statsWorker===worker)statsWorker=null;data.error?reject(Error(data.error)):resolve(data);};
      worker.onerror=e=>{clearTimeout(deadline);worker.terminate();if(statsWorker===worker)statsWorker=null;reject(Error(e.message||'Stats worker failed'));};
      worker.postMessage({language:progressFilter,offset:statsOffset,cohort:statsCohort});
    });
  }catch(error){
    if(serial!==routeSerial||job!==statsJob)return;
    // Restricted webviews may disable workers. Yield before a small, compact query.
    await new Promise(requestAnimationFrame);
    try{const rows=await getRecentSessions({language:progressFilter,limit:STATS_PAGE_SIZE+1,offset:statsOffset,compact:true});const hasMore=rows.length>STATS_PAGE_SIZE;const page=hasMore?rows.slice(1):rows;payload={rows:page,hasMore,...statsPage(page,statsCohort)};}catch(e){if(serial===routeSerial&&job===statsJob)view.textContent='Stats unavailable: '+e.message;return;}
  }
  if(serial!==routeSerial||job!==statsJob)return;
  const {rows:sessions,comparable,agg,en,fa,cohorts,cohort,hasMore}=payload;
  statsCohort=cohort;
  const recent=sessions.slice().reverse();
  const suggestedMapper=layoutMapper(progressFilter);
  const today=agg.daily.find(d=>d.date===localDateKey(new Date()))||{minutes:0};
  const goalPct=Math.min(100,(today.minutes/Math.max(1,settings.dailyMinutes))*100);
  const quests=dailyQuests(comparable,{dailyMinutes:settings.dailyMinutes,language:progressFilter});
  const target=progressFilter==='fa'?settings.persianTargetWpm:progressFilter==='en'?settings.englishTargetWpm:Math.max(settings.persianTargetWpm,settings.englishTargetWpm);
  const coach=coachRecommendation(agg,target);
  const rankLang=progressFilter==='all'?settings.language:progressFilter;const profile=profileForLanguage(progression,rankLang);const rankInfo=rankProgress(profile);const curriculum=curriculumFor(agg,target,profile);
  view.innerHTML=`<div class="view-inner wide">
    <div class="page-head"><div><div class="eyebrow">Reliable local analytics · anomalous timing excluded</div><h1>Progress with signal.</h1><p>Net WPM = (advanced characters / 5 − uncorrected errors) / active minutes, clamped at zero. Accuracy = correct attempts / all attempts. Physical-key zones are estimates, not observed finger use.</p></div><div class="segmented"><button data-filter="en" class="${progressFilter==='en'?'active':''}">English</button><button data-filter="fa" class="${progressFilter==='fa'?'active':''}">فارسی</button><button data-filter="de" class="${progressFilter==='de'?'active':''}">Deutsch</button></div></div>
    <section class="panel stats-page-controls"><label class="field">Comparable rules · language / mode / tier / time / accuracy / pause<select id="stats-cohort" class="select">${cohorts.map(c=>`<option value="${esc(c)}" ${c===cohort?'selected':''}>${esc(c)}</option>`).join('')}</select></label><p class="muted small">Showing ${comparable.length} comparable runs on this ${sessions.length}-record page. WPM = net five-character words per active minute; accuracy = correct recorded attempts / all recorded attempts. No cross-language or cross-rule averages.</p><div class="head-actions"><button id="stats-newer" class="btn" ${statsOffset?'':'disabled'}>Newer</button><button id="stats-older" class="btn" ${hasMore?'':'disabled'}>Older</button><span>Page ${1+statsOffset/STATS_PAGE_SIZE} · <span id="stats-load-ms">…</span></span></div></section>
    <div class="rank-banner panel"><div><div class="eyebrow">Skill rank · ${langName(rankLang)}</div><h2>Rank ${rankInfo.rank.rank} · ${esc(rankInfo.rank.name)}</h2><p>${profile.xp||0} XP · ${rankInfo.remaining?`${rankInfo.remaining} XP to ${esc(rankInfo.next.name)}`:'top rank reached'}</p></div><div class="rank-progress"><div class="bar"><i style="width:${Math.round(rankInfo.progress*100)}%"></i></div><strong>${Math.round(rankInfo.progress*100)}%</strong></div></div>
    <div class="stat-grid stat-grid-eight">
      <div class="panel stat-card"><span class="label">Average speed</span><strong>${Math.round(agg.averageWpm)} WPM</strong><small>median ${Math.round(agg.medianWpm)} · recent ${Math.round(agg.recentAverageWpm)}</small></div>
      <div class="panel stat-card"><span class="label">Burst speed</span><strong>${Math.round(agg.averageBurstWpm)} WPM</strong><small>best short clean windows</small></div>
      <div class="panel stat-card"><span class="label">Accuracy</span><strong>${fmt1(agg.accuracy)}%</strong><small>${fmt1(agg.errorsPer1000)} errors / 1k</small></div>
      <div class="panel stat-card"><span class="label">Flow score</span><strong>${Math.round(agg.averageFlowScore)}</strong><small>accuracy + rhythm + balance</small></div>
      <div class="panel stat-card"><span class="label">Consistency</span><strong>${Math.round(agg.averageConsistency)}%</strong><small>median key ${Math.round(agg.medianIntervalMs)} ms</small></div>
      <div class="panel stat-card"><span class="label">Mapped key-side balance</span><strong>${Math.round(agg.handBalance)}%</strong><small>Physical key positions, not observed fingers</small></div>
      <div class="panel stat-card"><span class="label">Input latency p95</span><strong>${agg.inputDelayP95<1?fmt1(agg.inputDelayP95):Math.round(agg.inputDelayP95)} ms</strong><small>UI queue, not finger speed</small></div>
      <div class="panel stat-card"><span class="label">Timing reliability</span><strong>${Math.round(agg.reliabilityRate)}%</strong><small>${agg.anomalousSessions} anomalous run${agg.anomalousSessions===1?'':'s'} ignored</small></div>
    </div>
    <section class="panel coach-strip"><div><div class="eyebrow">Next useful session</div><strong>${esc(coach.title)}</strong><p>${esc(coach.text)}</p></div><button id="coach-action" class="btn primary">${esc(coach.action)}</button></section>
    <section class="panel curriculum-card"><div class="chart-title"><div><div class="eyebrow">Daily quests · local only</div><h3>Three ways to progress today</h3></div></div><div class="quest-grid">${quests.map(q=>`<div class="quest"><strong>${esc(q.name)} ${q.complete?'✓':''}</strong><p>${esc(q.description)}</p><div class="bar"><i style="width:${Math.round(q.progress*100)}%"></i></div></div>`).join('')}</div></section>
    <section class="panel curriculum-card"><div class="chart-title"><div><div class="eyebrow">Three-session curriculum</div><h3>What to do next</h3></div><span class="pill">rank-aware</span></div><div class="curriculum-grid">${curriculum.map((x,i)=>`<button class="curriculum-step" data-plan="${i}"><span>${i+1}</span><strong>${esc(x.title)}</strong><small>${esc(x.why)}</small></button>`).join('')}</div></section>
    <div class="dashboard-grid">
      <section class="panel chart-card"><div class="chart-title"><div><div class="eyebrow">Daily reliable average</div><h3>Speed trend</h3></div><span class="pill">${progressFilter==='all'?'all languages':langName(progressFilter)}</span></div><canvas id="speed-chart" class="chart"></canvas></section>
      <section class="panel list-card"><div class="chart-title"><div><div class="eyebrow">Error fingerprint</div><h3>Weak characters</h3></div></div><div class="data-list">${agg.weakKeys.slice(0,8).map(k=>`<div class="data-row"><strong>${esc(k.char===' '?'␠':k.char)}</strong><span>${fmt1(k.errorRate)}% error</span><span>${Math.round(k.avgLatency)} ms · ${esc(fingerForCode(suggestedMapper.hintFor(k.char,progressFilter)?.code)||'no mapped finger')}</span></div>`).join('')||'<div class="empty">More sessions are needed.</div>'}</div><p class="muted small">Suggested finger from the selected physical layout, not observed finger movement.</p></section>
      <section class="panel list-card"><div class="chart-title"><div><div class="eyebrow">Movement, not just letters</div><h3>Slow / error transitions</h3></div><button id="train-pairs" class="btn small-btn">Train them</button></div><div class="data-list">${agg.weakPairs.slice(0,8).map(k=>`<div class="data-row"><strong>${esc(k.pair)}</strong><span>${fmt1(k.errorRate)}% error</span><span>${Math.round(k.avgLatency)} ms</span></div>`).join('')||'<div class="empty">Transition data appears after longer sessions.</div>'}</div></section>
      <section class="panel list-card"><div class="chart-title"><div><div class="eyebrow">Recent</div><h3>Sessions</h3></div></div><div class="data-list">${recent.map(s=>`<div class="data-row"><div><strong>${esc(s.title||langName(s.language))}</strong><span style="display:block">${new Date(s.startedAt).toLocaleString()}</span></div><span>${s.summary?.reliable===false?'timing anomaly':`${Math.round(s.summary?.wpm||0)} WPM · ${Math.round(s.summary?.accuracy||0)}%`}</span><button class="btn small-btn" data-replay="${esc(s.id)}">Replay</button></div>`).join('')||'<div class="empty">No sessions yet.</div>'}</div></section>
      <section class="panel list-card"><div class="chart-title"><div><div class="eyebrow">Flow diagnostics</div><h3>Corrections and pauses</h3></div></div><div class="data-list"><div class="data-row"><strong>Correction rate</strong><span>${fmt1(agg.correctionRate)}%</span><span>${agg.backspaces} backspaces</span></div><div class="data-row"><strong>Long pauses</strong><span>${agg.longPauses}</span><span>≥ 1 second</span></div><div class="data-row"><strong>Trend</strong><span>${agg.trendWpm>=0?'+':''}${fmt1(agg.trendWpm)} WPM</span><span>recent vs prior 5</span></div><div class="data-row"><strong>Reliable PB</strong><span>${Math.round(agg.bestWpm)} WPM</span><span>${agg.reliableSessions}/${agg.sessions} scored</span></div></div></section>
      <section class="panel progress-heatmap"><div class="chart-title"><div><div class="eyebrow">Physical error map</div><h3>Keyboard heatmap</h3></div><span class="pill">error + latency</span></div><div id="progress-keyboard" class="keyboard compact-keyboard"></div></section>
    </div>
    <section class="panel goal-card"><div><div class="eyebrow">Today's goal</div><strong>${Math.round(today.minutes)} / ${settings.dailyMinutes} minutes</strong></div><div class="bar"><i style="width:${goalPct}%"></i></div></section>
  </div>`;
  requestAnimationFrame(()=>{if(serial!==routeSerial||job!==statsJob)return;drawLineChart(document.querySelector('#speed-chart'),agg.daily.slice(-30));document.querySelector('#stats-load-ms').textContent=Math.round(performance.now()-started)+' ms to chart';});
  document.querySelector('#stats-cohort').onchange=e=>{statsCohort=e.target.value;renderProgress();};
  document.querySelector('#stats-newer').onclick=()=>{statsOffset=Math.max(0,statsOffset-STATS_PAGE_SIZE);statsCohort='';renderProgress();};
  document.querySelector('#stats-older').onclick=()=>{statsOffset+=STATS_PAGE_SIZE;statsCohort='';renderProgress();};
  const heatLanguage=progressFilter==='all'?settings.language:progressFilter;const heatKeyboard=new KeyboardView(document.querySelector('#progress-keyboard'),layoutMapper(heatLanguage));heatKeyboard.setHeatmap(agg.weakKeys);
  document.querySelector('#coach-action').onclick=()=>{if(coach.route){routeTo(coach.route);return;}if(coach.harder)practiceState.level=Math.min(5,practiceState.level+1);practiceState.mode=coach.mode||'text';practiceState.currentText=null;routeTo('practice',{mode:practiceState.mode,fresh:true});};
  document.querySelectorAll('[data-plan]').forEach(b=>b.onclick=()=>{const step=curriculum[Number(b.dataset.plan)];if(!step)return;practiceState.mode=step.mode;practiceState.currentText=null;if(step.title.toLowerCase().includes('endurance'))settings.sessionLength='endurance';routeTo('practice',{mode:step.mode,fresh:true});});
  document.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{progressFilter=b.dataset.filter;statsOffset=0;statsCohort='';renderProgress();});
  document.querySelector('#train-pairs').insertAdjacentHTML('afterend','<button id="target-map" class="btn small-btn">Explore error map</button>');document.querySelector('#target-map').onclick=()=>openTargetMap(agg,progressFilter);
  document.querySelector('#train-pairs').onclick=()=>{settings.language=progressFilter;persistSettings();practiceState.level=activeDifficulty(progressFilter);practiceState.mode='weak';practiceState.currentText=null;routeTo('practice',{mode:'weak',fresh:true});};
  document.querySelectorAll('[data-replay]').forEach(b=>b.onclick=async()=>{const s=await getSessionById(b.dataset.replay).catch(()=>null);if(s&&serial===routeSerial&&job===statsJob)showReplay(s);});
}

async function showReplay(session){
  if(!session?.text){toast('This older session has no replay text stored.','error');return;}
  const timeline=buildReplayTimeline(session);
  if(!timeline.steps.length){toast('This session has no recorded keystrokes to replay.','error');return;}
  openModal(`<div class="eyebrow">Keystroke replay · single-frame scheduler</div><h2>${esc(session.title||'Session')}</h2><p class="muted small">Seek to any moment, slow down difficult transitions, and inspect your real corrections. No playback timer storm.</p><div class="replay-viewport"><div id="replay-text" class="typing-text ${session.language==='fa'?'rtl':''}" dir="${session.language==='fa'?'rtl':'ltr'}" style="height:260px;font-family:${esc(fontFamily(session.language,settings.fontsByLanguage[session.language]))}"></div><div id="replay-overlay" class="replay-overlay" aria-hidden="true"></div></div><div class="replay-controls"><input id="replay-scrub" type="range" min="0" max="1000" value="0" aria-label="Seek through the typing session"><div class="replay-control-row"><button id="replay-back" class="btn small-btn" aria-label="Previous keystroke">← Key</button><button id="replay-start" class="btn primary small-btn">▶ Play</button><button id="replay-forward" class="btn small-btn" aria-label="Next keystroke">Key →</button><label class="tiny dim">Speed <select id="replay-speed" class="select"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select></label><button id="replay-follow" class="btn ghost small-btn" aria-pressed="true">● Follow</button><span class="spacer"></span><span id="replay-time" class="muted small">0:00</span></div></div><div id="replay-state" class="replay-state" role="status" aria-live="off">Ready · ${timeline.steps.length} recorded actions · ${timeline.mistakes} mistakes · ${timeline.backspaces} corrections${timeline.truncated?' · older history truncated':''}</div><div class="head-actions"><button id="replay-practice" class="btn primary">Practice this text again</button><button id="replay-close" class="btn ghost">Close</button></div>`,modal=>{
    const host=modal.querySelector('#replay-text'),overlay=modal.querySelector('#replay-overlay');
    const scrub=modal.querySelector('#replay-scrub'),stateLabel=modal.querySelector('#replay-state'),timeLabel=modal.querySelector('#replay-time');
    const playBtn=modal.querySelector('#replay-start'),followBtn=modal.querySelector('#replay-follow');
    host.lang=session.language==='fa'?'fa':'en';
    const chars=graphemes(session.text,session.language);
    const offsets=new Array(chars.length+1);let off=0;for(let i=0;i<chars.length;i++){offsets[i]=off;off+=chars[i].length;}offsets[chars.length]=off;
    const textNode=document.createTextNode(session.text),run=document.createElement('div');run.className='typing-glyph-layer';run.append(textNode);host.append(run);
    const caret=document.createElement('span');caret.className='typing-marker current replay-marker';
    const mistakes=Array.from({length:8},()=>{const mark=document.createElement('span');mark.className='typing-marker wrong replay-marker';return mark;});
    for(const mark of [caret,...mistakes])mark.style.display='none';overlay.append(caret,...mistakes);
    const rangeAt=index=>{if(index<0||index>=chars.length)return null;const range=document.createRange();range.setStart(textNode,offsets[index]);range.setEnd(textNode,offsets[index+1]);return range;};
    let elapsed=0,speed=1,playing=false,follow=true,frame=0,geometryFrame=0,startPerf=0,startElapsed=0,lastCount=-1,lastSecond=-1;
    const readRect=index=>{const range=rangeAt(index);if(!range)return null;const rects=range.getClientRects();return [...rects].find(r=>r.width>0&&r.height>0)||range.getBoundingClientRect();};
    const moveMarker=(mark,rect,viewBox)=>{
      if(!rect||rect.bottom<=viewBox.top||rect.top>=viewBox.bottom||rect.right<=viewBox.left||rect.left>=viewBox.right){mark.style.display='none';return;}
      const x=Math.max(0,rect.left-viewBox.left),y=Math.max(0,rect.top-viewBox.top);
      mark.style.left=`${x}px`;mark.style.top=`${y}px`;
      mark.style.width=`${Math.min(viewBox.width-x,Math.max(2,rect.width))}px`;
      mark.style.height=`${Math.min(viewBox.height-y,Math.max(12,rect.height))}px`;
      mark.style.display='block';
    };
    const paintGeometry=()=>{
      if(!host.isConnected)return;
      const state=replayAt(timeline,elapsed),viewBox=host.getBoundingClientRect();
      const current=Math.min(chars.length-1,Math.max(0,state.cursor));
      const visible=state.visibleErrors;
      // Read all Range rectangles before modifying marker CSS properties.
      const caretRect=readRect(current),wrongRects=visible.map(readRect);
      moveMarker(caret,caretRect,viewBox);
      for(let i=0;i<mistakes.length;i++)moveMarker(mistakes[i],wrongRects[i],viewBox);
    };
    const scheduleGeometry=()=>{if(geometryFrame)return;geometryFrame=requestAnimationFrame(()=>{geometryFrame=0;paintGeometry();});};
    const followCursor=state=>{
      if(!follow||!state.step)return;
      const index=Math.min(chars.length-1,Math.max(0,state.cursor));
      const rect=readRect(index),box=host.getBoundingClientRect();if(!rect)return;
      if(rect.top<box.top+box.height*.18)host.scrollTop+=rect.top-box.top-box.height*.26;
      else if(rect.bottom>box.bottom-box.height*.16)host.scrollTop+=rect.bottom-box.bottom+box.height*.27;
    };
    const repaint=force=>{
      const state=replayAt(timeline,elapsed);
      if(force||state.count!==lastCount){
        lastCount=state.count;
        scrub.value=String(Math.round(state.elapsedMs/Math.max(1,timeline.durationMs)*1000));
        const entry=state.step,last=entry?.type==='backspace'?'⌫ Backspace':entry?`${printablePracticeKey(entry.actual)} ${entry.correct?'✓':'≠ '+printablePracticeKey(entry.expected)}`:'Ready';
        stateLabel.textContent=`${state.count}/${state.total} actions · ${state.typed} keys · ${state.mistakes} errors · ${state.backspaces} backspaces · Last: ${last}`;
        followCursor(state);scheduleGeometry();
      }
      const second=Math.floor(elapsed/1000);
      if(force||second!==lastSecond){lastSecond=second;timeLabel.textContent=`${formatReplayTime(elapsed)} / ${formatReplayTime(timeline.durationMs)}`;}
    };
    const pause=()=>{playing=false;if(frame)cancelAnimationFrame(frame);frame=0;playBtn.textContent='▶ Play';};
    const tick=()=>{
      if(!playing||!host.isConnected)return;
      frame=0;elapsed=Math.min(timeline.durationMs,startElapsed+(performance.now()-startPerf)*speed);
      repaint(false);
      if(elapsed>=timeline.durationMs){pause();return;}
      frame=requestAnimationFrame(tick);
    };
    const play=()=>{
      if(playing){pause();return;}
      if(elapsed>=timeline.durationMs)elapsed=0;
      playing=true;startPerf=performance.now();startElapsed=elapsed;playBtn.textContent='Ⅱ Pause';frame=requestAnimationFrame(tick);
    };
    const seek=ms=>{elapsed=Math.max(0,Math.min(timeline.durationMs,ms));if(playing){startPerf=performance.now();startElapsed=elapsed;}repaint(true);};
    const step=direction=>{pause();const state=replayAt(timeline,elapsed),next=Math.max(0,Math.min(timeline.steps.length,state.count+direction));seek(next?timeline.steps[next-1].atMs:0);};
    playBtn.onclick=play;
    modal.querySelector('#replay-back').onclick=()=>step(-1);
    modal.querySelector('#replay-forward').onclick=()=>step(1);
    scrub.oninput=e=>seek(Number(e.target.value)/1000*timeline.durationMs);
    modal.querySelector('#replay-speed').onchange=e=>{speed=Number(e.target.value)||1;if(playing){startElapsed=elapsed;startPerf=performance.now();}};
    followBtn.onclick=()=>{follow=!follow;followBtn.setAttribute('aria-pressed',String(follow));followBtn.textContent=follow?'● Follow':'○ Browse';if(follow){followCursor(replayAt(timeline,elapsed));scheduleGeometry();}};
    const onScroll=()=>scheduleGeometry();host.addEventListener('scroll',onScroll,{passive:true});window.addEventListener('scroll',onScroll,true);window.addEventListener('resize',onScroll,{passive:true});
    modalCleanup=()=>{pause();if(geometryFrame)cancelAnimationFrame(geometryFrame);host.removeEventListener('scroll',onScroll);window.removeEventListener('scroll',onScroll,true);window.removeEventListener('resize',onScroll);};
    modal.querySelector('#replay-close').onclick=closeModal;
    modal.querySelector('#replay-practice').onclick=()=>{closeModal();routeTo('practice',{text:{id:`replay-${session.id}`,title:session.title||'Replay text',text:session.text,language:session.language,level:Number(session.level)||3,source:'replay'}});};
    repaint(true);
  });
}

async function renderLibrary(serial=routeSerial){
  const job=++libraryJob;if(libraryWorker){libraryWorker.terminate();libraryWorker=null;}
  view.innerHTML='<div class="practice-loading" role="status">Opening Library…</div>';
  const custom=await getCustomTextsCached();
  if(serial!==routeSerial||job!==libraryJob)return;
  const saved=boundedBookmarks(loadJson('keyflow.saved-passages',[])).map((x,i)=>({...x,id:`saved-${x.key||i}`,source:'saved',tags:['favorite','saved'],level:x.level||3}));
  const all=[...saved,...custom,...BUILTIN_TEXTS];
  const reviewState=loadJson('keyflow.review',{});
  const currentLang=settings.language;let q='';let level='all';let source='all';let order='default';let libPage=0;const pageSize=24;
  let history=new Map(),historyLoaded=false;
  const pendingAiId=getPendingAiDraft()?.id;
  view.innerHTML=`<div class="view-inner wide"><div class="page-head"><div><div class="eyebrow">Meaningful + no-repeat pool</div><h1>Text library.</h1><p>Original practical passages, public-domain classics, your imports, and validated AI drafts.</p></div><div class="head-actions"><button id="build-queue" class="btn">Build practice queue</button><button id="resume-queue" class="btn" ${smartQueue&&smartQueue.index<smartQueue.ids.length?'':'disabled'}>Resume queue</button><button id="add-custom" class="btn primary">Add / import text</button></div></div>
  <div class="segmented" style="margin-bottom:12px;width:max-content"><button data-lib-lang="en" class="${currentLang==='en'?'active':''}">English</button><button data-lib-lang="fa" class="${currentLang==='fa'?'active':''}">فارسی</button><button data-lib-lang="de" class="${currentLang==='de'?'active':''}">Deutsch</button></div>
  <div class="library-toolbar panel"><input id="lib-search" class="input" placeholder="Search title, content, or tag..."><select id="lib-level" class="select"><option value="all">All levels</option>${[1,2,3,4,5].map(x=>`<option value="${x}">Level ${x}</option>`).join('')}</select><select id="lib-source" class="select"><option value="all">All sources</option><option value="original">Original</option><option value="public-domain">Public domain</option><option value="ai">AI generated</option><option value="custom">My texts</option><option value="saved">★ Saved passages</option></select><select id="lib-history" class="select" aria-label="Practice history filter" disabled><option value="all">All texts</option><option value="practiced">Practiced</option><option value="completed">Completed</option><option value="unused">Never practiced (recent history)</option></select><select id="lib-order" class="select" aria-label="Sort passages"><option value="default">Default order</option><option value="title">Title A–Z</option><option value="shortest">Shortest first</option><option value="recent" disabled>Last practiced</option><option value="least" disabled>Least completed</option></select><span id="lib-history-status" class="muted small">Loading passage history…</span></div><div class="head-actions library-pager"><button id="lib-prev" class="btn">Previous</button><span id="lib-page" role="status"></span><button id="lib-next" class="btn">Next</button></div><div id="text-grid" class="text-grid"></div></div>`;
  const grid=document.querySelector('#text-grid');
  const draw=()=>{
    const list=orderLibrary(all.filter(t=>t.language===currentLang).filter(t=>level==='all'||String(t.level)===level).filter(t=>source==='all'||(source==='custom'?String(t.id).startsWith('custom-'):t.source===source)).filter(t=>!q||`${t.title} ${t.text} ${(t.tags||[]).join(' ')}`.toLowerCase().includes(q)).filter(t=>{const mode=document.querySelector('#lib-history')?.value||'all';const practiced=(history.get(t.id)?.started||0)>0;return !historyLoaded||mode==='all'||(mode==='completed'?(history.get(t.id)?.completions||0)>0:mode==='practiced'?practiced:!practiced);}),history,order,currentLang);
    libPage=Math.max(0,Math.min(libPage,Math.ceil(list.length/pageSize)-1));document.querySelector('#lib-page').textContent=`${list.length} passages · Page ${libPage+1} of ${Math.max(1,Math.ceil(list.length/pageSize))}`;document.querySelector('#lib-prev').disabled=libPage===0;document.querySelector('#lib-next').disabled=(libPage+1)*pageSize>=list.length;
    grid.innerHTML=list.slice(libPage*pageSize,(libPage+1)*pageSize).map(t=>`<article class="panel text-card ${t.language==='fa'?'rtl':''}"><div><span class="pill">${t.language==='fa'?'فا':t.language==='de'?'DE':'EN'} · L${esc(t.level||3)}</span>${reviewState[t.id]?(reviewState[t.id].dueAt<=Date.now()?'<span class="pill warn">Review due</span>':`<span class="pill good">Review ${new Date(reviewState[t.id].dueAt).toLocaleDateString()}</span>`):''} ${t.source==='public-domain'?'<span class="pill good">public domain</span>':''}${t.source==='ai'?`<span class="pill warn">AI · health ${esc(t.health??'?')}</span>`:''}${t.id===pendingAiId?'<span class="pill good">Saved · unfinished</span>':''}</div><h3>${esc(t.title)}</h3><p>${esc(t.text.length>420?t.text.slice(0,420)+'…':t.text)}</p><div class="tag-row">${(t.tags||[]).slice(0,4).map(x=>`<span class="tag">${esc(x)}</span>`).join('')}</div><div class="library-stats">${historyLoaded?(history.get(t.id)?.started?(()=>{const h=history.get(t.id);return `<strong>${h.started} practice starts · ${h.attempts} saved runs · ${h.completions} completed</strong><span>Best ${Math.round(h.bestWpm)} WPM · Avg ${Math.round(h.averageAccuracy)}% · ${h.uniqueDays} recorded days</span><span>Last: ${new Date(h.lastAt).toLocaleDateString()}</span>`;})():'<span>Not practiced yet</span>'):'<span>Loading practice history…</span>'}</div><footer><button class="btn ghost small-btn" data-details="${esc(t.id)}">Detailed stats</button><button class="btn primary small-btn" data-practice="${esc(t.id)}">Practice</button>${String(t.id).startsWith('custom-')||t.source==='ai'?`<button class="btn ghost small-btn danger" data-delete="${esc(t.id)}">Delete</button>`:`<span class="tiny dim">${esc(t.author||t.source||'builtin')}</span>`}</footer></article>`).join('')||'<div class="empty panel" style="grid-column:1/-1">No texts match these filters.</div>';
    grid.querySelectorAll('[data-details]').forEach(b=>b.onclick=()=>{
      const t=all.find(x=>x.id===b.dataset.details),h=history.get(b.dataset.details);
      if(!t)return;
      if(!historyLoaded){toast('Passage history is still loading or unavailable.','error');return;}
      openModal(`<div class="eyebrow">Per-passage practice record</div><h2 dir="auto">${esc(t.title)}</h2><details><summary>Full passage</summary><p dir="auto">${esc(t.text)}</p></details><p class="muted">${t.text.length} characters · ${esc(langName(t.language))} · tier ${esc(t.level||3)}</p><div class="stat-grid"><div class="panel stat-card"><span class="label">Practice starts</span><strong>${h?.started||0}</strong></div><div class="panel stat-card"><span class="label">Saved attempts</span><strong>${h?.attempts||0}</strong></div><div class="panel stat-card"><span class="label">Full completions</span><strong>${h?.completions||0}</strong></div><div class="panel stat-card"><span class="label">Best valid WPM</span><strong>${Math.round(h?.bestWpm||0)}</strong></div><div class="panel stat-card"><span class="label">Average accuracy</span><strong>${Math.round(h?.averageAccuracy||0)}%</strong></div><div class="panel stat-card"><span class="label">Typing minutes (allocated)</span><strong>${(h?.minutes||0).toFixed(1)}</strong></div><div class="panel stat-card"><span class="label">Different days</span><strong>${h?.uniqueDays||0}</strong></div></div><h3>Recent attempts</h3><div class="data-list">${(h?.runs||[]).map(r=>`<div class="data-row"><strong>${new Date(r.at).toLocaleString()}</strong><span>${Math.round(r.wpm)} WPM · ${Math.round(r.accuracy)}% accuracy${r.trial?` · ${r.trial.mode==='pro'?'Pro':'Intermediate'} deadline: ${r.trial.succeeded?'passed':'missed'} (${r.trial.score}/100)`:''}</span><span>${r.full?'Complete':'Partial'} · ${r.covered} chars</span></div>`).join('')||'<p class="muted">No finished session report yet. A practice start is counted only once typing begins.</p>'}</div>`);
    });
    grid.querySelectorAll('[data-practice]').forEach(b=>b.onclick=()=>{const t=all.find(x=>x.id===b.dataset.practice);if(t){
      // Every explicitly chosen AI passage is recoverable if the app closes before typing.
      if(t.source==='ai'){try{stagePendingAiDraft(t);}catch(error){toast('Restart recovery unavailable: '+error.message,'error');}}
      settings.language=t.language;persistSettings();practiceState.currentText=t;routeTo('practice',{text:t});
    }});
    grid.querySelectorAll('[data-delete]').forEach(b=>b.onclick=async()=>{const id=b.dataset.delete;
      try{await deleteText(id);if(getPendingAiDraft()?.id===id)discardPendingAiDraft();invalidateCustomTextCache();if(serial!==routeSerial||job!==libraryJob)return;toast('Text deleted.','success');renderLibrary();}
      catch(error){toast('Text deletion failed: '+error.message,'error');}
    });
  };
  draw();
  document.querySelectorAll('[data-lib-lang]').forEach(b=>b.onclick=()=>{settings.language=b.dataset.libLang;persistSettings();renderLibrary();});
  let searchTimer;document.querySelector('#lib-search').oninput=e=>{q=e.target.value.toLowerCase().trim();libPage=0;clearTimeout(searchTimer);searchTimer=setTimeout(()=>{if(job===libraryJob&&serial===routeSerial)draw();},140);};
  document.querySelector('#lib-prev').onclick=()=>{libPage--;draw();};document.querySelector('#lib-next').onclick=()=>{libPage++;draw();};
  document.querySelector('#lib-level').onchange=e=>{level=e.target.value;libPage=0;draw();};
  document.querySelector('#lib-source').onchange=e=>{source=e.target.value;libPage=0;draw();};
  document.querySelector('#lib-history').onchange=()=>{libPage=0;draw();};
  document.querySelector('#lib-order').onchange=e=>{order=e.target.value;libPage=0;draw();};
  const stillCurrent=()=>serial===routeSerial&&job===libraryJob;
  const publish=(rows,count)=>{if(!stillCurrent())return;history=new Map(rows);historyLoaded=true;document.querySelector('#lib-history').disabled=false;document.querySelectorAll('#lib-order option[disabled]').forEach(o=>o.disabled=false);document.querySelector('#lib-history-status').textContent=`History: last ${count} sessions in ${langName(currentLang)} (up to 2000)`;draw();};
  const fallback=async()=>{const aggregator=createPassageHistory(all.filter(t=>t.language===currentLang));let count=0;try{while(stillCurrent()&&count<2000){const rows=await getRecentSessions({language:currentLang,limit:Math.min(24,2000-count),offset:count});if(!stillCurrent()||!rows.length)break;aggregator.add(rows);count+=rows.length;await new Promise(resolve=>setTimeout(resolve,0));if(rows.length<24)break;}if(stillCurrent())publish([...aggregator.finish(getSeenState())],count);}catch{if(stillCurrent())document.querySelector('#lib-history-status').textContent='History temporarily unavailable';}};
  setTimeout(()=>{if(!stillCurrent())return;try{const worker=new Worker(new URL('./core/library-worker.js',import.meta.url),{type:'module'});libraryWorker=worker;const finish=()=>{worker.terminate();if(libraryWorker===worker)libraryWorker=null;};const deadline=setTimeout(()=>{finish();if(stillCurrent())fallback();},15000);worker.onmessage=({data})=>{clearTimeout(deadline);finish();if(!stillCurrent())return;data.error?fallback():publish(data.history,data.count);};worker.onerror=()=>{clearTimeout(deadline);finish();if(stillCurrent())fallback();};worker.postMessage({passages:all.filter(t=>t.language===currentLang),language:currentLang,seen:getSeenState()});}catch{fallback();}},40);
  document.querySelector('#add-custom').onclick=()=>openAddTextModal();document.querySelector('#build-queue').onclick=()=>openQueueBuilder(all,history);document.querySelector('#resume-queue').onclick=continueSmartQueue;
}

function openAddTextModal(prefill={}){
  openModal(`<div class="eyebrow">Local content</div><h2>Add or clean a text</h2><div class="field-row two"><label class="field">Language<select id="add-lang" class="select"><option value="en">English</option><option value="fa">فارسی</option><option value="de">Deutsch</option></select></label><label class="field">Title<input id="add-title" class="input" value="${esc(prefill.title||'')}"></label></div><label class="field" style="margin-top:12px">Paste text<textarea id="add-text" class="textarea" dir="auto">${esc(prefill.text||'')}</textarea></label><div id="add-health" class="status-line"></div><div class="head-actions" style="margin-top:12px"><button id="add-clean" class="btn">Clean for keyboard</button><button id="add-save" class="btn primary">Save text</button></div>`,modal=>{
    const lang=modal.querySelector('#add-lang');lang.value=prefill.language||settings.language;const area=modal.querySelector('#add-text');
    const evaluate=()=>{const layout=currentLayoutId(lang.value);const v=validatePracticeContent(area.value,{language:lang.value,layoutId:layout,calibration:settings.calibration[layout]||{},allowDiacritics:settings.allowPersianDiacritics,minLength:20});modal.querySelector('#add-health').textContent=`Content health ${v.health}/100${v.issues.length?' · '+v.issues.join(' '):' · ready'}`;return v;};
    area.oninput=evaluate;lang.onchange=evaluate;evaluate();
    modal.querySelector('#add-clean').onclick=()=>{area.value=cleanImportedText(area.value,lang.value,{allowDiacritics:settings.allowPersianDiacritics});evaluate();};
    modal.querySelector('#add-save').onclick=async()=>{const v=evaluate();if(!v.ok){toast('Fix content validation issues before saving: '+v.issues.join(' '),'error',5500);return;}const t={id:`custom-${crypto.randomUUID()}`,language:lang.value,title:modal.querySelector('#add-title').value.trim()||'My text',text:v.text,level:3,tags:['custom'],source:'custom',createdAt:Date.now(),health:v.health};await saveText(t);invalidateCustomTextCache();closeModal();toast('Text saved locally.','success');settings.language=t.language;persistSettings();routeTo('library');};
  });
}

async function renderAi(serial=routeSerial){
  let lastProviderModels=[]; // catalog belongs to this route/provider, never a previous AI screen
  // Show usable AI controls immediately. The previous implementation blocked
  // navigation on two IndexedDB queries just to prefill weak characters;
  // duplicate references are already loaded lazily when Generate is pressed.
  if(serial!==routeSerial)return;
  const weak='';
  view.innerHTML=`<div class="view-inner wide"><div class="page-head"><div><div class="eyebrow">Live discovery · retry · fallback · proxy</div><h1>AI practice studio.</h1><p>Generate longer passages, reject duplicates, repair language problems, and optionally route provider traffic through your local V2Ray/SOCKS proxy.</p></div><span class="pill good">Secrets: ${esc(credentialStorageMode())}</span></div>
  <div class="ai-grid"><section class="panel ai-config"><div class="eyebrow">Connection</div><h3>Provider + network</h3><div class="stack"><label class="field">Provider<select id="ai-provider" class="select">${Object.values(PROVIDERS).map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label><div id="provider-note" class="provider-note"></div><label class="field">API key<input id="ai-key" class="input" type="password" autocomplete="off" placeholder="saved in KWallet on Linux; never in localStorage"></label><div id="provider-extra" class="stack"></div><div class="proxy-box"><label class="field">Native network route<select id="ai-transport-mode" class="select"><option value="direct">Direct (no system proxy)</option><option value="system">System proxy</option><option value="manual">Manual URL / port</option></select></label><label class="field">Timeout (seconds)<input id="ai-timeout" class="input" type="number" min="3" max="120" value="${settings.aiTimeoutMs/1000}"></label><small class="muted">Browser transport follows browser network settings; native route selection needs AppImage.</small><div class="setting-row"><div><strong>Use AI proxy</strong><small>Supports HTTP(S), SOCKS5 and SOCKS5H in the native AppImage.</small></div><button id="ai-proxy-toggle" class="switch ${settings.aiProxyEnabled?'on':''}" role="switch" aria-checked="${settings.aiProxyEnabled}"></button></div><label class="field">Proxy URL<input id="ai-proxy-url" class="input" value="${esc(settings.aiProxyUrl||'socks5h://127.0.0.1:10808')}" placeholder="socks5h://127.0.0.1:10808"></label><div class="head-actions"><button id="test-proxy" class="btn">Test route</button><span id="proxy-status" class="pill">${settings.aiProxyEnabled?'proxy enabled':'direct'}</span></div></div><div class="model-row"><label class="field">Live model ID<input id="ai-model" class="input" list="model-list" placeholder="Refresh models or type an ID"><datalist id="model-list"></datalist></label><div class="head-actions" style="align-self:end"><button id="smart-model" class="btn">Smart pick</button><button id="refresh-models" class="btn">Refresh</button></div></div><div id="model-status" class="status-line"></div><div class="head-actions"><span id="model-health" class="pill">Model health · no attempts yet</span><button id="reset-ai-health" class="btn ghost small-btn">Clear model health</button></div>${toggleRow('ai-include-paid','Include paid OpenRouter models','OFF by default. May incur token charges on your provider account. Enable only if you approve those charges.',settings.aiAllowPaidModels)}${toggleRow('ai-fallback','Automatic model fallback','Try other live models for empty output, unsupported parameters, or temporary errors. Authentication and exhausted account credits stop immediately.',settings.aiAutoFallback!==false)}<div class="head-actions"><button id="save-provider" class="btn primary">Save config</button><button id="test-provider" class="btn">Test selected model</button><button id="remove-key" class="btn ghost danger">Clear key</button></div></div></section>
  <section class="panel ai-compose"><div class="eyebrow">Adaptive long-form content</div><h3>Generate a validated practice passage</h3><div class="studio-ai-journey" role="list" aria-label="AI passage creation stages"><span role="listitem" data-ai-step="connect" class="current">01 <b>Connect</b></span><span role="listitem" data-ai-step="generate">02 <b>Generate</b></span><span role="listitem" data-ai-step="validate">03 <b>Validate</b></span><span role="listitem" data-ai-step="save">04 <b>Use passage</b></span></div><div class="field-row"><label class="field">Language<select id="gen-lang" class="select"><option value="en">English</option><option value="fa">فارسی</option><option value="de">Deutsch</option></select></label><label class="field">Level<select id="gen-level" class="select">${`<option value="auto">Auto · earned tier</option>`+[1,2,3,4,5].map(x=>`<option value="${x}">${x} · ${difficultyName(x)}</option>`).join('')}</select></label><label class="field">Length<select id="gen-length" class="select"><option value="short">350–500</option><option value="medium">600–900</option><option value="long" selected>950–1400</option><option value="endurance">1500–2200</option></select></label></div><div class="field-row two" style="margin-top:12px"><label class="field">Writing format<select id="gen-format" class="select"><option value="practical">Practical prose</option><option value="story">Coherent story</option><option value="essay">Explanatory essay</option><option value="dialogue">Natural dialogue</option></select></label><label class="field">Topic<input id="gen-topic" class="input" value="${settings.language==='fa'?'فناوری و زندگی روزمره':'technology and daily life'}"></label></div><label class="field" style="margin-top:12px">Weak characters / transitions<input id="gen-weak" class="input" value="${esc(weak)}" placeholder="optional"></label><div class="tag-row" id="topic-chips" style="margin:10px 0"></div><div class="ai-personalize-row"><button id="ai-train-mistakes" class="btn">◎ Use my real typing weaknesses</button><span id="ai-coach-note" class="muted small">Uses saved sessions locally; no typing history is sent until you generate.</span></div><div class="setting-row"><div><strong>Duplicate guard</strong><small>Rejects passages with high phrase overlap against built-in and saved texts.</small></div><span class="pill good">mandatory</span></div><div class="setting-row"><div><strong>Keyboard-safe output</strong><small>Reject unsupported characters and unwanted Persian marks before saving.</small></div><span class="pill good">mandatory</span></div><div class="field-row two" style="margin-top:12px"><label class="field">Generation profile<select id="gen-preset" class="select"><option value="speed">Speed · 2 requests max, no extra review</option><option value="balanced">Balanced · 4 requests max</option><option value="quality">Quality · 6 calls max including review</option></select></label></div><div class="field-row two" style="margin-top:12px"><label class="field">Reasoning preference<select id="gen-reasoning" class="select"><option value="low">Low (recommended)</option><option value="minimal">Minimal (fastest)</option><option value="none">Off (if supported)</option><option value="default">Model default</option></select></label><label class="field">Maximum output tokens<select id="gen-token-budget" class="select"><option value="6000">6,000</option><option value="8192">8,192 · general purpose</option><option value="12000">12,000</option><option value="16000">16,000</option></select></label></div><p class="muted small" style="margin:9px 0">Groq requests use its top-level reasoning setting (Qwen thinking off, GPT-OSS low) and a 900-token safety budget to respect low free-tier output quotas. Other providers retain their own caps. Groq short passages are most reliable; large Persian/endurance jobs may need another provider. Overlong drafts are first fitted locally at complete sentences, avoiding unnecessary repair requests.</p><div id="ai-budget-advice" class="status-line" role="status"></div>${toggleRow('gen-review','Deep language review','In Quality mode, optional review uses a remaining call from the same six-call budget. Speed/Balanced skip it.',settings.aiDeepReview!==false)}<button id="generate" class="btn primary" style="width:100%;margin-top:14px">Generate → validate → deduplicate → review</button><div class="head-actions" style="margin-top:10px"><button id="prompt-maker" class="btn">Build prompt for external AI</button><button id="import-ai-answer" class="btn ghost">Paste AI answer</button></div><div class="field-row two"><label class="field">Batch passages (1–10)<input id="batch-count" class="input" type="number" min="1" max="10" value="3"></label><label class="field">Punctuation<select id="batch-punctuation" class="select"><option>Natural</option><option>Minimal</option><option>Varied punctuation and numbers</option></select></label></div><p class="muted small">Separate topics with semicolons. One workspace, up to two simultaneous requests. Each item is durable and independently reviewed; quota failures stop new requests.</p><button id="generate-batch" class="btn">Generate batch</button><div id="batch-status" class="status-line" role="status"></div><div id="batch-results"></div><div id="gen-status" class="status-line" role="status"></div><div class="head-actions"><button id="cancel-generation" class="btn ghost danger" hidden>Cancel generation</button><button id="copy-ai-trace" class="btn ghost" hidden>Copy safe diagnostics</button></div><pre id="ai-trace" class="ai-trace" hidden></pre></section></div><section id="ai-result" class="panel ai-result" style="display:none"></section></div>`;
  document.querySelector('#gen-format').closest('label').insertAdjacentHTML('afterend',`<label class="field">Training mission<select id="gen-mission" class="select"><option value="natural">Natural reading flow</option><option value="weak-keys">My weak keys and transitions</option><option value="punctuation">Punctuation precision</option><option value="numbers">Numbers in context</option><option value="rhythm">Rhythm and pacing</option><option value="real-world">Real-world situations</option></select></label>`);
  document.querySelector('#gen-mission').value=settings.aiMission||'natural';
  document.querySelector('#ai-budget-advice').insertAdjacentHTML('beforebegin',`<div class="ai-safe-plan"><button id="ai-safe-plan" class="btn small-btn" type="button">⚡ Low-quota setup</button><span id="ai-plan-summary">Choose a model to see a quota-safe generation plan.</span></div>`);
  const setAiJourney=(stage,failed=false)=>{
    const stages=['connect','generate','validate','save'];const index=stages.indexOf(stage);
    document.querySelectorAll('[data-ai-step]').forEach(node=>{
      const at=stages.indexOf(node.dataset.aiStep);
      node.classList.toggle('complete',at>=0&&at<index);
      node.classList.toggle('current',at===index);
      node.classList.toggle('failed',failed&&at===index);
      if(at===index)node.setAttribute('aria-current','step');else node.removeAttribute('aria-current');
    });
  };
  const providerSelect=document.querySelector('#ai-provider'),keyInput=document.querySelector('#ai-key'),modelInput=document.querySelector('#ai-model'),extra=document.querySelector('#provider-extra'),note=document.querySelector('#provider-note'),status=document.querySelector('#model-status'),proxyStatus=document.querySelector('#proxy-status');
  const showModelHealth=()=>{const health=getModelHealth(providerSelect.value,modelInput.value.trim());document.querySelector('#model-health').textContent=!modelInput.value.trim()?'Model health · choose a model':health.isCoolingDown?`Model health · ${health.lastKind} · fallback available in ${Math.ceil((health.blockedUntil-Date.now())/1000)}s`:health.successes||health.failures?`Model health · ${health.successes} successful / ${health.failures} failed`: 'Model health · no attempts yet';};
  modelInput.addEventListener('change',showModelHealth);
  document.querySelector('#reset-ai-health').onclick=()=>{resetModelHealth(providerSelect.value);showModelHealth();toast('Model health history cleared for this provider.','success');};
  providerSelect.value=settings.provider in PROVIDERS?settings.provider:'openrouter';document.querySelector('#gen-lang').value=settings.language;document.querySelector('#gen-level').value=String(practiceState.level);document.querySelector('#gen-length').value=({quick:'short',standard:'medium',long:'long',endurance:'endurance'})[settings.sessionLength]||'long';document.querySelector('#gen-reasoning').value=settings.aiReasoningMode||'low';document.querySelector('#gen-token-budget').value=String(settings.aiTokenBudget||8192);
  document.querySelector('#gen-mission').onchange=e=>{settings.aiMission=e.target.value;persistSettings();};
  const drawTopics=()=>{const lang=document.querySelector('#gen-lang').value;document.querySelector('#topic-chips').innerHTML=TOPICS[lang].map(t=>`<button class="tag" data-topic="${esc(t)}">${esc(t)}</button>`).join('');document.querySelectorAll('[data-topic]').forEach(b=>b.onclick=()=>document.querySelector('#gen-topic').value=b.dataset.topic);};drawTopics();document.querySelector('#gen-lang').onchange=()=>drawTopics();
  document.querySelector('#ai-train-mistakes').onclick=async()=>{
    const button=document.querySelector('#ai-train-mistakes'),note=document.querySelector('#ai-coach-note');
    button.disabled=true;note.textContent='Examining recent attempts locally…';
    try{
      const lang=document.querySelector('#gen-lang').value;
      const sessions=await getRecentSessions({language:lang,limit:120});
      const agg=aggregateSessions(sessions,lang);
      const symbols=(agg.weakKeys||[]).filter(x=>x.char && x.errorRate>0).slice(0,9).map(x=>x.char);
      const pairs=(agg.weakPairs||[]).filter(x=>x.pair && x.errorRate>0).slice(0,4).map(x=>x.pair);
      if(!symbols.length && !pairs.length){note.textContent='Complete a typing exercise first to build a personal weakness profile.';return;}
      document.querySelector('#gen-weak').value=[...symbols,...pairs].join(' ');
      document.querySelector('#gen-level').value=String(activeDifficulty(lang));
      note.textContent=`Targeting ${symbols.length} weak keys and ${pairs.length} transitions from ${sessions.length} practice sessions.`;
    }catch(error){note.textContent='Could not analyze saved runs: '+error.message;}
    finally{button.disabled=false;}
  };
  const loadConfig=async()=>{const id=providerSelect.value,p=PROVIDERS[id],cfg=loadProviderConfig(id);keyInput.value='';keyInput.placeholder='Loading saved credential…';try{const key=await getCredential(id);if(providerSelect.value===id && route==='ai')keyInput.value=key;}catch(error){if(providerSelect.value===id)status.textContent=`Wallet: ${error.message}`;}if(providerSelect.value!==id || route!=='ai')return;keyInput.placeholder='API key';note.innerHTML=`<strong>${esc(p.freeLabel)}</strong><br>${esc(p.description)}`;extra.innerHTML=(p.fields||[]).map(f=>`<label class="field">${esc(f.label)}<input class="input" data-config="${esc(f.key)}" placeholder="${esc(f.placeholder||'')}" value="${esc(cfg[f.key]||'')}"></label>`).join('');modelInput.value=settings.modelByProvider?.[id]||cfg.model||'';const mode=document.querySelector('#ai-transport-mode');mode.value=cfg.proxyUrl==='system'?'system':cfg.proxyUrl?'manual':cfg.proxyUrl===''?'direct':settings.aiTransportMode;document.querySelector('#ai-timeout').value=(cfg.timeoutMs||settings.aiTimeoutMs)/1000;if(cfg.proxyUrl&&cfg.proxyUrl!=='system')document.querySelector('#ai-proxy-url').value=cfg.proxyUrl;document.querySelector('#ai-proxy-toggle').classList.toggle('on',mode.value==='manual');proxyStatus.textContent=mode.value;status.textContent='Model list is fetched live; no retired model ID is assumed.';showModelHealth();};
  const collect=()=>{const cfg=loadProviderConfig(providerSelect.value);cfg.apiKey=keyInput.value.trim();extra.querySelectorAll('[data-config]').forEach(i=>cfg[i.dataset.config]=i.value.trim());const mode=document.querySelector('#ai-transport-mode').value;cfg.proxyUrl=mode==='system'?'system':mode==='manual'?document.querySelector('#ai-proxy-url').value.trim():'';cfg.timeoutMs=Math.max(3000,Math.min(120000,Number(document.querySelector('#ai-timeout').value)*1000||60000));cfg.includePaidModels=!!settings.aiAllowPaidModels;return cfg;};
  const resolveSavedKey=async(id,cfg)=>{
    if(!cfg.apiKey&&PROVIDERS[id]?.requiresKey!==false){
      try{cfg.apiKey=await getCredential(id)||'';}
      catch(error){status.textContent='Saved key could not be unlocked: '+error.message;}
    }
    return cfg;
  };
  const showBudgetAdvice=()=>{
    const advice=document.querySelector('#ai-budget-advice');if(!advice)return;
    const len=document.querySelector('#gen-length').value,id=providerSelect.value,model=modelInput.value.toLowerCase();
    const budget=id==='groq'?900:Number(document.querySelector('#gen-token-budget').value)||8192;
    document.querySelector('#ai-plan-summary').textContent=`${len} passage · up to ${budget} output tokens/request · ${document.querySelector('#gen-preset').value==='speed'?2:document.querySelector('#gen-preset').value==='quality'?6:4} planned logical calls including optional Quality review.`;
    advice.textContent=id==='groq'&&['long','endurance'].includes(len)?'Groq limited-output accounts may not fit this length. Try Short first, or use Dahl/OpenRouter with enough quota.':
      id==='groq'&&model.includes('gpt-oss')?'GPT-OSS spends thinking tokens; KeyFlow requests low reasoning, but a direct text/instruct model may be more economical.':
      id==='groq'?'Groq quota guard: at most 900 output tokens/request. A blank length-limited response switches models without another costly attempt.':
      'A listed model is not guaranteed to return readable text. Test the selected model before generating.';
  };
  providerSelect.addEventListener('change',showBudgetAdvice);modelInput.addEventListener('change',showBudgetAdvice);document.querySelector('#gen-length').addEventListener('change',showBudgetAdvice);showBudgetAdvice();
  document.querySelector('#ai-safe-plan').onclick=()=>{document.querySelector('#gen-length').value='short';document.querySelector('#gen-preset').value='speed';document.querySelector('#gen-reasoning').value='minimal';settings.aiPreset='speed';settings.aiReasoningMode='minimal';persistSettings();showBudgetAdvice();toast('Low-quota setup applied: short passage, 2 calls maximum, minimal reasoning.','success');};
  let refreshSerial=0,catalogPage=0;
  const catalogStatus=document.createElement('div');catalogStatus.className='head-actions catalog-pager';catalogStatus.innerHTML='<button id="catalog-prev" class="btn small-btn">Previous models</button><span id="catalog-count" class="muted small"></span><button id="catalog-next" class="btn small-btn">Next models</button>';status.after(catalogStatus);
  const drawCatalog=()=>{const size=60;catalogPage=Math.max(0,Math.min(catalogPage,Math.ceil(lastProviderModels.length/size)-1));const models=lastProviderModels.slice(catalogPage*size,(catalogPage+1)*size);document.querySelector('#model-list').innerHTML=models.map(m=>`<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('');catalogStatus.querySelector('#catalog-count').textContent=lastProviderModels.length?`Page ${catalogPage+1}/${Math.ceil(lastProviderModels.length/size)} · ${lastProviderModels.length} text candidates`:'No catalog; type a model ID manually';catalogStatus.querySelector('#catalog-prev').disabled=catalogPage===0;catalogStatus.querySelector('#catalog-next').disabled=(catalogPage+1)*size>=lastProviderModels.length;};
  catalogStatus.querySelector('#catalog-prev').onclick=()=>{catalogPage--;drawCatalog();};catalogStatus.querySelector('#catalog-next').onclick=()=>{catalogPage++;drawCatalog();};drawCatalog();
  const refresh=async(force=true)=>{const serial=++refreshSerial,id=providerSelect.value,cfg=collect();status.textContent=`Discovering live models ${cfg.proxyUrl?'through proxy':'direct'}…`;try{const models=await listProviderModels(id,cfg,{force});if(serial!==refreshSerial || id!==providerSelect.value || route!=='ai')return[];lastProviderModels=models;catalogPage=0;drawCatalog();const current=models.find(m=>m.id===modelInput.value);if(!current&&!modelInput.value.trim()){const recommended=pickRecommendedModel(models);if(recommended)modelInput.value=recommended.id;}const recommended=pickRecommendedModel(models);status.textContent=`${models.length} catalog candidate${models.length===1?'':'s'} (generation not verified).${recommended?` Smart pick: ${recommended.id}`:''}`;showModelHealth();return models;}catch(e){status.textContent=`Discovery failed: ${e.message}`;toast(e.message,'error');return[];}};
  providerSelect.onchange=()=>{refreshSerial++;settings.provider=providerSelect.value;persistSettings();lastProviderModels=[];catalogPage=0;drawCatalog();loadConfig().then(()=>{showBudgetAdvice();if(providerSelect.value==='dahl')refresh(false);});};loadConfig();
  const transportMode=document.querySelector('#ai-transport-mode');transportMode.value=settings.aiTransportMode;transportMode.onchange=()=>{settings.aiTransportMode=transportMode.value;settings.aiProxyEnabled=transportMode.value==='manual';document.querySelector('#ai-proxy-toggle').classList.toggle('on',settings.aiProxyEnabled);persistSettings();proxyStatus.textContent=transportMode.value;};document.querySelector('#ai-timeout').onchange=e=>{settings.aiTimeoutMs=Math.max(3000,Math.min(120000,Number(e.target.value)*1000||60000));e.target.value=settings.aiTimeoutMs/1000;persistSettings();};
  document.querySelector('#ai-proxy-toggle').onclick=e=>{settings.aiProxyEnabled=!settings.aiProxyEnabled;settings.aiTransportMode=settings.aiProxyEnabled?'manual':'direct';transportMode.value=settings.aiTransportMode;e.currentTarget.classList.toggle('on',settings.aiProxyEnabled);e.currentTarget.setAttribute('aria-checked',String(settings.aiProxyEnabled));persistSettings();proxyStatus.textContent=settings.aiProxyEnabled?'proxy enabled':'direct';};
  document.querySelector('#ai-proxy-url').onchange=e=>{settings.aiProxyUrl=e.target.value.trim();persistSettings();};
  document.querySelector('#test-proxy').onclick=async()=>{settings.aiProxyUrl=document.querySelector('#ai-proxy-url').value.trim();persistSettings();proxyStatus.textContent='testing…';try{const r=await testAiTransport({proxyUrl:settings.aiTransportMode==='system'?'system':settings.aiTransportMode==='manual'?settings.aiProxyUrl:''});proxyStatus.textContent=`${r.proxy==='direct'?'direct':'proxy'} · ${Math.round(r.latencyMs)} ms · ${r.models} models`;proxyStatus.className='pill good';}catch(e){proxyStatus.textContent=`failed · ${e.message}`;proxyStatus.className='pill bad';}};
  document.querySelector('#refresh-models').onclick=()=>refresh(true);document.querySelector('#smart-model').onclick=async()=>{const models=lastProviderModels.length?lastProviderModels:await refresh(false);const eligible=models.filter(m=>!getModelHealth(providerSelect.value,m.id).isCoolingDown);const pick=pickRecommendedModel(eligible.length?eligible:models);if(pick){modelInput.value=pick.id;showModelHealth();toast(`Selected ${pick.id}`,'success');}};document.querySelector('#test-provider').onclick=async()=>{
    const id=providerSelect.value,model=modelInput.value.trim(),cfg=await resolveSavedKey(id,collect());
    if(!model){toast('Select a model to test.','error');return;}
    status.textContent=`Checking ${model} for actual readable text…`;
    try{const result=await providerChat(id,cfg,model,[{role:'user',content:'Reply with exactly KEYFLOW_OK and nothing else.'}],{retries:0,maxTokens:id==='groq'?256:1024,reasoningMode:'minimal'});
      status.textContent=`Text completion works: ${result.text.trim().slice(0,110)}`;
      toast('Model returned readable text.','success');
    }catch(error){status.textContent=`Text generation failed: ${error.message}`;toast(error.message,'error',6500);}
  };
  document.querySelector('#ai-include-paid').onclick=e=>{settings.aiAllowPaidModels=!settings.aiAllowPaidModels;e.currentTarget.classList.toggle('on',settings.aiAllowPaidModels);e.currentTarget.setAttribute('aria-checked',String(settings.aiAllowPaidModels));persistSettings();lastProviderModels=[];if(providerSelect.value==='openrouter')refresh(true);};
  document.querySelector('#ai-fallback').onclick=e=>{settings.aiAutoFallback=settings.aiAutoFallback===false;e.currentTarget.classList.toggle('on',settings.aiAutoFallback!==false);e.currentTarget.setAttribute('aria-checked',String(settings.aiAutoFallback!==false));persistSettings();};
  document.querySelector('#gen-preset').value=settings.aiPreset||'balanced';showBudgetAdvice();
  document.querySelector('#gen-preset').onchange=e=>{settings.aiPreset=e.target.value;persistSettings();showBudgetAdvice();};
  document.querySelector('#gen-review').onclick=e=>{const on=!e.currentTarget.classList.contains('on');e.currentTarget.classList.toggle('on',on);e.currentTarget.setAttribute('aria-checked',String(on));settings.aiDeepReview=on;persistSettings();};
  document.querySelector('#save-provider').onclick=async()=>{const id=providerSelect.value,cfg=collect();try{if(cfg.apiKey)await setCredential(id,cfg.apiKey);saveProviderConfig(id,cfg);settings.provider=id;settings.modelByProvider||={};settings.modelByProvider[id]=modelInput.value.trim();persistSettings();toast(`Saved settings; key storage: ${credentialStorageMode()}.`,'success');setAiJourney('generate');}catch(error){toast('Could not save credential: '+error.message,'error',7000);}};
  document.querySelector('#remove-key').onclick=async()=>{try{await removeCredential(providerSelect.value);keyInput.value='';toast('API credential removed from wallet.','success');}catch(error){toast('Could not clear key: '+error.message,'error',6500);}};
  for(const [control,key,convert] of [['gen-reasoning','aiReasoningMode',v=>v],['gen-token-budget','aiTokenBudget',Number]])document.querySelector('#'+control).onchange=e=>{settings[key]=convert(e.target.value);persistSettings();showBudgetAdvice();};
  const generationOptions=()=>{
    const lang=document.querySelector('#gen-lang').value;
    return {language:lang,level:document.querySelector('#gen-level').value==='auto'?activeDifficulty(lang):Number(document.querySelector('#gen-level').value),length:document.querySelector('#gen-length').value,format:document.querySelector('#gen-format').value,mission:document.querySelector('#gen-mission').value,topic:document.querySelector('#gen-topic').value.trim(),weakCharacters:document.querySelector('#gen-weak').value.trim().split(/\s+/u).filter(Boolean).slice(0,12),allowDiacritics:lang==='fa'&&settings.allowPersianDiacritics,aiReasoningMode:document.querySelector('#gen-reasoning').value,aiTokenBudget:Number(document.querySelector('#gen-token-budget').value),aiPreset:document.querySelector('#gen-preset').value};
  };
  // A durable, explicit provider/model workspace. Never silently change providers.
  let batchJob=recoverBatch(loadJson(BATCH_KEY,null));
  const batchOut=document.querySelector('#batch-status'),batchResults=document.querySelector('#batch-results');
  const batchButton=document.querySelector('#generate-batch');
  batchButton.insertAdjacentHTML('afterend',`<div class="head-actions batch-actions"><button id="batch-resume" class="btn">Continue / retry failed</button><button id="batch-cancel" class="btn ghost">Pause batch</button><button id="batch-export" class="btn ghost" disabled>Export valid drafts</button><button id="batch-discard" class="btn ghost">Discard workspace</button></div><section class="external-batch-panel"><div><strong>External batch exchange</strong><small>Generate up to ten passages in another AI, then paste its JSON. No KeyFlow API calls.</small></div><button id="batch-external-prompt" class="btn small-btn">Build batch prompt</button><button id="batch-external-import" class="btn small-btn">Import batch JSON</button></section><details class="lumi-help"><summary>✦ Lumi · AI help</summary><p id="batch-help" class="muted">Select a model and generate a batch. Review each draft before saving.</p></details>`);
  const batchResume=document.querySelector('#batch-resume'),batchCancel=document.querySelector('#batch-cancel'),batchDiscard=document.querySelector('#batch-discard');
  let batchRunning=false,batchStorageOk=true,batchSetupError='';
  const saveWorkspace=()=>{if(serial!==routeSerial)return false;batchStorageOk=saveJson(BATCH_KEY,batchJob);return batchStorageOk;};
  const drawBatch=()=>{
    if(!batchOut.isConnected)return;
    batchButton.disabled=batchRunning||!!batchJob;batchResume.disabled=batchRunning||!batchJob||batchJob.provider==='external';document.querySelector('#batch-external-import').disabled=batchRunning||!!(batchJob&&batchJob.provider!=='external');document.querySelector('#batch-external-prompt').disabled=batchRunning||!!(batchJob&&batchJob.provider!=='external');batchCancel.disabled=!batchRunning;batchDiscard.disabled=batchRunning||!batchJob;document.querySelector('#batch-export').disabled=batchRunning||!exportBatchDrafts(batchJob).passages.length;
    if(!batchJob){batchResults.replaceChildren();batchOut.textContent='No active batch.';return;}
    const job=batchJob;const ready=job.items.filter(i=>['ready','saved'].includes(i.state)).length;
    batchOut.textContent=`${job.provider} / ${job.model} · ${ready}/${job.items.length} validated · ${job.items.filter(i=>i.state==='failed').length} failed · ${job.items.filter(i=>i.state==='saved').length} saved${batchStorageOk?'':' · WARNING: workspace could not be saved'}${batchSetupError?' · '+batchSetupError:''}`;
    const bad=job.items.find(i=>i.error);document.querySelector('#batch-help').textContent=bad?failureAdvice(bad.error,settings.interfaceLanguage==='fa'):'Successful drafts stay available; only pending, paused and failed items are requested again.';
    batchResults.replaceChildren();
    for(const item of job.items){const card=document.createElement('details');card.className='panel batch-item';card.open=item.state==='ready'||item.state==='failed';
      card.innerHTML=`<summary><strong dir="auto">${esc(item.title||item.topic||'Passage '+(job.items.indexOf(item)+1))}</strong> <span class="pill">${esc(item.state)} · ${item.attempts} attempts</span></summary><p class="muted small">${item.text?`Requested level ${job.options.level} · estimated mechanical difficulty ${estimateDifficulty(item.text,job.options.language)?.level||'—'} (review manually) · `:''}${esc(item.issues?.join(' · ')||'')}${item.error?' · '+esc(failureAdvice(item.error)):''}${item.retryAt>Date.now()?' · Retry after '+new Date(item.retryAt).toLocaleTimeString():''}</p><label class="field">Title<input class="input batch-title" value="${esc(item.title)}"></label><textarea class="textarea batch-text" dir="auto" rows="5">${esc(item.text)}</textarea><p class="batch-check status-line"></p><button class="btn batch-save">Approve &amp; save to Library</button>`;
      const title=card.querySelector('.batch-title'),area=card.querySelector('.batch-text'),check=card.querySelector('.batch-check'),save=card.querySelector('.batch-save');
      title.disabled=area.disabled=batchRunning||item.state==='saved';save.disabled=batchRunning||item.state==='saved'||!item.text;
      title.onchange=()=>{item.title=title.value.slice(0,140);saveWorkspace();};area.onchange=()=>{item.text=area.value;item.language=job.options.language;item.state='failed';item.error='quality';saveWorkspace();};
      save.onclick=async()=>{save.disabled=true;try{const local=[...BUILTIN_TEXTS,...await getCustomTextsCached()];const recordId='ai-batch-'+item.id;const existing=local.filter(t=>t.id!==recordId&&t.language===job.options.language).map(t=>t.text);item.title=title.value.slice(0,140);item.text=area.value;const result=validateDraft(job,item,existing);if(!result.ok){item.issues=result.issues;item.state='failed';item.error='quality';saveWorkspace();throw Error(result.issues.join(' · '));}await saveText({id:recordId,title:item.title||'AI batch passage',text:result.text,language:job.options.language,level:job.options.level,source:'ai',createdAt:Date.now(),tags:['batch',item.topic].filter(Boolean)});item.text=result.text;item.state='saved';item.issues=[];delete item.error;invalidateCustomTextCache();saveWorkspace();drawBatch();}catch(err){check.textContent=err.message;save.disabled=false;}};
      batchResults.append(card);
    }
  };
  const startBatch=async()=>{
    if(batchRunning||!batchJob||activeGeneration||batchJob.provider==='external')return;
    batchSetupError='';const job=batchJob,id=providerSelect.value,model=modelInput.value.trim();
    if(id!==job.provider||model!==job.model){if(!model||!confirm(`Use ${id} / ${model} for remaining items? Existing drafts stay unchanged. Charges depend on the chosen provider.`)){batchOut.textContent='Select original provider/model or explicitly approve the change.';return;}job.provider=id;job.model=model;saveWorkspace();}
    if(!retryableItems(job).length){batchOut.textContent='No eligible items; wait for cooldown or review the drafts.';return;}
    batchRunning=true;const controller=new AbortController();activeBatch=controller;const single=document.querySelector('#generate');single.disabled=true;drawBatch();
    try{const cfg=await resolveSavedKey(id,collect());if(id==='openrouter'&&!cfg.includePaidModels&&model!=='openrouter/free'&&!model.endsWith(':free')&&!lastProviderModels.some(m=>m.id===model&&Number(m.raw?.pricing?.prompt??1)===0&&Number(m.raw?.pricing?.completion??1)===0))throw Error('Paid or unverified model: explicitly enable paid models first.');const existing=[...BUILTIN_TEXTS,...await getCustomTextsCached()].filter(t=>t.language===job.options.language).map(t=>t.text);
      await runBatch(job,{existing,signal:controller.signal,concurrency:id==='groq'?1:2,onChange:()=>{saveWorkspace();drawBatch();},request:({prompt,signal})=>providerChat(id,cfg,model,prompt,{retries:0,maxTokens:id==='groq'?900:Math.min(8192,job.options.aiTokenBudget||8192),reasoningMode:job.options.aiReasoningMode,signal})});
    }catch(err){batchSetupError='Batch setup failed. Check provider, key, model and storage.';}finally{batchRunning=false;if(activeBatch===controller)activeBatch=null;saveWorkspace();if(single.isConnected)single.disabled=false;drawBatch();}
  };
  batchButton.onclick=()=>{if(batchRunning||batchJob)return;const options=generationOptions(),model=modelInput.value.trim();if(!model){batchOut.textContent='Choose a model first.';return;}batchJob=newBatch({provider:providerSelect.value,model,options:{...options,layoutId:currentLayoutId(options.language),calibration:currentCalibration(options.language)},count:document.querySelector('#batch-count').value,punctuation:document.querySelector('#batch-punctuation').value});if(!saveWorkspace()){batchOut.textContent='Storage unavailable. Batch not started.';batchJob=null;return;}startBatch();};
  document.querySelector('#batch-export').onclick=()=>{const data=exportBatchDrafts(batchJob);if(!data.passages.length)return;const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='keyflow-validated-drafts.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  batchResume.onclick=startBatch;batchCancel.onclick=()=>activeBatch?.abort();batchDiscard.onclick=()=>{if(!batchRunning&&confirm('Discard this batch workspace? Saved Library passages remain.')){batchJob=null;saveWorkspace();drawBatch();}};
  const externalOptions=()=>{const o=generationOptions();return {...o,layoutId:currentLayoutId(o.language),calibration:currentCalibration(o.language)};};
  const externalCount=()=>Math.max(1,Math.min(10,Math.trunc(Number(document.querySelector('#batch-count').value)||1)));
  document.querySelector('#batch-external-prompt').onclick=()=>{
    if(batchJob&&batchJob.provider!=='external')return;
    const slots=batchJob?.items.filter(i=>['pending','failed','paused'].includes(i.state));
    const count=slots?slots.length:externalCount();if(!count){toast('Every draft is already ready or saved.');return;}
    const options=batchJob?.options||externalOptions(),punctuation=batchJob?.punctuation||document.querySelector('#batch-punctuation').value;
    const prompt=batchPrompt(options,count,punctuation).map(m=>m.content).join('\n\n')+(batchJob?'\nAvoid these existing titles: '+JSON.stringify(batchJob.items.filter(i=>['ready','saved'].includes(i.state)).map(i=>i.title)):'' );
    openModal(`<div class="eyebrow">External batch exchange</div><h2>Generate ${count} passages elsewhere</h2><p class="muted">Copy this prompt to your chosen AI. Then paste the JSON with Import batch JSON. No API key is included.</p><textarea id="external-prompt-text" class="textarea" rows="12" readonly></textarea><button id="external-prompt-copy" class="btn primary">Copy prompt</button>`,m=>{const a=m.querySelector('#external-prompt-text');a.value=prompt;m.querySelector('#external-prompt-copy').onclick=async()=>{try{await navigator.clipboard.writeText(prompt);toast('Batch prompt copied.','success');}catch{a.focus();a.select();toast('Prompt selected; press Ctrl+C.');}};});
  };
  document.querySelector('#batch-external-import').onclick=()=>{
    if(batchRunning||(batchJob&&batchJob.provider!=='external'))return;
    const draft=batchJob?structuredClone(batchJob):newBatch({provider:'external',model:'manual JSON',options:externalOptions(),count:externalCount(),punctuation:document.querySelector('#batch-punctuation').value});
    openModal(`<div class="eyebrow">External batch exchange</div><h2>Import batch JSON</h2><p class="muted">Only pending and failed items are filled. Existing validated or saved drafts remain untouched. Review every new draft before saving.</p><textarea id="external-json" class="textarea" rows="12" placeholder='{"passages":[{"title":"...","text":"...","language":"en"}]}'></textarea><div id="external-import-status" class="status-line" role="status"></div><button id="external-import-confirm" class="btn primary">Validate &amp; import drafts</button>`,m=>{m.querySelector('#external-import-confirm').onclick=async e=>{const btn=e.currentTarget,out=m.querySelector('#external-import-status');btn.disabled=true;try{const existing=[...BUILTIN_TEXTS,...await getCustomTextsCached()].filter(t=>t.language===draft.options.language).map(t=>t.text);if(serial!==routeSerial||!m.isConnected)return;importExternalBatch(draft,m.querySelector('#external-json').value,existing);if(!saveJson(BATCH_KEY,draft))throw Error('Workspace storage failed. Copy your response before closing.');batchJob=draft;batchStorageOk=true;closeModal();drawBatch();toast('External drafts imported for review.','success');}catch(err){out.textContent=err.message;btn.disabled=false;}};});
  };
  drawBatch();
  document.querySelector('#prompt-maker').onclick=()=>{
    const prompt=buildPortablePrompt(generationOptions());
    openModal(`<div class="eyebrow">Offline / external AI prompt maker</div><h2>Copy this prompt to any AI service</h2><p class="muted">Works without an API key. After generation, use “Paste AI answer”.</p><textarea id="portable-prompt" class="textarea" rows="12" readonly></textarea><div class="head-actions"><button id="copy-portable" class="btn primary">Copy prompt</button></div>`,modal=>{
      const area=modal.querySelector('#portable-prompt');area.value=prompt;
      modal.querySelector('#copy-portable').onclick=async()=>{try{await navigator.clipboard.writeText(prompt);toast('Prompt copied.','success');}catch{area.focus();area.select();document.execCommand('copy');toast('Selected prompt for copying.','success');}};
    });
  };
  document.querySelector('#import-ai-answer').onclick=()=>{
    openModal(`<div class="eyebrow">External AI import</div><h2>Paste AI-generated passage</h2><p class="muted">Accepts JSON {title,text,language} or plain prose. Validation runs before saving.</p><textarea id="external-answer" class="textarea" rows="12" dir="auto" placeholder="Paste the AI response..."></textarea><div class="head-actions"><button id="use-external" class="btn primary">Validate in Library</button></div>`,modal=>modal.querySelector('#use-external').onclick=()=>{
      const raw=modal.querySelector('#external-answer').value.trim();if(!raw){toast('Paste your passage first.','error');return;}
      let parsed={text:raw};try{const data=parseGeneratedJson(raw);if(typeof data?.text==='string')parsed=data;}catch{}
      closeModal();openAddTextModal({language:generationOptions().language,title:parsed.title||'AI imported passage',text:parsed.text});
    });
  };
  let activeGeneration=null,activeBatch=null,lastAiTrace=[];
  const cancelGeneration=document.querySelector('#cancel-generation'),traceOutput=document.querySelector('#ai-trace'),copyTrace=document.querySelector('#copy-ai-trace');
  cancelGeneration.onclick=()=>activeGeneration?.abort();
  copyTrace.onclick=()=>{const safe=JSON.stringify(lastAiTrace,null,2);navigator.clipboard?.writeText(safe).then(()=>toast('Safe AI diagnostics copied.','success')).catch(()=>{traceOutput.hidden=false;traceOutput.textContent=safe;});};
  // Saved AI passages remain visible after a restart; this recovery action does
  // not run a model, consume a passage, or touch practice history.
  const aiInbox=getPendingAiDraft();
  if(aiInbox){
    const banner=document.createElement('div');banner.className='pending-ai-banner';
    banner.innerHTML=`<strong>Saved for later · not yet completed</strong><span>${esc(aiInbox.title)} · ${langName(aiInbox.language)} · level ${aiInbox.level}</span><button class="btn primary small-btn" id="ai-resume-inbox">Practice saved passage</button><button class="btn ghost small-btn" id="ai-dismiss-inbox">Dismiss reminder</button>`;
    document.querySelector('.ai-grid')?.before(banner);
    banner.querySelector('#ai-resume-inbox').onclick=()=>{settings.language=aiInbox.language;persistSettings();routeTo('practice',{text:aiInbox});};
    banner.querySelector('#ai-dismiss-inbox').onclick=()=>{discardPendingAiDraft();banner.remove();toast('Reminder dismissed. The passage remains in your Library.');};
  }
  const aiResult=document.querySelector('#ai-result');
  let savedDraftId='';
  const saveCurrentDraft=async()=>{
    if(!generatedDraft)throw new Error('Generate a passage first.');
    const originalDraft=generatedDraft;
    const result=await persistAiDraft(originalDraft,{save:saveText});
    if(generatedDraft===originalDraft)generatedDraft=result.draft;
    savedDraftId=result.draft.id;
    invalidateCustomTextCache();
    if(!result.queued)toast('Passage saved to Library, but restart reminder could not be stored: '+result.warning,'error',7000);
    return result;
  };
  const presentDraft=()=>{
    if(!generatedDraft)return;
    const draft=generatedDraft;
    const saved=savedDraftId===draft.id;
    const language=draft.language;
    aiResult.style.display='block';
    aiResult.innerHTML=`<div class="chart-title"><div><div class="eyebrow">${saved?'Saved · unpracticed':'Not saved yet'} · content health ${Number(draft.health)||0}/100 · overlap ${Math.round((draft.duplicateScore||0)*100)}%</div><h3>${esc(draft.title)}</h3></div><span class="pill ${saved?'good':''}">${esc(draft.provider||'AI')} · ${esc(draft.model||'')}</span></div>
      <div class="ai-preview ${language==='fa'?'rtl':''}" dir="${language==='fa'?'rtl':'ltr'}">${esc(draft.text)}</div>
      <div class="head-actions ai-draft-actions" style="margin-top:16px">
        <button id="draft-practice" class="btn primary" ${saved?'':'disabled'}>▶ Practice now</button>
        <button id="draft-save" class="btn">${saved?'✓ Save again':'Retry saving to Library'}</button>
        <button id="draft-edit" class="btn">Edit and validate</button>
        <button id="draft-copy" class="btn ghost">Copy passage</button><button id="draft-arena" class="btn">Create Arena challenge</button>
      </div>
      <p id="draft-status" class="muted small">${saved?'This passage is saved. Previewing it does not mark it practiced; only full completion starts cooldown.':'Saving failed or has not finished. Fix storage before opening the typing screen.'}</p>`;
    const words=(draft.text.match(/\S+/gu)||[]).length;
    const estimated=estimatedPracticeMinutes(draft.text.length,draft.language==='fa'?settings.persianTargetWpm:settings.englishTargetWpm);
    aiResult.querySelector('.ai-preview').insertAdjacentHTML('beforebegin',`<div class="ai-draft-overview" aria-label="Generated passage details"><span><strong>${draft.text.length}</strong> characters</span><span><strong>${words}</strong> words</span><span><strong>${estimated}</strong> estimated practice min</span><span><strong>${esc(difficultyName(draft.level))}</strong> difficulty</span><span><strong>${esc((draft.tags||[]).at(-1)||'natural')}</strong> mission</span></div>`);
    const variation=document.createElement('button');variation.type='button';variation.className='btn ghost';variation.textContent='Another variation · API request';variation.title='Generate and validate a different passage with the same training options; may consume tokens.';
    variation.onclick=()=>{document.querySelector('#generate')?.click();};
    aiResult.querySelector('.ai-draft-actions').append(variation);
    aiResult.querySelector('#draft-practice').onclick=async()=>{
      const button=aiResult.querySelector('#draft-practice');button.disabled=true;
      try{
        // Re-stage on explicit launch (it might have been dismissed earlier).
        stagePendingAiDraft(generatedDraft);
        settings.language=generatedDraft.language;practiceState.level=generatedDraft.level;
        persistSettings();await routeTo('practice',{text:generatedDraft});
      }catch(error){toast('Cannot open a recoverable AI practice: '+error.message,'error',6500);button.disabled=false;}
    };
    aiResult.querySelector('#draft-save').onclick=async()=>{
      const b=aiResult.querySelector('#draft-save');b.disabled=true;
      try{await saveCurrentDraft();presentDraft();toast('AI text committed to Library. Unfinished text remains available.','success');}
      catch(error){aiResult.querySelector('#draft-status').textContent='Save failed: '+error.message;toast('AI save failed: '+error.message,'error',6500);b.disabled=false;}
    };
    aiResult.querySelector('#draft-arena').onclick=()=>openChallengeBuilder({language:draft.language,title:draft.title,text:draft.text});
    aiResult.querySelector('#draft-copy').onclick=async()=>{
      try{await navigator.clipboard.writeText(generatedDraft.text);toast('Passage copied.','success');}
      catch{toast('Clipboard is unavailable; select and copy from the preview.','error');}
    };
    aiResult.querySelector('#draft-edit').onclick=()=>openModal(`<div class="eyebrow">Make this passage yours</div><h2>Edit and revalidate</h2><p class="muted">Changing passage content creates a new saved version, preserving the original practice history. Title-only edits update the original.</p><label class="field">Title<input id="edit-ai-title" class="input" maxlength="160"></label><label class="field">Passage<textarea id="edit-ai-text" class="textarea" rows="12" dir="auto"></textarea></label><p id="edit-ai-status" class="status-line"></p><button id="edit-ai-apply" class="btn primary">Validate and save edits</button>`,modal=>{
      const title=modal.querySelector('#edit-ai-title'),textarea=modal.querySelector('#edit-ai-text');
      title.value=generatedDraft.title;textarea.value=generatedDraft.text;
      modal.querySelector('#edit-ai-apply').onclick=async()=>{
        const clean=sanitizePracticeText(textarea.value,{language:generatedDraft.language,allowDiacritics:settings.allowPersianDiacritics});
        const result=validatePracticeContent(clean,{language:generatedDraft.language,layoutId:currentLayoutId(generatedDraft.language),calibration:currentCalibration(generatedDraft.language),minLength:20,allowDiacritics:settings.allowPersianDiacritics});
        if(!result.ok){modal.querySelector('#edit-ai-status').textContent=result.issues.join(' · ');return;}
        const previous=generatedDraft;
        const changed=result.text!==previous.text;
        generatedDraft={...previous,...(changed?{id:`ai-${crypto.randomUUID()}`,createdAt:Date.now()}:{}),title:title.value.trim()||previous.title,text:result.text,health:result.health,validation:result};
        try{await saveCurrentDraft();closeModal();presentDraft();toast('Edited passage validated and saved.','success');}
        catch(error){generatedDraft=previous;modal.querySelector('#edit-ai-status').textContent='Could not save edits: '+error.message;}
      };
    });
  };
  document.querySelector('#generate').onclick=async()=>{
    const generateButton=document.querySelector('#generate');
    if(generateButton.disabled)return;
    generateButton.disabled=true;
    const requestedRoute=routeSerial;
    const id=providerSelect.value,initialConfig=collect(),snapshot=generationOptions();
    const lang=snapshot.language,layout=currentLayoutId(lang),autoFallback=settings.aiAutoFallback!==false;
    let model=modelInput.value.trim();
    const genStatus=document.querySelector('#gen-status');
    activeGeneration=new AbortController();const controller=activeGeneration;
    const current=()=>requestedRoute===routeSerial&&route==='ai'&&!controller.signal.aborted;
    const ensureCurrent=()=>{if(!current())throw Object.assign(new Error('AI generation cancelled.'),{code:'ABORTED'});};
    const controls=[...view.querySelectorAll('.ai-config input,.ai-config select,.ai-config button,.ai-compose input,.ai-compose select,.ai-compose button')].filter(x=>x!==cancelGeneration&&x!==copyTrace&&x!==generateButton&&!x.disabled);
    controls.forEach(x=>x.disabled=true);cancelGeneration.hidden=false;
    traceOutput.hidden=false;copyTrace.hidden=true;lastAiTrace=[];traceOutput.textContent='No requests yet.';
    try{
      const cfg=await resolveSavedKey(id,initialConfig);ensureCurrent();
      if(PROVIDERS[id].requiresKey!==false&&!cfg.apiKey)throw Object.assign(new Error('Enter or unlock the API key for this provider.'),{status:401});
      if(!model || (autoFallback&&!lastProviderModels.length)){
        genStatus.textContent='Finding eligible live text models…';
        try{const models=await listProviderModels(id,cfg,{force:false});ensureCurrent();lastProviderModels=models;}catch(error){ensureCurrent();if(!model)throw error;}
        if(!model){model=pickRecommendedModel(lastProviderModels)?.id||'';if(model)modelInput.value=model;}
        if(!model)throw new Error('No eligible text model was found. Refresh provider models or enter an ID.');
      }
      if(id==='openrouter'&&!cfg.includePaidModels&&model!=='openrouter/free'&&!model.endsWith(':free')&&!lastProviderModels.some(m=>m.id===model&&Number(m.raw?.pricing?.prompt??1)===0&&Number(m.raw?.pricing?.completion??1)===0))throw Error('Paid or unverified model. Enable paid models explicitly or choose a free model.');
      const localRefs=[...BUILTIN_TEXTS,...await getCustomTextsCached()].filter(x=>x.language===lang).map(x=>x.text);ensureCurrent();
      const options={...snapshot,language:lang,allowDiacritics:lang==='fa'&&settings.allowPersianDiacritics,layoutId:layout,
        deepReview:settings.aiDeepReview!==false,avoidTexts:localRefs};
      setAiJourney('generate');genStatus.textContent='Generating validated text…';
      const fallbacks=autoFallback?preferHealthyFallbacks(id,fallbackModels(lastProviderModels,model,5)).filter(next=>!getModelHealth(id,next).isCoolingDown).slice(0,2):[];
      const candidate=await generatePracticeText({providerId:id,config:cfg,model,fallbackModels:fallbacks,options,
        calibration:settings.calibration[layout]||{},signal:controller.signal,onEvent:event=>{
          if(!current())return;
          if(event.phase==='validated'){recordModelHealth(id,event.model,{ok:true});setAiJourney('validate');}
          else if(event.phase==='failure'&&event.kind!=='account')recordModelHealth(id,event.model,{kind:event.kind,retryAfter:event.retryAfter});
          showModelHealth();
          lastAiTrace.push({at:new Date().toISOString(),...event});
          traceOutput.textContent=lastAiTrace.slice(-8).map(e=>`${e.phase} · ${e.model||''} · ${e.requests}/${e.maxRequests}${e.kind?` · ${e.kind}`:''}`).join('\n');
          copyTrace.hidden=false;genStatus.textContent=`${event.phase} · request ${event.requests}/${event.maxRequests} · ${event.model||''}`;
        }});
      ensureCurrent();
      generatedDraft=candidate;savedDraftId='';
      settings.modelByProvider[id]=candidate.model||model;saveProviderConfig(id,cfg);persistSettings();
      // Auto-commit on generation, not when a user finally clicks Save. This is
      // what keeps the passage alive through Practice Now and app restarts.
      try{
        await saveCurrentDraft();if(!current())return;setAiJourney('save');
        genStatus.textContent=`Passage saved · ${candidate.diagnostics?.requests||1} request(s) · not practiced yet.`;
        playFeedback('ready');
      }catch(error){
        if(!current())return;genStatus.textContent='Text was generated but saving failed: '+error.message;
        toast('Passage not yet saved. Use Retry saving or Copy passage before leaving.','error',7500);
      }
      presentDraft();
    }catch(error){
      if(requestedRoute!==routeSerial||route!=='ai')return;
      const failure=classifyAiFailure(error);setAiJourney('generate',true);
      genStatus.textContent=`${failure.kind}: ${error.message} — ${failure.advice}`;
      if(error.diagnostics?.trace){lastAiTrace=error.diagnostics.trace;traceOutput.textContent=lastAiTrace.map(row=>`${row.model} [${row.kind}] ${row.message}`).join('\n');copyTrace.hidden=false;}
      if(failure.kind!=='cancelled')toast(failure.advice,'error',5500);
    }finally{if(activeGeneration===controller)activeGeneration=null;cancelGeneration.hidden=true;generateButton.disabled=false;controls.forEach(x=>x.disabled=false);}
  };
  const personalizationTimer=setTimeout(async()=>{
    if(serial!==routeSerial||route!=='ai')return;
    const input=document.querySelector('#gen-weak');if(!input||input.value.trim())return;
    try{
      const lang=document.querySelector('#gen-lang').value;
      const sessions=await getRecentSessions({language:lang,limit:120});
      if(serial!==routeSerial||route!=='ai'||!input.isConnected||input.value.trim()||document.querySelector('#gen-lang').value!==lang)return;
      const agg=aggregateSessions(sessions,lang);
      input.value=agg.weakKeys.slice(0,8).map(x=>x.char).join(' ');
    }catch(error){console.warn('Deferred AI personalization unavailable:',error);}
  },550);
  return()=>{clearTimeout(personalizationTimer);activeGeneration?.abort();activeBatch?.abort();};
}

async function renderSettings(){
  const rendererLabel=runtimeInfo.rendererMode||'browser';
  const envLabel=(runtimeInfo.appliedEnv||[]).join(', ')||'none';
  const gpuLabel=(runtimeInfo.gpuVendors||[]).join(', ')||'unknown';
  view.innerHTML=`<div class="view-inner wide"><div class="page-head"><div><div class="eyebrow">EndeavourOS-first local preferences</div><h1>Settings.</h1><p>The default profile is tuned for Arch/EndeavourOS + KDE and keeps the typing hot path isolated from expensive work.</p></div><span class="pill ${String(rendererLabel).includes('safe')?'warn':'good'}">${esc(rendererLabel)}</span></div><div class="settings-grid">
  <section class="panel settings-card"><div class="eyebrow">Language & accessibility</div><h3>Workspace profiles</h3><button id="s-onboard" class="btn">Language, layout and first-run setup</button><p class="muted small">English interface is complete; Persian and German navigation are translated. German starter has 10 passages, not full feature parity.</p>${['en','fa','de'].map(lang=>`<label class="field">${langName(lang)} practice font<select class="select" data-font-lang="${lang}">${[...FONT_PRESETS[lang],'Local'].map(f=>`<option ${settings.fontsByLanguage[lang]===f?'selected':''}>${f}</option>`).join('')}</select></label><div class="head-actions"><input type="file" data-font-file="${lang}" accept=".ttf,.otf,.woff,.woff2"><span data-font-status="${lang}" class="muted small">System fallback if font unavailable</span></div><p data-font-preview="${lang}" dir="auto" style="font-family:${esc(fontFamily(lang,settings.fontsByLanguage[lang]))}">${({fa:'تمرین آرام، با دقت و نیم‌فاصله.',de:'Über die Straße führt ein schöner Weg.',en:'The quick brown fox jumps over the lazy dog.'})[lang]}</p>`).join('')}<p class="muted small">System font presets use installed fonts; no font files are shipped. Import only fonts you are licensed to use.</p><div class="field-row two">${Object.entries({text:'#e1e7ee',correct:'#76d6a2',error:'#fb7185',caret:'#efc76e'}).map(([key,value])=>`<label class="field">${key}<input data-practice-color="${key}" type="color" value="${esc(settings.colorOverrides[key]||value)}"></label>`).join('')}</div><button class="btn" id="s-shortcuts">All configurable shortcuts</button><label class="field">Optional local music (choose a file you may use)<input id="s-music" type="file" accept="audio/*"></label><div class="head-actions"><button id="s-music-stop" class="btn">Stop music</button><label>Volume <input id="s-music-volume" type="range" min="0" max="1" step="0.05" value="${localMusic?.volume??0.15}"></label><span id="s-music-status" class="muted small">${localMusic?'Playing local file':'Off'}</span></div><div class="field-row two">${[['soundCorrect','Correct word'],['soundError','Mistake'],['soundComplete','Completion']].map(([k,label])=>`<label><input type="checkbox" data-cue="${k}" ${settings[k]?'checked':''}> ${label} cue</label>`).join('')}</div></section><section class="panel settings-card"><div class="eyebrow">Goals</div><h3>Targets and language separation</h3><div class="field-row"><label class="field">Daily minutes<input id="s-daily" class="input" type="number" min="1" max="240" value="${settings.dailyMinutes}"></label><label class="field">English target WPM<input id="s-en-wpm" class="input" type="number" min="5" max="250" value="${settings.englishTargetWpm}"></label><label class="field">Persian target WPM<input id="s-fa-wpm" class="input" type="number" min="5" max="250" value="${settings.persianTargetWpm}"></label></div><div class="hairline"></div><div class="setting-row"><div><strong>Current practice language</strong><small>Library, AI defaults, drills, and targets stay independent per language.</small></div><div class="segmented"><button data-setting-lang="en" class="${settings.language==='en'?'active':''}">EN</button><button data-setting-lang="fa" class="${settings.language==='fa'?'active':''}">فا</button><button data-setting-lang="de" class="${settings.language==='de'?'active':''}">DE</button></div></div></section>
  <section class="panel settings-card"><div class="eyebrow">Practice engine</div><h3>Latency, length and behavior</h3><div class="field-row two"><label class="field">Performance profile<select id="s-performance" class="select"><option value="ultra">Ultra latency — recommended on EndeavourOS</option><option value="balanced">Balanced visuals</option></select></label><label class="field">Default session length<select id="s-session-length" class="select"><option value="quick">Quick · five minute warm-up</option><option value="standard">Standard · focused</option><option value="long">Long · recommended</option><option value="endurance">Endurance · sustained flow</option></select></label></div><p class="muted small">Long and endurance sessions are assembled from a global no-repeat deck rather than looping one short story. WPM uses active monotonic typing time and rejects impossible timing samples.</p><div class="hairline"></div>${toggleRow('s-strict','Strict accuracy mode','Wrong keys do not advance the cursor.',settings.strictAccuracy)}${toggleRow('s-pause','Pause when unfocused','Prevents background time from corrupting WPM. Pre-start pauses are never subtracted from a session that has not started.',settings.pauseWhenUnfocused)}${toggleRow('s-auto-level','Adaptive difficulty','Permanent skill rank/XP is separate from adaptive passage difficulty, so one bad session never erases progression.',settings.autoLevel!==false)}${toggleRow('s-heatmap','Weak-key heatmap','Tint the physical keyboard using your recent error/latency fingerprint.',settings.showWeakKeyHeatmap!==false)}${toggleRow('s-diacritics','Persian diacritics / marks','Off by default; enable only after calibrating advanced marks.',settings.allowPersianDiacritics)}${toggleRow('s-reduce','Reduce motion','Disable nonessential movement.',settings.reduceMotion)}<div class="hairline"></div><label class="field">Automatic idle pause<select id="s-idle-pause" class="select"><option value="0">Never</option><option value="30">30 seconds</option><option value="45">45 seconds</option><option value="60">60 seconds</option><option value="90">90 seconds</option></select></label><label class="field">Fresh passage protection<select id="s-freshness" class="select"><option value="7">7 days</option><option value="14">14 days</option><option value="21">21 days · recommended</option><option value="30">30 days</option><option value="90">90 days · maximum variety</option></select></label><p class="muted small">Typing is paused after inactivity instead of silently counting it against speed. Auto-follow and text zoom are available directly above the passage.</p></section>
  <section class="panel settings-card"><div class="eyebrow">Personal workspace</div><h3>Make KeyFlow yours</h3><div class="field-row two"><label class="field">Accent palette<select id="s-theme" class="select"><option value="amber">Amber · warm focus</option><option value="ocean">Ocean · cool blue</option><option value="mint">Mint · soft green</option><option value="violet">Violet · calm purple</option><option value="rose">Rose · high energy</option></select></label><label class="field">Density<select id="s-density" class="select"><option value="comfortable">Comfortable</option><option value="compact">Compact · small window</option></select></label></div><div class="field-row two" style="margin-top:12px"><label class="field">Active caret shape<select id="s-caret" class="select"><option value="underline">Underline</option><option value="block">Block highlight</option><option value="outline">Outline</option></select></label><label class="field">Practice width<select id="s-width" class="select"><option value="850">Narrow · 850 px</option><option value="1050">Focused · 1050 px</option><option value="1250">Standard · 1250 px</option><option value="1450">Wide · 1450 px</option></select></label></div><div class="studio-appearance-settings"><div class="eyebrow">Surface language</div><div class="field-row two"><label class="field">Surface treatment<select id="s-visual" class="select"><option value="quiet">Quiet · almost flat</option><option value="depth">Depth · layered panels</option><option value="glass">Glass · subtle translucency</option></select></label><label class="field">Interface motion<select id="s-motion" class="select"><option value="none">Off</option><option value="subtle">Subtle · recommended</option><option value="expressive">Expressive · outside typing</option></select></label></div><p class="muted small">Ultra latency and reduced-motion settings always override decorative movement. The text and caret never animate.</p><div class="studio-color-swatches" role="group" aria-label="Choose accent palette">${[['amber','#f5c84c'],['ocean','#65b9ff'],['mint','#71dbac'],['violet','#c3a0ff'],['rose','#ff9bb6']].map(([id,color])=>`<button type="button" class="studio-swatch ${settings.theme===id?'selected':''}" data-color="${id}" title="${id} palette" aria-label="${id} palette" aria-pressed="${settings.theme===id}"><i style="background:${color}"></i><span>${id}</span></button>`).join('')}</div></div>${toggleRow('s-keyboard','Show visual keyboard','Hide the keyboard panel to reduce scrolling; next-key hints stay visible.',settings.showKeyboard!==false)}<div class="head-actions" style="margin-top:14px"><button id="s-preview" class="btn">Preview without leaving</button><button id="s-reset-appearance" class="btn ghost">Reset appearance</button></div><p class="muted small">Profiles are saved locally, can be changed at any time, and do not alter your practice results.</p></section>
  <section class="panel settings-card"><div class="eyebrow">Physical layouts</div><h3>Real EndeavourOS/XKB mapping</h3><div class="field-row two"><label class="field">English layout<select id="s-en-layout" class="select"><option value="en-us">English · US</option></select></label><label class="field">Persian layout<select id="s-fa-layout" class="select">${Object.values(LAYOUTS).filter(x=>x.language==='fa').map(x=>`<option value="${x.id}">${esc(x.label)}</option>`).join('')}</select></label></div><p class="muted small">The standard profile now mirrors <code>/usr/share/X11/xkb/symbols/ir</code> instead of guessing from a Windows table. Keyflow still learns <code>KeyboardEvent.key + code + Shift + AltGr</code> from your real keyboard and learned mappings override the profile.</p><div class="hairline"></div><div class="eyebrow">Live layout probe</div><div id="probe" class="probe" tabindex="0"><div id="probe-key" class="probe-key">Press a key</div><div id="probe-meta" class="probe-meta">Focus this box and press Persian keys. Mapping is learned locally.</div></div><div class="head-actions" style="margin-top:10px"><button id="probe-focus" class="btn small-btn">Focus probe</button><button id="guided-map" class="btn small-btn">Guided calibration</button><button id="reset-map" class="btn ghost small-btn danger">Reset learned map</button></div><div id="mapping-table" class="mapping-table"></div></section>
  <section class="panel settings-card"><div class="eyebrow">Sound coach</div><h3>Calm Cuelume feedback</h3>${toggleRow('s-sound','Sound feedback','Cuelume remains the sound engine, with a lower comfort mix so repeated keystrokes do not become fatiguing.',settings.soundEnabled)}${toggleRow('s-keysound','Per-key sound','Printable keys, Space, Backspace and Enter use Cuelume typing context; mistakes and completion have separate low-intensity cues.',settings.keySounds)}<label class="field" style="margin-top:14px">Sound profile<select id="s-sound-profile"><option value="soft">Soft · recommended</option><option value="minimal">Minimal · quietest</option><option value="mechanical">Mechanical · dry</option><option value="playful">Playful</option></select></label><label class="field" style="margin-top:14px">Comfort volume <span class="muted small">(recommended 30–55%)</span><input id="s-volume" type="range" min="0" max="0.8" step="0.02" value="${Math.min(.8,settings.soundVolume)}"></label><div class="head-actions" style="margin-top:12px"><button id="test-sound" class="btn primary">Test calm typing sequence</button><span id="sound-status" class="pill">Cuelume · ${esc(getAudioStatus().state)} · GStreamer ${runtimeInfo.gstreamerReady?'ready':'check'}</span></div><p class="muted small">The test uses the exact Cuelume path used during practice. The default profile deliberately attenuates per-key cues; it never boosts volume behind your back.</p><div class="mapping-table"><div><strong>Media framework</strong><span>${runtimeInfo.gstreamerReady?'bundled + ready':runtimeInfo.mediaFrameworkBundled?'bundled but incomplete':'not detected (normal in browser/dev)'}</span></div><div><strong>Plugin path</strong><span>${esc(runtimeInfo.gstreamerPluginPath||'AppImage runtime only')}</span></div></div></section>
  <section class="panel settings-card"><div class="eyebrow">AI network</div><h3>Local proxy route</h3>${toggleRow('s-ai-proxy','Use AI proxy','Route native provider requests through HTTP(S), SOCKS5 or SOCKS5H. Useful with V2Ray on EndeavourOS.',settings.aiProxyEnabled)}<label class="field" style="margin-top:14px">Proxy URL<input id="s-ai-proxy-url" class="input" value="${esc(settings.aiProxyUrl||'socks5h://127.0.0.1:10808')}" placeholder="socks5h://127.0.0.1:10808"></label><div class="head-actions" style="margin-top:12px"><button id="s-test-proxy" class="btn">Test proxy route</button><span id="s-proxy-status" class="pill">${settings.aiProxyEnabled?'proxy enabled':'direct'}</span></div><p class="muted small">SOCKS5H resolves provider hostnames through the proxy, which is normally the safer V2Ray choice. Native credentials are stored in your unlocked Secret Service wallet.</p></section>
  <section class="panel settings-card"><div class="eyebrow">Linux graphics</div><h3>AppImage renderer diagnostics</h3><div class="data-list"><div class="data-row"><strong>Distro</strong><span>${esc(runtimeInfo.distro||'browser')}</span><span>${esc(runtimeInfo.distroLike||'')}</span></div><div class="data-row"><strong>Desktop / session</strong><span>${esc(runtimeInfo.desktop||'unknown')}</span><span>${esc(runtimeInfo.displayServer||runtimeInfo.session||'unknown')}</span></div><div class="data-row"><strong>GPU vendor</strong><span>${esc(gpuLabel)}</span><span></span></div><div class="data-row"><strong>Renderer</strong><span>${esc(rendererLabel)}</span><span></span></div><div class="data-row"><strong>Compatibility env</strong><span>${esc(envLabel)}</span><span></span></div></div><p class="muted small" style="margin-top:12px">Startup diagnostics: <code>${esc(runtimeInfo.startupLog||'~/.local/state/keyflow/startup.log')}</code>. Override only for troubleshooting: <code>KEYFLOW_RENDERER=normal</code>, <code>software</code>, or <code>x11-safe</code>.</p></section>
  <section class="panel settings-card"><div class="eyebrow">Responsiveness</div><h3>Live performance tools</h3><p class="muted small">Practice now measures browser event-queue delay (p95) separately from typing rhythm, so a slow UI is visible instead of being mistaken for slow fingers.</p><div class="head-actions"><button id="run-benchmark" class="btn">Run UI benchmark</button><span id="benchmark-result" class="pill">not run</span></div><div class="hairline"></div><p class="muted small">Ultra mode removes blur/backdrop filters, expensive shadows, glyph transitions, and unnecessary paint work while preserving the actual typing feedback.</p></section>
  </div><div class="head-actions" style="margin-top:14px"><button id="save-settings" class="btn primary">Save settings</button><button id="open-lab" class="btn">Open training lab</button></div></div>`;
  document.querySelector('#run-benchmark').insertAdjacentHTML('afterend',`<button id="run-frame-profile" class="btn">Measure 6s frame stability</button><span id="frame-profile-result" class="pill">not measured</span>`);
  const profilerCard=document.querySelector('#run-frame-profile').closest('.settings-card');
  profilerCard.insertAdjacentHTML('beforeend','<div class="hairline"></div><div class="eyebrow">Recent frame probes · stored locally</div><div id="frame-probe-history" class="mapping-table"></div>');
  const renderFrameHistory=()=>{
    const target=document.querySelector('#frame-probe-history');if(!target)return;
    const history=readFrameProbes().reverse();
    target.innerHTML=history.length?history.map(row=>`<div><strong>${new Date(row.at).toLocaleString()} · ${row.context==='practice'?'Typing':'Settings'}</strong><span>${Math.round(row.fps)} FPS · p95 ${row.p95Ms}ms · ${esc(row.quality)}</span></div>`).join(''):'<div><strong>No measurements yet</strong><span>Use the on-demand probe above or while typing.</span></div>';
  };
  renderFrameHistory();
  let settingsProfiler=null;
  document.querySelector('#run-frame-profile').onclick=async e=>{
    if(settingsProfiler){settingsProfiler.abort();settingsProfiler=null;return;}
    const button=e.currentTarget,out=document.querySelector('#frame-profile-result');
    const controller=new AbortController();settingsProfiler=controller;
    button.textContent='Stop measurement';out.textContent='Measuring…';
    const result=await profileFrames({durationMs:6000,signal:controller.signal,isVisible:()=>document.visibilityState!=='hidden'});
    if(settingsProfiler!==controller||!button.isConnected)return;
    settingsProfiler=null;button.textContent='Measure 6s frame stability';
    recordFrameProbe(result,'settings');renderFrameHistory();
    out.textContent=result.reason==='complete'?`${result.fps} FPS · p95 ${result.p95Ms}ms · ${result.longFrames} stalls`:'Stopped';
    out.className=`pill ${result.quality==='stable'?'good':'warn'}`;
  };
  document.querySelector('#test-sound').closest('.settings-card').insertAdjacentHTML('afterend',`<section class="panel settings-card voice-settings"><div class="eyebrow">Spoken coach · optional</div><h3>Local voice guidance</h3><p class="muted small">Speak occasional corrections, quarter-way milestones, and completion notices. Disabled by default. Only voices identified as <strong>on-device</strong> by your system are used; no practice text is sent to a cloud speech service. If no such voice exists, ordinary Cuelume sounds still work.</p><label class="field">Spoken hints<select id="s-voice-mode" class="select"><option value="off">Off · no speech</option><option value="mistakes">Mistakes · throttled</option><option value="milestones">Milestones + finish</option><option value="all">Both · mistakes + milestones</option></select></label><label class="field">Installed local voice<select id="s-voice-id" class="select"><option value="">Auto-detect local voice</option></select></label><div class="field-row two"><label class="field">Speaking rate <span id="s-voice-rate-label">1.00×</span><input id="s-voice-rate" type="range" min="0.7" max="1.35" step="0.05" value="${settings.voiceCoachRate}"></label><label class="field">Speech volume <span id="s-voice-volume-label">${Math.round(settings.voiceCoachVolume*100)}%</span><input id="s-voice-volume" type="range" min="0" max="1" step="0.05" value="${settings.voiceCoachVolume}"></label></div><div class="head-actions"><button id="s-test-voice" class="btn primary">Test local voice</button><span id="s-voice-status" class="pill">Checking voices…</span></div></section>`);
  const voiceSelect=document.querySelector('#s-voice-id'),voiceState=document.querySelector('#s-voice-status');
  const refreshVoices=()=>{if(!voiceSelect.isConnected)return;const voices=localVoices();voiceSelect.innerHTML='<option value="">Auto-detect local voice</option>'+voices.map(v=>`<option value="${esc(v.voiceURI)}">${esc(v.name)} · ${esc(v.lang)}</option>`).join('');voiceSelect.value=voices.some(v=>v.voiceURI===settings.voiceCoachId)?settings.voiceCoachId:'';voiceSelect.disabled=!voices.length;const status=voiceStatus();voiceState.textContent=status.available?`${status.localCount} local voice${status.localCount===1?'':'s'} ready`:'No on-device voice found';voiceState.className=`pill ${status.available?'good':'warn'}`;};
  refreshVoices();
  const syncVoice=()=>{configureVoiceCoach({mode:settings.voiceCoachMode,voiceId:settings.voiceCoachId,rate:settings.voiceCoachRate,volume:settings.voiceCoachVolume});persistSettings();};
  document.querySelector('#s-voice-mode').value=settings.voiceCoachMode;
  document.querySelector('#s-voice-mode').onchange=e=>{settings.voiceCoachMode=e.target.value;syncVoice();};
  voiceSelect.onchange=e=>{settings.voiceCoachId=e.target.value;syncVoice();};
  document.querySelector('#s-voice-rate').oninput=e=>{settings.voiceCoachRate=Number(e.target.value);document.querySelector('#s-voice-rate-label').textContent=settings.voiceCoachRate.toFixed(2)+'×';};
  document.querySelector('#s-voice-rate').onchange=syncVoice;
  document.querySelector('#s-voice-volume').oninput=e=>{settings.voiceCoachVolume=Number(e.target.value);document.querySelector('#s-voice-volume-label').textContent=Math.round(settings.voiceCoachVolume*100)+'%';};
  document.querySelector('#s-voice-volume').onchange=syncVoice;
  document.querySelector('#s-voice-rate-label').textContent=Number(settings.voiceCoachRate).toFixed(2)+'×';
  document.querySelector('#s-test-voice').onclick=()=>{syncVoice();const ok=announceVoice('complete',settings.language==='fa'?'تمرین تایپ آماده است.':'Your typing coach is ready.',{force:true,language:settings.language});if(!ok)toast('Local text-to-speech is not available in this system renderer.','error',5000);};
  globalThis.speechSynthesis?.addEventListener?.('voiceschanged',refreshVoices);
  document.querySelector('#s-fa-layout').value=settings.persianLayout;document.querySelector('#s-en-layout').value=settings.englishLayout;document.querySelector('#s-performance').value=settings.performanceMode||'ultra';document.querySelector('#s-session-length').value=settings.sessionLength||'long';document.querySelector('#s-idle-pause').value=String(settings.idlePauseSeconds??45);document.querySelector('#s-freshness').value=String(settings.freshnessDays??21);
  document.querySelector('#s-onboard').onclick=()=>openLanguageSetup();
  document.querySelector('#s-shortcuts').onclick=openShortcuts;
  const stopMusic=()=>{localMusic?.pause();localMusic=null;if(musicUrl)URL.revokeObjectURL(musicUrl);musicUrl=null;};
  document.querySelector('#s-music-stop').onclick=()=>{stopMusic();document.querySelector('#s-music-status').textContent='Off';};
  document.querySelector('#s-music-volume').oninput=e=>{if(localMusic)localMusic.volume=Number(e.target.value);};
  document.querySelector('#s-music').onchange=async e=>{const file=e.target.files[0];if(!file)return;stopMusic();const status=document.querySelector('#s-music-status');try{musicUrl=URL.createObjectURL(file);localMusic=new Audio(musicUrl);localMusic.loop=true;localMusic.volume=Number(document.querySelector('#s-music-volume').value);await localMusic.play();status.textContent='Playing local file';}catch(err){stopMusic();status.textContent='Audio file could not be played: '+err.message;}};
  document.querySelectorAll('[data-font-lang]').forEach(el=>el.onchange=()=>{const lang=el.dataset.fontLang;settings.fontsByLanguage[lang]=el.value;persistSettings();document.querySelector(`[data-font-preview="${lang}"]`).style.fontFamily=fontFamily(lang,el.value);if(el.value==='Local')restoreLocalFont(lang).catch(()=>{});});
  document.querySelectorAll('[data-font-file]').forEach(el=>el.onchange=async()=>{const lang=el.dataset.fontFile,out=document.querySelector(`[data-font-status="${lang}"]`);try{await importLocalFont(lang,el.files[0]);settings.fontsByLanguage[lang]='Local';persistSettings();document.querySelector(`[data-font-lang="${lang}"]`).value='Local';document.querySelector(`[data-font-preview="${lang}"]`).style.fontFamily=fontFamily(lang,'Local');out.textContent='Imported locally';}catch(err){out.textContent=err.message;}});
  document.querySelectorAll('[data-practice-color]').forEach(el=>el.oninput=()=>{settings.colorOverrides[el.dataset.practiceColor]=el.value;persistSettings();});
  document.querySelectorAll('[data-cue]').forEach(el=>el.onchange=()=>{settings[el.dataset.cue]=el.checked;persistSettings();});
  document.querySelectorAll('[data-setting-lang]').forEach(b=>b.onclick=()=>{settings.language=b.dataset.settingLang;persistSettings();renderSettings();});
  const toggles=[['#s-strict','strictAccuracy'],['#s-pause','pauseWhenUnfocused'],['#s-auto-level','autoLevel'],['#s-heatmap','showWeakKeyHeatmap'],['#s-diacritics','allowPersianDiacritics'],['#s-reduce','reduceMotion'],['#s-sound','soundEnabled'],['#s-keysound','keySounds'],['#s-ai-proxy','aiProxyEnabled']];
  toggles.forEach(([sel,key])=>document.querySelector(sel).onclick=e=>{
    settings[key]=!settings[key];
    if(key==='aiProxyEnabled')settings.aiTransportMode=settings[key]?'manual':'direct';
    e.currentTarget.classList.toggle('on',settings[key]);
    if(key==='soundEnabled'||key==='keySounds') applyAudioSettings({soundEnabled:settings.soundEnabled,soundVolume:settings.soundVolume,keyClickSounds:settings.keySounds,soundProfile:settings.soundProfile});
    persistSettings();
  });
  document.querySelector('#s-sound-profile').value=settings.soundProfile||'soft';
  document.querySelector('#s-sound-profile').onchange=e=>{settings.soundProfile=e.target.value;persistSettings();applyAudioSettings({soundEnabled:settings.soundEnabled,soundVolume:settings.soundVolume,keyClickSounds:settings.keySounds,soundProfile:settings.soundProfile});};
  for(const [id,key] of [['s-theme','theme'],['s-density','density'],['s-caret','caretStyle'],['s-width','practiceWidth'],['s-visual','visualStyle'],['s-motion','motionStyle']]){
    const el=document.querySelector('#'+id);el.value=String(settings[key]);
    el.onchange=e=>{settings[key]=key==='practiceWidth'?Number(e.target.value):e.target.value;persistSettings();};
  }
  const syncSwatches=()=>document.querySelectorAll('[data-color]').forEach(b=>{const active=b.dataset.color===settings.theme;b.classList.toggle('selected',active);b.setAttribute('aria-pressed',String(active));});
  document.querySelectorAll('[data-color]').forEach(b=>b.onclick=()=>{settings.theme=b.dataset.color;document.querySelector('#s-theme').value=settings.theme;syncSwatches();persistSettings();});
  document.querySelector('#s-theme').addEventListener('change',syncSwatches);
  document.querySelector('#s-keyboard').onclick=e=>{settings.showKeyboard=!settings.showKeyboard;e.currentTarget.classList.toggle('on',settings.showKeyboard);e.currentTarget.setAttribute('aria-checked',String(settings.showKeyboard));persistSettings();};
  document.querySelector('#s-preview').onclick=()=>{persistSettings();toast('Appearance applied. Start a practice session to see the caret and layout.','success');};
  document.querySelector('#s-reset-appearance').onclick=()=>{Object.assign(settings,{theme:'amber',visualStyle:'depth',motionStyle:'subtle',density:'comfortable',caretStyle:'underline',practiceWidth:1250,showKeyboard:true});persistSettings();renderSettings();};
  document.querySelector('#s-volume').oninput=e=>{
    settings.soundVolume=Number(e.currentTarget.value);
    applyAudioSettings({soundEnabled:settings.soundEnabled,soundVolume:settings.soundVolume,keyClickSounds:settings.keySounds,soundProfile:settings.soundProfile});
  };
  document.querySelector('#test-sound').onclick=async()=>{
    if(!settings.soundEnabled){
      settings.soundEnabled=true;
      document.querySelector('#s-sound').classList.add('on');
    }
    if(settings.soundVolume<0.12){ settings.soundVolume=0.36; document.querySelector('#s-volume').value='0.36'; }
    persistSettings();
    applyAudioSettings({soundEnabled:true,soundVolume:settings.soundVolume,keyClickSounds:settings.keySounds,soundProfile:settings.soundProfile});
    const status=await testAudio();
    const media=runtimeInfo.gstreamerReady?'GStreamer ready':(runtimeInfo.mediaFrameworkBundled?'GStreamer incomplete':'GStreamer not detected');const label=status.lastError?`Cuelume · failed · ${status.lastError} · ${media}`:`Cuelume · ${status.state} · ${status.theme} · ${media}`;
    document.querySelector('#sound-status').textContent=label;
  };
  const probe=document.querySelector('#probe');const drawMappings=()=>{const map=settings.calibration[settings.persianLayout]||{};document.querySelector('#mapping-table').innerHTML=Object.entries(map).sort((a,b)=>b[1].seenAt-a[1].seenAt).slice(0,30).map(([ch,r])=>`<div class="mapping-row"><strong>${esc(ch===' '?'␠':ch==='‌'?'ZWNJ':ch)}</strong><span>${esc(formatChord(r))}</span><span class="dim">learned</span></div>`).join('')||'<div class="empty">No learned keys yet. The map also learns automatically during practice.</div>';};drawMappings();
  const onProbe=e=>{if(document.activeElement!==probe)return;if(e.metaKey)return;e.preventDefault();const actual=e.key==='Enter'?'\n':e.key;if(!actual||actual.length>3)return;const normalized=normalizeForComparison(actual,'fa');const record={code:e.code,shift:!!e.shiftKey,altGraph:e.getModifierState?.('AltGraph')||false,seenAt:Date.now(),source:'learned'};settings.calibration[settings.persianLayout] ||= {};settings.calibration[settings.persianLayout][normalized]=record;scheduleCalibrationSave();document.querySelector('#probe-key').textContent=normalized===' '?'␠':normalized==='‌'?'ZWNJ':normalized;document.querySelector('#probe-meta').textContent=`${e.code} · ${formatChord(record)} · event.key=${JSON.stringify(e.key)}`;drawMappings();};
  probe.addEventListener('keydown',onProbe);document.querySelector('#probe-focus').onclick=()=>probe.focus();document.querySelector('#guided-map').onclick=()=>startPersianCalibration();document.querySelector('#reset-map').onclick=()=>{settings.calibration[settings.persianLayout]={};persistSettings();drawMappings();toast('Learned Persian mapping reset.','success');};
  document.querySelector('#run-benchmark').onclick=()=>runUiBenchmark(document.querySelector('#benchmark-result'));
  document.querySelector('#s-ai-proxy-url').onchange=e=>{settings.aiProxyUrl=e.target.value.trim();persistSettings();};
  document.querySelector('#s-test-proxy').onclick=async()=>{const out=document.querySelector('#s-proxy-status');settings.aiProxyUrl=document.querySelector('#s-ai-proxy-url').value.trim();persistSettings();out.textContent='testing…';try{const result=await testAiTransport({proxyUrl:settings.aiTransportMode==='system'?'system':settings.aiTransportMode==='manual'?settings.aiProxyUrl:''});out.textContent=`${settings.aiProxyEnabled?'proxy':'direct'} · ${Math.round(result.latencyMs)} ms · ${result.modelCount ?? result.models ?? 0} models`;out.className='pill good';}catch(err){out.textContent=`route failed · ${err.message}`;out.className='pill bad';}};
  document.querySelector('#save-settings').onclick=()=>{settings.dailyMinutes=Number(document.querySelector('#s-daily').value)||15;settings.englishTargetWpm=Number(document.querySelector('#s-en-wpm').value)||55;settings.persianTargetWpm=Number(document.querySelector('#s-fa-wpm').value)||40;settings.englishLayout=document.querySelector('#s-en-layout').value;settings.persianLayout=document.querySelector('#s-fa-layout').value;settings.performanceMode=document.querySelector('#s-performance').value;settings.sessionLength=document.querySelector('#s-session-length').value;settings.idlePauseSeconds=Number(document.querySelector('#s-idle-pause').value);settings.freshnessDays=Number(document.querySelector('#s-freshness').value);settings.aiProxyUrl=document.querySelector('#s-ai-proxy-url').value.trim();settings.soundVolume=Math.min(.8,Number(document.querySelector('#s-volume').value));persistSettings();applyAudioSettings({soundEnabled:settings.soundEnabled,soundVolume:settings.soundVolume,keyClickSounds:settings.keySounds,soundProfile:settings.soundProfile});toast('Settings saved.','success');renderSettings();};
  document.querySelector('#open-lab').onclick=()=>routeTo('lab');
  return ()=>{settingsProfiler?.abort();probe.removeEventListener('keydown',onProbe);globalThis.speechSynthesis?.removeEventListener?.('voiceschanged',refreshVoices);stopVoiceCoach();};
}

function startPersianCalibration(){
  const base='ضصثقفغعهخحجچشسیبلاتنمکگظطزرذدپوه';
  const punctuation='،؛:؟.\/‌';
  const marks=settings.allowPersianDiacritics?'َُِّ':'';
  const targets=Array.from(base+punctuation+marks);
  const mapper=layoutMapper('fa');
  let index=0;
  openModal(`<div class="eyebrow">Persian keyboard calibration</div><h2>Teach Keyflow your exact XKB output.</h2><p class="muted small">Press the character shown below. The suggested physical chord comes from the selected profile; your real event wins if it differs.</p><div id="cal-zone" class="cal-zone" tabindex="0"><div id="cal-count" class="eyebrow"></div><div id="cal-target" class="cal-target"></div><div id="cal-hint" class="muted"></div><div id="cal-last" class="small muted"></div></div><div class="head-actions" style="margin-top:14px"><button id="cal-skip" class="btn">Skip</button><button id="cal-close" class="btn ghost">Close</button></div>`,modal=>{
    const zone=modal.querySelector('#cal-zone'),target=modal.querySelector('#cal-target'),hint=modal.querySelector('#cal-hint'),count=modal.querySelector('#cal-count'),last=modal.querySelector('#cal-last');
    const draw=()=>{if(index>=targets.length){count.textContent='complete';target.textContent='✓';hint.textContent=`Learned ${Object.keys(settings.calibration[settings.persianLayout]||{}).length} mappings.`;last.textContent='You can close this wizard.';return;}const ch=targets[index];const h=mapper.hintFor(ch,'fa');count.textContent=`${index+1} / ${targets.length}`;target.textContent=ch==='‌'?'ZWNJ':ch;hint.textContent=h?`Profile suggestion: ${formatChord(h)}`:'No profile hint — press the key that produces it.';last.textContent='';};
    zone.onkeydown=e=>{if(index>=targets.length||e.metaKey)return;e.preventDefault();const actual=normalizeForComparison(e.key==='Enter'?'\n':e.key,'fa');const expected=targets[index];if(actual!==expected){last.textContent=`That produced ${JSON.stringify(actual)}. Expected ${expected==='‌'?'ZWNJ':expected}; try again or skip.`;return;}const record={code:e.code,shift:!!e.shiftKey,altGraph:e.getModifierState?.('AltGraph')||false,seenAt:Date.now(),source:'guided'};settings.calibration[settings.persianLayout] ||= {};settings.calibration[settings.persianLayout][expected]=record;mapper.calibration[expected]=record;index+=1;scheduleCalibrationSave();draw();};
    modal.querySelector('#cal-skip').onclick=()=>{index=Math.min(targets.length,index+1);draw();zone.focus();};modal.querySelector('#cal-close').onclick=()=>{saveSettings(settings);closeModal();renderSettings();};draw();setTimeout(()=>zone.focus(),0);
  });
}

function runUiBenchmark(output){
  output.textContent='running…';
  requestAnimationFrame(()=>{const host=document.createElement('div');host.style.cssText='position:fixed;left:-9999px;top:-9999px;contain:strict';const nodes=[];for(let i=0;i<600;i++){const s=document.createElement('span');s.className='glyph';s.textContent='ا';host.append(s);nodes.push(s);}document.body.append(host);const start=performance.now();for(let round=0;round<20;round++){const a=nodes[round%nodes.length],b=nodes[(round+1)%nodes.length];a.classList.toggle('current');b.classList.toggle('correct');}requestAnimationFrame(()=>{const elapsed=performance.now()-start;host.remove();output.textContent=`${elapsed.toFixed(1)} ms / 20 paint swaps`;output.className=`pill ${elapsed<35?'good':elapsed<80?'warn':'bad'}`;});});
}

function toggleRow(id,title,desc,on){return `<div class="setting-row"><div><strong>${esc(title)}</strong><small>${esc(desc)}</small></div><button id="${id}" class="switch ${on?'on':''}" role="switch" aria-checked="${on}"></button></div>`;}

function downloadResultCard(session){
  const url=URL.createObjectURL(new Blob([resultCardSvg(session)],{type:'image/svg+xml'}));
  const a=document.createElement('a');a.href=url;a.download='keyflow-result.svg';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
  toast('Result card prepared. No typed text or account details are included.','success');
}
function startArena(challenge){
  const passage=challengePassage(challenge);
  const safe=validatePracticeContent(passage.text,{language:passage.language,layoutId:currentLayoutId(passage.language),calibration:currentCalibration(passage.language),minLength:80,maxLength:2800});
  if(!safe.ok){toast('This keyboard layout cannot type the challenge: '+safe.issues.join(' '),'error',7000);return;}
  routeTo('practice',{text:passage,mode:'text'});
}
function openChallengeShare(challenge){
  const code=encodeChallenge(challenge);
  openModal(`<div class="eyebrow">Local challenge · portable format v1</div><h2>Challenge a friend</h2><p class="muted">Share this code with another KeyFlow user. It contains the passage, language, and fixed rules—not your history or credentials. Anyone can edit a custom challenge; this is not a signed competition.</p><label class="field">Challenge code<textarea class="textarea" id="arena-code" rows="9" readonly spellcheck="false"></textarea></label><div class="head-actions"><button id="arena-copy" class="btn primary">Copy code</button><button id="arena-share-start" class="btn">Play challenge</button></div>`,m=>{
    const box=m.querySelector('#arena-code');box.value=code;
    m.querySelector('#arena-copy').onclick=async()=>{try{await navigator.clipboard.writeText(code);toast('Challenge code copied.','success');}catch{box.focus();box.select();toast('Clipboard unavailable. Copy the selected code manually.');}};
    m.querySelector('#arena-share-start').onclick=()=>startArena(challenge);
  });
}
function openChallengeBuilder(prefill={}){
  openModal(`<div class="eyebrow">Arena workshop · no API needed</div><h2>Build your own challenge</h2><p class="muted">Paste 80–2,800 keyboard-compatible characters, choose a fixed race format, and share the same challenge with a friend. Or import their code below.</p><div class="arena-form-grid"><label class="field">Language<select class="select" id="arena-build-language"><option value="en">English</option><option value="fa">فارسی</option></select></label><label class="field">Track<select class="select" id="arena-build-track">${Object.entries(ARENA_TRACKS).map(([k,v])=>`<option value="${k}">${esc(v.label)} · ${v.seconds}s</option>`).join('')}</select></label></div><label class="field">Title<input class="input" id="arena-build-title" maxlength="80"></label><label class="field">Passage<textarea class="textarea" id="arena-build-text" rows="6" maxlength="2800" dir="auto"></textarea></label><p id="arena-build-count" class="muted small"></p><div class="head-actions"><button class="btn primary" id="arena-build-play">Play</button><button class="btn" id="arena-build-share">Create share code</button><button class="btn ghost" id="arena-build-example">Use an offline sample</button></div><hr><label class="field">Import a friend’s challenge code<textarea class="textarea" id="arena-import-code" rows="4" maxlength="16000" spellcheck="false"></textarea></label><button class="btn" id="arena-import-play">Validate and play imported challenge</button><p id="arena-build-error" class="inline-error" role="status" hidden></p>`,m=>{
    const q=id=>m.querySelector('#'+id),lang=q('arena-build-language'),track=q('arena-build-track'),title=q('arena-build-title'),passage=q('arena-build-text'),err=q('arena-build-error');
    lang.value=prefill.language||settings.language;title.value=prefill.title||'';passage.value=prefill.text||'';
    const count=()=>{q('arena-build-count').textContent=`${passage.value.length} / 2800 characters`;};passage.oninput=count;count();
    const build=()=>makeChallenge({language:lang.value,track:track.value,title:title.value,text:passage.value});
    const guard=fn=>()=>{try{err.hidden=true;fn();}catch(error){err.textContent=error.message;err.hidden=false;}};
    q('arena-build-play').onclick=guard(()=>startArena(build()));q('arena-build-share').onclick=guard(()=>openChallengeShare(build()));
    q('arena-build-example').onclick=()=>{const c=dailyChallenge(lang.value,track.value);passage.value=c.text;title.value='Practice challenge';count();};
    q('arena-import-play').onclick=guard(()=>startArena(decodeChallenge(q('arena-import-code').value)));
  });
}
async function renderArena(serial=routeSerial){
  const day=new Date().toISOString().slice(0,10);
  let language=settings.language==='de'?'en':settings.language;
  view.innerHTML=`<div class="view-inner wide arena-page"><div class="arena-hero panel"><div><div class="eyebrow">KEYFLOW / ARENA · OFFLINE FIRST</div><h1>Make every key count<span>.</span></h1><p>Daily races, precision challenges and longer tests. Compete against your own records or share the same rules with a friend. No account, tokens or internet required.</p><div class="head-actions"><button id="arena-create" class="btn primary">Create / import challenge</button><button id="arena-help" class="btn">How it works</button></div></div><div class="arena-hero-mark" aria-hidden="true"><svg viewBox="0 0 200 160" fill="none"><path d="M30 113 81 46h35l-25 43h55l-45 46H74l21-38H50Z" fill="currentColor" opacity=".18"/><path d="M30 113 81 46h35l-25 43h55l-45 46H74l21-38H50Z" stroke="currentColor" stroke-width="2"/><path d="M19 41h42m-26 16h17m88 79h45m-32-17h32" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><small>LOCAL COMPETITION</small></div></div><div class="arena-heading"><div><div class="eyebrow">TODAY / ${day} UTC</div><h2>Pick your discipline</h2></div><div class="segmented" role="group" aria-label="Challenge language"><button data-arena-lang="en" class="${language==='en'?'active':''}">English</button><button data-arena-lang="fa" class="${language==='fa'?'active':''}">فارسی</button></div></div><div id="arena-tracks" class="arena-tracks"></div><section class="panel arena-passport"><div class="arena-heading"><div><div class="eyebrow">SKILL PASSPORT / REAL EVIDENCE</div><h2>Know what to train next.</h2></div><span class="pill" id="arena-sample">Loading local evidence…</span></div><div id="arena-skills" class="arena-skills"></div><p class="muted small">Passport uses up to 20 distinct, fully completed ordinary passages. Repeating races and incomplete runs do not artificially unlock a skill. Each skill needs three samples.</p><button id="arena-train" class="btn primary" disabled>Train recommended skill</button></section><section class="panel arena-history"><div class="eyebrow">LOCAL RECORDS</div><h3>Recent challenge attempts</h3><p class="muted small">Records and passport use the most recent 1,000 saved sessions.</p><div id="arena-history" class="data-list"><p class="muted">Reading saved sessions…</p></div></section></div>`;
  const root=view.querySelector('.arena-page'),tracks=root.querySelector('#arena-tracks'),skills=root.querySelector('#arena-skills'),history=root.querySelector('#arena-history'),train=root.querySelector('#arena-train');
  let sessions=[],loaded=false,loadFailed=false;
  const draw=()=>{
    const cards=Object.keys(ARENA_TRACKS).map(track=>({c:dailyChallenge(language,track,day),config:ARENA_TRACKS[track]}));
    tracks.innerHTML=cards.map(({c,config},i)=>{const record=arenaRecords(sessions,c);return `<article class="panel arena-track arena-${c.track}"><div class="arena-track-top"><span class="arena-track-number">0${i+1}</span><span class="pill">${config.seconds}s · ${config.accuracy}% target</span></div><h3>${esc(config.label)}</h3><p>${esc(config.description)}</p><div class="arena-track-metric"><span>LOCAL BEST</span><strong>${record.best?record.best.score:'—'}<small>${record.best?' / 1000':''}</small></strong><span>${record.best?`${record.best.wpm.toFixed(1)} WPM · ${record.attempts} ranked attempts`:loaded?'No ranked attempts yet':'Loading records…'}</span></div><div class="head-actions"><button class="btn primary" data-arena-play="${i}">Start race</button><button class="btn ghost" data-arena-share="${i}">Share</button></div></article>`;}).join('');
    tracks.querySelectorAll('[data-arena-play]').forEach(b=>b.onclick=()=>startArena(cards[Number(b.dataset.arenaPlay)].c));tracks.querySelectorAll('[data-arena-share]').forEach(b=>b.onclick=()=>openChallengeShare(cards[Number(b.dataset.arenaShare)].c));
    if(!loaded)return;
    const passport=skillPassport(sessions,{language,targetWpm:language==='fa'?settings.persianTargetWpm:settings.englishTargetWpm});
    root.querySelector('#arena-sample').textContent=loadFailed?'History unavailable':`${passport.samples} distinct passages`;
    skills.innerHTML=passport.skills.map(x=>`<div class="arena-skill"><div><strong>${esc(x.title)}</strong><span class="pill ${x.status==='demonstrated'?'good':''}">${esc(x.status)}</span></div><strong class="arena-skill-value">${x.value===null?'—':x.value}<small> ${esc(x.unit)}</small></strong><div class="arena-skill-bar"><i style="width:${x.value===null?0:Math.min(100,Math.max(0,x.value/x.target*100))}%"></i></div><small>${x.samples}/3+ samples · goal ${x.target} ${esc(x.unit)}</small></div>`).join('');
    train.disabled=false;train.textContent=`Train ${passport.recommendation.title.toLowerCase()} →`;train.onclick=()=>{settings.language=language;practiceState.level=activeDifficulty(language);practiceState.currentText=null;const action=passport.recommendation.action;if(action==='endurance')settings.sessionLength='endurance';persistSettings();routeTo('practice',{fresh:true,mode:action==='endurance'?'text':action});};
    const attempts=sessions.filter(x=>x.language===language&&x.challenge).slice().reverse().slice(0,12).map(s=>({s,r:arenaResult(s)})).filter(x=>x.r);
    history.innerHTML=attempts.map(({s,r},i)=>`<div class="data-row arena-history-row"><div><strong>${esc(r.title)}</strong><small>${r.reliable?`${r.score}/1000 · ${fmt1(r.wpm)} WPM`:'Unranked'} · ${r.coverage}% coverage · ${fmt1(r.accuracy)}% accuracy</small></div><button class="btn small-btn" data-arena-card="${i}">Export card</button><button class="btn small-btn ghost" data-arena-retry="${i}">Retry</button></div>`).join('')||'<p class="muted">No saved challenges in this language. Your first completed or timed-out run will appear here.</p>';
    history.querySelectorAll('[data-arena-card]').forEach(b=>b.onclick=()=>downloadResultCard(attempts[Number(b.dataset.arenaCard)].s));history.querySelectorAll('[data-arena-retry]').forEach(b=>b.onclick=()=>{try{startArena(attempts[Number(b.dataset.arenaRetry)].s.challenge);}catch(error){toast(error.message,'error');}});
  };
  root.querySelectorAll('[data-arena-lang]').forEach(b=>b.onclick=()=>{language=b.dataset.arenaLang;root.querySelectorAll('[data-arena-lang]').forEach(el=>el.classList.toggle('active',el===b));draw();});
  root.querySelector('#arena-create').onclick=()=>openChallengeBuilder({language});
  root.querySelector('#arena-help').onclick=()=>openModal(`<div class="eyebrow">FAIR LOCAL RULES</div><h2>How Arena works</h2><p>All daily races use the same versioned content for a UTC date, language and discipline. The countdown starts on your first key. Accuracy lock is always on, and a timed-out attempt is analyzed rather than counted as a full completion.</p><p>Score = coverage × keystroke accuracy × 1,000, rounded. Ties favor higher WPM and then less active time. A target is achieved only with full completion and the listed accuracy before the deadline. Incomplete, invalid-timing or abandoned runs cannot earn skill tiers. Challenge records remain local and are not authenticated leaderboard results.</p><p>Challenge codes contain only the text and fixed settings. Importing one never runs code, accesses a network or transfers your practice history.</p>`);
  draw();
  // Paint actionable controls first; do not block Arena navigation on storage.
  try{sessions=await getRecentSessions({limit:1000});}catch{loadFailed=true;}
  if(serial!==routeSerial||!root.isConnected)return;
  loaded=true;draw();
}

async function renderLab(serial=routeSerial){
  view.innerHTML='<div class="practice-loading" role="status">Loading your training workstation…</div>';
  const sessions=await getRecentSessions({language:settings.language,limit:240}).catch(()=>[]);
  if(serial!==routeSerial)return;
  const aggregate=aggregateSessions(sessions,settings.language);
  const last=sessions.at(-1);
  const target=settings.language==='fa'?settings.persianTargetWpm:settings.englishTargetWpm;
  const stage=stageEvidence(sessions,settings.language,practiceState.level,target);
  const weak=aggregate.weakKeys?.slice(0,5)||[];
  const badPairs=aggregate.weakPairs?.slice(0,4)||[];
  const rankInfo=rankProgress(profileForLanguage(progression,settings.language));
  const aiProxy=settings.aiProxyEnabled?'Configured proxy (details hidden)':'Direct network';
  const modeButton=(id,icon,title,description,action)=>`<article class="panel lab-workout"><span class="lab-icon">${icon}</span><h3>${title}</h3><p>${description}</p><button class="btn primary" id="${id}">${action}</button></article>`;
  view.innerHTML=`<div class="view-inner wide"><div class="page-head"><div><div class="eyebrow">Training workstation · ${langName(settings.language)}</div><h1>Practice lab.</h1><p>Run real drills, examine your mistakes, and build measurable skill—not a directory of settings pages.</p></div><span class="pill">Tier ${practiceState.level}/5 · ${stage.successes}/3 qualifying runs</span></div>
  <section class="panel lab-diagnosis"><div><div class="eyebrow">Personal training prescription</div><h3>${aggregate.sessions?'Train what is slowing you down':'Start with a baseline'}</h3><p>${aggregate.sessions?`Recent ${aggregate.sessions} sessions · ${Math.round(aggregate.accuracy)}% accuracy · ${Math.round(aggregate.recentAverageWpm)} WPM. Stage requires ≥${stage.required} WPM, ≥96% accuracy and ≥65% consistency in three distinct full passages.`:'Complete a full passage to build a baseline. Practice in your preferred language and return for targeted drills.'}</p><p class="muted small">Weak keys: ${weak.map(k=>esc(k.char)).join(' · ')||'not enough data'} | Weak transitions: ${badPairs.map(k=>esc(k.pair)).join(' · ')||'not enough data'}</p></div><div class="head-actions"><button id="lab-new" class="btn">Fresh baseline</button><button id="lab-replay" class="btn" ${last?'':'disabled'}>Review last run</button></div></section>
  <div class="lab-workouts">
  ${modeButton('lab-adaptive','◎','Weak-key repair',`Build a keyboard-safe custom drill using your errors and slow grapheme transitions. ${weak.length?'Personal data is ready.':'Baseline needed for personal targeting.'}`,'Start weak-key drill')}
  ${modeButton('lab-rhythm','♬','Rhythm calibration','Practice controlled, even spacing and smooth key transitions, then compare consistency.','Start rhythm')}
  ${modeButton('lab-sprints','◷','One-minute sprint','A short active-time test. Pauses do not secretly count; a partial passage never earns a full completion.','Start timed sprint')}
  ${modeButton('lab-length','↔','Endurance typing','Train stamina on a longer mixed passage with distinct source tracking.','Start endurance')}
  ${modeButton('lab-punctuation',';','Punctuation precision','Concentrate on punctuation and keyboard punctuation transitions.','Train punctuation')}
  ${modeButton('lab-numbers','#','Numbers & symbols','Work through punctuation, number rows, and symbols with real-time accuracy feedback.','Train symbols')}
  ${modeButton('lab-recovery','↶','Recover last mistakes','Regenerate a drill from actual errors in the most recent session, not randomly selected letters.','Retry mistakes')}
  ${modeButton('lab-zen','◌','Distraction-free flow',`Enter a clean visual environment for a real practice passage. Currently ${settings.zenPractice?'enabled':'disabled'}.`,'Toggle Zen + start')}
  </div>
  <section class="panel lab-evidence"><div class="eyebrow">Training diagnostics · active safeguards</div><div class="lab-evidence-grid">
    <div><strong>Timing integrity guard</strong><small>${Math.round(aggregate.reliabilityRate||0)}% reliable runs in this sample · unusual clock readings excluded from records</small></div>
    <div><strong>Global smart deck</strong><small>Per-source no-repeat scheduler · previews do not count · mixed sessions commit only the sections you actually reach</small></div>
    <div><strong>Skill rank + XP</strong><small>${esc(rankInfo.rank?.name||'Apprentice')} · ${Math.round(rankInfo.progress*100)}% toward the next XP rank; typing tier uses separate completion evidence</small></div>
    <div><strong>Three-session curriculum</strong><small>${stage.successes}/3 distinct qualifying passages · current tier ${practiceState.level}/5 · target ${stage.required} WPM</small></div>
    <div><strong>AI proxy route</strong><small>${esc(aiProxy)} · configured in Settings; network connection remains subject to provider support</small></div>
    <div><strong>AI model failover</strong><small>Provider fallback with explicit empty-response and token-limit errors; test a model in AI Studio before generating</small></div>
    <div><strong>AI duplicate guard</strong><small>Normalized fingerprint, similarity and keyboard-compatible content checks for generated texts</small></div>
    <div><strong>Lazy startup</strong><small>Historical reports are loaded after navigation; typing input never waits for the full Library analysis</small></div>
  </div></section>
  <section class="panel future-features"><div class="eyebrow">New · eight functional systems</div><h2>Next-generation training</h2><div class="next-feature-grid">
    <div class="next-tile"><strong>01 · Memory-aware reviews</strong><p id="review-count">Due reviews loading…</p><button class="btn primary small-btn" id="lab-review">Start due review</button></div>
    <div class="next-tile"><strong>02 · Personal-best ghost</strong><p>Race your own actual past keystrokes when you revisit the same passage.</p><button class="btn small-btn" id="lab-ghost">Open a saved PB passage</button></div>
    <div class="next-tile"><strong>03 · Error DNA</strong><p>See confused keys and measured hesitation; drill actual error words.</p><button class="btn small-btn" id="lab-dna">Analyze errors</button></div>
    <div class="next-tile"><strong>04 · Guided circuit</strong><p>Baseline → focused repair → exact-text retest. Compare genuine results.</p><button class="btn small-btn" id="lab-circuit">${circuitState?.step==='complete'?'View results':circuitState?.step?'Resume circuit':'Begin circuit'}</button></div>
    <div class="next-tile"><strong>05 · Code fluency</strong><p>Practice authentic punctuation, indentation and syntax in five languages.</p><select id="lab-code-select" class="select">${CODE_WORKOUTS.map(x=>`<option value="${x.id}">${esc(x.title)}</option>`).join('')}</select><button class="btn small-btn" id="lab-code">Type this code</button></div>
    <div class="next-tile"><strong>06 · Interrupted-session recovery</strong><p>Restore cursor, mistakes and active clock without scoring time away.</p><button class="btn small-btn" id="lab-checkpoint">${validCheckpoint(loadJson(CHECKPOINT_KEY,null))?'Resume saved session':'No saved interruption'}</button></div>
    <div class="next-tile"><strong>07 · Private Data Vault</strong><p>Export + merge history, custom passages and preferences without API secrets.</p><button class="btn small-btn" id="lab-vault">Open backup vault</button></div>
    <div class="next-tile"><strong>08 · Fatigue radar</strong><p>Real-time slowing/error detection—suggestions, never forced pauses.</p><button class="btn small-btn" id="lab-fatigue-live">Start monitored practice</button></div>
  </div></section>
  <section class="panel lab-diagnosis"><div><div class="eyebrow">Measure and review</div><h3>Last session evidence</h3><p>${last?`${esc(last.title||'Practice')} · ${Math.round(last.summary?.wpm||0)} WPM · ${Math.round(last.summary?.accuracy||0)}% accuracy · ${Math.round(last.summary?.consistency||0)}% consistency · ${last.completionReason==='passage'?'Full passage':'Timed/partial'}`:'No saved results yet.'}</p><div class="head-actions"><button id="lab-fatigue" class="btn" ${last?'':'disabled'}>Fatigue breakdown</button><button id="lab-timeline" class="btn" ${last?'':'disabled'}>Error timeline</button><button id="lab-saved" class="btn">Passage statistics</button><button id="lab-ai" class="btn">AI prompt maker</button><button id="lab-export" class="btn ghost">Export history</button></div></div></section></div>`;
  const allTexts=[...BUILTIN_TEXTS,...await getCustomTextsCached()];
  if(serial!==routeSerial)return;
  const due=dueReviews(loadJson('keyflow.review',{}),allTexts,{language:settings.language,limit:12});
  document.querySelector('#review-count').textContent=`${due.length} due passage${due.length===1?'':'s'} · scheduled only after reliable completions`;
  document.querySelector('#lab-review').disabled=!due.length;
  document.querySelector('#lab-review').onclick=()=>{if(due.length)routeTo('practice',{text:due[0]});};
  document.querySelector('#lab-ghost').onclick=async()=>{
    const candidate=sessions.filter(x=>x.summary?.reliable&&x.completionReason==='passage'&&x.text).sort((a,b)=>(b.summary?.wpm||0)-(a.summary?.wpm||0))[0];
    if(!candidate){toast('Complete a full passage first to create a personal ghost.','error');return;}
    routeTo('practice',{text:{id:candidate.textId||`ghost-${candidate.id}`,language:candidate.language,text:candidate.text,title:candidate.title,source:'ghost-replay',level:candidate.level||3}});
  };
  document.querySelector('#lab-dna').onclick=()=>openDNA(sessions);
  document.querySelector('#lab-vault').onclick=openVault;
  document.querySelector('#lab-circuit').onclick=()=>{
    if(circuitState?.step==='complete'){
      openModal(`<div class="eyebrow">Guided training evidence</div><h2>Circuit complete</h2><p>Same-text retest: ${Math.round(circuitState.baseline?.wpm||0)} → ${Math.round(circuitState.result?.wpm||0)} WPM · ${Math.round(circuitState.baseline?.accuracy||0)}% → ${Math.round(circuitState.result?.accuracy||0)}% accuracy.</p><div class="head-actions"><button class="btn primary" id="circuit-again">Start a new circuit</button></div>`,m=>m.querySelector('#circuit-again').onclick=()=>{closeModal();launchCircuit();});
    }else if(circuitState?.step)routeTo('practice',{text:circuitNextPassage(circuitState)});
    else launchCircuit();
  };
  document.querySelector('#lab-code').onclick=()=>{const t=codeWorkout(document.querySelector('#lab-code-select').value);if(t)routeTo('practice',{text:t,mode:'text'});};
  const ckpt=loadJson(CHECKPOINT_KEY,null);
  document.querySelector('#lab-checkpoint').disabled=!validCheckpoint(ckpt);
  document.querySelector('#lab-checkpoint').onclick=()=>{if(validCheckpoint(ckpt))routeTo('practice',{text:ckpt.passage,checkpoint:ckpt});};
  document.querySelector('#lab-fatigue-live').onclick=()=>routeTo('practice',{fresh:true});
  const start=(mode='text',extra={})=>{practiceState.mode=mode;practiceState.currentText=null;Object.assign(settings,extra);persistSettings();routeTo('practice',{mode,fresh:true});};
  document.querySelector('#lab-new').onclick=()=>start('text');
  document.querySelector('#lab-adaptive').onclick=()=>start('weak');
  document.querySelector('#lab-rhythm').onclick=()=>start('rhythm');
  document.querySelector('#lab-sprints').onclick=()=>start('text',{sprintSeconds:60});
  document.querySelector('#lab-length').onclick=()=>start('text',{sprintSeconds:0,sessionLength:'endurance'});
  document.querySelector('#lab-punctuation').onclick=()=>start('punctuation');
  document.querySelector('#lab-numbers').onclick=()=>start('numbers');
  document.querySelector('#lab-recovery').onclick=()=>last?routeTo('practice',{text:makeRecoveryText(last),mode:'weak'}):toast('Complete a practice first.','error');
  document.querySelector('#lab-replay').onclick=()=>last&&showReplay(last);
  document.querySelector('#lab-zen').onclick=()=>start('text',{zenPractice:!settings.zenPractice});
  document.querySelector('#lab-ai').onclick=()=>routeTo('ai');
  document.querySelector('#lab-saved').onclick=()=>routeTo('library');
  document.querySelector('#lab-export').onclick=async()=>exportSessions(await getSessions());
  document.querySelector('#lab-fatigue').onclick=()=>{
    if(!last)return;
    const curve=fatigueCurve(last);
    openModal(`<div class="eyebrow">Typing pace across thirds</div><h2>Last session pacing</h2>${curve.length?'<canvas id="lab-curve" class="chart" style="height:240px"></canvas>':'<p class="muted">Not enough typing data.</p>'}`,modal=>{
      if(curve.length)requestAnimationFrame(()=>drawBars(modal.querySelector('#lab-curve'),curve.map(x=>({label:x.label,value:x.wpm}))));
    });
  };
  document.querySelector('#lab-timeline').onclick=()=>{
    if(!last)return;
    const buckets=errorTimeline(last);
    openModal(`<div class="eyebrow">Errors by passage position</div><h2>Where mistakes accumulated</h2><canvas id="lab-errors" class="chart" style="height:240px"></canvas>`,modal=>requestAnimationFrame(()=>drawBars(modal.querySelector('#lab-errors'),buckets)));
  };
}

function feature(icon,title,text,id,action){return `<section class="panel feature-card"><div class="icon">${icon}</div><h3>${esc(title)}</h3><p>${esc(text)}</p><button id="${id}" class="btn small-btn">${esc(action)}</button></section>`;}
function exportSessions(sessions){sessions=sessions.map(s=>{const p=sessionProjection(s);delete p.keyStats;delete p.pairStats;delete p.title;return p;});const payload={schema:1,exportedAt:new Date().toISOString(),settings:{dailyMinutes:settings.dailyMinutes,englishTargetWpm:settings.englishTargetWpm,persianTargetWpm:settings.persianTargetWpm,englishLayout:settings.englishLayout,persianLayout:settings.persianLayout},sessions};const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`keyflow-export-${new Date().toISOString().slice(0,10)}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);toast('Export prepared.','success');}

function openCommandPalette(){
  const commands=[
    {name:'Start a new smart practice text',keys:'Ctrl Enter',run:()=>{practiceState.currentText=null;routeTo('practice',{fresh:true});}},
    {name:'Practice weak characters and transitions',keys:'adaptive',run:()=>routeTo('practice',{mode:'weak',fresh:true})},
    {name:'Start rhythm drill',keys:'rhythm',run:()=>routeTo('practice',{mode:'rhythm',fresh:true})},
    {name:'Open Error DNA',keys:'dna',run:async()=>openDNA(await getRecentSessions({language:settings.language,limit:240}))},
    {name:'Open Data Vault',keys:'backup',run:openVault},
    {name:'Open Arena daily challenges',keys:'arena',run:()=>routeTo('arena')},
    {name:'Create or import a friend challenge',keys:'share',run:()=>openChallengeBuilder()},
    {name:'Start baseline-repair-retest circuit',keys:'circuit',run:launchCircuit},
    {name:'Switch to English',keys:'Ctrl 1',run:()=>switchLanguage('en')},{name:'Switch to Persian',keys:'Ctrl 2',run:()=>switchLanguage('fa')},
    {name:'Open progress',keys:'Ctrl D',run:()=>routeTo('progress')},{name:'Open text library',keys:'Ctrl L',run:()=>routeTo('library')},{name:'Open AI practice studio',keys:'Ctrl G',run:()=>routeTo('ai')},{name:'Open keyboard calibration',keys:'settings',run:()=>routeTo('settings')},{name:'Toggle focus mode',keys:'F',run:()=>{settings.focusMode=!settings.focusMode;persistSettings();}}
  ];
  openModal(`<div class="command"><input id="cmd-input" class="command-input" placeholder="Type a command…" autofocus><div id="cmd-list" class="command-list"></div></div>`,modal=>{
    const input=modal.querySelector('#cmd-input'),list=modal.querySelector('#cmd-list');let filtered=commands,active=0;
    const draw=()=>{list.innerHTML=filtered.map((c,i)=>`<button class="command-item ${i===active?'active':''}" data-cmd="${i}"><span>${esc(c.name)}</span><kbd>${esc(c.keys)}</kbd></button>`).join('');list.querySelectorAll('[data-cmd]').forEach(b=>b.onclick=()=>run(Number(b.dataset.cmd)));};
    const run=i=>{const c=filtered[i];if(!c)return;closeModal();c.run();};
    input.oninput=()=>{const q=input.value.toLowerCase();filtered=commands.filter(c=>c.name.toLowerCase().includes(q)||c.keys.toLowerCase().includes(q));active=0;draw();};input.onkeydown=e=>{if(e.isComposing||e.keyCode===229)return;if(e.key==='ArrowDown'){e.preventDefault();active=Math.min(filtered.length-1,active+1);draw();}else if(e.key==='ArrowUp'){e.preventDefault();active=Math.max(0,active-1);draw();}else if(e.key==='Enter'){e.preventDefault();run(active);}else if(e.key==='Escape')closeModal();};draw();setTimeout(()=>input.focus(),0);
  });
}
async function switchLanguage(lang){statsOffset=0;statsCohort='';settings.language=lang;practiceState.level=Math.max(1,Math.min(5,Number(settings.stageByLanguage?.[lang])||3));progressFilter=lang;practiceState.currentText=null;persistSettings();closeModal();routeTo('practice',{fresh:true});}

const shortcutActions={command:['k','Command palette',openCommandPalette],english:['1','English practice',()=>switchLanguage('en')],persian:['2','Persian practice',()=>switchLanguage('fa')],german:['3','German practice',()=>switchLanguage('de')],stats:['d','Stats',()=>routeTo('progress')],library:['l','Library',()=>routeTo('library')],ai:['g','AI Studio',()=>routeTo('ai')]};
function openShortcuts(){openModal(`<h2>Keyboard shortcuts</h2><p>Ctrl / Cmd + one key. Disabled in ordinary text fields and during IME composition.</p>${Object.entries(shortcutActions).map(([id,[key,label]])=>`<label class="field">${label}<input class="input" data-shortcut="${id}" maxlength="1" value="${esc(settings.shortcutKeys[id]??key)}" placeholder="empty disables"></label>`).join('')}<button class="btn primary" id="save-shortcuts">Save shortcuts</button><p id="shortcut-status"></p>`,m=>{m.querySelector('#save-shortcuts').onclick=()=>{const next={};for(const el of m.querySelectorAll('[data-shortcut]')){const key=el.value.toLowerCase();if(key&&!/^[a-z0-9]$/.test(key)){m.querySelector('#shortcut-status').textContent='Use a single letter or number.';return;}if(key&&Object.values(next).includes(key)){m.querySelector('#shortcut-status').textContent='Duplicate shortcut.';return;}next[el.dataset.shortcut]=key;}settings.shortcutKeys=next;persistSettings();closeModal();};});}
function globalShortcuts(e){
  if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.altKey||e.shiftKey||!(e.ctrlKey||e.metaKey)||modalLayer.querySelector('.modal'))return;
  if(e.target?.matches?.('input,textarea,select,[contenteditable]')&&!e.target.dataset.practiceInput)return;
  for(const [id,[key,,action]] of Object.entries(shortcutActions))if((settings.shortcutKeys[id]??key)===e.key.toLowerCase()){e.preventDefault();action();return;}
}
function openLanguageSetup(){
  openModal(`<div class="eyebrow">First run / شروع / Willkommen</div><h2>Choose your workspace</h2><p>Interface language, exercise language and physical layout are independent. Persian and German navigation are translated; detailed screens remain English. German has a small starter library; unknown layouts have no guaranteed finger map.</p><div class="head-actions"><button class="btn" data-quick-start="en">English quick start</button><button class="btn" data-quick-start="fa">شروع سریع فارسی</button></div><label class="field">Interface / رابط<select id="setup-ui" class="select">${['en','fa','de'].map(l=>`<option value="${l}">${langName(l)}</option>`).join('')}</select></label><label class="field">Practice / تمرین<select id="setup-practice" class="select">${['en','fa','de'].map(l=>`<option value="${l}">${langName(l)}</option>`).join('')}</select></label><label class="field">Physical keyboard / چیدمان<select id="setup-layout" class="select"></select></label><button id="setup-continue" class="btn primary">Start offline practice</button>`,m=>{const ui=m.querySelector('#setup-ui'),lang=m.querySelector('#setup-practice'),layout=m.querySelector('#setup-layout');ui.value=settings.interfaceLanguage;lang.value=settings.language;const sync=()=>{layout.innerHTML=Object.values(LAYOUTS).map(x=>`<option value="${x.id}">${esc(x.label)}</option>`).join('');layout.value=currentLayoutId(lang.value);};sync();lang.onchange=sync;const start=()=>{settings.interfaceLanguage=ui.value;settings.layoutByLanguage[lang.value]=layout.value;settings.onboardingDone=true;persistSettings();switchLanguage(lang.value);};m.querySelector('#setup-continue').onclick=start;m.querySelectorAll('[data-quick-start]').forEach(b=>b.onclick=()=>{ui.value=lang.value=b.dataset.quickStart;sync();layout.value=lang.value==='fa'?'fa-standard':'en-us';start();});});
}

for(const b of document.querySelectorAll('[data-route]'))b.onclick=()=>routeTo(b.dataset.route);
document.querySelector('#launch-command').onclick=openCommandPalette;
document.querySelector('#nav-new-session').onclick=()=>{practiceState.currentText=null;routeTo('practice',{fresh:true});};
document.querySelector('#language-quick').onclick=()=>switchLanguage(({en:'fa',fa:'de',de:'en'})[settings.language]);
document.addEventListener('keydown',primeAudioFromGesture,{capture:true});
document.addEventListener('pointerdown',primeAudioFromGesture,{capture:true});
document.addEventListener('keydown',globalShortcuts);
// Never delay the initial UI for a native diagnostic IPC round-trip. Runtime
// labels are updated independently after the passage is already interactive.
applyAppearance();
await setupWindowButtons();
await routeTo('practice',{fastStart:true});
if(!settings.onboardingDone)openLanguageSetup();
for(const lang of ['en','fa','de'])if(settings.fontsByLanguage[lang]==='Local')restoreLocalFont(lang).catch(()=>{});
loadRuntimeInfo().catch(error=>console.warn('Native diagnostics delayed:',error));
// Cache custom library opportunistically, never on the cold-render path.
let preloadTask=0;
let lastUserInputAt=0;
document.addEventListener('keydown',()=>{lastUserInputAt=performance.now();},{passive:true});
const preloadTexts=async()=>{
  if(performance.now()-lastUserInputAt<2400){preloadTask=window.setTimeout(preloadTexts,3000);return;}
  // Only open the custom-text cache. A five-thousand-session reconciliation
  // here used to run synchronously several seconds after launch and could
  // freeze a just-started session. The same migration already runs safely on
  // actual deck exhaustion, where it is needed and progress is visible.
  await getCustomTextsCached();
};
// Defer nonessential DB reads until the first practice screen is interactive.
preloadTask=window.setTimeout(()=>{if(typeof window.requestIdleCallback==='function')window.requestIdleCallback(preloadTexts);else preloadTexts();},6000);
warmAudioLater({soundEnabled:settings.soundEnabled,soundVolume:settings.soundVolume,keyClickSounds:settings.keySounds,soundProfile:settings.soundProfile});
