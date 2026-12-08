import { useEffect, useState } from 'react';
import LoadingSkeleton from '../../components/shell/LoadingSkeleton';
import axios from 'axios';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { Switch } from '../ui/switch';
import { Link } from 'react-router-dom';
import MicrosoftMailCard from './MicrosoftMailCard';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const MODES = [
  { id: 'instant', label: 'Right away' },
  { id: 'daily', label: 'Daily summary' },
  { id: 'off', label: 'Off' },
];

function Row({ title, description, checked, onChange, disabled, testId }) {
  return (
    <label className={`flex items-center gap-4 py-3 ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
      <span className="flex-1 min-w-0">
        <span className="block text-sm text-zinc-900">{title}</span>
        <span className="block text-xs text-zinc-500 mt-0.5">{description}</span>
      </span>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} data-testid={testId} />
    </label>
  );
}

export default function EmailNotifications({ className = 'bg-white rounded-[28px] clara-soft p-6', canSetupDelivery = false }) {
  const [data, setData] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const { data: res } = await axios.get(`${API}/notifications/my-preferences`);
      setData(res);
    } catch (e) {
      toast.error('Could not load your email settings');
    }
  };

  useEffect(() => { load(); }, []);

  const save = async (next) => {
    setData(next);
    setSaving(true);
    try {
      await axios.put(`${API}/notifications/my-preferences`, {
        mode: next.mode,
        categories: Object.fromEntries(next.categories.map((c) => [c.id, c.enabled])),
        personal: Object.fromEntries(next.personal.map((c) => [c.id, c.enabled])),
      });
      setData((d) => ({ ...d, customised: true }));
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not save');
      load();
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    try {
      await axios.delete(`${API}/notifications/my-preferences`);
      toast.success('Back to the defaults of your site');
      load();
    } catch (e) {
      toast.error('Could not reset');
    }
  };

  if (!data) {
    return (
      <section className={className}>
        <div className="w-full py-2"><LoadingSkeleton /></div>
      </section>
    );
  }

  const off = data.mode === 'off';

  return (
    <section className={className} data-testid="email-notifications">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-zinc-900">Email notifications</h2>
          <p className="text-sm text-zinc-500 mt-0.5">
            Just for your account: which emails Clara sends you. {data.customised ? 'You changed these yourself.' : 'Following the defaults of your site until you change something.'}
          </p>
        </div>
        {saving && <Loader2 className="w-4 h-4 animate-spin text-zinc-400 mt-1" />}
      </div>

      {/* Your own Microsoft 365: the site's app, your own sign-in */}
      <div className="mt-4"><MicrosoftMailCard personal onChange={load} /></div>
      {canSetupDelivery && (
        <p className="mt-3 text-xs text-zinc-500">
          Clara's own sending mailbox for everyone else (Microsoft 365 or SMTP) is under{' '}
          <Link to="/network?section=notifications" className="text-[#5f6ca3] hover:underline">Network → Notifications</Link>.
        </p>
      )}
      {!data.mail_ready && (
        <p className="mt-3 text-xs rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2">
          No email reaches you yet. Sign in with Microsoft above, or ask your admin to set up email for Clara. Your choices are kept until then.
        </p>
      )}

      <div className="mt-5">
        <div className="text-xs font-medium text-zinc-400 mb-2">Activity on your sites</div>
        <div className="inline-flex p-1 rounded-full bg-zinc-100 mb-2">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => save({ ...data, mode: m.id })}
              className={`h-8 px-4 rounded-full text-sm transition-colors ${data.mode === m.id ? 'bg-white text-zinc-900 clara-soft' : 'text-zinc-500 hover:text-zinc-800'}`}
              data-testid={`email-mode-${m.id}`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <div className="divide-y divide-zinc-100">
          {data.categories.map((c) => (
            <Row
              key={c.id}
              title={c.name}
              description={c.description}
              checked={c.enabled}
              disabled={off}
              onChange={(v) => save({ ...data, categories: data.categories.map((x) => (x.id === c.id ? { ...x, enabled: v } : x)) })}
              testId={`email-cat-${c.id}`}
            />
          ))}
        </div>
      </div>

      <div className="mt-5">
        <div className="text-xs font-medium text-zinc-400 mb-1">About your own work</div>
        <p className="text-xs text-zinc-500 mb-1">Always sent right away.</p>
        <div className="divide-y divide-zinc-100">
          {data.personal.map((c) => (
            <Row
              key={c.id}
              title={c.name}
              description={c.description}
              checked={c.enabled}
              onChange={(v) => save({ ...data, personal: data.personal.map((x) => (x.id === c.id ? { ...x, enabled: v } : x)) })}
              testId={`email-personal-${c.id}`}
            />
          ))}
        </div>
      </div>

      {data.customised && (
        <button type="button" onClick={reset} className="mt-4 text-xs text-zinc-500 hover:text-zinc-900">
          Use my site's defaults again
        </button>
      )}
    </section>
  );
}
