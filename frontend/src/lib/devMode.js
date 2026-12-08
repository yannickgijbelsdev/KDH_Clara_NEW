/* eslint-disable */
/*
 * Development mode for Koodh Support Staff.
 *
 * While it is on, this records what happens on this device so problems can be
 * debugged without opening the browser's own tools:
 *   - network: every XMLHttpRequest (axios) and fetch, with status, timing,
 *     request body, response preview and headers (secrets redacted)
 *   - console: log / info / warn / error, uncaught errors and rejections
 *   - sockets: every WebSocket, its state and recent frames
 *   - navigation: route changes
 * Nothing leaves the browser. Turning the mode off restores the originals.
 */
const KEY = 'clara-dev-mode';
const MAX_NET = 300;
const MAX_LOG = 400;
const MAX_FRAMES = 60;
const PREVIEW = 20000;

const SECRET_HEADERS = /^(authorization|cookie|x-api-key|x-auth-token|x-csrf-token)$/i;

let enabled = false;
let installed = false;
let seq = 0;
let version = 0;
const listeners = new Set();
const state = { network: [], logs: [], sockets: [], routes: [] };
const originals = {};

let scheduled = false;
function emit() {
  version += 1;
  if (scheduled) return;
  scheduled = true;
  (window.requestAnimationFrame || setTimeout)(() => {
    scheduled = false;
    listeners.forEach((fn) => fn());
  });
}

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function getVersion() { return version; }
export function getState() { return state; }
export function isDevModeOn() { return enabled; }

/** Hide tokens in URLs (e.g. websocket ?token=...). */
export function redactUrl(url) {
  return String(url || '').replace(/([?&](?:token|access_token|exchange_token|api_key|key)=)[^&#]+/gi, '$1REDACTED');
}

function redactHeaders(h) {
  const out = {};
  Object.entries(h || {}).forEach(([k, v]) => { out[k] = SECRET_HEADERS.test(k) ? 'REDACTED' : String(v); });
  return out;
}

function preview(body) {
  if (body == null) return null;
  if (typeof body === 'string') {
    const text = body.length > PREVIEW ? `${body.slice(0, PREVIEW)}… [${(body.length / 1024).toFixed(1)} KB]` : body;
    try { return JSON.parse(text); } catch { return text; }
  }
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    const o = {};
    body.forEach((v, k) => { o[k] = typeof v === 'string' ? v : `[file ${v.name || ''} ${v.size || 0} B]`; });
    return o;
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) return `[blob ${body.size} B]`;
  if (body instanceof ArrayBuffer) return `[binary ${body.byteLength} B]`;
  try { return JSON.parse(JSON.stringify(body)); } catch { return String(body); }
}

function pushNet(entry) {
  state.network = [entry, ...state.network].slice(0, MAX_NET);
  emit();
  return entry;
}
function updateNet(id, patch) {
  state.network = state.network.map((e) => (e.id === id ? { ...e, ...patch } : e));
  emit();
}
function pushLog(level, args, extra = {}) {
  const text = args.map((a) => {
    if (a instanceof Error) return `${a.name}: ${a.message}\n${a.stack || ''}`;
    if (typeof a === 'string') return a;
    try { return JSON.stringify(a, null, 2); } catch { return String(a); }
  }).join(' ');
  state.logs = [{ id: ++seq, level, text: text.slice(0, 8000), at: new Date().toISOString(), ...extra }, ...state.logs].slice(0, MAX_LOG);
  emit();
}

// ── Instrumentation ────────────────────────────────────────────────────

function install() {
  if (installed) return;
  installed = true;

  // XMLHttpRequest (axios)
  const XHR = window.XMLHttpRequest;
  originals.xhrOpen = XHR.prototype.open;
  originals.xhrSend = XHR.prototype.send;
  originals.xhrSetHeader = XHR.prototype.setRequestHeader;
  XHR.prototype.open = function (method, url, ...rest) {
    this.__dev = { method: String(method || 'GET').toUpperCase(), url: String(url), headers: {} };
    return originals.xhrOpen.call(this, method, url, ...rest);
  };
  XHR.prototype.setRequestHeader = function (k, v) {
    if (this.__dev) this.__dev.headers[k] = v;
    return originals.xhrSetHeader.call(this, k, v);
  };
  XHR.prototype.send = function (body) {
    const d = this.__dev;
    if (d && enabled) {
      const id = ++seq;
      const start = performance.now();
      pushNet({ id, kind: 'xhr', method: d.method, url: redactUrl(d.url), status: null, pending: true,
        at: new Date().toISOString(), requestHeaders: redactHeaders(d.headers), requestBody: preview(body) });
      this.addEventListener('loadend', () => {
        let resp = null;
        try {
          if (this.responseType === '' || this.responseType === 'text') resp = preview(this.responseText);
          else if (this.responseType === 'json') resp = this.response;
          else resp = `[${this.responseType}]`;
        } catch { /* opaque */ }
        const headers = {};
        try {
          (this.getAllResponseHeaders() || '').trim().split(/[\r\n]+/).forEach((line) => {
            const i = line.indexOf(':');
            if (i > 0) headers[line.slice(0, i).trim()] = line.slice(i + 1).trim();
          });
        } catch { /* ignore */ }
        updateNet(id, { status: this.status || 'ERR', pending: false, duration: Math.round(performance.now() - start),
          responseHeaders: redactHeaders(headers), response: resp,
          size: (typeof this.responseText === 'string' && this.responseType !== 'json') ? this.responseText.length : null });
      });
    }
    return originals.xhrSend.call(this, body);
  };

  // fetch
  originals.fetch = window.fetch;
  window.fetch = async function (input, init = {}) {
    if (!enabled) return originals.fetch.call(this, input, init);
    const url = typeof input === 'string' ? input : input?.url || String(input);
    const method = String(init.method || input?.method || 'GET').toUpperCase();
    const headers = {};
    try { new Headers(init.headers || input?.headers || {}).forEach((v, k) => { headers[k] = v; }); } catch { /* ignore */ }
    const id = ++seq;
    const start = performance.now();
    pushNet({ id, kind: 'fetch', method, url: redactUrl(url), status: null, pending: true,
      at: new Date().toISOString(), requestHeaders: redactHeaders(headers), requestBody: preview(init.body) });
    try {
      const res = await originals.fetch.call(this, input, init);
      const rh = {};
      res.headers.forEach((v, k) => { rh[k] = v; });
      let resp = null;
      let size = null;
      try {
        const type = res.headers.get('content-type') || '';
        if (/json|text|xml|html/.test(type)) {
          const t = await res.clone().text();
          size = t.length;
          resp = preview(t);
        } else resp = `[${type || 'binary'}]`;
      } catch { /* stream or opaque */ }
      updateNet(id, { status: res.status, pending: false, duration: Math.round(performance.now() - start), responseHeaders: redactHeaders(rh), response: resp, size });
      return res;
    } catch (err) {
      updateNet(id, { status: 'ERR', pending: false, duration: Math.round(performance.now() - start), response: String(err && err.message || err) });
      throw err;
    }
  };

  // WebSocket
  const WS = window.WebSocket;
  originals.WebSocket = WS;
  function DevSocket(url, protocols) {
    const sock = protocols !== undefined ? new WS(url, protocols) : new WS(url);
    const rec = { id: ++seq, url: redactUrl(url), state: 'connecting', opened: null, closed: null, code: null, reason: '', sent: 0, received: 0, frames: [], at: new Date().toISOString() };
    state.sockets = [rec, ...state.sockets].slice(0, 50);
    emit();
    const frame = (dir, data) => {
      rec.frames = [{ dir, at: new Date().toISOString(), data: typeof data === 'string' ? data.slice(0, 2000) : `[binary ${data?.byteLength || data?.size || 0} B]` }, ...rec.frames].slice(0, MAX_FRAMES);
    };
    sock.addEventListener('open', () => { rec.state = 'open'; rec.opened = new Date().toISOString(); emit(); });
    sock.addEventListener('message', (e) => { rec.received += 1; frame('in', e.data); emit(); });
    sock.addEventListener('error', () => { rec.state = 'error'; emit(); pushLog('error', [`WebSocket error: ${rec.url}`], { source: 'socket' }); });
    sock.addEventListener('close', (e) => { rec.state = 'closed'; rec.closed = new Date().toISOString(); rec.code = e.code; rec.reason = e.reason; emit(); });
    const send = sock.send.bind(sock);
    sock.send = (data) => { rec.sent += 1; frame('out', data); emit(); return send(data); };
    return sock;
  }
  DevSocket.prototype = WS.prototype;
  ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach((k) => { DevSocket[k] = WS[k]; });
  window.WebSocket = DevSocket;

  // console + uncaught errors
  ['log', 'info', 'warn', 'error', 'debug'].forEach((level) => {
    originals[`console_${level}`] = console[level];
    console[level] = (...args) => {
      try { pushLog(level, args); } catch { /* never break logging */ }
      return originals[`console_${level}`].apply(console, args);
    };
  });
  originals.onError = (e) => pushLog('error', [e.error || e.message || 'Uncaught error'], { source: 'window', where: e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : '' });
  originals.onRejection = (e) => pushLog('error', ['Unhandled promise rejection:', e.reason], { source: 'promise' });
  window.addEventListener('error', originals.onError);
  window.addEventListener('unhandledrejection', originals.onRejection);

  // navigation
  const logRoute = () => {
    state.routes = [{ id: ++seq, path: location.pathname + location.search, at: new Date().toISOString() }, ...state.routes].slice(0, 100);
    emit();
  };
  originals.pushState = history.pushState;
  originals.replaceState = history.replaceState;
  history.pushState = function (...a) { const r = originals.pushState.apply(this, a); logRoute(); return r; };
  history.replaceState = function (...a) { const r = originals.replaceState.apply(this, a); logRoute(); return r; };
  originals.onPop = logRoute;
  window.addEventListener('popstate', logRoute);
  logRoute();
}

function uninstall() {
  if (!installed) return;
  installed = false;
  const XHR = window.XMLHttpRequest;
  XHR.prototype.open = originals.xhrOpen;
  XHR.prototype.send = originals.xhrSend;
  XHR.prototype.setRequestHeader = originals.xhrSetHeader;
  window.fetch = originals.fetch;
  window.WebSocket = originals.WebSocket;
  ['log', 'info', 'warn', 'error', 'debug'].forEach((l) => { console[l] = originals[`console_${l}`]; });
  window.removeEventListener('error', originals.onError);
  window.removeEventListener('unhandledrejection', originals.onRejection);
  history.pushState = originals.pushState;
  history.replaceState = originals.replaceState;
  window.removeEventListener('popstate', originals.onPop);
}

/** Turn the mode on or off. `allowed` is false for everyone but Koodh Support. */
export function setDevMode(on, allowed = true) {
  const next = !!(on && allowed);
  if (next === enabled) return;
  enabled = next;
  try { next ? localStorage.setItem(KEY, '1') : localStorage.removeItem(KEY); } catch { /* storage off */ }
  if (next) install(); else uninstall();
  document.documentElement.classList.toggle('clara-dev-on', next);
  window.dispatchEvent(new CustomEvent('clara-dev-mode', { detail: next }));
  emit();
}

export function savedDevMode() {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

export function clearRecords(which) {
  if (!which || which === 'network') state.network = [];
  if (!which || which === 'logs') state.logs = [];
  if (!which || which === 'sockets') state.sockets = state.sockets.filter((s) => s.state === 'open' || s.state === 'connecting');
  if (!which || which === 'routes') state.routes = [];
  emit();
}

/** cURL for a recorded request, without secrets. */
export function asCurl(e) {
  const base = /^https?:/i.test(e.url) ? e.url : `${location.origin}${e.url}`;
  const parts = [`curl -X ${e.method} '${base}'`];
  Object.entries(e.requestHeaders || {}).forEach(([k, v]) => { if (v !== 'REDACTED') parts.push(`-H '${k}: ${String(v).replace(/'/g, "'\\''")}'`); });
  if (e.requestBody != null) parts.push(`--data '${(typeof e.requestBody === 'string' ? e.requestBody : JSON.stringify(e.requestBody)).replace(/'/g, "'\\''")}'`);
  return parts.join(' \\\n  ');
}

// Start recording right away on a reload with the mode on, so sockets and
// requests made before React mounts are captured too. DevModeLayer turns it
// off again if the signed-in person is not Koodh Support.
if (typeof window !== 'undefined' && savedDevMode()) {
  enabled = true;
  install();
  document.documentElement.classList.add('clara-dev-on');
}
