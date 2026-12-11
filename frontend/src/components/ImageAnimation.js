import { useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { Clock, Code2, Film, Loader2, Sparkles, Trash2, Upload, Check } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from './ui/dialog';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

/* Animated featured image: a countdown over the photo, a small HTML/CSS scene,
   or an animated GIF / WebP / APNG. The server draws countdowns and scenes
   (one renderer for Clara and for websites); here they're shown in a sandboxed
   frame that can run only Clara's countdown script, nothing of the page. */

export function AnimatedImageFrame({ animation, imageUrl, videoUrl, className = '', testid }) {
  const [html, setHtml] = useState('');
  const key = useMemo(() => JSON.stringify([animation, imageUrl, videoUrl]), [animation, imageUrl, videoUrl]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      axios.post(`${API}/content/image-animation/render`, { animation, image_url: imageUrl || null, video_url: videoUrl || null }, { background: true })
        .then(({ data }) => { if (live) setHtml(data.html); })
        .catch(() => {});
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`relative w-full aspect-video overflow-hidden bg-zinc-900 ${className}`} data-testid={testid}>
      {html ? (
        <iframe title="Animated featured image" srcDoc={html} sandbox="allow-scripts" className="absolute inset-0 w-full h-full border-0" />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-zinc-400"><Loader2 className="w-5 h-5 animate-spin" /></div>
      )}
    </div>
  );
}

const STARTER_HTML = `<div class="scene">
  <div class="badge">LIVE</div>
  <h1>Social Club</h1>
  <p>Elke vrijdag 18:00 op GRK</p>
</div>`;

const STARTER_CSS = `.scene { position:absolute; inset:0; display:flex; flex-direction:column;
  align-items:center; justify-content:center; color:#fff; text-align:center;
  background: linear-gradient(120deg,#1e1b4b,#7380b6,#0ea5e9); background-size:300% 300%;
  animation: flow 8s ease infinite; font-family: system-ui, sans-serif; }
.scene h1 { font-size: 9cqw; margin: .2em 0 0; letter-spacing:-.02em; }
.scene p { font-size: 3cqw; opacity:.85; margin:.3em 0 0; }
.badge { font-size: 2.2cqw; font-weight:700; padding:.3em .8em; border-radius:999px;
  background:#ef4444; animation: pulse 1.4s ease-in-out infinite; }
@keyframes flow { 50% { background-position: 100% 50%; } }
@keyframes pulse { 50% { transform: scale(1.08); opacity:.8; } }`;

const TABS = [
  { id: 'countdown', label: 'Countdown', icon: Clock },
  { id: 'html', label: 'HTML / CSS', icon: Code2 },
  { id: 'gif', label: 'GIF or video', icon: Film },
];
const POSITIONS = [['top', 'Top'], ['center', 'Middle'], ['bottom', 'Bottom']];
const THEMES = [['glass', 'Glass'], ['dark', 'Dark'], ['light', 'Light'], ['brand', 'Colour']];
const LOOKS = [['clean', 'Clean'], ['flip', 'Flip clock']];

// datetime-local value <-> ISO with the browser's own time zone.
function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
function fromLocalInput(v) {
  if (!v) return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}
function defaultTarget() {
  const d = new Date(Date.now() + 3 * 24 * 3600 * 1000);
  d.setMinutes(0, 0, 0);
  return d.toISOString();
}

function Seg({ value, options, onChange, testid }) {
  return (
    <div className="flex gap-1 p-1 rounded-full bg-zinc-100 w-fit" role="radiogroup">
      {options.map(([v, label]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          data-testid={testid ? `${testid}-${v}` : undefined}
          className={`h-7 px-3 rounded-full text-xs ${value === v ? 'bg-white text-zinc-900 clara-soft' : 'text-zinc-500 hover:text-zinc-800'}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

const field = 'w-full h-9 px-3 rounded-xl bg-white border border-zinc-200 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-[#7380b6]/30';
const lab = 'block text-xs font-medium text-zinc-500 mb-1';

export function ImageAnimationBuilder({ open, onOpenChange, contentId, imageUrl, videoUrl, animation, onChanged, onUploadImage, onVideoChanged }) {
  const [tab, setTab] = useState('countdown');
  const [cd, setCd] = useState({});
  const [scene, setScene] = useState({ html: STARTER_HTML, css: STARTER_CSS, show_photo: false });
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const a = animation || {};
    setTab(a.kind === 'html' ? 'html' : 'countdown');
    setCd({
      target: a.countdown?.target || defaultTarget(),
      label: a.countdown?.label ?? 'Nog',
      ended_text: a.countdown?.ended_text ?? 'Nu live!',
      position: a.countdown?.position || 'bottom',
      theme: a.countdown?.theme || 'glass',
      accent: a.countdown?.accent || '#7380b6',
      show_days: a.countdown?.show_days !== false,
      look: a.countdown?.look || 'clean',
      show_labels: a.countdown?.show_labels !== false,
    });
    setScene(a.kind === 'html' ? { ...a.html } : { html: STARTER_HTML, css: STARTER_CSS, show_photo: false });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const draft = tab === 'countdown' ? { kind: 'countdown', countdown: cd }
    : tab === 'html' ? { kind: 'html', html: scene } : null;

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const { data } = await axios.put(`${API}/content/${contentId}/image-animation`, draft);
      onChanged?.(data.image_animation);
      toast.success('Animation saved');
      onOpenChange(false);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not save the animation');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    try {
      await axios.delete(`${API}/content/${contentId}/image-animation`);
      onChanged?.(null);
      toast.success('Animation removed');
      onOpenChange(false);
    } catch (e) {
      toast.error('Could not remove the animation');
    } finally {
      setSaving(false);
    }
  };

  const setC = (k) => (v) => setCd((p) => ({ ...p, [k]: v }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl max-h-[92vh] overflow-y-auto overflow-x-hidden rounded-[28px] bg-white border-zinc-200 p-6 [&>*]:min-w-0" data-testid="image-animation-builder">
        <DialogTitle className="text-lg text-zinc-900 flex items-center gap-2"><Sparkles className="w-5 h-5 text-[#7380b6]" /> Animate the featured image</DialogTitle>
        <DialogDescription className="text-sm text-zinc-500">
          Put a live countdown on the photo, build a small animated scene with HTML and CSS, or upload a moving image.
        </DialogDescription>

        <div className="mt-4 flex gap-1 p-1 rounded-full bg-zinc-100 w-fit" role="tablist">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              data-testid={`anim-tab-${id}`}
              className={`h-9 px-4 rounded-full text-sm inline-flex items-center gap-1.5 ${tab === id ? 'bg-white text-zinc-900 clara-soft' : 'text-zinc-500 hover:text-zinc-800'}`}>
              <Icon className="w-4 h-4" /> {label}
            </button>
          ))}
        </div>

        <div className="mt-5 grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] gap-6">
          {/* Settings */}
          <div className="space-y-4 min-w-0">
            {tab === 'countdown' && (
              <>
                <div>
                  <label className={lab} htmlFor="cd-target">Counts down to</label>
                  <input id="cd-target" type="datetime-local" className={field} data-testid="cd-target"
                    value={toLocalInput(cd.target)} onChange={(e) => setC('target')(fromLocalInput(e.target.value))} />
                </div>
                <div>
                  <label className={lab} htmlFor="cd-label">Text above the clock</label>
                  <input id="cd-label" className={field} maxLength={80} value={cd.label || ''} onChange={(e) => setC('label')(e.target.value)} placeholder="Nog" />
                </div>
                <div>
                  <label className={lab} htmlFor="cd-ended">When it reaches zero</label>
                  <input id="cd-ended" className={field} maxLength={80} value={cd.ended_text || ''} onChange={(e) => setC('ended_text')(e.target.value)} placeholder="Nu live!" />
                </div>
                <div>
                  <span className={lab}>Look</span>
                  <Seg value={cd.look} options={LOOKS} onChange={setC('look')} testid="cd-look" />
                </div>
                <div>
                  <span className={lab}>Place</span>
                  <Seg value={cd.position} options={POSITIONS} onChange={setC('position')} testid="cd-pos" />
                </div>
                <div>
                  <span className={lab}>Style</span>
                  <div className="flex items-center gap-3 flex-wrap">
                    <Seg value={cd.theme} options={THEMES} onChange={setC('theme')} testid="cd-theme" />
                    {cd.theme === 'brand' && (
                      <input type="color" aria-label="Colour" value={cd.accent} onChange={(e) => setC('accent')(e.target.value)}
                        className="w-9 h-9 rounded-full border border-zinc-200 cursor-pointer bg-white p-0.5" />
                    )}
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm text-zinc-700">
                  <input type="checkbox" checked={!!cd.show_days} onChange={(e) => setC('show_days')(e.target.checked)} />
                  Show days (otherwise hours keep counting up)
                </label>
                <label className="flex items-center gap-2 text-sm text-zinc-700">
                  <input type="checkbox" checked={!!cd.show_labels} onChange={(e) => setC('show_labels')(e.target.checked)} />
                  Show "days / hours / min / sec" under the numbers
                </label>
                {!imageUrl && <p className="text-xs text-amber-700">There's no photo yet: the countdown shows on a dark background.</p>}
              </>
            )}

            {tab === 'html' && (
              <>
                <div>
                  <label className={lab} htmlFor="sc-html">HTML</label>
                  <textarea id="sc-html" spellCheck={false} data-testid="scene-html"
                    className="w-full h-40 p-3 rounded-xl bg-zinc-50 border border-zinc-200 font-mono text-xs text-zinc-800 focus:outline-none focus:ring-2 focus:ring-[#7380b6]/30"
                    value={scene.html} onChange={(e) => setScene((s) => ({ ...s, html: e.target.value }))} />
                </div>
                <div>
                  <label className={lab} htmlFor="sc-css">CSS (animations with @keyframes work)</label>
                  <textarea id="sc-css" spellCheck={false} data-testid="scene-css"
                    className="w-full h-48 p-3 rounded-xl bg-zinc-50 border border-zinc-200 font-mono text-xs text-zinc-800 focus:outline-none focus:ring-2 focus:ring-[#7380b6]/30"
                    value={scene.css} onChange={(e) => setScene((s) => ({ ...s, css: e.target.value }))} />
                </div>
                <label className="flex items-center gap-2 text-sm text-zinc-700">
                  <input type="checkbox" checked={!!scene.show_photo} onChange={(e) => setScene((s) => ({ ...s, show_photo: e.target.checked }))} />
                  Photo behind the scene
                </label>
                <p className="text-xs text-zinc-500">
                  The frame is 16:9; size things with <code className="font-mono">cqw</code> / <code className="font-mono">cqh</code> so they scale.
                  Scripts aren't run; CSS animations are.
                </p>
              </>
            )}

            {tab === 'gif' && (
              <div className="space-y-3">
                <div className="rounded-2xl border-2 border-dashed border-zinc-200 p-6 text-center">
                  <Film className="w-6 h-6 mx-auto text-zinc-400" />
                  <p className="mt-2 text-sm text-zinc-700">Upload an animated GIF / WebP / APNG, or an MP4 / WebM video.</p>
                  <p className="text-xs text-zinc-500 mt-1">
                    A GIF replaces the photo. A video plays on a loop, without sound, in place of the photo; the photo stays as its cover
                    and for sites that can't play video. A countdown can run on top of either.
                  </p>
                  <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading} data-testid="anim-upload"
                    className="mt-4 inline-flex items-center gap-2 h-10 px-5 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-50">
                    {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} {uploading ? 'Uploading…' : 'Choose a file'}
                  </button>
                  <input ref={fileRef} type="file" accept="image/gif,image/webp,image/apng,image/png,video/mp4,video/webm" className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      if (f.type.startsWith('video/')) {
                        setUploading(true);
                        try {
                          const body = new FormData();
                          body.append('file', f);
                          const { data } = await axios.post(`${API}/content/${contentId}/featured-video`, body);
                          onVideoChanged?.(data.featured_video);
                          toast.success('Video added: it loops in place of the photo');
                        } catch (err) {
                          toast.error(err.response?.data?.detail || 'Could not upload the video');
                        } finally {
                          setUploading(false);
                        }
                      } else {
                        await onUploadImage?.(f);
                        onOpenChange(false);
                      }
                    }} />
                </div>
                {videoUrl && (
                  <div className="flex items-center justify-between gap-3 rounded-2xl bg-zinc-50 border border-zinc-200 px-3 py-2">
                    <span className="text-sm text-zinc-700 inline-flex items-center gap-2"><Film className="w-4 h-4 text-zinc-500" /> Looping video on</span>
                    <button type="button" data-testid="video-remove"
                      onClick={async () => {
                        try {
                          await axios.delete(`${API}/content/${contentId}/featured-video`);
                          onVideoChanged?.(null);
                          toast.success('Video removed');
                        } catch { toast.error('Could not remove the video'); }
                      }}
                      className="text-sm text-red-600 hover:underline">Remove video</button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Live preview */}
          <div className="min-w-0">
            <p className={lab}>Preview</p>
            <div className="rounded-2xl overflow-hidden border border-zinc-200">
              {tab === 'gif'
                ? <AnimatedImageFrame animation={animation || null} imageUrl={imageUrl} videoUrl={videoUrl} testid="anim-preview" />
                : <AnimatedImageFrame animation={draft} imageUrl={imageUrl} videoUrl={videoUrl} testid="anim-preview" />}
            </div>
            <p className="mt-2 text-xs text-zinc-500">
              Websites using the API get an <code className="font-mono">image_animation.embed_url</code> to show in a 16:9 frame; the plain photo stays in <code className="font-mono">image_url</code>.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 mt-6">
          {animation ? (
            <button type="button" onClick={remove} disabled={saving} data-testid="anim-remove"
              className="inline-flex items-center gap-1.5 h-10 px-4 rounded-full text-sm text-red-600 hover:bg-red-50 disabled:opacity-50">
              <Trash2 className="w-4 h-4" /> Remove animation
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button type="button" onClick={() => onOpenChange(false)} className="h-10 px-4 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Cancel</button>
            {tab !== 'gif' && (
              <button type="button" onClick={save} disabled={saving} data-testid="anim-save"
                className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-50">
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Save
              </button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
