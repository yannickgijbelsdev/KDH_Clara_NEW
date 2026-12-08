import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import LoadingSkeleton from '../components/shell/LoadingSkeleton';
import { useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'sonner';
import { Check, ChevronLeft, Loader2, MoreHorizontal, Pencil, Plus, Search, UserMinus, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '../components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { Input } from '../components/ui/input';
import { confirmAction } from '../lib/dialogs';
import { Avatar, ThreadAvatar } from '../components/chat/ChatAvatar';
import MessageList from '../components/chat/MessageList';
import Composer from '../components/chat/Composer';
import CallButtons from '../components/calls/CallButtons';
import { API, preview, shortTime, threadSubtitle, threadTitle, useConversation } from '../components/chat/chatShared';

const SECTIONS = [
  { id: 'rooms', label: 'Rooms', match: (t) => t.type === 'team' || t.type === 'show' },
  { id: 'people', label: 'People', match: (t) => t.type === 'private' },
  { id: 'groups', label: 'Groups', match: (t) => t.type === 'group' },
];

function PeoplePicker({ people, selected, onToggle, search, onSearch }) {
  const list = people.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()));
  return (
    <>
      <div className="relative mt-4">
        <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
        <Input value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Search people" className="pl-10 h-11 rounded-2xl" autoFocus />
      </div>
      <div className="mt-3 max-h-72 overflow-y-auto -mx-2">
        {list.map((p) => {
          const on = selected.includes(p.id);
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onToggle(p.id)}
              className="w-full flex items-center gap-3 px-2 py-2 rounded-2xl hover:bg-zinc-50 text-left"
            >
              <Avatar user={p} size={36} />
              <span className="flex-1 min-w-0">
                <span className="block text-sm text-zinc-900 truncate">{p.name}</span>
                <span className="block text-xs text-zinc-500 truncate">{p.email}</span>
              </span>
              <span className={`w-5 h-5 rounded-full border flex items-center justify-center ${on ? 'bg-[#7380b6] border-[#7380b6] text-white' : 'border-zinc-300'}`}>
                {on && <Check className="w-3 h-3" />}
              </span>
            </button>
          );
        })}
        {!list.length && <p className="text-sm text-zinc-400 text-center py-6">Nobody found</p>}
      </div>
    </>
  );
}

export default function ChatPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [threads, setThreads] = useState([]);
  const [people, setPeople] = useState([]);
  const [activeId, setActiveId] = useState(params.get('thread'));
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [mobileList, setMobileList] = useState(!params.get('thread'));

  const [newOpen, setNewOpen] = useState(false);
  const [picked, setPicked] = useState([]);
  const [pickSearch, setPickSearch] = useState('');
  const [groupName, setGroupName] = useState('');
  const [creating, setCreating] = useState(false);

  const [manageOpen, setManageOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);
  const [addPicked, setAddPicked] = useState([]);
  const [addSearch, setAddSearch] = useState('');

  const bottomRef = useRef(null);
  const userId = user?.id;

  const loadThreads = useCallback(async () => {
    try {
      const { data } = await axios.get(`${API}/chat/threads`);
      let list = data;
      if (!list.some((t) => t.type === 'team')) {
        try {
          const team = await axios.get(`${API}/chat/threads/team`);
          list = [team.data, ...list];
        } catch (e) { /* no team room for this context */ }
      }
      setThreads(list);
      setActiveId((cur) => cur || list.find((t) => t.type === 'team')?.id || list[0]?.id || null);
    } catch (e) {
      toast.error('Could not load your conversations');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadThreads();
    axios.get(`${API}/chat/members`).then(({ data }) => setPeople(data)).catch(() => {});
    const t = setInterval(loadThreads, 5000);
    return () => clearInterval(t);
  }, [loadThreads]);

  useEffect(() => {
    const fromUrl = params.get('thread');
    if (fromUrl && fromUrl !== activeId) { setActiveId(fromUrl); setMobileList(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const active = threads.find((t) => t.id === activeId) || null;
  const { messages, reads, loading: loadingMessages, send, remove } = useConversation(activeId);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: messages.length > 30 ? 'auto' : 'smooth', block: 'end' });
  }, [messages.length, activeId]);

  // Opening a thread clears its unread badge right away.
  useEffect(() => {
    if (!activeId) return;
    setThreads((ts) => ts.map((t) => (t.id === activeId ? { ...t, unread_count: 0 } : t)));
  }, [activeId, messages.length]);

  const open = (id) => {
    setActiveId(id);
    setMobileList(false);
    setParams(id ? { thread: id } : {}, { replace: true });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return threads.filter((t) => !q || threadTitle(t, userId).toLowerCase().includes(q) || (t.members || []).some((m) => m.name?.toLowerCase().includes(q)));
  }, [threads, search, userId]);

  const myRole = active?.member_roles?.[userId] || (active?.created_by === userId ? 'owner' : 'member');
  const canManage = active?.type === 'group' && (myRole === 'owner' || myRole === 'admin');

  const startNew = () => {
    setPicked([]); setPickSearch(''); setGroupName(''); setNewOpen(true);
  };

  const create = async () => {
    if (!picked.length) return;
    const isGroup = picked.length > 1;
    if (isGroup && !groupName.trim()) { toast.error('Give the group a name'); return; }
    setCreating(true);
    try {
      const { data } = await axios.post(`${API}/chat/threads`, {
        type: isGroup ? 'group' : 'private',
        member_ids: picked,
        name: isGroup ? groupName.trim() : null,
      });
      setThreads((ts) => [data, ...ts.filter((t) => t.id !== data.id)]);
      open(data.id);
      setNewOpen(false);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not start the conversation');
    } finally {
      setCreating(false);
    }
  };

  const updateThread = (data) => setThreads((ts) => ts.map((t) => (t.id === data.id ? { ...t, ...data } : t)));

  const rename = async () => {
    if (!newName.trim()) return;
    try {
      const { data } = await axios.patch(`${API}/chat/threads/${active.id}`, { name: newName.trim() });
      updateThread(data);
      setRenaming(false);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not rename');
    }
  };

  const member = async (action, memberId) => {
    try {
      const { data } = await axios.post(`${API}/chat/threads/${active.id}/members`, { action, member_id: memberId });
      updateThread(data);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not update the group');
    }
  };

  const addMembers = async () => {
    for (const id of addPicked) await member('add', id); // eslint-disable-line no-await-in-loop
    setAdding(false);
    setAddPicked([]);
  };

  const leave = async () => {
    const ok = await confirmAction({ title: `Leave ${threadTitle(active, userId)}?`, description: 'You stop getting its messages. Someone in the group can add you back.', confirmLabel: 'Leave', tone: 'danger' });
    if (!ok) return;
    try {
      await axios.post(`${API}/chat/threads/${active.id}/leave`);
      setManageOpen(false);
      setThreads((ts) => ts.filter((t) => t.id !== active.id));
      open(threads.find((t) => t.type === 'team')?.id || null);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not leave');
    }
  };

  const removeThread = async () => {
    const ok = await confirmAction({
      title: active.type === 'private' ? `Delete the conversation with ${threadTitle(active, userId)}?` : `Delete ${threadTitle(active, userId)}?`,
      description: 'All messages are removed for everyone. This cannot be undone.',
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await axios.delete(`${API}/chat/threads/${active.id}`);
      setManageOpen(false);
      setThreads((ts) => ts.filter((t) => t.id !== active.id));
      open(threads.find((t) => t.type === 'team')?.id || null);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not delete');
    }
  };

  const deleteMessage = async (m) => {
    const ok = await confirmAction({ title: 'Delete this message?', description: 'It disappears for everyone.', confirmLabel: 'Delete', tone: 'danger' });
    if (!ok) return;
    try { await remove(m.id); } catch (e) { toast.error('Could not delete the message'); }
  };

  const unreadTotal = threads.reduce((n, t) => n + (t.id === activeId ? 0 : t.unread_count || 0), 0);

  return (
    <div className="h-[calc(100vh-232px)] min-h-[480px] flex gap-4" data-testid="chat-page">
      {/* Conversation list */}
      <aside className={`${mobileList ? 'flex' : 'hidden'} md:flex w-full md:w-[320px] shrink-0 flex-col bg-white rounded-[28px] clara-soft overflow-hidden`}>
        <div className="px-5 pt-5 pb-3">
          <div className="flex items-center justify-between">
            <h1 className="text-xl font-semibold text-zinc-900">Messages</h1>
            <button
              type="button"
              onClick={startNew}
              className="w-9 h-9 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white flex items-center justify-center"
              title="New conversation"
              data-testid="new-chat-btn"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
          {unreadTotal > 0 && <p className="text-xs text-zinc-500 mt-0.5">{unreadTotal} unread</p>}
          <div className="relative mt-3">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search"
              className="w-full h-10 pl-10 pr-3 rounded-full bg-zinc-100 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#7380b6]/30"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-3">
          {loading && <div className="w-full py-2"><LoadingSkeleton /></div>}
          {SECTIONS.map((sec) => {
            const items = filtered.filter(sec.match);
            if (!items.length) return null;
            return (
              <div key={sec.id} className="mt-2">
                <div className="px-3 py-1.5 text-[11px] font-medium text-zinc-400">{sec.label}</div>
                {items.map((t) => {
                  const on = t.id === activeId;
                  const unread = t.id === activeId ? 0 : t.unread_count || 0;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => open(t.id)}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-[20px] text-left transition-colors ${on ? 'bg-[#7380b6]/10' : 'hover:bg-zinc-50'}`}
                      data-testid={`thread-${t.id}`}
                    >
                      <ThreadAvatar thread={t} userId={userId} size={44} />
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-2">
                          <span className={`flex-1 truncate text-sm ${unread ? 'font-semibold text-zinc-900' : 'text-zinc-900'}`}>{threadTitle(t, userId)}</span>
                          <span className="text-[11px] text-zinc-400 shrink-0">{shortTime(t.last_message_at)}</span>
                        </span>
                        <span className="flex items-center gap-2 mt-0.5">
                          <span className={`flex-1 truncate text-xs ${unread ? 'text-zinc-800' : 'text-zinc-500'}`}>{preview(t, userId)}</span>
                          {unread > 0 && (
                            <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#7380b6] text-white text-[11px] font-medium flex items-center justify-center">{unread > 99 ? '99+' : unread}</span>
                          )}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}
          {!loading && !filtered.length && <p className="text-sm text-zinc-400 text-center py-10">No conversations</p>}
        </div>
      </aside>

      {/* Conversation */}
      <section className={`${mobileList ? 'hidden' : 'flex'} md:flex flex-1 min-w-0 flex-col bg-white rounded-[28px] clara-soft overflow-hidden`}>
        {active ? (
          <>
            <header className="flex items-center gap-3 px-5 py-4 border-b border-zinc-100">
              <button type="button" onClick={() => setMobileList(true)} className="md:hidden w-9 h-9 -ml-2 rounded-full flex items-center justify-center text-zinc-500 hover:bg-zinc-100">
                <ChevronLeft className="w-5 h-5" />
              </button>
              <ThreadAvatar thread={active} userId={userId} size={42} />
              <div className="flex-1 min-w-0">
                <div className="text-base font-semibold text-zinc-900 truncate">{threadTitle(active, userId)}</div>
                <div className="text-xs text-zinc-500 truncate">{threadSubtitle(active, userId)}</div>
              </div>
              {active.type !== 'private' && (
                <div className="hidden sm:flex -space-x-2 mr-1">
                  {(active.members || []).slice(0, 5).map((m) => <Avatar key={m.id} user={m} size={28} ring />)}
                  {(active.members || []).length > 5 && (
                    <span className="w-7 h-7 rounded-full bg-zinc-100 ring-2 ring-white text-[10px] text-zinc-600 flex items-center justify-center">+{active.members.length - 5}</span>
                  )}
                </div>
              )}
              <CallButtons thread={active} userId={userId} siteMembers={people} />
              {(active.type === 'group' || active.type === 'private') && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-500 hover:bg-zinc-100" aria-label="Conversation options">
                      <MoreHorizontal className="w-5 h-5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="rounded-2xl">
                    {active.type === 'group' && (
                      <DropdownMenuItem onClick={() => { setNewName(active.name || ''); setRenaming(false); setAdding(false); setManageOpen(true); }} className="cursor-pointer rounded-xl">
                        Group & members
                      </DropdownMenuItem>
                    )}
                    {active.type === 'group' && (
                      <DropdownMenuItem onClick={leave} className="cursor-pointer rounded-xl">
                        Leave group
                      </DropdownMenuItem>
                    )}
                    {(active.type === 'private' || canManage) && (
                      <>
                        {active.type === 'group' && <DropdownMenuSeparator />}
                        <DropdownMenuItem onClick={removeThread} className="cursor-pointer rounded-xl text-rose-600 focus:text-rose-600">
                          {active.type === 'private' ? 'Delete conversation' : 'Delete group'}
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </header>

            <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4">
              {loadingMessages && !messages.length ? (
                <div className="w-full py-2"><LoadingSkeleton /></div>
              ) : !messages.length ? (
                <div className="h-full flex flex-col items-center justify-center text-center">
                  <ThreadAvatar thread={active} userId={userId} size={64} />
                  <p className="text-sm text-zinc-900 mt-3">{threadTitle(active, userId)}</p>
                  <p className="text-xs text-zinc-500 mt-1">Say hi to get the conversation going.</p>
                </div>
              ) : (
                <MessageList
                  messages={messages}
                  userId={userId}
                  members={active.members || []}
                  showNames={active.type !== 'private'}
                  onDelete={deleteMessage}
                  reads={reads}
                />
              )}
              <div ref={bottomRef} />
            </div>

            <div className="px-4 sm:px-6 pb-5 pt-2">
              <Composer onSend={send} placeholder={`Message ${threadTitle(active, userId)}`} />
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-sm text-zinc-400">Pick a conversation</div>
        )}
      </section>

      {/* New conversation */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="max-w-md rounded-[28px] bg-white border-zinc-200 p-6">
          <DialogTitle className="text-lg text-zinc-900">New conversation</DialogTitle>
          <DialogDescription className="text-sm text-zinc-500">Pick one person for a private chat, or several for a group.</DialogDescription>
          {picked.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-4">
              {picked.map((id) => {
                const p = people.find((x) => x.id === id);
                return (
                  <span key={id} className="inline-flex items-center gap-1.5 pl-1 pr-2 h-8 rounded-full bg-[#7380b6]/10 text-sm text-zinc-900">
                    <Avatar user={p} size={24} />
                    {p?.name?.split(' ')[0]}
                    <button type="button" onClick={() => setPicked((s) => s.filter((x) => x !== id))} className="text-zinc-500 hover:text-zinc-900"><X className="w-3 h-3" /></button>
                  </span>
                );
              })}
            </div>
          )}
          {picked.length > 1 && (
            <Input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="Group name" className="mt-3 h-11 rounded-2xl" />
          )}
          <PeoplePicker
            people={people.filter((p) => p.id !== userId)}
            selected={picked}
            onToggle={(id) => setPicked((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))}
            search={pickSearch}
            onSearch={setPickSearch}
          />
          <div className="flex justify-end gap-2 mt-4">
            <button type="button" onClick={() => setNewOpen(false)} className="h-10 px-4 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Cancel</button>
            <button
              type="button"
              onClick={create}
              disabled={!picked.length || creating}
              className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-50"
              data-testid="create-chat-btn"
            >
              {creating && <Loader2 className="w-4 h-4 animate-spin" />}
              {picked.length > 1 ? 'Create group' : 'Start chat'}
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Group & members */}
      <Dialog open={manageOpen && !!active} onOpenChange={setManageOpen}>
        <DialogContent className="max-w-md rounded-[28px] bg-white border-zinc-200 p-6">
          {active && (
            <>
              <div className="flex items-center gap-3">
                <ThreadAvatar thread={active} userId={userId} size={48} />
                <div className="flex-1 min-w-0">
                  {renaming ? (
                    <div className="flex items-center gap-2">
                      <Input value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && rename()} className="h-10 rounded-2xl" autoFocus />
                      <button type="button" onClick={rename} className="w-9 h-9 rounded-full bg-[#7380b6] text-white flex items-center justify-center"><Check className="w-4 h-4" /></button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1">
                      <DialogTitle className="text-lg text-zinc-900 truncate">{threadTitle(active, userId)}</DialogTitle>
                      {canManage && (
                        <button type="button" onClick={() => { setNewName(active.name || ''); setRenaming(true); }} className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-800 hover:bg-zinc-100"><Pencil className="w-3.5 h-3.5" /></button>
                      )}
                    </div>
                  )}
                  <DialogDescription className="text-xs text-zinc-500">{threadSubtitle(active, userId)}</DialogDescription>
                </div>
              </div>

              {adding ? (
                <>
                  <PeoplePicker
                    people={people.filter((p) => !(active.member_ids || []).includes(p.id))}
                    selected={addPicked}
                    onToggle={(id) => setAddPicked((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))}
                    search={addSearch}
                    onSearch={setAddSearch}
                  />
                  <div className="flex justify-end gap-2 mt-4">
                    <button type="button" onClick={() => setAdding(false)} className="h-10 px-4 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Back</button>
                    <button type="button" onClick={addMembers} disabled={!addPicked.length} className="h-10 px-5 rounded-full bg-[#7380b6] text-white text-sm font-medium disabled:opacity-50">Add {addPicked.length || ''}</button>
                  </div>
                </>
              ) : (
                <>
                  <div className="mt-5 max-h-72 overflow-y-auto -mx-2">
                    {(active.members || []).map((m) => {
                      const role = active.member_roles?.[m.id];
                      return (
                        <div key={m.id} className="flex items-center gap-3 px-2 py-2 rounded-2xl hover:bg-zinc-50">
                          <Avatar user={m} size={36} />
                          <span className="flex-1 min-w-0">
                            <span className="block text-sm text-zinc-900 truncate">{m.name}{m.id === userId ? ' (you)' : ''}</span>
                            <span className="block text-xs text-zinc-500 capitalize">{role || 'member'}</span>
                          </span>
                          {canManage && m.id !== userId && role !== 'owner' && (
                            <button type="button" onClick={() => member('remove', m.id)} className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-rose-600 hover:bg-zinc-100" title="Remove from group">
                              <UserMinus className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between mt-4">
                    <button type="button" onClick={leave} className="text-sm text-zinc-500 hover:text-rose-600">Leave group</button>
                    {canManage && (
                      <button type="button" onClick={() => { setAddPicked([]); setAddSearch(''); setAdding(true); }} className="inline-flex items-center gap-2 h-10 px-4 rounded-full bg-zinc-900 text-white text-sm">
                        Add people
                      </button>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
