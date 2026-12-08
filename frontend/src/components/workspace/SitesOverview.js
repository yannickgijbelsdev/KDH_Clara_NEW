/* eslint-disable */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Radio, HardDrive, Network, LayoutGrid, ExternalLink, Shield, ShieldCheck, ShieldOff,
  Plus, Pencil, Trash2, Plug, Search, Loader2, Users,
} from 'lucide-react';
import RackFirewallPanel from './RackFirewallPanel';
import { PageHeader, PageTabs, HeaderButton } from '../shell/PageHeader';
import { StatRow, Pill, EmptyState, initials } from '../shell/Overview';
import { getAuthToken } from '../../lib/authToken';

const API = process.env.REACT_APP_BACKEND_URL;

const SITE_TYPES = {
  radio:          { icon: Radio,        color: '#7380b6', label: 'Radio' },
  server:         { icon: HardDrive,    color: '#2876f5', label: 'Datacenter' },
  technical:      { icon: Network,      color: '#0c8d62', label: 'Data connection' },
  task_scheduler: { icon: LayoutGrid,   color: '#8b5cf6', label: 'Tasks' },
  external_host:  { icon: ExternalLink, color: '#04889f', label: 'External host' },
  wp_security:    { icon: Shield,       color: '#ed2c2c', label: 'WP Security' },
  custom:         { icon: Plug,         color: '#a855f7', label: 'Custom' },
};

function logoSrc(url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/')) return `${API}${url}`;
  return url;
}

export default function SitesOverview({ sites = [], onCreateSite, onEditSite, onDeleteSite, environments, selectedEnvId, topOffset }) {
  const [query, setQuery] = useState('');
  const [type, setType] = useState('all');
  const [firewallStatus, setFirewallStatus] = useState({});
  const [firewallBusy, setFirewallBusy] = useState(false);
  const [firewallPanel, setFirewallPanel] = useState(false);

  const env = environments?.find((e) => e.id === selectedEnvId);
  const totalUsers = sites.reduce((sum, s) => sum + (s.user_count || 0), 0);

  const loadFirewall = () => {
    const token = getAuthToken();
    if (!token) return;
    fetch(`${API}/api/firewall/status/bulk`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (data?.status) setFirewallStatus(data.status); })
      .catch(() => {});
  };

  useEffect(() => { loadFirewall(); }, [sites]);

  const protectedCount = sites.filter((s) => firewallStatus[s.id] === true).length;
  const allProtected = sites.length > 0 && protectedCount === sites.length;

  const toggleFirewall = async () => {
    const token = getAuthToken();
    if (!token || !sites.length) return;
    setFirewallBusy(true);
    try {
      const res = await fetch(`${API}/api/firewall/enable-rack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ site_ids: sites.map((s) => s.id), enabled: !allProtected }),
      });
      if (res.ok) loadFirewall();
    } catch (e) { /* keep current state */ }
    setFirewallBusy(false);
  };

  const typesPresent = useMemo(() => {
    const seen = [];
    sites.forEach((s) => { if (s.site_type && !seen.includes(s.site_type)) seen.push(s.site_type); });
    return seen;
  }, [sites]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sites.filter((s) => {
      if (type !== 'all' && s.site_type !== type) return false;
      if (!q) return true;
      return (s.name || '').toLowerCase().includes(q) || (s.slug || '').toLowerCase().includes(q);
    });
  }, [sites, query, type]);

  return (
    <>
      <div className="absolute inset-0 overflow-y-auto" data-testid="sites-overview">
        <div className={`max-w-[1240px] mx-auto px-4 sm:px-6 pb-32 ${topOffset ? 'pt-24' : 'pt-4'}`}>
          <div className="pt-4">
            <PageHeader
              title="Sites"
              subtitle={env?.name ? `Every site in ${env.name}, at a glance` : 'Every site on the network, at a glance'}
              actions={
                <>
                  <HeaderButton onClick={() => setFirewallPanel(true)} disabled={!sites.length} data-testid="rack-firewall-manage-btn">Firewall</HeaderButton>
                  <HeaderButton primary icon={Plus} onClick={onCreateSite} data-testid="create-site-btn">New site</HeaderButton>
                </>
              }
            />
          </div>

          <div className="mb-6" data-testid="panel-server-count">
            <StatRow items={[
              { label: 'Sites', value: sites.length, tone: 'brand' },
              { label: 'Users', value: totalUsers, tone: 'neutral' },
              { label: 'Firewall on', value: protectedCount, hint: `of ${sites.length} sites`, ratio: sites.length ? protectedCount / sites.length : 0, tone: allProtected ? 'green' : protectedCount ? 'amber' : 'neutral' },
              { label: 'Setup incomplete', value: sites.filter(x => x.pending_setup).length, tone: sites.some(x => x.pending_setup) ? 'amber' : 'neutral' },
            ]} />
          </div>
          <div className="flex items-center gap-2 -mt-3 mb-6 text-[12px] text-zinc-500" data-testid="rack-firewall-toggle">
            <span>{allProtected ? 'Every site is behind the firewall.' : `${sites.length - protectedCount} site${sites.length - protectedCount === 1 ? '' : 's'} without firewall.`}</span>
            <button
              onClick={toggleFirewall}
              disabled={firewallBusy || !sites.length}
              className="font-medium text-[#5f6ca3] hover:underline disabled:opacity-50"
              data-testid="rack-firewall-toggle-btn"
            >
              {firewallBusy ? 'Working…' : allProtected ? 'Turn off for all' : 'Turn on for all'}
            </button>
          </div>

          {/* Search + type filter */}
          <motion.div
            initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.12, ease: [0.2, 0.8, 0.2, 1] }}
            className="flex flex-wrap items-center gap-3 mb-6"
          >
            <label className="flex flex-1 min-w-[220px] items-center gap-2.5 h-11 px-4 rounded-full bg-white text-zinc-400 clara-soft">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search sites…"
                className="flex-1 bg-transparent outline-none text-sm text-zinc-900 placeholder:text-zinc-400"
                data-testid="sites-search"
              />
            </label>
            <PageTabs
              value={type}
              onChange={setType}
              tabs={['all', ...typesPresent].map((t) => ({
                id: t,
                label: t === 'all' ? 'All' : (SITE_TYPES[t]?.label || t),
                count: t === 'all' ? sites.length : sites.filter(x => x.site_type === t).length,
              }))}
            />
          </motion.div>

          {/* Grid */}
          {visible.length === 0 ? (
            <EmptyState
              title={sites.length ? 'No sites match your search' : 'No sites in this environment yet'}
              hint={sites.length ? undefined : 'Create the first one to get started.'}
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
              {visible.map((site, i) => (
                <SiteTile
                  key={site.id}
                  site={site}
                  index={i}
                  firewallOn={firewallStatus[site.id] === true}
                  onEdit={onEditSite}
                  onDelete={onDeleteSite}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {firewallPanel && (
        <RackFirewallPanel
          sites={sites}
          rackName={env?.name || 'All sites'}
          onClose={() => { setFirewallPanel(false); loadFirewall(); }}
        />
      )}
    </>
  );
}

function SiteTile({ site, index, firewallOn, onEdit, onDelete }) {
  const cfg = SITE_TYPES[site.site_type] || SITE_TYPES.custom;
  const Icon = cfg.icon;
  const [logoFailed, setLogoFailed] = useState(false);
  const logo = !logoFailed && logoSrc(site.logo_url);

  return (
    <motion.div
      initial={{ opacity: 0, y: 12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.45, delay: 0.15 + Math.min(index, 16) * 0.035, ease: [0.2, 0.8, 0.2, 1] }}
      className="group relative"
    >
      <Link
        to={`/${site.slug}`}
        className="flex flex-col gap-4 p-[18px] rounded-[28px] bg-white clara-soft clara-hover"
        data-testid={`server-blade-${site.slug}`}
      >
        <div className="flex items-start justify-between gap-3">
          {logo ? (
            <span className="w-14 h-14 shrink-0 rounded-[18px] bg-white border border-zinc-100 flex items-center justify-center overflow-hidden clara-logo-tile">
              <img src={logo} alt="" className="w-[46px] h-[46px] object-contain" onError={() => setLogoFailed(true)} />
            </span>
          ) : (
            <span className="w-14 h-14 shrink-0 rounded-[18px] flex items-center justify-center text-[18px] font-semibold tracking-tight" style={{ backgroundColor: `${cfg.color}1f`, color: cfg.color }}>
              {initials(site.name)}
            </span>
          )}
          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full transition-opacity group-hover:opacity-0" style={{ backgroundColor: `${cfg.color}1f`, color: cfg.color }}>
            {cfg.label}
          </span>
        </div>

        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-base font-semibold text-zinc-900">
            <span className="truncate">{site.name}</span>
            {site.pending_setup && (
              <span title="Setup incomplete" className="inline-flex w-4 h-4 rounded-full bg-amber-500 text-white items-center justify-center text-[10px] font-bold leading-none shrink-0" data-testid={`pending-badge-${site.slug}`}>!</span>
            )}
          </div>
          <div className="text-[13px] text-zinc-500 truncate">/{site.slug} · {site.user_count || 0} {site.user_count === 1 ? 'user' : 'users'}</div>
        </div>

        <div className="flex items-center gap-2 pt-3 border-t border-zinc-100 text-[13px] text-zinc-600 min-w-0">
          <span className="w-2 h-2 shrink-0 rounded-full" style={{ backgroundColor: site.environment_color || '#3b82f6' }} />
          <span className="truncate">{site.environment_name || 'Production'}</span>
          {firewallOn && <span className="ml-auto shrink-0"><Pill tone="green" live>Firewall</Pill></span>}
        </div>
      </Link>

      <div className="absolute top-3 right-3 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
        {onEdit && (
          <button
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onEdit(site); }}
            className="w-8 h-8 rounded-full bg-white border border-zinc-200 flex items-center justify-center text-zinc-500 hover:text-zinc-900 transition-colors"
            aria-label={`Edit ${site.name}`}
            data-testid={`edit-site-${site.slug}`}
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}
        {onDelete && (
          <button
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onDelete(site.id, site.name); }}
            className="w-8 h-8 rounded-full bg-white border border-zinc-200 flex items-center justify-center text-zinc-500 hover:text-rose-500 transition-colors"
            aria-label={`Delete ${site.name}`}
            data-testid={`delete-site-${site.slug}`}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </motion.div>
  );
}
