import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseHubGroups,updateIndexHub} from '../worker/index-hub.mjs';
import {mergeSnapshots,readSnapshot,needsRefresh,ONE_DAY} from '../worker/store.mjs';
import {valuation} from '../web/lib.mjs';
const seed=JSON.parse(await readFile(new URL('../web/data/valuations.json',import.meta.url)));
const envelope=(items,truncated=false)=>({success:true,code:'0',data:[{trdCode:'930914',items,truncated}]});

test('provider responses reject truncation, wrong code, date leakage and duplicates',()=>{
  const parse=b=>parseHubGroups(b,['930914'],'dividend-ratio','2026-11-01','2026-12-02');
  const row={trdDt:'2026-12-01',dividendYield:5.4};
  assert.equal(parse(envelope([row]))['930914'][0].dyh,5.4);
  assert.throws(()=>parse(envelope([row],true)),/截断/);
  assert.throws(()=>parse({...envelope([row]),data:[]}),/缺失/);
  assert.throws(()=>parse(envelope([{...row,trdDt:'2027-01-01'}])),/日期/);
  assert.throws(()=>parse(envelope([row,row])),/日期/);
  assert.equal(parse(envelope([{...row,dividendYield:null}]))['930914'][0].dyh,null);
});
test('migrating an old R2 snapshot adds backfill without dropping newer CSI rows',async()=>{
  const old=structuredClone(seed);old.funds.forEach(f=>delete f.indexHub);
  old.funds[0].history.push({date:'2030-01-01',dy1:5.5});
  old.funds[0].lastSuccessAt='2030-01-01T00:00:00Z';
  const migrated=await readSnapshot({get:async()=>({json:async()=>old})},seed);
  assert.equal(migrated.funds[0].indexHub.history.length,seed.funds[0].indexHub.history.length);
  assert.equal(migrated.funds[0].history.at(-1).date,'2030-01-01');
});
test('an older deployment seed cannot overwrite newer live Index Hub values',()=>{
  const live=structuredClone(seed);const hub=live.funds[0].indexHub;
  hub.lastSuccessAt=hub.lastAttemptAt='2030-01-01T00:00:00Z';hub.history.at(-1).dyh=5.6;
  const merged=mergeSnapshots(live,seed);
  assert.equal(merged.funds[0].indexHub.history.at(-1).dyh,5.6);
});
test('incremental update merges independently fetched DY and PE/PB while retaining oldest dates',async()=>{
  const fund=seed.funds[0];let calls=0;
  const result=await updateIndexHub([fund],'test-key',{now:Date.parse('2026-12-02T10:00:00Z'),fetcher:async url=>{
    calls++;
    return {ok:true,json:async()=>envelope(url.pathname.includes('dividend-ratio')?[{trdDt:'2026-12-02',dividendYield:5.3}]:[{trdDt:'2026-12-02',pETtm:7.6,pBLf:.75}])};
  }});
  assert.equal(calls,2);assert.equal(result[0].indexHub.status,'ok');
  assert.equal(result[0].indexHub.history[0].date,'2016-11-25');
  assert.deepEqual(result[0].indexHub.history.at(-1),{date:'2026-12-02',dyh:5.3,peh:7.6,pbh:.75});
  assert.deepEqual(result[0].history,fund.history);
});
test('partial upstream failure leaves all historical values and success time intact',async()=>{
  const result=await updateIndexHub(seed.funds,'test-key',{fetcher:async()=>({ok:false})});
  for(let i=0;i<2;i++){
    assert.equal(result[i].indexHub.status,'stale');
    assert.deepEqual(result[i].indexHub.history,seed.funds[i].indexHub.history);
    assert.equal(result[i].indexHub.lastSuccessAt,seed.funds[i].indexHub.lastSuccessAt);
  }
});
test('a stale Index Hub source triggers 24-hour refresh even if CSI is fresh',()=>{
  const now=Date.parse('2026-12-05T00:00:00Z');const data=structuredClone(seed);
  delete data.lastAttemptAt;
  for(const f of data.funds){f.lastSuccessAt=f.factsheetLastSuccessAt=new Date(now).toISOString();f.indexHub.lastSuccessAt=new Date(now-ONE_DAY-1).toISOString();}
  assert.equal(needsRefresh(data,now),true);
});
test('backfilled series have complete metrics, real coverage and independent percentiles',()=>{
  for(const [i,start,count] of [[0,'2016-11-25',2471],[1,'2017-05-26',2311]]){
    const fund=seed.funds[i],rows=fund.indexHub.history;
    assert.ok(rows.length>=count);assert.equal(rows[0].date,start);
    assert.equal(new Set(rows.map(r=>r.date)).size,count);
    assert.ok(rows.every(r=>['dyh','peh','pbh'].every(k=>Number.isFinite(r[k]))));
    assert.notEqual(valuation(rows,'dyh',100).score,null);
    assert.equal(valuation(fund.history,'dy1',100).score,null);
  }
});

test('a fresh verified snapshot clears older failed attempts without forcing another update',async()=>{
  const fresh=structuredClone(seed),at='2030-01-01T00:00:00Z';
  fresh.lastAttemptAt=fresh.generatedAt=at;
  for(const f of fresh.funds){f.lastAttemptAt=f.lastSuccessAt=f.factsheetLastSuccessAt=at;f.status=f.factsheetStatus='ok';f.errors=[];f.indexHub.lastAttemptAt=f.indexHub.lastSuccessAt=at;f.indexHub.status='ok';f.indexHub.error=null;if(f.distributions)f.distributions.lastAttemptAt=f.distributions.lastSuccessAt=at;}
  const failed=structuredClone(seed);
  failed.lastAttemptAt='2026-12-02T06:00:00Z';
  for(const f of failed.funds){
    f.lastAttemptAt=f.lastSuccessAt='2026-12-02T06:00:00Z';
    delete f.factsheetLastSuccessAt;
    f.status=f.factsheetStatus='stale';f.errors=['old failure'];
    f.indexHub.lastSuccessAt=f.indexHub.lastAttemptAt='2026-12-02T06:00:00Z';
    f.indexHub.status='stale';f.indexHub.error='old failure';
  }
  const data=await readSnapshot({get:async()=>({json:async()=>failed})},fresh);
  for(const f of data.funds){assert.equal(f.status,'ok');assert.equal(f.factsheetStatus,'ok');assert.equal(f.indexHub.status,'ok');assert.deepEqual(f.errors,[]);}
  assert.equal(needsRefresh(data,Date.parse(at)+600000),false);
});
