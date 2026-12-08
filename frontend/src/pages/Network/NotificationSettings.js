/* eslint-disable */
import { useState, useEffect } from 'react';
import LoadingSkeleton from '../../components/shell/LoadingSkeleton';
import { useAuth } from '../../context/AuthContext';
import { PageTabs } from '../../components/shell/PageHeader';
import { ListCard, ListRow, RowIcon, Pill, EmptyState } from '../../components/shell/Overview';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../components/ui/dialog';
import { Switch } from '../../components/ui/switch';
import { toast } from 'sonner';
import MicrosoftMailCard from '../../components/settings/MicrosoftMailCard';
import {
  Mail,
  Shield,
  Flame,
  FileText,
  Tv,
  Users,
  Globe,
  Server,
  ChevronDown,
  Loader2,
  Check,
  AlertCircle,
  Bell,
  BellRing,
  Clock,
  Zap,
  History,
  Monitor,
} from 'lucide-react';

const API = process.env.REACT_APP_BACKEND_URL;

const CATEGORY_ICONS = {
  security: Shield, firewall: Flame, content: FileText, shows: Tv,
  users: Users, wordpress: Globe, system: Server,
};

const MODE_OPTIONS = [
  { id: 'realtime', label: 'Real-time', icon: Zap, desc: 'Instant per event' },
  { id: 'daily', label: 'Daily', icon: Clock, desc: 'Summary per day' },
  { id: 'both', label: 'Both', icon: BellRing, desc: 'Real-time + summary' },
];

export default function NotificationSettings({ open, onClose, inline = false, mainSites = [] }) {
  const { token } = useAuth();
  const [tab, setTab] = useState('smtp');
  const [providers, setProviders] = useState([]);
  const [categories, setCategories] = useState([]);
  const [smtpConfig, setSmtpConfig] = useState(null);
  const [smtpForm, setSmtpForm] = useState({ provider: 'microsoft365', host: '', port: 587, use_tls: true, username: '', password: '', from_email: '', from_name: 'Clara Radio Dashboard' });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [providerOpen, setProviderOpen] = useState(false);
  const [roleSettings, setRoleSettings] = useState({});
  const [roles, setRoles] = useState([]);
  const [loadingRoles, setLoadingRoles] = useState(false);
  const [selectedRole, setSelectedRole] = useState(null);
  const [testEmailAddr, setTestEmailAddr] = useState('');
  const [notifLog, setNotifLog] = useState([]);
  const [loadingLog, setLoadingLog] = useState(false);
  const [sendingDigest, setSendingDigest] = useState(false);
  const [selectedSiteId, setSelectedSiteId] = useState('');
  const [siteDropdownOpen, setSiteDropdownOpen] = useState(false);
  const [systemAlert, setSystemAlert] = useState({ email: '', enabled: false, mode: 'both' });
  const [savingAlert, setSavingAlert] = useState(false);

  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  useEffect(() => {
    if (!open) return;
    fetchAll();
    if (tab === 'history') fetchLog();
  }, [open, tab]);

  // When selected site changes, re-fetch roles and role-settings for that site
  useEffect(() => {
    if (!open || tab !== 'roles') return;
    fetchSiteRoles(selectedSiteId);
    fetchRoleSettings(selectedSiteId);
  }, [open, tab, selectedSiteId]);

  const fetchAll = async () => {
    try {
      const [provRes, catRes, cfgRes] = await Promise.all([
        fetch(`${API}/api/notifications/smtp-providers`, { headers }),
        fetch(`${API}/api/notifications/categories`, { headers }),
        fetch(`${API}/api/notifications/smtp-config`, { headers }),
      ]);
      if (provRes.ok) setProviders(await provRes.json());
      if (catRes.ok) setCategories(await catRes.json());
      if (cfgRes.ok) {
        const cfg = await cfgRes.json();
        setSmtpConfig(cfg);
        if (cfg.configured) {
          setSmtpForm(prev => ({ ...prev, provider: cfg.provider || 'custom', host: cfg.host || '', port: cfg.port || 587, use_tls: cfg.use_tls !== false, username: cfg.username || '', password: cfg.password || '', from_email: cfg.from_email || '', from_name: cfg.from_name || 'Clara Radio Dashboard' }));
        }
      }
      // Fetch system alert settings
      const alertRes = await fetch(`${API}/api/notifications/system-alert`, { headers });
      if (alertRes.ok) setSystemAlert(await alertRes.json());
    } catch (err) {
      console.error(err);
    }
  };

  const fetchSiteRoles = async (siteId) => {
    setLoadingRoles(true);
    try {
      if (siteId) {
        // Fetch roles for specific site
        const res = await fetch(`${API}/api/notifications/site-roles/${siteId}`, { headers });
        if (res.ok) setRoles(await res.json());
      } else {
        // Fetch default roles
        setRoles([
          { slug: 'admin', name: 'Admin' },
          { slug: 'presenter', name: 'Presenter' },
          { slug: 'editor', name: 'Editor' },
          { slug: 'viewer', name: 'Viewer' },
        ]);
      }
    } catch { /* noop */ } finally { setLoadingRoles(false); }
  };

  const fetchRoleSettings = async (siteId) => {
    try {
      const qs = siteId ? `?main_site_id=${siteId}` : '';
      const res = await fetch(`${API}/api/notifications/role-settings${qs}`, { headers });
      if (res.ok) setRoleSettings(await res.json());
      else setRoleSettings({});
    } catch { setRoleSettings({}); }
  };

  const saveSystemAlert = async () => {
    setSavingAlert(true);
    try {
      const res = await fetch(`${API}/api/notifications/system-alert`, { method: 'PUT', headers, body: JSON.stringify(systemAlert) });
      if (res.ok) toast.success('System alert settings saved');
      else toast.error('Save failed');
    } catch { toast.error('Save failed'); }
    finally { setSavingAlert(false); }
  };


  const fetchLog = async () => {
    setLoadingLog(true);
    try {
      const res = await fetch(`${API}/api/notifications/log?limit=30`, { headers });
      if (res.ok) setNotifLog(await res.json());
    } catch { /* noop */ } finally { setLoadingLog(false); }
  };

  const sendDailyDigest = async () => {
    setSendingDigest(true);
    try {
      const res = await fetch(`${API}/api/notifications/send-daily-digest`, { method: 'POST', headers });
      if (res.ok) toast.success('Daily digest sent');
      else toast.error('Failed to send digest');
    } catch { toast.error('Failed'); }
    finally { setSendingDigest(false); }
  };


  const selectProvider = (provId) => {
    const prov = providers.find(p => p.id === provId);
    if (prov) {
      setSmtpForm(prev => ({ ...prev, provider: provId, host: prov.host || prev.host, port: prov.port || prev.port, use_tls: prov.use_tls !== false }));
    }
    setProviderOpen(false);
  };

  const saveSMTP = async () => {
    setSaving(true);
    try {
      const res = await fetch(`${API}/api/notifications/smtp-config`, { method: 'PUT', headers, body: JSON.stringify(smtpForm) });
      if (res.ok) {
        const data = await res.json();
        setSmtpConfig(data);
        toast.success('SMTP configuration saved');
      } else {
        const err = await res.json();
        toast.error(err.detail || 'Save failed');
      }
    } catch { toast.error('Save failed'); }
    finally { setSaving(false); }
  };

  const testConnection = async () => {
    setTesting(true);
    try {
      const res = await fetch(`${API}/api/notifications/smtp-test`, { method: 'POST', headers, body: JSON.stringify(smtpForm) });
      const data = await res.json();
      if (data.success) toast.success(data.message);
      else toast.error(data.message);
    } catch { toast.error('Test failed'); }
    finally { setTesting(false); }
  };

  const sendTestEmail = async () => {
    if (!testEmailAddr) { toast.error('Please enter an email address'); return; }
    setSendingTest(true);
    try {
      const res = await fetch(`${API}/api/notifications/smtp-test-email`, { method: 'POST', headers, body: JSON.stringify({ to_email: testEmailAddr }) });
      if (res.ok) toast.success('Test email sent!');
      else { const d = await res.json(); toast.error(d.detail || 'Send failed'); }
    } catch { toast.error('Send failed'); }
    finally { setSendingTest(false); }
  };

  const toggleRoleCategory = (roleSlug, catId) => {
    setRoleSettings(prev => {
      const role = prev[roleSlug] || { categories: [], mode: 'daily' };
      const cats = role.categories || [];
      const newCats = cats.includes(catId) ? cats.filter(c => c !== catId) : [...cats, catId];
      return { ...prev, [roleSlug]: { ...role, categories: newCats } };
    });
  };

  const setRoleMode = (roleSlug, mode) => {
    setRoleSettings(prev => {
      const role = prev[roleSlug] || { categories: [], mode: 'daily' };
      return { ...prev, [roleSlug]: { ...role, mode } };
    });
  };

  const saveRoleSettings = async () => {
    setSaving(true);
    try {
      const res = await fetch(`${API}/api/notifications/role-settings`, { method: 'PUT', headers, body: JSON.stringify({ roles: roleSettings, main_site_id: selectedSiteId || '' }) });
      if (res.ok) toast.success('Role notification settings saved');
      else toast.error('Save failed');
    } catch { toast.error('Save failed'); }
    finally { setSaving(false); }
  };

  const selectedProvider = providers.find(p => p.id === smtpForm.provider);

  if (!open) return null;

  const selectedSiteName = mainSites.find(s => s.id === selectedSiteId)?.name || 'Global (all sites)';

  const content = (
    <>
      <PageTabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'smtp', label: 'Email delivery', icon: Mail, testId: 'notif-tab-smtp' },
          { id: 'alert', label: 'System alert', icon: AlertCircle, testId: 'notif-tab-alert' },
          { id: 'roles', label: 'Per role', icon: Users, testId: 'notif-tab-roles' },
          { id: 'history', label: 'History', icon: History, testId: 'notif-tab-history' },
        ]}
      />
      <div className="h-5" />

        {/* SMTP Config Tab */}
        {tab === 'smtp' && (
          <div className="space-y-4">
            <MicrosoftMailCard onChange={fetchAll} />
            <div className="flex items-center gap-3 pt-2">
              <span className="h-px flex-1 bg-zinc-200" />
              <span className="text-xs text-zinc-400">or send through an SMTP server</span>
              <span className="h-px flex-1 bg-zinc-200" />
            </div>
            <div className="clara-card p-5 space-y-4">
              {/* Provider Selector */}
              <div className="space-y-2">
                <Label>Email Provider</Label>
                <div className="relative">
                  <button
                    onClick={() => setProviderOpen(!providerOpen)}
                    className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-white border border-black/[0.08] hover:border-black/[0.14] text-left"
                    data-testid="smtp-provider-select"
                  >
                    <div>
                      <span className="text-sm font-medium text-zinc-900">{selectedProvider?.name || 'Select provider'}</span>
                      {selectedProvider?.help_text && (
                        <p className="text-xs text-zinc-500 mt-0.5">{selectedProvider.help_text}</p>
                      )}
                    </div>
                    <ChevronDown className={`w-4 h-4 text-zinc-400 transition-transform ${providerOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {providerOpen && (
                    <div className="absolute z-50 mt-1 w-full bg-white border border-black/[0.06] rounded-2xl shadow-[0_16px_40px_-12px_rgba(15,23,42,0.25)] p-1 overflow-hidden">
                      {providers.map(p => (
                        <button
                          key={p.id}
                          onClick={() => selectProvider(p.id)}
                          className={`w-full flex items-center gap-3 p-3 text-left hover:bg-zinc-50 rounded-xl transition-colors ${smtpForm.provider === p.id ? 'bg-zinc-100' : ''}`}
                          data-testid={`smtp-provider-${p.id}`}
                        >
                          <div>
                            <span className="text-sm font-medium text-zinc-900 block">{p.name}</span>
                            <span className="text-xs text-zinc-500">{p.host}:{p.port}</span>
                          </div>
                          {smtpForm.provider === p.id && <Check className="w-4 h-4 text-[#7380b6] ml-auto" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* SMTP Fields */}
              {smtpForm.provider === 'custom' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label>SMTP Host</Label>
                    <Input value={smtpForm.host} onChange={e => setSmtpForm(p => ({ ...p, host: e.target.value }))}  placeholder="smtp.example.com" data-testid="smtp-host" />
                  </div>
                  <div>
                    <Label>Port</Label>
                    <Input type="number" value={smtpForm.port} onChange={e => setSmtpForm(p => ({ ...p, port: parseInt(e.target.value) || 587 }))}  data-testid="smtp-port" />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Username / Email</Label>
                  <Input value={smtpForm.username} onChange={e => setSmtpForm(p => ({ ...p, username: e.target.value }))}  placeholder="user@example.com" data-testid="smtp-username" />
                </div>
                <div>
                  <Label>Password / App Password</Label>
                  <Input type="password" value={smtpForm.password} onChange={e => setSmtpForm(p => ({ ...p, password: e.target.value }))}  placeholder="••••••••" data-testid="smtp-password" />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Sender Email</Label>
                  <Input value={smtpForm.from_email} onChange={e => setSmtpForm(p => ({ ...p, from_email: e.target.value }))}  placeholder="noreply@example.com" data-testid="smtp-from-email" />
                </div>
                <div>
                  <Label>Sender Name</Label>
                  <Input value={smtpForm.from_name} onChange={e => setSmtpForm(p => ({ ...p, from_name: e.target.value }))}  placeholder="Clara Radio Dashboard" data-testid="smtp-from-name" />
                </div>
              </div>

              {/* Status & Actions */}
              <div className="flex items-center gap-2 pt-2">
                {smtpConfig?.configured && (
                  <span className="flex items-center gap-1.5 text-xs text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full">
                    <Check className="w-3 h-3" /> Configured
                  </span>
                )}
                <div className="flex-1" />
                <Button variant="outline" onClick={testConnection} disabled={testing} className="gap-2" data-testid="smtp-test-btn">
                  {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  Test Connection
                </Button>
                <Button onClick={saveSMTP} disabled={saving} className="gap-2" data-testid="smtp-save-btn">
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  Save
                </Button>
              </div>
            </div>

            {/* Test Email */}
            {smtpConfig?.configured && (
              <Card >
                <CardContent className="flex items-center gap-3 p-4">
                  <Input
                    value={testEmailAddr}
                    onChange={e => setTestEmailAddr(e.target.value)}
                    className="flex-1"
                    placeholder="test@example.com"
                    data-testid="test-email-input"
                  />
                  <Button variant="outline" onClick={sendTestEmail} disabled={sendingTest} className="gap-2 flex-shrink-0" data-testid="send-test-email-btn">
                    {sendingTest ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                    Test Email
                  </Button>
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {/* System Alert Tab */}
        {tab === 'alert' && (
          <div className="space-y-4">
            <p className="text-sm text-zinc-400">
              Configure a system-wide alert email that receives <strong className="text-zinc-900">all</strong> notifications from all sites — ideal for global administrators.
            </p>

            <div className="flex items-center justify-between p-4 rounded-2xl bg-white ring-1 ring-black/[0.06]">
              <div className="flex items-center gap-3">
                <div>
                  <p className="text-sm font-medium text-zinc-900">System Alert Email</p>
                  <p className="text-xs text-zinc-500">{systemAlert.enabled ? 'Active — receiving all notifications' : 'Disabled'}</p>
                </div>
              </div>
              <button
                onClick={() => setSystemAlert(prev => ({ ...prev, enabled: !prev.enabled }))}
                className={`relative w-11 h-6 rounded-full transition-colors ${systemAlert.enabled ? 'bg-[#7380b6]' : 'bg-zinc-200'}`}
                data-testid="system-alert-toggle"
              >
                <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${systemAlert.enabled ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <Label className="text-xs text-zinc-400">Email Address</Label>
                <Input
                  type="email"
                  value={systemAlert.email}
                  onChange={(e) => setSystemAlert(prev => ({ ...prev, email: e.target.value }))}
                  placeholder="clara.global@koodh.com"
                  className="mt-1"
                  data-testid="system-alert-email"
                />
              </div>

              <div>
                <Label className="text-xs text-zinc-400">Notification Mode</Label>
                <div className="grid grid-cols-3 gap-2 mt-1">
                  {[
                    { id: 'realtime', label: 'Real-time', icon: Zap, desc: 'Instant alerts' },
                    { id: 'daily', label: 'Daily Summary', icon: Clock, desc: 'Once per day' },
                    { id: 'both', label: 'Both', icon: BellRing, desc: 'Real-time + daily' },
                  ].map(m => (
                    <button
                      key={m.id}
                      onClick={() => setSystemAlert(prev => ({ ...prev, mode: m.id }))}
                      className={`p-3 rounded-2xl border text-left transition-colors ${
                        systemAlert.mode === m.id
                          ? 'border-[#7380b6]/50 bg-[#7380b6]/10'
                          : 'border-black/[0.08] bg-white hover:border-black/[0.14]'
                      }`}
                      data-testid={`system-alert-mode-${m.id}`}
                    >
                      <p className={`text-xs font-medium ${systemAlert.mode === m.id ? 'text-[#5f6ca3]' : 'text-zinc-800'}`}>{m.label}</p>
                      <p className="text-[10px] text-zinc-500">{m.desc}</p>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <Button onClick={saveSystemAlert} disabled={savingAlert || !systemAlert.email} className="w-full gap-2" data-testid="save-system-alert-btn">
              {savingAlert ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              Save System Alert Settings
            </Button>
          </div>
        )}

        {/* Role Notification Settings Tab */}
        {tab === 'roles' && (
          <div className="space-y-4">
            {/* Site Selector */}
            <div className="space-y-2">
              <Label className="text-xs text-zinc-400">Select Site</Label>
              <div className="relative">
                <button
                  onClick={() => setSiteDropdownOpen(!siteDropdownOpen)}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-white border border-black/[0.08] hover:border-black/[0.14] text-left"
                  data-testid="site-selector"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-zinc-900">{selectedSiteName}</span>
                  </div>
                  <ChevronDown className={`w-4 h-4 text-zinc-400 transition-transform ${siteDropdownOpen ? 'rotate-180' : ''}`} />
                </button>
                {siteDropdownOpen && (
                  <div className="absolute z-50 mt-1 w-full bg-white border border-black/[0.06] rounded-2xl shadow-[0_16px_40px_-12px_rgba(15,23,42,0.25)] p-1 overflow-hidden max-h-60 overflow-y-auto">
                    <button
                      onClick={() => { setSelectedSiteId(''); setSiteDropdownOpen(false); }}
                      className={`w-full flex items-center gap-3 p-3 text-left hover:bg-zinc-50 rounded-xl transition-colors ${!selectedSiteId ? 'bg-zinc-100' : ''}`}
                      data-testid="site-option-global"
                    >
                      <div>
                        <span className="text-sm font-medium text-zinc-900 block">Global (all sites)</span>
                        <span className="text-xs text-zinc-500">Default fallback settings</span>
                      </div>
                      {!selectedSiteId && <Check className="w-4 h-4 text-[#7380b6] ml-auto" />}
                    </button>
                    {mainSites.map(site => (
                      <button
                        key={site.id}
                        onClick={() => { setSelectedSiteId(site.id); setSiteDropdownOpen(false); }}
                        className={`w-full flex items-center gap-3 p-3 text-left hover:bg-zinc-50 rounded-xl transition-colors ${selectedSiteId === site.id ? 'bg-zinc-100' : ''}`}
                        data-testid={`site-option-${site.slug}`}
                      >
                        <div className={`w-6 h-6 rounded flex items-center justify-center flex-shrink-0 ${site.cloned_from ? 'bg-blue-500/10' : site.site_type === 'technical' ? 'bg-emerald-500/10' : 'bg-zinc-100'}`}>
                          {site.site_type === 'technical' ? <Monitor className="w-3.5 h-3.5 text-emerald-400" /> : <Globe className="w-3.5 h-3.5 text-zinc-400" />}
                        </div>
                        <div>
                          <span className="text-sm font-medium text-zinc-900 block">{site.name}</span>
                          <span className="text-xs text-zinc-500">/{site.slug}</span>
                        </div>
                        {selectedSiteId === site.id && <Check className="w-4 h-4 text-[#7380b6] ml-auto" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <p className="text-sm text-zinc-400">Choose per role which notifications they receive and whether real-time or as a daily summary.</p>

            {loadingRoles ? (
              <div className="w-full py-2"><LoadingSkeleton /></div>
            ) : (
              <ListCard>
                {roles.map((role) => {
                  const roleCfg = roleSettings[role.slug] || { categories: [], mode: 'daily' };
                  const isExpanded = selectedRole === role.slug;
                  const activeCount = (roleCfg.categories || []).length;
                  const modeLabel = roleCfg.mode === 'realtime' ? 'Real-time' : roleCfg.mode === 'both' ? 'Real-time + daily' : 'Daily summary';
                  return (
                    <div key={role.slug}>
                      <ListRow
                        onClick={() => setSelectedRole(!isExpanded && role.slug)}
                        testId={`role-notif-${role.slug}`}
                        lead={<RowIcon icon={Users} tone={role.slug === 'admin' ? 'brand' : role.slug === 'presenter' ? 'blue' : role.slug === 'editor' ? 'violet' : 'green'} />}
                        title={role.name}
                        meta={activeCount > 0 ? `${activeCount} categor${activeCount === 1 ? 'y' : 'ies'} · ${modeLabel}` : 'No notifications'}
                      >
                        {activeCount > 0 ? <Pill tone="brand" dot>On</Pill> : <Pill>Off</Pill>}
                        <ChevronDown className={`w-4 h-4 text-zinc-400 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                      </ListRow>
                      {isExpanded && (
                        <div className="px-4 pb-5 pt-1 space-y-5 bg-zinc-50/50">
                          <div>
                            <p className="text-[12px] font-medium text-zinc-500 mb-2">Delivery</p>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              {MODE_OPTIONS.map(m => (
                                <button
                                  key={m.id}
                                  onClick={() => setRoleMode(role.slug, m.id)}
                                  className={`flex items-start gap-2.5 p-3 rounded-2xl text-left transition-all ${
                                    roleCfg.mode === m.id
                                      ? 'bg-white ring-2 ring-[#7380b6]/50 text-zinc-900'
                                      : 'bg-white ring-1 ring-black/[0.06] text-zinc-600 hover:ring-black/[0.12]'
                                  }`}
                                  data-testid={`role-mode-${role.slug}-${m.id}`}
                                >
                                  <span>
                                    <span className="block text-sm font-medium">{m.label}</span>
                                    <span className="block text-[11px] text-zinc-500">{m.desc}</span>
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                          <div>
                            <p className="text-[12px] font-medium text-zinc-500 mb-2">Categories</p>
                            <div className="rounded-2xl bg-white ring-1 ring-black/[0.06] divide-y divide-black/[0.05]">
                              {categories.map(cat => {
                                const Icon = CATEGORY_ICONS[cat.id] || Bell;
                                const active = (roleCfg.categories || []).includes(cat.id);
                                return (
                                  <div key={cat.id} className="flex items-center gap-3 px-3.5 py-2.5">
                                    <div className="min-w-0 flex-1">
                                      <span className="text-sm text-zinc-800">{cat.name}</span>
                                      <p className="text-[12px] text-zinc-500 truncate">{cat.description}</p>
                                    </div>
                                    <Switch
                                      checked={active}
                                      onCheckedChange={() => toggleRoleCategory(role.slug, cat.id)}
                                      data-testid={`role-cat-${role.slug}-${cat.id}`}
                                    />
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </ListCard>
            )}

            <div className="flex justify-end pt-2">
              <Button onClick={saveRoleSettings} disabled={saving} className="gap-2" data-testid="save-role-settings-btn">
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                Save Settings
              </Button>
            </div>
          </div>
        )}

        {/* History Tab */}
        {tab === 'history' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm text-zinc-400">Recent notification events and delivery status.</p>
              <Button variant="outline" onClick={sendDailyDigest} disabled={sendingDigest} className="gap-2 text-xs" data-testid="send-digest-btn">
                {sendingDigest ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                Send Daily Digest Now
              </Button>
            </div>

            {loadingLog ? (
              <div className="w-full py-2"><LoadingSkeleton /></div>
            ) : notifLog.length === 0 ? (
              <EmptyState icon={History} title="No notification events yet" />
            ) : (
              <ListCard>
                {notifLog.map((evt, i) => {
                  const Icon = CATEGORY_ICONS[evt.category] || Bell;
                  const sentCount = (evt.emails_sent || []).length;
                  const failedCount = (evt.emails_failed || []).length;
                  const attemptedCount = (evt.emails_attempted || []).length;
                  return (
                    <ListRow key={i} testId={`notif-log-${i}`}
                      lead={<RowIcon icon={Icon} tone={failedCount > 0 ? 'red' : sentCount > 0 ? 'green' : 'neutral'} />}
                      title={evt.event_type}
                      meta={[evt.category, evt.details, new Date(evt.timestamp).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ')}
                    >
                      {sentCount > 0 && <Pill tone="green">{sentCount} sent</Pill>}
                      {failedCount > 0 && <span data-testid={`notif-log-${i}-failed`}><Pill tone="red">{failedCount} failed</Pill></span>}
                      {attemptedCount === 0 && sentCount === 0 && failedCount === 0 && <Pill>No recipients</Pill>}
                    </ListRow>
                  );
                })}
              </ListCard>
            )}
          </div>
        )}
      </>
    );

  // Inline mode: render content directly without dialog wrapper
  if (inline) {
    return <div data-testid="notification-settings">{content}</div>;
  }

  // Dialog mode
  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="bg-white border-zinc-200 max-w-3xl max-h-[90vh] overflow-y-auto" data-testid="notification-settings">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            Email Notifications
          </DialogTitle>
        </DialogHeader>
        {content}
      </DialogContent>
    </Dialog>
  );
}
