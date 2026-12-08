import { useEffect, useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { Check, Loader2, Snowflake } from 'lucide-react';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const ART = {
  christmas: { Icon: Snowflake, tint: 'from-sky-100 to-indigo-50', icon: 'text-sky-600' },
};

/** Koodh Support: switch a seasonal theme on for every site or a few. */
export default function ThemesPanel() {
  const [data, setData] = useState(null);
  const [sites, setSites] = useState([]);
  const [theme, setTheme] = useState(null);
  const [siteIds, setSiteIds] = useState([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    axios.get(`${API}/support-staff/theme`).then(({ data: d }) => {
      setData(d);
      setTheme(d.current?.theme || null);
      setSiteIds(d.current?.site_ids || []);
    }).catch(() => setData({ themes: [], current: null }));
    axios.get(`${API}/main-sites`).then(({ data: d }) => setSites(Array.isArray(d) ? d : d.main_sites || [])).catch(() => {});
  }, []);

  const save = async (next = theme, ids = siteIds) => {
    setSaving(true);
    try {
      const { data: cur } = await axios.put(`${API}/support-staff/theme`, { theme: next, site_ids: ids });
      setData((d) => ({ ...d, current: cur }));
      toast.success(next ? 'Theme on. Everyone sees it within a few minutes (or on their next page load).' : 'Theme off');
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  if (!data) return <div className="clara-card p-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-zinc-400" /></div>;
  const live = data.current?.theme;

  return (
    <div className="space-y-4" data-testid="themes-panel">
      <div className="clara-card p-6">
        <h2 className="text-base font-semibold text-zinc-900">Seasonal themes</h2>
        <p className="text-sm text-zinc-500 mt-0.5">
          Decorate Clara for everyone, on every site or a few. It's light, never blocks clicks, pauses for people in focus mode and is calmer for people who prefer less motion.
        </p>

        <div className="mt-5 grid sm:grid-cols-2 gap-3">
          {data.themes.map((t) => {
            const art = ART[t.id] || ART.christmas;
            const on = theme === t.id;
            return (
              <button key={t.id} type="button" onClick={() => setTheme(on ? null : t.id)}
                className={`text-left rounded-[20px] border p-4 transition-colors ${on ? 'border-[#7380b6] ring-2 ring-[#7380b6]/20' : 'border-zinc-200 hover:border-zinc-300'}`}
                data-testid={`theme-${t.id}`}>
                <div className={`h-24 rounded-2xl bg-gradient-to-br ${art.tint} flex items-center justify-center`}>
                  <art.Icon className={`w-9 h-9 ${art.icon}`} />
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <span className="text-sm font-semibold text-zinc-900">{t.name}</span>
                  {live === t.id && <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">Live</span>}
                  {on && <Check className="w-4 h-4 text-[#5f6ca3] ml-auto" />}
                </div>
                <p className="text-xs text-zinc-500 mt-0.5">{t.description}</p>
              </button>
            );
          })}
        </div>

        {theme && (
          <div className="mt-5">
            <p className="text-sm text-zinc-700">On which sites?</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button type="button" onClick={() => setSiteIds([])} className={`h-8 px-3 rounded-full text-xs font-medium ${!siteIds.length ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`}>Every site</button>
              {sites.map((st) => (
                <button key={st.id} type="button" onClick={() => setSiteIds(siteIds.includes(st.id) ? siteIds.filter((x) => x !== st.id) : [...siteIds, st.id])}
                  className={`h-8 px-3 rounded-full text-xs font-medium ${siteIds.includes(st.id) ? 'bg-[#7380b6] text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`}>
                  {st.name}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-zinc-400">With "Every site" it also shows on the network pages.</p>
          </div>
        )}

        <div className="mt-6 flex items-center gap-2">
          {live && <span className="text-xs text-zinc-500">Switched on by {data.current?.set_by_name || 'Koodh Support'}</span>}
          <div className="flex-1" />
          {live && (
            <button type="button" onClick={() => { setTheme(null); save(null, []); }} disabled={saving} className="h-10 px-4 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Switch off</button>
          )}
          <button type="button" onClick={() => save()} disabled={saving} className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-50" data-testid="themes-save">
            {saving && <Loader2 className="w-4 h-4 animate-spin" />} Save
          </button>
        </div>
      </div>
    </div>
  );
}
