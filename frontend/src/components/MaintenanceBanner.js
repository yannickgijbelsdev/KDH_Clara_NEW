/* eslint-disable */
import { useEffect, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle } from '@phosphor-icons/react/dist/csr/CheckCircle';
import { Info } from '@phosphor-icons/react/dist/csr/Info';
import { Warning } from '@phosphor-icons/react/dist/csr/Warning';
import { Wrench } from '@phosphor-icons/react/dist/csr/Wrench';
import { X } from '@phosphor-icons/react/dist/csr/X';

const API = process.env.REACT_APP_BACKEND_URL;

const SEVERITY_STYLES = {
  info:        { tone: 'info', icon: Info },
  success:     { tone: 'success', icon: CheckCircle },
  warning:     { tone: 'warning', icon: Warning },
  maintenance: { tone: 'info', icon: Wrench },
};

/**
 * MaintenanceBanner — fetches active broadcast banners and shows them stacked at the top.
 * Each banner can be dismissed locally (per-tab via sessionStorage).
 */
export default function MaintenanceBanner({ mainSiteId = '' }) {
  const { token } = useAuth();
  const [banners, setBanners] = useState([]);
  const [dismissed, setDismissed] = useState(() => {
    try { return new Set(JSON.parse(sessionStorage.getItem('clara_dismissed_banners') || '[]')); }
    catch { return new Set(); }
  });

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const load = async () => {
      try {
        const r = await axios.get(`${API}/api/notifications/active-banner`, {
          headers: { Authorization: `Bearer ${token}` },
          params: { main_site_id: mainSiteId || '' },
        });
        if (!cancelled) setBanners(Array.isArray(r.data) ? r.data : []);
      } catch (e) {
        if (!cancelled) setBanners([]);
      }
    };
    load();
    const id = setInterval(load, 60_000); // refresh every minute
    return () => { cancelled = true; clearInterval(id); };
  }, [token, mainSiteId]);

  const handleDismiss = (id) => {
    const next = new Set(dismissed);
    next.add(id);
    setDismissed(next);
    try { sessionStorage.setItem('clara_dismissed_banners', JSON.stringify(Array.from(next))); }
    catch { /* ignore */ }
  };

  const visible = banners.filter((b) => !dismissed.has(b.id));
  if (visible.length === 0) return null;

  return (
    <div
      className="fixed top-[84px] left-1/2 -translate-x-1/2 z-[70] flex flex-col items-center gap-2 w-[calc(100vw-32px)] max-w-[640px] pointer-events-none"
      data-testid="maintenance-banner-stack"
    >
      <AnimatePresence>
        {visible.map((b) => {
          const cfg = SEVERITY_STYLES[b.severity] || SEVERITY_STYLES.info;
          const Icon = cfg.icon;
          const body = (b.body || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
          return (
            <motion.div
              key={b.id}
              layout
              initial={{ y: -16, opacity: 0, scale: 0.98 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: -16, opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
              className="clara-toast pointer-events-auto relative !w-full"
              role="status"
              data-testid={`banner-${b.id}`}
            >
              <span className={`clara-toast-icon clara-toast-icon--${cfg.tone} shrink-0`}>
                <Icon size={18} />
              </span>
              <div className="clara-toast-content">
                <span className="clara-toast-title">{b.title}</span>
                {body && <span className="clara-toast-desc">{body}</span>}
              </div>
              <button
                type="button"
                onClick={() => handleDismiss(b.id)}
                className="self-center shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition-colors"
                aria-label="Dismiss"
                data-testid={`banner-dismiss-${b.id}`}
              >
                <X size={14} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
