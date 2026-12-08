import { useContext, useEffect, useState } from 'react';
import { Phone, Video } from 'lucide-react';
import MainSiteContext from '../../context/MainSiteContext';
import { STATUS_TEXT, fetchAvailability, sinceLabel, useTeamCall } from '../../lib/teamCalls';
import { callLabel } from '../../lib/inbox';

const PILL = { online: 'bg-emerald-50 text-emerald-700', in_call: 'bg-yellow-50 text-yellow-800', idle: 'bg-zinc-100 text-zinc-600', focus: 'bg-violet-50 text-violet-700', away: 'bg-amber-50 text-amber-700', dnd: 'bg-rose-50 text-rose-700' };
const DOT = { online: 'bg-emerald-500', in_call: 'bg-yellow-400', idle: 'bg-zinc-400', focus: 'bg-violet-500', away: 'bg-amber-500', dnd: 'bg-rose-500' };
const LABEL = { online: 'Online', idle: 'Signed in, not active', focus: 'Focus', away: 'Away', dnd: 'Do not disturb' };

/**
 * Audio and video call buttons for a chat thread. A private chat calls the
 * other person; a group or the team chat calls everyone in it (up to 7).
 */
export default function CallButtons({ thread, userId, siteMembers = [], small = false }) {
  const { startCall, call } = useTeamCall();
  const { mainSite } = useContext(MainSiteContext) || {};
  const mainSiteId = mainSite?.id || thread?.main_site_id;

  const fromThread = thread ? (thread.member_ids && thread.member_ids.length ? thread.member_ids : (thread.members || []).map((m) => m.id)) : [];
  const pool = thread?.type === 'team' && !fromThread.length ? siteMembers.map((m) => m.id) : fromThread;
  const targets = pool.filter((id) => id && id !== userId).slice(0, 7);
  const key = targets.join(',');

  // Who is reachable right now; refreshed every 30 seconds.
  const [status, setStatus] = useState({});
  const [since, setSince] = useState({});
  const [callable, setCallable] = useState({});
  const [withWhom, setWithWhom] = useState({});
  useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    const load = () => fetchAvailability(key.split(','), { withSince: true }).then((r) => {
      if (!alive) return;
      setStatus(r.status);
      setSince(r.since);
      setCallable(r.callable || {});
      setWithWhom(r.with || {});
    });
    load();
    const id = setInterval(load, 30000);
    return () => { alive = false; clearInterval(id); };
  }, [key]);

  if (!thread || !startCall || !mainSiteId || !targets.length) return null;
  const online = targets.filter((id) => callable[id]);
  const known = Object.keys(status).length > 0;
  const reachable = !known || online.length > 0;
  const solo = targets.length === 1 ? (thread.members || []).find((m) => m.id === targets[0]) : null;
  const why = !reachable
    ? (solo ? `${(solo.name || 'Your colleague').split(' ')[0]} ${STATUS_TEXT[status[targets[0]]] || 'is not available'} ${sinceLabel(since[targets[0]])}`.trim() : 'Nobody in this chat is online')
    : null;

  const who = thread.type === 'private' ? 'Call' : `Call ${online.length || targets.length} ${(online.length || targets.length) === 1 ? 'person' : 'people'}`;
  const go = (video) => startCall({ userIds: targets, video, mainSiteId, threadId: thread.id });
  const size = small ? 'w-8 h-8' : 'w-9 h-9';
  const icon = small ? 'w-4 h-4' : 'w-[18px] h-[18px]';
  const busy = !!call;

  return (
    <span className="flex items-center gap-0.5">
      {solo && known && (
        <span
          className={`mr-1 hidden sm:inline-flex items-center gap-1.5 h-6 px-2 rounded-full text-[11px] font-medium ${PILL[status[targets[0]]] || 'bg-zinc-100 text-zinc-500'}`}
          data-testid="chat-call-status"
        >
          <span className={`w-1.5 h-1.5 rounded-full ${DOT[status[targets[0]]] || 'bg-zinc-400'}`} />
          {status[targets[0]] === 'in_call' ? callLabel(withWhom[targets[0]]) : (LABEL[status[targets[0]]] || 'Offline')}
          {!['online', 'in_call'].includes(status[targets[0]]) && since[targets[0]] && (
            <span className="font-normal opacity-75">· {sinceLabel(since[targets[0]])}</span>
          )}
        </span>
      )}
      <button type="button" onClick={() => go(false)} disabled={busy} title={why || `${who} (audio)`} aria-label={`${who} (audio)`}
        className={`${size} rounded-full flex items-center justify-center transition-colors disabled:opacity-40 ${reachable ? 'text-zinc-500 hover:text-[#5f6ca3] hover:bg-[#7380b6]/10' : 'text-zinc-300 hover:bg-zinc-100'}`}
        data-testid="chat-call-audio">
        <Phone className={icon} />
      </button>
      <button type="button" onClick={() => go(true)} disabled={busy} title={why || `${who} (video)`} aria-label={`${who} (video)`}
        className={`${size} rounded-full flex items-center justify-center transition-colors disabled:opacity-40 ${reachable ? 'text-zinc-500 hover:text-[#5f6ca3] hover:bg-[#7380b6]/10' : 'text-zinc-300 hover:bg-zinc-100'}`}
        data-testid="chat-call-video">
        <Video className={icon} />
      </button>
    </span>
  );
}
