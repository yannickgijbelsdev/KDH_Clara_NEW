import { useEffect, useState } from 'react';
import { ShieldCheck, Loader2, LogIn, LogOut, KeyRound, Pencil, Upload, Bug, Globe } from 'lucide-react';
import { secApi } from '../workspace/firewall/api';
import { ServerFirewallTable } from './ReportSections';
import { SecurityReportDialog } from './SecurityReportDialog';

const Counter = ({ icon: Icon, label, value, alert, testId }) => (
  <div className={`rounded-lg px-2 py-1.5 border ${alert ? 'border-rose-200 bg-rose-50' : 'border-zinc-100 bg-zinc-50'}`} data-testid={testId}>
    <div className="flex items-center gap-1 text-[10px] text-zinc-500">{label}</div>
    <div className={`text-sm font-bold tabular-nums ${alert ? 'text-rose-600' : 'text-zinc-900'}`}>{value}</div>
  </div>
);

export const ClaraSecurityReport = ({ refreshKey }) => {
  const [report, setReport] = useState(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setError(false);
    secApi.report(24).then(setReport).catch(() => setError(true));
  }, [refreshKey]);

  const s = report?.summary;
  return (
    <section className="mt-4" data-testid="clara-security-report">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-xs font-semibold text-zinc-700 flex-1">Security Report (24h)</span>
        {report && <span className={`text-[10px] font-bold rounded-full px-2 py-0.5 ${report.score >= 80 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`} data-testid="security-report-score">Score {report.score}%</span>}
      </div>
      {error && <p className="pl-6 text-[11px] text-zinc-400">Report unavailable</p>}
      {!report && !error && <div className="pl-6"><Loader2 className="w-4 h-4 animate-spin text-zinc-300" /></div>}
      {report && (
        <div className="pl-6 space-y-2.5">
          <div className="grid grid-cols-4 gap-1.5">
            <Counter icon={LogIn} label="Logins" value={s.logins} testId="sr-logins" />
            <Counter icon={LogOut} label="Logouts" value={s.logouts} testId="sr-logouts" />
            <Counter icon={KeyRound} label="Failed" value={s.failed_logins} alert={s.failed_logins > 10} testId="sr-failed" />
            <Counter icon={Pencil} label="Changes" value={s.changes} testId="sr-changes" />
            <Counter icon={Upload} label="Uploads" value={s.uploads} testId="sr-uploads" />
            <Counter icon={Bug} label="Malware" value={s.uploads_blocked} alert={s.uploads_blocked > 0} testId="sr-malware" />
            <Counter icon={Globe} label="Country denied" value={s.geo_blocked} testId="sr-geo" />
            <Counter icon={ShieldCheck} label="IP blocks" value={s.active_ip_blocks} testId="sr-blocks" />
          </div>
          <ServerFirewallTable servers={report.servers.slice(0, 6)} />
          {report.servers.length > 6 && <p className="text-[10px] text-zinc-400" data-testid="sr-more-servers">+{report.servers.length - 6} more servers in the full report</p>}
          <button onClick={() => setOpen(true)} className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg border border-zinc-200 text-[11px] font-semibold text-zinc-600 hover:bg-zinc-50" data-testid="open-security-report-btn">
            Full report & audit log
          </button>
        </div>
      )}
      <SecurityReportDialog open={open} onOpenChange={setOpen} report={report} />
    </section>
  );
};
