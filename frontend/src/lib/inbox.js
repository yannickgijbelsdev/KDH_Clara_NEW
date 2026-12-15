import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const WS_BASE = process.env.REACT_APP_BACKEND_URL?.replace(/^https/, 'wss').replace(/^http/, 'ws');

export const KIND_LABELS = {
  approval: 'Approvals',
  ticket: 'Support',
  task: 'Tasks',
  reminder: 'Reminders',
  mention: 'Mentions',
  social: 'Social',
  system: 'System',
  flow: 'Clara Flows',
  call: 'Calls',
  backup: 'Backups',
  security: 'Security',
};

const InboxContext = createContext(null);

/**
 * One socket per tab keeps the bell live. New items are handed to every
 * listener (the toast layer, the open panel) and the unread count follows.
 */
export function InboxProvider({ children }) {
  const { user, token } = useAuth();
  const [unread, setUnread] = useState(0);
  const [away, setAway] = useState(null);
  const [live, setLive] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [status, setStatusState] = useState('online');
  const [focus, setFocus] = useState(null);
  const [focusSetupOpen, setFocusSetupOpen] = useState(false);
  const [idle, setIdle] = useState(false); // signed in, but no activity for a while
  const listeners = useRef(new Set());
  const userId = user?.id;

  const refreshCount = useCallback(async () => {
    if (!userId) return;
    try {
      const { data } = await axios.get(`${API}/inbox/summary`);
      setUnread(data.unread || 0);
    } catch { /* offline or signed out */ }
  }, [userId]);

  const subscribe = useCallback((fn) => {
    listeners.current.add(fn);
    return () => listeners.current.delete(fn);
  }, []);

  // The socket. Reconnects with back-off; falls back to polling the count.
  useEffect(() => {
    if (!userId || !token || !WS_BASE) return undefined;
    let ws;
    let stop = false;
    let retry;
    let ping;
    let attempts = 0;
    const connect = () => {
      ws = new WebSocket(`${WS_BASE}/api/ws/inbox?token=${encodeURIComponent(token)}`);
      ws.onopen = () => {
        attempts = 0;
        setLive(true);
        ping = setInterval(() => ws.readyState === 1 && ws.send('{"type":"ping"}'), 25000);
      };
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.type === 'hello') {
          setUnread(msg.unread || 0);
          if (msg.status) setStatusState(msg.status);
          if (msg.away?.count) setAway(msg.away);
        } else if (msg.type === 'status' && msg.status) {
          // changed in another tab, or in Noxdock / Campaigns / VDC for a Koodh Support account
          setStatusState(msg.status);
          setFocus(msg.focus || null);
        } else if (msg.type === 'mcp') {
          // An AI app is using the Clara connector right now (see McpChatHead).
          window.dispatchEvent(new CustomEvent('clara-mcp-activity', { detail: msg.items || [] }));
        } else if (msg.type === 'notification' && msg.item) {
          setUnread((n) => n + (msg.item.read ? 0 : 1));
          listeners.current.forEach((fn) => fn(msg.item));
        }
      };
      ws.onclose = (ev) => {
        setLive(false);
        clearInterval(ping);
        if (stop || ev.code === 4001) return;
        attempts += 1;
        retry = setTimeout(connect, Math.min(30000, 1500 * 2 ** Math.min(attempts, 4)));
      };
    };
    connect();
    return () => {
      stop = true;
      clearTimeout(retry);
      clearInterval(ping);
      try { ws?.close(); } catch { /* already closed */ }
    };
  }, [userId, token]);

  useEffect(() => {
    if (!userId) { setUnread(0); setAway(null); return undefined; }
    refreshCount();
    const t = setInterval(() => { if (!live) refreshCount(); }, 60000);
    return () => clearInterval(t);
  }, [userId, live, refreshCount]);

  const fetchAway = useCallback(async () => {
    try {
      const { data } = await axios.get(`${API}/inbox/away`);
      if (data.bundle?.count) setAway(data.bundle);
    } catch { /* not important */ }
  }, []);

  // Online again after away, focus or do-not-disturb: show what piled up.
  // Focus takes its settings along: { allow_people, allow_kinds, focus_minutes }.
  const setStatus = useCallback(async (next, focusSettings) => {
    const prev = status;
    setStatusState(next);
    try {
      const { data } = await axios.put(`${API}/inbox/status`, { status: next, ...(focusSettings || {}) });
      setFocus(data.focus || null);
      if (next === 'online' && prev !== 'online') fetchAway();
    } catch {
      setStatusState(prev);
    }
  }, [status, fetchAway]);

  const loadStatus = useCallback(() => {
    if (!userId) return;
    axios.get(`${API}/inbox/status`).then(({ data }) => {
      setStatusState(data.status || 'online');
      setFocus(data.focus || null);
    }).catch(() => {});
  }, [userId]);
  useEffect(() => { loadStatus(); }, [loadStatus]);

  // A timed focus session ends by itself; pick that up when it's due.
  useEffect(() => {
    if (status !== 'focus' || !focus?.until) return undefined;
    const wait = new Date(focus.until).getTime() - Date.now() + 1500;
    const id = setTimeout(loadStatus, Math.max(1000, Math.min(wait, 6 * 3600 * 1000)));
    return () => clearTimeout(id);
  }, [status, focus?.until, loadStatus]);

  // Inactivity: no mouse, keyboard or touch in any Clara tab for IDLE_MINUTES.
  useEffect(() => {
    if (!userId) return undefined;
    const KEY = 'clara-last-activity';
    const IDLE_MS = IDLE_MINUTES * 60 * 1000;
    let idleNow = false;
    let lastWrite = 0;
    const mark = () => {
      const now = Date.now();
      if (now - lastWrite > 5000) {
        lastWrite = now;
        try { localStorage.setItem(KEY, String(now)); } catch { /* private mode */ }
      }
      if (idleNow) report(false);
    };
    const lastActivity = () => {
      let t = lastWrite;
      try { t = Math.max(t, Number(localStorage.getItem(KEY)) || 0); } catch { /* ignore */ }
      return t || Date.now();
    };
    const report = (next) => {
      idleNow = next;
      setIdle(next);
      axios.put(`${API}/inbox/activity`, { idle: next }).catch(() => {});
    };
    mark();
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'];
    events.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    const onVisible = () => { if (document.visibilityState === 'visible') mark(); };
    document.addEventListener('visibilitychange', onVisible);
    // Another tab became active again.
    const onStorage = (e) => { if (e.key === KEY && idleNow) report(false); };
    window.addEventListener('storage', onStorage);
    const timer = setInterval(() => {
      if (!idleNow && Date.now() - lastActivity() > IDLE_MS) report(true);
    }, 30000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, mark));
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('storage', onStorage);
      clearInterval(timer);
    };
  }, [userId]);

  const dismissAway = useCallback(async () => {
    setAway(null);
    try { await axios.post(`${API}/inbox/away/seen`); } catch { /* not important */ }
  }, []);

  const value = useMemo(() => ({
    unread, setUnread, refreshCount, subscribe, away, dismissAway, live, panelOpen, setPanelOpen, status, setStatus,
    focus, focusSetupOpen, setFocusSetupOpen, idle,
  }), [unread, refreshCount, subscribe, away, dismissAway, live, panelOpen, status, setStatus, focus, focusSetupOpen, idle]);

  return createElement(InboxContext.Provider, { value }, children);
}

export function useInbox() {
  return useContext(InboxContext) || { unread: 0, setUnread: () => {}, refreshCount: () => {}, subscribe: () => () => {}, away: null, dismissAway: () => {}, live: false, panelOpen: false, setPanelOpen: () => {}, status: 'online', setStatus: () => {}, focus: null, focusSetupOpen: false, setFocusSetupOpen: () => {}, idle: false };
}

export const inboxApi = {
  list: (params) => axios.get(`${API}/inbox`, { params }).then((r) => r.data),
  read: (body) => axios.post(`${API}/inbox/read`, body).then((r) => r.data),
  unread: (id) => axios.post(`${API}/inbox/${id}/unread`).then((r) => r.data),
  remove: (id) => axios.delete(`${API}/inbox/${id}`).then((r) => r.data),
  clear: (scope) => axios.post(`${API}/inbox/clear`, { scope }).then((r) => r.data),
  reminders: (scope) => axios.get(`${API}/inbox/reminders`, { params: { scope } }).then((r) => r.data.reminders),
  addReminder: (body) => axios.post(`${API}/inbox/reminders`, body).then((r) => r.data),
  updateReminder: (id, body) => axios.put(`${API}/inbox/reminders/${id}`, body).then((r) => r.data),
  snooze: (id, minutes) => axios.post(`${API}/inbox/reminders/${id}/snooze`, { minutes }).then((r) => r.data),
  removeReminder: (id) => axios.delete(`${API}/inbox/reminders/${id}`).then((r) => r.data),
};

// After this long without mouse/keyboard you show as "Signed in, not active" (grey).
export const IDLE_MINUTES = 10;

/** Automatic states shown on top of the chosen status. */
export const AUTO_STATES = {
  in_call: { label: 'In a call', dot: 'bg-yellow-400', chip: 'bg-yellow-50 text-yellow-800' },
  idle: { label: 'Signed in, not active', dot: 'bg-zinc-400', chip: 'bg-zinc-100 text-zinc-600' },
};

export const callLabel = (names = []) => (names.length ? `In a call with ${names.length > 2 ? `${names[0]} and ${names.length - 1} others` : names.join(' and ')}` : 'In a call');

export const STATUS_OPTIONS = [
  { id: 'online', label: 'Online', hint: 'All notifications, right away', dot: 'bg-emerald-500' },
  { id: 'away', label: 'Away', hint: 'Bundled, with one notice', dot: 'bg-amber-500' },
  { id: 'focus', label: 'Focus', hint: 'Only what matters, and calls you allow', dot: 'bg-violet-500' },
  { id: 'dnd', label: 'Do not disturb', hint: 'Bundled, no notice or sound', dot: 'bg-rose-500' },
];

export function timeAgo(iso) {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.round(s / 86400)}d`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function dayLabel(iso) {
  const d = new Date(iso);
  const today = new Date();
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(today) - start(d)) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return d.toLocaleDateString('en-GB', { weekday: 'long' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}
