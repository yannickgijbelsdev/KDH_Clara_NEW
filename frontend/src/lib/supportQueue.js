import { useEffect, useState } from 'react';
import axios from 'axios';

/*
 * One shared copy of /support-staff/me for the Support button, the queue bar
 * and the sign-in pop-up, so they poll once together and always agree.
 */
const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

let state = null;
let timer = null;
let inflight = null;
const subs = new Set();

const emit = () => subs.forEach((fn) => fn(state));

export function refreshSupportQueue() {
  if (inflight) return inflight;
  inflight = axios.get(`${API}/support-staff/me`)
    .then(({ data }) => { state = data; emit(); return data; })
    .catch(() => state)
    .finally(() => { inflight = null; });
  return inflight;
}

export function patchSupportQueue(fn) {
  if (!state) return;
  state = fn(state);
  emit();
}

function start() {
  if (timer) return;
  refreshSupportQueue();
  timer = setInterval(() => { if (document.visibilityState === 'visible') refreshSupportQueue(); }, 15000);
  window.addEventListener('focus', refreshSupportQueue);
}

function stop() {
  clearInterval(timer);
  timer = null;
  state = null; // the next person who signs in starts fresh
  window.removeEventListener('focus', refreshSupportQueue);
}

/** Returns the queue data (null until loaded, {is_staff:false} for others). */
export function useSupportQueue(enabled = true) {
  const [data, setData] = useState(state);
  useEffect(() => {
    if (!enabled) return undefined;
    subs.add(setData);
    start();
    if (state) setData(state);
    return () => { subs.delete(setData); if (!subs.size) stop(); };
  }, [enabled]);
  return data;
}

export async function setQueueSignedIn(patch) {
  patchSupportQueue((s) => ({ ...s, queue: { ...s.queue, ...patch } }));
  const { data } = await axios.put(`${API}/support-staff/me`, patch);
  patchSupportQueue((s) => ({ ...s, queue: data.queue }));
  refreshSupportQueue();
  return data.queue;
}

export async function assignTicket(ticketId, userId) {
  const { data } = await axios.put(`${API}/support-tickets/${ticketId}/assign`, { user_id: userId || null });
  patchSupportQueue((s) => ({
    ...s,
    tickets: (s.tickets || []).map((t) => (t.id === ticketId ? { ...t, ...data } : t)),
  }));
  refreshSupportQueue();
  return data;
}

/** Live "1:23:45" style duration since an ISO time, ticking every second. */
export function useSince(iso) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!iso) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [iso]);
  if (!iso) return null;
  const s = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

export const OPEN_SUPPORT_QUEUE = 'clara-open-support-queue';
export const openSupportQueue = () => window.dispatchEvent(new CustomEvent(OPEN_SUPPORT_QUEUE));

// "Just signed in" flag. Read by several components right after sign-in, so it
// stays true for a short while after the first read instead of once only.
let freshAt = 0;
export function isFreshLogin() {
  try {
    if (sessionStorage.getItem('clara-fresh-login') === '1') {
      sessionStorage.removeItem('clara-fresh-login');
      freshAt = Date.now();
    }
  } catch { /* storage unavailable */ }
  return Date.now() - freshAt < 20000;
}
