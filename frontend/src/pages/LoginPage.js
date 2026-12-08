/* eslint-disable */
import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '../context/AuthContext';
import { useBranding } from '../context/BrandingContext';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { getRedirectParam, createExchangeToken, buildAppRedirectUrl, fetchSubdomainConfig } from '../services/subdomainAuth';
import { getAuthToken } from '../lib/authToken';

const API = process.env.REACT_APP_BACKEND_URL;

const resolveUrl = (url) => {
  if (!url) return null;
  return url.startsWith('/') ? `${API}${url}` : url;
};

// Lines that rotate on the brand panel next to the form.
const HIGHLIGHTS = [
  { title: 'Radio, live.', text: 'Shows, schedule and RDS with RT+ in one place.' },
  { title: 'Content that flows.', text: 'Write, approve and publish with your whole team.' },
  { title: 'Plans that hold.', text: 'Task boards, bookings and a calendar everyone shares.' },
  { title: 'Sites under control.', text: 'Domains, firewall, backups and licenses, network-wide.' },
  { title: 'Help close by.', text: 'Notifications, support and Clara Scan keep an eye out.' },
];

const fieldClass = 'h-12 rounded-2xl text-[15px]';

const swap = {
  initial: { opacity: 0, y: 14, filter: 'blur(4px)' },
  animate: { opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: 0.35, ease: [0.22, 1, 0.36, 1] } },
  exit: { opacity: 0, y: -10, filter: 'blur(4px)', transition: { duration: 0.2 } },
};

/** Check mark that draws itself. */
const DrawnCheck = () => (
  <svg viewBox="0 0 52 52" className="w-14 h-14" aria-hidden="true">
    <motion.circle cx="26" cy="26" r="24" fill="none" stroke="#10b981" strokeWidth="2.5"
      initial={{ pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: 1 }} transition={{ duration: 0.6, ease: 'easeOut' }} />
    <motion.path d="M15 27 l7 7 l15 -16" fill="none" stroke="#10b981" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"
      initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.4, delay: 0.5, ease: 'easeOut' }} />
  </svg>
);

const LoginPage = () => {
  const { login } = useAuth();
  const { branding } = useBranding();

  const platformName = branding.platform_name || 'Koodh Clara';
  const logoUrl = branding.logo_type === 'image' && branding.logo_url ? resolveUrl(branding.logo_url) : null;

  const [highlight, setHighlight] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setHighlight((i) => (i + 1) % HIGHLIGHTS.length), 4200);
    return () => clearInterval(id);
  }, []);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [backupCode, setBackupCode] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [requires2FA, setRequires2FA] = useState(false);
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [showForgotPassword, setShowForgotPassword] = useState(false);

  useEffect(() => { document.title = 'Clara | Login'; }, []);

  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);

  useEffect(() => {
    const geoMsg = sessionStorage.getItem('geo_block_message');
    if (geoMsg) {
      sessionStorage.removeItem('geo_block_message');
      toast.error(geoMsg, { duration: 10000 });
    }
    const logoutMsg = sessionStorage.getItem('logout_message');
    if (logoutMsg) {
      sessionStorage.removeItem('logout_message');
      toast.info(logoutMsg, { duration: 10000 });
    }
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsLoading(true);
    try {
      const code = useBackupCode ? null : (totpCode || null);
      const backup = useBackupCode ? backupCode : null;
      const result = await login(email, password, code, backup);
      if (result?.requires_2fa) {
        setRequires2FA(true);
        toast.info('Enter your 2FA code');
      } else {
        const redirectUrl = getRedirectParam();
        if (redirectUrl) {
          const token = getAuthToken();
          const subConfig = await fetchSubdomainConfig();
          const exchangeResult = await createExchangeToken(token, redirectUrl);
          if (exchangeResult?.exchange_token) {
            window.location.href = buildAppRedirectUrl(subConfig, exchangeResult.exchange_token, redirectUrl);
            return;
          }
        }
        sessionStorage.setItem('show_login_wizard', 'true');
        window.dispatchEvent(new Event('show-login-wizard'));
      }
    } catch (error) {
      let message = 'Connection error. Please try again.';
      const detail = error.response?.data?.detail;
      if (typeof detail === 'string') {
        message = detail.replace(/^GEO_BLOCKED: /, '');
        sessionStorage.removeItem('geo_block_message');
      } else if (Array.isArray(detail)) {
        message = detail.map(d => d.msg || d).join(', ');
      } else if (error.response?.status) {
        message = `Login failed (${error.response.status}). Please try again.`;
      }
      toast.error(message);
      if (typeof detail !== 'string' || !detail.includes('2FA')) {
        setRequires2FA(false);
        setTotpCode('');
        setBackupCode('');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleBack = () => {
    setRequires2FA(false);
    setTotpCode('');
    setBackupCode('');
    setUseBackupCode(false);
  };

  const handleForgotPassword = async (e) => {
    e.preventDefault();
    if (!forgotEmail) return;
    setForgotLoading(true);
    try {
      const res = await fetch(`${API}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: forgotEmail }),
      });
      if (res.ok) {
        setForgotSent(true);
        toast.success('If the email exists, a temporary password has been sent.');
      } else {
        const d = await res.json().catch(() => ({}));
        toast.error(d.detail || 'Something went wrong');
      }
    } catch {
      toast.error('Connection error');
    }
    setForgotLoading(false);
  };

  const view = showForgotPassword ? (forgotSent ? 'sent' : 'forgot') : requires2FA ? '2fa' : 'login';
  const backToLogin = () => { setShowForgotPassword(false); setForgotSent(false); setForgotEmail(''); };
  const current = HIGHLIGHTS[highlight];

  return (
    <div className="min-h-screen clara-canvas-bg flex items-stretch p-3 sm:p-4" data-testid="login-page">
      <div className="w-full grid lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] gap-3 sm:gap-4">

        {/* Brand panel */}
        <div className="relative hidden lg:flex flex-col justify-between overflow-hidden rounded-[32px] clara-aurora p-10 xl:p-14" style={{ '--c': '#7380b6' }}>
          <div className="flex items-center gap-3" data-testid="login-logo-wrapper">
            <img src="/clara-chevron.png" alt="" className="h-7 w-auto object-contain" data-testid="login-chevron" />
            <span className="h-6 w-px bg-zinc-900/15" />
            <span className="font-display text-lg font-bold text-zinc-900 tracking-tight" data-testid="login-logo-text">{platformName}</span>
          </div>

          <div className="max-w-md">
            <AnimatePresence mode="wait">
              <motion.div key={highlight} {...swap}>
                <p className="font-display text-[44px] xl:text-[52px] leading-[1.02] font-semibold tracking-[-0.03em] text-zinc-900">{current.title}</p>
                <p className="mt-4 text-[17px] text-zinc-600 leading-relaxed">{current.text}</p>
              </motion.div>
            </AnimatePresence>
            <div className="mt-8 flex gap-1.5">
              {HIGHLIGHTS.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setHighlight(i)}
                  aria-label={`Show highlight ${i + 1}`}
                  className={`h-1.5 rounded-full transition-all duration-500 ${i === highlight ? 'w-8 bg-[#7380b6]' : 'w-1.5 bg-[#7380b6]/30 hover:bg-[#7380b6]/60'}`}
                />
              ))}
            </div>
          </div>

          <p className="text-[12px] text-zinc-500">© {new Date().getFullYear()} Koodh</p>

          {/* Slow floating rings */}
          <motion.span aria-hidden="true" className="absolute -right-24 -bottom-24 w-[420px] h-[420px] rounded-full border border-white/50"
            animate={{ scale: [1, 1.06, 1], rotate: [0, 8, 0] }} transition={{ duration: 14, repeat: Infinity, ease: 'easeInOut' }} />
          <motion.span aria-hidden="true" className="absolute -right-6 -bottom-6 w-[260px] h-[260px] rounded-full border border-white/60"
            animate={{ scale: [1, 1.08, 1] }} transition={{ duration: 10, repeat: Infinity, ease: 'easeInOut', delay: 1 }} />
        </div>

        {/* Form */}
        <div className="flex items-center justify-center rounded-[32px] bg-white/70 backdrop-blur-xl lg:bg-white px-6 py-12 sm:px-12" data-testid="login-card">
          <div className="w-full max-w-[380px]">
            <div className="lg:hidden mb-10 flex items-center gap-3">
              <img src="/clara-chevron.png" alt="" className="h-7 w-auto object-contain" />
              <span className="h-6 w-px bg-zinc-300" />
              <span className="font-display text-lg font-bold text-zinc-900 tracking-tight">{platformName}</span>
            </div>
            {logoUrl && <img src={logoUrl} alt="" className="h-9 max-w-[180px] object-contain mb-8" />}

            <AnimatePresence mode="wait" initial={false}>
              {view === 'login' && (
                <motion.div key="login" {...swap}>
                  <h1 className="font-display text-[34px] leading-tight font-semibold tracking-[-0.02em] text-zinc-900">Welcome back</h1>
                  <p className="text-zinc-500 mt-1.5 mb-9 text-[15px]">Sign in to continue to {platformName}.</p>
                  <form onSubmit={handleSubmit} className="space-y-5">
                    <div className="space-y-2">
                      <Label htmlFor="email" className="text-zinc-700 text-sm font-medium">Email</Label>
                      <Input id="email" data-testid="login-email-input" type="email" autoComplete="email" value={email}
                        onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required className={fieldClass} />
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label htmlFor="password" className="text-zinc-700 text-sm font-medium">Password</Label>
                        <button type="button" onClick={() => { setShowForgotPassword(true); setForgotEmail(email); }}
                          className="text-[13px] text-zinc-500 hover:text-[#5f6ca3] transition-colors" data-testid="forgot-password-link">
                          Forgot password?
                        </button>
                      </div>
                      <Input id="password" data-testid="login-password-input" type="password" autoComplete="current-password" value={password}
                        onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required className={fieldClass} />
                    </div>
                    <Button type="submit" data-testid="login-submit-btn" disabled={isLoading} className="w-full h-12 text-[15px] mt-2">
                      {isLoading ? <><Loader2 className="w-4 h-4 animate-spin" />Signing in…</> : 'Sign in'}
                    </Button>
                  </form>
                </motion.div>
              )}

              {view === 'forgot' && (
                <motion.div key="forgot" {...swap}>
                  <button onClick={backToLogin} className="text-[13px] text-zinc-500 hover:text-zinc-900 mb-8 transition-colors" data-testid="forgot-back-btn">
                    ← Back to sign in
                  </button>
                  <h1 className="font-display text-[34px] leading-tight font-semibold tracking-[-0.02em] text-zinc-900">Forgot password</h1>
                  <p className="text-zinc-500 mt-1.5 mb-9 text-[15px]">Enter your email and we'll send you a temporary password.</p>
                  <form onSubmit={handleForgotPassword} className="space-y-5">
                    <div className="space-y-2">
                      <Label htmlFor="forgot-email" className="text-zinc-700 text-sm font-medium">Email</Label>
                      <Input id="forgot-email" data-testid="forgot-email-input" type="email" autoComplete="email" value={forgotEmail}
                        onChange={(e) => setForgotEmail(e.target.value)} placeholder="you@example.com" required autoFocus className={fieldClass} />
                    </div>
                    <Button type="submit" data-testid="forgot-submit-btn" disabled={forgotLoading} className="w-full h-12 text-[15px]">
                      {forgotLoading ? <><Loader2 className="w-4 h-4 animate-spin" />Sending…</> : 'Send temporary password'}
                    </Button>
                  </form>
                </motion.div>
              )}

              {view === 'sent' && (
                <motion.div key="sent" {...swap} data-testid="forgot-success-message">
                  <DrawnCheck />
                  <h1 className="mt-6 font-display text-[34px] leading-tight font-semibold tracking-[-0.02em] text-zinc-900">Check your inbox</h1>
                  <p className="text-zinc-500 mt-2 text-[15px] leading-relaxed">
                    If an account exists for <span className="font-medium text-zinc-800">{forgotEmail}</span>, a temporary password is on its way.
                    You'll be asked to choose a new one after signing in.
                  </p>
                  <Button variant="secondary" onClick={backToLogin} className="w-full h-12 mt-9 text-[15px]" data-testid="forgot-back-to-login-btn">
                    Back to sign in
                  </Button>
                </motion.div>
              )}

              {view === '2fa' && (
                <motion.div key="2fa" {...swap}>
                  <button onClick={handleBack} className="text-[13px] text-zinc-500 hover:text-zinc-900 mb-8 transition-colors">
                    ← Back
                  </button>
                  <h1 className="font-display text-[34px] leading-tight font-semibold tracking-[-0.02em] text-zinc-900">Two-step check</h1>
                  <p className="text-zinc-500 mt-1.5 mb-9 text-[15px]">
                    {useBackupCode ? 'Enter one of your backup codes.' : 'Enter the 6-digit code from your authenticator app.'}
                  </p>
                  <form onSubmit={handleSubmit} className="space-y-5">
                    {!useBackupCode ? (
                      <div className="space-y-2">
                        <Label htmlFor="totp" className="text-zinc-700 text-sm font-medium">Authenticator code</Label>
                        <Input id="totp" data-testid="login-totp-input" type="text" inputMode="numeric" pattern="[0-9]*" maxLength={6}
                          autoComplete="one-time-code" value={totpCode} onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                          placeholder="000000" required autoFocus className={`${fieldClass} text-center text-2xl tracking-[0.5em] font-mono`} />
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <Label htmlFor="backup" className="text-zinc-700 text-sm font-medium">Backup code</Label>
                        <Input id="backup" data-testid="login-backup-input" type="text" value={backupCode}
                          onChange={(e) => setBackupCode(e.target.value.toUpperCase())} placeholder="XXXX-XXXX" required autoFocus
                          className={`${fieldClass} text-center text-lg tracking-wider font-mono`} />
                      </div>
                    )}
                    <Button type="submit" data-testid="login-2fa-submit-btn" disabled={isLoading || (!useBackupCode && totpCode.length !== 6)} className="w-full h-12 text-[15px]">
                      {isLoading ? <><Loader2 className="w-4 h-4 animate-spin" />Verifying…</> : 'Verify'}
                    </Button>
                    <button type="button" onClick={() => { setUseBackupCode(!useBackupCode); setTotpCode(''); setBackupCode(''); }}
                      className="w-full text-center text-[13px] text-zinc-500 hover:text-zinc-900 transition-colors">
                      {useBackupCode ? 'Use authenticator code instead' : 'Use a backup code instead'}
                    </button>
                  </form>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LoginPage;
