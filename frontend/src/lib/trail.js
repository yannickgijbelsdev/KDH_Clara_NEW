/**
 * A short memory of what happened in this tab: pages, API calls, clicks and
 * errors. It never leaves the browser unless the user sends it with a support
 * ticket. No request bodies, form values, tokens or query values are kept.
 */
import axios from 'axios';

const KEY = 'clara-trail';
const MAX = 300;
let events = [];
let installed = false;
let recordingStartedAt = null;
const errorListeners = new Set();

try { events = JSON.parse(sessionStorage.getItem(KEY) || '[]'); } catch { events = []; }

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { sessionStorage.setItem(KEY, JSON.stringify(events.slice(-MAX))); } catch { /* quota */ }
  }, 300);
}

function push(type, data) {
  const ev = { t: Date.now(), type, ...data };
  if (recordingStartedAt) ev.rec = Math.round((ev.t - recordingStartedAt) / 1000);
  events.push(ev);
  if (events.length > MAX) events = events.slice(-MAX);
  save();
  return ev;
}

const clip = (s, n) => {
  const str = typeof s === 'string' ? s : (() => { try { return JSON.stringify(s); } catch { return String(s); } })();
  return str && str.length > n ? `${str.slice(0, n)}…` : str;
};

// Keep the path, drop query values (they can hold search terms or ids we don't need).
export function cleanUrl(url) {
  try {
    const u = new URL(url, window.location.origin);
    const keys = [...u.searchParams.keys()];
    return u.pathname + (keys.length ? `?${keys.map((k) => `${k}=…`).join('&')}` : '');
  } catch {
    return String(url).split('?')[0];
  }
}

const isApi = (url) => /\/api\//.test(url || '');
const noisy = (url) => /\/api\/(auth\/refresh|inbox\/summary|support-tickets\/counts|health|chat\/unread)/.test(url || '');

function apiEvent({ method, url, status, ms, detail, network }) {
  if (!isApi(url) || (noisy(url) && status < 400)) return;
  const failed = network || status >= 400;
  const ev = push('api', {
    method: (method || 'get').toUpperCase(), url: cleanUrl(url), status: status || 0, ms,
    ...(failed && detail ? { detail: clip(detail, 300) } : {}), ...(network ? { network: true } : {}),
  });
  if (!(network || status >= 500)) return;
  // A background poll that hits a 502/503/504 or loses the connection is
  // usually the server restarting during a deploy. Keep it in the trail, but
  // only raise it when it keeps happening (3 times within 2 minutes).
  if (noisy(url) && (network || [502, 503, 504].includes(status))) {
    const now = Date.now();
    blips = blips.filter((t) => now - t < 120000).concat(now);
    if (blips.length < 3) return;
    blips = [];
  }
  errorListeners.forEach((fn) => fn(ev));
}
let blips = [];

export function onProblem(fn) {
  errorListeners.add(fn);
  return () => errorListeners.delete(fn);
}

export function installTrail() {
  if (installed) return;
  installed = true;

  axios.interceptors.request.use((config) => {
    config.metadata = { start: performance.now() };
    return config;
  });
  axios.interceptors.response.use(
    (res) => {
      const start = res.config?.metadata?.start;
      apiEvent({ method: res.config?.method, url: res.config?.url, status: res.status, ms: start ? Math.round(performance.now() - start) : undefined });
      return res;
    },
    (err) => {
      const cfg = err.config || {};
      const start = cfg.metadata?.start;
      if (!axios.isCancel(err)) {
        apiEvent({
          method: cfg.method, url: cfg.url, status: err.response?.status,
          ms: start ? Math.round(performance.now() - start) : undefined,
          detail: err.response?.data?.detail || err.message, network: !err.response,
        });
      }
      return Promise.reject(err);
    },
  );

  if (window.fetch && !window.fetch.__claraTrail) {
    const orig = window.fetch.bind(window);
    const wrapped = async (input, init) => {
      const url = typeof input === 'string' ? input : input?.url;
      const method = init?.method || input?.method || 'GET';
      const start = performance.now();
      try {
        const res = await orig(input, init);
        let detail;
        if (res.status >= 400 && isApi(url)) {
          try { detail = (await res.clone().json())?.detail; } catch { /* not json */ }
        }
        apiEvent({ method, url, status: res.status, ms: Math.round(performance.now() - start), detail });
        return res;
      } catch (e) {
        apiEvent({ method, url, ms: Math.round(performance.now() - start), detail: e.message, network: true });
        throw e;
      }
    };
    wrapped.__claraTrail = true;
    window.fetch = wrapped;
  }

  window.addEventListener('error', (e) => {
    if (!e.message) return;
    const ev = push('error', { message: clip(e.message, 300), source: e.filename ? `${cleanUrl(e.filename)}:${e.lineno}` : undefined, stack: clip(e.error?.stack, 1200) });
    errorListeners.forEach((fn) => fn(ev));
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    if (r?.isAxiosError) return; // already logged as an API call
    const ev = push('error', { message: clip(r?.message || r, 300), stack: clip(r?.stack, 1200), kind: 'promise' });
    errorListeners.forEach((fn) => fn(ev));
  });

  // What the user clicked: the label of buttons and links, never typed values.
  document.addEventListener('click', (e) => {
    const el = e.target?.closest?.('button, a, [role="button"], [role="menuitem"], [role="tab"]');
    if (!el || el.closest('[data-trail-ignore]')) return;
    const label = (el.getAttribute('aria-label') || el.innerText || el.title || '').replace(/\s+/g, ' ').trim();
    const testid = el.getAttribute('data-testid');
    if (!label && !testid) return;
    push('click', { label: clip(label, 60), testid: testid || undefined });
  }, true);
}

export function trackPage(path, title) {
  const last = [...events].reverse().find((e) => e.type === 'page');
  if (last && last.path === path) return;
  push('page', { path: cleanUrl(path), title: clip(title, 80) });
}

export function logError(message, extra = {}) {
  const ev = push('error', { message: clip(message, 300), ...extra });
  errorListeners.forEach((fn) => fn(ev));
}

export function startRecordingMark() {
  recordingStartedAt = Date.now();
  push('recording', { state: 'start' });
}

export function stopRecordingMark() {
  push('recording', { state: 'stop' });
  recordingStartedAt = null;
}

export function getTrail() {
  return events.slice();
}

export function lastProblem() {
  return [...events].reverse().find((e) => e.type === 'error' || (e.type === 'api' && (e.status >= 400 || e.network)));
}

export function environment(extra = {}) {
  const nav = window.navigator;
  return {
    url: cleanUrl(window.location.href),
    user_agent: nav.userAgent,
    language: nav.language,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    viewport: `${window.innerWidth}×${window.innerHeight}`,
    screen: `${window.screen?.width}×${window.screen?.height} @${window.devicePixelRatio || 1}x`,
    theme: document.documentElement.classList.contains('theme-dark') ? 'dark' : 'light',
    online: nav.onLine,
    connection: nav.connection?.effectiveType,
    memory_gb: nav.deviceMemory,
    build: process.env.REACT_APP_BUILD_ID || undefined,
    collected_at: new Date().toISOString(),
    ...extra,
  };
}

/** A one-line description of what went wrong, for the ticket subject. */
export function describeProblem(ev) {
  if (!ev) return '';
  if (ev.type === 'api') {
    if (ev.network) return `${ev.method} ${ev.url} did not reach the server`;
    return `${ev.method} ${ev.url} failed (${ev.status})`;
  }
  return ev.message || 'Something went wrong';
}
