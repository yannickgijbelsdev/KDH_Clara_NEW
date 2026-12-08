/* eslint-disable */
import { useState, useEffect, useCallback, useRef, useMemo, memo } from 'react';
import { useParams } from 'react-router-dom';
import axios from 'axios';
import {
  RefreshCw,
  Clock,
  AlertCircle,
  CheckCircle,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { getAuthToken } from '../lib/authToken';
import LoadingSkeleton from '../components/shell/LoadingSkeleton';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

// Helper to format countdown
const formatCountdown = (seconds) => {
  if (seconds <= 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

const getItemTypeLabel = (type) => {
  switch (type) {
    case 'show_name': return 'Show';
    case 'now_playing': return 'Now Playing';
    case 'presenter_name': return 'Presenter';
    case 'scheduled_text': return 'Scheduled';
    case 'audio_trigger': return 'Audio Trigger';
    case 'custom_text': return 'Custom';
    default: return type;
  }
};

// Moved outside parent — React can now properly memo & diff
const TroubleshootButton = ({ station }) => {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);

  const run = async () => {
    setOpen(true);
    setLoading(true);
    setResult(null);
    try {
      const token = getAuthToken();
      const r = await axios.get(`${API}/rds/troubleshoot/${station}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      setResult(r.data);
    } catch (e) {
      setResult({ ok: false, error: e.response?.data?.detail || e.message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={run}
        data-testid={`troubleshoot-btn-${station}`}
        className="h-6 px-2.5 rounded-full border-white/20 bg-transparent text-[11px] text-[#c3c9da] hover:bg-white/10 hover:text-white"
      >
        Troubleshoot
      </Button>
      {open && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto"
               data-testid={`troubleshoot-dialog-${station}`}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-100 sticky top-0 bg-white">
              <div>
                <h3 className="text-lg font-semibold text-zinc-900">Troubleshoot — {station.toUpperCase()}</h3>
                <p className="text-xs text-zinc-500">Live diagnostics of the stream monitor chain</p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" onClick={run} disabled={loading} className="h-8">
                  Retry
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setOpen(false)} className="h-8">Sluit</Button>
              </div>
            </div>
            <div className="px-6 py-4 space-y-3">
              {loading && (
                <div className="flex items-center gap-2 text-zinc-500 text-sm">
                  <RefreshCw className="w-4 h-4 animate-spin" /> Checking…
                </div>
              )}
              {result?.error && (
                <div className="rounded-lg bg-[#7380b6]/10 border border-[#7380b6]/30 px-3 py-2 text-sm text-[#5f6ca3]">
                  {result.error}
                </div>
              )}
              {result?.summary && (
                <div className={`rounded-lg px-4 py-3 text-sm ${result.ok ? 'bg-emerald-50 border border-emerald-200 text-emerald-800' : 'bg-[#7380b6]/10 border border-[#7380b6]/30 text-[#4a5583]'}`}>
                  <div className="font-semibold mb-0.5">{result.ok ? 'All checks OK' : 'Problem found'}</div>
                  <div className="text-xs">{result.summary}</div>
                </div>
              )}
              {result?.checks && (
                <ul className="space-y-2">
                  {result.checks.map((c, i) => {
                    const icon = c.ok === true ? <CheckCircle className="w-4 h-4 text-emerald-500 mt-0.5" />
                      : c.ok === false ? <AlertCircle className="w-4 h-4 text-[#7380b6] mt-0.5" />
                      : <Clock className="w-4 h-4 text-zinc-400 mt-0.5" />;
                    return (
                      <li key={i} className="flex items-start gap-3 rounded-lg border border-zinc-200 px-3 py-2 bg-zinc-50">
                        {icon}
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium text-zinc-900">{c.name}</div>
                          <div className="text-xs text-zinc-600 break-words">{c.detail}</div>
                          {c.data && Object.keys(c.data).length > 0 && (
                            <details className="mt-1">
                              <summary className="text-[11px] text-zinc-400 cursor-pointer hover:text-zinc-600">data</summary>
                              <pre className="mt-1 text-[11px] bg-white border border-zinc-200 rounded p-2 overflow-x-auto">{JSON.stringify(c.data, null, 2)}</pre>
                            </details>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {result?.recent_logs?.length > 0 && (
                <details className="mt-2">
                  <summary className="text-xs text-zinc-500 cursor-pointer">Last 10 logs</summary>
                  <div className="mt-2 max-h-48 overflow-y-auto text-[11px] font-mono bg-zinc-900 text-zinc-100 rounded-lg p-3">
                    {result.recent_logs.map((l, i) => (
                      <div key={i}>
                        <span className="text-zinc-400">{l.timestamp}</span>{' '}
                        <span className={l.stream_online ? 'text-emerald-400' : 'text-[#7380b6]'}>{l.status}</span>{' '}
                        listeners={l.current_listeners} song="{(l.song_title || '').slice(0, 40)}"
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};

/** "HH:MM" today as a timestamp; an end before the start rolls over to tomorrow. */
const clockToday = (hhmm, after) => {
  if (!hhmm || !/^\d{1,2}:\d{2}/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  if (after && d.getTime() <= after) d.setDate(d.getDate() + 1);
  return d.getTime();
};

const showProgress = (show) => {
  const start = clockToday(show?.start_time);
  const end = clockToday(show?.end_time, start);
  if (!start || !end) return null;
  return Math.min(1, Math.max(0, (Date.now() - start) / (end - start)));
};

const Fact = ({ label, aside, children, testId }) => (
  <div className="min-w-0 px-6 py-4" data-testid={testId}>
    <div className="flex items-center justify-between gap-2 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
      <span>{label}</span>
      {aside}
    </div>
    <div className="mt-1.5 text-[13.5px] text-zinc-800 min-w-0">{children}</div>
  </div>
);

// Moved outside parent — React can now properly memo & diff
// One named output (streaming, DAB+, FM, ...) with what it sends now and its own history.
const OutputCard = ({ output, now }) => {
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(null);
  const [loadingFull, setLoadingFull] = useState(false);
  const history = full || output.history || [];
  const shown = open ? history : history.slice(0, 3);
  const nextAt = output.next_change_at ? new Date(output.next_change_at).getTime() : null;
  const nextIn = nextAt && !isNaN(nextAt) ? Math.max(0, Math.floor((nextAt - now) / 1000)) : null;

  const loadAll = async () => {
    setLoadingFull(true);
    try {
      const r = await axios.get(`${API}/rds-builder/monitor/outputs/${output.id}/history`, { params: { limit: 200 } });
      setFull(r.data || []);
      setOpen(true);
    } catch (e) {
      console.error('Output history failed:', e);
    } finally {
      setLoadingFull(false);
    }
  };

  return (
    <div className="clara-card overflow-hidden flex flex-col" data-testid={`rds-output-${output.slug}`}>
      <div className="px-5 pt-4 pb-3 border-b border-zinc-100">
        <div className="flex items-center gap-2">
          <p className="text-[14px] font-semibold text-zinc-900 truncate">{output.name}</p>
          <span className="inline-flex h-5 px-2 items-center rounded-full bg-zinc-100 text-[10.5px] font-semibold tracking-wide text-zinc-500">/{output.slug}</span>
          <span className="ml-auto">
            {output.enabled ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />Active
              </span>
            ) : (
              <span className="text-[11px] font-medium text-zinc-400">Disabled</span>
            )}
          </span>
        </div>
        <div className="mt-2 flex items-center gap-2 text-[10.5px] uppercase tracking-[0.14em] text-zinc-400">
          <span>{getItemTypeLabel(output.current_item_type) || '—'}</span>
          {output.scheduled_text_active && <span className="text-amber-600">· Scheduled text</span>}
          {output.enabled && nextIn !== null && (
            <span className="ml-auto normal-case tracking-normal tabular-nums">next in {formatCountdown(nextIn)}</span>
          )}
        </div>
        <p key={output.current_text} className="rds-text-in mt-1 font-mono text-[17px] font-semibold text-zinc-900 truncate" data-testid={`rds-output-${output.slug}-text`}>
          {output.current_text || '-'}
        </p>
      </div>
      {history.length > 0 ? (
        <>
          <ul className="divide-y divide-zinc-100" data-testid={`rds-output-${output.slug}-history`}>
            {shown.map((h, i) => (
              <li key={h.id || i} className="flex items-center gap-3 px-5 py-2 text-[13px]">
                <span className="w-14 shrink-0 text-xs text-zinc-400 tabular-nums">{h.timestamp_formatted}</span>
                <span className="min-w-0 flex-1 truncate text-zinc-800">{h.text}</span>
                <span className="shrink-0 text-[11px] text-zinc-400">{getItemTypeLabel(h.item_type)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-auto flex items-center gap-1 px-3 py-2 border-t border-zinc-100">
            {history.length > 3 && (
              <button type="button" onClick={() => setOpen(!open)} className="h-7 px-3 rounded-full text-[12px] font-medium text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100">
                {open ? 'Show less' : `Show ${history.length - 3} more`}
              </button>
            )}
            {!full && (
              <button type="button" onClick={loadAll} disabled={loadingFull} className="h-7 px-3 rounded-full text-[12px] font-medium text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 disabled:opacity-50">
                {loadingFull ? 'Loading…' : 'Full history'}
              </button>
            )}
          </div>
        </>
      ) : (
        <p className="px-5 py-4 text-[13px] text-zinc-400">No changes yet.</p>
      )}
    </div>
  );
};

const OutputsSection = ({ stationList, monitorData }) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const groups = stationList
    .map((st) => ({ ...st, outputs: monitorData?.stations?.[st.code]?.outputs || [] }))
    .filter((g) => g.outputs.length > 0);
  if (groups.length === 0) return null;
  return (
    <section data-testid="rds-outputs">
      <div className="flex items-baseline gap-2 mb-3 px-1">
        <h2 className="text-[15px] font-semibold text-zinc-900">Outputs</h2>
        <span className="text-xs text-zinc-400 tabular-nums">{groups.reduce((n, g) => n + g.outputs.length, 0)}</span>
      </div>
      <div className="space-y-5">
        {groups.map((g) => (
          <div key={g.code}>
            {groups.length > 1 && (
              <p className="mb-2 px-1 text-[11px] font-medium uppercase tracking-wider text-zinc-400">{g.name}</p>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
              {g.outputs.map((o) => <OutputCard key={o.id} output={o} now={now} />)}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};

const StationCard = memo(({ station, data, stationName, staleCountdown, showEndCountdown, scheduledTextCountdown, autoFixIn, fixing }) => {
  const isLive = data?.live_show?.title;
  const calendarLive = data?.calendar_live_show;
  const streamOnline = data?.now_playing?.online;
  const isStale = data?.now_playing?.is_stale;
  const cacheStale = data?.cache_stale;

  // "RDS active" means the builder scheduler is still pushing output to the
  // API endpoints. The audio stream going down should NOT flip the whole
  // station offline — the scheduler keeps sending show-name / static text
  // to MagicRDS + downstream consumers. We consider RDS active when
  // `updated_at` was written within the last 3 minutes.
  const rdsActive = useMemo(() => {
    const ts = data?.updated_at;
    if (!ts) return false;
    const then = new Date(ts).getTime();
    if (isNaN(then)) return false;
    return Date.now() - then < 3 * 60 * 1000;
  }, [data?.updated_at]);

  const shouldSkipCustom = data?.current_item_type === 'custom_text';
  const displayType = shouldSkipCustom
    ? (isLive ? 'show_name' : 'now_playing')
    : data?.current_item_type;
  const displayText = shouldSkipCustom
    ? (isLive ? data.live_show.title : (data?.now_playing?.song || '-'))
    : data?.current_text;

  const show = calendarLive || (isLive ? data.live_show : null);
  const progress = show ? showProgress(show) : null;
  const presenters = isLive ? data.live_show.presenters || [] : [];

  return (
    <div className="clara-card overflow-hidden flex flex-col" data-testid={`rds-station-${station}`}>
      {/* What the receiver shows */}
      <div className="rds-lcd relative px-6 pt-5 pb-6 text-[#e8ecf6]">
        <div className="relative flex items-center gap-3">
          <div className="min-w-0">
            <p className="text-[15px] font-semibold truncate">{stationName}</p>
            <p className="text-[10.5px] uppercase tracking-[0.16em] text-[#8a93ad]">{station}</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {rdsActive && !streamOnline && (
              <span
                className="h-6 px-2.5 rounded-full bg-amber-400/15 text-amber-300 text-[11px] font-medium inline-flex items-center"
                title="The audio stream is offline — Clara keeps sending show name / static text"
                data-testid={`stream-offline-badge-${station}`}
              >
                Stream offline
              </span>
            )}
            {rdsActive ? (
              <span
                className="h-6 pl-2 pr-2.5 rounded-full bg-emerald-400/15 text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1.5"
                title="The RDS scheduler is pushing updates to the API endpoints"
                data-testid={`rds-status-online-${station}`}
              >
                <span className="relative inline-flex w-1.5 h-1.5">
                  <span className="absolute inset-0 rounded-full bg-emerald-400 clara-ping" />
                  <span className="relative w-1.5 h-1.5 rounded-full bg-emerald-400" />
                </span>
                On air
              </span>
            ) : (
              <>
                <span
                  className="h-6 px-2.5 rounded-full bg-white/10 text-[#c3c9da] text-[11px] font-semibold inline-flex items-center"
                  title="The RDS scheduler has not written an update recently"
                  data-testid={`rds-status-offline-${station}`}
                >
                  Offline
                </span>
                <TroubleshootButton station={station} />
              </>
            )}
          </div>
        </div>

        <div className="relative mt-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[10.5px] uppercase tracking-[0.16em] text-[#8a93ad]">
              <span>{getItemTypeLabel(displayType)}</span>
              {data?.scheduled_text_active && <span className="text-amber-300">· Scheduled text</span>}
              {data?.audio_trigger_active && <span className="text-violet-300">· Audio trigger</span>}
            </div>
            <p key={displayText} className="rds-text-in mt-1.5 font-mono text-[22px] sm:text-[26px] font-semibold leading-tight truncate" data-testid={`${station}-current-text`}>
              {displayText || '-'}
            </p>
            {presenters.length > 0 && <p className="mt-1 text-[13px] text-[#a3abc2] truncate">{presenters.join(', ')}</p>}
          </div>
        </div>
      </div>

      {cacheStale && (
        <div className="flex items-center gap-3 px-6 py-3 bg-amber-50 border-b border-amber-100">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-amber-800">Cache out of sync</p>
            <p className="text-xs text-amber-700 truncate">
              {[
                data?.cache_stale_reason,
                fixing ? 'Fixing…' : autoFixIn != null && (autoFixIn > 0 ? `fixing automatically in ${autoFixIn}s` : 'fixing…'),
              ].filter(Boolean).join(' · ')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('force-refresh'))}
            disabled={fixing}
            className="h-8 px-3.5 rounded-full bg-amber-500 text-white text-xs font-semibold hover:bg-amber-600 disabled:opacity-60"
          >
            Fix now
          </button>
        </div>
      )}

      {/* Live show with how far along it is */}
      <div className="px-6 pt-5 pb-4 border-b border-zinc-100">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">Live show</p>
          {showEndCountdown !== null && showEndCountdown > 0 && (
            <span className={`text-xs tabular-nums ${showEndCountdown < 300 ? 'text-amber-600 font-medium' : 'text-zinc-500'}`}>
              ends in {formatCountdown(showEndCountdown)}
            </span>
          )}
        </div>
        {show ? (
          <>
            <div className="mt-1.5 flex items-baseline justify-between gap-3">
              <p className="text-[15px] font-semibold text-zinc-900 truncate">{show.title}</p>
              <p className="text-xs text-zinc-500 tabular-nums shrink-0">{show.start_time} – {show.end_time}</p>
            </div>
            {progress !== null && (
              <div className="mt-3 h-1.5 rounded-full bg-zinc-100 overflow-hidden">
                <div className="h-full rounded-full bg-[#7380b6] transition-[width] duration-700" style={{ width: `${Math.round(progress * 100)}%` }} />
              </div>
            )}
            {calendarLive && !isLive && <p className="mt-2 text-xs text-amber-600">Cache not updated</p>}
            {!calendarLive && isLive && <p className="mt-2 text-xs text-amber-600">Show ended (cache stale)</p>}
          </>
        ) : (
          <p className="mt-1.5 text-sm text-zinc-500">No live show right now</p>
        )}
      </div>

      <div className="flex-1 flex flex-col">
        <div className="flex-1 grid grid-cols-2 divide-x divide-zinc-100">
          <Fact
            label="Now playing"
            testId={`${station}-now-playing`}
            aside={isStale
              ? <span className="normal-case tracking-normal text-amber-600">stale</span>
              : staleCountdown !== null && staleCountdown > 0 && (
                <span className={`normal-case tracking-normal tabular-nums ${staleCountdown < 120 ? 'text-amber-600' : ''}`}>{formatCountdown(staleCountdown)}</span>
              )}
          >
            <p className="truncate">{data?.now_playing?.song || '—'}</p>
          </Fact>
          <Fact label="Stream">
            <p className={streamOnline ? 'text-emerald-700' : 'text-zinc-500'}>
              {streamOnline ? 'Online' : 'Offline'}
              {streamOnline && data?.now_playing?.listeners != null && (
                <span className="text-zinc-500"> · {data.now_playing.listeners} listening</span>
              )}
            </p>
          </Fact>
        </div>
        <div className="flex-1 grid grid-cols-2 divide-x divide-zinc-100 border-t border-zinc-100">
          <Fact
            label="Scheduled text"
            aside={scheduledTextCountdown !== null && scheduledTextCountdown > 0 && !data?.active_scheduled_text && (
              <span className={`normal-case tracking-normal tabular-nums ${scheduledTextCountdown < 60 ? 'text-violet-600' : ''}`}>{formatCountdown(scheduledTextCountdown)}</span>
            )}
          >
            {data?.active_scheduled_text ? (
              <>
                <p className="truncate font-medium text-violet-700">{data.active_scheduled_text.text}</p>
                <p className="text-xs text-emerald-600 mt-0.5">On air now</p>
              </>
            ) : data?.next_scheduled_text ? (
              <>
                <p className="truncate">{data.next_scheduled_text.text}</p>
                <p className="text-xs text-zinc-500 mt-0.5">{data.next_scheduled_text.recurrence}</p>
              </>
            ) : (
              <p className="text-zinc-500">None scheduled</p>
            )}
          </Fact>
          <Fact label="Sequence">
            <p className={data?.sequence_enabled ? 'text-emerald-700' : 'text-zinc-500'}>
              {data?.sequence_enabled ? 'Rotating' : 'Off'}
            </p>
          </Fact>
        </div>
      </div>
    </div>
  );
});

StationCard.displayName = 'StationCard';

const RDSMonitorPage = () => {
  const { mainSiteSlug } = useParams();
  const [monitorData, setMonitorData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [autoSync, setAutoSync] = useState(true);
  const [lastUpdate, setLastUpdate] = useState(null);
  const [forceRefreshing, setForceRefreshing] = useState(false);
  const [lastAutoSync, setLastAutoSync] = useState(null);
  const intervalRef = useRef(null);
  const countdownRef = useRef(null);
  const fetchingRef = useRef(false);
  const abortRef = useRef(null);
  const lastFetchStartRef = useRef(null);
  const [fetchErrors, setFetchErrors] = useState(0);

  // Dynamic station config
  const [stations, setStations] = useState([]);
  const stationCodesRef = useRef([]);

  // Fetch station configs once
  useEffect(() => {
    const fetchStations = async () => {
      try {
        const token = getAuthToken();
        const siteRes = await fetch(`${API}/main-sites/by-slug/${mainSiteSlug}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!siteRes.ok) return;
        const siteData = await siteRes.json();
        const stRes = await fetch(`${API}/rds-stations/${siteData.id}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (stRes.ok) {
          const stData = await stRes.json();
          const stList = stData.stations || [];
          setStations(stList);
          stationCodesRef.current = stList.map(s => s.code);
        }
      } catch (e) { console.error('Station fetch error:', e); }
    };
    if (mainSiteSlug) fetchStations();
  }, [mainSiteSlug]);

  // Store countdown target timestamps — dynamic per station
  const countdownTargetsRef = useRef({});
  const showEndTargetsRef = useRef({});
  const scheduledTextTargetsRef = useRef({});
  const [tick, setTick] = useState(0);

  // Initialize countdown TARGET TIMESTAMPS when monitorData changes
  useEffect(() => {
    if (!monitorData?.stations) return;
    const now = Date.now();
    const codes = stationCodesRef.current.length > 0
      ? stationCodesRef.current
      : Object.keys(monitorData.stations);

    for (const s of codes) {
      const staleAt = monitorData.stations[s]?.now_playing?.stale_at;
      countdownTargetsRef.current[s] = staleAt ? new Date(staleAt).getTime() : null;

      const secEnd = monitorData.stations[s]?.calendar_live_show?.seconds_until_end;
      showEndTargetsRef.current[s] = secEnd != null ? now + secEnd * 1000 : null;

      const secSched = monitorData.stations[s]?.next_scheduled_text?.seconds_until;
      scheduledTextTargetsRef.current[s] = secSched != null ? now + secSched * 1000 : null;
    }
    setTick(t => t + 1);
  }, [monitorData]);

  // Single countdown interval — compute remaining from absolute targets (tab-throttling safe)
  useEffect(() => {
    countdownRef.current = setInterval(() => {
      setTick(t => t + 1); // one re-render per second
    }, 1000);
    return () => { if (countdownRef.current) clearInterval(countdownRef.current); };
  }, []);

  // Derive countdown SECONDS from target timestamps (computed on every tick)
  const now = Date.now();
  const countdowns = {};
  const showEndCountdowns = {};
  const scheduledTextCountdowns = {};
  const codes = stations.length > 0 ? stations.map(s => s.code) : Object.keys(monitorData?.stations || {});
  for (const s of codes) {
    countdowns[s] = countdownTargetsRef.current[s] ? Math.max(0, Math.floor((countdownTargetsRef.current[s] - now) / 1000)) : null;
    showEndCountdowns[s] = showEndTargetsRef.current[s] ? Math.max(0, Math.floor((showEndTargetsRef.current[s] - now) / 1000)) : null;
    scheduledTextCountdowns[s] = scheduledTextTargetsRef.current[s] ? Math.max(0, Math.floor((scheduledTextTargetsRef.current[s] - now) / 1000)) : null;
  }

  const fetchMonitorData = useCallback(async () => {
    // Safety: force-reset the lock if it's been stuck for more than 15 seconds
    if (fetchingRef.current && lastFetchStartRef.current && Date.now() - lastFetchStartRef.current > 15000) {
      console.warn('RDS Monitor: fetch lock stuck, force-resetting');
      fetchingRef.current = false;
    }
    // Prevent overlapping fetches
    if (fetchingRef.current) return;
    fetchingRef.current = true;
    lastFetchStartRef.current = Date.now();

    // Cancel any previous in-flight request
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const stCodes = stationCodesRef.current;
      const stationsParam = stCodes.length > 0 ? `?stations=${stCodes.join(',')}` : '';
      const response = await axios.get(`${API}/rds-builder/monitor${stationsParam}`, {
        signal: controller.signal,
        timeout: 8000,
      });
      setMonitorData(response.data);
      setLastUpdate(new Date());
      setFetchErrors(0);
    } catch (error) {
      if (!axios.isCancel(error) && error.code !== 'ERR_CANCELED') {
        console.error('Failed to fetch monitor data:', error);
        setFetchErrors(prev => prev + 1);
      }
    } finally {
      setLoading(false);
      fetchingRef.current = false;
      lastFetchStartRef.current = null;
    }
  }, []);

  const forceRefresh = useCallback(async (isAutomatic = false) => {
    if (forceRefreshing) return; // Already refreshing
    setForceRefreshing(true);
    if (isAutomatic) {
      setLastAutoSync(new Date());
    }
    try {
      await axios.post(`${API}/rds-builder/monitor/force-refresh`);
      await new Promise(resolve => setTimeout(resolve, 500));
      // Reset fetching lock so the fetch can proceed
      fetchingRef.current = false;
      await fetchMonitorData();
    } catch (error) {
      console.error('Force refresh failed:', error);
    } finally {
      setForceRefreshing(false);
    }
  }, [fetchMonitorData, forceRefreshing]);

  // Auto-sync: when the cache stays out of sync for 15 seconds, force a refresh.
  // The server runs the same check, so this mostly shows the countdown.
  const AUTO_FIX_AFTER = 15000;
  const [autoFixAt, setAutoFixAt] = useState(null);
  const autoFixDelayRef = useRef(AUTO_FIX_AFTER);
  const anyStale = !!monitorData?.stations && Object.values(monitorData.stations).some(s => s?.cache_stale);
  useEffect(() => {
    if (!autoSync || !anyStale) { setAutoFixAt(null); autoFixDelayRef.current = AUTO_FIX_AFTER; return; }
    setAutoFixAt((at) => at || Date.now() + AUTO_FIX_AFTER);
  }, [anyStale, autoSync]);
  useEffect(() => {
    if (!autoFixAt || forceRefreshing) return;
    const t = setTimeout(() => {
      // Still out of sync after this one? Wait twice as long, up to 5 minutes.
      autoFixDelayRef.current = Math.min(autoFixDelayRef.current * 2, 5 * 60 * 1000);
      setAutoFixAt(Date.now() + autoFixDelayRef.current);
      forceRefresh(true);
    }, Math.max(0, autoFixAt - Date.now()));
    return () => clearTimeout(t);
  }, [autoFixAt, forceRefreshing, forceRefresh]);
  const autoFixIn = autoFixAt ? Math.max(0, Math.ceil((autoFixAt - Date.now()) / 1000)) : null;

  // Data refresh every 5 seconds (was 10s)
  useEffect(() => {
    fetchMonitorData();
    if (autoRefresh) {
      intervalRef.current = setInterval(fetchMonitorData, 5000);
    }
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      // Cancel any pending request on unmount
      if (abortRef.current) abortRef.current.abort();
    };
  }, [fetchMonitorData, autoRefresh]);

  // Restart polling when tab becomes visible again (browsers throttle background tabs)
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && autoRefresh) {
        fetchingRef.current = false; // Reset lock
        fetchMonitorData();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [fetchMonitorData, autoRefresh]);

  // Listen for force refresh events from StationCard
  useEffect(() => {
    const handleForceRefresh = () => forceRefresh(false);
    window.addEventListener('force-refresh', handleForceRefresh);
    return () => window.removeEventListener('force-refresh', handleForceRefresh);
  }, [forceRefresh]);

  if (loading) {
    return (
      <LoadingSkeleton variant="cards" rows={2} />
    );
  }

  const hasStaleCache = monitorData?.stations && Object.values(monitorData.stations).some(s => s?.cache_stale);
  const history = (monitorData?.history || []).filter((h) => h.item_type !== 'custom_text');
  const stationList = stations.length > 0
    ? stations
    : Object.keys(monitorData?.stations || {}).map(code => ({ code, name: code.toUpperCase() }));

  return (
    <div>
      <div className="space-y-6">
        {/* Toolbar */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2 text-[13px] text-zinc-500">
            <span className="tabular-nums">
              {[
                monitorData?.timestamp_formatted && `Updated ${monitorData.timestamp_formatted}`,
                lastAutoSync && `synced ${lastAutoSync.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`,
              ].filter(Boolean).join(' · ')}
            </span>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-full bg-zinc-100">
            <button type="button" onClick={() => setAutoRefresh(!autoRefresh)} className={`h-8 px-3 rounded-full text-[12.5px] font-medium inline-flex items-center gap-1.5 ${autoRefresh ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500 hover:text-zinc-900'}`} data-testid="auto-refresh-toggle" title="Refresh every 5 seconds">
              <span className={`w-1.5 h-1.5 rounded-full ${autoRefresh ? 'bg-emerald-500 animate-pulse' : 'bg-zinc-400'}`} />{autoRefresh ? 'Live' : 'Paused'}
            </button>
            <button type="button" onClick={() => setAutoSync(!autoSync)} className={`h-8 px-3 rounded-full text-[12.5px] font-medium inline-flex items-center gap-1.5 ${autoSync ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500 hover:text-zinc-900'}`} data-testid="auto-sync-toggle" title="Fix an out-of-sync show cache after 15 seconds">
              Auto-sync
            </button>
            <button type="button" onClick={fetchMonitorData} className="h-8 px-3 rounded-full text-[12.5px] font-medium text-zinc-600 hover:text-zinc-900 hover:bg-white" data-testid="manual-refresh" title="Refresh now">
              Refresh
            </button>
            <button type="button" onClick={() => forceRefresh(false)} disabled={forceRefreshing} className="h-8 px-3 rounded-full text-[12.5px] font-medium text-zinc-600 hover:text-zinc-900 hover:bg-white inline-flex items-center gap-1.5 disabled:opacity-50" data-testid="force-refresh-btn" title="Rebuild the show cache and RDS text now">
              Force refresh
            </button>
          </div>
        </div>

        {/* Stale data warning */}
        {lastUpdate && ((Date.now() - lastUpdate.getTime()) > 30000) && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-400 text-sm" data-testid="stale-warning">
            <span>Data not recently refreshed ({Math.round((Date.now() - lastUpdate.getTime()) / 1000)}s ago). Polling will restart...</span>
            <Button variant="outline" size="sm" onClick={() => { fetchingRef.current = false; fetchMonitorData(); }} className="ml-auto border-amber-500/30 text-amber-400 hover:text-amber-300 text-xs h-6 px-2">
              Refresh Now
            </Button>
          </div>
        )}
        {fetchErrors > 3 && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#7380b6]/10 border border-[#7380b6]/30 text-[#7380b6] text-sm">
            <span>Connection issues — {fetchErrors} failed attempts</span>
          </div>
        )}

        {/* Station Cards */}
        <div className={`grid grid-cols-1 ${stations.length > 1 ? 'xl:grid-cols-2' : 'max-w-3xl'} gap-5`}>
          {stationList.map((st) => (
            <StationCard
              key={st.code}
              station={st.code}
              stationName={st.name}
              data={monitorData?.stations?.[st.code]}
              staleCountdown={countdowns[st.code]}
              showEndCountdown={showEndCountdowns[st.code]}
              scheduledTextCountdown={scheduledTextCountdowns[st.code]}
              autoFixIn={autoFixIn}
              fixing={forceRefreshing}
            />
          ))}
        </div>

        {/* Named outputs, each with its own history */}
        <OutputsSection stationList={stationList} monitorData={monitorData} />

        {/* History */}
        <section>
          <div className="flex items-baseline gap-2 mb-3 px-1">
            <h2 className="text-[15px] font-semibold text-zinc-900">Recent changes</h2>
            <span className="text-xs text-zinc-400 tabular-nums">{history.length}</span>
          </div>
          {history.length > 0 ? (
            <ul className="clara-card divide-y divide-zinc-100 overflow-hidden clara-stagger" data-testid="rds-history">
              {history.slice(0, 20).map((entry, index) => (
                <li key={entry.id || index} className="flex items-center gap-4 px-5 py-3 text-sm">
                  <span className="w-12 shrink-0 text-xs text-zinc-400 tabular-nums">{entry.timestamp_formatted}</span>
                  <span className="w-20 shrink-0">
                    <span className="inline-flex h-5 px-2 items-center rounded-full bg-zinc-100 text-[10.5px] font-semibold tracking-wide text-zinc-600">
                      {entry.station?.toUpperCase()}
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-zinc-900">{entry.text}</span>
                    <span className="block text-xs text-zinc-400 truncate">
                      {getItemTypeLabel(entry.item_type)}
                      {entry.presenters?.length > 0 && ` · ${entry.presenters.join(', ')}`}
                      {entry.reason && ` · ${entry.reason}`}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="clara-card px-6 py-10 text-center text-sm text-zinc-500">
              No history yet. Changes show up here as the RDS rotates.
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export default RDSMonitorPage;
