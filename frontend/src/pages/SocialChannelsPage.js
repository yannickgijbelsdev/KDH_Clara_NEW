import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import LoadingSkeleton from '../components/shell/LoadingSkeleton';
import axios from 'axios';
import { format, parseISO } from 'date-fns';
import { toast } from 'sonner';
import { Check, Copy, ExternalLink, Loader2, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '../components/ui/dialog';
import { Switch } from '../components/ui/switch';
import { Input } from '../components/ui/input';
import { NetworkMark } from '../components/social/SocialPreview';
import { useAuth } from '../context/AuthContext';
import MainSiteContext from '../context/MainSiteContext';
import { confirmAction, promptText } from '../lib/dialogs';
import { PageHeader, HeaderButton, PageTabs } from '../components/shell/PageHeader';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const PROVIDERS = [
  {
    id: 'meta',
    title: 'Facebook & Instagram',
    networks: ['facebook', 'instagram'],
    blurb: 'Connect the Facebook Pages you manage. Instagram business accounts linked to those Pages come along.',
    idLabel: 'Meta App ID',
    secretLabel: 'Meta App secret',
    docs: 'https://developers.facebook.com/apps/',
  },
  {
    id: 'linkedin',
    title: 'LinkedIn',
    networks: ['linkedin'],
    blurb: 'Connect the LinkedIn company pages where you are an admin.',
    idLabel: 'Client ID',
    secretLabel: 'Client secret',
    docs: 'https://www.linkedin.com/developers/apps',
  },
];

const STATUS_STYLE = {
  published: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  scheduled: 'bg-violet-50 text-violet-700 border-violet-200',
  failed: 'bg-rose-50 text-rose-600 border-rose-200',
  cancelled: 'bg-zinc-100 text-zinc-500 border-zinc-200',
};

function Panel({ children, className = '' }) {
  return <div className={`bg-white rounded-[28px] clara-soft p-6 ${className}`}>{children}</div>;
}

function AccountAvatar({ account }) {
  if (account.avatar_url) {
    return (
      <div className="relative">
        <img src={account.avatar_url} alt="" className="w-11 h-11 rounded-full object-cover" />
        <NetworkMark network={account.network} className="w-4 h-4 absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-white" />
      </div>
    );
  }
  return (
    <div className="w-11 h-11 rounded-full bg-zinc-100 flex items-center justify-center">
      <NetworkMark network={account.network} className="w-6 h-6" />
    </div>
  );
}

export default function SocialChannelsPage() {
  const { user } = useAuth();
  const site = useContext(MainSiteContext);
  const [state, setState] = useState(null);
  const [posts, setPosts] = useState([]);
  const [creds, setCreds] = useState({});
  const [editing, setEditing] = useState({});
  const [defaults, setDefaults] = useState({ include_link: true, add_utm: true, hashtags: '' });
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [pending, setPending] = useState(null);
  const [picked, setPicked] = useState([]);
  const [connecting, setConnecting] = useState(null);
  const popup = useRef(null);

  const load = useCallback(async () => {
    try {
      const [{ data }, history] = await Promise.all([
        axios.get(`${API}/social/status`),
        axios.get(`${API}/social/posts`, { params: { limit: 15 } }),
      ]);
      setState(data);
      setDefaults(data.defaults);
      setPosts(history.data.posts || []);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not load social channels');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const onMessage = async (event) => {
      const msg = event.data;
      if (!msg || msg.type !== 'clara-social-auth') return;
      setConnecting(null);
      if (!msg.ok) {
        toast.error(msg.error || 'Connection cancelled');
        return;
      }
      try {
        const { data } = await axios.get(`${API}/social/pending/${msg.pending_id}`);
        if (!data.candidates.length) {
          toast.error(msg.provider === 'meta'
            ? 'No Facebook Pages found on that account.'
            : 'You are not an admin of any LinkedIn page.');
          return;
        }
        setPending({ id: msg.pending_id, ...data });
        setPicked(data.candidates.map((c) => c.remote_id));
      } catch (e) {
        toast.error(e.response?.data?.detail || 'Could not read the connected accounts');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const connect = async (provider) => {
    setConnecting(provider);
    try {
      const { data } = await axios.get(`${API}/social/auth/${provider}/url`);
      popup.current = window.open(data.url, 'clara-social', 'width=620,height=760');
      const timer = setInterval(() => {
        if (!popup.current || popup.current.closed) {
          clearInterval(timer);
          setConnecting((cur) => (!(cur === provider) && cur));
        }
      }, 800);
    } catch (e) {
      setConnecting(null);
      toast.error(e.response?.data?.detail || 'Could not start the connection');
    }
  };

  const saveCreds = async (provider) => {
    const c = creds[provider] || {};
    if (!c.client_id) return toast.error('Fill in the ID');
    if (!state.apps[provider].configured && !c.client_secret) return toast.error('Fill in the secret');
    try {
      await axios.put(`${API}/social/apps/${provider}`, c);
      toast.success('Saved');
      setEditing((e) => ({ ...e, [provider]: false }));
      setCreds((x) => ({ ...x, [provider]: {} }));
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not save');
    }
  };

  const addPicked = async () => {
    try {
      const { data } = await axios.post(`${API}/social/accounts`, { pending_id: pending.id, remote_ids: picked });
      toast.success(`${data.saved} channel${data.saved === 1 ? '' : 's'} connected`);
      setPending(null);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not add channels');
    }
  };

  const patchAccount = async (id, body) => {
    setState((s) => ({ ...s, accounts: s.accounts.map((a) => (a.id === id ? { ...a, ...body } : a)) }));
    try {
      await axios.patch(`${API}/social/accounts/${id}`, body);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not update');
      load();
    }
  };

  const removeAccount = async (account) => {
    if (!await confirmAction(`Disconnect ${account.name}? Scheduled posts for this channel are cancelled.`)) return;
    try {
      await axios.delete(`${API}/social/accounts/${account.id}`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not disconnect');
    }
  };

  const saveDefaults = async () => {
    setSavingDefaults(true);
    try {
      await axios.put(`${API}/social/defaults`, defaults);
      toast.success('Defaults saved');
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not save');
    } finally {
      setSavingDefaults(false);
    }
  };

  const copy = (text) => {
    navigator.clipboard?.writeText(text);
    toast.success('Copied');
  };

  if (!state) {
    return <div className="w-full py-2"><LoadingSkeleton /></div>;
  }

  const isAdmin = Boolean(site?.isAdmin?.() || user?.role === 'admin' || user?.is_network_admin || user?.is_system_admin);

  return (
    <div className="space-y-6" data-testid="social-channels-page">
      <PageHeader className="!mb-0" title="Social channels" subtitle="Connect your pages once; every article then gets a Share button with a live preview per network." />

      <Panel>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-semibold text-zinc-900">Connected</h2>
          <span className="text-xs text-zinc-400">{state.accounts.length} channel{state.accounts.length === 1 ? '' : 's'}</span>
        </div>
        {state.accounts.length === 0 ? (
          <p className="text-sm text-zinc-500 py-6 text-center">Nothing connected yet. Start with one of the networks below.</p>
        ) : (
          <div className="divide-y divide-zinc-100">
            {state.accounts.map((a) => (
              <div key={a.id} className="flex items-center gap-4 py-3">
                <AccountAvatar account={a} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-zinc-900 truncate">{a.name}</div>
                  <div className="text-xs text-zinc-500 truncate">
                    {a.network === 'instagram' && a.handle ? `@${a.handle}` : a.network === 'linkedin' ? 'LinkedIn page' : 'Facebook Page'}
                    {a.linked_page ? ` · via ${a.linked_page}` : ''}
                  </div>
                </div>
                {a.status === 'expired' ? (
                  <span className="text-[11px] px-2 py-0.5 rounded-full border bg-amber-50 text-amber-700 border-amber-200">Reconnect needed</span>
                ) : (
                  <span className="text-[11px] px-2 py-0.5 rounded-full border bg-emerald-50 text-emerald-700 border-emerald-200">Connected</span>
                )}
                <label className="hidden sm:flex items-center gap-2 text-xs text-zinc-500" title="Pre-selected when someone shares">
                  On by default
                  <Switch checked={a.default_on !== false} disabled={!isAdmin} onCheckedChange={(v) => patchAccount(a.id, { default_on: v })} />
                </label>
                <label className="flex items-center gap-2 text-xs text-zinc-500" title="Hidden from the share dialog when off">
                  Active
                  <Switch checked={a.enabled !== false} disabled={!isAdmin} onCheckedChange={(v) => patchAccount(a.id, { enabled: v })} />
                </label>
                {isAdmin && (
                  <button type="button" onClick={() => removeAccount(a)} className="w-9 h-9 rounded-full hover:bg-zinc-100 flex items-center justify-center text-zinc-400 hover:text-rose-600" title="Disconnect">
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>

      <div className="grid md:grid-cols-2 gap-6">
        {PROVIDERS.map((p) => {
          const app = state.apps[p.id];
          const showForm = isAdmin && (!app.configured || editing[p.id]);
          return (
            <Panel key={p.id} className="flex flex-col">
              <div className="flex items-center gap-2 mb-3">
                {p.networks.map((n) => <NetworkMark key={n} network={n} className="w-7 h-7" />)}
                <h2 className="text-base font-semibold text-zinc-900 ml-1">{p.title}</h2>
              </div>
              <p className="text-sm text-zinc-500 mb-4">{p.blurb}</p>

              {showForm ? (
                <div className="space-y-3 mb-4">
                  <div>
                    <label className="text-xs text-zinc-500">{p.idLabel}</label>
                    <Input
                      value={creds[p.id]?.client_id || ''}
                      placeholder={app.client_id || ''}
                      onChange={(e) => setCreds((c) => ({ ...c, [p.id]: { ...c[p.id], client_id: e.target.value } }))}
                      className="mt-1 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-zinc-500">{p.secretLabel}</label>
                    <Input
                      type="password"
                      value={creds[p.id]?.client_secret || ''}
                      placeholder={app.configured ? 'Leave empty to keep the current secret' : ''}
                      onChange={(e) => setCreds((c) => ({ ...c, [p.id]: { ...c[p.id], client_secret: e.target.value } }))}
                      className="mt-1 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-zinc-500">Redirect URL (add this to the app)</label>
                    <div className="mt-1 flex items-center gap-2 rounded-xl bg-zinc-50 border border-zinc-200 px-3 h-10">
                      <code className="text-xs text-zinc-700 truncate flex-1">{app.redirect_uri}</code>
                      <button type="button" onClick={() => copy(app.redirect_uri)} className="text-zinc-400 hover:text-zinc-700"><Copy className="w-3.5 h-3.5" /></button>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => saveCreds(p.id)} className="px-4 h-9 rounded-full bg-zinc-900 text-white text-sm">Save</button>
                    {app.configured && (
                      <button type="button" onClick={() => setEditing((e) => ({ ...e, [p.id]: false }))} className="px-4 h-9 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Cancel</button>
                    )}
                    <a href={p.docs} target="_blank" rel="noreferrer" className="ml-auto text-xs text-zinc-500 hover:text-zinc-800 inline-flex items-center gap-1">
                      Developer portal 
                    </a>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-xs text-zinc-500 mb-4">
                  {app.configured
                    ? `App ${app.client_id}${app.source === 'server' ? ' (from server settings)' : ''}`
                    : 'No app configured. Ask a site admin.'}
                  {isAdmin && app.configured && (
                    <button type="button" onClick={() => setEditing((e) => ({ ...e, [p.id]: true }))} className="ml-auto text-zinc-500 hover:text-zinc-900 underline-offset-2 hover:underline">
                      Change
                    </button>
                  )}
                </div>
              )}

              <button
                type="button"
                disabled={!isAdmin || !app.configured || connecting === p.id}
                onClick={() => connect(p.id)}
                className="mt-auto inline-flex items-center justify-center gap-2 h-10 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {connecting === p.id ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {connecting === p.id ? 'Waiting for sign-in…' : p.id === 'meta' ? 'Connect with Facebook' : 'Connect with LinkedIn'}
              </button>
            </Panel>
          );
        })}
      </div>

      <Panel>
        <h2 className="text-base font-semibold text-zinc-900 mb-4">Defaults for new posts</h2>
        <div className="space-y-4">
          <label className="flex items-center justify-between gap-4">
            <span>
              <span className="block text-sm text-zinc-900">Include the article link</span>
              <span className="block text-xs text-zinc-500">Facebook and LinkedIn show a link card. Instagram never shows links.</span>
            </span>
            <Switch checked={defaults.include_link} onCheckedChange={(v) => setDefaults((d) => ({ ...d, include_link: v }))} />
          </label>
          <label className="flex items-center justify-between gap-4">
            <span>
              <span className="block text-sm text-zinc-900">Add UTM tags</span>
              <span className="block text-xs text-zinc-500">utm_source=network, utm_medium=social, utm_campaign=clara</span>
            </span>
            <Switch checked={defaults.add_utm} onCheckedChange={(v) => setDefaults((d) => ({ ...d, add_utm: v }))} />
          </label>
          <div>
            <label className="text-sm text-zinc-900">Hashtags added to every post</label>
            <Input
              value={defaults.hashtags}
              placeholder="#radio #news"
              onChange={(e) => setDefaults((d) => ({ ...d, hashtags: e.target.value }))}
              className="mt-1 rounded-xl"
            />
          </div>
          <button type="button" onClick={saveDefaults} disabled={savingDefaults} className="px-4 h-9 rounded-full bg-zinc-900 text-white text-sm disabled:opacity-50">
            {savingDefaults ? 'Saving…' : 'Save defaults'}
          </button>
        </div>
      </Panel>

      {posts.length > 0 && (
        <Panel>
          <h2 className="text-base font-semibold text-zinc-900 mb-3">Recent shares</h2>
          <div className="divide-y divide-zinc-100">
            {posts.map((p) => (
              <div key={p.id} className="flex items-center gap-3 py-2.5 text-sm">
                <NetworkMark network={p.network} className="w-4 h-4 shrink-0" />
                <span className="text-zinc-900 truncate flex-1">{p.title}</span>
                <span className="text-xs text-zinc-500 truncate max-w-[160px] hidden sm:block">{p.account_name}</span>
                <span className="text-xs text-zinc-400 whitespace-nowrap">
                  {format(parseISO(p.status === 'scheduled' && p.scheduled_at ? p.scheduled_at : (p.published_at || p.created_at)), 'd MMM, HH:mm')}
                </span>
                <span className={`text-[11px] px-2 py-0.5 rounded-full border capitalize ${STATUS_STYLE[p.status] || STATUS_STYLE.cancelled}`} title={p.error || ''}>
                  {p.status}
                </span>
                {p.permalink && (
                  <a href={p.permalink} target="_blank" rel="noreferrer" className="text-zinc-400 hover:text-zinc-700"><ExternalLink className="w-3.5 h-3.5" /></a>
                )}
              </div>
            ))}
          </div>
        </Panel>
      )}

      <Dialog open={!!pending} onOpenChange={(o) => !o && setPending(null)}>
        <DialogContent className="max-w-md rounded-[28px] bg-white border-zinc-200">
          <DialogTitle className="text-zinc-900">Choose channels</DialogTitle>
          <DialogDescription className="text-zinc-500">Pick which pages this site may post to.</DialogDescription>
          <div className="space-y-1 max-h-[50vh] overflow-y-auto -mx-2">
            {pending?.candidates.map((c) => {
              const on = picked.includes(c.remote_id);
              return (
                <button
                  key={`${c.network}-${c.remote_id}`}
                  type="button"
                  onClick={() => setPicked((cur) => (on ? cur.filter((x) => x !== c.remote_id) : [...cur, c.remote_id]))}
                  className="w-full flex items-center gap-3 px-2 py-2 rounded-2xl hover:bg-zinc-50 text-left"
                >
                  <AccountAvatar account={c} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm text-zinc-900 truncate">{c.name}</span>
                    <span className="block text-xs text-zinc-500 truncate">
                      {c.network === 'instagram' ? `Instagram${c.handle ? ` · @${c.handle}` : ''}` : c.network === 'linkedin' ? 'LinkedIn page' : 'Facebook Page'}
                      {c.connected ? ' · already connected' : ''}
                    </span>
                  </span>
                  <span className={`w-5 h-5 rounded-md border flex items-center justify-center ${on ? 'bg-[#7380b6] border-[#7380b6] text-white' : 'border-zinc-300'}`}>
                    {on && <Check className="w-3.5 h-3.5" />}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPending(null)} className="px-4 h-10 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Cancel</button>
            <button type="button" disabled={!picked.length} onClick={addPicked} className="px-5 h-10 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-50">
              Add {picked.length || ''}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
