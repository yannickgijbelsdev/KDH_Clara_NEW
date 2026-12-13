import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'sonner';
import { Loader2, Search, ShieldCheck, ShieldOff, RotateCcw } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { Switch } from '../ui/switch';
import { getAvatarUrl } from '../../utils/avatar';
import { confirmAction, promptText } from '../../lib/dialogs';
import { timeAgo, useInbox } from '../../lib/inbox';
import { OPEN_SUPPORT_QUEUE, refreshSupportQueue, setQueueSignedIn, useSupportQueue } from '../../lib/supportQueue';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

export function KoodhMark({ className = 'w-5 h-5', color = '#004cb4' }) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden="true">
      <path d="M26 8 13.5 20 26 32" fill="none" stroke={color} strokeWidth="5" strokeLinecap="square" />
    </svg>
  );
}

const STYLES = [
  { id: 'banner', label: 'Banner', hint: 'A bar on top of Clara until people close it' },
  { id: 'popup', label: 'Pop-up', hint: 'A window everyone sees right away' },
  { id: 'login', label: 'After sign-in', hint: 'Shown once, the next time people sign in' },
];

const SEVERITIES = [
  { id: 'info', label: 'Info', cls: 'bg-sky-500' },
  { id: 'success', label: "What's new", cls: 'bg-emerald-500' },
  { id: 'warning', label: 'Warning', cls: 'bg-amber-500' },
  { id: 'maintenance', label: 'Maintenance', cls: 'bg-rose-500' },
];

function Row({ title, hint, checked, onChange, testid }) {
  return (
    <label className="flex items-center gap-3 py-2 cursor-pointer">
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] text-zinc-900">{title}</span>
        {hint && <span className="block text-[11px] text-zinc-500">{hint}</span>}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} data-testid={testid} />
    </label>
  );
}

function Announce({ onSent }) {
  const [sites, setSites] = useState([]);
  const [form, setForm] = useState({ title: '', body: '', style: 'banner', severity: 'info', site_ids: [], ends_at: '', also_inbox: true });
  const [sending, setSending] = useState(false);
  const [list, setList] = useState([]);

  const load = useCallback(() => axios.get(`${API}/support-staff/announcements`).then(({ data }) => setList(data.announcements || [])).catch(() => {}), []);
  useEffect(() => {
    axios.get(`${API}/main-sites`).then(({ data }) => setSites(Array.isArray(data) ? data : data.main_sites || [])).catch(() => {});
    load();
  }, [load]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const toggleSite = (id) => set('site_ids', form.site_ids.includes(id) ? form.site_ids.filter((x) => x !== id) : [...form.site_ids, id]);

  const send = async () => {
    const where = form.site_ids.length ? `${form.site_ids.length} site${form.site_ids.length === 1 ? '' : 's'}` : 'every site';
    if (!await confirmAction({ title: `Send to ${where}?`, description: `“${form.title}” goes out as a ${STYLES.find((s) => s.id === form.style).label.toLowerCase()} to every user of ${where}.`, confirmLabel: 'Send' })) return;
    setSending(true);
    try {
      await axios.post(`${API}/support-staff/announcements`, { ...form, ends_at: form.ends_at ? new Date(form.ends_at).toISOString() : null });
      toast.success('Announcement sent');
      setForm((f) => ({ ...f, title: '', body: '' }));
      load();
      onSent?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not send');
    } finally { setSending(false); }
  };

  const end = async (a) => {
    await axios.post(`${API}/support-staff/announcements/${a.id}/end`).catch(() => {});
    load();
  };

  return (
    <div className="space-y-3">
      <input value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={140} placeholder="Title, e.g. New: stock photos in the content library" className="w-full h-10 px-3.5 rounded-xl border border-zinc-200 bg-white text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-[#7380b6]/40" data-testid="announce-title" />
      <textarea value={form.body} onChange={(e) => set('body', e.target.value)} rows={3} maxLength={2000} placeholder="Message" className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm text-zinc-900 resize-none focus:outline-none focus:ring-2 focus:ring-[#7380b6]/40" data-testid="announce-body" />
      <div className="grid grid-cols-3 gap-1.5">
        {STYLES.map((s) => (
          <button key={s.id} type="button" title={s.hint} onClick={() => set('style', s.id)} className={`h-9 rounded-xl text-xs font-medium ${form.style === s.id ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`}>{s.label}</button>
        ))}
      </div>
      <p className="text-[11px] text-zinc-500 -mt-1">{STYLES.find((s) => s.id === form.style).hint}</p>
      <div className="flex flex-wrap gap-1.5">
        {SEVERITIES.map((s) => (
          <button key={s.id} type="button" onClick={() => set('severity', s.id)} className={`h-7 px-2.5 rounded-full text-xs inline-flex items-center gap-1.5 ${form.severity === s.id ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${s.cls}`} />{s.label}
          </button>
        ))}
      </div>
      <div>
        <div className="text-[11px] font-medium text-zinc-500 mb-1">Sites</div>
        <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
          <button type="button" onClick={() => set('site_ids', [])} className={`h-7 px-2.5 rounded-full text-xs ${!form.site_ids.length ? 'bg-[#7380b6] text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`}>All sites</button>
          {sites.map((s) => (
            <button key={s.id} type="button" onClick={() => toggleSite(s.id)} className={`h-7 px-2.5 rounded-full text-xs ${form.site_ids.includes(s.id) ? 'bg-[#7380b6] text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`}>{s.name}</button>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <label className="text-[11px] text-zinc-500 shrink-0">Show until</label>
        <input type="datetime-local" value={form.ends_at} onChange={(e) => set('ends_at', e.target.value)} className="flex-1 h-8 px-2 rounded-lg border border-zinc-200 bg-white text-xs text-zinc-900" />
      </div>
      <Row title="Also put it in everyone's notifications" checked={form.also_inbox} onChange={(v) => set('also_inbox', v)} />
      <button type="button" onClick={send} disabled={!form.title.trim() || sending} className="w-full h-10 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium inline-flex items-center justify-center gap-2 disabled:opacity-40" data-testid="announce-send">
        {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Send announcement
      </button>
      {list.length > 0 && (
        <div className="pt-1">
          <div className="text-[11px] font-semibold text-zinc-400 mb-1">Sent</div>
          {list.slice(0, 6).map((a) => (
            <div key={a.id} className="flex items-center gap-2 py-1.5">
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${a.live ? 'bg-emerald-500' : 'bg-zinc-300'}`} />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] text-zinc-800 truncate">{a.title}</span>
                <span className="block text-[11px] text-zinc-400">{STYLES.find((s) => s.id === a.style)?.label} · {a.site_names?.length ? a.site_names.join(', ') : 'All sites'} · {a.seen} closed · {timeAgo(a.created_at)}</span>
              </span>
              {a.live && <button type="button" onClick={() => end(a)} className="text-[11px] text-rose-600 hover:underline shrink-0">End</button>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The Koodh button above the avatar, for Koodh Support Staff only. */
/** Find any account and reset its two-factor authentication (lost phone,
 *  new phone without a transfer). The person is signed out and sets 2FA up
 *  again at their next login. */
function Accounts() {
  const [q, setQ] = useState('');
  const [list, setList] = useState([]);
  const [busy, setBusy] = useState(false);
  const [resetting, setResetting] = useState(null);

  useEffect(() => {
    if (q.trim().length < 2) { setList([]); return undefined; }
    setBusy(true);
    const t = setTimeout(() => {
      axios.get(`${API}/support-staff/users`, { params: { q: q.trim() } })
        .then(({ data }) => setList(data.users || []))
        .catch(() => setList([]))
        .finally(() => setBusy(false));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const reset = async (u) => {
    const reason = await promptText({
      title: `Reset 2FA for ${u.name || u.email}?`,
      description: `${u.name || 'They'} will be signed out everywhere and must set up two-factor authentication again at the next login. Only do this after checking it's really them. Write down why (e.g. the ticket).`,
      placeholder: 'Reason, e.g. lost phone, ticket #123',
      confirmLabel: 'Reset 2FA',
      tone: 'danger',
    });
    if (reason == null) return;
    if (reason.trim().length < 3) { toast.error('Add a short reason'); return; }
    setResetting(u.id);
    try {
      const { data } = await axios.post(`${API}/support-staff/users/${u.id}/reset-mfa`, { reason: reason.trim() });
      setList((l) => l.map((x) => (x.id === u.id ? { ...x, ...data.user } : x)));
      toast.success(`2FA reset for ${u.name || u.email}. They set it up again at the next login.`);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not reset 2FA');
    } finally {
      setResetting(null);
    }
  };

  return (
    <div data-testid="support-accounts">
      <div className="relative">
        <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search a name or email"
          className="w-full h-10 pl-10 pr-4 rounded-full border border-zinc-200 bg-white text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#004cb4]/25"
          data-testid="support-accounts-search"
          autoFocus
        />
      </div>
      <div className="mt-3 space-y-1.5">
        {busy && <div className="py-6 flex justify-center"><Loader2 className="w-4 h-4 animate-spin text-zinc-400" /></div>}
        {!busy && q.trim().length >= 2 && list.length === 0 && <p className="py-6 text-center text-xs text-zinc-400">Nobody found</p>}
        {!busy && q.trim().length < 2 && <p className="py-4 text-center text-xs text-zinc-400">Type at least 2 letters to find someone.</p>}
        {!busy && list.map((u) => (
          <div key={u.id} className="flex items-center gap-3 rounded-2xl bg-zinc-50 px-3 py-2.5" data-testid={`account-${u.id}`}>
            <img src={getAvatarUrl(u)} alt="" className="w-8 h-8 rounded-full object-cover shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-zinc-900 truncate">{u.name || u.email}</p>
              <p className="text-[11px] text-zinc-500 truncate">{u.email}</p>
              <span className={`mt-1 inline-flex items-center gap-1 text-[10px] font-medium rounded-full px-2 py-0.5 ${u.mfa_enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                {u.mfa_enabled ? <ShieldCheck className="w-3 h-3" /> : <ShieldOff className="w-3 h-3" />}
                {u.mfa_enabled ? '2FA on' : u.mfa_reset_at ? `Reset ${timeAgo(u.mfa_reset_at)}: waiting for setup` : '2FA not set up'}
              </span>
            </div>
            {u.mfa_enabled && (
              <button type="button" onClick={() => reset(u)} disabled={resetting === u.id}
                className="shrink-0 h-8 px-3 rounded-full border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:text-red-600 hover:border-red-200 inline-flex items-center gap-1.5 disabled:opacity-50"
                data-testid={`reset-mfa-${u.id}`}>
                {resetting === u.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />} Reset 2FA
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function SupportQueueButton() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('queue');
  const data = useSupportQueue(true);
  const { subscribe } = useInbox();
  // A ticket notification: update the count right away.
  useEffect(() => subscribe((item) => { if (item?.kind === 'ticket') refreshSupportQueue(); }), [subscribe]);

  // The queue bar's "Koodh Support Queue" chip opens this panel.
  useEffect(() => {
    const onOpen = () => { setOpen(true); refreshSupportQueue(); };
    window.addEventListener(OPEN_SUPPORT_QUEUE, onOpen);
    return () => window.removeEventListener(OPEN_SUPPORT_QUEUE, onOpen);
  }, []);

  const update = async (patch) => {
    try {
      await setQueueSignedIn(patch);
      if (patch.signed_in !== undefined) toast.success(patch.signed_in ? 'Signed in to the Support Queue' : 'Signed out of the Support Queue');
      if (patch.on_duty !== undefined) toast.success(patch.on_duty ? "On duty: you stay in the queue when you sign out" : 'Off duty: signing out of Clara takes you out of the queue');
    } catch { refreshSupportQueue(); }
  };

  if (!data?.is_staff) return null;
  const q = data.queue;
  const waiting = data.stats?.waiting || 0;

  return (
    <Popover open={open} onOpenChange={(v) => { setOpen(v); if (v) refreshSupportQueue(); }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="group relative block rounded-full shadow-lg ring-2 ring-white transition-transform hover:scale-105"
          aria-label={q.signed_in ? 'Koodh Support — signed in to the queue' : 'Koodh Support — signed out of the queue'}
          data-testid="support-queue-btn"
        >
          <span className="w-12 h-12 rounded-full bg-white flex items-center justify-center">
            <KoodhMark className={`w-6 h-6 ${q.signed_in ? '' : 'opacity-40 grayscale'}`} />
          </span>
          {/* Same tag as the MCP bubble: blue while in the queue, grey when signed out */}
          <span className={`absolute -bottom-0.5 -right-1.5 h-4 px-1.5 rounded-full text-[9px] font-bold uppercase tracking-wide text-white flex items-center ring-2 ring-white ${q.signed_in ? 'bg-[#004cb4]' : 'bg-zinc-500'}`}>
            Support
          </span>
          {waiting > 0 && (
            <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-rose-500 text-white text-[10.5px] font-bold flex items-center justify-center ring-2 ring-white clara-rail-badge" data-testid="support-queue-badge">{waiting > 9 ? '9+' : waiting}</span>
          )}
          <span className="pointer-events-none absolute right-full mr-3 whitespace-nowrap rounded-full bg-zinc-900 text-white text-[11px] font-medium px-3 py-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
            {q.signed_in ? 'Signed in to Support Queue' : 'Signed out of Support Queue'}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent side="left" align="end" sideOffset={14} className="w-[380px] max-h-[min(640px,85vh)] overflow-y-auto rounded-[24px] border border-zinc-200 bg-white p-0 shadow-[0_24px_60px_rgba(16,24,40,0.2)]" data-testid="support-queue-panel">
        <div className="px-5 pt-5 pb-3 flex items-center gap-3">
          <span className="w-10 h-10 rounded-2xl bg-[#004cb4]/10 flex items-center justify-center"><KoodhMark className="w-6 h-6" /></span>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-zinc-900">Koodh Support</p>
            <p className={`text-[11px] ${q.signed_in ? 'text-emerald-600' : 'text-zinc-400'}`}>{q.signed_in ? 'Signed in to Support Queue' : 'Signed out of Support Queue'}{q.on_duty ? ' · On duty' : ''}</p>
          </div>
          <Switch checked={q.signed_in} onCheckedChange={(v) => update({ signed_in: v })} data-testid="queue-signed-in" />
        </div>
        <div className="px-5">
          <div className="flex p-1 rounded-full bg-zinc-100">
            {[['queue', 'Queue'], ['accounts', 'Accounts'], ['announce', 'Announce']].map(([id, label]) => (
              <button key={id} type="button" onClick={() => setTab(id)} className={`flex-1 h-8 rounded-full text-[13px] font-medium inline-flex items-center justify-center gap-1.5 ${tab === id ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500 hover:text-zinc-900'}`} data-testid={`queue-tab-${id}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="px-5 py-4">
          {tab === 'queue' ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-2xl bg-zinc-50 px-4 py-3"><div className="text-2xl font-semibold text-zinc-900">{data.stats.open}</div><div className="text-[11px] text-zinc-500">Open tickets</div></div>
                <div className="rounded-2xl bg-zinc-50 px-4 py-3"><div className="text-2xl font-semibold text-zinc-900">{waiting}</div><div className="text-[11px] text-zinc-500">Waiting for a reply</div></div>
              </div>
              <button type="button" onClick={() => { setOpen(false); navigate('/network?section=support-tickets'); }} className="mt-3 w-full h-10 rounded-full bg-zinc-900 text-white text-sm font-medium inline-flex items-center justify-center gap-2">
                Open the queue 
              </button>
              <div className="mt-4 text-[11px] font-semibold text-zinc-400">Tell me about tickets</div>
              <div className="divide-y divide-zinc-100">
                <Row title="In Clara" hint="Notifications and sound for new tickets and replies" checked={q.in_app} onChange={(v) => update({ in_app: v })} testid="queue-in-app" />
                <Row title="By email" hint="A mail for every new ticket and reply" checked={q.email} onChange={(v) => update({ email: v })} testid="queue-email" />
                <Row title="On duty" hint="Stay in the queue when you sign out of Clara" checked={!!q.on_duty} onChange={(v) => update({ on_duty: v })} testid="queue-on-duty" />
              </div>
              {!q.signed_in && <p className="mt-2 text-[11px] text-amber-700">You won't get tickets while you're signed out of the queue.</p>}
              {data.colleagues?.length > 0 && (
                <>
                  <div className="mt-4 text-[11px] font-semibold text-zinc-400">Colleagues</div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {data.colleagues.map((c) => (
                      <span key={c.id} className="inline-flex items-center gap-1.5 h-8 pl-1 pr-3 rounded-full bg-zinc-50 text-xs text-zinc-700">
                        <span className="relative">
                          <img src={getAvatarUrl(c)} alt="" className="w-6 h-6 rounded-full object-cover" />
                          <span className={`absolute -right-0.5 -bottom-0.5 w-2 h-2 rounded-full ring-2 ring-white ${c.signed_in ? 'bg-emerald-500' : 'bg-zinc-300'}`} />
                        </span>
                        {c.name?.split(' ')[0]}
                      </span>
                    ))}
                  </div>
                </>
              )}
            </>
          ) : tab === 'accounts' ? (
            <Accounts />
          ) : (
            <Announce />
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
