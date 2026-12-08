import { useEffect, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog';
import { Input } from '../ui/input';
import { secApi, fmtDate } from '../workspace/firewall/api';
import { HardeningList, ServerFirewallTable, AuditList, UploadScanList } from './ReportSections';

const TABS = [
  ['overview', 'Overview'], ['firewall', 'Firewall per server'], ['audit', 'Audit log'],
  ['uploads', 'Uploads & malware'], ['mfa', '2FA'],
];
const CATS = [['', 'All'], ['auth', 'Login / logout'], ['change', 'Changes'], ['upload', 'Uploads'], ['firewall', 'Firewall']];

const AuditBrowser = () => {
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const [logs, setLogs] = useState(null);
  useEffect(() => {
    const t = setTimeout(() => secApi.audit({ category: cat, q, hours: 720, limit: 200 }).then(setLogs).catch(() => setLogs([])), 250);
    return () => clearTimeout(t);
  }, [cat, q]);
  return (
    <div className="space-y-2.5">
      <div className="flex gap-2 flex-wrap">
        {CATS.map(([id, label]) => (
          <button key={id || 'all'} onClick={() => setCat(id)} className={`px-2.5 py-1 rounded-full text-[11px] font-medium border ${cat === id ? 'bg-[#7380b6] text-white border-[#7380b6]' : 'border-zinc-200 text-zinc-500'}`} data-testid={`report-audit-filter-${id || 'all'}`}>{label}</button>
        ))}
      </div>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-300" />
        <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search by user, action or file" className="pl-9 h-9 text-sm" data-testid="report-audit-search" />
      </div>
      {logs === null ? <Loader2 className="w-5 h-5 animate-spin text-zinc-300 mx-auto" /> : <AuditList logs={logs} />}
    </div>
  );
};

export const SecurityReportDialog = ({ open, onOpenChange, report }) => {
  const [tab, setTab] = useState('overview');
  if (!report) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[88vh] flex flex-col bg-white z-[130]" data-testid="security-report-dialog">
        <DialogHeader>
          <DialogTitle>Clara Security Report — score {report.score}%</DialogTitle>
          <DialogDescription>Generated {fmtDate(report.generated_at)} · last {report.period_hours} hours · your connection: {report.connection?.country_name || 'unknown'}</DialogDescription>
        </DialogHeader>
        <div className="flex gap-1 border-b border-zinc-100 overflow-x-auto">
          {TABS.map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)} className={`px-3 py-2 text-xs font-medium whitespace-nowrap -mb-px border-b-2 ${tab === id ? 'border-[#7380b6] text-zinc-900' : 'border-transparent text-zinc-400'}`} data-testid={`report-tab-${id}`}>{label}</button>
          ))}
        </div>
        <div className="flex-1 overflow-y-auto min-h-0 pr-1">
          {tab === 'overview' && <HardeningList items={report.hardening} />}
          {tab === 'firewall' && <ServerFirewallTable servers={report.servers} />}
          {tab === 'audit' && <AuditBrowser />}
          {tab === 'uploads' && <UploadScanList scans={report.uploads.recent} />}
          {tab === 'mfa' && (
            <div className="space-y-2" data-testid="report-mfa">
              <p className="text-sm text-zinc-700"><b>{report.mfa.enabled}/{report.mfa.total_users}</b> accounts have 2FA set up. Accounts without 2FA must set it up at their next login.</p>
              {report.mfa.missing.map(u => <p key={u.email} className="text-xs text-zinc-500">• {u.name} — {u.email}</p>)}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
