import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceFetch,SourceError,sourceFailure} from '../worker/source-fetch.mjs';

test('outbound requests use Workers-compatible redirect handling',async()=>{
  const response=await sourceFetch('https://example.com',{headers:{Authorization:'Bearer test'}},async(url,options)=>{
    if(options.redirect==='error')throw new TypeError('Invalid redirect value');
    assert.equal(options.redirect,'manual');return new Response('ok');
  });
  assert.equal(await response.text(),'ok');
});
test('redirects are rejected without another request or forwarding credentials',async()=>{
  let calls=0;
  await assert.rejects(()=>sourceFetch('https://example.com',{},async()=>{
    calls++;return new Response(null,{status:302,headers:{Location:'https://other.example'}});
  }),error=>error instanceof SourceError&&error.code==='REDIRECT');
  assert.equal(calls,1);
});
test('safe diagnostics distinguish missing credentials, HTTP failures and timeouts',async()=>{
  await assert.rejects(()=>sourceFetch('https://example.com',{},async()=>new Response('',{status:403})),error=>error.code==='HTTP'&&error.status===403);
  await assert.rejects(()=>sourceFetch('https://example.com',{},async()=>{throw new DOMException('timeout','TimeoutError');}),error=>error.code==='TIMEOUT');
  const previous=console.error;const logs=[];console.error=(...args)=>logs.push(args.join(' '));
  try{
    assert.match(sourceFailure(new SourceError('MISSING_KEY'),'index-hub','930914'),/未配置授权/);
    const text=sourceFailure(new Error('sensitive-token-in-exception'),'index-hub','930914');
    assert.doesNotMatch(text+logs.join(''),/sensitive-token/);
  }finally{console.error=previous;}
});
