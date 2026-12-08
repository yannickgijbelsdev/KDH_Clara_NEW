// A short two-note chime, made on the fly so there is no audio file to ship.
let ctx;

export function soundOn() {
  try { return localStorage.getItem('clara-notify-sound') !== 'off'; } catch { return true; }
}

export function setSound(on) {
  try { localStorage.setItem('clara-notify-sound', on ? 'on' : 'off'); } catch { /* ignore */ }
}

export function playChime({ soft = false } = {}) {
  if (!soundOn()) return;
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    const now = ctx.currentTime;
    const notes = soft ? [[659.25, 0]] : [[880, 0], [1318.5, 0.11]];
    notes.forEach(([freq, at]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, now + at);
      gain.gain.linearRampToValueAtTime(soft ? 0.05 : 0.08, now + at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.35);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + at);
      osc.stop(now + at + 0.4);
    });
  } catch { /* audio blocked until the user interacts with the page */ }
}
