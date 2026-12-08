import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { getAuthToken } from '../../lib/authToken';

export const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
export const FILE_BASE = process.env.REACT_APP_BACKEND_URL || '';

export const others = (thread, userId) => (thread?.members || []).filter((m) => m.id !== userId);

export function threadTitle(thread, userId) {
  if (!thread) return '';
  if (thread.type === 'team') return 'Team';
  if (thread.type === 'show') return thread.show_title || thread.name || 'Show';
  if (thread.type === 'private') return others(thread, userId)[0]?.name || 'Conversation';
  return thread.name || others(thread, userId).map((m) => m.name.split(' ')[0]).join(', ') || 'Group';
}

export function threadSubtitle(thread, userId) {
  if (!thread) return '';
  if (thread.type === 'private') return others(thread, userId)[0]?.email || '';
  const n = (thread.members || []).length;
  return `${n} member${n === 1 ? '' : 's'}`;
}

export function attachmentUrl(url) {
  if (!url) return '';
  if (url.startsWith('http')) return url;
  // Older attachments live on the server and need the session token.
  const token = url.startsWith('/api/chat/files/') ? getAuthToken() : null;
  return `${FILE_BASE}${url}${token ? `?auth=${encodeURIComponent(token)}` : ''}`;
}

// Uploads get an automatic "Sent image" style body; don't show that as text.
export const isAutoBody = (m) => m.attachment_url && /^Sent (image|audio|file)$/.test(m.body || '');

export function preview(thread, userId) {
  if (!thread?.last_message) return 'No messages yet';
  const mine = thread.last_message_user_id === userId;
  const text = /^Sent (image|audio|file)$/.test(thread.last_message) ? thread.last_message.replace('Sent ', 'Sent an ') : thread.last_message;
  return mine ? `You: ${text}` : text;
}

export function shortTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const diff = (now - d) / 86400000;
  if (diff < 6) return d.toLocaleDateString('en-GB', { weekday: 'short' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export async function markRead(threadId) {
  try { await axios.post(`${API}/chat/threads/${threadId}/read`); } catch (e) { /* not critical */ }
}

/** Messages of one thread, kept fresh by polling. */
export function useConversation(threadId, { interval = 2500, active = true } = {}) {
  const [messages, setMessages] = useState([]);
  // Who read your messages, and when: { last_read: {userId: iso}, messages: {messageId: {userId: iso}} }
  const [reads, setReads] = useState(null);
  const [loading, setLoading] = useState(false);
  const lastRef = useRef(null);
  const idRef = useRef(threadId);

  const load = useCallback(async (poll = false) => {
    const id = idRef.current;
    if (!id) return;
    try {
      let url = `${API}/chat/threads/${id}/messages?limit=100`;
      if (poll && lastRef.current) url += `&after=${encodeURIComponent(lastRef.current)}`;
      const { data } = await axios.get(url);
      if (idRef.current !== id) return;
      if (poll && lastRef.current) {
        if (data.length) {
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            return [...prev, ...data.filter((m) => !seen.has(m.id))];
          });
          lastRef.current = data[data.length - 1].created_at;
          markRead(id);
        }
      } else {
        setMessages(data);
        lastRef.current = data.length ? data[data.length - 1].created_at : null;
        markRead(id);
      }
    } catch (e) {
      /* polling errors are ignored; the next round retries */
    } finally {
      setLoading(false);
    }
  }, []);

  const loadReads = useCallback(async () => {
    const id = idRef.current;
    if (!id) return;
    try {
      const { data } = await axios.get(`${API}/chat/threads/${id}/reads`);
      if (idRef.current === id) setReads(data);
    } catch (e) { /* not important enough to complain */ }
  }, []);

  useEffect(() => {
    idRef.current = threadId;
    lastRef.current = null;
    setMessages([]);
    setReads(null);
    if (!threadId || !active) return undefined;
    setLoading(true);
    load(false);
    loadReads();
    let tick = 0;
    const t = setInterval(() => {
      load(true);
      tick += 1;
      if (tick % 2 === 0) loadReads();
    }, interval);
    return () => clearInterval(t);
  }, [threadId, active, interval, load, loadReads]);

  const send = useCallback(async (body, attachment) => {
    const id = idRef.current;
    const payload = {
      body: body?.trim() || (attachment ? `Sent ${attachment.type}` : ''),
      ...(attachment ? { attachment_url: attachment.url, attachment_type: attachment.type, attachment_name: attachment.name } : {}),
    };
    const { data } = await axios.post(`${API}/chat/threads/${id}/messages`, payload);
    setMessages((prev) => [...prev, data]);
    lastRef.current = data.created_at;
    return data;
  }, []);

  const remove = useCallback(async (messageId) => {
    await axios.delete(`${API}/chat/threads/${idRef.current}/messages/${messageId}`);
    setMessages((prev) => prev.filter((m) => m.id !== messageId));
  }, []);

  return { messages, reads, loading, send, remove, reload: () => load(false) };
}

export async function uploadFile(file) {
  const form = new FormData();
  form.append('file', file);
  const { data } = await axios.post(`${API}/chat/upload`, form);
  return data;
}
