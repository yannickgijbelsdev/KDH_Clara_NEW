/* eslint-disable */
import { useState, useEffect, useCallback } from 'react';
import LoadingSkeleton from '../../components/shell/LoadingSkeleton';
import { StatRow } from '../../components/shell/Overview';
import { Button } from '../../components/ui/button';
import {
  X,
} from 'lucide-react';

const API = process.env.REACT_APP_BACKEND_URL;

const ACTION_COLORS = {
  view: 'bg-blue-500/10 text-blue-400',
  create: 'bg-green-500/10 text-green-400',
  edit: 'bg-amber-500/10 text-amber-400',
  delete: 'bg-[#7380b6]/10 text-[#7380b6]',
};

function timeAgo(isoString) {
  const diff = (Date.now() - new Date(isoString).getTime()) / 1000;
  if (diff < 60) return `${Math.floor(diff)}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export default function PermissionAuditPanel({ token, onClose, inline = false }) {
  const [stats, setStats] = useState(null);
  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState({ email: '', feature: '' });
  const [appliedFilter, setAppliedFilter] = useState({});
  const headers = { Authorization: `Bearer ${token}` };

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (appliedFilter.email) params.set('user_email', appliedFilter.email);
      if (appliedFilter.feature) params.set('feature', appliedFilter.feature);
      params.set('limit', '50');

      const [statsRes, logsRes] = await Promise.all([
        fetch(`${API}/api/roles/audit/stats`, { headers }),
        fetch(`${API}/api/roles/audit/logs?${params}`, { headers }),
      ]);

      if (statsRes.ok) setStats(await statsRes.json());
      if (logsRes.ok) {
        const data = await logsRes.json();
        setLogs(data.logs || []);
        setTotal(data.total || 0);
      }
    } catch (e) { console.error(e); }
    setLoading(false);
  }, [token, appliedFilter]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const applyFilter = () => {
    setAppliedFilter({ ...filter });
  };

  const clearFilter = () => {
    setFilter({ email: '', feature: '' });
    setAppliedFilter({});
  };

  const wrapperClass = inline 
    ? 'bg-transparent w-full flex flex-col' 
    : 'fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4';
  const contentClass = inline
    ? 'w-full flex flex-col gap-5'
    : 'bg-white border border-zinc-200 rounded-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden';

  return (
    <div className={wrapperClass} data-testid="permission-audit-panel">
      <div className={contentClass}>
        {/* Header — only show in modal mode (inline already has page header) */}
        {!inline ? (
          <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-200">
            <div className="flex items-center gap-3">
              <div>
                <h2 className="text-lg font-bold text-zinc-900">Permission Audit Log</h2>
                <p className="text-xs text-zinc-500">Track blocked actions and troubleshoot access issues</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={fetchData} className="gap-1.5">
                Refresh
              </Button>
              <button onClick={onClose} className="p-2 rounded-lg hover:bg-zinc-100 text-zinc-500">
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        ) : (
          null
        )}

        {loading && !stats ? (
          <div className="w-full py-2"><LoadingSkeleton /></div>
        ) : (
          <>
            <div className={inline ? '' : 'px-6 pt-4'}>
              <StatRow items={[
                { label: 'Denials', value: stats?.total_denials || 0, tone: (stats?.total_denials || 0) > 0 ? 'red' : 'neutral' },
                { label: 'Last 24 hours', value: stats?.denials_24h || 0, tone: (stats?.denials_24h || 0) > 0 ? 'amber' : 'neutral' },
                { label: 'Most blocked user', value: stats?.top_blocked_users?.[0]?.email?.split('@')[0] || '—', hint: stats?.top_blocked_users?.[0] ? `${stats.top_blocked_users[0].count}× as ${stats.top_blocked_users[0].role}` : undefined, tone: 'blue' },
                { label: 'Most blocked feature', value: stats?.top_blocked_features?.[0]?.feature || '—', hint: stats?.top_blocked_features?.[0] ? `${stats.top_blocked_features[0].action} · ${stats.top_blocked_features[0].count}×` : undefined, tone: 'violet' },
              ]} />
            </div>

            {/* Filter Bar */}
            <div className={`flex flex-wrap items-center gap-2 ${inline ? '' : 'px-6'}`}>
              <input
                value={filter.email}
                onChange={e => setFilter(f => ({ ...f, email: e.target.value }))}
                placeholder="Filter by email..."
                className="h-10 rounded-full bg-white clara-soft px-4 text-sm w-56 outline-none focus:ring-4 focus:ring-[#7380b6]/15"
                onKeyDown={e => e.key === 'Enter' && applyFilter()}
                data-testid="audit-filter-email"
              />
              <input
                value={filter.feature}
                onChange={e => setFilter(f => ({ ...f, feature: e.target.value }))}
                placeholder="Filter by feature..."
                className="h-10 rounded-full bg-white clara-soft px-4 text-sm w-48 outline-none focus:ring-4 focus:ring-[#7380b6]/15"
                onKeyDown={e => e.key === 'Enter' && applyFilter()}
                data-testid="audit-filter-feature"
              />
              <Button variant="outline" onClick={applyFilter}>Filter</Button>
              {(appliedFilter.email || appliedFilter.feature) && (
                <Button size="sm" variant="ghost" onClick={clearFilter} className="text-xs text-zinc-500">
                  Clear
                </Button>
              )}
              <span className="text-xs text-zinc-500 ml-auto">{total} result{total === 1 ? '' : 's'}</span>
              {inline && <Button variant="outline" onClick={fetchData}>Refresh</Button>}
            </div>

            {/* Logs Table */}
            <div className={`flex-1 overflow-y-auto ${inline ? 'clara-card' : ''}`} data-testid="audit-logs-list">
              {logs.length === 0 ? (
                <div className="flex flex-col items-center text-center py-14 px-6">
                  <span className="clara-orbit clara-orbit-sm mb-4" aria-hidden="true"><span /><span /><span /></span>
                  <p className="text-sm font-medium text-zinc-900">No permission denials logged yet</p>
                  <p className="text-[13px] text-zinc-500 mt-1">They show up here when someone tries to open something they have no access to.</p>
                </div>
              ) : (
                <table className="w-full">
                  <thead className="sticky top-0 bg-white">
                    <tr className="text-[12px] text-zinc-500 border-b border-black/[0.05]">
                      <th className="text-left px-6 py-2.5 font-medium">When</th>
                      <th className="text-left px-3 py-2.5 font-medium">User</th>
                      <th className="text-left px-3 py-2.5 font-medium">Role</th>
                      <th className="text-left px-3 py-2.5 font-medium">Feature</th>
                      <th className="text-left px-3 py-2.5 font-medium">Action</th>
                      <th className="text-left px-3 py-2.5 font-medium">Path</th>
                      <th className="text-left px-3 py-2.5 font-medium">IP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((log, i) => (
                      <tr key={i} className="border-b border-black/[0.04] last:border-0" data-testid={`audit-row-${i}`}>
                        <td className="px-6 py-2.5 text-xs text-zinc-500 whitespace-nowrap" title={log.timestamp}>
                          {timeAgo(log.timestamp)}
                        </td>
                        <td className="px-3 py-2.5 text-sm text-zinc-600 font-mono truncate max-w-[180px]">
                          {log.user_email}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="text-xs bg-zinc-100 text-zinc-500 px-2 py-0.5 rounded-full">
                            {log.role}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-sm text-zinc-600">{log.feature}</td>
                        <td className="px-3 py-2.5">
                          <span className={`text-xs px-2 py-0.5 rounded-full ${ACTION_COLORS[log.action] || 'bg-zinc-100 text-zinc-500'}`}>
                            {log.action}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-xs text-zinc-500 font-mono truncate max-w-[200px]" title={log.path}>
                          {log.method} {log.path}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-zinc-600 font-mono">{log.ip_address}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function StatCard({ label, value, sub, icon: Icon, color }) {
  return (
    <div className="clara-card p-4">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-xs text-zinc-500">{label}</span>
      </div>
      <p className="text-lg font-bold truncate">{value}</p>
      {sub && <p className="text-xs text-zinc-600 mt-0.5 truncate">{sub}</p>}
    </div>
  );
}
