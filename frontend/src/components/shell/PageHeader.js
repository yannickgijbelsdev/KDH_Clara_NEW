import { useId } from 'react';
import { motion } from 'framer-motion';

/**
 * The top of every page: title and one line of context on the left; view
 * switches, secondary buttons and the main action on the right, always in
 * that order. Filters and search go in a row underneath (`children`).
 */
export function PageHeader({ title, subtitle, tabs, tab, onTab, actions, children, className = '', testId }) {
  return (
    <div className={`mb-7 clara-rise ${className}`} data-testid={testId}>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="min-w-0 mr-auto">
          <h1 className="text-[30px] leading-[1.1] font-semibold tracking-[-0.02em] text-zinc-900">{title}</h1>
          {subtitle && <p className="mt-0.5 text-sm text-zinc-500">{subtitle}</p>}
        </div>
        {(tabs?.length > 0 || actions) && (
          <div className="flex flex-wrap items-center gap-2">
            {tabs?.length > 0 && <PageTabs tabs={tabs} value={tab} onChange={onTab} />}
            {actions}
          </div>
        )}
      </div>
      {children && <div className="mt-5 flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** Segmented control for switching views inside a page. */
export function PageTabs({ tabs, value, onChange, size = 'md' }) {
  const h = size === 'sm' ? 'h-8 px-3 text-xs' : 'h-9 px-4 text-[13px]';
  const group = useId();
  return (
    <div className="flex p-1 rounded-full bg-white clara-soft overflow-x-auto max-w-full" role="tablist">
      {tabs.map((t) => {
        const active = value === t.id;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange?.(t.id)}
            className={`relative shrink-0 rounded-full font-medium inline-flex items-center gap-1.5 transition-colors duration-200 ${h} ${active ? 'text-white' : 'text-zinc-600 hover:text-zinc-900'}`}
            data-testid={t.testId}
          >
            {active && (
              <motion.span
                layoutId={`tabs-${group}`}
                className="absolute inset-0 rounded-full bg-zinc-900"
                transition={{ type: 'spring', stiffness: 520, damping: 40 }}
              />
            )}
            <span className="relative">{t.label}</span>
            {t.count != null && <span className={`relative tabular-nums text-[11px] ${active ? 'opacity-70' : 'text-zinc-400'}`}>{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Header buttons: `primary` is the page's main action (one per page). */
export function HeaderButton({ primary = false, icon: Icon, children, className = '', ...rest }) {
  const look = primary
    ? 'bg-[#7380b6] hover:bg-[#5f6ca3] text-white'
    : 'bg-white clara-soft text-zinc-700 hover:text-zinc-900';
  return (
    <button
      type="button"
      className={`h-11 ${children ? 'px-4' : 'w-11 justify-center'} rounded-full text-sm font-medium inline-flex items-center gap-2 transition-colors disabled:opacity-50 ${look} ${className}`}
      {...rest}
    >
      {Icon && !children && <Icon className="w-4 h-4" />}
      {children}
    </button>
  );
}

export default PageHeader;
