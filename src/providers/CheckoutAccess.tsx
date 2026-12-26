import React, {useEffect} from 'react';
import {BrandMark} from '../components/BrandMark';
import {tr, useLocale} from '../i18n';
import {checkoutDestination, type CheckoutEntry} from '../utils/checkoutEntry';

export function CheckoutAccess({entry, email, onSwitch}: {
  entry: CheckoutEntry;
  email: string;
  onSwitch: () => void;
}) {
  useLocale();
  const destination = checkoutDestination(entry.language);
  useEffect(() => {
    if (!entry.switchAccount) window.location.replace(destination + '#account');
  }, [destination, entry.switchAccount]);
  return <main className="flex min-h-dvh items-center justify-center bg-[var(--mroya-bg)] p-5 text-[var(--mroya-text)]">
    <section className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--mroya-divider)] bg-[var(--mroya-surface)] p-6 shadow-[var(--mroya-shadow-subtle)]">
      <BrandMark size="lg"/>
      {entry.switchAccount ? <>
        <h1 className="text-xl font-semibold">{tr('switchCheckoutAccount',{ns:'auth'})}</h1>
        <p className="break-all font-semibold">{email}</p>
        <p className="text-sm leading-relaxed text-[var(--mroya-text-muted)]">{tr('switchCheckoutNotice',{ns:'auth'})}</p>
        <button type="button" className="min-h-12 w-full rounded-full bg-[var(--mroya-primary)] px-4 py-3 font-semibold text-[var(--mroya-on-primary)]" onClick={onSwitch}>
          {tr('confirmCheckoutSwitch',{ns:'auth'})}
        </button>
      </> : <p role="status">{tr('returningToCheckout',{ns:'auth'})}</p>}
      <a className="flex min-h-11 items-center justify-center text-[var(--mroya-primary)] underline underline-offset-4" href={destination}>
        {tr('backToCheckout',{ns:'auth'})}
      </a>
    </section>
  </main>;
}
