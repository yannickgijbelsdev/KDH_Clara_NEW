/* eslint-disable */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { X, Trash2, Download, Copy, Maximize2, Minimize2, RotateCw, Search, PanelBottom } from 'lucide-react';
import { KoodhMark } from '../support/SupportQueue';
import { isFreshLogin } from '../../lib/supportQueue';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import {
  subscribe, getVersion, getState, isDevModeOn, setDevMode, clearRecords, asCurl, savedDevMode,
} from '../../lib/devMode';

/** Re-render on every recorded event. */
export function useDevMode() {
  useSyncExternalStore(subscribe, getVersion);
  return { on: isDevModeOn(), state: getState() };
}

// Set per network admin (Network → Admins); it turns on by itself when they sign in.
const canUse = (user) => !!(user?.dev_mode_access ?? user?.is_support_staff);

/** The toggle for Koodh Support. Lives in the profile dock on every page. */
export function DevModeButton({ className = '' }) {
  const { user } = useAuth();
  const { on } = useDevMode();
  if (!canUse(user)) return null;
  return (
    <button
      type="button"
      onClick={() => toggle(!on, user)}
      aria-pressed={on}
      aria-label={on ? 'Turn off development mode' : 'Turn on development mode'}
      title={on ? 'Development mode is on (Ctrl+Shift+D)' : 'Development mode (Ctrl+Shift+D)'}
      className={`relative block rounded-full shadow-lg transition-transform hover:scale-105 ${on ? 'ring-[3px] ring-orange-400' : 'ring-2 ring-white'} ${className}`}
      data-testid="dev-mode-toggle"
    >
      {on && <span className="absolute -inset-1 rounded-full bg-orange-400 opacity-40 clara-ping" aria-hidden="true" />}
      <span className="relative w-12 h-12 rounded-full bg-white flex items-center justify-center">
        <KoodhMark className="w-6 h-6" color={on ? '#f97316' : '#fb923c'} />
      </span>
      {/* Same tag as the MCP bubble */}
      <span className={`absolute -bottom-0.5 -right-0.5 h-4 px-1.5 rounded-full text-[9px] font-bold uppercase tracking-wide text-white flex items-center ring-2 ring-white ${on ? 'bg-orange-500' : 'bg-zinc-500'}`}>
        Dev
      </span>
    </button>
  );
}

function toggle(next, user) {
  setDevMode(next, canUse(user));
  if (next) toast.message('Development mode on', { description: 'Network, console and socket traffic is recorded on this device.' });
  else toast.message('Development mode off');
}

const TABS = [
  { id: 'network', label: 'Network' },
  { id: 'console', label: 'Console' },
  { id: 'sockets', label: 'Sockets' },
  { id: 'app', label: 'App' },
];

function statusTone(s) {
  if (s == null) return 'text-zinc-400';
  if (s === 'ERR' || s >= 500) return 'text-rose-400';
  if (s >= 400) return 'text-amber-400';
  if (s >= 300) return 'text-sky-400';
  return 'text-emerald-400';
}

const fmt = (v) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v, null, 2));
const time = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour12: false }) + '.' + String(new Date(iso).getMilliseconds()).padStart(3, '0') : '');

function copy(text) {
  navigator.clipboard?.writeText(text).then(() => toast.success('Copied')).catch(() => toast.error('Could not copy'));
}

export default function DevModeLayer() {
  const { user, loading } = useAuth();
  const { on, state } = useDevMode();
  const location = useLocation();
  const [open, setOpen] = useState(true);
  const [big, setBig] = useState(false);
  const [tab, setTab] = useState('network');
  const [q, setQ] = useState('');
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [picked, setPicked] = useState(null);
  const [hasDock, setHasDock] = useState(true);

  // Only Koodh Support may keep it on (a saved flag from someone else is cleared).
  useEffect(() => {
    if (loading) return;
    if (!canUse(user) && isDevModeOn()) setDevMode(false, false);
    if (canUse(user) && (savedDevMode() || isFreshLogin()) && !isDevModeOn()) setDevMode(true, true);
  }, [user, loading]);

  // Ctrl/Cmd + Shift + D
  useEffect(() => {
    if (!canUse(user)) return undefined;
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        toggle(!isDevModeOn(), user);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [user]);

  // Pages without the profile dock still get a toggle.
  useEffect(() => {
    const check = () => setHasDock(!!document.querySelector('[data-testid="profile-dock"]'));
    check();
    const t = setInterval(check, 1500);
    return () => clearInterval(t);
  }, [location.pathname]);

  const network = useMemo(() => state.network.filter((e) => {
    if (onlyErrors && !(e.status === 'ERR' || e.status >= 400)) return false;
    return !q || `${e.method} ${e.url} ${e.status}`.toLowerCase().includes(q.toLowerCase());
  }), [state.network, q, onlyErrors]);
  const logs = useMemo(() => state.logs.filter((l) => {
    if (onlyErrors && !['error', 'warn'].includes(l.level)) return false;
    return !q || l.text.toLowerCase().includes(q.toLowerCase());
  }), [state.logs, q, onlyErrors]);

  if (!canUse(user)) return null;

  const errorsCount = state.network.filter((e) => e.status === 'ERR' || e.status >= 400).length
    + state.logs.filter((l) => l.level === 'error').length;

  const exportAll = () => {
    const blob = new Blob([JSON.stringify({
      exported_at: new Date().toISOString(), page: location.pathname, user: { id: user.id, email: user.email },
      userAgent: navigator.userAgent, ...state,
    }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `clara-debug-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const ui = (
    <>
      {!hasDock && (
        <div className="fixed bottom-6 right-6 z-[9990]"><DevModeButton /></div>
      )}
      {on && (
        <>
          {/* The notice, in the same style as the announcement banners */}
          <div
            className="fixed z-[9995] top-3 left-1/2 -translate-x-1/2 w-[calc(100vw-32px)] max-w-xl rounded-full bg-white clara-soft shadow-[0_18px_50px_rgba(16,24,40,0.16)] pl-2 pr-2 py-2 flex items-center gap-3"
            role="status" data-testid="dev-mode-banner"
          >
            <span className="shrink-0 h-8 px-3 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 bg-orange-100 text-orange-700">
              <KoodhMark className="w-3.5 h-3.5" color="#ea580c" />Development mode
            </span>
            <p className="min-w-0 flex-1 text-[13px] text-zinc-800 truncate" title="Network, console and socket traffic is recorded on this device">
              <span className="font-semibold">Recording</span><span className="text-zinc-500"> — network, console and sockets, on this device</span>
            </p>
            {errorsCount > 0 && (
              <button type="button" onClick={() => { setOpen(true); setOnlyErrors(true); }} className="shrink-0 h-8 px-3 rounded-full bg-rose-100 text-rose-700 text-xs font-semibold">
                {errorsCount} error{errorsCount === 1 ? '' : 's'}
              </button>
            )}
            <button type="button" onClick={() => setOpen((o) => !o)} className="shrink-0 h-8 px-3 rounded-full bg-zinc-900 text-white text-xs font-medium inline-flex items-center gap-1" data-testid="dev-mode-panel-toggle">
              <PanelBottom className="w-3.5 h-3.5" />{open ? 'Hide' : 'Panel'}
            </button>
            <button type="button" onClick={() => toggle(false, user)} className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:bg-zinc-100" aria-label="Turn off development mode" title="Turn off development mode" data-testid="dev-mode-off">
              <X className="w-4 h-4" />
            </button>
          </div>

          {open && (
            <div className={`fixed inset-x-3 bottom-3 z-[9994] ${big ? 'top-20' : 'h-[42vh]'} rounded-[22px] bg-[#0d1017] text-zinc-200 border border-white/10 shadow-[0_24px_80px_rgba(0,0,0,0.5)] flex flex-col overflow-hidden font-mono text-[12px]`}
              data-testid="dev-mode-panel">
              <div className="flex items-center gap-1 px-3 h-11 border-b border-white/10 shrink-0 font-sans">
                {TABS.map((t) => (
                  <button key={t.id} type="button" onClick={() => { setTab(t.id); setPicked(null); }}
                    className={`h-7 px-3 rounded-full text-[12px] font-semibold ${tab === t.id ? 'bg-white text-zinc-900' : 'text-zinc-400 hover:text-white'}`}>
                    {t.label}
                    <span className="ml-1.5 opacity-60">{t.id === 'network' ? state.network.length : t.id === 'console' ? state.logs.length : t.id === 'sockets' ? state.sockets.length : ''}</span>
                  </button>
                ))}
                <div className="relative ml-3">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter" className="h-7 w-48 pl-7 pr-2 rounded-full bg-white/5 border border-white/10 text-[12px] text-zinc-200 placeholder-zinc-500 focus:outline-none" />
                </div>
                <label className="ml-2 inline-flex items-center gap-1.5 text-[12px] text-zinc-400 cursor-pointer">
                  <input type="checkbox" checked={onlyErrors} onChange={(e) => setOnlyErrors(e.target.checked)} /> Errors only
                </label>
                <div className="ml-auto flex items-center gap-1">
                  <IconBtn title="Reload the page (keeps recording)" onClick={() => window.location.reload()}><RotateCw className="w-4 h-4" /></IconBtn>
                  <IconBtn title="Export everything as JSON" onClick={exportAll}><Download className="w-4 h-4" /></IconBtn>
                  <IconBtn title="Clear" onClick={() => { clearRecords(tab === 'console' ? 'logs' : tab === 'app' ? 'routes' : tab); setPicked(null); }}><Trash2 className="w-4 h-4" /></IconBtn>
                  <IconBtn title={big ? 'Smaller' : 'Bigger'} onClick={() => setBig((b) => !b)}>{big ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}</IconBtn>
                  <IconBtn title="Hide panel" onClick={() => setOpen(false)}><X className="w-4 h-4" /></IconBtn>
                </div>
              </div>

              <div className="flex-1 min-h-0 flex">
                {tab === 'network' && (
                  <>
                    <div className={`${picked ? 'w-1/2' : 'w-full'} overflow-auto`}>
                      <table className="w-full">
                        <thead className="sticky top-0 bg-[#0d1017] text-zinc-500 text-left">
                          <tr><th className="px-3 py-1.5 font-normal w-16">Method</th><th className="px-2 font-normal w-14">Status</th><th className="px-2 font-normal">URL</th><th className="px-2 font-normal w-16 text-right">Time</th><th className="px-3 font-normal w-24 text-right">At</th></tr>
                        </thead>
                        <tbody>
                          {network.map((e) => (
                            <tr key={e.id} onClick={() => setPicked(e.id)} className={`cursor-pointer border-t border-white/5 ${picked === e.id ? 'bg-white/10' : 'hover:bg-white/5'}`}>
                              <td className="px-3 py-1 text-zinc-300">{e.method}</td>
                              <td className={`px-2 ${statusTone(e.status)}`}>{e.pending ? '…' : e.status}</td>
                              <td className="px-2 truncate max-w-0 text-zinc-200" title={e.url}>{e.url.replace(/^https?:\/\/[^/]+/, '')}</td>
                              <td className="px-2 text-right text-zinc-400">{e.duration != null ? `${e.duration} ms` : ''}</td>
                              <td className="px-3 text-right text-zinc-500">{time(e.at).slice(0, 8)}</td>
                            </tr>
                          ))}
                          {!network.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-zinc-500 font-sans">No requests recorded yet.</td></tr>}
                        </tbody>
                      </table>
                    </div>
                    {picked && <NetDetail e={state.network.find((x) => x.id === picked)} onClose={() => setPicked(null)} />}
                  </>
                )}

                {tab === 'console' && (
                  <div className="w-full overflow-auto">
                    {logs.map((l) => (
                      <div key={l.id} className={`px-3 py-1.5 border-t border-white/5 whitespace-pre-wrap break-words ${l.level === 'error' ? 'bg-rose-500/10 text-rose-300' : l.level === 'warn' ? 'bg-amber-500/10 text-amber-200' : 'text-zinc-300'}`}>
                        <span className="text-zinc-500 mr-2">{time(l.at)}</span>
                        <span className="uppercase text-[10px] mr-2 opacity-70">{l.level}{l.source ? ` · ${l.source}` : ''}</span>
                        {l.text}{l.where ? <span className="text-zinc-500"> ({l.where})</span> : null}
                      </div>
                    ))}
                    {!logs.length && <p className="px-3 py-6 text-center text-zinc-500 font-sans">Nothing logged yet.</p>}
                  </div>
                )}

                {tab === 'sockets' && (
                  <div className="w-full overflow-auto">
                    {state.sockets.map((s) => (
                      <details key={s.id} className="border-t border-white/5" open={s.state !== 'closed'}>
                        <summary className="px-3 py-1.5 cursor-pointer flex items-center gap-3">
                          <span className={s.state === 'open' ? 'text-emerald-400' : s.state === 'connecting' ? 'text-amber-300' : 'text-rose-400'}>{s.state}</span>
                          <span className="truncate text-zinc-200">{s.url}</span>
                          <span className="ml-auto text-zinc-500 shrink-0">↑{s.sent} ↓{s.received}{s.code != null ? ` · code ${s.code}${s.reason ? ` ${s.reason}` : ''}` : ''}</span>
                        </summary>
                        <div className="px-3 pb-2">
                          {s.frames.map((f, i) => (
                            <div key={i} className="py-0.5 text-zinc-300 break-all"><span className={`mr-2 ${f.dir === 'in' ? 'text-sky-400' : 'text-violet-300'}`}>{f.dir === 'in' ? '↓' : '↑'}</span><span className="text-zinc-500 mr-2">{time(f.at)}</span>{f.data}</div>
                          ))}
                          {!s.frames.length && <div className="text-zinc-500 font-sans">No frames yet.</div>}
                        </div>
                      </details>
                    ))}
                    {!state.sockets.length && <p className="px-3 py-6 text-center text-zinc-500 font-sans">No websockets opened since recording started. Reload the page to record the ones opened at start-up.</p>}
                  </div>
                )}

                {tab === 'app' && <AppInfo user={user} location={location} routes={state.routes} />}
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
  return createPortal(ui, document.body);
}

function IconBtn({ children, ...rest }) {
  return <button type="button" className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10" {...rest}>{children}</button>;
}

function Block({ title, children, action }) {
  return (
    <div className="mb-3">
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-zinc-500 font-sans mb-1">{title}{action}</div>
      <pre className="whitespace-pre-wrap break-all bg-white/5 rounded-xl p-2.5 text-zinc-200 max-h-72 overflow-auto">{children}</pre>
    </div>
  );
}

function NetDetail({ e, onClose }) {
  if (!e) return null;
  return (
    <div className="w-1/2 border-l border-white/10 overflow-auto p-3">
      <div className="flex items-center gap-2 mb-3 font-sans">
        <span className={`font-mono ${statusTone(e.status)}`}>{e.status ?? '…'}</span>
        <span className="font-mono text-zinc-300">{e.method}</span>
        <span className="truncate text-zinc-200 font-mono">{e.url}</span>
        <button type="button" onClick={() => copy(asCurl(e))} className="ml-auto shrink-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-white/10 hover:bg-white/15 text-[12px]"><Copy className="w-3.5 h-3.5" /> cURL</button>
        <button type="button" onClick={onClose} className="shrink-0 w-7 h-7 rounded-full hover:bg-white/10 flex items-center justify-center"><X className="w-4 h-4" /></button>
      </div>
      <Block title={`Timing · ${e.kind}`}>{`started ${time(e.at)}\nduration ${e.duration ?? '…'} ms${e.size != null ? `\nsize ${(e.size / 1024).toFixed(1)} KB` : ''}`}</Block>
      {e.requestBody != null && <Block title="Request body" action={<CopyBtn text={fmt(e.requestBody)} />}>{fmt(e.requestBody)}</Block>}
      <Block title="Response" action={<CopyBtn text={fmt(e.response)} />}>{fmt(e.response) || '—'}</Block>
      <Block title="Request headers">{fmt(e.requestHeaders) || '—'}</Block>
      <Block title="Response headers">{fmt(e.responseHeaders) || '—'}</Block>
    </div>
  );
}

function CopyBtn({ text }) {
  return <button type="button" onClick={() => copy(text)} className="normal-case tracking-normal text-zinc-400 hover:text-white inline-flex items-center gap-1"><Copy className="w-3 h-3" /> copy</button>;
}

function AppInfo({ user, location, routes }) {
  const storage = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      const v = localStorage.getItem(k) || '';
      storage.push(`${k} = ${/token|secret|key|session/i.test(k) ? '[hidden]' : v.slice(0, 120)}`);
    }
  } catch { /* storage off */ }
  const nav = performance.getEntriesByType?.('navigation')?.[0];
  const info = {
    page: location.pathname + location.search,
    user: { id: user.id, email: user.email, role: user.role, is_network_admin: user.is_network_admin, is_system_admin: user.is_system_admin, is_support_staff: user.is_support_staff, team_id: user.team_id },
    backend: process.env.REACT_APP_BACKEND_URL || '(same origin)',
    build: process.env.REACT_APP_VERSION || process.env.REACT_APP_BUILD || 'unknown',
    theme: document.documentElement.classList.contains('theme-dark') ? 'dark' : 'light',
    viewport: `${window.innerWidth}×${window.innerHeight} @${window.devicePixelRatio}x`,
    online: navigator.onLine,
    userAgent: navigator.userAgent,
    load: nav ? { ttfb_ms: Math.round(nav.responseStart), dom_ready_ms: Math.round(nav.domContentLoadedEventEnd), load_ms: Math.round(nav.loadEventEnd) } : null,
  };
  return (
    <div className="w-full overflow-auto p-3 grid grid-cols-1 lg:grid-cols-2 gap-3">
      <div>
        <Block title="App state" action={<CopyBtn text={fmt(info)} />}>{fmt(info)}</Block>
        <Block title="Local storage">{storage.join('\n') || '—'}</Block>
      </div>
      <div>
        <Block title="Pages visited">{routes.map((r) => `${time(r.at)}  ${r.path}`).join('\n') || '—'}</Block>
      </div>
    </div>
  );
}
