/* eslint-disable */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useAuth } from '../../context/AuthContext';
import { useInbox } from '../../lib/inbox';
import { SkyIcon, SkyAmbience, FocusIcon, FocusAmbience } from '../../components/shell/SkyScene';
import { Pill, EmptyState, initials } from '../../components/shell/Overview';
import LoadingSkeleton, { Bone } from '../../components/shell/LoadingSkeleton';

const API = process.env.REACT_APP_BACKEND_URL;
const LAST_SITE = 'clara-last-site';

const TYPES = {
  radio: { color: '#7380b6', label: 'Radio station' },
  server: { color: '#2876f5', label: 'Datacenter' },
  technical: { color: '#0c8d62', label: 'Data connection' },
  task_scheduler: { color: '#8b5cf6', label: 'Tasks' },
  external_host: { color: '#04889f', label: 'External host' },
  wp_security: { color: '#ed2c2c', label: 'WP Security' },
  custom: { color: '#a855f7', label: 'Custom' },
};

const ROLE_TONE = { admin: 'brand', network_admin: 'brand', news_admin: 'green', editor: 'violet', presenter: 'blue', viewer: 'neutral' };
const roleLabel = (r = '') => r.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

function logoSrc(url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  return url.startsWith('/') ? `${API}${url}` : url;
}

function SiteMark({ site, size = 56 }) {
  const [failed, setFailed] = useState(false);
  const type = TYPES[site.site_type] || TYPES.custom;
  const src = !failed && logoSrc(site.logo_url);
  return src ? (
    <span className="shrink-0 rounded-[18px] bg-white ring-1 ring-black/[0.05] flex items-center justify-center overflow-hidden" style={{ width: size, height: size }}>
      <img src={src} alt="" className="w-[82%] h-[82%] object-contain" onError={() => setFailed(true)} />
    </span>
  ) : (
    <span className="shrink-0 rounded-[18px] flex items-center justify-center font-semibold tracking-tight" style={{ width: size, height: size, fontSize: size * 0.32, backgroundColor: `${type.color}1f`, color: type.color }}>
      {initials(site.name)}
    </span>
  );
}

/** First screen after signing in for people who work on more than one site. */
export default function MainSiteSelector() {
  const { user, token, logout } = useAuth();
  const { status } = useInbox() || {};
  const navigate = useNavigate();
  const [mainSites, setMainSites] = useState([]);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API}/api/main-sites/my/access`, { headers: { Authorization: `Bearer ${token}` } });
        if (res.ok) {
          const data = await res.json();
          const list = data.main_sites || [];
          setMainSites(list);
          if (list.length === 1) navigate(`/${list[0].slug}`, { replace: true });
        }
      } catch (err) {
        console.error('Failed to fetch access:', err);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const open = (site) => {
    try { localStorage.setItem(LAST_SITE, site.slug); } catch { /* ignore */ }
    navigate(`/${site.slug}`);
  };

  const lastSlug = useMemo(() => { try { return localStorage.getItem(LAST_SITE); } catch { return null; } }, []);
  const last = mainSites.find((s) => s.slug === lastSlug);

  const groups = useMemo(() => {
    const map = new Map();
    mainSites.forEach((s) => {
      const key = s.environment_name || 'Sites';
      if (!map.has(key)) map.set(key, { name: key, color: s.environment_color || '#71717a', sites: [] });
      map.get(key).sites.push(s);
    });
    return [...map.values()];
  }, [mainSites]);

  const hour = now.getHours();
  const greeting = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const firstName = (user?.name || '').split(' ')[0];
  const focusing = status === 'focus';

  if (loading) {
    return (
      <div className="min-h-screen clara-canvas-bg">
        <div className="max-w-[1040px] mx-auto px-5 sm:px-8 pt-24 space-y-8">
          <div className="space-y-3"><Bone className="h-10 w-96 max-w-full rounded-2xl" /><Bone className="h-3.5 w-72 rounded-full" /></div>
          <Bone className="h-28 w-full rounded-[22px]" />
          <LoadingSkeleton variant="cards" rows={3} />
        </div>
      </div>
    );
  }

  if (!mainSites.length) {
    return (
      <div className="min-h-screen clara-canvas-bg flex items-center justify-center p-6">
        <div className="w-full max-w-md">
          <EmptyState
            title="No sites yet"
            hint="Your account works, but nobody has given you access to a site. Ask your administrator to add you."
            action={<button type="button" onClick={logout} className="h-11 px-5 rounded-full text-sm font-medium bg-white clara-soft text-zinc-700 hover:text-zinc-900">Sign out</button>}
          />
        </div>
      </div>
    );
  }

  let index = 0;
  return (
    <div className="min-h-screen clara-canvas-bg text-zinc-900" data-testid="site-selector">
      <div className="max-w-[1040px] mx-auto px-5 sm:px-8 pt-10 pb-24">
        <div className="flex items-center gap-3 mb-12">
          <img src="/clara-chevron.png" alt="" className="h-6 w-auto object-contain" />
          <span className="h-5 w-px bg-zinc-300" />
          <span className="font-display font-bold text-[18px] tracking-tight">Clara</span>
          <button type="button" onClick={logout} className="ml-auto h-10 px-4 rounded-full bg-white clara-soft text-[13px] font-medium text-zinc-600 hover:text-zinc-900 inline-flex items-center gap-2" data-testid="selector-signout">
            Sign out
          </button>
        </div>

        <motion.header initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }} className="relative mb-10">
          {focusing ? <FocusAmbience className="-inset-x-6 -top-8 -bottom-4" /> : <SkyAmbience now={now} className="-inset-x-6 -top-8 -bottom-4" />}
          <div className="relative">
            <h1 className="text-[34px] sm:text-[44px] leading-tight font-bold tracking-tight">
              {focusing ? <FocusIcon /> : <SkyIcon now={now} />}
              {focusing ? 'Keep focusing' : greeting}{firstName ? `, ${firstName}` : ''}
            </h1>
            <p className="mt-2 text-[16px] text-zinc-500">
              You work on {mainSites.length} sites. Where do you want to start?
            </p>
          </div>
        </motion.header>

        {last && (
          <motion.button
            type="button"
            onClick={() => open(last)}
            initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            className="group w-full mb-10 clara-card clara-lift p-5 sm:p-6 flex items-center gap-5 text-left overflow-hidden relative"
            data-testid="selector-continue"
          >
            <span className="absolute inset-y-0 right-0 w-2/3 clara-aurora opacity-60 pointer-events-none" style={{ '--c': (TYPES[last.site_type] || TYPES.custom).color, WebkitMaskImage: 'linear-gradient(to right, transparent, black 70%)', maskImage: 'linear-gradient(to right, transparent, black 70%)' }} />
            <SiteMark site={last} size={64} />
            <span className="relative min-w-0 flex-1">
              <span className="block text-[12px] font-medium text-zinc-500">Continue where you left off</span>
              <span className="block text-[22px] font-semibold tracking-tight truncate">{last.name}</span>
              <span className="mt-1 flex flex-wrap items-center gap-1.5">
                <Pill tone={ROLE_TONE[last.role] || 'neutral'}>{roleLabel(last.role)}</Pill>
                <span className="text-[12px] text-zinc-500">{(TYPES[last.site_type] || TYPES.custom).label}</span>
              </span>
            </span>
          </motion.button>
        )}

        <div className="space-y-9">
          {groups.map((g) => (
            <section key={g.name} data-testid={`env-group-${g.name.toLowerCase().replace(/\s+/g, '-')}`}>
              {groups.length > 1 && (
                <h2 className="mb-3 px-1 flex items-center gap-2 text-[15px] font-semibold">
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: g.color }} />
                  {g.name}
                  <span className="text-[12px] font-medium text-zinc-400">{g.sites.length}</span>
                </h2>
              )}
              <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
                {g.sites.map((site) => {
                  const type = TYPES[site.site_type] || TYPES.custom;
                  const i = index++;
                  return (
                    <motion.button
                      key={site.id}
                      type="button"
                      onClick={() => open(site)}
                      initial={{ opacity: 0, y: 14, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ delay: 0.12 + Math.min(i, 12) * 0.05, duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                      className="group clara-card clara-lift p-5 text-left flex flex-col gap-4"
                      data-testid={`site-card-${site.slug}`}
                    >
                      <span className="flex items-start justify-between gap-3">
                        <SiteMark site={site} />
                        <Pill tone={ROLE_TONE[site.role] || 'neutral'}>{roleLabel(site.role)}</Pill>
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[17px] font-semibold tracking-tight truncate">{site.name}</span>
                        <span className="block text-[13px] text-zinc-500 truncate">{type.label} · /{site.slug}</span>
                      </span>
                      <span className="flex items-center gap-1.5 text-[13px] font-medium text-[#5f6ca3] opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all">
                        Open 
                      </span>
                    </motion.button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
