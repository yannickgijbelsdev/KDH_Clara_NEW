import { getAvatarUrl } from '../../utils/avatar';
import { others } from './chatShared';

export function Avatar({ user, size = 36, ring = false, className = '' }) {
  return (
    <img
      src={getAvatarUrl(user)}
      alt={user?.name || ''}
      title={user?.name || ''}
      className={`rounded-full object-cover bg-zinc-100 shrink-0 ${ring ? 'ring-2 ring-white' : ''} ${className}`}
      style={{ width: size, height: size }}
    />
  );
}

/** One face for a private chat, two overlapping faces for groups, a team mark for the team room. */
export function ThreadAvatar({ thread, userId, size = 44 }) {
  if (thread?.type === 'team' || thread?.type === 'show') {
    return (
      <span
        className="rounded-full flex items-center justify-center shrink-0 text-white font-semibold"
        style={{ width: size, height: size, background: thread.type === 'team' ? '#7380b6' : '#5f8f8b', fontSize: size * 0.34 }}
      >
        {thread.type === 'team' ? 'T' : (thread.show_title || 'S').charAt(0).toUpperCase()}
      </span>
    );
  }
  const people = others(thread, userId);
  if (thread?.type === 'private' || people.length <= 1) return <Avatar user={people[0]} size={size} />;
  const small = Math.round(size * 0.72);
  return (
    <span className="relative shrink-0" style={{ width: size, height: size }}>
      <Avatar user={people[0]} size={small} className="absolute left-0 top-0" />
      <Avatar user={people[1]} size={small} ring className="absolute right-0 bottom-0" />
    </span>
  );
}
