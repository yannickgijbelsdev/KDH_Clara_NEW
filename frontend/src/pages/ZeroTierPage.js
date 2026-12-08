import { useCallback, useEffect, useMemo, useState } from 'react';
import LoadingSkeleton from '../components/shell/LoadingSkeleton';
import { useParams } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'sonner';
import { Area, AreaChart, CartesianGrid, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Check,
  Globe,
  Loader2,
  MoreHorizontal,
  Search,
} from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog';
import { Switch } from '../components/ui/switch';
import { confirmAction, promptText } from '../lib/dialogs';
import ZeroTierAlertHistory from './ZeroTierAlertHistory';
import { PageHeader } from '../components/shell/PageHeader';
import { getAvatarUrl } from '../utils/avatar';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

function ago(ts) {
  if (!ts) return 'never';
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

function Stat({ label, value, sub, tone }) {
  return (
    <div className="rounded-[22px] bg-white clara-soft p-5">
      <p className="text-[12px] font-medium text-zinc-500">{label}</p>
      <p className={`mt-2 text-[30px] leading-none font-bold tabular-nums ${tone || 'text-zinc-900'}`}>{value}</p>
      {sub && <p className="mt-1.5 text-[12px] text-zinc-500">{sub}</p>}
    </div>
  );
}

/** Online devices over time, with the total as a dashed line. */
function OnlineChart({ siteId }) {
  const [hours, setHours] = useState(24);
  const [points, setPoints] = useState(null);
  useEffect(() => {
    if (!siteId) return undefined;
    const load = () => axios.get(`${API}/zerotier/${siteId}/history`, { params: { hours } }).then(({ data }) => setPoints(data.points || [])).catch(() => setPoints([]));
    load();
    const t = setInterval(load, 300000);
    return () => clearInterval(t);
  }, [siteId, hours]);

  const data = (points || []).map((p) => ({ ...p, label: new Date(p.t).toLocaleString('en-GB', hours > 24 ? { weekday: 'short', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' }) }));
  const max = Math.max(1, ...data.map((d) => d.total || 0));

  return (
    <section className="rounded-[24px] bg-white clara-soft p-6" data-testid="zt-chart">
      <div className="flex items-center gap-3 mb-4">
        <div>
          <h2 className="text-[15px] font-semibold text-zinc-900">Devices online</h2>
          <p className="text-xs text-zinc-500 inline-flex items-center gap-3"><span className="inline-flex items-center gap-1.5"><span className="w-3 h-0.5 rounded-full" style={{ background: "#10b981" }} />online</span><span className="inline-flex items-center gap-1.5"><span className="w-3 border-t border-dashed border-zinc-400" />all devices</span><span>· every 5 minutes</span></p>
        </div>
        <div className="ml-auto flex p-1 rounded-full bg-zinc-100">
          {[[24, '24 h'], [168, '7 days'], [336, '14 days']].map(([h, l]) => (
            <button key={h} type="button" onClick={() => setHours(h)} className={`h-8 px-3 rounded-full text-xs font-medium ${hours === h ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500 hover:text-zinc-900'}`}>{l}</button>
          ))}
        </div>
      </div>
      <div className="h-56">
        {points === null ? (
          <div className="w-full py-2"><LoadingSkeleton /></div>
        ) : data.length < 2 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-sm text-zinc-500">
            Clara starts measuring now. The chart fills up over the next hour.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
              <defs>
                <linearGradient id="ztOnline" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10b981" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="#10b981" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="rgba(113,113,122,.15)" />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#8a8a94' }} tickLine={false} axisLine={false} minTickGap={40} />
              <YAxis domain={[0, max]} allowDecimals={false} tick={{ fontSize: 11, fill: '#8a8a94' }} tickLine={false} axisLine={false} />
              <Tooltip
                contentStyle={{ borderRadius: 14, border: '1px solid rgba(0,0,0,.06)', boxShadow: '0 10px 30px -12px rgba(15,23,42,.25)', fontSize: 12 }}
                formatter={(v, n) => [v, n === 'online' ? 'Online' : 'Devices']}
              />
              <Line type="monotone" dataKey="total" stroke="#a1a1aa" strokeDasharray="4 4" dot={false} strokeWidth={1.5} isAnimationActive={false} />
              <Area type="monotone" dataKey="online" stroke="#10b981" strokeWidth={2} fill="url(#ztOnline)" isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}

function InternetSignal({ member }) {
  const live = member.authorized && member.online;
  const tip = !member.authorized ? 'Not authorized on the network' : live ? 'Internet' : 'No internet';
  return (
    <span className="relative inline-flex w-5 h-5 shrink-0 items-center justify-center" title={tip} data-testid={`zt-internet-${member.id}`}>
      {live && <span className="absolute inset-1 rounded-full bg-emerald-400/40 clara-ping" />}
      <Globe className={`relative w-4 h-4 ${live ? 'text-emerald-500 zt-blink' : member.authorized ? 'text-rose-500' : 'text-[#c4c4cc]'}`} />
    </span>
  );
}

function CopyIp({ ip }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); navigator.clipboard?.writeText(ip); setDone(true); setTimeout(() => setDone(false), 1200); }}
      className="group/ip inline-flex items-center gap-1 font-mono text-[13px] text-zinc-900 hover:text-[#5f6ca3]" title="Copy">
      {ip}{done && <span className="font-sans text-[11px] text-emerald-600">Copied</span>}
    </button>
  );
}

function Rules({ siteId, open, onClose, config, onConfigSaved }) {
  const [rules, setRules] = useState(null);
  const [form, setForm] = useState({ api_token: '', network_id: '' });
  const [showToken, setShowToken] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!open || !siteId) return;
    axios.get(`${API}/zerotier/${siteId}/rules`).then(({ data }) => setRules(data)).catch(() => {});
    setForm({ api_token: '', network_id: config?.network_id || '' });
  }, [open, siteId, config?.network_id]);

  const set = (k, v) => setRules((r) => ({ ...r, [k]: v }));
  const save = async () => {
    setSaving(true);
    try {
      const { data } = await axios.put(`${API}/zerotier/${siteId}/rules`, rules);
      setRules(data);
      if (form.api_token || (form.network_id && form.network_id !== config?.network_id)) {
        const payload = {};
        if (form.api_token) payload.api_token = form.api_token;
        if (form.network_id) payload.network_id = form.network_id;
        await axios.put(`${API}/zerotier/${siteId}/config`, payload);
        onConfigSaved?.();
      }
      toast.success('Settings saved');
      onClose();
    } catch (e) { toast.error(e.response?.data?.detail || 'Could not save'); } finally { setSaving(false); }
  };

  const num = (k, label, unit, hint, min = 0) => (
    <div className="flex items-center gap-3 py-3 border-b border-zinc-100">
      <div className="min-w-0 flex-1">
        <p className="text-sm text-zinc-900">{label}</p>
        {hint && <p className="text-xs text-zinc-500">{hint}</p>}
      </div>
      <div className="flex items-center gap-1.5">
        <input type="number" min={min} value={rules?.[k] ?? ''} onChange={(e) => set(k, Number(e.target.value))} className="w-20 h-9 px-3 rounded-xl border border-zinc-200 bg-white text-sm text-zinc-900 text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-[#7380b6]/40" data-testid={`zt-rule-${k}`} />
        <span className="w-14 text-xs text-zinc-500">{unit}</span>
      </div>
    </div>
  );
  const sw = (k, label, hint) => (
    <label className="flex items-center gap-3 py-3 border-b border-zinc-100 cursor-pointer">
      <span className="min-w-0 flex-1"><span className="block text-sm text-zinc-900">{label}</span>{hint && <span className="block text-xs text-zinc-500">{hint}</span>}</span>
      <Switch checked={!!rules?.[k]} onCheckedChange={(v) => set(k, v)} />
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg rounded-[28px] p-0 gap-0 overflow-hidden bg-white border-zinc-200" data-testid="zt-settings">
        <div className="px-6 pt-6 pb-2">
          <DialogTitle className="text-lg font-semibold text-zinc-900">When a device goes offline</DialogTitle>
          <DialogDescription className="text-sm text-zinc-500">Applies to devices with alerts switched on.</DialogDescription>
        </div>
        <div className="px-6 max-h-[60vh] overflow-y-auto">
          {!rules ? <div className="w-full py-2"><LoadingSkeleton /></div> : (
            <>
              {num('alert_after_minutes', 'Alert after', 'minutes', 'How long a device may be gone before people hear about it.', 1)}
              {num('remind_after_minutes', 'Remind again after', 'minutes', 'A second alert when it is still offline. 0 = never.')}
              {num('auto_deauthorize_days', 'Remove access after', 'days', 'Deauthorize devices that stay offline this long. 0 = never.')}
              {sw('notify_in_clara', 'Notify in Clara', 'In the bell, with sound, for recipients who have a Clara account.')}
              {sw('notify_email', 'Send an email')}
              {sw('notify_recovery', 'Tell when it is back online')}
              <div className="pt-5 pb-2">
                <p className="text-[11px] font-semibold text-zinc-400 mb-2">Connection</p>
                <label className="block text-xs text-zinc-500 mb-1">Network ID</label>
                <input value={form.network_id} onChange={(e) => setForm((f) => ({ ...f, network_id: e.target.value }))} className="w-full h-10 px-3 rounded-xl border border-zinc-200 bg-white text-sm font-mono text-zinc-900" data-testid="zt-network-input" />
                <label className="block text-xs text-zinc-500 mt-3 mb-1">API token {config?.api_token_masked && <span className="font-mono">({config.api_token_masked})</span>}</label>
                <div className="relative">
                  <input type={showToken ? 'text' : 'password'} value={form.api_token} onChange={(e) => setForm((f) => ({ ...f, api_token: e.target.value }))} placeholder="Leave empty to keep the current token" className="w-full h-10 pl-3 pr-10 rounded-xl border border-zinc-200 bg-white text-sm font-mono text-zinc-900" data-testid="zt-token-input" />
                  <button type="button" onClick={() => setShowToken((v) => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 h-7 px-2 rounded-lg text-xs font-medium text-zinc-500 hover:text-zinc-800">{showToken ? 'Hide' : 'Show'}</button>
                </div>
              </div>
            </>
          )}
        </div>
        <div className="flex justify-end gap-2 px-6 py-4">
          <button type="button" onClick={onClose} className="h-10 px-4 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Cancel</button>
          <button type="button" onClick={save} disabled={!rules || saving} className="h-10 px-5 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium inline-flex items-center gap-2 disabled:opacity-50" data-testid="zt-save-config">
            {saving && <Loader2 className="w-4 h-4 animate-spin" />} Save
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AlertDialogFor({ member, siteUsers, current, onClose, onSave }) {
  const [list, setList] = useState(current?.recipients || []);
  const [q, setQ] = useState('');
  useEffect(() => { setList(current?.recipients || []); }, [member, current]);
  const toggle = (u) => setList((prev) => (prev.find((r) => r.user_id === u.user_id) ? prev.filter((r) => r.user_id !== u.user_id) : [...prev, { user_id: u.user_id, email: u.email, name: u.name }]));
  const shown = siteUsers.filter((u) => !q || `${u.name} ${u.email}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Dialog open={!!member} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md rounded-[28px] p-0 gap-0 overflow-hidden bg-white border-zinc-200" data-testid="zt-alert-dialog">
        <div className="px-6 pt-6 pb-3">
          <DialogTitle className="text-lg font-semibold text-zinc-900">Alerts for {member?.name || member?.id}</DialogTitle>
          <DialogDescription className="text-sm text-zinc-500">Who hears about it when this device goes offline.</DialogDescription>
          <div className="relative mt-3">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" className="w-full h-9 pl-8 pr-3 rounded-xl bg-zinc-100 text-sm text-zinc-900 focus:outline-none" />
          </div>
        </div>
        <div className="px-4 max-h-72 overflow-y-auto">
          {shown.map((u) => {
            const on = list.some((r) => r.user_id === u.user_id);
            return (
              <button key={u.user_id} type="button" onClick={() => toggle(u)} className={`w-full flex items-center gap-3 px-2 py-2 rounded-xl text-left ${on ? 'bg-[#7380b6]/10' : 'hover:bg-zinc-50'}`}>
                <img src={getAvatarUrl(u)} alt="" className="w-8 h-8 rounded-full object-cover" />
                <span className="min-w-0 flex-1"><span className="block text-sm text-zinc-900 truncate">{u.name}</span><span className="block text-xs text-zinc-500 truncate">{u.email}</span></span>
                <span className={`w-5 h-5 rounded-full border flex items-center justify-center ${on ? 'bg-[#7380b6] border-[#7380b6] text-white' : 'border-zinc-300'}`}>{on && <Check className="w-3 h-3" />}</span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2 px-6 py-4">
          {current?.enabled && <button type="button" onClick={() => onSave([])} className="h-10 px-4 rounded-full text-sm text-rose-600 hover:bg-rose-50" data-testid="zt-alert-disable-btn">Turn off</button>}
          <button type="button" onClick={onClose} className="ml-auto h-10 px-4 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Cancel</button>
          <button type="button" onClick={() => onSave(list)} className="h-10 px-5 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium" data-testid="zt-alert-save-btn">
            {list.length ? `Alert ${list.length} ${list.length === 1 ? 'person' : 'people'}` : 'No alerts'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function ZeroTierPage() {
  const { mainSiteSlug } = useParams();
  const [site, setSite] = useState(null);
  const [config, setConfig] = useState(null);
  const [network, setNetwork] = useState(null);
  const [members, setMembers] = useState(null);
  const [alerts, setAlerts] = useState({});
  const [siteUsers, setSiteUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState('devices');
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [alertFor, setAlertFor] = useState(null);
  const [setup, setSetup] = useState({ api_token: '', network_id: '' });

  const siteId = site?.id;

  useEffect(() => {
    axios.get(`${API}/main-sites`).then(({ data }) => setSite((data || []).find((s) => s.slug === mainSiteSlug) || null)).catch(() => {});
  }, [mainSiteSlug]);

  const loadConfig = useCallback(async () => {
    if (!siteId) return;
    try { setConfig((await axios.get(`${API}/zerotier/${siteId}/config`)).data); } catch { setConfig({}); } finally { setLoading(false); }
  }, [siteId]);

  const loadData = useCallback(async () => {
    if (!siteId) return;
    const [n, m, a] = await Promise.all([
      axios.get(`${API}/zerotier/${siteId}/network`).catch(() => null),
      axios.get(`${API}/zerotier/${siteId}/members`).catch(() => null),
      axios.get(`${API}/zerotier/${siteId}/alert-settings`).catch(() => null),
    ]);
    if (n) setNetwork(n.data);
    if (m) setMembers(m.data);
    if (a) setAlerts(Object.fromEntries((a.data.settings || []).map((s) => [s.member_id, s])));
  }, [siteId]);

  useEffect(() => { loadConfig(); }, [loadConfig]);
  useEffect(() => {
    if (!config?.network_id) return undefined;
    loadData();
    const t = setInterval(loadData, 30000);
    return () => clearInterval(t);
  }, [config?.network_id, loadData]);
  useEffect(() => {
    if (!siteId) return;
    axios.get(`${API}/main-sites/${siteId}/users`).then(({ data }) => setSiteUsers((Array.isArray(data) ? data : []).map((u) => ({ ...u, user_id: u.user_id || u.id, name: u.user_name || u.name, email: u.user_email || u.email })))).catch(() => {});
  }, [siteId]);

  const refresh = async () => { setRefreshing(true); await loadData(); setRefreshing(false); };

  const act = async (fn, ok) => {
    try { await fn(); if (ok) toast.success(ok); await loadData(); } catch (e) { toast.error(e.response?.data?.detail || 'That did not work'); }
  };

  const rename = async (m) => {
    const name = (await promptText({ title: 'Rename device', defaultValue: m.name, placeholder: 'Name', confirmLabel: 'Save' }))?.trim();
    if (name) act(() => axios.put(`${API}/zerotier/${siteId}/member/${m.id}/name`, { name }), 'Renamed');
  };
  const editIp = async (m) => {
    const value = await promptText({ title: 'Managed IP addresses', description: 'Separate several addresses with a comma.', defaultValue: (m.ip_assignments || []).join(', '), confirmLabel: 'Save' });
    if (value == null) return;
    const ips = value.split(',').map((x) => x.trim()).filter(Boolean);
    if (!ips.length) { toast.error('Enter at least one IP address'); return; }
    act(() => axios.put(`${API}/zerotier/${siteId}/member/${m.id}/ip`, { ip_assignments: ips }), 'IP addresses updated');
  };
  const remove = async (m) => {
    if (!await confirmAction({ title: `Remove ${m.name || m.id}?`, description: 'The device is removed from the network and has to join again.', confirmLabel: 'Remove', tone: 'danger' })) return;
    act(() => axios.delete(`${API}/zerotier/${siteId}/member/${m.id}`), 'Device removed');
  };
  const saveAlert = async (recipients) => {
    await act(() => axios.put(`${API}/zerotier/${siteId}/member/${alertFor.id}/alert`, { enabled: recipients.length > 0, recipients }), recipients.length ? 'Alerts on' : 'Alerts off');
    setAlertFor(null);
  };
  const saveSetup = async () => {
    try {
      await axios.put(`${API}/zerotier/${siteId}/config`, setup);
      toast.success('Connected');
      await loadConfig();
    } catch (e) { toast.error(e.response?.data?.detail || 'Could not connect'); }
  };

  const list = useMemo(() => (members?.members || [])
    .filter((m) => filter === 'all' || (filter === 'offline' ? !m.online : m.category === filter))
    .filter((m) => !query || `${m.name} ${m.id} ${(m.ip_assignments || []).join(' ')} ${m.public_ip}`.toLowerCase().includes(query.toLowerCase())), [members, filter, query]);

  const all = members?.members || [];
  const servers = all.filter((m) => m.category === 'server');
  const serversOnline = servers.filter((m) => m.online).length;
  const watched = all.filter((m) => alerts[m.id]?.enabled);

  if (loading || !site) {
    return <div className="flex items-center justify-center h-64"><Loader2 className="w-6 h-6 text-zinc-400 animate-spin" /></div>;
  }

  if (!config?.network_id || !config?.api_token_masked) {
    return (
      <div className="max-w-md mx-auto py-16" data-testid="zerotier-page">
        <h1 className="text-xl font-semibold text-zinc-900 text-center">Connect your ZeroTier network</h1>
        <p className="mt-1 text-sm text-zinc-500 text-center">Create an API token in ZeroTier Central (Account → API Access Tokens) and paste it with your network ID.</p>
        <div className="mt-6 space-y-3">
          <input value={setup.network_id} onChange={(e) => setSetup((s) => ({ ...s, network_id: e.target.value }))} placeholder="Network ID" className="w-full h-11 px-4 rounded-xl border border-zinc-200 bg-white text-sm font-mono text-zinc-900" data-testid="zt-network-input" />
          <input type="password" value={setup.api_token} onChange={(e) => setSetup((s) => ({ ...s, api_token: e.target.value }))} placeholder="API token" className="w-full h-11 px-4 rounded-xl border border-zinc-200 bg-white text-sm font-mono text-zinc-900" data-testid="zt-token-input" />
          <button type="button" onClick={saveSetup} disabled={!setup.network_id || !setup.api_token} className="w-full h-11 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-40" data-testid="zt-save-config">Connect</button>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="zerotier-page">
      <PageHeader
        title="ZeroTier"
        subtitle={<span className="inline-flex flex-wrap items-center gap-1.5">Who is connected to {network?.name || 'your network'}, and who is not <span className="font-mono text-zinc-400">· {config.network_id}</span></span>}
        tabs={[{ id: 'devices', label: 'Devices', testId: 'zt-tab-members' }, { id: 'history', label: 'Alert history', testId: 'zt-tab-history' }]}
        tab={tab}
        onTab={setTab}
        actions={(
          <>
          <button type="button" onClick={refresh} disabled={refreshing} className="h-11 px-4 rounded-full bg-white clara-soft text-sm font-medium text-zinc-700 hover:text-zinc-900 disabled:opacity-60" data-testid="zt-refresh-btn">{refreshing ? 'Refreshing…' : 'Refresh'}</button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="h-11 px-4 rounded-full bg-white clara-soft text-sm font-medium text-zinc-700" data-testid="zt-config-btn">Settings</button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60 rounded-2xl p-1.5">
              <DropdownMenuItem onClick={() => setSettingsOpen(true)} className="rounded-xl">Offline rules and connection</DropdownMenuItem>
              <DropdownMenuItem onClick={() => act(() => axios.post(`${API}/zerotier/${siteId}/send-daily-summary`), 'Daily summary is on its way')} className="rounded-xl" data-testid="zt-send-summary-btn">Send the daily summary now</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          </>
        )}
      />

      {tab === 'history' ? (
        <div className="rounded-[24px] bg-white clara-soft p-5"><ZeroTierAlertHistory mainSiteId={siteId} /></div>
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
            <Stat label="Online" value={<>{members?.online ?? '—'}<span className="text-lg text-zinc-400 font-semibold"> / {members?.total ?? '—'}</span></>} tone="text-emerald-600" sub={members ? `${Math.round(((members.online || 0) / Math.max(1, members.total)) * 100)}% of all devices` : ''} />
            <Stat label="Offline" value={members?.offline ?? '—'} tone={members?.offline ? 'text-rose-600' : 'text-zinc-900'} sub={all.filter((m) => !m.online && alerts[m.id]?.enabled).length ? `${all.filter((m) => !m.online && alerts[m.id]?.enabled).length} with alerts on` : 'None you watch'} />
            <Stat label="Servers" value={`${serversOnline}/${servers.length}`} tone={serversOnline < servers.length ? 'text-amber-600' : 'text-zinc-900'} sub={serversOnline < servers.length ? 'Not all servers are up' : 'All servers up'} />
            <Stat label="Watched" value={watched.length} sub="Devices with offline alerts" />
          </div>

          <OnlineChart siteId={siteId} />

          <section className="rounded-[24px] bg-white clara-soft overflow-hidden" data-testid="zt-members">
            <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-b border-zinc-100">
              <h2 className="text-[15px] font-semibold text-zinc-900 mr-auto">Devices</h2>
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or IP" className="w-48 h-9 pl-8 pr-3 rounded-full bg-zinc-100 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-[#7380b6]/40" />
              </div>
              <div className="flex p-1 rounded-full bg-zinc-100" data-testid="zt-category-filter">
                {[['all', 'All'], ['client', 'Clients'], ['server', 'Servers'], ['offline', 'Offline']].map(([k, l]) => (
                  <button key={k} type="button" onClick={() => setFilter(k)} className={`h-7 px-3 rounded-full text-xs font-medium ${filter === k ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500 hover:text-zinc-900'}`} data-testid={`zt-filter-${k}`}>{l}</button>
                ))}
              </div>
            </div>
            <div className="hidden md:grid grid-cols-[minmax(200px,2fr)_minmax(150px,1fr)_minmax(140px,1fr)_110px_44px] gap-4 px-5 py-2 text-[11px] font-medium text-zinc-400 border-b border-zinc-100">
              <span>Device</span><span>IP address</span><span>Internet</span><span>Uptime 24 h</span><span />
            </div>
            {list.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-zinc-500">{members ? 'No devices match.' : 'Loading devices…'}</p>
            ) : list.map((m) => {
              const watching = alerts[m.id]?.enabled;
              return (
                <div key={m.id} className="grid grid-cols-[1fr_auto] md:grid-cols-[minmax(200px,2fr)_minmax(150px,1fr)_minmax(140px,1fr)_110px_44px] gap-x-4 gap-y-1 items-center px-5 py-3 border-b border-zinc-100 last:border-0 hover:bg-zinc-50/60" data-testid={`zt-member-${m.id}`}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm font-medium text-zinc-900 truncate">{m.name || 'Unnamed device'}</span>
                      {m.category === 'server' && <span className="shrink-0 h-5 px-2 rounded-full bg-zinc-100 text-[10px] font-semibold text-zinc-600 inline-flex items-center gap-1">Server</span>}
                      {watching && <span className="shrink-0 h-5 px-2 rounded-full bg-[#7380b6]/10 text-[10px] font-semibold text-[#5f6ca3] inline-flex items-center">Alerts on</span>}
                      {!m.authorized && <span className="shrink-0 h-5 px-2 rounded-full bg-amber-50 text-[10px] font-semibold text-amber-700 inline-flex items-center">Not authorized</span>}
                    </div>
                    <p className="text-[11px] text-zinc-500 font-mono truncate">{m.id}{m.client_version ? ` · v${m.client_version}` : ''}</p>
                  </div>
                  <div className="hidden md:block min-w-0">
                    {(m.ip_assignments || []).length ? m.ip_assignments.map((ip) => <div key={ip}><CopyIp ip={ip} /></div>) : <span className="text-xs text-zinc-400">No IP</span>}
                  </div>
                  <div className="hidden md:block min-w-0 text-[12px]">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <InternetSignal member={m} />
                      <span className="min-w-0 truncate text-zinc-500">
                        {m.online ? <span className="font-mono">{m.public_ip || ''}</span> : `seen ${ago(m.last_seen)}`}
                      </span>
                    </div>
                  </div>
                  <div className="hidden md:block">
                    {m.uptime_24h != null ? (
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 rounded-full bg-zinc-100 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${m.uptime_24h}%`, background: m.uptime_24h > 98 ? '#10b981' : m.uptime_24h > 80 ? '#f59e0b' : '#e11d48' }} /></div>
                        <span className="text-[11px] tabular-nums text-zinc-600 w-10 text-right">{Math.round(m.uptime_24h)}%</span>
                      </div>
                    ) : <span className="text-[11px] text-zinc-400">—</span>}
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button type="button" className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-500 hover:bg-zinc-100" aria-label="Device actions" data-testid={`zt-actions-${m.id}`}><MoreHorizontal className="w-4 h-4" /></button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56 rounded-2xl p-1.5">
                      <DropdownMenuItem onClick={() => setAlertFor(m)} className="rounded-xl" data-testid="zt-alert-expanded-btn">{watching ? 'Edit offline alerts' : 'Alert me when offline'}</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => rename(m)} className="rounded-xl" data-testid="zt-rename-expanded-btn">Rename</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => editIp(m)} className="rounded-xl">Change IP address</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => act(() => axios.put(`${API}/zerotier/${siteId}/member/${m.id}/category`, { category: m.category === 'server' ? 'client' : 'server' }), 'Updated')} className="rounded-xl">
                        Mark as {m.category === 'server' ? 'client' : 'server'}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      {m.authorized ? (
                        <DropdownMenuItem onClick={() => act(() => axios.post(`${API}/zerotier/${siteId}/member/${m.id}/deauthorize`), 'Access removed')} className="rounded-xl" data-testid="zt-deauth-btn">Deauthorize</DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem onClick={() => act(() => axios.post(`${API}/zerotier/${siteId}/member/${m.id}/authorize`), 'Authorized')} className="rounded-xl" data-testid="zt-auth-btn">Authorize</DropdownMenuItem>
                      )}
                      <DropdownMenuItem onClick={() => remove(m)} className="rounded-xl text-rose-600 focus:text-rose-700">Remove from network</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <div className="md:hidden col-span-3 pl-[60px] text-[12px] text-zinc-500 flex flex-wrap gap-x-3">
                    {(m.ip_assignments || []).map((ip) => <CopyIp key={ip} ip={ip} />)}
                    <span>{m.online ? `via ${m.public_ip || 'internet'}` : `seen ${ago(m.last_seen)}`}</span>
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      )}

      <Rules siteId={siteId} open={settingsOpen} onClose={() => setSettingsOpen(false)} config={config} onConfigSaved={() => { loadConfig(); loadData(); }} />
      <AlertDialogFor member={alertFor} siteUsers={siteUsers} current={alertFor ? alerts[alertFor.id] : null} onClose={() => setAlertFor(null)} onSave={saveAlert} />
    </div>
  );
}
