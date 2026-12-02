export class SourceError extends Error {
  constructor(code,status=null){super(code);this.name='SourceError';this.code=code;this.status=status;}
}

// Workers versions before fetch_redirect_error support reject redirect:'error'
// before making any network request. Manual mode preserves the same policy:
// do not follow redirects or forward credentials to another destination.
export async function sourceFetch(url,options={},fetcher=fetch) {
  let response;
  try {response=await fetcher(url,{...options,redirect:'manual'});}
  catch(error) {
    if(['TimeoutError','AbortError'].includes(error?.name))throw new SourceError('TIMEOUT');
    if(/Invalid redirect value/.test(error?.message??''))throw new SourceError('RUNTIME_REDIRECT');
    throw new SourceError('NETWORK');
  }
  if(response.status>=300&&response.status<400)throw new SourceError('REDIRECT',response.status);
  if(!response.ok)throw new SourceError('HTTP',response.status);
  return response;
}

export function sourceFailure(error,source,indexCode) {
  const code=error instanceof SourceError?error.code:'FORMAT';
  const status=error instanceof SourceError?error.status:null;
  // Do not log raw exceptions, URLs, headers or response bodies containing keys.
  console.error('Data source update failed',JSON.stringify({source,indexCode,code,status}));
  const descriptions={TIMEOUT:'数据源响应超时',RUNTIME_REDIRECT:'运行环境不支持该请求设置',NETWORK:'无法连接数据源',REDIRECT:'数据源发生未允许的跳转',HTTP:`数据源返回 HTTP ${status}`,FORMAT:'数据格式校验失败',MISSING_KEY:'服务端未配置授权',AUTH:'授权无效或已过期',UPSTREAM:'数据源拒绝请求，请检查额度或服务状态'};
  return descriptions[code]??'数据源暂不可用';
}
