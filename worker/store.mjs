export const STORAGE_KEY='valuations-v1.json';
export const ONE_DAY=24*60*60*1000;
export function needsRefresh(data, now=Date.now()) {
  if(data.lastAttemptAt && now-Date.parse(data.lastAttemptAt)<5*60*1000) return false;
  return data.funds.some(fund=>[fund.lastSuccessAt,fund.factsheetLastSuccessAt,...(fund.indexHub?[fund.indexHub.lastSuccessAt]:[]),...(fund.distributions?[fund.distributions.lastSuccessAt]:[])].some(value=>!Number.isFinite(Date.parse(value))||now-Date.parse(value)>ONE_DAY));
}
export async function readSnapshot(bucket, fallback) {
  if(!bucket) throw new Error('数据存储暂不可用');
  const object=await bucket.get(STORAGE_KEY);
  return object ? mergeSnapshots(fallback,await object.json()) : structuredClone(fallback);
}
export function mergeSnapshots(current, incoming) {
  const timestamp=value=>Date.parse(value)||0;
  const newest=timestamp(incoming.lastAttemptAt)>=timestamp(current.lastAttemptAt)?incoming:current;
  return {...newest,funds:incoming.funds.map(fund=>{
    const previous=current.funds.find(item=>item.etf===fund.etf);
    if(!previous)return fund;
    const dailyNewer=timestamp(fund.lastSuccessAt)>=timestamp(previous.lastSuccessAt);
    const rows=new Map((dailyNewer?previous.history:fund.history).map(row=>[row.date,row]));
    for(const row of dailyNewer?fund.history:previous.history)rows.set(row.date,row);
    const mostRecent=timestamp(fund.lastAttemptAt)>=timestamp(previous.lastAttemptAt)?fund:previous;
    const result={...mostRecent,lastSuccessAt:(dailyNewer?fund:previous).lastSuccessAt,history:[...rows.values()].sort((a,b)=>a.date.localeCompare(b.date))};
    const monthlyNewer=timestamp(fund.factsheetLastSuccessAt)>=timestamp(previous.factsheetLastSuccessAt);
    const monthly=monthlyNewer?fund:previous;
    result.factsheet=monthly.factsheet;
    result.factsheetLastSuccessAt=monthly.factsheetLastSuccessAt;
    const oldDiv=previous.distributions,newDiv=fund.distributions;
    if(oldDiv||newDiv) {
      const latest=timestamp(newDiv?.lastAttemptAt)>=timestamp(oldDiv?.lastAttemptAt)?newDiv:oldDiv;
      const success=timestamp(newDiv?.lastSuccessAt)>=timestamp(oldDiv?.lastSuccessAt)?newDiv:oldDiv;
      result.distributions={...success,status:latest.status,error:latest.error,lastAttemptAt:latest.lastAttemptAt};
    }
    const a=previous.indexHub,b=fund.indexHub;
    if(a||b) {
      const latest=timestamp(b?.lastAttemptAt)>=timestamp(a?.lastAttemptAt)?b:a;
      const success=timestamp(b?.lastSuccessAt)>=timestamp(a?.lastSuccessAt)?b:a;
      const older=success===b?a:b;
      const history=new Map((older?.history??[]).map(row=>[row.date,row]));
      for(const row of success?.history??[])history.set(row.date,row);
      result.indexHub={...latest,lastSuccessAt:success?.lastSuccessAt,history:[...history.values()].sort((a,b)=>a.date.localeCompare(b.date))};
    }
    return result;
  })};
}
export async function saveSnapshot(bucket, incoming, fallback) {
  for(let attempt=0;attempt<3;attempt++) {
    const object=await bucket.get(STORAGE_KEY);
    const merged=mergeSnapshots(object?await object.json():fallback,incoming);
    const result=await bucket.put(STORAGE_KEY,JSON.stringify(merged),{onlyIf:object?{etagMatches:object.etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
    if(result)return merged;
  }
  throw new Error('更新冲突，请重试');
}
