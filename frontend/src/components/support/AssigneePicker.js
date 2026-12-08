import { useState } from 'react';
import { toast } from 'sonner';
import { Check, UserRound } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { getAvatarUrl } from '../../utils/avatar';
import { assignTicket } from '../../lib/supportQueue';

const initials = (n) => (n || '?').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

export function StaffAvatar({ person, size = 'w-6 h-6', dot = false }) {
  const src = person ? getAvatarUrl(person) : null;
  return (
    <span className={`relative shrink-0 ${size}`}>
      {src ? (
        <img src={src} alt="" className={`${size} rounded-full object-cover`} />
      ) : (
        <span className={`${size} rounded-full bg-[#004cb4]/10 text-[#004cb4] text-[10px] font-semibold flex items-center justify-center`}>{initials(person?.name)}</span>
      )}
      {dot && (
        <span className={`absolute -right-0.5 -bottom-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-white ${person?.online && person?.signed_in ? 'bg-emerald-500' : person?.online ? 'bg-amber-400' : 'bg-zinc-300'}`} />
      )}
    </span>
  );
}

/**
 * Who a ticket is on. Click to put it on yourself, a colleague, or nobody.
 * `staff` is the list of Koodh Support people (me first).
 */
export default function AssigneePicker({ ticket, staff = [], onChange, compact = false }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const current = staff.find((p) => p.id === ticket.assigned_to) || (ticket.assigned_to ? { id: ticket.assigned_to, name: ticket.assigned_to_name } : null);

  const pick = async (userId) => {
    setOpen(false);
    if ((userId || null) === (ticket.assigned_to || null)) return;
    setBusy(true);
    try {
      const res = await assignTicket(ticket.id, userId);
      onChange?.(res);
      const who = staff.find((p) => p.id === userId);
      toast.success(who ? `On ${who.isMe ? 'your' : `${who.name?.split(' ')[0]}'s`} name now` : 'Nobody has this ticket now');
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not change who has this ticket');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          disabled={busy}
          title={current ? `On ${current.name}'s name — change` : 'Put on someone\'s name'}
          className={`shrink-0 inline-flex items-center gap-1.5 rounded-full transition-colors disabled:opacity-50 ${
            compact ? 'h-7 pl-0.5 pr-2.5 text-[11px]' : 'h-8 pl-1 pr-3 text-xs'
          } ${current ? 'bg-[#004cb4]/[0.07] text-zinc-700 hover:bg-[#004cb4]/[0.12]' : 'border border-dashed border-zinc-300 text-zinc-500 hover:border-zinc-400 hover:text-zinc-800 pl-2'}`}
          data-testid={`assign-${ticket.id}`}
        >
          {current ? <StaffAvatar person={current} size={compact ? 'w-6 h-6' : 'w-6 h-6'} /> : <UserRound className="w-3.5 h-3.5" />}
          <span className="truncate max-w-[110px]">{current ? (current.isMe ? 'You' : current.name?.split(' ')[0]) : 'Assign'}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-64 p-1.5 rounded-2xl" onClick={(e) => e.stopPropagation()} data-testid={`assign-menu-${ticket.id}`}>
        <p className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold text-zinc-400">Put this ticket on</p>
        {staff.map((p) => (
          <button key={p.id} type="button" onClick={() => pick(p.id)} className="w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-zinc-50" data-testid={`assign-to-${p.id}`}>
            <StaffAvatar person={p} size="w-7 h-7" dot />
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] text-zinc-900 truncate">{p.isMe ? `${p.name} (you)` : p.name}</span>
              <span className="block text-[11px] text-zinc-400">{p.signed_in ? (p.online ? 'In the queue · online' : 'In the queue · away') : 'Not in the queue'}</span>
            </span>
            {ticket.assigned_to === p.id && <Check className="w-4 h-4 text-[#004cb4]" />}
          </button>
        ))}
        {ticket.assigned_to && (
          <button type="button" onClick={() => pick(null)} className="mt-1 w-full rounded-xl px-2.5 py-2 text-left text-[13px] text-zinc-500 hover:bg-zinc-50 border-t border-zinc-100">
            Nobody
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Me first, then colleagues online and in the queue, then the rest. */
export function staffList(data) {
  if (!data?.is_staff) return [];
  const rank = (p) => (p.online && p.signed_in ? 0 : p.signed_in ? 1 : p.online ? 2 : 3);
  const others = [...(data.colleagues || [])].sort((a, b) => rank(a) - rank(b) || (a.name || '').localeCompare(b.name || ''));
  return [{ ...data.me, isMe: true }, ...others];
}
