import { useEffect, useState } from 'react';
import { Trash2, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Input } from '../../ui/input';
import { Button } from '../../ui/button';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../ui/select';
import { secApi, errMsg, fmtDate } from './api';

const defaultEnd = () => {
  const d = new Date(Date.now() + 7 * 86400000);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

const ExceptionForm = ({ onCreated }) => {
  const [q, setQ] = useState('');
  const [users, setUsers] = useState([]);
  const [userId, setUserId] = useState('');
  const [countries, setCountries] = useState('');
  const [endsAt, setEndsAt] = useState(defaultEnd());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => secApi.users(q).then(setUsers).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [q]);

  const submit = async () => {
    setBusy(true);
    try {
      await secApi.createException({
        user_id: userId,
        countries: countries.split(/[\s,]+/).filter(Boolean),
        ends_at: new Date(endsAt).toISOString(),
        reason,
      });
      toast.success('Temporary exception added');
      setCountries(''); setReason(''); setUserId('');
      onCreated();
    } catch (e) { toast.error(errMsg(e)); }
    setBusy(false);
  };

  return (
    <div className="rounded-xl border border-zinc-200 p-3 space-y-2 bg-zinc-50/60" data-testid="fw-exception-form">
      <p className="text-xs font-semibold text-zinc-700">New exception (e.g. someone travelling)</p>
      <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search user by name or email" className="h-8 text-sm bg-white" data-testid="fw-exception-user-search" />
      <Select value={userId} onValueChange={setUserId}>
        <SelectTrigger className="h-8 text-sm bg-white" data-testid="fw-exception-user-select"><SelectValue placeholder="Choose user…" /></SelectTrigger>
        <SelectContent className="z-[200]">
          {users.map(u => <SelectItem key={u.id} value={u.id}>{u.name} — {u.email}</SelectItem>)}
        </SelectContent>
      </Select>
      <div className="grid grid-cols-2 gap-2">
        <Input value={countries} onChange={e => setCountries(e.target.value.toUpperCase())} placeholder="Country codes, e.g. ES, FR" className="h-8 text-sm bg-white" data-testid="fw-exception-countries" />
        <Input type="datetime-local" value={endsAt} onChange={e => setEndsAt(e.target.value)} className="h-8 text-sm bg-white" data-testid="fw-exception-ends" />
      </div>
      <Input value={reason} onChange={e => setReason(e.target.value)} placeholder="Reason (optional)" className="h-8 text-sm bg-white" data-testid="fw-exception-reason" />
      <Button size="sm" onClick={submit} disabled={busy || !userId || !countries.trim()} className="w-full bg-[#7380b6] hover:bg-[#5f6ca3] !text-white" data-testid="fw-exception-submit">
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><Plus className="w-3.5 h-3.5 mr-1" />Add exception</>}
      </Button>
    </div>
  );
};

export const GeoExceptions = () => {
  const [items, setItems] = useState([]);
  const load = () => secApi.exceptions().then(setItems).catch(() => {});
  useEffect(() => { load(); }, []);

  const revoke = async (id) => {
    try { await secApi.revokeException(id); toast.success('Exception revoked'); load(); }
    catch (e) { toast.error(errMsg(e)); }
  };

  return (
    <div className="space-y-3" data-testid="fw-exceptions">
      <ExceptionForm onCreated={load} />
      {items.length === 0 && <p className="text-xs text-zinc-400 text-center py-4">No active exceptions</p>}
      {items.map(x => (
        <div key={x.id} className="flex items-center gap-3 p-3 rounded-xl border border-zinc-200" data-testid={`fw-exception-${x.id}`}>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-zinc-800 truncate">{x.user_name || x.user_email} <span className="text-[11px] text-zinc-400">{x.user_email}</span> <span className="font-mono text-[11px] text-[#5f6ca3]">{x.countries.join(', ')}</span></p>
            <p className="text-[11px] text-zinc-400 truncate">until {fmtDate(x.ends_at)}{x.reason ? ` · ${x.reason}` : ''} · by {x.created_by}</p>
          </div>
          <button onClick={() => revoke(x.id)} className="w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-rose-600 hover:bg-rose-50" data-testid={`fw-exception-revoke-${x.id}`}>
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
