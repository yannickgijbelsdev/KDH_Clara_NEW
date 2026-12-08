import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Pause, Play, Volume2, VolumeX } from 'lucide-react';

const clock = (s) => {
  if (!Number.isFinite(s) || s < 0) return '0:00';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

/**
 * Clara's own audio player: a round play button, a rounded track you can
 * click or drag, the time and a mute toggle. Replaces the browser's grey
 * <audio controls>. The ref gives the underlying <audio> element.
 */
const ClaraAudio = forwardRef(function ClaraAudio({ src, autoPlay = false, compact = false, className = '', title }, ref) {
  const audio = useRef(null);
  const track = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [failed, setFailed] = useState(false);
  useImperativeHandle(ref, () => audio.current);

  useEffect(() => { setFailed(false); setTime(0); setPlaying(false); }, [src]);

  const toggle = (e) => {
    e?.stopPropagation();
    const a = audio.current;
    if (!a) return;
    if (a.paused) a.play().catch(() => setFailed(true)); else a.pause();
  };

  const seekTo = (clientX) => {
    const a = audio.current;
    const el = track.current;
    if (!a || !el || !duration) return;
    const r = el.getBoundingClientRect();
    a.currentTime = Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * duration;
  };

  const onPointerDown = (e) => {
    e.stopPropagation();
    seekTo(e.clientX);
    const move = (ev) => seekTo(ev.clientX);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onKey = (e) => {
    const a = audio.current;
    if (!a) return;
    if (e.key === 'ArrowRight') { a.currentTime = Math.min(duration, a.currentTime + 5); e.preventDefault(); }
    if (e.key === 'ArrowLeft') { a.currentTime = Math.max(0, a.currentTime - 5); e.preventDefault(); }
    if (e.key === ' ' || e.key === 'Enter') toggle(e);
  };

  const pct = duration ? (time / duration) * 100 : 0;
  const size = compact ? 'h-10 pl-1 pr-3 gap-2' : 'h-12 pl-1.5 pr-4 gap-3';
  const btn = compact ? 'w-8 h-8' : 'w-9 h-9';

  return (
    <div className={`flex items-center rounded-full bg-zinc-100 ${size} ${className}`} onClick={(e) => e.stopPropagation()} data-testid="clara-audio">
      <audio
        ref={audio}
        src={src}
        autoPlay={autoPlay}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onDurationChange={(e) => setDuration(e.currentTarget.duration)}
        onError={() => setFailed(true)}
        muted={muted}
      />
      <button
        type="button"
        onClick={toggle}
        disabled={failed}
        aria-label={playing ? 'Pause' : 'Play'}
        className={`${btn} shrink-0 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white flex items-center justify-center shadow-[0_6px_16px_rgba(115,128,182,0.35)] transition-colors disabled:opacity-40`}
      >
        {playing ? <Pause className="w-4 h-4" fill="currentColor" /> : <Play className="w-4 h-4 translate-x-[1px]" fill="currentColor" />}
      </button>
      <div
        ref={track}
        role="slider"
        tabIndex={0}
        aria-label={title ? `Position in ${title}` : 'Position'}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration) || 0}
        aria-valuenow={Math.round(time)}
        onPointerDown={onPointerDown}
        onKeyDown={onKey}
        className="relative flex-1 min-w-[60px] h-5 flex items-center cursor-pointer group/track focus:outline-none"
      >
        <div className="w-full h-1.5 rounded-full bg-zinc-300/70 overflow-hidden">
          <div className="h-full rounded-full bg-[#7380b6]" style={{ width: `${pct}%` }} />
        </div>
        <span className="absolute w-3 h-3 rounded-full bg-white ring-2 ring-[#7380b6] shadow -translate-x-1/2 opacity-0 group-hover/track:opacity-100 group-focus/track:opacity-100 transition-opacity" style={{ left: `${pct}%` }} />
      </div>
      <span className="shrink-0 tabular-nums text-[11px] text-zinc-500">
        {failed ? 'Can’t play' : `${clock(time)} / ${clock(duration)}`}
      </span>
      {!compact && (
        <button type="button" onClick={(e) => { e.stopPropagation(); setMuted((m) => !m); }} aria-label={muted ? 'Unmute' : 'Mute'}
          className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/70">
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>
      )}
    </div>
  );
});

export default ClaraAudio;
