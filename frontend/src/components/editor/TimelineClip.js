import { useEffect, useRef } from 'react';

export const TRACK_H = 60;

const COLORS = {
  video: { bg: '#f3c66b', fg: '#5b3a00', wave: 'rgba(91,58,0,.45)' },
  audio: { bg: '#7380b6', fg: '#ffffff', wave: 'rgba(255,255,255,.8)' },
};

const Wave = ({ peaks, inS, outS, width, color }) => {
  const ref = useRef(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const w = Math.max(1, Math.min(4000, Math.round(width)));
    cv.width = w;
    cv.height = TRACK_H - 22;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, w, cv.height);
    if (!peaks) return;
    ctx.fillStyle = color;
    const mid = cv.height / 2;
    for (let x = 0; x < w; x += 2) {
      const t = inS + ((outS - inS) * x) / w;
      const p = peaks.data[Math.min(peaks.data.length - 1, Math.floor(t * peaks.perSec))] || 0;
      const h = Math.max(1, p * mid);
      ctx.fillRect(x, mid - h, 1.4, h * 2);
    }
  }, [peaks, inS, outS, width, color]);
  return <canvas ref={ref} className="absolute left-0 bottom-0 h-[calc(100%-20px)] w-full pointer-events-none" />;
};

// One clip: drag the body to move (also to another track), drag an edge to trim.
export const TimelineClip = ({ clip, source, pps, selected, onSelect, onDrag }) => {
  const width = (clip.out - clip.in) * pps;
  const c = COLORS[source?.kind === 'video' ? 'video' : 'audio'];
  const startDrag = (e, mode) => {
    e.stopPropagation();
    e.preventDefault();
    onSelect(clip.id);
    const x0 = e.clientX;
    const y0 = e.clientY;
    const orig = { ...clip };
    const move = (ev) => onDrag(clip.id, mode, (ev.clientX - x0) / pps, Math.round((ev.clientY - y0) / TRACK_H), orig);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <div
      className={`group absolute rounded-xl overflow-hidden select-none cursor-grab active:cursor-grabbing transition-shadow ${selected ? 'shadow-[0_0_0_2px_#1f2547,0_6px_18px_rgba(31,37,71,.35)]' : 'hover:shadow-[0_0_0_1px_rgba(31,37,71,.35)]'} ${clip.muted ? 'opacity-45' : ''}`}
      style={{ left: clip.start * pps, width: Math.max(8, width), height: TRACK_H - 10, top: clip.track * TRACK_H + 5, background: c.bg }}
      onPointerDown={(e) => startDrag(e, 'move')}
      data-testid={`timeline-clip-${clip.id}`}
    >
      <div className="relative z-10 flex items-center gap-1 truncate px-2.5 pt-1 text-[11px] font-semibold" style={{ color: c.fg }}>
        <span className="truncate">{source?.title || 'Clip'}</span>
        {clip.volume !== 1 && <span className="shrink-0 opacity-70 font-normal">{Math.round(clip.volume * 100)}%</span>}
      </div>
      <Wave peaks={source?.peaks} inS={clip.in} outS={clip.out} width={width} color={c.wave} />
      {clip.fade_in > 0 && <div className="absolute left-0 top-0 h-full pointer-events-none" style={{ width: clip.fade_in * pps, background: 'linear-gradient(to right, rgba(0,0,0,.35), transparent)' }} />}
      {clip.fade_out > 0 && <div className="absolute right-0 top-0 h-full pointer-events-none" style={{ width: clip.fade_out * pps, background: 'linear-gradient(to left, rgba(0,0,0,.35), transparent)' }} />}
      <div className="absolute left-0 top-0 z-20 h-full w-2.5 cursor-ew-resize flex items-center justify-center opacity-0 group-hover:opacity-100" onPointerDown={(e) => startDrag(e, 'trim-start')} data-testid={`clip-trim-start-${clip.id}`}>
        <span className="w-1 h-6 rounded-full" style={{ background: c.fg, opacity: 0.6 }} />
      </div>
      <div className="absolute right-0 top-0 z-20 h-full w-2.5 cursor-ew-resize flex items-center justify-center opacity-0 group-hover:opacity-100" onPointerDown={(e) => startDrag(e, 'trim-end')} data-testid={`clip-trim-end-${clip.id}`}>
        <span className="w-1 h-6 rounded-full" style={{ background: c.fg, opacity: 0.6 }} />
      </div>
    </div>
  );
};
