import { Fragment } from 'react';
import { Trash2 } from 'lucide-react';
import { Avatar } from './ChatAvatar';
import { attachmentUrl, isAutoBody } from './chatShared';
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
export default function MessageList({ messages, userId, members = [], showNames = true, onDelete, compact = false }) {
  const byId = Object.fromEntries(members.map((m) => [m.id, m]));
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
                {last && <span className={`text-[10px] text-zinc-400 mt-1 ${mine ? 'mr-1' : 'ml-3'}`}>{time(m.created_at)}</span>}
              </div>
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}
