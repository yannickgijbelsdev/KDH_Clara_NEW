import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { AlertCircle, Check, FileText, Plug, RefreshCw } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { Dialog, DialogContent } from '../ui/dialog';
import { timeAgo } from '../../lib/inbox';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

function ClaudeMark({ className = 'w-3.5 h-3.5' }) {
  // A simple sunburst, not Anthropic's logo.
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      {[0, 30, 60, 90, 120, 150].map((a) => (
        <rect key={a} x="11" y="2" width="2" height="20" rx="1" fill="currentColor" transform={`rotate(${a} 12 12)`} />
      ))}
    </svg>
  );
}

const TONE = {
  Claude: { chip: 'bg-[#d97757]/15 text-[#b4532f]', dot: 'bg-[#d97757]', Icon: ClaudeMark },
  ChatGPT: { chip: 'bg-emerald-500/15 text-emerald-700', dot: 'bg-emerald-500', Icon: Plug },
};
const tone = (client) => TONE[client] || { chip: 'bg-[#7380b6]/15 text-[#5f6ba3]', dot: 'bg-[#7380b6]', Icon: Plug };

function labelOf(status) {
  const named = (status.clients || []).filter((c) => c === 'Claude' || c === 'ChatGPT');
  if (status.active && status.active_client) return `${status.active_client} MCP`;
  if (named.length === 1) return `${named[0]} MCP`;
  if (named.length > 1) return `${named.join(' + ')} MCP`;
  return 'MCP';
}

const clock = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

function Entry({ e, full = false }) {
  return (
    <li className="flex items-start gap-2.5 py-2">
      <span className={`mt-0.5 w-5 h-5 shrink-0 rounded-full flex items-center justify-center ${e.ok ? 'bg-emerald-500/10 text-emerald-600' : 'bg-rose-500/10 text-rose-600'}`}>
        {e.ok ? <Check className="w-3 h-3" /> : <AlertCircle className="w-3 h-3" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] text-zinc-800 break-words">{e.summary}</span>
        <span className="block text-[11px] text-zinc-400">
          {e.client} · {full ? `${new Date(e.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${clock(e.at)}` : `${timeAgo(e.at)} ago`}
          {full && e.ms != null ? ` · ${e.ms} ms` : ''}{full && e.token_name ? ` · ${e.token_name}` : ''}
        </span>
        {!e.ok && e.error && <span className="block text-[11px] text-rose-600 break-words">{e.error}</span>}
        {full && e.args && Object.keys(e.args).length > 0 && (
          <code className="mt-1 block text-[11px] text-zinc-500 font-mono break-all">{e.tool}({Object.entries(e.args).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ')})</code>
        )}
      </span>
    </li>
  );
}

function LogDialog({ open, onOpenChange }) {
  const [items, setItems] = useState(null);
  const [q, setQ] = useState('');
  const load = useCallback(() => {
    axios.get(`${API}/mcp/activity`, { params: { limit: 500 } }).then(({ data }) => setItems(data.items || [])).catch(() => setItems([]));
  }, []);
  useEffect(() => { if (open) load(); }, [open, load]);
  const shown = (items || []).filter((e) => !q || `${e.summary} ${e.client} ${e.tool} ${e.error || ''}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] flex flex-col rounded-[24px] p-0 overflow-hidden" data-testid="mcp-log-dialog">
        <div className="px-6 pt-6 pb-3">
          <h2 className="text-lg font-semibold text-zinc-900">AI connector log</h2>
          <p className="text-[13px] text-zinc-500">Everything Claude or ChatGPT did in Clara with your connectors. Clara sees the requests to its tools, not your conversation itself.</p>
          <div className="mt-3 flex gap-2">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter…" className="flex-1 h-9 rounded-full bg-zinc-100 px-4 text-sm text-zinc-900 outline-none focus:ring-2 focus:ring-[#7380b6]/30" />
            <button type="button" onClick={load} className="h-9 w-9 rounded-full bg-zinc-100 text-zinc-500 hover:text-zinc-900 flex items-center justify-center" title="Refresh"><RefreshCw className="w-4 h-4" /></button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-6 pb-6">
          {items === null ? (
            <p className="py-6 text-sm text-zinc-400">Loading…</p>
          ) : shown.length ? (
            <ul className="divide-y divide-zinc-100">{shown.map((e) => <Entry key={e.id} e={e} full />)}</ul>
          ) : (
            <p className="py-6 text-sm text-zinc-400">Nothing yet.</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** "Claude MCP" / "ChatGPT MCP" in the top bar while you have a connector; pulses while it's being used. */
export default function McpIndicator() {
  const [status, setStatus] = useState(null);
  const [open, setOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const closeTimer = useRef(null);

  const load = useCallback(() => {
    axios.get(`${API}/mcp/status`).then(({ data }) => setStatus(data)).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    // Faster while something is happening, so you see it live.
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, status?.active ? 5000 : 15000);
    return () => clearInterval(t);
  }, [load, status?.active]);

  if (!status?.enabled) return null;
  const active = status.active;
  const t = tone(active ? status.active_client : (status.clients || [])[0]);
  const Icon = t.Icon;
  const hoverOpen = () => { clearTimeout(closeTimer.current); setOpen(true); };
  const hoverClose = () => { closeTimer.current = setTimeout(() => setOpen(false), 180); };

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            onMouseEnter={hoverOpen}
            onMouseLeave={hoverClose}
            className={`relative shrink-0 h-8 pl-2 pr-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors ${t.chip}`}
            data-testid="mcp-indicator"
            aria-label={`${labelOf(status)}${active ? ' — in use' : ''}`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span className="hidden sm:inline whitespace-nowrap">{labelOf(status)}</span>
            {active && (
              <span className="relative inline-flex w-2 h-2" data-testid="mcp-indicator-active">
                <span className={`absolute inset-0 rounded-full ${t.dot} clara-ping`} />
                <span className={`relative w-2 h-2 rounded-full ${t.dot}`} />
              </span>
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={10}
          onMouseEnter={hoverOpen}
          onMouseLeave={hoverClose}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="w-[340px] p-0 rounded-[20px]"
          data-testid="mcp-indicator-panel"
        >
          <div className="px-4 pt-4 pb-2">
            <p className="text-[13px] font-semibold text-zinc-900">
              {active ? `${status.active_client} is using Clara right now` : `${labelOf(status)} is on`}
            </p>
            <p className="text-[11px] text-zinc-500">
              {status.connectors.length} connector{status.connectors.length === 1 ? '' : 's'}
              {status.connectors[0]?.last_used_at ? ` · last used ${timeAgo(status.connectors[0].last_used_at)} ago` : ''}
            </p>
          </div>
          <div className="px-4">
            <p className="text-[11px] font-semibold text-zinc-400">What was asked</p>
            {status.recent?.length ? (
              <ul className="divide-y divide-zinc-100 max-h-64 overflow-y-auto">{status.recent.map((e) => <Entry key={e.id} e={e} />)}</ul>
            ) : (
              <p className="py-3 text-[13px] text-zinc-500">Nothing yet. Ask Claude or ChatGPT something about your sites.</p>
            )}
          </div>
          <div className="px-3 py-3 border-t border-zinc-100 mt-1 flex">
            <button type="button" onClick={() => { setOpen(false); setLogOpen(true); }} className="flex-1 h-9 rounded-full bg-zinc-900 text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5" data-testid="mcp-open-log">
              <FileText className="w-3.5 h-3.5" /> View logs
            </button>
          </div>
        </PopoverContent>
      </Popover>
      <LogDialog open={logOpen} onOpenChange={setLogOpen} />
    </>
  );
}
