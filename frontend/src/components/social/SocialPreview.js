import { MessageCircle, Send, Heart, Bookmark, MoreHorizontal } from 'lucide-react';

export const NETWORKS = {
  facebook: { label: 'Facebook', color: '#1877F2' },
  instagram: { label: 'Instagram', color: '#E1306C' },
  linkedin: { label: 'LinkedIn', color: '#0A66C2' },
};

export function NetworkMark({ network, className = 'w-4 h-4' }) {
  if (network === 'facebook') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <circle cx="12" cy="12" r="12" fill="#1877F2" />
        <path fill="#fff" d="M13.4 19.5v-6h2l.3-2.4h-2.3V9.6c0-.7.2-1.2 1.2-1.2h1.2V6.3c-.2 0-1-.1-1.8-.1-1.8 0-3 1.1-3 3.1v1.8H9v2.4h2v6h2.4z" />
      </svg>
    );
  }
  if (network === 'instagram') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <defs>
          <linearGradient id="ig-grad" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="#FEDA75" />
            <stop offset=".35" stopColor="#FA7E1E" />
            <stop offset=".6" stopColor="#D62976" />
            <stop offset="1" stopColor="#4F5BD5" />
          </linearGradient>
        </defs>
        <rect width="24" height="24" rx="7" fill="url(#ig-grad)" />
        <rect x="5.5" y="5.5" width="13" height="13" rx="4" fill="none" stroke="#fff" strokeWidth="1.6" />
        <circle cx="12" cy="12" r="3.1" fill="none" stroke="#fff" strokeWidth="1.6" />
        <circle cx="16.1" cy="7.9" r="1" fill="#fff" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect width="24" height="24" rx="5" fill="#0A66C2" />
      <path fill="#fff" d="M7.2 9.6h2.3V17H7.2zM8.4 6a1.3 1.3 0 1 1 0 2.7 1.3 1.3 0 0 1 0-2.7zM11 9.6h2.2v1c.3-.6 1.1-1.2 2.3-1.2 2.4 0 2.9 1.6 2.9 3.7V17h-2.3v-3.5c0-.8 0-1.9-1.2-1.9s-1.4.9-1.4 1.8V17H11z" />
    </svg>
  );
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function Avatar({ src, name, size = 40, round = true }) {
  const initials = (name || '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const style = { width: size, height: size, borderRadius: round ? '50%' : 6 };
  if (src) return <img src={src} alt="" style={{ ...style, objectFit: 'cover' }} />;
  return (
    <div style={{ ...style, background: '#7380b6', color: '#fff', display: 'grid', placeItems: 'center', fontSize: size * 0.36, fontWeight: 600 }}>
      {initials}
    </div>
  );
}

function Body({ text, clamp }) {
  return (
    <p style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: 0, ...(clamp ? { display: '-webkit-box', WebkitLineClamp: clamp, WebkitBoxOrient: 'vertical', overflow: 'hidden' } : {}) }}>
      {text || <span style={{ opacity: 0.45 }}>Your post text appears here.</span>}
    </p>
  );
}

// Fixed light palette on purpose: the previews should look like the networks do,
// not follow Clara's theme.
const card = {
  background: '#fff',
  color: '#050505',
  borderRadius: 14,
  border: '1px solid #e4e6eb',
  overflow: 'hidden',
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  fontSize: 14,
  lineHeight: 1.4,
  maxWidth: 500,
  margin: '0 auto',
};

function FacebookPreview({ account, text, link, image, title, description }) {
  return (
    <div style={card}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '12px 14px 8px' }}>
        <Avatar src={account?.avatar_url} name={account?.name} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>{account?.name || 'Your page'}</div>
          <div style={{ fontSize: 12, color: '#65676b', display: 'flex', alignItems: 'center', gap: 4 }}>
            Just now · 
          </div>
        </div>
        <MoreHorizontal size={18} color="#65676b" />
      </div>
      <div style={{ padding: '0 14px 10px' }}><Body text={text} /></div>
      {link ? (
        <div style={{ background: '#f0f2f5' }}>
          {image && <img src={image} alt="" style={{ width: '100%', aspectRatio: '1.91/1', objectFit: 'cover', display: 'block' }} />}
          <div style={{ padding: '10px 14px' }}>
            <div style={{ fontSize: 12, color: '#65676b', textTransform: 'uppercase' }}>{hostOf(link)}</div>
            <div style={{ fontWeight: 600, fontSize: 16, marginTop: 2 }}>{title}</div>
            {description && <div style={{ fontSize: 13, color: '#65676b', marginTop: 2, display: '-webkit-box', WebkitLineClamp: 1, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{description}</div>}
          </div>
        </div>
      ) : image ? (
        <img src={image} alt="" style={{ width: '100%', display: 'block', maxHeight: 420, objectFit: 'cover' }} />
      ) : null}
      <div style={{ display: 'flex', justifyContent: 'space-around', borderTop: '1px solid #e4e6eb', margin: '0 14px', padding: '6px 0', color: '#65676b', fontWeight: 600, fontSize: 13 }}>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>Like</span>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>Comment</span>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>Share</span>
      </div>
    </div>
  );
}

function InstagramPreview({ account, text, image }) {
  const handle = account?.handle || account?.name || 'yourbrand';
  return (
    <div style={{ ...card, maxWidth: 420 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 12px' }}>
        <div style={{ padding: 2, borderRadius: '50%', background: 'linear-gradient(45deg,#FEDA75,#FA7E1E,#D62976,#4F5BD5)' }}>
          <div style={{ padding: 2, background: '#fff', borderRadius: '50%' }}>
            <Avatar src={account?.avatar_url} name={handle} size={30} />
          </div>
        </div>
        <div style={{ fontWeight: 600, flex: 1 }}>{handle}</div>
        <MoreHorizontal size={18} />
      </div>
      {image ? (
        <img src={image} alt="" style={{ width: '100%', aspectRatio: '1/1', objectFit: 'cover', display: 'block' }} />
      ) : (
        <div style={{ aspectRatio: '1/1', background: '#fafafa', display: 'grid', placeItems: 'center', color: '#8e8e8e', fontSize: 13, padding: 24, textAlign: 'center' }}>
          Instagram needs an image. Add a featured image to the article.
        </div>
      )}
      <div style={{ display: 'flex', gap: 14, padding: '10px 12px 6px' }}>
        <Heart size={22} /><MessageCircle size={22} /><Send size={22} />
        <Bookmark size={22} style={{ marginLeft: 'auto' }} />
      </div>
      <div style={{ padding: '0 12px 12px' }}>
        <span style={{ fontWeight: 600, marginRight: 6 }}>{handle}</span>
        <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{text || <span style={{ opacity: 0.45 }}>Caption</span>}</span>
        <div style={{ fontSize: 11, color: '#8e8e8e', marginTop: 6, textTransform: 'uppercase' }}>Just now</div>
      </div>
    </div>
  );
}

function LinkedInPreview({ account, text, link, image, title }) {
  return (
    <div style={{ ...card, borderRadius: 10 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '12px 14px 8px' }}>
        <Avatar src={account?.avatar_url} name={account?.name} size={44} round={false} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>{account?.name || 'Your company'}</div>
          <div style={{ fontSize: 12, color: '#666' }}>Company page</div>
          <div style={{ fontSize: 12, color: '#666', display: 'flex', alignItems: 'center', gap: 4 }}>Now · </div>
        </div>
      </div>
      <div style={{ padding: '0 14px 10px' }}><Body text={text} clamp={6} /></div>
      {link ? (
        <div style={{ borderTop: '1px solid #e8e8e8' }}>
          {image && <img src={image} alt="" style={{ width: '100%', aspectRatio: '1.91/1', objectFit: 'cover', display: 'block' }} />}
          <div style={{ padding: '10px 14px', background: '#eef3f8' }}>
            <div style={{ fontWeight: 600 }}>{title}</div>
            <div style={{ fontSize: 12, color: '#666', marginTop: 2 }}>{hostOf(link)}</div>
          </div>
        </div>
      ) : image ? (
        <img src={image} alt="" style={{ width: '100%', display: 'block', maxHeight: 420, objectFit: 'cover' }} />
      ) : null}
      <div style={{ display: 'flex', justifyContent: 'space-around', borderTop: '1px solid #e8e8e8', margin: '0 10px', padding: '6px 0', color: '#666', fontWeight: 600, fontSize: 13 }}>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>Like</span>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>Comment</span>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>Repost</span>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>Send</span>
      </div>
    </div>
  );
}

export default function SocialPreview({ network, ...props }) {
  if (network === 'instagram') return <InstagramPreview {...props} />;
  if (network === 'linkedin') return <LinkedInPreview {...props} />;
  return <FacebookPreview {...props} />;
}
