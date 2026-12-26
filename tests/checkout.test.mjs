import test from 'node:test';
import assert from 'node:assert/strict';
import {SessionApi} from '../src/api/session.ts';
import {checkoutEntry, checkoutDestination, rememberCheckoutLogin, takeCheckoutLogin} from '../src/utils/checkoutEntry.ts';

const challenge='b'.repeat(64), code='a'.repeat(64);
const prefix='https://heymroya.com/premium-lava#checkout=';
const json=(data,status=200)=>Response.json(data,{status});

test('one-time checkout codes use the shared same-origin session and never expose the CSRF token',async()=>{
  const requests=[];
  const api=new SessionApi(async(url,init)=>{
    requests.push(url);
    assert.equal(init.credentials,'same-origin');
    assert.equal(init.redirect,'error');
    assert.equal(init.cache,'no-store');
    if(url.endsWith('/csrf/'))return json({csrf_token:'test-csrf'});
    assert.equal(init.method,'POST');
    assert.deepEqual(JSON.parse(init.body),{challenge});
    assert.equal(init.headers['X-CSRFToken'],'test-csrf');
    return json({checkoutUrl:prefix+code});
  });
  await assert.rejects(api.checkoutCode('bad'));
  assert.equal(await api.checkoutCode(challenge),code);
  assert.deepEqual(requests,['/api/v1/auth/csrf/','/api/v1/billing/lava/start/']);
});

test('only an explicit authentication-required response identifies a guest',async()=>{
  const issue=(reply)=>new SessionApi(async url=>url.endsWith('csrf/')?json({csrf_token:'csrf'}):reply).checkoutCode(challenge);
  assert.equal(await issue(json({error:{code:'authentication_required'}},401)),null);
  await assert.rejects(issue(json({error:{code:'checkout_unavailable'}},503)));
  for(const checkoutUrl of [prefix+'bad',prefix+code+'?extra=1',prefix.replace('heymroya.com','example.org')+code]){
    await assert.rejects(issue(json({checkoutUrl})));
  }
});

test('switching accounts must be explicit, returns are limited to the two checkout pages',t=>{
  const url=path=>new URL(path,'https://app.heymroya.com');
  assert.deepEqual(checkoutEntry(url('/checkout/switch?lang=ru')),{language:'ru',switchAccount:true});
  assert.deepEqual(checkoutEntry(url('/checkout/login?lang=en')),{language:'en',switchAccount:false});
  assert.equal(checkoutEntry(url('/checkout/switch?lang=es')),null);
  assert.equal(checkoutEntry(url('/?lang=ru')),null);
  assert.equal(checkoutDestination('ru'),'https://heymroya.com/ru/checkout');
  assert.equal(checkoutDestination('en'),'https://heymroya.com/checkout');
  const storage=new Map();
  globalThis.sessionStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  t.after(()=>delete globalThis.sessionStorage);
  rememberCheckoutLogin('ru');
  assert.deepEqual(takeCheckoutLogin(url('/')),{language:'ru',switchAccount:false});
  assert.equal(takeCheckoutLogin(url('/')),null);
  rememberCheckoutLogin('en');
  assert.equal(takeCheckoutLogin(url('/?calendar_google=ok')),null);
  rememberCheckoutLogin('ru');
  t.mock.method(Date,'now',()=>Number.MAX_SAFE_INTEGER);
  assert.equal(takeCheckoutLogin(url('/')),null);
});
