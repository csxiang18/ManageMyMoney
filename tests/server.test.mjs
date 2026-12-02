import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {utils,write} from 'xlsx';
import {needsRefresh,mergeSnapshots,saveSnapshot,ONE_DAY} from '../worker/store.mjs';
import {parseIndicators,parseFactsheetItems} from '../worker/provider.mjs';

const at='2026-12-02T06:00:00Z';
const now=Date.parse(at);
const snapshot=(date=at)=>({schemaVersion:1,generatedAt:date,lastAttemptAt:date,funds:[{etf:'513820',lastAttemptAt:date,lastSuccessAt:date,factsheetLastSuccessAt:date,history:[{date:'2026-12-01',dy1:5.57}],factsheet:{date:'2026-10-30',pb:null},status:'ok'}]});
test('automatic update starts only after 24 hours; failures have a retry cooldown',()=>{
  assert.equal(needsRefresh(snapshot(),now+ONE_DAY),false);
  assert.equal(needsRefresh(snapshot(),now+ONE_DAY+1),true);
  const failed=snapshot();failed.lastAttemptAt=new Date(now+ONE_DAY).toISOString();
  assert.equal(needsRefresh(failed,now+ONE_DAY+100),false);
  assert.equal(needsRefresh(failed,now+ONE_DAY+300001),true);
  const invalid=snapshot();invalid.funds[0].lastSuccessAt='invalid';
  assert.equal(needsRefresh(invalid,now+300001),true);
});
test('concurrent writes retain history and the newest successful monthly values',()=>{
  const current=snapshot('2026-12-02T08:00:00Z');
  current.funds[0].history.push({date:'2026-12-02',dy1:5.5});
  current.funds[0].factsheet={date:'2026-11-30',pb:.8};
  const incoming=snapshot();
  incoming.funds[0].history.unshift({date:'2026-11-01',dy1:5.1});
  const result=mergeSnapshots(current,incoming);
  assert.equal(result.funds[0].history.length,3);
  assert.equal(result.funds[0].factsheet.pb,.8);
  assert.equal(result.funds[0].lastSuccessAt,current.funds[0].lastSuccessAt);
  assert.equal(result.lastAttemptAt,current.lastAttemptAt);
});
test('failed refresh marks stale without replacing success time',()=>{
  const current=snapshot();const incoming=snapshot('2026-12-03T08:00:00Z');
  incoming.funds[0].lastSuccessAt=at;incoming.funds[0].status='stale';
  const result=mergeSnapshots(current,incoming);
  assert.equal(result.funds[0].status,'stale');
  assert.equal(result.funds[0].lastSuccessAt,at);
});
test('storage retries conditional conflicts instead of dropping observations',async()=>{
  let tries=0;
  const bucket={get:async()=>({etag:'a',json:async()=>snapshot()}),put:async()=>++tries===1?null:{etag:'b'}};
  const result=await saveSnapshot(bucket,snapshot(),snapshot());
  assert.equal(tries,2);assert.equal(result.funds[0].history.length,1);
});
test('XLS parser validates mapping and preserves missing values',()=>{
  const sheet=utils.aoa_to_sheet([['日期Date','指数代码Index Code','市盈率1','市盈率2','股息率1','股息率2'],['20261201','930914',10.51,8.45,5.57,'--']]);
  const book=utils.book_new();utils.book_append_sheet(book,sheet,'data');
  const bytes=write(book,{type:'buffer',bookType:'biff8'});
  const rows=parseIndicators(bytes,'930914');assert.equal(rows[0].dy2,null);assert.equal(rows[0].pe1,10.51);
  assert.throws(()=>parseIndicators(bytes,'930955'),/不匹配/);
});
test('monthly table matches values by position, not unrelated neighboring volatility',()=>{
  const item=(str,x,y)=>({str,transform:[1,0,0,1,x,y]});
  const items=[item('930955',500,700),item('2026年10月30日',500,800),item('2017年5月26日',100,700),item('滚动市盈率',350,300),item('9.21',510,300),item('市净率',350,280),item('.79',510,280),item('14.45%',100,280),item('股息率',350,260),item('4.93%',510,260)];
  assert.deepEqual(parseFactsheetItems(items,'930955'),{date:'2026-10-30',pe:9.21,pb:.79,dy:4.93});
});
