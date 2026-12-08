/* eslint-disable */
import { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../ui/button';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

const API = process.env.REACT_APP_BACKEND_URL;

export default function ForcePasswordChangeModal() {
  const { user, token, logout } = useAuth();
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  if (!user?.force_password_change) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (newPw.length < 8) { setError('Password must be at least 8 characters'); return; }
    if (newPw !== confirmPw) { setError('Passwords do not match'); return; }

    setSaving(true);
    try {
      const res = await fetch(`${API}/api/auth/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ current_password: currentPw, new_password: newPw }),
      });
      if (res.ok) {
        toast.success('Password changed! Please log in again.');
        logout();
      } else {
        const d = await res.json().catch(() => ({}));
        setError(d.detail || 'Failed to change password');
      }
    } catch {
      setError('Connection error');
    }
    setSaving(false);
  };

  const checks = [
    { ok: newPw.length >= 8, label: '8 characters or more' },
    { ok: /[A-Z]/.test(newPw) && /[a-z]/.test(newPw), label: 'Upper and lower case' },
    { ok: /\d/.test(newPw), label: 'A number' },
    { ok: /[^A-Za-z0-9]/.test(newPw), label: 'A symbol' },
  ];
  const score = checks.filter(c => c.ok).length;
  const barColor = ['#e4e4e7', '#f43f5e', '#f59e0b', '#7380b6', '#10b981'][score];
  const field = 'h-12 w-full rounded-2xl border border-black/[0.08] bg-white px-4 text-[15px] text-zinc-900 transition-[border-color,box-shadow] focus:outline-none focus:border-[#7380b6]/60 focus:ring-4 focus:ring-[#7380b6]/15';

  return (
    <div className="fixed inset-0 z-[9999] clara-canvas-bg flex items-center justify-center p-4" data-testid="force-password-modal">
      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        className="clara-card p-8 sm:p-10 w-full max-w-[440px]"
      >
        <h2 className="font-display text-[28px] leading-tight font-semibold tracking-[-0.02em] text-zinc-900">Choose a new password</h2>
        <p className="text-[15px] text-zinc-500 mt-1.5 mb-8">You signed in with a temporary password, or an administrator asked you to change it.</p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-sm font-medium text-zinc-700 mb-2 block">Current password</label>
            <input type="password" autoComplete="current-password" value={currentPw} onChange={e => setCurrentPw(e.target.value)}
              className={field} required autoFocus data-testid="current-password-input" />
          </div>
          <div>
            <label className="text-sm font-medium text-zinc-700 mb-2 block">New password</label>
            <input type="password" autoComplete="new-password" value={newPw} onChange={e => setNewPw(e.target.value)}
              className={field} required minLength={8} data-testid="new-password-input" />
            <div className="mt-3 h-1.5 rounded-full bg-black/[0.05] overflow-hidden">
              <motion.div className="h-full rounded-full" animate={{ width: `${(score / 4) * 100}%`, backgroundColor: barColor }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }} />
            </div>
            <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5">
              {checks.map(c => (
                <li key={c.label} className={`flex items-center gap-2 text-[12px] transition-colors ${c.ok ? 'text-zinc-800' : 'text-zinc-400'}`}>
                  <motion.span className="w-1.5 h-1.5 rounded-full" animate={{ backgroundColor: c.ok ? '#10b981' : '#d4d4d8', scale: c.ok ? [1, 1.6, 1] : 1 }} transition={{ duration: 0.35 }} />
                  {c.label}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <label className="text-sm font-medium text-zinc-700 mb-2 block">Repeat new password</label>
            <input type="password" autoComplete="new-password" value={confirmPw} onChange={e => setConfirmPw(e.target.value)}
              className={field} required data-testid="confirm-password-input" />
          </div>

          <AnimatePresence>
            {error && (
              <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
                className="text-sm text-rose-600" data-testid="password-error">{error}</motion.p>
            )}
          </AnimatePresence>

          <Button type="submit" disabled={saving} className="w-full h-12 text-[15px] !mt-7" data-testid="change-password-btn">
            {saving ? <><Loader2 className="w-4 h-4 animate-spin" />Saving…</> : 'Save new password'}
          </Button>
          <button type="button" onClick={logout} className="w-full text-center text-[13px] text-zinc-500 hover:text-zinc-900 transition-colors">
            Sign out instead
          </button>
        </form>
      </motion.div>
    </div>
  );
}
