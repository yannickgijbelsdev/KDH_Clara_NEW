import { useEffect, useRef, useState } from 'react';

/**
 * Building blocks for overview pages: a row of key figures, titled
 * sections, list cards with rows, status pills and empty states.
 * Text first, few icons; motion carries the life instead.
 */

const TONES = {
  neutral: { dot: 'bg-zinc-400', pill: 'bg-zinc-100 text-zinc-600', soft: 'bg-zinc-100 text-zinc-600', bar: '#a1a1aa' },
  brand: { dot: 'bg-[#7380b6]', pill: 'bg-[#7380b6]/10 text-[#5f6ca3]', soft: 'bg-[#7380b6]/10 text-[#5f6ca3]', bar: '#7380b6' },
  green: { dot: 'bg-emerald-500', pill: 'bg-emerald-50 text-emerald-700', soft: 'bg-emerald-50 text-emerald-700', bar: '#10b981' },
  amber: { dot: 'bg-amber-500', pill: 'bg-amber-50 text-amber-700', soft: 'bg-amber-50 text-amber-700', bar: '#f59e0b' },
  red: { dot: 'bg-rose-500', pill: 'bg-rose-50 text-rose-700', soft: 'bg-rose-50 text-rose-700', bar: '#f43f5e' },
  blue: { dot: 'bg-sky-500', pill: 'bg-sky-50 text-sky-700', soft: 'bg-sky-50 text-sky-700', bar: '#0ea5e9' },
  violet: { dot: 'bg-violet-500', pill: 'bg-violet-50 text-violet-700', soft: 'bg-violet-50 text-violet-700', bar: '#8b5cf6' },
};

export const tone = (name) => TONES[name] || TONES.neutral;

const XL_COLS = { 1: 'xl:grid-cols-1', 2: 'xl:grid-cols-2', 3: 'xl:grid-cols-3', 4: 'xl:grid-cols-4', 5: 'xl:grid-cols-5', 6: 'xl:grid-cols-6' };

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Counts up to `value` when shown or changed. Non-numbers render as-is. */
export function CountUp({ value, duration = 900 }) {
  const target = typeof value === 'number' && Number.isFinite(value) ? value : null;
  const [shown, setShown] = useState(target == null || reducedMotion() ? value : 0);
  const from = useRef(0);
  useEffect(() => {
    if (target == null || reducedMotion()) { setShown(value); return undefined; }
    const start = performance.now();
    const begin = from.current;
    let raf;
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(Math.round(begin + (target - begin) * eased));
      if (t < 1) raf = requestAnimationFrame(step);
      else from.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, duration, value]);
  return <>{shown}</>;
}

/** Thin bar that fills to `ratio` (0..1) after mounting. */
export function Meter({ ratio = 0, tone: t = 'brand', className = '' }) {
  const [w, setW] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setW(Math.max(0, Math.min(1, ratio || 0))));
    return () => cancelAnimationFrame(id);
  }, [ratio]);
  return (
    <span className={`block h-1.5 rounded-full bg-black/[0.05] overflow-hidden ${className}`}>
      <span className="block h-full rounded-full clara-meter" style={{ width: `${w * 100}%`, backgroundColor: tone(t).bar }} />
    </span>
  );
}

/**
 * Key figures in one row. `items`: { label, value, hint, tone, ratio, onClick, active }.
 * `ratio` adds a bar under the number that fills up.
 */
export function StatRow({ items, className = '' }) {
  return (
    <div className={`grid gap-3 grid-cols-2 md:grid-cols-3 ${XL_COLS[Math.min(items.length, 5)]} clara-stagger ${className}`}>
      {items.map((s) => {
        const t = tone(s.tone);
        const Tag = s.onClick ? 'button' : 'div';
        return (
          <Tag
            key={s.label}
            type={s.onClick ? 'button' : undefined}
            onClick={s.onClick}
            className={`clara-card clara-lift text-left px-4 pt-3.5 pb-4 ${s.active ? 'ring-2 ring-[#7380b6]/40' : ''}`}
            data-testid={s.testId}
          >
            <span className="flex items-center gap-2 text-[12px] text-zinc-500">
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${t.dot}`} />
              <span className="truncate">{s.label}</span>
            </span>
            <span className="block mt-2 text-[28px] leading-none font-semibold tracking-[-0.02em] text-zinc-900 tabular-nums">
              <CountUp value={s.value} />
            </span>
            {s.ratio != null && <Meter ratio={s.ratio} tone={s.tone} className="mt-3" />}
            {s.hint && <span className="block text-[11px] text-zinc-400 truncate mt-2">{s.hint}</span>}
          </Tag>
        );
      })}
    </div>
  );
}

/** A titled block on a page. */
export function Section({ title, count, hint, actions, children, className = '' }) {
  return (
    <section className={`space-y-3 ${className}`}>
      {(title || hint || actions) && (
        <div className="flex items-end gap-3">
          <div className="mr-auto min-w-0">
            {title && (
              <h2 className="text-[15px] font-semibold text-zinc-900 flex items-center gap-2">
                {title}
                {count != null && <span className="text-[12px] font-medium text-zinc-400 tabular-nums"><CountUp value={count} /></span>}
              </h2>
            )}
            {hint && <p className="text-[12px] text-zinc-500 mt-0.5">{hint}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** White card holding rows, separated by hairlines. Rows slide in one by one. */
export function ListCard({ children, className = '', testId }) {
  return (
    <div className={`clara-card overflow-hidden divide-y divide-black/[0.05] clara-stagger ${className}`} data-testid={testId}>
      {children}
    </div>
  );
}

/** One row: leading marker, title + meta, trailing content. */
export function ListRow({ lead, title, meta, children, onClick, className = '', testId }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`w-full text-left flex items-center gap-3.5 px-4 py-3 transition-colors ${onClick ? 'hover:bg-zinc-50' : ''} ${className}`}
      data-testid={testId}
    >
      {lead}
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-zinc-900 truncate">{title}</div>
        {meta && <div className="text-[12px] text-zinc-500 truncate mt-0.5">{meta}</div>}
      </div>
      {children && <div className="flex items-center gap-2 shrink-0">{children}</div>}
    </Tag>
  );
}

/**
 * Start of a row: initials in a soft circle when given text, otherwise a
 * status dot. `live` makes the dot pulse. `color` overrides the tone.
 */
export function RowIcon({ tone: t = 'neutral', children, live = false, color }) {
  const c = tone(t);
  const custom = color ? { backgroundColor: color } : undefined;
  if (children) {
    return (
      <span
        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 text-[13px] font-semibold ${color ? '' : c.soft}`}
        style={color ? { backgroundColor: `${color}1f`, color } : undefined}
      >
        {children}
      </span>
    );
  }
  return (
    <span className="w-5 flex items-center justify-center shrink-0">
      <span className={`relative w-2.5 h-2.5 rounded-full ${color ? '' : c.dot}`} style={custom}>
        {live && <span className={`absolute inset-0 rounded-full clara-ping ${color ? '' : c.dot}`} style={custom} />}
      </span>
    </span>
  );
}

/** First letters of a name, for RowIcon. */
export const initials = (name = '') =>
  String(name).trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

export function Pill({ tone: t = 'neutral', dot = false, live = false, children, className = '' }) {
  const c = tone(t);
  return (
    <span className={`inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full text-[11px] font-medium whitespace-nowrap ${c.pill} ${className}`}>
      {(dot || live) && (
        <span className={`relative w-1.5 h-1.5 rounded-full ${c.dot}`}>
          {live && <span className={`absolute inset-0 rounded-full clara-ping ${c.dot}`} />}
        </span>
      )}
      {children}
    </span>
  );
}

/** Small button inside a row. With a label it shows text only; without one, just the icon. */
export function RowButton({ icon: Icon, children, danger = false, primary = false, busy = false, className = '', ...rest }) {
  const look = primary
    ? 'bg-[#7380b6] text-white hover:bg-[#5f6ca3]'
    : danger
      ? 'text-zinc-500 hover:text-rose-600 hover:bg-rose-50'
      : 'text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100';
  return (
    <button
      type="button"
      className={`h-8 ${children ? 'px-3' : 'w-8 justify-center'} rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 transition-[background-color,color,transform] active:scale-95 disabled:opacity-50 ${look} ${className}`}
      {...rest}
    >
      {!children && Icon && <Icon className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />}
      {children}
    </button>
  );
}

/** Calm empty state: a slowly breathing ring instead of an icon. */
export function EmptyState({ title, hint, action, className = '' }) {
  return (
    <div className={`clara-card flex flex-col items-center text-center px-6 py-12 ${className}`}>
      <span className="clara-orbit mb-5" aria-hidden="true"><span /><span /><span /></span>
      <p className="text-sm font-medium text-zinc-900">{title}</p>
      {hint && <p className="text-[13px] text-zinc-500 mt-1 max-w-sm">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
