/* eslint-disable */
import { ChevronDown } from 'lucide-react';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent } from '../ui/dropdown-menu';

/*
 * The mark at the top of the floating rail. Shows the Clara chevron or the
 * logo of the current site and opens a switcher menu next to the rail.
 */
export default function RailSwitcher({ logoUrl, label, children, testId = 'rail-switcher' }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={label ? `Switch: ${label}` : 'Switch'}
          className={`relative w-[46px] h-[46px] rounded-[15px] flex items-center justify-center transition-transform active:scale-95 ${logoUrl ? 'bg-white clara-logo-tile' : 'bg-zinc-100'}`}
          data-testid={testId}
        >
          {logoUrl ? (
            <img
              src={logoUrl}
              alt=""
              className="w-9 h-9 object-contain"
              onError={(e) => { e.currentTarget.src = '/clara-mark.png'; }}
            />
          ) : (
            <img src="/clara-mark.png" alt="" className="h-6 w-auto object-contain" />
          )}
          <span className="absolute -right-1 -bottom-1 w-4 h-4 rounded-full bg-zinc-100 text-zinc-500 flex items-center justify-center ring-2 ring-white clara-switch-dot">
            <ChevronDown className="w-2.5 h-2.5" strokeWidth={3} />
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="right"
        align="start"
        sideOffset={18}
        className="w-72 max-h-[70vh] overflow-y-auto rounded-3xl border-zinc-200 bg-white p-2 shadow-[0_24px_60px_rgba(15,23,42,0.2)]"
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
