import { useEffect, useState } from 'react';
import axios from 'axios';
import { format, parseISO } from 'date-fns';
import { toast } from 'sonner';
import { Check, Copy, Loader2 } from 'lucide-react';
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

export default function MicrosoftMailCard({ onChange }) {
  const [status, setStatus] = useState(null);
  const [waiting, setWaiting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [app, setApp] = useState({ client_id: '', client_secret: '', tenant: '' });
  const [showApp, setShowApp] = useState(false);

  const load = async () => {
    try {
      const { data } = await axios.get(`${API}/notifications/graph/status`);
      setStatus(data);
    } catch (e) {
      setStatus({ app_ready: false, connected: false });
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
      const { data } = await axios.get(`${API}/notifications/graph/connect-url`);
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
      description: 'Clara falls back to the SMTP settings below. Without those, no email goes out.',
      confirmLabel: 'Disconnect',
      tone: 'danger',
    });
    if (!ok) return;
    await axios.post(`${API}/notifications/graph/disconnect`);
    load();
    onChange?.();
  };

  const sendTest = async () => {
    setTesting(true);
    try {
      const { data } = await axios.post(`${API}/notifications/graph/test`, {});
      toast.success(data.message);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Test failed');
    } finally {
      setTesting(false);
    }
  };

  const saveApp = async () => {
    try {
      await axios.put(`${API}/notifications/graph/app`, app);
      toast.success('Saved');
      setShowApp(false);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not save');
    }
  };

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
            <h3 className="text-sm font-semibold text-zinc-900">Microsoft 365</h3>
            {status.connected && <span className="text-[11px] px-2 py-0.5 rounded-full border bg-emerald-50 text-emerald-700 border-emerald-200">In use</span>}
          </div>
          {status.connected ? (
            <p className="text-xs text-zinc-500 mt-0.5 truncate">
              Sending as <span className="text-zinc-900">{status.account}</span>
              {status.connected_at && ` · connected ${format(parseISO(status.connected_at), 'd MMM yyyy')}`}
            </p>
          ) : (
            <p className="text-xs text-zinc-500 mt-0.5">
              Sign in with the mailbox Clara should send from, for example noreply@yourdomain. No passwords or server settings needed.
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
          <button type="button" onClick={() => setShowApp((v) => !v)} className="h-9 px-4 rounded-full border border-zinc-200 text-sm text-zinc-700 hover:bg-zinc-50">
            Set up the Microsoft app first
          </button>
        )}
      </div>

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
