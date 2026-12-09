import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { AnimatePresence, motion } from 'framer-motion';
import { Circle, Maximize2, Mic, MicOff, Minimize2, MonitorUp, Phone, PhoneOff, Square, UserPlus, Video, VideoOff } from 'lucide-react';
import { useTeamCall } from '../../lib/teamCalls';
import { getAvatarUrl } from '../../utils/avatar';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const initials = (name = '') => String(name).trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

function Face({ person, size = 64 }) {
  const src = person && (person.avatar_url || person.avatar) ? getAvatarUrl(person) : null;
  return src ? (
    <img src={src} alt="" className="rounded-full object-cover bg-zinc-200" style={{ width: size, height: size }} />
  ) : (
    <span className="rounded-full bg-[#7380b6]/15 text-[#5f6ca3] font-semibold flex items-center justify-center" style={{ width: size, height: size, fontSize: size * 0.36 }}>
      {initials(person?.name)}
    </span>
  );
}

/** 0..1 loudness of a stream, sampled ten times a second. */
function useLevel(stream, enabled = true) {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!stream || !enabled || !stream.getAudioTracks().length) { setLevel(0); return undefined; }
    let ctx;
    let timer;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      timer = setInterval(() => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        setLevel(Math.min(1, sum / data.length / 60));
      }, 100);
    } catch { /* no audio context */ }
    return () => { clearInterval(timer); try { ctx?.close(); } catch { /* ignore */ } };
  }, [stream, enabled]);
  return level;
}

function Tile({ person, stream, showVideo, muted, isMe, big, mirror }) {
  const videoRef = useRef(null);
  const audioRef = useRef(null);
  const level = useLevel(stream, !muted);
  useEffect(() => {
    if (videoRef.current && stream) videoRef.current.srcObject = stream;
  }, [stream, showVideo]);
  useEffect(() => {
    if (!isMe && audioRef.current && stream) audioRef.current.srcObject = stream;
  }, [stream, isMe]);
  const speaking = level > 0.12;
  return (
    <div className={`relative rounded-[20px] overflow-hidden bg-zinc-900 flex items-center justify-center ${big ? 'min-h-[220px]' : 'min-h-[132px]'}`}>
      {showVideo ? (
        <video ref={videoRef} autoPlay playsInline muted className={`absolute inset-0 w-full h-full object-cover ${mirror ? 'scale-x-[-1]' : ''}`} />
      ) : (
        <div className="relative flex items-center justify-center">
          <motion.span
            className="absolute rounded-full bg-[#7380b6]/40"
            animate={{ scale: 1 + level * 0.9, opacity: speaking ? 0.9 : 0 }}
            transition={{ duration: 0.12 }}
            style={{ width: big ? 96 : 64, height: big ? 96 : 64 }}
          />
          <Face person={person} size={big ? 96 : 64} />
        </div>
      )}
      {!isMe && <audio ref={audioRef} autoPlay />}
      <div className="absolute left-2.5 bottom-2.5 flex items-center gap-1.5 h-7 pl-2.5 pr-2 rounded-full bg-black/45 backdrop-blur text-white text-[12px] font-medium">
        <span className={`w-1.5 h-1.5 rounded-full transition-colors ${speaking ? 'bg-emerald-400' : 'bg-white/40'}`} />
        {isMe ? 'You' : (person?.name || 'Colleague')}
        {muted && <MicOff className="w-3.5 h-3.5 text-rose-300" />}
      </div>
      {speaking && showVideo && <span className="absolute inset-0 rounded-[20px] ring-2 ring-emerald-400/80 pointer-events-none" />}
    </div>
  );
}

function Duration({ since }) {
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(id); }, []);
  if (!since) return null;
  const s = Math.floor((Date.now() - since) / 1000);
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return <span className="tabular-nums">{Math.floor(s / 3600) ? `${Math.floor(s / 3600)}:` : ''}{mm}:{ss}</span>;
}

function ControlButton({ on = true, danger, label, onClick, children, testId }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`w-11 h-11 rounded-full flex items-center justify-center transition-[background-color,transform] active:scale-95 ${danger ? 'bg-rose-500 hover:bg-rose-600 text-white' : on ? 'bg-white/10 hover:bg-white/20 text-white' : 'bg-white text-zinc-900'}`}
      data-testid={testId}
    >
      {children}
    </button>
  );
}

/** Sharing your screen: share it, or share it and record the call. */
function ShareChoice({ onShare, onClose }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <motion.div initial={{ opacity: 0, y: 8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.97 }}
      className="absolute bottom-14 left-1/2 -translate-x-1/2 w-72 rounded-2xl bg-zinc-900 border border-white/10 shadow-2xl p-2 z-10 text-left"
      role="dialog" aria-label="Share your screen" data-testid="team-call-share-choice">
      <div className="px-2.5 pt-1.5 pb-2 text-[12px] text-zinc-400">Share your screen</div>
      <button type="button" onClick={() => onShare(false)} data-testid="team-call-share-only"
        className="w-full rounded-xl px-3 py-2.5 hover:bg-white/10 text-left">
        <span className="block text-sm font-medium text-white">Share only</span>
        <span className="block text-[11.5px] text-zinc-400">Nothing is recorded.</span>
      </button>
      <button type="button" onClick={() => onShare(true)} data-testid="team-call-share-record"
        className="w-full rounded-xl px-3 py-2.5 hover:bg-white/10 text-left">
        <span className="flex items-center gap-2 text-sm font-medium text-white"><span className="w-2 h-2 rounded-full bg-rose-500" />Share and record</span>
        <span className="block text-[11.5px] text-zinc-400">Records your screen and everyone's voices. Everyone in the call sees that it's being recorded.</span>
      </button>
    </motion.div>
  );
}

function AddPeople({ call, people, onInvite, onClose }) {
  const [members, setMembers] = useState(null);
  useEffect(() => {
    axios.get(`${API}/chat/members`, { headers: { 'X-Main-Site-ID': call.mainSiteId } })
      .then(({ data }) => setMembers(Array.isArray(data) ? data : []))
      .catch(() => setMembers([]));
  }, [call.mainSiteId]);
  const free = (members || []).filter((m) => !people[m.id]);
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}
      className="absolute bottom-[76px] right-4 w-64 max-h-72 overflow-y-auto rounded-2xl bg-white text-zinc-900 shadow-2xl p-1.5 z-10">
      <p className="px-2.5 py-1.5 text-[12px] font-medium text-zinc-500">Add to call</p>
      {members === null && <p className="px-2.5 py-2 text-sm text-zinc-400">Loading…</p>}
      {members && !free.length && <p className="px-2.5 py-2 text-sm text-zinc-400">Everyone is already here.</p>}
      {free.map((m) => (
        <button key={m.id} type="button" onClick={() => { onInvite([m.id]); onClose(); }} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-zinc-100 text-left">
          <Face person={m} size={28} />
          <span className="text-sm truncate">{m.name || m.email}</span>
        </button>
      ))}
    </motion.div>
  );
}

/** Incoming-call card plus the floating call window. Mounted once for the whole app. */
export default function TeamCallLayer() {
  const { call, people, joined, remote, local, me, accept, decline, hangup, toggleMute, toggleCamera, toggleShare, invite, recording, canRecord, startRecording, stopRecording } = useTeamCall();
  const [big, setBig] = useState(false);
  const [adding, setAdding] = useState(false);
  const [shareChoice, setShareChoice] = useState(false);
  useEffect(() => { if (!call) { setBig(false); setAdding(false); } }, [call]);

  const others = Object.values(people || {}).filter((p) => p.id !== me);
  const title = call?.phase === 'incoming'
    ? call.from?.name
    : others.length === 1 ? others[0].name : `${others.length} colleagues`;

  return (
    <AnimatePresence>
      {call?.phase === 'incoming' && (
        <motion.div
          key="incoming"
          initial={{ opacity: 0, y: -24, x: '-50%', scale: 0.96 }}
          animate={{ opacity: 1, y: 0, x: '-50%', scale: 1 }}
          exit={{ opacity: 0, y: -16, x: '-50%' }}
          transition={{ type: 'spring', stiffness: 380, damping: 30 }}
          className="fixed top-4 left-1/2 z-[2500] w-[min(420px,calc(100vw-24px))] rounded-[28px] bg-zinc-900 text-white shadow-[0_24px_60px_rgba(0,0,0,0.35)] p-4 flex items-center gap-4"
          data-testid="team-call-incoming"
        >
          <div className="relative shrink-0">
            {[0, 1].map((i) => (
              <motion.span key={i} className="absolute inset-0 rounded-full border-2 border-emerald-400"
                animate={{ scale: [1, 1.7], opacity: [0.7, 0] }} transition={{ duration: 1.6, repeat: Infinity, delay: i * 0.8, ease: 'easeOut' }} />
            ))}
            <Face person={call.from} size={52} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold truncate">{call.from?.name || 'A colleague'}</p>
            <p className="text-[12px] text-white/60 truncate">
              {call.video ? 'Video call' : 'Audio call'}{call.siteName ? ` · ${call.siteName}` : ''}
              {others.length > 1 ? ` · with ${others.length - 1} more` : ''}
            </p>
          </div>
          <button type="button" onClick={decline} className="w-11 h-11 rounded-full bg-rose-500 hover:bg-rose-600 flex items-center justify-center" aria-label="Decline" data-testid="team-call-decline">
            <PhoneOff className="w-5 h-5" />
          </button>
          {call.video && (
            <button type="button" onClick={() => accept(false)} className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center" aria-label="Answer with audio only" title="Answer with audio only">
              <Phone className="w-5 h-5" />
            </button>
          )}
          <motion.button
            type="button"
            onClick={() => accept()}
            className="w-11 h-11 rounded-full bg-emerald-500 hover:bg-emerald-600 flex items-center justify-center"
            aria-label="Answer"
            animate={{ rotate: [0, -12, 12, -8, 8, 0] }}
            transition={{ duration: 0.9, repeat: Infinity, repeatDelay: 1.2 }}
            data-testid="team-call-accept"
          >
            {call.video ? <Video className="w-5 h-5" /> : <Phone className="w-5 h-5" />}
          </motion.button>
        </motion.div>
      )}

      {call && call.phase !== 'incoming' && (
        <motion.div
          key="window"
          layout
          initial={{ opacity: 0, y: 24, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 24, scale: 0.96 }}
          transition={{ type: 'spring', stiffness: 320, damping: 32 }}
          className={`fixed z-[2400] rounded-[30px] bg-zinc-950 text-white shadow-[0_30px_80px_rgba(0,0,0,0.45)] flex flex-col ${big ? 'inset-4 sm:inset-8' : 'right-4 bottom-4 w-[min(400px,calc(100vw-32px))]'}`}
          data-testid="team-call-window"
        >
          <div className="flex items-center gap-3 px-5 pt-4 pb-3">
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold truncate">{title}</p>
              <p className="text-[12px] text-white/55">
                {call.phase === 'outgoing' && <motion.span animate={{ opacity: [1, 0.4, 1] }} transition={{ duration: 1.6, repeat: Infinity }}>Ringing…</motion.span>}
                {call.phase === 'connecting' && 'Connecting…'}
                {call.phase === 'active' && <Duration since={call.startedAt} />}
              </p>
            </div>
            {recording && (
              <span className="shrink-0 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-rose-500/15 text-rose-300 text-[11px] font-semibold" title={recording.mine ? 'You are recording this call' : `${recording.by?.name || 'A colleague'} is recording this call`} data-testid="team-call-rec">
                <motion.span className="w-2 h-2 rounded-full bg-rose-500" animate={{ opacity: [1, 0.3, 1] }} transition={{ duration: 1.4, repeat: Infinity }} />
                REC{!recording.mine && recording.by?.name ? ` · ${recording.by.name.split(' ')[0]}` : ''}
              </span>
            )}
            <button type="button" onClick={() => setBig((b) => !b)} className="w-9 h-9 rounded-full hover:bg-white/10 flex items-center justify-center text-white/70" aria-label={big ? 'Smaller' : 'Bigger'}>
              {big ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>

          <div className={`px-3 grid gap-2 ${big ? 'flex-1 content-center' : ''} ${(joined.length + 1) > 2 ? 'grid-cols-2' : big ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
            {call.phase === 'outgoing' && !joined.length ? (
              <div className="flex flex-col items-center justify-center py-8 gap-4 sm:col-span-2">
                <div className="flex -space-x-3">
                  {others.slice(0, 4).map((p, i) => (
                    <motion.div key={p.id} animate={{ y: [0, -5, 0] }} transition={{ duration: 1.4, repeat: Infinity, delay: i * 0.15 }} className="ring-4 ring-zinc-950 rounded-full">
                      <Face person={p} size={56} />
                    </motion.div>
                  ))}
                </div>
                <p className="text-sm text-white/60">Calling {others.map((p) => (p.name || '').split(' ')[0]).filter(Boolean).slice(0, 3).join(', ')}</p>
              </div>
            ) : (
              <>
                {joined.map((id) => {
                  const r = remote[id] || {};
                  const hasVideo = !!r.state?.camera && !!r.stream?.getVideoTracks().length;
                  return <Tile key={id} person={people[id]} stream={r.stream} showVideo={hasVideo} muted={r.state?.muted} big={big} />;
                })}
                <Tile isMe person={people[me]} stream={local.stream && (local.sharing ? local.screen : local.stream)} showVideo={local.camera || local.sharing} muted={local.muted} big={big} mirror={!local.sharing} />
              </>
            )}
          </div>

          <div className="relative flex items-center justify-center gap-2.5 px-4 py-4">
            <ControlButton on={!local.muted} label={local.muted ? 'Unmute' : 'Mute'} onClick={toggleMute} testId="team-call-mute">
              {local.muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </ControlButton>
            <ControlButton on={local.camera} label={local.camera ? 'Camera off' : 'Camera on'} onClick={toggleCamera} testId="team-call-camera">
              {local.camera ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
            </ControlButton>
            {navigator.mediaDevices?.getDisplayMedia && (
              <div className="relative">
                <ControlButton on={!local.sharing} label={local.sharing ? 'Stop sharing' : 'Share screen'} testId="team-call-share"
                  onClick={() => {
                    // Offer to record too, unless that's not possible or already happening.
                    if (!local.sharing && call.id && call.phase === 'active' && canRecord && !recording) setShareChoice((v) => !v);
                    else toggleShare();
                  }}>
                  <MonitorUp className="w-5 h-5" />
                </ControlButton>
                <AnimatePresence>
                  {shareChoice && (
                    <ShareChoice onClose={() => setShareChoice(false)}
                      onShare={async (record) => {
                        setShareChoice(false);
                        const started = await toggleShare();
                        if (started && record) startRecording();
                      }} />
                  )}
                </AnimatePresence>
              </div>
            )}
            {call.id && call.phase === 'active' && canRecord && (!recording || recording.mine) && (
              <ControlButton on={!recording} label={recording ? 'Stop recording' : 'Record this call (everyone sees it)'} onClick={recording ? stopRecording : startRecording} testId="team-call-record">
                {recording ? <Square className="w-4 h-4 text-rose-600" fill="currentColor" /> : <Circle className="w-5 h-5 text-rose-400" fill="currentColor" />}
              </ControlButton>
            )}
            {call.id && call.phase !== 'outgoing' && (
              <ControlButton label="Add someone" onClick={() => setAdding((a) => !a)}>
                <UserPlus className="w-5 h-5" />
              </ControlButton>
            )}
            <ControlButton danger label="Hang up" onClick={hangup} testId="team-call-hangup">
              <PhoneOff className="w-5 h-5" />
            </ControlButton>
            <AnimatePresence>
              {adding && <AddPeople call={call} people={people} onInvite={invite} onClose={() => setAdding(false)} />}
            </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
