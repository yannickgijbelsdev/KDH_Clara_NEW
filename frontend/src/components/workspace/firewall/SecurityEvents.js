import { useEffect, useState } from 'react';
import { Ban, Unlock, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Input } from '../../ui/input';
import { Button } from '../../ui/button';
import { secApi, errMsg, fmtDate } from './api';

const EVENT_LABELS = {
  geo_login_blocked: 'Login denied (country)',
  geo_dashboard_blocked: 'Dashboard denied (country)',
  geo_blocked: 'Country blocked',
  failed_login: 'Failed login',
  ip_blocked: 'IP blocked',
  ip_unblocked: 'IP unblocked',
  rate_limit_exceeded: 'Rate limit exceeded',
  authorization_denied: 'Access denied (permissions)',
  successful_login: 'Successful login',
};

export const SecurityEvents = ({ events }) => (
  <div className="space-y-1.5" data-testid="fw-events">
    {events.length === 0 && <p className="text-xs text-zinc-400 text-center py-10">No security events for these servers</p>}
    {events.map((e, i) => (
      <div key={e.id || i} className="flex items-start gap-2.5 p-2.5 rounded-lg border border-zinc-100" data-testid={`fw-event-${i}`}>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold text-zinc-800">{EVENT_LABELS[e.event_type] || e.event_type}</p>
          <p className="text-[11px] text-zinc-500 truncate">{e.ip} · {e.country_name || e.country_code || 'unknown'}{e.user_email ? ` · ${e.user_email}` : ''}</p>
        </div>
        <span className="text-[10px] text-zinc-400 whitespace-nowrap">{fmtDate(e.timestamp)}</span>
      </div>
    ))}
  </div>
);

export const BlockedIps = () => {
  const [blocks, setBlocks] = useState([]);
  const [ip, setIp] = useState('');
  const [busy, setBusy] = useState(null);
  const load = () => secApi.blocks().then(setBlocks).catch(() => {});
  useEffect(() => { load(); }, []);

  const run = async (key, fn, ok) => {
    setBusy(key);
    try { await fn(); toast.success(ok); load(); } catch (e) { toast.error(errMsg(e)); }
    setBusy(null);
  };

  return (
    <div className="space-y-2.5" data-testid="fw-blocked-ips">
      <div className="flex gap-2">
        <Input value={ip} onChange={e => setIp(e.target.value)} placeholder="Block IP address, e.g. 203.0.113.7" className="h-9 text-sm bg-zinc-50" data-testid="fw-block-ip-input" />
        <Button size="sm" disabled={!ip.trim() || busy === 'new'} onClick={() => run('new', () => secApi.block(ip.trim(), 'Manually blocked'), 'IP blocked').then(() => setIp(''))} className="h-9 bg-[#7380b6] hover:bg-[#5f6ca3] !text-white" data-testid="fw-block-ip-btn">
          {busy === 'new' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><Ban className="w-3.5 h-3.5 mr-1" />Block</>}
        </Button>
      </div>
      {blocks.length === 0 && <p className="text-xs text-zinc-400 text-center py-8">No blocked IP addresses</p>}
      {blocks.map((b, i) => (
        <div key={b.id || b.ip} className="flex items-center gap-3 p-2.5 rounded-lg border border-zinc-200" data-testid={`fw-blocked-${i}`}>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-mono text-zinc-800">{b.ip} <span className="font-sans text-[11px] text-zinc-400">{b.country_name}</span></p>
            <p className="text-[11px] text-zinc-400 truncate">{b.reason} · {b.expires_at ? `until ${fmtDate(b.expires_at)}` : 'permanent'}</p>
          </div>
          <Button size="sm" variant="outline" disabled={busy === b.ip} onClick={() => run(b.ip, () => secApi.unblock(b.ip), 'IP unblocked')} className="h-7 text-xs" data-testid={`fw-unblock-${i}`}>
            {busy === b.ip ? <Loader2 className="w-3 h-3 animate-spin" /> : <><Unlock className="w-3 h-3 mr-1" />Unblock</>}
          </Button>
        </div>
      ))}
    </div>
  );
};
