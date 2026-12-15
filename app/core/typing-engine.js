import { graphemes, normalizeForComparison } from './normalization.js';
import { calculateSessionSummary } from './stats.js';
import { cursorScrollTarget } from './viewport.js';

export const isEditableTarget = target => {
  if (!target) return false;
  const tag = target.tagName?.toLowerCase();
  return ['input','textarea','button','select','option','a','summary'].includes(tag) || !!target.isContentEditable || !!target.closest?.('[role=button],[data-ignore-practice]');
};

const clamp = (v,min,max)=>Math.min(max,Math.max(min,v));
const newSessionId=()=>{
  if(globalThis.crypto?.randomUUID)return globalThis.crypto.randomUUID();
  if(globalThis.crypto?.getRandomValues){const buf=new Uint32Array(4);globalThis.crypto.getRandomValues(buf);return 'session-'+[...buf].map(x=>x.toString(16)).join('-');}
  return `session-${Date.now()}-${Math.random().toString(36).slice(2)}`;
};

const utf16Offsets = chars => {
  const offsets=new Array(chars.length+1);
  let at=0;
  for(let i=0;i<chars.length;i++){ offsets[i]=at; at+=chars[i].length; }
  offsets[chars.length]=at;
  return offsets;
};

const supportsCustomHighlights = () => typeof CSS!=='undefined' && !!CSS.highlights && typeof Highlight!=='undefined' && typeof document!=='undefined' && !!document.createRange;
export const shouldUseCustomHighlights = (language, available=supportsCustomHighlights()) => language!=='fa' && !!available;

class RollingWindow {
  constructor(limit=40){ this.limit=limit; this.values=[]; this.sum=0; this.sumSq=0; }
  clear(){ this.values.length=0; this.sum=0; this.sumSq=0; }
  push(value){
    if(!Number.isFinite(value)) return;
    this.values.push(value); this.sum+=value; this.sumSq+=value*value;
    if(this.values.length>this.limit){ const old=this.values.shift(); this.sum-=old; this.sumSq-=old*old; }
  }
  mean(){ return this.values.length?this.sum/this.values.length:0; }
  consistency(){
    const n=this.values.length;if(n<5)return 100;
    const avg=this.sum/n;if(!avg)return 100;
    const variance=Math.max(0,this.sumSq/n-avg*avg);
    return clamp(100-(Math.sqrt(variance)/avg)*55,0,100);
  }
  p95(){
    if(!this.values.length)return 0;
    const copy=[...this.values].sort((a,b)=>a-b);
    return copy[Math.min(copy.length-1,Math.floor(copy.length*.95))];
  }
}

export function printablePracticeKey(key){
  if(key===' ')return 'Space (␣)';
  if(key==='\n')return 'Enter (↵)';
  if(key==='\t')return 'Tab (⇥)';
  if(key==='‌')return 'Half-space (ZWNJ)';
  if(!key)return '—';
  return String(key);
}

export class TypingEngine extends EventTarget {
  constructor({ language='en', strictAccuracy=false, mapper, onFeedback=()=>{} }={}){
    super();
    this.language=language;
    this.strictAccuracy=strictAccuracy;
    this.mapper=mapper;
    this.onFeedback=onFeedback;
    this.active=false;
    this.paused=false;
    this._raf=0;
    this._scrollRaf=0;
    this._markerRaf=0;
    this._layoutRaf=0;
    this._lastLayoutSignature='';
    this._markerHostSignature='';
    this._markerNodes=null;
    this._boundKey=e=>this._onKey(e);
    this.followCursor=true;
    this._manualWheel=()=>{if(!this.followCursor)return;this.followCursor=false;this.dispatchEvent(new CustomEvent('followchange',{detail:{enabled:false,source:'manual'}}));};
    // ResizeObserver can emit repeated entries while a borderless window is being
    // resized. Measure once per frame and only do work after a REAL size change.
    // Never mutate observed geometry synchronously inside its callback.
    this._onContainerResize=()=>this._queueLayoutCheck();
    // The marker is content-local. Scroll can change visibility, but never
    // requires translating a fixed screen-space overlay.
    this._onAnyScroll=()=>this._queueMarkerPaint();
    this._onFontChange=()=>this._invalidateMarkers();
    this._onVisualViewport=()=>this._invalidateMarkers();
    this._intervalWindow=new RollingWindow(40);
    this._delayWindow=new RollingWindow(80);
    this._renderWindow=new RollingWindow(120);
    this.reset('');
  }

  reset(text, metadata={}){
    this.target=String(text||'');
    this.chars=graphemes(this.target,this.language);
    this.offsets=utf16Offsets(this.chars);
    this.statuses=new Uint8Array(this.chars.length);
    this.wrongInputs=new Map();
    this.statusRanges=new Array(this.chars.length);
    this.metadata=metadata;
    this.index=0;
    this.startedAt=0;
    this.lastKeyAt=0;
    this.totalPausedMs=0;
    this.pausedAt=0;
    this.activeElapsedMs=0;
    this.activeSegmentStartedPerf=0;
    this.pauseStartedPerf=0;
    this.correct=0;
    this.errors=0;
    this.unresolvedErrors=0;
    this.currentStreak=0;
    this.bestStreak=0;
    this.backspaces=0;
    this.intervals=[];
    this.events=[];
    this.keyStats={};
    this.pairStats={};
    this.lastExpected='';this._pendingCluster='';
    this.finished=false;
    this.completionReason='passage';
    this._intervalWindow.clear();
    this._delayWindow.clear();this._renderWindow.clear();
  }

  /** Save enough state to resume without counting time spent away as typing. */
  snapshot(){
    if(!this.startedAt || this.finished || !this.index)return null;
    return {index:this.index,statuses:Array.from(this.statuses),startedAt:this.startedAt,
      elapsedMs:this._activeDuration(),correct:this.correct,errors:this.errors,
      unresolvedErrors:this.unresolvedErrors,currentStreak:this.currentStreak,
      bestStreak:this.bestStreak,backspaces:this.backspaces,
      events:this.events.slice(-25000),intervals:this.intervals.slice(-12000),
      keyStats:this.keyStats,pairStats:this.pairStats,lastExpected:this.lastExpected,
      strictAccuracy:this.strictAccuracy,language:this.language};
  }

  restore(snapshot){
    if(!snapshot || !this.container || snapshot.statuses?.length!==this.chars.length ||
       !Number.isInteger(snapshot.index) || snapshot.index<=0 || snapshot.index>=this.chars.length ||
       snapshot.language!==this.language)return false;
    this.index=snapshot.index;
    this.statuses=Uint8Array.from(snapshot.statuses.map(x=>x===1||x===2?x:0));
    this.startedAt=Math.min(Date.now(),Math.max(1,Number(snapshot.startedAt)||Date.now()));
    this.activeElapsedMs=Math.max(0,Math.min(86400000,Number(snapshot.elapsedMs)||0));
    this.activeSegmentStartedPerf=performance.now(); // time offline does not count
    this.correct=Math.max(0,Number(snapshot.correct)||0);
    this.errors=Math.max(0,Number(snapshot.errors)||0);
    this.unresolvedErrors=Math.max(0,Number(snapshot.unresolvedErrors)||0);
    this.currentStreak=Math.max(0,Number(snapshot.currentStreak)||0);
    this.bestStreak=Math.max(0,Number(snapshot.bestStreak)||0);
    this.backspaces=Math.max(0,Number(snapshot.backspaces)||0);
    this.events=Array.isArray(snapshot.events)?snapshot.events.slice(-25000):[];
    this.wrongInputs.clear();
    for(const ev of this.events){
      if(ev.type==='key'&&!ev.correct && this.statuses[ev.index]===2)this.wrongInputs.set(ev.index,ev.key);
      if(ev.type==='backspace')this.wrongInputs.delete(ev.index);
    }
    // performance.now() resets across application restarts; old timestamps
    // must be rebased or all resumed runs fail chronology validation.
    const lastStamp=[...this.events].reverse().find(e=>e.type==='key'&&Number.isFinite(e.t))?.t;
    if(Number.isFinite(lastStamp)){
      const shift=performance.now()-Math.max(120,this.activeElapsedMs)-lastStamp;
      for(const event of this.events)if(Number.isFinite(event.t))event.t+=shift;
    }
    this.intervals=Array.isArray(snapshot.intervals)?snapshot.intervals.slice(-12000):[];
    this.keyStats=snapshot.keyStats||{};
    this.pairStats=snapshot.pairStats||{};
    this.lastExpected=String(snapshot.lastExpected||'');
    this.strictAccuracy=!!snapshot.strictAccuracy;
    this._intervalWindow.clear();
    for(const ms of this.intervals.slice(-40))if(Number(ms)>0)this._intervalWindow.push(ms);
    // Repaint only recent marks; avoid synchronous layout for thousands of glyphs.
    const previous=this.statuses.slice();this.statuses.fill(0);
    for(let i=Math.max(0,this.index-75);i<this.index;i++){
      if(previous[i])this._mark(i,previous[i]===1);
    }
    this.statuses=previous;
    this.unresolvedErrors=Math.max(0,Number(snapshot.unresolvedErrors)||0);
    this._syncCurrent(-1,this.index);
    this._emitProgress();
    return true;
  }

  setText(text,metadata={}){
    const wasActive=this.active;
    this.stop();
    this.reset(text,metadata);
    this.render();
    if(this.container){this._mountInput();this.container.scrollTop=0;}
    if(wasActive) this.start();
    this.scrollToCurrent(true);
  }

  mount(container){
    if(this._resizeObserver){this._resizeObserver.disconnect();this._resizeObserver=null;}
    this._layoutObserver?.disconnect();
    document.fonts?.removeEventListener?.('loadingdone',this._onFontChange);
    window.removeEventListener('scroll',this._onAnyScroll,true);
    window.removeEventListener('resize',this._onContainerResize);
    window.visualViewport?.removeEventListener('resize',this._onVisualViewport);
    if(this.container){this.container.removeEventListener('wheel',this._manualWheel);this.container.removeEventListener('touchmove',this._manualWheel);}
    this.container=container;
    this._lastLayoutSignature='';
    this.container.addEventListener('wheel',this._manualWheel,{passive:true});
    this.container.addEventListener('touchmove',this._manualWheel,{passive:true});
    // The capture listener includes programmatic and nested scrolling, and does
    // not perform any layout work until the next animation frame.
    window.addEventListener('scroll',this._onAnyScroll,true);
    window.addEventListener('resize',this._onContainerResize,{passive:true});
    window.visualViewport?.addEventListener('resize',this._onVisualViewport,{passive:true});
    this.render();
    this._mountInput();
    this.start();
    if(typeof ResizeObserver!=='undefined'){
      this._resizeObserver=new ResizeObserver(this._onContainerResize);
      this._resizeObserver.observe(container);
      // Font changes can reflow the inner passage without changing viewport size.
      this._resizeObserver.observe(this.glyphLayer);
      const card=this.container.closest('.typing-card');if(card)this._resizeObserver.observe(card);
    }
    document.fonts?.addEventListener?.('loadingdone',this._onFontChange);
    if(typeof MutationObserver!=='undefined'){
      this._layoutObserver=new MutationObserver(()=>this._queueLayoutCheck());
      for(let node=this.glyphLayer;node;node=node.parentElement){
        this._layoutObserver.observe(node,{attributes:true,attributeFilter:['style','class','dir','lang','data-theme','data-caret','data-motion']});
      }
    }
    if(typeof document!=='undefined' && document.fonts?.ready){
      document.fonts.ready.then(()=>{if(this.active && this.container?.isConnected)this._onContainerResize();}).catch(()=>{});
    }
    this.scrollToCurrent();this._queueLayoutCheck();this.focusInput();
  }

  _mountInput(){
    this.input?.remove();clearTimeout(this._compositionTimer);
    if(this._focusPassage)this.container.removeEventListener("click",this._focusPassage);
    const input=document.createElement('textarea');this.input=input;
    input.className='practice-input-sink';input.dataset.practiceInput='true';
    input.setAttribute('aria-label','Typing practice input');input.autocomplete='off';input.spellcheck=false;input.autocapitalize='off';input.rows=1;
    input.lang=this.language;input.dir=this.language==='fa'?'rtl':'ltr';
    this.container.append(input);
    this._composing=false;this._compositionPending=null;this._nativeEvent=null;this._pendingCluster='';
    input.addEventListener('compositionstart',()=>{this._composing=true;this._nativeEvent=null;});
    input.addEventListener('compositionend',e=>{
      this._composing=false;this._compositionPending=String(e.data??input.value);
      clearTimeout(this._compositionTimer);
      // Browsers differ on the order of the last input and compositionend.
      // Keep the committed value for one task; a trailing input cannot double count.
      this._compositionTimer=setTimeout(()=>{const text=this._compositionPending;this._compositionPending=null;input.value='';if(text)this._commitText(text,null);},0);
    });
    input.addEventListener('beforeinput',e=>{if(/paste|drop|replacement/i.test(e.inputType||'')){e.preventDefault();input.value='';}});
    input.addEventListener('paste',e=>e.preventDefault());input.addEventListener('drop',e=>e.preventDefault());
    input.addEventListener('input',e=>{
      if(e.isComposing||this._composing)return;
      if(this._compositionPending!==null)return;
      const text=String(e.data??input.value);input.value='';const physical=this._nativeEvent;this._nativeEvent=null;
      if(/paste|drop|replacement/i.test(e.inputType||''))return;
      if(text)this._commitText(text,physical);
    });
    this._focusPassage=()=>this.focusInput();this.container.addEventListener('click',this._focusPassage);
  }
  focusInput(){if(this.input?.isConnected&&!this.finished)this.input.focus({preventScroll:true});}
  _commitText(text,physical){
    if(!this.active||this.finished||this.paused)return;
    const units=graphemes(text,this.language);
    // A composition can produce multiple graphemes, but never infer a physical
    // chord or multiple finger timings from a single committed string.
    const event=units.length===1&&physical&&normalizeForComparison(physical.key,this.language)===normalizeForComparison(units[0],this.language)?physical:{};
    for(const [i,unit] of units.entries()){
      if(this.finished)break;
      let raw=this._pendingCluster+unit;
      const expected=normalizeForComparison(this.chars[this.index],this.language).normalize('NFD');
      let normalized=normalizeForComparison(raw,this.language).normalize('NFD');
      // Dead-key/combining sequences may arrive as multiple committed input
      // events, even without an IME. Hold a valid prefix until the cluster is
      // complete; on a mismatch record the pending prefix only once.
      if(this._pendingCluster&&!expected.startsWith(normalized)){
        const prefix=this._pendingCluster;this._pendingCluster='';this._acceptRaw(prefix,{});if(this.finished)break;raw=unit;normalized=normalizeForComparison(raw,this.language).normalize('NFD');
      }
      const target=normalizeForComparison(this.chars[this.index],this.language).normalize('NFD');
      if(normalized&&target!==normalized&&target.startsWith(normalized)){this._pendingCluster=raw;continue;}
      const joined=!!this._pendingCluster;this._pendingCluster='';this._acceptRaw(raw,joined||units.length>1?{skipInterval:i>0}:event);
    }
  }

  setFollowCursor(enabled){
    this.followCursor=!!enabled;
    this.dispatchEvent(new CustomEvent('followchange',{detail:{enabled:this.followCursor,source:'button'}}));
    if(this.followCursor)this.scrollToCurrent(true);
  }

  scrollToCurrent(force=false){this._scheduleScroll(this.index,force);}

  browsePage(direction){
    if(!this.container)return;
    this.setFollowCursor(false);
    this.container.scrollTop=Math.max(0,Math.min(this.container.scrollHeight-this.container.clientHeight,this.container.scrollTop+Math.sign(direction)*this.container.clientHeight*.76));
    this._queueMarkerPaint();
  }

  render(){
    if(!this.container) return;
    cancelAnimationFrame(this._markerRaf);cancelAnimationFrame(this._layoutRaf);
    this._markerRaf=0;this._layoutRaf=0;
    this._clearHighlights();
    if(this._resizeObserver && this.glyphLayer)this._resizeObserver.unobserve(this.glyphLayer);
    this.markerLayer?.remove();
    this.container.replaceChildren();
    this.container.lang=this.language;
    this.container.dir=this.language==='fa'?'rtl':'ltr';
    this.container.classList.toggle('shaped-persian',this.language==='fa');

    // Preserve joined-script shaping. The marker anchor is a zero-size
    // absolute sibling of the glyph run, not a percentage-sized scroll layer.
    this.contentLayer=document.createElement('div');
    this.contentLayer.className='typing-content-layer';
    this.glyphLayer=document.createElement('div');
    this.glyphLayer.className='typing-glyph-layer';
    this.glyphLayer.lang=this.language;
    this.glyphLayer.dir=this.language==='fa'?'rtl':'ltr';
    this.textNode=document.createTextNode(this.target);
    this.glyphLayer.append(this.textNode);
    this.contentLayer.append(this.glyphLayer);
    this.container.append(this.contentLayer);
    this._resizeObserver?.observe(this.glyphLayer);

    this.markerLayer?.remove();
    this.markerLayer=document.createElement('div');
    this.markerLayer.className='typing-marker-layer typing-viewport-overlay';
    this.markerLayer.setAttribute('aria-hidden','true');
    // Reuse sixteen elements for the entire session. Rebuilding the overlay
    // after every key previously forced style recalculation and many new DOM
    // allocations, particularly in long Persian passages.
    const makeMarker=kind=>{const node=document.createElement('span');node.className=`typing-marker ${kind}`;node.style.display='none';return node;};
    this._markerNodes={current:makeMarker('current'),correct:Array.from({length:3},()=>makeMarker('correct')),
      wrong:Array.from({length:12},()=>makeMarker('wrong'))};
    this.markerLayer.append(...this._markerNodes.correct,...this._markerNodes.wrong,this._markerNodes.current);
    this._markerHostSignature='';
    this.contentLayer.append(this.markerLayer);

    // Chromium handles Custom Highlights without disturbing Latin shaping, but
    // WebKitGTK can reshape an Arabic joining cluster at a highlighted Range.
    // Persian therefore always uses the geometry-only marker renderer.
    this.useHighlights=shouldUseCustomHighlights(this.language) && !/\p{Script=Arabic}/u.test(this.target);
    if(this.useHighlights){
      this.correctHighlight=new Highlight();
      this.wrongHighlight=new Highlight();
      this.currentHighlight=new Highlight();
      CSS.highlights.set('keyflow-correct',this.correctHighlight);
      CSS.highlights.set('keyflow-wrong',this.wrongHighlight);
      CSS.highlights.set('keyflow-current',this.currentHighlight);
      this.container.classList.remove('marker-fallback');
    }else{
      this.container.classList.add('marker-fallback');
    }
    this._syncCurrent(null,0);
    this._lastLayoutSignature='';
  }

  _clearHighlights(){
    if(typeof CSS!=='undefined' && CSS.highlights){
      CSS.highlights.delete('keyflow-correct');
      CSS.highlights.delete('keyflow-wrong');
      CSS.highlights.delete('keyflow-current');
    }
    this.correctHighlight=null; this.wrongHighlight=null; this.currentHighlight=null;
  }

  _rangeFor(index){
    if(!this.textNode || index<0 || index>=this.chars.length) return null;
    const range=document.createRange();
    range.setStart(this.textNode,this.offsets[index]);
    range.setEnd(this.textNode,this.offsets[index+1]);
    return range;
  }

  _removeStatus(index){
    const hadStatus=this.statuses[index]!==0;
    if(this.statuses[index]===2)this.unresolvedErrors=Math.max(0,this.unresolvedErrors-1);
    const range=this.statusRanges?.[index];
    if(range && this.useHighlights){
      this.correctHighlight?.delete(range);
      this.wrongHighlight?.delete(range);
    }
    this.statusRanges[index]=null;
    this.statuses[index]=0;
    if(hadStatus){
      this.wrongInputs?.delete(index);
      // A pool marker is hidden, never removed, so later mistakes can reuse it.
      for(const node of this._markerNodes?.wrong||[]){if(node.dataset.statusIndex===String(index)){node.style.display='none';delete node.dataset.statusIndex;}}
      if(!this.useHighlights && this.container)this._queueMarkerPaint();
    }
  }

  _queueLayoutCheck(){
    if(this._layoutRaf || !this.container?.isConnected)return;
    this._layoutRaf=requestAnimationFrame(()=>{
      this._layoutRaf=0;
      if(!this.container?.isConnected)return;
      // A resize/line wrap must update the caret; repeated identical ResizeObserver
      // entries must not cause an endless paint/scroll/resize cycle.
      const c=this.container,g=this.glyphLayer,box=c.getBoundingClientRect();
      // Position matters as much as width: toolbars/metrics can move the
      // passage while its dimensions remain identical in a narrow window.
      const anchor=this.markerLayer?.getBoundingClientRect();
      const r=this._rangeFor(this.index)?.getBoundingClientRect?.();
      const style=g&&typeof getComputedStyle==='function'?getComputedStyle(g):null;
      const previousRects=Array.from({length:3},(_,i)=>this._rangeFor(this.index-i-1)?.getBoundingClientRect?.()).flatMap(b=>b&&anchor?[b.left-anchor.left,b.top-anchor.top,b.width,b.height]:[0,0,0,0]);
      const signature=[...previousRects,box.width,box.height,g?.offsetWidth||0,g?.offsetHeight||0,
        r&&anchor?r.left-anchor.left:0,r&&anchor?r.top-anchor.top:0,r?.width||0,r?.height||0].map(n=>Math.round(n*64)/64).join(':')+'|'+[style?.font,style?.letterSpacing,style?.direction,style?.whiteSpace].join('|');
      if(signature===this._lastLayoutSignature)return;
      this._lastLayoutSignature=signature;
      if(this.followCursor)this.scrollToCurrent();
      this._queueMarkerPaint();
    });
  }

  _invalidateMarkers(){this._lastLayoutSignature='';this._queueLayoutCheck();}

  start(){
    if(this.active) return;
    this.active=true;
    document.addEventListener('keydown',this._boundKey,{capture:true,passive:false});
    // Time-based statistics need a clock tick; caret geometry does not.
    // ResizeObserver, scroll events and explicit text zoom already handle layout.
    this._tickTimer=setInterval(()=>{if(this.startedAt && !this.paused && !this.finished)this._emitProgress();},500);
    this.dispatchEvent(new CustomEvent('state',{detail:{active:true}}));
  }

  stop(){
    if(!this.active) return;
    this.active=false;
    clearInterval(this._tickTimer);
    this._tickTimer=null;
    document.removeEventListener('keydown',this._boundKey,{capture:true});
  }

  pause(reason='manual'){
    if(!this.active || this.finished || this.paused) return;
    const nowPerf=performance.now();
    this.paused=true;
    this.pausedAt=Date.now();
    this.pauseStartedPerf=nowPerf;
    // A window blur before the first typed key must never be subtracted from
    // a session that has not started yet. This was the root cause of the
    // million-WPM completion bug in older builds.
    if(this.startedAt && this.activeSegmentStartedPerf){
      this.activeElapsedMs += Math.max(0,nowPerf-this.activeSegmentStartedPerf);
      this.activeSegmentStartedPerf=0;
    }
    this.dispatchEvent(new CustomEvent('pause',{detail:{reason}}));
  }

  resume(){
    if(this.finished) return;
    if(this.pausedAt && this.startedAt) this.totalPausedMs += Math.max(0, Date.now()-this.pausedAt);
    this.pausedAt=0;
    this.pauseStartedPerf=0;
    this.paused=false;
    if(this.startedAt) this.activeSegmentStartedPerf=performance.now();
    // Ignore the first rhythm interval after a pause; waiting to resume is not
    // a finger-speed sample.
    this.lastKeyAt=0;
    this.dispatchEvent(new Event('resume'));
  }

  _activeDuration(nowPerf=performance.now()){
    if(!this.startedAt) return 0;
    return Math.max(0,this.activeElapsedMs + (!this.paused && this.activeSegmentStartedPerf ? nowPerf-this.activeSegmentStartedPerf : 0));
  }

  destroy(){
    this.stop();clearInterval(this._tickTimer);
    cancelAnimationFrame(this._renderMeasure);this._renderMeasure=0;cancelAnimationFrame(this._raf);cancelAnimationFrame(this._scrollRaf);cancelAnimationFrame(this._markerRaf);
    this._resizeObserver?.disconnect();this._layoutObserver?.disconnect();document.fonts?.removeEventListener?.('loadingdone',this._onFontChange);cancelAnimationFrame(this._layoutRaf);this._layoutRaf=0;
    clearTimeout(this._compositionTimer);this.input?.remove();this.container?.removeEventListener('click',this._focusPassage);
    this.container?.removeEventListener('wheel',this._manualWheel);
    this.container?.removeEventListener('touchmove',this._manualWheel);
    if(typeof window!=='undefined'){
      window.removeEventListener('scroll',this._onAnyScroll,true);
      window.removeEventListener('resize',this._onContainerResize);
    window.visualViewport?.removeEventListener('resize',this._onVisualViewport);
    }
    this.markerLayer?.remove();
    this.markerLayer=null;
    this._markerNodes=null;
    this._clearHighlights();
  }

  _onKey(event){
    if(!this.active || this.finished || this.paused || (event.target!==this.input&&isEditableTarget(event.target))) return;
    if(event.isComposing || this._composing || event.key==='Process' || event.key==='Dead' || event.keyCode===229 ) return;
    if(event.repeat){event.preventDefault();return;}
    if(event.metaKey) return;
    if(event.ctrlKey && !event.getModifierState?.('AltGraph')) return;
    if(event.altKey && !event.getModifierState?.('AltGraph')) return;

    if(event.key==='Escape') return;
    if(event.key==='Backspace'){
      event.preventDefault();
      if(this._pendingCluster){this._pendingCluster='';return;}
      this._backspace();
      return;
    }
    if(event.key==='Tab' || event.key==='Enter'){
      if(this.chars[this.index] !== (event.key==='Enter'?'\n':'\t')){if(event.key==='Enter'&&event.target===this.input)event.preventDefault();return;}
    }
    // Accept exactly one printable grapheme. Named keys (F1, Dead, Insert,
    // arrows, etc.) must never be consumed as typing attempts.
    if(event.key !== 'Enter' && event.key !== 'Tab' && graphemes(event.key,this.language).length!==1) return;
    if(event.key==='Dead' || /[\x00-\x1F\x7F]/u.test(event.key)) return;

    const raw = event.key === 'Enter' ? '\n' : event.key === 'Tab' ? '\t' : event.key;
    if(!raw) return;
    if(this.input&&event.target===this.input && event.key!=='Tab' && event.key!=='Enter'){this._nativeEvent=event;return;}
    event.preventDefault();
    this._acceptRaw(raw,event);
  }

  _acceptRaw(raw,event={}){
    if(!this.active||this.paused||this.finished)return;
    const now=performance.now();
    if(this.startedAt && this.metadata.timeTrial?.allowanceMs &&
       this._activeDuration(now)>=this.metadata.timeTrial.allowanceMs){
      this.finishTimeTrial();return;
    }
    const eventStamp=Number(event.timeStamp);
    const inputDelay=Number.isFinite(eventStamp) && eventStamp>0 && eventStamp<=now+5 ? Math.max(0,now-eventStamp) : 0;
    if(inputDelay<2000) this._delayWindow.push(inputDelay);

    if(!this.startedAt){
      this.dispatchEvent(new Event('firstattempt'));
      this.startedAt=Date.now();
      this.activeElapsedMs=0;
      this.activeSegmentStartedPerf=now;
      this.lastKeyAt=0;
    }
    const interval=this.lastKeyAt&&!event.skipInterval ? now-this.lastKeyAt : 0;
    this.lastKeyAt=now;
    if(interval>0 && interval<5000){ this.intervals.push(interval); this._intervalWindow.push(interval); }

    const expected=this.chars[this.index];
    if(expected == null) return;
    const actual=normalizeForComparison(raw,this.language);
    const expectedNorm=normalizeForComparison(expected,this.language);
    const correct=actual===expectedNorm;

    // Learn the user's real XKB mapping from the event itself. No localStorage,
    // database, network, model, or layout probing is done on this hot path.
    try{if(event.code)this.mapper?.observe(event,actual,this.language);}catch(error){console.warn('Keyboard mapping observation failed:',error);}

    this.events.push({
      type:'key', t:now, at:Date.now(), index:this.index,
      key:actual, expected:expectedNorm, code:event.code, correct, interval,
      inputDelay, shift:!!event.shiftKey, altGraph:event.getModifierState?.('AltGraph')||false
    });
    this.dispatchEvent(new CustomEvent('attempt',{detail:{index:this.index,total:this.chars.length,correct,key:actual,expected:expectedNorm,interval}}));
    this._recordKey(expectedNorm,correct,interval);
    if(this.lastExpected) this._recordPair(this.lastExpected+expectedNorm,correct,interval);
    this.lastExpected=expectedNorm;

    const current=this.index;
    if(correct){
      this.correct+=1;
      this.currentStreak+=1;
      this.bestStreak=Math.max(this.bestStreak,this.currentStreak);
      this.index+=1;
    } else {
      this.errors+=1;
      this.currentStreak=0;
      if(!this.strictAccuracy) this.index+=1;
    }
    this._mark(current,correct,actual);
    const isBoundary=correct && (expectedNorm===' ' || expectedNorm==='\n' || expectedNorm==='\t');
    this._feedback(correct?(isBoundary?'word':'key'):'error',{character:expectedNorm,index:current});
    this._syncCurrent(current,this.index);
    if(typeof requestAnimationFrame!=="undefined"&&!this._renderMeasure){this._renderMeasure=requestAnimationFrame(()=>{this._renderMeasure=0;this._renderWindow.push(Math.max(0,performance.now()-now));});}
    this._emitProgress();

    if(this.index>=this.chars.length) this._finish();
  }

  _backspace(){
    if(this.index<=0) return;
    const previous=this.index-1;
    this.index=previous;
    this.backspaces+=1;
    this.currentStreak=0;
    this.lastExpected=previous>0?normalizeForComparison(this.chars[previous-1],this.language):'';
    this._removeStatus(previous);
    this.events.push({type:'backspace',at:Date.now(),index:previous});
    this._feedback('delete',{character:'Backspace',index:previous});
    this._syncCurrent(previous+1,previous);
    this._emitProgress();
  }

  _mark(index,correct,actual=''){
    this._removeStatus(index);
    this.statuses[index]=correct?1:2;
    if(!correct){this.unresolvedErrors+=1;this.wrongInputs.set(index,String(actual||''));if(this.wrongInputs.size>30)this.wrongInputs.delete(this.wrongInputs.keys().next().value);}
    // Persian correct keys only need the progress rail; avoid allocating a
    // Range (and retaining its DOM references) for every correct character.
    if(correct && !this.useHighlights)return;
    const range=this._rangeFor(index);
    if(!range) return;
    this.statusRanges[index]=range;
    if(this.useHighlights){
      (correct?this.correctHighlight:this.wrongHighlight)?.add(range);
    }else{
      // Persian safe renderer: correct keys are represented by the lightweight
      // progress rail instead of accumulating one positioned DOM node per
      // character.  Only mistakes need persistent geometry.  This cuts the
      // common correct-key path from two synchronous layout reads to one (the
      // moving current marker) and prevents long sessions from building
      // hundreds of marker elements.
      if(this.language==='fa' && correct) return;
      // Avoid layout reads in keydown. Paint only the most recent error marks;
      // old mistakes remain in session statistics even when their markers age out.
      if(!correct) this._queueMarkerPaint();
    }
  }

  _syncCurrent(previous,next){
    // Schedule scrolling FIRST so the following marker paint measures the
    // final scroll position in this frame; this prevents a one-frame flash
    // of the caret at the bottom edge of the viewport.
    if(this.followCursor)this._scheduleScroll(next);
    if(this.useHighlights){
      this.currentHighlight?.clear();
      const range=this._rangeFor(next);
      if(range) this.currentHighlight?.add(range);
    }else{
      this._queueMarkerPaint();
    }
    const expected=this.chars[next] ?? '';
    this.dispatchEvent(new CustomEvent('next',{detail:{index:next,character:expected,hint:this.mapper?.hintFor(expected,this.language)||null}}));
  }

  _queueMarkerPaint(){
    if(this.useHighlights || this._markerRaf || !this.container) return;
    this._markerRaf=requestAnimationFrame(()=>{
      this._markerRaf=0;
      if(!this.container?.isConnected || !this.markerLayer?.isConnected)return;
      // Both rectangles are measured in current viewport coordinates; their
      // difference is local to the zero-size content anchor, which travels
      // with the text on scroll and on position-only layout changes.
      const host=this.container.getBoundingClientRect();
      const nodes=this._markerNodes;
      const anchor=this.markerLayer.getBoundingClientRect();
      const contentBox=this.contentLayer?.getBoundingClientRect();
      // Range returns viewport pixels; positioned children use local CSS pixels.
      // A scaled ancestor (including an animated workspace) must not double-scale the caret.
      const scaleX=(contentBox?.width/this.contentLayer?.offsetWidth)||1;
      const scaleY=(contentBox?.height/this.contentLayer?.offsetHeight)||1;
      if(!nodes||!host.width||!host.height)return;

      // Measure every glyph BEFORE writing to any marker node. Alternating a
      // Range geometry read with each DOM style mutation creates repeated
      // synchronous layout flushes in some WebKitGTK renderers.
      const measure=index=>{
        const range=this._rangeFor(index);
        if(!range)return null;
        const fragments=range.getClientRects?.()||[];
        const rect=Array.from(fragments).find(r=>r.height>0 && r.width>0) || range.getBoundingClientRect();
        if(!rect || !Number.isFinite(rect.left) || !Number.isFinite(rect.top))return null;
        return rect;
      };
      const paint=(marker,index,kind,rect)=>{
        if(!rect){if(marker.style.display!=='none')marker.style.display='none';return;}
        if(kind==='wrong' && this.wrongInputs.has(index)){
          const actual=printablePracticeKey(this.wrongInputs.get(index));
          if(marker.dataset.typed!==actual){marker.dataset.typed=actual;marker.title=`Pressed ${actual}, expected ${printablePracticeKey(this.chars[index])}`;}
        }
        marker.dataset[`${kind==='current'?'current':kind==='correct'?'correct':'status'}Index`]=String(index);
        const left=(rect.left-anchor.left)/scaleX;
        const top=(rect.top-anchor.top)/scaleY;
        const x=`${left}px`,y=`${top}px`,w=`${Math.max(2,rect.width/scaleX)}px`,h=`${Math.max(12,rect.height/scaleY)}px`;
        if(marker.style.left!==x)marker.style.left=x;
        if(marker.style.top!==y)marker.style.top=y;
        if(marker.style.width!==w)marker.style.width=w;
        if(marker.style.height!==h)marker.style.height=h;
        if(marker.style.display!=='block')marker.style.display='block';
      };
      // Bounded recent markers: never scan from index N all the way back to
      // zero. That old O(N) Persian scan ran on every key, becoming O(N²)
      // across a long session, even when the user made no mistakes.
      const correctIndices=[];
      if(!this.useHighlights){
        for(let i=this.index-1;i>=Math.max(0,this.index-18)&&correctIndices.length<3;i--){
          if(this.statuses[i]===1)correctIndices.push(i);
        }
      }
      const lookback=this.language==='fa'?Math.max(160,Math.min(420,Math.ceil(host.width/7)*4)):48;
      const wrongIndices=[];
      for(const i of [...this.wrongInputs.keys()].reverse()){
        if(i<this.index-lookback || i>this.index || this.statuses[i]!==2)continue;
        wrongIndices.push(i);if(wrongIndices.length===nodes.wrong.length)break;
      }
      const planned=[...correctIndices.map((index,i)=>({node:nodes.correct[i],index,kind:'correct'})),
        ...wrongIndices.map((index,i)=>({node:nodes.wrong[i],index,kind:'wrong'})),
        {node:nodes.current,index:this.index,kind:'current'}];
      const measured=planned.map(entry=>({...entry,rect:measure(entry.index)}));
      for(const entry of measured)paint(entry.node,entry.index,entry.kind,entry.rect);
      for(let i=correctIndices.length;i<nodes.correct.length;i++)if(nodes.correct[i].style.display!=='none')nodes.correct[i].style.display='none';
      for(let i=wrongIndices.length;i<nodes.wrong.length;i++)if(nodes.wrong[i].style.display!=='none')nodes.wrong[i].style.display='none';
    });
  }

  _scheduleScroll(index,force=false){
    if(!this.container || (!force && !this.followCursor))return;
    this._pendingScrollIndex=index;
    this._scrollForced ||= force;
    if(this._scrollRaf)return; // coalesce all keys in a single animation frame
    this._scrollRaf=requestAnimationFrame(()=>{
      this._scrollRaf=0;
      const forced=this._scrollForced;this._scrollForced=false;
      if(!this.container?.isConnected || (!forced && !this.followCursor))return;
      if(this.container.scrollHeight<=this.container.clientHeight+1)return;
      const current=Math.min(this.chars.length-1,Math.max(0,this.index));
      // At end, the last grapheme still has a nonempty range.
      const range=this._rangeFor(current);
      let caret=range?.getBoundingClientRect();
      if(!caret || (!caret.width && !caret.height)){
        const near=this._rangeFor(Math.max(0,current-1));
        caret=near?.getBoundingClientRect();
      }
      const host=this.container.getBoundingClientRect();
      if(!caret)return;
      const desired=cursorScrollTarget({
        scrollTop:this.container.scrollTop,
        scrollHeight:this.container.scrollHeight,
        clientHeight:this.container.clientHeight,
        viewTop:host.top,viewBottom:host.bottom,
        caretTop:caret.top,caretBottom:caret.bottom
      });
      if(Math.abs(desired-this.container.scrollTop)>.7){
        this.container.scrollTop=desired;
        if(!this.useHighlights)this._queueMarkerPaint();
      }
    });
  }

  _feedback(kind,detail={}){
    try{this.onFeedback(kind,detail);}catch(error){console.warn('Feedback engine failed without stopping typing:',error);}
  }

  finishSprint(){
    if(!this.active || this.finished || !this.startedAt || !this.events.some(x=>x.type==='key'))return false;
    this.completionReason='sprint';
    this._finish();
    return true;
  }

  /** Finish a partial time trial even if only one key was attempted. A trial
   * starts on the first key; an untouched passage is never graded or consumed. */
  finishTimeTrial(){
    if(!this.active || this.finished || !this.startedAt || !this.metadata.timeTrial ||
       !this.events.some(x=>x.type==='key'))return false;
    this.completionReason='time-trial';
    this._finish();
    return true;
  }

  _recordKey(ch,correct,interval){
    const x=this.keyStats[ch] ||= {hits:0,errors:0,latencyTotal:0,latencyCount:0};
    x.hits+=1; if(!correct) x.errors+=1;
    if(interval>0&&interval<5000){x.latencyTotal+=interval;x.latencyCount+=1;}
  }

  _recordPair(pair,correct,interval){
    const x=this.pairStats[pair] ||= {hits:0,errors:0,latencyTotal:0,latencyCount:0};
    x.hits+=1; if(!correct) x.errors+=1;
    if(interval>0&&interval<5000){x.latencyTotal+=interval;x.latencyCount+=1;}
  }

  _emitProgress(){
    if(this._raf) return;
    this._raf=requestAnimationFrame(()=>{
      this._raf=0;
      const elapsed=Math.max(0,this._activeDuration(performance.now()));
      const minutes=elapsed>0?elapsed/60000:0;
      const typed=this.correct+this.errors;
      this.dispatchEvent(new CustomEvent('progress',{detail:{
        index:this.index,
        total:this.chars.length,
        correct:this.correct,
        errors:this.errors,
        currentStreak:this.currentStreak,
        bestStreak:this.bestStreak,
        backspaces:this.backspaces,
        // Keep the live headline quiet until there is enough active time to be
        // meaningful.  Net WPM uses the same uncorrected-error penalty as the
        // final session summary, while burst pace remains a separate metric.
        wpm:(minutes && typed>=12 && elapsed>=2500) ? Math.min(350,Math.max(0,((this.index/5)-this.unresolvedErrors)/minutes)) : 0,
        burstWpm:this._intervalWindow.mean()>0 ? Math.min(350,12000/this._intervalWindow.mean()) : 0,
        accuracy:typed ? this.correct/typed*100 : 100,
        consistency:this._intervalWindow.consistency(),
        inputDelayAvg:this._delayWindow.mean(),
        inputDelayP95:this._delayWindow.p95(),
        renderDelayP95:this._renderWindow.p95(),
        elapsed
      }}));
    });
  }

  _finish(){
    this.finished=true;
    this.stop();
    const endedAt=Date.now();
    const nowPerf=performance.now();
    const activeDurationMs=this._activeDuration(nowPerf);
    if(this.activeSegmentStartedPerf){
      this.activeElapsedMs=activeDurationMs;
      this.activeSegmentStartedPerf=0;
    }
    const session={
      id:newSessionId(),
      startedAt:this.startedAt||endedAt,
      endedAt,
      language:this.language,
      textId:this.metadata.id||null,
      sourceIds:Array.isArray(this.metadata.sourceIds)?this.metadata.sourceIds:[this.metadata.id].filter(Boolean),
      sourceParts:Array.isArray(this.metadata.sourceParts)?this.metadata.sourceParts.map(({id,title,start,end})=>({id,title,start,end})):[],
      level:Number(this.metadata.level)||3,
      practiceMode:this.metadata.mode||'text',
      timeTrial:this.metadata.timeTrial||null,
      challenge:this.metadata.challenge||null,
      strictAccuracy:this.strictAccuracy,
      sprintSeconds:this.metadata.sprintSeconds||0,pausePolicy:this.metadata.pausePolicy||'legacy',
      title:this.metadata.title||'',
      completionReason:this.completionReason,
      text:this.target,
      textLength:this.chars.length,
      completedChars:this.index,
      events:this.events,
      intervals:this.intervals,
      keyStats:this.keyStats,
      pairStats:this.pairStats,
      bestCleanStreak:this.bestStreak,
      unresolvedErrors:this.statuses.reduce((n,value)=>n+(value===2?1:0),0),
      backspaces:this.backspaces,
      pausedMs:this.totalPausedMs,
      activeDurationMs,
      inputDelay:{avg:this._delayWindow.mean(),p95:this._delayWindow.p95()},renderDelay:{avg:this._renderWindow.mean(),p95:this._renderWindow.p95()}
    };
    session.summary=calculateSessionSummary(session);
    this._feedback('complete');
    this.dispatchEvent(new CustomEvent('finish',{detail:session}));
  }
}
