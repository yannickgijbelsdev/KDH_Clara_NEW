import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { TrailRow } from './SupportCenter';
import { describeProblem } from '../../lib/trail';

const FILTERS = [
  { id: 'all', label: 'Everything' },
  { id: 'problems', label: 'Problems' },
  { id: 'page', label: 'Pages' },
  { id: 'api', label: 'Requests' },
  { id: 'click', label: 'Clicks' },
];

const isProblem = (e) => e.type === 'error' || (e.type === 'api' && (e.status >= 400 || e.network));

/** What the user's browser sent along with a ticket, laid out for support. */
export default function DiagnosticsView({ diagnostics, onClose }) {
  const [filter, setFilter] = useState('all');
  const trail = useMemo(() => diagnostics?.trail || [], [diagnostics]);
  const env = diagnostics?.environment || {};
  const problem = diagnostics?.problem || trail.filter(isProblem).slice(-1)[0];
  const base = trail[0]?.t;

  const shown = useMemo(() => {
    if (filter === 'all') return trail;
    if (filter === 'problems') return trail.filter(isProblem);
    return trail.filter((e) => e.type === filter);
  }, [trail, filter]);

  // The page the user was on when the problem happened.
  const where = useMemo(() => {
    if (!problem) return null;
    const before = trail.filter((e) => e.type === 'page' && e.t <= problem.t);
    return before[before.length - 1];
  }, [trail, problem]);

  const s = diagnostics?.summary || {};

  return (
    <div className="flex flex-col h-full min-h-0 bg-white" data-testid="diagnostics-view">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-zinc-100">
        <p className="text-sm font-semibold text-zinc-900">Session report</p>
        <span className="text-[11px] text-zinc-500">{s.pages ?? 0} pages · {s.requests ?? 0} requests · {s.failed_requests ?? 0} failed · {s.errors ?? 0} errors</span>
        {onClose && <button type="button" onClick={onClose} className="ml-auto w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:bg-zinc-100"><X className="w-4 h-4" /></button>}
      </div>
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {problem && (
          <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-rose-700">Where it went wrong</div>
            <p className="mt-1.5 font-mono text-[12.5px] text-rose-700 break-words">{describeProblem(problem)}</p>
            {problem.detail && <p className="mt-1 text-xs text-rose-700 break-words">{problem.detail}</p>}
            {problem.stack && <pre className="mt-2 max-h-40 overflow-auto text-[10.5px] text-rose-700 whitespace-pre-wrap">{problem.stack}</pre>}
            <p className="mt-2 text-[11px] text-rose-600">
              {new Date(problem.t).toLocaleString('en-GB')}{where ? ` · on ${where.path}` : ''}{problem.rec != null ? ` · at ${Math.floor(problem.rec / 60)}:${String(problem.rec % 60).padStart(2, '0')} in the recording` : ''}
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 text-[12px]">
          {[
            ['Page', env.url],
            ['Browser', (env.user_agent || '').replace(/^Mozilla\/5\.0 /, '').slice(0, 90)],
            ['Screen', `${env.viewport || '?'} (screen ${env.screen || '?'})`],
            ['Language / zone', `${env.language || '?'} · ${env.timezone || '?'}`],
            ['Theme', env.theme],
            ['Network', `${env.online === false ? 'offline' : 'online'}${env.connection ? ` · ${env.connection}` : ''}`],
          ].map(([k, v]) => (
            <div key={k} className="rounded-xl bg-zinc-50 px-3 py-2">
              <div className="text-[10px] text-zinc-400 flex items-center gap-1">{k}</div>
              <div className="text-zinc-800 break-words">{v || '—'}</div>
            </div>
          ))}
        </div>

        <div>
          <div className="flex flex-wrap gap-1 mb-2">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" onClick={() => setFilter(f.id)} className={`h-7 px-3 rounded-full text-xs ${filter === f.id ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100'}`}>{f.label}</button>
            ))}
          </div>
          <div className="space-y-1 font-mono text-[11px]">
            {shown.length ? shown.map((e, i) => <TrailRow key={`${e.t}-${i}`} e={e} base={base} />) : <p className="text-xs text-zinc-400 font-sans">Nothing in this view.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
