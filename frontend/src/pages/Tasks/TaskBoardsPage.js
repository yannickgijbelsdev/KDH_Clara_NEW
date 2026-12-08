import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import LoadingSkeleton from '../../components/shell/LoadingSkeleton';
import { useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'sonner';
import { AnimatePresence, motion } from 'framer-motion';
import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, closestCorners, useDroppable, useSensor, useSensors,
} from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useMainSite } from '../../context/MainSiteContext';
import { useAuth } from '../../context/AuthContext';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../../components/ui/dropdown-menu';
import { Input } from '../../components/ui/input';
import { getAvatarUrl } from '../../utils/avatar';
import { confirmAction } from '../../lib/dialogs';
import TaskCalendarView from './TaskCalendarView';
import { PageHeader, HeaderButton, PageTabs } from '../../components/shell/PageHeader';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const BOARD_COLORS = ['#7380b6', '#5f8f8b', '#c27207', '#d6455d', '#2876f5', '#8d60f6', '#0c8d62', '#71717a'];
const COLUMN_COLORS = ['#94a3b8', '#7380b6', '#2876f5', '#c27207', '#8d60f6', '#0c8d62', '#d6455d'];
const LABEL_COLORS = ['#d6455d', '#7380b6', '#c27207', '#0c8d62', '#04889f', '#2876f5', '#8d60f6', '#c2407f'];

const PRIORITIES = {
  low: { label: 'Low', color: '#94a3b8' },
  medium: { label: 'Medium', color: '#2876f5' },
  high: { label: 'High', color: '#c27207' },
  urgent: { label: 'Urgent', color: '#d6455d' },
};

const labelColor = (text) => {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return LABEL_COLORS[h % LABEL_COLORS.length];
};

const dueState = (deadline) => {
  if (!deadline) return null;
  const end = new Date(`${deadline.slice(0, 10)}T23:59:59`);
  const days = (end - new Date()) / 86400000;
  if (days < 0) return 'overdue';
  if (days < 2) return 'soon';
  return 'later';
};

const dueLabel = (deadline) => new Date(`${deadline.slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

function Face({ user, size = 24, ring = true }) {
  return (
    <img
      src={getAvatarUrl(user)}
      alt={user?.name || ''}
      title={user?.name || ''}
      className={`rounded-full object-cover bg-zinc-100 shrink-0 ${ring ? 'ring-2 ring-white' : ''}`}
      style={{ width: size, height: size }}
    />
  );
}

function Faces({ users, max = 4, size = 26 }) {
  return (
    <span className="flex -space-x-2">
      {users.slice(0, max).map((u) => <Face key={u.id} user={u} size={size} />)}
      {users.length > max && (
        <span className="rounded-full bg-zinc-100 ring-2 ring-white text-[10px] text-zinc-600 flex items-center justify-center" style={{ width: size, height: size }}>
          +{users.length - max}
        </span>
      )}
    </span>
  );
}

function useSitePeople(mainSiteId) {
  const [people, setPeople] = useState([]);
  useEffect(() => {
    if (!mainSiteId) return;
    axios.get(`${API}/main-sites/${mainSiteId}/users`)
      .then(({ data }) => setPeople(data.map((u) => ({ id: u.user_id, name: u.user_name, email: u.user_email, avatar_url: u.avatar_url }))))
      .catch(() => {});
  }, [mainSiteId]);
  return people;
}

function MemberPicker({ people, selected, onToggle }) {
  const [q, setQ] = useState('');
  const list = people.filter((p) => (p.name || '').toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <div className="relative">
        <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" className="pl-10 h-10 rounded-2xl" />
      </div>
      <div className="mt-2 max-h-56 overflow-y-auto -mx-2">
        {list.map((p) => {
          const on = selected.includes(p.id);
          return (
            <button key={p.id} type="button" onClick={() => onToggle(p.id)} className="w-full flex items-center gap-3 px-2 py-1.5 rounded-xl hover:bg-zinc-50 text-left">
              <Face user={p} size={30} ring={false} />
              <span className="flex-1 min-w-0 text-sm text-zinc-900 truncate">{p.name}</span>
              <span className={`w-5 h-5 rounded-full border flex items-center justify-center ${on ? 'bg-[#7380b6] border-[#7380b6] text-white' : 'border-zinc-300'}`}>
                {on && <Check className="w-3 h-3" />}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ─── Board list ──────────────────────────────────────────────────────

function BoardDialog({ open, onOpenChange, people, initial, onSave }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState(BOARD_COLORS[0]);
  const [members, setMembers] = useState([]);

  useEffect(() => {
    if (!open) return;
    setName(initial?.name || '');
    setDescription(initial?.description || '');
    setColor(initial?.color && BOARD_COLORS.includes(initial.color) ? initial.color : (initial?.color || BOARD_COLORS[0]));
    setMembers(initial?.members || []);
  }, [open, initial]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md rounded-[28px] bg-white border-zinc-200 p-6">
        <DialogTitle className="text-lg text-zinc-900">{initial ? 'Board settings' : 'New board'}</DialogTitle>
        <DialogDescription className="text-sm text-zinc-500">
          {initial ? 'Name, colour and who works on it.' : 'New boards start with To do, In progress and Done.'}
        </DialogDescription>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Board name" className="mt-4 h-11 rounded-2xl" autoFocus />
        <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is it for? (optional)" className="mt-2 h-11 rounded-2xl" />
        <div className="flex gap-2 mt-4">
          {BOARD_COLORS.map((c) => (
            <button key={c} type="button" onClick={() => setColor(c)} className={`w-7 h-7 rounded-full transition-transform ${color === c ? 'ring-2 ring-offset-2 ring-zinc-900 scale-110' : ''}`} style={{ background: c }} aria-label={c} />
          ))}
        </div>
        <div className="text-xs font-medium uppercase tracking-wide text-zinc-400 mt-5 mb-2">Members</div>
        <MemberPicker people={people} selected={members} onToggle={(id) => setMembers((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]))} />
        <div className="flex justify-end gap-2 mt-5">
          <button type="button" onClick={() => onOpenChange(false)} className="h-10 px-4 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Cancel</button>
          <button
            type="button"
            disabled={!name.trim()}
            onClick={() => onSave({ name: name.trim(), description, color, members })}
            className="h-10 px-5 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-50"
            data-testid="save-board-btn"
          >
            {initial ? 'Save' : 'Create board'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function BoardList({ boards, loading, people, onOpen, onCreate, onUpdate, onDelete }) {
  const [dialog, setDialog] = useState(null); // null | 'new' | board
  const byId = Object.fromEntries(people.map((p) => [p.id, p]));

  return (
    <div className="space-y-6" data-testid="board-list">
      <PageHeader
        className="!mb-0"
        title="Task boards"
        subtitle="Plan the work, drag cards along as it moves."
        actions={<HeaderButton primary icon={Plus} onClick={() => setDialog('new')} data-testid="create-board-btn">New board</HeaderButton>}
      />

      {loading ? (
        <div className="w-full py-2"><LoadingSkeleton /></div>
      ) : boards.length === 0 ? (
        <div className="bg-white rounded-[28px] clara-soft p-12 text-center">
          <h2 className="text-base font-semibold text-zinc-900 mt-4">No boards yet</h2>
          <p className="text-sm text-zinc-500 mt-1">Start one for a show, a campaign or the weekly chores.</p>
          <button type="button" onClick={() => setDialog('new')} className="mt-5 inline-flex items-center gap-2 h-10 px-5 rounded-full bg-zinc-900 text-white text-sm">New board</button>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-5">
          {boards.map((b, i) => {
            const members = (b.members || []).map((id) => byId[id]).filter(Boolean);
            return (
              <motion.div
                key={b.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.03 }}
                onClick={() => onOpen(b.id)}
                className="group relative cursor-pointer bg-white rounded-[28px] clara-soft clara-hover p-6 overflow-hidden"
                data-testid={`board-card-${b.id}`}
              >
                <span className="absolute inset-x-0 top-0 h-1.5" style={{ background: b.color }} />
                <div className="flex items-start gap-3">
                  <span className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: `${b.color}1f`, color: b.color }}>
                    <Columns3 className="w-5 h-5" />
                  </span>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-base font-semibold text-zinc-900 truncate">{b.name}</h3>
                    <p className="text-sm text-zinc-500 line-clamp-2 min-h-[20px]">{b.description || ' '}</p>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                      <button type="button" className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 opacity-0 group-hover:opacity-100 focus:opacity-100" aria-label="Board options">
                        <MoreHorizontal className="w-4 h-4" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="rounded-2xl" onClick={(e) => e.stopPropagation()}>
                      <DropdownMenuItem onClick={() => setDialog(b)} className="cursor-pointer rounded-xl">Settings</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => onDelete(b)} className="cursor-pointer rounded-xl text-rose-600 focus:text-rose-600">Delete</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <div className="flex items-center justify-between mt-6">
                  <span className="text-sm text-zinc-600"><span className="text-xl font-semibold text-zinc-900 mr-1">{b.task_count || 0}</span>open</span>
                  {members.length ? <Faces users={members} /> : <span className="text-xs text-zinc-400">Everyone on the site</span>}
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      <BoardDialog
        open={!!dialog}
        onOpenChange={(o) => !o && setDialog(null)}
        people={people}
        initial={dialog && dialog !== 'new' ? dialog : null}
        onSave={async (data) => {
          if (dialog === 'new') await onCreate(data);
          else await onUpdate(dialog.id, data);
          setDialog(null);
        }}
      />
    </div>
  );
}

// ─── Cards & columns ─────────────────────────────────────────────────

function CardBody({ task, people }) {
  const assignee = people.find((p) => p.id === task.assignee_id) || (task.assignee_id ? { id: task.assignee_id, name: task.assignee_name } : null);
  const done = (task.checklist || []).filter((c) => c.done).length;
  const total = (task.checklist || []).length;
  const due = dueState(task.deadline);
  const prio = PRIORITIES[task.priority] || PRIORITIES.medium;

  return (
    <>
      {(task.labels || []).length > 0 && (
        <div className="flex flex-wrap gap-1 mb-2">
          {task.labels.map((l) => (
            <span key={l} className="text-[10px] font-medium px-2 py-0.5 rounded-full" style={{ background: `${labelColor(l)}1f`, color: labelColor(l) }}>{l}</span>
          ))}
        </div>
      )}
      <p className="text-sm text-zinc-900 leading-snug break-words">{task.title}</p>
      <div className="flex items-center gap-3 mt-3 text-[11px] text-zinc-500">
        {task.priority && task.priority !== 'medium' && (
          <span className="inline-flex items-center gap-1" style={{ color: prio.color }} title={`${prio.label} priority`}>{prio.label}</span>
        )}
        {task.deadline && (
          <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md ${due === 'overdue' ? 'bg-rose-50 text-rose-600' : due === 'soon' ? 'bg-amber-50 text-amber-700' : ''}`}>
            {dueLabel(task.deadline)}
          </span>
        )}
        {total > 0 && (
          <span className={`inline-flex items-center gap-1 ${done === total ? 'text-emerald-600' : ''}`}>{done}/{total}</span>
        )}
        {(task.comments || []).length > 0 && <span className="inline-flex items-center gap-1"><MessageSquare className="w-3 h-3" />{task.comments.length}</span>}
        {(task.attachments || []).length > 0 && <span className="inline-flex items-center gap-1"><Paperclip className="w-3 h-3" />{task.attachments.length}</span>}
        <span className="ml-auto">{assignee && <Face user={assignee} size={22} ring={false} />}</span>
      </div>
    </>
  );
}

function TaskCard({ task, people, onOpen }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...listeners}
      onClick={() => onOpen(task)}
      className={`bg-white rounded-[18px] p-3.5 border border-zinc-200/70 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:shadow-md hover:border-zinc-300 cursor-grab active:cursor-grabbing transition-shadow ${isDragging ? 'opacity-30' : ''}`}
      data-testid={`task-card-${task.id}`}
    >
      <CardBody task={task} people={people} />
    </div>
  );
}

function Column({ column, tasks, people, index, count, onOpen, onAdd, onRename, onColor, onMove, onDelete }) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id });
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(column.name);
  const inputRef = useRef(null);

  const add = async () => {
    if (!title.trim()) { setAdding(false); return; }
    await onAdd(column.id, title.trim());
    setTitle('');
    inputRef.current?.focus();
  };

  return (
    <div className="w-[300px] shrink-0 flex flex-col max-h-full" data-testid={`column-${column.id}`}>
      <div className="flex items-center gap-2 px-2 pb-3">
        <span className="w-2.5 h-2.5 rounded-full" style={{ background: column.color || '#94a3b8' }} />
        {renaming ? (
          <input
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            onBlur={() => { setRenaming(false); if (name.trim() && name !== column.name) onRename(column, name.trim()); }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setName(column.name); setRenaming(false); } }}
            className="flex-1 bg-transparent text-sm font-semibold text-zinc-900 focus:outline-none border-b border-[#7380b6]"
          />
        ) : (
          <button type="button" onDoubleClick={() => setRenaming(true)} className="text-sm font-semibold text-zinc-900 truncate text-left">{column.name}</button>
        )}
        <span className="text-xs text-zinc-400">{tasks.length}</span>
        <span className="ml-auto flex items-center">
          <button type="button" onClick={() => setAdding(true)} className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-white" aria-label="Add a task"><Plus className="w-4 h-4" /></button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-white" aria-label="Column options"><MoreHorizontal className="w-4 h-4" /></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="rounded-2xl w-52">
              <DropdownMenuItem onClick={() => setRenaming(true)} className="cursor-pointer rounded-xl">Rename</DropdownMenuItem>
              <div className="flex gap-1.5 px-2 py-2">
                {COLUMN_COLORS.map((c) => (
                  <button key={c} type="button" onClick={() => onColor(column, c)} className={`w-5 h-5 rounded-full ${column.color === c ? 'ring-2 ring-offset-1 ring-zinc-900' : ''}`} style={{ background: c }} aria-label={c} />
                ))}
              </div>
              <DropdownMenuItem disabled={index === 0} onClick={() => onMove(column, -1)} className="cursor-pointer rounded-xl"><ChevronLeft className="w-4 h-4 mr-2" /> Move left</DropdownMenuItem>
              <DropdownMenuItem disabled={index === count - 1} onClick={() => onMove(column, 1)} className="cursor-pointer rounded-xl"><ChevronRight className="w-4 h-4 mr-2" /> Move right</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => onDelete(column)} className="cursor-pointer rounded-xl text-rose-600 focus:text-rose-600">Delete column</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </div>

      <div
        ref={setNodeRef}
        className={`flex-1 min-h-[120px] overflow-y-auto rounded-[24px] p-2 space-y-2 transition-colors ${isOver ? 'bg-[#7380b6]/10' : 'bg-zinc-100/70'}`}
      >
        <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          {tasks.map((t) => <TaskCard key={t.id} task={t} people={people} onOpen={onOpen} />)}
        </SortableContext>

        {adding ? (
          <div className="bg-white rounded-[18px] p-2 border border-[#7380b6]/40">
            <textarea
              ref={inputRef}
              autoFocus
              rows={2}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); add(); }
                if (e.key === 'Escape') { setAdding(false); setTitle(''); }
              }}
              placeholder="What needs doing?"
              className="w-full resize-none bg-transparent text-sm text-zinc-900 placeholder:text-zinc-400 px-1.5 py-1 focus:outline-none"
              style={{ outline: 'none', boxShadow: 'none' }}
              data-testid={`new-task-input-${column.id}`}
            />
            <div className="flex items-center justify-between px-1">
              <span className="text-[10px] text-zinc-400">Enter to add · Esc to close</span>
              <button type="button" onClick={add} className="h-7 px-3 rounded-full bg-[#7380b6] text-white text-xs">Add</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="w-full flex items-center gap-2 px-3 h-9 rounded-[14px] text-sm text-zinc-500 hover:text-zinc-900 hover:bg-white/70" data-testid={`add-task-${column.id}`}>
            Add a task
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Task drawer ─────────────────────────────────────────────────────

function Section({ title, children, right }) {
  return (
    <div className="mt-6">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-medium uppercase tracking-wide text-zinc-400">{title}</span>
        {right}
      </div>
      {children}
    </div>
  );
}

function TaskDrawer({ task, columns, people, onClose, onUpdate, onDelete, onComment, onDeleteComment, onUpload, onDeleteAttachment }) {
  const { user } = useAuth();
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description || '');
  const [newItem, setNewItem] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [comment, setComment] = useState('');
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => { setTitle(task.title); setDescription(task.description || ''); }, [task.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const checklist = task.checklist || [];
  const done = checklist.filter((c) => c.done).length;
  const save = (patch) => onUpdate(task.id, patch);

  const attachmentUrl = (att) => {
    if (att.url && att.url.includes('objectstorage.com')) return `${API}/task-boards/attachments/download/${att.url.split('/').slice(4).join('/')}`;
    if (att.url?.startsWith('/api/')) return `${API}${att.url.replace('/api/', '/')}`;
    return att.url;
  };

  return (
    <>
      <motion.div className="fixed inset-0 z-[110] bg-black/20" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
      <motion.aside
        initial={{ x: 40, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: 40, opacity: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        className="fixed z-[111] top-4 right-4 bottom-4 w-[min(520px,calc(100vw-32px))] bg-white rounded-[28px] clara-soft shadow-2xl flex flex-col overflow-hidden"
        data-testid="task-drawer"
      >
        <div className="flex items-center gap-2 px-6 pt-5">
          <select
            value={task.column_id}
            onChange={(e) => onUpdate(task.id, { column_id: e.target.value }, true)}
            className="h-8 pl-3 pr-8 rounded-full bg-zinc-100 text-xs font-medium text-zinc-700 border-0 focus:outline-none"
          >
            {columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <span className="ml-auto" />
          <button type="button" onClick={() => onDelete(task)} className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-rose-600 hover:bg-zinc-100" aria-label="Delete task"><Trash2 className="w-4 h-4" /></button>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100" aria-label="Close"><X className="w-4 h-4" /></button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 pb-6">
          <textarea
            value={title}
            rows={1}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => title.trim() && title !== task.title && save({ title: title.trim() })}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}
            className="w-full mt-3 resize-none bg-transparent text-xl font-semibold text-zinc-900 focus:outline-none"
            style={{ outline: 'none', boxShadow: 'none' }}
          />
          <p className="text-xs text-zinc-400">Added by {task.created_by_name || 'someone'} · {new Date(task.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</p>

          <div className="grid grid-cols-[110px_1fr] gap-y-3 items-center mt-6 text-sm">
            <span className="text-zinc-500">Assignee</span>
            <div className="flex items-center gap-2">
              <select
                value={task.assignee_id || ''}
                onChange={(e) => {
                  const p = people.find((x) => x.id === e.target.value);
                  save({ assignee_id: e.target.value || '', assignee_name: p?.name || '' });
                }}
                className="h-9 px-3 rounded-xl bg-zinc-50 border border-zinc-200 text-sm text-zinc-900 focus:outline-none"
              >
                <option value="">Nobody</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              {task.assignee_id && user?.id !== task.assignee_id && (
                <button type="button" onClick={() => save({ assignee_id: user.id, assignee_name: user.name })} className="text-xs text-[#5f6ca3] hover:underline">Assign to me</button>
              )}
              {!task.assignee_id && (
                <button type="button" onClick={() => save({ assignee_id: user.id, assignee_name: user.name })} className="text-xs text-[#5f6ca3] hover:underline">Assign to me</button>
              )}
            </div>

            <span className="text-zinc-500">Due</span>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={(task.deadline || '').slice(0, 10)}
                onChange={(e) => save({ deadline: e.target.value || '' })}
                className="h-9 px-3 rounded-xl bg-zinc-50 border border-zinc-200 text-sm text-zinc-900 focus:outline-none"
              />
              {task.deadline && <button type="button" onClick={() => save({ deadline: '' })} className="text-xs text-zinc-400 hover:text-zinc-900">Clear</button>}
            </div>

            <span className="text-zinc-500">Priority</span>
            <div className="flex gap-1 p-1 rounded-full bg-zinc-100 w-fit">
              {Object.entries(PRIORITIES).map(([k, p]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => save({ priority: k })}
                  className={`h-7 px-3 rounded-full text-xs inline-flex items-center gap-1 ${task.priority === k ? 'bg-white clara-soft text-zinc-900' : 'text-zinc-500 hover:text-zinc-800'}`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <span className="text-zinc-500 self-start pt-1.5">Labels</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {(task.labels || []).map((l) => (
                <span key={l} className="inline-flex items-center gap-1 text-xs px-2.5 h-7 rounded-full" style={{ background: `${labelColor(l)}1f`, color: labelColor(l) }}>
                  {l}
                  <button type="button" onClick={() => save({ labels: task.labels.filter((x) => x !== l) })} aria-label={`Remove ${l}`}><X className="w-3 h-3" /></button>
                </span>
              ))}
              <input
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newLabel.trim()) {
                    const l = newLabel.trim();
                    if (!(task.labels || []).includes(l)) save({ labels: [...(task.labels || []), l] });
                    setNewLabel('');
                  }
                }}
                placeholder="+ label"
                className="h-7 w-24 px-2 rounded-full bg-transparent text-xs text-zinc-700 placeholder:text-zinc-400 focus:outline-none focus:bg-zinc-50"
              />
            </div>
          </div>

          <Section title="Description">
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              onBlur={() => description !== (task.description || '') && save({ description })}
              rows={4}
              placeholder="Add details, links or notes…"
              className="w-full rounded-2xl bg-zinc-50 border border-zinc-200 p-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-[#7380b6]/50"
            />
          </Section>

          <Section title="Checklist" right={checklist.length > 0 && <span className="text-xs text-zinc-500">{done}/{checklist.length}</span>}>
            {checklist.length > 0 && (
              <div className="h-1.5 rounded-full bg-zinc-100 mb-3 overflow-hidden">
                <div className="h-full bg-emerald-500 transition-all" style={{ width: `${(done / checklist.length) * 100}%` }} />
              </div>
            )}
            <div className="space-y-1">
              {checklist.map((item, i) => (
                <div key={item.id || i} className="group flex items-center gap-3 px-2 py-1.5 rounded-xl hover:bg-zinc-50">
                  <button
                    type="button"
                    onClick={() => save({ checklist: checklist.map((c, j) => (j === i ? { ...c, done: !c.done } : c)) })}
                    className={`w-5 h-5 rounded-md border flex items-center justify-center ${item.done ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-zinc-300'}`}
                  >
                    {item.done && <Check className="w-3 h-3" />}
                  </button>
                  <span className={`flex-1 text-sm ${item.done ? 'line-through text-zinc-400' : 'text-zinc-900'}`}>{item.text}</span>
                  <button type="button" onClick={() => save({ checklist: checklist.filter((_, j) => j !== i) })} className="opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-rose-600"><X className="w-3.5 h-3.5" /></button>
                </div>
              ))}
            </div>
            <input
              value={newItem}
              onChange={(e) => setNewItem(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newItem.trim()) {
                  save({ checklist: [...checklist, { id: crypto.randomUUID?.() || String(Date.now()), text: newItem.trim(), done: false }] });
                  setNewItem('');
                }
              }}
              placeholder="Add an item and press Enter"
              className="mt-2 w-full h-9 px-3 rounded-xl bg-zinc-50 border border-zinc-200 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
            />
          </Section>

          <Section
            title="Files"
            right={(
              <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading} className="inline-flex items-center gap-1 text-xs text-[#5f6ca3] hover:underline">
                {uploading ? <Loader2 className="w-3 h-3 animate-spin" /> : null} Upload
              </button>
            )}
          >
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                setUploading(true);
                await onUpload(task.id, f);
                setUploading(false);
                e.target.value = '';
              }}
            />
            {(task.attachments || []).length === 0 ? (
              <p className="text-xs text-zinc-400">No files yet.</p>
            ) : (
              <div className="space-y-1.5">
                {task.attachments.map((att) => (
                  <div key={att.id} className="group flex items-center gap-3 px-3 py-2 rounded-xl bg-zinc-50">
                    <a href={attachmentUrl(att)} target="_blank" rel="noreferrer" className="flex-1 text-sm text-zinc-900 truncate hover:underline">{att.name}</a>
                    <span className="text-[11px] text-zinc-400">{Math.max(1, Math.round((att.size || 0) / 1024))} KB</span>
                    <button type="button" onClick={() => onDeleteAttachment(task.id, att.id)} className="opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-rose-600"><X className="w-3.5 h-3.5" /></button>
                  </div>
                ))}
              </div>
            )}
          </Section>

          <Section title="Comments">
            <div className="space-y-3">
              {(task.comments || []).map((c) => {
                const author = people.find((p) => p.id === c.author_id) || { id: c.author_id, name: c.author_name };
                return (
                  <div key={c.id} className="group flex gap-3">
                    <Face user={author} size={30} ring={false} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-baseline gap-2">
                        <span className="text-sm font-medium text-zinc-900">{c.author_name}</span>
                        <span className="text-[11px] text-zinc-400">{new Date(c.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                        {c.author_id === user?.id && (
                          <button type="button" onClick={() => onDeleteComment(task.id, c.id)} className="ml-auto opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>
                        )}
                      </div>
                      <p className="text-sm text-zinc-700 whitespace-pre-wrap break-words">{c.text}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </Section>
        </div>

        <div className="px-6 py-4 border-t border-zinc-100 flex items-center gap-2">
          <Face user={user} size={30} ring={false} />
          <input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={async (e) => {
              if (e.key === 'Enter' && comment.trim()) { await onComment(task.id, comment.trim()); setComment(''); }
            }}
            placeholder="Write a comment…"
            className="flex-1 h-10 px-4 rounded-full bg-zinc-100 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
            data-testid="comment-input"
          />
        </div>
      </motion.aside>
    </>
  );
}

// ─── Board view ──────────────────────────────────────────────────────

function BoardView({ boardId, people, onBack, onBoardChanged }) {
  const { user } = useAuth();
  const [board, setBoard] = useState(null);
  const [columns, setColumns] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [dragId, setDragId] = useState(null);
  const [view, setView] = useState('board');
  const [query, setQuery] = useState('');
  const [mine, setMine] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [addingColumn, setAddingColumn] = useState(false);
  const [columnName, setColumnName] = useState('');

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor));
  const base = `${API}/task-boards/boards/${boardId}`;

  const load = useCallback(async () => {
    try {
      const [b, c, t] = await Promise.all([axios.get(base), axios.get(`${base}/columns`), axios.get(`${base}/tasks`)]);
      setBoard(b.data); setColumns(c.data); setTasks(t.data);
    } catch (e) {
      toast.error('Could not load the board');
    }
  }, [base]);

  useEffect(() => { load(); }, [load]);

  const replaceTask = (t) => setTasks((ts) => ts.map((x) => (x.id === t.id ? t : x)));

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((t) => (!mine || t.assignee_id === user?.id)
      && (!q || t.title.toLowerCase().includes(q) || (t.labels || []).some((l) => l.toLowerCase().includes(q))));
  }, [tasks, query, mine, user?.id]);

  const inColumn = (id) => visible.filter((t) => t.column_id === id).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const addTask = async (columnId, title) => {
    try {
      const { data } = await axios.post(`${base}/tasks`, { title, column_id: columnId });
      setTasks((ts) => [...ts, data]);
    } catch (e) { toast.error('Could not add the task'); }
  };

  const updateTask = async (id, patch, isMove = false) => {
    const before = tasks.find((t) => t.id === id);
    setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    try {
      if (isMove) {
        const order = tasks.filter((t) => t.column_id === patch.column_id).length;
        const { data } = await axios.put(`${base}/tasks/${id}/move`, { column_id: patch.column_id, order });
        replaceTask(data);
      } else {
        const { data } = await axios.put(`${base}/tasks/${id}`, patch);
        replaceTask(data);
      }
    } catch (e) {
      if (before) replaceTask(before);
      toast.error('Could not save the change');
    }
  };

  const deleteTask = async (task) => {
    if (!(await confirmAction({ title: `Delete "${task.title}"?`, description: 'Comments, checklist and files go with it.', confirmLabel: 'Delete', tone: 'danger' }))) return;
    try {
      await axios.delete(`${base}/tasks/${task.id}`);
      setTasks((ts) => ts.filter((t) => t.id !== task.id));
      setOpenId(null);
    } catch (e) { toast.error('Could not delete the task'); }
  };

  const call = async (fn) => { try { replaceTask((await fn()).data); } catch (e) { toast.error('Something went wrong'); } };

  const renameColumn = async (col, name) => {
    setColumns((cs) => cs.map((c) => (c.id === col.id ? { ...c, name } : c)));
    try { await axios.put(`${base}/columns/${col.id}`, { name }); } catch (e) { load(); }
  };
  const colorColumn = async (col, color) => {
    setColumns((cs) => cs.map((c) => (c.id === col.id ? { ...c, color } : c)));
    try { await axios.put(`${base}/columns/${col.id}`, { color }); } catch (e) { load(); }
  };
  const moveColumn = async (col, dir) => {
    const ids = columns.map((c) => c.id);
    const i = ids.indexOf(col.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    setColumns(ids.map((id) => columns.find((c) => c.id === id)));
    try { await axios.put(`${base}/columns/reorder`, { column_ids: ids }); } catch (e) { load(); }
  };
  const deleteColumn = async (col) => {
    const count = tasks.filter((t) => t.column_id === col.id).length;
    const ok = await confirmAction({
      title: `Delete the column "${col.name}"?`,
      description: count ? `Its ${count} task${count === 1 ? '' : 's'} will be deleted too.` : 'It is empty.',
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await axios.delete(`${base}/columns/${col.id}`);
      setColumns((cs) => cs.filter((c) => c.id !== col.id));
      setTasks((ts) => ts.filter((t) => t.column_id !== col.id));
    } catch (e) { toast.error('Could not delete the column'); }
  };
  const addColumn = async () => {
    if (!columnName.trim()) { setAddingColumn(false); return; }
    try {
      const { data } = await axios.post(`${base}/columns`, { name: columnName.trim(), color: COLUMN_COLORS[columns.length % COLUMN_COLORS.length] });
      setColumns((cs) => [...cs, data]);
      setColumnName('');
      setAddingColumn(false);
    } catch (e) { toast.error('Could not add the column'); }
  };

  const onDragEnd = async ({ active, over }) => {
    setDragId(null);
    if (!over || active.id === over.id) return;
    const moving = tasks.find((t) => t.id === active.id);
    if (!moving) return;
    const overTask = tasks.find((t) => t.id === over.id);
    const columnId = overTask ? overTask.column_id : over.id;
    if (!columns.some((c) => c.id === columnId)) return;

    const target = tasks.filter((t) => t.column_id === columnId && t.id !== moving.id).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const index = overTask ? Math.max(0, target.findIndex((t) => t.id === overTask.id)) : target.length;
    target.splice(index, 0, { ...moving, column_id: columnId });
    const orders = Object.fromEntries(target.map((t, i) => [t.id, i]));
    setTasks((ts) => ts.map((t) => (orders[t.id] !== undefined ? { ...t, column_id: columnId, order: orders[t.id] } : t)));
    try {
      await axios.put(`${base}/tasks/${moving.id}/move`, { column_id: columnId, order: index });
    } catch (e) {
      toast.error('Could not move the task');
      load();
    }
  };

  if (!board) return <div className="w-full py-2"><LoadingSkeleton /></div>;

  const members = (board.members || []).map((id) => people.find((p) => p.id === id)).filter(Boolean);
  const doneCol = columns.find((c) => /^done$/i.test(c.name));
  const open = tasks.filter((t) => !doneCol || t.column_id !== doneCol.id).length;
  const openTask = tasks.find((t) => t.id === openId);
  const dragging = tasks.find((t) => t.id === dragId);

  return (
    <div className="flex flex-col h-[calc(100vh-170px)] min-h-[520px]" data-testid="kanban-board">
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <button type="button" onClick={onBack} className="w-10 h-10 rounded-full bg-white clara-soft flex items-center justify-center text-zinc-600 hover:text-zinc-900" aria-label="All boards" data-testid="back-to-boards-btn">
          <ArrowLeft className="w-4 h-4" />
        </button>
        <span className="w-3 h-3 rounded-full" style={{ background: board.color }} />
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-zinc-900 truncate">{board.name}</h1>
          <p className="text-xs text-zinc-500">{open} open · {tasks.length} in total</p>
        </div>
        <button type="button" onClick={() => setSettingsOpen(true)} className="ml-2 flex items-center gap-2 h-9 pl-1.5 pr-3 rounded-full bg-white clara-soft hover:bg-zinc-50" data-testid="manage-members-btn">
          {members.length ? <Faces users={members} size={24} /> : null}
          <span className="text-xs text-zinc-600">{members.length ? 'Members' : 'Add members'}</span>
        </button>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter tasks" className="h-9 w-44 pl-9 pr-3 rounded-full bg-white clara-soft text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none" />
          </div>
          <button type="button" onClick={() => setMine((v) => !v)} className={`h-9 px-4 rounded-full text-sm ${mine ? 'bg-zinc-900 text-white' : 'bg-white clara-soft text-zinc-600 hover:text-zinc-900'}`}>
            My tasks
          </button>
          <div className="flex p-1 rounded-full bg-white clara-soft" data-testid="view-toggle">
            {[['board', 'Board', Columns3], ['calendar', 'Calendar', CalendarDays]].map(([id, label, Icon]) => (
              <button key={id} type="button" onClick={() => setView(id)} className={`h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 ${view === id ? 'bg-[#7380b6] text-white' : 'text-zinc-500 hover:text-zinc-900'}`} data-testid={`${id === 'board' ? 'kanban' : 'calendar'}-view-btn`}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {view === 'calendar' ? (
        <div className="flex-1 overflow-auto bg-white rounded-[28px] clara-soft p-4">
          <TaskCalendarView tasks={visible} columns={columns} onTaskClick={(t) => setOpenId(t.id)} />
        </div>
      ) : (
        <div className="flex-1 overflow-x-auto overflow-y-hidden -mx-2 px-2 pb-2">
          <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={({ active }) => setDragId(active.id)} onDragCancel={() => setDragId(null)} onDragEnd={onDragEnd}>
            <div className="flex gap-4 h-full items-stretch">
              {columns.map((col, i) => (
                <Column
                  key={col.id}
                  column={col}
                  tasks={inColumn(col.id)}
                  people={people}
                  index={i}
                  count={columns.length}
                  onOpen={(t) => setOpenId(t.id)}
                  onAdd={addTask}
                  onRename={renameColumn}
                  onColor={colorColumn}
                  onMove={moveColumn}
                  onDelete={deleteColumn}
                />
              ))}
              <div className="w-[300px] shrink-0">
                {addingColumn ? (
                  <div className="rounded-[24px] bg-white clara-soft p-3">
                    <input
                      autoFocus
                      value={columnName}
                      onChange={(e) => setColumnName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') addColumn(); if (e.key === 'Escape') setAddingColumn(false); }}
                      placeholder="Column name"
                      className="w-full h-10 px-3 rounded-xl bg-zinc-50 border border-zinc-200 text-sm text-zinc-900 focus:outline-none"
                    />
                    <div className="flex justify-end gap-2 mt-2">
                      <button type="button" onClick={() => setAddingColumn(false)} className="h-8 px-3 rounded-full text-xs text-zinc-600 hover:bg-zinc-100">Cancel</button>
                      <button type="button" onClick={addColumn} className="h-8 px-3 rounded-full bg-[#7380b6] text-white text-xs">Add column</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => setAddingColumn(true)} className="w-full h-12 rounded-[20px] border-2 border-dashed border-zinc-200 text-sm text-zinc-500 hover:text-zinc-900 hover:border-zinc-300 inline-flex items-center justify-center gap-2" data-testid="add-column-btn">
                    Add column
                  </button>
                )}
              </div>
            </div>
            <DragOverlay dropAnimation={{ duration: 180 }}>
              {dragging && (
                <div className="bg-white rounded-[18px] p-3.5 border border-zinc-200 shadow-2xl rotate-[2deg] w-[284px]">
                  <CardBody task={dragging} people={people} />
                </div>
              )}
            </DragOverlay>
          </DndContext>
        </div>
      )}

      <AnimatePresence>
        {openTask && (
          <TaskDrawer
            key={openTask.id}
            task={openTask}
            columns={columns}
            people={people}
            onClose={() => setOpenId(null)}
            onUpdate={updateTask}
            onDelete={deleteTask}
            onComment={(id, text) => call(() => axios.post(`${base}/tasks/${id}/comments`, { text }))}
            onDeleteComment={(id, cid) => call(() => axios.delete(`${base}/tasks/${id}/comments/${cid}`))}
            onUpload={(id, file) => {
              const form = new FormData();
              form.append('file', file);
              return call(() => axios.post(`${base}/tasks/${id}/attachments`, form));
            }}
            onDeleteAttachment={(id, aid) => call(() => axios.delete(`${base}/tasks/${id}/attachments/${aid}`))}
          />
        )}
      </AnimatePresence>

      <BoardDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        people={people}
        initial={board}
        onSave={async (data) => {
          try {
            const { data: saved } = await axios.put(base, data);
            setBoard(saved);
            onBoardChanged?.();
            setSettingsOpen(false);
          } catch (e) { toast.error('Could not save the board'); }
        }}
      />
    </div>
  );
}

// ─── Page ────────────────────────────────────────────────────────────

export default function TaskBoardsPage() {
  const { boardId } = useParams();
  const navigate = useNavigate();
  const { mainSite, mainSiteSlug } = useMainSite();
  const people = useSitePeople(mainSite?.id);
  const [boards, setBoards] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!mainSite?.id) return;
    try {
      const { data } = await axios.get(`${API}/task-boards/boards`);
      setBoards(data);
    } catch (e) { /* shown as empty */ } finally { setLoading(false); }
  }, [mainSite?.id]);

  useEffect(() => { load(); }, [load]);

  if (boardId) {
    return (
      <BoardView
        boardId={boardId}
        people={people}
        onBack={() => { navigate(`/${mainSiteSlug}/task-boards`); load(); }}
        onBoardChanged={load}
      />
    );
  }

  return (
    <BoardList
      boards={boards}
      loading={loading}
      people={people}
      onOpen={(id) => navigate(`/${mainSiteSlug}/task-boards/${id}`)}
      onCreate={async (data) => {
        try {
          const { data: board } = await axios.post(`${API}/task-boards/boards`, data);
          setBoards((bs) => [board, ...bs]);
          navigate(`/${mainSiteSlug}/task-boards/${board.id}`);
        } catch (e) { toast.error('Could not create the board'); }
      }}
      onUpdate={async (id, data) => {
        try {
          const { data: board } = await axios.put(`${API}/task-boards/boards/${id}`, data);
          setBoards((bs) => bs.map((b) => (b.id === id ? { ...b, ...board } : b)));
        } catch (e) { toast.error('Could not save the board'); }
      }}
      onDelete={async (board) => {
        const ok = await confirmAction({ title: `Delete "${board.name}"?`, description: 'All its columns and tasks are removed. This cannot be undone.', confirmLabel: 'Delete', tone: 'danger' });
        if (!ok) return;
        try {
          await axios.delete(`${API}/task-boards/boards/${board.id}`);
          setBoards((bs) => bs.filter((b) => b.id !== board.id));
        } catch (e) { toast.error('Could not delete the board'); }
      }}
    />
  );
}
