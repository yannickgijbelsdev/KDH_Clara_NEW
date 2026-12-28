import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';

/*
 * Koodh staff sign in through Noxdock. On a browser of a colleague (the koodh_staff cookie, set by a sign-in through
 * Noxdock on any Koodh app) the sign-in page goes there by itself, and Noxdock sends them back signed in. That happens
 * once, and not after signing out, so the normal sign-in page stays within reach. noxdock.com only opens on the VPN:
 * never fetch it from here, only go there.
 */
const TRIED = 'noxdock_tried';
const store = {
  get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k) => { try { sessionStorage.setItem(k, '1'); } catch { /* storage unavailable */ } },
  drop: (k) => { try { sessionStorage.removeItem(k); } catch { /* storage unavailable */ } },
};

// The page they opened, before the app sent them to its sign-in page.
let landed = window.location.pathname + window.location.search;
if (/^\/(login)?([/?]|$)/.test(landed)) landed = '';

/** Signed in: the next time the session has run out, the sign-in page may go to Noxdock by itself again. */
export const signedIn = () => store.drop(TRIED);

/** Signed out on purpose: stay on the sign-in page. */
export const signedOut = () => { landed = ''; store.set(TRIED); };

function useNoxdock(api) {
  const [url, setUrl] = useState('');
  const [leaving, setLeaving] = useState(false);

  const go = useCallback((to) => {
    store.set(TRIED);
    setLeaving(true);
    window.location.assign(landed ? `${to}?next=${encodeURIComponent(landed)}` : to);
  }, []);

  const stay = useCallback(() => { window.stop(); setLeaving(false); }, []);

  useEffect(() => {
    let on = true;
    const back = (e) => { if (e.persisted) setLeaving(false); };   // came back with the browser's back button
    window.addEventListener('pageshow', back);
    fetch(`${api}/noxdock/start`).then((r) => (r.ok ? r.json() : {})).then((d) => {
      if (!on || !d.enabled || !d.url) return;
      setUrl(d.url);
      if (/(^|;\s*)koodh_staff=1/.test(document.cookie) && !store.get(TRIED)) go(d.url);
    }).catch(() => {});
    return () => { on = false; window.removeEventListener('pageshow', back); };
  }, [api, go]);

  return { url, leaving, go: () => go(url), stay };
}

/** Under the sign-in form. `who` says for whom it is; everybody else signs in above. */
export default function NoxdockSignIn({ api, who }) {
  const { url, leaving, go, stay } = useNoxdock(api);
  if (!url) return null;
  return (
    <>
      <p className="mt-8 text-center text-[13px] text-zinc-500">
        {who}{' '}
        <button type="button" onClick={go} className="font-medium text-[#5f6ca3] hover:underline" data-testid="noxdock-sign-in">Sign in with Noxdock</button>
      </p>
      {leaving && createPortal((   // on the body: the form around it is animated, which would hold a fixed layer in
        <div className="fixed inset-0 z-50 clara-canvas-bg flex flex-col items-center justify-center gap-4 p-6 text-center" role="status" data-testid="noxdock-leaving">
          <Loader2 className="w-5 h-5 animate-spin text-zinc-500" />
          <p className="text-[14px] text-zinc-500">Signing you in with Noxdock…</p>
          <p className="max-w-[320px] text-[13px] text-zinc-500">Nothing happening? Noxdock only opens on the Koodh VPN.</p>
          <button type="button" onClick={stay} className="text-[13px] font-medium text-[#5f6ca3] hover:underline">Back to the sign-in page</button>
        </div>
      ), document.body)}
    </>
  );
}
