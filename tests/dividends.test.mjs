import test from 'node:test';
import assert from 'node:assert/strict';
import {completeTradingDay,parsePrices,parseDistributions,updateDistributions} from '../worker/dividends.mjs';
import {payoutRate,dividendSummary,monthlyRecord} from '../web/dividends.mjs';
import {mergeSnapshots,needsRefresh,ONE_DAY} from '../worker/store.mjs';
const now=Date.parse('2026-12-04T09:00:00Z');
const envelope=data=>({success:true,code:'0000',data});
const detail=envelope({data:[{trdCode:'513820',establishDt:'2024-04-24',accBonusCount:2,unitAccBonus:.01}]});
const dividends=envelope({data:[{trdCode:'513820',eqyRecordDt:'2025-07-01',dvdBenDt:'2025-06-20',payDt:'2025-07-07',cashDvdPerShTax:.006},{trdCode:'513820',eqyRecordDt:'2026-11-24',dvdBenDt:'2026-11-13',payDt:'2026-11-30',cashDvdPerShTax:.004}]});
const prices=[{date:'2026-11-24',close:1.157},{date:'2026-12-04',close:1.152}];
const parsed=()=>parseDistributions(dividends,detail,'513820',prices,{now,priceStart:'2025-07-23'});

test('cash units are per share and missing historical prices are not replaced with current prices',()=>{
  const d=parsed();assert.equal(d.records[0].cash,.006);assert.equal(d.records[0].recordClose,null);
  assert.equal(payoutRate(d.records[0]),null);
  assert.ok(Math.abs(payoutRate(d.records[1])-.345721694)<1e-8);
  assert.equal(d.price.date,'2026-12-04');
});
test('price parser maps candle columns, rejects invalid dates and uses no adjustment',()=>{
  const body=envelope({candle:['close_px','date'],'513820':[[1.157,20261124]]});
  assert.deepEqual(parsePrices(body,'513820','2025-07-23','2026-12-04'),[prices[0]]);
  body.data['513820'][0][1]=20260230;
  assert.throws(()=>parsePrices(body,'513820','2025-07-23','2026-12-04'));
});
test('today candle is excluded until after market close in Beijing',()=>{
  assert.equal(completeTradingDay(Date.parse('2026-12-04T06:00:00Z')),'2026-12-03');
  assert.equal(completeTradingDay(now),'2026-12-04');
  const d=parseDistributions(dividends,detail,'513820',[...prices,{date:'2026-12-03',close:1.16}].sort((a,b)=>a.date.localeCompare(b.date)),{now:Date.parse('2026-12-04T06:00:00Z')});
  assert.equal(d.price.date,'2026-12-03');
});
test('partial, duplicate and wrong-fund histories cannot become verified data',()=>{
  const partial=structuredClone(dividends);partial.data.data.pop();assert.throws(()=>parseDistributions(partial,detail,'513820',prices,{now}),/累计/);
  const duplicate=structuredClone(dividends);duplicate.data.data[1]=duplicate.data.data[0];assert.throws(()=>parseDistributions(duplicate,detail,'513820',prices,{now}),/异常/);
  assert.throws(()=>parseDistributions(dividends,detail,'159307',prices,{now}),/详情/);
});
test('TTM uses payment dates, a calendar year, and one price, without annualizing the last payment',()=>{
  const d=parsed();d.records=[
    {recordDate:'2025-11-30',payDate:'2025-12-04',cash:.2}, // boundary excluded
    {recordDate:'2025-12-01',payDate:'2025-12-05',cash:.01},
    {recordDate:'2026-11-24',payDate:'2026-11-30',cash:.004},
    {recordDate:'2026-12-02',payDate:'2026-12-07',cash:.1}, // not yet paid
  ];
  const s=dividendSummary(d);assert.equal(s.ttmCount,2);assert.equal(s.ttmCash,.014);
  assert.equal(s.ttmRate,.014/1.152*100);assert.equal(s.paid.length,3);
  d.records[0].payDate=null;assert.equal(dividendSummary(d).ttmRate,null);
  d.records[0].payDate='2025-12-04';d.complete=false;assert.equal(dividendSummary(d).ttmRate,null);
});
test('monthly continuity is calculated from actual payments and detects skipped months',()=>{
  const d=parsed();d.records=[{payDate:'2026-09-30',cash:.01},{payDate:'2026-10-30',cash:.02},{payDate:'2026-11-30',cash:.03}];
  assert.equal(monthlyRecord(d).consecutive,true);assert.equal(monthlyRecord(d).months,3);
  d.records.splice(1,1);assert.deepEqual(monthlyRecord(d).missing,['2026-10']);
});
test('a failing source retains data and success time; new dividend snapshots survive older R2 and archive data',async()=>{
  const d=parsed(),fund={etf:'513820',history:[],distributions:d};
  const result=await updateDistributions([fund],'key',{now:now+ONE_DAY,fetcher:async()=>{throw new Error('network');}});
  assert.equal(result[0].distributions.status,'stale');assert.deepEqual(result[0].distributions.records,d.records);assert.equal(result[0].distributions.lastSuccessAt,d.lastSuccessAt);
  const seed={funds:[fund]},old={funds:[{etf:'513820',history:[],lastAttemptAt:new Date(now+10000).toISOString()}]};
  assert.deepEqual(mergeSnapshots(seed,old).funds[0].distributions,d);
  assert.equal(mergeSnapshots({funds:result},seed).funds[0].distributions.status,'stale');
});
test('dividend refresh participates in strict 24-hour age check',()=>{
  const stamp=new Date(now).toISOString(),snapshot={funds:[{lastSuccessAt:stamp,factsheetLastSuccessAt:stamp,distributions:parsed()}]};
  assert.equal(needsRefresh(snapshot,now+ONE_DAY),false);assert.equal(needsRefresh(snapshot,now+ONE_DAY+1),true);
  snapshot.funds[0].lastSuccessAt=snapshot.funds[0].factsheetLastSuccessAt=new Date(now+ONE_DAY).toISOString();
  assert.equal(needsRefresh(snapshot,now+ONE_DAY+1),true);
});
test('runtime batches shared calls and preserves verified prices as the daily window rolls',async()=>{
  const d=parsed();d.records[0].recordClose=1.2;
  const requests=[];
  const result=await updateDistributions([{etf:'513820',distributions:d}],'key',{now,fetcher:async(url,options)=>{
    requests.push({url:url.pathname,options});
    const body=url.pathname.endsWith('/detail')?detail:url.pathname.endsWith('/dividends')?dividends:envelope({candle:['date','close_px'],'513820':[[20261124,1.157],[20261204,1.152]]});
    return {ok:true,status:200,json:async()=>body};
  }});
  assert.equal(requests.length,3);assert.equal(result[0].distributions.status,'ok');assert.equal(result[0].distributions.records[0].recordClose,1.2);
  const kline=JSON.parse(requests.at(-1).options.body);assert.equal(kline.candleModel,'ORIGINAL');assert.equal(kline.dateRange,'20250723~20261204');
});

test('announced registration extends the dividend query, never the price range or paid income',async()=>{
  const code='159307';
  const details=envelope({data:[{trdCode:code,establishDt:'2024-04-16',currBonusDt:'2026-12-16',accBonusCount:2,unitAccBonus:.0227}]});
  const past={trdCode:code,eqyRecordDt:'2026-09-11',dvdBenDt:'2026-08-31',payDt:'2026-09-16',cashDvdPerShTax:.011};
  const announced={trdCode:code,eqyRecordDt:'2026-12-16',dvdBenDt:'2026-11-30',payDt:'2026-12-21',cashDvdPerShTax:.0117};
  const days=['2026-12-15','2026-12-16','2026-12-21'];
  for(const day of days){
    const fetcher=async(url,options)=>{
      const query=options.body&&JSON.parse(options.body);
      let response=details;
      if(url.pathname.endsWith('/dividends')){
        response=envelope({data:[past,announced].filter(row=>row.eqyRecordDt<=query.endDate)});
      }else if(url.pathname.endsWith('/kline')){
        const end=query.dateRange.split('~')[1];
        const quotes=days.map(d=>Number(d.replaceAll('-',''))).filter(n=>n<=Number(end)).map(n=>[n,1.1]);
        response=envelope({candle:['date','close_px'],[code]:quotes});
      }
      return {ok:true,status:200,json:async()=>response};
    };
    const [fund]=await updateDistributions([{etf:code}],'key',{now:Date.parse(day+'T09:00:00Z'),fetcher});
    const d=fund.distributions,s=dividendSummary(d);
    assert.equal(d.status,'ok');
    assert.equal(d.price.date,day);
    assert.equal(d.records.length,2);
    assert.equal(d.records.at(-1).recordClose,day<'2026-12-16'?null:1.1);
    assert.equal(s.paid.length,day<'2026-12-21'?1:2);
    assert.ok(Math.abs(s.ttmCash-(day<'2026-12-21' ? .011 : .0227))<1e-9);
    assert.equal(monthlyRecord(d).last,day<'2026-12-21'?'2026-09':'2026-12');
  }
  const rows=envelope({data:[past,announced]});
  const before={now:Date.parse('2026-12-15T08:00:00Z')};
  const mismatched=structuredClone(details);
  mismatched.data.data[0].currBonusDt='2026-12-17';
  assert.throws(()=>parseDistributions(rows,mismatched,code,prices,before),/日期/);
  const truncated=envelope({data:[announced]});
  assert.throws(()=>parseDistributions(truncated,details,code,prices,before),/累计/);
});
