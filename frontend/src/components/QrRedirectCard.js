import { Input } from './ui/input';

// Destination of the tracking link; editable anytime without changing the QR code.
export const QrRedirectCard = ({ value, onChange, tracking, hasTracking }) => {
  const saved = hasTracking ? tracking?.target_url : '';
  const pending = saved && value.trim() && saved !== value.trim();
  return (
    <div className="space-y-2 rounded-lg border-2 border-[#7380b6]/40 bg-[#7380b6]/[0.04] p-3" data-testid="qr-redirect-card">
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold text-zinc-900">Redirect scans to</span>
      </div>
      <p className="text-[11px] leading-snug text-zinc-600">
        Paste the URL of the web article or any other page. You can change this redirect anytime — the QR code stays exactly the same.
      </p>
      <Input autoFocus value={value} onChange={(e) => onChange(e.target.value)} placeholder="https://… (where people land after scanning)" className="bg-white" data-testid="qr-text-input" />
      {saved && (
        <p className={`text-[11px] ${pending ? 'text-amber-700' : 'text-zinc-500'}`} data-testid="qr-redirect-current">
          {pending ? `Now redirects to ${saved} — click Update to redirect to the new URL.` : `Now redirects to ${saved}`}
        </p>
      )}
    </div>
  );
};
