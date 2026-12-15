import {readFile,mkdir,rm} from 'node:fs/promises';
import {build} from 'esbuild';
const root=new URL('../',import.meta.url);
await rm(new URL('dist',root),{recursive:true,force:true});
await mkdir(new URL('dist/server',root),{recursive:true});
const files={'index.html':'text/html; charset=utf-8','styles.css':'text/css; charset=utf-8','app.mjs':'application/javascript; charset=utf-8','lib.mjs':'application/javascript; charset=utf-8','dividends.mjs':'application/javascript; charset=utf-8','cache.mjs':'application/javascript; charset=utf-8','favicon.svg':'image/svg+xml','data/valuations.json':'application/json; charset=utf-8'};
const assets=Object.fromEntries(await Promise.all(Object.entries(files).map(async([file,type])=>['/'+file,{type,body:await readFile(new URL('web/'+file,root),'utf8')}])));
await build({entryPoints:[new URL('worker/index.mjs',root).pathname],outfile:new URL('dist/server/index.js',root).pathname,bundle:true,format:'esm',platform:'neutral',target:'es2024',conditions:['workerd','worker','browser'],mainFields:['module','main'],minify:true,external:['node:module','node:fs','node:fs/promises','node:path','node:url','node:util','node:stream','node:crypto'],plugins:[{name:'site-assets',setup(builder){builder.onResolve({filter:/^site-assets$/},()=>({path:'assets',namespace:'site-assets'}));builder.onLoad({filter:/.*/,namespace:'site-assets'},()=>({contents:'export default '+JSON.stringify(assets),loader:'js'}));}}]});
console.log('Built Worker with embedded website at dist/server/index.js');

