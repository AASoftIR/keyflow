import {sessionProjection} from './stats-page.js';
const DB_NAME='keyflow-next';
const DB_VERSION=2;
let dbPromise;

function openDb() {
  if (!('indexedDB' in globalThis)) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB_NAME,DB_VERSION);
    request.onupgradeneeded=()=>{
      const db=request.result;
      let sessionStore;
      if(!db.objectStoreNames.contains('sessions')){
        sessionStore=db.createObjectStore('sessions',{keyPath:'id'});
      } else {
        sessionStore=request.transaction.objectStore('sessions');
      }
      if(!sessionStore.indexNames.contains('startedAt')) sessionStore.createIndex('startedAt','startedAt');
      if(!sessionStore.indexNames.contains('language')) sessionStore.createIndex('language','language');
      if(!sessionStore.indexNames.contains('languageStartedAt')) sessionStore.createIndex('languageStartedAt',['language','startedAt']);
      if(!db.objectStoreNames.contains('texts')){
        const store=db.createObjectStore('texts',{keyPath:'id'});
        store.createIndex('language','language');
        store.createIndex('createdAt','createdAt');
      }
    };
    request.onsuccess=()=>{
      const db=request.result;
      db.onversionchange=()=>db.close();
      resolve(db);
    };
    request.onerror=()=>reject(request.error || new Error('IndexedDB opening failed'));
    request.onblocked=()=>reject(new Error('Keyflow database is blocked by another open window. Close the other window and retry.'));
  }).catch(error=>{ dbPromise=null; throw error; });
  return dbPromise;
}

async function tx(storeName, mode, fn) {
  const db=await openDb();
  if(!db) return fn(null);
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction(storeName,mode);
    const store=transaction.objectStore(storeName);
    let result;
    try { result=fn(store); } catch(e){ transaction.abort(); reject(e); return; }
    transaction.oncomplete=()=>resolve(result);
    transaction.onerror=()=>reject(transaction.error || new Error('IndexedDB transaction failed'));
    transaction.onabort=()=>reject(transaction.error || new Error('IndexedDB transaction aborted'));
  });
}

export async function saveSession(session){
  const db=await openDb();
  if(!db)throw new Error('Local session database is unavailable. Results cannot be saved.');
  return tx('sessions','readwrite',store=>{ store.put(session); return session; });
}

export async function getSessions(){
  const db=await openDb();
  if(!db) return [];
  return new Promise((resolve,reject)=>{
    const r=db.transaction('sessions','readonly').objectStore('sessions').getAll();
    r.onsuccess=()=>resolve(r.result.sort((a,b)=>a.startedAt-b.startedAt));
    r.onerror=()=>reject(r.error);
  });
}


export async function getRecentSessions({language=null,limit=160,since=0,offset=0,compact=false}={}){
  const db=await openDb();
  if(!db) return [];
  const safeLimit=Math.max(1,Math.min(5000,Number(limit)||160));
  return new Promise((resolve,reject)=>{
    const store=db.transaction('sessions','readonly').objectStore('sessions');
    const index=language ? store.index('languageStartedAt') : store.index('startedAt');
    const lower=Math.max(0,Number(since)||0);
    const range=language
      ? IDBKeyRange.bound([language,lower],[language,Number.MAX_SAFE_INTEGER])
      : IDBKeyRange.lowerBound(lower);
    const rows=[];let skip=Math.max(0,Math.trunc(Number(offset)||0));
    const request=index.openCursor(range,'prev');
    request.onsuccess=()=>{
      const cursor=request.result;
      if(!cursor || rows.length>=safeLimit){ resolve(rows.reverse()); return; }
      if(skip){const n=skip;skip=0;if(cursor.advance){cursor.advance(n);return;}cursor.continue();skip=n-1;return;}
      rows.push(compact?sessionProjection(cursor.value):cursor.value);
      cursor.continue();
    };
    request.onerror=()=>reject(request.error || new Error('Session cursor failed'));
    request.transaction.onabort=()=>reject(request.transaction.error || new Error('Session cursor aborted'));
  });
}

export async function getSessionById(id){
  const db=await openDb();if(!db)return null;
  return new Promise((resolve,reject)=>{const r=db.transaction('sessions','readonly').objectStore('sessions').get(id);r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);});
}

export async function saveText(text){
  // A fulfilled promise must mean the passage was actually committed. The old
  // null-DB fallback returned success without saving anything.
  const db=await openDb();
  if(!db)throw new Error('Local text database is unavailable. Enable app storage before saving.');
  if(!text?.id||typeof text.text!=='string')throw new Error('Invalid text record.');
  return tx('texts','readwrite',store=>{store.put(text);return text;});
}

export async function getTextById(id){
  const db=await openDb();if(!db)return null;
  return new Promise((resolve,reject)=>{
    const request=db.transaction('texts','readonly').objectStore('texts').get(String(id));
    request.onsuccess=()=>resolve(request.result||null);
    request.onerror=()=>reject(request.error||new Error('Unable to load saved passage.'));
  });
}


export async function getCustomTexts(){
  const db=await openDb();
  if(!db) return [];
  return new Promise((resolve,reject)=>{
    const r=db.transaction('texts','readonly').objectStore('texts').getAll();
    r.onsuccess=()=>resolve(r.result.sort((a,b)=>(b.createdAt||0)-(a.createdAt||0)));
    r.onerror=()=>reject(r.error);
  });
}

export async function deleteText(id){
  return tx('texts','readwrite',store=>{ if(store) store.delete(id); });
}

// A single IndexedDB transaction avoids minutes of serial writes when restoring a vault.
// Existing records win conflicts; importing the same backup twice is idempotent.
export async function mergeBackupRecords(sessions=[],texts=[]){
  const db=await openDb();if(!db)throw Error('IndexedDB is unavailable; cannot restore a backup.');
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction(['sessions','texts'],'readwrite');
    const counts={sessions:0,texts:0};
    for(const [storeName,records] of [['sessions',sessions],['texts',texts]]){
      const store=transaction.objectStore(storeName);
      for(const record of records){
        const request=store.get(record.id);
        request.onsuccess=()=>{if(request.result===undefined){store.put(record);counts[storeName]++;}};
      }
    }
    transaction.oncomplete=()=>resolve(counts);
    transaction.onerror=()=>reject(transaction.error||new Error('Backup import failed'));
    transaction.onabort=()=>reject(transaction.error||new Error('Backup import aborted'));
  });
}

export function loadJson(key,fallback){
  try{ const raw=localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; }catch{return fallback;}
}
export function saveJson(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true;}catch(error){console.warn('Local preference save failed:',key,error);return false;}}

const SETTINGS_SCHEMA=17;

export const DEFAULT_SETTINGS={
  settingsSchema:SETTINGS_SCHEMA,
  language:'en',
  interfaceLanguage:'en',
  onboardingDone:false,
  layoutByLanguage:{},
  fontsByLanguage:{},
  readingSpacingByLanguage:{},
  practiceProfiles:[],
  colorOverrides:{},
  shortcutKeys:{},
  aiTransportMode:'direct',
  aiTimeoutMs:60000,
  soundCorrect:true,soundError:true,soundComplete:true,
  stageByLanguage:{en:3,fa:3},
  sprintSeconds:0,
  timeTrialMode:'off',
  zenPractice:false,
  englishLayout:'en-us',
  persianLayout:'fa-standard',
  allowPersianDiacritics:false,
  normalizePersianLetters:true,
  strictAccuracy:false,
  pauseWhenUnfocused:true,
  soundEnabled:true,
  keySounds:true,
  soundVolume:0.34,
  soundProfile:'soft',
  voiceCoachMode:'off',
  voiceCoachId:'',
  voiceCoachRate:1,
  voiceCoachVolume:0.55,
  accuracyGoal:0,
  lookAheadCount:2,
  reduceMotion:false,
  performanceMode:'ultra',
  theme:'amber',
  visualStyle:'depth',
  motionStyle:'subtle',
  density:'comfortable',
  caretStyle:'underline',
  practiceWidth:1250,
  showKeyboard:true,
  aiPreset:'balanced',
  aiMission:'natural',
  aiAllowPaidModels:false,
  autoLevel:true,
  showWeakKeyHeatmap:true,
  dailyMinutes:15,
  englishTargetWpm:55,
  persianTargetWpm:40,
  recentWindow:28,
  freshnessDays:21,
  sessionLength:'long',
  focusMode:false,
  followCursor:true,
  textScale:1,
  idlePauseSeconds:45,
  provider:'openrouter',
  aiDeepReview:true,
  aiReasoningMode:'low',
  aiTokenBudget:8192,
  aiProxyEnabled:false,
  aiProxyUrl:'socks5h://127.0.0.1:10808',
  aiAutoFallback:true,
  modelByProvider:{},
  calibration:{'en-us':{},'fa-standard':{},'fa-windows':{}}
};

export function loadSettings(){
  const raw=loadJson('keyflow.settings',{});
  const stored=raw && typeof raw==='object' && !Array.isArray(raw) ? raw : {};
  const settings={...DEFAULT_SETTINGS,...stored};
  const cal=stored.calibration && typeof stored.calibration==='object' && !Array.isArray(stored.calibration) ? stored.calibration : {};
  settings.calibration={...DEFAULT_SETTINGS.calibration,...cal};
  for(const id of ['en-us','fa-standard','fa-windows','de-standard','unmapped']){
    if(!settings.calibration[id] || typeof settings.calibration[id]!=='object' || Array.isArray(settings.calibration[id])) settings.calibration[id]={};
  }
  if(!['en','fa','de'].includes(settings.language))settings.language='en';
  if(!['en','fa','de'].includes(settings.interfaceLanguage))settings.interfaceLanguage='en';
  if(!stored.aiTransportMode)settings.aiTransportMode=stored.aiProxyEnabled?'manual':'direct';
  if(!['direct','system','manual'].includes(settings.aiTransportMode))settings.aiTransportMode='direct';
  settings.aiTimeoutMs=Math.max(3000,Math.min(120000,Number(settings.aiTimeoutMs)||60000));
  for(const key of ['layoutByLanguage','fontsByLanguage','colorOverrides','shortcutKeys','readingSpacingByLanguage'])if(!settings[key]||typeof settings[key]!=='object'||Array.isArray(settings[key]))settings[key]={};
  settings.followCursor=stored.followCursor!==false;
  settings.sprintSeconds=Number.isInteger(Number(settings.sprintSeconds))&&Number(settings.sprintSeconds)>=5&&Number(settings.sprintSeconds)<=600?Number(settings.sprintSeconds):0;
  if(!['off','steady','pro'].includes(settings.timeTrialMode))settings.timeTrialMode='off';
  settings.zenPractice=!!settings.zenPractice;
  if(!['default','low','minimal','none'].includes(settings.aiReasoningMode))settings.aiReasoningMode='low';
  settings.aiTokenBudget=[6000,8192,12000,16000].includes(Number(settings.aiTokenBudget))?Number(settings.aiTokenBudget):8192;
  settings.freshnessDays=[7,14,21,30,90].includes(Number(settings.freshnessDays))?Number(settings.freshnessDays):21;
  settings.textScale=Number.isFinite(Number(settings.textScale))?Math.max(.8,Math.min(1.55,Math.round(settings.textScale*20)/20)):1;
  settings.idlePauseSeconds=[0,30,45,60,90].includes(Number(settings.idlePauseSeconds))?Number(settings.idlePauseSeconds):45;
  if(!['quick','standard','long','endurance'].includes(settings.sessionLength))settings.sessionLength='long';
  if(!['amber','ocean','mint','violet','rose'].includes(settings.theme))settings.theme='amber';
  if(!['quiet','depth','glass'].includes(settings.visualStyle))settings.visualStyle='depth';
  if(!['none','subtle','expressive'].includes(settings.motionStyle))settings.motionStyle='subtle';
  if(!['comfortable','compact'].includes(settings.density))settings.density='comfortable';
  if(!['underline','block','outline'].includes(settings.caretStyle))settings.caretStyle='underline';
  settings.practiceWidth=[850,1050,1250,1450].includes(Number(settings.practiceWidth))?Number(settings.practiceWidth):1250;
  settings.showKeyboard=settings.showKeyboard!==false;
  settings.aiAllowPaidModels=!!settings.aiAllowPaidModels;
  if(!['speed','balanced','quality'].includes(settings.aiPreset))settings.aiPreset='balanced';
  if(!['mechanical','soft','minimal','playful'].includes(settings.soundProfile))settings.soundProfile='soft';
  settings.soundVolume=Math.max(0,Math.min(.8,Number(settings.soundVolume)||0));
  if(!['off','mistakes','milestones','all'].includes(settings.voiceCoachMode))settings.voiceCoachMode='off';
  settings.voiceCoachId=typeof settings.voiceCoachId==='string'?settings.voiceCoachId.slice(0,256):'';
  settings.voiceCoachRate=Number.isFinite(Number(settings.voiceCoachRate))?Math.max(.7,Math.min(1.35,Number(settings.voiceCoachRate))):1;
  settings.voiceCoachVolume=Number.isFinite(Number(settings.voiceCoachVolume))?Math.max(0,Math.min(1,Number(settings.voiceCoachVolume))):.55;
  settings.accuracyGoal=[0,95,97,99].includes(Number(settings.accuracyGoal))?Number(settings.accuracyGoal):0;
  settings.lookAheadCount=[0,2,4,6].includes(Number(settings.lookAheadCount))?Number(settings.lookAheadCount):2;
  if(!['natural','punctuation','numbers','weak-keys','rhythm','real-world'].includes(settings.aiMission))settings.aiMission='natural';
  const oldSchema=Number(stored.settingsSchema)||0;
  if(stored.onboardingDone===undefined&&oldSchema>0)settings.onboardingDone=true;
  if(oldSchema<SETTINGS_SCHEMA){
    settings.settingsSchema=SETTINGS_SCHEMA;
    // Preserve explicit on/off choices, but migrate the old aggressive stock
    // mechanical mix to the calmer Cuelume defaults introduced in 2.4.
    if(oldSchema<3){ settings.soundEnabled=true; settings.keySounds=true; }
    if(!Number.isFinite(Number(stored.soundVolume))) settings.soundVolume=0.34;
    if(oldSchema<8 && (!stored.soundProfile || stored.soundProfile==='mechanical' || Number(stored.soundVolume)>=0.70)) {
      settings.soundProfile='soft'; settings.soundVolume=Math.min(0.34,Number.isFinite(Number(stored.soundVolume))?Number(stored.soundVolume):0.34);
    }
    if(!['mechanical','soft','minimal','playful'].includes(settings.soundProfile)) settings.soundProfile='soft';
    if(!['quick','standard','long','endurance'].includes(settings.sessionLength)) settings.sessionLength='long';
    saveJson('keyflow.settings',settings);
  }
  return settings;
}
export function saveSettings(settings){ saveJson('keyflow.settings',settings); }

export function getSeenState(){const raw=loadJson('keyflow.seen',{});return raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};}
export function saveSeenState(state){ return saveJson('keyflow.seen',state); }

export function loadProgression(){const raw=loadJson('keyflow.progression',{en:{},fa:{}});return raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{en:{},fa:{}};}
export function saveProgression(value){ saveJson('keyflow.progression',value); }

export function saveProviderConfig(providerId,config){
  const raw=loadJson('keyflow.providers',{});
  const all=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};
  const {apiKey,...safe}=config;
  all[providerId]=safe;
  saveJson('keyflow.providers',all);
  // Secrets are never persisted here. See credentials.js for native KWallet storage.
}
export function loadProviderConfig(providerId){
  const raw=loadJson('keyflow.providers',{});
  const all=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};
  return {...(all[providerId]||{}),apiKey:''};
}
export function clearProviderKey(providerId){ /* use async removeCredential */ }
