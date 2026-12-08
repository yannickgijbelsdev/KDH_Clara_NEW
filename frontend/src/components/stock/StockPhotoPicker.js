import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import {
  Check,
  KeyRound,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { Switch } from '../ui/switch';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const SHAPES = [
  { id: '', label: 'Any' },
  { id: 'landscape', label: 'Landscape' },
  { id: 'portrait', label: 'Portrait' },
  { id: 'square', label: 'Square' },
];

const TINT = {
  unsplash: 'bg-zinc-900 text-white',
  pexels: 'bg-[#05a081] text-white',
  pixabay: 'bg-[#2ec66d] text-white',
  openverse: 'bg-[#ffe033] text-zinc-900',
  wikimedia: 'bg-[#3366cc] text-white',
};

export function SourceBadge({ provider, name }) {
  return <span className={`inline-flex items-center h-5 px-2 rounded-full text-[10px] font-semibold ${TINT[provider] || 'bg-zinc-200 text-zinc-700'}`}>{name}</span>;
}

function Sources({ providers, canManage, onSaved, onBack }) {
  const [keys, setKeys] = useState({});
  const [off, setOff] = useState(() => providers.filter((p) => !p.enabled).map((p) => p.id));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const { data } = await axios.put(`${API}/stock/settings`, { keys, disabled: off });
      onSaved(data);
      setKeys({});
      toast.success('Stock sources saved');
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-6 py-5">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-900">
        Back to photos
      </button>
      <h3 className="text-base font-semibold text-zinc-900 mt-4">Sources</h3>
      <p className="text-sm text-zinc-500 mt-1 max-w-xl">
        Openverse and Wikimedia Commons work right away. Unsplash, Pexels and Pixabay need a free API key — create one on their site and paste it here.
      </p>
      <div className="mt-5 space-y-3 max-w-2xl">
        {providers.map((p) => (
          <div key={p.id} className="rounded-2xl border border-zinc-200 p-4" data-testid={`stock-source-${p.id}`}>
            <div className="flex items-center gap-3">
              <SourceBadge provider={p.id} name={p.name} />
              <a href={p.license_url} target="_blank" rel="noreferrer" className="text-xs text-zinc-500 hover:text-zinc-900">{p.license}</a>
              <span className="ml-auto text-xs text-zinc-500">
                {!p.needs_key ? 'No key needed' : p.key_source === 'site' ? `Key ${p.key_hint}` : p.key_source === 'server' ? 'Server key' : 'No key yet'}
              </span>
              <Switch
                checked={!off.includes(p.id)}
                disabled={!canManage}
                onCheckedChange={(v) => setOff((cur) => (v ? cur.filter((x) => x !== p.id) : [...cur, p.id]))}
              />
            </div>
            {p.needs_key && canManage && (
              <div className="flex items-center gap-2 mt-3">
                <div className="relative flex-1">
                  <KeyRound className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                  <input
                    type="password"
                    autoComplete="off"
                    value={keys[p.id] ?? ''}
                    onChange={(e) => setKeys((k) => ({ ...k, [p.id]: e.target.value }))}
                    placeholder={p.key_source === 'site' ? 'Paste a new key to replace it' : 'Paste API key'}
                    className="w-full h-9 pl-8 pr-3 rounded-xl border border-zinc-200 bg-white text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-[#7380b6]/40"
                  />
                </div>
                <a href={p.key_url} target="_blank" rel="noreferrer" className="h-9 px-3 rounded-xl text-xs font-medium text-zinc-600 hover:bg-zinc-100 inline-flex items-center gap-1">
                  Get a key 
                </a>
                {p.key_source === 'site' && (
                  <button type="button" onClick={() => setKeys((k) => ({ ...k, [p.id]: '' }))} className="h-9 px-3 rounded-xl text-xs font-medium text-rose-600 hover:bg-rose-50">
                    Remove
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {canManage ? (
        <button type="button" onClick={save} disabled={saving} className="mt-5 inline-flex items-center gap-2 h-10 px-5 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-60" data-testid="stock-save-sources">
          {saving && <Loader2 className="w-4 h-4 animate-spin" />} Save sources
        </button>
      ) : (
        <p className="mt-5 text-sm text-zinc-500">Ask a site admin to add keys.</p>
      )}
    </div>
  );
}

/**
 * Search free stock libraries and hand the chosen photo to the caller.
 *
 * target "featured" stores it as the article's cover, "inline" returns an URL
 * for the editor. Without a contentId and with `defer`, nothing is downloaded
 * yet: the caller gets the photo and imports it once the article exists.
 */
export default function StockPhotoPicker({ open, onOpenChange, title = '', excerpt = '', contentId = null, target = 'featured', defer = false, onPicked }) {
  const [providers, setProviders] = useState([]);
  const [canManage, setCanManage] = useState(false);
  const [view, setView] = useState('photos');
  const [ideas, setIdeas] = useState([]);
  const [query, setQuery] = useState('');
  const [ran, setRan] = useState('');
  const [source, setSource] = useState('all');
  const [shape, setShape] = useState('');
  const [results, setResults] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState({});
  const [picked, setPicked] = useState(null);
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);

  const run = useCallback(async (q, { src = source, orient = shape, more = false } = {}) => {
    const text = (q || '').trim();
    if (!text) return;
    const n = ++seq.current;
    const nextPage = more ? page + 1 : 1;
    setLoading(true);
    if (!more) { setPicked(null); setRan(text); }
    try {
      const { data } = await axios.get(`${API}/stock/search`, {
        params: { q: text, provider: src, page: nextPage, per_page: 30, orientation: orient || undefined },
      });
      if (n !== seq.current) return;
      setResults((cur) => (more ? [...cur, ...data.results] : data.results));
      setTotal(data.total);
      setErrors(data.errors || {});
      setPage(nextPage);
    } catch (e) {
      if (n !== seq.current) return;
      if (!more) setResults([]);
      setErrors({ [src]: e.response?.data?.detail || 'Search failed' });
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [source, shape, page]);

  useEffect(() => {
    if (!open) return;
    setView('photos');
    axios.get(`${API}/stock/providers`).then(({ data }) => { setProviders(data.providers); setCanManage(data.can_manage); }).catch(() => {});
    axios.get(`${API}/stock/suggestions`, { params: { title, excerpt } })
      .then(({ data }) => {
        setIdeas(data.suggestions || []);
        const first = data.suggestions?.[0];
        if (first) { setQuery(first); run(first, { src: 'all' }); }
      })
      .catch(() => setIdeas([]));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickSource = (id) => { setSource(id); run(query || ran, { src: id }); };
  const pickShape = (id) => { setShape(id); run(query || ran, { orient: id }); };

  const use = async () => {
    if (!picked) return;
    if (defer) {
      onPicked?.({ provider: picked.provider, photo: picked });
      onOpenChange(false);
      return;
    }
    setSaving(true);
    try {
      const { data } = await axios.post(`${API}/stock/use`, { provider: picked.provider, photo_id: picked.id, content_id: contentId, target });
      onPicked?.(data);
      onOpenChange(false);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not add the photo');
    } finally {
      setSaving(false);
    }
  };

  const ready = providers.filter((p) => p.ready);
  const errorText = Object.entries(errors).map(([k, v]) => v).filter(Boolean)[0];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent hideClose className="max-w-6xl w-[calc(100vw-24px)] h-[min(820px,92vh)] p-0 overflow-hidden rounded-[28px] bg-white border-zinc-200 gap-0 flex flex-col" data-testid="stock-picker">
        <div className="flex items-center gap-3 px-6 pt-5 pb-4 border-b border-zinc-100">
          <div className="min-w-0">
            <DialogTitle className="text-lg font-semibold text-zinc-900">Stock photos</DialogTitle>
            <DialogDescription className="text-sm text-zinc-500">Free to use · photographer and license are credited for you</DialogDescription>
          </div>
          <button type="button" onClick={() => setView(view === 'sources' ? 'photos' : 'sources')} className="ml-auto h-9 px-3 rounded-full text-sm text-zinc-600 hover:bg-zinc-100 inline-flex items-center gap-1.5" data-testid="stock-sources-btn">
            Sources
          </button>
          <button type="button" onClick={() => onOpenChange(false)} className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-500 hover:bg-zinc-100" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        {view === 'sources' ? (
          <Sources providers={providers} canManage={canManage} onBack={() => setView('photos')} onSaved={(data) => { setProviders(data.providers); setView('photos'); run(query || ran); }} />
        ) : (
          <div className="flex-1 min-h-0 flex">
            <div className="flex-1 min-w-0 flex flex-col">
              <div className="px-6 pt-4 space-y-3">
                <form onSubmit={(e) => { e.preventDefault(); run(query); }} className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search photos, e.g. radio studio, festival crowd"
                      className="w-full h-11 pl-11 pr-4 rounded-full bg-zinc-100 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#7380b6]/40 focus:bg-white"
                      data-testid="stock-search-input"
                    />
                  </div>
                  <div className="hidden sm:flex items-center p-1 rounded-full bg-zinc-100">
                    {SHAPES.map((s) => (
                      <button key={s.id || 'any'} type="button" onClick={() => pickShape(s.id)} className={`h-9 px-3 rounded-full text-xs font-medium ${shape === s.id ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500 hover:text-zinc-900'}`}>
                        {s.label}
                      </button>
                    ))}
                  </div>
                </form>

                {ideas.length > 0 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-0.5" data-testid="stock-ideas">
                    <span className="shrink-0 inline-flex items-center gap-1 text-xs font-medium text-[#7380b6]">From your headline</span>
                    {ideas.map((idea) => (
                      <button
                        key={idea}
                        type="button"
                        onClick={() => { setQuery(idea); run(idea); }}
                        className={`shrink-0 h-7 px-3 rounded-full text-xs border ${ran === idea ? 'bg-[#7380b6] border-[#7380b6] text-white' : 'border-zinc-200 text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50'}`}
                      >
                        {idea}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-1.5 overflow-x-auto">
                  <button type="button" onClick={() => pickSource('all')} className={`shrink-0 h-8 px-3 rounded-full text-xs font-medium ${source === 'all' ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100'}`}>
                    All sources
                  </button>
                  {providers.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => (p.ready ? pickSource(p.id) : setView('sources'))}
                      className={`shrink-0 h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 ${source === p.id ? 'bg-zinc-900 text-white' : p.ready ? 'text-zinc-600 hover:bg-zinc-100' : 'text-zinc-400 hover:bg-zinc-50'}`}
                      title={p.ready ? p.license : 'Needs an API key'}
                      data-testid={`stock-tab-${p.id}`}
                    >
                      {p.name}
                    </button>
                  ))}
                  {ran && <span className="ml-auto shrink-0 text-xs text-zinc-400">{total > 0 ? `${total.toLocaleString('en')} results` : ''}</span>}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto px-6 py-4" data-testid="stock-results">
                {loading && !results.length ? (
                  <div className="columns-2 md:columns-3 xl:columns-4 gap-3">
                    {Array.from({ length: 12 }).map((_, i) => (
                      <div key={i} className="mb-3 rounded-2xl bg-zinc-100 animate-pulse" style={{ height: 120 + ((i * 53) % 120) }} />
                    ))}
                  </div>
                ) : results.length ? (
                  <>
                    <div className="columns-2 md:columns-3 xl:columns-4 gap-3">
                      {results.map((r) => {
                        const on = picked && picked.provider === r.provider && picked.id === r.id;
                        return (
                          <button
                            key={`${r.provider}-${r.id}`}
                            type="button"
                            onClick={() => setPicked(r)}
                            className={`group relative mb-3 block w-full break-inside-avoid overflow-hidden rounded-2xl bg-zinc-100 text-left ring-offset-2 ${on ? 'ring-2 ring-[#7380b6]' : ''}`}
                            data-testid={`stock-photo-${r.provider}-${r.id}`}
                          >
                            <img
                              src={r.thumb}
                              alt={r.title}
                              loading="lazy"
                              className="w-full h-auto block transition-transform duration-300 group-hover:scale-[1.03]"
                              style={r.width && r.height ? { aspectRatio: `${r.width} / ${r.height}` } : undefined}
                              onError={(e) => { e.currentTarget.parentElement.style.display = 'none'; }}
                            />
                            <span className="absolute inset-x-0 bottom-0 p-2.5 flex items-end gap-2 bg-gradient-to-t from-black/60 to-transparent opacity-0 group-hover:opacity-100 transition-opacity">
                              <span className="min-w-0 flex-1 text-[11px] text-white truncate">{r.author}</span>
                              <SourceBadge provider={r.provider} name={r.provider_name} />
                            </span>
                            {on && <span className="absolute top-2 right-2 w-7 h-7 rounded-full bg-[#7380b6] text-white flex items-center justify-center"><Check className="w-4 h-4" /></span>}
                          </button>
                        );
                      })}
                    </div>
                    {results.length < total && (
                      <div className="flex justify-center py-3">
                        <button type="button" onClick={() => run(ran, { more: true })} disabled={loading} className="h-10 px-5 rounded-full border border-zinc-200 text-sm text-zinc-700 hover:bg-zinc-50 inline-flex items-center gap-2">
                          {loading && <Loader2 className="w-4 h-4 animate-spin" />} Load more
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-center">
                    <span className="clara-orbit clara-orbit-sm mx-auto mb-3" aria-hidden="true"><span /><span /><span /></span>
                    <p className="mt-3 text-sm font-medium text-zinc-700">
                      {errorText || (ran ? `Nothing found for “${ran}”` : ready.length ? 'Search for a photo to get started' : 'No sources are switched on')}
                    </p>
                    <p className="mt-1 text-xs text-zinc-500">{ran ? 'Try fewer or English words.' : 'Ideas from the headline show up above.'}</p>
                  </div>
                )}
                {results.length > 0 && Object.keys(errors).length > 0 && (
                  <p className="text-xs text-zinc-400 text-center pb-2">Some sources didn't answer: {Object.keys(errors).join(', ')}</p>
                )}
              </div>
            </div>

            <aside className={`hidden lg:flex w-80 shrink-0 flex-col border-l border-zinc-100 bg-zinc-50/60 ${picked ? '' : 'items-center justify-center'}`}>
              {picked ? (
                <>
                  <div className="flex-1 overflow-y-auto p-5">
                    <div className="rounded-2xl overflow-hidden bg-zinc-200">
                      <img src={picked.preview} alt={picked.title} className="w-full h-auto block" />
                    </div>
                    {picked.title && <p className="mt-4 text-sm font-medium text-zinc-900 line-clamp-3 first-letter:uppercase">{picked.title}</p>}
                    <dl className="mt-4 space-y-2.5 text-sm">
                      <div className="flex justify-between gap-3"><dt className="text-zinc-500">Photo</dt><dd className="text-zinc-900 text-right truncate">{picked.author_url ? <a href={picked.author_url} target="_blank" rel="noreferrer" className="hover:underline">{picked.author}</a> : picked.author}</dd></div>
                      <div className="flex justify-between gap-3"><dt className="text-zinc-500">Source</dt><dd><SourceBadge provider={picked.provider} name={picked.provider_name} /></dd></div>
                      <div className="flex justify-between gap-3"><dt className="text-zinc-500">License</dt><dd className="text-right"><a href={picked.license_url} target="_blank" rel="noreferrer" className="text-zinc-900 hover:underline">{picked.license}</a></dd></div>
                      {picked.width && <div className="flex justify-between gap-3"><dt className="text-zinc-500">Size</dt><dd className="text-zinc-900">{picked.width} × {picked.height}</dd></div>}
                    </dl>
                    {picked.page_url && (
                      <a href={picked.page_url} target="_blank" rel="noreferrer" className="mt-4 inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-900">
                        View on {picked.provider_name} 
                      </a>
                    )}
                    <p className="mt-4 text-xs text-zinc-500 leading-relaxed">
                      The photo is copied into Clara and its credit is filled in under image rights.
                    </p>
                  </div>
                  <div className="p-5 border-t border-zinc-100">
                    <button type="button" onClick={use} disabled={saving} className="w-full h-11 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium inline-flex items-center justify-center gap-2 disabled:opacity-60" data-testid="stock-use-btn">
                      {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                      {target === 'inline' ? 'Insert in article' : 'Use as cover image'}
                    </button>
                  </div>
                </>
              ) : (
                <p className="px-8 text-center text-sm text-zinc-400">Pick a photo to see its credits.</p>
              )}
            </aside>
          </div>
        )}

        {/* Small screens: action bar instead of the side panel */}
        {view === 'photos' && picked && (
          <div className="lg:hidden flex items-center gap-3 px-5 py-3 border-t border-zinc-100">
            <img src={picked.thumb} alt="" className="w-10 h-10 rounded-lg object-cover" />
            <div className="min-w-0 flex-1 text-xs text-zinc-600 truncate">{picked.author} · {picked.provider_name}</div>
            <button type="button" onClick={use} disabled={saving} className="h-10 px-4 rounded-full bg-[#7380b6] text-white text-sm font-medium disabled:opacity-60">
              {target === 'inline' ? 'Insert' : 'Use'}
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
