/* eslint-disable */
const API = process.env.REACT_APP_BACKEND_URL;

const PALETTE = ['#7380b6', '#5f8f8b', '#9b7bb5', '#b5806b', '#6b8fb5', '#8a9a5b', '#b56b8a', '#6b7fa3'];

const initialsOf = (name = '') => {
  const parts = String(name).replace(/[^\p{L}\p{N}\s-]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

const colorFor = (seed = '') => {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
};

// Paths like /api/uploads/avatars/... are served by the backend.
const abs = (url) => (typeof url === 'string' && url.startsWith('/api/') ? `${API || ''}${url}` : url);

const svgUri = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** Neutral placeholder: initials on a soft colour, or a plain silhouette without a name. */
export const defaultAvatar = (name, seed) => {
  const initials = initialsOf(name);
  const bg = colorFor(seed || name || '');
  if (!initials) {
    return svgUri(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#8b93ad"/>` +
      `<circle cx="32" cy="25" r="11" fill="#fff" fill-opacity=".9"/><path d="M12 58c2-11 10-17 20-17s18 6 20 17" fill="#fff" fill-opacity=".9"/></svg>`
    );
  }
  return svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${bg}"/>` +
    `<text x="32" y="33" dy=".35em" text-anchor="middle" font-family="Inter,-apple-system,Segoe UI,Arial,sans-serif" font-size="24" font-weight="600" fill="#fff">${initials}</text></svg>`
  );
};

/**
 * Resolves a working avatar URL from any user/avatar data format.
 * Handles: flat avatar_url, avatar.s3_url, avatar.url, avatar.file_key.
 * Without an uploaded photo it returns an initials avatar (always truthy).
 */
export const getAvatarUrl = (userOrAvatar) => {
  if (!userOrAvatar) return defaultAvatar();
  const name = userOrAvatar.name || userOrAvatar.full_name || userOrAvatar.user_name || userOrAvatar.email || '';
  const seed = userOrAvatar.id || userOrAvatar.user_id || userOrAvatar.email || name;

  // The uploaded photo first (stored under `avatar`), then a flat avatar_url.
  const avatar = userOrAvatar.avatar || userOrAvatar;
  if (avatar && typeof avatar === 'object') {
    if (avatar.s3_url) return abs(avatar.s3_url);
    if (avatar.url && !String(avatar.url).includes('koodh-avatar')) return abs(avatar.url);
    if (avatar.file_key) return `${API}/api/uploads/avatars/${avatar.file_key}`;
  }
  if (userOrAvatar.avatar_url && !String(userOrAvatar.avatar_url).includes('koodh-avatar')) return abs(userOrAvatar.avatar_url);
  return defaultAvatar(name.includes('@') ? name.split('@')[0].replace(/[._-]+/g, ' ') : name, seed);
};
