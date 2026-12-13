import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { Check, Copy, Download, KeyRound, Loader2, Mail, ShieldCheck, Smartphone, LogOut } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from './ui/dialog';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const STEPS = ['Start', 'Scan', 'Confirm', 'Backup codes'];

/** Six boxes for the code from the authenticator app: type, paste or let the
 *  phone fill it in; it submits itself when all six are there. */
function CodeBoxes({ value, onChange, onComplete, disabled }) {
  const refs = useRef([]);
  // Latest value right away, so fast typing (or a phone filling it in) never
  // works on a value React hasn't re-rendered yet.
  const cur = useRef(value);
  useEffect(() => { cur.current = value; }, [value]);
  const digits = value.padEnd(6, ' ').slice(0, 6).split('');
  const set = (next) => {
    const clean = next.replace(/\D/g, '').slice(0, 6);
    cur.current = clean;
    onChange(clean);
    if (clean.length === 6) onComplete?.(clean);
  };
  return (
    <div className="flex justify-center gap-2" onPaste={(e) => { e.preventDefault(); set(e.clipboardData.getData('text')); refs.current[5]?.focus(); }}>
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => { refs.current[i] = el; }}
          value={d.trim()}
          disabled={disabled}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={`Digit ${i + 1}`}
          data-testid={`mfa-digit-${i}`}
          autoFocus={i === 0}
          onChange={(e) => {
            const typed = e.target.value.replace(/\D/g, '');
            if (!typed) return;
            if (typed.length > 1) { set(typed); refs.current[Math.min(5, typed.length - 1)]?.focus(); return; }
            const v = cur.current;
            const next = i >= v.length ? v + typed : v.slice(0, i) + typed + v.slice(i + 1);
            set(next);
            refs.current[Math.min(5, next.length)]?.focus();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace') {
              e.preventDefault();
              const v = cur.current;
              if (i < v.length) set(v.slice(0, i) + v.slice(i + 1));
              else if (i > 0) { set(v.slice(0, i - 1)); refs.current[i - 1]?.focus(); }
            }
            if (e.key === 'ArrowLeft') refs.current[i - 1]?.focus();
            if (e.key === 'ArrowRight') refs.current[i + 1]?.focus();
          }}
          className="w-11 h-14 sm:w-12 sm:h-16 rounded-2xl border border-zinc-200 bg-zinc-50 text-center text-2xl font-semibold text-zinc-900 font-mono focus:outline-none focus:border-[#7380b6] focus:ring-4 focus:ring-[#7380b6]/15 disabled:opacity-60"
        />
      ))}
    </div>
  );
}

/**
 * Setting up two-factor authentication, in one window: start, scan the QR
 * code, confirm with a code, keep the backup codes.
 * mandatory: can't be closed (only signed out of); used at sign-in.
 */
export default function MfaSetupFlow({ open, onOpenChange, onDone, mandatory = false, resetInfo = null, onLogout }) {
  const [step, setStep] = useState(mandatory ? 0 : 1);
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  const start = async () => {
    setBusy(true);
    setError('');
    try {
      const { data } = await axios.post(`${API}/auth/2fa/setup`);
      setSetup(data);
      setStep(1);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not start the setup');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setCode(''); setError(''); setSaved(false); setSetup(null);
    if (mandatory) setStep(0); else start();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const verify = async (c = code) => {
    if (c.length !== 6 || busy) return;
    setBusy(true);
    setError('');
    try {
      await axios.post(`${API}/auth/2fa/verify-setup`, { code: c });
      setStep(3);
    } catch (e) {
      setError(e.response?.data?.detail === 'Invalid verification code' ? "That code doesn't match. Check the time on your phone and try the newest code." : (e.response?.data?.detail || 'Invalid code'));
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  const codes = setup?.backup_codes || [];
  const copyKey = () => { navigator.clipboard.writeText(setup?.secret || ''); setCopied(true); setTimeout(() => setCopied(false), 1500); };
  const copyAll = () => { navigator.clipboard.writeText(codes.join('\n')); setSaved(true); toast.success('Backup codes copied'); };
  const download = () => {
    const text = `Clara: 2FA backup codes\nCreated ${new Date().toLocaleString('en-GB')}\n\n${codes.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n\nEach code works once. Keep them somewhere safe.`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'clara-backup-codes.txt'; a.click();
    URL.revokeObjectURL(url);
    setSaved(true);
  };
  const email = async () => {
    try {
      await axios.post(`${API}/auth/2fa/email-backup-codes`, { codes });
      setSaved(true);
      toast.success('Backup codes sent to your email');
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not send the email');
    }
  };

  const finish = () => { onDone?.(); onOpenChange?.(false); };
  const block = (e) => { if (mandatory || step === 3) e.preventDefault(); };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!mandatory && step !== 3) onOpenChange?.(v); }}>
      <DialogContent
        hideClose={mandatory || step === 3}
        onPointerDownOutside={block}
        onEscapeKeyDown={block}
        className="max-w-md rounded-[28px] bg-white border-zinc-200 p-0 overflow-hidden focus:outline-none focus-visible:outline-none [&>*]:min-w-0"
        data-testid="mfa-setup-flow"
      >
        {/* Progress */}
        <div className="px-7 pt-7">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {STEPS.map((s, i) => (
              <span key={s} className={`h-1.5 flex-1 rounded-full transition-colors ${i <= step ? 'bg-[#7380b6]' : 'bg-zinc-200'}`} />
            ))}
          </div>
          <p className="mt-2 text-[11px] font-medium text-zinc-400">Step {step + 1} of 4 · {STEPS[step]}</p>
        </div>

        <div className="px-7 pb-7 pt-4">
          {step === 0 && (
            <div className="text-center" data-testid="mfa-step-start">
              <span className="mx-auto w-16 h-16 rounded-[22px] bg-[#7380b6]/10 flex items-center justify-center">
                <ShieldCheck className="w-8 h-8 text-[#7380b6]" />
              </span>
              <DialogTitle className="mt-4 text-xl font-semibold text-zinc-900">
                {resetInfo ? 'Set up two-factor authentication again' : 'Protect your account'}
              </DialogTitle>
              <DialogDescription className="mt-2 text-sm text-zinc-500">
                {resetInfo
                  ? `${resetInfo.by_name || 'Koodh Support'} reset your two-factor authentication. Link Clara to your authenticator app again to continue.`
                  : 'Clara asks for a code from your phone on top of your password. It takes a minute.'}
              </DialogDescription>
              <div className="mt-5 grid grid-cols-3 gap-2 text-left">
                {[[Smartphone, 'Open your authenticator app'], [KeyRound, 'Scan the code'], [ShieldCheck, 'Type the 6 digits']].map(([Icon, t], i) => (
                  <div key={t} className="rounded-2xl bg-zinc-50 p-3">
                    <Icon className="w-4 h-4 text-[#7380b6]" />
                    <p className="mt-2 text-[11px] leading-snug text-zinc-600"><span className="font-semibold text-zinc-900">{i + 1}.</span> {t}</p>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[11px] text-zinc-400">Microsoft Authenticator, Google Authenticator, Authy or 1Password all work.</p>
              <button type="button" onClick={start} disabled={busy} data-testid="mfa-start"
                className="mt-5 w-full h-12 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60">
                {busy && <Loader2 className="w-4 h-4 animate-spin" />} Set up now
              </button>
              {mandatory && (
                <p className="mt-3 text-[11px] text-zinc-400">Two-factor authentication is required for every Clara account.</p>
              )}
            </div>
          )}

          {step === 1 && (
            <div data-testid="mfa-step-scan">
              <DialogTitle className="text-lg font-semibold text-zinc-900">Scan this code</DialogTitle>
              <DialogDescription className="mt-1 text-sm text-zinc-500">In your authenticator app, add an account and scan the code.</DialogDescription>
              <div className="mt-4 mx-auto w-fit rounded-[24px] border border-zinc-200 bg-white p-3 shadow-sm">
                {setup ? (
                  <img src={`data:image/png;base64,${setup.qr_code}`} alt="QR code for your authenticator app" className="w-48 h-48" />
                ) : (
                  <div className="w-48 h-48 flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-zinc-300" /></div>
                )}
              </div>
              {setup && (
                <div className="mt-4 rounded-2xl bg-zinc-50 px-4 py-3">
                  <p className="text-[11px] text-zinc-500">Can't scan? Enter this key in the app</p>
                  <div className="mt-1 flex items-center gap-2">
                    <code className="flex-1 min-w-0 font-mono text-[13px] text-zinc-900 break-all select-all">{setup.secret}</code>
                    <button type="button" onClick={copyKey} aria-label="Copy the key"
                      className={`shrink-0 h-8 px-3 rounded-full border text-xs inline-flex items-center gap-1 ${copied ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100'}`}>
                      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} {copied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              )}
              <button type="button" disabled={!setup} onClick={() => setStep(2)} data-testid="mfa-next"
                className="mt-5 w-full h-12 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-semibold disabled:opacity-60">
                I've scanned it
              </button>
            </div>
          )}

          {step === 2 && (
            <div data-testid="mfa-step-confirm">
              <DialogTitle className="text-lg font-semibold text-zinc-900">Type the code from the app</DialogTitle>
              <DialogDescription className="mt-1 text-sm text-zinc-500">The 6 digits Clara shows in your authenticator app right now.</DialogDescription>
              <div className="mt-5">
                <CodeBoxes value={code} onChange={(v) => { setCode(v); setError(''); }} onComplete={verify} disabled={busy} />
              </div>
              <div className="mt-3 h-5 text-center text-xs" aria-live="polite">
                {busy ? <span className="inline-flex items-center gap-1.5 text-zinc-500"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Checking…</span>
                  : error ? <span className="text-red-600">{error}</span> : null}
              </div>
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={() => setStep(1)} className="h-12 px-5 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Back</button>
                <button type="button" onClick={() => verify()} disabled={code.length !== 6 || busy} data-testid="mfa-verify"
                  className="flex-1 h-12 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-semibold disabled:opacity-60">
                  Confirm
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div data-testid="mfa-step-codes">
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-2xl bg-emerald-50 flex items-center justify-center"><Check className="w-5 h-5 text-emerald-600" /></span>
                <div>
                  <DialogTitle className="text-lg font-semibold text-zinc-900">Two-factor authentication is on</DialogTitle>
                  <DialogDescription className="text-sm text-zinc-500">Keep these backup codes for when you don't have your phone.</DialogDescription>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2">
                {codes.map((c, i) => (
                  <div key={c} className="rounded-xl bg-zinc-50 border border-zinc-100 px-3 py-2 font-mono text-sm text-zinc-900 flex items-center gap-2" data-testid={`backup-code-${i}`}>
                    <span className="text-[10px] text-zinc-400 w-4">{i + 1}</span>{c}
                  </div>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-zinc-400">Each code works once.</p>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <button type="button" onClick={copyAll} className="h-10 rounded-full border border-zinc-200 text-sm text-zinc-700 hover:bg-zinc-50 inline-flex items-center justify-center gap-1.5" data-testid="copy-all-codes-btn"><Copy className="w-4 h-4" /> Copy</button>
                <button type="button" onClick={download} className="h-10 rounded-full border border-zinc-200 text-sm text-zinc-700 hover:bg-zinc-50 inline-flex items-center justify-center gap-1.5" data-testid="download-codes-btn"><Download className="w-4 h-4" /> Save</button>
                <button type="button" onClick={email} className="h-10 rounded-full border border-zinc-200 text-sm text-zinc-700 hover:bg-zinc-50 inline-flex items-center justify-center gap-1.5" data-testid="email-codes-btn"><Mail className="w-4 h-4" /> Email</button>
              </div>
              <button type="button" onClick={finish} disabled={!saved} data-testid="2fa-setup-done-btn"
                className="mt-5 w-full h-12 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-semibold disabled:opacity-50">
                {saved ? 'Done' : 'Copy, save or email the codes first'}
              </button>
            </div>
          )}

          {mandatory && onLogout && step < 3 && (
            <button type="button" onClick={onLogout} className="mt-4 mx-auto flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-700" data-testid="2fa-enforcement-logout-btn">
              <LogOut className="w-3.5 h-3.5" /> Sign out
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
