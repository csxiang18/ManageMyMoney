import { finite, format, escapeHtml as e, windowRows, valuation, periods, dividendRanks } from './lib.mjs';
import { dividendSummary, monthlyRecord, payoutRate } from './dividends.mjs';
import { browserSnapshot, snapshotTime } from './cache.mjs';

const $ = selector => document.querySelector(selector);
let data;
let selected = '513820';
let basis = 'h';
let metric = 'dy';
const periodKey = 'dividend-observatory.rankYears';
let years = 10;
try {
  const saved = Number(localStorage.getItem(periodKey));
  if (periods.includes(saved)) years = saved;
} catch { /* Storage is optional. */ }
let showAllHistory = false;
let plotted = [];
let selectedPoint = 0;
let busy = false;
let dividendSelected = '513820';
let dividendYear = 'all';
const historyFor = fund => basis === 'h' ? fund.indexHub?.history ?? [] : fund.history;
const basisName = () => basis === 'h' ? '易方达指数直通车' : `中证 · ${basis === '1' ? '总股本' : '计算用股本'}`;
const rankText = (fund, key) => { const v=valuation(historyFor(fund),key,years); return v.score===null?'分位待积累':`近${years}年内 ${v.score.toFixed(1)}%位`; };
const metricName = () => ({dy:'股息率',pe:'市盈率',pb:'市净率'})[metric];
const successTimes = fund => [fund.lastSuccessAt, fund.factsheetLastSuccessAt, ...(fund.indexHub ? [fund.indexHub.lastSuccessAt] : []), ...(fund.distributions ? [fund.distributions.lastSuccessAt] : [])];

function validate(value) {
  if (value?.schemaVersion !== 1 || !Array.isArray(value.funds) || value.funds.length !== 2 || !Number.isFinite(Date.parse(value.generatedAt))) throw new Error('数据格式不匹配');
  for (const [etf, code] of [['513820', '930914'], ['159307', '930955']]) {
    const fund = value.funds.find(item => item.etf === etf);
    if (!fund || fund.indexCode !== code || !Array.isArray(fund.history)) throw new Error('指数映射不匹配');
    if (fund.indexHub) {
      let last = '';
      for (const row of fund.indexHub.history) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || row.date <= last) throw new Error('长期历史日期异常');
        for (const key of ['dyh','peh','pbh']) if (row[key] !== null && (!finite(row[key]) || row[key] < 0)) throw new Error('长期估值数值异常');
        last = row.date;
      }
    }
    let previous = '';
    for (const row of fund.history) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || row.date <= previous) throw new Error('历史日期不完整或无序');
      for (const key of ['pe1','pe2','dy1','dy2']) if (row[key] !== null && (!finite(row[key]) || row[key] < 0)) throw new Error('估值数值异常');
      previous = row.date;
    }
  }
  return value;
}

async function request(url, method = 'GET') {
  const response = await fetch(url, {method, cache:'no-store', signal:AbortSignal.timeout(85000)});
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || `更新失败（${response.status}）`);
  return body;
}

async function load() {
  if (busy) return;
  busy = true;
  $('#data-status').textContent = '正在检查更新日期…';
  $('#load-error').hidden = true;
  // Use the last verified response while the server checks for updates.
  // A blocked storage request must not prevent a network-only load.
  const cached = data ? Promise.resolve() : Promise.race([
    browserSnapshot(validate).catch(()=>undefined),
    new Promise(resolve=>setTimeout(resolve,1000))
  ]).then(saved=>{
    if (saved && !data) {
      data = saved;
      render();
      $('#data-status').textContent = '已显示上次保存的数据，正在核对线上记录…';
    }
  });
  try {
    const [result] = await Promise.all([request('./api/valuations'),cached]);
    const incoming = validate(result.data);
    if (data && snapshotTime(data)>snapshotTime(incoming)) {
      $('#data-status').textContent = '线上记录较早，已保留较新的本地数据';
      return;
    }
    data = incoming;
    render();
    browserSnapshot(validate,incoming).catch(()=>{ /* R2 remains authoritative. */ });
    $('#data-status').textContent = result.message || (result.ok ? '数据已就绪 · 超过 24 小时自动更新' : '部分数据更新失败 · 已保留最后有效数据');
    if (!result.ok) {
      $('#load-error').textContent = data.funds.flatMap(fund => [...(fund.errors ?? []), ...(fund.indexHub?.error ? [fund.indexHub.error] : []), ...(fund.distributions?.error ? [fund.distributions.error] : [])].map(error => `${fund.etf}：${error}`)).join(' ');
      $('#load-error').hidden = false;
    }
  } catch (error) {
    await cached;
    let fallback = false;
    if (!data) {
      try {
        const backup = validate(await request('./data/valuations.json'));
        if (!data) { data = backup; fallback = true; }
      } catch { /* No backup is available. */ }
    }
    if (data) render();
    else $('#fund-cards').innerHTML = '';
    $('#data-status').textContent = fallback ? '线上读取失败 · 正在显示发布时的备份' :
      data ? '线上读取失败 · 已保留上次数据' : '暂时无法读取数据';
    $('#load-error').textContent = error.message;
    $('#load-error').hidden = false;
  } finally {
    busy = false;
  }
}

function age(date) { return date ? Math.floor((Date.now() - Date.parse(`${date}T00:00:00+08:00`)) / 86400000) : Infinity; }
function sourceState(fund) {
  const last = historyFor(fund).at(-1);
  if (!last) return '数据暂缺';
  if ((basis === 'h' ? fund.indexHub?.status : fund.status) !== 'ok') return '更新失败 · 保留缓存';
  if (age(last.date) > 7) return '快照较旧 · 请核对';
  return basis === 'h' ? '长期日度历史' : '中证日度数据';
}
function safeLink(url) { try { return new URL(url).protocol === 'https:' ? e(url) : '#'; } catch { return '#'; } }

function linePoints(rows, key, width, height, padding = 5) {
  const values = rows.map(row => row[key]).filter(finite);
  if (!values.length) return '';
  const min = Math.min(...values), max = Math.max(...values);
  return rows.map((row, i) => finite(row[key]) ? `${padding + i / Math.max(rows.length - 1, 1) * (width - padding * 2)},${height - padding - (row[key] - min) / (max - min || 1) * (height - padding * 2)}` : null).filter(Boolean).join(' ');
}
function sparkline(fund) {
  const points = linePoints(windowRows(historyFor(fund), years), `dy${basis}`, 180, 60, 4);
  return `<svg class="sparkline" viewBox="0 0 180 60" aria-hidden="true"><path d="M0 55H180" stroke="#edf0e9" fill="none"/><polyline points="${points}" stroke="${fund.etf === '513820' ? '#b39051' : '#83a58d'}" stroke-width="1.8" stroke-linejoin="round" fill="none"/></svg>`;
}
function coverageText(v) {
  return v.count ? `${v.count} 个有效样本 · ${e(v.start)} 至 ${e(v.end)}` : '暂无有效样本';
}

function water(v) {
  const available = v.score !== null;
  return `<div class="water-wrap" title="${coverageText(v)}">
    <span class="water-period">近 ${v.years} 年</span>
    <span class="water-bar${available ? '' : ' empty'}" aria-hidden="true">
      <i></i><i></i><i></i><i></i>
      ${available ? `<b class="marker" style="left:${v.score}%"></b>` : ''}
    </span>
    <span class="water-score">${available ? v.score.toFixed(1) + '%' : '—'}</span>
    <span class="rating ${v.tone}">${v.label}</span>
  </div>`;
}

function render() {
  const times = data.funds.flatMap(fund => successTimes(fund)).map(value => Date.parse(value || '')).filter(Number.isFinite);
  const latest = Math.max(...times);
  const checked = Number.isFinite(latest) ? new Date(latest).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}) : '尚未更新';
  const partial = data.funds.some(f=>[f.status,f.factsheetStatus,f.indexHub?.status,f.distributions?.status].some(status=>status!=='ok'));
  $('#data-time').textContent = `${partial?'最近部分更新':'最近成功更新'} ${checked}（北京时间）`;
  renderValuations();
  renderDividends();
}

function renderValuations() {
  const ranks = data.funds.map(fund => dividendRanks(historyFor(fund), basis));
  $('#fund-cards').innerHTML = data.funds.map(fund => {
    const row = historyFor(fund).at(-1) ?? {};
    const fact = basis === 'h' ? {pb:row.pbh,date:row.date} : fund.factsheet;
    return `<article class="fund-card"><div class="fund-head"><div><h3>${e(fund.shortName)}</h3><p>${e(fund.indexName)} · ${e(fund.indexCode)}</p></div><a class="code-chip" href="${safeLink(fund.fundUrl)}" target="_blank" rel="noreferrer" title="查看基金信息">${e(fund.etf)}</a></div><div class="fund-core"><div><span class="dy-label">指数股息率 DY</span><strong class="dy-number">${format(row[`dy${basis}`])}<small>%</small></strong></div>${sparkline(fund)}</div><div class="card-metrics"><div><span>市盈率 PE · ${basis === 'h' ? 'TTM' : basis === '1' ? '总股本' : '计算用股本'}</span><b>${format(row[`pe${basis}`])}</b><small>倍 · ${rankText(fund,`pe${basis}`)}</small></div><div><span>市净率 PB · ${basis === 'h' ? 'LF / 日度' : '月度'}</span><b>${format(fact?.pb)}</b><small>${finite(fact?.pb) ? '倍' : '数据暂缺'}${basis === 'h' ? ' · '+rankText(fund,'pbh') : ''}</small></div></div><div class="card-foot"><span>日度 ${e(row.date ?? '暂无')} · PB ${e(fact?.date ?? '暂无')}</span><span class="status-pill">${sourceState(fund)}</span></div></article>`;
  }).join('');
  $('#valuation-rows').innerHTML = data.funds.map((fund, i) => {
    const row = historyFor(fund).at(-1) ?? {};
    return `<tr>
      <td><strong>${e(fund.shortName)}</strong><small>${e(fund.indexCode)} · ETF ${e(fund.etf)}</small></td>
      <td class="dy-cell"><span class="mobile-label">股息率 </span>${format(row[`dy${basis}`], '%')}<small>${e(row.date ?? '暂无')}</small></td>
      <td class="levels"><div class="mobile-label">历史估值水位</div>${ranks[i].map(water).join('')}</td>
      <td><span class="mobile-label">PE </span>${format(row[`pe${basis}`])}<small>${rankText(fund,`pe${basis}`)}</small></td>
      <td><span class="mobile-label">PB </span>${format(basis === 'h' ? row.pbh : fund.factsheet?.pb)}<small>${basis === 'h' ? rankText(fund,'pbh') : e(fund.factsheet?.date ?? '暂无数据')}</small></td>
    </tr>`;
  }).join('');
  $('#rank-coverage').innerHTML = data.funds.map((fund, i) => `<div>
    <b>${e(fund.shortName)} · ${e(fund.etf)}</b>
    ${ranks[i].map(v => `<div>近 ${v.years} 年　${coverageText(v)}</div>`).join('')}
  </div>`).join('');
  $('#source-list').innerHTML = data.funds.map(fund => `<div class="source-row"><div>${e(fund.indexCode)} · ${e(fund.shortName)}<small>${e(fund.note)}</small></div><span class="source-state">易方达 + 中证</span></div>`).join('');
  document.querySelector('[data-metric="pb"]').disabled = basis !== 'h';
  if (basis !== 'h' && metric === 'pb') metric = 'dy';
  renderChart();
}

const money = (value, digits=4) => finite(value) ? value.toFixed(digits) : '—';
function renderDividends() {
  if(!data)return;
  $('#dividend-cards').innerHTML=data.funds.map(fund=>{
    const d=fund.distributions,s=dividendSummary(d);
    if(!s)return `<article class="dividend-card"><h3>${e(fund.shortName)} · ${e(fund.etf)}</h3><p>分红数据暂缺</p></article>`;
    const stale=d.status!=='ok';
    return `<article class="dividend-card"><div class="fund-head"><h3>${e(fund.shortName)}</h3><span class="code-chip">${e(fund.etf)}</span></div><p class="dividend-label">近 12 个月现金分红率 · TTM${stale?'（保留快照）':''}</p><strong class="dividend-number">${format(s.ttmRate,'%')}</strong><p class="dividend-reference">${e(s.end)} 收盘价 ${money(d.price.close,3)} 元 · 过去 12 个月派息 ${money(s.ttmCash)} 元/份（${s.ttmCount} 次）</p><div class="dividend-stats"><div><span>最近一次派息</span><b>${money(s.latest?.cash)} 元/份</b><small>${e(s.latest?.payDate??'暂无')}</small></div><div><span>成立以来已发放</span><b>${money(s.totalCash)} 元/份</b><small>${s.paid.length} 次 · 成立 ${e(d.establishedAt)}</small></div></div>${stale?'<p class="dividend-warning">本次更新未成功，以上为最后有效记录。</p>':''}</article>`;
  }).join('');
  const fund=data.funds.find(f=>f.etf===dividendSelected),d=fund?.distributions;
  document.querySelectorAll('[data-dividend-etf]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.dividendEtf===dividendSelected)));
  if(!d?.records){$('#dividend-rows').innerHTML='<tr><td colspan="6">暂无分红记录</td></tr>';$('#dividend-frequency').textContent='';$('#dividend-coverage').textContent='';$('#dividend-updated').textContent='';return;}
  const years=[...new Set(d.records.map(r=>r.recordDate.slice(0,4)))].sort().reverse();
  if(dividendYear!=='all'&&!years.includes(dividendYear))dividendYear='all';
  $('#dividend-year').innerHTML='<option value="all">全部年份</option>'+years.map(year=>`<option value="${e(year)}">${e(year)} 年</option>`).join('');
  $('#dividend-year').value=dividendYear;
  const frequency=monthlyRecord(d);
  const text=frequency.first?(frequency.consecutive?`${frequency.first} 至 ${frequency.last}，连续 ${frequency.months} 个月有现金分红。`:`首次发放 ${frequency.first}，最近发放 ${frequency.last}；期间并非每月分红。`):'暂无已发放的分红记录。';
  $('#dividend-frequency').textContent=`${fund.etf} 成立于 ${d.establishedAt}。${text}按红利发放月份统计，当前未结束的月份不判定为漏分红。`;
  const rows=d.records.filter(r=>dividendYear==='all'||r.recordDate.startsWith(dividendYear)).slice().reverse();
  const paidCount=rows.filter(row=>row.payDate&&row.payDate<=d.asOf).length;
  $('#dividend-caption').textContent=`${fund.shortName} ${fund.etf} · 共 ${rows.length} 条分红记录，已发放 ${paidCount} 次（按权益登记日筛选）`;
  $('#dividend-rows').innerHTML=rows.map(row=>{
    const upcoming=row.recordDate>d.asOf;
    const waitingForClose=!upcoming&&row.recordDate>d.price.date;
    const priceNote=upcoming?'待登记':waitingForClose?'待收盘':row.recordClose===null?'该日价格暂缺':'';
    return `<tr><td>${e(row.recordDate)}<small>基准日 ${e(row.baseDate)}</small></td><td>${e(row.payDate??'尚未提供')}${row.payDate>d.asOf?'<small>待发放</small>':''}</td><td>${money(row.cash)}</td><td>${money(row.cash*10)}</td><td>${money(row.recordClose,3)}${priceNote?`<small>${priceNote}</small>`:''}</td><td><b>${format(payoutRate(row),'%')}</b><small>${upcoming||waitingForClose?'登记日收盘后计算':'单次 · 未年化'}</small></td></tr>`;
  }).join('')||'<tr><td colspan="6">该年份暂无分红记录</td></tr>';
  const missing=d.records.filter(r=>r.recordDate<=d.price.date&&r.recordClose===null).length;
  $('#dividend-coverage').textContent=`已公告但未发放的分红不计入已发放金额或近 12 个月分红率。${missing?`有 ${missing} 条历史记录缺少登记日收盘价，仅展示派息金额。`:''}`;
  $('#dividend-updated').textContent=`分红核验截止 ${d.asOf}；最近成功更新 ${new Date(d.lastSuccessAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}（北京时间）。`;
}

function renderChart() {
  if (!data) return;
  const fund = data.funds.find(fund => fund.etf === selected);
  const key = `${metric}${basis}`;
  const suffix = metric === 'dy' ? '%' : ' 倍';
  const rows = showAllHistory ? historyFor(fund) : windowRows(historyFor(fund), years);
  plotted = rows;
  $('#history-head').innerHTML = basis === 'h' ? '<tr><th>日期</th><th>PE · TTM</th><th>PB · LF</th><th>股息率 DY</th></tr>' : '<tr><th>日期</th><th>PE · 总股本</th><th>PE · 计算用股本</th><th>DY · 总股本</th><th>DY · 计算用股本</th></tr>';
  $('#history-rows').innerHTML = [...rows].reverse().map(row => basis === 'h' ? `<tr><td>${e(row.date)}</td><td>${format(row.peh)}</td><td>${format(row.pbh)}</td><td>${format(row.dyh,'%')}</td></tr>` : `<tr><td>${e(row.date)}</td><td>${format(row.pe1)}</td><td>${format(row.pe2)}</td><td>${format(row.dy1,'%')}</td><td>${format(row.dy2,'%')}</td></tr>`).join('');
  selectedPoint = Math.max(0, rows.length - 1);
  document.querySelectorAll('[data-etf]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.etf === selected)));
  document.querySelectorAll('[data-metric]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.metric === metric)));
  $('#chart-description').textContent = `${fund.indexName} · ${basisName()}独立口径`;
  $('#chart-label').textContent = `最新${metricName()}`;
  $('#chart-value').textContent = format(rows.at(-1)?.[key], suffix);
  $('#chart-range').textContent = rows.length ? `实际覆盖 ${rows[0].date} 至 ${rows.at(-1).date} · ${rows.filter(row => finite(row[key])).length} 个有效样本` : '暂无可用历史';
  const values = rows.map(row => row[key]).filter(finite);
  const n = values.length;
  if (!n) {
    $('#chart').innerHTML = '<div class="empty-chart">该口径暂无可用数据</div>';
    $('#chart-stats').innerHTML = '';
    $('#chart-point').disabled = true;
    $('#chart-readout').textContent = '暂无数据';
    return;
  }
  const W = 960, H = 210, left = 55, right = 16, top = 10, bottom = 30;
  const minimum = Math.min(...values), maximum = Math.max(...values);
  const pad = (maximum - minimum) * .3 || .1;
  const min = Math.max(0, minimum - pad), max = maximum + pad;
  const x = i => left + i / Math.max(rows.length - 1, 1) * (W - left - right);
  const y = value => top + (max - value) / (max - min) * (H - top - bottom);
  const ticks = Array.from({length:5}, (_, i) => min + (max - min) * i / 4);
  const grid = ticks.map(value => `<line x1="${left}" x2="${W-right}" y1="${y(value)}" y2="${y(value)}" stroke="#edf1eb" stroke-dasharray="3 4"/><text x="${left - 12}" y="${y(value) + 4}" text-anchor="end">${value.toFixed(2)}${metric === 'dy' ? '%' : ''}</text>`).join('');
  // Missing observations break the path; no interpolated or fabricated values.
  let pen = false;
  const path = rows.map((row,i) => {if (!finite(row[key])) {pen=false;return '';} const command=pen?'L':'M';pen=true;return `${command}${x(i)},${y(row[key])}`;}).join(' ');
  const lineColor = selected === '513820' ? '#ac8b4c' : '#5d8a70';
  const dates = [...new Set([0,Math.floor((rows.length - 1)/2),rows.length - 1])].map(i => `<text x="${x(i)}" y="${H - 5}" text-anchor="${i === 0 ? 'start' : i === rows.length-1 ? 'end' : 'middle'}">${rows[i].date}</text>`).join('');
  const lastIndex = rows.findLastIndex(row => finite(row[key]));
  $('#chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${grid}<path d="${path}" fill="none" stroke="${lineColor}" stroke-width="2.2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>${dates}<circle id="point-marker" cx="${x(lastIndex)}" cy="${y(rows[lastIndex][key])}" r="4" fill="${lineColor}" stroke="white" stroke-width="2"/></svg>`;
  $('#chart').setAttribute('aria-label', `${fund.shortName}${metricName()}，从 ${rows[0].date} 至 ${rows.at(-1).date}，最低 ${format(minimum, suffix)}，最高 ${format(maximum, suffix)}。下方滑块可逐日查看。`);
  const v = valuation(historyFor(fund), key, years);
  $('#chart-stats').innerHTML = `<div><span>区间最低</span><b>${format(minimum, suffix)}</b></div><div><span>区间最高</span><b>${format(maximum, suffix)}</b></div><div><span>区间均值</span><b>${format(values.reduce((a,b)=>a+b,0)/n, suffix)}</b></div><div><span>近${years}年${metric === 'dy' ? '反向估值分位' : '估值分位'}</span><b>${v.score === null ? '历史待积累' : format(v.score, '%')}</b><small>${v.count} 日样本</small></div>`;
  $('#chart-point').disabled = false;
  $('#chart-point').max = rows.length-1;
  $('#chart-point').value = selectedPoint;
  $('#chart-point').oninput = event => { selectedPoint=+event.target.value; const row=rows[selectedPoint]; const marker=$('#point-marker'); marker.style.display=finite(row[key])?'':'none'; if(finite(row[key])) {marker.setAttribute('cx',x(selectedPoint));marker.setAttribute('cy',y(row[key]));} readPoint(); };
  readPoint();
}
function readPoint() {
  const row = plotted[selectedPoint];
  if (row) $('#chart-readout').textContent = `${row.date} · ${format(row[`${metric}${basis}`], metric==='dy'?'%':' 倍')}`;
}

$('#basis').addEventListener('change', event => {basis=event.target.value;if(data)render();});
document.querySelectorAll('[data-dividend-etf]').forEach(button=>button.addEventListener('click',()=>{dividendSelected=button.dataset.dividendEtf;renderDividends();}));
$('#dividend-year').addEventListener('change',event=>{dividendYear=event.target.value;renderDividends();});
document.querySelectorAll('[data-etf]').forEach(button => button.addEventListener('click', () => {selected=button.dataset.etf;renderChart();}));
document.querySelectorAll('[data-select]').forEach(link => link.addEventListener('click', () => {selected=link.dataset.select;renderChart();}));
document.querySelectorAll('[data-metric]').forEach(button => button.addEventListener('click', () => {metric=button.dataset.metric;renderChart();}));
function syncPeriods() {
  for (const button of document.querySelectorAll('[data-years]')) {
    const all = showAllHistory && button.closest('.period-tabs');
    button.setAttribute('aria-pressed', String(button.dataset.years === (all ? 'all' : String(years))));
  }
}
syncPeriods();
document.querySelectorAll('[data-years]').forEach(button => button.addEventListener('click', () => {
  showAllHistory = button.dataset.years === 'all';
  if (!showAllHistory) {
    years = Number(button.dataset.years);
    try { localStorage.setItem(periodKey, String(years)); } catch { /* Session only. */ }
  }
  syncPeriods();
  if (data) renderValuations();
}));
let lastAutoAttempt = 0;
function checkAge() {
  if (document.hidden || busy || !data || Date.now() - lastAutoAttempt < 300000) return;
  const overdue = data.funds.some(fund => successTimes(fund).some(value => !value || Date.now() - Date.parse(value) > 86400000));
  if (overdue) { lastAutoAttempt = Date.now(); load(); }
}
setInterval(checkAge, 60000);
document.addEventListener('visibilitychange', checkAge);
window.addEventListener('pageshow', event => { if (event.persisted) load(); });
await load();
