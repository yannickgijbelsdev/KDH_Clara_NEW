import { useContext, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { format, parseISO } from 'date-fns';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { Check, Eye, EyeOff, Loader2, Pencil, X } from 'lucide-react';
import { Input } from '../components/ui/input';
import { Switch } from '../components/ui/switch';
import { useAuth } from '../context/AuthContext';
import MainSiteContext from '../context/MainSiteContext';
import { getAvatarUrl } from '../utils/avatar';
import TwoFactorSetup from '../components/TwoFactorSetup';
import AppearanceSettings from '../components/settings/AppearanceSettings';
import EmailNotifications from '../components/settings/EmailNotifications';
import AiConnectors from '../components/settings/AiConnectors';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const ROLE_LABELS = {
  admin: 'Admin',
  news_admin: 'News admin',
  editor: 'Editor',
  presenter: 'Presenter',
  viewer: 'Viewer',
};

const panel = 'bg-white rounded-[28px] clara-soft p-6';

const rise = (i) => ({
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.35, delay: 0.05 * i, ease: [0.22, 1, 0.36, 1] },
});

function memberSince(iso) {
  if (!iso) return null;
  try {
    return format(parseISO(iso), 'MMMM yyyy');
  } catch (e) {
    return null;
  }
}

function PasswordField({ value, onChange, placeholder, autoComplete, testId }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input
        type={show ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className="h-11 rounded-2xl pr-11"
        data-testid={testId}
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-700"
        aria-label={show ? 'Hide password' : 'Show password'}
        tabIndex={-1}
      >
        {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);

  const mismatch = confirm && next !== confirm;
  const tooShort = next && next.length < 8;
  const ready = current && next.length >= 8 && next === confirm;

  const submit = async (e) => {
    e.preventDefault();
    if (!ready) return;
    setSaving(true);
    try {
      await axios.post(`${API}/auth/change-password`, { current_password: current, new_password: next });
      toast.success('Password changed. A confirmation email is on its way.');
      setCurrent('');
      setNext('');
      setConfirm('');
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Could not change the password');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <PasswordField value={current} onChange={setCurrent} placeholder="Current password" autoComplete="current-password" testId="current-password" />
      <div className="grid sm:grid-cols-2 gap-3">
        <PasswordField value={next} onChange={setNext} placeholder="New password" autoComplete="new-password" testId="new-password" />
        <PasswordField value={confirm} onChange={setConfirm} placeholder="Repeat new password" autoComplete="new-password" testId="confirm-password" />
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className={`text-xs ${mismatch || tooShort ? 'text-rose-600' : 'text-zinc-400'}`}>
          {mismatch ? "Passwords don't match" : tooShort ? 'At least 8 characters' : 'At least 8 characters'}
        </span>
        <button
          type="submit"
          disabled={!ready || saving}
          className="inline-flex items-center gap-2 h-9 px-4 rounded-full bg-zinc-900 text-white text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          data-testid="change-password-submit"
        >
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          Change password
        </button>
      </div>
    </form>
  );
}

const PersonalSettingsPage = () => {
  const { user, updateUserPreferences, refreshUser } = useAuth();
  const site = useContext(MainSiteContext);
  const [editingName, setEditingName] = useState(false);
  const [nameValue, setNameValue] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [loginScan, setLoginScan] = useState(true);
  const fileRef = useRef(null);

  const canEditProfile = user?.role === 'admin' || user?.is_network_admin || user?.is_system_admin || site?.userRole === 'admin';
  const hasPhoto = !!(user?.avatar_url || user?.avatar?.s3_url || user?.avatar?.file_key || user?.avatar?.url);
  const siteRole = site?.userRole;
  const since = memberSince(user?.created_at);

  useEffect(() => {
    setLoginScan(user?.preferences?.show_login_scan ?? true);
  }, [user?.preferences?.show_login_scan]);

  const saveName = async () => {
    if (!user?.id || !nameValue.trim()) return;
    setSavingName(true);
    try {
      await axios.put(`${API}/users/${user.id}`, { name: nameValue.trim() });
      if (refreshUser) await refreshUser();
      setEditingName(false);
      toast.success('Name updated');
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not update name');
    } finally {
      setSavingName(false);
    }
  };

  const uploadPhoto = async (file) => {
    if (!file || !user?.id) return;
    setUploading(true);
    const form = new FormData();
    form.append('file', file);
    try {
      await axios.post(`${API}/users/${user.id}/avatar`, form);
      if (refreshUser) await refreshUser();
      toast.success('Photo updated');
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not upload the photo');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const removePhoto = async () => {
    if (!user?.id) return;
    setUploading(true);
    try {
      await axios.delete(`${API}/users/${user.id}/avatar`);
      if (refreshUser) await refreshUser();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not remove the photo');
    } finally {
      setUploading(false);
    }
  };

  const toggleLoginScan = async (checked) => {
    setLoginScan(checked);
    try {
      await axios.put(`${API}/users/me/preferences`, { show_login_scan: checked });
      updateUserPreferences?.({ show_login_scan: checked });
    } catch (e) {
      setLoginScan(!checked);
      toast.error('Could not save');
    }
  };

  return (
    <div className="space-y-6" data-testid="personal-settings-page">
      <motion.section {...rise(0)} className={`${panel} p-8`}>
        <div className="flex flex-col sm:flex-row sm:items-center gap-6">
          <div className="relative shrink-0 group w-24 h-24">
            <img
              src={getAvatarUrl(user)}
              alt={user?.name || ''}
              className="w-24 h-24 rounded-full object-cover bg-zinc-100"
              data-testid="profile-avatar"
            />
            {canEditProfile && (
              <>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                  className="absolute inset-0 rounded-full bg-black/45 text-white flex flex-col items-center justify-center gap-1 text-[11px] opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                  data-testid="profile-photo-change"
                >
                  {uploading ? <Loader2 className="w-5 h-5 animate-spin" /> : null}
                  {hasPhoto ? 'Change' : 'Add photo'}
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/gif,image/webp,image/heic"
                  className="hidden"
                  onChange={(e) => uploadPhoto(e.target.files?.[0])}
                />
              </>
            )}
          </div>

          <div className="flex-1 min-w-0">
            {editingName ? (
              <div className="flex items-center gap-2">
                <Input
                  value={nameValue}
                  onChange={(e) => setNameValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveName();
                    if (e.key === 'Escape') setEditingName(false);
                  }}
                  className="h-11 max-w-sm rounded-2xl text-lg"
                  autoFocus
                  data-testid="profile-name-input"
                />
                <button
                  type="button"
                  onClick={saveName}
                  disabled={savingName || !nameValue.trim() || nameValue === user?.name}
                  className="w-10 h-10 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white flex items-center justify-center disabled:opacity-40"
                  data-testid="profile-name-save"
                  aria-label="Save name"
                >
                  {savingName ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingName(false)}
                  className="w-10 h-10 rounded-full hover:bg-zinc-100 text-zinc-500 flex items-center justify-center"
                  data-testid="profile-name-cancel"
                  aria-label="Cancel"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <h1 className="text-3xl font-semibold tracking-tight text-zinc-900 truncate">{user?.name}</h1>
                {canEditProfile && (
                  <button
                    type="button"
                    onClick={() => { setNameValue(user?.name || ''); setEditingName(true); }}
                    className="w-8 h-8 rounded-full hover:bg-zinc-100 flex items-center justify-center text-zinc-400 hover:text-zinc-700"
                    title="Edit name"
                    data-testid="profile-name-edit"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}
            <p className="text-zinc-500 mt-1 truncate">{user?.email}</p>
            <div className="flex flex-wrap items-center gap-2 mt-4">
              <span className="text-xs px-3 py-1 rounded-full bg-[#7380b6]/10 text-[#5f6ca3]">
                {ROLE_LABELS[siteRole || user?.role] || siteRole || user?.role}
                {siteRole && site?.mainSite?.name ? ` · ${site.mainSite.name}` : ''}
              </span>
              {user?.is_network_admin && (
                <span className="text-xs px-3 py-1 rounded-full bg-zinc-100 text-zinc-600">Network admin</span>
              )}
              {user?.team_name && user.team_name !== 'Unknown Team' && (
                <span className="text-xs px-3 py-1 rounded-full bg-zinc-100 text-zinc-600">{user.team_name}</span>
              )}
              {since && <span className="text-xs text-zinc-400 ml-1">Member since {since}</span>}
            </div>
          </div>

          {canEditProfile && hasPhoto && (
            <button
              type="button"
              onClick={removePhoto}
              disabled={uploading}
              className="self-start sm:self-center inline-flex items-center gap-2 h-9 px-4 rounded-full text-sm text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
            >
              Remove photo
            </button>
          )}
        </div>
      </motion.section>

      <div className="grid lg:grid-cols-2 gap-6 items-start">
        <div className="space-y-6">
          <motion.section {...rise(1)} className={panel}>
            <h2 className="text-base font-semibold text-zinc-900">Sign-in</h2>
            <p className="text-sm text-zinc-500 mt-0.5 mb-5">Keep your account safe.</p>
            <TwoFactorSetup user={user} onUpdate={refreshUser} />
          </motion.section>

          <motion.section {...rise(2)} className={panel}>
            <h2 className="text-base font-semibold text-zinc-900">Password</h2>
            <p className="text-sm text-zinc-500 mt-0.5 mb-5">You'll get an email once it's changed.</p>
            <PasswordForm />
          </motion.section>

          {/* Next to email delivery (Microsoft 365) in the other column */}
          <motion.div {...rise(3)}>
            <AiConnectors className={panel} />
          </motion.div>
        </div>

        <div className="space-y-6">
          <motion.div {...rise(1.5)}>
            <AppearanceSettings className={panel} />
          </motion.div>

          <motion.section {...rise(2.5)} className={panel}>
            <h2 className="text-base font-semibold text-zinc-900 mb-4">Clara scan</h2>
            <label className="flex items-start gap-4 cursor-pointer">
              <div className="flex-1">
                <div className="text-sm font-medium text-zinc-900">Scan at sign-in</div>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Checks sites, firewalls and integrations every time you sign in.
                </p>
              </div>
              <Switch
                checked={loginScan}
                onCheckedChange={toggleLoginScan}
                data-testid="login-scan-toggle"
              />
            </label>
          </motion.section>

          <motion.div {...rise(3)}>
            <EmailNotifications className={panel} canSetupDelivery={!!user?.is_system_admin} />
          </motion.div>
        </div>
      </div>

    </div>
  );
};

export default PersonalSettingsPage;
