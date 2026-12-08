import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { AnimatePresence, motion } from 'framer-motion';
import { Maximize2, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ThreadAvatar } from './ChatAvatar';
import MessageList from './MessageList';
import Composer from './Composer';
import CallButtons from '../calls/CallButtons';
import { useMcpHead } from './McpChatHead';
import { API, preview, threadSubtitle, threadTitle, useConversation } from './chatShared';

const RECENT_MS = 24 * 60 * 60 * 1000;
const MAX_HEADS = 5;
const HIDDEN_KEY = 'clara-chat-heads-hidden';

const readHidden = () => {
  try { return JSON.parse(sessionStorage.getItem(HIDDEN_KEY) || '{}'); } catch (e) { return {}; }
};

function MiniChat({ thread, userId, onClose, onOpenFull }) {
  const { messages, reads, send } = useConversation(thread.id, { interval: 3000 });
  const endRef = useRef(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages.length]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 16, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 12, scale: 0.97 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className="fixed z-[75] bottom-[92px] right-[92px] w-[360px] max-w-[calc(100vw-120px)] h-[500px] max-h-[calc(100vh-140px)] bg-white rounded-[28px] clara-soft shadow-2xl flex flex-col overflow-hidden"
      data-testid="mini-chat"
    >
      <div className="flex items-center gap-3 px-4 py-3 border-b border-zinc-100">
        <ThreadAvatar thread={thread} userId={userId} size={36} />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-zinc-900 truncate">{threadTitle(thread, userId)}</div>
          <div className="text-[11px] text-zinc-500 truncate">{threadSubtitle(thread, userId)}</div>
        </div>
        <CallButtons thread={thread} userId={userId} small />
        <button type="button" onClick={onOpenFull} className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100" title="Open in Team Chat">
          <Maximize2 className="w-4 h-4" />
        </button>
        <button type="button" onClick={onClose} className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100" aria-label="Close">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-3 py-2">
        <MessageList messages={messages} userId={userId} members={thread.members || []} showNames={thread.type !== 'private'} compact reads={reads} />
        <div ref={endRef} />
      </div>
      <div className="p-3 pt-1">
        <Composer onSend={send} compact autoFocus placeholder="Message" />
      </div>
    </motion.div>
  );
}

/**
 * Floating profile bubbles for the conversations you're in the middle of,
 * stacked above your own avatar. Click one to chat without leaving the page.
 */
export default function ChatHeads({ mainSiteSlug, hidden = false }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [threads, setThreads] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [dismissed, setDismissed] = useState(readHidden);
  const userId = user?.id;
  const mcp = useMcpHead();

  const load = useCallback(async () => {
    try {
      const { data } = await axios.get(`${API}/chat/threads`);
      setThreads(Array.isArray(data) ? data : []);
    } catch (e) { /* stay quiet; next round retries */ }
  }, []);

  useEffect(() => {
    if (hidden) return undefined;
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [hidden, load]);

  useEffect(() => { if (hidden) setOpenId(null); }, [hidden]);
  // One panel at a time: opening the MCP chat closes a conversation.
  useEffect(() => { if (mcp.isOpen) setOpenId(null); }, [mcp.isOpen]);

  const now = Date.now();
  const heads = threads
    .filter((t) => t.type === 'private' || t.type === 'group')
    .filter((t) => {
      const recent = t.last_message_at && now - new Date(t.last_message_at).getTime() < RECENT_MS;
      if (!(recent || t.unread_count > 0 || t.id === openId)) return false;
      const hiddenAt = dismissed[t.id];
      return !hiddenAt || (t.last_message_at && t.last_message_at > hiddenAt) || t.id === openId;
    })
    .sort((a, b) => (b.last_message_at || '').localeCompare(a.last_message_at || ''))
    .slice(0, MAX_HEADS);

  const open = heads.find((t) => t.id === openId);

  const dismiss = (t) => {
    const next = { ...dismissed, [t.id]: t.last_message_at || new Date().toISOString() };
    setDismissed(next);
    try { sessionStorage.setItem(HIDDEN_KEY, JSON.stringify(next)); } catch (e) { /* private mode */ }
    if (openId === t.id) setOpenId(null);
  };

  if (hidden) return null;
  if (!heads.length && !mcp.enabled) return mcp.overlays;

  return (
    <>
      <div className="fixed z-[74] right-[30px] flex flex-col-reverse items-center gap-3" style={{ bottom: 'calc(var(--clara-dock-top, 80px) + 16px)' }} data-testid="chat-heads">
        <AnimatePresence initial={false}>
          {mcp.head}
          {heads.map((t) => {
            const unread = t.id === openId ? 0 : t.unread_count || 0;
            return (
              <motion.div
                key={t.id}
                layout
                initial={{ opacity: 0, scale: 0.6, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.6 }}
                transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                className="relative group"
              >
                <button
                  type="button"
                  onClick={() => { mcp.close(); setOpenId((cur) => (cur === t.id ? null : t.id)); }}
                  className={`block rounded-full shadow-lg transition-transform hover:scale-105 ${t.id === openId ? 'ring-[3px] ring-[#7380b6]' : 'ring-2 ring-white'}`}
                  aria-label={`Chat with ${threadTitle(t, userId)}`}
                  data-testid={`chat-head-${t.id}`}
                >
                  <ThreadAvatar thread={t} userId={userId} size={48} />
                </button>
                {unread > 0 && (
                  <motion.span
                    key={unread}
                    initial={{ scale: 0.4 }}
                    animate={{ scale: 1 }}
                    className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-rose-600 text-white text-[11px] font-semibold flex items-center justify-center ring-2 ring-white"
                  >
                    {unread > 9 ? '9+' : unread}
                  </motion.span>
                )}
                <button
                  type="button"
                  onClick={() => dismiss(t)}
                  className="absolute -top-1 -left-1 w-5 h-5 rounded-full bg-zinc-900 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                  aria-label="Hide"
                >
                  <X className="w-3 h-3" />
                </button>
                {t.id !== openId && (
                  <div className="pointer-events-none absolute right-full mr-3 top-1/2 -translate-y-1/2 w-56 opacity-0 group-hover:opacity-100 transition-opacity">
                    <div className="clara-tip rounded-2xl bg-zinc-900 text-white px-3 py-2 shadow-xl">
                      <div className="text-xs font-semibold truncate">{threadTitle(t, userId)}</div>
                      <div className="text-[11px] text-white/70 truncate">{preview(t, userId)}</div>
                    </div>
                  </div>
                )}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {mcp.overlays}
      <AnimatePresence>
        {open && (
          <MiniChat
            key={open.id}
            thread={open}
            userId={userId}
            onClose={() => setOpenId(null)}
            onOpenFull={() => { setOpenId(null); navigate(`/${mainSiteSlug}/chat?thread=${open.id}`); }}
          />
        )}
      </AnimatePresence>
    </>
  );
}
