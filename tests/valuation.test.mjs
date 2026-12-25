import test from 'node:test';
import assert from 'node:assert/strict';
import { percentile, valuation, format, windowRows, csv, dividendRanks } from '../web/lib.mjs';

test('DY higher means cheaper; PE higher means more expensive', () => {
  assert.equal(percentile([1,2,3,4,5], 5),90);
  assert.equal(percentile([1,2,3,4,5], 5,true),10);
  assert.equal(percentile([2,2,2], 2),50);
  assert.equal(percentile([null,NaN,Infinity], 2),null);
  assert.equal(format(null), '—');
  assert.equal(format(0), '0.00');
});
test('short history never becomes a ten-year valuation signal', () => {
  const rows=Array.from({length:20},(_,i)=>({date:`2026-11-${String(i+1).padStart(2,'0')}`,dy1:i+1}));
  assert.equal(valuation(rows,'dy1').score,null);
});
test('longer sample is ranked on matching metric only', () => {
  const rows=Array.from({length:200},(_,i)=>({date:new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10),dy1:i+1,pe1:i+1}));
  assert.equal(valuation(rows,'dy1').label,'低估');
  assert.equal(valuation(rows,'pe1').label,'高估');
  rows.at(-1).dy1=null;
  assert.equal(valuation(rows,'dy1').score,null);
});
test('window anchors to observation date and excludes older data', () => {
  assert.deepEqual(windowRows([{date:'2015-01-01'},{date:'2026-01-01'}],10),[{date:'2026-01-01'}]);
});
test('CSV preserves missingness, index and provenance', () => {
  const output=csv({funds:[{etf:'513820',indexCode:'930914',sourceUrl:'https://example.test',history:[{date:'2026-12-01',pe1:10,pe2:null,dy1:5,dy2:6}]}]});
  assert.ok(output.startsWith('\uFEFF'));
  assert.ok(output.includes('"513820","930914","2026-12-01","10","","5","6"'));
});

test('the four lookbacks rank DY, PE and PB within the selected calendar window', () => {
  const history = [];
  for (let year = 2014; year <= 2025; year++) {
    for (let day = 1; day <= 200; day++) {
      const date = new Date(Date.UTC(year, 0, day)).toISOString().slice(0, 10);
      const value = year === 2025 ? 3 : 1;
      history.push({date, dyh:value, peh:value, pbh:value});
    }
  }
  history.push({date:'2026-01-01', dyh:2, peh:2, pbh:2});
  for (const years of [1,3,5,10]) {
    const count = years * 200 + 1;
    const expected = (count - 200 - 0.5) / count * 100;
    for (const key of ['dyh','peh','pbh']) {
      const result = valuation(history, key, years);
      assert.equal(result.start, `${2026-years}-01-01`);
      assert.equal(result.count, count);
      assert.equal(result.score, key === 'dyh' ? 100 - expected : expected);
    }
  }
});

test('the comparison shows four independent DY ranks from one source, even with short history', () => {
  const rows = Array.from({length:800}, (_,i) => ({
    date: new Date(Date.UTC(2023,0,i+1)).toISOString().slice(0,10),
    dyh: i, dy1: 800-i, dy2: null
  }));
  const ranks = dividendRanks(rows,'h');
  assert.deepEqual(ranks.map(v=>v.years), [1,3,5,10]);
  assert.deepEqual(ranks.map(v=>v.count), [366,800,800,800]);
  assert.ok(ranks.every(v => v.label === '低估'));
  assert.ok(dividendRanks(rows,'1').every(v => v.label === '高估'));
  assert.ok(dividendRanks(rows,'2').every(v => v.score === null && v.count === 0));
  assert.ok(dividendRanks(rows.slice(-50),'h').every(v => v.score === null && v.count === 50));
});
