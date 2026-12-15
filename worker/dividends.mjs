// Website runtime adapter. Local imports use the installed official skill client.
import {sourceFetch,sourceFailure,SourceError} from './source-fetch.mjs';
const BASE='https://www.etf.com.cn/api/etf-api-service/skill/v3/';
const DAY=86400000;
const day=value=>new Date(value).toISOString().slice(0,10);
const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&day(Date.parse(value))===value;
const positive=value=>typeof value==='number'&&Number.isFinite(value)&&value>0;
function check(body){if(body?.success!==true||!['0000','0',0].includes(body.code))throw new SourceError(String(body?.code)==='1001'?'AUTH':'UPSTREAM');return body.data;}
export function completeTradingDay(now=Date.now()) {
  // Ignore today's unfinished candle. Mainland exchanges close at 15:00 Beijing.
  const local=new Date(now+8*3600000);
  return day(local.getTime()-(local.getUTCHours()*60+local.getUTCMinutes()<15*60+15?DAY:0));
}
export function parsePrices(body,code,begin,end) {
  const data=check(body),cols=data?.candle,raw=data?.[code];
  if(!Array.isArray(cols)||!Array.isArray(raw)||!cols.includes('date')||!cols.includes('close_px'))throw new Error('行情结构异常');
  const seen=new Set();
  return raw.map(row=>{
    const rawDate=String(row[cols.indexOf('date')]);
    const date=rawDate.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3'),close=row[cols.indexOf('close_px')];
    if(!validDate(date)||date<begin||date>end||seen.has(date)||!positive(close))throw new Error('行情日期或价格异常');
    seen.add(date);return {date,close};
  }).sort((a,b)=>a.date.localeCompare(b.date));
}
// The provider includes announced dividends in the cumulative total before registration.
export function dividendEndDate(detailBody,codes,today) {
  const details=check(detailBody)?.data;
  if(!Array.isArray(details))throw new Error('基金详情缺失');
  return details.reduce((end,detail)=>codes.includes(detail.trdCode)&&validDate(detail.currBonusDt)&&detail.currBonusDt>end?detail.currBonusDt:end,today);
}
export function parseDistributions(dividendBody,detailBody,code,prices,{now=Date.now(),priceStart}={}) {
  const all=check(dividendBody)?.data,details=check(detailBody)?.data;
  if(!Array.isArray(all)||!Array.isArray(details))throw new Error('分红结构异常');
  const matches=details.filter(f=>f.trdCode===code),detail=matches[0];
  if(matches.length!==1||!validDate(detail.establishDt))throw new Error('基金详情缺失');
  const cutoff=completeTradingDay(now),asOf=day(now+8*3600000),available=prices.filter(p=>p.date<=cutoff);
  const price=available.at(-1);
  if(!price)throw new Error('缺少已收盘行情');
  const seen=new Set(),byDate=new Map(available.map(p=>[p.date,p.close]));
  const records=all.filter(r=>r.trdCode===code).map(raw=>{
    const recordDate=raw.eqyRecordDt,baseDate=raw.dvdBenDt,payDate=raw.payDt||null,cash=raw.cashDvdPerShTax;
    const announced=recordDate>asOf && recordDate===detail.currBonusDt;
    if(!validDate(recordDate)||recordDate<detail.establishDt||(recordDate>asOf&&!announced)||
       !validDate(baseDate)||baseDate>recordDate||baseDate>asOf||!positive(cash)||
       (payDate&&(!validDate(payDate)||payDate<recordDate))||seen.has(recordDate))throw new Error('分红日期或金额异常');
    seen.add(recordDate);
    return {recordDate,baseDate,payDate,cash,recordClose:byDate.get(recordDate)??null};
  }).sort((a,b)=>a.recordDate.localeCompare(b.recordDate));
  // Fail closed if the full-history endpoint silently returns only part of it.
  const total=records.reduce((sum,r)=>sum+r.cash,0);
  if(!Number.isInteger(detail.accBonusCount)||detail.accBonusCount!==records.length||typeof detail.unitAccBonus!=='number'||Math.abs(detail.unitAccBonus-total)>0.00001)throw new Error('分红明细与累计次数或金额不一致');
  return {source:'易方达指数直通车',sourceUrl:'https://www.etf.com.cn',status:'ok',error:null,lastAttemptAt:new Date(now).toISOString(),lastSuccessAt:new Date(now).toISOString(),asOf,establishedAt:detail.establishDt,complete:true,priceStart,price,records};
}
async function request(path,key,{query,body,fetcher}) {
  const url=new URL(BASE+path);if(query)url.search=new URLSearchParams(query);
  const response=await sourceFetch(url,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${key}`,'X-Caller-Type':'external',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)},fetcher);
  return response.json();
}
export async function updateDistributions(funds,key,{fetcher=fetch,now=Date.now()}={}) {
  const failed=(fund,error)=>({...fund,distributions:{...fund.distributions,status:'stale',lastAttemptAt:new Date(now).toISOString(),error:`基金分红：${sourceFailure(error,'etf-dividends',fund.etf)}；已保留原数据。`}});
  try {
    if(!key)throw new SourceError('MISSING_KEY');
    const end=day(now+8*3600000),begin=day(Date.parse(end)-499*DAY),codes=funds.map(f=>f.etf);
    const details=await request('etf/detail',key,{query:{fundCodes:codes.join(',')},fetcher});
    const endDate=dividendEndDate(details,codes,end);
    const dividends=await request('etf/dividends',key,{body:{fundCodes:codes,endDate},fetcher});
    return Promise.all(funds.map(async fund=>{
      try {
        const body=await request('quote/etf/kline',key,{body:{symbol:fund.etf,candlePeriod:'DAY',dateRange:`${begin.replaceAll('-','')}~${end.replaceAll('-','')}`,candleModel:'ORIGINAL',needFillKLine:0},fetcher});
        const prices=parsePrices(body,fund.etf,begin,end);
        const distributions=parseDistributions(dividends,details,fund.etf,prices,{now,priceStart:begin});
        // Retain previously verified registration prices as the 500-day window rolls.
        const old=new Map((fund.distributions?.records??[]).map(r=>[r.recordDate,r]));
        for(const row of distributions.records)if(row.recordDate<begin&&!row.recordClose)row.recordClose=old.get(row.recordDate)?.recordClose??null;
        return {...fund,distributions};
      }catch(error){return failed(fund,error);}
    }));
  }catch(error){return funds.map(f=>failed(f,error));}
}
