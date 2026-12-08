/*
 * Records a call in the browser: every voice mixed into one track and, for
 * video calls, everyone's picture drawn side by side on a canvas.
 * Participants come and go, so `getParticipants` is asked again every second.
 */

const pickType = (video) => {
  const options = video
    ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
    : ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg', 'audio/mp4'];
  return options.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
};

const initials = (name = '') => String(name).trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

export function canRecord() {
  return typeof window !== 'undefined' && !!window.MediaRecorder && !!(window.AudioContext || window.webkitAudioContext);
}

/**
 * getParticipants(): [{ id, name, stream, video }]  (video: show their camera)
 * Returns { stop(): Promise<{ blob, type, seconds }> }
 */
export function startCallRecording({ video, getParticipants }) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const audioCtx = new AC();
  const mix = audioCtx.createMediaStreamDestination();
  const connected = new Map(); // track id -> source node
  const videos = new Map(); // participant id -> <video>
  let canvas;
  let ctx2d;
  let drawTimer;

  const sync = () => {
    const people = getParticipants();
    people.forEach((p) => {
      p.stream?.getAudioTracks().forEach((t) => {
        if (connected.has(t.id) || t.readyState === 'ended') return;
        try {
          const node = audioCtx.createMediaStreamSource(new MediaStream([t]));
          node.connect(mix);
          connected.set(t.id, node);
        } catch { /* track not usable */ }
      });
      if (video) {
        let el = videos.get(p.id);
        if (!el) {
          el = document.createElement('video');
          el.muted = true;
          el.playsInline = true;
          videos.set(p.id, el);
        }
        if (p.stream && el.srcObject !== p.stream) {
          el.srcObject = p.stream;
          el.play().catch(() => {});
        }
      }
    });
    return people;
  };

  let people = sync();
  const syncTimer = setInterval(() => { people = sync(); }, 1000);

  let out;
  if (video) {
    canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    ctx2d = canvas.getContext('2d');
    const draw = () => {
      const list = people;
      const n = Math.max(1, list.length);
      const cols = n <= 1 ? 1 : n <= 4 ? 2 : 3;
      const rows = Math.ceil(n / cols);
      const w = canvas.width / cols;
      const h = canvas.height / rows;
      ctx2d.fillStyle = '#09090b';
      ctx2d.fillRect(0, 0, canvas.width, canvas.height);
      list.forEach((p, i) => {
        const x = (i % cols) * w;
        const y = Math.floor(i / cols) * h;
        const el = videos.get(p.id);
        const live = p.video && el && el.readyState >= 2 && el.videoWidth;
        if (live) {
          // cover-fit
          const scale = Math.max(w / el.videoWidth, h / el.videoHeight);
          const dw = el.videoWidth * scale;
          const dh = el.videoHeight * scale;
          ctx2d.save();
          ctx2d.beginPath();
          ctx2d.rect(x + 4, y + 4, w - 8, h - 8);
          ctx2d.clip();
          ctx2d.drawImage(el, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
          ctx2d.restore();
        } else {
          ctx2d.fillStyle = '#27272a';
          ctx2d.fillRect(x + 4, y + 4, w - 8, h - 8);
          ctx2d.fillStyle = '#a5b0d8';
          ctx2d.font = `600 ${Math.round(h / 5)}px system-ui, sans-serif`;
          ctx2d.textAlign = 'center';
          ctx2d.textBaseline = 'middle';
          ctx2d.fillText(initials(p.name), x + w / 2, y + h / 2);
        }
        ctx2d.fillStyle = 'rgba(0,0,0,0.5)';
        ctx2d.fillRect(x + 12, y + h - 44, Math.min(w - 24, 260), 30);
        ctx2d.fillStyle = '#fff';
        ctx2d.font = '500 16px system-ui, sans-serif';
        ctx2d.textAlign = 'left';
        ctx2d.textBaseline = 'middle';
        ctx2d.fillText(p.name || '', x + 22, y + h - 29, Math.min(w - 44, 240));
      });
    };
    drawTimer = setInterval(draw, 1000 / 20);
    out = new MediaStream([...canvas.captureStream(20).getVideoTracks(), ...mix.stream.getAudioTracks()]);
  } else {
    out = mix.stream;
  }

  const type = pickType(video);
  const recorder = new MediaRecorder(out, type ? { mimeType: type } : undefined);
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const startedAt = Date.now();
  recorder.start(1000);

  const cleanup = () => {
    clearInterval(syncTimer);
    clearInterval(drawTimer);
    videos.forEach((el) => { el.srcObject = null; });
    try { audioCtx.close(); } catch { /* ignore */ }
  };

  return {
    startedAt,
    stop: () => new Promise((resolve) => {
      const finish = () => {
        cleanup();
        const mime = (recorder.mimeType || type || (video ? 'video/webm' : 'audio/webm')).split(';')[0];
        resolve({ blob: new Blob(chunks, { type: mime }), type: mime, seconds: Math.round((Date.now() - startedAt) / 1000) });
      };
      if (recorder.state === 'inactive') { finish(); return; }
      recorder.onstop = finish;
      try { recorder.stop(); } catch { finish(); }
    }),
  };
}
