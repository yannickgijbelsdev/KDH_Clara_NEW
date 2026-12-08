import { useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { CalendarDays, Check, Loader2, Search, Trash2, UserPlus, X } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { useAuth } from '../../context/AuthContext';
import { useMainSite } from '../../context/MainSiteContext';
import { getAvatarUrl } from '../../utils/avatar';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

function Face({ person, size = 28, ring = 'ring-white', className = '' }) {
  return <img src={getAvatarUrl(person)} alt={person?.name || ''} title={person?.name} className={`rounded-full object-cover bg-zinc-100 ring-2 ${ring} ${className}`} style={{ width: size, height: size }} />;
}

function dueLabel(d) {
  if (!d) return null;
  const today = new Date().toISOString().slice(0, 10);
  if (d < today) return { text: 'Overdue', cls: 'bg-rose-50 text-rose-700' };
  if (d === today) return { text: 'Today', cls: 'bg-amber-50 text-amber-700' };
  return { text: new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), cls: 'bg-zinc-100 text-zinc-600' };
}

function PeoplePicker({ members, exclude = [], multi = true, onPick, children, title = 'Add people' }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState([]);
  const [message, setMessage] = useState('');
  const list = members.filter((m) => !exclude.includes(m.id) && (!q || (m.name || '').toLowerCase().includes(q.toLowerCase())));
  const toggle = (id) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const done = async () => {
    await onPick(chosen, message);
    setChosen([]); setMessage(''); setQ(''); setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="end" className="w-80 rounded-2xl border border-zinc-200 bg-white p-3 shadow-[0_20px_50px_rgba(16,24,40,.18)]">
        <p className="text-sm font-semibold text-zinc-900 mb-2">{title}</p>
        <div className="relative mb-2">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people on this site" className="w-full h-9 pl-8 pr-3 rounded-xl bg-zinc-100 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-[#7380b6]/40" />
        </div>
        <div className="max-h-56 overflow-y-auto -mx-1">
          {list.map((m) => {
            const on = chosen.includes(m.id);
            return (
              <button key={m.id} type="button" onClick={() => (multi ? toggle(m.id) : onPick([m.id]).then(() => setOpen(false)))} className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-xl text-left ${on ? 'bg-[#7380b6]/10' : 'hover:bg-zinc-50'}`} data-testid={`collab-pick-${m.id}`}>
                <Face person={m} size={28} />
                <span className="min-w-0 flex-1 text-sm text-zinc-900 truncate">{m.name}</span>
                {multi && <span className={`w-4 h-4 rounded-full border flex items-center justify-center ${on ? 'bg-[#7380b6] border-[#7380b6] text-white' : 'border-zinc-300'}`}>{on && <Check className="w-3 h-3" />}</span>}
              </button>
            );
          })}
          {!list.length && <p className="px-2 py-4 text-xs text-zinc-500 text-center">Nobody else to add.</p>}
        </div>
        {multi && (
          <>
            <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={2} maxLength={500} placeholder="What should they do? (optional)" className="mt-2 w-full px-3 py-2 rounded-xl border border-zinc-200 bg-white text-sm text-zinc-900 resize-none focus:outline-none focus:ring-2 focus:ring-[#7380b6]/40" />
            <button type="button" onClick={done} disabled={!chosen.length} className="mt-2 w-full h-9 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-40" data-testid="collab-add-confirm">
              Add {chosen.length || ''} and notify
            </button>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Who works on this article, what still has to happen, and who has it open right now. */
export default function ArticleCollab({ contentId, editing = false }) {
  const { user } = useAuth();
  const { mainSite } = useMainSite();
  const [data, setData] = useState(null);
  const [members, setMembers] = useState([]);
  const [here, setHere] = useState([]);
  const [text, setText] = useState('');
  const [assignee, setAssignee] = useState(null);
  const [due, setDue] = useState('');
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => axios.get(`${API}/content/${contentId}/collab`).then(({ data: d }) => { setData(d); setHere(d.here || []); }).catch(() => {}), [contentId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!mainSite?.id) return;
    axios.get(`${API}/main-sites/${mainSite.id}/users`).then(({ data: d }) => setMembers((Array.isArray(d) ? d : []).map((m) => ({ id: m.user_id || m.id, name: m.user_name || m.name || m.user_email, avatar_url: m.avatar_url })).filter((m) => m.id))).catch(() => {});
  }, [mainSite?.id]);

  // Presence: tell the others we're here, and see who else is.
  useEffect(() => {
    const beat = () => axios.post(`${API}/content/${contentId}/collab/presence`, { editing }).then(({ data: d }) => setHere(d.here || [])).catch(() => {});
    beat();
    const t = setInterval(() => { beat(); load(); }, 20000);
    return () => clearInterval(t);
  }, [contentId, editing, load]);
  useEffect(() => () => { axios.delete(`${API}/content/${contentId}/collab/presence`).catch(() => {}); }, [contentId]);

  const addPeople = async (ids, message) => {
    try {
      const { data: d } = await axios.post(`${API}/content/${contentId}/collab/collaborators`, { user_ids: ids, message: message || undefined });
      setData(d);
      toast.success(`${ids.length} ${ids.length === 1 ? 'person' : 'people'} added and notified`);
    } catch (e) { toast.error(e.response?.data?.detail || 'Could not add them'); }
  };

  const removePerson = async (id) => {
    const { data: d } = await axios.delete(`${API}/content/${contentId}/collab/collaborators/${id}`);
    setData(d);
  };

  const addTodo = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    setAdding(true);
    try {
      await axios.post(`${API}/content/${contentId}/collab/todos`, { text: text.trim(), assignee_id: assignee?.id || null, due: due || null });
      if (assignee && assignee.id !== user?.id) toast.success(`${assignee.name?.split(' ')[0]} got a notification`);
      setText(''); setAssignee(null); setDue('');
      load();
    } catch (err) { toast.error(err.response?.data?.detail || 'Could not add this'); } finally { setAdding(false); }
  };

  const patch = async (todo, body) => {
    setData((d) => ({ ...d, todos: d.todos.map((t) => (t.id === todo.id ? { ...t, ...body } : t)) }));
    try { await axios.put(`${API}/content/${contentId}/collab/todos/${todo.id}`, body); load(); } catch { load(); }
  };

  const removeTodo = async (todo) => {
    setData((d) => ({ ...d, todos: d.todos.filter((t) => t.id !== todo.id) }));
    axios.delete(`${API}/content/${contentId}/collab/todos/${todo.id}`).catch(load);
  };

  const people = data?.collaborators || [];
  const todos = data?.todos || [];
  const open = todos.filter((t) => !t.done);
  const doneCount = todos.length - open.length;
  const assignable = useMemo(() => {
    const seen = new Set();
    return [...people, ...members].filter((m) => m.id && !seen.has(m.id) && seen.add(m.id));
  }, [people, members]);

  if (!data) return null;

  return (
    <section className="mb-6 rounded-[24px] bg-white border border-zinc-200 p-5" data-testid="article-collab">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h3 className="text-[15px] font-semibold text-zinc-900">Working on this</h3>
          <p className="text-xs text-zinc-500">{todos.length ? `${doneCount} of ${todos.length} done` : 'Tag people and give them something to do'}</p>
        </div>

        {here.length > 0 && (
          <span className="inline-flex items-center gap-2 h-8 pl-1 pr-3 rounded-full bg-emerald-50 text-emerald-700 text-xs" data-testid="collab-here">
            <span className="flex -space-x-1.5">{here.slice(0, 3).map((p) => <Face key={p.id} person={p} size={24} ring="ring-emerald-50" />)}</span>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            {here.length === 1 ? `${here[0].name?.split(' ')[0]} is ${here[0].editing ? 'editing' : 'here'}` : `${here.length} others here`}
          </span>
        )}

        <div className="flex items-center -space-x-2">
          {people.slice(0, 6).map((p) => (
            <div key={p.id} className="relative group">
              <Face person={p} size={32} />
              {p.id !== data.owner_id && (
                <button type="button" onClick={() => removePerson(p.id)} className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-zinc-900 text-white hidden group-hover:flex items-center justify-center" title={`Remove ${p.name}`}><X className="w-2.5 h-2.5" /></button>
              )}
            </div>
          ))}
          {people.length > 6 && <span className="w-8 h-8 rounded-full bg-zinc-100 ring-2 ring-white text-[11px] font-semibold text-zinc-600 flex items-center justify-center">+{people.length - 6}</span>}
        </div>
        <PeoplePicker members={members} exclude={people.map((p) => p.id)} onPick={addPeople}>
          <button type="button" className="h-9 px-3.5 rounded-full bg-zinc-100 hover:bg-zinc-200 text-sm font-medium text-zinc-700 inline-flex items-center gap-1.5" data-testid="collab-add-people">
            Tag people
          </button>
        </PeoplePicker>
      </div>

      {todos.length > 0 && (
        <div className="mt-4">
          {todos.length > 1 && (
            <div className="h-1 rounded-full bg-zinc-100 overflow-hidden mb-2"><div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${(doneCount / todos.length) * 100}%` }} /></div>
          )}
          {[...open, ...todos.filter((t) => t.done)].map((t) => {
            const dl = !t.done && dueLabel(t.due);
            const mine = t.assignee_id === user?.id;
            return (
              <div key={t.id} className={`group flex items-center gap-3 py-2 border-b border-zinc-100 last:border-0 ${mine && !t.done ? 'bg-[#7380b6]/[0.04] -mx-2 px-2 rounded-xl' : ''}`} data-testid={`collab-todo-${t.id}`}>
                <button type="button" onClick={() => patch(t, { done: !t.done })} className={`w-5 h-5 rounded-full border-2 shrink-0 flex items-center justify-center transition-colors ${t.done ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-zinc-300 hover:border-[#7380b6]'}`} aria-label={t.done ? 'Mark as not done' : 'Mark as done'}>
                  {t.done && <Check className="w-3 h-3" />}
                </button>
                <span className={`min-w-0 flex-1 text-sm ${t.done ? 'text-zinc-400 line-through' : 'text-zinc-900'}`}>{t.text}</span>
                {dl && <span className={`shrink-0 h-6 px-2 rounded-full text-[11px] font-medium inline-flex items-center ${dl.cls}`}>{dl.text}</span>}
                <PeoplePicker members={assignable} multi={false} title="Assign to" onPick={async ([id]) => patch(t, { assignee_id: id })}>
                  <button type="button" className="shrink-0 inline-flex items-center gap-1.5 h-7 pl-0.5 pr-2.5 rounded-full hover:bg-zinc-100 text-xs text-zinc-600" title="Change who does this">
                    {t.assignee_id ? <><Face person={{ name: t.assignee_name, avatar_url: t.assignee_avatar }} size={22} /> {mine ? 'You' : t.assignee_name?.split(' ')[0]}</> : <span className="pl-2 text-zinc-400">Unassigned</span>}
                  </button>
                </PeoplePicker>
                <button type="button" onClick={() => removeTodo(t)} className="opacity-0 group-hover:opacity-100 w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-rose-600 hover:bg-rose-50" aria-label="Delete"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            );
          })}
        </div>
      )}

      <form onSubmit={addTodo} className="mt-3 flex flex-wrap items-center gap-2" data-testid="collab-todo-form">
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder="What still needs to happen?" className="flex-1 min-w-[200px] h-10 px-4 rounded-full bg-zinc-100 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#7380b6]/40" data-testid="collab-todo-input" />
        <PeoplePicker members={assignable} multi={false} title="Who does it?" onPick={async ([id]) => setAssignee(assignable.find((m) => m.id === id))}>
          <button type="button" className="h-10 pl-1 pr-3 rounded-full bg-zinc-100 hover:bg-zinc-200 text-sm text-zinc-700 inline-flex items-center gap-2" data-testid="collab-todo-assignee">
            {assignee ? <><Face person={assignee} size={30} ring="ring-zinc-100" />{assignee.name?.split(' ')[0]}</> : <><span className="w-8 h-8 rounded-full bg-white flex items-center justify-center"><UserPlus className="w-3.5 h-3.5 text-zinc-500" /></span>Assign</>}
          </button>
        </PeoplePicker>
        <label className="h-10 px-3 rounded-full bg-zinc-100 hover:bg-zinc-200 text-sm text-zinc-700 inline-flex items-center gap-2 cursor-pointer">
          <CalendarDays className="w-4 h-4 text-zinc-500" />
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="bg-transparent text-sm text-zinc-700 focus:outline-none w-[7.5rem]" aria-label="Due date" />
        </label>
        <button type="submit" disabled={!text.trim() || adding} className="h-10 px-4 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-40" data-testid="collab-todo-add">
          {adding ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Add
        </button>
      </form>
    </section>
  );
}
