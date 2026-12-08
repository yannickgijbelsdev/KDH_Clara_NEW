import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { toast } from 'sonner';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { timeAgo } from '../../lib/inbox';
import {
  isFreshLogin, openSupportQueue, setQueueSignedIn, useSince, useSupportQueue,
} from '../../lib/supportQueue';
import { KoodhMark } from './SupportQueue';
import AssigneePicker, { StaffAvatar, staffList } from './AssigneePicker';

const STATUS = {
  open: 'bg-[#004cb4]/10 text-[#004cb4]',
  searching: 'bg-amber-100 text-amber-800',
};
const ticketLink = (id) => `/network?section=support-tickets&ticket=${id}`;
const COLLAPSE_KEY = 'clara-queue-bar-collapsed';

function TicketRow({ t, staff, onOpen }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5 rounded-2xl hover:bg-zinc-50 cursor-pointer" onClick={() => onOpen(t)} data-testid={`queue-ticket-${t.id}`}>
      <span className={`w-2 h-2 rounded-full shrink-0 ${t.has_unread_admin ? 'bg-rose-500' : 'bg-transparent'}`} title={t.has_unread_admin ? 'Waiting for a reply' : ''} />
      <span className="min-w-0 flex-1">
        <span className={`block text-[13px] truncate ${t.has_unread_admin ? 'font-semibold text-zinc-900' : 'text-zinc-800'}`}>{t.subject}</span>
        <span className="block text-[11px] text-zinc-400 truncate">
          {[t.site_name, t.user_name, `${timeAgo(t.updated_at || t.created_at)} ago`].filter(Boolean).join(' · ')}
        </span>
      </span>
      {STATUS[t.status] && <span className={`shrink-0 h-5 px-2 rounded-full text-[10.5px] font-semibold inline-flex items-center ${STATUS[t.status]}`}>{t.status === 'open' ? 'Open' : 'In progress'}</span>}
      <AssigneePicker ticket={t} staff={staff} compact />
    </li>
  );
}

function Colleague({ p }) {
  const since = useSince(p.signed_in ? p.signed_in_at : null);
  return (
    <li className="flex items-center gap-3 py-2">
      <StaffAvatar person={p} size="w-8 h-8" dot />
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] text-zinc-900 truncate">{p.name}</span>
        <span className="block text-[11px] text-zinc-400">
          {p.signed_in ? `In the queue${since ? ` · ${since}` : ''}` : 'Not in the queue'}{p.online ? '' : ' · offline'}
        </span>
      </span>
    </li>
  );
}

/** Shown once after signing in: the queue, the open tickets and who else is on. */
function WelcomePopup({ data, staff, onClose }) {
  const navigate = useNavigate();
  const since = useSince(data.queue.signed_in ? data.queue.signed_in_at : null);
  const tickets = data.tickets || [];
  const colleagues = staff.filter((p) => !p.isMe);
  const open = (t) => { onClose(); navigate(ticketLink(t.id)); };

  return (
    <motion.div className="fixed inset-0 z-[185] flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="absolute inset-0 bg-black/30 backdrop-blur-[2px]" onClick={onClose} />
      <motion.div
        initial={{ y: 16, scale: 0.97 }} animate={{ y: 0, scale: 1 }}
        className="relative w-full max-w-lg max-h-[88vh] flex flex-col bg-white rounded-[28px] clara-soft shadow-2xl overflow-hidden"
        role="dialog" aria-modal="true" data-testid="support-queue-welcome"
      >
        <div className="px-7 pt-7 pb-5">
          <div className="flex items-center gap-3">
            <span className="w-11 h-11 rounded-2xl bg-[#004cb4]/10 flex items-center justify-center"><KoodhMark className="w-7 h-7" /></span>
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-semibold text-zinc-900">Koodh Support Queue</h2>
              <p className="text-[13px] text-zinc-500">Welcome back, {data.me?.name?.split(' ')[0]}</p>
            </div>
            <button type="button" onClick={onClose} className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:bg-zinc-100" aria-label="Close"><X className="w-4 h-4" /></button>
          </div>
          {data.queue.signed_in ? (
            <div className="mt-5 flex items-center gap-3 rounded-2xl bg-emerald-50 px-4 py-3">
              <span className="relative inline-flex w-2.5 h-2.5"><span className="absolute inset-0 rounded-full bg-emerald-500 clara-ping" /><span className="relative w-2.5 h-2.5 rounded-full bg-emerald-500" /></span>
              <span className="min-w-0 flex-1 text-[13px] text-emerald-800">You're signed in to the Koodh Support Queue</span>
              <span className="font-mono text-[15px] font-semibold text-emerald-800 tabular-nums" data-testid="queue-timer">{since}</span>
            </div>
          ) : (
            <div className="mt-5 flex items-center gap-3 rounded-2xl bg-zinc-50 px-4 py-3">
              <span className="w-2.5 h-2.5 rounded-full bg-zinc-300" />
              <span className="min-w-0 flex-1 text-[13px] text-zinc-600">You're signed out of the queue</span>
              <button type="button" onClick={() => setQueueSignedIn({ signed_in: true }).then(() => toast.success('Signed in to the Support Queue')).catch(() => {})} className="h-8 px-3.5 rounded-full bg-zinc-900 text-white text-xs font-medium">Sign in</button>
            </div>
          )}
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            {[[data.stats.open, 'Open'], [data.stats.waiting, 'Waiting for reply'], [data.stats.mine || 0, 'On your name']].map(([n, l]) => (
              <div key={l} className="rounded-2xl bg-zinc-50 px-3 py-2.5"><div className="text-xl font-semibold text-zinc-900 tabular-nums">{n}</div><div className="text-[11px] text-zinc-500">{l}</div></div>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 pb-2 border-t border-zinc-100">
          <p className="px-3 pt-4 pb-1 text-[11px] font-semibold text-zinc-400">Open tickets</p>
          {tickets.length ? (
            <ul>{tickets.map((t) => <TicketRow key={t.id} t={t} staff={staff} onOpen={open} />)}</ul>
          ) : (
            <p className="px-3 py-3 text-[13px] text-zinc-500">No open tickets. Quiet day.</p>
          )}
          {colleagues.length > 0 && (
            <>
              <p className="px-3 pt-4 pb-1 text-[11px] font-semibold text-zinc-400">Colleagues</p>
              <ul className="px-3 pb-3 divide-y divide-zinc-100">{colleagues.map((p) => <Colleague key={p.id} p={p} />)}</ul>
            </>
          )}
        </div>

        <div className="px-7 py-4 border-t border-zinc-100 flex gap-2">
          <button type="button" onClick={() => { onClose(); navigate('/network?section=support-tickets'); }} className="flex-1 h-11 rounded-full bg-[#004cb4] hover:bg-[#003f96] text-white text-sm font-medium">Open the queue</button>
          <button type="button" onClick={onClose} className="h-11 px-5 rounded-full text-sm font-medium text-zinc-600 hover:bg-zinc-100" data-testid="support-queue-welcome-close">Got it</button>
        </div>
      </motion.div>
    </motion.div>
  );
}

/** The bar on top of every page for Koodh Support, while signed in to the queue. */
export default function SupportQueueBar() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isStaff = !!user?.is_support_staff;
  const data = useSupportQueue(isStaff);
  const [welcome, setWelcome] = useState(false);
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; } });
  const [list, setList] = useState(false);

  const signedIn = !!(isStaff && data?.is_staff && data.queue?.signed_in);
  const since = useSince(signedIn ? data.queue.signed_in_at : null);

  useEffect(() => { if (isStaff && isFreshLogin()) setWelcome(true); }, [isStaff]);
  useEffect(() => {
    document.documentElement.classList.toggle('clara-queue-on', signedIn);
    return () => document.documentElement.classList.remove('clara-queue-on');
  }, [signedIn]);

  if (!isStaff || !data?.is_staff) return null;
  const staff = staffList(data);
  const onlineColleagues = staff.filter((p) => !p.isMe && p.online && p.signed_in);
  const tickets = data.tickets || [];
  const waiting = data.stats?.waiting || 0;
  const setCollapse = (v) => { setCollapsed(v); setList(false); try { localStorage.setItem(COLLAPSE_KEY, v ? '1' : '0'); } catch { /* ignore */ } };

  return createPortal(
    <>
      {signedIn && (
        <div
          className={`fixed z-[96] top-3 [.clara-dev-on_&]:top-[68px] left-1/2 -translate-x-1/2 ${collapsed ? 'w-auto' : 'w-[calc(100vw-32px)] max-w-xl'}`}
          data-testid="support-queue-bar"
        >
          <div className="rounded-full bg-white clara-soft shadow-[0_18px_50px_rgba(16,24,40,0.16)] pl-2 pr-2 py-2 flex items-center gap-3">
            <button type="button" onClick={() => (collapsed ? setCollapse(false) : openSupportQueue())} className="shrink-0 h-8 px-3 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 bg-[#004cb4]/10 text-[#004cb4] hover:bg-[#004cb4]/15">
              <KoodhMark className="w-3.5 h-3.5" />Koodh Support Queue
            </button>
            <span className="shrink-0 font-mono text-[13px] font-semibold text-zinc-800 tabular-nums" title="Time signed in to the queue" data-testid="support-queue-bar-timer">{since}</span>
            <button
              type="button"
              onClick={() => setQueueSignedIn({ on_duty: !data.queue.on_duty }).then((q) => toast.success(q.on_duty ? 'On duty: you stay in the queue when you sign out' : 'Off duty: signing out of Clara takes you out of the queue')).catch(() => toast.error('Could not change this'))}
              className={`shrink-0 h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${data.queue.on_duty ? 'bg-[#004cb4] text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`}
              title={data.queue.on_duty ? 'On duty: you stay in the queue after signing out of Clara' : 'Not on duty: signing out of Clara also takes you out of the queue'}
              aria-pressed={!!data.queue.on_duty}
              data-testid="support-queue-on-duty"
            >
              <span className={`w-1.5 h-1.5 rounded-full ${data.queue.on_duty ? 'bg-white' : 'bg-zinc-400'}`} />
              On duty
            </button>
            {!collapsed && (
              <>
                <button type="button" onClick={() => setList((v) => !v)} className={`shrink-0 h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 ${waiting ? 'bg-rose-100 text-rose-700' : 'bg-zinc-100 text-zinc-700'} hover:brightness-95`} data-testid="support-queue-bar-tickets">
                  {tickets.length} open{waiting ? ` · ${waiting} waiting` : ''}
                  {list ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                <div className="min-w-0 flex-1 flex items-center justify-end">
                  {onlineColleagues.length > 0 ? (
                    <div className="flex items-center -space-x-1.5" data-testid="support-queue-bar-colleagues">
                      {onlineColleagues.slice(0, 5).map((p) => (
                        <span key={p.id} title={`${p.name} · in the queue`} className="ring-2 ring-white rounded-full"><StaffAvatar person={p} size="w-7 h-7" /></span>
                      ))}
                      {onlineColleagues.length > 5 && <span className="ml-2 text-[11px] text-zinc-400">+{onlineColleagues.length - 5}</span>}
                    </div>
                  ) : (
                    <span className="text-[11px] text-zinc-400 truncate">No colleagues online</span>
                  )}
                </div>
              </>
            )}
            <button type="button" onClick={() => setCollapse(!collapsed)} className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:bg-zinc-100" aria-label={collapsed ? 'Expand' : 'Make smaller'} title={collapsed ? 'Expand' : 'Make smaller'}>
              {collapsed ? <ChevronDown className="w-4 h-4" /> : <X className="w-4 h-4" />}
            </button>
          </div>

          <AnimatePresence>
            {list && !collapsed && (
              <motion.div
                initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
                className="mt-2 rounded-3xl bg-white clara-soft shadow-[0_18px_50px_rgba(16,24,40,0.18)] p-2 max-h-[60vh] overflow-y-auto"
                data-testid="support-queue-bar-list"
              >
                {tickets.length ? (
                  <ul>{tickets.map((t) => <TicketRow key={t.id} t={t} staff={staff} onOpen={(x) => { setList(false); navigate(ticketLink(x.id)); }} />)}</ul>
                ) : (
                  <p className="px-3 py-3 text-[13px] text-zinc-500">No open tickets.</p>
                )}
                {staff.length > 1 && (
                  <>
                    <p className="px-3 pt-3 pb-1 text-[11px] font-semibold text-zinc-400 border-t border-zinc-100 mt-1">Colleagues</p>
                    <ul className="px-3 pb-1 divide-y divide-zinc-100">{staff.filter((p) => !p.isMe).map((p) => <Colleague key={p.id} p={p} />)}</ul>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      <AnimatePresence>
        {welcome && <WelcomePopup data={data} staff={staff} onClose={() => setWelcome(false)} />}
      </AnimatePresence>
    </>,
    document.body,
  );
}
