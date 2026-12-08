/* eslint-disable */
import { useCallback, useEffect, useRef, useState, createContext, useContext } from 'react';
import axios from 'axios';

const LoadingContext = createContext({ isLoading: false, startLoading: () => {}, stopLoading: () => {} });

export function useTopLoader() {
  return useContext(LoadingContext);
}

// Own event name: 'clara-navigate' belongs to Clara Scan's guided fixes.
const NAV_EVENT = 'clara-route-change';
let historyPatched = false;
function patchHistory() {
  if (historyPatched || typeof window === 'undefined') return;
  historyPatched = true;
  ['pushState', 'replaceState'].forEach((fn) => {
    const orig = window.history[fn];
    window.history[fn] = function patched(...args) {
      const before = window.location.pathname;
      const out = orig.apply(this, args);
      if (window.location.pathname !== before) window.dispatchEvent(new Event(NAV_EVENT));
      return out;
    };
  });
  window.addEventListener('popstate', () => window.dispatchEvent(new Event(NAV_EVENT)));
}

/**
 * Thin brand-coloured bar along the very top of the window. It starts when
 * you go to another page or save something, keeps creeping forward while
 * requests are running, and finishes when everything has arrived.
 * Background polling on its own never starts it.
 */
export function TopLoaderProvider({ children }) {
  const [active, setActive] = useState(false);
  const [progress, setProgress] = useState(0);
  const [visible, setVisible] = useState(false);
  const inflight = useRef(0);
  const manual = useRef(0);
  const running = useRef(false);
  const idleTimer = useRef(null);
  const showTimer = useRef(null);
  const capTimer = useRef(null);

  const finish = useCallback(() => {
    if (!running.current) return;
    running.current = false;
    clearTimeout(showTimer.current);
    clearTimeout(capTimer.current);
    setProgress(100);
    setTimeout(() => { setVisible(false); setActive(false); setProgress(0); }, 380);
  }, []);

  const checkIdle = useCallback(() => {
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => {
      if (inflight.current <= 0 && manual.current <= 0) finish();
    }, 220);
  }, [finish]);

  const begin = useCallback(() => {
    if (running.current) return;
    running.current = true;
    setActive(true);
    setProgress(8);
    // Only show for things that take a moment, so quick clicks don't flicker.
    clearTimeout(showTimer.current);
    showTimer.current = setTimeout(() => setVisible(true), 120);
    // Never hang around for ever.
    clearTimeout(capTimer.current);
    capTimer.current = setTimeout(finish, 15000);
    checkIdle();
  }, [checkIdle, finish]);

  // Creep forward while running: fast at first, slower near the end.
  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => setProgress((p) => (p >= 92 ? p : p + Math.max(0.6, (92 - p) * 0.09))), 160);
    return () => clearInterval(id);
  }, [active]);

  useEffect(() => {
    patchHistory();
    const onNav = () => begin();
    window.addEventListener(NAV_EVENT, onNav);

    const reqId = axios.interceptors.request.use((cfg) => {
      inflight.current += 1;
      if ((cfg.method || 'get').toLowerCase() !== 'get') begin();
      if (running.current) clearTimeout(idleTimer.current);
      return cfg;
    });
    const done = () => { inflight.current = Math.max(0, inflight.current - 1); if (running.current) checkIdle(); };
    const resId = axios.interceptors.response.use(
      (res) => { done(); return res; },
      (err) => { done(); return Promise.reject(err); },
    );

    const origFetch = window.fetch;
    window.fetch = function trackedFetch(input, init) {
      const url = typeof input === 'string' ? input : input?.url || '';
      const tracked = url.includes('/api/');
      if (tracked) {
        inflight.current += 1;
        if ((init?.method || 'GET').toUpperCase() !== 'GET') begin();
      }
      const p = origFetch.apply(this, arguments);
      if (tracked) p.then(done, done);
      return p;
    };

    return () => {
      window.removeEventListener(NAV_EVENT, onNav);
      axios.interceptors.request.eject(reqId);
      axios.interceptors.response.eject(resId);
      window.fetch = origFetch;
    };
  }, [begin, checkIdle]);

  const startLoading = useCallback(() => { manual.current += 1; begin(); }, [begin]);
  const stopLoading = useCallback(() => { manual.current = Math.max(0, manual.current - 1); checkIdle(); }, [checkIdle]);

  return (
    <LoadingContext.Provider value={{ isLoading: active, startLoading, stopLoading }}>
      <div
        className="fixed top-0 left-0 right-0 z-[9999] h-[3px] pointer-events-none"
        style={{ opacity: visible ? 1 : 0, transition: 'opacity 0.3s ease' }}
        data-testid="top-loader"
        aria-hidden="true"
      >
        <div
          className="h-full rounded-r-full clara-topbar-progress"
          style={{ width: `${progress}%`, transition: progress === 0 ? 'none' : 'width 0.25s ease-out' }}
        />
      </div>
      {children}
    </LoadingContext.Provider>
  );
}
