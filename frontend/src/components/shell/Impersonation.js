import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { toast } from 'sonner';
import { ArrowRight, Eye, Loader2, Undo2 } from 'lucide-react';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { useAuth } from '../../context/AuthContext';
import { getAvatarUrl } from '../../utils/avatar';

const ROLE_LABELS = { admin: 'Admin', news_admin: 'News admin', editor: 'Editor', presenter: 'Presenter', viewer: 'Viewer' };

function Face({ user, size = 56, className = '' }) {
  return <img src={getAvatarUrl(user)} alt="" className={`rounded-full object-cover bg-zinc-100 ${className}`} style={{ width: size, height: size }} />;
}

function since(iso) {
  if (!iso) return '';
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** Full-screen moment while Clara swaps accounts, so the switch is unmistakable. */
function SwitchOverlay({ from, to, back }) {
  return (
    <motion.div
      className="fixed inset-0 z-[3000] flex items-center justify-center bg-white/80 backdrop-blur-md"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <div className="text-center">
        <div className="flex items-center justify-center gap-5">
          <motion.div initial={{ x: 20, opacity: 0 }} animate={{ x: 0, opacity: 1 }}><Face user={from} size={64} className="ring-4 ring-white shadow-lg" /></motion.div>
          <motion.div initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: 0.1 }} className="w-10 h-10 rounded-full bg-[#7380b6] text-white flex items-center justify-center">
            {back ? <Undo2 className="w-5 h-5" /> : <ArrowRight className="w-5 h-5" />}
          </motion.div>
          <motion.div initial={{ x: -20, opacity: 0 }} animate={{ x: 0, opacity: 1 }}><Face user={to} size={64} className="ring-4 ring-white shadow-lg" /></motion.div>
        </div>
        <p className="mt-5 text-base font-semibold text-zinc-900">{back ? `Back to your own account` : `Opening Clara as ${to?.name}`}</p>
        <p className="text-sm text-zinc-500 mt-1 inline-flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> One moment</p>
      </div>
    </motion.div>
  );
}

/**
 * Confirmation before viewing Clara as someone else.
 * Usage: <ImpersonateDialog member={m} role="editor" onClose={...} after="/grk" />
 */
export function ImpersonateDialog({ member, role, onClose, after }) {
  const { user, switchToUser } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [overlay, setOverlay] = useState(false);

  const start = async () => {
    setBusy(true);
    setOverlay(true);
    try {
      await switchToUser(member.id);
      await new Promise((r) => setTimeout(r, 650));
      onClose();
      if (after) navigate(after);
    } catch (e) {
      toast.error(e.response?.data?.detail || `Could not open Clara as ${member.name}`);
    } finally {
      setBusy(false);
      setOverlay(false);
    }
  };

  return (
    <>
      <AlertDialog.Root open={!!member} onOpenChange={(o) => !o && !busy && onClose()}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-[2000] bg-black/30 backdrop-blur-[2px]" />
          <AlertDialog.Content className="fixed left-1/2 top-1/2 z-[2001] -translate-x-1/2 -translate-y-1/2 w-[calc(100vw-32px)] max-w-[420px] bg-white rounded-[28px] clara-soft p-7 text-center focus:outline-none" data-testid="impersonate-dialog">
            {member && (
              <>
                <div className="flex items-center justify-center gap-3">
                  <Face user={user} size={52} />
                  <ArrowRight className="w-5 h-5 text-zinc-400" />
                  <Face user={member} size={52} className="ring-4 ring-[#7380b6]/20" />
                </div>
                <AlertDialog.Title className="text-lg font-semibold text-zinc-900 mt-5">View Clara as {member.name}?</AlertDialog.Title>
                <AlertDialog.Description className="text-sm text-zinc-500 mt-1">
                  {role ? `${ROLE_LABELS[role] || role} · ` : ''}{member.email}
                </AlertDialog.Description>
                <ul className="text-left text-sm text-zinc-600 mt-5 space-y-2 rounded-2xl bg-zinc-50 p-4">
                  <li className="flex gap-2"><Eye className="w-4 h-4 mt-0.5 shrink-0 text-[#7380b6]" />You see exactly what they see, with their rights.</li>
                  <li className="flex gap-2"><span className="w-4 text-center text-[#7380b6]">•</span>Anything you change is done as them and logged with your name.</li>
                  <li className="flex gap-2"><Undo2 className="w-4 h-4 mt-0.5 shrink-0 text-[#7380b6]" />Return to your own account any time from the bar at the bottom.</li>
                </ul>
                <div className="flex flex-col gap-2 mt-6">
                  <button type="button" onClick={start} disabled={busy} className="h-11 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-60" data-testid="impersonate-confirm">
                    View as {member.name.split(' ')[0]}
                  </button>
                  <button type="button" onClick={onClose} disabled={busy} className="h-10 rounded-full text-sm text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100">Cancel</button>
                </div>
              </>
            )}
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
      <AnimatePresence>{overlay && member && <SwitchOverlay from={user} to={member} />}</AnimatePresence>
    </>
  );
}

/** Floating bar shown on every page while viewing as someone else. */
export function ImpersonationBar() {
  const { user, impersonating, exitImpersonation } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [overlay, setOverlay] = useState(null);
  const [, tick] = useState(0);
  const who = useRef(null);

  useEffect(() => {
    if (!impersonating) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, [impersonating]);

  useEffect(() => {
    document.documentElement.classList.toggle('clara-impersonating', !!impersonating);
    return () => document.documentElement.classList.remove('clara-impersonating');
  }, [impersonating]);

  const leave = async () => {
    setBusy(true);
    who.current = user;
    setOverlay({ from: user, to: impersonating });
    try {
      await exitImpersonation();
      await new Promise((r) => setTimeout(r, 600));
      const seg = window.location.pathname.split('/').filter(Boolean)[0];
      navigate(seg && seg !== 'network' ? `/${seg}/team` : '/network');
    } catch (e) {
      toast.error('Could not switch back. Sign out and in again if this keeps happening.');
    } finally {
      setBusy(false);
      setOverlay(null);
    }
  };

  return (
    <>
      <AnimatePresence>
        {impersonating && user && (
          <motion.div
            initial={{ x: '-50%', y: 40, opacity: 0 }}
            animate={{ x: '-50%', y: 0, opacity: 1 }}
            exit={{ x: '-50%', y: 40, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 30 }}
            className="fixed z-[95] bottom-6 left-1/2 flex items-center gap-3 pl-2 pr-2 py-2 rounded-full bg-zinc-900 text-white shadow-[0_18px_50px_rgba(15,23,42,0.35)]"
            data-testid="impersonation-bar"
          >
            <span className="relative">
              <Face user={user} size={36} className="ring-2 ring-[#7380b6]" />
              <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#7380b6] ring-2 ring-zinc-900 flex items-center justify-center"><Eye className="w-2.5 h-2.5" /></span>
            </span>
            <span className="pr-2 leading-tight">
              <span className="block text-[11px] text-white/60">Viewing as · {since(impersonating.started_at)}</span>
              <span className="block text-sm font-medium">{user.name}</span>
            </span>
            <button
              type="button"
              onClick={leave}
              disabled={busy}
              className="inline-flex items-center gap-2 h-9 pl-1 pr-4 rounded-full bg-white text-zinc-900 text-sm font-medium hover:bg-zinc-100 disabled:opacity-60"
              data-testid="exit-impersonation"
            >
              <Face user={impersonating} size={28} />
              Back to {impersonating.name?.split(' ')[0]}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>{overlay && <SwitchOverlay from={overlay.from} to={overlay.to} back />}</AnimatePresence>
    </>
  );
}
