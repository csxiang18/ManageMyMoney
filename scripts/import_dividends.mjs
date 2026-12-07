// Import saved official-client responses, without making any network requests.
import {readFile,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {parsePrices,parseDistributions} from '../worker/dividends.mjs';
import {dividendSummary} from '../web/dividends.mjs';
const [folder,output=new URL('../web/data/valuations.json',import.meta.url).pathname]=process.argv.slice(2);
if(!folder)throw new Error('Usage: node scripts/import_dividends.mjs <response directory> [output]');
const read=async path=>JSON.parse(await readFile(path,'utf8'));
const [data,details,dividends,meta]=await Promise.all([read(output),read(join(folder,'detail.json')),read(join(folder,'dividends.json')),read(join(folder,'metadata.json'))]);
const now=Date.parse(meta.fetchedAt);
if(!Number.isFinite(now))throw new Error('Missing actual query timestamp');
for(const fund of data.funds){
  const prices=parsePrices(await read(join(folder,`price-${fund.etf}.json`)),fund.etf,meta.begin,meta.end);
  fund.distributions=parseDistributions(dividends,details,fund.etf,prices,{now,priceStart:meta.begin});
  const summary=dividendSummary(fund.distributions);
  console.log(JSON.stringify({etf:fund.etf,count:fund.distributions.records.length,price:fund.distributions.price,ttmCash:summary.ttmCash,ttmRate:summary.ttmRate}));
}
// Do not advance unrelated source success times.
const temporary=output+'.tmp';
await writeFile(temporary,JSON.stringify(data,null,2)+'\n');await rename(temporary,output);
