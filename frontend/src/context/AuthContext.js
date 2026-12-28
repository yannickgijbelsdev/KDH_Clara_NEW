/* eslint-disable */
import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import { extractAndCleanExchangeToken, redeemExchangeToken } from '../services/subdomainAuth';
import { getAuthToken, setAuthToken } from '../lib/authToken';
import { signedIn, signedOut } from '../components/NoxdockSignIn';

const AuthContext = createContext(null);

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

// Session policy (enforced server-side too): 12h absolute via HttpOnly cookie, 60 min idle
const SESSION_WARNING_MINUTES = 5;
const IDLE_LIMIT_MS = 60 * 60 * 1000;
const IDLE_WARNING_MS = 55 * 60 * 1000;
const REFRESH_LEAD_MS = 2 * 60 * 1000;
const RECENT_ACTIVITY_MS = 15 * 60 * 1000;
const COOKIE_REQ = { withCredentials: true, headers: { 'X-Requested-With': 'XMLHttpRequest' } };

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [loading, setLoading] = useState(true);
  const [connectionError, setConnectionError] = useState(false);
  const [impersonating, setImpersonating] = useState(null); // Original user when impersonating
  const [sessionExpiresAt, setSessionExpiresAt] = useState(null);
  const [showSessionWarning, setShowSessionWarning] = useState(false);
  const [sessionTimeLeft, setSessionTimeLeft] = useState(null);
  const lastActivityRef = useRef(Date.now());
  const accessExpRef = useRef(0);
  const refreshTimerRef = useRef(null);
  const refreshPromiseRef = useRef(null);
  const sessionExpRef = useRef(null);

  const applyToken = useCallback((newToken, expiresAt) => {
    setAuthToken(newToken);
    if (newToken) axios.defaults.headers.common['Authorization'] = `Bearer ${newToken}`;
    else delete axios.defaults.headers.common['Authorization'];
    accessExpRef.current = expiresAt ? expiresAt * 1000 : 0;
    setToken(newToken);
  }, []);

  const applySessionExpiry = useCallback((exp) => {
    sessionExpRef.current = exp || null;
    setSessionExpiresAt(exp || null);
  }, []);

  // Exchange the HttpOnly session cookie for a fresh in-memory access token (deduplicated)
  const refreshAccessToken = useCallback(() => {
    if (refreshPromiseRef.current) return refreshPromiseRef.current;
    const p = axios.post(`${API}/auth/refresh`, {}, COOKIE_REQ)
      .then((r) => {
        applyToken(r.data.token, r.data.expires_at);
        applySessionExpiry(r.data.session_expires_at);
        if (!r.data.impersonating) {
          localStorage.removeItem('impersonating');
          setImpersonating(null);
        }
        return r.data.token;
      })
      .finally(() => { refreshPromiseRef.current = null; });
    refreshPromiseRef.current = p;
    return p;
  }, [applyToken, applySessionExpiry]);

  const fetchUser = async (opts = {}) => {
    const { silent = false } = opts;
    try {
      let response;
      // Retry transient failures (timeouts / 5xx / network) instead of logging the user out.
      for (let attempt = 1; ; attempt += 1) {
        try {
          response = await axios.get(`${API}/auth/me`, {
            headers: { 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' },
            timeout: 15000,
          });
          break;
        } catch (err) {
          const st = err?.response?.status;
          if (st === 401 || st === 403 || attempt >= 3) throw err;
          await new Promise((r) => setTimeout(r, 1500 * attempt));
        }
      }
      setConnectionError(false);
      setUser(response.data);
      signedIn();
      const impersonatingData = localStorage.getItem('impersonating');
      if (impersonatingData) setImpersonating(JSON.parse(impersonatingData));
    } catch (error) {
      console.error('Failed to fetch user:', error);
      const status = error?.response?.status;
      if (status === 401 || status === 403) {
        logout();
      } else if (!silent) {
        setConnectionError(true);
      }
    } finally {
      setLoading(false);
    }
  };

  const logout = useCallback((reason) => {
    signedOut();
    const currentToken = getAuthToken();
    // End the server-side session and clear the HttpOnly cookie (audited as Logout)
    axios.post(`${API}/auth/logout`, {}, {
      ...COOKIE_REQ,
      headers: { ...COOKIE_REQ.headers, ...(currentToken ? { Authorization: `Bearer ${currentToken}` } : {}) },
    }).catch(() => {});
    if (reason === 'idle') {
      sessionStorage.setItem('logout_message', 'You were logged out after 60 minutes of inactivity.');
    }
    localStorage.removeItem('impersonating');
    sessionStorage.removeItem('login_wizard_shown');
    sessionStorage.removeItem('show_login_wizard');
    applyToken(null);
    applySessionExpiry(null);
    setUser(null);
    setImpersonating(null);
    setShowSessionWarning(false);
    setSessionTimeLeft(null);
  }, [applyToken, applySessionExpiry]);

  // Boot: legacy tokens in localStorage are discarded; the session comes from the cookie only
  useEffect(() => {
    localStorage.removeItem('token');
    localStorage.removeItem('session_expires_at');
    const exchangeToken = extractAndCleanExchangeToken();
    if (exchangeToken) {
      redeemExchangeToken(exchangeToken).then(result => {
        if (result?.token) {
          applyToken(result.token, result.expires_at);
          applySessionExpiry(result.session_expires_at);
          setUser(result.user);
          fetchUser({ silent: true });
          return;
        }
        setLoading(false);
      }).catch(() => setLoading(false));
      return;
    }
    refreshAccessToken()
      .then(() => fetchUser())
      .catch(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the access token fresh while the user is active; let it lapse while idle
  useEffect(() => {
    if (!token) return undefined;
    clearTimeout(refreshTimerRef.current);
    const delay = Math.max(5000, accessExpRef.current - Date.now() - REFRESH_LEAD_MS);
    refreshTimerRef.current = setTimeout(() => {
      if (Date.now() - lastActivityRef.current < RECENT_ACTIVITY_MS) {
        refreshAccessToken().catch((e) => { if (e?.response?.status === 401) logout(); });
      }
    }, delay);
    return () => clearTimeout(refreshTimerRef.current);
  }, [token, refreshAccessToken, logout]);

  // Activity tracking + idle (60 min) and absolute (12h) session warnings
  useEffect(() => {
    if (!user) return undefined;
    let last = 0;
    const onActivity = () => {
      const now = Date.now();
      if (now - last < 5000) return;
      last = now;
      lastActivityRef.current = now;
      if (accessExpRef.current - now < REFRESH_LEAD_MS) {
        refreshAccessToken().catch((e) => { if (e?.response?.status === 401) logout('idle'); });
      }
    };
    const events = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'wheel'];
    events.forEach((e) => window.addEventListener(e, onActivity, { passive: true }));
    const tick = setInterval(() => {
      const now = Date.now();
      const idle = now - lastActivityRef.current;
      const absLeft = sessionExpRef.current ? sessionExpRef.current * 1000 - now : Infinity;
      if (idle >= IDLE_LIMIT_MS) { logout('idle'); return; }
      if (absLeft <= 0) { logout(); return; }
      const idleLeft = IDLE_LIMIT_MS - idle;
      if (idle >= IDLE_WARNING_MS || absLeft <= SESSION_WARNING_MINUTES * 60 * 1000) {
        setShowSessionWarning(true);
        setSessionTimeLeft(Math.floor(Math.min(idleLeft, absLeft) / 1000));
      } else {
        setShowSessionWarning(false);
      }
    }, 1000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, onActivity));
      clearInterval(tick);
    };
  }, [user, refreshAccessToken, logout]);

  // Expired access token on any axios call: refresh once from the cookie and retry
  useEffect(() => {
    const id = axios.interceptors.response.use(
      (r) => r,
      async (err) => {
        const cfg = err?.config;
        const url = cfg?.url || '';
        if (err?.response?.status === 401 && cfg && !cfg._retried && !url.includes('/auth/') && getAuthToken()) {
          cfg._retried = true;
          try {
            const fresh = await refreshAccessToken();
            cfg.headers = { ...(cfg.headers || {}), Authorization: `Bearer ${fresh}` };
            return axios(cfg);
          } catch {
            logout();
          }
        }
        return Promise.reject(err);
      }
    );
    return () => axios.interceptors.response.eject(id);
  }, [refreshAccessToken, logout]);

  // Same retry for fetch()-based callers that read getAuthToken()
  useEffect(() => {
    const originalFetch = window.fetch;
    window.fetch = async (input, init = {}) => {
      const res = await originalFetch(input, init);
      const url = typeof input === 'string' ? input : input?.url || '';
      const headers = new Headers(init.headers || (typeof input !== 'string' ? input.headers : undefined));
      const auth = headers.get('Authorization');
      if (res.status !== 401 || !auth || !url.startsWith(API) || url.includes('/auth/') || init._retried) return res;
      try {
        const fresh = await refreshAccessToken();
        headers.set('Authorization', `Bearer ${fresh}`);
        return originalFetch(input, { ...init, headers, _retried: true });
      } catch {
        return res;
      }
    };
    return () => { window.fetch = originalFetch; };
  }, [refreshAccessToken]);

  const retryConnection = useCallback(() => {
    refreshAccessToken().then(() => fetchUser()).catch(() => fetchUser());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startSession = (data, userData) => {
    lastActivityRef.current = Date.now();
    try { sessionStorage.setItem('clara-fresh-login', '1'); } catch (e) { /* storage unavailable */ }
    applyToken(data.token, data.expires_at);
    applySessionExpiry(data.session_expires_at);
    setUser(userData);
    setShowSessionWarning(false);
    // The sign-in answer is a short version of the profile; fill in the rest
    // (avatar, support/dev access) right away instead of on the next reload.
    axios.get(`${API}/auth/me`, { headers: { 'Cache-Control': 'no-cache', Authorization: `Bearer ${data.token}` } })
      .then((r) => setUser((prev) => (prev && prev.id === r.data.id
        ? { ...r.data, force_password_change: prev.force_password_change ?? r.data.force_password_change, force_2fa: prev.force_2fa ?? r.data.force_2fa }
        : prev)))
      .catch(() => {});
  };

  const login = async (email, password, totpCode = null, backupCode = null) => {
    const response = await axios.post(`${API}/auth/login`, {
      email,
      password,
      totp_code: totpCode,
      backup_code: backupCode
    }, { withCredentials: true });

    const { requires_2fa, token: newToken, user: userData, temp_token, force_password_change, force_2fa } = response.data;
    if (requires_2fa && !newToken) {
      return { requires_2fa: true, temp_token };
    }
    localStorage.removeItem('impersonating');
    setImpersonating(null);
    const full = { ...userData, force_password_change: force_password_change || false, force_2fa: force_2fa || false };
    try { sessionStorage.setItem('clara-intro', '1'); } catch (e) { /* storage unavailable */ }
    startSession(response.data, full);
    return full;
  };

  const register = async (email, password, name, teamName) => {
    const response = await axios.post(`${API}/auth/register`, {
      email,
      password,
      name,
      team_name: teamName
    }, { withCredentials: true });
    startSession(response.data, response.data.user);
    return response.data.user;
  };

  // Country allow-list: a GEO_BLOCKED response anywhere ends the session immediately
  useEffect(() => {
    const id = axios.interceptors.response.use(
      (r) => r,
      (err) => {
        const detail = err?.response?.data?.detail;
        if (err?.response?.status === 403 && typeof detail === 'string' && detail.startsWith('GEO_BLOCKED')) {
          sessionStorage.setItem('geo_block_message', detail.replace('GEO_BLOCKED: ', ''));
          logout();
        }
        return Promise.reject(err);
      }
    );
    return () => axios.interceptors.response.eject(id);
  }, [logout]);

  // "I'm still here": counts as activity and renews the access token
  const dismissSessionWarning = () => {
    lastActivityRef.current = Date.now();
    setShowSessionWarning(false);
    refreshAccessToken().catch(() => {});
  };

  // Refresh user data from API
  const refreshUser = async () => {
    if (!token) return;
    try {
      const response = await axios.get(`${API}/auth/me`, {
        headers: { 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' }
      });
      setUser(response.data);
      return response.data;
    } catch (error) {
      console.error('Failed to refresh user:', error);
    }
  };

  // Admin: Switch to another user's account
  const switchToUser = async (userId) => {
    try {
      // Build the switch-user request. In multisite context, include the
      // X-Main-Site-ID header so the backend scopes the access check to the
      // site the admin is currently viewing. Falls back to the legacy
      // team-based lookup when no header is present.
      let headers = {};
      try {
        // Peek at the current main site slug from the URL (first path segment)
        const seg = window.location.pathname.split('/').filter(Boolean)[0];
        if (seg && !['network', 'login', 'auth'].includes(seg)) {
          // Resolve slug → id via a quick lookup (cheap even on cold cache)
          const r = await axios.get(`${API}/main-sites/by-slug/${seg}`);
          if (r.data?.id) headers['X-Main-Site-ID'] = r.data.id;
        }
      } catch (_e) {
        // No main site in URL — skip header, backend will fall back to team scope.
      }

      const response = await axios.post(`${API}/admin/switch-user/${userId}`, undefined, { headers });
      const { token: newToken, user: targetUser, original_user, expires_at } = response.data;

      // Store original user info for the banner; the impersonation itself lives in the server session
      const original = { ...original_user, started_at: new Date().toISOString() };
      localStorage.setItem('impersonating', JSON.stringify(original));
      applyToken(newToken, expires_at);

      setImpersonating(original);
      setUser(targetUser);
      setShowSessionWarning(false);
      setLoading(false);

      return targetUser;
    } catch (error) {
      throw error;
    }
  };

  // Return to original admin account
  const exitImpersonation = async () => {
    try {
      const response = await axios.post(`${API}/admin/exit-impersonation`);
      const { token: newToken, user: originalUser, expires_at } = response.data;

      localStorage.removeItem('impersonating');
      applyToken(newToken, expires_at);

      setImpersonating(null);
      setUser(originalUser);
      setShowSessionWarning(false);
      setLoading(false);

      return originalUser;
    } catch (error) {
      throw error;
    }
  };

  // Update user preferences locally
  const updateUserPreferences = (preferences) => {
    setUser(prev => ({
      ...prev,
      preferences: { ...prev?.preferences, ...preferences }
    }));
  };

  const isAdmin = user?.role === 'admin';
  const isNewsAdmin = user?.role === 'news_admin';
  const isEditor = user?.role === 'editor' || user?.role === 'admin' || user?.role === 'news_admin';
  const isPresenter = user?.role === 'presenter';
  const isViewer = user?.role === 'viewer';
  const canEditContent = isAdmin || isNewsAdmin || isEditor || isPresenter;
  const canApproveContent = isAdmin || isNewsAdmin;

  return (
    <AuthContext.Provider value={{ 
      user, 
      token, 
      loading, 
      connectionError,
      retryConnection,
      login, 
      register, 
      logout,
      isAdmin,
      isNewsAdmin,
      isEditor,
      isPresenter,
      isViewer,
      canEditContent,
      canApproveContent,
      switchToUser,
      exitImpersonation,
      impersonating,
      updateUserPreferences,
      sessionExpiresAt,
      showSessionWarning,
      sessionTimeLeft,
      dismissSessionWarning,
      refreshUser
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
