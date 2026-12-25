export const finite = value => typeof value === 'number' && Number.isFinite(value);
export const format = (value, suffix = '') => finite(value) ? `${value.toFixed(2)}${suffix}` : '—';
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function windowRows(history, years = 10) {
  if (!history.length) return [];
  const latest = history.at(-1).date;
  const cutoff = new Date(`${latest}T00:00:00Z`);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - years);
  const from = cutoff.toISOString().slice(0, 10);
  return history.filter(row => row.date >= from);
}

// Mid-rank: ties occupy the middle of their rank range. DY is inverted to
// keep "lower valuation score = cheaper" consistent with PE/PB.
export function percentile(values, current, invert = false) {
  const valid = values.filter(finite);
  if (!valid.length || !finite(current)) return null;
  const less = valid.filter(v => v < current).length;
  const equal = valid.filter(v => v === current).length;
  const rank = (less + equal / 2) / valid.length * 100;
  return invert ? 100 - rank : rank;
}

export function valuation(history, metric, years = 10) {
  const rows = windowRows(history, years);
  const valid = rows.filter(row => finite(row[metric]));
  const latest = rows.at(-1);
  const days = valid.length > 1 ? (Date.parse(valid.at(-1).date) - Date.parse(valid[0].date)) / 86400000 : 0;
  const coverage = {count: valid.length, start: valid[0]?.date, end: valid.at(-1)?.date, days};
  // A short sample is not evidence of long-term cheapness/expensiveness.
  if (valid.length < 120 || days < 180 || !finite(latest?.[metric])) return {...coverage, score: null, label: '历史待积累', tone: 'neutral'};
  const score = percentile(valid.map(row => row[metric]), latest[metric], metric.startsWith('dy'));
  const band = score <= 20 ? ['低估', 'low'] : score <= 50 ? ['合理偏低', 'fair-low'] : score < 80 ? ['合理偏高', 'fair-high'] : ['高估', 'high'];
  return {...coverage, score, label: band[0], tone: band[1]};
}

export const periods = [1, 3, 5, 10];

export function dividendRanks(history, basis) {
  return periods.map(years => ({years, ...valuation(history, `dy${basis}`, years)}));
}

export function csv(data) {
  const cells = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const rows = [['ETF', '指数代码', '日期', 'PE1 总股本', 'PE2 计算用股本', 'DY1 总股本(%)', 'DY2 计算用股本(%)', '数据来源']];
  for (const fund of data.funds) for (const row of fund.history) rows.push([fund.etf, fund.indexCode, row.date, row.pe1, row.pe2, row.dy1, row.dy2, fund.sourceUrl]);
  return '\uFEFF' + rows.map(row => row.map(cells).join(',')).join('\r\n');
}
