import { finite, format, escapeHtml as e, windowRows, valuation } from './lib.mjs';

const $ = selector => document.querySelector(selector);
let data;
let selected = '513820';
let basis = '1';
let metric = 'dy';
let years = 10;
let plotted = [];
let selectedPoint = 0;
let busy = false;

function validate(value) {
  if (value?.schemaVersion !== 1 || !Array.isArray(value.funds) || value.funds.length !== 2 || !Number.isFinite(Date.parse(value.generatedAt))) throw new Error('数据格式不匹配');
  for (const [etf, code] of [['513820', '930914'], ['159307', '930955']]) {
    const fund = value.funds.find(item => item.etf === etf);
    if (!fund || fund.indexCode !== code || !Array.isArray(fund.history)) throw new Error('指数映射不匹配');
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

async function load(force = false) {
  if (busy) return;
  busy = true;
  $('#refresh').disabled = true;
  $('#refresh').innerHTML = '<span class="spinning" aria-hidden="true">↻</span> 更新中…';
  $('#data-status').textContent = force ? '正在从中证源站更新，完成后自动刷新…' : '正在检查更新日期…';
  $('#load-error').hidden = true;
  if (!data) {
    try { data = validate(await request('./data/valuations.json')); render(); } catch { /* The API remains authoritative. */ }
  }
  try {
    const result = await request(force ? './api/refresh' : './api/valuations', force ? 'POST' : 'GET');
    data = validate(result.data);
    render();
    $('#data-status').textContent = result.message || (result.ok ? '数据已就绪 · 超过 24 小时自动更新' : '部分数据更新失败 · 已保留最后有效数据');
    if (!result.ok) {
      $('#load-error').textContent = data.funds.flatMap(fund => fund.errors.map(error => `${fund.etf}：${error}`)).join(' ');
      $('#load-error').hidden = false;
    }
  } catch (error) {
    if (data) render();
    else $('#fund-cards').innerHTML = '';
    $('#data-status').textContent = '更新失败 · 原有数据未更改';
    $('#load-error').textContent = `${error.message} 可点击「更新数据」重试。`;
    $('#load-error').hidden = false;
  } finally {
    busy = false;
    $('#refresh').disabled = false;
    $('#refresh').innerHTML = '<span aria-hidden="true">↻</span> 更新数据';
  }
}

function age(date) { return date ? Math.floor((Date.now() - Date.parse(`${date}T00:00:00+08:00`)) / 86400000) : Infinity; }
function sourceState(fund) {
  const last = fund.history.at(-1);
  if (!last) return '数据暂缺';
  if (fund.status !== 'ok') return '更新失败 · 保留缓存';
  if (age(last.date) > 7) return '快照较旧 · 请核对';
  return '官方日度数据';
}
function safeLink(url) { try { return new URL(url).protocol === 'https:' ? e(url) : '#'; } catch { return '#'; } }

function linePoints(rows, key, width, height, padding = 5) {
  const values = rows.map(row => row[key]).filter(finite);
  if (!values.length) return '';
  const min = Math.min(...values), max = Math.max(...values);
  return rows.map((row, i) => finite(row[key]) ? `${padding + i / Math.max(rows.length - 1, 1) * (width - padding * 2)},${height - padding - (row[key] - min) / (max - min || 1) * (height - padding * 2)}` : null).filter(Boolean).join(' ');
}
function sparkline(fund) {
  const points = linePoints(fund.history, `dy${basis}`, 180, 60, 4);
  return `<svg class="sparkline" viewBox="0 0 180 60" aria-hidden="true"><path d="M0 55H180" stroke="#edf0e9" fill="none"/><polyline points="${points}" stroke="${fund.etf === '513820' ? '#b39051' : '#83a58d'}" stroke-width="1.8" stroke-linejoin="round" fill="none"/></svg>`;
}
function water(v) {
  return `<div class="water-wrap"><span class="water-bar ${v.score === null ? 'empty' : ''}"><i></i><i></i><i></i><i></i>${v.score === null ? '' : `<b class="marker" style="left:${v.score}%"></b>`}</span><span class="water-score">${v.score === null ? '—' : v.score.toFixed(1) + '%'}</span></div><small>${v.count} 个有效样本${v.score === null ? ' · 暂不评级' : ''}</small>`;
}

function render() {
  const times = data.funds.flatMap(fund => [fund.lastSuccessAt, fund.factsheetLastSuccessAt]).map(value => Date.parse(value || '')).filter(Number.isFinite);
  const date = times.length ? new Date(Math.min(...times)).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', hour12:false}) : '尚未更新';
  $('#data-time').textContent = `最近成功更新 ${date}（北京时间）`;
  $('#fund-cards').innerHTML = data.funds.map(fund => {
    const row = fund.history.at(-1) ?? {};
    const fact = fund.factsheet;
    return `<article class="fund-card"><div class="fund-head"><div><h3>${e(fund.shortName)}</h3><p>${e(fund.indexName)} · ${e(fund.indexCode)}</p></div><a class="code-chip" href="${safeLink(fund.fundUrl)}" target="_blank" rel="noreferrer" title="查看基金信息">${e(fund.etf)}</a></div><div class="fund-core"><div><span class="dy-label">指数股息率 DY</span><strong class="dy-number">${format(row[`dy${basis}`])}<small>%</small></strong></div>${sparkline(fund)}</div><div class="card-metrics"><div><span>市盈率 PE · ${basis === '1' ? '总股本' : '计算用股本'}</span><b>${format(row[`pe${basis}`])}</b><small>倍</small></div><div><span>市净率 PB · 月度</span><b>${format(fact?.pb)}</b><small>${finite(fact?.pb) ? '倍' : '官方未披露'}</small></div></div><div class="card-foot"><span>日度 ${e(row.date ?? '暂无')} · PB ${e(fact?.date ?? '暂无')}</span><span class="status-pill">${sourceState(fund)}</span></div></article>`;
  }).join('');
  $('#valuation-rows').innerHTML = data.funds.map(fund => {
    const row = fund.history.at(-1) ?? {};
    const v = valuation(fund.history, `dy${basis}`);
    return `<tr><td><strong>${e(fund.shortName)}</strong><small>${e(fund.indexCode)} · ETF ${e(fund.etf)}</small></td><td><span class="metric-badge">DY</span><small>股息率</small></td><td class="dy-cell">${format(row[`dy${basis}`], '%')}<small>${e(row.date ?? '暂无')}</small></td><td>${water(v)}</td><td><span class="rating ${v.tone}">${v.label}</span></td><td>${format(row[`pe${basis}`])}<small>${basis === '1' ? '总股本' : '计算用股本'}</small></td><td>${format(fund.factsheet?.pb)}<small>${e(fund.factsheet?.date ?? '暂无数据')}${fund.factsheetStatus !== 'ok' ? ' · 缓存' : ''}</small></td></tr>`;
  }).join('');
  const insufficient = data.funds.filter(fund => valuation(fund.history, `dy${basis}`).score === null);
  $('#coverage-note').innerHTML = insufficient.length ? '<b>历史数据正在积累。</b> 中证日度文件仅提供最近约 20 个交易日，本站持续归档。尚无足够同口径长历史，因此不展示十年分位或四档估值结论。' : '<b>按实际覆盖区间计算。</b> 分位只使用最近 10 年内已归档的同口径数据，实际覆盖日期见下方历史走势。';
  $('#source-list').innerHTML = data.funds.map(fund => `<div class="source-row"><div>${e(fund.indexCode)} · ${e(fund.shortName)}<small>${e(fund.note)}</small></div><span class="source-state">中证官方数据</span></div>`).join('');
  renderChart();
}

function renderChart() {
  if (!data) return;
  const fund = data.funds.find(fund => fund.etf === selected);
  const key = `${metric}${basis}`;
  const suffix = metric === 'dy' ? '%' : ' 倍';
  const rows = windowRows(fund.history, years);
  plotted = rows;
  $('#history-rows').innerHTML = [...rows].reverse().map(row => `<tr><td>${e(row.date)}</td><td>${format(row.pe1)}</td><td>${format(row.pe2)}</td><td>${format(row.dy1,'%')}</td><td>${format(row.dy2,'%')}</td></tr>`).join('');
  selectedPoint = Math.max(0, rows.length - 1);
  document.querySelectorAll('[data-etf]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.etf === selected)));
  document.querySelectorAll('[data-metric]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.metric === metric)));
  document.querySelectorAll('[data-years]').forEach(button => button.setAttribute('aria-pressed', String(+button.dataset.years === years)));
  $('#chart-description').textContent = `${fund.indexName} · 中证官方${basis === '1' ? '总股本' : '计算用股本'}口径`;
  $('#chart-label').textContent = metric === 'dy' ? '最新股息率' : '最新市盈率';
  $('#chart-value').textContent = format(rows.at(-1)?.[key], suffix);
  $('#chart-range').textContent = rows.length ? `实际覆盖 ${rows[0].date} 至 ${rows.at(-1).date} · ${rows.length} 日` : '暂无可用历史';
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
  $('#chart').setAttribute('aria-label', `${fund.shortName}${metric === 'dy' ? '股息率' : '市盈率'}，从 ${rows[0].date} 至 ${rows.at(-1).date}，最低 ${format(minimum, suffix)}，最高 ${format(maximum, suffix)}。下方滑块可逐日查看。`);
  const v = valuation(rows, key, years);
  $('#chart-stats').innerHTML = `<div><span>区间最低</span><b>${format(minimum, suffix)}</b></div><div><span>区间最高</span><b>${format(maximum, suffix)}</b></div><div><span>区间均值</span><b>${format(values.reduce((a,b)=>a+b,0)/n, suffix)}</b></div><div><span>${metric === 'dy' ? '反向估值分位' : '估值分位'}</span><b>${v.score === null ? '历史待积累' : format(v.score, '%')}</b><small>${n} 日样本</small></div>`;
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

$('#refresh').addEventListener('click', () => load(true));
$('#basis').addEventListener('change', event => {basis=event.target.value;if(data)render();});
document.querySelectorAll('[data-etf]').forEach(button => button.addEventListener('click', () => {selected=button.dataset.etf;renderChart();}));
document.querySelectorAll('[data-select]').forEach(link => link.addEventListener('click', () => {selected=link.dataset.select;renderChart();}));
document.querySelectorAll('[data-metric]').forEach(button => button.addEventListener('click', () => {metric=button.dataset.metric;renderChart();}));
document.querySelectorAll('[data-years]').forEach(button => button.addEventListener('click', () => {years=+button.dataset.years;renderChart();}));
let lastAutoAttempt = 0;
function checkAge() {
  if (document.hidden || busy || !data || Date.now() - lastAutoAttempt < 300000) return;
  const overdue = data.funds.some(fund => [fund.lastSuccessAt, fund.factsheetLastSuccessAt].some(value => !value || Date.now() - Date.parse(value) > 86400000));
  if (overdue) { lastAutoAttempt = Date.now(); load(); }
}
setInterval(checkAge, 60000);
document.addEventListener('visibilitychange', checkAge);
await load();
