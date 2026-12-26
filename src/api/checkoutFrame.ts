import {SessionApi} from './session.ts';

const landing = 'https://heymroya.com';

// Only a top-level checkout on our landing can request a single code. Never
// post the application session, CSRF token or profile across origins.
async function onRequest(event: MessageEvent) {
  if (event.origin !== landing || event.source !== window.parent) return;
  const {type, challenge} = event.data ?? {};
  if (type !== 'mroya:checkout' || typeof challenge !== 'string' || !/^[a-f0-9]{64}$/.test(challenge)) return;
  window.removeEventListener('message', onRequest);
  const controller = new AbortController();
  window.addEventListener('pagehide', () => controller.abort(), {once:true});
  try {
    const code = await new SessionApi().checkoutCode(challenge, controller.signal);
    window.parent.postMessage({type:'mroya:checkout-result', challenge, code}, landing);
  } catch {
    window.parent.postMessage({type:'mroya:checkout-result', challenge, error:true}, landing);
  }
}

if (window.parent !== window && window.parent === window.top) {
  window.addEventListener('message', onRequest);
}
