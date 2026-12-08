import { useEffect, useMemo, useState } from 'react';
import LoadingSkeleton from '../../components/shell/LoadingSkeleton';
import axios from 'axios';
import { toast } from 'sonner';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Loader2, Search, X } from 'lucide-react';
import { getAvatarUrl } from '../../utils/avatar';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const roleName = (roles, slug) => roles.find((r) => r.slug === slug)?.name || (slug ? slug.replace(/_/g, ' ') : '');

/**
 * Give people from your other sites access to this site, several at once.
 * Pick a site to see its team, tick people, and choose a role for each (it
 * starts from the role they already have there when this site has it too).
 */
export default function AddFromSitesDialog({ open, onClose, mainSite, roles = [], onAdded, preset }) {
  const [people, setPeople] = useState(null);
  const [siteFilter, setSiteFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState({}); // user_id -> role
  const [bulkRole, setBulkRole] = useState('');
  const [saving, setSaving] = useState(false);

  const slugs = useMemo(() => roles.map((r) => r.slug), [roles]);
  const fallbackRole = slugs.includes('editor') ? 'editor' : (slugs[0] || 'editor');

  useEffect(() => {
    if (!open || !mainSite?.id) return;
    setPeople(null);
    setPicked({});
    setBulkRole('');
    setSiteFilter('all');
    setQuery(preset?.query || '');
    axios.get(`${API}/main-sites/${mainSite.id}/users/available`)
      .then(({ data }) => setPeople(Array.isArray(data) ? data : []))
      .catch((e) => {
        setPeople([]);
        toast.error(e.response?.data?.detail || 'Could not load your other sites');
      });
  }, [open, mainSite?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const sites = useMemo(() => {
    const map = new Map();
    (people || []).forEach((p) => (p.sites || []).forEach((s) => {
      const cur = map.get(s.id) || { ...s, count: 0 };
      cur.count += 1;
      map.set(s.id, cur);
    }));
    return [...map.values()].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [people]);

  const q = query.trim().toLowerCase();
  const visible = (people || []).filter((p) =>
    (siteFilter === 'all' || (p.sites || []).some((s) => s.id === siteFilter))
    && (!q || (p.name || '').toLowerCase().includes(q) || (p.email || '').toLowerCase().includes(q)));

  // Start from the role someone has on the site you're looking at, if this site knows it.
  const suggestedRole = (p) => {
    const from = siteFilter !== 'all' ? (p.sites || []).find((s) => s.id === siteFilter) : (p.sites || [])[0];
    return from && slugs.includes(from.role) ? from.role : fallbackRole;
  };

  const toggle = (p) => setPicked((cur) => {
    const next = { ...cur };
    if (next[p.id]) delete next[p.id];
    else next[p.id] = bulkRole || suggestedRole(p);
    return next;
  });
  const allPicked = visible.length > 0 && visible.every((p) => picked[p.id]);
  const toggleAll = () => setPicked((cur) => {
    const next = { ...cur };
    if (allPicked) visible.forEach((p) => delete next[p.id]);
    else visible.forEach((p) => { if (!next[p.id]) next[p.id] = bulkRole || suggestedRole(p); });
    return next;
  });
  const applyBulk = (slug) => {
    setBulkRole(slug);
    if (slug) setPicked((cur) => Object.fromEntries(Object.keys(cur).map((id) => [id, slug])));
  };

  const count = Object.keys(picked).length;
  const save = async () => {
    if (!count) return;
    setSaving(true);
    try {
      const { data } = await axios.post(`${API}/main-sites/${mainSite.id}/users/bulk`, {
        people: Object.entries(picked).map(([user_id, role]) => ({ user_id, role })),
      });
      const added = data?.added?.length || 0;
      if (added) toast.success(`${added} ${added === 1 ? 'person' : 'people'} now ${added === 1 ? 'has' : 'have'} access to ${mainSite.name}`);
      if (data?.skipped?.filter(Boolean).length) toast.message(`${data.skipped.filter(Boolean).length} could not be added`, { description: 'They may already have access, or you cannot add them from here.' });
      onAdded?.();
      onClose();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not add them');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[2100] flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-zinc-950/40 backdrop-blur-[3px]" onClick={onClose} />
          <motion.div
            role="dialog"
            aria-label="Add people from other sites"
            initial={{ opacity: 0, y: 18, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            className="relative w-full max-w-[640px] max-h-[88vh] rounded-[30px] bg-white shadow-[0_32px_80px_-20px_rgba(15,23,42,0.4)] flex flex-col overflow-hidden"
            data-testid="add-from-sites"
          >
            <div className="shrink-0 px-7 pt-6 pb-4 flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="font-display text-[24px] leading-tight font-semibold tracking-[-0.02em] text-zinc-900">Add from other sites</h2>
                <p className="text-[14px] text-zinc-500 mt-1">Give colleagues you already work with access to {mainSite?.name}. Their access to other sites stays the same.</p>
              </div>
              <button type="button" onClick={onClose} className="w-9 h-9 rounded-full hover:bg-zinc-100 flex items-center justify-center text-zinc-400" aria-label="Close"><X className="w-4 h-4" /></button>
            </div>

            <div className="shrink-0 px-7 space-y-3">
              <label className="flex items-center gap-2 h-11 px-4 rounded-full bg-zinc-100 text-zinc-400">
                <Search className="w-4 h-4" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or email" className="flex-1 bg-transparent outline-none text-sm text-zinc-900 placeholder:text-zinc-400" autoFocus data-testid="add-from-sites-search" />
              </label>
              {sites.length > 0 && (
                <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
                  {[{ id: 'all', name: 'All sites', count: (people || []).length }, ...sites].map((s) => (
                    <button key={s.id} type="button" onClick={() => setSiteFilter(s.id)}
                      className={`shrink-0 h-8 px-3.5 rounded-full text-[13px] font-medium transition-colors ${siteFilter === s.id ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-600 hover:text-zinc-900'}`}
                      data-testid={`add-from-site-${s.id}`}>
                      {s.name} <span className={siteFilter === s.id ? 'opacity-70' : 'text-zinc-400'}>{s.count}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-4 py-2">
              {people === null && <div className="w-full py-2"><LoadingSkeleton /></div>}
              {people && !visible.length && (
                <div className="py-12 text-center">
                  <p className="text-sm font-medium text-zinc-900">{(people || []).length ? 'Nobody matches' : 'Everyone from your other sites is already here'}</p>
                  <p className="text-[13px] text-zinc-500 mt-1">New to Clara? Use Invite instead.</p>
                </div>
              )}
              {visible.length > 0 && (
                <button type="button" onClick={toggleAll} className="w-full flex items-center gap-3 px-3 py-2 rounded-2xl hover:bg-zinc-50 text-left" data-testid="add-from-sites-all">
                  <span className={`w-5 h-5 rounded-md flex items-center justify-center ${allPicked ? 'bg-[#7380b6] text-white' : 'ring-1 ring-zinc-300'}`}>{allPicked && <Check className="w-3.5 h-3.5" />}</span>
                  <span className="text-[13px] font-medium text-zinc-600">Select everyone {siteFilter !== 'all' ? `from ${sites.find((s) => s.id === siteFilter)?.name}` : 'shown'} ({visible.length})</span>
                </button>
              )}
              <div className="clara-stagger">
                {visible.map((p) => {
                  const on = !!picked[p.id];
                  return (
                    <div key={p.id} className={`flex items-center gap-3 px-3 py-2.5 rounded-2xl transition-colors ${on ? 'bg-[#7380b6]/[0.06]' : 'hover:bg-zinc-50'}`} data-testid={`add-from-sites-person-${p.id}`}>
                      <button type="button" onClick={() => toggle(p)} className="flex items-center gap-3 min-w-0 flex-1 text-left">
                        <span className={`w-5 h-5 shrink-0 rounded-md flex items-center justify-center transition-colors ${on ? 'bg-[#7380b6] text-white' : 'ring-1 ring-zinc-300'}`}>{on && <Check className="w-3.5 h-3.5" />}</span>
                        <img src={getAvatarUrl(p)} alt="" className="w-9 h-9 rounded-full object-cover bg-zinc-100 shrink-0" />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-zinc-900 truncate">{p.name || p.email}</span>
                          <span className="block text-[12px] text-zinc-500 truncate">
                            {(p.sites || []).length
                              ? p.sites.map((s) => `${roleName(roles, s.role) || 'Member'} on ${s.name}`).join(' · ')
                              : p.email}
                          </span>
                        </span>
                      </button>
                      {on && (
                        <select
                          value={picked[p.id]}
                          onChange={(e) => setPicked((cur) => ({ ...cur, [p.id]: e.target.value }))}
                          className="h-9 rounded-full bg-white border border-black/[0.08] px-3 text-[13px] text-zinc-800 focus:outline-none focus:ring-4 focus:ring-[#7380b6]/15"
                          aria-label={`Role for ${p.name}`}
                          data-testid={`add-from-sites-role-${p.id}`}
                        >
                          {roles.map((r) => <option key={r.slug} value={r.slug}>{r.name}</option>)}
                        </select>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="shrink-0 flex flex-wrap items-center gap-2 px-6 py-4 border-t border-black/[0.05]">
              <span className="text-[13px] text-zinc-500">{count ? `${count} selected` : 'Nobody selected'}</span>
              {count > 1 && (
                <select value={bulkRole} onChange={(e) => applyBulk(e.target.value)} className="h-9 rounded-full bg-zinc-100 px-3 text-[13px] text-zinc-700 focus:outline-none" aria-label="One role for everyone" data-testid="add-from-sites-bulk-role">
                  <option value="">Role per person</option>
                  {roles.map((r) => <option key={r.slug} value={r.slug}>Everyone: {r.name}</option>)}
                </select>
              )}
              <span className="flex-1" />
              <button type="button" onClick={onClose} className="h-11 px-4 rounded-full text-sm font-medium text-zinc-600 hover:bg-zinc-100">Cancel</button>
              <button type="button" onClick={save} disabled={!count || saving} className="h-11 px-5 rounded-full text-sm font-medium bg-[#7380b6] hover:bg-[#5f6ca3] text-white disabled:opacity-40" data-testid="add-from-sites-save">
                {saving ? 'Adding…' : count ? `Add ${count} to ${mainSite?.name}` : 'Add'}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
