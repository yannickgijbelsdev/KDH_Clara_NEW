import { Globe, Ban, KeyRound, Lock } from 'lucide-react';

const Stat = ({ icon: Icon, label, value, tone, testId }) => (
  <div className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] ${tone}`} data-testid={testId}>
    <span className="font-semibold tabular-nums">{value}</span>
    <span className="opacity-70">{label}</span>
  </div>
);

export const ServerStatusList = ({ servers }) => {
  if (!servers.length) return <p className="text-sm text-zinc-400 py-10 text-center">No servers in this rack</p>;
  return (
    <div className="space-y-2.5" data-testid="fw-server-list">
      {servers.map((s) => (
        <div key={s.id} className="rounded-xl border border-zinc-200 bg-white p-3.5" data-testid={`fw-server-${s.slug || s.id}`}>
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-semibold text-zinc-900 flex-1 truncate">{s.name}</span>
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${s.firewall_enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'}`}>
              {s.firewall_enabled ? 'FIREWALL ON' : 'FIREWALL OFF'}
            </span>
          </div>
          <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
            <Globe className="w-3.5 h-3.5 text-zinc-400" />
            {s.geo_allowlist_enabled ? (
              <>
                <span className="text-[11px] text-zinc-500">Access only from</span>
                {s.allowed_countries.map(c => (
                  <span key={c} className="text-[10px] font-bold font-mono px-1.5 py-0.5 rounded bg-[#7380b6]/10 text-[#5f6ca3]">{c}</span>
                ))}
              </>
            ) : <span className="text-[11px] text-amber-600 font-medium">Country blocking disabled — all countries allowed</span>}
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <Stat icon={Ban} label="blocked (24h)" value={s.events.blocked} tone="bg-zinc-50 text-zinc-700" testId={`fw-stat-blocked-${s.id}`} />
            <Stat icon={Globe} label="country denied" value={s.events.geo_blocked} tone="bg-zinc-50 text-zinc-700" testId={`fw-stat-geo-${s.id}`} />
            <Stat icon={KeyRound} label="failed logins" value={s.events.failed_logins} tone="bg-zinc-50 text-zinc-700" testId={`fw-stat-failed-${s.id}`} />
            <Stat icon={Lock} label="active IP blocks" value={s.active_blocks} tone="bg-zinc-50 text-zinc-700" testId={`fw-stat-blocks-${s.id}`} />
          </div>
          <p className="mt-2 text-[10px] text-zinc-400">Rate limit {s.rate_limit} · Brute-force {s.brute_force} · {s.rules_count} IP rules</p>
        </div>
      ))}
    </div>
  );
};
