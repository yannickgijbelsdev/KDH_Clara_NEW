import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, Check, FileText, Plug, RefreshCw, Sparkles, X } from 'lucide-react';
import { Dialog, DialogContent } from '../ui/dialog';
import { timeAgo } from '../../lib/inbox';
import { useAuth } from '../../context/AuthContext';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const TONE = {
  Claude: { chip: 'bg-[#d97757]/15 text-[#b4532f]', dot: 'bg-[#d97757]', Icon: Sparkles },
  ChatGPT: { chip: 'bg-emerald-500/15 text-emerald-700', dot: 'bg-emerald-500', Icon: Plug },
};
const tone = (client) => TONE[client] || { chip: 'bg-[#7380b6]/15 text-[#5f6ba3]', dot: 'bg-[#7380b6]', Icon: Plug };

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
  useEffect(() => {
    if (!open) return undefined;
    window.addEventListener('clara-mcp-activity', load);
    return () => window.removeEventListener('clara-mcp-activity', load);
  }, [open, load]);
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

/* Logos: put the official brand files in public/brand/ (claude.svg, chatgpt.svg).
   Without them a neutral mark is shown. */
const LOGO = { Claude: '/brand/claude.svg', ChatGPT: '/brand/chatgpt.svg' };

function AppLogo({ client, size = 48 }) {
  const [failed, setFailed] = useState(false);
  const src = LOGO[client];
  const t = tone(client);
  const Icon = t.Icon;
  if (src && !failed) {
    return (
      // Always a white disc (also in dark mode), so dark logos stay visible.
      <span className="rounded-full flex items-center justify-center overflow-hidden" style={{ width: size, height: size, backgroundColor: '#fff' }}>
        <img src={src} alt="" onError={() => setFailed(true)} className="w-[62%] h-[62%] object-contain" />
      </span>
    );
  }
  return (
    <span className={`rounded-full flex items-center justify-center ${t.chip}`} style={{ width: size, height: size }}>
      <Icon className="w-1/2 h-1/2" />
    </span>
  );
}

/** Shared status, polled faster while a connector is being used. */
function useMcpStatus(watching = false) {
  const { token } = useAuth();
  const [status, setStatus] = useState(null);
  const load = useCallback(() => {
    axios.get(`${API}/mcp/status`).then(({ data }) => setStatus(data)).catch(() => {});
  }, []);
  // Ask again as soon as a (new) sign-in token is there, so the head shows right after logging in.
  useEffect(() => { if (token) load(); }, [token, load]);
  // Pushed over the live notifications socket the moment a tool is called.
  useEffect(() => {
    const on = () => load();
    window.addEventListener('clara-mcp-activity', on);
    return () => window.removeEventListener('clara-mcp-activity', on);
  }, [load]);
  useEffect(() => {
    // No answer yet (e.g. the first call raced the sign-in): try again quickly.
    // While the chat is open it keeps up even if the live socket is down.
    const ms = !status ? 2000 : watching ? 3000 : status.active ? 5000 : 15000;
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, ms);
    return () => clearInterval(t);
  }, [load, !!status, status?.active, watching]); // eslint-disable-line react-hooks/exhaustive-deps
  return status;
}

function McpPanel({ status, client, onClose, onLogs }) {
  const items = [...(status.recent || [])].reverse(); // oldest first, like a chat
  const endRef = useRef(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [items.length]);
  return (
    <motion.div
      initial={{ opacity: 0, y: 16, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 12, scale: 0.97 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className="fixed z-[75] bottom-[92px] right-[92px] w-[360px] max-w-[calc(100vw-120px)] h-[460px] max-h-[calc(100vh-140px)] bg-white rounded-[28px] clara-soft shadow-2xl flex flex-col overflow-hidden"
      data-testid="mcp-panel"
    >
      <div className="flex items-center gap-3 px-4 py-3 border-b border-zinc-100">
        <AppLogo client={client} size={36} />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-zinc-900 truncate">{client === 'AI app' ? 'MCP' : `${client} MCP`}</div>
          <div className="text-[11px] text-zinc-500 truncate">
            {status.active ? 'Using Clara right now' : `Connected${status.connectors[0]?.last_used_at ? ` · last used ${timeAgo(status.connectors[0].last_used_at)} ago` : ''}`}
          </div>
        </div>
        <button type="button" onClick={onLogs} className="h-8 px-3 rounded-full text-xs font-medium text-zinc-600 hover:bg-zinc-100 inline-flex items-center gap-1.5" data-testid="mcp-open-log">
          <FileText className="w-3.5 h-3.5" /> Logs
        </button>
        <button type="button" onClick={onClose} className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100" aria-label="Close">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5">
        {items.length ? items.map((e) => (
          <div key={e.id} className="flex items-end gap-2">
            <AppLogo client={e.client} size={24} />
            <div className={`max-w-[85%] rounded-2xl rounded-bl-md px-3 py-2 ${e.ok ? 'bg-zinc-100' : 'bg-rose-50'}`}>
              <div className="text-[13px] text-zinc-800 break-words">{e.summary}</div>
              {!e.ok && e.error && <div className="text-[11px] text-rose-600 break-words">{e.error}</div>}
              <div className="mt-0.5 text-[10.5px] text-zinc-400">{clock(e.at)}{e.ok ? '' : ' · failed'}</div>
            </div>
          </div>
        )) : (
          <p className="pt-6 text-center text-[13px] text-zinc-400">Nothing yet. Ask {client === 'AI app' ? 'Claude or ChatGPT' : client} something about your sites.</p>
        )}
        <div ref={endRef} />
      </div>
      <p className="px-4 pb-3 text-[10.5px] text-zinc-400">Clara sees what was asked of its tools, not your conversation itself.</p>
    </motion.div>
  );
}

/**
 * The connected AI app as a chat bubble among the chat heads: its logo,
 * pulsing while it works in Clara, the latest request on hover, and a
 * chat-style panel with what was asked (plus the full log) on click.
 */
export function McpHead({ status, open, onToggle, onLogs }) {
  const client = (status.active && status.active_client) || (status.clients || [])[0] || 'AI app';
  const latest = status.recent?.[0];
  const t = tone(client);
  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.6, y: 10 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.6 }}
      transition={{ type: 'spring', stiffness: 420, damping: 28 }}
      className="relative group"
    >
      <button
        type="button"
        onClick={onToggle}
        className={`relative block rounded-full shadow-lg transition-transform hover:scale-105 ${open ? 'ring-[3px] ring-[#7380b6]' : 'ring-2 ring-white'}`}
        aria-label={`${client} MCP${status.active ? ' — in use' : ''}`}
        data-testid="mcp-head"
      >
        {status.active && <span className={`absolute -inset-1 rounded-full ${t.dot} opacity-40 clara-ping`} aria-hidden="true" />}
        <span className="relative block"><AppLogo client={client} size={48} /></span>
      </button>
      <span className={`absolute -bottom-0.5 -right-0.5 h-4 px-1.5 rounded-full text-[9px] font-bold uppercase tracking-wide text-white flex items-center ring-2 ring-white ${status.active ? t.dot : 'bg-zinc-500'}`}>
        MCP
      </span>
      {!open && (
        <div className="pointer-events-none absolute right-full mr-3 top-1/2 -translate-y-1/2 w-60 opacity-0 group-hover:opacity-100 transition-opacity">
          <div className="clara-tip rounded-2xl bg-zinc-900 text-white px-3 py-2 shadow-xl">
            <div className="text-xs font-semibold truncate">{client === 'AI app' ? 'MCP' : `${client} MCP`}{status.active ? ' · in use' : ''}</div>
            <div className="text-[11px] text-white/70 line-clamp-2">{latest ? `${latest.summary} · ${timeAgo(latest.at)} ago` : 'Connected, nothing asked yet'}</div>
          </div>
        </div>
      )}
    </motion.div>
  );
}

/** State + panel + log for the MCP head; render <McpHead/> wherever the heads stack is. */
export function useMcpHead() {
  const [open, setOpen] = useState(false);
  const status = useMcpStatus(open);
  const [logOpen, setLogOpen] = useState(false);
  const enabled = !!status?.enabled;
  const client = (status?.active && status?.active_client) || (status?.clients || [])[0] || 'AI app';
  const head = enabled ? (
    <McpHead key="mcp-head" status={status} open={open} onToggle={() => setOpen((v) => !v)} onLogs={() => setLogOpen(true)} />
  ) : null;
  const overlays = (
    <>
      <AnimatePresence>
        {enabled && open && (
          <McpPanel status={status} client={client} onClose={() => setOpen(false)} onLogs={() => { setOpen(false); setLogOpen(true); }} />
        )}
      </AnimatePresence>
      <LogDialog open={logOpen} onOpenChange={setLogOpen} />
    </>
  );
  return { enabled, head, overlays, isOpen: open, close: () => setOpen(false) };
}

/** For layouts without team chat: the MCP head alone, where the chat heads would be. */
export default function McpChatHead() {
  const { enabled, head, overlays } = useMcpHead();
  if (!enabled) return overlays;
  return (
    <>
      <div className="fixed z-[74] right-[30px] flex flex-col-reverse items-center gap-3" style={{ bottom: 'calc(var(--clara-dock-top, 80px) + 16px)' }} data-testid="mcp-head-stack">
        <AnimatePresence initial={false}>{head}</AnimatePresence>
      </div>
      {overlays}
    </>
  );
}
