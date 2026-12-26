import {ApiError} from './errors.ts';

// Shared by the workspace and the small checkout document. The latter should
// never need to boot React, load a user profile or open the workspace.
export class SessionApi {
  protected token='';
  private csrfPending:Promise<void>|null=null;
  protected fetcher:typeof fetch;
  constructor(fetcher:typeof fetch=(input,init)=>globalThis.fetch(input,init)) {this.fetcher=fetcher;}
  protected async check(response:Response):Promise<void> {
    if(response.ok)return;
    const body=await response.json().catch(()=>({}));
    if(response.status===401||response.status===403)this.token='';
    const fields=body?.error?.fields;
    throw new ApiError(response.status,typeof body?.error?.code==='string'?body.error.code:'http_error',typeof body?.error?.message==='string'?body.error.message:`HTTP ${response.status}`,
      fields && typeof fields==='object' && !Array.isArray(fields) ? fields : undefined);
  }
  protected async json<T>(path:string,body?:unknown,signal?:AbortSignal,method:'POST'|'PATCH'|'DELETE'='POST',acceptStatus?:(status:number)=>void):Promise<T> {
    if(body!==undefined&&!this.token)await this.csrf(signal);
    const response=await this.fetcher('/api/v1/'+path,{method:body===undefined?'GET':method,credentials:'same-origin',cache:'no-store',redirect:'error',signal,
      headers:body===undefined?{Accept:'application/json'}:{Accept:'application/json','Content-Type':'application/json','X-CSRFToken':this.token},body:body===undefined?undefined:JSON.stringify(body)});
    await this.check(response);
    acceptStatus?.(response.status);
    if(!response.headers.get('Content-Type')?.includes('application/json'))throw new ApiError(502,'invalid_response','Expected API JSON, received a different response');
    try{return await response.json() as T;}catch(error){if(signal?.aborted||(error instanceof Error&&error.name==='AbortError'))throw error;throw new ApiError(502,'invalid_response','Invalid API JSON');}
  }
  async csrf(signal?:AbortSignal):Promise<string> {
    if(this.csrfPending){await this.csrfPending;return this.token;}
    this.csrfPending=(async()=>{const data=await this.json<{csrf_token:string}>('auth/csrf/',undefined,signal);if(typeof data.csrf_token!=='string'||!data.csrf_token)throw new ApiError(502,'invalid_response','Missing CSRF token');this.token=data.csrf_token;})();
    try{await this.csrfPending;return this.token;}finally{this.csrfPending=null;}
  }

  async checkoutCode(challenge:string, signal?:AbortSignal):Promise<string|null> {
    if (!/^[a-f0-9]{64}$/.test(challenge)) throw new Error('Invalid checkout challenge');
    try {
      const result = await this.json<{checkoutUrl:unknown}>('billing/lava/start/', {challenge}, signal);
      const code = typeof result?.checkoutUrl === 'string'
        && /^https:\/\/heymroya\.com\/premium-lava#checkout=([a-f0-9]{64})$/.exec(result.checkoutUrl);
      if (!code) throw new ApiError(502,'invalid_response','Invalid checkout response');
      return code[1];
    } catch (error) {
      if (error instanceof ApiError && error.status === 401 && error.code === 'authentication_required') return null;
      throw error;
    }
  }
}
