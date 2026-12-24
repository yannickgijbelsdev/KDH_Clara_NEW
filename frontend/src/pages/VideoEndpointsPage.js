/* eslint-disable */
/**
 * VideoEndpointsPage
 * ------------------
 * Manages the reusable library of video endpoints. Each endpoint is either:
 *   - an embed (YouTube, Vimeo, Twitch, Dailymotion, raw iframe)  OR
 *   - an uploaded file (mp4 / webm / mov) pushed to S3  OR
 *   - live video from Clara Frames Studio (see VideoLinkDialog)
 *
 * Editors create, preview, and copy embed snippets here; shows in the
 * Calendar can link to one of these endpoints to expose video info via the
 * public API (`GET /api/videos`, `GET /api/videos/public/{id}`).
 */
import { useEffect, useMemo, useState } from 'react';
import LoadingSkeleton from '../components/shell/LoadingSkeleton';
import axios from 'axios';
import { toast } from 'sonner';
import { useMainSite } from '../context/MainSiteContext';
import { useAuth } from '../context/AuthContext';
import { uploadLargeVideo, isVideo } from '../utils/videoUpload';
import { VideoUploadProgress } from '../components/VideoUploadProgress';
import {
  Plus,
  Search,
  Trash2,
  Edit3,
  ExternalLink,
  Copy,
  Video as VideoIcon,
  Film,
  Megaphone,
  Image as ImageIcon,
  X,
  Play,
  Code as CodeIcon,
  ChevronDown,
  Radio,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '../components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Switch } from '../components/ui/switch';
import usePageTitle from '../hooks/usePageTitle';
import { confirmAction, promptText } from '../lib/dialogs';
import { PageHeader, HeaderButton, PageTabs } from '../components/shell/PageHeader';
import { sanitizeEmbed } from '../lib/sanitize';
import VideoLinkDialog from '../components/VideoLinkDialog';
import LiveCardVideo from '../components/LiveCardVideo';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const TYPES = [
  { value: 'show', label: 'Show', icon: VideoIcon },
  { value: 'ad', label: 'Advertisement', icon: Megaphone },
  { value: 'promo', label: 'Promo', icon: Film },
  { value: 'other', label: 'Other', icon: VideoIcon },
];

const PLATFORM_BADGES = {
  youtube: { label: 'YouTube', class: 'bg-[#7380b6]/15 text-[#5f6ca3] border-[#7380b6]/30' },
  vimeo: { label: 'Vimeo', class: 'bg-sky-100 text-sky-700 border-sky-200' },
  twitch: { label: 'Twitch', class: 'bg-violet-100 text-violet-700 border-violet-200' },
  dailymotion: { label: 'Dailymotion', class: 'bg-[#7380b6]/15 text-[#4a5583] border-[#7380b6]/30' },
  iframe: { label: 'Custom iframe', class: 'bg-zinc-100 text-zinc-700 border-zinc-200' },
  live: { label: 'Clara Frames', class: 'bg-rose-100 text-rose-700 border-rose-200' },
  upload: { label: 'Uploaded', class: 'bg-emerald-100 text-emerald-700 border-emerald-200' },
};

const REFRESH_MS = 20000; // how soon a card notices that a broadcast started or ended

const empty = { name: '', description: '', type: 'show', embed_code: '', uploaded_url: '', uploaded_key: '', poster_url: '', live_input: false, tags: [] };

export default function VideoEndpointsPage() {
  usePageTitle('Video Endpoints');
  const { mainSite } = useMainSite();
  const { } = useAuth();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');

  const [editing, setEditing] = useState(null); // null or item
  const [dialogOpen, setDialogOpen] = useState(false);
  const [draft, setDraft] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [previewItem, setPreviewItem] = useState(null);
  const [schedule, setSchedule] = useState([]);
  const [linkOpen, setLinkOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(true);

  const headers = useMemo(() => {
    const h = {};
    if (mainSite?.id) h['X-Main-Site-ID'] = mainSite.id;
    return h;
  }, [mainSite?.id]);

  const fetchAll = async () => {
    try {
      setLoading(true);
      const [list, sched] = await Promise.all([
        axios.get(`${API}/videos`, { headers }),
        axios.get(`${API}/videos/schedule/overview`, { headers }).catch(() => ({ data: [] })),
      ]);
      setItems(Array.isArray(list.data) ? list.data : []);
      setSchedule(Array.isArray(sched.data) ? sched.data : []);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to load video endpoints');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchAll(); /* eslint-disable-next-line */ }, [mainSite?.id]);

  useEffect(() => {
    let gone = false;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const { data } = await axios.get(`${API}/videos`, { headers });
        if (!gone && Array.isArray(data)) setItems(data);
      } catch { /* the next round tries again */ }
    }, REFRESH_MS);
    return () => { gone = true; clearInterval(timer); };
  }, [headers]);

  const openCreate = () => {
    setEditing(null);
    setDraft(empty);
    setDialogOpen(true);
  };
  const openEdit = (item) => {
    setEditing(item);
    setDraft({
      name: item.name || '',
      description: item.description || '',
      type: item.type || 'show',
      embed_code: item.embed_code || '',
      uploaded_url: item.uploaded_url || '',
      uploaded_key: item.uploaded_key || '',
      poster_url: item.poster_url || '',
      live_input: !!item.live_input,
      tags: item.tags || [],
    });
    setDialogOpen(true);
  };

  const save = async () => {
    if (!draft.name.trim()) { toast.error('Name is required'); return; }
    if (!draft.embed_code && !draft.uploaded_url && !draft.live_input) {
      toast.error('Provide an embed URL/code, upload a file or choose live video');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await axios.put(`${API}/videos/${editing.id}`, draft, { headers });
        toast.success('Video endpoint updated');
      } else {
        await axios.post(`${API}/videos`, draft, { headers });
        toast.success('Video endpoint created');
      }
      setDialogOpen(false);
      fetchAll();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (item) => {
    if (!await confirmAction(`Delete "${item.name}"? This cannot be undone.`)) return;
    try {
      await axios.delete(`${API}/videos/${item.id}`, { headers });
      toast.success('Deleted');
      fetchAll();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Delete failed');
    }
  };

  const onUploadFile = async (file) => {
    if (!file) return;
    if (!isVideo(file)) {
      toast.error(`Unsupported video type: ${file.type || file.name}`);
      return;
    }
    setUploading(true);
    setUploadProgress({ phase: 'uploading', percent: 0 });
    try {
      const res = await uploadLargeVideo(file, { target: 'video_endpoint', headers, onProgress: setUploadProgress });
      setDraft((d) => ({ ...d, uploaded_url: res.url, uploaded_key: res.key, embed_code: '' }));
      toast.success(`Upload complete (${(res.original_size / 1048576).toFixed(1)} MB → ${(res.size / 1048576).toFixed(1)} MB)`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const filtered = items.filter((it) => {
    if (typeFilter !== 'all' && it.type !== typeFilter) return false;
    if (!search.trim()) return true;
    const s = search.toLowerCase();
    return (it.name || '').toLowerCase().includes(s) || (it.description || '').toLowerCase().includes(s);
  });

  const copyEmbed = async (html) => {
    try {
      await navigator.clipboard.writeText(html || '');
      toast.success('Embed code copied to clipboard');
    } catch { toast.error('Copy failed'); }
  };

  return (
    <div data-testid="video-endpoints-page">
      <PageHeader
        title="Video endpoints"
        subtitle={<>Video embeds and uploaded ads to link to shows, exposed through <code className="bg-zinc-100 px-1 rounded">/api/videos</code>.</>}
        actions={(
          <>
            <HeaderButton icon={Radio} onClick={() => setLinkOpen(true)} data-testid="video-link-btn">Connect Clara Frames</HeaderButton>
            <HeaderButton primary icon={Plus} onClick={openCreate} data-testid="new-video-endpoint-btn">New endpoint</HeaderButton>
          </>
        )}
      />

      <div className="flex items-center gap-3 mb-6 flex-wrap">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or description"
            className="pl-9 bg-white"
            data-testid="video-search-input"
          />
        </div>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-44 bg-white" data-testid="video-type-filter">
            <SelectValue placeholder="All types" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {TYPES.map((t) => (
              <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Schedule overview — which endpoint is used by which shows */}
      {schedule.length > 0 && (
        <div className="mb-8 bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <button
            onClick={() => setScheduleOpen((o) => !o)}
            className="w-full flex items-center justify-between px-5 py-3 border-b border-zinc-100 hover:bg-zinc-50 transition"
            data-testid="schedule-overview-toggle"
          >
            <div className="flex items-center gap-2">
              <span className="font-semibold text-zinc-900">Scheduling overview</span>
              <span className="text-xs text-zinc-400">
                ({schedule.reduce((n, s) => n + s.show_count, 0)} show{schedule.reduce((n, s) => n + s.show_count, 0) === 1 ? '' : 's'} across {schedule.filter(s => s.show_count > 0).length} endpoint{schedule.filter(s => s.show_count > 0).length === 1 ? '' : 's'})
              </span>
            </div>
            <ChevronDown className={`w-4 h-4 text-zinc-400 transition ${scheduleOpen ? 'rotate-180' : ''}`} />
          </button>
          {scheduleOpen && (
            <div className="divide-y divide-zinc-100" data-testid="schedule-overview-body">
              {schedule.filter((s) => s.show_count > 0).length === 0 ? (
                <div className="px-5 py-6 text-center text-sm text-zinc-400">
                  No shows are linked to a video endpoint yet. Open a show's rundown and tick
                  <em className="mx-1">Send to Video Endpoint</em>.
                </div>
              ) : (
                schedule.filter((s) => s.show_count > 0).map(({ endpoint, shows }) => (
                  <div key={endpoint.id} className="px-5 py-3" data-testid={`schedule-endpoint-${endpoint.id}`}>
                    <div className="flex items-center gap-2 mb-2">
                      <span className="font-medium text-zinc-900">{endpoint.name}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-600">
                        {endpoint.platform || 'iframe'}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#7380b6]/10 text-[#5f6ca3]">
                        {endpoint.type}
                      </span>
                      <span className="ml-auto text-xs text-zinc-400">{shows.length} show{shows.length === 1 ? '' : 's'}</span>
                    </div>
                    <ul className="space-y-1 pl-1">
                      {shows.slice(0, 8).map((sh) => (
                        <li key={sh.id} className="flex items-center gap-2 text-xs text-zinc-600">
                          <span className="font-mono text-zinc-400 tabular-nums w-24">{sh.date || '—'}</span>
                          <span className="font-mono text-zinc-400 tabular-nums w-20">{sh.start_time}–{sh.end_time}</span>
                          <span className="text-zinc-800">{sh.title}</span>
                          {sh.is_recurring && (
                            <span className="text-[9px] px-1 py-0.5 rounded bg-violet-50 text-violet-600">recurring</span>
                          )}
                        </li>
                      ))}
                      {shows.length > 8 && (
                        <li className="text-[11px] text-zinc-400 pl-1">+{shows.length - 8} more…</li>
                      )}
                    </ul>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="w-full py-2"><LoadingSkeleton /></div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-16 border-2 border-dashed border-zinc-200 rounded-lg bg-zinc-50/50">
          <p className="text-zinc-500 text-sm">No video endpoints yet. Click "New endpoint" to add one.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((item) => {
            const badge = PLATFORM_BADGES[item.platform] || PLATFORM_BADGES.iframe;
            const TypeIcon = (TYPES.find((t) => t.value === item.type)?.icon) || VideoIcon;
            return (
              <div
                key={item.id}
                className="group bg-white border border-zinc-200 rounded-xl overflow-hidden hover:shadow-md transition"
                data-testid={`video-card-${item.id}`}
              >
                <div className="aspect-video bg-zinc-900 relative overflow-hidden">
                  {item.thumbnail_url ? (
                    <img
                      src={item.thumbnail_url}
                      alt={item.name}
                      className="w-full h-full object-cover"
                      onError={(e) => { e.currentTarget.style.display = 'none'; }}
                    />
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center text-zinc-500">
                      <ImageIcon className="w-10 h-10" />
                    </div>
                  )}
                  {/* The preview plays the same video, so one of the two is enough. */}
                  {item.is_live && !previewItem && <LiveCardVideo id={item.id} name={item.name} />}
                  <button
                    onClick={() => setPreviewItem(item)}
                    data-testid={`video-preview-${item.id}`}
                    className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 group-hover:opacity-100 transition"
                  >
                    <Play className="w-12 h-12 text-white" />
                  </button>
                  <div className="absolute top-2 left-2 flex gap-2">
                    <span className={`text-[10px] font-medium px-2 py-0.5 rounded border ${badge.class}`}>
                      {badge.label}
                    </span>
                    {item.is_live && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-rose-600 !text-white" data-testid={`video-live-${item.id}`}>LIVE</span>
                    )}
                  </div>
                </div>
                <div className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-semibold text-zinc-900 line-clamp-1">{item.name}</h3>
                    <span className="inline-flex items-center gap-1 text-[10px] text-zinc-500 bg-zinc-100 px-1.5 py-0.5 rounded">
                      {item.type}
                    </span>
                  </div>
                  {item.description && (
                    <p className="text-xs text-zinc-500 line-clamp-2">{item.description}</p>
                  )}
                  <div className="text-[10px] font-mono text-zinc-400 truncate" title={item.id}>
                    {item.id}
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-zinc-100">
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => copyEmbed(item.embed_html)}
                        className="p-1.5 text-zinc-400 hover:text-zinc-700 transition"
                        title="Copy embed HTML"
                        data-testid={`copy-embed-${item.id}`}
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setPreviewItem(item)}
                        className="p-1.5 text-zinc-400 hover:text-zinc-700 transition"
                        title="Preview"
                      >
                        <CodeIcon className="w-4 h-4" />
                      </button>
                      <a
                        href={item.platform === 'live' ? `${API}/videos/watch/${item.id}` : (item.embed_code || item.uploaded_url || '#')}
                        target="_blank"
                        rel="noreferrer"
                        className="p-1.5 text-zinc-400 hover:text-zinc-700 transition"
                        title="Open source"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => openEdit(item)}
                        className="p-1.5 text-zinc-400 hover:text-zinc-700 transition"
                        title="Edit"
                        data-testid={`edit-video-${item.id}`}
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => remove(item)}
                        className="p-1.5 text-zinc-400 hover:text-[#7380b6] transition"
                        title="Delete"
                        data-testid={`delete-video-${item.id}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="bg-white text-zinc-900 max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit video endpoint' : 'New video endpoint'}</DialogTitle>
            <DialogDescription className="text-zinc-500 text-sm">
              Paste a YouTube/Vimeo/Twitch URL or an &lt;iframe&gt; snippet — the platform is auto-detected.
              For ad files, use the upload button below.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 mt-2 min-w-0">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label className="text-xs">Name *</Label>
                <Input
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="e.g. Monday livestream"
                  data-testid="video-name-input"
                  className="mt-1.5"
                />
              </div>
              <div>
                <Label className="text-xs">Type</Label>
                <Select value={draft.type} onValueChange={(v) => setDraft({ ...draft, type: v })}>
                  <SelectTrigger className="mt-1.5" data-testid="video-type-input">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TYPES.map((t) => (
                      <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <Label className="text-xs">Description</Label>
              <Textarea
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                placeholder="Internal note — what is this video for?"
                rows={2}
                data-testid="video-description-input"
                className="mt-1.5"
              />
            </div>

            <div className="border border-zinc-200 rounded-lg p-3 bg-zinc-50/50">
              <Label className="text-xs font-semibold text-zinc-700">Source</Label>
              <label className="mt-2 flex items-start gap-3 rounded-md border border-zinc-200 bg-white px-3 py-2.5">
                <Switch
                  checked={draft.live_input}
                  onCheckedChange={(live_input) => setDraft({ ...draft, live_input, ...(live_input && { embed_code: '', uploaded_url: '', uploaded_key: '' }) })}
                  data-testid="video-live-input"
                />
                <span className="text-sm text-zinc-800">
                  Live from Clara Frames
                  <span className="block text-xs text-zinc-500">Shows the broadcast of Clara Frames Studio, no YouTube needed.</span>
                </span>
              </label>
              {!draft.live_input && <div className="mt-2 space-y-2">
                <Input
                  value={draft.embed_code}
                  onChange={(e) => setDraft({ ...draft, embed_code: e.target.value, uploaded_url: '', uploaded_key: '' })}
                  placeholder="https://www.youtube.com/watch?v=…  or  <iframe …></iframe>"
                  data-testid="video-embed-input"
                  className="font-mono text-sm bg-white"
                />
                <div className="flex items-center gap-2 text-xs text-zinc-400">
                  <div className="flex-1 h-px bg-zinc-200" />
                  <span>or</span>
                  <div className="flex-1 h-px bg-zinc-200" />
                </div>
                {draft.uploaded_url ? (
                  <div className="flex items-center justify-between gap-2 min-w-0 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2">
                    <span className="min-w-0 flex-1 text-xs text-emerald-700 truncate" title={draft.uploaded_url} data-testid="uploaded-url-display">
                      Uploaded: {draft.uploaded_url}
                    </span>
                    <button
                      onClick={() => setDraft({ ...draft, uploaded_url: '', uploaded_key: '' })}
                      className="shrink-0 text-emerald-700 hover:text-emerald-900 p-1"
                      data-testid="clear-uploaded-video-btn"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : uploading ? (
                  <VideoUploadProgress progress={uploadProgress} testId="video-endpoint-upload-progress" />
                ) : (
                  <label className="flex items-center justify-center gap-2 border-2 border-dashed border-zinc-300 hover:border-zinc-400 rounded-md py-4 cursor-pointer bg-white">
                    Upload video file (mp4/webm/mov/avi, max 2 GB — auto-compressed to 1080p)
                    <input
                      type="file"
                      accept="video/*,.mp4,.webm,.mov,.m4v,.avi,.ogg"
                      className="hidden"
                      onChange={(e) => onUploadFile(e.target.files?.[0])}
                      disabled={uploading}
                      data-testid="video-upload-input"
                    />
                  </label>
                )}
              </div>}
            </div>

            <div>
              <Label className="text-xs">Custom poster / thumbnail URL (optional)</Label>
              <Input
                value={draft.poster_url}
                onChange={(e) => setDraft({ ...draft, poster_url: e.target.value })}
                placeholder="https://… (auto-detected for YouTube)"
                data-testid="video-poster-input"
                className="mt-1.5"
              />
            </div>
          </div>

          <DialogFooter className="mt-4 gap-2">
            <Button
              variant="ghost"
              onClick={() => setDialogOpen(false)}
              disabled={saving}
              className="text-zinc-500"
              data-testid="video-cancel-btn"
            >
              Cancel
            </Button>
            <Button
              onClick={save}
              disabled={saving}
              className="bg-[#7380b6] !text-white [&_svg]:!text-white hover:bg-[#5f6ca3]"
              data-testid="video-save-btn"
            >
              {saving ? 'Saving…' : (editing ? 'Save changes' : 'Create endpoint')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <VideoLinkDialog open={linkOpen} onClose={() => setLinkOpen(false)} headers={headers} />

      {/* Preview dialog */}
      <Dialog open={!!previewItem} onOpenChange={(o) => !o && setPreviewItem(null)}>
        <DialogContent className="bg-white max-w-3xl w-[92vw] overflow-hidden p-6">
          <DialogHeader>
            <DialogTitle>{previewItem?.name}</DialogTitle>
            <DialogDescription className="text-zinc-500 text-sm">
              {PLATFORM_BADGES[previewItem?.platform]?.label || 'Embed'} preview
            </DialogDescription>
          </DialogHeader>
          {previewItem?.embed_html && (
            <div
              className="relative w-full rounded-lg overflow-hidden bg-black clara-video-preview"
              style={{ aspectRatio: '16 / 9' }}
              // eslint-disable-next-line react/no-danger
              dangerouslySetInnerHTML={{ __html: sanitizeEmbed(previewItem.embed_html) }}
            />
          )}
          <div className="mt-3">
            <Label className="text-[11px] text-zinc-400">Embed HTML</Label>
            <Textarea
              readOnly
              rows={3}
              value={previewItem?.embed_html || ''}
              className="font-mono text-xs mt-1"
              data-testid="preview-embed-textarea"
            />
            <div className="flex justify-end mt-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => copyEmbed(previewItem?.embed_html)}
              >
                Copy
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
