import {supportedLanguage, type AppLanguage} from '../i18n/language.ts';

export type CheckoutEntry = {language: AppLanguage; switchAccount: boolean};
const returnKey = 'mroya.checkout.google-return';

export function checkoutEntry(url: URL): CheckoutEntry | null {
  const language = supportedLanguage(url.searchParams.get('lang'));
  if (!language || !['/checkout/login', '/checkout/switch'].includes(url.pathname)) return null;
  return {language, switchAccount:url.pathname === '/checkout/switch'};
}

export function checkoutDestination(language: AppLanguage) {
  return language === 'ru' ? 'https://heymroya.com/ru/checkout' : 'https://heymroya.com/checkout';
}

// Google returns to the application root. Keep a short-lived language choice
// for this tab, never a redirect URL, account identifier or login token.
export function rememberCheckoutLogin(language?: AppLanguage) {
  try {
    if (language) sessionStorage.setItem(returnKey, JSON.stringify({language, expires:Date.now()+10*60_000}));
    else sessionStorage.removeItem(returnKey);
  } catch { /* Sign-in can still complete when storage is disabled. */ }
}

export function takeCheckoutLogin(url: URL): CheckoutEntry | null {
  try {
    const saved = sessionStorage.getItem(returnKey);
    if (!saved) return null;
    sessionStorage.removeItem(returnKey);
    if (url.pathname !== '/' || url.searchParams.has('calendar_google')) return null;
    const pending = JSON.parse(saved);
    const language = supportedLanguage(pending?.language);
    if (language && Number.isFinite(pending.expires) && pending.expires > Date.now()) {
      return {language, switchAccount:false};
    }
  } catch { /* Ignore unavailable or malformed session storage. */ }
  return null;
}
