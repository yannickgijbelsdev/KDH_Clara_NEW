import { useMemo, useState, useEffect } from 'react';
import { Search, Loader2, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Input } from '../../ui/input';
import { Button } from '../../ui/button';
import { Switch } from '../../ui/switch';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../ui/select';
import { secApi, errMsg } from './api';

export const GeoPolicyEditor = ({ servers, countries, onSaved }) => {
  const [target, setTarget] = useState('all');
  const [enabled, setEnabled] = useState(true);
  const [allowed, setAllowed] = useState(['BE']);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const src = target === 'all' ? servers[0] : servers.find(s => s.id === target);
    if (src) { setEnabled(src.geo_allowlist_enabled); setAllowed(src.allowed_countries); }
  }, [target, servers]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    const list = countries.filter(c => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q));
    return [...list].sort((a, b) => (allowed.includes(b.code) - allowed.includes(a.code)) || a.name.localeCompare(b.name));
  }, [countries, search, allowed]);

  const toggle = (code) => setAllowed(prev => prev.includes(code) ? prev.filter(c => c !== code) : [...prev, code]);
  const policyKey = (s) => `${s.geo_allowlist_enabled}:${[...s.allowed_countries].sort().join(',')}`;
  const mixed = new Set(servers.map(policyKey)).size > 1;

  const save = async () => {
    setSaving(true);
    try {
      const siteIds = target === 'all' ? servers.map(s => s.id) : [target];
      await secApi.savePolicy({ site_ids: siteIds, geo_allowlist_enabled: enabled, allowed_countries: allowed });
      toast.success('Country policy saved');
      onSaved();
    } catch (e) { toast.error(errMsg(e)); }
    setSaving(false);
  };

  return (
    <div className="space-y-3" data-testid="fw-geo-editor">
      <div className="flex items-center gap-2">
        <Select value={target} onValueChange={setTarget}>
          <SelectTrigger className="flex-1 h-9 text-sm bg-zinc-50" data-testid="fw-geo-target"><SelectValue /></SelectTrigger>
          <SelectContent className="z-[200]">
            <SelectItem value="all">All servers in this rack</SelectItem>
            {servers.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <label className="flex items-center gap-2 text-xs text-zinc-600">
          <Switch checked={enabled} onCheckedChange={setEnabled} data-testid="fw-geo-enabled-switch" /> Blocking on
        </label>
      </div>
      <div className="rounded-xl bg-[#7380b6]/5 border border-[#7380b6]/15 p-3 text-xs text-zinc-600">
        {enabled
          ? <>All countries are blocked from login and the dashboard, except: <b data-testid="fw-geo-allowed-summary">{allowed.join(', ') || 'none'}</b>{target === 'all' && mixed ? ' (for all servers after saving)' : ''}</>
          : 'Country blocking is off: Clara is reachable from any country for these server(s).'}
      </div>
      {target === 'all' && mixed && (
        <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2" data-testid="fw-geo-mixed-warning">
          Note: the servers in this rack have different country settings. Saving applies this list to all servers.
        </p>
      )}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-300" />
        <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search country..." className="pl-9 h-9 text-sm bg-zinc-50" data-testid="fw-geo-search" />
      </div>
      <div className="max-h-[260px] overflow-y-auto space-y-1 pr-1">
        {filtered.length === 0 && <p className="text-xs text-zinc-400 text-center py-4" data-testid="fw-geo-no-results">No country found — search by English name or country code (e.g. NL)</p>}
        {filtered.map(c => {
          const on = allowed.includes(c.code);
          return (
            <button key={c.code} type="button" onClick={() => toggle(c.code)} disabled={!enabled}
              className={`w-full flex items-center gap-3 px-3 py-1.5 rounded-lg border text-left transition-colors disabled:opacity-50 ${on ? 'border-emerald-200 bg-emerald-50/60' : 'border-zinc-100 hover:bg-zinc-50'}`}
              data-testid={`fw-geo-country-${c.code}`}>
              <span className="font-mono text-[11px] w-6 text-zinc-500">{c.code}</span>
              <span className="text-sm text-zinc-700 flex-1">{c.name}</span>
              <span className={`text-[10px] font-semibold ${on ? 'text-emerald-600' : 'text-zinc-400'}`}>{on ? 'Allowed' : 'Blocked'}</span>
            </button>
          );
        })}
      </div>
      <Button onClick={save} disabled={saving} className="w-full bg-[#7380b6] hover:bg-[#5f6ca3] !text-white" data-testid="fw-geo-save-btn">
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Save className="w-4 h-4 mr-1.5" />Save</>}
      </Button>
    </div>
  );
};
