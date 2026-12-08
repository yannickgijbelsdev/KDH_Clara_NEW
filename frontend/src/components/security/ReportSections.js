import { CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import { fmtDate } from '../workspace/firewall/api';

const STATUS_ICON = {
  pass: <CheckCircle2 className="w-4 h-4 text-emerald-500 flex-shrink-0" />,
  warn: <AlertTriangle className="w-4 h-4 text-amber-500 flex-shrink-0" />,
  fail: <XCircle className="w-4 h-4 text-rose-500 flex-shrink-0" />,
};

const ACTION_LABELS = {
  Login: 'Logged in', Logout: 'Logged out', 'Login Failed': 'Login failed',
  'Login Failed - Invalid 2FA': 'Login failed (2FA)', 'Login Blocked - Country': 'Login denied (country)',
  'File Uploaded': 'File uploaded', 'Upload Blocked - Malware Scan': 'Upload blocked (malware)',
};

export const HardeningList = ({ items }) => (
  <div className="space-y-1.5" data-testid="report-hardening">
    {items.map(h => (
      <div key={h.id} className="flex items-start gap-2.5 p-2.5 rounded-lg border border-zinc-100" data-testid={`report-check-${h.id}`}>
        {STATUS_ICON[h.status]}
        <div className="min-w-0">
          <p className="text-xs font-semibold text-zinc-800">{h.label}</p>
          <p className="text-[11px] text-zinc-500">{h.detail}</p>
        </div>
      </div>
    ))}
  </div>
);

export const ServerFirewallTable = ({ servers }) => (
  <div className="space-y-1.5" data-testid="report-servers">
    {servers.map(s => (
      <div key={s.id} className="flex items-center gap-2.5 p-2.5 rounded-lg border border-zinc-100" data-testid={`report-server-${s.id}`}>
        <span className="text-xs font-semibold text-zinc-800 flex-1 truncate">{s.name}</span>
        <span className="text-[10px] font-mono font-bold text-[#5f6ca3] bg-[#7380b6]/10 rounded px-1.5 py-0.5">
          {s.geo_allowlist_enabled ? s.allowed_countries.join(' ') : 'ALL'}
        </span>
        <span className="text-[10px] text-zinc-400 tabular-nums w-24 text-right">{s.events.blocked} blocked</span>
      </div>
    ))}
  </div>
);

export const AuditList = ({ logs }) => (
  <div className="space-y-1" data-testid="report-audit">
    {logs.length === 0 && <p className="text-xs text-zinc-400 text-center py-6">No activity in this period</p>}
    {logs.map((l, i) => (
      <div key={l.id || i} className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-zinc-50" data-testid={`report-audit-${i}`}>
        <span className={`text-[9px] uppercase font-bold tracking-wider rounded px-1.5 py-0.5 ${l.category === 'auth' ? 'bg-sky-50 text-sky-700' : l.category === 'upload' ? 'bg-violet-50 text-violet-700' : 'bg-zinc-100 text-zinc-600'}`}>{l.category}</span>
        <div className="flex-1 min-w-0">
          <p className="text-xs text-zinc-800 truncate">
            <b>{l.user_name || l.user_email || 'Unknown'}</b> · {ACTION_LABELS[l.action] || l.action}
            {l.details?.result === 'failed' && <span className="text-rose-500"> (failed {l.details.status})</span>}
          </p>
          <p className="text-[10px] text-zinc-400 truncate">{l.ip_address || ''}{l.details?.country ? ` · ${l.details.country}` : ''}{l.details?.filename ? ` · ${l.details.filename}` : ''}</p>
        </div>
        <span className="text-[10px] text-zinc-400 whitespace-nowrap">{fmtDate(l.timestamp)}</span>
      </div>
    ))}
  </div>
);

export const UploadScanList = ({ scans }) => (
  <div className="space-y-1.5" data-testid="report-uploads">
    {scans.length === 0 && <p className="text-xs text-zinc-400 text-center py-6">No uploads in this period</p>}
    {scans.map((s, i) => (
      <div key={s.id || i} className="flex items-start gap-2.5 p-2.5 rounded-lg border border-zinc-100" data-testid={`report-upload-${i}`}>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold text-zinc-800 truncate">{s.filename}</p>
          <p className="text-[11px] text-zinc-500 truncate">
            {s.passed ? 'Clean' : `Blocked: ${(s.threats || []).join('; ')}`} · {s.user_name || 'unknown'} · {Math.round((s.file_size || 0) / 1024)} KB
          </p>
          {s.engines?.length > 0 && <p className="text-[10px] text-zinc-400">Scanned with {s.engines.join(', ')}</p>}
        </div>
        <span className="text-[10px] text-zinc-400 whitespace-nowrap">{fmtDate(s.scanned_at)}</span>
      </div>
    ))}
  </div>
);
