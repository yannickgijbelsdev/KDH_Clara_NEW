import DOMPurify from 'dompurify';

/** Hosts whose players may be embedded. Anything else is dropped. */
const EMBED_HOSTS = [
  'www.youtube.com', 'youtube.com', 'www.youtube-nocookie.com', 'youtube-nocookie.com',
  'player.vimeo.com',
  'www.dailymotion.com', 'geo.dailymotion.com',
  'player.twitch.tv', 'clips.twitch.tv',
  'open.spotify.com',
  'w.soundcloud.com',
  'www.facebook.com',
  'platform.twitter.com',
  'www.instagram.com',
  'embed.tiktok.com', 'www.tiktok.com',
];

// Clara's own player for live video.
const CLARA = new URL(process.env.REACT_APP_BACKEND_URL || '/', window.location.origin).origin;

function allowedEmbed(src) {
  try {
    const url = new URL(src, window.location.origin);
    if (url.origin === CLARA && url.pathname.startsWith('/api/videos/watch/')) return true;
    return url.protocol === 'https:' && EMBED_HOSTS.includes(url.hostname);
  } catch {
    return false;
  }
}

/** Rich text from the editor or the API: formatting stays, scripts and handlers go. */
export function sanitizeHtml(html) {
  return DOMPurify.sanitize(html || '', { USE_PROFILES: { html: true } });
}

/** Video and social embeds: only iframes from the hosts above survive. */
export function sanitizeEmbed(html) {
  const clean = DOMPurify.sanitize(html || '', {
    USE_PROFILES: { html: true },
    ADD_TAGS: ['iframe'],
    ADD_ATTR: ['allow', 'allowfullscreen', 'frameborder', 'scrolling', 'referrerpolicy', 'loading'],
  });
  const box = document.createElement('div');
  box.innerHTML = clean;
  box.querySelectorAll('iframe').forEach((frame) => {
    if (!allowedEmbed(frame.getAttribute('src') || '')) frame.remove();
  });
  return box.innerHTML;
}

/** Plain text that will be put into HTML. */
export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
