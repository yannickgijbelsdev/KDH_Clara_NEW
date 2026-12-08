import { Fragment, useEffect, useState } from 'react';
import axios from 'axios';
import { Check, CheckCheck, Loader2, Phone, PhoneIncoming, PhoneMissed, PhoneOff, Play, Trash2, Video } from 'lucide-react';
import { Avatar } from './ChatAvatar';
import { API, attachmentUrl, isAutoBody } from './chatShared';
import ClaraAudio from '../ClaraAudio';

const dayLabel = (iso) => {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
};
const time = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

function Attachment({ m, mine }) {
  const url = attachmentUrl(m.attachment_url);
  if (m.attachment_type === 'image') {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="block mt-1">
        <img src={url} alt={m.attachment_name || ''} className="max-w-[260px] max-h-64 rounded-2xl object-cover" />
      </a>
    );
  }
  if (m.attachment_type === 'audio') {
    return <ClaraAudio compact src={url} title={m.attachment_name} className="mt-1 w-[260px] max-w-full" />;
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className={`mt-1 flex items-center gap-2 px-3 py-2 rounded-2xl text-sm ${mine ? 'bg-white/15 text-white' : 'bg-zinc-100 text-zinc-800'}`}
    >
      <span className="truncate max-w-[200px]">{m.attachment_name || 'File'}</span>
    </a>
  );
}

/**
 * Bubbles grouped per sender: the avatar shows once at the bottom of each run,
 * the name once at the top (in rooms with more than two people).
 */
const dur = (sec) => {
  if (sec == null) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
};

/** A private recording: fetched with your sign-in, played inline. */
function RecordingPlayer({ callId, rec }) {
  const [url, setUrl] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const load = async () => {
    setBusy(true);
    try {
      const { data } = await axios.get(`${API}/team-calls/${callId}/recordings/${rec.id}`, { responseType: 'blob' });
      setUrl(URL.createObjectURL(data));
    } catch { /* not available */ } finally { setBusy(false); }
  };
  if (url) {
    return rec.video
      ? <video src={url} controls autoPlay className="mt-2 w-[320px] max-w-full rounded-2xl bg-black" />
      : <audio src={url} controls autoPlay className="mt-2 w-[280px] max-w-full" />;
  }
  return (
    <button type="button" onClick={load} disabled={busy} className="mt-2 inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-white border border-zinc-200 text-[12px] text-zinc-700 hover:bg-zinc-50 disabled:opacity-60">
      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" fill="currentColor" />}
      Recording{rec.seconds ? ` · ${dur(rec.seconds)}` : ''}{rec.by_name ? ` · by ${rec.by_name.split(' ')[0]}` : ''}
    </button>
  );
}

/** A call in the conversation: missed, declined, cancelled or answered (with how long). */
function CallEntry({ m, userId }) {
  const c = m.call || {};
  const outgoing = c.caller_id === userId;
  const kind = c.video ? 'video call' : 'audio call';
  const Kind = c.video ? Video : Phone;
  let Icon = Kind;
  let tone = 'bg-zinc-100 text-zinc-700';
  let label = m.body;
  if (c.result === 'answered') {
    Icon = outgoing ? Kind : PhoneIncoming;
    label = `${c.video ? 'Video call' : 'Audio call'} · ${dur(c.duration_seconds)}`;
  } else if (c.result === 'missed') {
    Icon = PhoneMissed;
    tone = outgoing ? 'bg-zinc-100 text-zinc-700' : 'bg-rose-50 text-rose-700';
    label = outgoing ? `No answer · ${kind}` : `Missed ${kind}`;
  } else if (c.result === 'declined') {
    Icon = PhoneOff;
    tone = 'bg-amber-50 text-amber-800';
    label = outgoing ? `Declined · ${kind}` : `You declined a ${kind}`;
  } else if (c.result === 'cancelled') {
    Icon = PhoneOff;
    label = outgoing ? `Cancelled ${kind}` : `Missed ${kind}`;
    tone = outgoing ? 'bg-zinc-100 text-zinc-700' : 'bg-rose-50 text-rose-700';
  }
  return (
    <div className="flex flex-col items-center py-2" data-testid={`call-entry-${m.id}`}>
      <span className={`inline-flex items-center gap-2 h-9 pl-3 pr-3.5 rounded-full text-[12.5px] font-medium ${tone}`}>
        <Icon className="w-4 h-4" />
        {label}
        <span className="font-normal opacity-60">{time(m.created_at)}</span>
      </span>
      {(c.recordings || []).map((r) => <RecordingPlayer key={r.id} callId={c.id} rec={r} />)}
    </div>
  );
}

/** Who read this message of yours: [{id, name, at}] */
function readersOf(m, reads, byId) {
  if (!reads) return null;
  const own = reads.messages?.[m.id] || {};
  const out = Object.entries(own).map(([uid, at]) => ({ id: uid, name: byId[uid]?.name || 'Someone', at }));
  // Older messages: no exact read time stored, but they read the thread after it.
  Object.entries(reads.last_read || {}).forEach(([uid, at]) => {
    if (!own[uid] && at && at >= m.created_at) out.push({ id: uid, name: byId[uid]?.name || 'Someone', at: null });
  });
  return out;
}

function ReadMark({ m, reads, byId, others, detailed }) {
  const readers = readersOf(m, reads, byId);
  if (readers === null) return null;
  const all = others > 0 && readers.length >= others;
  const firstAt = readers.map((r) => r.at).filter(Boolean).sort()[0];
  const label = !readers.length
    ? `Sent ${time(m.created_at)}`
    : others <= 1
      ? `Read${firstAt ? ` ${time(firstAt)}` : ''}`
      : all ? 'Read by everyone' : `Read by ${readers.length} of ${others}`;
  const tip = readers.length
    ? readers.map((r) => `${r.name}${r.at ? ` · ${time(r.at)}` : ''}`).join('\n')
    : `Sent ${time(m.created_at)} · not read yet`;
  return (
    <span className={`inline-flex items-center gap-1 text-[10px] mt-1 mr-1 ${readers.length ? 'text-[#5f6ca3]' : 'text-zinc-400'}`} title={tip} data-testid={`read-mark-${m.id}`}>
      {readers.length ? <CheckCheck className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
      {detailed ? label : time(m.created_at)}
    </span>
  );
}

export default function MessageList({ messages, userId, members = [], showNames = true, onDelete, compact = false, reads = null }) {
  const byId = Object.fromEntries(members.map((m) => [m.id, m]));
  const others = members.filter((x) => x.id !== userId).length;
  const lastMineId = [...messages].reverse().find((x) => x.user_id === userId && x.kind !== 'call')?.id;
  let lastDay = null;

  return (
    <div className={compact ? 'space-y-0.5' : 'space-y-1'}>
      {messages.map((m, i) => {
        const prev = messages[i - 1];
        const next = messages[i + 1];
        const day = new Date(m.created_at).toDateString();
        const newDay = day !== lastDay;
        lastDay = day;
        const mine = m.user_id === userId;
        const gap = (a, b) => Math.abs(new Date(a.created_at) - new Date(b.created_at)) > 5 * 60000;
        const first = !prev || prev.user_id !== m.user_id || newDay || gap(prev, m);
        const last = !next || next.user_id !== m.user_id || new Date(next.created_at).toDateString() !== day || gap(m, next);
        const sender = byId[m.user_id] || { id: m.user_id, name: m.user_name };
        const text = isAutoBody(m) ? '' : m.body;

        if (m.kind === 'call') {
          return (
            <Fragment key={m.id}>
              {newDay && (
                <div className="flex justify-center py-3">
                  <span className="text-[11px] text-zinc-400 bg-zinc-100 rounded-full px-3 py-1">{dayLabel(m.created_at)}</span>
                </div>
              )}
              <CallEntry m={m} userId={userId} />
            </Fragment>
          );
        }

        return (
          <Fragment key={m.id}>
            {newDay && (
              <div className="flex justify-center py-3">
                <span className="text-[11px] text-zinc-400 bg-zinc-100 rounded-full px-3 py-1">{dayLabel(m.created_at)}</span>
              </div>
            )}
            <div className={`group flex items-end gap-2 ${mine ? 'justify-end' : ''} ${first ? 'mt-3' : ''}`}>
              {!mine && (
                <span style={{ width: compact ? 26 : 30 }} className="shrink-0">
                  {last && <Avatar user={sender} size={compact ? 26 : 30} />}
                </span>
              )}
              <div className={`flex flex-col max-w-[78%] ${mine ? 'items-end' : 'items-start'}`}>
                {first && !mine && showNames && (
                  <span className="text-[11px] text-zinc-500 ml-3 mb-0.5">{sender.name}</span>
                )}
                <div className="flex items-center gap-1.5">
                  {mine && onDelete && (
                    <button
                      type="button"
                      onClick={() => onDelete(m)}
                      className="opacity-0 group-hover:opacity-100 w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-rose-600 hover:bg-zinc-100 transition-opacity"
                      aria-label="Delete message"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <div className={mine ? 'order-last' : ''}>
                    {text && (
                      <div
                        className={`px-3.5 py-2 text-sm leading-snug whitespace-pre-wrap break-words ${
                          mine
                            ? 'bg-[#7380b6] text-white rounded-[20px] rounded-br-md'
                            : 'bg-zinc-100 text-zinc-900 rounded-[20px] rounded-bl-md'
                        } ${!last ? (mine ? 'rounded-br-[20px]' : 'rounded-bl-[20px]') : ''}`}
                        title={time(m.created_at)}
                      >
                        {text}
                      </div>
                    )}
                    {m.attachment_url && <Attachment m={m} mine={mine} />}
                  </div>
                </div>
                {mine && reads && (last || m.id === lastMineId) ? (
                  <ReadMark m={m} reads={reads} byId={byId} others={others} detailed={m.id === lastMineId} />
                ) : (
                  last && <span className={`text-[10px] text-zinc-400 mt-1 ${mine ? 'mr-1' : 'ml-3'}`}>{time(m.created_at)}</span>
                )}
              </div>
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}
