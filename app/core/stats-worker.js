import {getRecentSessions} from './storage.js';
import {STATS_PAGE_SIZE,statsPage} from './stats-page.js';
self.onmessage=async ({data})=>{
  try{
    const rows=await getRecentSessions({language:data.language,limit:STATS_PAGE_SIZE+1,offset:data.offset,compact:true});
    const hasMore=rows.length>STATS_PAGE_SIZE;
    const page=hasMore?rows.slice(1):rows;
    self.postMessage({rows:page,hasMore,...statsPage(page,data.cohort)});
  }catch(error){self.postMessage({error:String(error.message||error)});}
};
