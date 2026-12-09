import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { AnimatePresence, motion } from 'framer-motion';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { confirmAction } from '../../lib/dialogs';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const SNOOZE = 'clara-rec-review-snooze';

/*
 * After 30 days, whoever made a call recording decides: keep it or delete it.
 * All at once, or one by one. Kept recordings are asked about again 30 days
 * later; nothing is deleted without a choice. "Later" asks again tomorrow.
 */

const when = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
};
const length = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');
const size = (b) => (b ? (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`) : '');

export default function RecordingReview() {
  const { user } = useAuth();
  const [items, setItems] = useState(null);
  const [choice, setChoice] = useState({}); // id -> keep | delete
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      if (Number(localStorage.getItem(SNOOZE) || 0) > Date.now()) return;
    } catch { /* storage unavailable */ }
    try {
      const { data } = await axios.get(`${API}/team-calls/recordings/review`);
      const list = data.recordings || [];
      setItems(list.length ? list : null);
      setChoice(Object.fromEntries(list.map((r) => [r.id, 'keep'])));
    } catch { /* try again later */ }
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    const first = setTimeout(load, 4000);
    const again = setInterval(load, 6 * 3600 * 1000);
    return () => { clearTimeout(first); clearInterval(again); };
  }, [user, load]);

  const later = () => {
    try { localStorage.setItem(SNOOZE, String(Date.now() + 24 * 3600 * 1000)); } catch { /* storage unavailable */ }
    setItems(null);
  };

  const save = async (all) => {
    const decisions = items.map((r) => ({ call_id: r.call_id, id: r.id, action: all || choice[r.id] || 'keep' }));
    const toDelete = decisions.filter((d) => d.action === 'delete').length;
    if (toDelete && !(await confirmAction(`Delete ${toDelete} recording${toDelete === 1 ? '' : 's'} for good? This can't be undone.`))) return;
    setBusy(true);
    try {
      const { data } = await axios.post(`${API}/team-calls/recordings/review`, { decisions });
      const parts = [data.kept && `${data.kept} kept`, data.deleted && `${data.deleted} deleted`].filter(Boolean);
      toast.success(parts.length ? `Recordings: ${parts.join(', ')}` : 'Done', { description: data.kept ? 'Kept recordings are asked about again in 30 days.' : undefined });
      setItems(null);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not save your choice. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const keepN = items ? items.filter((r) => choice[r.id] !== 'delete').length : 0;
  return (
    <AnimatePresence>
      {items && (
        <motion.div className="fixed inset-0 z-[150] bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} data-testid="recording-review">
          <motion.div role="dialog" aria-modal="true" aria-labelledby="rec-review-title"
            initial={{ y: 12, scale: 0.98, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} exit={{ y: 8, opacity: 0 }}
            className="w-full max-w-2xl bg-white rounded-[28px] clara-soft shadow-[0_30px_80px_rgba(16,24,40,0.28)] flex flex-col max-h-[86vh]">
            <div className="px-6 pt-6 pb-4">
              <h2 id="rec-review-title" className="text-lg font-semibold text-zinc-900">Keep your call recordings?</h2>
              <p className="text-sm text-zinc-500 mt-1">
                {items.length === 1 ? 'This recording is' : `These ${items.length} recordings are`} more than 30 days old. Keep or delete them — all at once, or one by one.
              </p>
            </div>
            <div className="px-6 overflow-y-auto flex-1 space-y-2" data-testid="recording-review-list">
              {items.map((r) => (
                <div key={r.id} className="flex items-center gap-3 rounded-2xl border border-zinc-200 px-4 py-3" data-testid={`rec-review-${r.id}`}>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-zinc-900 truncate">
                      {r.video ? 'Video call' : 'Audio call'}{r.with?.length ? ` with ${r.with.join(', ')}` : ''}
                    </div>
                    <div className="text-[12px] text-zinc-500">{[when(r.at), length(r.seconds), size(r.size)].filter(Boolean).join(' · ')}{r.kept_before ? ' · kept before' : ''}</div>
                  </div>
                  <div className="flex items-center gap-0.5 bg-zinc-100 rounded-full p-0.5 shrink-0" role="radiogroup" aria-label="Keep or delete">
                    {[['keep', 'Keep'], ['delete', 'Delete']].map(([k, l]) => (
                      <button key={k} type="button" role="radio" aria-checked={choice[r.id] === k} data-testid={`rec-review-${r.id}-${k}`}
                        onClick={() => setChoice((c) => ({ ...c, [r.id]: k }))}
                        className={`h-8 px-3 rounded-full text-xs font-medium transition-colors ${choice[r.id] === k ? (k === 'delete' ? 'bg-rose-600 text-white' : 'bg-zinc-900 text-white') : 'text-zinc-600 hover:text-zinc-900'}`}>{l}</button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="px-6 py-5 border-t border-zinc-100 mt-4 flex flex-wrap items-center gap-2">
              <button type="button" onClick={later} disabled={busy} className="h-10 px-3 text-sm text-zinc-500 hover:text-zinc-900" data-testid="rec-review-later">Ask me tomorrow</button>
              <span className="flex-1" />
              <button type="button" onClick={() => save('delete')} disabled={busy} data-testid="rec-review-delete-all"
                className="h-10 px-4 rounded-full text-sm font-medium text-rose-600 hover:bg-rose-50">Delete all</button>
              <button type="button" onClick={() => save('keep')} disabled={busy} data-testid="rec-review-keep-all"
                className="h-10 px-4 rounded-full text-sm font-medium border border-zinc-200 hover:bg-zinc-50">Keep all</button>
              {items.length > 1 && (
                <button type="button" onClick={() => save(null)} disabled={busy} data-testid="rec-review-save"
                  className="h-10 px-5 rounded-full text-sm font-medium bg-[#7380b6] hover:bg-[#5f6ca3] text-white">
                  Save ({keepN} keep · {items.length - keepN} delete)
                </button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
