import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { useAuth } from '../context/AuthContext';

const WINDOW = 5 * 60; // the warning shows during the last five minutes

const formatTime = (seconds) => {
  if (!seconds || seconds <= 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
};

const SessionWarningModal = () => {
  const { showSessionWarning, sessionTimeLeft, logout, dismissSessionWarning } = useAuth();
  const left = Math.max(0, sessionTimeLeft || 0);
  const r = 44;
  const circumference = 2 * Math.PI * r;
  const progress = Math.min(1, left / WINDOW);

  return (
    <AlertDialog.Root open={!!showSessionWarning} onOpenChange={(o) => !o && dismissSessionWarning()}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-[2000] bg-black/30 backdrop-blur-[2px]" />
        <AlertDialog.Content
          onEscapeKeyDown={() => dismissSessionWarning()}
          className="fixed left-1/2 top-1/2 z-[2001] -translate-x-1/2 -translate-y-1/2 w-[calc(100vw-32px)] max-w-[380px] bg-white rounded-[28px] clara-soft p-7 text-center focus:outline-none"
          data-testid="session-warning-modal"
        >
          <div className="relative w-28 h-28 mx-auto mb-5">
            <svg viewBox="0 0 100 100" className="w-28 h-28 -rotate-90">
              <circle cx="50" cy="50" r={r} fill="none" strokeWidth="6" stroke="rgba(115, 128, 182, 0.16)" />
              <circle
                cx="50" cy="50" r={r} fill="none" strokeWidth="6" strokeLinecap="round"
                stroke="#7380b6"
                strokeDasharray={circumference}
                strokeDashoffset={circumference * (1 - progress)}
                style={{ transition: 'stroke-dashoffset 1s linear' }}
              />
            </svg>
            <span className="absolute inset-0 flex items-center justify-center text-2xl font-semibold tabular-nums text-zinc-900" data-testid="session-warning-time">
              {formatTime(left)}
            </span>
          </div>

          <AlertDialog.Title className="text-base font-semibold text-zinc-900">Still there?</AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-zinc-500 mt-1.5">
            You'll be signed out for inactivity. Sessions also end after a 12-hour working day.
          </AlertDialog.Description>

          <div className="flex flex-col gap-2 mt-6">
            <button
              type="button"
              autoFocus
              onClick={dismissSessionWarning}
              className="h-11 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium"
              data-testid="session-warning-stay-btn"
            >
              I'm still here
            </button>
            <button
              type="button"
              onClick={() => logout()}
              className="h-10 rounded-full text-sm text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
              data-testid="session-warning-logout-btn"
            >
              Sign out now
            </button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
};

export default SessionWarningModal;
