import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Info, Megaphone, PartyPopper, TriangleAlert, Wrench, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useInbox } from '../../lib/inbox';
import { KoodhMark } from '../support/SupportQueue';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const LOOK = {
  info: { icon: Info, chip: 'bg-sky-100 text-sky-700', label: 'Announcement' },
  success: { icon: PartyPopper, chip: 'bg-emerald-100 text-emerald-700', label: "What's new" },
  warning: { icon: TriangleAlert, chip: 'bg-amber-100 text-amber-800', label: 'Heads up' },
  maintenance: { icon: Wrench, chip: 'bg-rose-100 text-rose-700', label: 'Maintenance' },
};

function Body({ text }) {
  return text ? <p className="text-[13px] text-zinc-600 whitespace-pre-wrap">{text}</p> : null;
}

/** Messages from Koodh Support: a banner, a pop-up, or a note after signing in. */
export default function Announcements() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { subscribe } = useInbox();
  const [items, setItems] = useState([]);
  const [fresh, setFresh] = useState(false);

  const load = useCallback(() => {
    axios.get(`${API}/announcements/active`).then(({ data }) => setItems(data.announcements || [])).catch(() => {});
  }, []);

  useEffect(() => {
    if (!user) { setItems([]); return undefined; }
    // "After sign-in" messages only show in the session that just signed in.
    try {
      if (sessionStorage.getItem('clara-fresh-login') === '1') {
        setFresh(true);
        sessionStorage.removeItem('clara-fresh-login');
      }
    } catch { /* storage unavailable */ }
    load();
    const t = setInterval(load, 120000);
    return () => clearInterval(t);
  }, [user, load]);

  useEffect(() => subscribe((n) => { if ((n.group || '').startsWith('announcement:')) load(); }), [subscribe, load]);

  const dismiss = (a) => {
    setItems((cur) => cur.filter((x) => x.id !== a.id));
    axios.post(`${API}/announcements/${a.id}/dismiss`).catch(() => {});
  };

  const open = (a) => {
    dismiss(a);
    if (!a.link) return;
    if (a.link.startsWith('/')) navigate(a.link);
    else window.open(a.link, '_blank', 'noopener');
  };

  if (!user) return null;
  const banners = items.filter((a) => a.style === 'banner');
  const modal = items.find((a) => a.style === 'popup') || (fresh ? items.find((a) => a.style === 'login') : null);
  const banner = banners[0];

  return createPortal(
    <>
      <AnimatePresence>
        {banner && (
          <motion.div
            key={banner.id}
            initial={{ x: '-50%', y: -20, opacity: 0 }}
            animate={{ x: '-50%', y: 0, opacity: 1 }}
            exit={{ x: '-50%', y: -20, opacity: 0 }}
            className="fixed z-[95] top-3 [.clara-dev-on_&]:top-[68px] left-1/2 w-[calc(100vw-32px)] max-w-xl rounded-full bg-white clara-soft shadow-[0_18px_50px_rgba(16,24,40,0.16)] pl-2 pr-2 py-2 flex items-center gap-3"
            data-testid="announcement-banner"
          >
            <span className={`shrink-0 h-8 px-3 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 ${LOOK[banner.severity]?.chip || LOOK.info.chip}`}>
              <Megaphone className="w-3.5 h-3.5" />{LOOK[banner.severity]?.label || 'Announcement'}
            </span>
            <div className="group/ann min-w-0 flex-1 outline-none" tabIndex={0} data-testid="announcement-banner-text">
              <p className="text-[13px] text-zinc-800 truncate">
                <span className="font-semibold">{banner.title}</span>{banner.body ? <span className="text-zinc-500"> — {banner.body}</span> : null}
              </p>
              {/* Full text on hover or keyboard focus: the line above is cut off. */}
              <div
                role="tooltip"
                className="pointer-events-none absolute left-0 right-0 top-full mt-2 rounded-3xl bg-white clara-soft shadow-[0_18px_50px_rgba(16,24,40,0.18)] px-5 py-4 text-[13px] leading-relaxed text-zinc-800 opacity-0 -translate-y-1 transition-[opacity,transform] duration-200 group-hover/ann:opacity-100 group-hover/ann:translate-y-0 group-focus/ann:opacity-100 group-focus/ann:translate-y-0"
                data-testid="announcement-banner-full"
              >
                <div className="font-semibold text-zinc-900">{banner.title}</div>
                {banner.body && <div className="mt-1 text-zinc-600 whitespace-pre-line break-words">{banner.body}</div>}
              </div>
            </div>
            {banners.length > 1 && <span className="text-[11px] text-zinc-400 shrink-0">+{banners.length - 1}</span>}
            {banner.link && (
              <button type="button" onClick={() => open(banner)} className="shrink-0 h-8 px-3 rounded-full bg-zinc-900 text-white text-xs font-medium inline-flex items-center gap-1">Open <ArrowRight className="w-3 h-3" /></button>
            )}
            <button type="button" onClick={() => dismiss(banner)} className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:bg-zinc-100" aria-label="Close" data-testid="announcement-banner-close"><X className="w-4 h-4" /></button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {modal && (
          <motion.div key={modal.id} className="fixed inset-0 z-[180] flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="absolute inset-0 bg-black/30 backdrop-blur-[2px]" />
            <motion.div
              initial={{ y: 16, scale: 0.97 }}
              animate={{ y: 0, scale: 1 }}
              className="relative w-full max-w-md bg-white rounded-[28px] clara-soft shadow-2xl p-7"
              role="dialog"
              aria-modal="true"
              data-testid="announcement-popup"
            >
              {(() => {
                const look = LOOK[modal.severity] || LOOK.info;
                const Icon = look.icon;
                return (
                  <>
                    <div className="flex items-center gap-2">
                      <span className={`h-7 px-3 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 ${look.chip}`}><Icon className="w-3.5 h-3.5" />{look.label}</span>
                      <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-zinc-400"><KoodhMark className="w-4 h-4" /> Koodh Support</span>
                    </div>
                    <h2 className="mt-4 text-xl font-semibold text-zinc-900">{modal.title}</h2>
                    <div className="mt-2"><Body text={modal.body} /></div>
                    <div className="mt-6 flex gap-2">
                      {modal.link && <button type="button" onClick={() => open(modal)} className="flex-1 h-11 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium inline-flex items-center justify-center gap-1.5">Take a look <ArrowRight className="w-4 h-4" /></button>}
                      <button type="button" onClick={() => dismiss(modal)} className={`${modal.link ? '' : 'flex-1 bg-zinc-900 text-white'} h-11 px-5 rounded-full text-sm font-medium ${modal.link ? 'text-zinc-600 hover:bg-zinc-100' : ''}`} data-testid="announcement-popup-close">Got it</button>
                    </div>
                  </>
                );
              })()}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>,
    document.body,
  );
}
