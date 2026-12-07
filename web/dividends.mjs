const num=x=>typeof x==='number'&&Number.isFinite(x);
export const payoutRate=row=>num(row.recordClose)&&row.recordClose>0?row.cash/row.recordClose*100:null;
export function dividendSummary(data) {
  if(!data?.records||!data.price)return null;
  const {records,price}=data,cutoff=new Date(`${price.date}T00:00:00Z`);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear()-1);
  const start=cutoff.toISOString().slice(0,10);
  const paid=records.filter(r=>r.payDate&&r.payDate<=data.asOf);
  const trailing=records.filter(r=>r.payDate&&r.payDate>start&&r.payDate<=price.date);
  const cash=trailing.reduce((sum,r)=>sum+r.cash,0);
  const unknownDates=records.some(r=>!r.payDate&&r.recordDate<=price.date);
  const complete=data.complete===true&&!unknownDates&&data.establishedAt<=start;
  return {paid,totalCash:paid.reduce((sum,r)=>sum+r.cash,0),latest:paid.at(-1),start,end:price.date,ttmCash:cash,ttmCount:trailing.length,ttmRate:complete&&num(price.close)&&price.close>0?cash/price.close*100:null};
}
export function monthlyRecord(data) {
  const records=data.records??[],payments=records.filter(r=>r.payDate&&r.payDate<=data.asOf);
  const byMonth=new Map();
  for(const row of payments){const month=row.payDate.slice(0,7);byMonth.set(month,(byMonth.get(month)??0)+row.cash);}
  const first=payments[0]?.payDate.slice(0,7),last=payments.at(-1)?.payDate.slice(0,7);
  if(!first)return {first:null,last:null,consecutive:false,months:0,missing:[]};
  const missing=[];let months=0,cursor=new Date(`${first}-01T00:00:00Z`);
  while(cursor.toISOString().slice(0,7)<=last){const month=cursor.toISOString().slice(0,7);months++;if(!byMonth.has(month))missing.push(month);cursor.setUTCMonth(cursor.getUTCMonth()+1);}
  return {first,last,months,missing,consecutive:missing.length===0};
}
