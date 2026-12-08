import { useEffect, useMemo, useState } from 'react';
import LoadingSkeleton from '../../components/shell/LoadingSkeleton';
import { Link as RouterLink, useParams } from 'react-router-dom';
import axios from 'axios';
import { format, parseISO } from 'date-fns';
import { toast } from 'sonner';
import { Check, ExternalLink, ImageOff, Loader2, RotateCw, X } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '../ui/dialog';
import { Switch } from '../ui/switch';
import { Textarea } from '../ui/textarea';
import SocialPreview, { NETWORKS, NetworkMark } from './SocialPreview';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const STATUS_STYLE = {
  published: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  scheduled: 'bg-violet-50 text-violet-700 border-violet-200',
  failed: 'bg-rose-50 text-rose-600 border-rose-200',
  cancelled: 'bg-zinc-100 text-zinc-500 border-zinc-200',
  queued: 'bg-zinc-100 text-zinc-500 border-zinc-200',
  publishing: 'bg-zinc-100 text-zinc-500 border-zinc-200',
};

function defaultText(draft, network) {
  const tags = (draft.defaults?.hashtags || '').trim();
  const parts = [draft.title, draft.excerpt].filter(Boolean);
  let text = parts.join('\n\n');
  if (network === 'instagram' && draft.link) text += '\n\nFull story: link in bio';
  if (tags) text += `\n\n${tags}`;
  return text.trim();
}

function localInputValue(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function ShareToSocialDialog({ open, onOpenChange, contentId }) {
  const { mainSiteSlug } = useParams();
  const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState([]);
  const [sameText, setSameText] = useState(true);
  const [texts, setTexts] = useState({});
  const [includeLink, setIncludeLink] = useState(true);
  const [when, setWhen] = useState('now');
  const [scheduledAt, setScheduledAt] = useState('');
  const [previewId, setPreviewId] = useState(null);
  const [sending, setSending] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await axios.get(`${API}/social/content/${contentId}/draft`);
      setDraft(data);
      const on = data.accounts.filter((a) => a.default_on !== false && a.status !== 'expired');
      setSelected(on.map((a) => a.id));
      setPreviewId(on[0]?.id || data.accounts[0]?.id || null);
      const t = { all: defaultText(data, 'facebook') };
      data.accounts.forEach((a) => { t[a.id] = defaultText(data, a.network); });
      setTexts(t);
      setIncludeLink(data.defaults?.include_link !== false && !!data.link);
      const later = new Date(Date.now() + 60 * 60 * 1000);
      later.setMinutes(0, 0, 0);
      setScheduledAt(localInputValue(later));
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not load share options');
      onOpenChange(false);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && contentId) {
      setWhen('now');
      setSameText(true);
      load();
    }
    if (!open) setDraft(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, contentId]);

  const accounts = draft?.accounts || [];
  const chosen = accounts.filter((a) => selected.includes(a.id));
  const previewAccount = accounts.find((a) => a.id === previewId) || chosen[0];
  const textFor = (acc) => (sameText ? texts.all : texts[acc.id]) || '';

  const problems = useMemo(() => {
    if (!draft) return [];
    const out = [];
    chosen.forEach((a) => {
      const limit = draft.limits?.[a.network] || 3000;
      const t = textFor(a);
      if (!t.trim()) out.push(`${a.name}: text is empty`);
      if (t.length > limit) out.push(`${a.name}: ${t.length - limit} characters over the limit`);
      if (a.network === 'instagram' && !draft.image_url) out.push(`${a.name}: needs an image`);
    });
    if (includeLink && !draft.link) out.push('This item has no public link yet');
    if (when === 'later' && (!scheduledAt || new Date(scheduledAt) <= new Date())) out.push('Pick a time in the future');
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, chosen, texts, sameText, includeLink, when, scheduledAt]);

  const toggle = (id) => {
    setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    if (!selected.includes(id)) setPreviewId(id);
  };

  const submit = async () => {
    if (!chosen.length || problems.length) return;
    setSending(true);
    try {
      const { data } = await axios.post(`${API}/social/posts`, {
        content_id: contentId,
        channels: chosen.map((a) => ({ account_id: a.id, text: textFor(a) })),
        include_link: includeLink,
        scheduled_at: when === 'later' ? new Date(scheduledAt).toISOString() : null,
      });
      const failed = data.results.filter((r) => r.status === 'failed');
      if (when === 'later') toast.success(`Scheduled on ${chosen.length} channel${chosen.length === 1 ? '' : 's'}`);
      else if (!failed.length) toast.success(`Shared on ${chosen.length} channel${chosen.length === 1 ? '' : 's'}`);
      else toast.error(`${failed.length} of ${chosen.length} failed: ${failed[0].error}`);
      if (!failed.length) onOpenChange(false);
      else load();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Sharing failed');
    } finally {
      setSending(false);
    }
  };

  const cancelScheduled = async (id) => {
    try {
      await axios.delete(`${API}/social/posts/${id}`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not cancel');
    }
  };

  const retry = async (id) => {
    try {
      const { data } = await axios.post(`${API}/social/posts/${id}/retry`);
      data.status === 'published' ? toast.success('Posted') : toast.error(data.error || 'Failed again');
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Retry failed');
    }
  };

  const setupLink = mainSiteSlug ? `/${mainSiteSlug}/social` : '/social';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent hideClose className="max-w-5xl p-0 overflow-hidden rounded-[28px] bg-white border-zinc-200 gap-0">
        <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-zinc-100">
          <div className="min-w-0">
            <DialogTitle className="text-lg font-semibold text-zinc-900">Share to social</DialogTitle>
            <DialogDescription className="text-sm text-zinc-500 truncate">{draft?.title || 'Loading…'}</DialogDescription>
          </div>
          <button type="button" onClick={() => onOpenChange(false)} className="w-9 h-9 rounded-full hover:bg-zinc-100 flex items-center justify-center text-zinc-500" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        {loading || !draft ? (
          <div className="w-full py-2"><LoadingSkeleton /></div>
        ) : accounts.length === 0 ? (
          <div className="p-10 text-center">
            <div className="flex justify-center gap-2 mb-4">
              <NetworkMark network="facebook" className="w-8 h-8" />
              <NetworkMark network="instagram" className="w-8 h-8" />
              <NetworkMark network="linkedin" className="w-8 h-8" />
            </div>
            <h3 className="text-base font-semibold text-zinc-900">No channels connected yet</h3>
            <p className="text-sm text-zinc-500 mt-1 mb-5">An admin connects Facebook, Instagram and LinkedIn once for this site.</p>
            <RouterLink to={setupLink} onClick={() => onOpenChange(false)} className="inline-flex items-center gap-2 px-4 h-10 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium">
              Set up channels
            </RouterLink>
          </div>
        ) : (
          <div className="grid lg:grid-cols-[1fr_440px] max-h-[78vh]">
            <div className="p-6 space-y-5 overflow-y-auto">
              <section>
                <div className="text-xs font-medium text-zinc-400 mb-2">Channels</div>
                <div className="flex flex-wrap gap-2">
                  {accounts.map((a) => {
                    const on = selected.includes(a.id);
                    const expired = a.status === 'expired';
                    return (
                      <button
                        key={a.id}
                        type="button"
                        disabled={expired}
                        onClick={() => toggle(a.id)}
                        title={expired ? 'Sign-in expired. Reconnect in Social channels.' : a.name}
                        className={`flex items-center gap-2 pl-2 pr-3 h-10 rounded-full border text-sm transition-colors ${
                          on ? 'border-[#7380b6] bg-[#7380b6]/10 text-zinc-900' : 'border-zinc-200 text-zinc-500 hover:bg-zinc-50'
                        } ${expired ? 'opacity-50 cursor-not-allowed' : ''}`}
                      >
                        <NetworkMark network={a.network} className="w-5 h-5" />
                        <span className="max-w-[160px] truncate">{a.handle && a.network === 'instagram' ? `@${a.handle}` : a.name}</span>
                        {on && <Check className="w-3.5 h-3.5 text-[#7380b6]" />}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section>
                <div className="flex items-center justify-between mb-2">
                  <div className="text-xs font-medium text-zinc-400">Text</div>
                  <label className="flex items-center gap-2 text-xs text-zinc-500">
                    Same text everywhere
                    <Switch checked={sameText} onCheckedChange={setSameText} />
                  </label>
                </div>
                {sameText ? (
                  <TextBox
                    value={texts.all || ''}
                    onChange={(v) => setTexts((t) => ({ ...t, all: v }))}
                    limit={Math.min(...(chosen.length ? chosen : accounts).map((a) => draft.limits?.[a.network] || 3000))}
                  />
                ) : (
                  <div className="space-y-3">
                    {chosen.map((a) => (
                      <div key={a.id}>
                        <div className="flex items-center gap-2 text-xs text-zinc-500 mb-1.5">
                          <NetworkMark network={a.network} className="w-3.5 h-3.5" /> {a.name}
                        </div>
                        <TextBox
                          value={texts[a.id] || ''}
                          onChange={(v) => setTexts((t) => ({ ...t, [a.id]: v }))}
                          onFocus={() => setPreviewId(a.id)}
                          limit={draft.limits?.[a.network] || 3000}
                        />
                      </div>
                    ))}
                    {!chosen.length && <p className="text-sm text-zinc-400">Pick a channel first.</p>}
                  </div>
                )}
              </section>

              <section className="grid sm:grid-cols-2 gap-3">
                <div className="rounded-2xl border border-zinc-200 p-3 flex items-center gap-3">
                  {draft.image_url ? (
                    <img src={draft.image_url} alt="" className="w-12 h-12 rounded-xl object-cover" />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-zinc-100 flex items-center justify-center text-zinc-400"><ImageOff className="w-4 h-4" /></div>
                  )}
                  <div className="text-sm min-w-0">
                    <div className="text-zinc-900 font-medium">Image</div>
                    <div className="text-zinc-500 text-xs truncate">{draft.image_url ? 'Featured image' : 'No featured image'}</div>
                  </div>
                </div>
                <div className="rounded-2xl border border-zinc-200 p-3 flex items-center gap-3">
                  <div className="text-sm min-w-0 flex-1">
                    <div className="text-zinc-900 font-medium">Link to article</div>
                    <div className="text-zinc-500 text-xs truncate">{draft.link || 'Not published yet'}</div>
                  </div>
                  <Switch checked={includeLink} disabled={!draft.link} onCheckedChange={setIncludeLink} />
                </div>
              </section>

              <section>
                <div className="text-xs font-medium text-zinc-400 mb-2">When</div>
                <div className="flex flex-wrap items-center gap-2">
                  {[['now', 'Post now'], ['later', 'Schedule']].map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setWhen(k)}
                      className={`px-4 h-9 rounded-full text-sm border ${when === k ? 'bg-zinc-900 text-white border-zinc-900' : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50'}`}
                    >
                      {label}
                    </button>
                  ))}
                  {when === 'later' && (
                    <input
                      type="datetime-local"
                      value={scheduledAt}
                      min={localInputValue(new Date())}
                      onChange={(e) => setScheduledAt(e.target.value)}
                      className="h-9 px-3 rounded-full border border-zinc-200 bg-white text-sm text-zinc-900"
                    />
                  )}
                </div>
              </section>

              {draft.history?.length > 0 && (
                <section>
                  <div className="text-xs font-medium text-zinc-400 mb-2">Earlier shares</div>
                  <div className="divide-y divide-zinc-100 rounded-2xl border border-zinc-200">
                    {draft.history.slice(0, 8).map((p) => (
                      <div key={p.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                        <NetworkMark network={p.network} className="w-4 h-4 shrink-0" />
                        <span className="text-zinc-700 truncate flex-1">{p.account_name}</span>
                        <span className="text-xs text-zinc-400 whitespace-nowrap">
                          {format(parseISO(p.scheduled_at && p.status === 'scheduled' ? p.scheduled_at : (p.published_at || p.created_at)), 'd MMM, HH:mm')}
                        </span>
                        <span className={`text-[11px] px-2 py-0.5 rounded-full border capitalize ${STATUS_STYLE[p.status] || STATUS_STYLE.queued}`} title={p.error || ''}>
                          {p.status}
                        </span>
                        {p.permalink && (
                          <a href={p.permalink} target="_blank" rel="noreferrer" className="text-zinc-400 hover:text-zinc-700" title="Open post"><ExternalLink className="w-3.5 h-3.5" /></a>
                        )}
                        {p.status === 'scheduled' && (
                          <button type="button" onClick={() => cancelScheduled(p.id)} className="text-xs text-zinc-500 hover:text-zinc-900">Cancel</button>
                        )}
                        {p.status === 'failed' && (
                          <button type="button" onClick={() => retry(p.id)} className="text-zinc-400 hover:text-zinc-700" title="Try again"><RotateCw className="w-3.5 h-3.5" /></button>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>

            <div className="bg-zinc-50 border-l border-zinc-100 p-5 flex flex-col min-h-0">
              <div className="flex gap-1 mb-4 flex-wrap">
                {(chosen.length ? chosen : accounts.slice(0, 1)).map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setPreviewId(a.id)}
                    className={`flex items-center gap-1.5 px-3 h-8 rounded-full text-xs ${previewAccount?.id === a.id ? 'bg-white text-zinc-900 clara-soft' : 'text-zinc-500 hover:text-zinc-800'}`}
                  >
                    <NetworkMark network={a.network} className="w-3.5 h-3.5" /> {NETWORKS[a.network]?.label}
                  </button>
                ))}
              </div>
              <div className="flex-1 overflow-y-auto pr-1">
                {previewAccount && (
                  <SocialPreview
                    network={previewAccount.network}
                    account={previewAccount}
                    text={textFor(previewAccount)}
                    link={includeLink && previewAccount.network !== 'instagram' ? draft.link : null}
                    image={draft.image_url}
                    title={draft.title}
                    description={draft.excerpt}
                  />
                )}
              </div>
              <p className="text-[11px] text-zinc-400 mt-3">Preview. The network decides the final layout.</p>
            </div>
          </div>
        )}

        {draft && accounts.length > 0 && (
          <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-zinc-100">
            <div className="text-xs text-rose-600 min-h-[1rem] truncate">{chosen.length ? problems[0] || '' : 'Pick at least one channel'}</div>
            <div className="flex items-center gap-2 shrink-0">
              <button type="button" onClick={() => onOpenChange(false)} className="px-4 h-10 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Cancel</button>
              <button
                type="button"
                disabled={sending || !chosen.length || problems.length > 0}
                onClick={submit}
                className="inline-flex items-center gap-2 px-5 h-10 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : when === 'later' ? null : null}
                {when === 'later' ? 'Schedule' : 'Share now'}
              </button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function TextBox({ value, onChange, onFocus, limit }) {
  const over = value.length > limit;
  return (
    <div className="relative">
      <Textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={onFocus}
        rows={6}
        className="rounded-2xl border-zinc-200 bg-white text-zinc-900 text-sm resize-y pb-7"
      />
      <span className={`absolute right-3 bottom-2 text-[11px] ${over ? 'text-rose-600' : 'text-zinc-400'}`}>
        {value.length.toLocaleString('en-GB')} / {limit.toLocaleString('en-GB')}
      </span>
    </div>
  );
}
