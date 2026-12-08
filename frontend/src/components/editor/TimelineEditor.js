import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import {
  ChevronDown, Copy, Film, Loader2, Magnet, Maximize2, Minus, Music, Pause, Play, Plus, Redo2, Scissors, Search,
  SkipBack, SkipForward, Trash2, Undo2, Volume2, VolumeX, X,
} from 'lucide-react';
import { Slider } from '../ui/slider';
import { Switch } from '../ui/switch';
import { TimelineClip, TRACK_H } from './TimelineClip';
import { useTimelinePlayer } from './useTimelinePlayer';
import { loadSource, pollRender, fmtTime, EDITOR_API } from './mediaEditorApi';

const newId = () => Math.random().toString(36).slice(2, 10);
const round = (v) => Math.round(v * 100) / 100;
const HEAD_W = 112;
const RULER_H = 28;
const len = (c) => c.out - c.in;

function IconBtn({ title, onClick, disabled, children, active, testid, className = '' }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`h-9 min-w-9 px-2 rounded-full inline-flex items-center justify-center gap-1.5 text-[13px] font-medium transition-colors disabled:opacity-35 ${active ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'} ${className}`}
      data-testid={testid}
    >
      {children}
    </button>
  );
}

/* The whole mix as one waveform: used as the preview for audio projects. */
function MixWave({ clips, sources, total, time, onSeek }) {
  const ref = useRef(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const w = cv.clientWidth * (window.devicePixelRatio || 1);
    const h = cv.clientHeight * (window.devicePixelRatio || 1);
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    if (!total) return;
    const mid = h / 2;
    const played = (time / total) * w;
    for (let x = 0; x < w; x += 3) {
      const t = (x / w) * total;
      let p = 0;
      clips.forEach((c) => {
        const pk = sources[c.asset_id]?.peaks;
        if (!pk || c.muted || t < c.start || t >= c.start + len(c)) return;
        const st = c.in + (t - c.start);
        p = Math.max(p, (pk.data[Math.min(pk.data.length - 1, Math.floor(st * pk.perSec))] || 0) * Math.min(1.5, c.volume));
      });
      const bar = Math.max(2, Math.min(1, p) * mid * 0.92);
      ctx.fillStyle = x < played ? '#7380b6' : 'rgba(115,128,182,.28)';
      ctx.fillRect(x, mid - bar, 2, bar * 2);
    }
  }, [clips, sources, total, time]);
  return (
    <canvas
      ref={ref}
      className="w-full h-full cursor-pointer"
      onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); onSeek(((e.clientX - r.left) / r.width) * total); }}
      data-testid="editor-mix-wave"
    />
  );
}

function Labeled({ label, value, children }) {
  return (
    <div>
      <div className="flex items-center justify-between text-xs text-zinc-500 mb-2"><span>{label}</span><span className="tabular-nums text-zinc-800">{value}</span></div>
      {children}
    </div>
  );
}

function Inspector({ clip, source, onChange, onCut, onDuplicate, onDelete }) {
  const max = Math.max(0.5, Math.min(10, len(clip) / 2));
  return (
    <div className="space-y-5" data-testid="clip-inspector">
      <div className="flex items-center gap-3">
        <span className={`w-10 h-10 rounded-xl flex items-center justify-center ${source?.kind === 'video' ? 'bg-amber-100 text-amber-700' : 'bg-[#7380b6]/15 text-[#5f6ca3]'}`}>
          {source?.kind === 'video' ? <Film className="w-4 h-4" /> : <Music className="w-4 h-4" />}
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-zinc-900 truncate">{source?.title || 'Clip'}</p>
          <p className="text-[11px] text-zinc-500 tabular-nums">at {fmtTime(clip.start)} · {fmtTime(len(clip))} long</p>
        </div>
      </div>
      <Labeled label="Volume" value={<span data-testid="clip-volume-value">{Math.round(clip.volume * 100)}%</span>}>
        <Slider min={0} max={200} step={5} value={[Math.round(clip.volume * 100)]} onValueChange={([v]) => onChange({ volume: v / 100 })} data-testid="clip-volume-slider" />
      </Labeled>
      <Labeled label="Fade in" value={`${clip.fade_in.toFixed(1)} s`}>
        <Slider min={0} max={max} step={0.1} value={[Math.min(clip.fade_in, max)]} onValueChange={([v]) => onChange({ fade_in: round(v) })} data-testid="clip-fade-in-input" />
      </Labeled>
      <Labeled label="Fade out" value={`${clip.fade_out.toFixed(1)} s`}>
        <Slider min={0} max={max} step={0.1} value={[Math.min(clip.fade_out, max)]} onValueChange={([v]) => onChange({ fade_out: round(v) })} data-testid="clip-fade-out-input" />
      </Labeled>
      <label className="flex items-center justify-between text-sm text-zinc-800 cursor-pointer">
        <span className="inline-flex items-center gap-2">{clip.muted ? <VolumeX className="w-4 h-4 text-zinc-400" /> : <Volume2 className="w-4 h-4 text-zinc-400" />} Mute this clip</span>
        <Switch checked={clip.muted} onCheckedChange={(v) => onChange({ muted: v })} data-testid="clip-mute-btn" />
      </label>
      <div className="grid grid-cols-3 gap-2 pt-1">
        <button type="button" onClick={onCut} className="h-16 rounded-2xl bg-zinc-50 hover:bg-zinc-100 text-[11px] text-zinc-700 flex flex-col items-center justify-center gap-1"><Scissors className="w-4 h-4" />Cut</button>
        <button type="button" onClick={onDuplicate} className="h-16 rounded-2xl bg-zinc-50 hover:bg-zinc-100 text-[11px] text-zinc-700 flex flex-col items-center justify-center gap-1"><Copy className="w-4 h-4" />Duplicate</button>
        <button type="button" onClick={onDelete} className="h-16 rounded-2xl bg-rose-50 hover:bg-rose-100 text-[11px] text-rose-700 flex flex-col items-center justify-center gap-1"><Trash2 className="w-4 h-4" />Delete</button>
      </div>
    </div>
  );
}

function Library({ items, query, setQuery, onAdd, adding }) {
  const shown = items.filter((a) => !query || (a.title || '').toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="flex flex-col min-h-0 h-full" data-testid="editor-library">
      <div className="relative mb-3">
        <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your media" className="w-full h-9 pl-8 pr-3 rounded-xl bg-zinc-100 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#7380b6]/40" />
      </div>
      <div className="flex-1 overflow-y-auto -mx-2">
        {shown.map((a) => (
          <button key={a.id} type="button" disabled={!!adding} onClick={() => onAdd(a.id)} className="w-full flex items-center gap-3 px-2 py-2 rounded-xl hover:bg-zinc-50 text-left disabled:opacity-50" data-testid={`library-item-${a.id}`}>
            <span className={`w-9 h-9 rounded-xl shrink-0 flex items-center justify-center ${a.kind === 'video' ? 'bg-amber-100 text-amber-700' : 'bg-[#7380b6]/15 text-[#5f6ca3]'}`}>
              {adding === a.id ? <Loader2 className="w-4 h-4 animate-spin" /> : a.kind === 'video' ? <Film className="w-4 h-4" /> : <Music className="w-4 h-4" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] text-zinc-900 truncate">{a.title}</span>
              <span className="block text-[11px] text-zinc-500">{a.duration_seconds ? fmtTime(a.duration_seconds).replace(/\.\d$/, '') : a.kind}</span>
            </span>
            <Plus className="w-4 h-4 text-zinc-400" />
          </button>
        ))}
        {!shown.length && <p className="px-2 py-6 text-center text-xs text-zinc-500">Nothing found.</p>}
      </div>
      <p className="mt-2 text-[11px] text-zinc-400">Added at the playhead.</p>
    </div>
  );
}

export default function TimelineEditor({ asset, onClose, onSaved }) {
  const kind = asset.kind;
  const [sources, setSources] = useState({});
  const [clips, setClips] = useState([]);
  const [tracks, setTracks] = useState(kind === 'video' ? 3 : 2);
  const [selected, setSelected] = useState(null);
  const [pps, setPps] = useState(40);
  const [title, setTitle] = useState(`${asset.title} (edit)`);
  const [library, setLibrary] = useState([]);
  const [libQuery, setLibQuery] = useState('');
  const [side, setSide] = useState('clip');
  const [adding, setAdding] = useState('');
  const [saveOpen, setSaveOpen] = useState(false);
  const [rendering, setRendering] = useState(null);
  const [loading, setLoading] = useState(true);
  const [snap, setSnap] = useState(true);
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);
  const stable = useRef(null);
  const travelling = useRef(false);
  const videoRef = useRef(null);
  const scrollRef = useRef(null);
  const { playing, time, total, play, pause, seek } = useTimelinePlayer(clips, sources, videoRef);

  useEffect(() => {
    loadSource(asset).then((s) => {
      setSources({ [asset.id]: s });
      const id = newId();
      const first = [{ id, asset_id: asset.id, track: 0, start: 0, in: 0, out: round(s.duration || 10), volume: 1, fade_in: 0, fade_out: 0, muted: false }];
      stable.current = first;
      setClips(first);
      setSelected(id);
      const w = scrollRef.current?.clientWidth || 900;
      setPps(Math.max(5, Math.min(200, Math.floor((w - HEAD_W - 40) / Math.max(1, s.duration || 10)))));
    }).catch(() => toast.error('Could not load the file')).finally(() => setLoading(false));
    Promise.all((kind === 'video' ? ['video', 'audio'] : ['audio']).map((k) => axios.get(`${EDITOR_API}/media`, { params: { kind: k } })))
      .then((rs) => setLibrary(rs.flatMap((r) => r.data))).catch(() => {});
  }, [asset, kind]);

  // Undo history: one step per pause in editing, so a drag or a slider is a single step.
  useEffect(() => {
    if (travelling.current) { travelling.current = false; stable.current = clips; return undefined; }
    if (stable.current === null || clips === stable.current) return undefined;
    const t = setTimeout(() => {
      setPast((p) => [...p.slice(-49), stable.current]);
      setFuture([]);
      stable.current = clips;
    }, 350);
    return () => clearTimeout(t);
  }, [clips]);

  const undo = useCallback(() => {
    if (!past.length) return;
    travelling.current = true;
    setFuture((f) => [clips, ...f]);
    setClips(past[past.length - 1]);
    setPast((p) => p.slice(0, -1));
  }, [past, clips]);

  const redo = useCallback(() => {
    if (!future.length) return;
    travelling.current = true;
    setPast((p) => [...p, clips]);
    setClips(future[0]);
    setFuture((f) => f.slice(1));
  }, [future, clips]);

  const update = (id, patch) => setClips((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const sel = clips.find((c) => c.id === selected);

  const snapTo = useCallback((value, id) => {
    if (!snap) return value;
    const limit = 8 / pps;
    const edges = [0, time];
    clips.forEach((c) => { if (c.id !== id) edges.push(c.start, c.start + len(c)); });
    let best = value;
    let dist = limit;
    edges.forEach((e) => { if (Math.abs(e - value) < dist) { dist = Math.abs(e - value); best = e; } });
    return best;
  }, [snap, pps, time, clips]);

  const onDrag = useCallback((id, mode, dt, dTrack, o) => {
    const dur = sources[o.asset_id]?.duration || o.out;
    if (mode === 'move') {
      let start = Math.max(0, o.start + dt);
      const snappedStart = snapTo(start, id);
      const snappedEnd = snapTo(start + len(o), id) - len(o);
      start = snappedStart !== start ? snappedStart : snappedEnd !== start ? Math.max(0, snappedEnd) : start;
      update(id, { start: round(start), track: Math.min(tracks - 1, Math.max(0, o.track + dTrack)) });
    }
    if (mode === 'trim-start') {
      const wanted = snapTo(o.start + dt, id) - o.start;
      const nin = Math.min(o.out - 0.1, Math.max(0, o.in + wanted, o.in - o.start));
      update(id, { in: round(nin), start: round(o.start + (nin - o.in)) });
    }
    if (mode === 'trim-end') {
      const end = snapTo(o.start + len(o) + dt, id);
      update(id, { out: round(Math.max(o.in + 0.1, Math.min(dur, o.in + (end - o.start)))) });
    }
  }, [sources, tracks, snapTo]);

  const split = useCallback(() => {
    const c = sel && time > sel.start && time < sel.start + len(sel) ? sel
      : clips.find((x) => time > x.start && time < x.start + len(x));
    if (!c) { toast.info('Move the playhead over a clip to cut it'); return; }
    const cut = round(c.in + (time - c.start));
    const b = { ...c, id: newId(), in: cut, start: round(time), fade_in: 0 };
    setClips((cs) => cs.flatMap((x) => (x.id === c.id ? [{ ...x, out: cut, fade_out: 0 }, b] : [x])));
    setSelected(b.id);
  }, [sel, clips, time]);

  const remove = useCallback(() => {
    if (!sel) return;
    setClips((cs) => cs.filter((c) => c.id !== sel.id));
    setSelected(null);
  }, [sel]);

  const duplicate = useCallback(() => {
    if (!sel) return;
    const copy = { ...sel, id: newId(), start: round(sel.start + len(sel)) };
    setClips((cs) => [...cs, copy]);
    setSelected(copy.id);
  }, [sel]);

  const addFromLibrary = async (id) => {
    const a = library.find((x) => x.id === id);
    if (!a) return;
    setAdding(id);
    try {
      const s = sources[id] || await loadSource(a);
      setSources((ss) => ({ ...ss, [id]: s }));
      const track = a.kind === 'video' ? 0 : Math.max(1, sel?.track || 1);
      const vEnd = clips.filter((x) => x.track === 0 && sources[x.asset_id]?.kind === 'video').reduce((m, x) => (time >= x.start && time < x.start + len(x) ? Math.max(m, x.start + len(x)) : m), -1);
      const at = a.kind === 'video' && vEnd >= 0 ? vEnd : time;
      const c = { id: newId(), asset_id: id, track: Math.min(track, tracks - 1), start: round(at), in: 0, out: round(s.duration || 10), volume: 1, fade_in: 0, fade_out: 0, muted: false };
      setClips((cs) => [...cs, c]);
      setSelected(c.id);
      setSide('clip');
    } catch {
      toast.error('Could not load that file');
    } finally {
      setAdding('');
    }
  };

  const fit = useCallback(() => {
    const w = scrollRef.current?.clientWidth || 900;
    setPps(Math.max(5, Math.min(200, Math.floor((w - 40) / Math.max(1, total || 10)))));
  }, [total]);

  useEffect(() => {
    const onKey = (e) => {
      if (saveOpen || rendering || ['INPUT', 'TEXTAREA'].includes(e.target.tagName) || e.target.closest?.('[role="slider"]')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicate(); return; }
      if (e.code === 'Space') { e.preventDefault(); if (playing) pause(); else play(); }
      else if (e.key === 's' || e.key === 'S') split();
      else if (e.key === 'Delete' || e.key === 'Backspace') remove();
      else if (e.key === 'ArrowLeft') { e.preventDefault(); seek(Math.max(0, time - (e.shiftKey ? 5 : 1))); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); seek(Math.min(total, time + (e.shiftKey ? 5 : 1))); }
      else if (e.key === 'Home') seek(0);
      else if (e.key === 'End') seek(total);
      else if (e.key === '+' || e.key === '=') setPps((p) => Math.min(200, Math.round(p * 1.25)));
      else if (e.key === '-') setPps((p) => Math.max(5, Math.round(p / 1.25)));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [playing, play, pause, split, remove, duplicate, undo, redo, seek, time, total, saveOpen, rendering]);

  const save = async (mode) => {
    setSaveOpen(false);
    pause();
    setRendering({ progress: 0 });
    try {
      const { data } = await axios.post(`${EDITOR_API}/media-editor/render`, {
        kind, title: title.trim() || asset.title, mode, original_asset_id: asset.id,
        clips: clips.map(({ id, ...c }) => c),
      });
      const job = await pollRender(data.id, (p) => setRendering({ progress: p }));
      toast.success(mode === 'new' ? 'Saved as a new file' : 'Original updated');
      onSaved?.({ ...job, mode });
    } catch (e) {
      toast.error(e.response?.data?.detail || e.message || 'Render failed');
    } finally {
      setRendering(null);
    }
  };

  // Scrub on the ruler or on an empty spot of the timeline.
  const scrub = (e) => {
    const area = e.currentTarget;
    const at = (ev) => {
      const r = area.getBoundingClientRect();
      seek(Math.max(0, Math.min(total || 0, (ev.clientX - r.left) / pps)));
    };
    at(e);
    const move = (ev) => at(ev);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const width = Math.max(scrollRef.current?.clientWidth || 800, (total + 8) * pps);
  const ticks = useMemo(() => {
    const step = pps >= 80 ? 1 : pps >= 30 ? 5 : pps >= 10 ? 10 : 30;
    return Array.from({ length: Math.ceil(width / pps / step) + 1 }, (_, i) => i * step);
  }, [pps, width]);
  const used = asset?.used_in?.length || 0;

  return (
    <div className="relative flex h-full flex-col gap-4" data-testid="timeline-editor">
      {/* Top bar */}
      <div className="flex items-center gap-2">
        <IconBtn title="Close" onClick={onClose} testid="editor-close-btn"><X className="w-4 h-4" /></IconBtn>
        <span className={`w-9 h-9 rounded-xl flex items-center justify-center ${kind === 'video' ? 'bg-amber-100 text-amber-700' : 'bg-[#7380b6]/15 text-[#5f6ca3]'}`}>
          {kind === 'video' ? <Film className="w-4 h-4" /> : <Music className="w-4 h-4" />}
        </span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} className="min-w-0 flex-1 max-w-md h-9 px-2 rounded-lg bg-transparent text-[15px] font-semibold text-zinc-900 hover:bg-zinc-50 focus:bg-zinc-50 focus:outline-none" data-testid="editor-title-input" />
        <div className="ml-auto flex items-center gap-1">
          <IconBtn title="Undo (Ctrl Z)" onClick={undo} disabled={!past.length} testid="editor-undo"><Undo2 className="w-4 h-4" /></IconBtn>
          <IconBtn title="Redo (Ctrl Shift Z)" onClick={redo} disabled={!future.length} testid="editor-redo"><Redo2 className="w-4 h-4" /></IconBtn>
          <span className="hidden sm:inline mx-2 text-xs text-zinc-500 tabular-nums">{fmtTime(total)}</span>
          <div className="relative">
            <button type="button" onClick={() => setSaveOpen((v) => !v)} disabled={loading || !!rendering || !clips.length} className="h-10 pl-5 pr-3 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-50" data-testid="editor-save-btn">
              Save <ChevronDown className="w-4 h-4" />
            </button>
            {saveOpen && (
              <div className="absolute right-0 top-12 z-50 w-80 rounded-2xl bg-white clara-soft shadow-[0_20px_50px_rgba(16,24,40,.2)] p-2" data-testid="save-mode-dialog">
                <button type="button" onClick={() => save('new')} className="w-full text-left rounded-xl px-3 py-2.5 hover:bg-zinc-50" data-testid="save-as-new-btn">
                  <span className="block text-sm font-medium text-zinc-900">Save as a new file</span>
                  <span className="block text-xs text-zinc-500">The original stays as it is.</span>
                </button>
                <button type="button" onClick={() => save('overwrite')} className="w-full text-left rounded-xl px-3 py-2.5 hover:bg-zinc-50" data-testid="save-overwrite-btn">
                  <span className="block text-sm font-medium text-zinc-900">Replace “{asset.title}”</span>
                  <span className="block text-xs text-zinc-500">{used ? <span className="text-amber-700" data-testid="save-overwrite-warning">Also changes it in {used} article{used === 1 ? '' : 's'}.</span> : 'Everywhere it is used, it changes too.'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Preview + side panel */}
      <div className="flex gap-4 min-h-0 flex-1">
        <div className="flex-1 min-w-0 flex flex-col gap-3">
          <div className={`relative flex-1 min-h-[180px] rounded-[22px] overflow-hidden flex items-center justify-center ${kind === 'video' ? '' : 'bg-zinc-50'}`} style={kind === 'video' ? { background: '#0b0d12' } : undefined} data-testid={kind === 'video' ? 'editor-video-preview' : 'editor-audio-preview'}>
            {kind === 'video' ? (
              <video ref={videoRef} muted playsInline className="h-full w-full object-contain" />
            ) : (
              <div className="absolute inset-x-6 inset-y-8"><MixWave clips={clips} sources={sources} total={total} time={time} onSeek={seek} /></div>
            )}
            {loading && <div className="absolute inset-0 flex items-center justify-center text-sm text-zinc-500"><Loader2 className="w-5 h-5 mr-2 animate-spin" />Loading {kind}…</div>}
          </div>
          <div className="flex items-center justify-center gap-1.5">
            <IconBtn title="To start (Home)" onClick={() => seek(0)}><SkipBack className="w-4 h-4" /></IconBtn>
            <IconBtn title="Back 5 s (Shift ←)" onClick={() => seek(Math.max(0, time - 5))}><span className="text-xs">−5s</span></IconBtn>
            <button type="button" onClick={playing ? pause : play} disabled={loading} className="w-12 h-12 rounded-full bg-zinc-900 text-white flex items-center justify-center hover:scale-105 transition-transform disabled:opacity-40" style={{ background: '#18181b', color: '#fff' }} data-testid="editor-play-btn">
              {playing ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-0.5" />}
            </button>
            <IconBtn title="Forward 5 s (Shift →)" onClick={() => seek(Math.min(total, time + 5))}><span className="text-xs">+5s</span></IconBtn>
            <IconBtn title="To end (End)" onClick={() => seek(total)}><SkipForward className="w-4 h-4" /></IconBtn>
            <span className="ml-3 font-mono text-sm tabular-nums text-zinc-700" data-testid="editor-time">{fmtTime(time)} <span className="text-zinc-400">/ {fmtTime(total)}</span></span>
          </div>
        </div>

        <aside className="hidden md:flex w-72 shrink-0 flex-col rounded-[22px] bg-white border border-zinc-100 p-4 min-h-0">
          <div className="flex p-1 rounded-full bg-zinc-100 mb-4 shrink-0">
            {[['clip', 'Clip'], ['media', 'Add media']].map(([id, label]) => (
              <button key={id} type="button" onClick={() => setSide(id)} className={`flex-1 h-8 rounded-full text-[13px] font-medium ${side === id ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500 hover:text-zinc-900'}`} data-testid={`editor-side-${id}`}>{label}</button>
            ))}
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto">
            {side === 'media' ? (
              <Library items={library} query={libQuery} setQuery={setLibQuery} onAdd={addFromLibrary} adding={adding} />
            ) : sel ? (
              <Inspector clip={sel} source={sources[sel.asset_id]} onChange={(p) => update(sel.id, p)} onCut={split} onDuplicate={duplicate} onDelete={remove} />
            ) : (
              <div className="text-sm text-zinc-500 space-y-4">
                <p>Select a clip to change its volume, fades or to cut it.</p>
                <div className="rounded-2xl bg-zinc-50 p-3 text-xs space-y-1.5">
                  {[['Space', 'Play / pause'], ['S', 'Cut at playhead'], ['⌫', 'Delete clip'], ['Ctrl D', 'Duplicate'], ['Ctrl Z', 'Undo'], ['← →', 'Move playhead'], ['+ −', 'Zoom']].map(([k, v]) => (
                    <div key={k} className="flex justify-between"><span>{v}</span><kbd className="px-1.5 rounded bg-white border border-zinc-200 text-zinc-700 font-sans">{k}</kbd></div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Timeline */}
      <div className="shrink-0 rounded-[22px] bg-white border border-zinc-100 overflow-hidden">
        <div className="flex items-center gap-1 px-3 py-2 border-b border-zinc-100">
          <IconBtn title="Cut at playhead (S)" onClick={split} testid="editor-split-btn"><Scissors className="w-4 h-4" /><span className="hidden lg:inline">Cut</span></IconBtn>
          <IconBtn title="Duplicate (Ctrl D)" onClick={duplicate} disabled={!sel}><Copy className="w-4 h-4" /><span className="hidden lg:inline">Duplicate</span></IconBtn>
          <IconBtn title="Delete (⌫)" onClick={remove} disabled={!sel} testid="editor-delete-clip-btn"><Trash2 className="w-4 h-4" /><span className="hidden lg:inline">Delete</span></IconBtn>
          <span className="w-px h-5 bg-zinc-200 mx-1" />
          <IconBtn title="Add media" onClick={() => setSide('media')} testid="editor-add-from-library"><Plus className="w-4 h-4" /><span className="hidden lg:inline">Media</span></IconBtn>
          <IconBtn title="Snap to clips and playhead" onClick={() => setSnap((v) => !v)} active={snap}><Magnet className="w-4 h-4" /></IconBtn>
          <div className="ml-auto flex items-center gap-1">
            <IconBtn title="Zoom out (−)" onClick={() => setPps((p) => Math.max(5, Math.round(p / 1.25)))}><Minus className="w-4 h-4" /></IconBtn>
            <div className="w-28"><Slider min={5} max={200} step={1} value={[pps]} onValueChange={([v]) => setPps(v)} data-testid="editor-zoom-slider" /></div>
            <IconBtn title="Zoom in (+)" onClick={() => setPps((p) => Math.min(200, Math.round(p * 1.25)))}><Plus className="w-4 h-4" /></IconBtn>
            <IconBtn title="Fit to width" onClick={fit}><Maximize2 className="w-4 h-4" /></IconBtn>
          </div>
        </div>
        <div className="flex max-h-[38vh] overflow-y-auto" data-testid="editor-timeline">
          <div className="shrink-0 border-r border-zinc-100 bg-white" style={{ width: HEAD_W }}>
            <div style={{ height: RULER_H }} className="border-b border-zinc-100" />
            {Array.from({ length: tracks }, (_, i) => (
              <div key={i} className="flex items-center gap-2 px-3 border-b border-zinc-100 text-xs text-zinc-600" style={{ height: TRACK_H }}>
                {kind === 'video' && i === 0 ? <Film className="w-3.5 h-3.5 text-amber-600" /> : <Music className="w-3.5 h-3.5 text-[#7380b6]" />}
                {kind === 'video' && i === 0 ? 'Video' : `Audio ${kind === 'video' ? i : i + 1}`}
              </div>
            ))}
            <button type="button" onClick={() => setTracks((t) => Math.min(8, t + 1))} disabled={tracks >= 8} className="w-full h-9 text-[11px] text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50 inline-flex items-center justify-center gap-1 disabled:opacity-40" data-testid="editor-add-track-btn">
              <Plus className="w-3 h-3" /> Track
            </button>
          </div>
          <div ref={scrollRef} className="relative flex-1 overflow-x-auto">
            <div className="relative" style={{ width, height: RULER_H + tracks * TRACK_H + 36 }}>
              <div className="sticky top-0 z-30 cursor-ew-resize border-b border-zinc-100 bg-white" style={{ height: RULER_H }} onPointerDown={scrub} data-testid="editor-ruler">
                {ticks.map((t) => (
                  <span key={t} className="absolute bottom-0 h-2 border-l border-zinc-300" style={{ left: t * pps }}>
                    <span className="absolute -top-4 left-1 text-[10px] text-zinc-400 tabular-nums whitespace-nowrap">{fmtTime(t).replace(/\.\d$/, '')}</span>
                  </span>
                ))}
              </div>
              <div className="relative" style={{ height: tracks * TRACK_H }} onPointerDown={(e) => { setSelected(null); scrub(e); }}>
                {Array.from({ length: tracks }, (_, i) => (
                  <div key={i} className={`absolute left-0 right-0 border-b border-zinc-100 ${i % 2 ? 'bg-zinc-50/60' : ''}`} style={{ top: i * TRACK_H, height: TRACK_H }} />
                ))}
                {clips.map((c) => (
                  <TimelineClip key={c.id} clip={c} source={sources[c.asset_id]} pps={pps} selected={c.id === selected} onSelect={setSelected} onDrag={onDrag} />
                ))}
              </div>
              <div className="pointer-events-none absolute top-0 z-40" style={{ left: time * pps, height: RULER_H + tracks * TRACK_H }} data-testid="editor-playhead">
                <span className="absolute -left-[5px] top-1 w-[11px] h-[11px] rounded-[3px] rotate-45" style={{ background: '#f43f5e' }} />
                <span className="absolute left-0 top-0 h-full w-px" style={{ background: '#f43f5e' }} />
              </div>
            </div>
          </div>
        </div>
      </div>

      {rendering && (
        <div className="absolute inset-0 z-50 rounded-[22px] bg-white/80 backdrop-blur-sm flex items-center justify-center" data-testid="editor-rendering">
          <div className="w-72 text-center">
            <Loader2 className="w-6 h-6 mx-auto animate-spin text-[#7380b6]" />
            <p className="mt-3 text-sm font-medium text-zinc-900">Rendering your edit…</p>
            <div className="mt-3 h-1.5 rounded-full bg-zinc-200 overflow-hidden"><div className="h-full rounded-full bg-[#7380b6] transition-all" style={{ width: `${rendering.progress || 2}%` }} /></div>
            <p className="mt-2 text-xs text-zinc-500 tabular-nums">{rendering.progress || 0}%</p>
          </div>
        </div>
      )}
    </div>
  );
}
