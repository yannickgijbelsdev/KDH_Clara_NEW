import { useEffect, useRef, useState } from 'react';
import { Check, Volume2, VolumeX } from 'lucide-react';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuSeparator } from '../ui/dropdown-menu';
import { getAvatarUrl } from '../../utils/avatar';
import { AUTO_STATES, STATUS_OPTIONS, callLabel, useInbox } from '../../lib/inbox';
import { useTeamCall } from '../../lib/teamCalls';
import { playChime, setSound, soundOn } from '../../lib/chime';
import SupportQueueButton from '../support/SupportQueue';
import { DevModeButton } from '../dev/DevModeLayer';

/*
 * Profile button that floats in the bottom-right corner. The menu content is
 * passed in by the layout so each workspace keeps its own actions; the online
 * status sits on top of it everywhere.
 */
export default function ProfileDock({ user, badge = 0, children }) {
  const { status, setStatus, focus, setFocusSetupOpen, idle } = useInbox();
  const { call, people, joined } = useTeamCall();
  const [sound, setSoundState] = useState(soundOn);
  const [menuOpen, setMenuOpen] = useState(false);
  // Publish where the dock's top edge is, so the chat heads stack above it
  // (the dock grows when the Koodh Support button is shown).
  const dockRef = useRef(null);
  useEffect(() => {
    const el = dockRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const root = document.documentElement;
    const set = () => root.style.setProperty('--clara-dock-top', `${24 + el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => { ro.disconnect(); root.style.removeProperty('--clara-dock-top'); };
  }, []);
  const chosen = STATUS_OPTIONS.find((s) => s.id === status) || STATUS_OPTIONS[0];
  // What colleagues see right now: a call (yellow) or inactivity (grey) goes over the chosen status.
  const inCall = call?.phase === 'active';
  const callWith = (joined || []).map((id) => people?.[id]?.name).filter(Boolean);
  const current = inCall
    ? { ...AUTO_STATES.in_call, label: callLabel(callWith) }
    : idle && status === 'online' ? AUTO_STATES.idle : chosen;
  const avatar = getAvatarUrl(user);
  const initials = (user?.name || '?')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    setSoundState(next);
    if (next) playChime();
  };

  return (
    <div ref={dockRef} className="fixed bottom-6 right-6 z-[60] clara-dock-in flex flex-col items-center gap-3" data-testid="profile-dock">
      {(user?.dev_mode_access ?? user?.is_support_staff) && <DevModeButton />}
      {user?.is_support_staff && <SupportQueueButton />}
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={user?.name ? `Profile: ${user.name} (${current.label})` : 'Profile'}
            className="relative w-14 h-14 rounded-full border-4 border-white bg-slate-900 text-white text-[15px] font-semibold flex items-center justify-center shadow-[0_18px_40px_rgba(15,23,42,0.22)] transition-transform hover:scale-105 active:scale-95 clara-dock-avatar"
            data-testid="user-menu-trigger"
          >
            {avatar ? (
              <img src={avatar} alt="" className="w-full h-full rounded-full object-cover" />
            ) : (
              initials
            )}
            {badge > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-[#7380b6] text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white clara-rail-badge">
                {badge > 9 ? '9+' : badge}
              </span>
            )}
            <span className={`absolute right-[-3px] bottom-[-3px] w-3.5 h-3.5 rounded-full ${current.dot} ring-[3px] ring-white`} data-testid="presence-dot" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" sideOffset={12} className="w-64 rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-lg">
          <div className="px-1 pt-1 pb-1.5" data-testid="presence-menu">
            {current !== chosen && (
              <div className={`mb-1 flex items-center gap-2.5 px-2 py-1.5 rounded-xl ${current.chip}`} data-testid="presence-auto">
                <span className={`w-2.5 h-2.5 rounded-full ${current.dot} shrink-0`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium truncate">{current.label}</span>
                  <span className="block text-[11px] opacity-70">{inCall ? 'Colleagues see you are busy' : 'Move the mouse or type to be active again'}</span>
                </span>
              </div>
            )}
            {STATUS_OPTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  if (s.id === 'focus') {
                    // Close the menu first so it doesn't hold on to the page's pointer events.
                    setMenuOpen(false);
                    setTimeout(() => setFocusSetupOpen(true), 80);
                  } else {
                    setStatus(s.id);
                  }
                }}
                className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-xl text-left hover:bg-zinc-100 ${status === s.id ? 'bg-zinc-50' : ''}`}
                data-testid={`presence-${s.id}`}
              >
                <span className={`w-2.5 h-2.5 rounded-full ${s.dot} shrink-0`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] text-zinc-900">{s.label}</span>
                  <span className="block text-[11px] text-zinc-400">
                    {s.id === 'focus' && status === 'focus' && focus?.until
                      ? `Until ${new Date(focus.until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · tap to change`
                      : s.hint}
                  </span>
                </span>
                {status === s.id && <Check className="w-3.5 h-3.5 text-zinc-500" />}
              </button>
            ))}
            <button type="button" onClick={toggleSound} className="mt-0.5 w-full flex items-center gap-2.5 px-2 py-1.5 rounded-xl text-left hover:bg-zinc-100" data-testid="sound-toggle">
              {sound ? <Volume2 className="w-3.5 h-3.5 text-zinc-500" /> : <VolumeX className="w-3.5 h-3.5 text-zinc-400" />}
              <span className="flex-1 text-[13px] text-zinc-700">Notification sound</span>
              <span className="text-[11px] text-zinc-400">{sound ? 'On' : 'Off'}</span>
            </button>
          </div>
          <DropdownMenuSeparator className="bg-zinc-100" />
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
