import { useState } from 'react';
import { toast } from 'sonner';
import { Moon, Sun, SunMoon } from 'lucide-react';
import { useThemeMode } from '../shell/ThemeSync';
import { formatTime, hasCustomLocation, setLocation, sunTimes } from '../../lib/theme';

const OPTIONS = [
  { id: 'auto', label: 'Auto', hint: 'Light by day, dark from sunset', icon: SunMoon },
  { id: 'light', label: 'Light', hint: 'Always light', icon: Sun },
  { id: 'dark', label: 'Dark', hint: 'Always dark', icon: Moon },
];

export default function AppearanceSettings({ className = 'bg-white rounded-[28px] clara-soft p-6' }) {
  const { mode, theme, choose } = useThemeMode();
  const [, bump] = useState(0);
  const [locating, setLocating] = useState(false);
  const { sunrise, sunset, polar } = sunTimes();
  const custom = hasCustomLocation();

  const useMyLocation = () => {
    if (!navigator.geolocation) return toast.error('Location is not available in this browser');
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocation([pos.coords.latitude, pos.coords.longitude]);
        setLocating(false);
        bump((n) => n + 1);
        toast.success('Sunset times now follow your location');
      },
      () => {
        setLocating(false);
        toast.error('Could not get your location');
      },
      { timeout: 10000, maximumAge: 24 * 60 * 60 * 1000 },
    );
  };

  const resetLocation = () => {
    setLocation(null);
    bump((n) => n + 1);
  };

  return (
    <section className={className} data-testid="appearance-settings">
      <h2 className="text-base font-semibold text-zinc-900">Appearance</h2>
      <p className="text-sm text-zinc-500 mt-0.5 mb-4">Saved to your profile, so it follows you to other devices.</p>

      <div className="grid grid-cols-3 gap-3">
        {OPTIONS.map(({ id, label, hint, icon: Icon }) => {
          const active = mode === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => choose(id)}
              data-testid={`theme-mode-${id}`}
              className={`text-left rounded-2xl border p-4 transition-colors ${
                active ? 'border-[#7380b6] bg-[#7380b6]/10' : 'border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              <div className="text-sm font-medium text-zinc-900">{label}</div>
              <div className="text-xs text-zinc-500 mt-0.5">{hint}</div>
            </button>
          );
        })}
      </div>

      {mode === 'auto' && (
        <div className="mt-3 rounded-2xl bg-zinc-50 px-4 py-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          {polar ? (
            <span className="text-zinc-600">{polar === 'day' ? 'The sun does not set today.' : 'The sun does not rise today.'}</span>
          ) : (
            <>
              <span className="flex items-center gap-2 text-zinc-600">Light from {formatTime(sunrise)}</span>
              <span className="flex items-center gap-2 text-zinc-600">Dark from {formatTime(sunset)}</span>
            </>
          )}
          <span className="text-xs text-zinc-400">Now {theme}</span>
          <span className="w-full flex items-center gap-3 text-xs">
            {custom ? (
              <button type="button" onClick={resetLocation} className="text-zinc-500 hover:text-zinc-900 flex-1 text-left">Use time zone instead</button>
            ) : (
              <span className="text-zinc-400 flex-1">Based on your time zone</span>
            )}
            <button type="button" onClick={useMyLocation} disabled={locating} className="inline-flex items-center gap-1 text-zinc-600 hover:text-zinc-900 disabled:opacity-50">
              {locating ? 'Locating…' : custom ? 'Update location' : 'Use my location'}
            </button>
          </span>
        </div>
      )}
    </section>
  );
}
