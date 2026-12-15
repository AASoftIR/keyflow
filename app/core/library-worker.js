import {getRecentSessions} from './storage.js';
import {createPassageHistory} from './library-analytics.js';
self.onmessage=async({data})=>{try{const agg=createPassageHistory(data.passages);let count=0;while(count<2000){const rows=await getRecentSessions({language:data.language,limit:Math.min(48,2000-count),offset:count});if(!rows.length)break;agg.add(rows);count+=rows.length;if(rows.length<48)break;}self.postMessage({history:[...agg.finish(data.seen)],count});}catch(e){self.postMessage({error:String(e.message||e)});}};
