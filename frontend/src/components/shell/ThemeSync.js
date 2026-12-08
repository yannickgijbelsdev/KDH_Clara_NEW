import { useCallback, useEffect } from 'react';
import axios from 'axios';
import { getMode, setMode, useTheme } from '../../lib/theme';
import { useAuth } from '../../context/AuthContext';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const LABELS = { auto: 'Auto', light: 'Light', dark: 'Dark' };

// Picks up the theme saved on the user's profile, so it follows them across devices.
export default function ThemeSync() {
  const { user } = useAuth();
  const saved = user?.preferences?.theme_mode;
  useEffect(() => {
    if (saved && saved !== getMode()) setMode(saved);
  }, [user?.id, saved]);
  return null;
}

export function useThemeMode() {
  const { user, updateUserPreferences } = useAuth();
  const [theme, , mode] = useTheme();

  const choose = useCallback(async (next) => {
    setMode(next);
    if (!user) return;
    updateUserPreferences?.({ theme_mode: next });
    try {
      await axios.put(`${API}/users/me/preferences`, { theme_mode: next });
    } catch (e) {
      // The local choice still applies; it just won't follow to other devices.
    }
  }, [user, updateUserPreferences]);

  const cycle = useCallback(() => {
    choose(mode === 'auto' ? 'light' : mode === 'light' ? 'dark' : 'auto');
  }, [mode, choose]);

  return { theme, mode, label: LABELS[mode], choose, cycle };
}
