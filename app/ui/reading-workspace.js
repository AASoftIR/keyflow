/** Reading-first workspace. These helpers never reconstruct the typing engine. */
export const READING_SPACING=Object.freeze({compact:1.65,balanced:1.95,airy:2.3});
export function normalizeReadingSpacing(value){return Object.hasOwn(READING_SPACING,value)?value:'balanced';}
export function wordLens(words,index){
  let lo=0,hi=words.length;
  while(lo<hi){const m=(lo+hi)>>1;if(words[m].end<=index)lo=m+1;else hi=m;}
  const w=words[lo];
  if(!w)return {word:'',next:'',position:words.length,total:words.length,percent:100};
  return {word:w.word,next:words[lo+1]?.word||'',position:lo+1,total:words.length,percent:Math.round(100*Math.max(0,Math.min(1,(index-w.start)/Math.max(1,w.end-w.start))))};
}
const enumValue=(v,choices,fallback)=>choices.includes(v)?v:fallback;
export function normalizePracticeProfile(raw){
  if(!raw||typeof raw!=='object'||typeof raw.name!=='string'||!raw.name.trim())return null;
  const lang=enumValue(raw.language,['en','fa','de'],'en');
  const trial=enumValue(raw.timeTrialMode,['off','steady','pro'],'off');
  const sprint=Number(raw.sprintSeconds);
  return {name:raw.name.trim().slice(0,48),language:lang,mode:enumValue(raw.mode,['text','weak','rhythm','punctuation','numbers'],'text'),
    level:raw.level==null?null:Math.max(1,Math.min(5,Math.round(Number(raw.level)||3))),length:enumValue(raw.length,['quick','standard','long','endurance'],'standard'),
    sprintSeconds:trial==='off'&&Number.isInteger(sprint)&&sprint>=5&&sprint<=600?sprint:0,timeTrialMode:trial,
    strictAccuracy:!!raw.strictAccuracy,accuracyGoal:enumValue(Number(raw.accuracyGoal),[0,95,97,99],0),lookAheadCount:enumValue(Number(raw.lookAheadCount),[0,2,4,6],2)};
}
export function normalizePracticeProfiles(raw){
  if(!Array.isArray(raw))return [];
  const names=new Set();return raw.map(normalizePracticeProfile).filter(x=>{if(!x||names.has(x.name.toLowerCase()))return false;names.add(x.name.toLowerCase());return true;}).slice(0,12);
}
/** Move existing controls into two intentional disclosures, without removing nodes or IDs. */
export function arrangeReadingWorkspace(root){
  const toolbar=root.querySelector('.practice-toolbar'),card=root.querySelector('#typing-card');
  const options=document.createElement('div');options.className='workspace-options';options.id='workspace-options';
  const visible=new Set(['practice-tools-toggle','pause-toggle','new-text','retry-text']);
  for(const node of [...toolbar.children]){
    if(node.classList.contains('segmented')||visible.has(node.id))continue;
    options.append(node);
  }
  toolbar.append(options);
  const heading=root.querySelector('.workspace-heading');
  const header=document.createElement('div');header.className='workspace-header';
  heading.before(header);header.append(heading,toolbar);
  const meta=card.querySelector('.typing-meta'),detailsToggle=card.querySelector('#practice-details-toggle');
  const metaRight=document.createElement('div');metaRight.className='workspace-meta-actions';
  metaRight.append(meta.lastElementChild,detailsToggle);meta.append(metaRight);
  const completion=root.querySelector('.studio-completion');
  if(completion){completion.classList.add('workspace-completion');metaRight.prepend(completion);}

  root.querySelector('#practice-tools-toggle').setAttribute('aria-controls',options.id);
  const dock=document.createElement('div');dock.className='reading-dock';
  const guide=card.querySelector('#focus-key-rail'),mistake=card.querySelector('#mistake-feedback');
  guide.before(dock);dock.append(guide,mistake);
  const lens=card.querySelector('#word-lens'),lookahead=card.querySelector('#practice-lookahead-strip');
  const context=document.createElement('div');context.className='reading-context';
  lens.before(context);context.append(lens,lookahead);
  const details=document.createElement('div');details.id='workspace-details';details.className='workspace-details';
  for(const selector of ['.practice-coach-row','.reading-tools','.practice-insights','.runtime-profiler','.precision-goal-line','.typing-guidance']){
    const node=card.querySelector(selector);if(node)details.append(node);
  }
  const brief=root.querySelector('.studio-brief');if(brief)details.prepend(brief);
  card.append(details);
  root.querySelector('#practice-details-toggle').setAttribute('aria-controls',details.id);
  return {options,details};
}
