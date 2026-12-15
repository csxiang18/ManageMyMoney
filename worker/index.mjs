import assets from 'site-assets';
import seed from '../web/data/valuations.json';
import {updateFund} from './provider.mjs';
import {updateIndexHub} from './index-hub.mjs';
import {updateDistributions} from './dividends.mjs';
import {needsRefresh,readSnapshot,saveSnapshot} from './store.mjs';
let pending;
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers});
async function refresh(env) {
  if(pending)return pending;
  pending=(async()=>{
    const current=await readSnapshot(env.BUCKET,seed);
    const [official,hub,dividends]=await Promise.all([Promise.all(current.funds.map(updateFund)),updateIndexHub(current.funds,env.INDEX_HUB_API_KEY),updateDistributions(current.funds,env.INDEX_HUB_API_KEY)]);
    const funds=official.map(fund=>({...fund,indexHub:hub.find(item=>item.etf===fund.etf).indexHub,distributions:dividends.find(item=>item.etf===fund.etf).distributions}));
    const now=new Date().toISOString();
    const incoming={schemaVersion:1,generatedAt:now,lastAttemptAt:now,funds};
    const saved=await saveSnapshot(env.BUCKET,incoming,seed);
    const ok=funds.every(fund=>fund.status==='ok'&&fund.factsheetStatus==='ok'&&fund.indexHub?.status==='ok'&&fund.distributions?.status==='ok');
    return {data:saved,updated:true,ok,message:ok?'已检查源站，页面数据已刷新':'部分数据更新失败，已保留原数据'};
  })();
  try {return await pending;}finally{pending=null;}
}
export default {
  async fetch(request,env,ctx) {
    const path=new URL(request.url).pathname;
    try {
      if(path==='/api/valuations'&&request.method==='GET') {
        const data=await readSnapshot(env.BUCKET,seed);
        if(needsRefresh(data)) {
          const update=refresh(env);
          // Let R2 finish saving even if the visitor leaves during the upstream requests.
          ctx?.waitUntil(update);
          return json(await update);
        }
        return json({data,updated:false,ok:data.funds.every(fund=>fund.status==='ok'&&fund.factsheetStatus==='ok'&&fund.indexHub?.status==='ok'&&fund.distributions?.status==='ok')});
      }
      if(path==='/api/refresh'&&request.method==='POST') {
        const origin=request.headers.get('Origin');
        if(origin && origin!==new URL(request.url).origin)return json({error:'不允许跨站更新'},403);
        return json(await refresh(env));
      }
      if(path.startsWith('/api/'))return json({error:'接口不存在'},404);
      const asset=assets[path==='/'?'/index.html':path];
      if(!asset)return new Response('Not found',{status:404});
      if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405});
      return new Response(request.method==='HEAD'?null:asset.body,{headers:{'Content-Type':asset.type,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'}});
    } catch(error) {
      console.error('Valuation operation failed:',error instanceof Error?error.message:'unknown');
      return json({error:'更新暂时失败，原有数据已保留，请稍后重试。'},503);
    }
  },
};
