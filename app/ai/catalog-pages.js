// Pagination is bounded, follows only documented cursor fields, never sends keys to a response-provided URL.
export async function collectCatalogPages(fetchPage,{kind='token',limit=20,pageSize=100}={}){
  const items=[];let cursor=kind==='page'?1:null;const seen=new Set();
  for(let n=0;n<limit;n++){
    if(seen.has(cursor))throw Error('Model catalog pagination repeated a cursor.');seen.add(cursor);
    const data=await fetchPage(cursor);const raw=data?.data??data?.result??data?.models??data;const list=Array.isArray(raw)?raw:Array.isArray(raw?.data)?raw.data:[];
    items.push(...list);
    if(kind==='page'){
      const info=data?.result_info||{};const total=Number(info.total_pages)||Math.ceil(Number(info.total_count||0)/Number(info.per_page||pageSize));
      if(!list.length||(total?cursor>=total:list.length<pageSize))return items;cursor++;
    }else{
      const next=data?.nextPageToken??data?.next_page_token;
      if(!next)return items;cursor=String(next);
    }
  }
  throw Error('Catalog exceeds safe pagination limit. Enter a model ID manually.');
}
