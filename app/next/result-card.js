import {arenaResult} from './arena.js';
const xml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c])).replace(/[\u0000-\u001f\u007f]/g,'');
const num=(n,d=0)=>Number.isFinite(Number(n))?Number(n).toFixed(d):'—';
// Static, self-contained vector card. No passage, keystrokes, account details,
// prompts, provider names, external images, scripts or remote fonts.
export function resultCardSvg(session){
 const summary=session?.summary||{},arena=arenaResult(session),valid=summary.reliable===true;
 const coverage=Number(session?.textLength)>0?Math.round(Math.max(0,Math.min(1,(Number(session.completedChars)||0)/session.textLength))*100):0;
 const lang=session?.language==='fa'?'Persian':'English';
 const title=arena?`Arena / ${arena.track.toUpperCase()}`:'Practice report';
 const score=arena&&arena.reliable?`${arena.score} / 1000`:'Local practice';
 return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540" role="img" aria-label="KeyFlow typing result"><rect width="960" height="540" rx="32" fill="#101924"/><rect x="24" y="24" width="912" height="492" rx="24" fill="none" stroke="#40546b"/><g font-family="system-ui,sans-serif" fill="#ecf3fb"><text x="60" y="85" font-size="30" font-weight="700">KeyFlow / ${xml(title)}</text><text x="60" y="127" font-size="19" fill="#a8bbcc">${lang} · ${coverage}% coverage · ${valid?'Recorded session':'Timing not validated'}</text><text x="60" y="255" font-size="102" font-weight="700" fill="#7ee4c1">${valid?num(summary.wpm):'—'}</text><text x="65" y="299" font-size="26" fill="#a8bbcc">WORDS / MIN</text><text x="500" y="255" font-size="82" font-weight="700">${num(summary.accuracy,1)}%</text><text x="505" y="299" font-size="26" fill="#a8bbcc">ACCURACY</text><path d="M60 342H900" stroke="#40546b"/><text x="60" y="397" font-size="30" font-weight="600">${xml(score)}</text><text x="60" y="442" font-size="19" fill="#a8bbcc">${arena?xml(arena.id):'Offline bilingual typing studio'} · ${num(summary.errors)} mistakes</text><text x="60" y="480" font-size="16" fill="#a8bbcc">Self-reported local result · not an authenticated leaderboard score</text></g></svg>`;
}
