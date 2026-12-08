import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { motion } from 'framer-motion';
import {
  AlarmClock,
  Bell,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  CornerUpLeft,
  MessageCircle,
  Plus,
  Radio,
} from 'lucide-react';
import { SkyIcon, SkyAmbience, FocusIcon, FocusAmbience } from '../components/shell/SkyScene';
import { useMainSite } from '../context/MainSiteContext';
import { useAuth } from '../context/AuthContext';
import { inboxApi, timeAgo, useInbox } from '../lib/inbox';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const SITE_LABELS = {
  radio: 'Radio station', external_host: 'External host', server: 'Virtual datacenter', technical: 'Data connection',
  task_scheduler: 'Task manager', wp_security: 'WP Security', code_studio: 'Code Studio', custom: 'Custom site',
};

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const toMin = (t) => { const [h, m] = (t || '0:0').split(':').map(Number); return h * 60 + (m || 0); };

// Sun during the day, a setting sun in the last stretch before dark, the moon at night.
const rise = (i = 0) => ({
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.4, delay: 0.04 * i, ease: [0.2, 0.8, 0.2, 1] },
});

function presenterNames(show) {
  const list = Array.isArray(show?.presenters) ? show.presenters : [];
  return list.map((p) => (typeof p === 'string' ? p : p?.name)).filter(Boolean).join(', ');
}

function Card({ title, action, onAction, children, i = 0, className = '', testId }) {
  return (
    <motion.section {...rise(i)} className={`rounded-[28px] bg-white clara-soft p-6 ${className}`} data-testid={testId}>
      {(title || action) && (
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 className="text-[15px] font-semibold text-zinc-900">{title}</h2>
          {action && (
            <button type="button" onClick={onAction} className="inline-flex items-center gap-1 text-[13px] font-medium text-zinc-500 hover:text-zinc-900">
              {action} <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </div>
      )}
      {children}
    </motion.section>
  );
}

function Attention({ items }) {
  if (!items.length) {
    return (
      <motion.div {...rise(1)} className="flex items-center gap-2.5 px-1 text-sm text-zinc-500" data-testid="dashboard-all-clear">
        Nothing needs your attention right now.
      </motion.div>
    );
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="dashboard-attention">
      {items.map((it, i) => (
        <motion.button
          key={it.id}
          {...rise(i + 1)}
          type="button"
          onClick={it.onClick}
          className="group flex items-center gap-3.5 p-4 rounded-[22px] bg-white clara-soft clara-hover text-left"
          data-testid={`attention-${it.id}`}
        >
          <span className={`w-11 h-11 shrink-0 rounded-2xl flex items-center justify-center ${it.tint}`}><it.icon className="w-5 h-5" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[22px] leading-none font-bold text-zinc-900 tabular-nums">{it.value}</span>
            <span className="block mt-1 text-[12.5px] text-zinc-500 truncate">{it.label}</span>
          </span>
        </motion.button>
      ))}
    </div>
  );
}

function OnAir({ shows, now, onOpen, onCalendar }) {
  const today = dayKey(now);
  const minute = toMin(hhmm(now));
  const todays = shows.filter((s) => s.date === today).sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''));
  const isLive = (s) => {
    const a = toMin(s.start_time); const b = toMin(s.end_time);
    if (!s.start_time || !s.end_time) return false;
    return b <= a ? minute >= a || minute < b : minute >= a && minute < b;
  };
  const live = todays.find(isLive);
  const later = todays.filter((s) => s !== live && toMin(s.start_time) > minute).slice(0, 4);

  let progress = 0;
  let left = '';
  if (live) {
    const a = toMin(live.start_time);
    let b = toMin(live.end_time);
    let m = minute;
    if (b <= a) { b += 1440; if (m < a) m += 1440; }
    progress = Math.min(100, Math.max(0, ((m - a) / (b - a)) * 100));
    const rest = b - m;
    left = rest >= 60 ? `${Math.floor(rest / 60)} h ${rest % 60} min left` : `${rest} min left`;
  }

  return (
    <Card title="On air" action="Schedule" onAction={onCalendar} i={5} testId="dashboard-on-air">
      {live ? (
        <button type="button" onClick={() => onOpen(live)} className="w-full text-left rounded-[22px] text-white p-5" style={{ background: 'linear-gradient(135deg, #4f5b92 0%, #7380b6 100%)', color: '#fff' }} data-testid="dashboard-live">
          <span className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full text-[11px] font-bold tracking-wide" style={{ background: '#f43f5e', color: '#fff' }}>
            <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: '#fff' }} /> LIVE
          </span>
          <p className="mt-3 text-xl font-semibold leading-tight">{live.title || live.name}</p>
          {presenterNames(live) && <p className="mt-1 text-sm" style={{ color: 'rgba(255,255,255,0.8)' }}>{presenterNames(live)}</p>}
          <div className="mt-4 h-1.5 rounded-full overflow-hidden" style={{ background: 'rgba(255,255,255,0.22)' }}><div className="h-full rounded-full" style={{ width: `${progress}%`, background: '#fff' }} /></div>
          <div className="mt-2 flex justify-between text-[11px] tabular-nums" style={{ color: 'rgba(255,255,255,0.75)' }}><span>{live.start_time}</span><span>{left}</span><span>{live.end_time}</span></div>
        </button>
      ) : (
        <div className="flex items-center gap-4 rounded-[22px] bg-zinc-50 p-5">
          <div>
            <p className="text-[15px] font-semibold text-zinc-900">Off air</p>
            <p className="text-[13px] text-zinc-500">{later.length ? `Next up at ${later[0].start_time}` : 'Nothing else scheduled today'}</p>
          </div>
        </div>
      )}
      {later.length > 0 && (
        <div className="mt-4">
          <div className="text-[11px] font-semibold text-zinc-400 mb-1">Later today</div>
          {later.map((s) => (
            <button key={s.id || `${s.title}-${s.start_time}`} type="button" onClick={() => onOpen(s)} className="w-full flex items-center gap-3 py-2.5 border-b border-zinc-100 last:border-0 text-left hover:opacity-80">
              <span className="w-14 shrink-0 text-sm font-semibold text-zinc-900 tabular-nums">{s.start_time}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-zinc-900 truncate">{s.title || s.name}</span>
                {presenterNames(s) && <span className="block text-xs text-zinc-500 truncate">{presenterNames(s)}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </Card>
  );
}

function deadlineLabel(d) {
  if (!d) return null;
  const today = dayKey(new Date());
  const tomorrow = dayKey(new Date(Date.now() + 86400000));
  const day = d.slice(0, 10);
  if (day < today) return { text: 'Overdue', cls: 'bg-rose-50 text-rose-700' };
  if (day === today) return { text: 'Today', cls: 'bg-amber-50 text-amber-700' };
  if (day === tomorrow) return { text: 'Tomorrow', cls: 'bg-zinc-100 text-zinc-600' };
  return { text: new Date(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), cls: 'bg-zinc-100 text-zinc-600' };
}

function Tasks({ tasks, onOpen, onAll, i }) {
  return (
    <Card title="Your tasks" action={tasks.count > tasks.items.length ? `All ${tasks.count}` : 'Boards'} onAction={onAll} i={i} testId="dashboard-tasks">
      {tasks.items.length === 0 ? (
        <p className="text-sm text-zinc-500">No open tasks assigned to you.</p>
      ) : tasks.items.map((t) => {
        const dl = deadlineLabel(t.deadline);
        return (
          <button key={t.id} type="button" onClick={() => onOpen(t)} className="w-full flex items-center gap-3 py-2.5 border-b border-zinc-100 last:border-0 text-left hover:opacity-80">
            <span className={`w-2 h-2 rounded-full shrink-0 ${t.priority === 'urgent' ? 'bg-rose-500' : t.priority === 'high' ? 'bg-amber-500' : 'bg-zinc-300'}`} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-zinc-900 truncate">{t.title}</span>
              {t.board_name && <span className="block text-xs text-zinc-500 truncate">{t.board_name}</span>}
            </span>
            {dl && <span className={`shrink-0 h-6 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center ${dl.cls}`}>{dl.text}</span>}
          </button>
        );
      })}
    </Card>
  );
}

const STATUS_PILL = {
  published: 'bg-emerald-50 text-emerald-700',
  ready: 'bg-sky-50 text-sky-700',
  draft: 'bg-zinc-100 text-zinc-600',
};

function Recent({ items, onOpen, onAll, i }) {
  return (
    <Card title="Continue where you left off" action="Content" onAction={onAll} i={i} testId="dashboard-recent">
      {items.length === 0 ? (
        <p className="text-sm text-zinc-500">Articles you work on show up here.</p>
      ) : items.map((c) => (
        <button key={c.id} type="button" onClick={() => onOpen(c)} className="w-full flex items-center gap-3 py-2.5 border-b border-zinc-100 last:border-0 text-left hover:opacity-80">
          <span className="min-w-0 flex-1">
            <span className="block text-sm text-zinc-900 truncate">{c.title || 'Untitled'}</span>
            <span className="block text-xs text-zinc-500">Edited {timeAgo(c.updated_at)} ago</span>
          </span>
          {c.approval_status === 'pending' ? (
            <span className="shrink-0 h-6 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center bg-amber-50 text-amber-700">In review</span>
          ) : c.approval_status === 'rejected' ? (
            <span className="shrink-0 h-6 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center bg-rose-50 text-rose-700">Sent back</span>
          ) : (
            <span className={`shrink-0 h-6 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center capitalize ${STATUS_PILL[c.status] || STATUS_PILL.draft}`}>{c.status || 'draft'}</span>
          )}
        </button>
      ))}
    </Card>
  );
}

function Devices({ members, onOpen, i }) {
  const online = members.filter((m) => m.online).length;
  const offline = members.filter((m) => !m.online).slice(0, 4);
  return (
    <Card title="Devices" action="ZeroTier" onAction={onOpen} i={i} testId="dashboard-devices">
      <div className="flex items-end gap-2">
        <span className="text-[34px] leading-none font-bold text-zinc-900 tabular-nums">{online}</span>
        <span className="text-sm text-zinc-500 pb-1">of {members.length} online</span>
      </div>
      {offline.length > 0 && (
        <div className="mt-4">
          <div className="text-[11px] font-semibold text-zinc-400 mb-1">Offline</div>
          {offline.map((m) => <p key={m.id || m.nodeId} className="text-sm text-zinc-700 py-1 truncate">{m.name || m.nodeId || m.id}</p>)}
        </div>
      )}
    </Card>
  );
}

export default function DashboardHome() {
  const { mainSite, mainSiteSlug } = useMainSite();
  const { user } = useAuth();
  const { unread, setPanelOpen, status: myStatus, focus, setStatus: setMyStatus, setFocusSetupOpen } = useInbox();
  const focusing = myStatus === 'focus';
  const navigate = useNavigate();
  const [now, setNow] = useState(new Date());
  const [summary, setSummary] = useState(null);
  const [shows, setShows] = useState([]);
  const [devices, setDevices] = useState(null);
  const [reminder, setReminder] = useState(null);
  const [chatUnread, setChatUnread] = useState(0);

  const siteType = mainSite?.site_type || 'radio';
  const features = useMemo(() => new Set(mainSite?.enabled_features || []), [mainSite?.enabled_features]);
  const isRadio = siteType === 'radio';
  const go = useCallback((path) => navigate(`/${mainSiteSlug}/${path}`), [navigate, mainSiteSlug]);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!mainSite?.id) return undefined;
    const load = () => {
      axios.get(`${API}/dashboard/summary`).then(({ data }) => setSummary(data)).catch(() => setSummary({}));
      inboxApi.reminders('upcoming').then((r) => setReminder(r[0] || null)).catch(() => {});
    };
    load();
    if (isRadio) {
      const today = dayKey(new Date());
      axios.get(`${API}/shows`, { params: { date_from: today, date_to: today } })
        .then(({ data }) => setShows(Array.isArray(data) ? data : data.shows || [])).catch(() => {});
    }
    if (features.has('zerotier') || siteType === 'technical') {
      axios.get(`${API}/zerotier/${mainSite.id}/members`).then(({ data }) => setDevices(Array.isArray(data) ? data : data.members || [])).catch(() => {});
    }
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [mainSite?.id, isRadio, siteType, features]);

  useEffect(() => {
    const onUnread = (e) => setChatUnread(e.detail?.total || 0);
    window.addEventListener('clara:chat-unread', onUnread);
    axios.get(`${API}/chat/unread-count`).then(({ data }) => setChatUnread(data?.total || 0)).catch(() => {});
    return () => window.removeEventListener('clara:chat-unread', onUnread);
  }, []);

  const hour = now.getHours();
  const greeting = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const firstName = user?.name?.split(' ')[0] || '';

  const attention = useMemo(() => {
    const s = summary || {};
    const list = [];
    if (s.approvals_waiting) list.push({ id: 'approvals', icon: ClipboardCheck, tint: 'bg-violet-50 text-violet-600', value: s.approvals_waiting, label: `article${s.approvals_waiting === 1 ? '' : 's'} to review`, onClick: () => go('approvals') });
    if (s.sent_back) list.push({ id: 'sent-back', icon: CornerUpLeft, tint: 'bg-rose-50 text-rose-600', value: s.sent_back, label: 'sent back to you', onClick: () => go('content') });
    if (s.article_todos) list.push({ id: 'article-todos', icon: CheckCircle2, tint: 'bg-[#7380b6]/10 text-[#5f6ca3]', value: s.article_todos, label: `to-do${s.article_todos === 1 ? '' : 's'} on articles`, onClick: () => setPanelOpen(true) });
    if (s.tasks?.overdue) list.push({ id: 'overdue', icon: AlarmClock, tint: 'bg-amber-50 text-amber-700', value: s.tasks.overdue, label: `overdue task${s.tasks.overdue === 1 ? '' : 's'}`, onClick: () => go('task-boards') });
    if (unread) list.push({ id: 'inbox', icon: Bell, tint: 'bg-sky-50 text-sky-600', value: unread, label: `unread notification${unread === 1 ? '' : 's'}`, onClick: () => setPanelOpen(true) });
    if (chatUnread && features.has('team_chat')) list.push({ id: 'chat', icon: MessageCircle, tint: 'bg-emerald-50 text-emerald-600', value: chatUnread, label: `chat message${chatUnread === 1 ? '' : 's'}`, onClick: () => go('chat') });
    return list.slice(0, 4);
  }, [summary, unread, chatUnread, features, go, setPanelOpen]);

  const actions = [
    features.has('content_library') && { label: 'New article', icon: Plus, onClick: () => go('content?new=1'), primary: true },
    isRadio && features.has('calendar') && { label: 'Calendar', icon: CalendarDays, onClick: () => go('calendar') },
    isRadio && features.has('shows') && { label: 'Shows', icon: Radio, onClick: () => go('shows') },
  ].filter(Boolean).slice(0, 3);

  // Only cards with something in them; on air and devices on the left, your own work on the right.
  const left = [];
  const right = [];
  if (isRadio) left.push(<OnAir key="air" shows={shows} now={now} onOpen={(s) => go(s.id ? `shows/${s.id}` : 'shows')} onCalendar={() => go('calendar')} />);
  if (devices?.length) left.push(<Devices key="devices" i={8} members={devices} onOpen={() => go('zerotier')} />);
  if (summary?.tasks?.count) right.push(<Tasks key="tasks" i={6} tasks={summary.tasks} onOpen={(t) => go(`task-boards/${t.board_id}`)} onAll={() => go('task-boards')} />);
  if (summary?.recent?.length) right.push(<Recent key="recent" i={7} items={summary.recent} onOpen={(c) => go(`content/${c.id}`)} onAll={() => go('content')} />);
  if (!left.length && right.length > 1) left.push(right.shift());
  const cards = [...left, ...right];

  return (
    <div className="absolute inset-0 z-10 overflow-y-auto" data-testid="dashboard-home">
      <div className="max-w-[1080px] mx-auto px-4 sm:px-6 pt-8 pb-32 flex flex-col gap-8">
        <motion.header {...rise(0)} className="relative flex flex-wrap items-end gap-5 px-1">
          {focusing
            ? <FocusAmbience className="-inset-x-6 -top-6 -bottom-2" />
            : <SkyAmbience now={now} className="-inset-x-6 -top-6 -bottom-2" />}
          <div className="relative min-w-0">
            <p className="text-[13px] font-medium text-zinc-500">
              {mainSite?.name}{SITE_LABELS[siteType] ? ` · ${SITE_LABELS[siteType]}` : ''}
            </p>
            {focusing ? (
              <h1 className="mt-1 text-[34px] sm:text-[40px] leading-tight font-bold tracking-tight text-zinc-900" data-testid="focus-greeting">
                <FocusIcon />Keep focusing{firstName ? `, ${firstName}` : ''}
              </h1>
            ) : (
              <h1 className="mt-1 text-[34px] sm:text-[40px] leading-tight font-bold tracking-tight text-zinc-900"><SkyIcon now={now} />{greeting}{firstName ? `, ${firstName}` : ''}</h1>
            )}
            {focusing && (
              <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="focus-bar">
                <span className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-violet-50 text-violet-700 text-[12px] font-medium">
                  <span className="relative w-1.5 h-1.5 rounded-full bg-violet-500"><span className="absolute inset-0 rounded-full bg-violet-500 clara-ping" /></span>
                  Focus mode{focus?.since ? ` since ${hhmm(new Date(focus.since))}` : ''}{focus?.until ? ` · until ${hhmm(new Date(focus.until))}` : ''}
                </span>
                <button type="button" onClick={() => setFocusSetupOpen(true)} className="h-7 px-3 rounded-full text-[12px] font-medium text-zinc-600 hover:bg-zinc-100">Change</button>
                <button type="button" onClick={() => setMyStatus('online')} className="h-7 px-3 rounded-full text-[12px] font-medium bg-violet-500 hover:bg-violet-600 text-white" data-testid="focus-off">Turn off focus</button>
              </div>
            )}
            <p className="mt-1 text-[15px] text-zinc-500" data-testid="dashboard-clock">
              {now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} · {hhmm(now)}
              {reminder && (
                <button type="button" onClick={() => setPanelOpen(true)} className="ml-3 inline-flex items-center gap-1 text-amber-700 hover:underline">
                  {reminder.title} at {new Date(reminder.remind_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                </button>
              )}
            </p>
          </div>
          {actions.length > 0 && (
            <div className="relative ml-auto flex items-center gap-2">
              {actions.map((a) => (
                <button
                  key={a.label}
                  type="button"
                  onClick={a.onClick}
                  className={`h-11 px-4 rounded-full text-sm font-medium inline-flex items-center gap-2 transition-colors ${a.primary ? 'bg-[#7380b6] hover:bg-[#5f6ca3] text-white' : 'bg-white clara-soft text-zinc-700 hover:text-zinc-900'}`}
                  data-testid={`dashboard-action-${a.label.toLowerCase().replace(/\s+/g, '-')}`}
                >
                  {a.label}
                </button>
              ))}
            </div>
          )}
        </motion.header>

        {summary !== null && <Attention items={attention} />}

        {cards.length > 0 ? (
          left.length && right.length ? (
            <div className="grid gap-6 items-start lg:grid-cols-2">
              <div className="flex flex-col gap-6 min-w-0">{left}</div>
              <div className="flex flex-col gap-6 min-w-0">{right}</div>
            </div>
          ) : (
            <div className="grid gap-6 items-start lg:grid-cols-2">{cards}</div>
          )
        ) : summary !== null && (
          <Card i={5} title="Get started">
            <p className="text-sm text-zinc-500">Everything for {mainSite?.name} is in the menu on the left.</p>
          </Card>
        )}
      </div>
    </div>
  );
}
