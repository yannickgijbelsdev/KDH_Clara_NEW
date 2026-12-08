import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { AnimatePresence, motion } from 'framer-motion';
import { toast } from 'sonner';
import {
  Check, ChevronRight, Copy, Loader2, Lock, PanelLeftClose, PanelLeftOpen, RotateCcw, Search, ShieldCheck, Terminal, Trash2, X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useMainSite } from '../context/MainSiteContext';
import { Switch } from './ui/switch';
import { confirmAction } from '../lib/dialogs';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

// Commands that change things ask before they run.
const RISKY = /^\/(?!clear$)\S+ (delete|remove|reset|reset-all|convert|revoke|disable|wipe|restore|block|unblock|repair|sync|clear)\b|^\/disconnect\b/i;

const TONE = {
  error: 'text-[#ff8a9a]',
  warning: 'text-[#f6c768]',
  success: 'text-[#7ee2b8]',
  info: 'text-[#d7dbe4]',
  feature_config: 'text-[#d7dbe4]',
};

const STATUS = {
  running: { label: 'Running', dot: 'bg-[#a5b0de] animate-pulse' },
  success: { label: 'Done', dot: 'bg-[#7ee2b8]' },
  info: { label: 'Done', dot: 'bg-[#7ee2b8]' },
  feature_config: { label: 'Opened', dot: 'bg-[#a5b0de]' },
  warning: { label: 'Warning', dot: 'bg-[#f6c768]' },
  error: { label: 'Failed', dot: 'bg-[#ff8a9a]' },
};

const now = () => new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function score(cmd, q) {
  const c = cmd.command.toLowerCase();
  const query = q.toLowerCase().trim();
  if (!query) return 1;
  if (c.startsWith(query)) return 3;
  if (c.includes(query.replace(/^\//, ''))) return 2;
  if (cmd.description.toLowerCase().includes(query.replace(/^\//, ''))) return 1;
  return 0;
}

function Block({ entry, onRerun }) {
  const [copied, setCopied] = useState(false);
  const st = STATUS[entry.status] || STATUS.info;
  const copy = () => {
    navigator.clipboard?.writeText(entry.output || '');
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="group mb-4">
      <div className="flex items-center gap-2 text-[13px]">
        <span className="text-[#a5b0de]">❯</span>
        <span className="text-white font-medium break-all">{entry.command}</span>
        <span className="ml-auto flex items-center gap-3 text-[11px] text-[#7d8597]">
          <span className="opacity-0 group-hover:opacity-100 flex items-center gap-1 transition-opacity">
            {entry.output && (
              <button type="button" onClick={copy} className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-white/10 hover:text-white" title="Copy output">
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            )}
            <button type="button" onClick={() => onRerun(entry.command)} className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-white/10 hover:text-white" title="Run again">
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </span>
          <span className="inline-flex items-center gap-1.5"><span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />{st.label}</span>
          <span>{entry.time}</span>
        </span>
      </div>
      {entry.status === 'running' ? (
        <div className="mt-2 pl-4 text-[13px] text-[#7d8597] flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Working…</div>
      ) : entry.output ? (
        <pre className={`mt-2 ml-4 pl-3 border-l border-white/10 text-[12.5px] leading-relaxed whitespace-pre-wrap break-words font-mono ${TONE[entry.status] || TONE.info}`}>{entry.output}</pre>
      ) : null}
    </motion.div>
  );
}

export default function ClaraCLI({ triggerRef }) {
  const { user } = useAuth();
  const { mainSite, mainSiteSlug } = useMainSite();
  const [open, setOpen] = useState(false);
  const [access, setAccess] = useState(null);
  const [checking, setChecking] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [commands, setCommands] = useState([]);
  const [entries, setEntries] = useState([]);
  const [input, setInput] = useState('');
  const [past, setPast] = useState([]);
  const [pastIndex, setPastIndex] = useState(-1);
  const [pick, setPick] = useState(0);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [sidebar, setSidebar] = useState(true);
  const [catalogQuery, setCatalogQuery] = useState('');
  const [featureConfig, setFeatureConfig] = useState(null);
  const [savingFeatures, setSavingFeatures] = useState(false);
  const inputRef = useRef(null);
  const outRef = useRef(null);

  const isAdmin = user?.role === 'admin' || user?.is_network_admin || user?.is_system_admin;
  const mainSiteId = mainSite?.id;

  useEffect(() => {
    if (triggerRef) triggerRef.current = () => setOpen(true);
  }, [triggerRef]);

  // Ctrl/⌘ + ` opens and closes the console from anywhere.
  useEffect(() => {
    if (!isAdmin) return undefined;
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '`') { e.preventDefault(); setOpen((v) => !v); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isAdmin]);

  useEffect(() => {
    if (!open || !mainSiteId) return;
    setChecking(true);
    axios.get(`${API}/cli/access-status/${mainSiteId}`)
      .then(({ data }) => setAccess(data.status))
      .catch(() => setAccess('error'))
      .finally(() => setChecking(false));
    if (!commands.length) {
      axios.get(`${API}/cli/commands`).then(({ data }) => setCommands(data.commands || [])).catch(() => {});
    }
  }, [open, mainSiteId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (open && access === 'approved') setTimeout(() => inputRef.current?.focus(), 80);
  }, [open, access]);

  useEffect(() => {
    outRef.current?.scrollTo({ top: outRef.current.scrollHeight, behavior: 'smooth' });
  }, [entries]);

  const suggestions = useMemo(() => {
    if (!input.startsWith('/') || input.includes('  ')) return [];
    const typed = input.trim();
    return commands
      .map((c) => ({ c, s: score(c, typed) }))
      .filter((x) => x.s > 0 && x.c.command !== typed)
      .sort((a, b) => b.s - a.s)
      .slice(0, 6)
      .map((x) => x.c);
  }, [input, commands]);

  const catalog = useMemo(() => {
    const q = catalogQuery.trim();
    const groups = {};
    commands.filter((c) => !q || score(c, q) > 0).forEach((c) => { (groups[c.category] = groups[c.category] || []).push(c); });
    return groups;
  }, [commands, catalogQuery]);

  const insert = (cmd) => {
    const text = cmd.command;
    setInput(text);
    setSuggestOpen(false);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      const a = text.indexOf('<');
      if (a >= 0) el.setSelectionRange(a, text.indexOf('>', a) + 1);
      else el.setSelectionRange(text.length, text.length);
    });
  };

  const run = useCallback(async (raw) => {
    const command = raw.trim();
    if (!command) return;
    if (/<[^>]+>/.test(command)) {
      toast.error('Fill in the parts between < > first');
      return;
    }
    setInput('');
    setSuggestOpen(false);
    setPast((p) => [command, ...p.filter((x) => x !== command)].slice(0, 50));
    setPastIndex(-1);

    if (command === '/clear') { setEntries([]); return; }

    if (RISKY.test(command)) {
      const ok = await confirmAction({
        title: 'Run this command?',
        description: `${command}\n\nThis changes data on ${mainSite?.name || 'this site'}.`,
        confirmLabel: 'Run',
        tone: 'danger',
      });
      if (!ok) { setInput(command); return; }
    }

    const id = `${Date.now()}-${Math.random()}`;
    setEntries((e) => [...e, { id, command, status: 'running', time: now() }]);
    try {
      const { data } = await axios.post(`${API}/cli/execute`, { main_site_id: mainSiteId, command });
      setEntries((e) => e.map((x) => (x.id === id ? { ...x, status: data.type || 'info', output: data.output || '' } : x)));
      if (data.type === 'feature_config' && data.data) setFeatureConfig(data.data);
    } catch (err) {
      setEntries((e) => e.map((x) => (x.id === id ? { ...x, status: 'error', output: err.response?.data?.detail || 'Connection error. Try again.' } : x)));
    }
    inputRef.current?.focus();
  }, [mainSiteId, mainSite?.name]);

  const onKeyDown = (e) => {
    const showing = suggestOpen && suggestions.length > 0;
    if (e.key === 'Tab') {
      if (suggestions[pick]) { e.preventDefault(); insert(suggestions[pick]); }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (showing && suggestions[pick] && !input.trim().includes(' ') && suggestions[pick].command.startsWith(input.trim()) && input.trim() !== suggestions[pick].command) {
        insert(suggestions[pick]);
      } else {
        run(input);
      }
      return;
    }
    if (e.key === 'Escape') {
      if (showing) setSuggestOpen(false); else setOpen(false);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (showing) setPick((p) => (p - 1 + suggestions.length) % suggestions.length);
      else if (past.length) { const i = Math.min(pastIndex + 1, past.length - 1); setPastIndex(i); setInput(past[i]); }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (showing) setPick((p) => (p + 1) % suggestions.length);
      else if (pastIndex > 0) { setPastIndex(pastIndex - 1); setInput(past[pastIndex - 1]); } else { setPastIndex(-1); setInput(''); }
    }
  };

  const requestAccess = async () => {
    setRequesting(true);
    try {
      const { data } = await axios.post(`${API}/cli/request-access`, { main_site_id: mainSiteId });
      setAccess(data.status);
    } catch (e) {
      toast.error('Could not send the request');
    } finally {
      setRequesting(false);
    }
  };

  const saveFeatures = async () => {
    setSavingFeatures(true);
    try {
      const enabled = featureConfig.features.filter((f) => f.enabled).map((f) => f.id);
      const { data } = await axios.put(`${API}/cli/features-config/${featureConfig.main_site_id}`, { features: enabled });
      setEntries((e) => [...e, { id: `${Date.now()}`, command: 'feature configuration', status: 'success', output: data.output || 'Features updated', time: now() }]);
      setFeatureConfig(null);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not save');
    } finally {
      setSavingFeatures(false);
    }
  };

  if (!isAdmin) return null;

  const prompt = `clara@${mainSiteSlug || 'site'}`;

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div className="fixed inset-0 z-[120] flex items-center justify-center p-3 sm:p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} data-testid="cli-panel">
            <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setOpen(false)} />
            <motion.div
              initial={{ y: 16, scale: 0.98 }}
              animate={{ y: 0, scale: 1 }}
              exit={{ y: 12, scale: 0.98 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="relative w-full max-w-5xl h-[min(680px,88vh)] rounded-[28px] overflow-hidden flex flex-col shadow-[0_30px_80px_rgba(0,0,0,0.45)] bg-[#0f1219] ring-1 ring-white/10"
            >
              {/* Title bar */}
              <div className="flex items-center gap-3 px-5 h-14 border-b border-white/10 bg-[#141823] text-[#d7dbe4]">
                <span className="w-8 h-8 rounded-xl bg-[#7380b6]/25 text-[#c3cbef] flex items-center justify-center"><Terminal className="w-4 h-4" /></span>
                <div className="leading-tight">
                  <div className="text-sm font-semibold text-white">Clara console</div>
                  <div className="text-[11px] text-[#7d8597]">{mainSite?.name}</div>
                </div>
                {access === 'approved' && (
                  <span className="ml-2 inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded-full bg-[#7ee2b8]/10 text-[#7ee2b8]"><span className="w-1.5 h-1.5 rounded-full bg-[#7ee2b8]" />Connected</span>
                )}
                <span className="ml-auto hidden sm:inline text-[11px] text-[#7d8597]">
                  <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-[#c9cfdb]">Tab</kbd> complete · <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-[#c9cfdb]">↑</kbd> history · <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-[#c9cfdb]">Ctrl `</kbd> toggle
                </span>
                {access === 'approved' && (
                  <>
                    <button type="button" onClick={() => setSidebar((v) => !v)} className="w-8 h-8 rounded-lg flex items-center justify-center text-[#7d8597] hover:text-white hover:bg-white/10" title={sidebar ? 'Hide commands' : 'Show commands'}>
                      {sidebar ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
                    </button>
                    <button type="button" onClick={() => setEntries([])} className="w-8 h-8 rounded-lg flex items-center justify-center text-[#7d8597] hover:text-white hover:bg-white/10" title="Clear output">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </>
                )}
                <button type="button" onClick={() => setOpen(false)} className="w-8 h-8 rounded-lg flex items-center justify-center text-[#7d8597] hover:text-white hover:bg-white/10" data-testid="cli-close-btn" aria-label="Close">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {checking || access === null ? (
                <div className="flex-1 flex items-center justify-center text-[#7d8597]"><Loader2 className="w-5 h-5 animate-spin" /></div>
              ) : access !== 'approved' ? (
                <div className="flex-1 flex items-center justify-center p-8 text-center text-[#d7dbe4]">
                  <div className="max-w-sm">
                    <div className="w-14 h-14 mx-auto rounded-2xl bg-white/5 ring-1 ring-white/10 flex items-center justify-center">
                      {access === 'pending' ? <ShieldCheck className="w-6 h-6 text-[#f6c768]" /> : <Lock className="w-6 h-6 text-[#7d8597]" />}
                    </div>
                    <h3 className="text-lg font-semibold text-white mt-5">
                      {access === 'pending' ? 'Request sent' : access === 'denied' ? 'Access was declined' : 'The console needs approval'}
                    </h3>
                    <p className="text-sm text-[#9aa1ad] mt-2">
                      {access === 'pending'
                        ? 'Clara Support is reviewing your request. You can use the console as soon as it is approved.'
                        : access === 'denied'
                          ? 'Contact Clara Support if you think this is a mistake.'
                          : 'The console runs server-level commands for this site. Clara Support approves access per site.'}
                    </p>
                    {access !== 'pending' && access !== 'denied' && (
                      <button type="button" onClick={requestAccess} disabled={requesting} className="mt-6 inline-flex items-center gap-2 h-10 px-5 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-60" data-testid="cli-request-access-btn">
                        {requesting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />} Request access
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex min-h-0">
                  {sidebar && (
                    <aside className="hidden md:flex w-72 shrink-0 flex-col border-r border-white/10 bg-[#121620]">
                      <div className="p-3">
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#7d8597]" />
                          <input
                            value={catalogQuery}
                            onChange={(e) => setCatalogQuery(e.target.value)}
                            placeholder="Find a command"
                            className="w-full h-9 pl-8 pr-3 rounded-xl bg-white/5 text-[13px] text-white placeholder:text-[#7d8597] focus:outline-none focus:ring-1 focus:ring-[#7380b6]"
                          />
                        </div>
                      </div>
                      <div className="flex-1 overflow-y-auto px-2 pb-3">
                        {Object.entries(catalog).map(([cat, list]) => (
                          <div key={cat} className="mb-3">
                            <div className="px-2 py-1 text-[10px] font-semibold text-[#7d8597]">{cat}</div>
                            {list.map((c) => (
                              <button
                                key={c.command}
                                type="button"
                                onClick={() => (c.command.includes('<') ? insert(c) : run(c.command))}
                                className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-white/5 group"
                                title={c.description}
                              >
                                <span className="flex items-center gap-1 font-mono text-[12px] text-[#c3cbef] group-hover:text-white">
                                  <ChevronRight className="w-3 h-3 opacity-0 group-hover:opacity-100 -ml-1" />{c.command}
                                </span>
                                <span className="block text-[11px] text-[#7d8597] truncate pl-3">{c.description}</span>
                              </button>
                            ))}
                          </div>
                        ))}
                        {!commands.length && <p className="px-2 text-[12px] text-[#7d8597]">Loading commands…</p>}
                      </div>
                    </aside>
                  )}

                  <div className="flex-1 min-w-0 flex flex-col">
                    <div ref={outRef} className="flex-1 overflow-y-auto px-5 py-5 font-mono" data-testid="cli-output">
                      {entries.length === 0 ? (
                        <div className="h-full flex flex-col items-center justify-center text-center text-[#7d8597] font-sans">
                          <Terminal className="w-8 h-8 text-[#3a4152]" />
                          <p className="mt-3 text-sm text-[#c9cfdb]">Type <span className="font-mono text-[#c3cbef]">/</span> to see commands, or pick one on the left.</p>
                          <div className="flex flex-wrap justify-center gap-2 mt-4">
                            {['/users list', '/roles list', '/site info'].filter((c) => commands.some((x) => x.command === c)).map((c) => (
                              <button key={c} type="button" onClick={() => run(c)} className="h-8 px-3 rounded-full bg-white/5 hover:bg-white/10 font-mono text-[12px] text-[#c3cbef]">{c}</button>
                            ))}
                          </div>
                        </div>
                      ) : (
                        entries.map((e) => <Block key={e.id} entry={e} onRerun={run} />)
                      )}
                    </div>

                    <div className="relative px-4 pb-4">
                      <AnimatePresence>
                        {suggestOpen && suggestions.length > 0 && (
                          <motion.div
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: 4 }}
                            className="absolute left-4 right-4 bottom-full mb-2 rounded-2xl bg-[#1a1f2c] ring-1 ring-white/10 shadow-2xl overflow-hidden"
                          >
                            {suggestions.map((c, i) => (
                              <button
                                key={c.command}
                                type="button"
                                onMouseEnter={() => setPick(i)}
                                onMouseDown={(e) => { e.preventDefault(); insert(c); }}
                                className={`w-full flex items-center gap-3 px-4 py-2 text-left ${i === pick ? 'bg-[#7380b6]/25' : ''}`}
                              >
                                <span className="font-mono text-[12.5px] text-white">{c.command}</span>
                                <span className="text-[11px] text-[#9aa1ad] truncate">{c.description}</span>
                                <span className="ml-auto text-[10px] text-[#7d8597] shrink-0">{c.category}</span>
                              </button>
                            ))}
                          </motion.div>
                        )}
                      </AnimatePresence>
                      <div className="flex items-center gap-2 h-12 px-4 rounded-2xl bg-[#171b26] ring-1 ring-white/10 focus-within:ring-[#7380b6]">
                        <span className="font-mono text-[12.5px] text-[#7ee2b8] shrink-0">{prompt}</span>
                        <span className="font-mono text-[#a5b0de]">❯</span>
                        <input
                          ref={inputRef}
                          value={input}
                          onChange={(e) => { setInput(e.target.value); setPick(0); setSuggestOpen(true); setPastIndex(-1); }}
                          onKeyDown={onKeyDown}
                          onBlur={() => setTimeout(() => setSuggestOpen(false), 120)}
                          placeholder="/command"
                          autoComplete="off"
                          spellCheck={false}
                          className="flex-1 bg-transparent font-mono text-[13px] text-white placeholder:text-[#4b5366] focus:outline-none"
                          style={{ outline: 'none', boxShadow: 'none', border: 0 }}
                          data-testid="cli-input"
                        />
                        <button type="button" onClick={() => run(input)} disabled={!input.trim()} className="h-8 px-3 rounded-xl bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-xs font-medium disabled:opacity-30" data-testid="cli-send-btn">
                          Run
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Feature configuration */}
      <AnimatePresence>
        {featureConfig && (
          <motion.div className="fixed inset-0 z-[130] flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="absolute inset-0 bg-black/40" onClick={() => setFeatureConfig(null)} />
            <motion.div initial={{ scale: 0.97 }} animate={{ scale: 1 }} className="relative w-full max-w-md max-h-[80vh] flex flex-col bg-white rounded-[28px] clara-soft shadow-2xl">
              <div className="px-6 pt-6">
                <h3 className="text-lg font-semibold text-zinc-900">Features of {featureConfig.site_name}</h3>
                <p className="text-sm text-zinc-500 mt-0.5 capitalize">{(featureConfig.site_type || '').replace('_', ' ')} site</p>
              </div>
              <div className="flex-1 overflow-y-auto px-6 py-4 divide-y divide-zinc-100">
                {featureConfig.features.map((f) => (
                  <Fragment key={f.id}>
                    <label className="flex items-center justify-between py-3 cursor-pointer" data-testid={`feature-toggle-${f.id}`}>
                      <span className="text-sm text-zinc-900">{f.name}</span>
                      <Switch
                        checked={f.enabled}
                        onCheckedChange={(v) => setFeatureConfig((cfg) => ({ ...cfg, features: cfg.features.map((x) => (x.id === f.id ? { ...x, enabled: v } : x)) }))}
                      />
                    </label>
                  </Fragment>
                ))}
              </div>
              <div className="flex justify-end gap-2 px-6 pb-6 pt-2">
                <button type="button" onClick={() => setFeatureConfig(null)} className="h-10 px-4 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Cancel</button>
                <button type="button" onClick={saveFeatures} disabled={savingFeatures} className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-60" data-testid="save-feature-config-btn">
                  {savingFeatures && <Loader2 className="w-4 h-4 animate-spin" />} Save
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
