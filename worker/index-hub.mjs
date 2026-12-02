// Runtime adapter for the website. Backfills use the official installed Python client.
import {sourceFetch,sourceFailure,SourceError} from './source-fetch.mjs';
const BASE='https://www.etf.com.cn/api/etf-api-service/skill/v3/index/';
const DAY=86400000;
const iso=value=>new Date(value).toISOString().slice(0,10);
const validDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&iso(Date.parse(value))===value;
const numeric=value=>value===null||value===undefined?null:typeof value==='number'&&Number.isFinite(value)&&value>=0?value:(()=>{throw new Error('估值数值格式异常');})();

export function parseHubGroups(body,codes,metric,begin,end) {
  if(body.success!==true||![0,'0','0000',null,undefined].includes(body.code))throw new SourceError(String(body.code)==='1001'?'AUTH':'UPSTREAM');
  if(!Array.isArray(body.data))throw new Error('指数直通车返回结构异常');
  return Object.fromEntries(codes.map(code=>{
    const groups=body.data.filter(g=>g.trdCode===code);
    if(groups.length!==1||!Array.isArray(groups[0].items)||groups[0].truncated)throw new Error('指数直通车返回缺失或截断的历史');
    const seen=new Set();
    const rows=groups[0].items.map(row=>{
      const date=row.trdDt;
      if(!validDate(date)||date<begin||date>end||seen.has(date))throw new Error('指数直通车历史日期异常');
      seen.add(date);
      return metric==='dividend-ratio'?{date,dyh:numeric(row.dividendYield)}:{date,peh:numeric(row.pETtm),pbh:numeric(row.pBLf)};
    });
    return [code,rows];
  }));
}

async function request(metric,codes,begin,end,key,fetcher) {
  const url=new URL(BASE+metric+'/history');
  url.search=new URLSearchParams({indexCodes:codes.join(','),beginDate:begin,endDate:end});
  const response=await sourceFetch(url,{headers:{Authorization:`Bearer ${key}`,'X-Caller-Type':'external'},signal:AbortSignal.timeout(20000)},fetcher);
  return parseHubGroups(await response.json(),codes,metric,begin,end);
}

export async function updateIndexHub(funds,key,{fetcher=fetch,now=Date.now()}={}) {
  const nowISO=new Date(now).toISOString();
  const clones=structuredClone(funds);
  try {
    if(!key)throw new SourceError('MISSING_KEY');
    const codes=clones.map(f=>f.indexCode);
    // Recheck a week of overlapping observations to include provider corrections.
    const dates=clones.flatMap(f=>['dyh','peh','pbh'].map(metric=>f.indexHub?.history.findLast(row=>row[metric]!==null&&row[metric]!==undefined)?.date));
    if(dates.some(d=>!d))throw new Error('请先导入完整历史');
    let begin=iso(Math.min(...dates.map(Date.parse))-7*DAY);
    const end=iso(now);
    const merged=Object.fromEntries(clones.map(f=>[f.indexCode,new Map(f.indexHub.history.map(r=>[r.date,r]))]));
    // Annual chunks always stay below the documented 500-row cap.
    while(begin<=end) {
      const stop=iso(Math.min(Date.parse(end),Date.parse(begin)+364*DAY));
      const results=await Promise.all(['dividend-ratio','valuation'].map(metric=>request(metric,codes,begin,stop,key,fetcher)));
      for(const result of results)for(const code of codes)for(const row of result[code])merged[code].set(row.date,{date:row.date,dyh:null,peh:null,pbh:null,...merged[code].get(row.date),...row});
      begin=iso(Date.parse(stop)+DAY);
    }
    return clones.map(f=>({...f,indexHub:{...f.indexHub,status:'ok',error:null,lastAttemptAt:nowISO,lastSuccessAt:nowISO,history:[...merged[f.indexCode].values()].sort((a,b)=>a.date.localeCompare(b.date))}}));
  } catch(error) {
    const reason=sourceFailure(error,'index-hub',clones.map(f=>f.indexCode).join(','));
    return clones.map(f=>({...f,indexHub:{...f.indexHub,status:'stale',lastAttemptAt:nowISO,error:`指数直通车：${reason}；已保留历史数据。`}}));
  }
}
