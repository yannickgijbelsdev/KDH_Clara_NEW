import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import LoadingSkeleton from '../../components/shell/LoadingSkeleton';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { toast } from 'sonner';
import {
  AlarmClock, AtSign, BellRing, Check, CheckCheck, CircleCheck, ClipboardCheck, Clock, Inbox, LifeBuoy, Link2,
  Loader2, MonitorSmartphone, Plus, Share2, Trash2, Undo2, Workflow, X, Zap,
} from 'lucide-react';
import { MI } from '../../lib/menuIcons';
import { KIND_LABELS, dayLabel, inboxApi, timeAgo, useInbox } from '../../lib/inbox';
import { confirmAction } from '../../lib/dialogs';
import { useAuth } from '../../context/AuthContext';
import { playChime } from '../../lib/chime';
import { getAvatarUrl } from '../../utils/avatar';

const KIND = {
  approval: { icon: ClipboardCheck, tint: 'bg-violet-100 text-violet-700' },
  ticket: { icon: LifeBuoy, tint: 'bg-sky-100 text-sky-700' },
  task: { icon: CircleCheck, tint: 'bg-emerald-100 text-emerald-700' },
  reminder: { icon: AlarmClock, tint: 'bg-amber-100 text-amber-700' },
  mention: { icon: AtSign, tint: 'bg-pink-100 text-pink-700' },
  social: { icon: Share2, tint: 'bg-blue-100 text-blue-700' },
  flow: { icon: Workflow, tint: 'bg-indigo-100 text-indigo-700' },
  system: { icon: Zap, tint: 'bg-zinc-100 text-zinc-700' },
};

function KindIcon({ kind, size = 36 }) {
  const k = KIND[kind] || KIND.system;
  const Icon = k.icon;
  return (
    <span className={`rounded-full flex items-center justify-center shrink-0 ${k.tint}`} style={{ width: size, height: size }}>
      <Icon style={{ width: size * 0.45, height: size * 0.45 }} />
    </span>
  );
}

function Face({ item }) {
  if (item.actor_avatar) {
    return (
      <span className="relative shrink-0">
        <img src={getAvatarUrl({ avatar_url: item.actor_avatar, name: item.actor_name, id: item.actor_id })} alt="" className="w-9 h-9 rounded-full object-cover bg-zinc-100" />
        <span className="absolute -bottom-1 -right-1 ring-2 ring-white rounded-full"><KindIcon kind={item.kind} size={18} /></span>
      </span>
    );
  }
  return <KindIcon kind={item.kind} />;
}

// ── When to remind ──────────────────────────────────────────────────────

function at(h, m = 0, addDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + addDays);
  d.setHours(h, m, 0, 0);
  return d;
}

function presets() {
  const now = new Date();
  const evening = now.getHours() < 19 ? at(20) : at(20, 0, 1);
  const monday = at(9, 0, ((8 - now.getDay()) % 7) || 7);
  return [
    { id: '1h', label: 'In 1 hour', date: new Date(now.getTime() + 3600e3) },
    { id: 'eve', label: now.getHours() < 19 ? 'This evening' : 'Tomorrow evening', date: evening },
    { id: 'tom', label: 'Tomorrow 9:00', date: at(9, 0, 1) },
    { id: 'mon', label: 'Next Monday', date: monday },
  ];
}

function whenLabel(iso) {
  const d = new Date(iso);
  const day = dayLabel(iso);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const ahead = d.getTime() - Date.now();
  if (ahead > 0 && ahead < 3600e3) return `in ${Math.max(1, Math.round(ahead / 60000))} min`;
  return `${day} · ${time}`;
}

const localInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

function Reminders({ onNavigate }) {
  const location = useLocation();
  const [list, setList] = useState(null);
  const [past, setPast] = useState([]);
  const [showPast, setShowPast] = useState(false);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [preset, setPreset] = useState('1h');
  const [custom, setCustom] = useState(() => localInput(at(9, 0, 1)));
  const [linkHere, setLinkHere] = useState(false);
  const [saving, setSaving] = useState(false);
  const options = useMemo(presets, []);

  const load = useCallback(async () => {
    try {
      const [up, done] = await Promise.all([inboxApi.reminders('upcoming'), inboxApi.reminders('past')]);
      setList(up);
      setPast(done.slice(0, 20));
    } catch { setList([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const add = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    const when = preset === 'custom' ? new Date(custom) : options.find((o) => o.id === preset)?.date;
    if (!when || Number.isNaN(when.getTime())) { toast.error('Pick a time'); return; }
    if (when.getTime() < Date.now() - 60000) { toast.error('That time has already passed'); return; }
    setSaving(true);
    try {
      await inboxApi.addReminder({
        title: title.trim(),
        note: note.trim() || undefined,
        remind_at: when.toISOString(),
        link: linkHere ? location.pathname + location.search : undefined,
      });
      setTitle(''); setNote(''); setLinkHere(false);
      toast.success(`Reminder set for ${whenLabel(when.toISOString())}`);
      load();
    } catch (err) {
      toast.error(err.response?.data?.detail?.[0]?.msg || err.response?.data?.detail || 'Could not save the reminder');
    } finally {
      setSaving(false);
    }
  };

  const act = async (fn, msg) => { try { await fn(); if (msg) toast.success(msg); load(); } catch { toast.error('Something went wrong'); } };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <form onSubmit={add} className="p-4 border-b border-zinc-100 space-y-2.5" data-testid="reminder-form">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Remind me to…"
          maxLength={200}
          className="w-full h-10 px-3.5 rounded-xl bg-zinc-100 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#7380b6]/40 focus:bg-white"
          data-testid="reminder-title"
        />
        {title && (
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add a note (optional)"
            maxLength={1000}
            className="w-full h-9 px-3.5 rounded-xl bg-zinc-50 border border-zinc-200 text-[13px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#7380b6]/40"
          />
        )}
        <div className="flex flex-wrap gap-1.5">
          {options.map((o) => (
            <button key={o.id} type="button" onClick={() => setPreset(o.id)} className={`h-7 px-2.5 rounded-full text-xs ${preset === o.id ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`}>
              {o.label}
            </button>
          ))}
          <button type="button" onClick={() => setPreset('custom')} className={`h-7 px-2.5 rounded-full text-xs ${preset === 'custom' ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`}>
            Pick a time
          </button>
        </div>
        {preset === 'custom' && (
          <input type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} className="h-9 px-3 rounded-xl border border-zinc-200 bg-white text-sm text-zinc-900" />
        )}
        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 cursor-pointer select-none">
            <input type="checkbox" checked={linkHere} onChange={(e) => setLinkHere(e.target.checked)} className="rounded border-zinc-300 accent-[#7380b6]" />
            <Link2 className="w-3.5 h-3.5" /> Link to this page
          </label>
          <button type="submit" disabled={!title.trim() || saving} className="ml-auto h-8 px-3.5 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40" data-testid="reminder-add">
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />} Add reminder
          </button>
        </div>
      </form>

      <div className="flex-1 overflow-y-auto px-2 py-2">
        {list === null ? (
          <div className="w-full py-2"><LoadingSkeleton /></div>
        ) : list.length === 0 ? (
          <div className="py-10 text-center">
            <AlarmClock className="w-7 h-7 mx-auto text-zinc-300" />
            <p className="mt-2 text-sm text-zinc-600">No reminders coming up</p>
            <p className="text-xs text-zinc-400">They show up in your inbox at the time you pick.</p>
          </div>
        ) : (
          list.map((r) => (
            <div key={r.id} className="group flex items-start gap-3 px-3 py-2.5 rounded-2xl hover:bg-zinc-50" data-testid={`reminder-${r.id}`}>
              <button type="button" onClick={() => act(() => inboxApi.updateReminder(r.id, { done: true }), 'Marked as done')} className="mt-0.5 w-5 h-5 rounded-full border-2 border-zinc-300 hover:border-[#7380b6] hover:bg-[#7380b6]/10 shrink-0" title="Done" />
              <div className="min-w-0 flex-1">
                <button type="button" disabled={!r.link} onClick={() => r.link && onNavigate(r.link)} className="block text-left text-sm text-zinc-900 font-medium disabled:cursor-default">{r.title}</button>
                {r.note && <p className="text-xs text-zinc-500 line-clamp-2">{r.note}</p>}
                <p className="mt-0.5 text-[11px] text-amber-700 inline-flex items-center gap-1"><Clock className="w-3 h-3" />{whenLabel(r.remind_at)}{r.link && <Link2 className="w-3 h-3 ml-1 text-zinc-400" />}</p>
              </div>
              <button type="button" onClick={() => act(() => inboxApi.removeReminder(r.id))} className="opacity-0 group-hover:opacity-100 w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-rose-600 hover:bg-rose-50" title="Delete">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))
        )}
        {past.length > 0 && (
          <div className="mt-2 px-3">
            <button type="button" onClick={() => setShowPast((v) => !v)} className="text-xs text-zinc-500 hover:text-zinc-900">
              {showPast ? 'Hide' : 'Show'} past reminders ({past.length})
            </button>
            {showPast && past.map((r) => (
              <div key={r.id} className="group flex items-center gap-3 py-2">
                <Check className="w-4 h-4 text-zinc-300 shrink-0" />
                <span className="min-w-0 flex-1 text-sm text-zinc-400 line-through truncate">{r.title}</span>
                <button type="button" onClick={() => act(() => inboxApi.snooze(r.id, 60), 'Back on your list for 1 hour from now')} className="opacity-0 group-hover:opacity-100 text-[11px] text-zinc-500 hover:text-zinc-900">Again in 1h</button>
                <button type="button" onClick={() => act(() => inboxApi.removeReminder(r.id))} className="opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-rose-600"><X className="w-3.5 h-3.5" /></button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ── The panel ───────────────────────────────────────────────────────────

function Panel({ onClose }) {
  const navigate = useNavigate();
  const { setUnread, subscribe, refreshCount } = useInbox();
  const [tab, setTab] = useState('inbox');
  const [status, setStatus] = useState('all');
  const [kind, setKind] = useState('');
  const [items, setItems] = useState(null);
  const [next, setNext] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [desktop, setDesktop] = useState(() => (typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'));

  const load = useCallback(async () => {
    try {
      const data = await inboxApi.list({ status, kind: kind || undefined });
      setItems(data.items);
      setNext(data.next_before);
      setUnread(data.unread);
    } catch { setItems([]); }
  }, [status, kind, setUnread]);

  useEffect(() => { if (tab === 'inbox') load(); }, [tab, load]);
  useEffect(() => subscribe((item) => {
    if (kind && item.kind !== kind) return;
    setItems((cur) => (cur ? [item, ...cur.filter((x) => x.id !== item.id)] : cur));
  }), [subscribe, kind]);

  const more = async () => {
    setLoadingMore(true);
    try {
      const data = await inboxApi.list({ status, kind: kind || undefined, before: next });
      setItems((cur) => [...cur, ...data.items]);
      setNext(data.next_before);
    } finally { setLoadingMore(false); }
  };

  const go = (link) => {
    onClose();
    if (link) navigate(link);
  };

  const open = async (n) => {
    if (!n.read) {
      setItems((cur) => cur.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      setUnread((c) => Math.max(0, c - 1));
      inboxApi.read({ ids: [n.id] }).catch(() => {});
    }
    if (n.link) go(n.link);
  };

  const toggleRead = async (n) => {
    setItems((cur) => cur.map((x) => (x.id === n.id ? { ...x, read: !n.read } : x)));
    setUnread((c) => Math.max(0, c + (n.read ? 1 : -1)));
    try { if (n.read) await inboxApi.unread(n.id); else await inboxApi.read({ ids: [n.id] }); } catch { load(); }
  };

  const remove = async (n) => {
    setItems((cur) => cur.filter((x) => x.id !== n.id));
    if (!n.read) setUnread((c) => Math.max(0, c - 1));
    try { await inboxApi.remove(n.id); } catch { load(); }
  };

  const readAll = async () => {
    await inboxApi.read(kind ? { kind } : { all: true });
    load();
    refreshCount();
  };

  const clear = async (scope) => {
    if (scope === 'all' && !await confirmAction({ title: 'Delete all notifications?', description: 'Your whole notification history is removed. Reminders stay.', confirmLabel: 'Delete all', tone: 'danger' })) return;
    const { deleted } = await inboxApi.clear(scope);
    toast.success(deleted ? `${deleted} notification${deleted === 1 ? '' : 's'} removed` : 'Nothing to clear');
    load();
  };

  const askDesktop = async () => {
    if (typeof Notification === 'undefined') return;
    const p = await Notification.requestPermission();
    setDesktop(p);
    if (p === 'granted') toast.success('Desktop alerts are on for this browser');
  };

  const grouped = useMemo(() => {
    const out = [];
    (items || []).forEach((n) => {
      const label = dayLabel(n.created_at);
      if (!out.length || out[out.length - 1].label !== label) out.push({ label, items: [] });
      out[out.length - 1].items.push(n);
    });
    return out;
  }, [items]);

  return (
    <motion.div
      initial={{ opacity: 0, y: -8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -8, scale: 0.98 }}
      transition={{ duration: 0.16 }}
      className="fixed z-[150] top-[76px] right-4 sm:right-6 w-[calc(100vw-32px)] sm:w-[420px] h-[min(640px,calc(100vh-100px))] bg-white rounded-[28px] clara-soft shadow-[0_30px_80px_rgba(16,24,40,0.22)] flex flex-col overflow-hidden"
      data-testid="notification-center"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="px-5 pt-4 pb-3 flex items-center gap-2">
        <div className="flex p-1 rounded-full bg-zinc-100">
          {[['inbox', 'Inbox'], ['reminders', 'Reminders']].map(([id, label]) => (
            <button key={id} type="button" onClick={() => setTab(id)} className={`h-8 px-3.5 rounded-full text-[13px] font-medium ${tab === id ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500 hover:text-zinc-900'}`} data-testid={`inbox-tab-${id}`}>
              {label}
            </button>
          ))}
        </div>
        <button type="button" onClick={onClose} className="ml-auto w-8 h-8 rounded-full flex items-center justify-center text-zinc-500 hover:bg-zinc-100" aria-label="Close">
          <X className="w-4 h-4" />
        </button>
      </div>

      {tab === 'reminders' ? <Reminders onNavigate={go} /> : (
        <>
          <div className="px-5 pb-2 flex items-center gap-1.5 overflow-x-auto">
            {[['all', 'All'], ['unread', 'Unread']].map(([id, label]) => (
              <button key={id} type="button" onClick={() => setStatus(id)} className={`shrink-0 h-7 px-3 rounded-full text-xs font-medium ${status === id ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100'}`}>{label}</button>
            ))}
            <span className="w-px h-4 bg-zinc-200 mx-1 shrink-0" />
            {Object.entries(KIND_LABELS).filter(([k]) => k !== 'mention').map(([k, label]) => (
              <button key={k} type="button" onClick={() => setKind(kind === k ? '' : k)} className={`shrink-0 h-7 px-2.5 rounded-full text-xs ${kind === k ? 'bg-[#7380b6] text-white' : 'text-zinc-500 hover:bg-zinc-100'}`}>{label}</button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto px-2 pb-2" data-testid="notification-list">
            {items === null ? (
              <div className="w-full py-2"><LoadingSkeleton /></div>
            ) : items.length === 0 ? (
              <div className="py-16 text-center px-8">
                <span className="mx-auto w-12 h-12 rounded-2xl bg-zinc-100 flex items-center justify-center"><Inbox className="w-5 h-5 text-zinc-400" /></span>
                <p className="mt-3 text-sm font-medium text-zinc-800">{status === 'unread' ? "You're all caught up" : 'No notifications yet'}</p>
                <p className="mt-1 text-xs text-zinc-500">Approvals, support replies, task moves and reminders land here.</p>
              </div>
            ) : (
              grouped.map((g) => (
                <div key={g.label}>
                  <div className="px-3 pt-3 pb-1 text-[11px] font-semibold text-zinc-400">{g.label}</div>
                  {g.items.map((n) => (
                    <div
                      key={n.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => open(n)}
                      onKeyDown={(e) => e.key === 'Enter' && open(n)}
                      className={`group relative flex gap-3 px-3 py-3 rounded-2xl cursor-pointer ${n.read ? 'hover:bg-zinc-50' : 'bg-[#7380b6]/[0.06] hover:bg-[#7380b6]/10'}`}
                      data-testid={`notification-${n.id}`}
                    >
                      <Face item={n} />
                      <div className="min-w-0 flex-1 pr-12">
                        <p className={`text-[13.5px] leading-snug ${n.read ? 'text-zinc-700' : 'text-zinc-900 font-semibold'}`}>{n.title}</p>
                        {n.message && <p className="mt-0.5 text-[12.5px] text-zinc-500 line-clamp-2">{n.message}</p>}
                        <p className="mt-1 text-[11px] text-zinc-400">
                          {KIND_LABELS[n.kind] || 'System'}{n.site_name ? ` · ${n.site_name}` : ''} · {timeAgo(n.created_at)}
                        </p>
                      </div>
                      {!n.read && <span className="absolute right-4 top-4 w-2 h-2 rounded-full bg-[#7380b6] group-hover:opacity-0" />}
                      <span className="absolute right-2 top-2 flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button type="button" onClick={(e) => { e.stopPropagation(); toggleRead(n); }} className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-white" title={n.read ? 'Mark as unread' : 'Mark as read'}>
                          {n.read ? <Undo2 className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                        </button>
                        <button type="button" onClick={(e) => { e.stopPropagation(); remove(n); }} className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-rose-600 hover:bg-white" title="Delete">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              ))
            )}
            {next && (
              <div className="flex justify-center py-2">
                <button type="button" onClick={more} disabled={loadingMore} className="h-8 px-4 rounded-full text-xs text-zinc-600 hover:bg-zinc-100 inline-flex items-center gap-1.5">
                  {loadingMore && <Loader2 className="w-3 h-3 animate-spin" />} Older notifications
                </button>
              </div>
            )}
          </div>

          <div className="px-4 py-3 border-t border-zinc-100 flex items-center gap-1">
            <button type="button" onClick={readAll} className="h-8 px-3 rounded-full text-xs font-medium text-zinc-700 hover:bg-zinc-100 inline-flex items-center gap-1.5" data-testid="inbox-read-all">
              <CheckCheck className="w-3.5 h-3.5" /> Mark all read
            </button>
            <button type="button" onClick={() => clear('read')} className="h-8 px-3 rounded-full text-xs font-medium text-zinc-700 hover:bg-zinc-100" data-testid="inbox-clear-read">Clear read</button>
            <button type="button" onClick={() => clear('all')} className="h-8 px-3 rounded-full text-xs font-medium text-rose-600 hover:bg-rose-50">Clear all</button>
            {desktop === 'default' && (
              <button type="button" onClick={askDesktop} className="ml-auto h-8 w-8 rounded-full text-zinc-500 hover:bg-zinc-100 flex items-center justify-center" title="Get desktop alerts when Clara is in the background">
                <MonitorSmartphone className="w-4 h-4" />
              </button>
            )}
          </div>
        </>
      )}
    </motion.div>
  );
}

/** Bell button for the top bar. */
export function NotificationBell({ className = '' }) {
  const { unread, panelOpen, setPanelOpen } = useInbox();
  return (
    <button
      type="button"
      onClick={() => setPanelOpen(!panelOpen)}
      className={`relative w-12 h-12 rounded-full bg-white clara-soft flex items-center justify-center transition-all hover:scale-105 ${className}`}
      data-testid="notification-bell"
      aria-label={unread ? `${unread} unread notifications` : 'Notifications'}
    >
      <MI.notifications className="w-[18px] h-[18px] text-zinc-500" />
      {unread > 0 && (
        <span className="absolute -top-0.5 -right-0.5 min-w-[20px] h-5 px-1.5 rounded-full bg-[#7380b6] text-white text-[11px] font-semibold flex items-center justify-center ring-2 ring-white" data-testid="notification-badge">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </button>
  );
}

/** Mounted once: the panel, live toasts and the "while you were away" card. */
export function InboxLayer() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { subscribe, panelOpen, setPanelOpen, away, dismissAway, setUnread, status } = useInbox();
  const panelRef = useRef(false);
  panelRef.current = panelOpen;
  const statusRef = useRef(status);
  statusRef.current = status;
  const held = useRef([]);
  const holdTimer = useRef(null);

  // Away: collect for a short while, then one notice for the lot.
  const flushHeld = useCallback(() => {
    const list = held.current;
    held.current = [];
    if (!list.length || statusRef.current !== 'away') return;
    playChime({ soft: true });
    toast(`${list.length} new notification${list.length === 1 ? '' : 's'}`, {
      description: list.slice(0, 3).map((n) => n.title).join(' · '),
      icon: <Inbox className="w-4 h-4 text-amber-600" />,
      duration: 8000,
      action: { label: 'Open inbox', onClick: () => setPanelOpen(true) },
    });
  }, [setPanelOpen]);
  useEffect(() => () => clearTimeout(holdTimer.current), []);

  useEffect(() => {
    if (!panelOpen) return undefined;
    const onKey = (e) => e.key === 'Escape' && setPanelOpen(false);
    const onDown = (e) => {
      if (e.target.closest?.('[data-testid="notification-center"],[data-testid="notification-bell"],[role="dialog"],[role="alertdialog"]')) return;
      setPanelOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onDown); };
  }, [panelOpen, setPanelOpen]);

  // Live: a toast when the tab is visible, a desktop alert when it isn't.
  useEffect(() => subscribe((n) => {
    if (statusRef.current === 'dnd') return;
    // Focus: only what the server let through (important, chosen kinds or people).
    if (statusRef.current === 'focus' && n.while_away) return;
    if (statusRef.current === 'away') {
      held.current.push(n);
      clearTimeout(holdTimer.current);
      holdTimer.current = setTimeout(flushHeld, held.current.length >= 5 ? 500 : 20000);
      return;
    }
    playChime();
    if (panelRef.current) return;
    const openIt = () => {
      if (n.link) navigate(n.link);
      inboxApi.read({ ids: [n.id] }).catch(() => {});
      setUnread((c) => Math.max(0, c - 1));
    };
    if (document.visibilityState === 'visible') {
      const reminder = n.kind === 'reminder';
      toast(n.title, {
        description: n.message || undefined,
        icon: reminder ? <AlarmClock className="w-4 h-4 text-amber-600" /> : <BellRing className="w-4 h-4 text-[#7380b6]" />,
        duration: reminder ? Infinity : 6000,
        action: n.link || reminder ? { label: n.link ? 'Open' : 'Done', onClick: openIt } : undefined,
        cancel: reminder && n.group ? { label: 'Snooze 10 min', onClick: () => inboxApi.snooze(n.group, 10).then(() => setUnread((c) => Math.max(0, c - 1))).catch(() => {}) } : undefined,
      });
    } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        const alert = new Notification(n.title, { body: n.message || '', tag: n.id, icon: '/favicon.ico' });
        alert.onclick = () => { window.focus(); openIt(); alert.close(); };
      } catch { /* some browsers only allow this from a service worker */ }
    }
  }), [subscribe, navigate, setUnread, flushHeld]);

  if (!user) return null;

  return createPortal(
    <>
      <AnimatePresence>{panelOpen && <Panel onClose={() => setPanelOpen(false)} />}</AnimatePresence>
      <AnimatePresence>
        {away && !panelOpen && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="fixed z-[140] top-[76px] right-4 sm:right-6 w-[calc(100vw-32px)] sm:w-[360px] clara-card shadow-[0_24px_60px_rgba(16,24,40,0.18)] p-5"
            data-testid="away-card"
          >
            <div className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-2xl bg-[#7380b6]/15 text-[#5f6ca3] flex items-center justify-center shrink-0"><Inbox className="w-5 h-5" /></span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-zinc-900">While you were away</p>
                <p className="text-xs text-zinc-500">{away.count} new notification{away.count === 1 ? '' : 's'} since {timeAgo(away.since)} ago</p>
              </div>
              <button type="button" onClick={dismissAway} className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:bg-zinc-100" aria-label="Dismiss"><X className="w-4 h-4" /></button>
            </div>
            <div className="mt-4 space-y-2">
              {away.groups.slice(0, 4).map((g) => (
                <div key={g.kind} className="flex items-center gap-3">
                  <KindIcon kind={g.kind} size={28} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] text-zinc-900 truncate">{g.latest[0]?.title}</p>
                    <p className="text-[11px] text-zinc-500">{g.label}{g.count > 1 ? ` · +${g.count - 1} more` : ''}</p>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-4 flex gap-2">
              <button type="button" onClick={() => { dismissAway(); setPanelOpen(true); }} className="flex-1 h-9 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-xs font-medium" data-testid="away-open">Open inbox</button>
              <button type="button" onClick={dismissAway} className="h-9 px-4 rounded-full text-xs font-medium text-zinc-600 hover:bg-zinc-100">Later</button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>,
    document.body,
  );
}
