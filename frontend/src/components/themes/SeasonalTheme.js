import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { useAuth } from '../../context/AuthContext';
import { useInbox } from '../../lib/inbox';
import { useIsDark } from '../../lib/useIsDark';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

/*
 * Seasonal decoration, switched on by Koodh Support (Network → Seasonal themes).
 * Christmas: light snowfall, a snowdrift along the bottom, and now and then
 * Santa's sleigh takes off, flies a lap and disappears. Paused in focus mode,
 * calmer with "reduce motion", and it never catches clicks.
 */

// Silhouettes only: a dark shadow on the light theme, a light one on the dark theme.
const tone = (dark, a) => (dark ? `rgba(226, 232, 240, ${a})` : `rgba(15, 23, 42, ${a})`);

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Shared between the sleigh and the snow canvas: the glittering trail.
const trail = [];

function Snow({ dark, calm }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas.getContext('2d');
    let w = 0;
    let h = 0;
    let raf;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);
    const count = calm ? 28 : Math.min(90, Math.round((w * h) / 22000));
    const flakes = Array.from({ length: count }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 0.8 + Math.random() * 2.4,
      speed: (calm ? 0.12 : 0.3) + Math.random() * (calm ? 0.2 : 0.7),
      drift: Math.random() * Math.PI * 2,
      sway: 0.3 + Math.random() * 0.8,
    }));
    const color = tone(dark, dark ? 0.32 : 0.16);
    let last = performance.now();
    const tick = (now) => {
      const dt = Math.min(50, now - last) / 16.7;
      last = now;
      ctx.clearRect(0, 0, w, h);
      for (const f of flakes) {
        f.drift += 0.01 * dt;
        f.y += f.speed * dt;
        f.x += Math.sin(f.drift) * f.sway * 0.4 * dt;
        if (f.y > h + 4) { f.y = -4; f.x = Math.random() * w; }
        if (f.x > w + 4) f.x = -4;
        if (f.x < -4) f.x = w + 4;
        ctx.beginPath();
        ctx.fillStyle = color;
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      // Glitter behind the sleigh
      for (let i = trail.length - 1; i >= 0; i--) {
        const p = trail[i];
        p.life -= 0.018 * dt;
        p.y += 0.25 * dt;
        if (p.life <= 0) { trail.splice(i, 1); continue; }
        ctx.beginPath();
        ctx.fillStyle = tone(dark, p.life * (dark ? 0.35 : 0.2));
        ctx.arc(p.x, p.y, 1.4 + p.life * 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(tick);
    };
    const start = () => { last = performance.now(); raf = requestAnimationFrame(tick); };
    const onVis = () => { cancelAnimationFrame(raf); if (document.visibilityState === 'visible') start(); };
    document.addEventListener('visibilitychange', onVis);
    start();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [dark, calm]);
  return <canvas ref={ref} className="fixed inset-0 w-full h-full" aria-hidden="true" />;
}

function Snowdrift({ dark }) {
  return (
    <svg className="fixed left-0 right-0 bottom-0 w-full h-7" viewBox="0 0 1200 40" preserveAspectRatio="none" aria-hidden="true">
      <path fill={tone(dark, dark ? 0.14 : 0.07)} d="M0 40 V22 C60 12 120 28 190 20 S320 8 400 18 S540 30 620 19 S760 6 850 17 S990 29 1070 18 S1170 10 1200 16 V40 Z" />
    </svg>
  );
}

/** An original drawing, as a silhouette: Santa in his sleigh pulled by four reindeer, a lantern glowing up front. */
function SleighArt({ dark }) {
  // A leaping reindeer: legs stretched out front and back, head up, branched antlers.
  const deer = (x) => (
    <g transform={`translate(${x} 6)`} fill="currentColor" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <path stroke="none" d="M6 30 C6 24 12 21 20 21 L34 21 C38 21 40 19 42 15 L45 9 C46 7 48 6 50 7 L56 9 C58 10 58 12 56 13 L51 13 C49 13 48 15 47 18 L45 25 C44 30 40 33 34 33 L16 33 C10 33 6 32 6 30 Z" />
      <path stroke="none" d="M46 8 L43 4 L48 7 Z" />
      <path stroke="none" d="M8 25 C4 22 3 20 4 18 C6 20 8 21 11 22 Z" />
      <path fill="none" strokeWidth="1.6" d="M47 7 C45 2 41 0 37 -1 M43 2 L42 -3 M40 0 L37 -4 M49 6 C50 1 53 -1 56 -2 M52 1 L53 -4" />
      <path fill="none" strokeWidth="2.6" d="M38 31 L46 37 L52 36 M34 32 L41 40 L46 41" />
      <path fill="none" strokeWidth="2.6" d="M13 31 L5 37 L0 36 M17 32 L11 40 L6 42" />
    </g>
  );
  return (
    <svg width="300" height="70" viewBox="0 0 300 70" aria-hidden="true" style={{ color: dark ? '#e2e8f0' : '#0f172a', opacity: dark ? 0.28 : 0.16 }}>
      {/* reins */}
      <path d="M86 38 C110 36 140 35 170 34 S230 33 268 32" stroke="currentColor" strokeWidth="1.2" fill="none" />
      {deer(222)}
      {deer(164)}
      {deer(106)}
      {/* sleigh */}
      <path d="M8 34 h62 q10 0 14 -10 l4 0 q-2 22 -22 24 h-52 q-8 0 -8 -7 z" fill="currentColor" />
      <path d="M4 52 h70 q10 0 14 -6" stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <path d="M14 48 v4 M58 48 v4" stroke="currentColor" strokeWidth="2" />
      {/* gift sack */}
      <path d="M10 34 q-4 -14 8 -18 q12 2 10 18 z" fill="currentColor" />
      {/* Santa */}
      <circle cx="46" cy="16" r="6.5" fill="currentColor" />
      <path d="M38 14 q8 -12 17 -3 l5 -3 q-3 6 -7 6 z" fill="currentColor" />
      <circle cx="60" cy="8" r="2.2" fill="currentColor" />
      <path d="M40 18 q6 10 12 0 q0 8 -6 9 q-6 -1 -6 -9 z" fill="currentColor" />
      <path d="M34 34 q0 -13 12 -13 q12 0 12 13 z" fill="currentColor" />
      <path d="M34 30 h24" stroke="currentColor" strokeWidth="2.4" />
      {/* lantern on the front of the sleigh */}
      <g className="clara-lantern">
        <circle cx="90" cy="20" r="10" fill="currentColor" opacity="0.5" />
        <rect x="87" y="17" width="6" height="8" rx="1.5" fill="currentColor" stroke="currentColor" strokeWidth="0.8" />
      </g>
    </svg>
  );
}

/** Takes off bottom-left, climbs, flies an oval lap, then leaves top-right. */
function Sleigh({ onDone, dark }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    const W = window.innerWidth;
    const H = window.innerHeight;
    const cx = W * 0.55;
    const cy = H * 0.32;
    const rx = Math.min(260, W * 0.22);
    const ry = Math.min(90, H * 0.12);
    const total = 16000;
    const t0 = performance.now();
    let prev = null;
    let raf;
    const bez = (p0, p1, p2, p3, t) => {
      const u = 1 - t;
      return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
    };
    const pos = (t) => {
      if (t < 0.32) { // take off
        const k = t / 0.32;
        return [bez(-320, W * 0.15, W * 0.3, cx, k), bez(H * 0.92, H * 0.85, H * 0.4, cy + ry, k)];
      }
      if (t < 0.72) { // a lap: an oval, clockwise seen from the front
        const k = (t - 0.32) / 0.4;
        const a = Math.PI / 2 - k * Math.PI * 2;
        return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
      }
      const k = (t - 0.72) / 0.28; // away
      return [bez(cx, cx + W * 0.15, W * 0.85, W + 340, k), bez(cy + ry, cy + ry, H * 0.1, -140, k)];
    };
    const frame = (now) => {
      const t = Math.min(1, (now - t0) / total);
      const [x, y] = pos(t);
      if (prev) {
        const dx = x - prev[0];
        const dy = y - prev[1];
        const facing = dx < -0.2 ? -1 : 1;
        const tilt = Math.max(-22, Math.min(22, (Math.atan2(dy, Math.abs(dx) || 0.01) * 180) / Math.PI));
        // A little smaller at the back of the lap, so it reads as flying round.
        const depth = t > 0.32 && t < 0.72 ? 0.8 + 0.2 * ((y - (cy - ry)) / (2 * ry || 1)) : 1;
        el.style.transform = `translate(${x}px, ${y}px) scale(${facing * depth}, ${depth}) rotate(${facing * tilt}deg)`;
        if (Math.random() < 0.7) trail.push({ x: x + (facing > 0 ? 10 : 290) * depth, y: y + 50 * depth, life: 1 });
      }
      prev = [x, y];
      if (t < 1) raf = requestAnimationFrame(frame);
      else onDone();
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [onDone]);
  return (
    <div ref={ref} className="fixed left-0 top-0 origin-top-left will-change-transform" style={{ transform: 'translate(-400px, -400px)' }}>
      <SleighArt dark={dark} />
    </div>
  );
}

export default function SeasonalTheme() {
  const { user } = useAuth();
  const { status } = useInbox();
  const dark = useIsDark();
  const [theme, setTheme] = useState(null);
  const [flying, setFlying] = useState(false);
  const calm = reducedMotion();

  // The theme can be for some sites only: check again when you switch site.
  const location = useLocation();
  const siteKey = location.pathname.split('/')[1] || '';
  useEffect(() => {
    if (!user) { setTheme(null); return undefined; }
    const load = () => axios.get(`${API}/announcements/theme`).then(({ data }) => setTheme(data.theme)).catch(() => {});
    const first = setTimeout(load, 300); // after the site header is set for the new page
    const t = setInterval(load, 5 * 60 * 1000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [user, siteKey]);

  // Santa flies by a few seconds after opening Clara, then every few minutes.
  const on = theme === 'christmas' && status !== 'focus';
  useEffect(() => {
    if (!on || calm) return undefined;
    const first = setTimeout(() => setFlying(true), 6000);
    const every = setInterval(() => { if (document.visibilityState === 'visible') setFlying(true); }, 4 * 60 * 1000);
    return () => { clearTimeout(first); clearInterval(every); };
  }, [on, calm]);

  if (!on) return null;
  return createPortal(
    <div className="fixed inset-0 pointer-events-none z-[5]" data-testid="seasonal-theme-christmas">
      <Snow dark={dark} calm={calm} />
      <Snowdrift dark={dark} />
      {flying && <Sleigh dark={dark} onDone={() => setFlying(false)} />}
    </div>,
    document.body,
  );
}
