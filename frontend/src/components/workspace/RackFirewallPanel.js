import { useState, useEffect, useCallback } from 'react';
import { X, Loader2, Server, Globe, Plane, Clock, Ban } from 'lucide-react';
import { secApi } from './firewall/api';
import { ServerStatusList } from './firewall/ServerStatusList';
import { GeoPolicyEditor } from './firewall/GeoPolicyEditor';
import { GeoExceptions } from './firewall/GeoExceptions';
import { SecurityEvents, BlockedIps } from './firewall/SecurityEvents';

const TABS = [
  { id: 'servers', label: 'Servers', icon: Server },
  { id: 'geo', label: 'Countries', icon: Globe },
  { id: 'exceptions', label: 'Exceptions', icon: Plane },
  { id: 'events', label: 'Events', icon: Clock },
  { id: 'blocked', label: 'Blocked IPs', icon: Ban },
];

export default function RackFirewallPanel({ sites = [], rackName, onClose }) {
  const [tab, setTab] = useState('servers');
  const [data, setData] = useState({ servers: [], recent_events: [] });
  const [countries, setCountries] = useState([]);
  const [loading, setLoading] = useState(true);
  const siteKey = sites.map(s => s.id).join(',');

  const load = useCallback(async () => {
    if (!siteKey) { setLoading(false); return; }
    try { setData(await secApi.servers(siteKey.split(','))); } catch { /* shown as empty */ }
    setLoading(false);
  }, [siteKey]);

  useEffect(() => { load(); secApi.countries().then(setCountries).catch(() => {}); }, [load]);

  const protectedCount = data.servers.filter(s => s.firewall_enabled).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-[720px] max-h-[88vh] flex flex-col overflow-hidden border border-zinc-200" onClick={e => e.stopPropagation()} data-testid="rack-firewall-panel">
        <div className="px-6 py-4 border-b border-zinc-100 flex items-center gap-3 flex-shrink-0">
          <div className="flex-1 min-w-0">
            <h2 className="text-base font-bold text-zinc-900">Firewall · {rackName}</h2>
            <p className="text-xs text-zinc-400" data-testid="rack-firewall-summary">{loading ? 'Loading…' : `${protectedCount}/${data.servers.length} servers protected`}</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-zinc-100" data-testid="close-firewall-panel">
            <X className="w-4 h-4 text-zinc-400" />
          </button>
        </div>
        <div className="flex gap-1 px-4 pt-3 border-b border-zinc-100 overflow-x-auto flex-shrink-0">
          {TABS.map(t => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-t-lg whitespace-nowrap -mb-px transition-colors ${tab === t.id ? 'bg-white border border-zinc-200 border-b-white text-zinc-900' : 'text-zinc-400 hover:text-zinc-600'}`}
              data-testid={`firewall-tab-${t.id}`}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-4 min-h-0">
          {loading ? <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 text-zinc-300 animate-spin" /></div>
            : tab === 'servers' ? <ServerStatusList servers={data.servers} />
            : tab === 'geo' ? <GeoPolicyEditor servers={data.servers} countries={countries} onSaved={load} />
            : tab === 'exceptions' ? <GeoExceptions />
            : tab === 'events' ? <SecurityEvents events={data.recent_events} />
            : <BlockedIps />}
        </div>
      </div>
    </div>
  );
}
