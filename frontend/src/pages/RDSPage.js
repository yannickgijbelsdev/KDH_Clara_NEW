import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'sonner';
import { Activity, Calendar, Check, RadioReceiver, Settings, Users, Wand2 } from 'lucide-react';
import RDSSettingsPage from './RDSSettingsPage';
import RDSMonitorPage from './RDSMonitorPage';
import RDSBuilderPage from './RDSBuilderPage';
import RDSSchedulerPage from './RDSSchedulerPage';
import { PageHeader } from '../components/shell/PageHeader';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const TABS = [
  { id: 'monitor', label: 'Monitor', icon: Activity },
  { id: 'builder', label: 'Builder', icon: Wand2 },
  { id: 'scheduler', label: 'Scheduler', icon: Calendar },
  { id: 'receivers', label: 'Receivers & RT+', icon: RadioReceiver },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const TAB_COMPONENTS = {
  settings: RDSSettingsPage,
  monitor: RDSMonitorPage,
  builder: RDSBuilderPage,
  scheduler: RDSSchedulerPage,
};

/** What a modern radio shows: artist and title on their own lines thanks to RT+. */
export function ReceiverDisplay({ station, rt, compact = false }) {
  const lines = rt?.artist
    ? [{ label: 'Artist', value: rt.artist }, { label: 'Title', value: rt.title }]
    : rt?.programme
      ? [{ label: 'Programme', value: rt.programme }]
      : rt?.host
        ? [{ label: 'Host', value: rt.host }]
        : [{ label: '', value: rt?.text || '—' }];
  return (
    <div className="rounded-2xl p-4" style={{ background: 'linear-gradient(160deg,#0d1017,#1c2130)', color: '#e8ecf6', boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.06)' }} data-testid={`receiver-${station}`}>
      <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.14em]" style={{ color: '#8a93ad' }}>
        <span>{station}</span>
        {rt?.artist ? <span style={{ color: '#7ee2b8' }}>RT+</span> : <span>RT</span>}
      </div>
      <div className={`mt-2 space-y-1 ${compact ? '' : 'min-h-[52px]'}`}>
        {lines.map((l) => (
          <div key={l.label + l.value} className="flex items-baseline gap-2 min-w-0">
            {l.label && <span className="w-[4.75rem] shrink-0 text-[10px] uppercase tracking-wider" style={{ color: '#6b7490' }}>{l.label}</span>}
            <span className={`truncate font-mono ${l.label === 'Artist' ? 'text-[15px] font-semibold' : 'text-[14px]'}`}>{l.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function OnAirStrip({ stations }) {
  const [data, setData] = useState({});
  const load = useCallback(() => {
    if (!stations.length) return;
    axios.get(`${API}/rds-builder/monitor`, { params: { stations: stations.map((s) => s.code).join(',') } })
      .then(({ data: d }) => setData(d.stations || {})).catch(() => {});
  }, [stations]);
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, [load]);

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 mb-8" data-testid="rds-on-air">
      {stations.map((st) => {
        const d = data[st.code] || {};
        const np = d.now_playing || {};
        return (
          <div key={st.code} className="rounded-[24px] bg-white clara-soft p-4">
            <div className="flex items-center gap-2 mb-3">
              <span className="w-2.5 h-2.5 rounded-full" style={{ background: st.color || '#7380b6' }} />
              <span className="text-sm font-semibold text-zinc-900">{st.name || st.code.toUpperCase()}</span>
              <span className={`ml-auto inline-flex items-center gap-1 text-[11px] ${np.online ? 'text-emerald-600' : 'text-zinc-400'}`}>
                {np.online ? 'Stream online' : 'Stream offline'}
              </span>
            </div>
            <ReceiverDisplay station={st.code} rt={d.rtplus} />
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-zinc-500">
              {d.live_show?.title && <span className="inline-flex items-center gap-1">{d.live_show.title}{d.live_show.start_time ? ` · ${d.live_show.start_time}–${d.live_show.end_time}` : ''}</span>}
              {np.song && !np.is_stale && <span className="inline-flex items-center gap-1 min-w-0"><span className="truncate max-w-[220px]">{np.song.replace(/\s*\n\s*/, ' - ')}</span></span>}
              {np.online && <span className="inline-flex items-center gap-1"><Users className="w-3.5 h-3.5" />{np.listeners || 0}</span>}
              {d.scheduled_text_active && <span className="text-amber-700">Scheduled text on air</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function CopyRow({ label, url, hint }) {
  const [done, setDone] = useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(url);
    setDone(true);
    setTimeout(() => setDone(false), 1400);
  };
  return (
    <div className="flex items-center gap-3 py-2.5 border-b border-zinc-100 last:border-0">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium text-zinc-900">{label}</p>
        <p className="font-mono text-[11.5px] text-zinc-500 truncate">{url}</p>
        {hint && <p className="text-[11px] text-zinc-400">{hint}</p>}
      </div>
      <button type="button" onClick={copy} className="shrink-0 h-8 px-3 rounded-full bg-zinc-100 hover:bg-zinc-200 text-xs font-medium text-zinc-700 inline-flex items-center gap-1.5">
        {done ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : null}{done ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

function Receivers({ stations }) {
  const [live, setLive] = useState({});
  useEffect(() => {
    stations.forEach((st) => axios.get(`${API}/rds-builder/rtplus/${st.code}.json`).then(({ data }) => setLive((l) => ({ ...l, [st.code]: data }))).catch(() => {}));
  }, [stations]);
  const base = `${process.env.REACT_APP_BACKEND_URL}/api/rds-builder`;

  return (
    <div className="space-y-6" data-testid="rds-receivers">
      <section className="rounded-[24px] bg-white clara-soft p-6">
        <h2 className="text-base font-semibold text-zinc-900">Artist and title on separate lines</h2>
        <p className="mt-1 text-sm text-zinc-600 max-w-3xl">
          Modern car radios and DAB/FM receivers show artist and title on their own lines when the Radiotext carries <b>RT+</b> tags.
          Clara serves a tagged version of your RDS text that Magic RDS 4 turns into RT+. The text on air stays exactly the same; receivers without RT+ keep showing the normal line.
        </p>
        <ol className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {[
            ['Open Magic RDS 4', 'Tools → External Text Sources, and add a source of type “Internet website”.'],
            ['Paste the RT+ URL', 'Use the “RT+ text” link of your station below as the source address.'],
            ['Tick “Enable RT+”', 'Magic RDS reads the <item.artist> and <item.title> tags and removes them from the text.'],
            ['Turn off padding', 'In RDS Settings, switch off the two-line padding for now playing on this station. RT+ does the split.'],
          ].map(([t, d], i) => (
            <li key={t} className="rounded-2xl bg-zinc-50 p-4">
              <span className="w-7 h-7 rounded-full bg-[#7380b6] text-white text-xs font-semibold flex items-center justify-center" style={{ background: '#7380b6', color: '#fff' }}>{i + 1}</span>
              <p className="mt-3 text-sm font-semibold text-zinc-900">{t}</p>
              <p className="mt-1 text-[12.5px] text-zinc-600">{d}</p>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-[12px] text-zinc-500">
          Prefer mapping fields yourself? Use the RT+ JSON link: assign RT+ class <i>Item.Artist</i> to <span className="font-mono">/Current/Artist</span> and <i>Item.Title</i> to <span className="font-mono">/Current/Title</span>.
          Long names are shortened so the whole line stays within the 64 Radiotext characters.
        </p>
      </section>

      {stations.map((st) => (
        <section key={st.code} className="rounded-[24px] bg-white clara-soft p-6 grid gap-6 lg:grid-cols-[1fr_320px]">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="w-2.5 h-2.5 rounded-full" style={{ background: st.color || '#7380b6' }} />
              <h3 className="text-[15px] font-semibold text-zinc-900">{st.name || st.code.toUpperCase()}</h3>
              {(st.two_lines_types || []).includes('now_playing') && (
                <span className="ml-2 h-6 px-2.5 rounded-full bg-amber-50 text-amber-800 text-[11px] font-medium inline-flex items-center">Two-line padding is on</span>
              )}
            </div>
            <CopyRow label="RT+ text (Magic RDS 4)" url={`${base}/rtplus/${st.code}.txt`} hint="Source type: Internet website · Enable RT+ ticked" />
            <CopyRow label="RT+ JSON" url={`${base}/rtplus/${st.code}.json`} hint="Elements: /Current/Artist, /Current/Title, /Current/Text" />
            <CopyRow label="Plain text (no RT+)" url={`${base}/output/${st.code}.txt`} hint="For encoders without RT+ support" />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-2">Right now on a receiver</p>
            <ReceiverDisplay station={st.code} rt={live[st.code]?.Current ? {
              text: live[st.code].Current.Text, artist: live[st.code].Current.Artist, title: live[st.code].Current.Title,
              programme: live[st.code].Current.Programme, host: live[st.code].Current.Host,
            } : null} />
            {live[st.code]?.rtplus && (
              <p className="mt-3 font-mono text-[11px] text-zinc-500 break-all" title="What Clara sends to Magic RDS">{live[st.code].rtplus}</p>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

export default function RDSPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { mainSiteSlug } = useParams();
  const initial = TABS.find((t) => t.id === searchParams.get('tab'))?.id || 'monitor';
  const [tab, setTab] = useState(initial);
  const [stations, setStations] = useState(null);

  useEffect(() => {
    if (!mainSiteSlug) return;
    axios.get(`${API}/rds-stations/by-slug/${mainSiteSlug}`)
      .then(({ data }) => setStations(data.stations || []))
      .catch(() => { setStations([]); toast.error('Could not load the RDS stations'); });
  }, [mainSiteSlug]);

  const change = (id) => {
    setTab(id);
    setSearchParams(id === 'monitor' ? {} : { tab: id }, { replace: true });
  };

  if (stations === null) {
    return <div data-testid="rds-unified-page" className="flex items-center justify-center py-20"><div className="w-6 h-6 border-2 border-zinc-300 border-t-zinc-600 rounded-full animate-spin" /></div>;
  }

  if (!stations.length) {
    return (
      <div data-testid="rds-unified-page" className="max-w-xl mx-auto py-20 text-center">
        <h1 className="mt-4 text-xl font-semibold text-zinc-900">No RDS stations yet</h1>
        <p className="mt-1 text-sm text-zinc-500">Add your stations in the site settings to start sending RDS.</p>
      </div>
    );
  }

  const Active = TAB_COMPONENTS[tab];

  return (
    <div data-testid="rds-unified-page">
      <PageHeader
        title="RDS"
        subtitle="What your listeners see on their radio, live."
        tabs={TABS.map((t) => ({ ...t, testId: `rds-tab-${t.id}` }))}
        tab={tab}
        onTab={change}
      />

      {(tab === 'builder' || tab === 'scheduler') && <OnAirStrip stations={stations} />}

      {tab === 'receivers' ? <Receivers stations={stations} /> : <Active />}
    </div>
  );
}
