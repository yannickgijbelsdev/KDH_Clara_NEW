import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { format, parseISO } from 'date-fns';
import { toast } from 'sonner';
import { Check, Copy, ExternalLink, Loader2, Wand2 } from 'lucide-react';
import { Input } from '../ui/input';
import { confirmAction } from '../../lib/dialogs';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

function MicrosoftLogo({ className = 'w-5 h-5' }) {
  return (
    <svg viewBox="0 0 23 23" className={className} aria-hidden="true">
      <path fill="#f35325" d="M1 1h10v10H1z" />
      <path fill="#81bc06" d="M12 1h10v10H12z" />
      <path fill="#05a6f0" d="M1 12h10v10H1z" />
      <path fill="#ffba08" d="M12 12h10v10H12z" />
    </svg>
  );
}

/**
 * Microsoft 365 for Clara's email.
 * - default: Clara's own sending mailbox (system admins, Network → Notifications)
 * - personal: per organisation (site) one Microsoft app, set up once by anyone on
 *   the site; then each person signs in with their own account and gets their
 *   Clara mail through their own mailbox.
 */
export default function MicrosoftMailCard({ onChange, personal = false }) {
  const base = `${API}/notifications/${personal ? 'my-graph' : 'graph'}`;
  const [status, setStatus] = useState(null);
  const [waiting, setWaiting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [app, setApp] = useState({ client_id: '', client_secret: '', tenant: '' });
  const [showApp, setShowApp] = useState(false);
  // Automatic app registration: { user_code, verification_uri, setup_id, interval } while waiting.
  const [auto, setAuto] = useState(null);
  const [autoMsg, setAutoMsg] = useState('');
  const pollRef = useRef(null);

  const load = async () => {
    try {
      const { data } = await axios.get(`${base}/status`);
      setStatus(data);
    } catch (e) {
      // Personal: only on a site page (it belongs to that organisation).
      setStatus(personal ? { hidden: true } : { app_ready: false, connected: false });
    }
  };

  useEffect(() => { load(); }, []);

  useEffect(() => {
    const onMessage = (e) => {
      if (e.data?.type !== 'clara-graph-auth') return;
      setWaiting(false);
      if (e.data.ok) {
        toast.success('Microsoft 365 connected. Clara now sends email with it.');
        load();
        onChange?.();
      } else {
        toast.error(e.data.error || 'Sign-in was cancelled');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onChange]);

  const connect = async () => {
    try {
      const { data } = await axios.get(`${base}/connect-url`);
      setWaiting(true);
      const win = window.open(data.url, 'clara-microsoft', 'width=520,height=700');
      const timer = setInterval(() => {
        if (!win || win.closed) { clearInterval(timer); setWaiting(false); }
      }, 800);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not start the sign-in');
    }
  };

  const disconnect = async () => {
    const ok = await confirmAction({
      title: 'Disconnect Microsoft 365?',
      description: personal
        ? 'Your Clara emails go out the usual way again (if Clara has a mailbox set up).'
        : 'Clara then sends no email, except to people who signed in with their own Microsoft 365.',
      confirmLabel: 'Disconnect',
      tone: 'danger',
    });
    if (!ok) return;
    await axios.post(`${base}/disconnect`);
    load();
    onChange?.();
  };

  const sendTest = async () => {
    setTesting(true);
    try {
      const { data } = await axios.post(`${base}/test`, {});
      toast.success(data.message);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Test failed');
    } finally {
      setTesting(false);
    }
  };

  const saveApp = async () => {
    try {
      await axios.put(`${base}/app`, app);
      toast.success('Saved');
      setShowApp(false);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not save');
    }
  };

  const stopPolling = () => { clearTimeout(pollRef.current); pollRef.current = null; };
  useEffect(() => stopPolling, []);

  const startAuto = async () => {
    setAutoMsg('');
    try {
      const { data } = await axios.post(`${base}/auto-setup`);
      setAuto(data);
      setShowApp(false);
      window.open(data.verification_uri, 'clara-devicelogin', 'width=520,height=700');
      const poll = async () => {
        try {
          const { data: r } = await axios.post(`${base}/auto-setup/${data.setup_id}/poll`);
          if (r.status === 'pending') { pollRef.current = setTimeout(poll, (data.interval || 5) * 1000); return; }
          setAuto(null);
          if (r.status === 'done') {
            toast.success(r.message || (r.repaired ? 'Microsoft app fixed' : 'App created in Microsoft Entra'));
            setAutoMsg(r.consent_granted ? '' : 'Approve the permissions once when you sign in with Microsoft.');
            load();
            onChange?.();
          } else {
            toast.error(r.message || 'Could not create the app');
            setAutoMsg(r.message || '');
          }
        } catch (e) {
          pollRef.current = setTimeout(poll, 8000);
        }
      };
      pollRef.current = setTimeout(poll, (data.interval || 5) * 1000);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not reach Microsoft');
    }
  };

  const cancelAuto = () => { stopPolling(); setAuto(null); };

  if (status?.hidden) return null;
  if (!status) {
    return <div className="rounded-[24px] border border-zinc-200 p-5 h-28 flex items-center justify-center text-zinc-400"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  }

  return (
    <div className="rounded-[24px] border border-zinc-200 bg-white p-5" data-testid="graph-mail-card">
      <div className="flex items-start gap-4">
        <div className="w-11 h-11 rounded-2xl bg-zinc-50 border border-zinc-200 flex items-center justify-center shrink-0">
          <MicrosoftLogo />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-zinc-900">Microsoft 365{personal && status.site?.name ? <span className="font-normal text-zinc-400"> · {status.site.name}</span> : null}</h3>
            {status.connected && <span className="text-[11px] px-2 py-0.5 rounded-full border bg-emerald-50 text-emerald-700 border-emerald-200">In use</span>}
          </div>
          {status.connected ? (
            <p className="text-xs text-zinc-500 mt-0.5 truncate">
              {personal ? 'Your Clara emails come through ' : 'Sending as '}<span className="text-zinc-900">{status.account}</span>
              {status.connected_at && ` · connected ${format(parseISO(status.connected_at), 'd MMM yyyy')}`}
            </p>
          ) : (
            <p className="text-xs text-zinc-500 mt-0.5">
              {!personal
                ? 'Sign in with the mailbox Clara should send from, for example noreply@yourdomain. No passwords or server settings needed.'
                : status.app_ready
                  ? `${status.site?.name || 'Your organisation'} uses Microsoft 365${status.app_set_up_by ? ` (set up by ${status.app_set_up_by})` : ''}. Sign in with your own Microsoft account to get your Clara emails in your mailbox.`
                  : `Microsoft 365 isn't set up for ${status.site?.name || 'this site'} yet. Set it up once for everyone on the site; after that each person just signs in.`}
            </p>
          )}
          {status.last_error && (
            <p className="text-xs text-rose-600 mt-1">Last attempt failed: {status.last_error}. Connecting again usually fixes it.</p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 mt-4">
        {status.connected ? (
          <>
            <button type="button" onClick={sendTest} disabled={testing} className="inline-flex items-center gap-2 h-9 px-4 rounded-full border border-zinc-200 text-sm text-zinc-700 hover:bg-zinc-50 disabled:opacity-50">
              {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Send me a test
            </button>
            <button type="button" onClick={connect} className="h-9 px-4 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Use another account</button>
            <button type="button" onClick={disconnect} className="h-9 px-4 rounded-full text-sm text-zinc-500 hover:text-rose-600 hover:bg-zinc-100 ml-auto">Disconnect</button>
          </>
        ) : status.app_ready ? (
          <button
            type="button"
            onClick={connect}
            disabled={waiting}
            className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-zinc-900 text-white text-sm font-medium disabled:opacity-60"
            data-testid="graph-connect-btn"
          >
            {waiting ? <Loader2 className="w-4 h-4 animate-spin" /> : <MicrosoftLogo className="w-4 h-4" />}
            {waiting ? 'Waiting for Microsoft…' : 'Sign in with Microsoft'}
          </button>
        ) : (
          !auto && (!personal || status.can_manage_app) && (
            <>
              <button
                type="button"
                onClick={startAuto}
                className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-zinc-900 text-white text-sm font-medium"
                data-testid="graph-auto-setup-btn"
              >
                <Wand2 className="w-4 h-4" /> Create the Microsoft app for me
              </button>
              <button type="button" onClick={() => setShowApp((v) => !v)} className="h-9 px-4 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">
                {showApp ? 'Hide manual setup' : 'Enter it by hand'}
              </button>
            </>
          )
        )}
      </div>

      {status.app_ready && !status.connected && status.app_auto && !status.app_needs_fix && (
        <p className="mt-2 text-xs text-zinc-500">The Microsoft app was created automatically. Now sign in with the mailbox Clara should send from.</p>
      )}
      {status.app_needs_fix && !auto && (!personal || status.can_manage_app) && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3" data-testid="graph-app-needs-fix">
          <p className="min-w-0 flex-1 text-xs text-amber-800">
            The Microsoft app Clara created has an outdated reply address, so Microsoft refuses the sign-in (AADSTS500117). Sign in once more as administrator and Clara fixes it — no new app needed.
          </p>
          <button type="button" onClick={startAuto} className="h-9 px-4 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium" data-testid="graph-fix-app-btn">
            Fix the Microsoft app
          </button>
        </div>
      )}
      {autoMsg && <p className="mt-2 text-xs text-amber-700">{autoMsg}</p>}

      {auto && (
        <div className="mt-4 rounded-2xl bg-zinc-50 p-4" data-testid="graph-auto-setup">
          <p className="text-[13px] text-zinc-700">
            Sign in at Microsoft as a <span className="font-medium">Global or Application Administrator</span> and enter this code. Clara then creates the app, the secret and the permissions by itself.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => { navigator.clipboard?.writeText(auto.user_code); toast.success('Code copied'); }}
              className="h-12 px-5 rounded-2xl bg-white border border-zinc-200 font-mono text-xl font-semibold tracking-[0.2em] text-zinc-900 inline-flex items-center gap-3 hover:border-zinc-300"
              title="Copy the code"
              data-testid="graph-device-code"
            >
              {auto.user_code}<Copy className="w-4 h-4 text-zinc-400" />
            </button>
            <a href={auto.verification_uri} target="_blank" rel="noopener noreferrer" className="h-10 px-4 rounded-full bg-[#0f6cbd] hover:bg-[#115ea3] text-white text-sm font-medium inline-flex items-center gap-1.5">
              Open Microsoft sign-in <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <button type="button" onClick={cancelAuto} className="h-10 px-4 rounded-full text-sm text-zinc-500 hover:bg-zinc-100">Cancel</button>
          </div>
          <p className="mt-3 text-xs text-zinc-500 inline-flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Waiting for you to sign in…</p>
        </div>
      )}

      {!status.app_ready && showApp && (
        <div className="mt-4 space-y-3 rounded-2xl bg-zinc-50 p-4">
          <p className="text-xs text-zinc-500">
            One-time setup in Microsoft Entra: register an app with the redirect URL below, the delegated permissions
            Mail.Send, User.Read and offline_access, and create a client secret. You can also set
            MS_GRAPH_CLIENT_ID and MS_GRAPH_CLIENT_SECRET on the server and skip this.
          </p>
          <div className="flex items-center gap-2 rounded-xl bg-white border border-zinc-200 px-3 h-10">
            <code className="text-xs text-zinc-700 truncate flex-1">{status.redirect_uri}</code>
            <button type="button" onClick={() => { navigator.clipboard?.writeText(status.redirect_uri); toast.success('Copied'); }} className="text-zinc-400 hover:text-zinc-800"><Copy className="w-3.5 h-3.5" /></button>
          </div>
          <Input placeholder="Application (client) ID" value={app.client_id} onChange={(e) => setApp({ ...app, client_id: e.target.value })} className="rounded-xl bg-white" />
          <Input type="password" placeholder="Client secret" value={app.client_secret} onChange={(e) => setApp({ ...app, client_secret: e.target.value })} className="rounded-xl bg-white" />
          <Input placeholder="Tenant ID (leave empty for any organisation)" value={app.tenant} onChange={(e) => setApp({ ...app, tenant: e.target.value })} className="rounded-xl bg-white" />
          <button type="button" onClick={saveApp} className="inline-flex items-center gap-2 h-9 px-4 rounded-full bg-zinc-900 text-white text-sm">
            <Check className="w-3.5 h-3.5" /> Save
          </button>
        </div>
      )}
    </div>
  );
}
