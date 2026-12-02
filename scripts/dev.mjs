import {createServer} from 'node:http';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import './build.mjs';
const {default:worker}=await import('../dist/server/index.js');
const dir=new URL('../.local-data/',import.meta.url);await mkdir(dir,{recursive:true});
const path=new URL('valuations.json',dir);
const etag=content=>createHash('sha256').update(content).digest('hex');
let lock=Promise.resolve();
const bucket={
  async get(){try{const text=await readFile(path,'utf8');return {etag:etag(text),json:async()=>JSON.parse(text)};}catch(error){if(error.code==='ENOENT')return null;throw error;}},
  put(key,text,options){const task=lock.then(async()=>{const old=await this.get();const condition=options.onlyIf;if(condition.etagMatches&&old?.etag!==condition.etagMatches)return null;if(condition.etagDoesNotMatch==='*'&&old)return null;await writeFile(new URL('valuations.tmp',dir),text);await rename(new URL('valuations.tmp',dir),path);return {etag:etag(text)};});lock=task.catch(()=>{});return task;},
};
const port=Number(process.env.PORT||4173);
const indexHubKey=process.env.INDEX_HUB_API_KEY||await readFile(new URL('.config/index-hub/api_key',`file://${process.env.HOME}/`),'utf8').then(s=>s.trim()).catch(()=>'');
createServer(async(req,res)=>{
  try{const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=Buffer.concat(chunks);const request=new Request(`http://127.0.0.1:${port}${req.url}`,{method:req.method,headers:req.headers,...(body.length?{body,duplex:'half'}:{})});const response=await worker.fetch(request,{BUCKET:bucket,INDEX_HUB_API_KEY:indexHubKey});res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));}
  catch(error){console.error(error.message);res.writeHead(500);res.end('Local server error');}
}).listen(port,'127.0.0.1',()=>console.log(`Local: http://127.0.0.1:${port}`));
