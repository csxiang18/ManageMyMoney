import { read, utils } from 'xlsx';
import { getDocumentProxy } from 'unpdf';
import {sourceFetch,sourceFailure} from './source-fetch.mjs';

export const numeric = value => {
  if (value === null || value === undefined || ['', '--', '-'].includes(String(value).trim())) return null;
  const n=Number(String(value).replace(/%$/, ''));
  return Number.isFinite(n) && n >= 0 ? n : null;
};
export function dateISO(text) {
  const clean=String(text).replace(/\.0$/, '');
  if (!/^\d{8}$/.test(clean)) throw new Error('官方日期格式发生变化');
  const iso=`${clean.slice(0,4)}-${clean.slice(4,6)}-${clean.slice(6)}`;
  if (!Number.isFinite(Date.parse(iso)) || new Date(iso).toISOString().slice(0,10)!==iso || iso > new Date().toISOString().slice(0,10)) throw new Error('官方日期无效');
  return iso;
}
export function mergeRows(oldRows, newRows) {
  const rows=new Map(oldRows.map(row=>[row.date,row]));
  for(const row of newRows) rows.set(row.date,row);
  return [...rows.values()].sort((a,b)=>a.date.localeCompare(b.date));
}
export function parseIndicators(bytes, code) {
  const book=read(bytes,{type:'array',sheetRows:300,cellFormula:false,cellHTML:false,cellStyles:false});
  const rows=utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{header:1,defval:null,raw:true});
  const headers=rows.shift();
  const column = label => {const matches=headers.map((name,i)=>String(name).startsWith(label)?i:-1).filter(i=>i>=0);if(matches.length!==1)throw new Error('官方估值表字段发生变化');return matches[0];};
  const positions=Object.fromEntries([['date','日期'],['code','指数代码'],['pe1','市盈率1'],['pe2','市盈率2'],['dy1','股息率1'],['dy2','股息率2']].map(([key,label])=>[key,column(label)]));
  const parsed=rows.filter(row=>row.some(value=>value!==null)).map(row=>{
    if(String(row[positions.code])!==code) throw new Error('官方文件指数代码不匹配');
    const values=Object.fromEntries(['pe1','pe2','dy1','dy2'].map(key=>[key,numeric(row[positions[key]])]));
    if(Object.values(values).every(value=>value===null)) throw new Error('官方估值记录为空');
    return {date:dateISO(row[positions.date]),...values};
  });
  if(!parsed.length) throw new Error('官方未返回估值记录');
  return mergeRows([],parsed);
}
export function parseFactsheetItems(items, code) {
  const words=items.filter(item=>item.str?.trim()).map(item=>({text:item.str.trim(),x:item.transform[4],y:item.transform[5]}));
  if(!words.some(word=>word.text===code)) throw new Error('官方月度数据指数代码不匹配');
  const dates=words.filter(word=>/^20\d{2}年\d{1,2}月\d{1,2}日$/.test(word.text)).sort((a,b)=>b.y-a.y);
  if(!dates.length) throw new Error('官方月度数据缺少日期');
  const [,year,month,day]=dates[0].text.match(/(\d{4})年(\d+)月(\d+)日/);
  const date=dateISO(year+month.padStart(2,'0')+day.padStart(2,'0'));
  const result={date};
  for(const [key,label] of [['pe','滚动市盈率'],['pb','市净率'],['dy','股息率']]) {
    const anchor=words.find(word=>word.text===label);
    if(!anchor) throw new Error(`官方月度数据缺少${label}`);
    const value=words.filter(word=>Math.abs(word.y-anchor.y)<3 && word.x>anchor.x+10 && /^(--|\d*\.?\d+%?)$/.test(word.text)).sort((a,b)=>a.x-b.x)[0];
    if(!value) throw new Error(`无法识别官方${label}`);
    result[key]=numeric(value.text);
  }
  return result;
}
export async function parseFactsheet(bytes, code) {
  const pdf=await getDocumentProxy(new Uint8Array(bytes),{isEvalSupported:false,useSystemFonts:false,maxImageSize:1_000_000});
  try {
    if(pdf.numPages>5) throw new Error('官方月度数据页数异常');
    const page=await pdf.getPage(1);
    const content=await page.getTextContent();
    return parseFactsheetItems(content.items,code);
  } finally {await pdf.loadingTask.destroy();}
}
async function download(url) {
  for(let attempt=0;attempt<2;attempt++) {
    try {
      const response=await sourceFetch(url,{signal:AbortSignal.timeout(18000),headers:{'User-Agent':'ManageMyMoney/1.0','Referer':'https://www.csindex.com.cn/'}});
      if(Number(response.headers.get('content-length'))>5_000_000) throw new Error('官方文件大小异常');
      const reader=response.body.getReader();const chunks=[];let total=0;
      while(true){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>5_000_000){await reader.cancel();throw new Error('官方文件大小异常');}chunks.push(value);}
      const buffer=new Uint8Array(total);let offset=0;for(const chunk of chunks){buffer.set(chunk,offset);offset+=chunk.length;}return buffer;
    } catch(error) {if(attempt===1) throw error;}
  }
}
export async function updateFund(previous) {
  const fund=structuredClone(previous);fund.errors=[];
  const [daily,monthly]=await Promise.allSettled([
    download(fund.sourceUrl).then(bytes=>parseIndicators(bytes,fund.indexCode)),
    download(fund.factsheetUrl).then(bytes=>parseFactsheet(bytes,fund.indexCode)),
  ]);
  const now=new Date().toISOString();
  fund.lastAttemptAt=now;
  if(daily.status==='fulfilled') {fund.history=mergeRows(fund.history,daily.value);fund.status='ok';fund.lastSuccessAt=now;}
  else {fund.status=fund.history.length?'stale':'unavailable';fund.errors.push(`中证日度：${sourceFailure(daily.reason,'csi-daily',fund.indexCode)}；已保留原数据。`);}
  if(monthly.status==='fulfilled') {if(!fund.factsheet||monthly.value.date>=fund.factsheet.date)fund.factsheet=monthly.value;fund.factsheetStatus='ok';fund.factsheetLastSuccessAt=now;}
  else {fund.factsheetStatus=fund.factsheet?'stale':'unavailable';fund.errors.push(`中证月度：${sourceFailure(monthly.reason,'csi-monthly',fund.indexCode)}；已保留原数据。`);}
  return fund;
}
