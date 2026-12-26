import test from 'node:test';
import assert from 'node:assert/strict';
import {MroyaApi} from '../src/api/client.ts';
import {ApiError,StreamInterruptedError,readAndClearAuthError,GOOGLE_AUTH_ERRORS} from '../src/api/errors.ts';
import {createLiveSource} from '../src/providers/liveSource.ts';
import {createDesignSource} from '../src/demo/source.ts';
import {isProductionHost} from '../src/providers/mode.ts';
import {designScenario} from '../src/demo/scenarios.ts';
import {readChatStream} from '../src/api/sse.ts';
const user={id:3,username:'test',email:'',first_name:'Test',last_name:'',timezone:'UTC',nickname:'',preferences:{theme:'system' as const}};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
const uuid='00000000-0000-4000-8000-000000000001';
function fakeFetch(fn:(url:string,init:RequestInit)=>Response|Promise<Response>):typeof fetch{return ((url,init={})=>Promise.resolve(fn(String(url),init))) as typeof fetch;}
test('memory export uses the authenticated same-origin API and rejects malformed documents',async()=>{
 const document={format:'mroya-personal-memory',version:2,baseline:'signed',memory:{objects:[],statements:[]}};
 const api=new MroyaApi(fakeFetch((url,init)=>{assert.equal(url,'/api/v1/me/memory/export/');assert.equal(init.credentials,'same-origin');assert.equal(init.cache,'no-store');return json(document);}));
 assert.deepEqual(await createLiveSource(api).exportMemory?.(),document);
 await assert.rejects(new MroyaApi(fakeFetch(()=>json({format:'wrong'}))).exportMemory(),(e:unknown)=>e instanceof ApiError&&e.code==='invalid_response');
});
test('memory validation sends the original file bytes through the CSRF protected API',async()=>{
 const original='{"format":"mroya-personal-memory", "version":2}';let writes=0;
 const api=new MroyaApi(fakeFetch((url,init)=>{
  if(url.endsWith('auth/csrf/'))return json({csrf_token:'test-csrf'});
  assert.equal(url,'/api/v1/me/memory/validate/');assert.equal(init.body,original);
  assert.equal((init.headers as Record<string,string>)['X-CSRFToken'],'test-csrf');writes++;
  return json({valid:true,import_available:false});
 }));
 await api.validateMemory(original);assert.equal(writes,1);
});
test('memory import reports pending search and supports retry and restore without replay',async()=>{
 let imports=0;const backup='00000000-0000-4000-8000-000000000002';
 const api=new MroyaApi(fakeFetch((url,init)=>{
  if(url.endsWith('auth/csrf/'))return json({csrf_token:'test-csrf'});
  if(url.endsWith('memory/import/')){imports++;assert.equal(init.body,'{}');return json({canonical_saved:true,search_ready:false,backup_uuid:backup},202);}
  if(url.endsWith('memory/rebuild/'))return json({search_ready:true});
  if(url.endsWith(`/backups/${backup}/restore/`))return json({restored:true,search_ready:false},202);
  throw new Error('Unexpected request');
 }));
 assert.deepEqual(await api.importMemory('{}'),{searchReady:false,backupId:backup});
 await api.retryMemoryRebuild();
 assert.deepEqual(await api.restoreMemory(backup),{searchReady:false});
 assert.equal(imports,1);
});
function stream(bytes:Uint8Array[],type='text/event-stream') {return new Response(new ReadableStream({start(c){for(const b of bytes)c.enqueue(b);c.close();}}),{headers:{'Content-Type':type,'X-Chat-Turn-ID':uuid}});}
const bytes=(text:string)=>new TextEncoder().encode(text);
test('same-origin session POSTs use CSRF rotated after login and logout',async()=>{
 const calls:{url:string;init:RequestInit}[]=[];
 const api=new MroyaApi(fakeFetch((url,init)=>{calls.push({url,init});if(url.endsWith('csrf/'))return json({csrf_token:'initial'});if(url.endsWith('login/'))return json({user,csrf_token:'rotated'});if(url.endsWith('logout/'))return json({status:'logged_out',csrf_token:'logout-token'});return json({state:'completed',turn_id:uuid,content:'done'});}));
 assert.deepEqual(await api.login('test','fictional-password'),user);await api.send('hello',uuid,()=>{});await api.logout();
 assert.equal((calls[1].init.headers as Record<string,string>)['X-CSRFToken'],'initial');assert.equal((calls[2].init.headers as Record<string,string>)['X-CSRFToken'],'rotated');
 for(const call of calls){assert.ok(call.url.startsWith('/api/v1/'));assert.equal(call.init.credentials,'same-origin');assert.equal(call.init.cache,'no-store');assert.equal(call.init.redirect,'error');}
});
test('401 becomes guest, 503 remains an error without mock fallback',async()=>{
 assert.deepEqual(await createLiveSource(new MroyaApi(fakeFetch(()=>json({error:{code:'authentication_required',message:'Sign in'}},401)))).session(),{status:'guest'});
 await assert.rejects(createLiveSource(new MroyaApi(fakeFetch(()=>json({error:{code:'unavailable',message:'Unavailable'}},503)))).session(),(e:unknown)=>e instanceof ApiError&&e.status===503);
});
test('CSRF failure never automatically repeats a write',async()=>{
 let writes=0;const api=new MroyaApi(fakeFetch((url)=>url.endsWith('csrf/')?json({csrf_token:'token'}):(writes++,json({error:{code:'csrf_failed',message:'Forbidden'}},403))));
 await assert.rejects(api.login('test','fake'),(e:unknown)=>e instanceof ApiError&&e.code==='csrf_failed');assert.equal(writes,1);
});
test('history pagination and canonical memory query preserve actual contract',async()=>{
 const urls:string[]=[];const api=new MroyaApi(fakeFetch(url=>{urls.push(url);return json(url.includes('memories/')?{memories:[{uuid:'record',provenance:{revision:2}}],total:1}:{conversation_id:'real',messages:[],next_before:10});}));
 assert.equal((await api.history(12)).next_before,10);const memory=await api.memories({state:'history',q:'a & b',limit:3});assert.deepEqual(memory.memories[0].provenance,{revision:2});assert.equal(urls[0],'/api/v1/chat/messages/?before=12');assert.ok(urls[1].includes('q=a+%26+b'));
});
test('HTML masquerading as API JSON is rejected',async()=>{const api=new MroyaApi(fakeFetch(()=>new Response('<html/>',{headers:{'Content-Type':'text/html'}})));await assert.rejects(api.me(),(e:unknown)=>e instanceof ApiError&&e.code==='invalid_response');});
test('split UTF8 and CRLF SSE chunks, comments and multiline JSON',async()=>{
 const text=': heartbeat\r\n\r\nevent: delta\r\ndata: {"text":\r\ndata: "Привет"}\r\n\r\nevent: done\r\ndata: {}\r\n\r\n';const encoded=bytes(text),events:string[]=[];
 await readChatStream(stream(Array.from(encoded,b=>new Uint8Array([b]))).body!,e=>events.push(e.event));assert.deepEqual(events,['delta','done']);
});
test('SSE EOF without terminal event is interrupted, not successful',async()=>{await assert.rejects(readChatStream(stream([bytes('event: delta\ndata: {"text":"partial"}\n\n')]).body!,()=>{}),StreamInterruptedError);});
test('SSE error throws and reader is released',async()=>{const response=stream([bytes('event: error\ndata: {"message":"Failed"}\n\n')]);let seen=false;await assert.rejects(readChatStream(response.body!,e=>{seen=e.event==='error';}),ApiError);assert.ok(seen);assert.equal(response.body!.locked,false);});
test('send supports replay and retains supplied UUID, timezone and AbortSignal',async()=>{
 const abort=new AbortController();let request:RequestInit={};const api=new MroyaApi(fakeFetch((url,init)=>{if(url.endsWith('csrf/'))return json({csrf_token:'x'});request=init;return json({state:'completed',turn_id:uuid,assistant_message_id:'message',content:'Persisted'});}));
 const events:string[]=[];await api.send('hello',uuid,e=>events.push(e.event),{signal:abort.signal,retry:true,timezone:'UTC'});assert.deepEqual(events,['replay']);assert.equal(request.signal,abort.signal);assert.deepEqual(JSON.parse(request.body as string),{content:'hello',submission_id:uuid,retry:true,timezone:'UTC'});
});
test('design data source makes zero network requests without Django',async()=>{
 const original=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw new Error('Network forbidden');};try{const source=createDesignSource();await source.session();await source.login('fake','fake');await source.history();await source.memories();await source.map();await source.capabilities();await source.logout();assert.equal(calls,0);}finally{globalThis.fetch=original;}
});
test('production host blocks accidental design bundle; preview scenario flags are local to design',()=>{
 assert.ok(isProductionHost('app.heymroya.com'));assert.ok(isProductionHost('APP.HEYМROYA.COM'.replace('М','M')));assert.ok(!isProductionHost('localhost'));assert.equal(designScenario('?scenario=guest'),'guest');assert.equal(designScenario('?scenario=arbitrary'),'filled');
 // Live source construction accepts no location/query/storage mode switch at all.
 assert.equal(createLiveSource(new MroyaApi(fakeFetch(()=>json({user})))).kind,'live');
});


test('default transport calls browser fetch with its global receiver',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async function(this:unknown){assert.equal(this,globalThis);return new Response(JSON.stringify({user:{id:1,username:'real',email:'',first_name:'',last_name:'',timezone:'UTC',nickname:'',preferences:{theme:'system'}}}),{headers:{'Content-Type':'application/json'}});};
 try{assert.equal((await new MroyaApi().me()).user.username,'real');}finally{globalThis.fetch=original;}
});


test('malformed successful session cannot become an authenticated user',async()=>{
 await assert.rejects(createLiveSource(new MroyaApi(fakeFetch(()=>json({user:{username:'invalid'}})))).session(),(e:unknown)=>e instanceof ApiError&&e.code==='invalid_response');
});

test('unknown roles do not break sessions or grant privileged access',async()=>{
 for(const role of [undefined,'future-role',null,'admin']){
  const api=new MroyaApi(fakeFetch(()=>json({user:{...user,role}})));
  assert.equal((await api.me()).user.role,role===undefined?undefined:role==='admin'?'admin':'free');
 }
});

test('an unset backend language is accepted and can be initialized conditionally',async()=>{
 const calls:{url:string;init:RequestInit}[]=[];
 const unset={...user,preferences:{theme:'system' as const,language:''}};
 const api=new MroyaApi(fakeFetch((url,init)=>{calls.push({url,init});if(url.endsWith('csrf/'))return json({csrf_token:'token'});return json({user:url.endsWith('preferences/')?{...unset,preferences:{...unset.preferences,language:'ru'}}:unset});}));
 assert.equal((await api.me()).user.preferences.language,'');
 const saved=await api.savePreferences({language:'ru',language_only_if_unset:true});
 assert.equal(saved.preferences.language,'ru');
 assert.deepEqual(JSON.parse(calls.at(-1)!.init.body as string),{language:'ru',language_only_if_unset:true});
});

test('startGoogleAuth verifies capabilities, gets CSRF and submits HTML form', async () => {
  const calls: string[] = [];
  const api = new MroyaApi(fakeFetch((url) => {
    calls.push(url);
    if (url.endsWith('capabilities/')) return json({ api_version: 'v1', chat: true, memory_read: true, memory_mutations_via_chat: true, memory_mutations_rest: false, calendar_rest: false, connections_rest: false, reminders: false, local_recurrence: false, sse_token_streaming: false, google_oauth: true });
    if (url.endsWith('csrf/')) return json({ csrf_token: 'google-csrf-token' });
    return json({});
  }));

  let submitted = false;
  let formAction = '';
  let formMethod = '';
  let tokenValue = '';
  const fakeForm = {
    method: '',
    action: '',
    style: { display: '' },
    appendChild(child: Record<string, string>) {
      if (child.name === 'csrfmiddlewaretoken') tokenValue = child.value;
    },
    submit() {
      submitted = true;
      formAction = this.action;
      formMethod = this.method;
    }
  };
  const fakeDoc = {
    createElement(tag: string) {
      if (tag === 'form') return fakeForm;
      if (tag === 'input') return { type: '', name: '', value: '' };
      return {};
    },
    body: { appendChild() {} }
  };
  const originalDoc = (globalThis as unknown as Record<string, unknown>).document;
  (globalThis as unknown as Record<string, unknown>).document = fakeDoc;
  try {
    await api.startGoogleAuth();
    assert.ok(submitted);
    assert.equal(formAction, '/api/v1/auth/google/start/');
    assert.equal(formMethod, 'POST');
    assert.equal(tokenValue, 'google-csrf-token');
    assert.ok(calls.some(u => u.endsWith('capabilities/')));
    assert.ok(calls.some(u => u.endsWith('csrf/')));
  } finally {
    (globalThis as unknown as Record<string, unknown>).document = originalDoc;
  }
});

test('startGoogleAuth rejects when google_oauth capability is absent', async () => {
  const api = new MroyaApi(fakeFetch((url) => {
    if (url.endsWith('capabilities/')) return json({ api_version: 'v1', chat: true, memory_read: true, memory_mutations_via_chat: true, memory_mutations_rest: false, calendar_rest: false, connections_rest: false, reminders: false, local_recurrence: false, sse_token_streaming: false, google_oauth: false });
    return json({});
  }));
  await assert.rejects(api.startGoogleAuth(), (e: unknown) => e instanceof ApiError && e.code === 'oauth_unavailable');
});

test('readAndClearAuthError formats documented auth errors and cleans URL', () => {
  const originalWindow = (globalThis as unknown as Record<string, unknown>).window;
  let replacedUrl = '';
  (globalThis as unknown as Record<string, unknown>).window = {
    location: {
      search: '?auth_error=google_cancelled&other=1',
      pathname: '/',
      hash: '',
    },
    history: {
      state: null,
      replaceState(_state: unknown, _title: string, url: string) {
        replacedUrl = url;
      }
    }
  };
  try {
    const msg = readAndClearAuthError();
    assert.equal(msg, GOOGLE_AUTH_ERRORS.google_cancelled);
    assert.equal(replacedUrl, '/?other=1');
  } finally {
    (globalThis as unknown as Record<string, unknown>).window = originalWindow;
  }
});

test('all documented OAuth errors are consumed once, preserve URL context and ignore unknown codes', () => {
 const original=(globalThis as unknown as Record<string,unknown>).window;
 try {
  for(const code of [...Object.keys(GOOGLE_AUTH_ERRORS),'unknown','constructor','toString','__proto__']){
   const location={search:'?auth_error='+code+'&scenario=guest&other=1',pathname:'/workspace',hash:'#memory'};
   const history={state:{preserved:true},replaceState(state:unknown,_title:string,url:string){
    assert.deepEqual(state,{preserved:true});assert.equal(url,'/workspace?scenario=guest&other=1#memory');location.search='?scenario=guest&other=1';
   }};
   (globalThis as unknown as Record<string,unknown>).window={location,history};
   assert.equal(readAndClearAuthError(),Object.hasOwn(GOOGLE_AUTH_ERRORS,code)?GOOGLE_AUTH_ERRORS[code]:null);
   assert.equal(readAndClearAuthError(),null);
  }
 }finally{(globalThis as unknown as Record<string,unknown>).window=original;}
});
test('Google capability must be explicitly true; unavailable and failed CSRF never start OAuth',async()=>{
 for(const flag of [undefined,false,'true',1]){
  let calls=0;
  const api=new MroyaApi(fakeFetch(url=>{calls++;assert.ok(url.endsWith('capabilities/'));return json({google_oauth:flag});}));
  await assert.rejects(api.startGoogleAuth(),(e:unknown)=>e instanceof ApiError&&e.code==='oauth_unavailable');assert.equal(calls,1);
 }
 let calls=0;
 const failed=new MroyaApi(fakeFetch(url=>{calls++;return url.endsWith('capabilities/')?json({google_oauth:true}):json({error:{code:'unavailable'}},503);}));
 await assert.rejects(failed.startGoogleAuth(),ApiError);assert.equal(calls,2);
});
test('Design Google action cannot use the live OAuth transport',async()=>{
 const original=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error('No production requests in Design Mode');};
 try{await assert.rejects(createDesignSource().startGoogleAuth!(),/Design Mode/);assert.equal(calls,0);}finally{globalThis.fetch=original;}
});

test('preferences PATCH uses CSRF and accepts independent fields from same-origin API',async()=>{
 const updated={...user,nickname:'Alex',preferences:{theme:'dark' as const}};
 const calls:{url:string;init:RequestInit}[]=[];
 const api=new MroyaApi(fakeFetch((url,init)=>{calls.push({url,init});return url.endsWith('csrf/')?json({csrf_token:'csrf-for-patch'}):json({user:updated});}));
 assert.deepEqual(await api.savePreferences({nickname:'Alex',theme:'dark'}),updated);
 assert.equal(calls[1].url,'/api/v1/me/preferences/');
 assert.equal(calls[1].init.method,'PATCH');
 assert.equal(calls[1].init.credentials,'same-origin');
 assert.equal((calls[1].init.headers as Record<string,string>)['X-CSRFToken'],'csrf-for-patch');
 assert.deepEqual(JSON.parse(calls[1].init.body as string),{nickname:'Alex',theme:'dark'});
});
test('preferences language patch uses the existing preferences endpoint and validates confirmation',async()=>{
 const confirmed={...user,preferences:{theme:'system' as const,language:'ru' as const}};
 const calls:{url:string;init:RequestInit}[]=[];
 const api=new MroyaApi(fakeFetch((url,init)=>{calls.push({url,init});return url.endsWith('csrf/')?json({csrf_token:'language-csrf'}):json({user:confirmed});}));
 assert.deepEqual(await api.savePreferences({language:'ru'}),confirmed);
 assert.equal(calls[1].url,'/api/v1/me/preferences/');
 assert.deepEqual(JSON.parse(calls[1].init.body as string),{language:'ru'});
 await assert.rejects(api.savePreferences({language:'fr' as 'en'}),/Invalid interface language/);
});

test('language initialization permits a saved backend choice to win conditional PATCH',async()=>{
 const saved={...user,preferences:{theme:'system' as const,language:'ru' as const}};
 const api=new MroyaApi(fakeFetch(url=>url.endsWith('csrf/')?json({csrf_token:'language-csrf'}):json({user:saved})));
 assert.deepEqual(await api.savePreferences({language:'en',language_only_if_unset:true}),saved);
});
test('preferences invalid shape exposes validation fields without retry',async()=>{
 let writes=0;
 const api=new MroyaApi(fakeFetch(url=>url.endsWith('csrf/')?json({csrf_token:'test'}):(writes++,json({error:{code:'invalid_preferences',message:'Invalid',fields:{nickname:[{code:'invalid',message:'Cannot save'}]}}},400))));
 await assert.rejects(api.savePreferences({nickname:'test'}),(error:unknown)=>error instanceof ApiError&&error.status===400&&Array.isArray(error.fields?.nickname));
 assert.equal(writes,1);
});

test('preferences empty no-op is allowed, malformed users cannot authenticate',async()=>{
 const api=new MroyaApi(fakeFetch(url=>url.endsWith('csrf/')?json({csrf_token:'token'}):json({user})));
 assert.deepEqual(await api.savePreferences({}),user);
 for(const invalid of [{...user,id:NaN},{...user,id:1.5},{...user,nickname:'x'.repeat(81)},{...user,preferences:{theme:'invalid'}},{...user,preferences:[]}]){
  await assert.rejects(new MroyaApi(fakeFetch(()=>json({user:invalid}))).me(),ApiError);
 }
});
test('preferences HTTP/CSRF failures do not automatically replay PATCH',async()=>{
 for(const status of [400,401,403,500]){
  let writes=0;const api=new MroyaApi(fakeFetch(url=>url.endsWith('csrf/')?json({csrf_token:'fresh'}):(writes++,json({error:{code:status===403?'csrf_failed':'failed'}},status))));
  await assert.rejects(api.savePreferences({theme:'dark'}),ApiError);assert.equal(writes,1);
 }
});

test('Telegram uses the existing same-origin session transport, exact POST body, DELETE and AbortSignal',async()=>{
 const calls:{url:string;init:RequestInit}[]=[];
 const signal=new AbortController().signal;
 const status={configured:true,connected:false,bot_username:'MroyaBot'};
 const link={url:'https://t.me/MroyaBot?start=synthetic_test_token',expires_at:'2099-01-01T00:00:00Z'};
 const api=new MroyaApi(fakeFetch((url,init)=>{calls.push({url,init});return json(url.endsWith('csrf/')?{csrf_token:'test-csrf'}:init.method==='DELETE'?{connected:false}:url.endsWith('link/')?link:status);}));
 const source=createLiveSource(api);
 assert.deepEqual(await source.telegramStatus!(signal),status);
 assert.deepEqual(await source.createTelegramLink!(signal),link);
 assert.deepEqual(await source.disconnectTelegram!(signal),{connected:false});
 assert.deepEqual(calls.map(c=>[c.url,c.init.method]),[['/api/v1/me/telegram/','GET'],['/api/v1/auth/csrf/','GET'],['/api/v1/me/telegram/link/','POST'],['/api/v1/me/telegram/','DELETE']]);
 for(const c of calls){assert.equal(c.init.credentials,'same-origin');assert.equal(c.init.cache,'no-store');assert.equal(c.init.redirect,'error');assert.equal(c.init.signal,signal);}
 assert.equal(calls[0].init.body,undefined);assert.equal((calls[0].init.headers as Record<string,string>)['X-CSRFToken'],undefined);
 for(const c of [calls[2],calls[3]]){assert.equal(c.init.body,'{}');assert.equal((c.init.headers as Record<string,string>)['X-CSRFToken'],'test-csrf');}
});
test('Telegram validates every successful DTO, MIME, JSON and safe link host without leaking URLs',async()=>{
 const invoke=async(method:'telegramStatus'|'createTelegramLink'|'disconnectTelegram',body:unknown)=>{
  const api=new MroyaApi(fakeFetch(url=>json(url.endsWith('csrf/')?{csrf_token:'test'}:body)));
  await assert.rejects(api[method](),(e:unknown)=>e instanceof ApiError&&e.code==='invalid_response');
 };
 for(const v of [null,[],{}, {configured:true,connected:'true',bot_username:'bot'},{configured:true,connected:true,bot_username:'bot',telegram_username:null},{configured:true,connected:true,bot_username:'bot',connected_at:'bad'}])await invoke('telegramStatus',v);
 for(const url of ['javascript:alert(1)','https://evil.test/bot?start=synthetic','https://t.me.evil.test/bot?start=x','https://user:pass@t.me/bot?start=x','http://t.me/bot?start=x','https://t.me:444/bot?start=x','https://t.me/bot?start=x#secret','https://t.me/bot','https://t.me/bot?start=x&next=evil'])await invoke('createTelegramLink',{url,expires_at:'2099-01-01T00:00:00Z'});
 await invoke('createTelegramLink',{url:'https://t.me/bot?start=synthetic',expires_at:'bad'});
 for(const v of [null,[],{}, {connected:true},{connected:'false'}])await invoke('disconnectTelegram',v);
 for(const response of [new Response('html',{headers:{'Content-Type':'text/html'}}),new Response('{bad',{headers:{'Content-Type':'application/json'}})]){
  await assert.rejects(new MroyaApi(fakeFetch(()=>response)).telegramStatus(),(e:unknown)=>e instanceof ApiError&&e.code==='invalid_response');
 }
});
test('Telegram backend failures and aborts never automatically replay writes',async()=>{
 for(const method of ['createTelegramLink','disconnectTelegram'] as const)for(const status of [401,403,409,503]){
  let writes=0;const api=new MroyaApi(fakeFetch(url=>url.endsWith('csrf/')?json({csrf_token:'test'}):(writes++,json({error:{code:status===409?'already_linked':'unavailable'}},status))));
  await assert.rejects(api[method](),(e:unknown)=>e instanceof ApiError&&e.status===status);assert.equal(writes,1);
 }
 const abort=new AbortController();abort.abort();
 const api=new MroyaApi(fakeFetch((_url,init)=>{assert.equal(init.signal,abort.signal);throw new DOMException('Aborted','AbortError');}));
 await assert.rejects(api.telegramStatus(abort.signal),{name:'AbortError'});
});

test('Telegram preserves response-body cancellation instead of treating it as invalid JSON',async()=>{
 const response=json({});
 response.json=async()=>{throw new DOMException('Aborted','AbortError');};
 await assert.rejects(new MroyaApi(fakeFetch(()=>response)).telegramStatus(),{name:'AbortError'});
});

test('plan usage accepts only public percentages and a valid reset date', async()=>{
 const resets_at='2026-12-28T00:00:00+00:00';
 const profile=async(ai_usage:unknown)=>(await new MroyaApi(fakeFetch(()=>json({user:{...user,plan:'premium',ai_usage}}))).me()).user;
 const result=await profile({used_percent:37,monthly_used_percent:0,resets_at,spent_usd:2,limit_usd:5});
 assert.equal(result.plan,'premium');
 assert.deepEqual(result.ai_usage,{used_percent:37,monthly_used_percent:0,resets_at});
 for(const value of [undefined,null,{used_percent:101,resets_at},{used_percent:0,resets_at:'invalid'}]){
  assert.equal((await profile(value)).ai_usage,undefined);
 }
});
