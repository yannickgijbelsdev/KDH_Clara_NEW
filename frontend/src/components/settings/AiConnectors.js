import { useEffect, useState } from 'react';
import axios from 'axios';
import { format, formatDistanceToNow, parseISO } from 'date-fns';
import { toast } from 'sonner';
import { Check, Copy, Loader2, SlidersHorizontal, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '../ui/dialog';
import { Input } from '../ui/input';
import { confirmAction } from '../../lib/dialogs';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const LIFETIMES = [[30, '30 days'], [90, '90 days'], [365, '1 year']];

function expiryLabel(iso) {
  if (!iso) return null;
  const at = parseISO(iso);
  return at < new Date() ? 'expired' : `works until ${format(at, 'd MMM yyyy')}`;
}

const CLIENTS = [
  {
    id: 'claude',
    label: 'Claude',
    steps: [
      'Open claude.ai (or the Claude desktop app) and go to Customize → Connectors.',
      'Click + and choose Add custom connector.',
      'Name it "Clara", paste your connector URL and click Add.',
      'Start a chat and ask something like "What\'s on the GRK schedule today?"',
    ],
    note: 'On the Free plan you can add one custom connector.',
  },
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    steps: [
      'Open ChatGPT on the web and go to Plugins.',
      'Click + and choose Add custom MCP server.',
      'Name it "Clara" and paste your connector URL.',
      'Turn it on in a chat and ask away.',
    ],
    note: 'Custom MCP servers depend on your ChatGPT plan and workspace settings.',
  },
  {
    id: 'code',
    label: 'Claude Code',
    command: ({ endpoint, token }) => `claude mcp add --transport http clara "${endpoint}" --header "Authorization: Bearer ${token}"`,
    steps: ['Run this in a terminal:', 'Then start Claude Code and type /mcp to check that Clara is connected.'],
  },
  {
    id: 'other',
    label: 'Other apps',
    config: ({ endpoint, token }) => JSON.stringify({ mcpServers: { clara: { url: endpoint, headers: { Authorization: `Bearer ${token}` } } } }, null, 2),
    steps: [
      'Cursor, Windsurf, VS Code and most other MCP apps accept a server address with a header.',
      'Add Clara to the app\'s MCP settings, for example:',
    ],
    note: 'The key goes in a header, so it stays out of URLs and server logs. Only use the link if the app can\'t set headers.',
  },
];

function CopyField({ value, mono = true, multiline = false }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="relative min-w-0 w-full rounded-2xl bg-zinc-50 border border-zinc-200">
      {multiline ? (
        <pre className={`text-xs text-zinc-800 p-3 pr-24 overflow-x-auto max-w-full ${mono ? 'font-mono' : ''}`}>{value}</pre>
      ) : (
        /* The whole link, wrapped over a few lines: nothing hidden, nothing sticking out. */
        <div className={`text-xs leading-5 text-zinc-800 py-3 pl-3 pr-24 break-all select-all ${mono ? 'font-mono' : ''}`}>{value}</div>
      )}
      <button
        type="button"
        onClick={copy}
        className={`absolute right-2 top-2 h-8 px-3 rounded-full inline-flex items-center gap-1.5 text-xs font-medium border clara-trans ${copied ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-white border-zinc-200 text-zinc-700 hover:text-zinc-900 hover:border-zinc-300'}`}
        aria-label="Copy"
      >
        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

function Instructions({ connector }) {
  const [client, setClient] = useState('claude');
  const c = CLIENTS.find((x) => x.id === client);
  return (
    <div>
      <div className="flex flex-wrap gap-1 p-1 rounded-full bg-zinc-100 w-fit mb-4">
        {CLIENTS.map((x) => (
          <button
            key={x.id}
            type="button"
            onClick={() => setClient(x.id)}
            className={`h-8 px-3 rounded-full text-sm ${client === x.id ? 'bg-white text-zinc-900 clara-soft' : 'text-zinc-500 hover:text-zinc-800'}`}
          >
            {x.label}
          </button>
        ))}
      </div>
      <ol className="space-y-3">
        {c.steps.map((s, i) => (
          <li key={i} className="flex gap-3 text-sm text-zinc-700">
            <span className="w-6 h-6 shrink-0 rounded-full bg-[#7380b6]/10 text-[#5f6ca3] text-xs font-medium flex items-center justify-center">{i + 1}</span>
            <span className="pt-0.5">{s}</span>
          </li>
        ))}
      </ol>
      {c.command && <div className="mt-3"><CopyField value={c.command(connector)} multiline /></div>}
      {c.config && <div className="mt-3"><CopyField value={c.config(connector)} multiline /></div>}
      {c.note && <p className="text-xs text-zinc-400 mt-3">{c.note}</p>}
    </div>
  );
}

const SCOPE_INFO = {
  read: { label: 'Read', hint: 'Sites, schedules, rundowns and articles. Always on.' },
  drafts: { label: 'Save drafts', hint: 'New articles, never published by themselves' },
  edit: { label: 'Edit articles', hint: 'Change title, text, intro or photo' },
  publish: { label: 'Publish', hint: 'Put articles live or take them offline (site and news admins)' },
  delete: { label: 'Delete', hint: 'Move articles to the trash; you can restore them in Clara' },
  rundown: { label: 'Rundowns', hint: "Add, change, move and remove items in a show's rundown" },
};
const SCOPE_ORDER = ['read', 'drafts', 'edit', 'rundown', 'publish', 'delete'];
export const DEFAULT_SCOPES = ['read', 'drafts'];

/** What a connector may do in Clara, and on which sites. Your own role still applies. */
function Rights({ scopes, setScopes, sites, setSites }) {
  const [allSites, setAllSites] = useState(null);
  useEffect(() => {
    axios.get(`${API}/mcp/sites`).then(({ data }) => setAllSites(data.sites || [])).catch(() => setAllSites([]));
  }, []);
  const toggle = (id) => {
    if (id === 'read') return;
    setScopes(scopes.includes(id) ? scopes.filter((x) => x !== id) : [...scopes, id]);
  };
  const toggleSite = (slug) => setSites(sites.includes(slug) ? sites.filter((x) => x !== slug) : [...sites, slug]);

  return (
    <div data-testid="mcp-rights">
      <p className="text-sm text-zinc-700">What may it do?</p>
      <div className="mt-2 space-y-1.5">
        {SCOPE_ORDER.map((id) => {
          const on = id === 'read' || scopes.includes(id);
          return (
            <button
              key={id}
              type="button"
              onClick={() => toggle(id)}
              disabled={id === 'read'}
              className={`w-full flex items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-colors ${on ? 'border-[#7380b6]/40 bg-[#7380b6]/[0.06]' : 'border-zinc-200 hover:bg-zinc-50'} ${id === 'read' ? 'cursor-default' : ''} ${id === 'delete' && on ? 'border-rose-300 bg-rose-50/60' : ''}`}
              data-testid={`mcp-scope-${id}`}
              aria-pressed={on}
            >
              <span className={`w-5 h-5 shrink-0 rounded-full flex items-center justify-center ${on ? (id === 'delete' ? 'bg-rose-500 text-white' : 'bg-[#7380b6] text-white') : 'border border-zinc-300'}`}>
                {on && <Check className="w-3 h-3" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-zinc-900">{SCOPE_INFO[id].label}</span>
                <span className="block text-xs text-zinc-500">{SCOPE_INFO[id].hint}</span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-zinc-400">Changing or deleting a live article also needs Publish. Your role on each site still applies.</p>

      <p className="mt-5 text-sm text-zinc-700">On which sites?</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button type="button" onClick={() => setSites([])} className={`h-8 px-3 rounded-full text-xs font-medium ${sites.length === 0 ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`}>
          All my sites
        </button>
        {(allSites || []).map((st) => (
          <button key={st.slug} type="button" onClick={() => toggleSite(st.slug)} className={`h-8 px-3 rounded-full text-xs font-medium ${sites.includes(st.slug) ? 'bg-[#7380b6] text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`}>
            {st.name}
          </button>
        ))}
        {allSites === null && <Loader2 className="w-4 h-4 animate-spin text-zinc-400 self-center" />}
      </div>
    </div>
  );
}

function scopeSummary(t) {
  const s = (t.scopes || DEFAULT_SCOPES).filter((x) => x !== 'read').map((x) => SCOPE_INFO[x]?.label.toLowerCase());
  return `Read${s.length ? `, ${s.join(', ')}` : ' only'}${t.sites?.length ? ` · ${t.sites.length} site${t.sites.length === 1 ? '' : 's'}` : ''}`;
}

export default function AiConnectors({ className = 'bg-white rounded-[28px] clara-soft p-6' }) {
  const [tokens, setTokens] = useState(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(1);
  const [name, setName] = useState('Claude');
  const [days, setDays] = useState(90);
  const [created, setCreated] = useState(null);
  const [busy, setBusy] = useState(false);
  const [scopes, setScopes] = useState(DEFAULT_SCOPES);
  const [sites, setSites] = useState([]);
  const [editing, setEditing] = useState(null); // connector whose rights are being changed

  const load = async () => {
    try {
      const { data } = await axios.get(`${API}/mcp/tokens`);
      setTokens(data.tokens);
    } catch (e) {
      setTokens([]);
    }
  };
  useEffect(() => { load(); }, []);

  const start = () => {
    setStep(1);
    setName('Claude');
    setDays(90);
    setScopes(DEFAULT_SCOPES);
    setSites([]);
    setCreated(null);
    setOpen(true);
  };

  const create = async () => {
    setBusy(true);
    try {
      const { data } = await axios.post(`${API}/mcp/tokens`, { name, days, scopes, sites });
      setCreated(data);
      setStep(2);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not create the connector');
    } finally {
      setBusy(false);
    }
  };

  const openRights = (t) => { setEditing(t); setScopes(t.scopes || DEFAULT_SCOPES); setSites(t.sites || []); };
  const saveRights = async () => {
    setBusy(true);
    try {
      await axios.put(`${API}/mcp/tokens/${editing.id}`, { scopes, sites });
      toast.success('Saved. The app uses the new rights from its next request.');
      setEditing(null);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not save');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (t) => {
    const ok = await confirmAction({
      title: `Disconnect "${t.name}"?`,
      description: 'Any AI app using this link loses access to Clara right away.',
      confirmLabel: 'Disconnect',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await axios.delete(`${API}/mcp/tokens/${t.id}`);
      load();
    } catch (e) {
      toast.error('Could not remove it');
    }
  };

  return (
    <section className={className} data-testid="ai-connectors">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl">
          <h2 className="text-base font-semibold text-zinc-900">AI connector (MCP)</h2>
          <div className="mt-2 mb-2 flex flex-wrap items-center gap-2" data-testid="mcp-supported-apps">
            <span className="text-xs text-zinc-400">Works with</span>
            {[['Claude', '/brand/claude.svg'], ['ChatGPT', '/brand/chatgpt.svg']].map(([label, src]) => (
              <span key={label} className="inline-flex items-center gap-1.5 h-8 pl-1 pr-3 rounded-full bg-zinc-50 border border-zinc-200 text-xs font-medium text-zinc-700">
                <span className="w-6 h-6 rounded-full flex items-center justify-center" style={{ backgroundColor: '#fff' }}>
                  <img src={src} alt="" className="w-4 h-4 object-contain" />
                </span>
                {label}
              </span>
            ))}
            <span className="text-xs text-zinc-400">and other MCP apps</span>
          </div>
          <p className="text-sm text-zinc-500 mt-0.5">
            Just for your account: connect your own Claude, ChatGPT or any app that speaks MCP to Clara. It can read your sites' schedules and
            articles, and — if you allow it per connector — draft, edit, publish or delete articles. Never more than your own rights.
          </p>
        </div>
        <button
          type="button"
          onClick={start}
          className="inline-flex items-center gap-2 h-10 px-4 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium"
          data-testid="mcp-connect-btn"
        >
          Connect an AI app
        </button>
      </div>

      {tokens === null ? (
        <div className="h-16 flex items-center text-zinc-400"><Loader2 className="w-4 h-4 animate-spin" /></div>
      ) : tokens.length > 0 && (
        <div className="mt-5 divide-y divide-zinc-100 rounded-2xl border border-zinc-200">
          {tokens.map((t) => (
            <div key={t.id} className="flex items-center gap-4 px-4 py-3">
              <div className="flex-1 min-w-0">
                <div className="text-sm text-zinc-900 truncate">{t.name}</div>
                <div className="text-xs text-zinc-500">
                  Link ending in …{t.hint} · added {format(parseISO(t.created_at), 'd MMM yyyy')}
                  {' · '}
                  {t.last_used_at ? `last used ${formatDistanceToNow(parseISO(t.last_used_at), { addSuffix: true })}` : 'not used yet'}
                  {t.expires_at && <span className={parseISO(t.expires_at) < new Date() ? 'text-rose-600' : ''}>{' · '}{expiryLabel(t.expires_at)}</span>}
                </div>
                <div className="text-xs text-[#5f6ca3] mt-0.5">{scopeSummary(t)}</div>
              </div>
              <button
                type="button"
                onClick={() => openRights(t)}
                className="h-9 px-3 rounded-full inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
                data-testid={`mcp-rights-${t.id}`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" /> Rights
              </button>
              <button
                type="button"
                onClick={() => remove(t)}
                className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-rose-600 hover:bg-zinc-100"
                aria-label="Disconnect"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto overflow-x-hidden rounded-[28px] bg-white border-zinc-200 p-6 [&>*]:min-w-0">
          <div className="flex items-center gap-2 text-xs text-zinc-400 mb-1">
            <span className={step === 1 ? 'text-[#5f6ca3] font-medium' : ''}>1 Name</span>
            <span>›</span>
            <span className={step === 2 ? 'text-[#5f6ca3] font-medium' : ''}>2 Copy link</span>
            <span>›</span>
            <span className={step === 3 ? 'text-[#5f6ca3] font-medium' : ''}>3 Add to your app</span>
          </div>

          {step === 1 && (
            <>
              <DialogTitle className="text-lg text-zinc-900">Which app is this for?</DialogTitle>
              <DialogDescription className="text-sm text-zinc-500">
                Just a name so you recognise the link later. Every app gets its own link, so you can switch one off without touching the others.
              </DialogDescription>
              <Input value={name} onChange={(e) => setName(e.target.value)} className="mt-4 h-11 rounded-2xl" autoFocus />
              <p className="mt-5 text-sm text-zinc-700">Works for</p>
              <div className="mt-2 flex gap-1 p-1 rounded-full bg-zinc-100 w-fit" role="radiogroup" aria-label="How long the connector works">
                {LIFETIMES.map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={days === value}
                    onClick={() => setDays(value)}
                    className={`h-8 px-3 rounded-full text-sm ${days === value ? 'bg-white text-zinc-900 clara-soft' : 'text-zinc-500 hover:text-zinc-800'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-zinc-400">After that the app loses access and you make a new link.</p>
              <div className="mt-5"><Rights scopes={scopes} setScopes={setScopes} sites={sites} setSites={setSites} /></div>
              <div className="flex justify-end gap-2 mt-6">
                <button type="button" onClick={() => setOpen(false)} className="h-10 px-4 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Cancel</button>
                <button type="button" onClick={create} disabled={busy || !name.trim()} className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-50">
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />} Create link
                </button>
              </div>
            </>
          )}

          {step === 2 && created && (
            <>
              <DialogTitle className="text-lg text-zinc-900">Your connector link</DialogTitle>
              <DialogDescription className="text-sm text-zinc-500">
                Copy it now: for your safety Clara shows it only once. Treat it like a password.
                Claude and ChatGPT need this link; for Claude Code and other apps the next step uses a header instead.
              </DialogDescription>
              <div className="mt-4 min-w-0"><CopyField value={created.url} /></div>
              <div className="flex justify-end mt-6">
                <button type="button" onClick={() => setStep(3)} className="h-10 px-5 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium">
                  I copied it
                </button>
              </div>
            </>
          )}

          {step === 3 && created && (
            <>
              <DialogTitle className="text-lg text-zinc-900 mb-1">Add Clara to your app</DialogTitle>
              <DialogDescription className="sr-only">Steps per app</DialogDescription>
              <Instructions connector={created} />
              <div className="flex justify-between items-center mt-6">
                <button type="button" onClick={() => setStep(2)} className="text-sm text-zinc-500 hover:text-zinc-900">Show link again</button>
                <button type="button" onClick={() => setOpen(false)} className="h-10 px-5 rounded-full bg-zinc-900 text-white text-sm">Done</button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={!!editing} onOpenChange={(v) => { if (!v) setEditing(null); }}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto overflow-x-hidden rounded-[28px] bg-white border-zinc-200 p-6 [&>*]:min-w-0" data-testid="mcp-rights-dialog">
          <DialogTitle className="text-lg text-zinc-900">Rights for “{editing?.name}”</DialogTitle>
          <DialogDescription className="text-sm text-zinc-500">What Claude, ChatGPT or another app may do in Clara with this connector.</DialogDescription>
          <div className="mt-4"><Rights scopes={scopes} setScopes={setScopes} sites={sites} setSites={setSites} /></div>
          <div className="flex justify-end gap-2 mt-6">
            <button type="button" onClick={() => setEditing(null)} className="h-10 px-4 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Cancel</button>
            <button type="button" onClick={saveRights} disabled={busy} className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-50" data-testid="mcp-rights-save">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />} Save
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
