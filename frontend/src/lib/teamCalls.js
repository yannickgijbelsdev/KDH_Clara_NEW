import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { useAuth } from '../context/AuthContext';
import { soundOn } from './chime';
import { useInbox } from './inbox';
import { canRecord, startCallRecording } from './callRecorder';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const WS_BASE = process.env.REACT_APP_BACKEND_URL?.replace(/^https/, 'wss').replace(/^http/, 'ws');
const FALLBACK_ICE = [{ urls: ['stun:stun.l.google.com:19302'] }];

const TeamCallContext = createContext(null);

export const STATUS_TEXT = {
  in_call: 'is in a call',
  idle: 'is signed in but not active',
  focus: 'is focusing',
  dnd: 'is on Do not disturb',
  away: 'is away',
  offline: 'is not online',
};
const STATUS_SHORT = { in_call: 'in a call', idle: 'not active', focus: 'focusing', dnd: 'Do not disturb', away: 'away', offline: 'offline' };

/** "since 14:20", "since yesterday 18:05" or "since Mon 7 Dec". */
export function sinceLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (days <= 0) return `since ${time}`;
  if (days === 1) return `since yesterday ${time}`;
  if (days < 7) return `since ${d.toLocaleDateString('en-GB', { weekday: 'long' })} ${time}`;
  return `since ${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}`;
}

/** Tell the caller who was not rung and why. */
function explainUnavailable(people = [], { during = false, nobody = false } = {}) {
  if (!people.length) return;
  const first = (p) => (p.name || p.email || 'Your colleague').split(' ')[0];
  if (people.length === 1) {
    const p = people[0];
    const since = sinceLabel(p.since);
    toast.message(`${p.name || 'Your colleague'} ${STATUS_TEXT[p.status] || 'is not available'}${since ? ` ${since}` : ''}`, {
      description: p.status === 'focus'
        ? 'During focus only the people they chose can call. They will see that you tried to call.'
        : nobody || during
          ? 'Calls only ring for colleagues who are Online. They will see that you tried to call.'
          : 'They were not rung. They will see that you tried to call.',
      duration: 7000,
    });
    return;
  }
  toast.message(nobody ? 'Nobody can be called right now' : 'Not everyone was rung', {
    description: `${people.map((p) => `${first(p)} (${STATUS_SHORT[p.status] || 'unavailable'}${p.since ? ` ${sinceLabel(p.since)}` : ''})`).join(', ')}. Calls only ring for colleagues who are Online.`,
    duration: 8000,
  });
}

export async function fetchAvailability(userIds, { withSince = false } = {}) {
  if (!userIds?.length) return withSince ? { status: {}, since: {}, callable: {}, with: {} } : {};
  try {
    const { data } = await axios.get(`${API}/team-calls/availability`, { params: { user_ids: userIds.join(',') } });
    return withSince ? { status: data?.status || {}, since: data?.since || {}, callable: data?.callable || {}, with: data?.with || {} } : (data?.callable || {});
  } catch {
    return withSince ? { status: {}, since: {}, callable: {}, with: {} } : {};
  }
}

// ── Ringing sounds, made on the fly ──────────────────────────────────

let audioCtx;
function tone(freqs, length = 0.9, volume = 0.06) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    freqs.forEach((f, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      const at = now + i * 0.18;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(volume, at + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(at);
      osc.stop(at + length + 0.05);
    });
  } catch { /* blocked until the page has been clicked */ }
}
const ringIncoming = () => tone([784, 988, 1175], 0.7, 0.07);
const ringOutgoing = () => tone([440, 480], 1.2, 0.025);

async function getMedia(video) {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false });
  } catch (e) {
    if (video) {
      toast.message('Camera not available, joining with audio only.');
      return navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    }
    throw e;
  }
}

/**
 * Internal calls with colleagues on the same site. One socket per tab
 * receives ringing and carries the WebRTC handshake; media flows browser to
 * browser (one connection per colleague, up to 8 people).
 */
export function TeamCallProvider({ children }) {
  const { user, token } = useAuth();
  const { status } = useInbox() || {};
  const statusRef = useRef(status);
  statusRef.current = status;
  const userId = user?.id;
  const [call, setCall] = useState(null); // { id, mainSiteId, video, phase, from, siteName, startedAt, threadId }
  const [people, setPeople] = useState({}); // id -> card
  const [joined, setJoined] = useState([]); // ids of others in the call
  const [remote, setRemote] = useState({}); // id -> { stream, state }
  const [local, setLocal] = useState({ stream: null, muted: false, camera: false, sharing: false });
  const [recording, setRecording] = useState(null); // { by: card, mine: bool, since }
  const recorderRef = useRef(null);
  const peopleRef = useRef({});
  const remoteRef = useRef({});
  const joinedRef = useRef([]);

  const ws = useRef(null);
  const ice = useRef(FALLBACK_ICE);
  const ringSeconds = useRef(40);
  const pcs = useRef({}); // id -> RTCPeerConnection
  const pending = useRef({}); // id -> queued ICE candidates
  const localRef = useRef(local);
  const callRef = useRef(call);
  const ringTimer = useRef(null);
  const giveUp = useRef(null);
  const screenTrack = useRef(null);
  localRef.current = local;
  peopleRef.current = people;
  remoteRef.current = remote;
  joinedRef.current = joined;
  callRef.current = call;

  const send = useCallback((msg) => {
    if (ws.current?.readyState === 1) ws.current.send(JSON.stringify(msg));
  }, []);

  // ── Peer connections ───────────────────────────────────────────────

  const updateRemote = useCallback((id, patch) => {
    setRemote((r) => ({ ...r, [id]: { ...(r[id] || {}), ...patch } }));
  }, []);

  const closePeer = useCallback((id) => {
    const pc = pcs.current[id];
    if (pc) { try { pc.close(); } catch { /* ignore */ } }
    delete pcs.current[id];
    delete pending.current[id];
    setRemote((r) => { const next = { ...r }; delete next[id]; return next; });
    setJoined((j) => j.filter((x) => x !== id));
  }, []);

  const outgoingTracks = () => {
    const stream = localRef.current.stream;
    const audio = stream?.getAudioTracks()[0] || null;
    const video = screenTrack.current || stream?.getVideoTracks()[0] || null;
    return { audio, video, stream };
  };

  const makePeer = useCallback((id, callId) => {
    if (pcs.current[id]) return pcs.current[id];
    const pc = new RTCPeerConnection({ iceServers: ice.current });
    pcs.current[id] = pc;
    const stream = new MediaStream();
    updateRemote(id, { stream, state: {} });
    pc.ontrack = (ev) => {
      if (!stream.getTracks().includes(ev.track)) stream.addTrack(ev.track);
      updateRemote(id, { stream, rev: Date.now() });
    };
    pc.onicecandidate = (ev) => {
      if (ev.candidate) send({ type: 'signal', call_id: callId, to: id, data: { candidate: ev.candidate } });
    };
    pc.onconnectionstatechange = () => {
      updateRemote(id, { connection: pc.connectionState });
    };
    return pc;
  }, [send, updateRemote]);

  // The newcomer offers; it sets up one audio and one video slot so the
  // camera or a shared screen can be switched on later without renegotiating.
  const offerTo = useCallback(async (id, callId) => {
    const pc = makePeer(id, callId);
    const { audio, video, stream } = outgoingTracks();
    pc.addTransceiver(audio || 'audio', { direction: 'sendrecv', streams: stream ? [stream] : [] });
    pc.addTransceiver(video || 'video', { direction: 'sendrecv', streams: stream ? [stream] : [] });
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    send({ type: 'signal', call_id: callId, to: id, data: { sdp: pc.localDescription } });
  }, [makePeer, send]);

  const flushCandidates = async (id) => {
    const pc = pcs.current[id];
    const queue = pending.current[id] || [];
    delete pending.current[id];
    for (const c of queue) { try { await pc.addIceCandidate(c); } catch { /* stale */ } }
  };

  const onSignal = useCallback(async (from, callId, data) => {
    if (!callRef.current || callRef.current.id !== callId) return;
    if (data.sdp) {
      const pc = makePeer(from, callId);
      await pc.setRemoteDescription(data.sdp);
      if (data.sdp.type === 'offer') {
        const { audio, video } = outgoingTracks();
        pc.getTransceivers().forEach((t) => {
          const kind = t.receiver.track?.kind;
          if (kind === 'audio' && audio) t.sender.replaceTrack(audio);
          if (kind === 'video' && video) t.sender.replaceTrack(video);
          t.direction = 'sendrecv';
        });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        send({ type: 'signal', call_id: callId, to: from, data: { sdp: pc.localDescription } });
      }
      await flushCandidates(from);
      setJoined((j) => (j.includes(from) ? j : [...j, from]));
      const s = localRef.current;
      send({ type: 'state', call_id: callId, state: { muted: s.muted, camera: s.camera || s.sharing } });
    } else if (data.candidate) {
      const pc = pcs.current[from];
      if (!pc || !pc.remoteDescription) {
        (pending.current[from] = pending.current[from] || []).push(data.candidate);
      } else {
        try { await pc.addIceCandidate(data.candidate); } catch { /* stale */ }
      }
    }
  }, [makePeer, send]);

  // ── Ending ─────────────────────────────────────────────────────────

  const stopRinging = () => {
    clearInterval(ringTimer.current);
    clearTimeout(giveUp.current);
    ringTimer.current = null;
  };

  // Stop our recording (if any) and upload it; it then shows with the call in the chat.
  const finishRecording = useCallback(async (callId) => {
    const rec = recorderRef.current;
    if (!rec) return;
    recorderRef.current = null;
    try {
      const { blob, type, seconds } = await rec.stop();
      if (!blob.size || !callId) return;
      const form = new FormData();
      form.append('file', blob, `call.${type.includes('mp4') ? 'mp4' : type.includes('ogg') ? 'ogg' : 'webm'}`);
      form.append('seconds', String(seconds));
      const t = toast.loading('Saving the recording…');
      try {
        await axios.post(`${API}/team-calls/${callId}/recording`, form);
        toast.success('Recording saved. You find it with the call in the chat.', { id: t });
      } catch (e) {
        toast.error(e.response?.data?.detail || 'Could not save the recording', { id: t });
      }
    } catch { /* recorder already gone */ }
  }, []);

  const teardown = useCallback(() => {
    if (recorderRef.current) finishRecording(callRef.current?.id);
    setRecording(null);
    stopRinging();
    Object.keys(pcs.current).forEach((id) => { try { pcs.current[id].close(); } catch { /* ignore */ } });
    pcs.current = {};
    pending.current = {};
    localRef.current.stream?.getTracks().forEach((t) => t.stop());
    screenTrack.current?.stop();
    screenTrack.current = null;
    setLocal({ stream: null, muted: false, camera: false, sharing: false });
    setRemote({});
    setJoined([]);
    setCall(null);
  }, [finishRecording]);

  // ── Socket ─────────────────────────────────────────────────────────

  const handlers = useRef({});
  handlers.current = {
    incoming: (msg) => {
      if (callRef.current) {
        // Already busy: let the caller know without ringing here.
        send({ type: 'decline', call_id: msg.call.id });
        return;
      }
      setPeople(Object.fromEntries((msg.people || []).map((p) => [p.id, p])));
      setCall({ id: msg.call.id, mainSiteId: msg.call.main_site_id, video: msg.call.video, phase: 'incoming', from: msg.from, siteName: msg.site_name, threadId: msg.call.thread_id });
      if (soundOn() && statusRef.current !== 'dnd') {
        ringIncoming();
        ringTimer.current = setInterval(ringIncoming, 2200);
      }
      giveUp.current = setTimeout(() => {
        if (callRef.current?.phase === 'incoming') teardown();
      }, (ringSeconds.current + 5) * 1000);
    },
    unavailable: (msg) => {
      explainUnavailable(msg.people, { during: !!msg.during_call, nobody: !msg.during_call });
      if (!msg.during_call) teardown();
    },
    started: (msg) => {
      if (msg.skipped?.length) explainUnavailable(msg.skipped);
      setPeople(Object.fromEntries((msg.people || []).map((p) => [p.id, p])));
      setCall((c) => (c ? { ...c, id: msg.call.id, phase: 'outgoing' } : c));
      if (soundOn()) {
        ringOutgoing();
        ringTimer.current = setInterval(ringOutgoing, 3000);
      }
      giveUp.current = setTimeout(() => {
        const c = callRef.current;
        if (c?.phase === 'outgoing') {
          send({ type: 'leave', call_id: c.id, reason: 'timeout' });
          toast.message('No answer');
          teardown();
        }
      }, ringSeconds.current * 1000);
    },
    joined: (msg) => {
      setPeople((p) => ({ ...p, [msg.user.id]: msg.user }));
      setCall((c) => (c && c.id === msg.call_id ? { ...c, phase: 'active', startedAt: c.startedAt || Date.now() } : c));
      stopRinging();
      // The newcomer sends the offer; we just wait for it.
    },
    accepted: async (msg) => {
      setPeople(Object.fromEntries((msg.people || []).map((p) => [p.id, p])));
      setCall((c) => (c ? { ...c, phase: 'active', startedAt: Date.now() } : c));
      for (const id of msg.peers || []) {
        setJoined((j) => (j.includes(id) ? j : [...j, id]));
        try { await offerTo(id, msg.call.id); } catch (e) { console.warn('offer failed', e); }
      }
    },
    signal: (msg) => onSignal(msg.from, msg.call_id, msg.data),
    state: (msg) => updateRemote(msg.user_id, { state: msg.state }),
    people: (msg) => setPeople(Object.fromEntries((msg.people || []).map((p) => [p.id, p]))),
    declined: (msg) => {
      if (callRef.current?.id === msg.call_id) toast.message(`${msg.user?.name || 'A colleague'} declined`);
    },
    left: (msg) => {
      if (callRef.current?.id === msg.call_id) closePeer(msg.user_id);
    },
    answered_elsewhere: (msg) => {
      if (callRef.current?.id === msg.call_id && callRef.current.phase === 'incoming') teardown();
    },
    ended: (msg) => {
      if (callRef.current?.id !== msg.call_id) return;
      if (msg.outcome === 'declined') toast.message('Call declined');
      teardown();
    },
    recording: (msg) => {
      if (callRef.current?.id !== msg.call_id) return;
      const mine = msg.by?.id === userId;
      setRecording(msg.on ? { by: msg.by, mine, since: Date.now() } : null);
      if (!mine) toast.message(msg.on ? `${msg.by?.name || 'A colleague'} is recording this call` : 'Recording stopped');
    },
    gone: () => { toast.message('That call has already ended'); teardown(); },
    error: (msg) => { toast.error(msg.message || 'Call failed'); teardown(); },
  };

  useEffect(() => {
    if (!userId || !token || !WS_BASE) return undefined;
    let stop = false;
    let retry;
    let ping;
    let attempts = 0;
    axios.get(`${API}/team-calls/ice`).then(({ data }) => {
      if (data?.ice_servers?.length) ice.current = data.ice_servers;
      if (data?.ring_seconds) ringSeconds.current = data.ring_seconds;
    }).catch(() => {});
    const connect = () => {
      const sock = new WebSocket(`${WS_BASE}/api/ws/team-calls?token=${encodeURIComponent(token)}`);
      ws.current = sock;
      sock.onopen = () => {
        attempts = 0;
        ping = setInterval(() => sock.readyState === 1 && sock.send('{"type":"ping"}'), 25000);
      };
      sock.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        handlers.current[msg.type]?.(msg);
      };
      sock.onclose = (ev) => {
        clearInterval(ping);
        if (stop || ev.code === 4001) return;
        attempts += 1;
        retry = setTimeout(connect, Math.min(20000, 1000 * 2 ** Math.min(attempts, 4)));
      };
    };
    connect();
    return () => {
      stop = true;
      clearTimeout(retry);
      clearInterval(ping);
      ws.current?.close();
    };
  }, [userId, token]);

  // Leave cleanly when the tab closes.
  useEffect(() => {
    const bye = () => { const c = callRef.current; if (c) send({ type: c.phase === 'incoming' ? 'decline' : 'leave', call_id: c.id }); };
    window.addEventListener('beforeunload', bye);
    return () => window.removeEventListener('beforeunload', bye);
  }, [send]);

  // ── Actions ────────────────────────────────────────────────────────

  const startCall = useCallback(async ({ userIds, video = false, mainSiteId, threadId }) => {
    if (callRef.current) { toast.message('You are already in a call'); return; }
    if (!ws.current || ws.current.readyState !== 1) { toast.error('Calling is not connected yet, try again in a moment.'); return; }
    // Ask first, so nobody gets a microphone prompt for a call that can't ring.
    const callable = await fetchAvailability(userIds);
    const known = Object.keys(callable).length;
    if (known && !userIds.some((id) => callable[id])) {
      send({ type: 'start', main_site_id: mainSiteId, user_ids: userIds, video, thread_id: threadId });
      return;
    }
    let stream;
    try { stream = await getMedia(video); } catch { toast.error('Allow microphone access to make a call.'); return; }
    setLocal({ stream, muted: false, camera: !!stream.getVideoTracks()[0], sharing: false });
    setCall({ id: null, mainSiteId, video, phase: 'outgoing', threadId });
    send({ type: 'start', main_site_id: mainSiteId, user_ids: userIds, video, thread_id: threadId });
  }, [send]);

  const accept = useCallback(async (withVideo) => {
    const c = callRef.current;
    if (!c || c.phase !== 'incoming') return;
    stopRinging();
    const video = withVideo ?? c.video;
    let stream;
    try { stream = await getMedia(video); } catch { toast.error('Allow microphone access to answer.'); return; }
    setLocal({ stream, muted: false, camera: !!stream.getVideoTracks()[0], sharing: false });
    setCall({ ...c, phase: 'connecting' });
    send({ type: 'accept', call_id: c.id });
  }, [send]);

  const decline = useCallback(() => {
    const c = callRef.current;
    if (c) send({ type: 'decline', call_id: c.id });
    teardown();
  }, [send, teardown]);

  const hangup = useCallback(() => {
    const c = callRef.current;
    if (c?.id) send({ type: 'leave', call_id: c.id });
    teardown();
  }, [send, teardown]);

  const pushState = (next) => {
    const c = callRef.current;
    if (c?.id) send({ type: 'state', call_id: c.id, state: { muted: next.muted, camera: next.camera || next.sharing } });
  };

  const replaceVideo = (track) => {
    Object.values(pcs.current).forEach((pc) => {
      pc.getTransceivers().forEach((t) => {
        if (t.receiver.track?.kind === 'video') t.sender.replaceTrack(track);
      });
    });
  };

  const toggleMute = useCallback(() => {
    const s = localRef.current;
    const muted = !s.muted;
    s.stream?.getAudioTracks().forEach((t) => { t.enabled = !muted; });
    const next = { ...s, muted };
    setLocal(next);
    pushState(next);
  }, []);

  const toggleCamera = useCallback(async () => {
    const s = localRef.current;
    if (!s.stream) return;
    let track = s.stream.getVideoTracks()[0];
    if (s.camera && track) {
      track.stop();
      s.stream.removeTrack(track);
      if (!screenTrack.current) replaceVideo(null);
      const next = { ...s, camera: false, stream: new MediaStream(s.stream.getTracks()) };
      setLocal(next);
      pushState(next);
      return;
    }
    try {
      const cam = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
      track = cam.getVideoTracks()[0];
      s.stream.addTrack(track);
      if (!screenTrack.current) replaceVideo(track);
      const next = { ...s, camera: true, stream: new MediaStream(s.stream.getTracks()) };
      setLocal(next);
      pushState(next);
    } catch {
      toast.error('Camera not available');
    }
  }, []);

  const toggleShare = useCallback(async () => {
    const s = localRef.current;
    if (screenTrack.current) {
      screenTrack.current.stop();
      screenTrack.current = null;
      replaceVideo(s.stream?.getVideoTracks()[0] || null);
      const next = { ...s, sharing: false };
      localRef.current = next;
      setLocal(next);
      pushState(next);
      return false;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const track = display.getVideoTracks()[0];
      screenTrack.current = track;
      replaceVideo(track);
      track.onended = () => { if (screenTrack.current === track) toggleShare(); };
      const next = { ...s, sharing: true, screen: display };
      // Set it now, so a recording started right after sharing already includes the screen.
      localRef.current = next;
      setLocal(next);
      pushState(next);
      return true;
    } catch { return false; /* picker closed */ }
  }, []);

  const startRecording = useCallback(() => {
    const c = callRef.current;
    if (!c?.id || c.phase !== 'active' || recorderRef.current || !canRecord()) return;
    try {
      recorderRef.current = startCallRecording({
        video: !!c.video || localRef.current.camera || localRef.current.sharing,
        getParticipants: () => {
          const l = localRef.current;
          const mine = { id: userId, name: peopleRef.current[userId]?.name || 'You', stream: l.sharing ? new MediaStream([...(l.screen?.getVideoTracks() || []), ...(l.stream?.getAudioTracks() || [])]) : l.stream, video: l.camera || l.sharing };
          const others = joinedRef.current.map((id) => {
            const r = remoteRef.current[id] || {};
            return { id, name: peopleRef.current[id]?.name || 'Colleague', stream: r.stream, video: !!r.state?.camera && !!r.stream?.getVideoTracks().length };
          });
          return [...others, mine];
        },
      });
      send({ type: 'record', call_id: c.id, on: true });
      setRecording({ by: peopleRef.current[userId] || { id: userId }, mine: true, since: Date.now() });
    } catch (e) {
      recorderRef.current = null;
      toast.error('Recording is not possible in this browser');
    }
  }, [send, userId]);

  const stopRecording = useCallback(() => {
    const c = callRef.current;
    if (!recorderRef.current) return;
    if (c?.id) send({ type: 'record', call_id: c.id, on: false });
    setRecording(null);
    finishRecording(c?.id);
  }, [send, finishRecording]);

  const invite = useCallback((userIds) => {
    const c = callRef.current;
    if (c?.id && userIds?.length) send({ type: 'invite', call_id: c.id, user_ids: userIds });
  }, [send]);

  const value = useMemo(() => ({
    call, people, joined, remote, local, me: userId, recording, canRecord: canRecord(),
    startCall, accept, decline, hangup, toggleMute, toggleCamera, toggleShare, invite, startRecording, stopRecording,
  }), [call, people, joined, remote, local, userId, recording, startCall, accept, decline, hangup, toggleMute, toggleCamera, toggleShare, invite, startRecording, stopRecording]);

  return createElement(TeamCallContext.Provider, { value }, children);
}

export function useTeamCall() {
  return useContext(TeamCallContext) || {};
}

export async function fetchCallHistory() {
  const { data } = await axios.get(`${API}/team-calls/history`);
  return data?.calls || [];
}
