/** First frame of a video file as a JPEG (used as the cover photo of a
 *  looping featured video, so sites without video still get an image). */
export function videoPosterFrame(file, at = 0.1) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = url;
    const done = (blob) => { URL.revokeObjectURL(url); resolve(blob); };
    const timer = setTimeout(() => done(null), 15000);
    v.addEventListener('error', () => { clearTimeout(timer); done(null); });
    v.addEventListener('loadeddata', () => {
      v.currentTime = Math.min(at, (v.duration || 1) / 2);
    }, { once: true });
    v.addEventListener('seeked', () => {
      try {
        const w = v.videoWidth || 1280;
        const h = v.videoHeight || 720;
        const scale = Math.min(1, 1920 / w);
        const c = document.createElement('canvas');
        c.width = Math.round(w * scale);
        c.height = Math.round(h * scale);
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        c.toBlob((b) => { clearTimeout(timer); done(b); }, 'image/jpeg', 0.86);
      } catch {
        clearTimeout(timer);
        done(null);
      }
    }, { once: true });
  });
}
