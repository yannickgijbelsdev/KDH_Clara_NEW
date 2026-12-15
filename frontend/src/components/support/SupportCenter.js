import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import LoadingSkeleton from '../../components/shell/LoadingSkeleton';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import { AnimatePresence, motion } from 'framer-motion';
import { toast } from 'sonner';
import {
  ChevronDown,
  ChevronRight,
  Circle,
  FileWarning,
  Globe2,
  Loader2,
  MousePointerClick,
  Paperclip,
  Send,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  describeProblem, environment, getTrail, installTrail, lastProblem, onProblem, startRecordingMark, stopRecordingMark, trackPage,
} from '../../lib/trail';
import { timeAgo } from '../../lib/inbox';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const MAX_SECONDS = 300;
const PENDING_KEY = 'clara-pending-report';

installTrail();

const STATUS = {
  open: { label: 'Open', cls: 'bg-sky-100 text-sky-700' },
  searching: { label: 'Looking into it', cls: 'bg-amber-100 text-amber-800' },
  waiting: { label: 'Waiting for you', cls: 'bg-violet-100 text-violet-700' },
  solved: { label: 'Solved', cls: 'bg-emerald-100 text-emerald-700' },
  closed: { label: 'Closed', cls: 'bg-zinc-100 text-zinc-600' },
};

/** Open the support panel from anywhere: a new report, or one ticket. */
export function openSupport(detail = {}) {
  window.dispatchEvent(new CustomEvent('clara-support', { detail }));
}

/** Used by the crash screen: remember the error, reload, and open a report. */
export function reportAfterReload(error) {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ t: Date.now(), type: 'error', message: String(error?.message || error).slice(0, 300), stack: String(error?.stack || '').slice(0, 1200), crash: true }));
  } catch { /* storage full */ }
}

function pageName(pathname) {
  const parts = pathname.split('/').filter(Boolean);
  const last = parts[1] || parts[0] || 'start';
  return last.replace(/[-_]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

// ── Screen recording ────────────────────────────────────────────────────

function useRecorder() {
  const [state, setState] = useState('idle'); // idle | recording | done
  const [seconds, setSeconds] = useState(0);
  const [blob, setBlob] = useState(null);
  const rec = useRef(null);
  const timer = useRef(null);

  const stop = useCallback(() => {
    if (rec.current && rec.current.state !== 'inactive') rec.current.stop();
  }, []);

  const start = useCallback(async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      toast.error('This browser cannot record the screen');
      return false;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'browser', frameRate: 15 },
        audio: false,
        preferCurrentTab: true,
        selfBrowserSurface: 'include',
        surfaceSwitching: 'exclude',
      });
    } catch {
      return false; // the user closed the share dialog
    }
    const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((t) => window.MediaRecorder?.isTypeSupported?.(t));
    const chunks = [];
    const r = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 1_000_000 });
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      clearInterval(timer.current);
      stopRecordingMark();
      setBlob(new Blob(chunks, { type: (type || 'video/webm').split(';')[0] }));
      setState('done');
    };
    stream.getVideoTracks()[0].addEventListener('ended', () => r.state !== 'inactive' && r.stop());
    rec.current = r;
    r.start(1000);
    startRecordingMark();
    setSeconds(0);
    setBlob(null);
    setState('recording');
    timer.current = setInterval(() => setSeconds((s) => {
      if (s + 1 >= MAX_SECONDS) r.state !== 'inactive' && r.stop();
      return s + 1;
    }), 1000);
    return true;
  }, []);

  const discard = useCallback(() => { setBlob(null); setState('idle'); setSeconds(0); }, []);
  return { state, seconds, blob, start, stop, discard };
}

const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// ── What gets attached ──────────────────────────────────────────────────

function TrailPreview({ trail }) {
  const [open, setOpen] = useState(false);
  const pages = trail.filter((e) => e.type === 'page');
  const api = trail.filter((e) => e.type === 'api');
  const failed = api.filter((e) => e.status >= 400 || e.network);
  const errors = trail.filter((e) => e.type === 'error');
  return (
    <div className="rounded-2xl border border-zinc-200 bg-zinc-50/70">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-2 px-4 py-3 text-left">
        <span className="text-[13px] font-medium text-zinc-800">Technical details</span>
        <span className="text-[11px] text-zinc-500">
          {pages.length} pages · {api.length} requests{failed.length ? ` · ${failed.length} failed` : ''}{errors.length ? ` · ${errors.length} errors` : ''}
        </span>
        <ChevronDown className={`w-4 h-4 ml-auto text-zinc-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="px-4 pb-3">
          <p className="text-[11px] text-zinc-500 mb-2">Only Clara support sees this. No passwords, typed text or file contents are included.</p>
          <div className="max-h-56 overflow-y-auto space-y-1 font-mono text-[11px]">
            {trail.slice(-60).reverse().map((e, i) => <TrailRow key={`${e.t}-${i}`} e={e} />)}
          </div>
        </div>
      )}
    </div>
  );
}

export function TrailRow({ e, base }) {
  const time = new Date(e.t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const bad = e.type === 'error' || (e.type === 'api' && (e.status >= 400 || e.network));
  let icon = <Circle className="w-3 h-3" />;
  let text = '';
  if (e.type === 'page') { icon = <Globe2 className="w-3 h-3" />; text = `${e.path}${e.title ? ` — ${e.title}` : ''}`; }
  else if (e.type === 'api') { text = `${e.method} ${e.url} → ${e.network ? 'no response' : e.status}${e.ms != null ? ` · ${e.ms}ms` : ''}${e.detail ? ` · ${e.detail}` : ''}`; }
  else if (e.type === 'click') { icon = <MousePointerClick className="w-3 h-3" />; text = `clicked “${e.label || e.testid}”`; }
  else if (e.type === 'error') { icon = <FileWarning className="w-3 h-3" />; text = e.message; }
  else if (e.type === 'recording') { icon = <Video className="w-3 h-3" />; text = `screen recording ${e.state === 'start' ? 'started' : 'stopped'}`; }
  return (
    <div className={`flex gap-2 px-2 py-1 rounded-lg ${bad ? 'bg-rose-50 text-rose-700' : 'text-zinc-600'}`}>
      <span className="shrink-0 text-zinc-400 tabular-nums">{base ? `+${Math.max(0, Math.round((e.t - base) / 1000))}s` : time}</span>
      <span className="shrink-0 mt-0.5 opacity-70">{icon}</span>
      <span className="min-w-0 break-words">{text}{e.rec != null ? <span className="ml-1 text-[10px] text-violet-600">@ {mmss(e.rec)} in video</span> : null}</span>
    </div>
  );
}

// ── Panels ──────────────────────────────────────────────────────────────

function NewReport({ problem, recorder, onRecord, onDone, onBack }) {
  const location = useLocation();
  const [subject, setSubject] = useState(() => (problem ? `${problem.crash ? 'Clara crashed' : 'Error'} on ${pageName(location.pathname)}` : ''));
  const [description, setDescription] = useState('');
  const [details, setDetails] = useState(true);
  const [sending, setSending] = useState(false);
  const trail = useMemo(() => getTrail(), [recorder.state]); // eslint-disable-line react-hooks/exhaustive-deps
  const videoUrl = useMemo(() => (recorder.blob ? URL.createObjectURL(recorder.blob) : null), [recorder.blob]);
  useEffect(() => () => videoUrl && URL.revokeObjectURL(videoUrl), [videoUrl]);

  const send = async () => {
    if (!subject.trim()) { toast.error('Give your report a short title'); return; }
    setSending(true);
    try {
      const { data } = await axios.post(`${API}/support-tickets`, {
        subject: subject.trim(),
        description: description.trim() || '(no description)',
        error_message: problem ? describeProblem(problem) + (problem.detail ? ` — ${problem.detail}` : '') : '',
        page_url: window.location.pathname,
        diagnostics: details ? { environment: environment(), problem: problem || null, trail } : null,
      });
      if (recorder.blob) {
        const form = new FormData();
        form.append('file', recorder.blob, `recording.${recorder.blob.type.includes('mp4') ? 'mp4' : 'webm'}`);
        try {
          const up = await axios.post(`${API}/support-tickets/${data.id}/recording`, form);
          await axios.post(`${API}/support-tickets/${data.id}/messages`, { text: `Screen recording (${mmss(recorder.seconds)})`, attachments: [up.data.attachment] });
        } catch (e) {
          toast.error(e.response?.data?.detail || 'The ticket was sent, but the recording could not be uploaded');
        }
      }
      recorder.discard();
      sessionStorage.removeItem(PENDING_KEY);
      toast.success("Thanks — support has your report. You'll get a notification when they reply.");
      onDone(data.id);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not send the report');
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-900">Back</button>
        {problem && (
          <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4" data-testid="support-problem">
            <div className="flex items-center gap-2 text-rose-700 text-[13px] font-semibold">Clara noticed a problem</div>
            <p className="mt-1.5 text-[13px] text-rose-700 font-mono break-words">{describeProblem(problem)}</p>
            {problem.detail && <p className="mt-1 text-xs text-rose-700 break-words">{problem.detail}</p>}
            <p className="mt-1.5 text-[11px] text-rose-600">{timeAgo(new Date(problem.t).toISOString())} ago · added to your report</p>
          </div>
        )}
        <label className="block">
          <span className="text-xs font-medium text-zinc-600">Title</span>
          <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={160} placeholder="E.g. Featured image won't upload" className="mt-1 w-full h-11 px-4 rounded-xl border border-zinc-200 bg-white text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-[#7380b6]/40" data-testid="support-subject" />
        </label>
        <label className="block">
          <span className="text-xs font-medium text-zinc-600">What were you trying to do?</span>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} placeholder="Tell us what you clicked and what you expected to happen." className="mt-1 w-full px-4 py-3 rounded-xl border border-zinc-200 bg-white text-sm text-zinc-900 resize-none focus:outline-none focus:ring-2 focus:ring-[#7380b6]/40" data-testid="support-description" />
        </label>

        {recorder.blob ? (
          <div className="rounded-2xl border border-zinc-200 overflow-hidden">
            <video src={videoUrl} controls className="w-full max-h-48 bg-black" />
            <div className="flex items-center gap-2 px-3 py-2">
              <span className="text-xs text-zinc-700">Recording · {mmss(recorder.seconds)} · {(recorder.blob.size / 1048576).toFixed(1)} MB</span>
              <button type="button" onClick={onRecord} className="ml-auto text-xs text-zinc-600 hover:text-zinc-900 inline-flex items-center gap-1">Again</button>
              <button type="button" onClick={recorder.discard} className="text-xs text-rose-600 hover:text-rose-700 inline-flex items-center gap-1">Remove</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={onRecord} className="w-full rounded-2xl border border-dashed border-[#7380b6]/50 bg-[#7380b6]/5 hover:bg-[#7380b6]/10 px-4 py-4 text-left flex items-center gap-3" data-testid="support-record">
            <span>
              <span className="block text-sm font-medium text-zinc-900">Show us what happens</span>
              <span className="block text-xs text-zinc-500">Record this tab while you repeat the steps (up to 5 minutes)</span>
            </span>
          </button>
        )}

        <label className="flex items-center gap-2 text-[13px] text-zinc-700 cursor-pointer">
          <input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} className="accent-[#7380b6]" />
          Include technical details (pages, requests, errors, browser)
        </label>
        {details && <TrailPreview trail={trail} />}
      </div>
      <div className="px-6 py-4 border-t border-zinc-100">
        <button type="button" onClick={send} disabled={sending} className="w-full h-11 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium inline-flex items-center justify-center gap-2 disabled:opacity-60" data-testid="support-send">
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Send to Clara support
        </button>
      </div>
    </>
  );
}

function TicketView({ id, onBack }) {
  const { user, token } = useAuth();
  const [ticket, setTicket] = useState(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const fileRef = useRef(null);
  const endRef = useRef(null);

  const load = useCallback(async () => {
    try { setTicket((await axios.get(`${API}/support-tickets/${id}`)).data); } catch { toast.error('Ticket not found'); onBack(); }
  }, [id, onBack]);
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, [load]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [ticket?.messages?.length]);

  const send = async (attachments = []) => {
    if (!text.trim() && !attachments.length) return;
    setSending(true);
    try {
      await axios.post(`${API}/support-tickets/${id}/messages`, { text: text.trim() || 'Attachment', attachments });
      setText('');
      load();
    } catch (e) { toast.error(e.response?.data?.detail || 'Could not send'); } finally { setSending(false); }
  };

  const attach = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    try {
      const { data } = await axios.post(`${API}/support-tickets/${id}/messages/attachment`, form);
      await send([data.attachment]);
    } catch (err) { toast.error(err.response?.data?.detail || 'Upload failed'); }
  };

  if (!ticket) return <div className="w-full py-2"><LoadingSkeleton /></div>;
  const st = STATUS[ticket.status] || STATUS.open;
  const fileUrl = (a) => `${process.env.REACT_APP_BACKEND_URL}${a.url}?auth=${encodeURIComponent(token || '')}`;

  return (
    <>
      <div className="px-6 pt-1 pb-3 border-b border-zinc-100">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-900">All tickets</button>
        <div className="mt-2 flex items-start gap-2">
          <h3 className="text-base font-semibold text-zinc-900 flex-1">{ticket.subject}</h3>
          <span className={`shrink-0 h-6 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center ${st.cls}`}>{st.label}</span>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
        {(ticket.messages || []).map((m) => {
          if (m.is_system) return <p key={m.id} className="text-center text-[11px] text-zinc-400">{m.text} · {timeAgo(m.created_at)}</p>;
          const mine = m.sender_id === user?.id;
          return (
            <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 ${mine ? 'bg-[#7380b6] text-white rounded-br-md' : 'bg-zinc-100 text-zinc-900 rounded-bl-md'}`}>
                {!mine && <p className="text-[11px] font-semibold text-[#5f6ca3] mb-0.5">{m.sender_role === 'admin' ? `${m.sender_name} · Clara support` : m.sender_name}</p>}
                <p className="text-[13.5px] whitespace-pre-wrap break-words">{m.text}</p>
                {(m.attachments || []).map((a) => (a.is_recording || (a.content_type || '').startsWith('video/')
                  ? <video key={a.id} src={fileUrl(a)} controls className="mt-2 rounded-xl max-h-48 w-full bg-black" />
                  : (a.content_type || '').startsWith('image/')
                    ? <a key={a.id} href={fileUrl(a)} target="_blank" rel="noreferrer"><img src={fileUrl(a)} alt={a.filename} className="mt-2 rounded-xl max-h-48" /></a>
                    : <a key={a.id} href={fileUrl(a)} target="_blank" rel="noreferrer" className="mt-1 block text-xs underline">{a.filename}</a>))}
                <p className={`mt-1 text-[10px] ${mine ? 'text-white/70' : 'text-zinc-400'}`}>{timeAgo(m.created_at)}</p>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      {ticket.status !== 'closed' && (
        <div className="px-4 py-3 border-t border-zinc-100 flex items-end gap-2">
          <button type="button" onClick={() => fileRef.current?.click()} className="w-10 h-10 rounded-full flex items-center justify-center text-zinc-500 hover:bg-zinc-100 shrink-0" title="Attach an image"><Paperclip className="w-4 h-4" /></button>
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={attach} />
          <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} rows={1} placeholder="Write a reply…" className="flex-1 max-h-32 min-h-[40px] px-4 py-2.5 rounded-2xl bg-zinc-100 text-sm text-zinc-900 resize-none focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#7380b6]/40" />
          <button type="button" onClick={() => send()} disabled={sending || !text.trim()} className="w-10 h-10 rounded-full bg-[#7380b6] text-white flex items-center justify-center shrink-0 disabled:opacity-40"><Send className="w-4 h-4" /></button>
        </div>
      )}
    </>
  );
}

function Home({ onNew, onOpen, onLive }) {
  const { user } = useAuth();
  const [tickets, setTickets] = useState(null);
  const [live, setLive] = useState(false);
  useEffect(() => { axios.get(`${API}/noxdock/status`).then(({ data }) => setLive(!!data.enabled)).catch(() => {}); }, []);
  useEffect(() => {
    axios.get(`${API}/support-tickets`).then(({ data }) => setTickets((data.tickets || []).filter((t) => t.user_id === user?.id))).catch(() => setTickets([]));
  }, [user?.id]);
  const problem = lastProblem();
  const recent = problem && Date.now() - problem.t < 15 * 60000 ? problem : null;
  return (
    <div className="flex-1 overflow-y-auto px-6 py-5">
      <button type="button" onClick={() => onNew(recent)} className="w-full rounded-[22px] bg-[#7380b6] hover:bg-[#5f6ca3] text-white p-5 text-left flex items-center gap-4 transition-colors" data-testid="support-new">
        <span className="flex-1">
          <span className="block text-[15px] font-semibold">Report a problem</span>
          <span className="block text-xs text-white/80">Clara adds what went wrong for you. Takes a minute.</span>
        </span>
        <ChevronRight className="w-5 h-5 opacity-80" />
      </button>
      {live && (
        <button type="button" onClick={onLive} className="mt-3 w-full rounded-[22px] bg-zinc-100 hover:bg-zinc-200/70 p-4 text-left flex items-center gap-4 transition-colors" data-testid="support-live">
          <span className="flex-1">
            <span className="block text-[14px] font-semibold text-zinc-900">Chat or call Koodh Support</span>
            <span className="block text-xs text-zinc-500">Talk to a colleague live — in the browser, no phone needed.</span>
          </span>
          <ChevronRight className="w-5 h-5 text-zinc-400" />
        </button>
      )}
      {recent && (
        <button type="button" onClick={() => onNew(recent)} className="mt-3 w-full rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-left flex items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium text-rose-700">Something just failed</span>
            <span className="block text-[11px] text-rose-700 truncate font-mono">{describeProblem(recent)}</span>
          </span>
          <span className="text-xs font-medium text-rose-700">Report</span>
        </button>
      )}
      <div className="mt-6 text-[11px] font-semibold text-zinc-400">Your tickets</div>
      {tickets === null ? (
        <div className="w-full py-2"><LoadingSkeleton /></div>
      ) : tickets.length === 0 ? (
        <p className="mt-3 text-sm text-zinc-500">No tickets yet. When something doesn't work, tell us here.</p>
      ) : (
        <div className="mt-2 space-y-1">
          {tickets.map((t) => {
            const st = STATUS[t.status] || STATUS.open;
            return (
              <button key={t.id} type="button" onClick={() => onOpen(t.id)} className="w-full flex items-center gap-3 px-3 py-3 rounded-2xl hover:bg-zinc-50 text-left" data-testid={`support-ticket-${t.id}`}>
                <span className={`w-2 h-2 rounded-full shrink-0 ${t.has_unread_user ? 'bg-[#7380b6]' : 'bg-transparent'}`} />
                <span className="min-w-0 flex-1">
                  <span className={`block text-sm truncate ${t.has_unread_user ? 'font-semibold text-zinc-900' : 'text-zinc-800'}`}>{t.subject}</span>
                  <span className="block text-[11px] text-zinc-500">Updated {timeAgo(t.updated_at)} ago</span>
                </span>
                <span className={`shrink-0 h-6 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center ${st.cls}`}>{st.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Live chat and browser calls (Noxdock widget) ────────────────────────

/** Koodh Support's own chat/call window (Noxdock), with a short-lived token from Clara's server. */
function LiveSupport({ onBack }) {
  const frame = useRef(null);
  const [src, setSrc] = useState(null);
  const [origin, setOrigin] = useState('');
  const [failed, setFailed] = useState(false);
  const fetchToken = useCallback(async () => {
    const [st, tk] = await Promise.all([axios.get(`${API}/noxdock/status`), axios.get(`${API}/noxdock/widget-token`, { params: { page_url: window.location.href } })]);
    return { url: st.data.widget_url, token: tk.data.token };
  }, []);
  useEffect(() => {
    fetchToken().then(({ url, token }) => { setOrigin(new URL(url).origin); setSrc(`${url}#token=${encodeURIComponent(token)}`); }).catch(() => setFailed(true));
  }, [fetchToken]);
  useEffect(() => {
    // The widget asks for a fresh token before the old one runs out
    const onMsg = (e) => {
      if (!origin || e.origin !== origin || e.data?.type !== 'noxdock:need-token') return;
      fetchToken().then(({ token }) => frame.current?.contentWindow?.postMessage({ type: 'noxdock:token', token }, origin)).catch(() => {});
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [origin, fetchToken]);
  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-6 pt-3 pb-1"><button type="button" onClick={onBack} className="text-[13px] text-zinc-500 hover:text-zinc-900">← Back</button></div>
      {failed ? <p className="px-6 py-4 text-sm text-zinc-500">Live support is not reachable right now. Report the problem instead — we answer as soon as possible.</p>
        : !src ? <div className="px-6 py-4"><LoadingSkeleton /></div>
          : <iframe ref={frame} title="Koodh Support" src={src} allow="microphone; autoplay" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" referrerPolicy="no-referrer" className="flex-1 w-full border-0" data-testid="support-live-frame" />}
    </div>
  );
}

// ── Top bar button, global layer and route ──────────────────────────────

export function SupportButton({ className = '' }) {
  const { user } = useAuth();
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!user) return undefined;
    const load = () => axios.get(`${API}/support-tickets/counts`).then(({ data }) => setUnread(user.is_network_admin || user.is_system_admin ? 0 : data.unread || 0)).catch(() => {});
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [user]);
  return (
    <button
      type="button"
      onClick={() => openSupport()}
      className={`relative h-12 pl-3.5 pr-4 rounded-full bg-white clara-soft flex items-center gap-2 text-sm font-medium text-zinc-700 hover:scale-[1.03] transition-transform ${className}`}
      data-testid="support-button"
      title="Help and support"
    >
      <span className="hidden md:inline">Help</span>
      {unread > 0 && <span className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-[#7380b6] ring-2 ring-white" />}
    </button>
  );
}

export function SupportRoute() {
  const { ticketId } = useParams();
  const navigate = useNavigate();
  useEffect(() => {
    openSupport({ ticketId });
    const back = [...getTrail()].reverse().find((e) => e.type === 'page' && !e.path.startsWith('/support'));
    navigate(back?.path?.replace(/\?.*$/, '') || '/', { replace: true });
  }, [ticketId, navigate]);
  return null;
}

export function SupportLayer() {
  const { user } = useAuth();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState({ name: 'home' });
  const recorder = useRecorder();
  const lastNudge = useRef(0);

  useEffect(() => { trackPage(location.pathname + location.search, document.title); }, [location.pathname, location.search]);

  useEffect(() => {
    const onOpen = (e) => {
      const d = e.detail || {};
      if (d.ticketId) setView({ name: 'ticket', id: d.ticketId });
      else if (d.problem !== undefined) setView({ name: 'new', problem: d.problem });
      else setView({ name: 'home' });
      setOpen(true);
    };
    window.addEventListener('clara-support', onOpen);
    return () => window.removeEventListener('clara-support', onOpen);
  }, []);

  // After a crash the page reloads; pick the report up where it left off.
  useEffect(() => {
    if (!user) return;
    try {
      const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null');
      if (pending && Date.now() - pending.t < 10 * 60000) { setView({ name: 'new', problem: pending }); setOpen(true); }
    } catch { /* ignore */ }
  }, [user]);

  // When something breaks, make reporting it one click away.
  useEffect(() => onProblem((ev) => {
    if (!user || open || Date.now() - lastNudge.current < 60000) return;
    lastNudge.current = Date.now();
    toast.error(ev.type === 'api' ? "Clara couldn't finish that" : 'Something went wrong on this page', {
      description: 'Send it to support with the details already filled in.',
      duration: 9000,
      action: { label: 'Report', onClick: () => openSupport({ problem: ev }) },
    });
  }), [user, open]);

  const record = async () => {
    setOpen(false);
    const ok = await recorder.start();
    if (!ok) setOpen(true);
  };

  useEffect(() => {
    if (recorder.state === 'done') { setView((v) => (v.name === 'new' ? v : { name: 'new', problem: lastProblem() || null })); setOpen(true); }
  }, [recorder.state]);

  if (!user) return null;

  return createPortal(
    <>
      <AnimatePresence>
        {open && (
          <>
            <motion.div className="fixed inset-0 z-[160] bg-black/20" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setOpen(false)} />
            <motion.aside
              initial={{ x: 40, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 40, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 380, damping: 34 }}
              className="fixed z-[161] top-3 bottom-3 right-3 w-[calc(100vw-24px)] sm:w-[460px] bg-white rounded-[28px] clara-soft shadow-[0_30px_80px_rgba(16,24,40,0.25)] flex flex-col overflow-hidden"
              data-testid="support-panel"
              data-trail-ignore
            >
              <div className="flex items-center gap-3 px-6 pt-5 pb-3">
                <div className="flex-1">
                  <h2 className="text-base font-semibold text-zinc-900">Clara support</h2>
                  <p className="text-[11px] text-zinc-500">We usually reply within one working day</p>
                </div>
                <button type="button" onClick={() => setOpen(false)} className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-500 hover:bg-zinc-100" aria-label="Close"><X className="w-4 h-4" /></button>
              </div>
              {view.name === 'home' && <Home onNew={(problem) => setView({ name: 'new', problem })} onOpen={(id) => setView({ name: 'ticket', id })} onLive={() => setView({ name: 'live' })} />}
              {view.name === 'live' && <LiveSupport onBack={() => setView({ name: 'home' })} />}
              {view.name === 'new' && <NewReport problem={view.problem} recorder={recorder} onRecord={record} onBack={() => setView({ name: 'home' })} onDone={(id) => setView({ name: 'ticket', id })} />}
              {view.name === 'ticket' && <TicketView id={view.id} onBack={() => setView({ name: 'home' })} />}
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {recorder.state === 'recording' && (
          <motion.div
            initial={{ x: '-50%', y: 30, opacity: 0 }}
            animate={{ x: '-50%', y: 0, opacity: 1 }}
            exit={{ x: '-50%', y: 30, opacity: 0 }}
            className="fixed z-[170] bottom-6 left-1/2 flex items-center gap-3 pl-4 pr-2 py-2 rounded-full bg-zinc-900 text-white shadow-2xl"
            data-testid="recording-bar"
            data-trail-ignore
          >
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
            <span className="text-sm font-medium tabular-nums">{mmss(recorder.seconds)}</span>
            <span className="text-xs text-white/60 hidden sm:inline">Recording — repeat the steps that go wrong</span>
            <button type="button" onClick={recorder.stop} className="h-9 px-4 rounded-full bg-white text-zinc-900 text-sm font-medium inline-flex items-center gap-1.5" data-testid="recording-stop">
              Stop
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </>,
    document.body,
  );
}

